// cloudfunctions/settleRound/index.js
// 结算：比牌、记账、更新分数
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// ── 内联 cardGame 核心算法 ──────────────────────────────────────
const RANK_POINT = {
    A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
    '10': 10, J: 10, Q: 10, K: 10,
};
const RANK_ORDER = {
    A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
    '10': 10, J: 11, Q: 12, K: 13,
};
const HAND_LABEL = {
    natural: '天牌', doubleJoker: '双鬼', straightFlush: '同花顺',
    fiveOfAKind: '五雷', straight: '顺子', flush3: '同花三张',
    pair: '对子', flush2: '同花两张', normal: '普通',
};

// 判断两张非鬼牌是否点数相同（10/J/Q/K 均为10点，算对子）
function isPairCards(c1, c2) {
    if (!c1 || !c2) return false;
    if (c1.isJoker && !c1.jokerSubstituted) return false;
    if (c2.isJoker && !c2.jokerSubstituted) return false;
    return (RANK_POINT[c1.rank] || 0) === (RANK_POINT[c2.rank] || 0);
}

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

function getHandPoints(cards, jokerSubs) {
    const effective = getEffectiveCards(cards, jokerSubs);
    const sum = effective.reduce((s, c) => {
        if (c.isJoker && !c.jokerSubstituted) return s;
        return s + (RANK_POINT[c.rank] || 0);
    }, 0);
    return sum % 10;
}

function isThreeCardStraight(effective) {
    const orders = effective.map(c => RANK_ORDER[c.rank]);
    if (orders.some(v => v === undefined)) return false;
    orders.sort((a, b) => a - b);
    if (orders[1] - orders[0] === 1 && orders[2] - orders[1] === 1) return true;
    const high = orders.map(v => v === 1 ? 14 : v).sort((a, b) => a - b);
    return high[1] - high[0] === 1 && high[2] - high[1] === 1;
}

function evaluateHand(cards, jokerSubs) {
    const effective = getEffectiveCards(cards, jokerSubs);
    const n = effective.length;
    const points = getHandPoints(cards, jokerSubs);
    function r(type, multiplier, tier) {
        return { type, multiplier, points, tier, label: HAND_LABEL[type] };
    }
    if (n === 2) {
        if (points === 8 || points === 9) {
            const sameSuit = effective[0].suit === effective[1].suit && effective[0].suit !== 'joker';
            const hasPair = isPairCards(effective[0], effective[1])
                && (RANK_POINT[effective[0].rank] || 0) < 10;
            // 天牌：同花或对子（A~9数字牌） → 2倍，否则1倍
            return r('natural', (sameSuit || hasPair) ? 2 : 1, 4);
        }
        if (cards[0].isJoker && cards[1].isJoker) return r('doubleJoker', 10, 3);
        // 对子：A~9数字牌同点数（RANK_POINT<10）→ 2倍（5+5=0点也算，10/J/Q/K不算）
        if (isPairCards(effective[0], effective[1])
            && (RANK_POINT[effective[0].rank] || 0) < 10) return r('pair', 2, 2);
        if (effective[0].suit === effective[1].suit && effective[0].suit !== 'joker') return r('flush2', 2, 2);
        return r('normal', 1, 1);
    }
    if (n === 3) {
        const sameSuit3 = effective.every(c => c.suit === effective[0].suit && c.suit !== 'joker');
        const straight3 = isThreeCardStraight(effective);
        if (sameSuit3 && straight3) return r('straightFlush', 8, 3);
        const ranks = effective.map(c => c.rank);
        if (!ranks.includes('Joker') && ranks[0] === ranks[1] && ranks[1] === ranks[2]) return r('fiveOfAKind', 5, 3);
        if (straight3) return r('straight', 4, 3);
        if (sameSuit3) return r('flush3', 3, 2);
        return r('normal', 1, 1);
    }
    return r('normal', 1, 1);
}


