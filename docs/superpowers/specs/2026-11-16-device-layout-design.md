# 情侣相册 · 设备尺寸与平板布局适配 Spec

日期：2026-11-16 · 状态：已实施，待复核（v2 增强版） · 范围：客户端布局/视觉 + 缩略图清晰度 + 服务端 thumb 上限
关联：AGENTS.md、docs/architecture.md、2026-11-14 spec §4.5–4.7、final-1 overview UI 红线

## 0. 决策台账

| # | 决策 | 结论 |
|---|---|---|
| 1 | 目标设备 | OPPO Reno（约 360 宽）、Mate 40 Pro（逻辑宽约 360–448，按 windowWidth 为准）、iPad Pro 11（834×1210，横屏 1210×834）、OPPO Pad 13 寸（约 750×1060 / 1060×750，按 windowWidth 为准） |
| 2 | 分级 | `windowWidth >= 600` 为平板；`windowWidth > windowHeight` 为横屏；不看机型名 |
| 3 | 手机方向 | 手机保持竖屏；不设全局 `pageOrientation: auto` |
| 4 | iPad 横屏 | `app.json` 加 `"resizable": true`；iPad 横竖屏与分屏尺寸变化由 `onResize` 实时重排 |
| 5 | Android 平板 | OPPO Pad 以竖屏交付；若微信客户端给出横屏窗口，布局同样按横屏规则响应；不为此解锁手机横屏 |
| 6 | 平板视觉 | 响应式重排：内容限宽居中、字号/控件改用 px、相册增列、图书限宽限高、灯箱/弹层适配；不做“放大的手机” |
| 7 | 手机视觉 | 允许必要修正：顶栏避开胶囊、底部避开手势条、侧边距最小 12px；其余保持现有比例 |
| 8 | 宽度媒体查询 | 不用 WXSS `@media (min-width)`：Skyline 的 Media queries 仅支持 DarkMode；平板样式用 JS 根类 `.tablet` + 后代选择器 |
| 9 | 单位 | 手机继续 rpx；平板在 `.tablet` 覆盖中用 px。不引入 bundler、TS、第三方 UI 库或客户端运行时依赖 |
| 10 | 三模式 | 晾绳/图书/相册结构、交互、常驻控件不合并、不删减；背景切换与模式切换仍常驻可见 |
| 11 | 数据 | 不改 store 结构、meta 字段、outbox、同步协议；相册列数仍用 `meta.cols`，平板显示列数为派生值 |
| 12 | 验证 | DevTools 设备模拟（iPad Pro 11 为精确机型；OPPO/Mate 用近似机型）+ 单测 + 截图；真机未跑前不得声称真机验证 |
| 13 | 平板视觉 | 允许丰富可视化与动画：采用“星夜剪贴簿”语言（纸层、蕾丝、缝线、胶带、书脊、页堆、入场/漂浮动画）；只使用现有 `--k-*` token、8 张背景与自研图标，不新增角色素材、不换色系；`reduceMotion` 全关动效 |
| 14 | 相册像素 | 客户端缩略图 640/0.85 → 960/0.9；服务端 thumb 上传上限 300KB → 512KB；灯箱仍优先原图/压缩图；既有旧缩略图不强制回填（新导入生效，回填列为后续可选项） |
| 15 | 重构边界 | 允许重构页面布局、装饰层与样式组织；禁止借机改 store/sync/cache 数据契约、三模式结构或引入第三方 UI 库 |

## 1. 背景与现状

现有页面全部以 750rpx 设计稿书写。手机上 rpx 随宽度等比缩放，视觉成立；到平板后 `1rpx = windowWidth/750` 被放大：

- iPad Pro 11 竖屏 834 宽时，1rpx≈1.11px；26rpx 正文≈29px，76rpx 天数≈84px，176rpx 夹子≈195px。
- 图书 `.book-stage` 的 `height: calc(100vh - 380rpx)` 在平板横屏会被 `min-height: 720rpx`（约 800–1150px）顶穿，必然溢出。
- 相册仍按 `meta.cols` 的 3 列渲染，每格约 260px，和手机信息密度脱节。
- 自定义顶栏与灯箱顶栏按 `env(safe-area-inset-top)` 定位；Android 上该值常为 0，且未考虑微信右上角胶囊，存在遮挡风险；灯箱右上收藏按钮同样可能压到胶囊。
- 已实测：iPhone 12/13（390×844）当前基线正常；iPad Pro 11（834×1210）能渲染但整体巨大、图书/相册需要重排。DevTools 切换机型后 Skyline 需关闭并重开项目窗口才能正常出图。

