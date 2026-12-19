// cloudfunctions/setJoker/index.js
// 玩家设置鬼牌替换（在结算前任意时机调用）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const openId = context.OPENID;
    // cardIndex: 手牌中鬼牌的索引（0 或 2，取决于是否摸了牌）
    // substituteRank / substituteSuit: 替换目标牌面
    const { roomCode, playerId, cardIndex, substituteRank, substituteSuit, handIndex: rawHandIndex } = event;
    const handIndex = rawHandIndex ?? 0; // 新字段，默认0向前兼容
    if (!roomCode || cardIndex === undefined || !substituteRank || !substituteSuit) {
        return { success: false, error: 'MISSING_PARAMS' };
    }

    try {
        // 1. 查询当前轮次（只允许在 drawing / settling 阶段操作）
        const roundRes = await db.collection('rounds')
            .where({ roomCode, status: db.command.in(['drawing', 'settling']) })
            .get();
        if (!roundRes.data.length) return { success: false, error: 'NO_ACTIVE_ROUND' };
        const round = roundRes.data[0];

        // 2. 找调用玩家（优先使用前端传来的 playerId，解决同微信账号多设备测试 openId 冲突问题）
        let caller = null;
        if (playerId) {
            const playerRes = await db.collection('players').doc(playerId).get();
            caller = playerRes.data;
        } else {
            const playerRes = await db.collection('players').where({ roomCode, openId }).get();
            if (playerRes.data.length > 0) caller = playerRes.data[0];
        }
        if (!caller) return { success: false, error: 'PLAYER_NOT_FOUND' };

        // 3. 查询手牌（按 playerId + handIndex 精确匹配）
        const handRes = await db.collection('player_hands')
            .where({ roomCode, playerId: caller._id, roundNumber: round.roundNumber, handIndex })
            .get();
        if (!handRes.data.length) return { success: false, error: 'HAND_NOT_FOUND' };
        const hand = handRes.data[0];

        // 4. 确认该位置确实是鬼牌
        const targetCard = hand.cards[cardIndex];
        if (!targetCard || !targetCard.isJoker) {
            return { success: false, error: 'NOT_A_JOKER' };
        }

        // 5. 更新 jokerSubs（使用字符串 key，与前端保持一致）
        const updateKey = `jokerSubs.${cardIndex}`;
        await db.collection('player_hands').doc(hand._id).update({
            data: {
                [updateKey]: { rank: substituteRank, suit: substituteSuit },
            },
        });

        // 6. 尝试触发自动结算（等待 1.5 秒让玩家看清牌，如果这是最后一张待定鬼牌，且轮次已流转到 settling，结算会成功通过）
        if (round.status === 'settling') {
            setTimeout(() => {
                cloud.callFunction({
                    name: 'settleRound',
                    data: { roomCode, autoSettle: true }
                }).catch(e => console.error('Auto settle from setJoker failed:', e));
            }, 1500);
        }

        return { success: true, cardIndex, substituteRank, substituteSuit };
    } catch (err) {
        console.error('[setJoker]', err);
        return { success: false, error: String(err.message || err) };
    }
};
