const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DEPTH } = require('../utils/book-stack.js');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'pages/book/book.wxss'), 'utf8');

function bodyOf(selector) {
  const pattern = new RegExp('(?:^|\\n)' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}');
  const m = css.match(pattern);
  return m ? m[1] : null;
}

function zIndexOf(selector) {
  const body = bodyOf(selector);
  if (!body) return null;
  const m = body.match(/z-index:\s*(-?\d+)/);
  return m ? Number(m[1]) : null;
}

// 回归守卫：翻页揭示时下层窗口会提到当前页之上，若近卡的 z-index 不大于远卡，
// 远卡（常常是最后一页）会盖住目标页——表现为翻页过程中镜像闪到最后一页。
// 深度由 utils/book-stack.js 的 DEPTH 决定，wxss 必须为每个会渲染的深度都给出层级，
// 否则调大 DEPTH 时新深度没有 z-index，压序 bug 悄悄复现。
test('every under-card depth renders with a strictly decreasing z-index', () => {
  assert.ok(DEPTH >= 1, 'DEPTH must render at least one under card');
  const depths = [];
  for (let d = 1; d <= DEPTH; d++) {
    const z = zIndexOf('.stack-depth-' + d);
    assert.ok(z !== null, '.stack-depth-' + d + ' must declare its own z-index (DEPTH=' + DEPTH + ')');
    depths.push(z);
  }
  for (let i = 1; i < depths.length; i++) {
    assert.ok(depths[i - 1] > depths[i], 'depth-' + i + ' must paint above depth-' + (i + 1) + ', got ' + depths[i - 1] + ' vs ' + depths[i]);
  }
});

test('revealing under-layer sits above the idle top card, idle layer sits below it', () => {
  const top = zIndexOf('.stack-top');
  const idle = zIndexOf('.stack-under');
  const reveal = zIndexOf('.stack-under.is-revealing');
  assert.ok(top !== null && idle !== null && reveal !== null, 'stack z-index trio must all be declared');
  assert.ok(reveal > top, 'reveal layer must cover the idle top card');
  assert.ok(idle < top, 'idle under-layer must stay behind the top card');
});
