# 情侣相册 · 架构文档

> 形式：markdown（唯一架构概述）+ 架构总览图 `assets/architecture.png`（Archify 生成，交互版 `assets/architecture.html`）。设计细节以 [spec](superpowers/specs/2026-11-14-couple-album-design.md) 为准。
> 入口决策：**只用 H1**（2026-11-15）。

![项目架构总览](assets/architecture.png)

## 总览（数据流）

```
手机微信（离线优先客户端）
  ├─ 三模式：晾绳 / 图书 / 相册（共用 store）
  ├─ 本地：wx storage 元数据 + ca-photos 原图(永不驱逐) + ca-cache LRU(500MB)
  └─ outbox 幂等队列（client_op_id，断网不丢）
        │ HTTPS Bearer 会话 + HMAC 签名 URL（exp≤300s）
        ▼
入口层（只用 H1）
  VPS frps TCP 透传 443 → frpc → PC:443
  TLS 在 PC 终止 · 中继只见密文 · PC 零入站(主动外连)
        ▼
用户 PC（Node ≥22 · 独立标准用户 · 计划任务自启）
  Fastify 直接终止 TLS · code2Session 登录 · 不透明会话
  routes /api/v1 · 变更同事务写实体 + changes 流
  sharp 缩略图 · 原图 offset 断点 · HMAC 签名发图
        ▼
数据层（全自持）
  MySQL 8.4（bind 127.0.0.1） + STORAGE_ROOT 照片三版本
  异盘备份 <BackupRoot>（默认 %USERPROFILE%\CoupleAlbumBackup，可传 -BackupRoot 指向另一块盘；7 日 + 4 周轮转）
```

## ① 前端 · 三模式（已落地）

| 模式 | 页面 | 核心交互 |
|---|---|---|
| 晾绳 | `pages/rope` | 共享贝塞尔绳索弹性、微 coverflow、3D 拖拽与跟手光影；拖拽换位/拖到纸篓删除/长按重命名·夹入·移下；上传 ≤9 张自动夹上绳 |
| 图书 | `pages/book` | 封面 + 左右跨页 + 双面 3D 纸页；折痕光影、草稿防抖、阅读位置恢复；左页照片右页手账/标签/日期地点/点赞/评论。手机竖屏为层叠卡片渲染路径（下层窗口来自 `utils/book-stack.js`，物理仍全部来自 `utils/flip.js`），平板与横屏仍是左右跨页 |
| 相册 | `pages/gallery` | 月份吸顶分组；筛选缓存与局部选择更新；搜索/收藏/多选批量/回收站；三槽灯箱、双击/双指缩放与连续回源 |

