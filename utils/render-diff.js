// 渲染补丁：setData 只下发真正变化的字段。
// 订阅型刷新（store/sync 每次写入都会触发）整包重发会让视图层反复反序列化同一份数据。
function diffPatch(current, next) {
  const out = {};
  const src = current || {};
  const dst = next || {};
  for (const key in dst) {
    if (src[key] !== dst[key]) out[key] = dst[key];
  }
  return out;
}

// 按 JSON 内容复用上一份引用：内容没变时让 diffPatch 看到同一个引用，从而整段跳过下发。
// 还要复核缓存值自身——页面会用路径 setData 原地改选中态，改过的旧引用必须失效。
// memo 是调用方持有的持久对象（如页面 this._memo 的一个槽位）。
function reuseJson(memo, next) {
  const json = JSON.stringify(next);
  if (memo.json === json && memo.value !== undefined && JSON.stringify(memo.value) === json) return memo.value;
  memo.json = json;
  memo.value = next;
  return next;
}

// 按输入键复用：键不变就不重建值，适合依赖 offset/尺寸这类标量的派生对象。
// 与 reuseJson 不同，这里无法复核值本身，所以缓存值必须是不可变的（字符串/新建对象），
// 页面不得用路径 setData 原地改写它。
function reuseKey(memo, key, make) {
  if (memo.key === key && memo.value !== undefined) return memo.value;
  memo.key = key;
  memo.value = make();
  return memo.value;
}

module.exports = { diffPatch, reuseJson, reuseKey };