function compareHands(pCards, pSubs, dCards, dSubs) {
    const P = evaluateHand(pCards, pSubs);
    const D = evaluateHand(dCards, dSubs);

    // ── 第一梯队：双鬼 ──────────────────────────────────────────
    const pIsJoker = P.type === 'doubleJoker';
    const dIsJoker = D.type === 'doubleJoker';
    if (pIsJoker || dIsJoker) {
        if (dIsJoker && P.points === 0) return { winner: 'player', multiplier: 10, playerDelta: +10, dealerDelta: -10 };
        if (pIsJoker && D.points === 0) return { winner: 'dealer', multiplier: 10, playerDelta: -10, dealerDelta: +10 };
        if (pIsJoker && dIsJoker) return { winner: 'draw', multiplier: 0, playerDelta: 0, dealerDelta: 0 };
        if (pIsJoker) return { winner: 'player', multiplier: 10, playerDelta: +10, dealerDelta: -10 };
        return { winner: 'dealer', multiplier: 10, playerDelta: -10, dealerDelta: +10 };
    }

    // ── 第二梯队：天牌克所有普通牌 ──────────────────────────────
    const pIsNatural = P.type === 'natural';
    const dIsNatural = D.type === 'natural';
    if (pIsNatural || dIsNatural) {
        if (pIsNatural && dIsNatural) {
            // 天牌 vs 天牌：只比点数，点数相同则平局（不看倍率）
            if (P.points > D.points) return { winner: 'player', multiplier: P.multiplier, playerDelta: +P.multiplier, dealerDelta: -P.multiplier };
            if (D.points > P.points) return { winner: 'dealer', multiplier: D.multiplier, playerDelta: -D.multiplier, dealerDelta: +D.multiplier };
            return { winner: 'draw', multiplier: 0, playerDelta: 0, dealerDelta: 0 };
        }
        if (pIsNatural) return { winner: 'player', multiplier: P.multiplier, playerDelta: +P.multiplier, dealerDelta: -P.multiplier };
        return { winner: 'dealer', multiplier: D.multiplier, playerDelta: -D.multiplier, dealerDelta: +D.multiplier };
    }

    // ── 第三梯队：高倍率（>= 4倍：同花顺8、五雷5、顺子4）── 比倍率 ──
    const pIsHigh = P.multiplier >= 4;
    const dIsHigh = D.multiplier >= 4;
    if (pIsHigh || dIsHigh) {
        if (P.multiplier > D.multiplier) return { winner: 'player', multiplier: P.multiplier, playerDelta: +P.multiplier, dealerDelta: -P.multiplier };
        if (D.multiplier > P.multiplier) return { winner: 'dealer', multiplier: D.multiplier, playerDelta: -D.multiplier, dealerDelta: +D.multiplier };
        return { winner: 'draw', multiplier: 0, playerDelta: 0, dealerDelta: 0 };
    }

    // ── 第四梯队：低倍率（1~3倍：普通、同花）── 纯比点数 ──────────
    if (P.points > D.points) return { winner: 'player', multiplier: P.multiplier, playerDelta: +P.multiplier, dealerDelta: -P.multiplier };
    if (D.points > P.points) return { winner: 'dealer', multiplier: D.multiplier, playerDelta: -D.multiplier, dealerDelta: +D.multiplier };
    return { winner: 'draw', multiplier: 0, playerDelta: 0, dealerDelta: 0 };
}