Skyline 差异（官方文档）：Media queries 只支持 DarkMode；CSS Variable、calc、env(safe-area-inset-*) 可用。因此不能用宽度媒体查询做平板样式。

## 2. 目标与非目标

目标：

- 四类设备上三模式均无横向溢出、无胶囊/状态栏/手势条遮挡、无控件被固定按钮压住。
- 平板有明确的阅读密度：正文 13–15px、标题 16–18px、相册 6–8 列、图书舞台限宽 900px 且高度不溢出。
- 平板在留白处做“剪贴簿”视觉增强：纸层/蕾丝/缝线/胶带/书脊/页堆 + 克制的入场与漂浮动画，风格与手机完全同一套星夜 token。
- 相册缩略图由 640/0.85 提升到 960/0.9，平板宫格、晾绳拍立得与灯箱更清晰；旧图不强制回填。
- 平板竖屏与 iPad 横屏/分屏实时重排；旋转后拖拽、翻页、灯箱、弹层不残留旧坐标。
- 手机端解决胶囊遮挡、Android 状态栏/手势条、曲屏最小边距；视觉只做必要位移。
- 不改变数据层与三模式交互定义；现有测试保持全绿。

非目标：

- 手机横屏、Android 平板强制横屏（见决策 3/5）。
- PC 微信/Windows/Mac 的专属布局；`resizable` 虽会影响大屏窗口，但只保证按同一规则响应。
- 大相册灯箱分页/虚拟化；本轮只提升缩略图像素，不影响灯箱加载策略（属 P4/A3）。
- 重新设计视觉语言、新增角色插画/主题色、移动背景切换按钮的既定位置。
- 旧缩略图批量回填/重生成（列为后续可选项）。
- 真机矩阵验证（仍归 A2；本轮只做 DevTools + 单测）。

## 3. 设备画像与验证替身

逻辑宽高以微信 `wx.getWindowInfo()` 为准；下表用于设计与测试取样，不写死到业务代码。

| 画像 | 物理分辨率 | 预期逻辑尺寸 | DevTools 替身 |
|---|---|---|---|
| OPPO Reno 12 | 1080×2412，DPR 3 | 360×804 | HUAWEI nova 13（361×804）/ iPhone 12/13 mini（375×812） |
| Mate 40 Pro | 1344×2772，DPR 3–3.5 | 约 360–448×800–924（不同来源有差异，按实际 windowWidth） | HUAWEI Mate 70 Pro（376×809）/ Mate 80（366×809）/ iPhone 12/13 Pro Max（428×926） |
| iPad Pro 11 (M4) | 1668×2420，DPR 2 | 834×1210；横屏 1210×834 | iPad Pro 11 (M4)（精确） |
| OPPO Pad 4 Pro 13.2 | 3392×2400，7:5 | 约 750×1060；横屏约 1060×750 | iPad Pro 13 (M4)（1032×1376）作大平板竖屏；HUAWEI Pura X Max 内（940×665）作横屏大窗口 |

明确限制：DevTools 机型列表没有 OPPO Reno、Mate 40 Pro、OPPO Pad；上表用最接近机型验证断点与布局，不把近似机型截图写成“目标机型已验证”。真实 iPad Pro 11 横屏 1210×834 若 DevTools 无法旋转，则以 940×665 横屏大窗口 + 纯函数用例覆盖，并在总结中如实标注。

## 4. 布局模型

### 4.1 运行时指标

新增 `utils/layout.js` 作为设备尺寸唯一来源。纯函数 `computeLayout(win, menu)` 输出：

| 字段 | 规则 |
|---|---|
| `width` / `height` | `windowWidth` / `windowHeight`，缺省 375×667 |
| `pad` | `width >= 600` |
| `landscape` | `width > height` |
| `safeTop` | `max(statusBarHeight, safeArea.top)` |
| `headerTop` | `max(safeTop + 44, menuButton.bottom + 10)`；menu 缺失时取 `safeTop + 44` |
| `safeBottom` | `max(0, screenHeight - safeArea.bottom)`；无 safeArea 为 0 |
| `gutter` | 平板 24px；手机 `clamp(round(width×0.032), 12, 16)` |
| `unit` | 平板固定 0.8px/rpx；手机 `width/750`（用于晾绳像素几何） |
| `style` | 根节点内联 CSS 变量：`--hdr:<headerTop>px;--sab:<safeBottom>px;--gut:<gutter>px;` |

另提供纯函数：

