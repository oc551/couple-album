# 代码精简设计：去重清理 · 热点拆分 · store 子工厂

> 日期：2026-12-12
> 分支：perf/week3-worklet-gallery
> 状态：待评审
> 依据：全仓静态扫描（88 个源码文件）＋ 用户拍板三方向全做、store.js 纳入最后一批

## 1. 背景与目标

用户诉求「最优简化项目代码」。扫描结论：仓库死代码与重复代码极少，简化空间集中在 4 个超大文件的结构上。

目标（按此优先级）：

1. 删除确认无用的代码与本地杂物，不冒任何行为风险。
2. 收敛少量真实重复，减少"改一处漏两处"。
3. 把 4 个超大文件拆到可维护粒度，**接口、WXML 绑定、存储格式、行为全部不变**。

非目标：

- 不改任何 UI 布局/样式/动画。
- 不改同步契约、缓存口径、数据模型、存储键。
- 不删三模式、不合并组件、不引入新依赖、不转 TS/bundler。
- 不碰 `utils/cache.js`、`utils/sync.js`（热点文件，本期无需求）。

## 2. 证据基线（2026-12-12 扫描）

| 检查项 | 方法 | 结果 |
|---|---|---|
| 导出死代码 | 全仓 require 别名/解构/直取使用分析 | 0 |
| 文件内死函数 | 声明与引用计数 | 0 |
| 页面/组件死方法 | 方法名 vs 本文件 JS 与 WXML | 2：`rope.js` 的 `clipStyle`、`ensurePrivacy`（全仓 grep 核实零引用） |
| 跨文件重复 | 5/8 行归一化滑动窗口 | 40 个 5 行窗口；值得收敛 3 类：节流刷新门闸 ×3、Web 壳 `node()` ×3、`iconImg()` ×2 |
| 孤儿 WXSS 类 | 类名 vs 全仓 WXML/JS | 0（22 个候选均为动态拼类或 `@import` 误报） |
| 未注册组件 | components 目录 vs 页面 JSON | 0 |
| 未引用素材 | 主题素材名 vs 代码 | 0（命中项为 packOptions 已排除的源图与动态音效名） |
| 大文件 | wc -l | store.js 944 / book.js 903 / rope.js 740 / lightbox.js 546 |

Node 侧验证：shim `Page/Component/getApp` 后可直接 require 全部页面/组件文件并取到配置对象（book 69 键、lightbox methods 35 键），可用于绑定守卫测试。

## 3. 方案总览

| 批次 | 内容 | 规模变化 | 风险 | 提交 |
|---|---|---|---|---|
| P0 | 死方法删除、刷新门闸收敛、Web 壳 DOM 助手收敛、本地日志清理 | ≈ -70 行 | 极低 | 1 个 `refactor(...)` |
| P1 | book/rope/lightbox 按方法表拆分 | 行数不变，主文件大幅变小 | 中（纯移动） | 1 个 `refactor(...)` + 守卫测试 |
| P2 | store.js 子工厂拆分 | 行数不变，根文件 ≤450 行 | 高（唯一数据真源） | 1 个 `refactor(...)` + API 守卫 |

通用护栏：

- 每批单独 commit，scoped add，批间可独立 revert。
- 不修改任何 `.wxml` / `.json` / 存储键 / 导出签名。
- 每批验证：`npm test` 全绿（`TEST_EXIT=0`）、`npm run packsize` 为 `PACK_OK`。
- P1/P2 额外跑 `npm run smoke`（DevTools 390×844）。
- 未跑真机的部分在总结中如实标注「未验证」。

## 4. P0：清理与去重（零行为变化）

### 4.1 删除死方法

- `pages/rope/rope.js` 删除 `clipStyle(item)`（约 L237）与 `ensurePrivacy(cb)`（约 L638）。
- 依据：全仓 grep 仅剩声明；`clipStyles`（复数）是 data 字段，不受影响。

