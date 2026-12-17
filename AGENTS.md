# AGENTS.md · 代理协作规范

本文件约束所有 AI 代理与贡献者在本仓库的行为。与 README 冲突时以本文件为准。

## 仓库地图

- `pages/rope|book|gallery`：三模式页面（晾绳/图书/相册）。新增页面必须注册进 `app.json` 并接入 `mode-switcher`。
- `components/`：自研组件。**禁止引入 TDesign/WeUI 等第三方 UI 库**（Skyline 兼容坑 + 主题风格需自研）。组件按页注册：`app.json` 不设全局 `usingComponents`（会触发 lazyCodeLoading 按需注入告警并全量加载），每页在 `pages/<name>/<name>.json` 只声明自己用到的组件，`tests/page-components.test.js` 守卫。
- `utils/store.js`：唯一数据真源。所有增删改必须走 store 方法（自动写 outbox + revision + 持久化 + 通知）。**禁止页面直接改 wx storage 业务键**。照片含 `media`(image/gif/video)/`duration`(秒)，自上传静图另有可选 `thumb320`/`thumb480`（本地 320/480 缩略图）与 `compPath`（本地 1920/0.8 显示副本）。示例回忆（`sample:true`）仅存本机，不写 outbox/seq/changes，后续对示例实体的操作同样隔离。
- `utils/cache.js`：缓存层。ca-photos（自上传原图与本地 comp）永不进索引、永不驱逐；ca-cache 只装远端衍生副本；驱逐 orig→comp→thumb 同级 LRU、时间戳单调；image binderror 必须接 rehydrate；缓存管理入口在相册 ⋯ 菜单；清空缓存不得删自上传原图/本地 comp。
- `utils/layout.js`：设备分级与安全区唯一来源。`windowWidth>=600` 为平板；手机 rpx、平板用 `.tablet` 根类 + px 覆盖；Skyline 不支持宽度 media query，禁止用 `@media(min-width)` 做适配；禁止按机型名判断。顶栏必须避开微信胶囊，底部必须避开手势条。
- `dev/`：本地探针与截图脚本（不入包）。
- `utils/sync.js`：同步状态机。服务器契约（2026-12-11 补充）：`GET /health` 带回 `{db,diskFreeMb,lowDisk}`，DB 不可用返回 503；`POST /api/v1/sync/push {ops}`（Bearer token）逐条返回 `results[]`（失败项带 `error`，不中断同批；客户端仅 ack 成功/dup/skipped，拒绝项进持久化未同步箱可重试/丢弃）；`GET /api/v1/sync/changes?since=&limit=`（camelCase 载荷；photo upsert 带 `media:[{kind,objectPath,version,size,contentType}]`，只含 ready 行）；照片 REST 补齐 `GET /photos`、`PATCH/DELETE /photos/:id`、`POST /photos/:id/restore`、`GET /photos/:id/urls`（Bearer 刷新 300s 签名 URL，破图自愈用）；`POST /api/v1/auth/logout-all` 吊销全部会话（401 区分 `revoked`/`expired`/`unauthorized`，revoked 不自动重登）；`POST /photos/:id/orig` 在 `lowDisk` 时返回 507（`server/src/disk.js` 是盘位口径唯一来源）；媒体走 `POST /api/v1/photos`（multipart comp+meta，沿用客户端 photo id；图片/GIF 服务端生成 thumb，视频海报走 `POST /photos/:id/thumb`）。meta op 只同步白名单字段（`bgId`/`togetherSince`/`profiles`，profiles 按用户 id 仅同步昵称与 http(s) 头像），token/serverUrl/me/partner/openid/onboarded/partnerId/pendingInviteCode 等设备本地字段永不入 outbox/changes。改契约必须同步改 `shared` 约定与 spec。changes 只预取 thumb；comp（含 GIF/视频）由灯箱 `ensureComp` 按需下载，禁止在 sync/materialize 预取。
- `utils/flip.js`：图书翻页物理唯一来源（拖拽角度映射、120ms 角速度窗口、松手判定、临界阻尼弹簧、左叶手势归属 `leftLeafIntent`）；book 页与演示页不得再手写阈值、固定时长翻页或 flip-leaf keyframe。左叶只翻上一页：向左拖为 26° 橡皮筋，快速左滑松手才交给下一页弹簧；演示页由 `npm run demo` 注入同一模块。**手机竖屏走层叠卡路径**（`onCard*` 手势 + `utils/book-stack.js` 下层窗口，见 `docs/superpowers/specs/2026-12-11-book-stack-design.md`）：`leftLeafIntent` 仅服务双页左叶，层叠卡双向拖拽仍只用 `dragAngle`/`sampleVelocity`/`releaseFlip`/`stepSpring`/`flipLight`；翻页状态机（`beginFlip`/`_settle`/`_tickFlip`/`_paintFlip`/`_commitCross`/`_finishFlip`）双模式共享，禁止为层叠另起一套。
- 缩略图：客户端自上传静图生成 320/0.85、480/0.85、960/0.9（`thumb320`/`thumb480`/`thumb`），comp 1920/0.8；gallery 用 320、rope 封面/选择器用 480、book 用 960、灯箱用 1920 comp；旧照片缺字段回退 960。迁移走 `utils/thumb-migrate.js` + `getApp().globalData.migrateThumbs()`，默认不自动跑。选图时静图落 `compPath`，灯箱优先 comp、`path` 原图只用于保存/补传；purge 同步删 320/480/960/comp；本地缩略图与 comp 不进 ca-cache 索引，远端 comp cache key 不变。服务端 sharp 生成 960/0.9 thumb，上限 512KB，comp 图片上限 3MB；GIF comp 存原动画文件（≤8MB，服务端首帧生成 thumb），视频 comp 存原片（≤50MB，ext 白名单），视频海报走 `POST /photos/:id/thumb`（≤2MB）生成同口径 thumb；orig 仅图片补传；改任一值必须同步 tests/fs.test.js、spec 与冒烟探针。WebP 在当前 DevTools 实测体积大于 JPEG，默认不采用。
- `theme/starry/backgrounds/manifest.js`：背景唯一清单，运行时指向 `opt/` 压缩资产（1920/q80，PNG 保留透明）；源图留在 backgrounds 根目录并被 packOptions 排除。增删背景只改 manifest + 源文件，跑 `npm run opt-bg` 生成运行时文件（含 `-blur.jpg` 铺底图与 `dims.js` 图幅/逐图 fit·focus 清单）；新图未调优时 `fit` 缺省 `auto` 走阈值兜底，已调优的逐图值以 manifest 为准。禁止页面硬编码背景路径。
- `components/bg-layer/`：背景显示唯一实现。固定视口（`position:fixed` + 显式 `width/height:100vw/100vh`，Skyline 不认 inset 撑开）+ 主图优先按 manifest 逐图配置渲染（`fit: cover|contain|auto` 与 `focus` 裁切焦点，经 `npm run opt-bg` 写入 `opt/dims.js`；`auto` 用 `utils/bg-fit.js` 的 `chooseBgFit`：失配度 m = max(图幅比/屏幕比, 屏幕比/图幅比)，m ≤ 1.5 铺满否则完整显示）+ 预生成 `-blur.jpg` 作加载/失败兜底（构建期模糊，运行时不跑 filter）；六页根节点必须把 `<bg-layer src="{{bgUrl}}">` 放首位，禁止再写 `background-image`，根 `page` 背景必须透明（否则 `z-index:-1` 层被遮）。修改背景显示口径需同步 spec §4.5。
- `components/upload-sheet/` + `utils/upload-sheet.js`：上传半屏唯一入口（九宫格、逐张进度环、单张重试、文案/日期/EXIF/位置/原图补传开关）；单文件处理走 `media.processFile`，拼接规则（caption 截断、显式日期覆盖 EXIF、关补传→`origStatus=skipped`）只在 `utils/upload-sheet.js` 里，禁止页面另写一份。`components/bg-switcher` 的 `inline` 模式必须内联进页头（rope/gallery/book），禁止再改回 fixed 悬浮压住横幅/首块卡片。
- G 方案（spec §14）分层：加密 `utils/crypto.js`（vendored tweetnacl，禁止换库不换测试）、投递 `utils/oss-upload.js`、离线编排 `utils/oss-offline.js`、凭证池走 `store` 的 `ossPolicies/takeOssPolicyFor`（设备本地，不进 outbox）；服务端 `oss-policy.js`（V4 签名）、`routes/oss.js`、`oss-http.js`、`oss-puller.js`、`oss-ingest.js`；AK/COLLECTION_KEY 只进 `server/.env`，`config.collectionKey` 经 TLS+会话下发，客户端只存 wx storage。真实 bucket 与 G0 真机性能未验证前不得声称 G 已验收。
- 包体积：主包必须 ≤2MB；`project.config.json` 的 packOptions 排除 server/docs/tools/tests/node_modules/数据根/背景源图/.superpowers/`project.private.config.json`/`dev` 等。改素材后跑 `npm run packsize`，必须 `PACK_OK`。
- `相册存储文件夹/`：运行时数据根，**已 gitignore，禁止提交其中任何内容**。
- `docs/superpowers/specs/`：设计 spec。架构级改动先改 spec 再改代码。

