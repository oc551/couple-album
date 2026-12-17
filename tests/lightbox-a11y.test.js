const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const wxml = read('components/lightbox/lightbox.wxml');
const wxss = read('components/lightbox/lightbox.wxss');

function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n)' + escaped + '\\s*\\{([^}]*)\\}', 'g');
  const bodies = [];
  let match = re.exec(wxss);
  while (match) {
    const clean = match[1].replace(/\/\*[\s\S]*?\*\//g, '');
    if (/[\w-]+\s*:/.test(clean)) bodies.push(match[1]);
    match = re.exec(wxss);
  }
  assert.ok(bodies.length > 0, 'missing wxss rule ' + selector);
  return bodies[0];
}

test('meta drawer is scrollable with the save button fixed outside the scroll area', () => {
  const metaView = wxml.slice(wxml.indexOf('wx:if="{{showMeta}}"'));
  assert.match(metaView, /<scroll-view class="lb-meta-scroll" scroll-y>/, 'meta fields must live in an internal scroll-view');
  const scrollEnd = metaView.indexOf('</scroll-view>');
  const saveIndex = metaView.indexOf('bindtap="saveMeta"');
  assert.ok(scrollEnd > 0 && saveIndex > scrollEnd, 'save button must stay outside the scroll-view');
  assert.match(metaView.slice(scrollEnd), /class="lb-drawer-foot"/, 'fixed footer must wrap the save button');
  const body = ruleBody('.lb-meta-scroll');
  assert.match(body, /flex:\s*1/);
  assert.match(body, /min-height:\s*0/);
  assert.match(ruleBody('.lb-drawer-meta'), /max-height:/);
});

test('comments drawer keeps its input row outside the scrolling comment list', () => {
  const start = wxml.indexOf('wx:if="{{showComments}}"');
  const end = wxml.indexOf('wx:if="{{showMeta}}"');
  const commentsView = wxml.slice(start, end);
  const scrollEnd = commentsView.indexOf('</scroll-view>');
  const sendIndex = commentsView.indexOf('bindtap="sendComment"');
  assert.ok(scrollEnd > 0 && sendIndex > scrollEnd, 'send row must stay outside the comment scroll-view');
  assert.match(ruleBody('.lb-comments'), /min-height:\s*0/);
});

test('lightbox touch targets are at least 44px tall', () => {
  for (const selector of ['.lb-send', '.lb-savebtn', '.lb-picker', '.lb-tag', '.lb-input', '.lb-comment-del', '.lb-action', '.lb-topbtn']) {
    assert.ok(
      /(?:min-)?height:\s*44px/.test(ruleBody(selector)),
      selector + ' must declare a 44px hit size'
    );
  }
  const del = ruleBody('.lb-comment-del');
  assert.match(del, /min-width:\s*44px/, 'delete-comment hit area must stay 44px wide on narrow phones');
  assert.match(ruleBody('.lb-tag-input'), /height:\s*44px/);
  assert.match(ruleBody('.lb-picker'), /display:\s*flex/);
});

test('caption meta gets a readable scrim and no Chinese text stays at 22rpx', () => {
  const meta = ruleBody('.lb-caption-meta');
  assert.match(meta, /background:\s*rgba\(/, 'caption meta needs a dark backing for readability');
  assert.match(meta, /color:\s*var\(--k-surface\)/);
  assert.ok(!/22rpx/.test(wxss), 'lightbox styles must not use 22rpx text');
  assert.ok(!/--k-fs-xs/.test(wxss), 'lightbox styles must not use the 22rpx token');
  assert.ok(!/font-size:\s*11px/.test(wxss), 'tablet secondary text must stay >=12px');
  assert.match(ruleBody('.lb-caption-meta'), /font-size:\s*var\(--k-fs-sm\)/);
});

test('favorite and like expose visible text so the two heart icons are unambiguous', () => {
  assert.ok(wxml.includes("'已收藏' : '收藏'"), 'favorite button must show a visible label');
  assert.ok(wxml.includes("'已喜欢' : '喜欢'"), 'like button must show a visible label');
  assert.match(wxml, /class="lb-topbtn lb-topbtn-fav k-tap"/);
  assert.match(wxml, /class="lb-action-label"/);
});

test('comment delete control renders only for the current user and key actions carry aria labels', () => {
  const delTag = wxml.match(/<view[^>]*bindtap="delComment"[^>]*>/);
  assert.ok(delTag, 'delete comment button must exist');
  assert.match(delTag[0], /wx:if="\{\{item\.mine\}\}"/, 'delete button must be gated by comment.mine');
  assert.match(delTag[0], /aria-label="删除评论"/);
  for (const label of [
    'aria-label="关闭照片"',
    'aria-label="关闭评论"',
    'aria-label="关闭标注"',
    'aria-label="发送评论"',
    'aria-label="保存标注"',
    'aria-label="选择拍摄日期"',
    'aria-label="在地图上选择拍摄位置"',
    'aria-label="添加标签"',
    'aria-label="移除标签 {{item}}"',
    'aria-label="删除评论"',
    'aria-label="写评论"',
    'aria-label="照片文字"',
    'aria-label="拍摄地点"',
    'aria-label="关闭抽屉"'
  ]) {
    assert.ok(wxml.includes(label), 'missing ' + label);
  }
});

test('drawer mask closes the drawer through the draft-protected handler', () => {
  assert.match(wxml, /<view[^>]*wx:if="\{\{showComments \|\| showMeta\}\}"[^>]*bindtap="closeDrawer"/);
  assert.match(ruleBody('.lb-mask'), /z-index:\s*2/);
  assert.match(ruleBody('.lb-drawer'), /z-index:\s*3/);
});
