# 情侣相册 · Couple Album

[![License: MIT](https://img.shields.io/badge/License-MIT-f5de53.svg)](LICENSE)

一个**只属于两个人的私密回忆空间**：微信原生小程序（晾绳 / 图书 / 相册三模式）+ 可自建同步服务端。数据由自己掌控，断网或服务器关机时照常浏览与排队上传，在线时自动增量同步。

## 它解决了什么问题

两个人想长期记录、整理和回看共同回忆，常见的「云相册 / 网盘 / 聊天收藏」方案绕不开几类问题：

- **隐私与数据主权**：照片和元数据存在第三方云，停服、限速、审核、会员费都不可控；想要「自己的照片自己管」，又不想从零写一套同步。
- **共享与离线的矛盾**：双人跨设备共享需要在线，但在地铁、弱网或对方 PC 关机时，仍应能翻看已缓存的回忆、把新照片先收下，而不是一断网就白屏或丢操作。
- **回忆被摊平成网格**：普通相册 App 只有缩略图列表，缺少「翻一本属于两个人的纪念册」的仪式感与手感。
- **自建门槛高**：公网 IP、端口映射、HTTPS 证书、备份恢复……个人很难长期维护一套完整后端。

**情侣相册给出的答案**：一个数据 100% 自持、本地优先、面向双人的回忆空间——

- 照片与元数据只存在**你自己的 PC**（Fastify + MySQL 8.4 + 本地磁盘），不依赖任何第三方云托管；
- 小程序端**离线优先**：三模式操作在本机立即生效，待同步操作进入幂等 outbox 队列，有网时增量同步；PC 关机时的上传可走可选的 **OSS 密文信箱**，开机后拉取解密落盘即删；
- 入口只走 **H1**：VPS 只做 frps 透传，TLS 在 PC 终止，中继只见密文，PC 零入站、主动外连；
- **三种阅读模式**（晾绳 / 图书 / 相册）共用同一数据层，配合原创星夜主题与物理动效，把「翻回忆」做成有仪式感的事。

## 需求与架构对照

| 需求 | 架构如何实现 | 主要落点 |
|---|---|---|
| 数据私密自持，外部不可读 | 自建 Fastify 服务端（Node ≥22.9 + MySQL 8.4 + sharp），默认只监听 `127.0.0.1`；Bearer 会话 + HMAC 签名 URL（exp ≤300s）发图；密钥只进 `server/.env`；H1 入口下中继只见密文 | `server/src/routes/` · `server/src/plugins/auth.js` · `server/src/files.js` |
| 离线可用、断网不丢 | `store.js` 唯一真源（wx storage 元数据 + outbox 幂等队列 + 软删除回收站）；`ca-photos` 永不驱逐、`ca-cache` LRU 500MB；`sync.js` 四态状态机与退避重试；`materialize` / `rehydrate` 负责远端文件落缓存与破图自愈 | `utils/store.js` · `utils/store/outbox.js` · `utils/cache.js` · `utils/sync.js` · `utils/materialize.js` |
| 双人跨设备同步 | `POST /api/v1/sync/push {ops}` 逐条返回 `results[]`（`client_op_id` 幂等）；`GET /api/v1/sync/changes?since=` 增量流（seq cursor）与实体表同事务；`purge` 跨设备硬删防复活；`meta` 只同步白名单字段，token / serverUrl 等设备本地信息永不出本机 | `server/src/routes/sync.js` · `utils/sync.js` · `utils/store/outbox.js` |
| PC 离线也能接收上传（可选） | OSS 密文信箱（G 方案）：客户端端到端加密（tweetnacl + collectionKey）→ 私有 OSS inbox；预签凭证最小权限（只写 inbox、≤7 天）；PC 开机拉取解密落盘后删除对象，ILM 1 天兜底 | `utils/crypto.js` · `utils/oss-upload.js` · `utils/oss-offline.js` · `server/src/oss-*.js` |
| 图片 / GIF / 视频与存储预算 | 三版本：orig 原图（分片补传）、comp 1920/0.8、thumb 960/0.9（≤512KB）；客户端本地另有 320/480 缩略图；服务端 sharp 生成；`lowDisk` 时暂停原图补传（507） | `utils/photo-upload.js` · `server/src/routes/photos.js` · `server/src/disk.js` |
| 有仪式感的三模式浏览 | 晾绳（共享贝塞尔绳 + 拖拽弹簧）、图书（`flip.js` 物理翻页 + 手机竖屏层叠卡）、相册（月份吸顶 + 灯箱三槽）共用 store 实时互通；`bg-layer` 为背景唯一实现，`theme/starry` 原创主题 | `pages/rope` · `pages/book` · `pages/gallery` · `utils/flip.js` · `components/lightbox/` · `components/bg-layer/` |
| 手机 / 平板双端适配 | `layout.js` 以 `windowWidth>=600` 分级；手机 rpx、平板 `.tablet` px 覆盖；顶栏避开微信胶囊、底栏避开手势条；`reduceMotion` 全关动效；平板相册 6–8 列 | `utils/layout.js` · 各页面 `.wxss` |
| 低门槛自部署与可验证 | 客户端零 npm 运行时依赖、无构建步骤；`server/.env` 集中配置 + 启动自检（`STRICT_CONFIG=1` 缺配置拒启）；`ops/` 提供安装 / 备份（7 日 + 4 周轮转）/ 恢复 / 导出 / 部署 / 健康检查；`node:test` 全量测试与隐私探针 | `server/src/startup-guard.js` · `ops/` · `tests/` |

## 项目架构

![情侣相册项目架构总览](docs/assets/architecture.png)

> 架构图由 Archify 生成；可交互版本（缩放 / 路径追踪 / 深浅主题 / 导出）见 [docs/assets/architecture.html](docs/assets/architecture.html)（下载后用浏览器打开）。

**分层**

- **小程序端（离线优先）**：六页三模式 + 自研组件层（零第三方 UI 库）+ `utils` 能力层（数据与同步 / 交互与适配 / 安全与主题）。`theme/starry` 为原创主题资产，背景由 `tools/gen-backgrounds.js` 程序生成。
- **同步通道**：上行 `POST /api/v1/sync/push {ops}`（幂等、逐条 ack），下行 `GET /api/v1/sync/changes?since=` → `materialize` / `rehydrate`。入口 H1：微信 HTTPS → VPS frps 443 透传 → frpc → PC:443，TLS 在 PC 终止。
- **同步服务端（可选）**：Fastify `/api/v1/*` 路由（auth / couple / photos / sync / social / aggregate / oss）、code2Session 登录与会话、限流、sharp 缩略图、HMAC 签名发图、变更同事务写 `changes` 增量流。
- **数据层（全自持）**：MySQL 8.4（bind 127.0.0.1）主数据 + `STORAGE_ROOT` 照片三版本磁盘存储 + 可选 OSS 密文信箱；`ops/` 负责异盘备份与恢复演练。

**核心数据流**

1. **本端写入**：`store` 立即生效并写入 `outbox`（断网 / 关机不丢）。
2. **同步**：`push` 逐条确认；对端通过 `changes` 拉到增量 → `materialize` 拉取媒体 → 破图自动 `rehydrate`。
3. **跨设备删除**：软删除进回收站并同步；彻底删除 `purge` 为双方硬删（服务端同事务删行与三版本文件，陈旧 upsert 被跳过），不会复活。
4. **PC 离线（可选 G 方案）**：客户端加密上传到 OSS inbox → PC 开机拉取解密落盘 + 写 MySQL → 立即删除 OSS 对象。

**关键设计取舍**

- **本地优先而非云托管**：数据 100% 在自己手里；PC 关机 = 缓存模式，开机 = 增量同步。
- **只用 H1（frps 透传 + PC 终止 TLS）而非 DDNS 直连**：不挑网络（校园网 / 热点均可），PC 零入站，中继只见密文。
- **最终一致而非复杂冲突合并**：按 `seq` 顺序应用变更，`client_op_id` 幂等，软删 / `purge` tombstone 防陈旧数据复活。
- **OSS 只当「密文信箱」**：平时上传走 H1 直传基线路径，PC 离线时才暂存密文信箱，PC 开机拉取即删。
- **媒体分层**：orig / comp / thumb 三版本 + 本地 320/480 缩略图；`changes` 只预取 thumb，comp 与视频由灯箱按需拉取，控制流量与缓存体积。

> 更细的分层、接口契约与决策记录见 [docs/architecture.md](docs/architecture.md) 与 [docs/superpowers/specs/](docs/superpowers/specs/)。

## 三种模式

| 模式 | 页面 | 能做什么 |
|---|---|---|
| 晾绳 | `pages/rope` | 照片/图片集夹在下垂的绳子上轻轻晃；拖拽换位、拖到纸篓删除整夹、长按重命名/夹入更多/移下绳子；上传 ≤9 张自动夹上绳；在一起天数与纪念日倒计时 |
| 翻书 | `pages/book` | 点绳上的夹子进入图书阅读：封面 + 左右跨页，带速度判定与弹簧回弹的自然翻页；左页照片/视频、右页写感受心得、加标签、改日期地点、点赞、评论；可加照片、删页 |
| 相册 | `pages/gallery` | 手机相册风格：月份分组吸顶、手机 2~5 列 / 平板 6~8 列宫格、搜索（文字/地点/标签）、收藏、多选批量（夹到绳上/删除/恢复/彻底删除）、回收站、灯箱大图（滑动/保存/点赞/评论/标注）；图片/动图(GIF)/视频（宫格角标、灯箱播放、分类保存） |

三种模式共用同一数据层：增删照片、评论、点赞、时间标注实时互通；底部 **绳/书/册** 切换与右上 **背景切换** 常驻可见。

## 技术栈

**小程序端**
- 微信原生小程序（WXML/WXSS/JS，Skyline + glass-easel），零第三方 UI 库（自研组件），客户端零 npm 运行时依赖、无构建步骤。
- `utils/store.js`：唯一数据真源（wx storage 元数据 + outbox 幂等增量队列 + 软删除回收站 + revision）。
- `utils/cache.js`：LRU 缓存层；自上传原图 `ca-photos` 永不驱逐，远端衍生副本 `ca-cache` 预算默认 500MB。
- `utils/sync.js`：同步状态机 local / offline / syncing / online + 退避重试；Bearer token；`materialize` / `rehydrate` 负责远端文件落缓存与破图自愈。
- `utils/flip.js`：图书翻页物理唯一来源（拖拽角度映射、120ms 角速度窗口、临界阻尼弹簧）；`utils/layout.js`：设备分级与安全区唯一来源。
- `theme/starry/`：原创星夜主题 token、背景 manifest 与交互音效（背景由 `tools/gen-backgrounds.js` 程序生成，`npm run opt-bg` 生成运行时压缩资产）。

**服务端（可选，双人跨设备同步）**
- Node ≥22.9 + Fastify + MySQL 8.4 + sharp；默认只监听 `127.0.0.1`。
- 会话鉴权（Bearer）、签名 URL 发图（exp ≤300s）、变更同事务写实体表 + `changes` 增量流。
- 媒体三步流：`POST /api/v1/photos`（multipart comp+meta，沿用客户端 photo id；服务端生成 960/0.9 thumb）、视频海报 `POST /photos/:id/thumb`、原图补传 `POST /photos/:id/orig`。
- 端到端加密 OSS 信箱（可选）：PC 离线时客户端把密文暂存到私有 OSS inbox，PC 开机拉取解密落盘即删；预签凭证最小权限、≤7 天有效（详见 `docs/superpowers/specs/` §14）。

## 目录结构

```
├── app.js / app.json / app.wxss      入口、页面注册、主题 token
├── pages/                            六页：rope / book / gallery / footprint / us / bind
├── components/                       自研组件：mode-switcher / bg-switcher / bg-layer / lightbox / upload-sheet / sync-banner / undo-toast
├── utils/                            store / cache / sync / api / photo-upload / materialize / flip / layout / crypto / oss-*
├── theme/starry/                     主题：theme.js、背景 manifest + opt 运行时资产、音效
├── server/                           自建服务端（Fastify + MySQL + sharp + OSS 信箱）
├── ops/                              Windows 部署/备份/恢复 PowerShell 脚本
├── tools/                            构建与运维脚本：背景生成与优化、演示页、体积门禁、冒烟/隐私/性能探针
├── dev/                              本地 DevTools 探针与截图脚本（不入小程序包）
├── tests/                            node:test 全量测试
├── docs/                             architecture.md、架构图 assets/architecture.png 与交互版 .html、设计 spec、ops runbook、单文件演示页
└── 相册存储文件夹/                    服务端运行时数据根（gitignore，禁止提交）
```

## 快速开始

### 小程序端

1. 用微信开发者工具导入仓库根目录。`project.config.json` 的 AppID 是游客占位 `touristappid`，请替换为你自己的小程序 AppID。
2. 编译运行：首页即晾绳；空绳时可点「先看看示例」或「上传第一夹」。
3. 不接服务端时为本地模式，三模式与离线缓存全部可用。

### 服务端（可选）

1. 准备 Node ≥22.9 与 MySQL 8.4（utf8mb4）。
2. `cd server && npm install`，复制 `.env.example` 为 `.env` 并按注释填写（数据库、微信小程序凭据、`FILE_SIG_SECRET`、可选 OSS 信箱等）。
3. `npm start`（`--env-file-if-exists=.env`；`STRICT_CONFIG=1` 时配置不完整会拒绝启动）。
4. 打开小程序「我们」页填写服务端地址，按绑定页流程生成邀请码完成双人配对。
5. HTTPS 证书、备案域名、frp 内网穿透与备份脚本说明见 `docs/ops/` 与 `ops/`。

### 离线演示页

浏览器直接打开 `docs/demo-for-her.html`：单文件、零依赖、离线可玩的三模式演示（图片 base64 内嵌，本机 localStorage 存改动）。

## 脚本

| 命令 | 作用 |
|---|---|
| `npm test` | node:test 全量（提交前必须全绿） |
| `npm run sfx` | 生成交互音效 wav |
| `npm run demo` | 重建单文件演示页 `docs/demo-for-her.html` |
| `npm run opt-bg` | 由源图生成 `theme/starry/backgrounds/opt/` 1920/q80 运行时背景（含缩略预览与模糊铺底） |
| `npm run packsize` | 按 packOptions 统计主包体积，>2MB 失败 |
| `npm run smoke` | DevTools automator 三页冒烟 + 截图 `tools/shots/`（需设置 `WX_DEVTOOLS_CLI` 指向微信开发者工具 `cli.bat`） |
| `npm run probe` | 本地隐私探针（需 `MYSQL_TEST_DSN`）：无 token 401、跨情侣 404、签名 403、路径穿越拒绝等 |
| `npm run perf500` | DevTools 500 图性能探针 |
| `npm run ops-drill` | 备份恢复演练（需 `MYSQL_TEST_DSN` 与 `MYSQL_BIN`） |

## 测试

`npm test` 使用 Node 内置 `node:test` 串行执行。不提供 `MYSQL_TEST_DSN` 时，依赖真实 MySQL 的集成用例会按设计跳过；其余客户端、服务端、同步、加密与主题流水线用例照常运行。

## 文档

- [docs/architecture.md](docs/architecture.md)：分层架构与数据流（含架构总览图 [docs/assets/architecture.png](docs/assets/architecture.png)，交互版 [architecture.html](docs/assets/architecture.html)）
- [docs/superpowers/specs/](docs/superpowers/specs/)：设计 spec（数据模型、同步契约、UI 规范、G 方案 OSS 信箱等）
- [AGENTS.md](AGENTS.md)：开发约定、目录地图与验证纪律

## 第三方与素材

- `utils/vendor/tweetnacl.js`：vendored TweetNaCl 1.0.3（public domain / Unlicense）。
- `theme/starry/backgrounds/bg-*`：全部为本仓库 `tools/gen-backgrounds.js` 程序生成的原创背景（`npm run opt-bg` 生成运行时压缩资产），不含任何第三方 IP 素材。
- 开发期依赖仅 `sharp` 与 `miniprogram-automator`，不进入小程序运行时。

## License

本项目基于 [MIT License](LICENSE) 开源。
