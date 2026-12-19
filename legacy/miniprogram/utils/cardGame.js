// utils/cardGame.js
// 牌局核心算法：洗牌、点数计算、牌型判断、比牌结算
// 纯函数，无网络依赖，前端/云函数均可 require

// ══════════════════════════════════════════════
// 常量
// ══════════════════════════════════════════════

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];

// 牌面点数（10/J/Q/K = 10）
const RANK_POINT = {
    A: 1, '2': 2, '3': 3, '4': 4, '5': 5,
    '6': 6, '7': 7, '8': 8, '9': 9,
    '10': 10, J: 10, Q: 10, K: 10,
};

// 顺子序数（A=1 … K=13）
const RANK_ORDER = {
    A: 1, '2': 2, '3': 3, '4': 4, '5': 5,
    '6': 6, '7': 7, '8': 8, '9': 9,
    '10': 10, J: 11, Q: 12, K: 13,
};

// 牌型中文标签
const HAND_LABEL = {
    natural: '天牌',
    doubleJoker: '双鬼',
    straightFlush: '同花顺',
    fiveOfAKind: '五雷',
    straight: '顺子',
    flush3: '同花三张',
    flush2: '同花两张',
    normal: '普通',
};

// ══════════════════════════════════════════════
// 牌组 & 洗牌
// ══════════════════════════════════════════════

/** 构建 54 张牌组（52 正牌 + 2 鬼牌） */
function buildDeck() {
    const deck = [];
    for (const suit of SUITS) {
        for (const rank of RANKS) {
            deck.push({ rank, suit });
        }
    }
    deck.push({ rank: 'Joker', suit: 'joker', isJoker: true });
    deck.push({ rank: 'Joker', suit: 'joker', isJoker: true });
    return deck; // 54 张
}

/** Fisher-Yates 洗牌（返回新数组，不修改原数组） */
function shuffleDeck(deck) {
    const d = [...deck];
    for (let i = d.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [d[i], d[j]] = [d[j], d[i]];
    }
    return d;
}

// ══════════════════════════════════════════════
// 鬼牌替换 & 点数计算
// ══════════════════════════════════════════════

/**
 * 将鬼牌替换为 jokerSubs 指定面值，用于点数/牌型计算
 * @param {Array}  cards      手牌列表
 * @param {Object} jokerSubs  { "0": {rank,suit}, "2": {rank,suit} }（key 为手牌索引字符串）
 * @returns {Array} 替换后的牌列表（保留 isJoker 标记方便 UI 区分）
 */
function getEffectiveCards(cards, jokerSubs) {
    if (!cards) return [];
    return cards.map((card, idx) => {
        if (card.isJoker && jokerSubs && jokerSubs[String(idx)]) {
            const sub = jokerSubs[String(idx)];
            return { rank: sub.rank, suit: sub.suit, isJoker: true, jokerSubstituted: true };
        }
        return card;
    });
}

/**
 * 计算手牌点数（sum mod 10）
 * 未替换的鬼牌记 0 点
 */
function getHandPoints(cards, jokerSubs) {
    const effective = getEffectiveCards(cards, jokerSubs);
    const sum = effective.reduce((s, c) => {
        if (c.isJoker && !c.jokerSubstituted) return s; // 未替换鬼牌 = 0
        return s + (RANK_POINT[c.rank] || 0);
    }, 0);
    return sum % 10;
}

// ══════════════════════════════════════════════
// 牌型判断
// ══════════════════════════════════════════════

/**
 * 判断 3 张牌是否构成顺子
 * 支持 A-2-3（A=1）和 Q-K-A（A=14）
 */
function isThreeCardStraight(effective) {
    const orders = effective.map(c => RANK_ORDER[c.rank]);
    if (orders.some(v => v === undefined)) return false; // 含未替换鬼牌
    orders.sort((a, b) => a - b);
    
    // 1. 普通连续 (如 2-3-4 ... J-Q-K)
    if (orders[1] - orders[0] === 1 && orders[2] - orders[1] === 1) return true;
    
    // 2. 带有A的跨界顺子特例 (A的序数固定为1，排序后A一定在第一位[0])
    if (orders[0] === 1) {
        // Q-K-A (原始: 12, 13, 1 -> 排序后: 1, 12, 13)
        if (orders[1] === 12 && orders[2] === 13) return true;
        
        // K-A-2 (原始: 13, 1, 2 -> 排序后: 1, 2, 13)
        if (orders[1] === 2 && orders[2] === 13) return true;
    }
    
    return false;
}

/**
 * 牌型评估
 * @returns {{ type, multiplier, points, tier, label }}
 *   tier: 4=天牌  3=高倍率(≥4x)  2=低倍率(2/3x)  1=普通(1x)
 */
