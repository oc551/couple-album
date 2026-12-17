// 位置/城市的唯一口径：从 chooseLocation 结果派生 lat/lng/place/city，供相册、上传 meta、足迹页共用。
const DIRECT = ['北京', '上海', '天津', '重庆'];

function clean(value) {
  return String(value === undefined || value === null ? '' : value).trim();
}

// 从地址串里取城市：直辖市/特别行政区优先，其次第一个「xx市/自治州/地区/盟」，最后退回省级名。
function parseCity(address) {
  const text = clean(address).replace(/\s+/g, '');
  if (!text) return '';
  for (let i = 0; i < DIRECT.length; i += 1) {
    if (text.indexOf(DIRECT[i]) === 0) return DIRECT[i];
  }
  if (text.indexOf('香港') === 0) return '香港';
  if (text.indexOf('澳门') === 0) return '澳门';
  const m = text.match(/[^省市区县镇乡街道]{2,10}?(自治州|地区|盟|市)/);
  if (m) {
    // 只剥「市」；「大理白族自治州」这类名称保持原样，避免只剩民族名
    return m[1] === '市' ? m[0].slice(0, -1) : m[0];
  }
  const prov = text.match(/^(.{2,10}?)(省|自治区|特别行政区)/);
  return prov ? prov[1] : '';
}

function placeFromChoose(res) {
  const r = res || {};
  const lat = Number(r.latitude);
  const lng = Number(r.longitude);
  return {
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    place: clean(r.name) || clean(r.address),
    city: parseCity(r.address) || parseCity(r.name)
  };
}

// 足迹页/服务端聚合都用城市名分组；无城市但有坐标时给一个稳定占位，避免照片从足迹里消失。
function cityOrCoords(photo) {
  const p = photo || {};
  if (clean(p.city)) return clean(p.city);
  if (typeof p.lat === 'number' && typeof p.lng === 'number') {
    return p.lat.toFixed(2) + ',' + p.lng.toFixed(2);
  }
  return '';
}

module.exports = { parseCity, placeFromChoose, cityOrCoords };
