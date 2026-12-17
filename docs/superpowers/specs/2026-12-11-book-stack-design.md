# 图书模式 · 手机竖屏层叠图片纪念册（设计）

> 日期：2026-12-11
> 范围：仅小程序 `pages/book/*` + 新增 `utils/book-stack.js` + 新增 `tests/book-stack.test.js`

---

## 一、问题

手机竖屏（375 宽）下图书模式的双页跨页不可用：

- `.leaf { width: 50% }` + `.leaf-right` padding `22/40/22/22rpx` → 右叶手账内容区仅约 **144px**，里面塞了 8 个交互区（caption / 日期 picker / 地点 / note textarea / 标签 / 点赞删除 / 评论列表 / 评论输入）。
- `journal-note` 22rpx（11px）、90px 高 → 约 5 行 × 13 字可见，而 `maxlength` 是 2000。
- `.book-title-wrap` 的 `max-width: 70%` + padding + bow + gap 把标题挤到约 **3px**（实测 51×30px）。
- 翻页期间同时挂 `spread` + `preview-half` + `preview-spread` + `follow-leaf`（正反两面）三套预览节点。

## 二、目标

手机竖屏把图书模式改成**层叠图片纪念册**：照片一张张叠放，拖拽把顶层卡翻开露出下一张；点照片进灯箱看大图；手账与评论收进底部抽屉。平板与手机横屏**一行不改**。

## 三、判定口径

层叠开关复用既有 `portrait` 字段，**不新增数据字段**：

```
portrait = layout.bookLeafRatio(m) !== 0.5 = !pad && !landscape
```

根类由 `portrait` 改为 `stack`（`{{portrait ? 'stack' : ''}}`），`data.portrait` 字段保留不动——双页分支里 5 处 `mode="{{portrait ? 'aspectFill' : 'aspectFit'}}"` 仍在，但该分支在层叠模式下不挂载，恒取 `aspectFit`，与平板/横屏现状一致。

`.page.portrait` 那 9 条 CSS 规则（`book.wxss:507-542`）随之变成死规则，**保留不删**（`tests/layout.test.js` 不断言它们，删除只扩大 diff）。

## 四、架构

### 4.1 翻页状态机零改动

`beginFlip` → `queueFlipPaint`(16ms) → `_settle` → `_tickFlip`(stepSpring) → `_paintFlip` → `_commitCross`(90° 换 spread) → `_finishFlip` / `_stopFlip` 的**控制流一行不改**。层叠的「露出下一张」由新增的**下层窗口** `stackUnder` 实现，而不是第二套状态机。

| 时机 | `stackUnder` |
|---|---|
| 空闲（`refresh` / `spreadPatch(i)` / `_finishFlip` / `_stopFlip`） | `stackWindow(spreads, i, DEPTH)` |
| 起手 `beginFlip`，`dir='next'` | `stackWindow(spreads, index, DEPTH)` |
| 起手 `beginFlip`，`dir='prev'` | `stackReveal(spreads, index, 'prev', DEPTH, cover)` |
| 过 90° `_commitCross` | **保持起手时的揭示窗口不变**（存于 `this._flip.reveal`），`_finishFlip`/`_stopFlip` 才切回空闲窗口 |

`_commitCross` 不得把 `stackUnder` 改成 `stackWindow(spreads, target, DEPTH)`：`following` 期间
`stack-under.is-revealing` 仍压在 `stack-top` 之上，一旦提交即换窗口，90°→180° 叶背面转动期间
揭示层会从目标页跳成下一页，落位时又跳回，表现为整卡闪动（2026-12-16 修复，回归见
`tests/book-flip-reveal.test.js`）。

层叠卡片的三张脸——`stack-top`、`stack-under` 的 `stack-card`、`follow-front` 的 `stack-flip-face`——
必须渲染同一套内容（照片、日期/地点、caption、note、`.journal-actions` 四个动作位），并共享
`.page.stack .follow-leaf` 的 4rpx 边框与动作行 padding，保证起手、揭示、落位三个时刻卡面几何零跳变。
封面揭示改由 `card.isCover` 渲染与 `.spread.cover` 同构的 `.cover-frame`；`stack-under` 在
`portrait && (spread.type !== 'cover' || following)` 时挂载，使封面翻页起手也先露出第 1 页。