### 4.2 新增 `utils/frame-refresh.js`（节流刷新门闸）

三页现有实现语义完全一致：可见才刷新、不可见置脏、同帧合并、延时 0ms 后复查再刷新。抽取为：

```js
createRefreshGate({ canRun, canFire, defer, run })
// canRun(): 请求时是否允许（false → 调 defer 并返回）
// canFire(): 延时到点后复查（缺省 = canRun）
// defer(): 置脏回调；run(): 实际刷新回调
// 返回 { request(), cancel() }
```

- `request()`：`!canRun()` → `defer()`；已 pending 直接返回；否则置 pending，`setTimeout(..., 0)` 后复查 `canFire()`，通过则 `run()`，否则 `defer()`。
- `cancel()`：清定时器、复位 pending（供 gallery 现有 `_cancelPendingRefresh` 复用）。
- 接入：
  - book：`canRun = canFire = () => this._visible`；`defer = () => { this._dirty = true; }`；`run = () => this.refresh()`。
  - rope：同 book。
  - gallery：`canRun = () => this._visible && !this._scrolling`；`canFire = () => this._visible`（保留现有"延时后只查可见"的精确语义）；`_cancelPendingRefresh` 改为调用 gate.cancel()。

### 4.3 新增 `web/shell/dom.js`（壳层 DOM 助手）

```js
createDom(doc) // → { node(tag, cls, text), iconImg(src) }
```

- `node`：现 book/gallery/lightbox 三份逐行相同的实现。
- `iconImg(src)`：现 book/rope 两份逐行相同的实现（创建 `img.icon`、alt 空、`loading` 等由调用点自设）。
- 接入方式：各壳顶部一行局部包装保持原调用名，调用点零改动：
  - `const { node } = createDom(doc);`
  - `const iconImg = (name, color) => dom.iconImg(icon(name, color || theme.tokens.ink));`

### 4.4 本地杂物清理

- 删除仓库根目录 27 个 `*.log`（均已 gitignore，纯本地诊断产物，不入库）。

## 5. P1：热点拆分（方法表组合）

组合方式：拆出的模块导出 `createXxxHandlers()` 返回**纯方法对象**，主文件用
`Page(Object.assign({ ...保留部分 }, createXxxHandlers()))` / 组件用
`methods: Object.assign({ ...保留部分 }, createXxxGestures(), createXxxActions())`。

不变量：

- 所有方法仍注册在 Page/Component 实例上，WXML 绑定名、`this` 语义、方法互调完全不变。
- 拆分文件只依赖 `utils/*`，不 require 主文件，无循环依赖。
- 随代码迁走只被该部分使用的 require 与模块级常量；主文件删除不再使用的导入。
- 不改任何方法体逻辑（纯剪切粘贴 + 导出包装）。

### 5.1 book.js（903 行）

- 新文件 `pages/book/flip-handlers.js`，导出 `createFlipHandlers()`。
- 迁入方法（34 个，约 L221–L733）：
  `flipTo`、`beginFlip`、`onTouchStart`、`onTouchEnd`、
  `onLeafStart/Move/End/Cancel`、`onPageStart/Move/End/Cancel`、
  `onCoverStart/Move/End/Cancel`、`onCardStart/Move/End/Cancel`、`onStageCancel`、
  `_cancelGesture`、`_clearPaintTimer`、`queueFlipPaint`、`_settle`、`_tickFlip`、
  `_paintFlip`、`_commitCross`、`_commitPage`、`_finishFlip`、`_stopFlip`、
  `_shadowStyle`、`_signedAngle`、`_followStyle`。
- 主文件保留：生命周期、`refresh`、`spreadPatch`、`_coverCard`、灯箱/便签/草稿/标签/点赞评论、`addPhoto`、`deletePage`、`rename` 等。
- 目标：主文件 ≤420 行，handlers ≤520 行。