- `galleryCols(base, pad, landscape)`：手机返回 base；平板 `min(8, base + (landscape ? 4 : 3))`，base 夹在 2–5。默认 3 → 竖屏 6 列、横屏 7 列。
- `bookLeafHalf(layout)`：图书舞台单页宽度的一半。手机 `(width - 40×width/750)/2`；平板 `min(900, width - 48)/2`。
- `ropeUnit(layout)`：即 `layout.unit`，供晾绳夹子宽度/位置换算。

`attach(page)`：

- 读取 `wx.getWindowInfo()`、`wx.getMenuButtonBoundingClientRect()`（失败则回退 `getSystemInfoSync`/0）。
- 写 `page.setData({ pad, layoutStyle })`，并保存 `page._layout`。
- 注册 `page.applyLayout(res)`；页面 `onResize` 调用它，更新指标后执行页面自己的 `onLayoutChange(m)`。
- 不依赖 setData 回调（Skyline 下回调可能不触发）。

组件：

- 四个自研组件（mode-switcher / bg-switcher / lightbox / sync-banner）各自在 `attached` 调 `layout.current()`，并在 `pageLifetimes.resize` 重算；组件自行 setData，不依赖父页面 CSS 变量穿透。

### 4.2 单位与样式开关

- 手机页面 wxss 保持 rpx，只把顶栏/底部安全区相关值替换为 `var(--hdr, 原值)`、`var(--sab, 原值)`、`var(--gut, 原值)`；未 attach 时回退现有行为。
- 平板覆盖写在每个页面/组件的 wxss，根类为 `.tablet`，例如 `.tablet .herocard { ... }`；不使用宽度媒体查询。
- 页面根节点：`class="page {{pad ? 'tablet' : ''}}"`，`style="...;{{layoutStyle}}"`。
- 平板 px 取值集中在页面 wxss，不复制到 JS；JS 只负责几何计算与尺寸分级。

### 4.3 平板排版基线

| 用途 | 手机现值 | 平板值 |
|---|---|---|
| 正文/列表 | 24–26rpx | 14–15px |
| 次要文字 | 20–22rpx | 12–13px |
| 微型角标 | 18rpx | 11px |
| 卡片标题 | 28–30rpx | 17–18px |
| 大数字（天数） | 76rpx | 48px |
| 按钮文字 | 24–26rpx | 14px |
| 龙标/品牌 | 26rpx | 15px |
| 图书日记正文 | 22rpx | 13px / 22px 行高 |
| 相册月份 | 28rpx | 16px |
| 顶栏圆形按钮 | 64rpx | 48px |
| 模式切换按钮 | 108×92rpx | 96×64px |
| 主要触摸目标 | 现状不缩小 | ≥44×44px |

平板圆角、边框、阴影同步用 px（一般为原 rpx×0.8 后取 2/8/12/18/24px 档），避免 3rpx 变 3.3px 的粗糙边。

### 4.4 内容限宽

| 区域 | 平板竖屏 | 平板横屏 |
|---|---|---|
| 相册头部/月份/宫格 | 上限 820px 居中 | 上限 1100px 居中 |
| 晾绳顶栏/英雄卡/空态 | 顶栏全宽；英雄卡 560px 居中；空态 480px 居中 | 同左，绳子画布可占满可用宽 |
| 图书顶栏/舞台 | 舞台 `min(900, 100% - 48px)` 居中 | 同左 |
| 我们/足迹列表 | 720px 居中 | 720px 居中 |
| 足迹地图 | 920px 居中，高 44vh 且 ≤520px | 同左 |
| 绑定卡 | 480px 居中 | 480px 居中 |
| 灯箱评论/标注抽屉 | 640px 底部居中 | 640px 底部居中 |

### 4.5 平板视觉语法（v2 新增）

主题仍是“星夜的甜酷闺房”，平板理解为“摊开的剪贴簿”，不新增画风：

- 素材：只用现有 8 张背景、`theme/starry` token、`utils/icons.js` 里的 bow/heart/pin/clip/palette 等自研 SVG；不引入新角色图、第三方插画或新色。
- 纸面：奶油白 `--k-surface`、淡紫 `--k-bg`、蕾丝黑 `--k-lace`、樱粉 `--k-accent/-deep`、淡紫 `--k-lav`；阴影用 `rgba(36,31,38,0.12–0.28)`，不出现默认灰。
- 质感：CSS repeating-linear-gradient 做缝线/纸纹，radial 做蕾丝齿边；胶带用半透明粉/紫渐变 + 2° 旋转；层叠纸用 1–3 个偏移背板（±0.6–1.2°）；书脊用渐变，页堆用 2–3 条纸边。
- 动画预算：入场 320–600ms（translateY 6–10px + opacity，必要时 rotate -1°→0）；漂浮 8–12s alternate（translateY ±4px、rotate ±1.5°）；翻页/按压沿用现有 0.42–0.56s。只动 transform/opacity，不动宽高/定位；每页常驻漂浮元素 ≤2 个；`reduceMotion` 下全部静态。
- Skyline keyframes 默认按样式隔离；`app.json` 已设 `keyframeStyleIsolation: "legacy"`，否则 app.wxss 的 tablet-rise/float/pop 在页面内不生效。
- 视觉层级：装饰节点 `pointer-events:none`、z-index 低于内容或固定控件；不得遮挡照片、文字、按钮；平板才显示（`wx:if="{{pad}}"` 或 `.tablet` 类）。

