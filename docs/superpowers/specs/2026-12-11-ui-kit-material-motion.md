# UI 材质与按压/弹性规范（小程序端）

> 日期：2026-12-11
> 状态：已实现（C1–C5b）
> 适用范围：`pages/`、`components/`、`app.wxss`、`styles/kit.wxss`
> 不含：`web/` 参赛壳（另走 starlight tokens）

## 1. 为什么不用 `:active`

Skyline 的伪类白名单只有 `:first-child` / `:last-child`（微信 8.0.49+ 追加 `:not/:only-child/:empty`，8.0.50+ 追加 `:nth-child`），**不含 `:active`**；写了会报 `Unsupported Pseudo Classes` 且不生效。全站按压反馈统一走组件的 `hover-class` 原生属性。

## 2. 唯一真源

| 内容 | 文件 |
|---|---|
| 按压行为类 `.k-tap` / `.k-press` / `.k-press-sm` / `.k-press-fade` | `styles/kit.wxss` |
| 动效 token（时长/曲线） | `app.wxss` 的 `page {}`（含 `--k-ease-rope` / `--k-ease-rise` 两个既有 tablet 动画的曲线 token） |
| 入场 keyframes `k-settle` / `k-rise` | `app.wxss`（`keyframeStyleIsolation: legacy`，全局可用） |
| 材质配方（下节） | 各文件内联（避开页面 wxss 晚于 app.wxss 的级联覆盖） |

接线：`app.wxss` 首行 `@import "./styles/kit.wxss";`；六个含按钮的组件 wxss 首行 `@import "../../styles/kit.wxss";`（`mode-switcher` / `lightbox` / `bg-switcher` / `undo-toast` / `upload-sheet` / `sync-banner`）。**不启用 `addGlobalClass` / `styleIsolation: apply-shared`**：它会让页面 wxss 泄漏进组件（`pages/us/us.wxss` 与 `components/upload-sheet/upload-sheet.wxss` 有 7 个同名反向类）。

## 3. 写法契约

```xml
<view class="… k-tap" hover-class="k-press" hover-start-time="0" hover-stay-time="120" …>
```

- `hover-start-time="0"`：默认 50ms → 0，按下立即反馈。
- `hover-stay-time="120"`：默认 **400ms** → 120，避免松手后高亮残留。
- `hover-class` 只允许**单个**类名；嵌套可点（上传面板的 retry/remove）加 `hover-stop-propagation`。
- 原生 `<button>` 必须显式指定 hover-class，否则走微信默认灰底。

三档：

| 类 | 用途 | 按下形变 |
|---|---|---|
| `k-press` | 中小按钮、chip、segment、宫格、选图格 | `translateY(1rpx) scale(0.96)` |
| `k-press-sm` | 44px 圆形/方形图标钮 | `translateY(1rpx) scale(0.90)` |
| `k-press-fade` | 大面积行/卡片/自带 transform 的元素 | `translateY(1rpx) opacity .82` |

级联冲突：选中态选择器特异性 (0,2,0) 会压过按压类 (0,1,0)，必须写组合选择器：
`.ms-active.k-press-sm`、`.g-item-sel.k-press`、`.g-seg-active.k-press`、`.picker-item-sel.k-press`、`.bg-item-active.k-press`。

## 4. 材质配方

**硬前提：Skyline 的 `box-shadow` 不支持多个叠加**（官方 WXSS 支持表原文），所以「顶光」一律写在 `background` 的 `linear-gradient` 里，`box-shadow` 只允许**单层**。多写的层不会渲染，属于静默失效。

