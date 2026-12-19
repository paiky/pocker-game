// cloudfunctions/startRound/index.js
// 开始新一轮：洗牌、发底牌、初始化轮次状态（支持多组手牌）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// --- 助手函数：检测天牌 (自然 8 或 9 点) ---
const RANK_POINT = {
    A: 1, '2': 2, '3': 3, '4': 4, '5': 5,
    '6': 6, '7': 7, '8': 8, '9': 9,
    '10': 10, J: 10, Q: 10, K: 10,
};
function isNaturalHand(cards) {
    if (!cards || cards.length !== 2) return false;
    // 鬼牌不参与天牌判断
    if (cards[0].isJoker || cards[1].isJoker) return false;
    const p1 = RANK_POINT[cards[0].rank] || 0;
    const p2 = RANK_POINT[cards[1].rank] || 0;
    const pts = (p1 + p2) % 10;
    return pts === 8 || pts === 9;
}

// ── 内联牌组工具（不能 require 小程序侧的 utils） ──────────────
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];

function buildDeck() {
    const deck = [];
    for (const suit of SUITS) {
        for (const rank of RANKS) deck.push({ rank, suit });
    }
    deck.push({ rank: 'Joker', suit: 'joker', isJoker: true });
    deck.push({ rank: 'Joker', suit: 'joker', isJoker: true });
    return deck; // 54 张
}

function shuffleDeck(deck) {
    const d = [...deck];
    for (let i = d.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [d[i], d[j]] = [d[j], d[i]];
    }
    return d;
}