## 产物链与单一真源

- 真源：数据 `utils/store.js`、背景 `theme/starry/backgrounds/manifest.js`、配色 `app.wxss` 的 `--k-*`、按压交互 `styles/kit.wxss`、架构文档 `docs/architecture.md`、演示页模板 `tools/demo-template.html`。数量、枚举、文案不得在页面或脚本重复硬编码。
- 改背景文件/manifest 后跑 `npm run demo` 并核对演示页背景 id 与数量；改音效后跑 `npm run sfx`。只改源不重建产物视为未完成。架构文档 `docs/architecture.md` 为 markdown 真源，直接编辑、无派生物。
- 双写点已收敛（2026-11-20 T8）：`tools/demo-template.html` 的 `BGS` 改为 `__BGS__` 占位，由 `tools/build-demo.js` 从 manifest 注入；增删背景只改 manifest + 源文件，跑 `npm run opt-bg` 与 `npm run demo`，不得再新增手写副本。
- 依赖按 lockfile 装：`npm ci`；`sharp` 只是构建期 devDep，不得进入小程序运行时；不引入 bundler/TS 编译链；小程序生产链路（pages/components/theme 等主包）零 npm 运行时依赖。

## 本机环境与路径

- 本机是 Windows 中文路径：Node 脚本读写仓库文件显式 `utf8`；禁止用 PowerShell `Set-Content`/`Out-File` 写源码（BOM）。
- Git Bash 会把以 `/` 开头的参数当路径改写（如 `/pages/...` 变成盘符路径）；给 CLI 传此类参数用 `MSYS_NO_PATHCONV=1` 或改相对路径；临时目录/命令行参数用本机原生路径。
- 复用脚本放 `tools/`（受跟踪），路径基于 `__dirname` 推导；日志、截图、缓存、临时产物不入库。
- 同一文件禁止多代理并行编辑（`store.js`/`cache.js`/`sync.js` 为热点）；多字段改动一次改完并回读自检。

