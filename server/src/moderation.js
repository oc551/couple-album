let tokenCache = { token: null, exp: 0 };

function resetTokenCache() {
  tokenCache = { token: null, exp: 0 };
}

async function getAccessToken(config) {
  if (tokenCache.token && Date.now() < tokenCache.exp) return tokenCache.token;
  const url = config.wxApiBase + '/cgi-bin/token?grant_type=client_credential&appid=' + encodeURIComponent(config.wxAppId) + '&secret=' + encodeURIComponent(config.wxSecret);
  const res = await fetch(url);
  const data = await res.json();
  if (!data.access_token) throw new Error('wx token failed');
  tokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 7200) * 1000 - 60000 };
  return tokenCache.token;
}

async function checkImage(buffer, config) {
  if (!config || !config.moderation) return true;
  try {
    const token = await getAccessToken(config);
    const form = new FormData();
    form.append('media', new Blob([buffer]), 'image.jpg');
    const res = await fetch(config.wxApiBase + '/wxa/img_sec_check?access_token=' + encodeURIComponent(token), { method: 'POST', body: form });
    const data = await res.json();
    return data.errcode === 0;
  } catch (e) {
    return false;
  }
}

module.exports = { checkImage, resetTokenCache };