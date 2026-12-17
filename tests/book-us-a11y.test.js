const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

const bookCss = stripComments(read('pages/book/book.wxss'));
const usCss = stripComments(read('pages/us/us.wxss'));
const bookWxml = read('pages/book/book.wxml');
const usWxml = read('pages/us/us.wxml');
const appCss = read('app.wxss');

function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n|,)\\s*' + escaped + '\\s*(?:,[^\\{]*)?\\{([^}]*)\\}');
  const m = css.match(re);
  assert.ok(m, 'missing rule for ' + selector);
  return m[1];
}

function decl(body, prop) {
  const re = new RegExp('(?:^|[;{])\\s*' + prop + '\\s*:\\s*([^;]+);');
  const m = body.match(re);
  return m ? m[1].trim() : null;
}

function at320(value) {
  const m = /^([\d.]+)(px|rpx)$/.exec(String(value || '').trim());
  if (!m) return null;
  return m[2] === 'px' ? Number(m[1]) : (Number(m[1]) * 320) / 750;
}

function boxPx(css, selector, axis) {
  const body = ruleBody(css, selector);
  const props = axis === 'w' ? ['width', 'min-width'] : ['height', 'min-height'];
  let best = 0;
  for (const prop of props) {
    const value = decl(body, prop);
    if (!value) continue;
    const px = at320(value);
    if (px !== null && px > best) best = px;
  }
  return best;
}

function assertMinBox(css, selector, axis, min) {
  const px = boxPx(css, selector, axis);
  assert.ok(px >= min, selector + ' ' + axis + ' hit target is ' + px.toFixed(1) + 'px at 320 width, need >= ' + min + 'px');
}

const fsTokens = {};
{
  const re = /--(k-fs-[\w-]+)\s*:\s*([^;]+);/g;
  let m;
  while ((m = re.exec(appCss))) fsTokens[m[1]] = m[2].trim();
}

function fontPx(value) {
  let v = String(value || '').trim();
  const vm = v.match(/^var\((--k-fs-[\w-]+)\)$/);
  if (vm) v = fsTokens[vm[1].replace(/^--/, '')];
  const m = /^([\d.]+)(px|rpx)$/.exec(String(v || '').trim());
  if (!m) return null;
  return m[2] === 'px' ? Number(m[1]) : Number(m[1]) / 2;
}

function assertFontAtLeast(css, selector, minPx) {
  const value = decl(ruleBody(css, selector), 'font-size');
  const px = fontPx(value);
  assert.ok(px !== null, selector + ' must declare a resolvable font-size, got ' + value);
  assert.ok(px >= minPx, selector + ' font-size is ' + px + 'px, need >= ' + minPx + 'px');
}

function tags(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('<', i);
    if (start < 0) break;
    let j = start + 1;
    let quote = '';
    while (j < text.length) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
      j++;
    }
    out.push(text.slice(start, j + 1));
    i = j + 1;
  }
  return out;
}

const bookTags = tags(bookWxml);
const usTags = tags(usWxml);

function hasClass(tag, cls) {
  const m = tag.match(/class="([^"]*)"/);
  if (!m) return false;
  return m[1].split(/\s+/).indexOf(cls) >= 0;
}

test('book touch targets reach 44px at 320 width', () => {
  assertMinBox(bookCss, '.book-title-wrap', 'h', 44);
  assertMinBox(bookCss, '.journal-caption-input', 'h', 44);
  assertMinBox(bookCss, '.journal-date', 'h', 44);
  assertMinBox(bookCss, '.journal-place', 'h', 44);
  assertMinBox(bookCss, '.tag-input', 'h', 44);
  assertMinBox(bookCss, '.journal-tags .tag', 'h', 44);
  assertMinBox(bookCss, '.journal-input', 'h', 44);
  assertMinBox(bookCss, '.journal-send', 'h', 44);
  assertMinBox(bookCss, '.journal-send', 'w', 44);
  assertMinBox(bookCss, '.j-action', 'h', 44);
  assertMinBox(bookCss, '.j-action', 'w', 44);
  assertMinBox(bookCss, '.j-danger', 'w', 44);
  assertMinBox(bookCss, '.j-del-hit', 'h', 44);
  assertMinBox(bookCss, '.j-del-hit', 'w', 44);
  assertMinBox(bookCss, '.note-sheet-close', 'h', 44);
  assertMinBox(bookCss, '.note-sheet-close', 'w', 44);
  assertMinBox(bookCss, '.btn-primary', 'h', 44);
  assertMinBox(bookCss, '.btn-primary', 'w', 44);
});

