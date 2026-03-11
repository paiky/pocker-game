// cloudfunctions/getOpenId/index.js
// 云函数：从云端 context 中安全获取用户 openId
// 注意：openId 由微信平台注入 context，无需传递 code，更安全

exports.main = async (event, context) => {
    return {
        openId: context.OPENID,
    };
};
