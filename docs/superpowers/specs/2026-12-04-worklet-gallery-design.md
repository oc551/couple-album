# 情侣相册 · worklet 与长列表容器设计（性能周 3–4）

日期：2026-12-04  
状态：部分实施。相册容器、图片多规格/灯箱 1920、同步懒下载已落地；worklet 动画因 DevTools 无视觉证据暂缓，详见 §14。
范围：微信小程序端 `pages/book`、`pages/gallery`、`pages/rope`、`components/lightbox`（仅只读依赖）与新增 `utils/worklet.js`、`utils/book-paint.js`、`utils/rope-paint.js`、`utils/gallery-view.js`；不改 Web 壳、服务端、数据库、同步协议与媒体管线。

---

## 1. 背景与目标

性能周 1 已消除绳页每帧 SVG 重生成、相册全量挂载与页面隐藏期刷新；性能周 2 已拆分 store 持久化、瘦身书页 data、给灯箱加 revision/window 缓存，并落地本地 1920 comp。剩余两个结构性问题：

1. 书页翻页、绳页横滑与拖拽仍由 JS 页面时钟逐帧 `setData` 驱动，逻辑线程一忙就掉帧。
2. 相册仍是 `scroll-view type="list"` 的“整月分组”直接子节点，按需绘制粒度停留在整组，月份吸顶依赖 CSS `position: sticky`。

本阶段目标：

- 用 Skyline worklet 把书页/绳页的逐帧样式应用搬到 UI 线程，逻辑层只写共享值，业务判定仍留在 JS。
- 把相册改为 `scroll-view type="custom"` + `sticky-section` + `grid-view`，保留现有窗口、吸顶、选择、加载更多与灯箱契约。
- 任何 worklet 不可用、绑定失败或 `reduceMotion` 场景都有可执行回退，不出现白屏、交互丢失或静默吞错。

非目标：

- 不迁移到 worklet 手势组件，不改变现有 touch 手势的判定与业务分支。
- 不修改灯箱 swiper、灯箱入场 CSS 动画、点赞/评论逻辑与媒体格式策略。
- 不引入 `grid-builder`/`list-builder`，不引入第三方 UI 库、bundler 或 TypeScript 编译链。
- 不改 store、outbox、同步契约、缓存键与媒体上传口径。

---

## 2. 已确认决策

| # | 决策 | 结论 |
|---|---|---|
| D1 | 交付顺序 | 书页试点 → 相册容器 → 绳页 worklet；每阶段独立测试、独立回滚 |
| D2 | worklet 架构 | 方案 A：样式层迁移。保留现有 touch 与 `utils/flip.js` 判定，用 shared value + `applyAnimatedStyle` 替代逐帧 `setData` |
| D3 | 回退深度 | 特性检测 + `reduceMotion` 回退；不可用或绑定失败时恢复现有 JS 渲染路径 |
| D4 | 相册结构 | `scroll-view type="custom"` → `sticky-section` → `sticky-header` + `grid-view`；保留 60 窗口与加载更多 |
| D5 | 相册完整虚拟化 | 不使用 `grid-builder`：官方已知“进入屏幕后不能再被滚出，否则自动跳回顶部”，与跨月长列表冲突 |
| D6 | 绳页物理 | 保留现有 `utils/motion` 惯性、弹簧、`returnVelocity` 与 `ropePoint`；worklet 只负责渲染，不替换物理参数 |
| D7 | 灯箱 | 本阶段不迁移；swiper 已是原生滑动，入场只在离散状态变化时更新 |
| D8 | 旧代码 | 本阶段不删除书页/绳页的旧动画 JS 路径，保留运行时回退；相册旧 WXML 由提交直接替换，回退靠 revert，不保留双结构 |

---

## 3. 公共前提与约束

- 项目已启用 Skyline + glass-easel，`project.config.json` 的 `setting.es6: true` 对应开发者工具“将 JS 编译成 ES5”，满足 worklet 前提。该选项不得关闭。
- worklet 仅 Skyline 可用；`applyAnimatedStyle`/`shared` 最低 2.29.0，`clearAnimatedStyle` 最低 2.30.1。运行时不满足时走 legacy。
- `utils/worklet.js`、`utils/rope-paint.js`、`utils/book-paint.js`、`utils/gallery-view.js` 模块顶层不得访问 `wx`，不得 require 平台适配器；由 `tests/platform-free.test.js` 用 wx guard 覆盖加载安全。
- worklet 函数捕获的外部对象会被冻结/序列化；页面不得在 UI 线程 updater 内读取可变 JS 对象。所有可变输入通过 shared value 传递。
- 业务状态永远以页面 JS 内部字段与 `data` 为准；shared value 只用于绘制，不得作为排序、命中、提交、持久化的依据。
- 主包仍零 npm 运行时依赖；新增文件控制在主包体积预算内，相册改动后必须跑 `npm run packsize`。

