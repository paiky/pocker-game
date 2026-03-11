// pages/game/game.js
const app = getApp();

let db = null;
try { db = wx.cloud.database(); } catch (e) { }

// ── 辅助 ──
function scoreText(s) { return s > 0 ? '+' + s : String(s || 0); }
function scoreColor(s) { return s > 0 ? '#52c41a' : s < 0 ? '#ff4d4f' : '#f0e6cc'; }

// 玩家专属颜色（按 seat 取余）
const SEAT_COLORS = ['#c0392b', '#2471a3', '#7d3c98', '#1e8449', '#d68910', '#17a589', '#884ea0', '#1a5276'];

function fmt(p) {
    return {
        ...p,
        initial: (p.nickname || '匿').charAt(0),
        scoreText: scoreText(p.score || 0),
        scoreColor: scoreColor(p.score || 0),
        color: p.color || SEAT_COLORS[(p.seat || 0) % SEAT_COLORS.length],
    };
}

function cardBacks(n) {
    const count = Math.min(n || 2, 5);
    const step = count <= 1 ? 0 : 12 / (count - 1);
    return Array.from({ length: count }, (_, i) => ({
        rot: (count === 1 ? 0 : -6 + step * i).toFixed(1),
        delay: i * 80,
    }));
}

/**
 * 圆桌布局算法
 * ─────────────────────────────────────────────────────────────
 * 在调用此函数前，已经将 opponents 按"逆时针从我出发的顺序"排好：
 *   opponents[0] = 我右边第一个（右下角），
 *   opponents[1] = 右上角……
 *   opponents[n-1] = 我左边第一个（左下角）
 *
 * 规律（n = 对手数量）：
 *   n 为偶：左右各 n/2，无顶部
 *   n 为奇：左右各 floor(n/2)，顶部 1 人
 *
 * WXML zone-right / zone-left 从上到下渲染 → right 数组须反转（顶部优先）
 */
function computeLayout(opponents) {
    const n = opponents.length;
    if (n === 0) return { top: [], left: [], right: [] };
    if (n === 1) return { top: [opponents[0]], left: [], right: [] };

    const hasTop = n % 2 === 1;
    const sideCount = Math.floor(n / 2);

    // 逆时针分配：右侧(0..sideCount-1) → 顶部 → 左侧(sideCount+hasTop..n-1)
    const rightOpps = opponents.slice(0, sideCount);       // 底→顶排列
    const topOpps = hasTop ? [opponents[sideCount]] : [];
    const leftOpps = opponents.slice(sideCount + (hasTop ? 1 : 0)); // 顶→底

    return {
        top: topOpps,
        left: leftOpps,               // 已是顶→底顺序，WXML 直接用
        right: rightOpps.slice().reverse(), // 反转为顶→底顺序，WXML 才对
    };
}

/**
 * 把 allPlayers 按 seat 旋转，让 myPlayerId 对应的玩家排到第 0 位
 * 返回 [myPlayer, ...opponents(逆时针顺序)]
 */
function rotatePlayers(allPlayers, myPlayerId) {
    // 按 seat 升序排列组成圆桌
    const sorted = [...allPlayers].sort((a, b) => (a.seat || 0) - (b.seat || 0));
    const myIdx = sorted.findIndex(p => p._id === myPlayerId);
    if (myIdx === -1) return { me: null, opponents: sorted };

    // 旋转：我在下，顺时针方向（数组索引增大方向）是 "我的左边"
    // 为使逆时针方向先出现在右侧，我们取 "reversed" 再 slice
    // 等效：在原始圆中，从我出发往前（索引减小）是逆时针
    //       opponents[0] = sorted[(myIdx - 1 + n) % n]，依次逆时针
    const n = sorted.length;
    const opponents = [];
    for (let i = 1; i < n; i++) {
        opponents.push(sorted[(myIdx + n - i) % n]); // 逆时针方向
    }
    return { me: sorted[myIdx], opponents };
}

