function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function renderLanding(config) {
  const c = config || {};
  const icpNo = String(c.icpNo || '').trim();
  const policeNo = String(c.policeNo || '').trim();
  const records = [];
  if (icpNo) {
    records.push('<a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">' + escapeHtml(icpNo) + '</a>');
  }
  if (policeNo) {
    records.push('<a href="https://beian.mps.gov.cn/" target="_blank" rel="noreferrer">' + escapeHtml(policeNo) + '</a>');
  }
  const recordLine = records.length
    ? '<p class="records">' + records.join('<span class="sep"> · </span>') + '</p>'
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>回忆相册 · 个人生活记录</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    min-height: 100vh;
    padding: clamp(28px, 8vh, 72px) 18px;
    font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif;
    color: #3b2f3f;
    background:
      radial-gradient(circle at 12% 10%, rgba(255, 214, 232, .9), transparent 42%),
      radial-gradient(circle at 88% 86%, rgba(213, 224, 255, .9), transparent 44%),
      linear-gradient(135deg, #fff7fb 0%, #f7f4ff 52%, #fff8ef 100%);
  }
  .card {
    width: 100%;
    max-width: 680px;
    margin: 0 auto;
    padding: clamp(28px, 5vw, 52px);
    background: rgba(255, 255, 255, .82);
    border: 1px solid rgba(190, 160, 195, .35);
    border-radius: 28px;
    box-shadow: 0 18px 50px rgba(110, 80, 120, .12);
  }
  .eyebrow {
    margin: 0 0 12px;
    font-size: 12px;
    letter-spacing: .22em;
    color: #9a7aa8;
  }
  h1 {
    margin: 0 0 14px;
    font-size: clamp(34px, 7vw, 54px);
    line-height: 1.15;
    letter-spacing: .04em;
  }
  .lead {
    margin: 0 0 14px;
    font-size: clamp(17px, 2.6vw, 20px);
    line-height: 1.7;
    color: #5a4a5f;
  }
  .copy {
    margin: 0 0 28px;
    font-size: 15px;
    line-height: 1.9;
    color: #6f5f74;
  }
  .modes {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    margin: 0 0 26px;
    padding: 0;
    list-style: none;
  }
  .modes li {
    padding: 16px 14px;
    background: rgba(255, 250, 253, .9);
    border: 1px solid rgba(190, 160, 195, .28);
    border-radius: 18px;
  }
  .modes strong {
    display: block;
    margin-bottom: 6px;
    font-size: 15px;
    color: #4c3a54;
  }
  .modes span {
    font-size: 13px;
    line-height: 1.6;
    color: #7d6d82;
  }
  .notice {
    margin: 0 0 22px;
    padding: 12px 14px;
    font-size: 13px;
    line-height: 1.7;
    color: #6f5f74;
    background: rgba(246, 238, 250, .8);
    border-radius: 14px;
  }
  footer {
    padding-top: 18px;
    border-top: 1px solid rgba(190, 160, 195, .25);
    font-size: 12px;
    line-height: 1.9;
    color: #8a7a8f;
  }
  footer p { margin: 0; }
  footer a { color: #7a5f88; text-decoration: none; }
  footer a:hover { text-decoration: underline; }
  .sep { margin: 0 6px; color: #bda9c4; }
  @media (max-width: 520px) {
    .modes { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<main class="card">
  <p class="eyebrow">PERSONAL ALBUM</p>
  <h1>回忆相册</h1>
  <p class="lead">只属于两个人的私密回忆空间。</p>
  <p class="copy">这里记录日常、旅途与纪念日，把照片、文字和心情安静地收藏起来。</p>
  <ul class="modes">
    <li><strong>晾绳</strong><span>把回忆夹在绳上，轻轻晃</span></li>
    <li><strong>图书</strong><span>翻开一页页手账，写下感受</span></li>
    <li><strong>相册</strong><span>按时间收藏每一个瞬间</span></li>
  </ul>
  <p class="notice">本站为个人非经营性生活记录展示页，仅作静态展示，不提供公开注册、评论、上传或交易功能。</p>
  <footer>
    <p>© 2026 回忆相册 · 个人站点</p>
    ${recordLine}
  </footer>
</main>
</body>
</html>`;
}

module.exports = { renderLanding, escapeHtml };