---

## 4. 公共 worklet 适配层（`utils/worklet.js`）

### 4.1 接口

```js
const { createWorklet } = require('../../utils/worklet.js');

const wl = createWorklet({
  instance: this,
  runtime: typeof wx !== 'undefined' ? wx : null,
  reduceMotion: !!meta.reduceMotion
});

wl.available();                 // boolean，调用时检测，不在模块加载时访问 wx
wl.shared(initial);             // 返回 sharedValue 包装；不可用时返回 null
wl.bind(selector, updater);     // 绑定 animatedStyle；成功返回 handle，失败 null
wl.set(shared, value);          // 写 shared.value
wl.dispose();                   // 清理所有绑定
```

实现约束：

- `available()` 同时检查 `runtime.worklet`、`runtime.worklet.shared`、`instance.applyAnimatedStyle`；任缺失或 `reduceMotion` 为真则不可用。
- `bind` 内部调用 `instance.applyAnimatedStyle(selector, updater, { immediate: true, flush: 'async' }, callback)`；callback 记录 `styleId`。选择器按平台要求使用稳定的 `#id`，不使用含用户输入的原始 id。
- 绑定抛错、callback 未返回 `styleId`、或目标节点不存在时，标记该绑定失败并返回 `null`；页面据此决定局部或整页回退。
- `dispose` 优先调用 `instance.clearAnimatedStyle(selector, styleIds)`；API 不可用时依赖节点移除自动释放，但记录已释放，避免重复绑定。
- 适配层不吞错：绑定失败与回退通过返回值表达；页面在开发环境 `console.warn` 一次，生产不弹 toast（动画降级不是用户操作失败）。

### 4.2 纯绘制函数

新增 `utils/rope-paint.js`：

- 输出与现有 `pages/rope/rope.js#sceneStyles`、`utils/motion/tilt.js` 相同语义的样式对象；同时提供 `toCssText` 给 legacy 的 WXML 内联字符串。
- 夹子 sway/景深公式带 `'worklet'` 指令，不 require 平台模块；Node 测试可直接调用。
- legacy 路径与 worklet updater 必须使用同一组阈值/公式；禁止在页面里再写一份。

新增 `utils/book-paint.js`：

- 角度 transform、叶面 opacity、阴影/高光的计算抽为普通纯函数，输出样式对象；legacy 用同一对象转 CSS 文本，worklet 直接返回对象。
- 书页由 JS 每帧计算一次四个样式对象并写入 shared；worklet updater 只返回共享对象，不在 UI 线程跨模块调用普通函数。

---

## 5. 书页试点（`pages/book`）

### 5.1 范围

只迁移跟手翻页的绘制，不迁移手势组件、不改 `utils/flip.js` 判定、不改草稿/评论/点赞逻辑。

目标节点：

- `.follow-leaf`：rotateY + opacity
- `.follow-shade`：阴影 opacity
- `.follow-gloss`：高光 opacity
- `.book-shadow`：书影 opacity/scaleX

### 5.2 数据流

- `onLoad` 创建 `wl`；`reduceMotion` 或不可用时 `useWorklet=false`，保留现有 `_paintFlip` 与页面时钟。
- `beginFlip` 仍用一次 `setData` 建立 `following`/`preview`/`flipPage` 等结构；先用当前 angle 初始化 `paint = shared({ leaf, shade, gloss, shadow })`，再在 setData callback 后绑定四个 selector，避免首帧从 0 跳变。
- worklet 模式下 `.follow-leaf` 的 inline `followStyle`、`.follow-shade`/`.follow-gloss` 的 inline opacity、`.book-shadow` 的 inline `shadowStyle` 必须为空，由绑定独占；legacy 路径保持现有字符串，避免两套样式互相覆盖。
- 拖动中 `queueFlipPaint(angle)` 在 worklet 模式调用 `utils/book-paint.js` 计算四个样式对象，写入 `paint.value`；不 `setData`。
- 90° 翻面 `followBack`、预览 `previewOpacity` 等离散状态仍由 JS 在越界时各更新一次，不逐帧。
- 松手仍由 `releaseFlip` 决定 commit/cancel；本阶段继续用现有 `stepSpring` 逐帧计算角度并写入 `paint.value`，这样 JS 仍能在真实 90° 越界时切换离散状态，且不逐帧 `setData`。`worklet.spring` 只有完成回调、没有逐帧越界回调，本阶段不作为书页释放动画的必要条件。
- `_finishFlip` 仍做一次收尾 `setData`，并 dispose 本次绑定。

