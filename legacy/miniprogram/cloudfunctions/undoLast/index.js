// cloudfunctions/undoLast/index.js
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
    const { roomCode, playerId } = event;

    if (!roomCode || !playerId) return { success: false, error: '参数错误' };

    try {
        // 1. 查找此用户在该房间最后一条有效流水
        const logRes = await db.collection('score_logs')
            .where({
                roomCode,
                playerId,
                status: 'valid'
            })
            .orderBy('createdAt', 'desc')
            .limit(1)
            .get();

        if (logRes.data.length === 0) {
            return { success: false, error: '没有可以撤回的记账' };
        }

        const lastLog = logRes.data[0];
        const scoreToRevert = -lastLog.scoreChange; // 反向操作分数

        // 2. 标记日志状态为 undone
        await db.collection('score_logs').doc(lastLog._id).update({
            data: { status: 'undone' }
        });

        // 3. 将扣除/增加的分数退还给玩家
        await db.collection('players').doc(playerId).update({
            data: {
                score: _.inc(scoreToRevert),
                lastActiveAt: db.serverDate()
            }
        });

        return { success: true };
    } catch (err) {
        console.error(err);
        return { success: false, error: '撤回异常' };
    }
};
