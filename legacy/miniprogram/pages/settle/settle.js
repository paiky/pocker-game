// pages/settle/settle.js
const { calcMinTransfers } = require('../../utils/settle');
const app = getApp();

const MEDAL = ['🥇', '🥈', '🥉'];
const RANK_COLOR = ['#ffd700', '#c0c0c0', '#cd7f32'];

function fmt(score) {
    if (score > 0) return { text: '+' + score, color: '#52c41a' };
    if (score < 0) return { text: String(score), color: '#ff4d4f' };
    return { text: '0', color: '#888' };
}

function formatDuration(startDate) {
    if (!startDate) return '--';
    const ms = Date.now() - new Date(startDate).getTime();
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    if (h > 0) return `${h}h ${m}m`;
    return `${m} 分钟`;
}

Page({
    data: {
        roomCode: '',
        playerId: '',     // 从 game 页面 URL 传入，用于判断是否为房主
        loading: true,
        error: '',

        room: null,
        duration: '--',
        isOwner: false,
        settled: false,

        ranklist: [],     // [{rank, medal, nickname, score, scoreText, scoreColor, color, initial}]
        transfers: [],    // [{from, to, amount}]

        shareImagePath: '', // canvas 截图路径
    },


    onLoad(options) {
        const roomCode = options.roomCode || '';
        const playerId = options.playerId || '';   // 从 game 页面 URL 传入
        this.setData({ roomCode, playerId });
        if (roomCode) this._loadData(roomCode);
    },

    onShareAppMessage() {
        return {
            title: `🏆 牌局战报 #${this.data.roomCode}`,
            path: `/pages/settle/settle?roomCode=${this.data.roomCode}`,
            imageUrl: this.data.shareImagePath || '',
        };
    },

    async _loadData(roomCode) {
        this.setData({ loading: true, error: '' });
        try {
            const res = await wx.cloud.callFunction({
                name: 'settleRoom',
                data: { roomCode, action: 'query' },
            });

            if (!res.result || !res.result.success) {
                this.setData({ error: res.result?.error || '加载失败', loading: false });
                return;
            }

            const { room, players } = res.result;

            // 是否房主：用 URL 传入的 playerId 对比 isOwner 玩家的 _id
            // 不依赖 openId，真机模拟器均可靶靠
            const ownerPlayer = players.find(p => p.isOwner);
            const isOwner = !!(ownerPlayer && ownerPlayer._id === this.data.playerId);

            // 排行榜：按 score 降序
            const sorted = [...players].sort((a, b) => (b.score || 0) - (a.score || 0));
            const ranklist = sorted.map((p, i) => {
                const { text, color } = fmt(p.score || 0);
                return {
                    rank: i + 1,
                    medal: MEDAL[i] || `${i + 1}`,
                    medalColor: RANK_COLOR[i] || '#888',
                    nickname: p.nickname,
                    initial: (p.nickname || '匿').charAt(0),
                    color: p.color || '#c9a84c',
                    score: p.score || 0,
                    scoreText: text,
                    scoreColor: color,
                    isTop3: i < 3,
                };
            });

            // 欠账清单
            const transfers = calcMinTransfers(players);

            // 游戏时长
            const duration = formatDuration(room.createdAt);

            this.setData({
                room,
                settled: room.status === 'settled',
                isOwner,
                ranklist,
                transfers,
                duration,
                loading: false,
            });

        } catch (err) {
            console.error('[settle] 加载失败', err);
            this.setData({ error: '网络异常，请返回重试', loading: false });
        }
    },

    // ── 解散房间 ──
    onSettle() {
        wx.showModal({
            title: '解散房间',
            content: '解散后本局战报将被锁定，确认解散？',
            confirmText: '解散',
            confirmColor: '#ff4d4f',
            success: async (res) => {
                if (!res.confirm) return;
                wx.showLoading({ title: '解散中...', mask: true });
                try {
                    const r = await wx.cloud.callFunction({
                        name: 'settleRoom',
                        data: { roomCode: this.data.roomCode, action: 'settle' },
                    });
                    wx.hideLoading();
                    if (r.result && r.result.success) {
                        this.setData({ settled: true });
                        wx.showToast({ title: '已解散', icon: 'success' });
                    } else {
                        wx.showToast({ title: r.result?.error || '解散失败', icon: 'none' });
                    }
                } catch (e) {
                    wx.hideLoading();
                    wx.showToast({ title: '网络异常', icon: 'none' });
                }
            },
        });
    },

    // ── 保存战报图（Canvas 2D API）──
    onSaveImage() {
        wx.showLoading({ title: '生成中...', mask: true });
        const query = wx.createSelectorQuery();
        query.select('#report-canvas')
            .fields({ node: true, size: true })
            .exec((res) => {
                const canvas = res[0].node;
                const ctx = canvas.getContext('2d');
                const dpr = wx.getSystemInfoSync().pixelRatio;
                const W = 600, H = 900;
                canvas.width = W * dpr;
                canvas.height = H * dpr;
                ctx.scale(dpr, dpr);

                // 背景
                ctx.fillStyle = '#0d0d0d';
                ctx.fillRect(0, 0, W, H);

                // 金边框
                ctx.strokeStyle = '#c9a84c';
                ctx.lineWidth = 3;
                ctx.strokeRect(12, 12, W - 24, H - 24);

                // 标题
                ctx.fillStyle = '#ffd700';
                ctx.font = 'bold 36px sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('🏆 本局战报', W / 2, 65);

                // 房间号
                ctx.fillStyle = '#c9a84c';
                ctx.font = '22px sans-serif';
                ctx.fillText(`房间 #${this.data.roomCode}  时长 ${this.data.duration}`, W / 2, 100);

                // 分割线
                ctx.strokeStyle = '#333';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(40, 118);
                ctx.lineTo(W - 40, 118);
                ctx.stroke();

                // 排行榜
                const ranklist = this.data.ranklist;
                ranklist.forEach((p, i) => {
                    const y = 155 + i * 62;
                    // 头像圆
                    ctx.fillStyle = p.color;
                    ctx.beginPath();
                    ctx.arc(65, y, 22, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.fillStyle = '#fff';
                    ctx.font = 'bold 20px sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText(p.initial, 65, y + 7);

                    // 名次
                    ctx.fillStyle = p.isTop3 ? (RANK_COLOR[i] || '#888') : '#888';
                    ctx.font = 'bold 20px sans-serif';
                    ctx.textAlign = 'left';
                    ctx.fillText(p.medal, 16, y + 7);

                    // 昵称
                    ctx.fillStyle = '#f0e6cc';
                    ctx.font = '24px sans-serif';
                    ctx.fillText(p.nickname, 100, y + 7);

                    // 分值
                    ctx.fillStyle = p.scoreColor;
                    ctx.font = 'bold 26px sans-serif';
                    ctx.textAlign = 'right';
                    ctx.fillText(p.scoreText, W - 40, y + 7);
                });

                wx.canvasToTempFilePath({
                    canvas,
                    success: (r) => {
                        wx.hideLoading();
                        this.setData({ shareImagePath: r.tempFilePath });
                        wx.saveImageToPhotosAlbum({
                            filePath: r.tempFilePath,
                            success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
                            fail: (e) => {
                                if (e.errMsg && e.errMsg.includes('auth')) {
                                    wx.showModal({ title: '需要相册权限', content: '请在设置中允许访问相册', showCancel: false });
                                } else {
                                    wx.showToast({ title: '保存失败', icon: 'none' });
                                }
                            },
                        });
                    },
                    fail: () => { wx.hideLoading(); wx.showToast({ title: '生成图片失败', icon: 'none' }); },
                });
            });
    },

    onBack() {
        wx.navigateBack({ delta: 10 });
    },
});