| 档位 | 用在哪 | 配方 |
|---|---|---|
| Primary | 主 CTA、FAB、发送、提交、保存、添加 | `background: var(--k-btn-primary-bg)`（app.wxss 单 token：`linear-gradient(180deg,#bd4b85,#a83a6c)`）；`box-shadow: 0 10rpx 24rpx rgba(168,58,108,.24~.32)`；border 保留原宽度、颜色 `transparent`；文字 `var(--k-surface)` |
| Soft | 次级按钮、chip、segment 容器、搜索/列数条、图标钮 | `background: var(--k-glass-2)`；细边 `var(--k-edge)` / `var(--k-edge-soft)`；`box-shadow: var(--k-sh-1)` |
| Ghost | 无底文字按钮 | 透明底 + 细边 `rgba(143,127,168,.3)`，不加阴影 |
| Danger | 删除/危险 | `var(--k-danger-ink)` 实底（白字 4.86:1）；边框 `rgba(201,63,59,.5)` |
| On-dark | 灯箱操作条、mode-switcher 底座 | `background: var(--k-glass-3)` + 边 `rgba(255,253,251,.18~.30)`；选中态渐变起点 `#b8447c`（`#c65b91` 白字仅 3.90 已弃用） |
| Card | herocard / empty-card / bind-card / us-card / us-hero / fp-city / g-month | `background: var(--k-glass-1)`；边 `var(--k-edge-soft)`（3rpx）/ `var(--k-edge)`（4rpx）；`box-shadow: var(--k-sh-2)` |
| Sheet | upload-sheet / picker-sheet / note-sheet / lb-drawer / fp-sheet / bg-sheet | 底 `rgba(255,253,251,.97)`；顶边保留宽度改 `transparent`；`box-shadow: 0 -10rpx 40rpx rgba(58,49,64,.16)`；进出场走 `transition`（见 §5） |

`--k-glass-1/2/3`、`--k-edge(-soft)`、`--k-sh-1/2/3` 在 `app.wxss` 的 `page {}` 里定义，是材质的唯一真源；页面与组件只引用，不另写一套渐变与阴影。

禁用 `backdrop-filter`（Skyline 文档明示 blur 表现不一致、与 opacity 混合有问题）与 `filter`（仅保留既有 `filter: invert()` 图标反色）。

## 5. 动效与弹性

| token | 值 | 用途 |
|---|---|---|
| `--k-dur-tap` | 90ms | 按下（无过冲） |
| `--k-dur-release` | 260ms | 松手回弹 / 弹层进出场 |
| `--k-dur-settle` | 320ms | 入场/选中 |
| `--k-dur-drop` | 550ms | 夹子落绳入场（`k-drop3d`） |
| `--k-dur-fade` | 180ms | 遮罩淡入、FAB 行显隐 |
| `--k-dur-pan` | 420ms | 绳索平移回位（功能性物理，不受 reduceMotion 归零） |
| `--k-ease-press` | `cubic-bezier(0.2,0,0,1)` | 按下 |
| `--k-ease-bounce` | `cubic-bezier(0.18,1.62,0.32,1)` | 松手/选中（约 6% 过冲） |
| `--k-ease-settle` | `cubic-bezier(0.34,1.56,0.64,1)` | 入场（约 8% 过冲） |

- 允许动画的属性只有 `transform` / `opacity`；禁止 `transition` 到 `box-shadow` / `background` / 尺寸 / 定位。
- `hover-class` 在 touchend 即移除，**无法在松手瞬间触发 keyframes**；回弹只能靠基础态 transition 的过冲曲线表达。
- 入场 keyframes 只允许定义在 `app.wxss`（`k-settle` / `k-rise` / `k-drop3d` / `k-page-land` / `k-item-in` / `tablet-*`），页面与组件只能引用。
- 7 个组件默认 isolated，`.reduce-motion` 祖先类进不去；组件内**只做 transition，不加入场 keyframes**。
- 过冲上限：`scale ≤ 1.04`、`translateY ≥ -4rpx`。
- **reduceMotion 实现**：`page` 上的 `.reduce-motion` 覆盖 `--k-dur-tap/release/settle/drop/fade = 0ms`。CSS 变量可跨组件隔离继承（`--hdr` / `--sab` 已在 `lightbox` 内消费、`--k-bg` 已在 `bg-layer` 内消费），所以一次覆盖同时关掉页面级与组件内过渡；按压的 transform 终值保留（功能性反馈不丢）。
- `@media (prefers-reduced-motion)` 在 Skyline 是**死代码**（官方：Media queries 只支持 DarkMode），已从 `app.wxss` 删除。
- UI 弹性一律 CSS；绳拖拽/翻页继续使用 `utils/motion/spring.js`、`utils.flip.js`，禁止在 JS 重建第二套 UI 弹簧。