## 命令

- 测试：`npm test`（node --test；提交前必须全绿）
- 音效：`npm run sfx`
- 背景运行时资产：`npm run opt-bg`（源图 -> backgrounds/opt 1920/q80）
- 包体积：`npm run packsize`（按 packOptions 统计，>2MB 失败）
- 演示页：`npm run demo`（源模板 `tools/demo-template.html` -> `docs/demo-for-her.html`）
- UI 冒烟：`npm run smoke`（`tools/ui-smoke.js`；automator connect + 经 cmd.exe 拉起 cli auto，Node24 禁无 shell spawn .bat）；**常驻模式（推荐，不弹新窗）**：先 `npm run devtools`（只开一次窗口并打印端口），再用 `WX_AUTO_PORT=<端口> npm run smoke` 复用该会话；Skyline 下 `page.$$` 不可用，断言走 `wx.createSelectorQuery`（in appservice）+ `evalRetry` 重试；截图由 `mini.screenshot` 生成于 `tools/shots/`。未跑真机不得声称真机验证。
- 隐私探针：`npm run probe`（需 `MYSQL_TEST_DSN` + 3307；live HTTP 验 401/404/403/穿越/目录/MySQL 外连）；性能探针：`npm run perf500`（DevTools automator，会重置共享 storage，结束 resetAll）。
- 备份恢复：`ops/backup.ps1` / `ops/restore.ps1` / `ops/export.ps1` / `ops/healthcheck.ps1` / `ops/install.ps1` / `ops/deploy.ps1`；演练 `npm run ops-drill`（需 `MYSQL_TEST_DSN` + `MYSQL_BIN`，比对行数/文件哈希/轮转/export zip，写 `docs/ops/backup-drill.md`）。`ops/` 由 packOptions 排除。
- 无构建步骤：小程序客户端零 npm 运行时依赖；不要引入 bundler/TS 编译链。

