const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');

function block(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\}|\\n)\\s*' + escaped + '\\s*\\{([^}]*)\\}');
  const hit = css.match(re);
  assert.ok(hit, 'missing css block ' + selector);
  return hit[1];
}

function pxValue(blockText, prop) {
  const re = new RegExp('(?:^|[;\\s{])' + prop + '\\s*:\\s*([\\d.]+)px');
  const hit = blockText.match(re);
  return hit ? Number(hit[1]) : 0;
}

function assertHeight(css, file, selector) {
  const text = block(css, selector);
  const h = Math.max(pxValue(text, 'min-height'), pxValue(text, 'height'));
  assert.ok(h >= 44, file + ' ' + selector + ' needs a >=44px tap height, got ' + h);
}

function assertSize(css, file, selector) {
  const text = block(css, selector);
  const w = Math.max(pxValue(text, 'min-width'), pxValue(text, 'width'));
  const h = Math.max(pxValue(text, 'min-height'), pxValue(text, 'height'));
  assert.ok(w >= 44, file + ' ' + selector + ' needs a >=44px tap width, got ' + w);
  assert.ok(h >= 44, file + ' ' + selector + ' needs a >=44px tap height, got ' + h);
}

function assertSab(css, file, selector) {
  const text = block(css, selector);
  assert.match(text, /var\(--sab/, file + ' ' + selector + ' must use the shared --sab safe-area variable');
}

const files = {
  bg: 'components/bg-switcher/bg-switcher.wxss',
  bgWxml: 'components/bg-switcher/bg-switcher.wxml',
  bgJs: 'components/bg-switcher/bg-switcher.js',
  upload: 'components/upload-sheet/upload-sheet.wxss',
  uploadWxml: 'components/upload-sheet/upload-sheet.wxml',
  bind: 'pages/bind/bind.wxss',
  bindWxml: 'pages/bind/bind.wxml',
  gallery: 'pages/gallery/gallery.wxss',
  galleryWxml: 'pages/gallery/gallery.wxml',
  rope: 'pages/rope/rope.wxss',
  ropeWxml: 'pages/rope/rope.wxml',
  footprint: 'pages/footprint/footprint.wxss',
  footprintWxml: 'pages/footprint/footprint.wxml'
};

test('bg-switcher keeps header/hint fixed and scrolls every background inside a bounded sheet', () => {
  const css = read(files.bg);
  const wxml = read(files.bgWxml);
  const js = read(files.bgJs);
  const sheet = block(css, '.bg-sheet');
  assert.match(sheet, /max-height\s*:/, '.bg-sheet must cap its height');
  assert.match(sheet, /var\(--sab/, '.bg-sheet max-height must leave room for the bottom safe area');
  assert.match(sheet, /display\s*:\s*flex/, '.bg-sheet must lay out header / scroll / hint as a column');
  assert.match(sheet, /flex-direction\s*:\s*column/);
  const scroll = block(css, '.bg-scroll');
  assert.match(scroll, /flex\s*:\s*1/, 'scroll area must take the remaining sheet height');
  assert.match(scroll, /min-height\s*:\s*0/, 'scroll area must be allowed to shrink below its content');
  assert.match(block(css, '.bg-grid'), /flex-wrap\s*:\s*wrap/, 'grid keeps its flex-wrap layout inside the scroll-view');

  assert.match(wxml, /class="bg-sheet[^"]*"[^>]*style="[^"]*max-height:\{\{sheetMaxH\}\}px/, 'sheet must apply the computed max-height');
  const scrollStart = wxml.indexOf('<scroll-view');
  assert.ok(scrollStart >= 0, 'bg-grid must be wrapped in a scroll-view');
  assert.match(wxml.slice(scrollStart, wxml.indexOf('>', scrollStart) + 1), /class="bg-scroll"[^>]*scroll-y/);
  const gridStart = wxml.indexOf('class="bg-grid"', scrollStart);
  const scrollEnd = wxml.indexOf('</scroll-view>', gridStart);
  assert.ok(gridStart > scrollStart && scrollEnd > gridStart, 'bg-grid must render inside the scroll-view');
  assert.ok(wxml.indexOf('class="bg-head"') < scrollStart, 'header must stay outside/above the scroll area');
  assert.ok(wxml.indexOf('class="bg-hint"') > scrollEnd, 'hint must stay outside/below the scroll area');

  assert.match(js, /sheetMaxH\s*=\s*Math\.max\(\s*\d+\s*,\s*Math\.floor\(m\.height\s*-\s*sheetTop\s*-\s*m\.safeBottom/, 'sheetMaxH must subtract sheetTop and the bottom safe area from the window height');
});

test('bg-switcher keeps inline dock mode intact', () => {
  const css = read(files.bg);
  const inline = block(css, '.bg-btn.inline');
  assert.match(inline, /position\s*:\s*relative/);
  assert.doesNotMatch(inline, /top\s*:\s*calc\(/);
});

test('upload-sheet tap targets reach 44px and failed reasons can wrap', () => {
  const css = read(files.upload);
  assertSize(css, files.upload, '.us-remove');
  assertSize(css, files.upload, '.us-retry');
  assertSize(css, files.upload, '.us-clear');
  assertSize(css, files.upload, '.us-close');
  assertHeight(css, files.upload, '.us-row');
  assertHeight(css, files.upload, '.us-btn');
  assertHeight(css, files.upload, '.us-pick');
  assertHeight(css, files.upload, '.us-input');

  const err = block(css, '.us-err');
  assert.doesNotMatch(err, /white-space\s*:\s*nowrap/, 'long errors must not be clipped to one line');
  assert.doesNotMatch(err, /text-overflow\s*:\s*ellipsis/, 'failed reason must not be ellipsized');
  assert.match(err, /white-space\s*:\s*normal/);

  const wxml = read(files.uploadWxml);
  const picker = wxml.match(/<view class="us-pick[^"]*"[^>]*>/);
  assert.ok(picker, 'date picker trigger must exist');
  assert.match(picker[0], /\bk-tap\b/);
  assert.match(picker[0], /hover-class="k-press-sm"/);
  assert.match(picker[0], /hover-start-time="0"/);
  assert.match(picker[0], /aria-label="/);
});

test('gallery tap targets reach 44px including bulk buttons, menu panel and load more', () => {
  const css = read(files.gallery);
  assertSize(css, files.gallery, '.g-bulkbtn');
  assertHeight(css, files.gallery, '.g-empty-cta');
  assertSize(css, files.gallery, '.g-seg');
  assertSize(css, files.gallery, '.g-iconbtn');
  assertSize(css, files.gallery, '.g-colbtn');
  assertHeight(css, files.gallery, '.g-more');
  assertSize(css, files.gallery, '.g-panel-close');
  assertHeight(css, files.gallery, '.g-panel-item');
  assertSize(css, files.gallery, '.g-iconbtn');
});

test('rope tap targets reach 44px for empty CTAs, picker confirm, picker items and upload chip', () => {
  const css = read(files.rope);
  assertHeight(css, files.rope, '.btn-primary');
  assertHeight(css, files.rope, '.btn-ghost');
  assertHeight(css, files.rope, '.picker-confirm');
  assertHeight(css, files.rope, '.picker-item');
  assertHeight(css, files.rope, '.upload-chip');
  assertHeight(css, files.rope, '.fab-secondary');
  assertSize(css, files.rope, '.topchip');
  assertSize(css, files.rope, '.soundbtn');
});

test('bind buttons and inputs stay 44px even at 320px width', () => {
  const css = read(files.bind);
  assertHeight(css, files.bind, '.bind-btn');
  assertHeight(css, files.bind, '.bind-input');
  assertHeight(css, files.bind, '.bind-share-btn');
  assert.doesNotMatch(block(css, '.bind-btn'), /min-height\s*:\s*88rpx/, 'rpx-only min-height drops below 44px on 320 wide screens');
  const wxml = read(files.bindWxml);
  const btn = wxml.match(/<button[^>]*open-type="share"[^>]*>/);
  assert.ok(btn, 'share button must exist');
  assert.match(btn[0], /class="[^"]*\bbind-btn\b[^"]*"/, 'share button must inherit the 44px bind-btn style');
});

test('footprint keeps the coming-soon card readable with safe-area clearance', () => {
  const css = read(files.footprint);
  assertSize(css, files.footprint, '.fp-back');
  assertHeight(css, files.footprint, '.fp-soon-badge');
  const title = block(css, '.fp-title');
  assert.match(title, /background\s*:/, 'title over the page background needs a stable backing');
  assert.match(title, /border-radius\s*:\s*999rpx/);
});

test('sheets, panels and page bottoms consume the shared --sab safe-area variable', () => {
  assertSab(read(files.upload), files.upload, '.us-sheet');
  assertSab(read(files.gallery), files.gallery, '.g-panel');
  assertSab(read(files.gallery), files.gallery, '.tablet .g-panel');
  assertSab(read(files.rope), files.rope, '.picker-sheet');
  assertSab(read(files.rope), files.rope, '.tablet .picker-sheet');
  assertSab(read(files.rope), files.rope, '.page');
  assertSab(read(files.rope), files.rope, '.page.tablet');
  assertSab(read(files.bind), files.bind, '.page');
  assertSab(read(files.bind), files.bind, '.page.tablet');
  assertSab(read(files.footprint), files.footprint, '.fp-soon');
  assertSab(read(files.footprint), files.footprint, '.tablet .fp-soon');
  assertSab(read(files.footprint), files.footprint, '.fp-list');
  const upload = block(read(files.upload), '.us-sheet');
  assert.match(upload, /var\(--sab,\s*env\(safe-area-inset-bottom\)\)/, 'upload sheet bottom padding needs an env() fallback when --sab is absent');
});

test('chinese copy no longer renders at 22rpx/11px outside GIF badge exceptions', () => {
  const owned = [files.bg, files.upload, files.bind, files.gallery, files.rope, files.footprint];
  const allow = new Set(['.g-giftext', '.tablet .g-giftext']);
  for (const file of owned) {
    const css = strip(read(file));
    assert.doesNotMatch(css, /font-size\s*:\s*22rpx/, file + ' still hardcodes 22rpx text');
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let hit = re.exec(css);
    while (hit) {
      const selector = hit[1].trim().replace(/\s+/g, ' ');
      const body = hit[2];
      if (/var\(--k-fs-xs\)/.test(body) || /font-size\s*:\s*11px/.test(body)) {
        assert.ok(allow.has(selector), file + ' keeps 22rpx/11px for ' + selector);
        assert.match(selector, /g-giftext/);
      }
      hit = re.exec(css);
    }
  }
});

test('gallery header fits 320px and tools drop the unjustified right padding', () => {
  const css = read(files.gallery);
  assert.doesNotMatch(css, /\+\s*56px/, '.g-tools must not reserve 56px on the right');
  assert.doesNotMatch(css, /\+\s*72px/, '.tablet .g-tools must not reserve 72px on the right');
  const tools = block(css, '.g-tools');
  assert.doesNotMatch(tools, /56px|72px/);
  const tabletTools = block(css, '.tablet .g-tools');
  assert.doesNotMatch(tabletTools, /padding-right\s*:|72px/);

  const head = block(css, '.g-head');
  assert.match(head, /flex-wrap\s*:\s*wrap/, 'gallery header may wrap instead of overflowing on 320px');
  const headGap = pxValue(head, 'gap');
  const segments = block(css, '.g-segments');
  const headbtns = block(css, '.g-headbtns');
  const segGap = pxValue(segments, 'gap');
  const segPad = pxValue(segments, 'padding');
  const btnGap = pxValue(headbtns, 'gap');
  const segMin = Math.max(pxValue(block(css, '.g-seg'), 'min-width'), pxValue(block(css, '.g-seg'), 'width'));
  const iconMin = Math.max(pxValue(block(css, '.g-iconbtn'), 'min-width'), pxValue(block(css, '.g-iconbtn'), 'width'));
  const bgBtn = block(read(files.bg), '.bg-btn.inline');
  const bgMin = Math.max(pxValue(bgBtn, 'min-width'), pxValue(bgBtn, 'width'));
  assert.ok(segMin >= 44 && iconMin >= 44 && bgMin >= 44, 'header buttons must keep 44px targets');
  const minimal = 3 * segMin + 2 * segGap + 2 * segPad + bgMin + 2 * iconMin + 2 * btnGap + headGap + 2 * 12;
  assert.ok(minimal <= 320, 'gallery header minimum width ' + minimal + 'px exceeds 320px');
});

test('gallery exposes aria labels for segments, selection, bulk actions and the more panel', () => {
  const wxml = read(files.galleryWxml);
  const segs = wxml.match(/<view class="g-seg k-tap[^"]*"[^>]*>/g) || [];
  assert.equal(segs.length, 3, 'expected three segment buttons');
  for (const tag of segs) assert.match(tag, /aria-label="[^"]+"/, 'segment needs aria-label: ' + tag.slice(0, 60));
  const icons = wxml.match(/<view class="g-iconbtn[^"]*"[^>]*>/g) || [];
  assert.equal(icons.length, 2, 'expected select and more icon buttons');
  for (const tag of icons) assert.match(tag, /aria-label="[^"]+"/, 'header icon button needs aria-label');
  const bulk = wxml.match(/<view\b[^>]*class="g-bulkbtn[^"]*"[^>]*>/g) || [];
  assert.equal(bulk.length, 4, 'expected four bulk buttons');
  for (const tag of bulk) assert.match(tag, /aria-label="[^"]+"/, 'bulk action needs aria-label');
  const panelStart = wxml.indexOf('class="g-panel"');
  const panelEnd = wxml.indexOf('<lightbox', panelStart);
  const panel = wxml.slice(panelStart, panelEnd);
  assert.match(panel, /aria-role="dialog"/);
  assert.match(panel, /aria-label="更多操作"/);
  const panelButtons = panel.match(/<view class="(?:g-panel-close|g-panel-item)(?=[\s"])[^"]*"[^>]*>/g) || [];
  assert.ok(panelButtons.length >= 6, 'expected close button and panel items');
  for (const tag of panelButtons) assert.match(tag, /aria-label="[^"]+"/, 'panel control needs aria-label');
});

test('rope exposes aria labels for empty CTAs and picker items', () => {
  const wxml = read(files.ropeWxml);
  const start = wxml.indexOf('class="empty-card"');
  const end = wxml.indexOf('class="trashzone', start);
  const card = wxml.slice(start, end);
  for (const action of ['upload', 'seed', 'openPicker']) {
    const tag = card.match(new RegExp('<view[^>]*bindtap="' + action + '"[^>]*>'));
    assert.ok(tag, 'empty CTA ' + action + ' must exist');
    assert.match(tag[0], /aria-label="[^"]+"/, 'empty CTA ' + action + ' needs aria-label');
  }
  const pickerStart = wxml.indexOf('wx:for="{{pickerList}}"');
  assert.ok(pickerStart > 0, 'picker items must exist');
  const pickerTag = wxml.slice(pickerStart, wxml.indexOf('<image class="picker-thumb"', pickerStart));
  assert.match(pickerTag, /aria-role="button"/);
  assert.match(pickerTag, /aria-label="\{\{[^"]*选择这张照片[^"]*\}\}"/);
});

test('readability backings and input labels stay on bind, rope and footprint', () => {
  const bindWxml = read(files.bindWxml);
  const inputs = bindWxml.match(/<input\b[^>]*>/g) || [];
  assert.ok(inputs.length >= 3, 'bind inputs must exist');
  for (const tag of inputs) assert.match(tag, /aria-label="[^"]+"/, 'bind input needs aria-label');
  const bindCss = read(files.bind);
  assert.match(block(bindCss, '.bind-card'), /background\s*:/, 'bind card keeps its glass backing over the background');

  const ropeCss = read(files.rope);
  const pill = block(ropeCss, '.lastyear-title');
  const alpha = pill.match(/background\s*:\s*rgba\(255,\s*253,\s*251,\s*([\d.]+)\)/);
  assert.ok(alpha && Number(alpha[1]) >= 0.9, 'rope memory title pill needs a stable >=0.9 backing');

  const galleryCss = read(files.gallery);
  const emptyCopy = block(galleryCss, '.g-empty-copy');
  assert.match(emptyCopy, /background\s*:\s*rgba\(255,\s*253,\s*251,\s*0\.9/, 'gallery empty copy needs a stable backing');
});