## 6. 几何禁区（回归风险最高的几处）

1. `app.json` 开 `defaultContentBox: true`，**border 计入外尺寸**：只允许改 `border-color`，`border-width` 必须逐字保留。
2. `mode-switcher` 的 `padding:12rpx` + `border:1rpx` + `.ms-btn{height:96rpx}` 与 `utils/layout.js:35` 的 `modeHeight` 硬耦合（`tests/layout.test.js:158-170` 锁 63.44 / 117.44px）；本轮只换色，尺寸不动。
3. `.bg-btn.inline` 必须 `position:relative` 且不含 `top: calc(`；`.banner` / `.herocard` 的 padding 不含 `64px`。
4. `.g-item` 必须 `width:100%`；`.g-month` 非 sticky；不得出现 `.g-grid {`。
5. `.fabrow-hidden` 必须 `opacity:0 + pointer-events:none`；`.trashzone-hidden` 保持 `visibility:hidden`。
6. 触控下限 44px 与 8px 间距由 `tools/ui-smoke.js` 守门。

## 7. 性能约束

- 全仓禁止 `will-change`（Skyline 仅支持 `auto/contents`）。
- 手势期间不做逐帧 setData：灯箱双指缩放只在跨越 1 倍阈值与 `bindscaleend` 回写；相册滚动中只置脏、`scrollend` 后 150ms 合并刷新。
- 旋转层不挂模糊阴影（`.follow-leaf` 已移除 `box-shadow`）；灯箱入场遮罩改为独立层 opacity。

Skyline 成本分级（超出即禁止）：

| 允许（合成层） | 禁止（布局 / 重绘 / 静默失效） |
|---|---|
| `transform`（translate/scale/rotate） | 任何布局属性进 `transition` / `@keyframes`（width/height/top/left/margin/padding/border-radius） |
| `opacity`（限小面积节点） | `box-shadow` 多层叠加（官方不支持，只渲染一层）与 `box-shadow` 参与动画 |
| CSS Animation / Transition | `backdrop-filter` / `filter`（仅保留既有 `invert()`） |
| 静态 `box-shadow`（单层） | `will-change` / 动画期间新增 `overflow:hidden` |

另：媒体查询只支持 DarkMode；通配符 `*` 不支持；`z-index` 不支持层叠上下文、只对兄弟节点生效、不支持 scroll-view 直接子节点。

## 8. 守护与验证

`tests/ui-kit.test.js` 断言（16 条）：

1. 按压类只在 `styles/kit.wxss` 定义；
2. `hover-class` 单类名且在白名单内；
3. 带 `k-tap` 的标签必须同时带 `hover-class` 与 `hover-start-time="0"`；
4. 全仓 wxss 无 `:active`；
5. 使用按压类的组件 wxss 首行 import kit，kit 无嵌套 import；
6. 无 `will-change` / `backdrop-filter` / 非 invert 的 `filter`；
7. `transition` 不含绘制/布局属性；
8. **全仓 `@keyframes` 只能定义在 `app.wxss`**（并断言 `k-settle` / `k-rise` / `k-drop3d` / `k-page-land` / `k-item-in` 存在）；
9. `app.wxss` 的 `--k-*` 覆盖 `theme/starry/theme.js` 全部颜色键；
10. `cubic-bezier(` 只允许出现在 `app.wxss` token 定义行，其余必须是 `var(--k-ease-*, fallback)`；
11. 弹性过冲上限：全仓 `scale(1.x)` ≤ 1.04，`k-press|active` 行的 `translateY(-Nrpx)` ≤ 4；
12. 主按钮渐变只允许在 `app.wxss` 通过 `--k-btn-primary-bg` 定义一次（值 `linear-gradient(180deg, #bd4b85 0%, #a83a6c 100%)`），其它 WXSS 只引用 `var(--k-btn-primary-bg)`（≥8 处消费），不得复制渐变字面量；
13. 禁用旧渐变色 `#c65b91` / `#8b6d9c`；
14. `.reduce-motion` 变量块必须把 `--k-dur-tap/release/settle/drop/fade` 全部归零；
15. 多层 `box-shadow` 棘轮：只许减不许增（2026-12-12 基线 21）；
16. 硬编码 hex 棘轮：只许减不许增（2026-12-17 基线 19，`app.wxss` 除外）。

