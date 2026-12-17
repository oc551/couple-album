const config = require('./config.js');

function httpError(statusCode, data) {
  const err = new Error('http-' + statusCode);
  err.statusCode = statusCode;
  err.data = data;
  const body = data && typeof data === 'object' ? data : null;
  if (body && typeof body.error === 'string' && body.error) err.code = body.error;
  return err;
}

function createApi(options) {
  const opts = options || {};
  const baseUrl = opts.baseUrl !== undefined ? opts.baseUrl : config.baseUrl;
  const request = opts.request || (typeof wx !== 'undefined' ? wx.request.bind(wx) : null);
  const uploadFile = opts.uploadFile || (typeof wx !== 'undefined' && wx.uploadFile ? wx.uploadFile.bind(wx) : null);
  const downloadFile = opts.downloadFile || (typeof wx !== 'undefined' && wx.downloadFile ? wx.downloadFile.bind(wx) : null);

  function call(method, path, data, token) {
    return new Promise((resolve, reject) => {
      if (!baseUrl || !request) {
        reject(new Error('no-server'));
        return;
      }
      const header = { 'content-type': 'application/json' };
      if (token) header.authorization = 'Bearer ' + token;
      request({
        url: baseUrl + path,
        method: method,
        data: data,
        timeout: opts.timeout || config.requestTimeout,
        header: header,
        success(res) {
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(res.data);
          else reject(httpError(res.statusCode, res.data));
        },
        fail(err) {
          reject(new Error((err && err.errMsg) || 'network'));
        }
      });
    });
  }

  return {
    baseUrl: baseUrl,
    health() {
      return call('GET', config.healthPath);
    },
    // T19：匿名 guest 空间签发（服务端返回 {spaceId, token}，token 只存本地，服务端只存哈希）。
    guest() {
      return call('POST', '/api/v1/guest');
    },
    login(code) {
      return call('POST', '/api/v1/auth/login', { code: code });
    },
    invite(token) {
      return call('POST', '/api/v1/couple/invite', null, token);
    },
    join(code, token) {
      return call('POST', '/api/v1/couple/join', { code: code }, token);
    },
    qrcode(token) {
      return new Promise((resolve, reject) => {
        if (!baseUrl || !downloadFile) {
          reject(new Error('no-server'));
          return;
        }
        downloadFile({
          url: baseUrl + '/api/v1/couple/invite/qrcode',
          header: token ? { authorization: 'Bearer ' + token } : {},
          success(res) {
            if (res.statusCode === 200 && res.tempFilePath) resolve(res.tempFilePath);
            else reject(httpError(res.statusCode));
          },
          fail(err) {
            reject(new Error((err && err.errMsg) || 'network'));
          }
        });
      });
    },
    uploadOrig(photoId, offset, chunk, total, token) {
      return new Promise((resolve, reject) => {
        if (!baseUrl || !request) {
          reject(new Error('no-server'));
          return;
        }
        const header = { 'content-type': 'application/octet-stream', 'x-offset': String(offset), 'x-total': String(total) };
        if (token) header.authorization = 'Bearer ' + token;
        request({
          url: baseUrl + '/api/v1/photos/' + photoId + '/orig',
          method: 'POST',
          data: chunk,
          header: header,
          timeout: opts.timeout || config.uploadTimeout,
          success(res) {
            if (res.statusCode >= 200 && res.statusCode < 300) resolve(res.data);
            else {
              // 带上状态码/响应体：补传靠 409+offset 复位续传
              reject(httpError(res.statusCode, res.data));
            }
          },
          fail(err) {
            reject(new Error((err && err.errMsg) || 'network'));
          }
        });
      });
    },
    uploadPhoto(options) {
      const o = options || {};
      return new Promise((resolve, reject) => {
        if (!baseUrl || !uploadFile) {
          reject(new Error('no-server'));
          return;
        }
        const header = {};
        if (o.token) header.authorization = 'Bearer ' + o.token;
        uploadFile({
          url: baseUrl + '/api/v1/photos',
          filePath: o.compPath,
          name: 'comp',
          formData: { meta: JSON.stringify(o.meta || { id: o.id }) },
          header: header,
          timeout: opts.timeout || config.uploadTimeout,
          success(res) {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              try {
                resolve(JSON.parse(res.data));
              } catch (e) {
                reject(new Error('bad-json'));
              }
            } else {
              reject(httpError(res.statusCode));
            }
          },
          fail(err) {
            reject(new Error((err && err.errMsg) || 'network'));
          }
        });
      });
    },
    uploadThumb(photoId, thumbPath, token) {
      return new Promise((resolve, reject) => {
        if (!baseUrl || !uploadFile) {
          reject(new Error('no-server'));
          return;
        }
        const header = {};
        if (token) header.authorization = 'Bearer ' + token;
        uploadFile({
          url: baseUrl + '/api/v1/photos/' + encodeURIComponent(photoId) + '/thumb',
          filePath: thumbPath,
          name: 'thumb',
          header: header,
          timeout: opts.timeout || config.uploadTimeout,
          success(res) {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              try {
                resolve(JSON.parse(res.data));
              } catch (e) {
                reject(new Error('bad-json'));
              }
            } else {
              reject(httpError(res.statusCode));
            }
          },
          fail(err) {
            reject(new Error((err && err.errMsg) || 'network'));
          }
        });
      });
    },
    // 旧签名过期后的刷新口（Bearer，不依赖 exp/sig）
    photoUrls(id, token) {
      return call('GET', '/api/v1/photos/' + encodeURIComponent(id) + '/urls', null, token);
    },
    push(ops, token) {
      return call('POST', config.pushPath, { ops: ops }, token);
    },
    logoutAll(token) {
      return call('POST', '/api/v1/auth/logout-all', null, token);
    },
    // G 方案：PC 在线时取预签凭证池（每个 client_op_id 一张）
    ossPolicy(opIds, token) {
      return call('POST', '/api/v1/oss/policy', { opIds: opIds }, token);
    },
    pull(since, token) {
      return call('GET', config.pullPath + '?since=' + since + '&limit=500', null, token);
    }
  };
}

module.exports = { createApi };