### 5.3 回退与失败臂

- `reduceMotion`：完全不建绑定，走现有静态/直接切页路径。
- 任一书页绑定失败：`useWorklet=false`，恢复 `_paintFlip` 的逐帧样式 `setData`；下一次翻页可重试绑定。
- 页面隐藏/卸载：清除 bindings、停止 flip timer，状态与现有 `_stopFlip` 一致。

### 5.4 验收

- 拖动、90° 前后、commit、cancel 四态视觉与现有实现一致；翻页判定不变。
- 拖动与释放期间不再逐帧 `setData`（以 DevTools Trace/更新面板为准）。
- 绑定失败注入测试能走回退且不抛错。

---

## 6. 相册容器（`pages/gallery`）

### 6.1 结构

```xml
<scroll-view class="g-scroll" scroll-y type="custom" scroll-top="{{scrollTop}}"
             lower-threshold="240" bindscrollend="onScrollEnd" bindscrolltolower="loadMore">
  <view wx:if="{{!total}}" class="g-empty">…</view>

  <sticky-section wx:for="{{groups}}" wx:key="key">
    <sticky-header class="g-month">
      <view class="g-month-label">…</view>
      <text class="g-month-count">{{item.total}} 张</text>
    </sticky-header>

    <grid-view type="aligned"
               cross-axis-count="{{displayCols}}"
               main-axis-gap="{{gridGapPx}}"
               cross-axis-gap="{{gridGapPx}}"
               padding="{{gridPadding}}">
      <view wx:for="{{item.items}}" wx:for-item="ph" wx:key="id"
            id="g-{{ph.id}}" class="g-item" data-id="{{ph.id}}" bindtap="tapItem">
        …
      </view>
    </grid-view>
  </sticky-section>

  <view wx:if="{{hasMore}}" class="g-more" bindtap="loadMore">…</view>
  <view class="g-bottompad"></view>
</scroll-view>
```

- `sticky-section`、`grid-view`、`g-more`、`g-bottompad` 都是 `scroll-view` 直接子节点；`grid-view` 的子项不再包一层 `g-grid`。
- `grid-view` 负责列宽与间距；`g-item` 删除手写 `width: calc(...)`，改为 `width:100%`，保留 `aspect-ratio: 1`。
- `gridGapPx`：手机把现有 10rpx 换算为 px，平板 10px；`gridPadding` 为 `[上下, 右, 下, 左]` 的 px 数组，左右取 `layout.gutter`。`grid-view.padding` 最低 3.0.0，不满足时改用外层 CSS padding 等价替代。
- `cross-axis-count` 继续使用 `displayCols`（手机 2–5，平板最多 8）。
- 旧 `.g-grid` flex 布局与 `.g-month { position: sticky }` 删除，避免与原生吸顶/网格双重布局。

### 6.2 数据与行为不变

- `filtered()`、`photoWindow()`、`monthCounts`、`flatIds`、`visibleCount`、`hasMore` 的计算逻辑不变。
- 搜索防抖、收藏/回收站、选择模式、批量删除/恢复/彻底删除、列数增减、灯箱打开与删除回调全部复用。
- 月份总数仍来自完整过滤列表，而不是当前窗口；窗口只控制显示项。
- `scroll-top` 恢复、`bindscrollend` 的 detail 读取与 selectorQuery 兜底保留；若 custom 模式 detail 不含 `scrollTop`，继续走查询兜底。
- `g-item-enter` 仍只作用于首组前 12 项；若 `grid-view` 重排导致重复动画，则关闭该动画而不是牺牲滚动稳定性。
- 平板分组卡片样式优先迁到 `sticky-section`；若 Skyline 下 `sticky-section` 背景/圆角/边框表现不可靠，退化为 header + grid 各自带底，不保留不可控的绝对定位包裹。

