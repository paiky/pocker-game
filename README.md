[![赛博木虱鱼 · 潮汕扑克 · 2～6 人好友局，微信扫码开玩](docs/assets/banner.webp)](https://fish.dingpin.app/)

<p align="center">
  <strong><a href="https://fish.dingpin.app/">创建好友房</a>　·　<a href="https://fish.dingpin.app/practice">单人试玩</a>　·　<a href="https://github.com/paiky/pocker-game/releases/download/v2.0.0/mushiyu-v2.0.0-trailer.mp4">下载宣传片</a>　·　<a href="docs/游戏规则.md">游戏规则</a>　·　<a href="docs/assets/qrcode.png">放大二维码</a></strong>
</p>

**赛博木虱鱼**是一款适合手机竖屏玩的潮汕扑克牌游戏。微信或浏览器点开就能玩。一个人可以先跟电脑练习，朋友到齐了就发链接组局。

[![四人好友房、摸到鬼牌后的三组手牌、同花顺八倍的比牌结果](docs/assets/preview.webp)](docs/assets/preview.webp)

## 三步开一桌

1. **建房**　打开[游戏首页](https://fish.dingpin.app/)，选个昵称，点「创建好友房」。
2. **邀请**　点空座或「复制邀请」，把链接发给朋友。好友点「入座」后，庄家拿 1 组牌，闲家可选 1～3 组。
3. **开局**　至少两人入座、全员在线且其他玩家都准备好后，房主点「开始游戏」。轮到你时，按高亮提示选「摸牌」或「跳过」。

## 一张鬼牌，怎么凑出八倍？

手里有 ♣K 和 ♣A，第三张摸到鬼牌。把它当作 ♣Q，就能凑成 **♣Q、♣K、♣A 同花顺 ×8**。你也可以直接采用系统推荐的牌面。

<p align="center">
  <a href="https://github.com/paiky/pocker-game/releases/download/v2.0.0/mushiyu-v2.0.0-trailer.mp4">
    <img src="docs/assets/gameplay.gif" width="270" alt="四人开局、摸牌、选择鬼牌、亮牌比倍和结算的实机演示"><br>
    下载有声宣传片（33 秒 · MP4 · 5.71 MB）
  </a>
</p>

- **看牌型**　无鬼起手 8、9 点是天牌，自动亮出。普通牌按点数比，特殊牌型和例外见[完整规则与 20 个牌例](docs/游戏规则.md)。
- **看比牌**　可以暂停逐家看，也可跳到全桌亮牌。点头像看手牌，点「结算明细」看每组得分。
- **听播报**　打开声音，听《茶楼起手》、特殊牌型音效和普通话语音播报。静音和减少动效的选择会保存在本机。
- **回牌桌**　用同一浏览器打开原邀请就能回桌。点「战报」看累计分和自己参加过的每一局。

<details>
<summary>好友房的计时、换庄和下一局</summary>

复制受限时可长按选中邀请链接。收到链接的人都能在有空位时入座，请发给想邀请的朋友。

每组限时 15 秒，超时跳过。所有组行动完后，全桌共用 10 秒补选鬼牌，超时由服务端按推荐补选。

比牌结束后，其他玩家点「准备下一局」，由房主点「下一局」开局。回房间后可改组，房主可「设庄」或「我来坐庄」。改组后本人重新准备，换庄后所有非房主玩家重新准备。

首页可「回到上次的房间」。局间房主可在玩家离线满 60 秒后释放座位，重新入座保留累计分。结束房间后用原链接回看战报。

</details>

## 开发与部署

[Vue 3 前端](apps/web/)和[房间服务](services/cloud/)共用 [TypeScript 游戏规则](packages/game-rules/)与[联机协议](packages/protocol/)。线上由 Cloudflare Pages 托管页面，Pages Functions 连接 Durable Objects，每个房间独立使用 SQLite 保存状态。也可以在本地运行 Node.js 与 PostgreSQL 服务。

<details>
<summary>本地启动、练习设置与测试</summary>

### 启动练习桌

使用 Node.js 24 和 pnpm 10.28.2。未安装 pnpm 时，可将命令中的 `pnpm` 换为 `npx --yes pnpm@10.28.2`。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端打印的地址，默认是 `http://localhost:5173/`。点「单人练习」进入 `/practice`，可独立运行。每局重新洗 54 张牌。默认四人桌，自己为闲家三组，计时关闭。电脑闲家各自选 1～3 组，根据本组点数和补成高倍率牌型的机会摸牌或跳过，遇到鬼牌自动确认推荐。

首页右上角「练习设置」可在第一局前选 2、4、6 人桌、闲家组数、自己坐庄和限时练习。进入牌桌后也可在菜单中调整，点「应用并重新发牌」生效。更改人数或切换庄闲会重置练习积分。静音和减少动效开关会记住本机选择。

开发模式下访问 `/demo` 可复现固定牌例、切换庄家视角。第 1 组跳过，第 2 组摸牌，选择 ♣Q 并确认。第 3 组为自动亮出的对子天牌。三组得分依次为 -1、+8、+2。

### 启动好友房

另开终端，在根目录配置 PostgreSQL 连接。服务启动时会在指定库创建[所需数据表](packages/db/src/schema.sql)。以下为 PowerShell 示例，连接地址替换为自己的开发库。

```powershell
$env:DATABASE_URL = 'postgresql://USER:PASSWORD@127.0.0.1:5432/mushiyu'
pnpm server
```

- Vite 把 `/api` 及 WebSocket 代理到本机 8787 端口。用普通窗口建房，再用无痕窗口打开同一链接，可在一台电脑验证两个访客。刷新后由站点会话恢复原座位。
- 同一局域网的手机测试可用 `pnpm dev --host 0.0.0.0`，从终端输出的局域网地址建房。邀请会沿用建房时的来源地址。手机需要能访问这台电脑。

### 验证

```sh
pnpm test
pnpm build
```

`pnpm test` 覆盖规则、回合和房间状态机。`pnpm build` 执行全工作区类型检查并构建前端。配置好测试库后运行 `pnpm test:db`，验证结算中断、重试和并发去重。测试仅清理本次生成的随机房间。

</details>

<details>
<summary>部署与恢复</summary>

Cloudflare 发布、GitHub Actions 配置和微信真机验收见[联机验证文档](docs/Cloudflare联机验证.md)。

### Node.js 与 PostgreSQL 部署及恢复

- 单实例服务通过 PostgreSQL 持久化当前牌序、动作、截止时间、回执和积分。重启后连接同一数据库，原房间可继续。
- 测试与正式环境各使用独立 PostgreSQL 库和连接配置。运行 `pnpm install --frozen-lockfile`、`pnpm build`。托管 `apps/web/dist`，将 `/r/*`、`/practice` 和 `/practice/` 回退到 `index.html`。
- 在应用主机设置 `DATABASE_URL`、`NODE_ENV=production` 后运行 `pnpm server`。服务监听 `127.0.0.1`，端口由 `PORT` 指定，默认 `8787`。同机 HTTPS 反向代理将 `/api/*` 原路径转发到该端口，保留包含端口的原始 Host，允许 `/api/live/*` 升级 WebSocket。生产会话使用 Secure Cookie。
- 检查 `GET /api/health` 返回 HTTP 200 和 `{"ready":true}`，数据库查询失败时返回 503。再用两个独立浏览器测试邀请、连续三局、局中刷新、重启恢复、散桌与战报。
- 每次发布记录前后端版本、规则版本和数据库变更，保存上一版产物及数据库备份。在隔离库恢复并核对 `rooms`、`commands`、`rounds`、`score_logs`，检查进行中轮次能继续、每局流水合计为零、重复行动仅记一次分。回退前验证旧版兼容当前库和进行中轮次，停止原服务后切换前后端，复查健康状态和战报。

</details>

[视觉与交互](docs/游戏视觉与交互设计.md) · [推进方案](docs/落地推进方案.md) · [开发进度](docs/开发进度.md)

## 项目历史

项目从微信小程序迁移到 H5，首个 H5 正式版为 [v2.0.0](https://github.com/paiky/pocker-game/releases/tag/v2.0.0)。原小程序及云函数保存在 [legacy/miniprogram](legacy/miniprogram/)，可通过 [legacy-miniprogram 标签](https://github.com/paiky/pocker-game/tree/legacy-miniprogram) 查看原始目录。
