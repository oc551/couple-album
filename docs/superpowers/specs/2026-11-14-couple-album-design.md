# 情侣相册（Couple Album）设计 Spec

日期：2026-11-14 · 状态：待用户审阅 · 仓库：oc551/couple-album · AppID：touristappid

## 0. 决策台账

| # | 决策 | 结论 |
|---|---|---|
| 1 | 使用/发布 | 体验版两人永久用；预留发布合规钩子（隐私指引第一天配、内容安全可开关） |
| 2 | 后端 | 用户 PC 全自建：Node + Fastify + MySQL 8.4 + sharp + 磁盘存储；数据 100% 自持 |
| 3 | 数据库 | MySQL 8.4 LTS（utf8mb4，bind 127.0.0.1）；不用 SQLite |
| 4 | 存储根 | 仓库根目录/相册存储文件夹（默认，可由 STORAGE_ROOT 覆盖；photos/{orig,comp,thumb}、tmp、export）；已 gitignore |
| 5 | 入口 | **只用 H1**（VPS frps TCP 透传 → frpc → PC:443，TLS 在 PC 终止、中继只见密文，需 VPS+域名+ICP 备案）；H2 直连已放弃（2026-11-15：依赖各网络入站策略、热点基本不通，不满足"不连校园网都能传输"） |
| 6 | 在线率 | PC 关=本地缓存浏览+上传排队；PC 开=增量同步真相册（离线优先客户端） |
| 7 | 范围 | 完整体验版：相册闭环+天数/纪念日+点赞评论+地图足迹+愿望清单/打卡 |
| 8 | 存储版本 | 压缩图+缩略图即时传；真原图 Wi-Fi 后台断点补传；PC 三版本全存 |
| 9 | 视觉 | 星夜主题 token（8 张素材）；theme 层可整套替换（IP 边界） |
| 10 | 隐私 | 会话鉴权+签名 URL；密钥不入 git；G 信箱段客户端加密（手机→OSS→PC 密文、PC 落盘明文，见 §14）；完整零知识 E2EE 仍列二期可选 |
| 11 | git | 本地已 init；remote 已连；push 待用户当次授权 |
| 12 | 上传缺口 | PC 关机/她不在小程序时上传送不到（微信后台 5s 中断）→ OSS 当 inbox 信箱解耦（G，见 §14） |
| 13 | 信箱形态 | G：OSS 密文信箱 + 预签凭证池，无常在线 signer；PC 在线预签、开机拉取解密落盘删除 |
| 14 | 信箱隐私 | OSS 全程密文（文件+元数据），阿里不可见明文；满足"任何第三方持链不可见" |
| 15 | 吊销 | 已发凭证 ≤7 天有效（用户接受）；即时吊销需 PC 在线改 bucket policy |
| 16 | 媒体范围 | 客户端本地添加/播放：图片/动图(GIF)/视频（2026-11-15 增补，见 §4.6）；视频的服务端上传/转码仍归 G7（Multipart+ffmpeg+预算），不阻塞本地媒体 |

## 1. 目标与非目标

目标：只属于两人的私密回忆空间——双人共享上传/浏览/组织（时间线+相册+纪念日）、情感互动（点赞/评论/天数/愿望/打卡）、地图足迹、星夜视觉贯穿；隐私绝对优先（任何第三方持链不可见）。

非目标（YAGNI）：公开分享/社区 feed、多情侣支持、支付、陌生人社交、跨端 H5/App、完整零知识 E2EE（G 信箱段加密见 §14，PC 为受信端点、非零知识）。

## 2. 总体架构

```
手机微信（离线优先客户端）
  ├─ 本地缓存：缩略图/已看原图（LRU 上限可配）+ 元数据镜像
  ├─ Outbox：上传/点赞/评论/愿望 写入队列（持久化）
  │   HTTPS（Bearer 会话 / 签名 URL）
  ▼
入口层（只用 H1）
  H1：VPS frps TCP 透传 443 → frpc → PC:443（TLS 在 PC 终止，中继只见密文）
  PC 零入站、frpc 主动外连 VPS；域名 A 记录指 VPS 固定 IP（无需 DDNS）
  ▼
用户 PC
  Node(Fastify) 直接终止 TLS（Let's Encrypt DNS-01，acme.sh 续期）
  ├─ 鉴权 code2Session → 不透明会话 token；情侣绑定表
  ├─ 业务 API + HMAC 签名 URL 发图（exp≤300s）
  ├─ @fastify/multipart 收图；sharp 缩略图；原图 offset 断点补传
  └─ MySQL 8.4(127.0.0.1) + STORAGE_ROOT 照片三版本
  运维：开机自启（独立标准用户）/ 每晚异盘备份 / 健康检查 / 证书续期
```

入口部署（H1，2026-11-15 定）：买 1C1G VPS+域名+ICP 备案；frp 单二进制 TCP 透传 443/80，TLS 在 PC 终止（Let's Encrypt DNS-01），中继只见密文；PC 零入站、frpc 主动外连、开机自启，故校园网/家里/热点均可用；域名 A 记录指 VPS 固定 IP，无需 DDNS；备案期间体验版真机开"开发调试"过渡。H2（IPv6+DDNS 直连）已放弃：依赖各网络入站策略、热点基本不通。入站实测不再是入口决策前置（H1 零入站）。

在线率与同步：客户端三态 `online / offline-cache / syncing`；`GET /health` 短超时探活；离线横幅明示"缓存模式/排队 N 条/电脑开机后同步"。同步=拉 `GET /sync/changes?since=cursor`（统一变更流，软删除带 tombstone）+ 推 outbox（`POST /sync/push`，client_op_id 幂等）；冲突=服务端 revision last-write-wins。PC 唤醒后 frpc/服务自启，客户端退避重试自动恢复 online（目标 ≤5s）。

## 3. 技术栈

前端：微信原生小程序（WXML/WXSS/JS ES2020+ + JSDoc）；Skyline + glass-easel（保留模板；scroll-view type="list"、text/span 内联、z-index 同层、worklet 动画；PC 微信回退 webview 双兼容）；零第三方 UI 库（自研星夜组件套）；自研轻量 store + 三层本地持久化（wx storage 元数据镜像 / FileSystemManager 文件 LRU / outbox）；api client 封装（超时/退避/离线挂钩）；原生 map 组件（真机验证）；wx.requestSubscribeMessage 可选提醒；wx.loadFontFace 展示字体 ZCOOL KuaiLe 子集（自服务器，离线降级系统字体）；客户端零 npm 依赖。

后端：Node ≥22 LTS（ESM）；Fastify + JSON Schema 校验；@fastify/multipart；mysql2/promise 连接池；sharp；node:crypto HMAC；不透明会话 token 存 DB；Node 直接终止 443（不引 nginx）；acme.sh DNS-01 续期 + 计划任务；计划任务开机自启、独立 Windows 标准用户；@fastify/rate-limit。

共享与工程：monorepo（miniprogram/ server/ shared/ ops/ docs/）；shared/protocol.js 为同步格式唯一真源（客户端轻量校验器 + 服务端 schema 同源）；server 测试 node:test + fastify.inject + 本地 MySQL 测试库；客户端 miniprogram-automator + 真机矩阵；eslint；GitHub Actions 跑 server 测试（可选）；ops/ 脚本：install / install-relay / backup / restore / renew-cert / deploy / healthcheck。