// ── 主函数 ────────────────────────────────────────────────────────
exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode } = event;
    if (!roomCode) return { success: false, error: 'MISSING_ROOM_CODE' };

    try {
        // 1. 查询房间
        const roomRes = await db.collection('rooms').where({ roomCode }).get();
        if (!roomRes.data.length) return { success: false, error: 'ROOM_NOT_FOUND' };
        const room = roomRes.data[0];

        // 2. 查询玩家（按 seat 升序）
        const playerRes = await db.collection('players')
            .where({ roomCode })
            .orderBy('seat', 'asc')
            .get();
        const players = playerRes.data;
        if (players.length < 2) return { success: false, error: '玩家数量不够' };

        // 3. 校验调用者是房主或庄家
        const dealerPlayerId = room.dealerPlayerId
            || players.find(p => p.isOwner)?._id;

        const caller = players.find(p => p.openId === openId);
        const callerByEvent = event.playerId
            ? players.find(p => p._id === event.playerId)
            : null;
        const effectiveCaller = caller || callerByEvent;
        if (!effectiveCaller) return { success: false, error: 'PLAYER_NOT_FOUND' };

        const isAuthorized = effectiveCaller.isOwner
            || effectiveCaller._id === dealerPlayerId;
        if (!isAuthorized) return { success: false, error: 'NOT_AUTHORIZED' };

        // 4. 确认无进行中的轮次
        const activeRound = await db.collection('rounds')
            .where({ roomCode, status: _.in(['drawing', 'settling']) })
            .get();
        if (activeRound.data.length > 0) {
            return { success: false, error: 'ROUND_IN_PROGRESS' };
        }

        // 5. 轮次编号递增
        const roundNumber = (room.currentRoundNumber || 0) + 1;

        // 6. 确定每位玩家的手牌组数
        //    庄家固定 1 组，闲家读取 handCount（1~3，默认 1）
        const playerHandCounts = {};
        for (const p of players) {
            if (p._id === dealerPlayerId) {
                playerHandCounts[p._id] = 1; // 庄家固定1组
            } else {
                const count = Math.max(1, Math.min(3, p.handCount || 1));
                playerHandCounts[p._id] = count;
            }
        }

        // 7. 洗牌、为所有组发 2 张底牌
        const deck = shuffleDeck(buildDeck());
        let deckIdx = 0;

        // handsMap[playerId][handIndex] = [card1, card2]
        const handsMap = {};
        for (const p of players) {
            handsMap[p._id] = [];
            for (let hi = 0; hi < playerHandCounts[p._id]; hi++) {
                handsMap[p._id].push([deck[deckIdx++], deck[deckIdx++]]);
            }
        }
        const remainingDeck = deck.slice(deckIdx);

        // 8. 计算摸牌顺序（新格式：{playerId, handIndex} 对象数组）
        //    逆时针：从庄家的下一个人开始，庄家最后
        //    每位玩家的各组连续排列（handIndex 0, 1, 2 顺序）
        const dealerIdx = players.findIndex(p => p._id === dealerPlayerId);
        const n = players.length;
        const drawOrder = [];
        for (let i = 1; i <= n; i++) {
            const p = players[(dealerIdx - i + n) % n];
            for (let hi = 0; hi < playerHandCounts[p._id]; hi++) {
                drawOrder.push({ playerId: p._id, handIndex: hi });
            }
        }

        // 9. 清除本房间旧的手牌记录
        const oldHands = await db.collection('player_hands')
            .where({ roomCode })
            .get();
        await Promise.all(
            oldHands.data.map(doc => db.collection('player_hands').doc(doc._id).remove())
        );

        // 10. 创建新的手牌记录（每组一条，按 handIndex 区分）
        const drawTimeoutSeconds = room.drawTimeoutSeconds || 30;
        const handDocs = [];
        const initialRevealedHands = {}; // 记录玩家各组的初始亮牌情况

        for (const p of players) {
            initialRevealedHands[p._id] = {}; // { handIndex: [cards] }

            for (let hi = 0; hi < playerHandCounts[p._id]; hi++) {
                const cards = handsMap[p._id][hi];
                const isAutoReveal = isNaturalHand(cards);

                if (isAutoReveal) {
                    initialRevealedHands[p._id][hi] = cards;
                }

                handDocs.push({
                    _openid: p.openId || '',
                    playerId: p._id,
                    roomCode,
                    roundNumber,
                    handIndex: hi,         // 新字段：第几组（0起始）
                    cards: cards,
                    jokerSubs: {},
                    isRevealed: isAutoReveal,
                    revealedIndexes: isAutoReveal ? [0, 1] : [],
                    hasActed: false,
                    drawnCard: null,
                });
            }
        }
        await Promise.all(
            handDocs.map(data => db.collection('player_hands').add({ data }))
        );

        // 11. 创建 rounds 文档
        await db.collection('rounds').add({
            data: {
                roomCode,
                roundNumber,
                status: 'drawing',
                drawOrder,           // 新格式：[{playerId, handIndex}, ...]
                currentDrawIndex: 0,
                drawTimeoutSeconds,
                drawTimeoutAt: db.serverDate({ offset: drawTimeoutSeconds * 1000 }),
                remainingDeck,
                dealerPlayerId,
                createdAt: db.serverDate(),
                settledAt: null,
            },
        });

        // 12. 更新房间当前轮次编号
        await db.collection('rooms').where({ roomCode }).update({
            data: { currentRoundNumber: roundNumber, dealerPlayerId },
        });

        // 13. 清除玩家身上的上一局亮牌数据并重置初始牌数 (每组2张)，带上天牌初始亮牌
        await Promise.all(
            players.map(p => {
                const hCount = playerHandCounts[p._id] || 1;
                return db.collection('players').doc(p._id).update({
                    data: {
                        isHandRevealed: _.remove(), // 废弃平层状态
                        revealedCards: _.remove(),  // 废弃平层状态
                        revealedIndexes: _.remove(),// 废弃平层状态
                        revealedHands: _.set(initialRevealedHands[p._id]), // 强制覆写新结构 (防止 {} 造成合并残留)
                        cardCount: hCount * 2,
                        // 同步订正庄家的真实 handCount 字段 (防止上局残留2组)
                        ...(p._id === dealerPlayerId ? { handCount: 1 } : {})
                    }
                });
            })
        );

        return {
            success: true,
            roundNumber,
            currentDrawEntry: drawOrder[0],          // 新字段：{playerId, handIndex}
            currentDrawPlayerId: drawOrder[0]?.playerId, // 向前兼容旧字段
            drawOrder,
        };
    } catch (err) {
        console.error('[startRound]', err);
        return { success: false, error: String(err.message || err) };
    }
};
