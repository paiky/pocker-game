// cloudfunctions/settleRoom/index.js
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode, action } = event; // action: 'query' | 'settle'

    if (!roomCode) return { success: false, error: 'MISSING_ROOM_CODE' };

    try {
        // 1. 查询房间信息
        const roomRes = await db.collection('rooms').where({ roomCode }).get();
        if (roomRes.data.length === 0) return { success: false, error: 'ROOM_NOT_FOUND' };
        const room = roomRes.data[0];

        // 2. 查询所有玩家
        const playerRes = await db.collection('players').where({ roomCode }).get();
        const players = playerRes.data;

        // 3. 若是「解散」操作，校验调用者身份后将房间标记为已结算
        if (action === 'settle') {
            // 校验是否是房主（openId 匹配 isOwner=true 的玩家）
            const isOwner = players.some(p => p.openId === openId && p.isOwner);
            if (!isOwner) return { success: false, error: 'NOT_OWNER' };

            await db.collection('rooms').where({ roomCode }).update({
                data: {
                    status: 'settled',
                    settledAt: db.serverDate(),
                }
            });
        }

        return {
            success: true,
            room,
            players,
        };
    } catch (err) {
        console.error('[settleRoom]', err);
        return { success: false, error: '查询失败' };
    }
};
