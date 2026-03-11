// cloudfunctions/toggleAccounting/index.js
// 房主切换手动记账模式（开启后所有玩家联动显示记账面板）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode, enabled } = event; // enabled: true | false
    if (!roomCode || enabled === undefined) return { success: false, error: 'MISSING_PARAMS' };

    try {
        // 1. 查询房间
        const roomRes = await db.collection('rooms').where({ roomCode }).get();
        if (!roomRes.data.length) return { success: false, error: 'ROOM_NOT_FOUND' };

        // 2. 校验调用者是房主
        const playerRes = await db.collection('players').where({ roomCode }).get();
        const caller = playerRes.data.find(p => p.openId === openId)
            || (event.playerId ? playerRes.data.find(p => p._id === event.playerId) : null);
        if (!caller || !caller.isOwner) return { success: false, error: 'NOT_OWNER' };

        // 3. 更新房间字段（watch 监听会自动推送给所有在线玩家）
        await db.collection('rooms').where({ roomCode }).update({
            data: { manualAccountingEnabled: !!enabled },
        });

        return { success: true, manualAccountingEnabled: !!enabled };
    } catch (err) {
        console.error('[toggleAccounting]', err);
        return { success: false, error: String(err.message || err) };
    }
};