## 3.5 存储路线决策（2026-11-14 终版：本地存储+缓存）

**用户拍板：不做云托管；本地存储加缓存。**（云托管方案因成本与域名限制已否决）

主路线：
- **本机为唯一真源**：元数据 wx storage；自上传原图/压缩/缩略落 `USER_DATA_PATH/ca-photos`（永不驱逐）；运行时数据根 仓库根目录/相册存储文件夹（默认，可由 STORAGE_ROOT 覆盖）供 PC 源站与归档。
- **LRU 缓存层** `utils/cache.js`：远端衍生副本落 `USER_DATA_PATH/ca-cache`；预算 meta.cacheLimitMB（默认 500MB）；驱逐顺序 orig→comp→thumb、同级 LRU、单调时间戳；清空只清缓存。
- **破图自愈**：image binderror → `rehydrate(photoId)` 重拉缺失版本。
- **同步**：transport 可插拔 http；`meta.serverUrl` 指向 PC 源站（H1 frp 中继，见 §2）；PC 关=缓存模式+outbox 排队，PC 开=增量同步真相册；materialize 把远端 remoteUrls 落缓存。
- **PC 关机上传（G）**：走 OSS 密文信箱＋预签凭证池（PC 在线预签、开机拉取解密落盘删除），见 §14；不改变 ca-photos 永不驱逐与浏览/同步段。
- 成本：软件 0 元；电费（PC 常开 5~40 元/月）或定时开机；另加 VPS+域名+备案（H1 必需）。隐私：全自持（H1 中继仅密文）。
- 缓存管理入口：相册 ⋯ 菜单（用量/上限/清空）；设置页（F4）后续提供上限滑杆。

## 4. 前端设计

艺术方向"星夜的甜酷闺房"：淡紫雾面大场 + 奶油白卡片 + 樱粉 accent + 星夜黑蕾丝压甜腻。

色彩 token（目标对比度实施时探针复核）：k-bg #F3EFF7 / k-bg-deep #B9AECB / k-surface #FFFDFB / k-veil rgba(255,253,251,.82) / k-ink #3A3140（对奶油底 ≥12:1）/ k-ink-soft #6E6478 / k-accent #F2A7C3（配 ink 文字）/ k-accent-deep #B8447C（主按钮配白字 ≥4.5:1）/ k-lace #241F26 / k-lav #8F7FA8 / 语义 #7FBF8E #E8B04B #D9534F #7A9CC6 / hero 渐变 160deg #B9AECB→#E8D9E6 55%→#F6E3EC。

页面（自定义 tabbar 4 tab：首页/相册/足迹/我们）：
- 首页：壁纸 20770 全幅 hero + 蕾丝下缘；奶油卡"在一起第 N 天"展示字体大数字 + 双头像蝴蝶结连接 + 纪念日倒计时 chip；"今天的回忆"去年今日卡；最近 6 图横条；顶部静音键；离线横幅槽；可拖拽蝴蝶结 FAB 上传。
- 相册：时间线/宫格双视图；月份组+蕾丝分隔+日期徽章；3 列方图奶油缝；下拉刷新星夜探头；空状态素材 20776 线稿+引导文案。
- 上传半屏：9 宫格预览+逐张进度环、文字、日期（默认 EXIF）、位置开关、"Wi-Fi 补传原图"默认开；离线提交→排队徽章。（2026-12-11 落地：`components/upload-sheet` + `utils/upload-sheet.js`；进度环为逐张 SVG，单张失败可重试；EXIF 读不到时回退当前时间；关闭 Wi-Fi 补传的照片 `origStatus=skipped`）
- 大图：全幅 swiper 原图（签名 URL）、长按保存、底部蕾丝条=骷髅爱心点赞（worklet 粒子）/评论/信息；左滑编辑删除；评论抽屉奶油 veil。
- 足迹：地图第一入口（星夜头 pin、城市 marker、心愿地虚线 pin）；底部 sheet 照片先行城市详情；年份/季节 chips。
- 我们：纪念日倒计时/正计时双态；愿望清单（wish→done、完成关联照片）；打卡月历蝴蝶结印章；设置（缓存上限滑杆、补传开关、动效减弱、静音、主题包切换位、退出所有设备）。
- 绑定页：壁纸 20777 纹样底+奶油面板；生成邀请二维码/6 位码或输入码；配对动画双星夜头系蝴蝶结。

动效（worklet/页面级帧调度，交互动画优先 ≤300ms）：hero 视差+卡片 stagger 上浮；点赞骷髅心爆发+6 粒粉点；FAB 按压 squash；宫格按压 0.96 回弹；同步旋转骷髅 toast；滚动条自绘 6rpx 淡紫 thumb（webview 回退 ::-webkit-scrollbar 同语言）。常驻 idle 循环不再作为默认装饰，晾绳与图书的运动由手势、惯性和弹簧驱动。交互音（点赞/上传成功轻 pop）默认开、首页顶部一键全静音；无背景音乐。

主题层：原创背景素材处理后进 `theme/starry/`（hero 裁切/纹样 tile/线稿空状态/贴纸）+ theme.js 集中 token；主题可整包替换，不动业务代码。

### 4.5 三模式阅读与背景库维护（2026-11-15 增补）

三模式共用 store 与自研组件，为用户拍板的核心体验，**不得合并或删减**：

- **晾绳 `pages/rope`**：照片/图片集夹在下垂绳上，横滑时绳索与夹锚点共用弹性曲线，夹子按视点产生微景深；拖拽换位、拖到纸篓删除整夹（二次确认）、长按动作面板（重命名这一夹 / 夹入更多照片 / 移下绳子保留相册 / 删除整夹）；上传 ≤9 张自动夹上绳；顶部在一起天数与纪念日倒计时。
- **图书 `pages/book`**：封面 + 左右跨页 + 3D 翻页叶（leafturn 0.42s）；左页照片、右页感受心得 / 标签 / 日期地点 / 点赞 / 评论；可加照片、删页。翻页触发口径（弃 swiper 改显式手势）见 §4.7。
- **相册 `pages/gallery`**：月份吸顶分组；手机 2~5 列 / 平板 6~8 列（`meta.cols` 为手机基线，平板派生）；搜索（文字 / 地点 / 标签）；收藏；多选批量（夹到绳上 / 删除 / 恢复 / 彻底删除）；回收站；灯箱大图（滑动 / 保存 / 点赞 / 评论 / 标注）；首屏与搜索默认只渲染 60 张窗口，滚动到底或点“加载更多”再追加，灯箱只接收已加载窗口的 flatIds（2026-12-03 性能周 1）。

**常驻控件**：底部 mode-switcher（绳/书/册）与右上 bg-switcher 全页面常驻可见，不得隐藏或合并。bg-switcher 以 `inline` 内联进页头右上区（rope/gallery/book），不得再以 fixed 悬浮压住同步横幅或首块卡片（2026-12-11 修）。

**背景库维护流程**：增删背景只改 `theme/starry/backgrounds/manifest.js` + 源素材，禁止页面硬编码背景路径；运行时只引用 manifest 指向的 `opt/` 压缩资产（1920/q80，PNG 保留透明），源图由 packOptions 排除；改背景源图后跑 `npm run opt-bg`、`npm run demo` 与 `npm run packsize`。同一 opt-bg 流程生成 240px preview，背景面板只加载 preview，点选后再由 bg-layer 加载 1920 主图（2026-12-03）。已知双写点 `tools/demo-template.html` 的 `BGS` 为 manifest 手写副本，改背景必须两处同步（后续收敛为构建注入）。