### 6.3 明确不做

- 不使用 `grid-builder`/`list-builder`：`grid-builder` 已知“进入屏幕后不能滚出”的 bug（3.4.0 文档 Bug & Tip），与跨月相册冲突；`sticky-section` 也不接受 builder 作为吸顶内容。
- 不删除 60 窗口，不把所有照片一次性交给 `grid-view`。
- 不保留两套 WXML；回退是 revert 本阶段提交，不是运行时双结构。

### 6.4 验收

- 连续跨 3 个月滚动，月份吸顶切换正确；2 列与 5 列（平板 6–8 列）切换后布局无重叠、无横向溢出。
- 多选、批量删除/恢复、加载更多、灯箱打开/返回、滚动位置恢复、搜索与空态均正常。
- 手机 390×844 与平板 800×600 截图核对；`npm run packsize` 为 `PACK_OK`。

---

## 7. 绳页 worklet 样式层（`pages/rope`）

### 7.1 共享值与绘制层

- `scene = shared({ offset, sway })`：首次绑定前用当前 offset/sway 初始化，避免静态夹子跳到 0。
  - `.rope-track` 绑定 `translate3d(offset, 0, 0)`。
  - 每个夹子外层 `.clip` 绑定 sway 位移，内层 `.clip-motion` 绑定景深 transform；两层与现有 DOM 结构一致，避免把 sway 放进静态 tilt 内部造成视觉偏差。
  - 3 个空夹锚点绑定 sway 位移，但必须保留 `translate3d(-50%, …)` 的水平居中基准，不得只写垂直位移。
- `dragPos = shared({ left, top })`：绑定拖拽副本外层位移。
- worklet 模式下 WXML 不输出 `.rope-track`、`.clip`、`.clip-motion`、`.clip-drag` 的 inline transform，只保留 `left/top/width` 等静态几何；legacy 路径继续使用现有 `clipStyles`/`ropeSway`/`dragStyle` 字符串。`refresh` 在 worklet 模式不得调用 `sceneStyles` 或填充 `clipStyles`。
- `dragFrame = shared({ motion, shadow, highlight })`：移动时 JS 只调用一次 `tiltFrame`，由 `rope-paint.frameStyles()` 转成三个样式对象写入 shared；UI 线程分别应用到副本旋转层、阴影层、高光层。副本绑定前先写入当前位置与 frame，避免首帧跳位。
- 绑定使用生成的稳定 id（如 `#rope-clip-motion-0`），不使用可能含特殊字符的相册 id；刷新后重建并清理旧绑定。

### 7.2 状态与物理

- `_pan`、`_drag`、`_sway`、`this.data.offset` 等内部/数据状态仍是业务真源；shared 只镜像绘制。
- 横向平移 touchmove 直接更新 `scene`，不必再启动页面时钟；松手后的惯性与 sway 弹簧继续使用 `utils/motion`，每帧把结果写入 shared，不再写 `clipStyles`/`ropeSway`。
- 拖拽 touchmove 直接更新 `dragPos` 与 `dragFrame`；`drag.id/active/moved` 只在开始、越过 6px 阈值、结束等离散点 `setData`，用于模板条件与源夹隐藏。
- 回收站命中仍用 `layout.pointInRect` 在 JS 判断；只有 `trashActive` 布尔翻转时 `setData`。
- `finishDrag` 继续使用现有 `layout.ropeOrderFromX`、`motion.createSpring`、`returnVelocity` 与 `ropePoint`；回弹每帧写 shared，不写 setData。
- 坐标基准不变：拖拽起点用抓取偏移，回弹目标用绳锚点；shared 值不得把手指坐标直接当锚点，防止重新引入历史“向上飘”问题。

### 7.3 回退与失败臂

- `reduceMotion`：不建绑定，走现有静态/直接回弹路径。
- 关键绑定失败（track 或夹子）：整页 `useWorklet=false`，恢复 `clipStyles`/`ropeSway`/`dragStyle` 逐帧数据路径。
- 拖拽副本绑定失败：本次拖拽回退 legacy 样式更新；下一次拖拽重试，不影响横向平移的 worklet。
- 绑定数量导致实测反而变慢时，降级为只保留 track + drag 副本 worklet，夹子景深/sway 回静态；降级必须由探针证据触发并记录。
- 页面隐藏/卸载：停止时钟、dispose 绑定；不把 shared 值写回 storage。

