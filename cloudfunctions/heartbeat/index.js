// cloudfunctions/heartbeat/index.js
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const { roomCode, playerId } = event;

    if (!roomCode || !playerId) return { success: false };

    try {
        await db.collection('players').doc(playerId).update({
            data: { lastActiveAt: db.serverDate() }
        });
        return { success: true };
    } catch (err) {
        return { success: false };
    }
};
