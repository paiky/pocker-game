// pages/index/index.js
const app = getApp();

Page({
    data: {
        roomCode: '',
        nickname: '',
        recentRooms: [],
        creating: false,  // 创建按钮 loading
        joining: false,   // 加入按钮 loading
        loading: false,   // 全局防重复提交
    },

    onLoad() {
        this._loadRecentRooms();
        this._initDefaultNickname();
    },

    _initDefaultNickname() {
        if (this.data.nickname) return;
        const raw = wx.getStorageSync('recentRooms') || [];
        if (raw.length > 0) {
            this.setData({ nickname: raw[0].nickname });
        } else {
            const num = Math.floor(Math.random() * 9000) + 1000;
            this.setData({ nickname: '玩家' + num });
        }
    },

    onShow() {
        // 每次显示时刷新最近房间（时间文字会变化）
        this._loadRecentRooms();
    },

    // ==================== 本地存储 ====================

    _loadRecentRooms() {
        const raw = wx.getStorageSync('recentRooms') || [];
        const rooms = raw.slice(0, 3).map(r => ({
            ...r,
            timeText: this._formatTime(r.time),
        }));
        this.setData({ recentRooms: rooms });
    },

    _saveRecentRoom(roomCode, nickname) {
        let rooms = wx.getStorageSync('recentRooms') || [];
        // 去重：已有同房间号的记录先移除
        rooms = rooms.filter(r => r.roomCode !== roomCode);
        // 最新的插入头部
        rooms.unshift({ roomCode, nickname, time: Date.now() });
        // 最多保存 5 条
        rooms = rooms.slice(0, 5);
        wx.setStorageSync('recentRooms', rooms);
    },

    _formatTime(ts) {
        if (!ts) return '';
        const diff = Date.now() - ts;
        if (diff < 60 * 1000) return '刚刚';
        if (diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
        if (diff < 24 * 60 * 60 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
        return Math.floor(diff / 86400000) + ' 天前';
    },

    // ==================== 工具方法 ====================

    /**
     * 获取或生成本地唯一 sessionId（首次生成后存入 Storage，持久有效）
     * 用于区分同一微信账号在不同设备上的不同会话，解决模拟器+真机同账号冲突问题
     */
    _getSessionId() {
        let sid = wx.getStorageSync('pocker_session_id');
        if (!sid) {
            sid = 'sid_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
            wx.setStorageSync('pocker_session_id', sid);
        }
        return sid;
    },

    /** 校验昵称（2~8字符），不通过时弹 Toast 并返回 false */
    _validateNickname() {
        const nick = this.data.nickname.trim();
        if (nick.length < 2) {
            wx.showToast({ title: '昵称至少 2 个字符', icon: 'none' });
            return false;
        }
        if (nick.length > 8) {
            wx.showToast({ title: '昵称最多 8 个字符', icon: 'none' });
            return false;
        }
        return true;
    },

    // ==================== 输入事件 ====================

    onRoomCodeInput(e) {
        this.setData({ roomCode: e.detail.value });
    },

    onNicknameInput(e) {
        this.setData({ nickname: e.detail.value });
    },

    // ==================== 创建房间 ====================

    async onCreateRoom() {
        if (!this._validateNickname()) return;
        if (this.data.loading) return;

        this.setData({ creating: true, loading: true });

        try {
            const nickname = this.data.nickname.trim();

            const sessionId = this._getSessionId();
            const res = await wx.cloud.callFunction({
                name: 'createRoom',
                data: { nickname, sessionId },
            });

            const { roomCode, playerId } = res.result;

            if (!roomCode) throw new Error('云函数未返回 roomCode');

            this._saveRecentRoom(roomCode, nickname);
            this._loadRecentRooms();

            wx.navigateTo({
                url: `/pages/game/game?roomCode=${roomCode}&nickname=${encodeURIComponent(nickname)}&playerId=${playerId}`,
            });

        } catch (err) {
            console.error('[index] createRoom 失败：', err);
            wx.showToast({ title: '创建失败，请重试', icon: 'none', duration: 2000 });
        } finally {
            this.setData({ creating: false, loading: false });
        }
    },

    // ==================== 加入房间 ====================

    async onJoinRoom() {
        const { roomCode } = this.data;

        if (!roomCode || !/^\d{6}$/.test(roomCode)) {
            wx.showToast({ title: '请输入 6 位数字房间号', icon: 'none' });
            return;
        }
        if (!this._validateNickname()) return;
        if (this.data.loading) return;

        this.setData({ joining: true, loading: true });

        try {
            const nickname = this.data.nickname.trim();

            const sessionId = this._getSessionId();
            const res = await wx.cloud.callFunction({
                name: 'joinRoom',
                data: { roomCode, nickname, sessionId },
            });

            const result = res.result;

            if (!result.success) {
                const msgMap = {
                    ROOM_NOT_FOUND: '房间不存在，请检查房间号',
                    ROOM_SETTLED: '该房间已结算，无法加入',
                    ROUND_IN_PROGRESS: '该房间正在对局中，无法加入',
                };
                wx.showToast({
                    title: msgMap[result.error] || '加入失败，请重试',
                    icon: 'none',
                    duration: 2500,
                });
                return;
            }

            this._saveRecentRoom(roomCode, nickname);
            this._loadRecentRooms();

            wx.navigateTo({
                url: `/pages/game/game?roomCode=${roomCode}&nickname=${encodeURIComponent(nickname)}&playerId=${result.playerId}`,
            });

        } catch (err) {
            console.error('[index] joinRoom 失败：', err);
            wx.showToast({ title: '加入失败，请重试', icon: 'none', duration: 2000 });
        } finally {
            this.setData({ joining: false, loading: false });
        }
    },

    // ==================== 最近房间快捷加入 ====================

    onJoinRecent(e) {
        const room = e.currentTarget.dataset.room;
        // 填充输入框后直接触发加入
        this.setData(
            { roomCode: room.roomCode, nickname: room.nickname },
            () => { this.onJoinRoom(); }
        );
    },
});
