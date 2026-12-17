# OSS 密文信箱 · 开通与验证（spec §14）

> 目标：PC 关机/她不在小程序时，照片仍能加密投递到 OSS inbox，PC 开机后自动拉取解密落盘并删除对象。
> 现状（2026-12-11）：真实 bucket 已跑通签发 AK 直传 → 拉取 AK List/Get/Delete → 密文校验（CAE1）→ 取走即删；仍待真机 `wx.uploadFile` 投放、puller→MySQL 落库与 G0 加密性能。

## 1. 采购与 bucket

1. 阿里云 OSS，地域选大陆（与 `OSS_REGION` 一致，例：`oss-cn-hangzhou`）。
2. 新建**私有** bucket；**关闭版本控制**（否则 PostObject 会留历史版本，删除不彻底）。
3. 生命周期（ILM）：`inbox/` 前缀 1 天过期删除（兜底；主路径是 PC 拉取后立刻 DeleteObject）。
4. 不开静态网站、不开公共读；建议打开访问日志并只保留最小字段。

## 2. RAM 子账号（两套凭证分离）

| 用途 | 权限 | 前缀 |
|---|---|---|
| 签发预签凭证（PC 在线） | `oss:PutObject`（仅该 bucket） | `inbox/*` |
| PC 拉取（List/Get/Delete） | `oss:ListObjects`、`oss:GetObject`、`oss:DeleteObject` | `inbox/*` |

- 两套 AccessKey 都只写进 `server/.env`，不进 git、不进客户端、不进 DB。
- 预签 policy 本身还带 `starts-with $key`、`content-length-range`、`expiration ≤7 天` 三重限制。

## 3. server/.env

```
OSS_ACCESS_KEY_ID=            # 签发用 RAM AK（Put-only inbox）
OSS_ACCESS_KEY_SECRET=
OSS_PULL_ACCESS_KEY_ID=       # 拉取用 RAM AK（List/Get/Delete inbox）；不填会告警并回退签发 AK
OSS_PULL_ACCESS_KEY_SECRET=
OSS_REGION=cn-hangzhou        # 写 oss-cn-hangzhou 也可：签自动去 oss- 前缀
OSS_BUCKET=your-private-bucket
OSS_ENDPOINT=oss-cn-hangzhou.aliyuncs.com   # 必须与 bucket 实际地域一致，否则 403 AccessDenied
OSS_POLICY_TTL=3600           # 秒，上限 604800
OSS_MAX_OBJECT_BYTES=8388608  # 单对象上限（GIF 8MB / 视频 50MB 时按需调大）
COLLECTION_KEY=               # 32 字节 base64；客户端经 TLS 会话获取
STRICT_CONFIG=1               # 建议：配置不完整（含 FILE_SIG_SECRET 仍为 dev-secret）时拒绝启动
```

`COLLECTION_KEY` 生成方式（本机执行，勿贴到聊天/日志）：

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

## 4. 自检顺序

1. `npm test`：`oss-policy / oss-route / oss-http / oss-puller / oss-ingest / oss-upload / oss-offline / oss-cipher-probe` 全绿。
2. 启动 `npm --prefix server start`，日志不应出现 `[oss] pull failed`；未配置时启动器直接跳过（不报错）。
3. 客户端：我们页配置服务器 → 绑定 → 在线同步一次（这一步会 `POST /oss/policy` 补凭证池）。
4. 拔掉 PC 网络/关机，在小程序上传照片：
   - 有凭证 → 提示正常，照片标记 `ossUploaded`；
   - 无凭证 → 明示「需要电脑开机补充上传凭证」，照片留在 outbox。
5. PC 开机 60s 内：照片出现在相册（changes 回执），`相册存储文件夹/photos` 出现 comp/thumb/orig，OSS `inbox/` 对应前缀被删除。
6. 连通性与密文探针（只读，用拉取 AK；签发 AK 只有 Put 会 403）：
   ```
   node --env-file-if-exists=server/.env -e "const {createOssClient}=require('./server/src/oss-http.js');createOssClient({accessKeyId:process.env.OSS_PULL_ACCESS_KEY_ID,secret:process.env.OSS_PULL_ACCESS_KEY_SECRET,region:process.env.OSS_REGION,bucket:process.env.OSS_BUCKET,endpoint:process.env.OSS_ENDPOINT}).list('inbox/').then(r=>console.log('LIST_OK',r.length))"
   node --env-file-if-exists=server/.env tools/oss-cipher-probe.js
   ```
   期望 `LIST_OK 0`（空桶）与 `{"checked":N,"cipher":N,"plain":[],"failed":[]}`，退出码 0；出现 `plain` 说明有明文泄漏，立刻停用凭证并排查。

## 5. 轮换与吊销

- 预签凭证有效期由 `OSS_POLICY_TTL` 决定（≤7 天）；到期后需 PC 在线补池。
- 立即吊销：PC 在线删除/改 bucket policy 拒绝该前缀；常规轮换＝换 RAM AK + `COLLECTION_KEY`（换 key 后旧密文无法解密，需先清空 inbox）。
- ILM 只保证「最迟 1 天」清理，不等于立刻删除；对用户的隐私声明按 spec §14.11 的 best-effort 口径表述。

## 6. 已知未验证项（不要对外声称已验证）

- POST policy 真实行为：**已验证**（conditions 必须数组式 + 三个 x-oss-* 的 eq；V4 签名 region 去 `oss-` 前缀、canonical URI 带 bucket、`UNSIGNED-PAYLOAD`）。
- 小程序侧 libsodium/tweetnacl 真机性能与 Skyline 兼容（G0）；当前桌面基线：1MB 加密/解密各约 20–30ms（`tests/crypto.test.js` 输出 `CRYPTO_BUDGET`）。
- puller 真实拉取 → `applySession` MySQL 落库（需 3307 测试库）。
- 小程序合法域名白名单加 OSS 默认域名的真机可用性。