## 9. 实测证据（2026-12-11）

| 项 | 方法 | 结果 |
|---|---|---|
| `@import` 页面作用域 | DevTools automator：临时给 `.bind-card` 强制挂 `k-press`，`boundingClientRect` 前后对比 | 348.5 → 334.56px（0.96）→ 页面级 kit 已加载 |
| `@import` 组件作用域 | 临时给 `.ms-btn` 挂 `k-press-sm`，用组件自身 `createSelectorQuery` 取尺寸 | 55.2 → 49.68px（0.9），选中项 56.86px 不变 → 组件级 kit 已加载 |
| rope `sceneStyles` 成本 | 8 夹 × 5000 次调用 | 16ms / 5000 = **0.0032ms/次** → 小于卡顿阈值，按 §6.6 规则保留逐帧景深 |
| 灯箱缩放 setData | DevTools 包装 `setData` 后向 `onZoom` 连发 60 帧（1.2→1.79），再 `onZoomEnd` | 60 帧仅 **1 次**（跨 1 倍阈值），`onZoomEnd` 1 次，双击复位正常 → 逐帧回灌已消除 |
| 主按钮对比度 | WCAG 实算（白字 on `#fffdfb`） | `#bd4b85` 4.59、`#a83a6c` 5.94、`#c93f3b` 4.86、`#b8447c` 4.98、`#7e628f` 5.13 |
| 选中态渐变末端 | 同上 | `#8b6d9c` 仅 4.34 → 已换 `#87688f` 4.70 |
| 回归门 | `npm test` / `npm run packsize` / `npm run smoke` | 707 tests / 690 pass / 0 fail；`PACK_OK`；`UI-SMOKE PASS` |

## 10. 实测证据（2026-12-12 视觉升级与转场，DevTools 390×844）