**背景显示契约（2026-12-12 逐图调优）**：六页统一用 `components/bg-layer` 渲染背景，页面根节点禁止再写 `background-image`。背景层固定视口（`position:fixed` + `100vw/100vh`）。主图优先按 manifest 逐图配置：`fit: cover|contain|auto`（缺省 `auto`）与 `focus`（cover 裁切焦点，缺省 `50% 50%`），由 `npm run opt-bg` 连同图幅写入 `opt/dims.js`；当前 8 张已逐图定策——bg-04/05 为双崽构图用 `contain` 保完整，bg-01/02/03/06/07/08 用 `cover` + 各自焦点（如 bg-01 焦点 `50% 62%` 保住下半部角色）。`auto` 走 `utils/bg-fit.js` 的 `chooseBgFit`：m = max(图幅比/屏幕比, 屏幕比/图幅比)，m ≤ 1.5 铺满否则完整显示；窗口 resize 时 auto 重算（2026-12-12 用户拍板：逐图用心调，auto 只作兜底）。预生成 `-blur.jpg` 作加载/失败兜底并填补 `contain` 留边。模糊在构建期由 `npm run opt-bg` 烘焙，运行时零 filter/transform/全屏动画，避免低端机全屏模糊的每帧开销；主图通过 1px 隐藏 `<image>` 探针的 `bindload` 置 `.bg-main-ready` 做 opacity 淡入（`--k-dur-fade`，reduceMotion 归零，1500ms 定时器兜底，失败保持 blur，fit/focus 与背景结构不变，2026-12-17）。根 `page` 背景必须保持透明，否则 `z-index:-1` 的背景层会被根背景遮住；`.page` 不再承担背景，也不因书页等内容高度变化而缩放背景。Skyline 下固定层无法靠 `left/top/right/bottom` 撑开，必须显式 `width/height`。

**调研来源**（交互原理参考，名称沿用计划调研）：晾绳＝SnapLine 式绳线夹挂（下垂 / 拖拽 / 纸篓）；图书＝flipbook 式 3D 页叶翻转。

### 4.6 多媒体类型（2026-11-15 增补）
- 照片模型增字段 `media`：`image`/`gif`/`video`（缺省按 image，兼容旧数据）；视频增 `duration`（秒）。
- 选择器统一 `wx.chooseMedia`（mediaType:['image','video']，sizeType:['original'] 以保留 GIF 动画，maxDuration:60）；GIF 由扩展名判定，视频由 fileType 判定。
- 缩略图：image/gif 走 offscreen canvas（GIF 缩略图为静帧，原 path 保留动画）；视频用 chooseMedia 的 thumbTempFilePath 作海报。
- 渲染：列表/绳夹/书页等非阅览面一律只渲染静态缩略图（`thumb`），GIF/视频不就地播放；点进灯箱才按真实格式渲染：`media==='video'` 用 `<video controls poster>`，否则 `<image>`（GIF 原生播放）。宫格/绳夹/书页视频加播放角标、GIF 加 GIF 角标。
- 保存：视频 `wx.saveVideoToPhotosAlbum`，图片 `wx.saveImageToPhotosAlbum`；均前置隐私授权。
- 本地 comp（2026-12-04 性能周 2）：自上传静图在选图时另存 1920/0.8 `compPath` 到 ca-photos；灯箱优先显示 `compPath`，原 `path` 只用于保存到相册/补传；purge/彻底删除同时删除 compPath。GIF/视频不生成独立 comp（沿用 path）。本地 comp 不进 ca-cache 索引，远端 comp cache key 不变。
- 本地存储：自上传媒体（含视频）落 ca-photos 永不驱逐。跨设备直传（2026-11-17 G7）：GIF 原文件作 comp（保留动画），服务端 sharp 取首帧生成 thumb；视频原片作 comp（≤50MB，扩展名白名单 mp4/mov/m4v/3gp/webm），客户端海报经 `POST /photos/:id/thumb` 生成同口径 thumb；`orig` 仍仅图片补传。远端 comp 按 `compExt` 落 ca-cache（.gif/.mp4 等），非阅览面仍只用 thumb，灯箱才按真实格式播放。OSS 信箱的 Multipart/转码仍归 §14 G7。

### 4.7 图书触屏翻页（2026-11-15 增补）
- 图书页弃用 swiper 原生滑动（右页 journal 输入控件拦截触摸、且与自研手势叠加双触发），改渲染当前跨页 + 显式 touchstart/touchmove/touchend。
- 手势判定纯函数 swipeDir(dx,dy,threshold=50px)：水平位移≥阈值且水平分量>垂直分量才翻页；左滑下一页、右滑上一页。照片上拖拽需先水平主导（|dy|≤1.15×|dx|）才进入翻页，点按仍开灯箱。
- 右页同样可拖拽：从右页空白/右侧页边左滑直接跟手翻下一页；右滑松手回上一页（走弹簧翻页）。输入框、日期选择、标签/操作区/评论滚动区通过 `data-nodrag` 不抢手势；右页右侧留 36rpx（平板 26px）页边抓取带。
- 封面左滑跟手打开：角度按一屏宽映射（180°=整屏宽），弹簧刚度取内页的 0.8 倍，手感更重；封面右滑不响应，无 move 的快速左滑仍按 swipeDir 打开；封底无关闭手势。
- 翻页物理真源 `utils/flip.js`（拖拽角度映射、120ms 窗口角速度、松手判定、临界阻尼弹簧）：拖拽角度=位移/半页宽×180°；松手时角度≥70°或前向快速滑动（投影角≥90°）则完成，反向快速回拉取消；越界/首尾夹子最大 26° 橡皮筋，松手必回弹。弹簧目标 0/180°，90° 过半换底页并显示目标页，接近 178° 且真实纸背落定后收尾；只动 transform/opacity，无固定时长 keyframe。`reduceMotion` 下直接切页。
- 翻页叶由正面与旋转 180° 的纸背组成，右页文字背面为同页照片、左页照片背面为同页手账，封面背面为淡紫环衬；双面各自 `backface-visibility:hidden`，不再用 90° 后淡出伪造纸背。目标页半页预览从起手就位于被揭示一侧，过半整页预览 0.14s 淡入，折痕阴影与高光由翻页角解析计算。
- 左叶只负责翻上一页（`utils/flip.js` 的 `leftLeafIntent`）：向右拖跟手翻回上一页；向左拖不再转动右页（旧实现的翻页叶与手指错位），只给最大 26° 橡皮筋，松手时速度 ≥0.35px/ms 的快速左滑才把下一页交给弹簧翻页。翻页叶正面与静止左页同构（74% 高照片 + 图钉 + 日期），起手无尺寸跳变。
- 跟手渲染：起手首帧把角度并入 `beginFlip` 一次 `setData`；每帧只下发合并后的 `transform/opacity` 样式与书影，半页预览与纸背只在阈值变化时下发，角度变化 <0.2° 不重复下发。
- 全局弹性（2026-12-11 改写）：按压统一走 `hover-class`（Skyline 伪类白名单不含 `:active`，写了不生效且刷 `Unsupported Pseudo Classes`），按压类唯一真源 `styles/kit.wxss`（`.k-tap` + `k-press/k-press-sm/k-press-fade`，按下 90ms 无过冲、松手 260ms 过冲回弹）；`hover-start-time="0"`、`hover-stay-time="120"`。选中态用组合选择器补回（`.ms-active.k-press-sm` 等）；页面级入场弹性 `k-settle/k-rise` 只挂页面 wx:if 区块，组件内不加入场动画。`reduceMotion` 下入场动画关闭，按压位移保留为功能反馈。细则见 `docs/superpowers/specs/2026-12-11-ui-kit-material-motion.md`。
- 真机验证 Skyline 下 touch 与 `<video>` 同层渲染（B1/A2）。

