# Cloudflare 联机验证

## 固定入口与微信验收

2026-12-19，游戏方在 Cloudflare Pages 项目 `mushiyu` 的 `main` 分支先发布了[联机检测页](https://fish.dingpin.app/network)，随后切换为[游戏首页](https://fish.dingpin.app/)。站长已按[接入记录](fish.dingpin.app-子域名接入交接.md)配置 CNAME。Google 和 Cloudflare 均解析到 `mushiyu.pages.dev`，正式域名通过 TLS 校验并返回 HTTP 200。北京时间 17:54:50，Pages API 显示 `status`、`verification_data.status`、`validation_data.status` 均为 `active`。

桌面 Chrome 通过 `fish.dingpin.app` 实测两轮，首屏分别为 1,235 和 1,312 ms，WebSocket 建连分别为 989 和 1,442 ms，每轮 5 次往返的中位数分别为 182 和 413 ms。模拟切回前台后原会话重连成功，手动重测成功，清除 Cookie 后模拟恢复按预期失败。

2026-12-19，用户提供 iPhone 微信内截图，具体机型待记录。两组均通过会话验证并收到 5 次回应。

| 网络 | 页面加载 | WebSocket 建连 | 5 次往返中位数 | 前台重连 |
| --- | ---: | ---: | ---: | --- |
| Wi-Fi | 912 ms | 941 ms | 166 ms | 待切换 |
| 5G | 1,089 ms | 1,132 ms | 245 ms | 待切换 |

以上为检测页数据。后续用真实牌桌补验微信前台恢复、断线回桌与邀请页可入座时间。

## 微信双机验收

1. 任意访客在微信打开游戏首页，点「创建好友房」即可成为新房间的房主。
2. 在房间点「复制邀请」，将生成的房间链接发给好友。持有链接的人均可在局间有空位时入座。已参与的玩家可用原会话查看自己的战报。
3. 用 Wi-Fi 和 5G 各一台手机连续玩三局，试一次改组和换庄。局中切到其他应用约 10 秒再返回，核对原座位、手牌、计时和当前行动组。另测一次 Wi-Fi 切换到流量，记录回桌时长。超时行动以服务器最新状态为准。
4. 结束房间，双方重新打开原链接核对战报、每局分差与累计分。记录机型、网络、微信版本和异常出现的步骤。

## GitHub Actions 发布

`.github/workflows/release.yml` 在拉取请求、推送 `main` 和手动运行时执行规则测试、临时 PostgreSQL 集成测试、类型检查和构建。仅 `main` 的推送或手动运行可发布。

在 GitHub 仓库 Settings → Secrets and variables → Actions 中，先将限定到游戏账户、具备 Workers Scripts 和 Cloudflare Pages 编辑权限的 API 令牌保存为 Secret `CLOUDFLARE_API_TOKEN`，再将账户 ID 保存为 Variable `CLOUDFLARE_ACCOUNT_ID`。账户变量为空时仅执行验证。删除该变量可暂停自动发布。

首次启用后在 Actions → Verify and deploy 选择 `main` 手动运行，核对 Worker 和 Pages 发布日志、`/api/session` 响应及双人入座。若 Worker 成功但 Pages 失败，检查两个版本的协议兼容性，修复后重新运行。回退代码时在 `main` 提交回退并重新验证。Git 标签只保存代码，房间数据由 Durable Objects 管理。

## 云端部署和本地预览

本次发布使用 Wrangler 4.176.0。Pages 项目为 mushiyu，生产分支为 main。账户已配置 mushiyu.workers.dev，房间 Worker 关闭公共地址，通过 ROOMS 绑定供 Pages Functions 调用。各房间独立持久化在 SQLite 中。个人电脑与本地 PostgreSQL 可独立停机。

从仓库根目录构建，依次发布房间 Worker 和 Pages。

~~~powershell
npx --yes pnpm@10.28.2 build
npx --yes wrangler@4.176.0 deploy --cwd services/cloud
npx --yes wrangler@4.176.0 pages deploy dist --cwd apps/web --project-name mushiyu --branch main
~~~

本地预览时先构建，再从仓库根目录分别在两个终端运行以下命令。浏览器打开 http://127.0.0.1:8792/ 测试建房。

~~~powershell
npx --yes wrangler@4.176.0 dev --cwd services/cloud --port 8793 --local
npx --yes wrangler@4.176.0 pages dev dist --cwd apps/web --port 8792
~~~

## 临时隧道备用方案

当前项目可以先用 Cloudflare Quick Tunnel 验证微信和移动网络，不需要购买域名或登录 Cloudflare。它适合临时测试，隧道停止后地址失效，重新启动会获得新的 `trycloudflare.com` 地址。普通临时入口对持链接者开放。下方的 `pnpm friends` 使用邮箱名单。

## 入口演进

首次验证由本机运行数据库、牌局服务和临时隧道，已通过独立浏览器联机，用户已在微信打开。现有临时入口已改为 Node 同源提供发布包、接口和 WebSocket，限定本机与指定临时主机名。原地址沿用普通访问模式。当前链接应按临时测试入口使用。切换域名后浏览器会分配新的会话，先结束旧房间并保存所需战报。

## Windows 私人开服

1. 按 [README](../README.md) 安装依赖并运行 `pnpm build`。准备运行中的 PostgreSQL，使用支持 `tunnel --allowed-mail` 的 `cloudflared`。本机验证版本为 2026.12.2。
2. 在仓库根目录创建 `.env.local`，替换以下示例。`CLOUDFLARED` 可省略，此时从 PATH 查找。邮箱填自己和好友的完整地址。也可在终端预设同名环境变量，数据库可沿用现有 `PGHOST`、`PGPORT`、`PGUSER`、`PGPASSWORD`、`PGDATABASE`。

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5432/mushiyu
CLOUDFLARED=E:/tools/cloudflared.exe
FRIEND_EMAILS=owner@example.com,friend@example.com
```

3. 上一场结束后停止原服务及隧道。运行 `pnpm friends`，它会检查发布包、邮箱名单和数据库，启动本次牌局服务和独立隧道。数据库锁限制同库只有一个牌局进程。异常退出后检查终端提示再启动。
4. 终端显示首页地址和二维码。输入 `C` 回车复制首页。房主用微信扫描，完成邮箱验证并建房，点「复制邀请」把房间地址分享给名单内的朋友。其他人也要通过邮箱验证。电脑和终端保持运行。
5. 输入 `Q` 回车或按 Ctrl+C 结束本次服务和隧道。数据库独立运行。重新开服后用新的入口建房。

## 验收顺序

1. 在电脑浏览器打开地址，确认首页、`/practice` 和创建房间可用。
2. 在微信内置浏览器用 Wi-Fi 打开，确认页面加载、Cookie 会话和牌局 WebSocket。
3. 切换手机流量重复打开，记录首屏、入座和恢复时延。
4. 用两个手机或两个独立浏览器完成建房、邀请、摸牌、结算和刷新回桌。
5. 测试完成后停止 `cloudflared`。不要把临时地址写入正式文档或长期分享。