### 7.4 验收

- 横向惯性、慢拖/快拖、拖到回收站、松手排序、源夹隐藏、sway 与景深、连续刷新后绑定不泄漏均正常。
- 拖动/释放期间 setData 调用不再逐帧；业务状态与排序结果不变。
- 拖拽起点、回弹锚点的渲染坐标与 legacy 一致；无 NaN、无跳变。
- 手机与平板截图核对；worklet 不可用路径通过单测注入验证。

---

## 8. 失败矩阵

| 场景 | 行为 | 可见反馈 |
|---|---|---|
| `wx.worklet`/`applyAnimatedStyle` 缺失 | 页面 `useWorklet=false`，legacy 路径 | 无 toast；开发环境 warn |
| `reduceMotion` 开启 | 不建绑定，静态/直接切页 | 与现有设置一致 |
| 绑定抛错/找不到节点 | 本次绑定失败；关键绑定失败整页回退，非关键绑定局部回退 | 开发环境 warn |
| 动画中途页面隐藏/卸载 | 停时钟、dispose、回弹或收尾 | 无残留动画 |
| 相册 `sticky-section`/`grid-view` 表现异常 | 整阶段回退 `type="list"` 结构 | 截图/冒烟发现，回滚提交 |
| 数据刷新发生在拖拽中 | 先取消/收尾当前手势，禁止中途重建绑定 | 无跳变；下一次手势使用新数据 |

`catch` 不得把失败降级成空值让页面假成功；worklet 失败必须有明确 legacy 分支和测试。

---

## 9. 性能验证口径

- 书页/绳页：先采集改动前基线，再用 DevTools 更新面板与 Trace 确认手势期间无逐帧 `setData`；FPS 面板对比仅作模拟器参考。
- 相册：确认月份吸顶、`grid-view` 按需绘制；不引入 builder，60 窗口仍是节点上限；不声称 DOM 节点被完整回收。
- 不把模拟器 FPS 当作真机结论；真机触摸、真实夹数、旧基础库回退列为未验证边界。
- 每阶段单独记录命令输出、截图路径与采集时点；README 数字以最终实跑为准。

---

## 10. 测试计划

新增/扩展：

- `tests/worklet.test.js`：能力检测、`reduceMotion`、绑定成功/失败、dispose、无 `wx` 模块加载安全。
- `tests/book-paint.test.js`：角度到 transform/opacity/阴影/高光的纯函数与 legacy 一致；0/90/180 边界。
- `tests/rope-paint.test.js`：外层 sway 与内层景深分别与现有 `sceneStyles` 等价；dragFrame 与 `tiltFrame` 等价；无 NaN；reduceMotion 输出为空。
- `tests/gallery-view.test.js`：月份分组/计数/gap/padding/flatIds 与窗口边界；不重复硬编码列数。
- `tests/platform-free.test.js`：worklet/book-paint/rope-paint/gallery-view 在 wx guard 下可加载。

验证命令：

- 每阶段 `npm test > test.log 2>&1; echo "TEST_EXIT=$?"`，单独读退出码。
- 相册改动后 `npm run packsize`。
- 隔离 DevTools smoke：固定测试 AppID、`resetAll` 后 seed；手机 390×844 + 平板 800×600；截图覆盖第 5/6/7 节验收项。
- 不使用会重置共享 storage 的 `npm run smoke`/`perf500`。

---

## 11. 实施阶段与门禁

1. **适配层 + 书页**：`utils/worklet.js`、纯绘制函数、书页绑定与回退、单测；DevTools 四态截图。
2. **相册容器**：先用未提交临时 spike 验证 `sticky-section`/`grid-view`/属性数组/吸顶，再改正式页；补视图模型测试与平板样式。
3. **绳页**：先做 2 夹与真实夹数绑定探针，再接入 scene/drag；补绘制与坐标测试；验证降级阈值。
4. **文档**：主 spec 增补“性能周 3–4”、`docs/architecture.md` 记录、README 实跑数字；`AGENTS.md` 增补“worklet 仅经 `utils/worklet.js`、shared 不作业务真源、相册使用 custom/sticky/grid”三条规则；代码/文档分开提交。