## 代码风格

- CommonJS（`require/module.exports`），ES2020+；JSDoc 可选；不写 TS。
- 默认不写注释；仅在不显然的约束处写一行（如 Skyline 限制、幂等键）。
- WXML：内联文本必须 `text`/`span`；通用长列表 `scroll-view type="list"`；相册固定 `type="custom"` + `sticky-section` + `grid-view` 直接子项，`grid-item` 必须有显式高度，禁止恢复整月 wrapper 或引入 `grid-builder`（已知滚出屏幕 bug）；动画优先 CSS/worklet，不用 `wx.createAnimation`。
- worklet：页面只能通过 `utils/worklet.js` 使用 shared/绑定；shared 只镜像绘制，业务判定、排序和持久化仍以页面 JS/store 为准。**快路径默认关闭（2026-12-12 冻结）**：`utils/config.js` 的 `workletFast=false`，页面 `createWorklet({ enabled })` 取 `config.workletFast || meta.workletFast`；当前 DevTools 模拟层与真机反馈 `applyAnimatedStyle` 均不渲染样式（动画静默消失），未取得真机可用证据前不得默认开启。启用条件（全满足才走 fast path）：`enabled`、`platform` 为 `ios`/`android`、`reduceMotion=false`、绑定成功；任一关键绑定失败自动整页回退 legacy 且本次页面生命周期内不再重试。WXML 用 `useWorklet`/`dragWorklet` 停止输出对应 inline style，防止与绑定样式互斥。跟随手感仍由 `utils/motion`/`utils/flip.js` 物理与触摸事件驱动（写 shared 不 setData），动画公式统一在 `utils/book-paint.js`、`utils/rope-paint.js`，禁止页面另写。真机手感未在本机验证，不得声称真机通过。
- `<video>` 原生组件真机同层需实测；非阅览面（宫格/绳夹/书页）一律只显示静帧 `thumb`，GIF 动画与视频播放只在灯箱按真实格式渲染，书页视频显示播放角标；图书翻页用显式 touch + `gesture.swipeDir`（弃 swiper），拖拽物理走 `utils/flip.js`。
- WXSS：颜色一律取 `app.wxss` 的 `--k-*` token 或 theme.js；禁止默认灰；滚动条自绘（app.wxss 已定义）。
- 按压反馈禁用 `:active`（Skyline 不支持），统一 `class="… k-tap"` + `hover-class="k-press|k-press-sm|k-press-fade"` + `hover-start-time="0"` + `hover-stay-time="120"`；选中态必须写组合选择器（如 `.ms-active.k-press-sm`）；`transition` 只允许 transform/opacity；禁用 `will-change`/`backdrop-filter`。新组件若使用按压类必须在 wxss 首行 `@import "../../styles/kit.wxss";`。细则见 `docs/superpowers/specs/2026-12-11-ui-kit-material-motion.md`。
- `app.json` 开 `defaultContentBox: true`，border 计入外尺寸：改材质只允许换 `border-color`，`border-width` 逐字保留；`mode-switcher` 的 padding/border/ms-btn 高度与 `utils/layout.js` 的 modeHeight 硬耦合，不得改。
- 平板装饰动画只用 transform/opacity，每页常驻循环 ≤2 个，`reduceMotion` 必须全关；装饰只能用现有主题资产/图标，新增素材需过 theme 层。
- 组件通信：properties + triggerEvent；跨页状态走 store.subscribe，禁止全局变量散落。
- 删除必须软删除（回收站）；彻底删除需二次确认并清理本地文件。跨设备 purge 为双方硬删：本端清 ca-photos/ca-cache，服务端删 photos 行 + likes/comments/upload_sessions + 三版本磁盘文件，另一端收到 purge 直接移除记录与本地/缓存副本（不进回收站）；purge 后的陈旧 photo upsert 服务端跳过，防复活。
- 所有失败路径必须有用户可见文案；禁止静默吞错（catch 后至少 toast 或横幅）。