## 5. 页面与组件规格

### 5.1 公共：顶栏、胶囊与底部安全区

- 所有页面顶栏内容从 `headerTop` 开始，不再使用 `calc(20rpx + env(safe-area-inset-top))`；`headerTop` 保证内容在微信胶囊下沿再留 10px。
- 顶栏左右内边距用 `var(--gut)`；平板再按页面覆盖到 24px。
- 固定底部控件（模式切换、FAB、纸篓、灯箱栏）使用 `safeBottom`；不允许压住手势条/Home Indicator。
- 页面底部预留：手机保持现有 200rpx 左右；平板 100–140px，确保滚动到底时内容不被模式栏遮住。
- 背景切换按钮保持右上既定位置，但 top 改为 `headerTop + (pad ? 64 : 52)`，不再与胶囊同高；顶栏/工具行在需要时预留右侧 56–64px，验收要求看不到按钮压住胶囊、工具按钮或模式栏。

### 5.2 晾绳 `pages/rope`

- 几何改用 px：`albumW = 176 × unit`；`top = ropeY(t) × unit`；WXML 的 `top` 从 rpx 改 px。手机换算结果与原来一致（176rpx、ropeY rpx 等价）。
- 绳曲线单一真源：`layout.ropeSvg(g, unit)` 用一条二次贝塞尔精确复现 `ropeY`（x 线性、y 抛物线），viewBox 以轨道 px 为单位、高度等于 `ropeBoxH`（手机 240rpx／平板 192px，与 wxss 锁定守护）。页面与演示页都不得手写绳 path。`t` 为整轨比例（`left = t × trackW`），夹子锚点即绳上点；钩子环靠 `margin-top: -环高/2`（手机 -11rpx／平板 -9px）把环心压到绳上。
- 轨道永远比视口长：`trackW = max(width × 1.6, (count + 1) × albumW × 1.35)`，少量夹子也能横滑走绳；`tMin/tMax` 保证首尾夹子不出屏。新夹 order 取 `layout.ropeNextOrder`（排序后最大空档中点，不饱和）；加载时把旧版饱和造成的重复 order 摊开一次并经 outbox 同步。
- 夹子宽高：手机继续 176rpx；平板 `.tablet` 固定 141px，内图 120px，标签 12px/11px，挂钩/播放角标同步 px。
- 绳区：手机 460rpx；平板高 340px，绳 SVG 192px；空绳插杆 top 逐杆取 `ropeY(t) × unit`（t=0.25/0.5/0.75），不再固定值。
- 英雄卡：手机保持现状；平板 max-width 560px 居中、天数 48px、标签 14px、纪念日 chip 12px。
- 顶栏：手机圆形按钮不小于 44px 触摸区（视觉可仍为小圆，用外边距/容器补足）；平板 48px。
- FAB：手机保持；平板 56px，`bottom = safeBottom + 96px`，次级“从相册夹入”12px 文字。
- 纸篓：平板 `bottom = safeBottom + 104px`，不压模式栏。
- 夹入选择器：平板底部居中、宽 min(720, 100% - 48)，高 60%，4 列、格高 120px。
- 拖拽/平移逻辑不改；`onResize` 时取消进行中的拖拽/平移、清空弹簧计时、重算 offset 与夹子位置。

### 5.3 图书 `pages/book`