每阶段全绿且截图通过后才进入下一阶段。分支从当前 `perf/week2-store-view-image-sync` HEAD 起 `perf/week3-worklet-gallery`；Week2 未推送/合并，交付时需说明 PR 的堆叠依赖。push/merge/发布需当次授权。

---

## 12. 风险与回滚

| 风险 | 处理 |
|---|---|
| 书页/绳页释放仍由 JS 时钟调度 | 只写 shared、不逐帧 setData；书页 90° 离散状态可精确切换。逻辑线程繁忙时角度/位移更新仍可能延迟；列为残余风险，后续用 UI 线程手势或动画升级。`worklet.spring` 因只有完成回调，本阶段不用于书页释放 |
| `applyAnimatedStyle` 多绑定开销大于收益 | 先 probe 夹数；降级为 track + drag，夹子景深静态；再不行整页 legacy |
| Skyline 下 `sticky-section` 背景/圆角/滚动恢复异常 | 调整样式到 header/grid；不可解则整阶段回退 `type="list"` |
| grid-view 与选择 patch/入场动画冲突 | 关闭入场动画或改选择结构；不回退吸顶 |
| worklet 在 PC WebView / 旧基础库不可用 | 特性检测走 legacy；列为未验证边界，不声称真机通过 |
| 刷新发生在手势中 | 取消/收尾手势后重建绑定，禁止中途换节点 |

回滚粒度：四个提交（适配层+书页、相册、绳页、文档）各自可 revert；书页/绳页旧动画路径不删除，运行时也有自动 legacy 路径。相册旧 WXML 由提交替换，回退靠 revert，不保留双结构。

---

## 13. 参考资料

- Skyline worklet 动画：https://developers.weixin.qq.com/miniprogram/dev/framework/runtime/skyline/worklet.html
- Skyline 手势系统：https://developers.weixin.qq.com/miniprogram/dev/framework/runtime/skyline/gesture.html
- 滚动容器及长列表：https://developers.weixin.qq.com/miniprogram/dev/framework/runtime/skyline/scroll-container.html
- list-view：https://developers.weixin.qq.com/miniprogram/dev/component/list-view.html
- grid-view：https://developers.weixin.qq.com/miniprogram/dev/component/grid-view.html
- grid-builder（含滚出屏幕 bug 说明）：https://developers.weixin.qq.com/miniprogram/dev/component/grid-builder.html
- sticky-section：https://developers.weixin.qq.com/miniprogram/dev/component/sticky-section.html
- pan-gesture-handler：https://developers.weixin.qq.com/miniprogram/dev/component/pan-gesture-handler.html
- 项目现有 spec：`docs/superpowers/specs/2026-11-14-couple-album-design.md` §4.7、§4.8

---

## 14. 实施结果（2026-12-04）

- **worklet 可行性：模拟器未通过视觉验证，动画迁移暂缓。** 隔离 DevTools（SDK 3.18.1 / Skyline 1.4.23）确认 `wx.worklet.shared`、`applyAnimatedStyle`、`runOnUI` 均存在；UI worklet 可执行，shared 可从 UI 回写 JS（`uiFlag=1`）。但 `applyAnimatedStyle` 对 `.herocard` 的 opacity/transform 更新无可观测视觉变化：worklet 组截图像素差 0%，同页 `setData` 位移对照组 10.9%。按“可行性通过后再全量迁移”的约定，书页、绳页、灯箱保留 legacy 动画，`utils/worklet.js` 仅作为后续真机验证的适配层落地，默认不启用。
- **相册容器：已落地。** `scroll-view type="custom"` + `sticky-section` + `sticky-header` + `grid-view`，照片是 `grid-view` 直接子节点，保留 60 窗口/加载更多/吸顶/多选/灯箱。为让 `grid-view` 产生行高，新增按列数计算的 `gridItemPx` 显式高度；真实机型 DOM 探针为 3 列、120×120、间距 3px，月份头可见。未使用 `list-item`（微信 Skyline 无该组件）或 `grid-builder`（滚出屏幕 bug），因此是“按需绘制 + 60 窗口”，不是完整 DOM 回收。
- **图片多规格：已落地。** 自上传静图新增 `thumb320`/`thumb480`（320/0.85、480/0.85），保留 `thumb` 960/0.9 与 `compPath` 1920/0.8；gallery 用 320、rope 封面/选择器用 480、book 用 960、灯箱用 1920。旧照片缺字段自动回退 960。`utils/thumb-migrate.js` + `getApp().globalData.migrateThumbs()` 为手动迁移开关，不自动跑。WebP 在 DevTools 可编码但体积反而更大（320/480/960：WebP 30,358/60,225/192,012B vs JPEG 8,013/15,011/51,751B），不采用。
- **同步懒下载：已落地。** `materialize` 只预取 thumb；comp（图片/GIF/视频）由 `ensureComp` 在灯箱当前槽按需下载，带 in-flight 去重；灯箱视频无 comp 时先显示 poster，下载完成再挂 `<video>`；`rehydrate` 只修 thumb，避免网格破图触发 comp 预取；缓存路径写回走 `store.patchLocalPhoto`，不产生 outbox。
- **未完成：** 书页/绳页/灯箱 worklet 迁移（等待真机验证）、`list-item` 级完整 DOM 回收、平板 smoke/真机 FPS/Trace。