## 隐私与安全

- 密钥（WX_SECRET、DB_PASS、FILE_SIG_SECRET、DNS_TOKEN）只进 `server/.env`（gitignore）；仓库只允许 `.env.example`。
- 照片路径只从 store/DB 取，禁止拼接用户输入路径。
- 隐私接口（chooseMedia/saveImageToPhotosAlbum/saveVideoToPhotosAlbum/getLocation）前置 `wx.requirePrivacyAuthorize`。
- 体验版 mechanics：二维码 7 天有效、成员名单上限 15、每月登录后台；相关改动需更新 spec §7。
- OSS 信箱（G，spec §14）：上传段必须密文（文件+元数据），第三方不可见明文；预签凭证最小权限（只 inbox 写、前缀+大小+有效期≤7天）；关版本控制、取走即删；collectionKey/OSS AK 只进 server/.env。

## 提交纪律

- scoped add：按文件名加，禁止 `git add -A`。
- 代码与文档拆分提交；commit message 不用反引号。
- push 需用户当次明确授权；未授权只 commit。
- 提交前跑 `npm test`；UI 改动跑 `tools/ui-smoke.js` 或真机验证并在总结中如实说明验证范围。
- 验证命令退出码单独取：`npm test > test.log 2>&1; echo "TEST_EXIT=$?"`；禁止 `npm test | tail` 后用 `$?`（那是 tail 的）。
- 远端状态用 `git ls-remote origin` 复核；`git fetch` 的远端跟踪引用可能不落盘，不以 `[gone]` 判断。
- 回滚用分支或文件副本；避免裸 `git stash`（分离 gitdir/共享工作区曾出现 stash 触发对象库损坏）。

## 测试要求

- 新 store 方法必须补 tests/store.test.js 用例（含失败臂）。
- 同步改动必须补 tests/sync.test.js（online/offline/local 三态）。
- 断言必须能失败：禁止只断言计数不断言内容。
- 测试用 `memoryFs`/`memoryStorage`；新增真写盘用例先把根重定向到临时目录，禁止触碰 `相册存储文件夹/` 与真实 storage。
- 缓存键必须覆盖所有影响输出的维度（kind/id/尺寸/编码等）；新增维度配多档差异断言，防止不同输入“假一致”。
- `catch` 不得把失败降级成空值/默认值让用例假通过；失败臂必须能真红。

## 验证与取证

- 证据分级：命令输出 > 守护测试 > 活文档自述 > 推断。总结只写实际跑过的范围；未跑真机/DevTools 冒烟就明确写“未验证”。
- UI 改动：DevTools CLI 未拉起时接口可能“假成功”，先用进程/CLI 输出确诊；预览清编译缓存→刷新→截图两次（首帧常空白）；控制台过滤空串只代表无匹配，不等于无报错。视觉/裁切/动画改动必须截图级验证。
- 长耗时验证放后台，不以耗时为由缩减范围；失败如实记录，不重试到绿为止。

## 文档与档案

- `docs/superpowers/specs/` 为设计 spec，架构级改动先改 spec 再改代码。
- 活文档（README/AGENTS/spec）与实现同步；生成物、日志、审计输出与活文档分开。

## 设计边界

- 三模式（晾绳/图书/相册）为用户拍板的核心体验，不得合并或删减。
- 背景切换、模式切换按钮必须常驻可见。
- 主题资源全部为原创程序生成资产，禁止引入未授权的第三方 IP 素材；换主题只改 theme 层，不动业务代码。