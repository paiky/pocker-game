// cloudfunctions/updateProfile/index.js
// 修改玩家昵称
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const { nickname, playerId } = event;

    if (!playerId) {
        return { success: false, error: '缺少 playerId' };
    }
    if (!nickname || typeof nickname !== 'string') {
        return { success: false, error: '昵称不能为空' };
    }
    const trimmed = nickname.trim();
    if (trimmed.length === 0 || trimmed.length > 16) {
        return { success: false, error: '昵称长度须在 1~16 个字符之间' };
    }

    try {
        await db.collection('players').doc(playerId).update({
            data: { nickname: trimmed },
        });
        return { success: true, nickname: trimmed };
    } catch (err) {
        console.error('[updateProfile]', err);
        return { success: false, error: String(err.message || err) };
    }
};
