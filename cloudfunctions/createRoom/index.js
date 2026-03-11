// cloudfunctions/createRoom/index.js
// 云函数：创建新房间，并将创建者作为第一个玩家写入 players 集合

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

/** 生成 6 位随机数字房间号 */
const genCode = () => String(Math.floor(100000 + Math.random() * 900000));

exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { nickname, sessionId } = event;

    if (!nickname || nickname.trim().length < 2) {
        return { error: 'INVALID_NICKNAME' };
    }
    if (!sessionId) {
        return { error: 'MISSING_SESSION_ID' };
    }

    // === 生成唯一房间号（最多重试 10 次）===
    let roomCode;
    for (let i = 0; i < 10; i++) {
        const code = genCode();
        const existing = await db.collection('rooms').where({ roomCode: code }).get();
        if (existing.data.length === 0) {
            roomCode = code;
            break;
        }
    }

    if (!roomCode) {
        return { error: 'GEN_CODE_FAILED' };
    }

    const now = db.serverDate();

    // === 写入 rooms 集合 ===
    await db.collection('rooms').add({
        data: {
            roomCode,
            status: 'playing',    // 状态：playing | settled
            createdAt: now,
            createdBy: openId,
        },
    });

    // === 写入 players 集合，创建者为房主，seat=0 ===
    const playerResult = await db.collection('players').add({
        data: {
            roomCode,
            openId,
            sessionId,           // 客户端唯一会话ID，用于去重（解决同账号多设备问题）
            nickname: nickname.trim(),
            joinedAt: now,
            seat: 0,        // 圆桌座位，创建者占座位 0
            score: 0,
            isOwner: true,
        },
    });

    // 房主默认为庄家
    await db.collection('rooms').where({ roomCode }).update({
        data: { dealerPlayerId: playerResult._id },
    });

    return {
        roomCode,
        playerId: playerResult._id,
    };
};