---

## 15. 启用实施（2026-12-12）

背景：用户反馈小程序交互「非常不跟手」。根因复核确认书页/绳页的跟手动画仍以 `utils/motion` 页面时钟 + 每帧 `setData` 驱动（`pages/book/flip-handlers.js#_paintFlip/_tickFlip`、`pages/rope/drag-handlers.js#tickMotion`），逻辑层一忙即掉帧。官方 Skyline 文档与 `wechat-miniprogram/awesome-skyline`、`miniprogram-demo` 的标准做法是「shared value + `applyAnimatedStyle` 在 UI 线程应用样式，业务完成回调 `runOnJS` 回逻辑层」。

本阶段按 §5/§7 既定方案 A 落地，并补一条此前缺失的启用门禁：

0. **总开关（2026-12-12 冻结启用）**：`utils/config.js#workletFast` 默认 `false`，页面 `createWorklet({ enabled })` 取 `config.workletFast || meta.workletFast`。启用当日实测：DevTools 模拟层 `applyAnimatedStyle` 不渲染样式（翻页动效静默消失），用户环境（多次重编译后）复现同样现象，无法确认真机可用；冻结为默认关闭，保留代码与测试，待真机取得"动画可见"证据后再开。
1. **平台门禁**：`utils/worklet.js#available()` 只认手机真机（`runtime.getDeviceInfo().platform` 为 `ios`/`android`；显式 `platform` 选项同口径），DevTools、PC 微信（`windows`/`mac`）、鸿蒙（`ohos`）与缺失/异常设备信息一律 legacy。DevTools 的 Skyline 模拟层对 `applyAnimatedStyle` 无视觉表现（§14 实测），且模拟器的 `platform` 在不同版本可能返回 `devtools`/`windows`/`mac`；2026-12-12 首版仅排除 `devtools`，导致模拟器误启用 fast path、翻页动画静默消失（用户实测反馈），当日修正为白名单。
2. **书页**：`_paintFlip` 在 worklet 模式只写 5 个数值 shared（rotate/shade/gloss/shadowOpacity/shadowScale），`.follow-leaf`/`.follow-shade`/`.follow-gloss`/`.book-shadow` 由绑定独占样式；`beginFlip` 的 `setData` callback 里绑定（先写初值再 bind，避免首帧跳变）；`_settle` 弹簧阶段仍用 `flip.js#stepSpring` 逐帧计算（物理不变，§D6），只写 shared；90° 越界与 `_finishFlip` 等离散状态仍 `setData` 一次；`_finishFlip`/`_stopFlip` dispose 绑定。
3. **绳页**：`.rope-track` 绑 `translateX(offset)`；拖拽浮层 `#clipDrag` 绑 `translate3d`，`#clipDragMotion/#clipDragShadow/#clipDragHighlight` 绑 `tiltFrame` 派生样式；平移/回弹/松手弹簧仍走 `utils/motion` 物理，只写 shared；平移中的夹子景深与 sway 在 worklet 模式不逐帧更新，惯性结束/松手时一次性 `setData` 刷新（`sceneStyles` 公式抽到 `utils/rope-paint.js`，legacy 同源）；`trashActive` 仅在布尔翻转时 `setData`；拖拽浮层绑定在 `drag.moved` 首次置真时的 `setData` callback 里建立，`resetDrag` 释放。
4. **回退**：任一关键绑定失败 → `useWorklet=false` 并立即以 legacy 样式重刷当前帧；`reduceMotion` 由页面判断并跳过绑定；`data.useWorklet` 驱动 WXML 停止输出对应 inline style，防止与绑定样式互斥。
5. **测试**：`tests/worklet.test.js` 增补 platform 门禁用例；新增 `tests/book-paint.test.js`、`tests/rope-paint.test.js` 断言纯函数与 legacy 输出一致；`tests/page-methods.test.js` 守卫新增方法。
6. **未验证边界**：真机 worklet 视觉与手感未在本机验证（无真机）；DevTools 全部走 legacy，故 DevTools 观感与改动前一致，性能提升需真机预览确认。