### 5.2 rope.js（740 行）

- 新文件 `pages/rope/drag-handlers.js`，导出 `createDragHandlers()`。
- 迁入方法（15 个，约 L240–L560）：
  `onTrackStart`、`onClipTouchStart`、`onPageTouchMove`、`panVelocity`、`dragVelocity`、
  `measureTrash`、`sceneStyles`、`queueSway`、`tickMotion`、`releasePan`、
  `finishDrag`、`resetDrag`、`stopScene`、`onPageTouchEnd`、`onPageTouchCancel`。
- 模块级常量（`DRAG_SLOP`、`BAND_*` 等）随方法迁入。
- 主文件保留：生命周期、`measure`、`refresh`、`uploadCount`/`retryUpload`/`toggleSound`、长按菜单、相册移位/删除/撤销、上传半屏/选择器接线、`seed`、导航方法。
- 目标：主文件 ≤380 行，handlers ≤400 行。

### 5.3 components/lightbox/lightbox.js（546 行）

- 新文件 `components/lightbox/lightbox-gestures.js`（`createLightboxGestures()`）迁入 13 个方法：
  `onSwiper`、`onMediaTap`、`onZoom`、`onZoomEnd`、`ensureCurrentComp`、
  `pauseVideo`、`onVideoPlay`、`onVideoPause`、`flipStyle`、`startEntry`、
  `resetEntry`、`runFlip`、`tickFlip`。
- 新文件 `components/lightbox/lightbox-actions.js`（`createLightboxActions()`）迁入 15 个方法：
  `like`、`favorite`、`toggleComments`、`onCommentInput`、`sendComment`、`delComment`、
  `toggleMeta`、`pickPlace`、`onDraft`、`saveMeta`、`onTagInput`、`addTag`、
  `removeTag`、`save`、`remove`。
- 主文件保留：properties/data/observers/lifetimes、`applyLayout`、`rebuild`、`decorate`、`refresh`、`close`、`noop`、`onImgError`。
- 目标：主文件 ≤300 行。

### 5.4 P1 守卫测试 `tests/page-methods.test.js`

- shim `global.Page/Component/getApp` 后 require 每个页面与组件 JS，捕获注册配置。
- 解析对应 `.wxml` 中 `bind*/catch*/capture-bind*/mut-bind*` 的简单标识符方法名，断言：
  - 页面配置或 `methods` 中存在同名方法（拆分漏搬家会真红）；
  - handlers 工厂返回对象包含预期的方法名集合（列表即 §5.1–§5.3 的迁移清单）。
- 断言基于内容（方法名集合），不是纯计数。

## 6. P2：store.js 子工厂拆分（最后一批，最高风险）

### 6.1 目标结构

`utils/store.js` 保留：

- `createStore(storage, opts)` 组装根：closure state、派生索引/缓存（`photoIndex`、`derivedRev`、`liveCache`、`deletedCache`、`albumGroup`、`likesCount`、`commentsGroup`）、`load()` 与两个迁移、`persist/persistQueue/persistEntities/commit/commitMany/notify/ensureDerived/rebuildPhotoIndex/findPhoto/findAlbum/removePhotoData/now`、`nextAlbumTitle/nextRopeOrder`。
- 基础 api：`get/set/snapshot/revision/subscribe/setMeta`。
- 导出不变：`module.exports = { createStore, getStore, wxStorage, memoryStorage }`。

新目录 `utils/store/`（子工厂，均导出 `createXxx(ctx)` 返回方法表）：

