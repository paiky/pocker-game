// app.js
App({
    globalData: {
        openId: null,
        userInfo: null,
    },

    onLaunch() {
        // 初始化云开发
        // ⚠️ 环境配置现在统一放在根目录下的 env.js 中，请勿直接上传明值
        wx.cloud.init({
            env: require('./env.js').ENV_ID,
            traceUser: true,
        });

        // 登录并获取 openId
        this._login();
    },

    /**
     * 微信登录并通过云函数获取 openId
     */
    _login() {
        const app = this;

        wx.login({
            success(loginRes) {
                if (!loginRes.code) {
                    console.error('[app.js] wx.login 失败：', loginRes);
                    return;
                }

                console.log('[app.js] wx.login 成功，code:', loginRes.code);

                // 调用云函数 getOpenId，将 openId 存入全局（供页面展示用）
                wx.cloud.callFunction({
                    name: 'getOpenId',
                    success(res) {
                        const result = res.result || {};
                        const openId = result.openId;

                        // openId 可能是空字符串（模拟器未授权），用 != null 兼容
                        if (openId != null && openId !== '') {
                            app.globalData.openId = openId;
                            console.log('[app.js] 获取 openId 成功：', openId);
                        } else {
                            // 不影响业务：云函数内部用 context.OPENID，这里仅供前端展示
                            console.warn('[app.js] openId 为空（模拟器常见），实际 result：', result);
                        }
                    },
                    fail(err) {
                        // 云函数获取失败也不影响创建/加入房间，仅记录警告
                        console.warn('[app.js] 调用云函数 getOpenId 失败（不影响业务）：', err);
                    },
                });
            },
            fail(err) {
                console.error('[app.js] wx.login 失败：', err);
            },
        });
    },
});