- 舞台：手机保持 `height: calc(100vh - 380rpx)` + `min-height:720rpx`；平板 `width: calc(100% - 48px)`、`max-width:900px`、`margin:12px auto 0`、`height: calc(100vh - 274px)`、`min-height:480px`、`max-height:860px`。横屏 1210×834 时约 560px 高，不再被 min-height 顶穿。
- 跟手翻页阈值改用实际单页宽：`half = bookLeafHalf(layout)`，不再用 `windowWidth×0.5`；平板 900px 舞台单页 450px，拖动半个页宽即达 70°。
- 右页字号：标题 14px、日期/地点/标签 12px、正文 13px、评论 13px、输入 13px；日记区高度 110px（平板），评论区 flex 保持。
- 封面：标题 28px、蝴蝶结 56px、范围 14px、张数 13px、提示 12px。
- 顶栏最大宽 900px 居中，标题 16px，页码 13px。
- 平板底部加 `padding-bottom`，保证“加照片”按钮可滚到模式栏上方；模式栏仍常驻。
- 3D 页叶/跟手叶宽度仍为舞台 50%，动画不变；`reduce-motion` 逻辑不变。

### 5.4 相册 `pages/gallery`

- 显示列数 `displayCols = galleryCols(meta.cols, pad, landscape)`；WXML 标签显示 displayCols；加减号仍改 `meta.cols`（2–5）。手机 3 列不变；iPad 竖屏默认 6 列，横屏默认 7 列，上限 8。
- 单元格宽度内联计算带单位：手机 `6rpx` 间距；平板 `8px` 间距；`width: calc((100% - (displayCols-1)×gap) / displayCols)`。
- 头部段选/选择/⋯、工具行搜索/列数控制：平板字号 13–14px、控件高 ≥44px；工具行预留背景按钮的右侧空间。
- 月份条 sticky 保持；平板字号 16px，月份/宫格居中限宽（竖屏 820px，横屏 1100px）。
- 宫格 gap 平板 8px；圆角/边框/角标按 px；播放角标 44px、GIF 角标 11px、收藏心 20px、勾选 32px。
- 空态、批量条、底部占位按平板字号与高度覆盖；灯箱由组件负责。
- 搜索/筛选/多选/回收站逻辑不改；`refresh` 在 resize 后重算 displayCols 与宫格宽度。

### 5.5 我们 / 足迹 / 绑定

- 三页根节点同样接 `.tablet` 与根 CSS 变量；顶栏 `headerTop` + gutter。
- 我们：滚动区 max-width 720px 居中；卡片标题 16px、正文 14px、次要 12px、输入 13px；天数 40px；打卡章 40px；底部占位 32px。
- 足迹：地图 `calc(100% - 48px)`、max-width 920px、高 44vh 且 max-height 520px；列表 720px 居中；城市行 14px/12px；城市封面 64px；底部城市 sheet 宽 min(640, 100% - 48px) 居中，封面 200px。
- 绑定：卡片 max-width 480px，标题 24px、副文 14px、提示 13px、邀请码 40px、二维码 220px、按钮高 ≥44px；平板横屏短高度下页面可滚动，不裁切。
- 这三页没有模式栏/背景按钮；安全区仍按同一 headerTop/ safeBottom 处理。

### 5.6 自研组件

- `mode-switcher`：根类加 `.tablet`；底部 `safeBottom + (pad?16:12)`；平板按钮 96×64px、图标 24px、文字 12px；手机保持现有视觉但底部避开 `--sab`。
- `bg-switcher`：平板按钮 56px、图标 26px；top = headerTop + (pad?64:52)；面板宽 min(720, 100% - 48px) 居中、6 列、缩略图 96px 高、标题 18px、名称/提示 12px；手机面板保持原结构，只改 top/安全区。
- `lightbox`：根节点注入 `--hdr/--sab` 变量；顶部按钮从 `headerTop + 8` 开始，避开胶囊；平板顶栏按钮 56px、图标 24px、计数 14px；底部操作栏图标 24px、数字 14px；评论/标注抽屉 640px 居中、标题 17px、正文 14px、输入 14px、最大高 320px；平板底部 padding 含 safeBottom。
- `sync-banner`：平板字号 12px、圆角 10px、内边距 8×14px、左右 24px；手机保持；随 resize 更新 pad。

### 5.7 旋转与分屏

- `app.json` 根级新增 `"resizable": true`；不新增 `pageOrientation`。
- 每个页面实现 `onResize(res) { this.applyLayout(res); }`；`layout.attach` 在 onLoad 注册。
- 页面 `onLayoutChange`：
  - 晾绳：取消拖拽/平移、清空弹簧计时、`refresh()`、`measure()`。
  - 图书：更新 `_leafHalf`，不清空当前页/输入草稿；若正在翻页则让动画结束，不重启。
  - 相册：`refresh()` 重算 displayCols 与宫格宽度；灯箱为组件自行 resize。
  - 其他：只更新根变量与 `.tablet` 类。
- 组件在 `pageLifetimes.resize` 重算并 setData；灯箱打开时旋转不丢当前 index、评论草稿和标注草稿。

### 5.8 平板视觉增强（v2 新增）