| 文件 | 迁入方法 | 约行数 |
|---|---|---|
| `albums.js` | createAlbum/renameAlbum/setAlbumOrder/setAlbumOnRope/deleteAlbum/restoreAlbum/albumPhotos/liveAlbums/ropeAlbums | ~180 |
| `photos.js` | addPhotos/updatePhoto/patchLocalPhoto/addTag/removeTag/deletePhotos/restorePhotos/purgePhotos/deletePhoto/restorePhoto/purgePhoto/livePhotos/deletedPhotos/groups | ~200 |
| `social.js` | toggleLike/addComment/deleteComment/commentsFor/likeCount/likedBy | ~70 |
| `extras.js` | anniversaries/wishes/checkins 全部方法与 statsHome | ~120 |
| `oss.js` | ossPolicies/pruneOssPolicies/addOssPolicies/takeOssPolicy/takeOssPolicyFor/restoreOssPolicy | ~60 |
| `outbox.js` | takeOutbox/ackOutbox/setCursor | ~20 |
| `remote.js` | applyRemote | ~130 |
| `seed.js` | seedDemo/resetAll | ~50 |

`ctx = { state, opts, commit, commitMany, persist, persistQueue, persistEntities, notify, ensureDerived, derivedCaches, photoIndex, rebuildPhotoIndex, findPhoto, findAlbum, removePhotoData, now, nextAlbumTitle, nextRopeOrder, SYNCED_META, defaultMeta }`。子模块所需的全部闭包状态（含派生缓存、meta 白名单与默认 meta）必须经 ctx 显式传递，不得依赖根文件自由变量；`photoIndex` 以函数形式提供（返回当前活索引，`rebuildPhotoIndex` 重新赋值后仍可见）。

### 6.2 不变量（逐条有测试或守卫）

1. 导出四符号与签名不变；`snapshot()` 深拷贝形状不变。
2. `commitMany` 落盘顺序保持：先 outbox/seq（`persistQueue`）后实体（`persistEntities`）——A5 既有规则。
3. revision 单调递增、`notify` 同步调用、派生索引仍集中在根且随 revision 惰性重建；子模块不得新增缓存。
4. 跨域调用由 `api.x(...)` 改为 `this.x(...)`；调用方均为 store 实例方法，`this` 恒等于组装后的 api。
5. 存储键 `ca.v1.*` 与 JSON 形状零变化；迁移逻辑位置不变。
6. `utils/cache.js` 的 `require('./store.js').memoryStorage/wxStorage` 等既有消费方式不受影响。

### 6.3 P2 守卫测试

- 在 `tests/store-api.test.js` 断言 `createStore(memoryStorage())` 暴露的方法名集合与预期清单（约 70 个）**全等**；新增方法必须同步清单（棘轮守卫）。
- 既有 `store.test.js` / `store-persist.test.js` / `sync.test.js` / `fs.test.js` 全量回归。

## 7. 验证与取证

- 每批：`npm test > test.log 2>&1; echo "TEST_EXIT=$?"` 单独取退出码；`npm run packsize` 确认 `PACK_OK`。
- P1/P2 后：`npm run smoke`（复用常驻 DevTools 会话；390×844），断言三模式切换与灯箱基本流。
- 每批总结注明实际跑过的范围；未跑真机则明确写「未跑真机」。
- 视觉零变化属于预期（纯 JS 移动）；smoke 只验证基本交互不回归。

## 8. 回滚

- 每批一个独立 commit，`git revert <该批>` 即回到上一批状态。
- P2 出问题优先 revert 整个 P2 提交，不逐文件回滚。

## 9. 风险与对策

| 风险 | 对策 |
|---|---|
| 拆分漏搬方法导致 WXML 绑定失效 | 5.4 守卫测试 + smoke |
| `this` 语义在组合后变化 | 方法仅在 Page/Component 配置中注册；守卫测试加载真实配置 |
| gallery 刷新门闸语义漂移 | `canRun`/`canFire` 双谓词保留"延时后只查可见"原语义 |
| store 拆分破坏落盘顺序或导出 | 6.2 不变量 + 6.3 API 守卫 + 既有三套持久化测试 |
| 包体积超限 | 新增约 15 个小文件，净行数几乎不变；每批跑 packsize |