test('us touch targets reach 44px at 320 width', () => {
  assertMinBox(usCss, '.us-back', 'h', 44);
  assertMinBox(usCss, '.us-back', 'w', 44);
  assertMinBox(usCss, '.us-avatar-btn', 'h', 44);
  assertMinBox(usCss, '.us-avatar-btn', 'w', 44);
  assertMinBox(usCss, '.us-name', 'h', 44);
  assertMinBox(usCss, '.us-together-edit', 'h', 44);
  assertMinBox(usCss, '.us-del', 'h', 44);
  assertMinBox(usCss, '.us-del', 'w', 44);
  assertMinBox(usCss, '.us-mini', 'h', 44);
  assertMinBox(usCss, '.us-mini', 'w', 44);
  assertMinBox(usCss, '.us-add', 'h', 44);
  assertMinBox(usCss, '.us-input', 'h', 44);
  assertMinBox(usCss, '.us-picker', 'h', 44);
  assertMinBox(usCss, '.us-toggle', 'h', 44);
  assertMinBox(usCss, '.us-advanced-toggle', 'h', 44);
  assertMinBox(usCss, '.us-danger', 'h', 44);
  assertMinBox(usCss, '.us-slider-wrap', 'h', 44);
  assertMinBox(usCss, '.us-pickcell', 'h', 44);
  assertMinBox(usCss, '.us-pickcell', 'w', 44);
  assertMinBox(usCss, '.tablet .us-together-edit', 'h', 44);
  assertMinBox(usCss, '.tablet .us-del', 'h', 44);
  assertMinBox(usCss, '.tablet .us-mini', 'h', 44);
  assertMinBox(usCss, '.tablet .us-toggle', 'h', 44);
});

test('book empty state stays compact and readable on short screens', () => {
  const base = ruleBody(bookCss, '.book-empty');
  assert.match(decl(base, 'background'), /var\(--k-surface\)/, 'empty card must use the surface token');
  assertMinBox(bookCss, '.btn-primary', 'h', 44);
  const compact = ruleBody(bookCss, '.page.short .book-empty');
  assert.match(compact, /padding:\s*16rpx\s+24rpx/, 'short viewports shrink the empty card padding');
  assert.match(compact, /gap:\s*8rpx/, 'short viewports shrink the empty card gap');
  const bow = ruleBody(bookCss, '.page.short .book-empty-bow');
  assert.match(bow, /width:\s*56rpx/, 'short viewports shrink the empty bow');
  assert.match(bow, /height:\s*56rpx/);
  assertFontAtLeast(bookCss, '.book-empty-title', 12);
  assertFontAtLeast(bookCss, '.book-empty-copy', 12);
  assertFontAtLeast(bookCss, '.page.short .book-empty-title', 12);
  assertFontAtLeast(bookCss, '.page.short .book-empty-copy', 12);
  assertFontAtLeast(bookCss, '.tablet .book-empty-title', 12);
  assertFontAtLeast(bookCss, '.tablet .book-empty-copy', 12);
  const emptyTag = bookTags.find((tag) => hasClass(tag, 'book-empty'));
  assert.ok(emptyTag, 'book-empty block must exist');
  const cta = bookTags.filter((tag) => hasClass(tag, 'btn-primary') && /bindtap="addPhoto"/.test(tag));
  assert.ok(cta.length >= 2, 'empty state and footer both expose the add-photo CTA');
  cta.forEach((tag) => {
    assert.match(tag, /aria-label="加照片进这一夹"/);
    assert.match(tag, /\bk-tap\b/);
    assert.match(tag, /hover-class="k-press"/);
  });
});