所有增强仅在 `.tablet` 生效；手机保持现有视觉与动效，避免无谓回归。

**晾绳**
- 英雄卡做三层纸：主卡 + 两片 ±0.8° 背板；左上角半透明胶带、右下角小蝴蝶结；卡片入场上浮 8px。
- 绳区两侧各放 1 个低透明度 bow/heart 装饰，8–12s 漂浮；平板拍立得轻摆幅度 ±3°（手机仍 ±2.4°）。
- 空态改为“信封卡”：奶油纸 + 蕾丝齿边 + 缝线，按钮保持原样。

**图书**
- `.book-stage` 增加书脊渐变、右侧 3 条页堆纸边、顶部丝带书签、右下角纸角卷；封面内框加双层蕾丝线与蝴蝶结。
- 左页照片加奶油照片角与 -0.6° 轻转；右页标题/日期行加缝线分隔与一小段胶带；页面内容入场 380ms 上浮。
- 翻页时给 `.book-shadow` 加 420ms 阴影扫过；不改变现有 3D 页叶角度/阈值；`reduceMotion` 下直接切换。

**相册**
- 每个月份组包一层半透明奶油纸垫（圆角 18px、1px 蕾丝边、8px 内边距），月份条加缝线下划线与小蝴蝶结。
- 宫格项加 1px 奶油描边与轻阴影；入场 animation 0.96→1 + opacity，延迟 `min(index,12)×16ms`；平板按压仍 0.96。
- 宫格上方不加新控件；搜索/列数/多选位置不变。

**我们 / 足迹 / 绑定**
- 我们：平板卡片改为两列纸卡（纪念日/愿望/打卡各占一列，设置卡与英雄卡横跨两列）；入场 stagger 60ms。
- 足迹：地图包一层奶油纸框 + 四角胶带；城市行做纸卡；sheet 顶部加胶带；不改变地图/列表顺序。
- 绑定：卡片做信封式纸层 + 顶部胶带 + 蝴蝶结；二维码与按钮尺寸按 §5.5。

**灯箱**
- 平板加轻内阴影/暗角（不遮图），底部操作栏上沿保留蕾丝虚线；抽屉纸面圆角与胶带；不新增操作。

**动效开关**
- `app.wxss` 的 `.reduce-motion` 选择器与 `prefers-reduced-motion` 同步覆盖新增类（tablet-rise/tablet-float/g-enter/book-shadow 等）；`reduceMotion` 下不允许任何新增循环动画。

### 5.9 相册清晰度提升（v2 新增）

- `utils/fs.js`：`THUMB_MAX` 640 → 960，`quality` 0.85 → 0.9；输出仍为 JPEG，长边 ≤960，等比。
- 服务端 `server/src/routes/photos.js`：thumb 上传上限 300KB → 512KB；comp 3MB 不变。该项只放宽上限，不改变字段/接口形状。
- 相册宫格、晾绳拍立得继续用 `thumb`；灯箱继续用 `path`（本地原图/远端压缩图），不改加载策略。
- 缓存键与 LRU 逻辑不变；960 缩略图作为新的本地/远端衍生文件，仍按 thumb 类型缓存，`ca-photos` 原图永不驱逐。
- 旧数据：不批量重生成；新导入照片使用 960。旧缩略图仍能显示，不报错；后续如需统一清晰度，可加一次性回填工具（本轮不做）。
- 验证：DevTools 内用 `makeThumb` 对一张已知图片生成缩略图，读取输出宽高必须为长边 960；记录文件大小；同时确认服务端 512KB 上限的测试/边界说明。

## 6. 数据与兼容

- 不改 `utils/store.js` 结构、`meta` 字段、outbox、revision、同步协议；`meta.cols` 语义仍是“手机基础列数 2–5”。
- 平板显示列数只存在于页面 data，不持久化；换设备/回手机仍按 meta.cols 显示。
- 缩略图尺寸按决策 14 提升；缓存键、LRU 逻辑、照片路径不变；服务端仅放宽 thumb 字节上限，接口字段不变。
- 装饰层不进入 store，不新增持久化字段；所有增强可由 `.tablet`/`pad` 运行时开关整体关闭。
- 旧数据无迁移；旧机型（<600）继续走原 rpx 分支。
- `resizable` 对 PC/Windows 微信会改变默认窗口尺寸；本项目不承诺 PC 专属体验，但同套分级规则可保证不溢出。

## 7. 测试与验收

### 7.1 单元测试（新增 tests/layout.test.js，先红后绿）

至少覆盖：