- 三模式共用 store：增删照片/评论/点赞/标注实时互通。
- 2026-12-03 性能周 1：相册 60 窗口 + 加载更多（灯箱仅已加载集）；绳图静态/夹子 transform；书页草稿局部 patch；背景 opt 增 240px preview；store 脏 key + addPhotos 批提交；页面订阅可见性守卫。worklet/list-view/图片管线未做。
- 2026-12-04 性能周 2：store 队列/实体拆分写、applyRemote 脏 key、批量删除恢复/purge；book data 仅 spreadCount/当前页/preview 等小字段（全量 spreads 留 JS）；灯箱 revision 缓存只重建 ±1 槽；静图 compPath 本地 1920；sync 首帧后 300ms 启动、load 小 key 优先、mp uploader reuseComp。
- 2026-12-04 性能周 3–4：相册改 custom + sticky-section + grid-view 直接子项，保留 60 窗口/吸顶/多选/灯箱；grid-item 用 JS 计算的显式高度保证行高。自上传静图新增 320/480 缩略图（gallery 320、rope 480、book 960、灯箱 1920 comp），旧照片回退 960，迁移工具手动调用。sync 只预取 thumb，comp/视频由灯箱 ensureComp 按需下载；视频无 comp 先显示 poster。worklet 适配层与探针已落地，但 DevTools 中 applyAnimatedStyle 无视觉证据，动画迁移暂缓，保留 legacy。
- 2026-12-12 worklet 样式层（默认关闭）：书页翻页（`follow-leaf/follow-shade/follow-gloss/book-shadow`）与绳页平移/拖拽（`rope-track`、拖拽浮层及其 tilt/阴影/高光）已实现 shared value + `applyAnimatedStyle` 样式层，物理仍由 `utils/motion`、`utils/flip.js` 计算（写 shared，不改判定），绘制公式统一抽到 `utils/book-paint.js`、`utils/rope-paint.js`。**快路径冻结**：`utils/config.js#workletFast=false`（页面取 `config.workletFast || meta.workletFast`），DevTools 模拟层不渲染 `applyAnimatedStyle`、重编译后仍复现翻页动效消失，真机可用性无证据，全部走 legacy；启用需同时满足开关、`ios`/`android`、非 `reduceMotion`、绑定成功，绑定失败整页回退。见 spec 2026-12-04 §15。
- `utils/motion/` 提供零依赖帧调度、解析弹簧、惯性和触点倾斜；`utils/view-state.js` 只存内存 UI 状态；`utils/media-window.js` 与 `utils/lightbox-math.js` 负责灯箱三槽和连续转场几何。小程序引用 motion 必须显式到 `index.js`。
- 2026-12-11 材质与按压：按压唯一真源 `styles/kit.wxss`（`.k-tap` + `k-press/k-press-sm/k-press-fade`），`app.wxss` 与六个含按钮组件首行 `@import`；Skyline 不支持 `:active`，全站改 `hover-class` + `hover-start-time="0"` / `hover-stay-time="120"`；过渡只允许 transform/opacity，禁用 `will-change`/`backdrop-filter`；灯箱缩放只在跨 1 倍阈值与 `bindscaleend` 回写，相册滚动期合并刷新，书页旋转层去模糊阴影。细则见 `docs/superpowers/specs/2026-12-11-ui-kit-material-motion.md`。
- 2026-12-12 视觉升级与转场：`app.wxss` 新增字号/圆角/描边/阴影/层级/材质 token（`--k-fs-*` `--k-r-*` `--k-sh-*` `--k-glass-1/2/3` `--k-edge(-soft)`）；**Skyline 的 `box-shadow` 不支持多层叠加**，顶光改由渐变背景承担，材质全面转单层阴影；`reduceMotion` 改由 `.reduce-motion` 覆盖 `--k-dur-* = 0ms`（CSS 变量跨组件隔离继承），并删除在 Skyline 无效的 `@media (prefers-reduced-motion)`；三模式切换统一走 `utils/route.js`（`wx.navigateTo` + 预设 `routeType: wx://zoom`，栈去重 + 400ms 防连点 + 栈深 ≥4 回落 `redirectTo`，`MODE='plain'` 一行回退）。
- 底部绳/书/册切换 + 右上背景切换按钮**常驻可见**；交互音默认开、首页一键静音。背景切换按钮以 `inline` 内联进页头（rope/gallery/book），不再 fixed 悬浮压住同步横幅和首块卡片。
- 上传半屏 `components/upload-sheet`：九宫格预览、逐张 SVG 进度环、单张失败重试、文案/日期（EXIF 优先）/位置开关/Wi-Fi 原图补传开关；拼接规则集中在 `utils/upload-sheet.js`。绳页另有“待上传 N 张”角标与“去年的今天 / 最近的回忆”横条；“我们”页提供双头像卡（chooseAvatar）与昵称输入，头像落 `ca-photos`。
- Skyline + glass-easel；零第三方 UI 库；客户端零 npm 运行时依赖。
- 背景唯一清单 `theme/starry/backgrounds/manifest.js`，运行时引用 `opt/` 1920/q80 压缩资产（PNG 保留透明），源图由 packOptions 排除；配色取 `app.wxss` 的 `--k-*` token。
- 主包体积：packOptions 排除 server/docs/tools/tests/node_modules/数据根/背景源图/DevTools 脚手架/.superpowers/私有配置；`npm run packsize` 实测 **118 文件 / 1,014,511 字节 / 0.97MB / PACK_OK**（采集 2026-12-04）。
- 设备适配：`utils/layout.js` 以 `windowWidth>=600` 分手机/平板；手机 rpx、平板 `.tablet` + px 覆盖；顶栏从胶囊下沿开始、底部让出手势条；iPad 用 `resizable` 支持横竖屏，Android 平板不强制横屏。Skyline 不支持宽度 media query。相册平板 6–8 列，图书舞台限宽 900/限高 860；缩略图 960/0.9。

## ② 传输层 · 离线优先

- HTTPS Bearer 会话 + HMAC 签名 URL（exp≤300s）。
- outbox 幂等队列（client_op_id），断网不丢；push/pull 均带 Bearer token。
- 图片跨设备：客户端 comp 1920/0.8 → `POST /api/v1/photos`（保留客户端 photo id，服务端 sharp 生成 960/0.9 thumb）→ changes 携带 `remoteUrls` → 对端落 `ca-cache`。
- sync 四态 local / offline / syncing / online + 退避重试。
- 缓存层：`ca-photos` 自上传原图**永不驱逐**；`ca-cache` 远端衍生副本预算 500MB，驱逐 orig→comp→thumb 同级 LRU、时间戳单调；清空只清缓存。
- 破图自愈：image binderror → rehydrate 重拉缺失版本。
- 服务端 `/health` 带回 `{db,diskFreeMb,lowDisk}`；`diskFreeMb` 低于 10GB 时客户端横幅告警并暂停原图补传，`POST /photos/:id/orig` 直接 507（压缩图仍收）。`POST /sync/push` 逐条返回 `results[]`，单条失败只带 `error`、不中断同批，客户端 ack 后 toast 明示。

## ③ 入口层 · 只用 H1