// ── 主函数 ────────────────────────────────────────────────────────
exports.main = async (event, context) => {
    const openId = context.OPENID;
    const { roomCode } = event;
    if (!roomCode) return { success: false, error: 'MISSING_ROOM_CODE' };

    try {
        // 1. 查询结算中的轮次
        const roundRes = await db.collection('rounds')
            .where({ roomCode, status: 'settling' })
            .get();
        if (!roundRes.data.length) return { success: false, error: 'NO_SETTLING_ROUND' };
        const round = roundRes.data[0];

        // 2. 校验调用者是房主或庄家，或是系统自动结算
        const playerRes = await db.collection('players').where({ roomCode }).get();
        const players = playerRes.data;
        if (!event.autoSettle) {
            const caller = players.find(p => p.openId === openId)
                || (event.playerId ? players.find(p => p._id === event.playerId) : null);
            if (!caller) return { success: false, error: 'PLAYER_NOT_FOUND' };
            const isAuthorized = caller.isOwner || caller._id === round.dealerPlayerId;
            if (!isAuthorized) return { success: false, error: 'NOT_AUTHORIZED' };
        }

        // 3. 获取所有玩家手牌（云函数可读所有，不受 _openid 限制）
        const handsRes = await db.collection('player_hands')
            .where({ roomCode, roundNumber: round.roundNumber })
            .get();
        const hands = handsRes.data;

        // 4. [功能3] 结算前校验：检查是否有鬼牌未指定替代牌
        const unsetJokerPlayers = [];
        for (const hand of hands) {
            const cards = hand.cards || [];
            const jokerSubs = hand.jokerSubs || {};
            for (let idx = 0; idx < cards.length; idx++) {
                const card = cards[idx];
                if (card.isJoker && !jokerSubs[String(idx)]) {
                    // 找到该玩家昵称
                    const p = players.find(pl => pl._id === hand.playerId);
                    unsetJokerPlayers.push(p ? p.nickname : '未知玩家');
                    break; // 每人最多报一次
                }
            }
        }
        if (unsetJokerPlayers.length > 0) {
            // [功能4] 将未指定鬼牌的错误写入 round 文档的 globalAlert，触发全屏广播
            await db.collection('rounds').doc(round._id).update({
                data: {
                    globalAlert: {
                        type: 'JOKER_NOT_SET',
                        nicknames: unsetJokerPlayers,
                        id: Date.now()
                    }
                }
            });
            return {
                success: false,
                error: 'JOKER_NOT_SET',
                nicknames: unsetJokerPlayers,
            };
        }

        // 4.5 倒计时逻辑：给前端 3 秒时间播放全屏倒计时动画
        if (!round.countdownEndTime) {
            // 设置倒计时结束时间为当前时间 + 3秒
            const countdownEndTime = Date.now() + 3000;
            await db.collection('rounds').doc(round._id).update({
                data: { countdownEndTime }
            });
            // 在云端阻塞 3 秒钟
            await new Promise(resolve => setTimeout(resolve, 3000));
            // 唤醒后重新查询有没有被别的并发请求结算抢夺
            const latestRoundRes = await db.collection('rounds').doc(round._id).get();
            if (!latestRoundRes.data || latestRoundRes.data.status === 'settled') {
                return { success: true, message: '已被其他请求结算' };
            }
        } else {
            // 如果已经有倒计时时间，如果是其他并发调用，只需计算还剩多久然后去睡即可
            const now = Date.now();
            if (now < round.countdownEndTime) {
                await new Promise(resolve => setTimeout(resolve, round.countdownEndTime - now));
                const latestRoundRes = await db.collection('rounds').doc(round._id).get();
                if (!latestRoundRes.data || latestRoundRes.data.status === 'settled') {
                    return { success: true, message: '已被其他请求结算' };
                }
            }
        }

        // 5. 找庄家手牌（庄家始终 handIndex=0）
        const dealerHand = hands.find(h => h.playerId === round.dealerPlayerId && (h.handIndex ?? 0) === 0);
        if (!dealerHand) return { success: false, error: 'DEALER_HAND_NOT_FOUND' };

        // 6. 比牌 & 计算账目（支持多组手牌）
        const dealerEval = evaluateHand(dealerHand.cards, dealerHand.jokerSubs);
        let dealerTotalDelta = 0;
        // 按 playerId 分组闲家手牌
        const playerHandsMap = {};
        for (const hand of hands) {
            if (hand.playerId === round.dealerPlayerId) continue;
            if (!playerHandsMap[hand.playerId]) playerHandsMap[hand.playerId] = [];
            playerHandsMap[hand.playerId].push(hand);
        }

        const results = [];
        for (const [pid, pHands] of Object.entries(playerHandsMap)) {
            let playerTotalDelta = 0;
            const handDetails = [];
            for (const hand of pHands) {
                const cmp = compareHands(hand.cards, hand.jokerSubs, dealerHand.cards, dealerHand.jokerSubs);
                const playerEval = evaluateHand(hand.cards, hand.jokerSubs);
                playerTotalDelta += cmp.playerDelta;
                dealerTotalDelta += cmp.dealerDelta;
                handDetails.push({
                    handIndex: hand.handIndex ?? 0,
                    cards: hand.cards,
                    jokerSubs: hand.jokerSubs,
                    handEval: playerEval.label,
                    points: playerEval.points,
                    winner: cmp.winner,
                    multiplier: cmp.multiplier,
                    playerDelta: cmp.playerDelta,
                });
            }
            results.push({
                playerId: pid,
                hands: handDetails,                   // 每组的详细结果
                playerDelta: playerTotalDelta,         // 所有组合并后的总盈亏
                // 向下兼容：倴展示用第 0 组信息
                cards: handDetails[0]?.cards,
                jokerSubs: handDetails[0]?.jokerSubs,
                handEval: handDetails[0]?.handEval,
                points: handDetails[0]?.points,
                winner: handDetails[0]?.winner,
                multiplier: handDetails[0]?.multiplier,
            });
        }

        // 7. 批量更新玩家积分（_.inc 原子递增）
        const scoreUpdates = [];
        for (const r of results) {
            if (r.playerDelta !== 0) {
                scoreUpdates.push(
                    db.collection('players').doc(r.playerId).update({
                        data: { score: _.inc(r.playerDelta) },
                    })
                );
            }
        }
        if (dealerTotalDelta !== 0) {
            scoreUpdates.push(
                db.collection('players').doc(round.dealerPlayerId).update({
                    data: { score: _.inc(dealerTotalDelta) },
                })
            );
        }
        await Promise.all(scoreUpdates);

        // 8. 写入 score_logs
        const now = db.serverDate();
        const logDocs = [];
        for (const r of results) {
            if (r.playerDelta !== 0) {
                logDocs.push({ roomCode, roundNumber: round.roundNumber, playerId: r.playerId, scoreChange: r.playerDelta, type: r.playerDelta > 0 ? 'win' : 'lose', status: 'active', createdAt: now });
            }
        }
        if (dealerTotalDelta !== 0) {
            logDocs.push({ roomCode, roundNumber: round.roundNumber, playerId: round.dealerPlayerId, scoreChange: dealerTotalDelta, type: dealerTotalDelta > 0 ? 'win' : 'lose', status: 'active', createdAt: now });
        }
        await Promise.all(logDocs.map(doc => db.collection('score_logs').add({ data: doc })));

        // 9. 构建 settleSnapshot（[功能1] 写入 rounds 文档，供所有人 watch 后读取）
        const dealerHandInfo = {
            cards: dealerHand.cards,
            jokerSubs: dealerHand.jokerSubs,
            handEval: dealerEval.label,
            points: dealerEval.points,
            totalDelta: dealerTotalDelta,
        };
        const settleSnapshot = {
            dealerPlayerId: round.dealerPlayerId,
            dealerHand: dealerHandInfo,
            results,
        };

        // 10. 更新轮次状态为 settled，并写入 settleSnapshot
        await db.collection('rounds').doc(round._id).update({
            data: { status: 'settled', settledAt: db.serverDate(), settleSnapshot },
        });

        // 11. 返回结果（供结算方直接使用，与 settleSnapshot 内容一致）
        return {
            success: true,
            roundNumber: round.roundNumber,
            results,
            dealerPlayerId: round.dealerPlayerId,
            dealerHand: dealerHandInfo,
        };
    } catch (err) {
        console.error('[settleRound]', err);
        return { success: false, error: String(err.message || err) };
    }
};