### 4.8 星夜 3D 动效与阅读连续性（2026-11-27 增补）

- 公共内核位于 `utils/motion/`：页面级帧调度、欠/临界/过阻尼解析弹簧、指数惯性与越界橡皮筋、触点倾斜、运动档位；小程序页面必须显式引用 `utils/motion/index.js`，不依赖 Node 的目录解析。主包保持零 npm 运行时依赖。
- 晾绳的 SVG 路径、夹锚点和空夹锚点只使用 `utils/layout.js` 的可选 sway 几何；默认不传 sway 时保持旧输出。静态倾角、场景景深、拖拽姿态分为不同容器，禁止 CSS keyframes 覆盖内联 transform。横滑和拖拽统一处理 `touchcancel`，页面隐藏/卸载时停帧并回弹。2026-12-03 起运行时绳图按 sway=0 静态渲染，摆动改由夹子 transform 承担，worklet 迁移前不再每帧重生成 SVG。
- `utils/view-state.js` 只保存三模式的内存 UI 状态（晾绳偏移、图书阅读索引、相册筛选/搜索/滚动位置），不得写入业务 storage 或 outbox。图书标题、地点、感受使用页面草稿防抖，翻页/隐藏/卸载先 flush，再通过 store 保存；原生日期 picker 始终使用 `YYYY-MM-DD`。
- 相册过滤结果以筛选段 + 查询串为键缓存，并在 store 订阅通知时主动失效，搜索输入防抖；选择照片只 patch 对应宫格项，不再整组重建。搜索、收藏、回收站空态分别给出真实可执行的引导。
- 灯箱以 `utils/media-window.js` 维护全局索引和当前 ±1 三槽，swiper 使用局部索引并在切换后重新居中。只有当前槽挂载 `<video>`，相邻视频只显示海报；离开当前槽与组件销毁必须暂停。图片使用 movable-view 提供双击与双指缩放。
- 宫格打开灯箱时读取真实来源 rect，`utils/lightbox-math.js` 负责几何判断，公共弹簧驱动 veil、媒体与 chrome 的连续进入/回源；来源不可见、索引已改变或 `reduceMotion` 时立即安全关闭/切换。帧动画和原生视频均不得泄漏到组件销毁之后。
- 2026-12-03 性能周 1（已落地）：页面 store 订阅按可见性守卫，隐藏只置 dirty；书页草稿落库只 patch 当前页；绳页 sway/拖拽改 transform；store 只写脏 key，addPhotos 单次 commitMany；背景预览见 §4.5。worklet、list-view/grid-view、图片小变体、sync 懒物化仍留周 3–4。
- 2026-12-04 性能周 2（已落地）：commitMany 先写 outbox/seq 再写脏实体；applyRemote 只写本次脏 key；delete/restore/purge 改批量提交。异步持久化因破坏同步可读回与失败臂契约不引入。书页 data 去掉全量 spreads/album/current，完整 spreads 留 JS；灯箱 view-cache 按 revision/updatedAt 缓存，只重建当前 ±1 槽。A9：sync 首帧后 300ms 启动，store 小 key 先读，mp uploader 显式 reuseComp（Web 默认不缓存句柄）。
- 2026-12-04 性能周 3–4（部分落地）：worklet 适配层 `utils/worklet.js` 与隔离探针已落地，但 DevTools（SDK 3.18.1 / Skyline 1.4.23）里 `applyAnimatedStyle` 无可观测视觉变化（worklet 截图像素差 0%，同页 setData 对照组 10.9%），动画迁移暂缓，书页/绳页/灯箱保留 legacy。相册改 `scroll-view type="custom"` + `sticky-section` + `grid-view` 直接子项，保留 60 窗口/加载更多/吸顶/多选/灯箱；因微信 Skyline 无 `list-item` 且 `grid-builder` 有滚出屏幕 bug，按需绘制由 `grid-view` + 窗口承担，不做完整 DOM 回收。自上传静图新增 320/480 本地缩略图（960 保留；gallery 320、rope 480、book 960、灯箱 1920 comp），旧照片回退 960，手动迁移工具 `utils/thumb-migrate.js` 不自动跑；WebP 实测体积更大，不采用。sync 只预取 thumb，comp（含 GIF/视频）由灯箱 `ensureComp` 按需下载，视频无 comp 先显示 poster；缓存路径写回走 `store.patchLocalPhoto`，不产生 outbox。
- 视觉保持奶油纸面、淡紫空间、黑樱桃玻璃导航和樱粉强调，细边框优先于粗黑边；三模式、背景切换、模式切换、软删除与同步契约均不改变。

## 5. 数据模型（MySQL 8.4，utf8mb4；业务表均带 couple_id scope）

- users：openid UNIQUE、nickname、avatar_url、created_at
- couples：invite_code UNIQUE、member_a/member_b FK、together_since、status(pending/active)、bound_at；绑定事务内校验一人仅一个 active 情侣
- sessions：token_hash PK(sha256)、user_id、expires_at、revoked_at、device_label
- photos：couple_id、uploader_id、caption、taken_at、lat/lng decimal(9,6)、location_name、city、album_id、orig/comp/thumb 相对路径、orig_status(pending/uploading/done/failed)、width/height、bytes 三版本、exif JSON、is_deleted+deleted_at、revision、created_at/updated_at
- albums：couple_id、name、cover_photo_id、sort、is_deleted
- likes：PK(photo_id,user_id)（唯一赞 DB 保证）
- comments：photo_id、user_id、body(500)、is_deleted、revision
- anniversaries：couple_id、title、date、repeat_yearly、remind
- wishes：couple_id、title、note(500)、status(wish/done)、done_at、done_photo_id FK、created_by、revision、is_deleted
- checkins：UNIQUE(couple_id,user_id,date)、note(200)、photo_id
- changes：seq AUTO_INCREMENT PK、couple_id、entity、entity_id、op(upsert/delete)、payload JSON、created_at；索引(couple_id,seq)；所有变更同事务写实体+changes
- pushed_ops：client_op_id PK、user_id、applied_at（outbox 幂等）
- upload_sessions：photo_id、offset、total、status（原图断点）

G 方案 photos 增列（cipher_nonce/plain_sha256/oss_inbox_key/encrypted）见 §14.9；不新增真源表。

## 6. API（/api/v1；除 /health、/auth/login 外全部 Bearer 鉴权）