| 项 | 方法 | 结果 |
|---|---|---|
| Skyline 能力边界 | 官方 WXSS 支持表（developers.weixin.qq.com/miniprogram/dev/framework/runtime/skyline/wxss.html） | `box-shadow` 声称**不支持多叠加**；Media queries **只支持 DarkMode**；通配符 `*` **×**；CSS Variable ✓；`animation-fill-mode` 仅 `forwards/both` |
| 多层 `box-shadow` 实际渲染层 | 临时把 `.herocard` 改为 `inset 0 0 0 14rpx #f00, 0 0 0 14rpx #0f0` 后截图，再改回 | **DevTools 里两层都渲染**（红内圈 + 绿外圈），与官方文档不一致；真机未验 → 仍按单层设计，顶光交给渐变背景 |
| CSS 变量跨组件隔离继承 | 页面根 `layoutStyle` 注入 `--k-fs-sm:40rpx`，量组件内 `.ms-label` | 宽 26.5 → 43.6px（高受 line-height 锁定不变）→ 变量确实穿透 style isolation |
| `.page` 挂 `transform` 的影响 | 页面根 `layoutStyle` 追加 `transform:translateY(0)`，量 `.mode-switcher` | top 734.6 不变（fixed 后代未错位）；仍保留「不给 `.page` 加 transform」规则（真机未知） |
| 首屏构成（晾绳） | `boundingClientRect` | topbar 0–143.3 / herocard 182.1–270.3 / rope-area 310.1–580.5（270.4px，32%）/ fabrow 604.9–718.6 / mode-switcher 734.6；绳子区底到 fabrow 顶仅 **24.4px** 空白（评审时 104px）→ 留白已收敛，不再上调 |
| 触控实尺寸 | `boundingClientRect`（棘手的项用种子数据/展开面板拉起） | `.fab-secondary` **110.3×44.0**；`.fp-back` **45.8×45.8**；`.us-back` **46×46**；`.fp-sheet-close` **46×46**；`.us-del` **44×44**（×2）；`.us-mini` **44×44**；`.lb-drawer-close` **46×46**（`toggleComments` 后）——全部达标，种子数据已删除回原值 |
| 转场采帧限制 | A/B 对照：`MODE='route'`（navigateTo+zoom）与 `MODE='plain'`（redirectTo）各跑一次，在导航发起后立即截图 | **两者都 `timeout waiting for automator response`** → 超时来自「导航 + 立即截图」的时序冲突，**不能归因于转场动画**；因此 `wx://zoom` / `wx://upwards` 的中间帧无法用本工具采集 |
| 相册首屏入场 | 加载 120ms 截图 + 1.5s 后读类 | 早期帧宫格明显偏淡（fade-in 中）；`enter` 800ms 后置 false、`.g-item-enter` 节点 0 → 不重播；`.g-item` 实测 120×120 |
| 三模式转场路径 | reLaunch rope → `modeSwitcher.go('gallery')` → 读栈 | 栈 `[rope]` → `[rope, gallery]` → 回 rope 后 `[rope]`：证明走 `navigateTo`（非 `redirectTo`）且栈去重回退；`routeType` 被接受、无 `fail` 回落 |
| 回归门 | `npm test` / `npm run packsize` / `npm run smoke` | 717 tests / 700 pass / 0 fail / 17 skip；`PACK_OK`；`UI-SMOKE PASS` |

未验证（不得当结论引用）：

1. **`wx://zoom` 与 `wx://upwards` 的观感差异**：采帧路线已确认受「导航 + 截图」时序冲突阻断（见上表 A/B 对照）→ **按默认 `wx://zoom`（放大进入、前页不变）定稿**，若后续真机觉得不合适，只改 `utils/route.js` 一个字符串。
2. **路由转场真机帧率**与 `opaque` 合成开销。
3. **`disableSwipeBack` 在 Skyline 是否生效**：automator 无法模拟边缘返回手势，图书左叶拖拽与返回手势的冲突未实测。
4. **组件内两段式 class 过渡**：DevTools 下 `wx:if` 挂载同帧切类不产生过渡，已改为挂载即跑的 `k-rise` / `k-fade`；关闭仍是硬切。
5. **smoke 截图时序**：`01b-upload-sheet.png` 与 `01-rope.png` 字节相同（automator 截图与 `getCurrentPages().pop()` 写数据的偏差）；半屏实际渲染由独立探针截图确认。
6. **真机**：`hover-class` 体感、逐帧 90/200/280ms 弹性截图、500 图压测均未跑。

## 11. 三模式转场契约（2026-12-12）

- 唯一入口 `utils/route.js` 的 `switchMode(url)`；`mode-switcher`、`rope.openBook`、`book.refresh` 兜底都只调它。
- 默认 `MODE='route'`：目标页不在栈 → `wx.navigateTo({ routeType: 'wx://zoom' })`；目标页已在栈 → `navigateBack`（栈去重）；栈深 ≥4 或 `reduceMotion` → `redirectTo`；任意 `fail` 回落 `redirectTo`。
- 400ms 防连点锁（预设路由动画期连点会卡死）。
- **语义变更**：模式切换由「替换」变为「压栈」，返回手势从「退出小程序」变为「回到上一个模式页」；模式页最多 3 页。
- 回退：`MODE='plain'` → 恢复 `redirectTo`，零栈风险。