function evaluateHand(cards, jokerSubs) {
    const effective = getEffectiveCards(cards, jokerSubs);
    const n = effective.length;
    const points = getHandPoints(cards, jokerSubs);

    function r(type, multiplier, tier) {
        return { type, multiplier, points, tier, label: HAND_LABEL[type] };
    }

    // ── 两张牌 ────────────────────────────────
    if (n === 2) {
        // ① 天牌（最高优先，天牌 > 双鬼）
        if (points === 8 || points === 9) {
            const sameSuit = effective[0].suit === effective[1].suit
                && effective[0].suit !== 'joker';
            return r('natural', sameSuit ? 2 : 1, 4);
        }
        // ② 双鬼
        if (cards[0].isJoker && cards[1].isJoker) {
            return r('doubleJoker', 10, 3);
        }
        // ③ 同花两张
        if (effective[0].suit === effective[1].suit && effective[0].suit !== 'joker') {
            return r('flush2', 2, 2);
        }
        return r('normal', 1, 1);
    }

    // ── 三张牌 ────────────────────────────────
    if (n === 3) {
        const sameSuit3 = effective.every(
            c => c.suit === effective[0].suit && c.suit !== 'joker',
        );
        const straight3 = isThreeCardStraight(effective);

        // ① 同花顺（8x）
        if (sameSuit3 && straight3) return r('straightFlush', 8, 3);

        // ② 五雷：三张原始面值（rank）完全相同
        const ranks = effective.map(c => c.rank);
        if (!ranks.includes('Joker') && ranks[0] === ranks[1] && ranks[1] === ranks[2]) {
            return r('fiveOfAKind', 5, 3);
        }

        // ③ 顺子（4x）
        if (straight3) return r('straight', 4, 3);

        // ④ 同花三张（3x）
        if (sameSuit3) return r('flush3', 3, 2);

        return r('normal', 1, 1);
    }

    return r('normal', 1, 1);
}

// ══════════════════════════════════════════════
// 比牌 & 结算
// ══════════════════════════════════════════════

/**
 * 按点数解决胜负，赢方按自己的倍率记账
 */
function _resolveByPoints(P, D) {
    if (P.points > D.points) {
        return { winner: 'player', multiplier: P.multiplier, playerDelta: +P.multiplier, dealerDelta: -P.multiplier };
    }
    if (D.points > P.points) {
        return { winner: 'dealer', multiplier: D.multiplier, playerDelta: -D.multiplier, dealerDelta: +D.multiplier };
    }
    return { winner: 'draw', multiplier: 0, playerDelta: 0, dealerDelta: 0 };
}

/**
 * 单局比牌（玩家 vs 庄家）
 * 核心规则：
 * 1. \u0030点 克 双鬼
 * 2. 天牌(natural)/双鬼 是绝对压制牌型，无视对方点数
 * 3. 其它任何带倍率的牌型（同花、五雷等）都统统只看点数！点数不如人就输。
 * 4. 结算时，赢家按自己的倍率向对家收钱。
 */
function compareHands(playerCards, playerJokerSubs, dealerCards, dealerJokerSubs) {
    const P = evaluateHand(playerCards, playerJokerSubs);
    const D = evaluateHand(dealerCards, dealerJokerSubs);

    // ── 特殊：\u0030点 克 双鬼 ──────────────────────
    if (D.type === 'doubleJoker' && P.points === 0) {
        return { winner: 'player', multiplier: 10, playerDelta: +10, dealerDelta: -10 };
    }
    if (P.type === 'doubleJoker' && D.points === 0) {
        return { winner: 'dealer', multiplier: 10, playerDelta: -10, dealerDelta: +10 };
    }

    // ── 绝对碾压牌型（双鬼 / 天牌） ──────────────
    const isPAbs = P.type === 'doubleJoker' || P.type === 'natural';
    const isDAbs = D.type === 'doubleJoker' || D.type === 'natural';

    if (isPAbs || isDAbs) {
        if (isPAbs && isDAbs) {
            // 都是绝对牌型
            if (P.type === 'doubleJoker' && D.type !== 'doubleJoker') return { winner: 'player', multiplier: P.multiplier, playerDelta: +P.multiplier, dealerDelta: -P.multiplier };
            if (D.type === 'doubleJoker' && P.type !== 'doubleJoker') return { winner: 'dealer', multiplier: D.multiplier, playerDelta: -D.multiplier, dealerDelta: +D.multiplier };
            // 都是同一种（天牌 vs 天牌，或 双鬼 vs 双鬼），比点数
            return _resolveByPoints(P, D);
        }
        if (isPAbs) {
            return { winner: 'player', multiplier: P.multiplier, playerDelta: +P.multiplier, dealerDelta: -P.multiplier };
        }
        return { winner: 'dealer', multiplier: D.multiplier, playerDelta: -D.multiplier, dealerDelta: +D.multiplier };
    }

    // ── 普通比拼：统统只看点数！─────────────────
    return _resolveByPoints(P, D);
}

/**
 * 整局结算：计算所有玩家（非庄家）vs 庄家的账目变化
 * @param {Array} players  [{ playerId, cards, jokerSubs, isDealer }]
 * @returns {Array} [{ playerId, winner, multiplier, playerDelta, dealerDelta }]
 */
function settleAllPlayers(players) {
    const dealer = players.find(p => p.isDealer);
    if (!dealer) return [];

    const results = [];
    for (const p of players) {
        if (p.isDealer) continue;
        const res = compareHands(p.cards, p.jokerSubs, dealer.cards, dealer.jokerSubs);
        results.push({ playerId: p.playerId, ...res });
    }
    return results;
}

module.exports = {
    RANKS,
    SUITS,
    RANK_ORDER,
    HAND_LABEL,
    buildDeck,
    shuffleDeck,
    getEffectiveCards,
    getHandPoints,
    evaluateHand,
    compareHands,
    settleAllPlayers,
};