配合 CSS：`.stack-under` 平时 `z-index:1`（在顶卡之下、靠错位露边），`following` 期间加 `.is-revealing { z-index:3 }`（浮到顶卡之上），`follow-leaf` 仍为 `z-index:21`。这样 `follow-leaf` 转开时露出的是**目标卡**而不是当前卡的重复渲染——与既有 `preview-half` 同构。

翻页期间下层卡的错位被预置到提交后的位置，避免 90° 处跳变：

```css
.stack-under.is-revealing .stack-depth-1 { transform: none; }
.stack-under.is-revealing .stack-depth-2 { transform: translateY(16rpx) scale(0.96); }
```

### 4.2 `utils/book-stack.js`（纯函数，无 `wx.`、无主题名）

- `DEPTH = 2`
- `stackWindow(spreads, index, size)`：index 之后 `size` 张照片卡；封面不产出卡；越界返回 `[]`；**不改动入参**。
- `stackReveal(spreads, index, dir, size, cover)`：向后翻取之后 `size` 张；向前翻只揭示前一张。**向前翻到封面时用 `cover` 描述符合成一张下层卡**——否则下层为空，露出的是当前页副本。

该文件为纯工具模块，不访问 `wx`、不引入平台适配器。

### 4.3 手势

新增 `onCardStart / onCardMove / onCardEnd / onCardCancel`，**不改** `onLeaf*` / `onPage*` / `onCover*`：

- 轴锁与 slop 沿用现口径（8px、`|dy| > |dx| * 1.15` 判纵向）。
- `half = this._stageHalf`（整卡宽 = 满程 180°，与封面同口径）。
- 双向：`dir = dx < 0 ? 'next' : 'prev'`，越界即 `blocked`（橡皮筋由 `dragAngle` 的 `blocked` 分支提供）。
- 松手走 `sampleVelocity` + `releaseFlip` + `_settle`。
- **不调用 `leftLeafIntent`**（那是双页左叶语义），**不复制** `onLeafEnd` 的内联 0.35 px/ms 判定。
- `reduceMotion` 走 `swipeDir` + `flipTo`（与 `onLeafEnd` 同构，无动画）。
- **tap → 灯箱用照片容器的 `bindtap="openLightbox"`，不写手势 tap 判定**——避免点动作行按钮误开灯箱。

封面节点保留 `onCover*`（已支持整宽翻页，且 index=0 无 prev）。

### 4.4 卡片信息架构

144px 灾难的根因是「右叶塞 8 个交互区」。层叠卡改为：

| 能力 | 落点 | 复用 |
|---|---|---|
| 照片（`aspectFill` + flex 盒）、视频角标、图钉 | 卡片 | `.leaf-play`、`.leaf-pin` |
| 日期·地点、caption、note 两行预览（只读） | 卡片信息条 | 新增 `.stack-*` 类 |
| 喜欢 / 手账 / 大图 / 删除 | 卡片动作行 `.j-action` ×4 | `like()`、`openNote()`、`openLightbox()`、`deletePage()` |
| **手账正文 `note`** | **底部抽屉**（灯箱 `saveMeta` 只 patch `caption/place/takenAt`，**没有 note**） | `noteDraft` + `onNote` |
| 评论列表 + 发送 | **底部抽屉** | `comments` / `commentBody` / `onComment` / `sendComment` / `delComment` |
| caption / 日期 / 地点 / 标签编辑 | 灯箱标注抽屉 | `lightbox.toggleMeta` / `saveMeta` |

### 4.5 WXML 隔离

只做「`!portrait` 收窄」与 `wx:else` 新增，平板路径恒不受影响：