- 身份/绑定：POST /auth/login{code}；POST /couple/invite；POST /couple/join{code}
- 同步：GET /sync/changes?since=&limit=500（photo upsert 附 camelCase 载荷 + `remoteUrls` 相对签名路径）；POST /sync/push{ops[]}（meta op 只接受白名单 `bgId`/`togetherSince`/`profiles`，token/serverUrl/me/partner/openid 等设备本地字段永不入 changes；逐条返回 `results[]`，单条落库失败只回 `{opId,error}` 且不中断同批，客户端仅 ack 成功项，拒绝项进持久化未同步箱可重试/丢弃，防毒丸卡死或静默丢数据）；GET /health（免鉴权，DB ping；DB 不可用返回 503 `{ok:false,db:'down'}`）
- 照片：POST /photos(multipart comp+meta；meta.id 为客户端 photo id 时沿用，meta.media=image/gif/video，非图片带 meta.ext 白名单；image/gif 由服务端 sharp 生成 960/0.9 thumb，video 先建行)；POST /photos/:id/thumb(multipart 海报 ≤2MB，服务端重编码为 960/0.9 JPEG ≤512KB)；POST /photos/:id/orig(offset 断点，仅 image；分片 offset 与 upload_sessions 已写长度不符时回 409+当前 offset，客户端据此复位续传，防响应丢失后重复追加损坏原图)；PATCH /photos/:id；DELETE /photos/:id（软删，与 changes 同事务）；POST /photos/:id/restore（同上）；GET /photos?album=&month=&cursor=（keyset 游标 taken_at:id，兼容旧纯数字；同毫秒照片不丢页）
- 文件：GET /files/:kind/:id?exp=&sig=（HMAC-SHA256(secret, kind|id|exp)，exp≤300s；签名即凭证；按实际文件扩展名返回 image/* 或 video/* content-type）；GET /photos/:id/urls（Bearer，重新签发三版本 remoteUrls，供缓存/签名过期后的破图自愈）
- 互动：POST/DELETE /photos/:id/like；POST /photos/:id/comments；DELETE /comments/:id；albums CRUD；anniversaries CRUD；wishes CRUD + POST /wishes/:id/done{photo_id}；POST /checkins；GET /checkins?month=
- 聚合：GET /map/footprint（城市聚合+省份+封面+首末日期）；GET /stats/home（天数/下一纪念日/去年今日/最近）
- OSS 信箱（G）：POST /oss/policy（预签凭证池，PC 在线时签发，见 §14.10）

## 7. 隐私、安全与合规

1. scope 强制：会话→user→couple；所有查询带 couple_id；跨情侣读探针 403/404。
2. 文件零公开：无目录列表；路径只从 DB 取（防穿越）；无/过期/篡改 sig 一律 403。
3. MySQL bind 127.0.0.1；应用账号仅 couplealbum 库权限；root 密码进 env。
4. 限流：login 10/min/IP、上传 60/min/user；multipart 上限 comp 图片≤3MB、GIF≤8MB、视频≤50MB，thumb≤512KB（2026-11-16 v2 由 300KB 提升，配合 960/0.9 缩略图），视频海报上传≤2MB，orig chunk≤8MB、orig 总≤50MB。
5. Windows 隔离：服务跑独立标准用户；STORAGE_ROOT ACL 仅服务用户；防火墙：PC 零入站（H1 frpc 主动外连）；VPS 仅入站 443/80/7000。
6. 密钥治理：server/.env（WX_SECRET、DB_PASS、FILE_SIG_SECRET、DNS_TOKEN）gitignore；.env.example 入 git。（2026-12-11：`server/src/startup-guard.js` 启动自检——默认打印 `[config] ERROR/WARN`，`STRICT_CONFIG=1` 时拒绝启动；覆盖 FILE_SIG_SECRET dev 默认值、WX 凭据缺失、OSS 半配置、COLLECTION_KEY 非 32B；不打印任何密钥值）
7. 合规钩子：隐私指引第一天配（相册/位置/头像昵称）+ 客户端 requirePrivacyAuthorize 前置；server/moderation.js 内容安全开关（体验版 off；发布接 imgSecCheck/msgSecCheck）。
8. 可吊销+审计：sessions 支持退出所有设备；changes 兼审计日志。
9. 体验版 mechanics：版本无过期；二维码 7 天有效（2025-12 新规）→ 两人有效期内各扫一次后从"最近使用"长期进入；更新=重上传+设体验版；管理员每月登录后台防休眠冻结；个人主体体验成员上限 15；不可搜索/非成员拦截=私密优点。
10. OSS 信箱（G）：全程密文（文件+元数据）；凭证最小权限（只 inbox 写、前缀+大小+有效期≤7天）；RAM 签发/拉取凭证分离；关版本控制+取走即删+ILM 1天兜底；"立刻删除"为 best-effort（声明窗口）。见 §14.11。

## 8. 存储与备份

STORAGE_ROOT=仓库根目录/相册存储文件夹（默认；env 可覆盖）：photos/{orig,comp,thumb}、tmp（上传临时）、export（手动导出 zip）。已 gitignore；中文路径在所有脚本/命令中加引号；ACL 仅服务用户。

备份异盘：每晚 mysqldump --single-transaction + robocopy photos → 备份盘（默认 `%USERPROFILE%\CoupleAlbumBackup`，可传 `-BackupRoot` 指向另一块盘；7 日+4 周轮转）；同盘备份不算灾备故备份不放 STORAGE_ROOT；restore 脚本一键；export 提供手动 zip（换机/灾备）。MySQL datadir 保持服务默认位置（如需迁入 STORAGE_ROOT 改 my.ini，非默认）。磁盘水位监控：STORAGE_ROOT 所在盘剩余 <10GB 时客户端横幅警告+拒绝新原图补传（压缩图仍收）。（2026-12-11 落地：`server/src/disk.js` 随 `/health` 下发 `diskFreeMb/lowDisk`，`POST /photos/:id/orig` 返回 507；客户端把 `lowDisk` 存本地 meta，sync-banner 常显警告并暂停补传）

## 9. 错误处理与离线

- 上传：逐张进度+单张重试（指数退避 3 次）；失败保留 outbox 明示原因；原图补传仅 Wi-Fi、断点 offset、失败标 orig_status=failed 可手动重试。
- 同步：冲突 last-write-wins（revision）；tombstone 传播删除；push 幂等（client_op_id）。
- 彻底删除（purge）语义（2026-11-17）：本端清 `ca-photos` 与 `ca-cache` 后移除记录；服务端在同一事务删 `photos` 行及 `likes`/`comments`/`upload_sessions`，并把 `wishes.done_photo_id`、`checkins.photo_id` 置空（防悬空引用），提交后删磁盘 orig/comp/thumb 三版本文件；另一端收到 purge 直接移除记录与本地/缓存副本，不进回收站。purge 之后到达的陈旧 photo upsert 由服务端跳过（按 `changes` 中已有 purge 判定），避免旧编辑复活已删照片。
- 缓存：文件 LRU 上限可配（默认 500MB）；元数据镜像全量；缓存未命中的老图显示"存于电脑，开机后可看"。
- 故障枚举：PC 关/隧道断→offline-cache+队列；证书过期→续期脚本+健康检查告警；DB down→/health 红+客户端横幅；磁盘满→水位策略；VPS 宕（H1）→同 PC 关语义。
- 所有失败路径有用户可见文案，不静默丢数据。
- G 信箱失败臂（池耗尽/PC关/拉取崩溃/checksum不符/删除失败/换设备）见 §14.12；OSS 暂时不可达由通用网络断重试覆盖，不单设回退预设（2026-11-15 取消）。

## 10. 验收标准

功能：A1 绑定闭环（邀请码/QR，未绑定只见绑定页）；A2 九图批量上传压缩+进度+单张重试，对方端可见；A3 时间线按月+宫格，缩略图首屏 ≤2s（H1 固定带宽），大图滑动+保存；A4 文字/日期/地点编辑、删除确认+软删恢复；A5 在一起天数+纪念日应用内提醒；A6 点赞/评论对方可见；A7 地图足迹城市聚合+照片先行详情；A8 愿望 wish→done 关联照片+打卡月历。

非功能：N1 隐私探针全过（无 token 401；他情侣 token 403/404；无/过期/篡改 sig 403；穿越 400；MySQL 外连拒绝；无目录列表）；N2 弱网/PC 关 outbox 不丢、恢复自动续传；N3 500 图列表滚动流畅（Skyline 回收）、thumb ≤512KB 上传上限（960/0.9，目标平均 ≤350KB）、comp ≤1.5MB 目标；N4 iOS/Android 微信 ≥8.0.34 真机矩阵全过、PC 微信 webview 回退不破版；N5 主题 token 全页面一致+对比度复核；N6 PC 唤醒后 ≤5s 恢复 online；N7 备份恢复演练成功（restore 后数据完整）。

G 验收增量（PC 关机投信箱/开机拉取解密删除/回执/池耗尽/换设备/密文探针/真机加密性能）见 §14.13。

## 11. 测试计划

server：node:test 单元（鉴权/签名/同步增量/幂等/断点）+ 集成（fastify.inject + 脚本建销本地 MySQL 测试库）+ 隐私探针自动化。客户端：miniprogram-automator 关键流（绑定/上传/浏览/点赞/离线队列）+ 真机矩阵（iOS/Android × 在线/离线/PC 关 × H1）。运维：backup/restore 演练、证书续期演练、入口探针记录。CI：GitHub Actions server 测试（可选）。

G 测试增量（加密向量/凭证池/puller 幂等与失败臂/密文探针/真机加密性能；真写盘重定向临时目录）见 §14.13。

## 12. 分期与分工

P0 基础设施：repo 结构、server 骨架+鉴权+MySQL schema、ops 脚本、H1 中继部署（VPS+frps）、证书 DNS-01+frp、health。
P1 相册闭环：绑定、上传+outbox、时间线/宫格、大图+签名 URL、编辑/删除/恢复、同步、离线缓存。
P2 情感与足迹：点赞/评论、纪念日/首页 stats、地图足迹、愿望/打卡、订阅提醒可选。
P3 打磨与合规：主题动效音、moderation 开关、隐私流程、automator、真机矩阵、备份演练、文档。
G 信箱（与 P1 并行或其后，S5 是 F7 前置不变）：G0 前置探针→G1 加密模块→G2 凭证池→G3 图片上传→G4 inbox-puller→G5 回执横幅→G6 探针真机冒烟；G7 视频/动图单独立项。见 §14.13。
发布（可选将来）：备案+审核+原创主题包+内容安全启用。

用户动作清单：① 后台配隐私指引；② 加女友体验成员、两人有效期内各扫一次；③ 每月登录后台一次；④ 真机开"开发调试"（至备案完成）；⑤ 买 VPS+域名+备案、提供 DNS API Token（证书 DNS-01 用）；⑥ 管理员跑 ops/install.ps1（建服务用户/防火墙/计划任务/MySQL 静默安装）；⑦ 提供 WX AppSecret 进 env；⑧ 授权 git push；⑨ 女友手机参与真机矩阵。

## 13. 风险与兜底

校园网/家里/热点入站不可控→H1 零入站已规避（PC 主动外连）；中继带宽瓶颈→按流量计费选项；VPS 宕→同 PC 关语义+异盘备份；Starry IP 正式审核风险→theme 整包替换；平台隐私（若将来回云）→二期客户端加密层；MySQL 内存 300~400MB→PC 常开成本已接受；单 PC 单点→异盘备份+export+恢复脚本。G 信箱风险与删减见 §14.13。

---

## 14. G 方案：OSS 密文信箱 + 预签凭证池（2026-11-15 增补）

> 本节为 G 唯一真源；§2/§5/§6/§7/§9/§10/§11/§12/§13 的 G 增量以本节为准。入口仍只用 H1（§2）；G 只新增"上传段"的 OSS 信箱旁路，不改变浏览/同步段。
>
> 实现状态（2026-12-11）：客户端 `utils/crypto.js`（vendored tweetnacl secretbox，256KB 分块 + 帧 nonce）与 `utils/oss-upload.js` / `utils/oss-offline.js` 已落地；服务端 `server/src/oss-policy.js`（V4 POST policy 签名）、`server/src/routes/oss.js`（`POST /oss/policy` 下发凭证 + collectionKey）、`server/src/oss-http.js`（List/Get/Delete）、`server/src/oss-puller.js` + `oss-ingest.js`（每 60s 拉取落库、pushed_ops 幂等、purge 防复活）已落地并有单测（假 OSS 跑通"加密→投递→拉取→落盘→删对象"）。**真实 bucket 已于 2026-12-11 验证**：签发 AK 表单直传 200、拉取 AK List/Get/Delete 成功、回读对象全为 CAE1 密文、取走即删生效；**G0 真机加密性能与 puller→MySQL 落库仍未验证**，故不声称 G 已全部验收。
> 安全加固（2026-12-12）：下发/使用的 collectionKey 改为按 coupleId HMAC 派生的独立密钥（`server/src/collection-key.js`，base key 只留在 PC env，puller 对遗留 base 会话兜底解密）；puller 对 meta.id/compExt 过白名单并在落盘前校验 storageRoot 边界；落库路径统一为相对 `photos/` 根（与直传一致，purge 兼容旧双前缀行）；缺 meta 的半截会话超 24h 主动清理。

### 14.0 决策与范围

见 §0 决策台账 #12–16。要点：
- **解决问题**：PC 关机/她不在小程序时上传送不到（微信后台 5s 中断，官方取证）→ OSS 当 inbox 信箱解耦上传与 PC 在线。
- **形态**：OSS 密文信箱 + 预签凭证池，**无常在线 signer**；PC 在线时预签凭证，PC 开机拉取解密落盘删除。
- **已否决**：明文 OSS 暂存（踩隐私红线）；常在线 signer + 自建 MinIO（D 方案，组件多、443 冲突）；云托管/云开发/Supabase/LeanCloud（留档）。
- **与 H1 关系**：上传段走 OSS 公网（不挑网络）；浏览/同步段走 H1 frp（PC 零入站）。两者独立。
- **红线合规**：PC 唯一真源；"数据 100% 自持"指**明文真源在 PC**，OSS 仅暂存密文（与 H1 中继仅密文同一哲学）；不用 SQLite（主库 MySQL 8.4）；OSS AK/collectionKey 只在 PC `server/.env`；客户端零 npm 运行时依赖（加密库 vendored 单文件或 WASM）。

### 14.1 架构与数据流

```
她手机小程序
  ├─ 选图 → 加密(collectionKey) → 用池内预签凭证
  │        wx.uploadFile POST 表单直传
  ▼
OSS inbox（私有 bucket · 关版本控制 · 全程密文）
  inbox/{couple_id}/{client_op_id}/{meta,comp,thumb,orig}.enc
  ▲ PC 开机主动外连拉取（不挑网络）
  │
用户 PC（唯一真源 · H1 入口）
  inbox-puller：List → Get → 校验密文sha256 → 解密 → 校验明文sha256
                → tmp → atomic rename → sharp 衍生 → MySQL 实体+changes 同事务
                → DeleteObject → 标记 client_op_id applied
  ├─ 在线时：POST /oss/policy 预签凭证池补满（走 H1）
  └─ 浏览：HMAC 签名 URL（走 H1，TLS 在 PC 终止）
  ▼
changes 回执 → 双方小程序 applyRemote → "已入真相册"
```

### 14.2 密钥与加密

- **collectionKey**：情侣共享对称密钥（32B），绑定期生成；PC 作为受信端点持有明文，双方小程序经 TLS＋会话鉴权获得。**单 couple 刻意简化**：不引入 Ente 式四级密钥层级，collectionKey 即共享秘密。inbox 信封实际使用 `HMAC-SHA256(baseKey, 'ca-inbox:'+coupleId)` 派生的**每 couple 独立密钥**，base key 不出 PC。
- **每文件**：随机 nonce（24B），`crypto_secretstream`（XChaCha20-Poly1305）分块加密；**元数据同样加密**（caption/taken_at/lat/lng/city/orig_status），否则位置/文字泄露。
- **库选型**（零 npm 运行时依赖约束）：libsodium WASM 或 vendored tweetnacl 单文件（secretbox=XSalsa20-Poly1305，需自行分块＋nonce 递增）。**G0 真机性能探针前置**：1MB/8MB 加密耗时与内存、Skyline WASM 兼容；不达标则 G 不可行，退 A（outbox 直传）。
- **校验**：密文 sha256（OSS 完整性）＋明文 sha256（PC 解密后，存于加密 meta 内）。
- **密钥落盘风险**：小程序 wx storage 非加密存储，手机被 root/备份提取可拿 collectionKey；可选加固（设备绑定派生）另议，本期声明风险。
- **分发握手**：绑定时 PC 生成 collectionKey → 经 TLS＋会话下发双方（或 X25519 sealed box）；PC 持明文（受信，非零知识服务器）。

### 14.3 对象布局

```
inbox/{couple_id}/{client_op_id}/
  meta.enc     加密元数据：业务字段 + 各文件明文sha256 + kind清单 + client_op_id
  comp.enc     加密压缩图（≤1.5MB 目标）
  thumb.enc    加密缩略图（≤512KB 上传上限，960/0.9；目标平均 ≤350KB）
  orig.enc     加密原图（Wi-Fi 补传，可选）
各对象 user meta（明文·非敏感）：x-oss-meta-nonce、x-oss-meta-sha256（密文哈希）
```
- user meta 总大小 ≤8KB（官方取证）；nonce/密文哈希不泄露内容；明文 sha256 放加密 meta 内。
- PostObject 一次只传一个文件（官方取证）→ 一张会话 policy 可多次 PostObject（meta/comp/thumb/orig 各一次），只要 key 在前缀下且未过期。

### 14.4 预签凭证池

- **签发**：PC 在线时 `POST /api/v1/oss/policy`（Bearer）→ 返回 N 张 OSS POST policy（V4）。每张限定：`key` 前缀 `starts-with: inbox/{couple_id}/{client_op_id}/`；`content-length-range`（单对象上限）；`expiration` ≤ **7 天**（V4 上限，官方取证）；`x-oss-date` 与 policy 一致。
- **池**：默认 50 张会话凭证（≈50 批 × 9 图 × 3 版本）；PC 每次开机补满；客户端**走 store 方法**存 wx storage（store 唯一真源）。
- **使用**：她上传时用池内凭证，不需 PC 在线、不需 signer、不需会话校验——凭证即授权。
- **泄露面**：凭证只能往 inbox 写（不能读/删），有前缀＋大小＋有效期限制；PC 拉取还校验 couple_id 与密文 → 最坏塞垃圾，有配额＋ILM 兜底。
- **吊销**：已发凭证 ≤7 天有效（用户接受）；即时吊销＝PC 在线改 bucket policy 拒绝该前缀。
- **失败臂**：池耗尽/过期 → 横幅"需电脑开机补充上传凭证"，PC 在线时走 outbox 直传基线路径；换设备/重装 → 池丢失，PC 开机重发。

### 14.5 OSS bucket 配置

- 私有 bucket；**关版本控制**（否则 PostObject 自动生成 version-id，删除留历史版本，官方取证）。
- **ILM expiration=1 天兜底**（粒度天、每天 8:00 执行，非"立刻"，官方取证）；取走即删为主、ILM 为兜底。
- RAM 子账号最小权限：签发用 **Put-only**（inbox 前缀）；PC 拉取用 **Get/Delete/List**（inbox 前缀）；两套凭证分离。
- checksum：Content-MD5 / x-oss-hash-sha256；日志最小化；区域选大陆。
- **接口约束**（官方取证）：PostObject ≤5GB、**不支持分片断点续传** → 图片/动图走 PostObject 表单（`wx.uploadFile` POST multipart 兼容，进度回调可用）；视频走 Multipart Upload（PUT 分片，G7）。

### 14.6 上传通路（客户端）

- **图片/动图**：加密 → `wx.uploadFile` POST 表单（formData：key、policy、x-oss-signature-version、x-oss-credential、x-oss-date、x-oss-signature、success_action_status；V4 字段，非 STS 则无 security-token）→ OSS。
- **必须走 store 方法写 outbox**；`utils/oss-upload.js` 只做传输，不绕过 store。
- 本地原图仍留 `ca-photos`（**永不驱逐**）；上传成功 ≠ 删本地。
- **失败臂（全部可见文案）**：网络断 → outbox 保留＋横幅＋退避重试；凭证过期 → 等 PC 补池，PC 在线时走直传基线路径；单张失败 → 重试（退避 3 次）＋保留 outbox 明示原因。
- **视频（G7）**：加密分块 → Multipart（Create→UploadPart PUT `wx.request`+ArrayBuffer 8MB 片→Complete；ListParts 断点对账）；无 uploadFile 进度 → 不确定态＋文案。

### 14.7 PC inbox-puller

- 定时（如 60s）`ListObjectsV2(prefix=inbox/{couple_id}/)` → 逐会话：
  1. GetObject 各 .enc → 校验**密文 sha256**（不符 → 拒绝＋告警＋**不删对象**留证 → 客户端重传）；
  2. 解 meta.enc → 得明文 sha256 与业务元数据；
  3. 解 comp/thumb/orig → 校验**明文 sha256**；
  4. 落 `tmp` → **atomic rename** 到 STORAGE_ROOT；sharp 衍生（客户端已传 comp/thumb 则直接用）；
  5. MySQL 实体＋changes **同事务**；标记 `client_op_id` applied（pushed_ops 幂等，重复跳过）；
  6. **DeleteObject** 整个会话前缀 → 删除失败进重试队列＋ILM 兜底。
- **孤儿**（无对应 op）→ 告警＋保留 N 天后清；**崩溃恢复**：tmp＋rename 原子性，重启重拉未删对象。
- PC 持 OSS 受限凭证（Get/Delete/List），不放客户端；彻底删除时同步清 OSS 残留对象。

### 14.8 同步与浏览（不变）

- 回执走 changes 流 → 双方 applyRemote → "已入真相册"。
- 浏览走 H1 签名 URL（HMAC exp≤300s），TLS 在 PC 终止、中继只见密文。
- 离线缓存/rehydrate/三态横幅（local/offline/syncing/online）不变。

### 14.9 数据模型增量（MySQL，不新增真源表）

- `photos` 增列：`cipher_nonce`（varbinary）、`plain_sha256`（char64）、`oss_inbox_key`（varchar，拉取后置空）、`encrypted`（bool）。（2026-12-11 已落地：`server/migrations/003_oss_columns.sql`；拉取入库时写 comp 的 plain sha256 与 nonce，`encrypted=1`，`oss_inbox_key` 置空）
- 复用 `changes`/`pushed_ops`（client_op_id 幂等）；`upload_sessions` 用于 orig 补传断点。
- collectionKey 不入 DB 明文（只在 PC env/内存）。

### 14.10 API 增量（/api/v1，Bearer）

- `POST /oss/policy`：PC 在线时签发凭证池（返回 N 张 V4 POST policy＋前缀＋有效期）。
- **投递通知设为可选**：puller 靠 ListObjects 对账即可，不强制 `POST /oss/delivered`（减少端点）；如需加速回执可后补。
- 浏览/同步/文件端点不变。

### 14.11 隐私与安全增量

- OSS 全程密文（文件＋元数据）；阿里不可见明文。
- 关版本控制＋ILM 1 天＋取走即删；**诚实声明**："立刻删除"是 best-effort（DeleteObject 可能失败、服务商内部备份/日志/合规留存不可控），窗口＝上传→PC 拉取→删除成功。
- 密钥治理：OSS AK/collectionKey 只在 PC `server/.env`（gitignore，仓库仅 `.env.example`）；客户端持 collectionKey（wx storage，风险声明）。
- 预签凭证最小权限（只 inbox 写、前缀＋大小＋有效期）；RAM 签发/拉取凭证分离。
- **隐私探针**：直接读 OSS 对象断言**非明文 JPEG/PNG/GIF/MP4 头**；无凭证 403；跨 couple 前缀 403；过期 policy 403；篡改密文 → 解密失败。

### 14.12 错误处理与离线增量

| 场景 | 行为 |
|---|---|
| 池耗尽/过期 | 横幅"需电脑开机补充"，PC 在线走直传基线路径 |
| PC 关机 | 她仍可投 OSS（池内凭证）；浏览看本地缓存 |
| 拉取崩溃 | tmp＋rename 原子＋重拉 |
| checksum 不符 | 拒绝＋告警＋不删对象＋客户端重传 |
| 删除失败 | 重试队列＋ILM 兜底 |
| 换设备/重装 | 池丢失，PC 开机重签 |

注：OSS 暂时不可达由通用"网络断→outbox 保留＋退避重试＋横幅"覆盖，**不单设回退预设**（2026-11-15 取消）。

### 14.13 验收 / 测试 / 分期 / 风险

**验收增量**
- 功能：PC 关机她上传成功投 OSS；PC 开机自动拉取解密落盘＋删除 OSS；双方回执可见；池耗尽提示；换设备重签。
- 隐私：OSS 对象密文探针；凭证最小权限；跨 couple 隔离。
- 性能：真机加密耗时（1MB/8MB）；首屏 H1≤2s 不变。
- 离线：弱网/PC 关 outbox 不丢、恢复自动续传。

**测试增量（TDD，断言必须能失败）**
- 加密：已知向量、分块边界、nonce 不复用、篡改失败、错钥失败。
- 凭证：policy 前缀/大小/过期校验、池补充/耗尽、跨 couple 拒。
- puller：幂等、checksum 不符拒绝且不删、删除失败重试、孤儿、崩溃恢复。
- 集成：本地 OSS 模拟或真实测试 bucket＋fastify.inject；**真写盘根重定向临时目录**（禁触相册存储文件夹/真实 storage）；memoryFs/memoryStorage。
- 真机：加密性能/WASM 兼容/弱网与 PC 关；退出码单独取，catch 不降级。

**分期（每任务 TDD 独立提交；先本 spec 再代码）**
- G0 前置探针：真机加密性能/WASM；OSS policy `starts-with` 语法复核；bucket/RAM 配置。
- G1 加密模块 `utils/crypto.js`（vendored/WASM）＋测试。
- G2 预签凭证池（PC `/oss/policy`＋客户端池管理走 store）＋测试。
- G3 图片上传通路 `utils/oss-upload.js`（PostObject）＋测试。
- G4 PC inbox-puller（拉取/解密/落盘/删除/对账）＋测试。
- G5 同步回执＋横幅＋失败臂＋测试。
- G6 隐私探针＋真机矩阵＋冒烟。
- **G7 视频/动图单独立项**（Multipart 分片＋ffmpeg＋预算＋上限），不阻塞图片 G。

**风险与删减**
| 风险 | 删减/退路 |
|---|---|
| 加密性能/WASM 不达标 | G 不可行 → 退 A（outbox 直传）；或降分辨率仍密文 |
| policy `starts-with` 不支持 | 改每 key 一张 policy（池按对象数计） |
| 吊销 7 天窗口 | 用户已接受；需即时则 PC 在线改 bucket policy |
| 视频复杂 | G7 单独立项，不阻塞图片 |
| 备案等待 | 体验版真机开"开发调试"过渡 |

**用户动作增量**：买 OSS＋开 bucket＋RAM 子账号＋AK 进 `server/.env`；买 VPS＋域名＋备案（H1 已定）；提供 DNS API Token（证书 DNS-01）；参与真机加密性能探针。

### 14.14 未核实 / G0 必须复核（不声称已验证）

已由真实 bucket 回显校正（2026-12-11，结论写入 `server/src/oss-http.js` / `oss-policy.js` 注释与 `docs/ops/oss-inbox-runbook.md`）：

- V4 签名 region 必须去 `oss-` 前缀（`cn-beijing`），endpoint 仍为 `oss-cn-beijing.aliyuncs.com`；两者不一致时服务端报 `InvalidArgument: Invalid signing region`。
- canonical URI 必须带 `/{bucket}` 前缀（virtual-host 请求亦如此）；`x-oss-content-sha256` 只接受 `UNSIGNED-PAYLOAD`；CanonicalRequest 的 SignedHeaders 段为空字符串。
- POST policy conditions 必须是数组形式（`["starts-with","$key",...]`、`["content-length-range",0,max]`），且必须显式包含 `x-oss-signature-version/credential/date` 的 `eq` 条件，否则 `InvalidPolicyDocument`。
- 控制台"新建目录"会产生 0 字节 `xxx/` 对象，list 已过滤避免被当成会话。

仍未核实：

- G0：Skyline 下 vendored tweetnacl 真机加密性能与兼容性（真机探针）。
- puller 真实拉取 → `applySession` MySQL 落库（需 3307 测试库）。
- bucket policy 即时吊销生效延迟。
- 小程序合法域名白名单加 OSS 默认域名的真机可用性。