// cloudfunctions/playerDraw/index.js
// 玩家摸牌或跳过（校验顺序、推进 drawIndex、超时处理）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode, action, playerId } = event; // action: 'draw' | 'skip'
    if (!roomCode || !action) return { success: false, error: 'MISSING_PARAMS' };

    try {
        // 1. 查询进行中的轮次
        const roundRes = await db.collection('rounds')
            .where({ roomCode, status: 'drawing' })
            .get();
        if (!roundRes.data.length) {
            return { success: false, error: 'NO_ACTIVE_ROUND' };
        }
        const round = roundRes.data[0];

        // 2. 确认轮到此玩家
        const currentEntry = round.drawOrder[round.currentDrawIndex];
        // 兼容新格式 {playerId, handIndex} 和旧格式 string
        const expectedPlayerId = typeof currentEntry === 'string' ? currentEntry : currentEntry?.playerId;
        const currentHandIndex = typeof currentEntry === 'string' ? 0 : (currentEntry?.handIndex ?? 0);

        // 优先使用前端传来的 playerId，解决同微信账号多设备测试时 openId 一致导致找错玩家的问题
        const callerPlayerId = playerId;
        // 前端此时也需传 handIndex（默认0）
        const callerHandIndex = event.handIndex ?? 0;

        if (!callerPlayerId || callerPlayerId !== expectedPlayerId || callerHandIndex !== currentHandIndex) {
            return { success: false, error: 'NOT_YOUR_TURN' };
        }

        // 3. 查询该玩家的手牌记录（按 playerId + handIndex）
        const handRes = await db.collection('player_hands')
            .where({ roomCode, playerId: callerPlayerId, roundNumber: round.roundNumber, handIndex: currentHandIndex })
            .get();
        if (!handRes.data.length) return { success: false, error: 'HAND_NOT_FOUND' };
        const handDoc = handRes.data[0];

        let drawnCard = null;
        let newRemaining = null;

        // 4. 摸牌逻辑
        if (action === 'draw') {
            if (!round.remainingDeck || round.remainingDeck.length === 0) {
                return { success: false, error: 'DECK_EMPTY' };
            }
            drawnCard = round.remainingDeck[0];
            newRemaining = round.remainingDeck.slice(1);
            const newCards = [...handDoc.cards, drawnCard];

            // 更新手牌（使用 _.set() 强制覆盖，解决字段从 null 变为对象时的 DuplicateWrite 错误）
            await db.collection('player_hands').doc(handDoc._id).update({
                data: {
                    cards: _.set(newCards),
                    drawnCard: _.set(drawnCard),
                    hasActed: true,
                },
            });

            // 更新玩家对外的背牌展示数量
            await db.collection('players').doc(callerPlayerId).update({
                data: { cardCount: _.inc(1) },
            });
        } else {
            // skip：仅标记已行动
            await db.collection('player_hands').doc(handDoc._id).update({
                data: { hasActed: true },
            });
        }

        // 5. 推进 drawIndex 并统一更新 rounds 集合
        const nextDrawIndex = round.currentDrawIndex + 1;
        const allActed = nextDrawIndex >= round.drawOrder.length;

        const roundUpdateData = {};
        if (action === 'draw') {
            roundUpdateData.remainingDeck = newRemaining;
        }

        if (allActed) {
            // 所有人已行动 → 进入结算等待阶段
            roundUpdateData.currentDrawIndex = nextDrawIndex;
            roundUpdateData.status = 'settling';
            roundUpdateData.drawTimeoutAt = null;

            await db.collection('rounds').doc(round._id).update({ data: roundUpdateData });

            // 尝试触发自动结算 (等待 1.5 秒让玩家看清结果，如果不满足条件会静默失败)
            setTimeout(() => {
                cloud.callFunction({
                    name: 'settleRound',
                    data: { roomCode, autoSettle: true }
                }).catch(e => console.error('Auto settle failed:', e));
            }, 1500);

            return {
                success: true,
                drawnCard,
                action,
                roundStatus: 'settling',
                nextDrawPlayerId: null,
            };
        } else {
            // 更新下一个摸牌玩家及超时时间
            const timeoutSeconds = round.drawTimeoutSeconds || 30;
            roundUpdateData.currentDrawIndex = nextDrawIndex;
            roundUpdateData.drawTimeoutAt = db.serverDate({ offset: timeoutSeconds * 1000 });

            await db.collection('rounds').doc(round._id).update({ data: roundUpdateData });
            const nextEntry = round.drawOrder[nextDrawIndex];
            return {
                success: true,
                drawnCard,
                action,
                roundStatus: 'drawing',
                nextDrawPlayerId: typeof nextEntry === 'string' ? nextEntry : nextEntry?.playerId,
                nextDrawEntry: nextEntry,
            };
        }
    } catch (err) {
        console.error('[playerDraw]', err);
        return { success: false, error: String(err.message || err) };
    }
};
