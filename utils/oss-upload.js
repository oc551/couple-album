// G 方案客户端投递（spec §14.6）：加密 → 用池内预签凭证 POST 到 OSS inbox。
// 传输细节（wx.uploadFile / 临时文件）通过 deps 注入，便于 Node 测试。
const crypto = require('./crypto.js');

const OBJECT_NAME = { meta: 'meta.enc', comp: 'comp.enc', thumb: 'thumb.enc', orig: 'orig.enc' };
const POOL_MIN = 5;

function buildFormFields(policy, filename, objectPath) {
  const fields = Object.assign({}, policy.fields || {});
  const dir = String(policy.dir || '');
  fields.key = objectPath || dir + filename;
  return fields;
}

// 服务端下发 base64 的 32B collectionKey；也接受 64 位 hex
const decodeKey = crypto.decodeKey;

function createOssUploader(deps) {
  const d = deps || {};
  const store = d.store;
  const uploadFile = d.uploadFile;
  const writeTemp = d.writeTemp;
  const crypt = d.crypto || crypto;
  const clock = typeof d.now === 'function' ? d.now : () => Date.now();

  function key() {
    return decodeKey(store.snapshot().meta.collectionKey);
  }

  // PC 在线时补池：凭证即授权，客户端不需要会话即可投递
  async function refill(api, token, opIds, count) {
    const wanted = Math.max(Number(count) || 0, POOL_MIN);
    const res = await api.ossPolicy((opIds || []).slice(0, wanted), token);
    if (res && res.collectionKey) store.setMeta({ collectionKey: res.collectionKey });
    const added = res && res.policies ? store.addOssPolicies(res.policies) : 0;
    return added;
  }

  async function uploadSession(session) {
    const s = session || {};
    const collectionKey = key();
    if (!collectionKey) return { queued: true, reason: 'no-key' };
    const policy = s.policy || store.takeOssPolicy(clock());
    if (!policy) return { queued: true, reason: 'no-policy' };
    const files = s.files || {};
    const uploaded = {};
    const kinds = Object.keys(files);
    for (const kind of kinds) {
      const plain = files[kind] && files[kind].bytes ? files[kind].bytes : files[kind];
      const cipher = crypt.encryptFile(plain, collectionKey);
      const name = OBJECT_NAME[kind] || kind + '.enc';
      const tmp = await writeTemp(cipher, name);
      await uploadFile({
        url: 'https://' + policy.host,
        filePath: tmp,
        name: 'file',
        formData: buildFormFields(policy, name)
      });
      uploaded[kind] = { objectPath: policy.dir + name, sha256: crypt.sha256Hex(cipher), size: cipher.length };
    }
    const metaCipher = crypt.encryptMeta(Object.assign({}, s.meta || {}, { opId: s.opId, files: uploaded }), collectionKey);
    const tmpMeta = await writeTemp(metaCipher, OBJECT_NAME.meta);
    await uploadFile({
      url: 'https://' + policy.host,
      filePath: tmpMeta,
      name: 'file',
      formData: buildFormFields(policy, OBJECT_NAME.meta)
    });
    uploaded.meta = { objectPath: policy.dir + OBJECT_NAME.meta, sha256: crypt.sha256Hex(metaCipher), size: metaCipher.length };
    return { uploaded: true, objectPath: policy.dir, files: uploaded };
  }

  return {
    refill,
    uploadSession,
    pendingPolicies: () => store.ossPolicies().length
  };
}

module.exports = { createOssUploader, buildFormFields, decodeKey, OBJECT_NAME, POOL_MIN };