test('Chinese captions, tags and comments meet 12px on phone and tablet', () => {
  for (const sel of ['.cover-hint', '.tag-text', '.tag-input', '.j-comment-del', '.preview-meta', '.follow-meta', '.journal-date', '.journal-place', '.journal-input', '.journal-send-text', '.book-pageind']) {
    assertFontAtLeast(bookCss, sel, 12);
  }
  assertFontAtLeast(bookCss, '.page.short .cover-frame.has-photo .cover-range', 12);
  assertFontAtLeast(bookCss, '.page.short .cover-frame.has-photo .cover-count', 12);
  for (const sel of ['.tablet .cover-hint', '.tablet .tag-text', '.tablet .tag-input', '.tablet .j-comment-del', '.tablet .leaf-date', '.tablet .preview-meta', '.tablet .follow-meta', '.tablet .journal-input', '.tablet .journal-send-text', '.tablet .book-pageind']) {
    assertFontAtLeast(bookCss, sel, 12);
  }
  assertFontAtLeast(usCss, '.us-hint', 12);
  assertFontAtLeast(usCss, '.tablet .us-hint', 12);
  assertFontAtLeast(usCss, '.us-card-sub', 12);
  assertFontAtLeast(usCss, '.us-row-sub', 12);
  assertFontAtLeast(usCss, '.us-toggle-val', 12);
  assertFontAtLeast(usCss, '.tablet .us-card-sub', 12);
  assertFontAtLeast(usCss, '.tablet .us-row-sub', 12);
  assertFontAtLeast(usCss, '.tablet .us-toggle-val', 12);
});

test('us title and book header badges keep a stable glass backing over any background', () => {
  const pill = ruleBody(usCss, '.us-title-pill');
  assert.match(decl(pill, 'background'), /var\(--k-glass-2\)/, 'us title pill needs glass backing');
  assert.match(decl(pill, 'border-radius'), /999rpx/, 'us title pill stays a pill');
  assert.match(decl(pill, 'box-shadow'), /var\(--k-sh-1\)/, 'us title pill uses the shared glass shadow');
  assert.match(decl(ruleBody(usCss, '.us-title'), 'color'), /var\(--k-ink\)/);
  assert.match(usWxml, /<view class="us-title-pill"><text class="us-title">我们<\/text><\/view>/, 'us title must be wrapped by its glass pill');
  const pageind = ruleBody(bookCss, '.book-pageind');
  assert.match(decl(pageind, 'background'), /var\(--k-glass-2\)/, 'book page indicator needs glass backing');
  assert.match(decl(pageind, 'color'), /var\(--k-ink\)/);
  assert.match(decl(ruleBody(bookCss, '.book-title-wrap'), 'background'), /var\(--k-glass-2\)/);
});

