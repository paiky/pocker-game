# fish.dingpin.app 子域名接入交接

给 dingpin.app 站长及协助配置的 Agent · 2026-12-19

## 接入记录

2026-12-19，站长已按下表添加记录。Google 和 Cloudflare 公共 DNS 均已解析到 `mushiyu.pages.dev`，游戏方已通过 [fish.dingpin.app](https://fish.dingpin.app/) 打开检测页。

以下为已生效的配置，留作后续核对。

| 字段 | 值 |
| --- | --- |
| 区域 | `dingpin.app` |
| 类型 | `CNAME` |
| 名称 | `fish` |
| 目标 | `mushiyu.pages.dev` |
| 代理状态 | `DNS only`（灰色云朵），用于首次跨账户验证 |
| TTL | Auto |

站长负责这条 DNS 记录，游戏方负责 Pages 部署及后续服务。双方各自管理账户与部署凭据。

## 联调与撤销

游戏方已验证 HTTPS 证书、Cookie 和 WebSocket。Pages 域名状态已为 Active。后续由游戏方在微信内使用 Wi-Fi 和手机流量验证会话、WebSocket 往返和前台重连。

若后续域名验证异常，游戏方会根据 Pages 返回的具体错误核对原因。若出现域名占用、验证记录或证书签发限制，双方先确认所需操作，再由站长处理涉及该域名的变更。

若结束合作，先由站长移除本次新增的 CNAME，再由游戏方解除 Pages 的域名绑定，最后核对解析状态。若迁移游戏项目，双方先协调 DNS 切换，再删除旧项目。