- 双页分支 `<view wx:else class="spread">` → `<view wx:elif="{{!portrait}}" class="spread">`；层叠分支拆成两个独立条件：`stack-under` 用 `wx:if="{{portrait && (spread.type !== 'cover' || following)}}"`（封面翻页起手也要露出目标页/封面卡），`stack-top` 用 `wx:if="{{portrait && spread.type !== 'cover'}}"`。
- `preview-half` / `preview-spread` 条件加 `&& !portrait`（`beginFlip` 无条件设 `preview`，WXML 层守卫覆盖 `flipTo` / `onTouchEnd` / `addPhoto` 等所有入口，比在调用点 setData 更稳）。
- `follow-front` / `follow-reverse` 各插入一个 `wx:elif="{{portrait}}"` 分支：正面渲染 `flipPage` 卡片、背面渲染空白纸背。
- `compact-stage` 条件加 `!portrait`（短视口封面在层叠模式下不塌成 80px）。

## 五、不变量（回归门）

`tools/ui-smoke.js:150-207` 与 `tools/full-chain-probe.js:350-379` **零改动仍 PASS**：

1. `data` 不含 `spreads` / `album` / `current`（新字段为 `stackUnder` / `noteSheet`）。
2. 首屏封面 `.cover-frame` / `.cover-photo` 可见（封面节点一行不改）。
3. `onTouchStart` / `onTouchEnd` 方法名与 `index` 语义保留（左滑 index+1）。
4. `.journal-actions .j-action` ≥2、每个高 ≥44px、相邻间距 ≥7.5px（卡片动作行沿用类名）。
5. `onNote` 仍只产生 1 条 photo op。

`tests/layout.test.js:361-368` 的 5 条 `.page.short` 规则**原样保留**；`utils/flip.js`、`utils/layout.js`、`utils/book-view.js`、`utils/book-draft.js`、`utils/store.js`、`utils/cache.js`、`utils/sync.js` **一行不改**。

## 六、实测结果（2026-12-11，wechatide CLI + iPhone 12/13 mini 375×812）

| 项 | 实测 |
|---|---|
| `npm test` | 566 tests / 553 pass / 0 fail / 13 skipped |
| `npm run packsize` | PACK_OK · 123 文件 / 1,034,429 字节 / 0.99MB |
| `npm run smoke` | UI-SMOKE PASS（手机档 375×812，即层叠模式） |
| `.book-title-wrap` | 51px → **265.5px**（标题可见） |
| `.stack-top` | 355×470（铺满舞台） |
| 卡片纵向分配 | 10 + 346（照片）+ 52（信息条）+ 58.1（动作行）= 466.1 = 卡内容高 |
| `.j-action` ×4 | 高 44px、间距 7.9px；动作行底 637.2 < 卡底 639.1（未裁切） |
| 封面拖拽翻页 | index 0 → 1，`following` 归零，`stackUnder` 保持 2 张 |
| 向前翻回封面 | 下层为合成封面卡（`caption` = 相册名、`hasThumb = true`） |
| 照片 tap | `lightboxOpen = true`、`lightboxIds = 6`、`lightboxStart = 0` |
| 手账抽屉 | `noteSheet` false → true，`.note-sheet` 375×292.4 |
| 手账写入链路 | 抽屉 textarea 输入 → `onNote` → 草稿防抖 450ms → `store.updatePhoto`：`noteDraft` / `storeNote` / `spreadNote` 三处一致；清空后信息条高度 74 → 52 |
| 平板 834×1210 | `pad=true` / `portrait=false`；`.stack-top` / `.stack-under` **不存在**；`.book-spine` 存在；`.leaf-left` / `.leaf-right` 各 391×850 |
| console | 仅 1 条既有 Perf 提示，无报错、无渲染警告 |

**手机横屏**：模拟器 31 个机型里没有 `width < 600 && width > height` 的机型，改用 `applyLayout({size:{windowWidth:568,windowHeight:320}})` 强制布局验证分支逻辑：`pad=false` / `landscape=true` / `portrait=false` / `short=true`，`.stack-top` **不存在**，`.leaf-left` / `.leaf-right` 各 175.5 宽（50/50），封面仍挂 `compact-stage`。物理视口仍是 375×812，像素级横屏渲染未验证。

**仍未验证**：模拟器截图仅 189px 宽，字号/配色细节无法用截图判读，以元素实测为准。**未跑真机。**