Page({
    data: {
        roomCode: '',
        nickname: '',
        playerId: '',
        openId: '',

        isBalanced: true,
        deckCount: 52,
        potAmount: 0,

        opponents: [],
        myPlayer: { nickname: '我', scoreText: '0', scoreColor: '#f0e6cc', initial: '我' },
        myCards: [
            { id: 'c1', value: 'A', suit: '♠', isRed: false, selected: false, rot: '-6', delay: 0 },
            { id: 'c2', value: 'K', suit: '♥', isRed: true, selected: false, rot: '6', delay: 100 },
        ],
        layout: { top: [], left: [], right: [] },

        panelOpen: true,

        quickAmounts: [
            { val: 50, label: '¥50' },
            { val: 100, label: '¥100' },
            { val: 200, label: '¥200' },
            { val: 500, label: '¥500' },
            { val: -1, label: '自定义' },
        ],
        selectedAmount: 100,
        inputAmount: '100',

        // 飘字动画
        showFloat: false,
        floatText: '',
        floatType: '',

        // 流水弹窗
        showLedger: false,
        ledgerList: [],

        // ── 游戏轮次状态 ──
        roundStatus: 'idle',        // 'idle'|'drawing'|'settling'|'settled'
        roundNumber: 0,
        currentDrawPlayerId: '',    // 当前轮到摸牌的玩家 ID
        dealerPlayerId: '',         // 庄家玩家 ID
        drawCountdown: 0,           // 摸牌倒计时（秒）

        // ── 我的私牌（从 player_hands 集合获取，安全规则保护） ──
        myHand: [],                 // 第 0 组手牌（单组兼容）
        myHands: [],                // 每组手牌数据 [{handIndex, cards, jokerSubs, ...}]
        myHandGroups: [],           // 每组展示计算属性（绑定到 WXML）
        myJokerSubs: {},            // 第 0 组鬼牌替代
        myHandRevealed: false,
        myHandCount: 1,             // 玩家选择的组数（1~3）

        // ── 手动记账开关 ──
        manualAccountingEnabled: false,

        // ── 鬼牌选择弹窗 ──
        showJokerPicker: false,
        jokerPickerCardIndex: -1,
        jokerPickerHandIndex: 0,    // 当前打开鬼牌弹窗对应的组

        showDrawConfirm: false,
        drawConfirmInfo: null, // { label, deckIndex, handGroupIndex }

        // [功能3] 倒计时动画
        globalCountdownText: '', // '3', '2', '1', 或空

        currentDrawHandIndex: 0,    // 当前轮到摸牌的 handIndex

        // ── 本轮结算结果弹窗 ──
        showSettleResult: false,
        settleResults: [],          // [{playerId,nickname,winner,multiplier,playerDelta,handEval,cards}]
        settleDealer: null,         // {totalDelta,handEval,cards}
        myHandDisplay: [],           // 处理后的手牌展示数据（含鬼牌替换、isRed 等计算属性）
        countdownPct: 100,           // 倒计时进度条宽度百分比（0-100 整数）
        settleCountdown: 0,          // 战报弹窗开始新局倒计时

        // ── 修改昵称弹窗 ──
        showNicknameDialog: false,
        nicknameInput: '',
        keyboardHeight: 0,
    },

    onLoad(options) {
        const roomCode = options.roomCode || '';
        const nickname = decodeURIComponent(options.nickname || '');
        const playerId = options.playerId || '';

        this.setData({ roomCode, nickname, playerId });

        wx.setKeepScreenOn({ keepScreenOn: true });

        if (!db) return;

        // 直接启动监听和心跳，不再依赖 openId
        this._initWatcher();
        this._startHeartbeat();
        this._watchRound();
        this._watchRoom();
        // 首次进入立即主动拉取房间数据（不等 watch 就绪）
        this._fetchRoomOnce();
    },

    onUnload() {
        this._closeWatcher();
        this._stopHeartbeat();
        this._closeRoundWatcher();
        this._stopCountdown();
        wx.setKeepScreenOn({ keepScreenOn: false });
    },

    // ── 监听数据 ──
    _initWatcher() {
        const { roomCode } = this.data;
        if (!roomCode) return;

        // 1. 立即拉一次初始数据（不等 watch 就绪）
        this._fetchPlayersOnce();

        // 2. 尝试实时 watch（真机可能失败，失败后自动降级轮询）
        this._watchAborted = false;
        try {
            this.watcher = db.collection('players')
                .where({ roomCode })
                .watch({
                    onChange: (snapshot) => {
                        const allPlayers = snapshot.docs;
                        if (!allPlayers || allPlayers.length === 0) return;
                        this._applySnapshot(allPlayers);
                        // watch 正常工作，停止轮询 fallback
                        if (this._pollTimer) {
                            clearInterval(this._pollTimer);
                            this._pollTimer = null;
                        }
                    },
                    onError: (err) => {
                        console.warn('[game] watch 失败，降级到轮询模式', err.errCode);
                        this.watcher = null;
                        this._startPolling();
                    }
                });
        } catch (e) {
            console.warn('[game] watch 初始化异常，降级到轮询模式', e);
            this._startPolling();
        }
    },

    /** 主动拉一次 players 数据（用于初始化 & 轮询 fallback）*/
    async _fetchPlayersOnce() {
        try {
            const res = await db.collection('players')
                .where({ roomCode: this.data.roomCode })
                .get();
            console.log('[game] fetchOnce 返回', res.data.length, '条记录',
                res.data.map(p => p.nickname + '(' + p.score + ')').join(', '));
            if (res.data && res.data.length > 0) {
                this._applySnapshot(res.data);
            }
        } catch (e) {
            console.error('[game] fetchPlayersOnce 失败', e.errMsg || e);
        }
    },

    /** 降级轮询：每3秒拉一次数据 */
    _startPolling() {
        if (this._pollTimer || this._watchAborted) return;
        console.log('[game] 已启用3秒轮询模式');
        this._fetchPlayersOnce();
        this._pollTimer = setInterval(() => {
            this._fetchPlayersOnce();
        }, 3000);
    },

    /** 将 snapshot 数据应用到页面 data */
    _applySnapshot(allPlayers) {
        const myPlayerId = this.data.playerId;
        if (!myPlayerId) return;

        // 1. 圆桌旋转：按 seat 排序，我移到 index 0，其余按逆时针排列
        const { me, opponents: rawOpponents } = rotatePlayers(allPlayers, myPlayerId);

        // ── 调试日志（稳定后可删除）──
        console.log('[game] applySnapshot | 总玩家:', allPlayers.length,
            '| myPlayerId:', myPlayerId,
            '| me:', me ? (me.nickname + ' score=' + me.score) : 'NULL ❌（未找到我的记录）',
            '| opponents:', rawOpponents.length);

        // 2. 格式化自己
        const { dealerPlayerId, currentDrawPlayerId } = this.data;
        const myPlayer = me ? {
            ...fmt(me),
            isDealer: me._id === dealerPlayerId,
        } : this.data.myPlayer;

        // 3. 过滤并格式化对手（过滤离线超 2 小时的）
        const now = Date.now();
        const opponents = rawOpponents
            .filter(p => {
                const lastActive = p.lastActiveAt ? p.lastActiveAt.getTime() : now;
                return now - lastActive < 2 * 60 * 60 * 1000;
            })
            .map(p => {
                const isDealer = p._id === dealerPlayerId;
                // 庄家强制为 1 组，非庄家从数据库读取 (默认 1)
                const handCount = isDealer ? 1 : (p.handCount || 1);
                // 初始空闲状态强制每组2张牌；否则显示真实总牌数
                const totalCards = (this.data.roundStatus === 'idle' || this.data.roundStatus === undefined || p.cardCount === undefined)
                    ? (handCount * 2)
                    : p.cardCount;
                const cardsPerHand = Math.floor(totalCards / handCount);
                const extraCards = totalCards % handCount;
                const hands = [];
                for (let i = 0; i < handCount; i++) {
                    // Distribute extra cards to earlier hands
                    const cCount = cardsPerHand + (i < extraCards ? 1 : 0);
                    const revealedCards = p.revealedHands ? p.revealedHands[String(i)] : null;
                    hands.push({ handIndex: i, backs: cardBacks(cCount), revealedCards });
                }

                return {
                    ...fmt(p),
                    cardCount: totalCards,
                    handCount,
                    hands,
                    isDealer,
                    isCurrentDrawer: p._id === currentDrawPlayerId,
                };
            });

        // 4. 账目平衡检查
        const totalScore = allPlayers.reduce((s, p) => s + (p.score || 0), 0);
        const isBalanced = totalScore === 0;

        // 缓存，供 dealerPlayerId 变更后重新渲染庄家角标
        this._lastPlayers = allPlayers;

        this.setData({
            myPlayer,
            opponents,
            layout: computeLayout(opponents),
            isBalanced,
            // [功能4] deckCount 由 _applyRoundSnapshot 从 remainingDeck 实时更新
            // idle 状态（无局）时显示 54（完整牌堆）
            ...(this.data.roundStatus === 'idle' ? { deckCount: 54 } : {}),
        });
    },

    _closeWatcher() {
        this._watchAborted = true;
        if (this.watcher) {
            try { this.watcher.close(); } catch (e) { /* 真机有时会抛 closeSocket 错，忽略 */ }
            this.watcher = null;
        }
        if (this._pollTimer) {
            clearInterval(this._pollTimer);
            this._pollTimer = null;
        }
    },

    // ── 心跳 ──
    _startHeartbeat() {
        // 首次立即调用
        wx.cloud.callFunction({ name: 'heartbeat', data: { roomCode: this.data.roomCode, playerId: this.data.playerId } }).catch(() => { });

        this.hbTimer = setInterval(() => {
            wx.cloud.callFunction({
                name: 'heartbeat',
                data: { roomCode: this.data.roomCode, playerId: this.data.playerId }
            }).catch(err => console.error(err));
        }, 30000); // 30s
    },
    _stopHeartbeat() {
        if (this.hbTimer) clearInterval(this.hbTimer);
    },

    // ── 轮次监听（rounds 集合）────────────────────────────────────
    _watchRound() {
        const { roomCode } = this.data;
        if (!roomCode || !db) return;
        this._fetchRoundOnce();
        this._roundWatchAborted = false;
        try {
            this.roundWatcher = db.collection('rounds')
                .where({ roomCode })
                .watch({
                    onChange: (snapshot) => {
                        if (!snapshot.docs.length) return;
                        const round = [...snapshot.docs]
                            .sort((a, b) => (b.roundNumber || 0) - (a.roundNumber || 0))[0];
                        this._applyRoundSnapshot(round);
                        if (this._roundPollTimer) {
                            clearInterval(this._roundPollTimer);
                            this._roundPollTimer = null;
                        }
                    },
                    onError: (err) => {
                        console.warn('[game] rounds watch失败，降级轮询', err);
                        this.roundWatcher = null;
                        this._startRoundPolling();
                    },
                });
        } catch (e) {
            console.warn('[game] rounds watch初始化失败', e);
            this._startRoundPolling();
        }
    },

    async _fetchRoundOnce() {
        if (!db) return;
        try {
            const res = await db.collection('rounds')
                .where({ roomCode: this.data.roomCode })
                .orderBy('roundNumber', 'desc')
                .limit(1)
                .get();
            if (res.data.length > 0) this._applyRoundSnapshot(res.data[0]);
        } catch (e) {
            console.error('[game] fetchRoundOnce失败', e);
        }
    },

    _startRoundPolling() {
        if (this._roundPollTimer || this._roundWatchAborted) return;
        this._fetchRoundOnce();
        this._roundPollTimer = setInterval(() => this._fetchRoundOnce(), 3000);
    },

    _applyRoundSnapshot(round) {
        if (!round) return;
        const { status, currentDrawIndex, drawOrder, dealerPlayerId, roundNumber, drawTimeoutSeconds } = round;
        const drawTimeoutAt = round.drawTimeoutAt;
        // 兼容新格式 {playerId, handIndex} 和旧格式 string
        const currentDrawEntry = (status === 'drawing' && drawOrder && currentDrawIndex < drawOrder.length)
            ? drawOrder[currentDrawIndex] : null;
        const currentDrawPlayerId = currentDrawEntry
            ? (typeof currentDrawEntry === 'string' ? currentDrawEntry : currentDrawEntry.playerId)
            : '';
        const currentDrawHandIndex = currentDrawEntry
            ? (typeof currentDrawEntry === 'string' ? 0 : (currentDrawEntry.handIndex ?? 0))
            : 0;

        // [功能4] 实时牌堆数量：直接读 remainingDeck 长度
        const deckCount = Array.isArray(round.remainingDeck)
            ? round.remainingDeck.length
            : this.data.deckCount;

        const prevRoundNumber = this.data.roundNumber;
        const prevStatus = this.data.roundStatus;
        this.setData({
            roundStatus: status || 'idle',
            roundNumber: roundNumber || 0,
            currentDrawPlayerId,
            currentDrawHandIndex,
            dealerPlayerId: dealerPlayerId || this.data.dealerPlayerId,
            deckCount,
        });

        // [功能4] 处理全屏广播（如鬼牌未指定）
        if (round.globalAlert) {
            if (this._lastAlertId !== round.globalAlert.id) {
                this._lastAlertId = round.globalAlert.id;
                if (round.globalAlert.type === 'JOKER_NOT_SET') {
                    const names = (round.globalAlert.nicknames || []).join('、');
                    wx.showToast({
                        title: `${names}未指定鬼牌，请等待其选牌`,
                        icon: 'none',
                        duration: 3500,
                    });
                }
            }
        }

        // 是否轮到我摸牌 → 启动倒计时
        const isMyTurn = status === 'drawing' && currentDrawPlayerId === this.data.playerId;
        if (isMyTurn) {
            this._startCountdown(drawTimeoutSeconds || 30, drawTimeoutAt);
        } else {
            this._stopCountdown();
        }
        // 重新计算每组的 isMyTurn（轮次推进时需刷新）
        if (this.data.myHandGroups && this.data.myHandGroups.length > 0) {
            this._buildHandDisplay();
        }

        // ---------------- [功能3] 全屏倒计时检测 ----------------
        if (round.countdownEndTime) {
            // 如果后端下发了 countdownEndTime，说明结算即将开始，启动本地倒计时
            const timeLeft = round.countdownEndTime - Date.now();
            if (timeLeft > 0 && !this._globalCountdownTimer) {
                this.setData({ globalCountdownText: Math.ceil(timeLeft / 1000).toString() });
                this._globalCountdownTimer = setInterval(() => {
                    const remain = round.countdownEndTime - Date.now();
                    if (remain <= 0) {
                        clearInterval(this._globalCountdownTimer);
                        this._globalCountdownTimer = null;
                        this.setData({ globalCountdownText: '' });
                    } else {
                        const sec = Math.ceil(remain / 1000).toString();
                        if (this.data.globalCountdownText !== sec) {
                            this.setData({ globalCountdownText: sec });
                        }
                    }
                }, 200);
            }
        } else {
            // 如果没有，或者已经被清空（比如真正进入 settled 状态被覆写），则停止
            if (this._globalCountdownTimer) {
                clearInterval(this._globalCountdownTimer);
                this._globalCountdownTimer = null;
                this.setData({ globalCountdownText: '' });
            }
        }
        // ----------------------------------------------------

        // 进入结算或新一轮开始 → 拉取自己的私牌
        if (status === 'drawing' && roundNumber !== prevRoundNumber) {
            this._fetchMyHand(roundNumber);
        }
        if (status === 'settling' || status === 'settled') {
            this._fetchMyHand(roundNumber);
        }

        // [功能1] settled 且有快照 → 所有玩家自动弹出战报
        // 不再强制要求 prevStatus !== 'settled'，只要没在显示战报就弹
        if (status === 'settled' && round.settleSnapshot && !this.data.showSettleResult) {
            this._showSettleFromSnapshot(round.settleSnapshot);
        }

        // [功能1] 如果已经切到别人的新一局，但本地还滞留在战报页，自动关掉战报
        if (status === 'drawing' && this.data.showSettleResult && roundNumber !== prevRoundNumber) {
            this.setData({ showSettleResult: false });
        }
    },

    /** [功能1] 从 rounds.settleSnapshot 构建并弹出战报（所有玩家通用） */
    _showSettleFromSnapshot(snapshot) {
        if (!snapshot) return;
        // 如果战报已经在显示，不重复弹
        if (this.data.showSettleResult) return;
        const playerMap = {};
        [this.data.myPlayer, ...this.data.opponents].forEach(p => {
            if (p && p._id) playerMap[p._id] = p.nickname;
        });
        let settleResults = (snapshot.results || []).map(r => ({
            ...r,
            nickname: playerMap[r.playerId] || '未知',
            // [修复4] 把 points 补上
            points: r.points || 0,
        }));

        // 排列顺序：确保自己（非庄家）优先排在上方，其他人依次
        settleResults.sort((a, b) => {
            if (a.playerId === this.data.playerId) return -1;
            if (b.playerId === this.data.playerId) return 1;
            return 0;
        });

        this.setData({
            showSettleResult: true,
            settleCountdown: 5,
            settleResults,
            // [修复4] 确保庄家 points 也在
            settleDealer: snapshot.dealerHand ? {
                ...snapshot.dealerHand,
                points: snapshot.dealerHand.points || 0,
            } : null,
        });
        // 5秒倒计时
        if (this._settleCountdownTimer) clearInterval(this._settleCountdownTimer);
        this._settleCountdownTimer = setInterval(() => {
            const cur = this.data.settleCountdown;
            if (cur <= 1) {
                clearInterval(this._settleCountdownTimer);
                this._settleCountdownTimer = null;
                this.setData({ settleCountdown: 0 });
            } else {
                this.setData({ settleCountdown: cur - 1 });
            }
        }, 1000);
    },

    _closeRoundWatcher() {
        this._roundWatchAborted = true;
        if (this.roundWatcher) {
            try { this.roundWatcher.close(); } catch (e) { }
            this.roundWatcher = null;
        }
        if (this._roundPollTimer) {
            clearInterval(this._roundPollTimer);
            this._roundPollTimer = null;
        }
    },

    // ── 房间监听（rooms 集合，感知庄家变更 & 手动记账开关）────────
    _watchRoom() {
        const { roomCode } = this.data;
        if (!roomCode || !db) return;
        try {
            this.roomWatcher = db.collection('rooms')
                .where({ roomCode })
                .watch({
                    onChange: (snapshot) => {
                        if (!snapshot.docs.length) return;
                        this._applyRoomData(snapshot.docs[0]);
                    },
                    onError: () => { },
                });
        } catch (e) {
            console.warn('[game] rooms watch失败', e);
        }
    },

    async _fetchRoomOnce() {
        if (!db) return;
        try {
            const res = await db.collection('rooms')
                .where({ roomCode: this.data.roomCode })
                .limit(1)
                .get();
            if (res.data.length > 0) this._applyRoomData(res.data[0]);
        } catch (e) {
            console.warn('[game] fetchRoomOnce失败', e);
        }
    },

    _applyRoomData(room) {
        if (!room) return;
        const updates = {
            manualAccountingEnabled: room.manualAccountingEnabled || false,
        };
        if (room.dealerPlayerId) updates.dealerPlayerId = room.dealerPlayerId;
        this.setData(updates);
        // dealer 更新后重新渲染角标
        if (this._lastPlayers) this._applySnapshot(this._lastPlayers);
    },

    // ── 私牌获取（拉取所有组的手牌，支持多组）────────
    async _fetchMyHand(roundNumber) {
        if (!db) return;
        const myPlayerId = this.data.playerId;
        if (!myPlayerId) return;
        try {
            const res = await db.collection('player_hands')
                .where({
                    roomCode: this.data.roomCode,
                    playerId: myPlayerId,
                    roundNumber: roundNumber || this.data.roundNumber,
                })
                .orderBy('handIndex', 'asc')
                .get();
            if (res.data.length > 0) {
                // 多组手牌：按 handIndex 升序存储
                const myHands = res.data.map(h => ({
                    handIndex: h.handIndex ?? 0,
                    cards: h.cards || [],
                    jokerSubs: h.jokerSubs || {},
                    isRevealed: h.isRevealed || false,
                    hasActed: h.hasActed || false,
                }));
                // 单组向下兼容：保留 myHand / myJokerSubs 指向第 0 组
                const first = myHands[0];
                this.setData({
                    myHands,
                    myHand: first.cards,
                    myJokerSubs: first.jokerSubs,
                    myHandRevealed: myHands.some(h => h.isRevealed),
                });
                this._buildHandDisplay();
            }
        } catch (e) {
            console.error('[game] fetchMyHand失败', e);
        }
    },

    // ── 手牌展示数据构建（支持多组）─────
    _buildHandDisplay() {
        const { myHands, currentDrawPlayerId, currentDrawHandIndex, playerId, roundStatus } = this.data;
        const ROTS = ['-5', '5', '-2'];
        if (!myHands || myHands.length === 0) {
            // 单组兼容：用旧 myHand 构建
            const { myHand, myJokerSubs } = this.data;
            const handDisplay = (myHand || []).map((card, idx) => {
                const jokerSub = (myJokerSubs && myJokerSubs[String(idx)]) || null;
                return {
                    ...card, cardIndex: idx, animKey: this.data.roundNumber + '-0-' + idx,
                    isRed: !card.isJoker && (card.suit === '♥' || card.suit === '♦'),
                    jokerSub, hasJokerSub: !!jokerSub, rot: ROTS[idx] || '0', handIndex: 0
                };
            });
            this.setData({ myHandGroups: [{ handIndex: 0, handDisplay, isMyTurn: roundStatus === 'drawing' && currentDrawPlayerId === playerId && currentDrawHandIndex === 0 }] });
            return;
        }
        const myHandGroups = myHands.map(h => {
            const isMyTurn = roundStatus === 'drawing'
                && currentDrawPlayerId === playerId
                && currentDrawHandIndex === h.handIndex;
            const handDisplay = h.cards.map((card, idx) => {
                const jokerSub = (h.jokerSubs && h.jokerSubs[String(idx)]) || null;
                const isRevealed = Array.isArray(h.revealedIndexes) ? h.revealedIndexes.includes(idx) : false;
                return {
                    ...card, cardIndex: idx,
                    animKey: this.data.roundNumber + '-' + h.handIndex + '-' + idx,
                    isRed: !card.isJoker && (card.suit === '♥' || card.suit === '♦'),
                    jokerSub, hasJokerSub: !!jokerSub, rot: ROTS[idx] || '0',
                    handIndex: h.handIndex,
                    isRevealed
                };
            });
            return { handIndex: h.handIndex, handDisplay, isMyTurn, hasActed: h.hasActed };
        });
        this.setData({ myHandGroups });
    },

    // ── 摸牌倒计时（当前玩家限时） ─────────────────────────────────
    _startCountdown(totalSeconds, timeoutAt) {
        this._stopCountdown();
        const endMs = timeoutAt
            ? (typeof timeoutAt.getTime === 'function'
                ? timeoutAt.getTime()
                : new Date(timeoutAt).getTime())
            : Date.now() + totalSeconds * 1000;
        const tick = () => {
            const remaining = Math.max(0, Math.ceil((endMs - Date.now()) / 1000));
            const pct = Math.min(100, Math.round(remaining / (totalSeconds || 30) * 100));
            this.setData({ drawCountdown: remaining, countdownPct: pct });
            if (remaining <= 0) {
                this._stopCountdown();
                // 倒计时到 0 且目前轮到我，自动跳过
                if (this.data.currentDrawPlayerId === this.data.playerId) {
                    console.log('[game] 倒计时超时，自动跳过');
                    this.onSkip();
                }
            }
        };
        tick();
        this._countdownTimer = setInterval(tick, 1000);
    },

    _stopCountdown() {
        if (this._countdownTimer) {
            clearInterval(this._countdownTimer);
            this._countdownTimer = null;
        }
        this.setData({ drawCountdown: 0, countdownPct: 100 });
    },

    // ── 面板与输入 ──
    togglePanel() { this.setData({ panelOpen: !this.data.panelOpen }); },

    onQuickAmount(e) {
        const val = e.currentTarget.dataset.val;
        this.setData(
            val === -1
                ? { selectedAmount: -1, inputAmount: '' }
                : { selectedAmount: val, inputAmount: String(val) }
        );
    },

    onAmountInput(e) {
        this.setData({ inputAmount: e.detail.value, selectedAmount: -1 });
    },

    // ── 赢 / 输 操作 ──
    async onWin() { this._changeScore('win'); },
    async onLose() { this._changeScore('lose'); },

    async _changeScore(type) {
        const amount = Number(this.data.inputAmount);
        if (!amount || amount <= 0) {
            wx.showToast({ title: '请输入正确的金额', icon: 'none' });
            return;
        }

        wx.showLoading({ title: '处理中...', mask: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'changeScore',
                data: {
                    roomCode: this.data.roomCode,
                    playerId: this.data.playerId,
                    amount,
                    type
                }
            });

            wx.hideLoading();
            if (res.result && res.result.success) {
                this.setData({ inputAmount: '', selectedAmount: -1 });
                wx.vibrateShort({ type: 'medium' });
                this._showFloatAnim(type, amount);
                // 操作成功后立刻刷新一次数据（轮询模式下不等 3 秒自动轮询）
                this._fetchPlayersOnce();
            } else {
                wx.showToast({ title: res.result.error || '操作失败', icon: 'none' });
            }
        } catch (err) {
            wx.hideLoading();
            console.error('changeScore err', err);
            wx.showToast({ title: '网络异常', icon: 'none' });
        }
    },

    // ── 撤销 ──
    async onUndo() {
        wx.showModal({
            title: '确认撤销',
            content: '确定要撤回你的最后一次盈亏记录吗？',
            confirmColor: '#c9a84c',
            success: async (res) => {
                if (res.confirm) {
                    wx.showLoading({ title: '撤回中...', mask: true });
                    try {
                        const result = await wx.cloud.callFunction({
                            name: 'undoLast',
                            data: { roomCode: this.data.roomCode, playerId: this.data.playerId }
                        });
                        wx.hideLoading();
                        if (result.result && result.result.success) {
                            wx.showToast({ title: '已撤回', icon: 'success' });
                            // 撤销成功后立刻刷新
                            this._fetchPlayersOnce();
                        } else {
                            wx.showToast({ title: result.result.error || '撤销失败', icon: 'none' });
                        }
                    } catch (e) {
                        wx.hideLoading();
                        wx.showToast({ title: '网络异常', icon: 'none' });
                    }
                }
            }
        });
    },

    // ── 飘字动画（交给 CSS 处理，避免 JS bridge 帧在低端机上卡顿）──
    _showFloatAnim(type, amount) {
        // 先重置来触发重新播放
        this.setData({ showFloat: false }, () => {
            this.setData({
                showFloat: true,
                floatType: type,
                floatText: (type === 'win' ? '+' : '-') + amount,
            });
            // CSS animation 持续 900ms，结束后隐藏元素
            setTimeout(() => { this.setData({ showFloat: false }); }, 900);
        });
    },

    // ── 其他 ──
    onSelectCard(e) {
        const id = e.currentTarget.dataset.id;
        const myCards = this.data.myCards.map(c =>
            ({ ...c, selected: c.id === id ? !c.selected : c.selected })
        );
        this.setData({ myCards });
    },

    // ── 开始新局 ──────────────────────────────────────────────────
    async onStartRound() {
        wx.showLoading({ title: '开始新局...', mask: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'startRound',
                data: { roomCode: this.data.roomCode, playerId: this.data.playerId },
            });
            wx.hideLoading();
            if (res.result && res.result.success) {
                wx.showToast({ title: '新局开始！', icon: 'success' });
                // 手牌由 _watchRound → _applyRoundSnapshot → _fetchMyHand 自动拉取
            } else {
                wx.showToast({ title: res.result?.error || '开始失败', icon: 'none' });
            }
        } catch (err) {
            wx.hideLoading();
            wx.showToast({ title: '网络异常', icon: 'none' });
        }
    },

    // ── 摸牌（当前玩家点击）────────────────────────────────────────
    async onDraw() {
        if (this.data.currentDrawPlayerId !== this.data.playerId) {
            wx.showToast({ title: '还没轮到你摸牌', icon: 'none' });
            return;
        }
        await this._doDrawAction('draw');
    },

    // ── 跳过摸牌 ──────────────────────────────────────────────────
    async onSkip() {
        if (this.data.currentDrawPlayerId !== this.data.playerId) return;
        await this._doDrawAction('skip');
    },

    async _doDrawAction(action) {
        wx.showLoading({ title: action === 'draw' ? '摸牌中...' : '跳过...', mask: true });
        const actionHandIndex = this.data.currentDrawHandIndex || 0;
        try {
            const res = await wx.cloud.callFunction({
                name: 'playerDraw',
                data: { roomCode: this.data.roomCode, playerId: this.data.playerId, action, handIndex: actionHandIndex },
            });
            wx.hideLoading();
            if (res.result && res.result.success) {
                if (action === 'draw' && res.result.drawnCard) {
                    // 立即追加摸到的牌到对应组，不等 watch 刷新
                    const drawnCard = res.result.drawnCard;
                    const myHands = (this.data.myHands || []).map(h => {
                        if (h.handIndex !== actionHandIndex) return h;
                        return { ...h, cards: [...h.cards, drawnCard], hasActed: true };
                    });
                    // 同步更新 myHand（第 0 组兼容）
                    const myHand = actionHandIndex === 0
                        ? [...this.data.myHand, drawnCard]
                        : this.data.myHand;
                    this.setData({ myHand, myHands });
                    this._buildHandDisplay();
                    wx.vibrateShort({ type: 'light' });
                }
            } else {
                // 统一错误码 → 中文提示
                const errMap = {
                    NOT_YOUR_TURN: '还没轮到你，请等待',
                    NO_ACTIVE_ROUND: '当前没有进行中的局',
                    DECK_EMPTY: '牌堆已空，无法摸牌',
                    HAND_NOT_FOUND: '手牌记录异常，请重进房间',
                };
                const errCode = res.result?.error || '';
                wx.showToast({ title: errMap[errCode] || ('操作失败：' + errCode), icon: 'none', duration: 2500 });
            }
        } catch (err) {
            wx.hideLoading();
            wx.showToast({ title: '网络异常', icon: 'none' });
        }
    },

    // ── 结算本局 ──────────────────────────────────────────────────
    async onSettle() {
        wx.showModal({
            title: '确认结算',
            content: '结算后系统将自动比牌记账，确认吗？',
            confirmText: '结算',
            confirmColor: '#c9a84c',
            success: async (modal) => {
                if (!modal.confirm) return;
                wx.showLoading({ title: '结算中...', mask: true });
                try {
                    const res = await wx.cloud.callFunction({
                        name: 'settleRound',
                        data: { roomCode: this.data.roomCode, playerId: this.data.playerId },
                    });
                    wx.hideLoading();
                    if (res.result && res.result.success) {
                        // [功能1] 结算方立即弹出战报（其他玩家由 watch→_applyRoundSnapshot 触发）
                        this._showSettleFromSnapshot({
                            results: res.result.results,
                            dealerHand: res.result.dealerHand,
                        });
                        // 立即刷新一次分数
                        this._fetchPlayersOnce();
                    } else {
                        // [功能3] 鬼牌未指定错误处理
                        const errCode = res.result?.error || '';
                        if (errCode === 'JOKER_NOT_SET') {
                            const names = (res.result.nicknames || []).join('、');
                            wx.showToast({
                                title: `${names} 的鬼牌未指定，请先完成选牌`,
                                icon: 'none',
                                duration: 3000,
                            });
                        } else {
                            wx.showToast({ title: errCode || '结算失败', icon: 'none' });
                        }
                    }
                } catch (err) {
                    wx.hideLoading();
                    wx.showToast({ title: '网络异常', icon: 'none' });
                }
            },
        });
    },

    // 战报关闭：所有玩家都可关闭
    onCloseSettleResult() {
        this.setData({ showSettleResult: false });
    },

    // [修复2] 战报底部的“开始新局”点击事件
    onSettleStartNewRound() {
        const { myPlayer, settleCountdown } = this.data;
        if (!myPlayer.isOwner && !myPlayer.isDealer) return;
        if (settleCountdown > 0) return; // 倒计时未结束
        if (this._settleCountdownTimer) {
            clearInterval(this._settleCountdownTimer);
            this._settleCountdownTimer = null;
        }
        this.setData({ showSettleResult: false });
        this.onStartRound();
    },

    // ── 菜单（三点）── 根据身份 & 游戏阶段动态生成 ──────────────
    onMenu() {
        console.log('[onMenu] called, myPlayer:', JSON.stringify(this.data.myPlayer));
        const { roundStatus, myPlayer } = this.data;
        if (!myPlayer) { console.warn('[onMenu] myPlayer not loaded yet'); return; }
        const canControl = myPlayer.isOwner || myPlayer.isDealer;
        const isRoundIdle = roundStatus === 'idle' || roundStatus === 'settled';
        const items = [];
        const actions = [];

        if (canControl && isRoundIdle) {
            items.push('🃏 开始新局'); actions.push('startRound');
        }
        if (canControl && roundStatus === 'settling') {
            items.push('🏆 结算本局'); actions.push('settle');
        }
        if (myPlayer.isOwner) {
            // 只在局间（idle/settled）允许设置庄家，局中锁定
            if (isRoundIdle) {
                items.push('👑 设置庄家'); actions.push('setDealer');
            }
            items.push('💰 切换记账'); actions.push('toggleAccounting');
        }
        items.push('✏️ 修改昵称'); actions.push('editNickname');
        items.push('📊 查看战报', '📋 查看流水', '🚪 退出房间');
        actions.push('report', 'ledger', 'exit');

        const handleAction = (action) => {
            if (action === 'startRound') this.onStartRound();
            else if (action === 'settle') this.onSettle();
            else if (action === 'setDealer') this.onSetDealer();
            else if (action === 'toggleAccounting') this.onToggleAccounting();
            else if (action === 'editNickname') this.onEditNickname();
            else if (action === 'report') wx.navigateTo({ url: `/pages/settle/settle?roomCode=${this.data.roomCode}&playerId=${this.data.playerId}` });
            else if (action === 'ledger') this._showLedger();
            else if (action === 'exit') this.onExit();
        };

        const showSheet = (itemsToShow, actionsToShow) => {
            wx.showActionSheet({
                itemList: itemsToShow,
                success: (res) => {
                    const action = actionsToShow[res.tapIndex];
                    if (action === 'more') {
                        const remainingItems = items.slice(5);
                        const remainingActions = actions.slice(5);
                        remainingItems.push('🔙 返回');
                        remainingActions.push('back');
                        showSheet(remainingItems, remainingActions);
                    } else if (action === 'back') {
                        showSheet(items.slice(0, 5).concat(['✨ 更多选项...']), actions.slice(0, 5).concat(['more']));
                    } else {
                        handleAction(action);
                    }
                }
            });
        };

        if (items.length > 6) {
            showSheet(items.slice(0, 5).concat(['✨ 更多选项...']), actions.slice(0, 5).concat(['more']));
        } else {
            showSheet(items, actions);
        }
    },

    // ── 修改昵称 ──────────────────────────────────────────────────
    onEditNickname() {
        // 用页面内弹窗代替 wx.showModal({ editable:true }) 以兼容旧版基础库
        this.setData({
            showNicknameDialog: true,
            nicknameInput: this.data.myPlayer?.nickname || '',
            keyboardHeight: 0,
        });
    },
    onNicknameInput(e) {
        this.setData({ nicknameInput: e.detail.value });
    },
    onKeyboardHeightChange(e) {
        this.setData({ keyboardHeight: e.detail.height || 0 });
    },
    onNicknameBlur() {
        this.setData({ keyboardHeight: 0 });
    },
    onNicknameDialogCancel() {
        this.setData({ showNicknameDialog: false, nicknameInput: '', keyboardHeight: 0 });
    },
    async onNicknameDialogConfirm() {
        const nickname = (this.data.nicknameInput || '').trim();
        if (!nickname) {
            wx.showToast({ title: '昵称不能为空', icon: 'none' });
            return;
        }
        this.setData({ showNicknameDialog: false });
        wx.showLoading({ title: '保存中...', mask: true });
        try {
            const r = await wx.cloud.callFunction({
                name: 'updateProfile',
                data: { nickname, playerId: this.data.playerId },
            });
            wx.hideLoading();
            if (r.result && r.result.success) {
                wx.showToast({ title: '昵称已更新', icon: 'success' });
                this.setData({ 'myPlayer.nickname': r.result.nickname });
            } else {
                wx.showToast({ title: r.result?.error || '更新失败', icon: 'none' });
            }
        } catch (err) {
            wx.hideLoading();
            wx.showToast({ title: '网络异常', icon: 'none' });
        }
    },

    // ── 设置庄家（房主专属，仅限局间）───────────────────────────────
    onSetDealer() {
        if (!this.data.myPlayer.isOwner) {
            wx.showToast({ title: '只有房主可设置庄家', icon: 'none' });
            return;
        }
        const { roundStatus } = this.data;
        if (roundStatus !== 'idle' && roundStatus !== 'settled') {
            wx.showToast({ title: '局中无法更换庄家', icon: 'none', duration: 2000 });
            return;
        }
        const allPlayers = [this.data.myPlayer, ...this.data.opponents];
        const items = allPlayers.map(p => (p.isDealer ? '👑 ' : '') + p.nickname);
        wx.showActionSheet({
            itemList: items,
            success: async (res) => {
                const target = allPlayers[res.tapIndex];
                if (!target || !target._id) return;
                wx.showLoading({ title: '设置庄家...', mask: true });
                try {
                    const r = await wx.cloud.callFunction({
                        name: 'setDealer',
                        data: { roomCode: this.data.roomCode, playerId: this.data.playerId, dealerPlayerId: target._id },
                    });
                    wx.hideLoading();
                    if (r.result && r.result.success) {
                        wx.showToast({ title: `${r.result.dealerNickname} 成为庄家`, icon: 'success' });
                    } else {
                        wx.showToast({ title: r.result?.error || '设置失败', icon: 'none' });
                    }
                } catch (err) {
                    wx.hideLoading();
                    wx.showToast({ title: '网络异常', icon: 'none' });
                }
            },
        });
    },



    _calculateOptimalJoker(cardIndex, cards, jokerSubs) {
        const RANK_POINT = { A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, J: 10, Q: 10, K: 10 };
        const RANK_ORDER = { A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, J: 11, Q: 12, K: 13 };

        const myHand = cards || this.data.myHand; // Use provided cards or fallback
        if (!myHand || myHand.length === 0) return null;

        function getPoints(cards, subs) {
            let sum = 0;
            cards.forEach((c, idx) => {
                if (c.isJoker) {
                    const sub = subs[String(idx)];
                    if (sub) sum += (RANK_POINT[sub.rank] || 0);
                } else {
                    sum += (RANK_POINT[c.rank] || 0);
                }
            });
            return sum % 10;
        }

        function isStraight(effective) {
            const orders = effective.map(c => RANK_ORDER[c.rank]);
            if (orders.some(v => !v)) return false;
            orders.sort((a, b) => a - b);
            if (orders[1] - orders[0] === 1 && orders[2] - orders[1] === 1) return true;
            const high = orders.map(v => v === 1 ? 14 : v).sort((a, b) => a - b);
            return high[1] - high[0] === 1 && high[2] - high[1] === 1;
        }

        function evalHand(cards, subs) {
            const effective = cards.map((c, idx) => c.isJoker && subs[String(idx)] ? { rank: subs[String(idx)].rank, suit: subs[String(idx)].suit } : c);
            const pts = getPoints(cards, subs);
            const n = effective.length;
            if (n === 2) {
                if (pts === 8 || pts === 9) {
                    const same = effective[0].suit === effective[1].suit && effective[0].suit !== 'joker';
                    return { m: same ? 2 : 1, p: pts };
                }
                if (effective[0].suit === effective[1].suit && effective[0].suit !== 'joker') return { m: 2, p: pts };
                return { m: 1, p: pts };
            }
            if (n === 3) {
                const same3 = effective.every(c => c.suit === effective[0].suit && c.suit !== 'joker');
                const str3 = isStraight(effective);
                if (same3 && str3) return { m: 8, p: pts };
                const ranks = effective.map(c => c.rank);
                if (ranks[0] === ranks[1] && ranks[1] === ranks[2]) return { m: 5, p: pts };
                if (str3) return { m: 4, p: pts };
                if (same3) return { m: 3, p: pts };
                return { m: 1, p: pts };
            }
            return { m: 1, p: pts };
        }

        const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
        const SUITS = ['♠', '♥', '♦', '♣'];

        let bestKey = null;
        let bestM = -1;
        let bestP = -1;
        const baseSubs = JSON.parse(JSON.stringify(jokerSubs || {})); // deep clone

        for (const s of SUITS) {
            for (const r of RANKS) {
                baseSubs[String(cardIndex)] = { rank: r, suit: s };
                const res = evalHand(myHand, baseSubs);

                if (res.m > bestM || (res.m === bestM && res.p > bestP)) {
                    bestM = res.m;
                    bestP = res.p;
                    bestKey = `${r}-${s}`;
                }
            }
        }
        return bestKey;
    },

    // ── 鬼牌选择弹窗───────────────────────────────────────────────
    onOpenJokerPicker(e) {
        const cardIndex = Number(e.currentTarget.dataset.cardIndex);
        const handIndex = Number(e.currentTarget.dataset.handIndex ?? 0);
        const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
        const SUITS = ['♠', '♥', '♦', '♣'];

        // 找到对应组的牌特计算鬼牌数居
        const group = (this.data.myHands || []).find(h => h.handIndex === handIndex);
        const groupCards = group ? group.cards : (this.data.myHand || []);
        const groupJokerSubs = group ? group.jokerSubs : (this.data.myJokerSubs || {});
        const myJokersCount = groupCards.filter(c => c.isJoker).length;
        const allowSkip = myJokersCount === 2;
        const optimalKey = this._calculateOptimalJoker(cardIndex, groupCards, groupJokerSubs);

        const jokerPickerCards = [];
        for (const suit of SUITS) {
            for (const rank of RANKS) {
                const key = `${rank}-${suit}`;
                jokerPickerCards.push({ rank, suit, isRed: suit === '♥' || suit === '♦', key, isOptimal: key === optimalKey });
            }
        }
        this.setData({ showJokerPicker: true, jokerPickerCardIndex: cardIndex, jokerPickerHandIndex: handIndex, jokerPickerCards, allowSkipJoker: allowSkip });
    },

    onCloseJokerPicker() {
        this.setData({ showJokerPicker: false, jokerPickerCardIndex: -1 });
    },

    async onConfirmJoker(e) {
        const { rank, suit } = e.currentTarget.dataset;
        const cardIndex = this.data.jokerPickerCardIndex;
        const handIndex = this.data.jokerPickerHandIndex ?? 0;
        if (cardIndex < 0 || !rank || !suit) return;
        this.setData({ showJokerPicker: false });
        try {
            const res = await wx.cloud.callFunction({
                name: 'setJoker',
                data: { roomCode: this.data.roomCode, playerId: this.data.playerId, cardIndex, handIndex, substituteRank: rank, substituteSuit: suit },
            });
            if (res.result && res.result.success) {
                // 更新对应组的 jokerSubs
                const myHands = (this.data.myHands || []).map(h => {
                    if (h.handIndex !== handIndex) return h;
                    return { ...h, jokerSubs: { ...h.jokerSubs, [String(cardIndex)]: { rank, suit } } };
                });
                const myJokerSubs = handIndex === 0 ? { ...this.data.myJokerSubs, [String(cardIndex)]: { rank, suit } } : this.data.myJokerSubs;
                this.setData({ myHands, myJokerSubs });
                this._buildHandDisplay();
                wx.showToast({ title: '已替换', icon: 'success' });
            } else {
                wx.showToast({ title: res.result?.error || '替换失败', icon: 'none' });
            }
        } catch (err) {
            wx.showToast({ title: '网络异常', icon: 'none' });
        }
    },

    // ── 设置我的手牌组数 ─────────────────────────
    async onSetHandCount(e) {
        if (this.data.roundStatus === 'drawing' || this.data.roundStatus === 'settling') {
            wx.showToast({ title: '当局进行中，不能修改组数', icon: 'none' }); return;
        }
        const count = Number(e.currentTarget.dataset.count);
        if (!count || count < 1 || count > 3) return;

        // 功能7：牌组容量预检（每组最多3张，全场总和不超过54）
        const allPlayers = [this.data.myPlayer, ...this.data.opponents];
        let totalCards = 0;
        for (const p of allPlayers) {
            if (p._id === this.data.playerId) {
                totalCards += count * 3; // 用新选的组数计算自己
            } else {
                const hCount = p.isDealer ? 1 : (p.handCount || 1);
                totalCards += hCount * 3;
            }
        }
        if (totalCards > 54) {
            wx.showToast({
                title: `无法选择 ${count} 组，全场总牌数超出 54 张 (当前${totalCards}张)`,
                icon: 'none',
                duration: 2500,
            });
            return;
        }

        wx.showLoading({ title: '修改组数...', mask: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'setHandCount',
                data: { roomCode: this.data.roomCode, playerId: this.data.playerId, handCount: count },
            });
            wx.hideLoading();
            if (res.result && res.result.success) {
                this.setData({ myHandCount: count });
                wx.showToast({ title: `已设为 ${count} 组`, icon: 'success' });
            } else {
                wx.showToast({ title: res.result?.error || '设置失败', icon: 'none' });
            }
        } catch (err) {
            wx.hideLoading();
            wx.showToast({ title: '网络异常', icon: 'none' });
        }
    },

    // ── 手动记账开关（房主）─────────────────────────────────────────
    async onToggleAccounting() {
        if (!this.data.myPlayer.isOwner) return;
        const enabled = !this.data.manualAccountingEnabled;
        try {
            const res = await wx.cloud.callFunction({
                name: 'toggleAccounting',
                data: { roomCode: this.data.roomCode, playerId: this.data.playerId, enabled },
            });
            if (res.result && res.result.success) {
                this.setData({ manualAccountingEnabled: enabled }); // 乐观更新
            } else {
                wx.showToast({ title: res.result?.error || '操作失败', icon: 'none' });
            }
        } catch (err) {
            wx.showToast({ title: '网络异常', icon: 'none' });
        }
    },

    // ── 流水弹窗 ──
    async _showLedger() {
        if (!db) return;
        wx.showLoading({ title: '加载流水...', mask: true });
        try {
            const res = await db.collection('score_logs')
                .where({ roomCode: this.data.roomCode })
                .orderBy('createdAt', 'desc')
                .limit(50)
                .get();
            wx.hideLoading();

            // 建立 playerId -> nickname 映射
            const playerMap = {};
            const allKnown = [this.data.myPlayer, ...this.data.opponents];
            allKnown.forEach(p => { if (p && p._id) playerMap[p._id] = p.nickname; });

            const now = Date.now();
            const timeAgo = (d) => {
                if (!d) return '';
                const ms = now - new Date(d).getTime();
                if (ms < 60000) return '刚刚';
                if (ms < 3600000) return Math.floor(ms / 60000) + ' 分钟前';
                return Math.floor(ms / 3600000) + ' 小时前';
            };

            const ledgerList = res.data.map(log => ({
                id: log._id,
                nickname: playerMap[log.playerId] || '未知',
                typeText: log.type === 'win' ? '赢了' : '输了',
                amountText: (log.scoreChange > 0 ? '+' : '') + log.scoreChange,
                amountColor: log.scoreChange > 0 ? '#52c41a' : '#ff4d4f',
                timeText: timeAgo(log.createdAt),
                undone: log.status === 'undone',
            }));

            this.setData({ showLedger: true, ledgerList });
        } catch (e) {
            wx.hideLoading();
            console.error('[game] 加载流水失败', e);
            wx.showToast({ title: '加载失败', icon: 'none' });
        }
    },

    onCloseLedger() {
        this.setData({ showLedger: false });
    },
    onExit() {
        wx.showModal({
            title: '退出牌局', content: '确认离开当前房间吗？', confirmColor: '#ff4d4f',
            success(res) { if (res.confirm) wx.navigateBack(); },
        });
    },
});
