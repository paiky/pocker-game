// cloudfunctions/toggleRevealCard/index.js
// 翻开/盖回 指定索引的牌，或切换全部盖牌
// event.cardIndex: number   翻单张（0/1/2）
// event.cardIndex: -1       盖回全部
// event.isRevealed: bool    (保留兼容旧调用 — 如果没有 cardIndex 则视为全部切换)
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode, playerId, cardIndex, handIndex: rawHandIndex } = event;
    const handIndex = rawHandIndex ?? 0; // 默认 0 向前兼容
    // cardIndex >= 0: 翻/收单张; cardIndex === -1: 全部收起
    const isCoverAll = (cardIndex === -1 || cardIndex === undefined);

    if (!roomCode) return { success: false, error: 'MISSING_PARAMS' };

    try {
        // 1. 查询当前最新轮次（包含已结算状态，以便关弹窗后仍可查看上局灌牌）
        const roundRes = await db.collection('rounds')
            .where({ roomCode, status: db.command.in(['drawing', 'settling', 'settled']) })
            .orderBy('createdAt', 'desc')
            .limit(1)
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

        // 3. 查询手牌（按 playerId + handIndex）
        const handRes = await db.collection('player_hands')
            .where({ roomCode, playerId: caller._id, roundNumber: round.roundNumber, handIndex })
            .get();
        if (!handRes.data.length) return { success: false, error: 'HAND_NOT_FOUND' };
        const hand = handRes.data[0];

        // 4. 计算新的 revealedIndexes（已翻开牌的索引数组）
        let revealedIndexes = hand.revealedIndexes || [];

        if (isCoverAll) {
            // 全部盖回
            revealedIndexes = [];
        } else {
            // 切换单张：已翻则盖回，未翻则翻开
            if (revealedIndexes.includes(cardIndex)) {
                revealedIndexes = revealedIndexes.filter(i => i !== cardIndex);
            } else {
                revealedIndexes = [...revealedIndexes, cardIndex];
            }
        }

        const isAnyRevealed = revealedIndexes.length > 0;

        // 5. 计算当前已翻开的牌列表（供其他玩家查看）
        const revealedCards = isAnyRevealed
            ? hand.cards.filter((_, idx) => revealedIndexes.includes(idx))
            : null;

        // 6. 更新 player_hands
        await db.collection('player_hands').doc(hand._id).update({
            data: { revealedIndexes, isRevealed: isAnyRevealed },
        });

        // 7. 同步到 players 集合（其他人通过 watch 实时看到）
        await db.collection('players').doc(caller._id).update({
            data: {
                isHandRevealed: isAnyRevealed,
                revealedCards: revealedCards,
            },
        });

        return { success: true, playerId: caller._id, revealedIndexes, isAnyRevealed };
    } catch (err) {
        console.error('[toggleRevealCard]', err);
        return { success: false, error: String(err.message || err) };
    }
};