1. 360×800（status 28、safe bottom 24、menu bottom 64）：pad=false、gutter=12、headerTop=74、safeBottom=24、unit=0.48、galleryCols(3)=3、bookLeafHalf≈170.4。
2. 390×844（status 47、menu bottom 83）：headerTop=93、safeBottom=34、gutter=12、unit=0.52。
3. 448×924（status 24、menu bottom 60）：headerTop=70、gutter=14、pad=false。
4. 834×1210（status 20、menu bottom 56）：pad=true、landscape=false、headerTop=66、gutter=24、unit=0.8、galleryCols(3)=6、bookLeafHalf=393。
5. 1210×834：pad=true、landscape=true、galleryCols(3)=7、bookLeafHalf=450。
6. 750×1060：pad=true、galleryCols(3)=6。
7. 599/600 边界：599 走手机，600 走平板。
8. 缺失 safeArea/menu/screenHeight：不产生 NaN/负值，headerTop 回退 `safeTop+44`，safeBottom=0。
9. galleryCols 的 2/3/5 基线与 8 列上限，手机原样返回。
10. `style` 字符串含 `--hdr/--sab/--gut` 且单位为 px。

这些用例必须能失败：平板/手机、竖屏/横屏、列数上限四组都要有区分断言；不能只断非空。

### 7.2 UI 冒烟（扩展 tools/ui-smoke.js）

- 保持现有三页主链路断言。
- 新增：
  - 读取 `wx.getWindowInfo()` 与 `getMenuButtonBoundingClientRect()`，断言页面 `pad === (windowWidth>=600)`、`layoutStyle` 含 `--hdr`，且解析出的 headerTop ≥ menu.bottom+8。
  - 相册断言 `displayCols`：手机等于 `cols`；平板大于 `cols` 且 ≤8。
  - 图书断言 `.book-stage` 存在、舞台高度 ≤ windowHeight、宽度 ≤900（平板）；`.book-spine` 仅平板存在。
  - 灯箱打开后断言顶部按钮不出现在胶囊区域（可用组件 data 的 headerTop 或截图）。
  - 平板断言装饰节点存在（`.tablet-deco`/`.book-spine`/`.g-group` 纸垫），手机断言不渲染；`reduceMotion` 开启时新增动画类被禁用（class 断言即可）。
- 缩略图探针：DevTools evaluate 调 `fsu.makeThumb` 处理一张 ≥1800px 的测试图，读取输出 `getImageInfo` 长边必须 960，并记录文件字节数；不写入用户 `相册存储文件夹`，测试文件放临时目录。
- 同一脚本需在手机与 iPad 两次运行均 PASS；脚本按 windowWidth 自适应断言，不写死机型。

### 7.3 设备取证矩阵

每个画像至少：清编译缓存 → reLaunch 目标页 → 等 800ms → 截图两次（首帧可能空白）→ 看 console 无报错。

| 画像 | 页面 | 验收点 |
|---|---|---|
| iPhone 12/13（390） | 绳/书/册 + 灯箱 | 与改前视觉基线一致；顶栏在胶囊下；底栏不压手势条 |
| HUAWEI nova 13（361，近似 Reno） | 绳/册 | 360 宽不横向溢出；3 列宫格；品牌不换行/不压胶囊 |
| Mate 70 Pro（376）/ Pro Max（428，近似 Mate40 Pro 宽窄两端） | 绳/书/册 | 顶栏按钮可点；书页不溢出；背景按钮不压胶囊 |
| iPad Pro 11（834×1210） | 三模式 + 背景面板 + 灯箱 + 我们/足迹 | 6 列；书舞台 ≤860 高且完整；字号 12–18px 档；底栏在安全区；剪贴簿装饰/入场动画正常 |
| iPad Pro 13（1032×1376，近似 OPPO Pad 竖屏） | 三模式 | 与 iPad 11 同规则，无超大 rpx；纸垫/书脊/两列卡片不溢出 |
| Pura X Max 内（940×665，横屏大窗口） | 三模式 | 横屏 7 列；书舞台高度约 560px；顶栏/底栏不越界；漂浮动画不挡操作 |

切机型后必须关闭并重开项目窗口再编译，否则 Skyline 可能灰屏/白屏（已实测）。真机（含 OPPO Reno/Mate 40 Pro/iPad 实机/OPPO Pad）本轮不跑，总结明确写“真机未验证”。

### 7.4 退出标准

