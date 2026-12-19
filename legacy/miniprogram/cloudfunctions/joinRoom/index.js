// cloudfunctions/joinRoom/index.js
// 云函数：加入已有房间
// 返回：
//   成功 → { success: true, roomCode, playerId }
//   失败 → { success: false, error: 'ROOM_NOT_FOUND' | 'ROOM_SETTLED' }

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode, nickname, sessionId } = event;

    if (!roomCode || !/^\d{6}$/.test(roomCode)) {
        return { success: false, error: 'INVALID_ROOM_CODE' };
    }
    if (!sessionId) {
        return { success: false, error: 'MISSING_SESSION_ID' };
    }

    // === 1. 查询房间是否存在 ===
    const roomRes = await db.collection('rooms').where({ roomCode }).get();

    if (roomRes.data.length === 0) {
        return { success: false, error: 'ROOM_NOT_FOUND' };
    }

    const room = roomRes.data[0];

    // === 2. 校验房间状态 ===
    if (room.status === 'settled') {
        return { success: false, error: 'ROOM_SETTLED' };
    }

    // === 3. 检查是否已在房间（用 sessionId 去重，支持同账号多设备测试）===
    const existRes = await db.collection('players')
        .where({ roomCode, sessionId })
        .get();

    if (existRes.data.length > 0) {
        // 已存在：就算状态是不允许加入的，老玩家重新进入/断线重连是被允许的，直接返回现有 playerId
        return {
            success: true,
            roomCode,
            playerId: existRes.data[0]._id,
        };
    }

    // === 4. 新玩家加入：先判断游戏是否正在进行中 ===
    const activeRoundRes = await db.collection('rounds')
        .where({
            roomCode,
            status: db.command.in(['drawing', 'settling'])
        })
        .get();

    if (activeRoundRes.data.length > 0) {
        return { success: false, error: 'ROUND_IN_PROGRESS' };
    }

    // === 5. 新玩家加入：分配座位号并写入 players 集合 ===
    // 座位号按加入时间顺序递增，更新 players 集合前先查询当前最大座位号
    const allPlayers = await db.collection('players').where({ roomCode }).get();
    const maxSeat = allPlayers.data.reduce((max, p) => Math.max(max, p.seat != null ? p.seat : -1), -1);
    const newSeat = maxSeat + 1;

    const playerResult = await db.collection('players').add({
        data: {
            roomCode,
            openId,
            sessionId,           // 客户端唯一会话ID，用于去重
            nickname: (nickname || '匿名').trim(),
            joinedAt: db.serverDate(),
            seat: newSeat,  // 圆桌座位号
            score: 0,
            isOwner: false,
        },
    });

    return {
        success: true,
        roomCode,
        playerId: playerResult._id,
    };
};