test('us scroll and header keep safe-area insets on phone and tablet', () => {
  const pad = ruleBody(usCss, '.us-bottompad');
  assert.match(decl(pad, 'height'), /calc\(80rpx \+ var\(--sab, 0px\)\)/, 'us bottom spacer must clear the gesture area');
  assert.match(decl(ruleBody(usCss, '.us-head'), 'padding'), /var\(--hdr/, 'us header must keep the capsule-safe top inset');
  assert.match(ruleBody(usCss, '.tablet .us-head'), /max-width:\s*860px/, 'tablet header stays centered in the safe column');
  assert.match(ruleBody(usCss, '.tablet .us-scroll'), /max-width:\s*860px/);
  assert.match(ruleBody(usCss, '.tablet .us-grid'), /margin-top:\s*20px/, 'tablet grid keeps breathing room under the profile card');
  assert.match(decl(ruleBody(usCss, '.tablet .us-title'), 'font-size'), /20px/);
});

test('book and us interactive controls expose aria-labels and press feedback', () => {
  const dateChip = bookTags.find((tag) => hasClass(tag, 'journal-date'));
  assert.ok(dateChip, 'journal-date chip must exist');
  assert.match(dateChip, /aria-label="修改这一页的日期"/);
  assert.match(dateChip, /aria-role="button"/);
  assert.match(dateChip, /\bk-tap\b/);
  assert.match(dateChip, /hover-class="k-press-fade"/);
  const sends = bookTags.filter((tag) => hasClass(tag, 'journal-send'));
  assert.equal(sends.length, 2, 'leaf page and note sheet each have a send button');
  sends.forEach((tag) => {
    assert.match(tag, /aria-label="发送评论"/);
    assert.match(tag, /aria-role="button"/);
  });
  const delHits = bookTags.filter((tag) => hasClass(tag, 'j-del-hit'));
  assert.equal(delHits.length, 2, 'comment delete targets exist on the leaf and in the note sheet');
  delHits.forEach((tag) => {
    assert.match(tag, /aria-label="删除评论"/);
    assert.match(tag, /aria-role="button"/);
    assert.match(tag, /\bk-tap\b/);
  });
  const tagChips = bookTags.filter((tag) => hasClass(tag, 'tag') && /\bk-tap\b/.test(tag));
  assert.ok(tagChips.length >= 1, 'removable tag chips must exist');
  tagChips.forEach((tag) => assert.match(tag, /aria-label="删除标签 \{\{tag\}\}"/));
  const titleWrap = bookTags.find((tag) => hasClass(tag, 'book-title-wrap'));
  assert.match(titleWrap, /aria-label="重命名相册"/);
  assert.match(bookWxml, /<input class="journal-caption journal-caption-input"[^>]*aria-label="这一页的标题"/);
  assert.match(bookWxml, /<input class="tag-input"[^>]*aria-label="添加标签"/);
  assert.match(bookWxml, /<input class="journal-place"[^>]*aria-label="地点"/);
  const commentInputs = bookTags.filter((tag) => hasClass(tag, 'journal-input'));
  assert.equal(commentInputs.length, 2);
  commentInputs.forEach((tag) => assert.match(tag, /aria-label="写评论"/));

  const picker = usTags.find((tag) => hasClass(tag, 'us-picker'));
  assert.ok(picker, 'anniversary date picker must exist');
  assert.match(picker, /aria-label="选择纪念日日期"/);
  assert.match(picker, /aria-role="button"/);
  assert.match(picker, /\bk-tap\b/);
  assert.match(picker, /hover-class="k-press-fade"/);
  const pickCells = usTags.filter((tag) => hasClass(tag, 'us-pickcell'));
  assert.ok(pickCells.length >= 1);
  pickCells.forEach((tag) => {
    assert.match(tag, /aria-label="选择这张照片"/);
    assert.match(tag, /\bk-tap\b/);
  });
  const dels = usTags.filter((tag) => hasClass(tag, 'us-del'));
  assert.ok(dels.length >= 2);
  dels.forEach((tag) => assert.match(tag, /aria-label="删除/));
  const adds = usTags.filter((tag) => hasClass(tag, 'us-add'));
  assert.ok(adds.length >= 4, 'add/save/checkin actions must exist');
  adds.forEach((tag) => {
    assert.match(tag, /aria-label="[^"]+"/, 'us add action needs an aria-label');
    assert.match(tag, /\bk-tap\b/);
  });
  for (const handler of ['showHelp', 'showPrivacy', 'showAbout', 'showFeedback']) {
    const row = usTags.find((tag) => tag.includes('bindtap="' + handler + '"'));
    assert.ok(row, handler + ' row must exist');
    assert.match(row, /aria-label="[^"]+"/, handler + ' row needs an aria-label');
  }
  const sliderHost = usTags.find((tag) => hasClass(tag, 'us-slider-wrap'));
  assert.ok(sliderHost, 'slider must sit inside a 44px touch host');
  assert.match(usWxml, /<view class="us-slider-wrap">\s*<slider/);
});

test('every pressable tag in book and us keeps the kit hover contract', () => {
  for (const [file, list] of [['pages/book/book.wxml', bookTags], ['pages/us/us.wxml', usTags]]) {
    const tappables = list.filter((tag) => /\bk-tap\b/.test(tag));
    assert.ok(tappables.length > 0, file + ' must contain pressable controls');
    for (const tag of tappables) {
      assert.match(tag, /hover-class="(k-press|k-press-sm|k-press-fade)"/, file + ' k-tap needs a single kit hover-class: ' + tag.slice(0, 120));
      assert.match(tag, /hover-start-time="0"/, file + ' k-tap needs hover-start-time=0: ' + tag.slice(0, 120));
      assert.match(tag, /hover-stay-time="120"/, file + ' k-tap needs hover-stay-time=120: ' + tag.slice(0, 120));
    }
  }
});

test('book and us wxss avoid unsupported Skyline constructs', () => {
  for (const [file, css] of [['pages/book/book.wxss', bookCss], ['pages/us/us.wxss', usCss]]) {
    assert.doesNotMatch(css, /@media\s*\(/, file + ' must not use width media queries');
    assert.doesNotMatch(css, /:active\b/, file + ' must not use :active');
    assert.doesNotMatch(css, /will-change\s*:/, file + ' must not use will-change');
    assert.doesNotMatch(css, /backdrop-filter\s*:/, file + ' must not use backdrop-filter');
  }
});