---

## 16. legacy 跟手优化（2026-12-16）

背景：用户再次反馈「操作不丝滑、页面僵硬卡顿不跟手」。worklet 快路径仍按 §15.0 冻结，无法启用；复核 legacy 路径发现两类确定性延迟：

1. **页面时钟用 `setTimeout(16)` 链式调度且逐次重启**：绳页拖拽/平移每次 `touchmove` 只写 pending 再 `_clock.start()`，必定等待下一个 16ms 定时器回调才 `setData`（实测 touchmove→setData 延迟 16–17ms 与 0ms 交替，平均约 10ms，且帧间隔随 JS 工作量漂移）；书页 `queueFlipPaint` 同样固定延迟 16ms。
2. **交互起手无效开销**：绳页 `onClipTouchStart` / `onTrackStart` 在按下即 `setData` + 启动时钟预绘制一帧，且每次按下都异步 `measureTrash()` 查询 `.trashzone` 矩形。

改动（文件：`utils/motion/frame.js`、`pages/book/flip-handlers.js`、`pages/rope/drag-handlers.js`、`pages/rope/rope.js`）：

- `createPageClock` 优先使用 `globalThis.requestAnimationFrame`（带 `cancelAnimationFrame` 清理与 `setTimeout(16)` 兜底），帧回调按真实 `dt` 推进弹簧/惯性/灯箱入场动画。
- 绳页 legacy 拖拽/平移在 `touchmove` 内直接 `tickMotion(0)` 当帧出帧，不再经页面时钟等待；不到 6px 阈值不发帧；`trashActive` 仅在布尔变化时下发；平移惯性落回同值时跳过冗余 `setData`。
- 绳页 `onClipTouchStart` / `onTrackStart` 不再启动预绘制时钟；`measure()` 一并缓存 `.trashzone` 矩形（布局变化/onShow 刷新），`onClipTouchStart` 仅缓存缺失时才补测。
- 书页 legacy `paintNow` 改为前缘同帧下发 + 10ms 尾部合并（兼容高刷屏）；`_tickFlip` 改 rAF 节拍，`_finishFlip`/`_stopFlip` 统一取消 rAF/定时器。

验证（2026-12-16，DevTools 390×844，legacy）：绳页拖拽 10 次 touchmove 全部当帧下发 1 次 `setData`（moveLags 全 0，按下预绘制仅 1 次）；平移 touchstart 0 次 `setData`、每次 move 当帧 1 次；书页翻页拖动每次 move 当帧 1 次、回弹帧间隔 16–17ms；`npm test` 784 例 0 失败；`npm run smoke` UI-SMOKE PASS；`npm run packsize` PACK_OK。未跑真机；setData 跨线程传输延迟仍存在于 legacy 路径，真机 worklet 可用后仍应恢复 §15 快路径。

补充（2026-12-16 晚）：晾绳页「去年的今天 / 最近的回忆」横向条在 Skyline 下 `scroll-view type="list"` 内包 flex 行会把行高压成 0、缩略图不可见；改为普通 `scroll-view scroll-x` + 内联 `inline-block` 缩略图并显式条高（手机 136rpx / 平板 104px）。同时把 `measure()` 的时机移出首屏同步调用：`onReady`、`onShow` 渲染回调、`refresh` 中 `empty / lastYear / recent / uploadPend` 变化后的 `setData` 回调、`syncState` 变化回调统一重测 `#ropeArea` 与 `.trashzone`，避免缓存空态旧矩形导致拖拽锚点/删除命中区错位（实测修复前 `ropeRect` 高 270.4px 却缓存 156px，overlay 起手偏差约 0.1px→修复后对齐）。