- **H1**：VPS frps TCP 透传 443 → frpc → PC:443。
- TLS 在 PC 终止（Let's Encrypt DNS-01 + acme.sh），**中继只见密文**；VPS 无证书/私钥。
- PC **零入站**、frpc 主动外连 VPS、开机自启 → 校园网/家里/热点均可用，不挑网络。
- 域名 A 记录指 VPS **固定 IP** → **无需 DDNS**。
- 需 VPS（1C1G）+ 域名 + ICP 备案；备案期间体验版真机开"开发调试"过渡。
- **H2（IPv6+DDNS 直连）已放弃**（2026-11-15）：依赖各网络入站策略、热点基本不通，不满足"不连校园网都能传输"。

## ④ PC 服务器

- Node ≥22 + Fastify 直接终止 TLS；独立 Windows 标准用户 + 计划任务自启。
- code2Session 登录 → 不透明会话 token（sessions 存 sha256）；情侣绑定表。
- 限流 login 10/min/IP、上传 60/min/user；moderation 内容安全开关（体验版 off）。
- routes /api/v1：auth · couple · photos · sync · social · aggregate(footprint/home)。
- 变更同事务写实体表 + changes 增量流（seq cursor，软删/彻底删 tombstone；按 seq 顺序最终一致，revision 仅作服务端版本号，暂不做 LWW 冲突合并）；purge 同事务删 interactions 与磁盘三版本文件，另一端硬删，purge 后陈旧 upsert 跳过。
- files/sharp/mysql2：HMAC 签名发图防穿越；按扩展名返回 image/* 与 video/*；sharp 生成 960/0.9 缩略图（GIF 取首帧）；原图 offset 断点（仅图片）；multipart 上限 comp 图片≤3MB / GIF≤8MB / 视频≤50MB / thumb≤512KB（客户端 960/0.9）/ 视频海报≤2MB / orig chunk≤8MB。

## ⑤ 数据层 · 全自持

- MySQL 8.4（utf8mb4，bind 127.0.0.1）：users/couples/sessions/photos/albums/likes/comments/anniversaries/wishes/checkins/changes/pushed_ops/upload_sessions 等。
- STORAGE_ROOT = `仓库根目录/相册存储文件夹`（默认，Git ignore，禁止提交）：photos/{orig,comp,thumb} · tmp · export；ACL 仅服务用户；中文路径加引号。
- 异盘备份 `<BackupRoot>`（默认 `%USERPROFILE%\CoupleAlbumBackup`，可传 `-BackupRoot` 指向另一块盘）：mysqldump --single-transaction + robocopy photos，7 日 + 4 周轮转；restore 一键 + 演练计数比对；同盘不算灾备。

## ⑥ 运维与验证

- ops 脚本：install / backup / restore / export / healthcheck / deploy 已落地；备份/恢复/轮转/export 已由 `npm run ops-drill` 演练通过（2026-11-17），install/deploy 依赖管理员权限、计划任务与真实域名，本机未执行。
- 验证：`npm test` 全量（含小程序核心与服务端契约）+ 隐私探针 + 备份演练；具体数字随迭代见 README 验证记录。**未验证**：真机与读屏、平板 smoke、未配置 `MYSQL_TEST_DSN` 的 MySQL 集成用例。
- 证据分级：命令输出 > 守护测试 > 活文档自述 > 推断；未跑真机/冒烟如实写"未验证"。

## 已否决路线

- 云托管（用户指定本地）、云开发（发布后 19.9/月）、Supabase/LeanCloud（域名未备案/需自有备案域名/大陆链路慢）——留档 cost-optimization 计划。
- Qoder Sites 参赛 Web 支线（2026-12-17 用户决定整体删除；只保留小程序 + H1/Fastify 服务器）。
- H2 直连（2026-11-15 放弃，只用 H1）。
- SQLite（不用，主库 MySQL 8.4）。

## ⑦ OSS 密文信箱（G · 已写入 spec §14，待实现）

解决 PC 关机/她不在小程序时上传送不到。上传段走 OSS 公网（不挑网络），浏览/同步段仍走 H1。

```
她手机 → 加密(collectionKey) + 池内预签凭证 → OSS inbox（密文）
PC 开机 → 拉取 → 解密 → 落盘 + MySQL → 删除 OSS 对象 → changes 回执 → 双方
PC 在线 → POST /oss/policy 预签凭证池补满（≤7 天有效）
```

- 无常在线 signer；PC 在线预签、开机拉取，凭证即授权。
- OSS 全程密文（文件+元数据），阿里不可见明文；关版本控制、取走即删、ILM 1 天兜底。
- 图片/动图走 PostObject 表单（wx.uploadFile）；视频 G7 走 Multipart 分片。
- 池耗尽/过期 → 横幅提示，PC 在线走直传基线路径；OSS 暂时不可达由通用网络断重试覆盖（不单设回退预设）。
- 细节以 [spec §14](superpowers/specs/2026-11-14-couple-album-design.md) 为准。

## 决策状态

- 入口只用 H1（2026-11-15，已写入）。
- G 信箱已写入 spec §14（2026-11-15），**代码待实现**（G0–G6）；视频/动图 G7 单独立项。