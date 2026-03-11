// cloudfunctions/setDealer/index.js
// 房主设置庄家（可在轮次结束后随时调用）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode, dealerPlayerId } = event;
    if (!roomCode || !dealerPlayerId) return { success: false, error: 'MISSING_PARAMS' };

    try {
        // 1. 查询房间，校验调用者是房主
        const roomRes = await db.collection('rooms').where({ roomCode }).get();
        if (!roomRes.data.length) return { success: false, error: 'ROOM_NOT_FOUND' };

        // 找房主 player（优先 openId，模拟器 fallback event.playerId）
        const playerRes = await db.collection('players').where({ roomCode }).get();
        const caller = playerRes.data.find(p => p.openId === openId)
            || (event.playerId ? playerRes.data.find(p => p._id === event.playerId) : null);
        if (!caller || !caller.isOwner) return { success: false, error: 'NOT_OWNER' };

        // 2. 确认目标玩家存在于该房间
        const target = playerRes.data.find(p => p._id === dealerPlayerId);
        if (!target) return { success: false, error: 'DEALER_PLAYER_NOT_FOUND' };

        // 3. 更新房间的庄家字段
        await db.collection('rooms').where({ roomCode }).update({
            data: { dealerPlayerId },
        });

        return { success: true, dealerPlayerId, dealerNickname: target.nickname };
    } catch (err) {
        console.error('[setDealer]', err);
        return { success: false, error: String(err.message || err) };
    }
};