- `npm test` 0 fail；原有 51 例保持，5 个 MySQL skip 不增加。
- `npm run smoke` 在手机与 iPad 两次 PASS。
- 上述截图齐备；无控制台报错。
- 无新增第三方依赖、无 bundler/TS、无 store/sync/cache 数据契约改动。
- 顶栏/底栏/固定按钮无遮挡；三模式在平板可完整操作。
- 风格一致：无新色/新角色素材/第三方插画；装饰只出现在平板，手机视觉不回退。
- 动效验收：iPad 模拟器三模式 rAF 采样 ≥55fps（目标 60）；`reduceMotion` 下新增动画全部停止；无布局抖动/闪烁。
- 相册像素：新缩略图长边实测 960；thumb 文件 ≤512KB（复杂图抽样）；手机/平板宫格与晾绳正常显示。
- 未跑项如实列入总结（真机、精确 OPPO Pad 横屏、精确 Mate40 Pro 逻辑宽、旧图回填）。

## 8. 实施顺序与改动面

1. 新增 `tests/layout.test.js`（先红），再新增 `utils/layout.js` 到绿。
2. `app.json` 加 `resizable: true`；`app.wxss` 补平板动效 keyframes/`.reduce-motion` 覆盖与最小公共声明。
3. 四个组件：mode-switcher / bg-switcher / lightbox / sync-banner 接 layout + 平板 wxss。
4. 三模式页面：WXML 根类/变量 + JS 接 layout/onResize + `.tablet` wxss；晾绳改 px 几何、图书改半页宽、相册改 displayCols。
5. 平板视觉增强：晾绳纸层/空态、图书书脊页堆/照片角、相册纸垫/宫格入场、两列我们卡、足迹纸框；全部挂 `.tablet` 与 reduceMotion。
6. 次级页：us / footprint / bind 接 layout + `.tablet` 限宽字号 + 纸层装饰。
7. 缩略图：`utils/fs.js` 960/0.9；`server/src/routes/photos.js` thumb 512KB；DevTools 探针验证输出尺寸。
8. 扩 `tools/ui-smoke.js`；跑单测、手机冒烟、iPad 冒烟、设备截图矩阵、FPS 采样。
9. 更新 `docs/architecture.md` 前端小节、`README.md` 设备支持与验证记录、`AGENTS.md` 响应式与动效约定；文档与代码分开提交。
10. 不 push；提交按文件名 scoped add，commit message 不用反引号。

## 9. 风险与回退

| 风险 | 处理 |
|---|---|
| Skyline 对 `.tablet` 后代选择器/CSS 变量/calc 支持差异 | 先做最小探针页/首轮截图验证；异常则退到“组件属性传 px + 内联 style”方案，不改数据层 |
| 顶栏下移后手机纵向空间变紧 | 手机顶栏行高控制在 44px 内；英雄卡/内容自然下移，页面可滚动；截图核对 360 宽品牌不换行 |
| 背景切换按钮仍可能压住卡片/工具行 | 平板英雄卡限宽后天然避开；手机/相册工具行预留右侧 56–64px；截图后只调 top/预留值，不移动既定右上位置 |
| `resizable` 带来 PC 窗口变化 | 接受；同套分级规则保证不溢出，PC 不在验收范围 |
| DevTools 切机型灰屏/白屏 | 关闭项目窗口→重开→刷新→截图两次；不据此判断代码失败 |
| OPPO/Mate 精确机型不在 DevTools | 用近似机型 + 纯函数用例覆盖宽高；总结如实标注 |
| `wx.getMenuButtonBoundingClientRect` 返回 0 | 回退 `safeTop+44`；不阻塞渲染 |
| 大相册灯箱仍传全部 flatIds | 2026-12-03 A1 已改为只传已加载窗口（初始 60，滚动加载更多）；灯箱全量 decorate/O(N²) 与窗口外索引留待 B4/A3 |
| 装饰过多导致平板掉帧/变花 | 每页漂浮 ≤2 个、只动 transform/opacity、无新增 setData 循环；iPad 模拟器 rAF ≥55fps；不达标先删装饰再谈动画 |
| 新装饰与手机风格不一致 | 只用现有 token/8 背景/自研图标；手机不渲染装饰；逐页截图对照 |
| 960 缩略图增大存储/超服务端上限 | 服务端 thumb 上限同步 512KB；抽样验证文件大小；缓存仍 LRU；旧图不回填 |
| 960 缩略图生成耗时增加 | 仍在上传前 `showLoading` 内执行，一次 ≤9 张；实测记录耗时；超过可回落 800/0.88（需在总结说明） |

回退：若平板重排出现不可控回归，可移除 `.tablet` 覆盖与 `resizable`，保留 layout.js 的安全区与胶囊修正；数据层无改动，回退只涉及 WXML/WXSS/页面 JS 与 app.json。