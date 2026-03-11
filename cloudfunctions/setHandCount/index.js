// cloudfunctions/setHandCount/index.js
// 玩家设置本局开始前的手牌组数（1~3，庄家固定1）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode, playerId: rawPlayerId, handCount } = event;
    if (!roomCode || handCount === undefined) {
        return { success: false, error: 'MISSING_PARAMS' };
    }

    // 校验 handCount 范围
    const count = Math.max(1, Math.min(3, Math.floor(Number(handCount))));
    if (isNaN(count)) return { success: false, error: 'INVALID_HAND_COUNT' };

    try {
        // 1. 找到调用玩家
        let caller = null;
        if (rawPlayerId) {
            const res = await db.collection('players').doc(rawPlayerId).get();
            caller = res.data;
        } else {
            const res = await db.collection('players').where({ roomCode, openId }).get();
            if (res.data.length > 0) caller = res.data[0];
        }
        if (!caller) return { success: false, error: 'PLAYER_NOT_FOUND' };

        // 2. 查询当前房间庄家
        const roomRes = await db.collection('rooms').where({ roomCode }).get();
        if (!roomRes.data.length) return { success: false, error: 'ROOM_NOT_FOUND' };
        const room = roomRes.data[0];

        // 3. 庄家不可修改组数（固定1组）
        if (caller._id === room.dealerPlayerId) {
            return { success: false, error: 'DEALER_CANNOT_CHANGE_HAND_COUNT' };
        }

        // 4. 只允许在局间修改（无进行中的轮次）
        const activeRound = await db.collection('rounds')
            .where({ roomCode, status: db.command.in(['drawing', 'settling']) })
            .get();
        if (activeRound.data.length > 0) {
            return { success: false, error: 'ROUND_IN_PROGRESS' };
        }

        // 5. 更新玩家 handCount
        await db.collection('players').doc(caller._id).update({
            data: { handCount: count },
        });

        return { success: true, handCount: count };
    } catch (err) {
        console.error('[setHandCount]', err);
        return { success: false, error: String(err.message || err) };
    }
};
