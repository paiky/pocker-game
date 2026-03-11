// cloudfunctions/changeScore/index.js
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
    const { roomCode, playerId, amount, type } = event; // type: 'win' or 'lose'

    if (!roomCode || !playerId || !amount) return { success: false, error: '参数错误' };

    const scoreChange = type === 'win' ? Number(amount) : -Number(amount);

    try {
        // 1. 更新玩家分数
        await db.collection('players').doc(playerId).update({
            data: {
                score: _.inc(scoreChange),
                lastActiveAt: db.serverDate()
            }
        });

        // 2. 写入分数变化流水 (用作后面撤销和走马灯)
        await db.collection('score_logs').add({
            data: {
                roomCode,
                playerId,
                type,
                amount: Number(amount),
                scoreChange,
                createdAt: db.serverDate(),
                status: 'valid' // valid | undone
            }
        });

        return { success: true };
    } catch (err) {
        console.error(err);
        return { success: false, error: '操作异常，请重试' };
    }
};
