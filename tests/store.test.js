const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryStorage } = require('../utils/store.js');

function fresh() {
  return createStore(memoryStorage());
}

function normalizeSeed(snapshot) {
  // G 方案凭证池与未同步箱是设备本地运行态，不属于冻结的种子基准
  snapshot = JSON.parse(JSON.stringify(snapshot));
  delete snapshot.ossPool;
  delete snapshot.failed;
  const ids = new Map();
  ['albums', 'photos', 'comments'].forEach(kind => snapshot[kind].forEach((item, i) => ids.set(item.id, kind + ':' + i)));
  snapshot.outbox.forEach((op, i) => ids.set(op.opId, 'op:' + i));
  return JSON.parse(JSON.stringify(snapshot, (key, value) => {
    if (['createdAt', 'updatedAt'].includes(key) && typeof value === 'number') return '<time>';
    if (typeof value !== 'string') return value;
    if (ids.has(value)) return ids.get(value);
    for (const [id, label] of ids) if (value.startsWith(id + ':')) return label + value.slice(id.length);
    return value;
  }));
}

function seedDigest(snapshot) {
  return require('node:crypto').createHash('sha256').update(JSON.stringify(normalizeSeed(snapshot))).digest('hex');
}

// Task 6A: seedDemo is local-only sample data (sample: true) with no outbox ops and seq 0;
// only generated IDs and wall-clock timestamps are normalized (Task 5 defaultMeta fields kept).
const MP_SEED_DIGEST = 'fe29e59c71bd96af84c31f078900434164ca29d19e4a84b24c377ad202da4017';
const MP_SEED_BASELINE = {
  "meta": {
    "togetherSince": "2022-02-22",
    "bgId": "bg-01",
    "cols": 3,
    "sound": true,
    "reduceMotion": false,
    "cacheLimitMB": 500,
    "serverUrl": "",
    "token": "",
    "coupleId": "",
    "partnerId": "",
    "onboarded": false,
    "pendingInviteCode": "",
    "profiles": {},
    "lastAlbumId": "albums:0",
    "seeded": true,
    "me": {
      "id": "u-me",
      "name": "我"
    },
    "partner": {
      "id": "u-her",
      "name": "她"
    }
  },
  "albums": [
    {
      "id": "albums:0",
      "title": "第一次旅行 · 海边",
      "coverId": "photos:0",
      "order": 0.22,
      "onRope": true,
      "isDeleted": false,
      "createdAt": "<time>",
      "updatedAt": "<time>",
      "sample": true
    },
    {
      "id": "albums:1",
      "title": "日常碎片 · 十一月",
      "coverId": "photos:3",
      "order": 0.62,
      "onRope": true,
      "isDeleted": false,
      "createdAt": "<time>",
      "updatedAt": "<time>",
      "sample": true
    }
  ],
  "photos": [
    {
      "id": "photos:0",
      "albumId": "albums:0",
      "path": "/theme/starry/backgrounds/opt/bg-04.jpg",
      "thumb": "/theme/starry/backgrounds/opt/bg-04.jpg",
      "width": 0,
      "height": 0,
      "media": "image",
      "duration": 0,
      "origStatus": "pending",
      "origPath": "",
      "caption": "趴在一起看海的那天",
      "takenAt": "2024-10-01T10:20:00",
      "place": "示例市 · 听潮海滩",
      "city": "示例市",
      "tags": [
        "海边",
        "第一次旅行"
      ],
      "note": "风很大，但手很暖。下次还要一起来。",
      "favorite": true,
      "uploaderId": "u-me",
      "isDeleted": false,
      "deletedAt": null,
      "createdAt": "<time>",
      "updatedAt": "<time>",
      "sample": true
    },
    {
      "id": "photos:1",
      "albumId": "albums:0",
      "path": "/theme/starry/backgrounds/opt/bg-05.jpg",
      "thumb": "/theme/starry/backgrounds/opt/bg-05.jpg",
      "width": 0,
      "height": 0,
      "media": "image",
      "duration": 0,
      "origStatus": "pending",
      "origPath": "",
      "caption": "笑到停不下来",
      "takenAt": "2024-10-01T16:40:00",
      "place": "示例市 · 白鹭栈桥",
      "city": "示例市",
      "tags": [
        "海边"
      ],
      "note": "",
      "favorite": false,
      "uploaderId": "u-me",
      "isDeleted": false,
      "deletedAt": null,
      "createdAt": "<time>",
      "updatedAt": "<time>",
      "sample": true
    },
    {
      "id": "photos:2",
      "albumId": "albums:0",
      "path": "/theme/starry/backgrounds/opt/bg-03.jpg",
      "thumb": "/theme/starry/backgrounds/opt/bg-03.jpg",
      "width": 0,
      "height": 0,
      "media": "image",
      "duration": 0,
      "origStatus": "pending",
      "origPath": "",
      "caption": "民宿的窗帘是蝴蝶结的",
      "takenAt": "2024-10-02T09:10:00",
      "place": "示例市 · 海边民宿",
      "city": "示例市",
      "tags": [
        "住宿"
      ],
      "note": "",
      "favorite": false,
      "uploaderId": "u-me",
      "isDeleted": false,
      "deletedAt": null,
      "createdAt": "<time>",
      "updatedAt": "<time>",
      "sample": true
    },
    {
      "id": "photos:3",
      "albumId": "albums:1",
      "path": "/theme/starry/backgrounds/opt/bg-06.jpg",
      "thumb": "/theme/starry/backgrounds/opt/bg-06.jpg",
      "width": 0,
      "height": 0,
      "media": "image",
      "duration": 0,
      "origStatus": "pending",
      "origPath": "",
      "caption": "早起刷牙也要同步",
      "takenAt": "2026-11-02T08:05:00",
      "place": "家",
      "city": "本市",
      "tags": [
        "日常"
      ],
      "note": "",
      "favorite": false,
      "uploaderId": "u-me",
      "isDeleted": false,
      "deletedAt": null,
      "createdAt": "<time>",
      "updatedAt": "<time>",
      "sample": true
    },
    {
      "id": "photos:4",
      "albumId": "albums:1",
      "path": "/theme/starry/backgrounds/opt/bg-01.jpg",
      "thumb": "/theme/starry/backgrounds/opt/bg-01.jpg",
      "width": 0,
      "height": 0,
      "media": "image",
      "duration": 0,
      "origStatus": "pending",
      "origPath": "",
      "caption": "她选的壁纸，说像我们",
      "takenAt": "2026-11-09T21:30:00",
      "place": "家",
      "city": "本市",
      "tags": [
        "星夜",
        "壁纸"
      ],
      "note": "紫色是我们的颜色。",
      "favorite": false,
      "uploaderId": "u-me",
      "isDeleted": false,
      "deletedAt": null,
      "createdAt": "<time>",
      "updatedAt": "<time>",
      "sample": true
    }
  ],
  "comments": [
    {
      "id": "comments:0",
      "photoId": "photos:0",
      "authorId": "u-her",
      "authorName": "她",
      "body": "这张我要洗出来挂墙上",
      "createdAt": "<time>",
      "isDeleted": false,
      "sample": true
    },
    {
      "id": "comments:1",
      "photoId": "photos:1",
      "authorId": "u-me",
      "authorName": "我",
      "body": "笑得太大声被路人看了哈哈",
      "createdAt": "<time>",
      "isDeleted": false,
      "sample": true
    },
    {
      "id": "comments:2",
      "photoId": "photos:3",
      "authorId": "u-her",
      "authorName": "她",
      "body": "明天也要一起刷牙",
      "createdAt": "<time>",
      "isDeleted": false,
      "sample": true
    }
  ],
  "likes": [
    {
      "photoId": "photos:0",
      "userId": "u-her",
      "createdAt": "<time>",
      "sample": true
    },
    {
      "photoId": "photos:0",
      "userId": "u-me",
      "createdAt": "<time>",
      "sample": true
    },
    {
      "photoId": "photos:4",
      "userId": "u-her",
      "createdAt": "<time>",
      "sample": true
    }
  ],
  "anniversaries": [],
  "wishes": [],
  "checkins": [],
  "outbox": [],
  "seq": 0,
  "cursor": 0
};

test('default seed is local-only: content baseline with sample markers and zero outbox', () => {
  assert.strictEqual(seedDigest(MP_SEED_BASELINE), MP_SEED_DIGEST, 'baseline evidence is stable');
  const expected = JSON.parse(JSON.stringify(MP_SEED_BASELINE));
  assert.deepStrictEqual(expected.outbox, [], 'seed baseline must not queue any outbox operation');
  assert.strictEqual(expected.seq, 0, 'seed baseline must not advance seq');
  const st = memoryStorage();
  const s = createStore(st);
  let notifications = 0;
  s.subscribe(() => { notifications++; });
  assert.strictEqual(s.seedDemo(), true);
  assert.strictEqual(notifications, 1, 'local seed notifies listeners once');
  assert.deepStrictEqual(normalizeSeed(s.snapshot()), expected);
  const snap = s.snapshot();
  assert.deepStrictEqual(snap.outbox, [], 'seedDemo must not write outbox');
  assert.strictEqual(snap.seq, 0, 'seedDemo must not advance seq');
  assert.ok(snap.albums.length === 2 && snap.albums.every(a => a.sample === true), 'albums exist and carry sample markers');
  assert.deepStrictEqual(snap.albums.map(a => a.title), ['第一次旅行 · 海边', '日常碎片 · 十一月']);
  assert.strictEqual(snap.albums[0].coverId, snap.photos[0].id);
  assert.deepStrictEqual(snap.photos.map(p => p.caption), [
    '趴在一起看海的那天', '笑到停不下来', '民宿的窗帘是蝴蝶结的', '早起刷牙也要同步', '她选的壁纸，说像我们'
  ]);
  assert.ok(snap.photos.every(p => p.sample === true && p.path.indexOf('/theme/starry/backgrounds/opt/') === 0));
  assert.strictEqual(snap.photos[0].note, '风很大，但手很暖。下次还要一起来。');
  assert.strictEqual(snap.photos[0].favorite, true);
  assert.strictEqual(snap.photos[4].favorite, false);
  assert.ok(snap.comments.length === 3 && snap.comments.every(c => c.sample === true), 'comments exist with sample markers');
  assert.deepStrictEqual(snap.comments.map(c => [c.photoId, c.body, c.authorId, c.authorName]), [
    [snap.photos[0].id, '这张我要洗出来挂墙上', 'u-her', '她'],
    [snap.photos[1].id, '笑得太大声被路人看了哈哈', 'u-me', '我'],
    [snap.photos[3].id, '明天也要一起刷牙', 'u-her', '她']
  ]);
  assert.ok(snap.likes.length === 3 && snap.likes.every(l => l.sample === true), 'likes exist with sample markers');
  assert.deepStrictEqual(snap.likes.map(l => [l.photoId, l.userId]), [
    [snap.photos[0].id, 'u-her'], [snap.photos[0].id, 'u-me'], [snap.photos[4].id, 'u-her']
  ]);
  assert.strictEqual(snap.meta.seeded, true);
  assert.strictEqual(snap.meta.lastAlbumId, snap.albums[0].id);
  assert.strictEqual(snap.meta.bgId, 'bg-01', 'local seed must not touch shared meta');
  const before = JSON.stringify(s.snapshot());
  assert.strictEqual(s.seedDemo(), false);
  assert.strictEqual(JSON.stringify(s.snapshot()), before);
  const reloaded = createStore(st);
  assert.strictEqual(reloaded.seedDemo(), false);
  assert.deepStrictEqual(normalizeSeed(reloaded.snapshot()), expected);
  const again = reloaded.snapshot();
  assert.deepStrictEqual(again.outbox, [], 'reloaded seeded data still has an empty outbox');
  assert.strictEqual(again.seq, 0, 'reloaded seeded data keeps seq at zero');
  assert.strictEqual(again.meta.seeded, true);
  assert.strictEqual(again.meta.lastAlbumId, again.albums[0].id);
  assert.ok(again.photos.length === 5 && again.photos.every(p => p.sample === true), 'seeded photos survive reload with sample markers');
  assert.strictEqual(again.comments[0].body, '这张我要洗出来挂墙上');
  assert.strictEqual(again.comments[0].sample, true);
  assert.strictEqual(again.likes.length, 3);
  assert.strictEqual(again.likes[0].sample, true);
  assert.strictEqual(notifications, 1);

  for (const mutate of [
    x => { x.photos[0].caption += '!'; },
    x => { x.photos[0].favorite = false; },
    x => { x.photos[4].note += '!'; },
    x => { x.albums[0].sample = false; },
    x => { x.photos[0].sample = false; },
    x => { x.comments[0].sample = false; },
    x => { x.likes[0].sample = false; },
    x => { x.comments[0].authorId = 'wrong'; },
    x => { x.likes[0].userId = 'wrong'; },
    x => { x.meta.lastAlbumId = x.albums[1].id; },
    x => { x.meta.profiles = { 'u-x': { name: 'x' } }; },
    x => { x.meta.onboarded = true; },
    x => { x.meta.pendingInviteCode = '123456'; },
    x => { x.meta.partnerId = 'u-x'; },
    x => { x.outbox.push({ op: 'upsert', entity: 'photo', id: 'leak' }); },
    x => { x.seq = 1; },
    x => { x.meta.seeded = false; }
  ]) {
    const changed = JSON.parse(before);
    mutate(changed);
    assert.notDeepStrictEqual(normalizeSeed(changed), expected, 'golden detects changed content/relations/operations');
  }
});

for (const mode of ['default', 'injected']) {
  for (const timing of ['before', 'after']) {
    test(`${mode} seed keeps secrets set ${timing} seeding local and enqueues no seed ops`, () => {
      const backing = memoryStorage();
      const st = {
        get: key => backing.get(key),
        set: (key, value) => backing.set(key, JSON.parse(JSON.stringify(value)))
      };
      const opts = { legacyBgMigration: null };
      const s = createStore(st, opts);
      const secrets = {
        token: `synthetic-token-${mode}-${timing}`,
        serverUrl: `https://${mode}-${timing}.synthetic.invalid`,
        coupleId: `synthetic-couple-${mode}-${timing}`
      };
      s.setMeta({ bgId: 'bg-03' });
      if (timing === 'before') s.setMeta(secrets);
      const beforeSeed = JSON.stringify(s.takeOutbox());
      const seqBefore = s.snapshot().seq;
      assert.strictEqual(s.seedDemo(mode === 'default' ? undefined : originalSeedSpec()), true);
      assert.strictEqual(JSON.stringify(s.takeOutbox()), beforeSeed, 'seeding must not enqueue any outbox op');
      assert.strictEqual(s.snapshot().seq, seqBefore, 'seeding must not advance seq');
      const albums = s.liveAlbums();
      const photos = s.livePhotos();
      if (mode === 'default') {
        assert.deepStrictEqual(albums.map(a => a.title), ['第一次旅行 · 海边', '日常碎片 · 十一月']);
        assert.deepStrictEqual(photos.slice(0, 2).map(p => p.caption), ['趴在一起看海的那天', '笑到停不下来']);
      } else {
        assert.deepStrictEqual(albums.map(a => a.title), ['海边', '日常']);
        assert.deepStrictEqual(photos.map(p => p.path), [
          '/fixture/seed/backgrounds/opt/one.jpg',
          '/fixture/seed/backgrounds/opt/two.jpg',
          '/fixture/seed/backgrounds/opt/three.jpg'
        ]);
      }
      assert.ok(albums.every(a => a.sample === true) && photos.every(p => p.sample === true), 'seeded entities are marked sample');
      if (timing === 'after') s.setMeta(secrets);
      function assertNoSecrets(ops) {
        const dump = JSON.stringify(ops);
        for (const [key, value] of Object.entries(secrets)) {
          assert.strictEqual(dump.includes(value), false, `${key} sentinel must never enter outbox`);
          for (const op of ops) assert.strictEqual(Object.hasOwn(op.payload || {}, key), false, `${key} stays local`);
        }
      }
      assertNoSecrets(s.takeOutbox());
      const queuedOps = s.takeOutbox();
      assert.strictEqual(queuedOps.length, 1, 'only the pre-seed bgId op may exist');
      const queued = queuedOps[0];
      assert.strictEqual(queued.entity, 'meta');
      assert.deepStrictEqual(queued.payload, { bgId: 'bg-03' });
      assert.notStrictEqual(queued.payload, s.snapshot().meta, 'queued meta payload must not be the local meta object');
      const queuedBefore = JSON.stringify(queuedOps);
      s.setMeta({ bgId: 'bg-04' });
      const allOps = s.takeOutbox();
      assert.strictEqual(JSON.stringify(allOps.slice(0, -1)), queuedBefore, 'later bgId must not mutate any queued payload');
      assert.deepStrictEqual(allOps[allOps.length - 1].payload, { bgId: 'bg-04' });
      assert.deepStrictEqual(queued.payload, { bgId: 'bg-03' });
      assertNoSecrets(allOps);
      const reloaded = createStore(st, opts);
      const meta = reloaded.snapshot().meta;
      assert.strictEqual(meta.seeded, true);
      assert.strictEqual(meta.lastAlbumId, reloaded.liveAlbums()[0].id);
      assert.strictEqual(meta.bgId, 'bg-04');
      for (const [key, value] of Object.entries(secrets)) assert.strictEqual(meta[key], value, `${key} persists locally`);
      assert.deepStrictEqual(reloaded.liveAlbums().map(a => a.title), albums.map(a => a.title), 'seeded albums survive reload');
      assert.ok(reloaded.livePhotos().every(p => p.sample === true), 'sample markers survive reload');
      assert.deepStrictEqual(reloaded.takeOutbox(), allOps);
      assertNoSecrets(reloaded.takeOutbox());
      const beforeRepeat = JSON.stringify(reloaded.snapshot());
      assert.strictEqual(reloaded.seedDemo(), false);
      assert.strictEqual(JSON.stringify(reloaded.snapshot()), beforeRepeat);
    });
  }
}

function originalSeedSpec() {
  return {
    base: '/fixture/seed/backgrounds/opt/',
    albums: [
      { title: '海边', order: 0.22, photos: [
        { file: 'one.jpg', caption: '夜风与灯串', takenAt: '2026-05-02T10:20:00', place: '示例栈桥', city: '示例市', tags: ['海边'], note: '风很大，但手很暖。', favorite: true },
        { file: 'two.jpg', caption: '清晨', takenAt: '2026-05-03T08:00:00', place: '家', city: '本市', tags: [], note: '', favorite: false }
      ] },
      { title: '日常', order: 0.62, photos: [{ file: 'three.jpg', caption: '路灯', takenAt: '2026-06-01T20:00:00', place: '街角', city: '上海', tags: ['散步'] }] }
    ],
    comments: [
      { albumIndex: 0, photoIndex: 1, body: '这张我要洗出来', author: 'partner' },
      { albumIndex: 1, photoIndex: 0, body: '下次一起', author: 'me' }
    ],
    likes: [
      { albumIndex: 0, photoIndex: 0, by: 'partner' },
      { albumIndex: 0, photoIndex: 0, by: 'me' },
      { albumIndex: 1, photoIndex: 0, by: 'partner' }
    ]
  };
}

test('seedDemo drives every injected field, relationships and identity without theme leakage', () => {
  const st = memoryStorage();
  const s = createStore(st, { legacyBgMigration: null });
  s.setMeta({ me: { id: 'alice', name: '甲' }, partner: { id: 'bob', name: '乙' } });
  const spec = originalSeedSpec();
  const specBefore = JSON.stringify(spec);
  assert.strictEqual(s.seedDemo(spec), true);
  const albums = s.liveAlbums();
  assert.deepStrictEqual(albums.map(a => [a.title, a.order]), [['海边', 0.22], ['日常', 0.62]]);
  assert.ok(albums.every(a => a.sample === true), 'seeded albums carry the sample marker');
  spec.albums.forEach((a, i) => {
    const photos = s.albumPhotos(albums[i].id);
    assert.strictEqual(photos.length, a.photos.length);
    assert.strictEqual(albums[i].coverId, photos[0].id);
    a.photos.forEach((p, j) => {
      const actual = photos[j];
      assert.strictEqual(actual.path, spec.base + p.file);
      assert.strictEqual(actual.thumb, actual.path);
      for (const key of ['caption', 'takenAt', 'place', 'city', 'tags']) assert.deepStrictEqual(actual[key], p[key], key);
      assert.strictEqual(actual.note, p.note || '');
      assert.strictEqual(actual.favorite, p.favorite || false);
      assert.strictEqual(actual.uploaderId, 'alice');
      assert.strictEqual(actual.sample, true, 'seeded photos carry the sample marker');
    });
  });
  const photos = s.livePhotos();
  assert.deepStrictEqual(s.snapshot().comments.map(c => [c.photoId, c.body, c.authorId, c.authorName]), [
    [photos[1].id, '这张我要洗出来', 'bob', '乙'], [photos[2].id, '下次一起', 'alice', '甲']
  ]);
  assert.ok(s.snapshot().comments.every(c => c.sample === true), 'seeded comments carry the sample marker');
  assert.deepStrictEqual(s.snapshot().likes.map(l => [l.photoId, l.userId]), [
    [photos[0].id, 'bob'], [photos[0].id, 'alice'], [photos[2].id, 'bob']
  ]);
  assert.ok(s.snapshot().likes.every(l => l.sample === true), 'seeded likes carry the sample marker');
  assert.strictEqual(s.snapshot().meta.lastAlbumId, albums[0].id);
  assert.strictEqual(s.snapshot().meta.seeded, true);
  assert.strictEqual(s.likeCount(photos[0].id), 2);
  assert.deepStrictEqual(s.takeOutbox(), [], 'seedDemo must not enqueue any operation');
  assert.strictEqual(s.snapshot().seq, 0, 'seedDemo must not advance seq');
  assert.doesNotMatch(JSON.stringify(s.snapshot()), /starry|星夜/i);
  assert.strictEqual(JSON.stringify(spec), specBefore);
  const before = JSON.stringify(s.snapshot());
  assert.strictEqual(s.seedDemo(spec), false);
  const reloaded = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(reloaded.seedDemo(spec), false);
  assert.strictEqual(JSON.stringify(reloaded.snapshot()), before);
  assert.deepStrictEqual(reloaded.liveAlbums().map(a => a.title), ['海边', '日常']);
  assert.deepStrictEqual(reloaded.livePhotos().map(p => p.caption), ['夜风与灯串', '清晨', '路灯']);
  assert.ok(reloaded.snapshot().photos.every(p => p.sample === true), 'sample markers survive reload');
  assert.strictEqual(reloaded.snapshot().comments[0].body, '这张我要洗出来');
  assert.strictEqual(reloaded.snapshot().likes.length, 3);
  assert.deepStrictEqual(reloaded.takeOutbox(), [], 'reloaded seed keeps an empty outbox');
  assert.strictEqual(reloaded.snapshot().seq, 0);
});

test('legacy migration null leaves paths, persisted data and outbox untouched', () => {
  const st = memoryStorage();
  const photos = [{ id: 'old', path: '/theme/starry/backgrounds/bg-01.jpg', thumb: '/theme/starry/backgrounds/bg-02.jpg' }];
  st.set('ca.v1.photos', photos);
  const before = JSON.stringify(photos);
  const s = createStore(st, { legacyBgMigration: null });
  s.load();
  assert.strictEqual(JSON.stringify(s.snapshot().photos), before);
  assert.strictEqual(JSON.stringify(st.get('ca.v1.photos')), before);
  assert.deepStrictEqual(s.takeOutbox(), []);
  assert.strictEqual(s.snapshot().seq, 0);
});

test('custom legacy migration rewrites only leading prefixes and persists exactly once per photo', () => {
  const st = memoryStorage();
  const photos = [
    { id: 'both', path: '/old/one.jpg', thumb: '/old/two.jpg' },
    { id: 'thumb', path: '/user/one.jpg', thumb: '/old/thumb.jpg' },
    { id: 'path', path: '/old/three.jpg', thumb: null },
    { id: 'unmatched', path: '/else/old/one.jpg', thumb: '/older/two.jpg' },
    { id: 'mp', path: '/theme/starry/backgrounds/bg-01.jpg', thumb: 42 }
  ];
  st.set('ca.v1.photos', photos);
  const opts = { legacyBgMigration: { oldPrefix: '/old/', newPrefix: '/new/' } };
  const s = createStore(st, opts);
  const expected = [
    { id: 'both', path: '/new/one.jpg', thumb: '/new/two.jpg' },
    { id: 'thumb', path: '/user/one.jpg', thumb: '/new/thumb.jpg' },
    { id: 'path', path: '/new/three.jpg', thumb: null },
    { id: 'unmatched', path: '/else/old/one.jpg', thumb: '/older/two.jpg' },
    { id: 'mp', path: '/theme/starry/backgrounds/bg-01.jpg', thumb: 42 }
  ];
  assert.deepStrictEqual(s.snapshot().photos, expected);
  assert.deepStrictEqual(st.get('ca.v1.photos'), expected);
  assert.deepStrictEqual(s.takeOutbox().map(o => [o.op, o.entity, o.id, o.seq, o.payload]), expected.slice(0, 3).map((p, i) => ['upsert', 'photo', p.id, i + 1, p]));
  const before = JSON.stringify(s.snapshot());
  assert.strictEqual(JSON.stringify(createStore(st, opts).snapshot()), before);
});

test('default migration handles path-only and thumb-only records and is reload-idempotent with optional opts', () => {
  for (const opts of [undefined, {}, { legacyBgMigration: undefined }]) {
    const st = memoryStorage();
    st.set('ca.v1.photos', [
      { id: 'path', path: '/theme/starry/backgrounds/bg-04.jpg', thumb: '/user/thumb.jpg' },
      { id: 'thumb', path: '/user/photo.jpg', thumb: '/theme/starry/backgrounds/bg-05.jpg' },
      { id: 'opt', path: '/theme/starry/backgrounds/opt/bg-01.jpg', thumb: null }
    ]);
    const s = createStore(st, opts);
    assert.deepStrictEqual(s.snapshot().photos, [
      { id: 'path', path: '/theme/starry/backgrounds/opt/bg-04.jpg', thumb: '/user/thumb.jpg' },
      { id: 'thumb', path: '/user/photo.jpg', thumb: '/theme/starry/backgrounds/opt/bg-05.jpg' },
      { id: 'opt', path: '/theme/starry/backgrounds/opt/bg-01.jpg', thumb: null }
    ]);
    assert.deepStrictEqual(s.takeOutbox().map(o => [o.id, o.payload.path, o.payload.thumb]), s.snapshot().photos.slice(0, 2).map(p => [p.id, p.path, p.thumb]));
    assert.strictEqual(s.snapshot().seq, 2);
    const before = JSON.stringify(s.snapshot());
    assert.strictEqual(JSON.stringify(createStore(st, opts).snapshot()), before);
  }
});

test('album + photos lifecycle', () => {
  const s = fresh();
  const album = s.createAlbum({ title: '测试夹' });
  const photos = s.addPhotos(album.id, [
    { path: '/a.jpg', caption: '甲', takenAt: '2026-01-02T10:00:00' },
    { path: '/b.jpg', caption: '乙', takenAt: '2026-01-03T10:00:00' }
  ]);
  assert.strictEqual(photos.length, 2);
  assert.strictEqual(album.coverId, photos[0].id);
  assert.strictEqual(s.albumPhotos(album.id).length, 2);
  assert.strictEqual(s.livePhotos().length, 2);
});

test('photo optional variants survive addPhoto and are exposed through book/gallery views', () => {
  const s = fresh();
  const album = s.createAlbum({ title: '变体' });
  const [p] = s.addPhotos(album.id, [{
    path: '/orig.jpg',
    thumb: '/960.jpg',
    thumb320: '/320.jpg',
    thumb480: '/480.jpg',
    compPath: '/1920.jpg'
  }]);
  assert.strictEqual(p.thumb320, '/320.jpg');
  assert.strictEqual(p.thumb480, '/480.jpg');
  assert.strictEqual(p.compPath, '/1920.jpg');
  s.updatePhoto(p.id, { thumb320: '/320b.jpg' });
  assert.strictEqual(s.photoById(p.id).thumb320, '/320b.jpg');
});

test('patchLocalPhoto updates cache paths without queuing a sync op', () => {
  const s = fresh();
  const album = s.createAlbum({ title: 'local' });
  const [p] = s.addPhotos(album.id, [{ path: '/orig.jpg', thumb: '/thumb.jpg' }]);
  const before = s.takeOutbox(1000).length;
  const updated = s.patchLocalPhoto(p.id, { path: '/cache/comp.jpg', thumb: '/cache/thumb.jpg' });
  assert.strictEqual(updated.path, '/cache/comp.jpg');
  assert.strictEqual(s.photoById(p.id).thumb, '/cache/thumb.jpg');
  assert.strictEqual(s.takeOutbox(1000).length, before, 'local cache paths must not enter outbox');
  assert.strictEqual(s.patchLocalPhoto('missing', {}), null);
});

test('soft delete, restore, purge', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  s.deletePhoto(p.id);
  assert.strictEqual(s.livePhotos().length, 0);
  assert.strictEqual(s.deletedPhotos().length, 1);
  s.restorePhoto(p.id);
  assert.strictEqual(s.livePhotos().length, 1);
  s.deletePhoto(p.id);
  s.purgePhoto(p.id);
  assert.strictEqual(s.deletedPhotos().length, 0);
  assert.strictEqual(s.photoById(p.id), null);
});

test('deleteAlbum emits per-photo delete ops and stamps deletedAt', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p1, p2] = s.addPhotos(album.id, [{ path: '/a.jpg' }, { path: '/b.jpg' }]);
  s.ackOutbox(s.takeOutbox(100).map((o) => o.opId));
  s.deleteAlbum(album.id);
  const ops = s.takeOutbox(100);
  const albumDel = ops.filter((o) => o.entity === 'album' && o.op === 'delete');
  const photoDels = ops.filter((o) => o.entity === 'photo' && o.op === 'delete');
  assert.strictEqual(albumDel.length, 1);
  assert.deepStrictEqual(photoDels.map((o) => o.id).sort(), [p1.id, p2.id].sort(), 'every album photo must emit a delete op');
  assert.strictEqual(s.livePhotos().length, 0);
  assert.ok(s.deletedPhotos().every((p) => typeof p.deletedAt === 'number'), 'cascaded photos need deletedAt for trash sorting');
});

test('restoreAlbum brings back the same record and queues an upsert, refusing unknown or live albums', () => {
  const s = fresh();
  const album = s.createAlbum({ title: '整夹撤销', order: 0.42 });
  const [p1, p2] = s.addPhotos(album.id, [{ path: '/a.jpg' }, { path: '/b.jpg' }]);
  s.deletePhoto(p2.id);
  s.deleteAlbum(album.id);
  assert.strictEqual(s.ropeAlbums().length, 0);
  const queued = s.takeOutbox(1000).length;
  assert.strictEqual(s.restoreAlbum('al-missing'), null, 'unknown id refuses');
  const live = s.createAlbum({ title: '未删除' });
  assert.strictEqual(s.restoreAlbum(live.id), null, 'live album refuses');
  assert.strictEqual(s.takeOutbox(1000).length, queued + 1, 'only the createAlbum op queued, refusals are silent no-ops');
  const back = s.restoreAlbum(album.id);
  assert.strictEqual(back.id, album.id, 'same id, not a replacement record');
  assert.strictEqual(back.isDeleted, false);
  assert.strictEqual(back.order, 0.42, 'rope position preserved');
  assert.deepStrictEqual(s.ropeAlbums().map((a) => a.id), [album.id, live.id], 'restored clip keeps its 0.42 order ahead of the live one');
  const ops = s.takeOutbox(1000).filter((o) => o.entity === 'album' && o.id === album.id);
  assert.strictEqual(ops[ops.length - 1].op, 'upsert');
  assert.strictEqual(ops[ops.length - 1].payload.isDeleted, false);
  // 照片不随相册自动复活：调用方按删除前的存活名单精确 restorePhoto
  assert.strictEqual(s.photoById(p1.id).isDeleted, true);
  s.restorePhoto(p1.id);
  assert.strictEqual(s.albumPhotos(album.id).length, 1);
  assert.strictEqual(s.photoById(p2.id).isDeleted, true, 'individually deleted photo stays in trash');
});

test('remote album delete cascades local live photos', () => {
  const s = fresh();
  const album = s.createAlbum({});
  s.addPhotos(album.id, [{ path: '/a.jpg' }, { path: '/b.jpg' }]);
  s.applyRemote([{ seq: 11, entity: 'album', id: album.id, op: 'delete', payload: null }]);
  assert.strictEqual(s.albumById(album.id).isDeleted, true);
  assert.strictEqual(s.livePhotos().length, 0, 'album delete must hide its photos on the partner device');
  assert.ok(s.deletedPhotos().every((p) => typeof p.deletedAt === 'number'));
});

test('remote purge removes photo, interactions and album cover', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg', thumb: '/a-thumb.jpg' }]);
  assert.strictEqual(album.coverId, p.id);
  s.toggleLike(p.id, 'u-her');
  s.addComment(p.id, '好看');
  s.applyRemote([
    { seq: 1, entity: 'comment', id: 'cm-1', op: 'upsert', payload: { id: 'cm-1', photoId: p.id, authorId: 'u-her', authorName: '她', body: '远程评论', isDeleted: false, createdAt: 1 } },
    { seq: 2, entity: 'photo', id: p.id, op: 'purge', payload: null }
  ]);
  assert.strictEqual(s.photoById(p.id), null, 'purge must remove the record, not soft delete it');
  assert.strictEqual(s.deletedPhotos().length, 0, 'purged photo must not stay in trash');
  assert.strictEqual(s.snapshot().comments.filter((c) => c.photoId === p.id).length, 0);
  assert.strictEqual(s.snapshot().likes.filter((l) => l.photoId === p.id).length, 0);
  assert.strictEqual(s.albumById(album.id).coverId, null);
  assert.strictEqual(s.snapshot().cursor, 2);
});

test('likes are unique per user and toggle', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  assert.strictEqual(s.toggleLike(p.id, 'u1'), true);
  assert.strictEqual(s.toggleLike(p.id, 'u1'), false);
  assert.strictEqual(s.toggleLike(p.id, 'u1'), true);
  s.toggleLike(p.id, 'u2');
  assert.strictEqual(s.likeCount(p.id), 2);
  assert.strictEqual(s.likedBy(p.id, 'u2'), true);
});

test('like delete carries payload and remote delete tolerates null payload', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  s.toggleLike(p.id, 'u-her');
  s.toggleLike(p.id, 'u-her');
  const del = s.takeOutbox(100).filter((o) => o.entity === 'like' && o.op === 'delete').pop();
  assert.deepStrictEqual(del.payload, { photoId: p.id, userId: 'u-her' }, 'like delete must carry photoId/userId');

  s.toggleLike(p.id, 'u-her');
  s.applyRemote([{ seq: 2, entity: 'like', id: p.id + ':u-her', op: 'delete', payload: { photoId: p.id, userId: 'u-her' } }]);
  assert.strictEqual(s.likeCount(p.id), 0, 'payload delete must remove the like');

  s.toggleLike(p.id, 'u-her');
  s.applyRemote([{ seq: 3, entity: 'like', id: p.id + ':u-her', op: 'delete', payload: null }]);
  assert.strictEqual(s.likeCount(p.id), 0, 'null payload delete must fall back to id parsing');

  s.toggleLike(p.id, 'u-her');
  s.applyRemote([{ seq: 4, entity: 'like', id: p.id + ':u-her', op: 'upsert', payload: { photoId: p.id, userId: 'u-her' } }]);
  assert.strictEqual(s.likeCount(p.id), 1, 'remote like upsert must be idempotent');
});

test('comments add and delete own', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const c = s.addComment(p.id, '  好看  ');
  assert.strictEqual(c.body, '好看');
  assert.strictEqual(s.addComment(p.id, '   '), null);
  s.deleteComment(c.id);
  assert.strictEqual(s.commentsFor(p.id).length, 0);
});

test('tags and notes', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  s.addTag(p.id, '海边');
  s.addTag(p.id, '海边');
  s.addTag(p.id, ' ');
  assert.deepStrictEqual(s.photoById(p.id).tags, ['海边']);
  s.removeTag(p.id, '海边');
  assert.deepStrictEqual(s.photoById(p.id).tags, []);
  s.updatePhoto(p.id, { note: '风很大' });
  assert.strictEqual(s.photoById(p.id).note, '风很大');
});

test('outbox records mutations and ack drains', () => {
  const s = fresh();
  const album = s.createAlbum({});
  s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const ops = s.takeOutbox(100);
  assert.ok(ops.length >= 2);
  assert.ok(ops.every((o) => o.opId && o.seq > 0));
  s.ackOutbox(ops.map((o) => o.opId));
  assert.strictEqual(s.takeOutbox(100).length, 0);
});

test('setMeta shares only bgId/togetherSince/profiles and keeps device-local fields out of outbox', () => {
  const s = fresh();
  s.setMeta({
    token: 'local-secret',
    serverUrl: 'http://pc',
    openid: 'oid-local',
    loggedOut: false,
    onboarded: true,
    pendingInviteCode: '123456',
    partnerId: 'u-p',
    me: { id: 'u-me', name: '我', avatar: '/usr/ca-photos/me.png' },
    partner: { id: 'u-her', name: '她' }
  });
  assert.strictEqual(s.takeOutbox(100).length, 0, 'device-local fields must never enqueue sync ops');
  s.setMeta({ bgId: 'bg-03' });
  let ops = s.takeOutbox(100);
  assert.strictEqual(ops.length, 1);
  assert.deepStrictEqual(ops[0].payload, { bgId: 'bg-03' });
  ackAll(s);
  s.setMeta({ togetherSince: '2025-05-20' });
  ops = s.takeOutbox(100);
  assert.strictEqual(ops.length, 1);
  assert.deepStrictEqual(ops[0].payload, { togetherSince: '2025-05-20' });
  ackAll(s);
  s.setMeta({
    profiles: {
      'u-a': { name: ' 小美 ', avatar: 'https://x/a.png', evil: 'x' },
      'u-b': { name: '阿明', avatar: '/usr/ca-photos/local.png' },
      'bad key': { name: 'x' },
      'u-c': 'not-object',
      'u-d': { name: 'x'.repeat(41) },
      'u-e': { avatar: 'javascript:alert(1)', name: 'E' }
    }
  });
  ops = s.takeOutbox(100);
  assert.strictEqual(ops.length, 1);
  assert.deepStrictEqual(ops[0].payload, {
    profiles: {
      'u-a': { name: '小美', avatar: 'https://x/a.png' },
      'u-b': { name: '阿明' },
      'u-e': { name: 'E' }
    }
  });
  const dump = JSON.stringify(ops[0].payload);
  assert.strictEqual(dump.includes('ca-photos'), false, 'local avatar path must not leak into outbox');
  assert.strictEqual(dump.includes('evil'), false, 'unknown fields must be stripped from profiles');
  assert.strictEqual(dump.includes('local-secret') || dump.includes('oid-local') || dump.includes('http://pc'), false, 'device secrets never enter shared meta');
  ackAll(s);
  s.setMeta({ togetherSince: '2026-02-30' });
  assert.strictEqual(s.snapshot().meta.togetherSince, '2025-05-20', 'invalid calendar dates must be rejected');
  assert.strictEqual(s.takeOutbox(100).length, 0);
  const nine = {};
  for (let i = 0; i < 9; i++) nine['u-' + i] = { name: 'n' + i };
  const profilesBefore = JSON.stringify(s.snapshot().meta.profiles);
  s.setMeta({ profiles: nine });
  assert.strictEqual(s.takeOutbox(100).length, 0, 'oversized profiles must not enqueue meta ops');
  assert.strictEqual(JSON.stringify(s.snapshot().meta.profiles), profilesBefore, 'invalid profiles must not corrupt local state');
  s.applyRemote([
    { seq: 1, entity: 'meta', id: 'meta', op: 'upsert', payload: { token: 'remote-secret', bgId: 'bg-04' } }
  ]);
  assert.strictEqual(s.snapshot().meta.token, 'local-secret');
  assert.strictEqual(s.snapshot().meta.bgId, 'bg-04');
});

test('applyRemote meta merges profiles by key and never overwrites local identity or device fields', () => {
  const s = fresh();
  s.setMeta({
    token: 'tk-local',
    serverUrl: 'http://local',
    coupleId: 'c-local',
    partnerId: 'u-partner',
    onboarded: true,
    pendingInviteCode: '654321',
    openid: 'oid-local',
    me: { id: 'u-me', name: '小美', avatar: '/usr/ca-photos/me.png' },
    partner: { id: 'u-her', name: '她', avatar: '/usr/ca-photos/partner.png' },
    togetherSince: '2022-02-22',
    profiles: { 'u-x': { name: '旧名', avatar: 'https://x/old.png' } }
  });
  ackAll(s);
  const outboxBefore = s.snapshot().outbox.length;
  s.applyRemote([
    {
      seq: 1,
      entity: 'meta',
      id: 'meta',
      op: 'upsert',
      payload: {
        bgId: 'bg-09',
        togetherSince: '2023-05-20',
        profiles: {
          'u-x': { name: '新名', evil: 1 },
          'u-y': { name: 'TA 名', avatar: '/usr/ca-photos/local.png', token: 'x' }
        },
        token: 'remote-secret',
        serverUrl: 'http://remote',
        coupleId: 'c-remote',
        partnerId: 'u-evil',
        onboarded: false,
        pendingInviteCode: '000000',
        me: { id: 'u-evil', name: '黑' },
        partner: { id: 'u-evil2', name: '黑2' },
        openid: 'oid-remote'
      }
    }
  ]);
  const meta = s.snapshot().meta;
  assert.strictEqual(meta.bgId, 'bg-09');
  assert.strictEqual(meta.togetherSince, '2023-05-20');
  assert.deepStrictEqual(meta.profiles, {
    'u-x': { name: '新名', avatar: 'https://x/old.png' },
    'u-y': { name: 'TA 名' }
  }, 'profiles merge per key, strip unknown fields and non-http avatars');
  assert.strictEqual(meta.token, 'tk-local');
  assert.strictEqual(meta.serverUrl, 'http://local');
  assert.strictEqual(meta.coupleId, 'c-local');
  assert.strictEqual(meta.partnerId, 'u-partner');
  assert.strictEqual(meta.onboarded, true);
  assert.strictEqual(meta.pendingInviteCode, '654321');
  assert.strictEqual(meta.openid, 'oid-local');
  assert.deepStrictEqual(meta.me, { id: 'u-me', name: '小美', avatar: '/usr/ca-photos/me.png' });
  assert.deepStrictEqual(meta.partner, { id: 'u-her', name: '她', avatar: '/usr/ca-photos/partner.png' });
  assert.strictEqual(JSON.stringify(meta).includes('remote-secret'), false);
  assert.strictEqual(s.snapshot().outbox.length, outboxBefore, 'applyRemote must never enqueue outbox ops');

  s.applyRemote([
    { seq: 2, entity: 'meta', id: 'meta', op: 'upsert', payload: { togetherSince: '2026-02-30', profiles: 'not-an-object' } }
  ]);
  assert.strictEqual(meta.togetherSince, '2023-05-20', 'invalid calendar date must be ignored');
  assert.deepStrictEqual(meta.profiles['u-x'], { name: '新名', avatar: 'https://x/old.png' });
  assert.strictEqual(s.snapshot().cursor, 2);

  const nine = {};
  for (let i = 0; i < 9; i++) nine['u-' + i] = { name: 'n' + i };
  s.applyRemote([
    { seq: 3, entity: 'meta', id: 'meta', op: 'upsert', payload: { profiles: nine } }
  ]);
  assert.deepStrictEqual(meta.profiles['u-x'], { name: '新名', avatar: 'https://x/old.png' }, 'oversized profiles must be rejected');
  assert.strictEqual(Object.keys(meta.profiles).length, 2);
});

test('applyRemote merges and advances cursor', () => {
  const s = fresh();
  s.applyRemote([
    { seq: 5, entity: 'album', id: 'al-x', op: 'upsert', payload: { id: 'al-x', title: '远程夹', isDeleted: false, order: 0.3, onRope: true } },
    { seq: 6, entity: 'photo', id: 'ph-x', op: 'upsert', payload: { id: 'ph-x', albumId: 'al-x', path: '/x.jpg', isDeleted: false, tags: [], takenAt: 1 } }
  ]);
  assert.strictEqual(s.snapshot().cursor, 6);
  assert.strictEqual(s.albumById('al-x').title, '远程夹');
  assert.strictEqual(s.livePhotos().length, 1);
  s.applyRemote([{ seq: 7, entity: 'photo', id: 'ph-x', op: 'delete' }]);
  assert.strictEqual(s.livePhotos().length, 0);
});

test('applyRemote keeps local file paths when payload carries remote metadata only', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/local/a.jpg', thumb: '/local/a-thumb.jpg' }]);
  s.applyRemote([
    {
      seq: 9,
      entity: 'photo',
      id: p.id,
      op: 'upsert',
      payload: { id: p.id, albumId: album.id, path: '', thumb: '', caption: '远程标题', tags: [], isDeleted: false }
    }
  ]);
  const local = s.photoById(p.id);
  assert.strictEqual(local.path, '/local/a.jpg');
  assert.strictEqual(local.thumb, '/local/a-thumb.jpg');
  assert.strictEqual(local.caption, '远程标题');
});

test('persistence across store instances', () => {
  const storage = memoryStorage();
  const a = createStore(storage);
  const album = a.createAlbum({ title: '持久化' });
  a.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const b = createStore(storage);
  assert.strictEqual(b.liveAlbums().length, 1);
  assert.strictEqual(b.livePhotos().length, 1);
});

test('seedDemo is idempotent, populated with sample content and never queues ops', () => {
  const s = fresh();
  assert.strictEqual(s.seedDemo(), true);
  assert.strictEqual(s.seedDemo(), false);
  const snap = s.snapshot();
  const albums = s.liveAlbums();
  const photos = s.livePhotos();
  assert.deepStrictEqual(albums.map((a) => a.title), ['第一次旅行 · 海边', '日常碎片 · 十一月']);
  assert.ok(albums.every((a) => a.sample === true));
  assert.ok(photos.length === 5);
  assert.ok(photos.every((p) => p.path.indexOf('/theme/starry/backgrounds/opt/') === 0));
  assert.ok(photos.every((p) => p.sample === true));
  assert.ok(photos.some((p) => p.caption === '趴在一起看海的那天' && p.note.length > 0 && p.favorite === true));
  assert.ok(snap.comments.length === 3 && snap.comments.every((c) => c.sample === true));
  assert.ok(snap.comments.some((c) => c.body === '明天也要一起刷牙' && c.authorId === 'u-her'));
  assert.ok(snap.likes.length === 3 && snap.likes.every((l) => l.sample === true));
  assert.ok(snap.likes.some((l) => l.photoId === photos[0].id && l.userId === 'u-me'));
  assert.deepStrictEqual(snap.outbox, []);
  assert.strictEqual(snap.seq, 0);
  assert.strictEqual(snap.meta.seeded, true);
  assert.strictEqual(snap.meta.lastAlbumId, albums[0].id);
});

test('rope ordering and unclip', () => {
  const s = fresh();
  const a1 = s.createAlbum({ order: 0.2 });
  const a2 = s.createAlbum({ order: 0.6 });
  assert.deepStrictEqual(s.ropeAlbums().map((a) => a.id), [a1.id, a2.id]);
  s.setAlbumOrder(a2.id, 0.1);
  assert.deepStrictEqual(s.ropeAlbums().map((a) => a.id), [a2.id, a1.id]);
  s.setAlbumOnRope(a1.id, false);
  assert.strictEqual(s.ropeAlbums().length, 1);
  assert.strictEqual(s.liveAlbums().length, 2);
});

test('month groups sort desc', () => {
  const s = fresh();
  const album = s.createAlbum({});
  s.addPhotos(album.id, [
    { path: '/1.jpg', takenAt: '2026-01-05T10:00:00' },
    { path: '/2.jpg', takenAt: '2026-03-05T10:00:00' },
    { path: '/3.jpg', takenAt: '2026-03-20T10:00:00' }
  ]);
  const groups = s.groups();
  assert.strictEqual(groups[0].key, '2026-03');
  assert.strictEqual(groups[0].items.length, 2);
  assert.strictEqual(groups[1].key, '2026-01');
});

test('addPhotos keeps an optional compPath and omits it for legacy items', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [withComp, withoutComp] = s.addPhotos(album.id, [
    { path: '/a.jpg', compPath: '/a-comp.jpg' },
    { path: '/b.jpg' }
  ]);
  assert.strictEqual(withComp.compPath, '/a-comp.jpg');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(withoutComp, 'compPath'), false);
});

test('addPhotos stores media kind and duration with image default', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [img] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  assert.strictEqual(img.media, 'image');
  assert.strictEqual(img.duration, 0);
  const [vid] = s.addPhotos(album.id, [{ path: '/b.mp4', media: 'video', duration: 12.5, thumb: '/b-poster.jpg' }]);
  assert.strictEqual(vid.media, 'video');
  assert.strictEqual(vid.duration, 12.5);
  const [gif] = s.addPhotos(album.id, [{ path: '/c.gif', media: 'gif' }]);
  assert.strictEqual(gif.media, 'gif');
  assert.strictEqual(s.photoById(vid.id).media, 'video');
  assert.strictEqual(s.photoById(vid.id).duration, 12.5);
});

test('addPhotos rejects unknown album (failure arm)', () => {
  const s = fresh();
  assert.deepStrictEqual(s.addPhotos('no-such-album', [{ path: '/a.jpg', media: 'video' }]), []);
});

test('addPhotos rejects a soft-deleted album without creating records or outbox ops (failure arm)', () => {
  const s = fresh();
  const album = s.createAlbum({ title: '已删' });
  s.deleteAlbum(album.id);
  const outboxBefore = s.takeOutbox(1000).length;
  const photosBefore = s.snapshot().photos.length;
  assert.deepStrictEqual(s.addPhotos(album.id, [{ path: '/a.jpg', media: 'image' }]), []);
  assert.strictEqual(s.snapshot().photos.length, photosBefore, 'no photo created for a deleted album');
  assert.strictEqual(s.takeOutbox(1000).length, outboxBefore, 'no outbox op emitted');
  assert.strictEqual(s.albumPhotos(album.id).length, 0);
});

test('wishes lifecycle and checkin uniqueness', () => {
  const s = fresh();
  const w = s.addWish({ title: '去看海' });
  assert.strictEqual(s.wishes().length, 1);
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  s.completeWish(w.id, p.id);
  assert.strictEqual(s.wishes()[0].status, 'done');
  assert.strictEqual(s.wishes()[0].donePhotoId, p.id);
  s.addCheckin('2026-11-14', '打卡', null);
  assert.throws(() => s.addCheckin('2026-11-14', '重复', null));
  assert.strictEqual(s.checkinMonth('2026-11').length, 1);
  assert.ok(s.snapshot().outbox.some((o) => o.entity === 'wish' && o.op === 'upsert'), 'wish mutation goes through outbox');
  assert.ok(s.snapshot().outbox.some((o) => o.entity === 'checkin' && o.op === 'upsert'), 'checkin goes through outbox');
});

test('applyRemote merges anniversary, wish and checkin changes', () => {
  const s = fresh();
  s.applyRemote([
    { seq: 1, entity: 'anniversary', id: 'an-1', op: 'upsert', payload: { id: 'an-1', title: '在一起', date: '2022-02-22', repeatYearly: true } },
    { seq: 2, entity: 'wish', id: 'wi-1', op: 'upsert', payload: { id: 'wi-1', title: '去看海', status: 'wish' } },
    { seq: 3, entity: 'checkin', id: 'ck-1', op: 'upsert', payload: { id: 'ck-1', date: '2026-11-01', note: '打卡', createdBy: 'u-her' } }
  ]);
  assert.strictEqual(s.anniversaries().length, 1);
  assert.strictEqual(s.anniversaries()[0].title, '在一起');
  assert.strictEqual(s.wishes().length, 1);
  assert.strictEqual(s.wishes()[0].title, '去看海');
  assert.strictEqual(s.checkinMonth('2026-11').length, 1);

  s.applyRemote([
    { seq: 4, entity: 'wish', id: 'wi-1', op: 'delete', payload: null },
    { seq: 5, entity: 'anniversary', id: 'an-1', op: 'delete', payload: null },
    { seq: 6, entity: 'checkin', id: 'ck-1', op: 'upsert', payload: { note: '改成晚上' } }
  ]);
  assert.strictEqual(s.wishes().length, 0, 'remote wish delete must hide it');
  assert.strictEqual(s.anniversaries().length, 0, 'remote anniversary delete must remove it');
  assert.strictEqual(s.checkinMonth('2026-11')[0].note, '改成晚上', 'partial payload merges');
  assert.strictEqual(s.checkinMonth('2026-11')[0].date, '2026-11-01');
});

test('origStatus transitions', () => {
  const s = fresh();
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  assert.strictEqual(p.origStatus, 'pending');
  s.updatePhoto(p.id, { origStatus: 'done', origPath: '/orig.jpg' });
  assert.strictEqual(s.photoById(p.id).origStatus, 'done');
});

test('load migrates legacy background source paths to opt and syncs via outbox', () => {
  const st = memoryStorage();
  st.set('ca.v1.meta', { seeded: true });
  st.set('ca.v1.photos', [{ id: 'p-legacy', path: '/theme/starry/backgrounds/bg-04.jpg', thumb: '/theme/starry/backgrounds/bg-04.jpg', media: 'image', duration: 0 }]);
  const s = createStore(st);
  const p = s.photoById('p-legacy');
  assert.strictEqual(p.path, '/theme/starry/backgrounds/opt/bg-04.jpg');
  assert.strictEqual(p.thumb, '/theme/starry/backgrounds/opt/bg-04.jpg');
  assert.ok(s.snapshot().outbox.some((o) => o.entity === 'photo' && o.id === 'p-legacy' && o.payload.path === '/theme/starry/backgrounds/opt/bg-04.jpg'), 'migration must go through outbox');
  assert.strictEqual(st.get('ca.v1.photos')[0].path, '/theme/starry/backgrounds/opt/bg-04.jpg');
});

test('load keeps user file paths untouched (no over-migration)', () => {
  const st = memoryStorage();
  st.set('ca.v1.photos', [{ id: 'p-user', path: '/user/a.jpg', thumb: '/user/a.jpg' }]);
  const s = createStore(st);
  assert.strictEqual(s.photoById('p-user').path, '/user/a.jpg');
  assert.strictEqual(s.snapshot().outbox.length, 0);
});

test('new albums take the largest free gap instead of piling at the end', () => {
  const s = fresh();
  for (let i = 0; i < 6; i++) s.createAlbum({});
  const orders = s.ropeAlbums().map((a) => a.order);
  assert.strictEqual(new Set(orders).size, 6, 'every clip needs its own spot on the rope');
  for (let i = 1; i < orders.length; i++) {
    assert.ok(orders[i] - orders[i - 1] > 0.05, 'neighbouring clips must stay apart');
  }
  assert.ok(orders[0] > 0 && orders[orders.length - 1] < 1);
});

test('load spreads piled legacy rope orders once and syncs them', () => {
  const st = memoryStorage();
  st.set('ca.v1.albums', [
    { id: 'a1', title: '甲', order: 0.22, onRope: true, isDeleted: false },
    { id: 'a2', title: '乙', order: 0.92, onRope: true, isDeleted: false },
    { id: 'a3', title: '丙', order: 0.92, onRope: true, isDeleted: false },
    { id: 'a4', title: '丁', order: 0.92, onRope: true, isDeleted: false },
    { id: 'a5', title: '回收站', order: 0.92, onRope: true, isDeleted: true },
    { id: 'a6', title: '绳下', order: 0.92, onRope: false, isDeleted: false }
  ]);
  const s = createStore(st);
  assert.deepStrictEqual(s.ropeAlbums().map((a) => a.order), [0.2, 0.4, 0.6, 0.8]);
  assert.strictEqual(s.albumById('a5').order, 0.92, 'deleted albums must not be migrated');
  assert.strictEqual(s.albumById('a6').order, 0.92, 'off-rope albums must not be migrated');
  assert.ok(s.snapshot().outbox.some((o) => o.entity === 'album' && o.id === 'a3'), 'migration must go through outbox');
  const seqAfter = s.snapshot().seq;
  const s2 = createStore(st);
  assert.strictEqual(s2.snapshot().seq, seqAfter, 'migration must not run a second time');
  assert.deepStrictEqual(s2.ropeAlbums().map((a) => a.order), [0.2, 0.4, 0.6, 0.8]);
});

test('load leaves distinct rope orders untouched', () => {
  const st = memoryStorage();
  st.set('ca.v1.albums', [
    { id: 'a1', title: '甲', order: 0.2, onRope: true, isDeleted: false },
    { id: 'a2', title: '乙', order: 0.6, onRope: true, isDeleted: false }
  ]);
  const s = createStore(st);
  assert.deepStrictEqual(s.ropeAlbums().map((a) => a.order), [0.2, 0.6]);
  assert.strictEqual(s.snapshot().outbox.length, 0);
});

test('nextAlbumTitle keeps the date title unique across live albums only', () => {
  const s = createStore(memoryStorage());
  const fixed = new Date(2026, 10, 21, 10, 0, 0).getTime();
  assert.strictEqual(s.nextAlbumTitle(fixed), '回忆 · 2026-11-21');
  const a = s.createAlbum({ title: s.nextAlbumTitle(fixed), order: 0.2 });
  assert.strictEqual(s.nextAlbumTitle(fixed), '回忆 · 2026-11-21（2）');
  s.createAlbum({ title: s.nextAlbumTitle(fixed), order: 0.4 });
  assert.strictEqual(s.nextAlbumTitle(fixed), '回忆 · 2026-11-21（3）');
  s.deleteAlbum(a.id);
  assert.strictEqual(s.nextAlbumTitle(fixed), '回忆 · 2026-11-21', 'a deleted title frees its slot');
  const auto = s.createAlbum({ order: 0.6 });
  assert.match(auto.title, /^回忆 · \d{4}-\d{2}-\d{2}$/, 'createAlbum default goes through the same rule');
});

test('resetAll 归零全部状态且持久化后仍可重新播种', () => {
  const st = memoryStorage();
  const s = createStore(st, { legacyBgMigration: null });
  s.seedDemo(originalSeedSpec());
  assert.ok(s.livePhotos().length > 0);
  assert.deepStrictEqual(s.takeOutbox(), [], 'seeding before reset leaves an empty outbox');
  s.resetAll();
  const snap = s.snapshot();
  assert.deepStrictEqual(snap.albums, []);
  assert.deepStrictEqual(snap.photos, []);
  assert.deepStrictEqual(snap.comments, []);
  assert.deepStrictEqual(snap.likes, []);
  assert.deepStrictEqual(snap.anniversaries, []);
  assert.deepStrictEqual(snap.wishes, []);
  assert.deepStrictEqual(snap.checkins, []);
  assert.deepStrictEqual(snap.outbox, []);
  assert.deepStrictEqual(snap.failed, []);
  assert.strictEqual(snap.seq, 0);
  assert.strictEqual(snap.cursor, 0);
  assert.deepStrictEqual(snap.ossPool, []);
  assert.strictEqual(snap.meta.seeded, false, '默认 meta 恢复未播种');
  assert.strictEqual(s.livePhotos().length, 0);
  const reloaded = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(reloaded.seedDemo(originalSeedSpec()), true, '归零已持久化，重载后可重新播种');
  assert.deepStrictEqual(reloaded.liveAlbums().map(a => a.title), ['海边', '日常']);
  assert.ok(reloaded.livePhotos().every(p => p.sample === true));
  assert.deepStrictEqual(reloaded.takeOutbox(), []);
  assert.strictEqual(reloaded.snapshot().seq, 0);
});

test('failed box stores rejected ops, survives reload and supports retry/discard', () => {
  const st = memoryStorage();
  const s = createStore(st, { legacyBgMigration: null });
  s.createAlbum({ title: '被拒绝' });
  const [op] = s.takeOutbox(100);
  assert.strictEqual(s.failOutbox([Object.assign({}, op, { error: 'ER_DATA_TOO_LONG' })]), 1);
  assert.strictEqual(s.snapshot().outbox.length, 0, 'failed op leaves the retry outbox');
  assert.strictEqual(s.snapshot().failed.length, 1);
  assert.strictEqual(s.failedOutbox()[0].opId, op.opId);
  assert.strictEqual(s.failedOutbox()[0].error, 'ER_DATA_TOO_LONG');

  const reloaded = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(reloaded.snapshot().failed.length, 1, 'failed box persists across reload');
  assert.strictEqual(reloaded.failedOutbox()[0].opId, op.opId);

  assert.strictEqual(reloaded.retryFailed(), 1, 'retry moves failed ops back to the outbox');
  const requeued = reloaded.takeOutbox(100);
  assert.strictEqual(requeued.length, 1);
  assert.strictEqual(requeued[0].opId, op.opId);
  assert.strictEqual('error' in requeued[0], false, 'failure metadata must not leak into pushed ops');
  assert.strictEqual(reloaded.snapshot().failed.length, 0);
  assert.strictEqual(reloaded.retryFailed(), 0, 'retry with empty box is a no-op');
  assert.strictEqual(reloaded.discardFailed([op.opId]), 0, 'discard with empty box is a no-op');

  reloaded.failOutbox([Object.assign({}, requeued[0], { error: 'invalid_op' })]);
  assert.strictEqual(reloaded.discardFailed([op.opId]), 1);
  assert.strictEqual(reloaded.snapshot().failed.length, 0);
  assert.strictEqual(createStore(st, { legacyBgMigration: null }).snapshot().failed.length, 0, 'discard persists');

  reloaded.createAlbum({ title: 'a' });
  reloaded.createAlbum({ title: 'b' });
  const two = reloaded.takeOutbox(100);
  reloaded.failOutbox(two.map((o) => Object.assign({}, o, { error: 'x' })));
  assert.strictEqual(reloaded.snapshot().failed.length, 2);
  assert.strictEqual(reloaded.retryFailed([two[0].opId]), 1, 'retry can target a single failed op');
  assert.deepStrictEqual(reloaded.takeOutbox(100).map((o) => o.opId), [two[0].opId]);
  assert.deepStrictEqual(reloaded.snapshot().failed.map((f) => f.opId), [two[1].opId]);
  assert.strictEqual(reloaded.discardFailed(), 1, 'discard without ids clears the whole box');
  assert.strictEqual(reloaded.snapshot().failed.length, 0);
});

function jsonStorage() {
  const map = new Map();
  return {
    get(key) {
      return map.has(key) ? JSON.parse(JSON.stringify(map.get(key))) : null;
    },
    set(key, value) {
      map.set(key, JSON.parse(JSON.stringify(value)));
    }
  };
}

function ackAll(s) {
  s.ackOutbox(s.takeOutbox(Number.MAX_SAFE_INTEGER).map((o) => o.opId));
}

test('retryFailed rebuilds a stale photo upsert from the current local entity after reload', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '夹' });
  const [photo] = s.addPhotos(album.id, [{ path: '/a.jpg', caption: '初始' }]);
  ackAll(s);

  s.updatePhoto(photo.id, { caption: 'A' });
  const [opA] = s.takeOutbox(10);
  assert.strictEqual(opA.entity, 'photo');
  assert.strictEqual(opA.payload.caption, 'A');
  assert.strictEqual(s.failOutbox([Object.assign({}, opA, { error: 'ER_LOCK_DEADLOCK' })]), 1);

  s.applyRemote([{ seq: 1, entity: 'photo', id: photo.id, op: 'upsert', payload: { caption: 'B' } }]);
  assert.strictEqual(s.photoById(photo.id).caption, 'B');

  const restarted = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(restarted.photoById(photo.id).caption, 'B');
  assert.strictEqual(restarted.snapshot().failed.length, 1);
  assert.strictEqual(restarted.snapshot().failed[0].payload.caption, 'A', 'failed snapshot keeps the payload that actually failed');
  assert.strictEqual(restarted.snapshot().outbox.length, 0, 'no newer op exists in the outbox');

  assert.strictEqual(restarted.retryFailed(), 1);
  const queued = restarted.takeOutbox(10);
  assert.strictEqual(queued.length, 1);
  assert.strictEqual(queued[0].opId, opA.opId, 'retry keeps the original opId');
  assert.strictEqual(queued[0].seq, opA.seq, 'retry keeps the original seq');
  assert.strictEqual(queued[0].payload.caption, 'B', 'replayed payload must carry the latest local edit, not the stale snapshot');
  assert.strictEqual(queued[0].payload.id, photo.id);
  assert.strictEqual(restarted.snapshot().failed.length, 0);
  const persisted = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(persisted.takeOutbox(10)[0].payload.caption, 'B', 'rebuilt op must be persisted');
});

test('retryFailed drops stale upserts superseded by newer outbox ops and keeps seq order', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '夹' });
  const [photo] = s.addPhotos(album.id, [{ path: '/a.jpg', caption: '初始' }]);
  ackAll(s);

  s.updatePhoto(photo.id, { caption: 'A' });
  const [opA] = s.takeOutbox(10);
  s.failOutbox([Object.assign({}, opA, { error: 'ER_LOCK_DEADLOCK' })]);
  s.updatePhoto(photo.id, { caption: 'B' });
  const [opB] = s.takeOutbox(10);
  assert.ok(opB.seq > opA.seq);

  const restarted = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(restarted.retryFailed(), 0, 'superseded failed upsert is dropped, not replayed');
  assert.strictEqual(restarted.snapshot().failed.length, 0, 'superseded entry leaves the failed box');
  const ops = restarted.takeOutbox(10);
  assert.deepStrictEqual(ops.map((o) => o.opId), [opB.opId], 'only the newer op survives');
  assert.strictEqual(ops[0].payload.caption, 'B', 'stale snapshot must not overwrite the newer edit');

  const st2 = jsonStorage();
  const s2 = createStore(st2, { legacyBgMigration: null });
  const album2 = s2.createAlbum({ title: '旧标题' });
  const [photo2] = s2.addPhotos(album2.id, [{ path: '/b.jpg', caption: '照片' }]);
  ackAll(s2);
  s2.renameAlbum(album2.id, '失败改名');
  const [opAlbum] = s2.takeOutbox(10);
  s2.failOutbox([Object.assign({}, opAlbum, { error: 'ER_LOCK_DEADLOCK' })]);
  s2.applyRemote([{ seq: 1, entity: 'album', id: album2.id, op: 'upsert', payload: { title: '远端改名' } }]);
  s2.updatePhoto(photo2.id, { caption: '新照片' });
  const [opPhoto] = s2.takeOutbox(10);
  assert.ok(opPhoto.seq > opAlbum.seq);

  const restarted2 = createStore(st2, { legacyBgMigration: null });
  assert.strictEqual(restarted2.retryFailed(), 1);
  const ordered = restarted2.takeOutbox(10);
  assert.deepStrictEqual(ordered.map((o) => o.opId), [opAlbum.opId, opPhoto.opId], 'requeued op must be merged by seq, not appended');
  assert.deepStrictEqual(ordered.map((o) => o.seq), [opAlbum.seq, opPhoto.seq]);
  assert.strictEqual(ordered[0].payload.title, '远端改名', 'album upsert is rebuilt from the current local album');
  assert.strictEqual(ordered[1].payload.caption, '新照片');
});

test('retryFailed drops stale upserts for deleted entities instead of resurrecting them', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '夹' });
  const [p1] = s.addPhotos(album.id, [{ path: '/1.jpg', caption: '甲' }]);
  const [p2] = s.addPhotos(album.id, [{ path: '/2.jpg', caption: '乙' }]);
  const comment = s.addComment(p2.id, '评论');
  const wish = s.addWish({ title: '愿望' });
  const anni = s.addAnniversary({ title: '纪念日', date: '2022-02-22' });
  const ck = s.addCheckin('2026-12-10', '打卡');
  s.toggleLike(p1.id, 'u-her');
  const ops = s.takeOutbox(Number.MAX_SAFE_INTEGER);
  assert.ok(ops.length >= 8);
  assert.ok(ops.every((o) => o.op === 'upsert'), 'setup only queues upserts');
  assert.strictEqual(s.failOutbox(ops.map((o) => Object.assign({}, o, { error: 'ER_LOCK_DEADLOCK' }))), ops.length);
  assert.strictEqual(s.snapshot().outbox.length, 0);

  s.applyRemote([
    { seq: 1, entity: 'photo', id: p1.id, op: 'purge', payload: null },
    { seq: 2, entity: 'photo', id: p2.id, op: 'delete', payload: null },
    { seq: 3, entity: 'album', id: album.id, op: 'delete', payload: null },
    { seq: 4, entity: 'comment', id: comment.id, op: 'delete', payload: null },
    { seq: 5, entity: 'wish', id: wish.id, op: 'delete', payload: null },
    { seq: 6, entity: 'anniversary', id: anni.id, op: 'delete', payload: null },
    { seq: 7, entity: 'checkin', id: ck.id, op: 'delete', payload: null },
    { seq: 8, entity: 'like', id: p1.id + ':u-her', op: 'delete', payload: null }
  ]);

  const restarted = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(restarted.snapshot().failed.length, ops.length);
  assert.strictEqual(restarted.retryFailed(), 0, 'deleted entities must not be replayed from stale failed upserts');
  assert.strictEqual(restarted.snapshot().failed.length, 0);
  assert.strictEqual(restarted.snapshot().outbox.length, 0, 'no stale upsert may be resurrected into the outbox');
  assert.strictEqual(restarted.photoById(p1.id), null, 'purged photo stays gone');
  assert.strictEqual(restarted.photoById(p2.id).isDeleted, true, 'soft-deleted photo stays deleted');
  assert.strictEqual(restarted.albumById(album.id).isDeleted, true);
  assert.strictEqual(restarted.snapshot().comments.find((c) => c.id === comment.id).isDeleted, true);
  assert.strictEqual(restarted.snapshot().wishes.find((w) => w.id === wish.id).isDeleted, true);
  assert.strictEqual(restarted.snapshot().anniversaries.length, 0);
  assert.strictEqual(restarted.snapshot().checkins.length, 0);
  assert.strictEqual(restarted.snapshot().likes.length, 0);

  const persisted = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(persisted.snapshot().failed.length, 0, 'dropped stale upserts must not come back after reload');
  assert.strictEqual(persisted.snapshot().outbox.length, 0);
  assert.strictEqual(persisted.photoById(p1.id), null);
});

test('retryFailed rebuilds meta from current shared keys and never leaks local secrets', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  s.setMeta({ bgId: 'bg-03' });
  const [opMeta] = s.takeOutbox(10);
  assert.deepStrictEqual(opMeta.payload, { bgId: 'bg-03' });
  s.failOutbox([Object.assign({}, opMeta, { error: 'ER_LOCK_DEADLOCK' })]);

  s.applyRemote([{ seq: 1, entity: 'meta', id: 'meta', op: 'upsert', payload: { bgId: 'bg-05' } }]);
  s.setMeta({ token: 'tk-local-secret', serverUrl: 'http://local-secret', coupleId: 'c-secret' });

  const restarted = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(restarted.snapshot().meta.bgId, 'bg-05');
  assert.strictEqual(restarted.snapshot().failed.length, 1);
  assert.strictEqual(restarted.retryFailed(), 1);
  const queued = restarted.takeOutbox(10);
  assert.strictEqual(queued.length, 1);
  assert.deepStrictEqual(queued[0].payload, { bgId: 'bg-05' }, 'meta retry must pick the current shared value');
  assert.deepStrictEqual(Object.keys(queued[0].payload), ['bgId']);

  restarted.failOutbox([{
    opId: 'op-legacy-meta',
    op: 'upsert',
    entity: 'meta',
    id: 'meta',
    payload: { bgId: 'bg-01', token: 'tk-snapshot-secret', serverUrl: 'http://snapshot-secret', sound: false },
    seq: 50,
    createdAt: 1,
    error: 'ER_DATA_TOO_LONG'
  }]);
  assert.strictEqual(restarted.retryFailed(), 1);
  const all = restarted.takeOutbox(10);
  assert.strictEqual(all.length, 2);
  assert.deepStrictEqual(all[1].payload, { bgId: 'bg-05' }, 'legacy leaky snapshot is rebuilt from shared keys only');
  assert.strictEqual(JSON.stringify(all).includes('secret'), false, 'token/serverUrl must never leak into retried meta ops');

  restarted.failOutbox([{
    opId: 'op-meta-local-only',
    op: 'upsert',
    entity: 'meta',
    id: 'meta',
    payload: { token: 'tk-only-secret', serverUrl: 'http://only-secret' },
    seq: 60,
    createdAt: 1,
    error: 'ER_DATA_TOO_LONG'
  }]);
  assert.strictEqual(restarted.retryFailed(), 0, 'meta payload without shared keys has nothing safe to replay');
  assert.strictEqual(restarted.snapshot().failed.length, 0);
  assert.strictEqual(restarted.snapshot().outbox.some((o) => o.opId === 'op-meta-local-only'), false);
  assert.strictEqual(JSON.stringify(restarted.snapshot().outbox).includes('only-secret'), false);
});

test('failed snapshots and retried payloads are deep copies isolated from later local edits', () => {
  const s = createStore(memoryStorage(), { legacyBgMigration: null });
  const album = s.createAlbum({ title: '原标题' });
  const [op] = s.takeOutbox(10);
  s.failOutbox([Object.assign({}, op, { error: 'ER_LOCK_DEADLOCK' })]);
  s.renameAlbum(album.id, '改后标题');
  assert.strictEqual(s.failedOutbox()[0].payload.title, '原标题', 'in-place entity edits must not rewrite the failure snapshot');

  const s2 = createStore(memoryStorage(), { legacyBgMigration: null });
  const album2 = s2.createAlbum({ title: '夹' });
  const [photo] = s2.addPhotos(album2.id, [{ path: '/a.jpg', caption: '初始' }]);
  ackAll(s2);
  s2.updatePhoto(photo.id, { caption: 'A' });
  const [opA] = s2.takeOutbox(10);
  s2.failOutbox([Object.assign({}, opA, { error: 'ER_LOCK_DEADLOCK' })]);
  s2.patchLocalPhoto(photo.id, { caption: 'B' });
  assert.strictEqual(s2.failedOutbox()[0].payload.caption, 'A', 'failed snapshot must stay at A after a local edit');
  assert.strictEqual(s2.retryFailed(), 1);
  const [retried] = s2.takeOutbox(10);
  assert.strictEqual(retried.payload.caption, 'B');
  s2.patchLocalPhoto(photo.id, { caption: 'C' });
  assert.strictEqual(s2.snapshot().outbox[0].payload.caption, 'B', 'retried payload is a snapshot copy, not the live entity reference');
});

test('retryFailed drops failed deletes once the entity is restored or re-liked', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '夹' });
  const [photo] = s.addPhotos(album.id, [{ path: '/a.jpg', caption: '甲' }]);
  s.toggleLike(photo.id, 'u-her');
  ackAll(s);

  s.deletePhoto(photo.id);
  s.toggleLike(photo.id, 'u-her');
  const deletes = s.takeOutbox(10);
  assert.deepStrictEqual(deletes.map((o) => o.op + ':' + o.entity), ['delete:photo', 'delete:like']);
  assert.strictEqual(s.failOutbox(deletes.map((o) => Object.assign({}, o, { error: 'ER_LOCK_DEADLOCK' }))), 2);

  s.restorePhoto(photo.id);
  s.toggleLike(photo.id, 'u-her');
  ackAll(s);
  assert.strictEqual(s.snapshot().outbox.length, 0);

  const restarted = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(restarted.snapshot().failed.length, 2);
  assert.strictEqual(restarted.retryFailed(), 0, 'restored photo and re-liked like must not replay stale deletes');
  assert.strictEqual(restarted.snapshot().failed.length, 0);
  assert.strictEqual(restarted.snapshot().outbox.length, 0, 'stale deletes must not re-enter the outbox');
  assert.strictEqual(restarted.photoById(photo.id).isDeleted, false);
  assert.strictEqual(restarted.likedBy(photo.id, 'u-her'), true);

  const st2 = jsonStorage();
  const s2 = createStore(st2, { legacyBgMigration: null });
  const album2 = s2.createAlbum({ title: '夹2' });
  const [pA, pB] = s2.addPhotos(album2.id, [{ path: '/b.jpg' }, { path: '/c.jpg' }]);
  const anni = s2.addAnniversary({ title: '纪念日', date: '2022-02-22' });
  s2.toggleLike(pB.id, 'u-her');
  ackAll(s2);

  s2.deletePhoto(pA.id);
  s2.deleteAnniversary(anni.id);
  s2.toggleLike(pB.id, 'u-her');
  const realDeletes = s2.takeOutbox(10);
  assert.deepStrictEqual(realDeletes.map((o) => o.op + ':' + o.entity), ['delete:photo', 'delete:anniversary', 'delete:like']);
  s2.failOutbox(realDeletes.map((o) => Object.assign({}, o, { error: 'ER_LOCK_DEADLOCK' })));

  const restarted2 = createStore(st2, { legacyBgMigration: null });
  assert.strictEqual(restarted2.retryFailed(), 3, 'deletes that were never undone still replay');
  const requeued = restarted2.takeOutbox(10);
  assert.deepStrictEqual(requeued.map((o) => o.op + ':' + o.entity), ['delete:photo', 'delete:anniversary', 'delete:like']);
  assert.deepStrictEqual(requeued.map((o) => o.opId), realDeletes.map((o) => o.opId));
});

test('retryFailed keeps meta keys not covered by newer meta ops and drops fully covered ones', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  s.setMeta({ togetherSince: '2025-05-20' });
  const [opDate] = s.takeOutbox(10);
  assert.deepStrictEqual(opDate.payload, { togetherSince: '2025-05-20' });
  s.failOutbox([Object.assign({}, opDate, { error: 'ER_LOCK_DEADLOCK' })]);

  s.setMeta({ bgId: 'bg-03' });
  const [opBg] = s.takeOutbox(10);
  assert.deepStrictEqual(opBg.payload, { bgId: 'bg-03' });

  const restarted = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(restarted.retryFailed(), 1, 'newer meta op with different keys must not supersede the failed one');
  const ops = restarted.takeOutbox(10);
  assert.deepStrictEqual(ops.map((o) => o.opId), [opDate.opId, opBg.opId], 'replayed meta op keeps seq order with the newer op');
  assert.deepStrictEqual(ops[0].payload, { togetherSince: '2025-05-20' });
  assert.deepStrictEqual(ops[1].payload, { bgId: 'bg-03' });
  assert.strictEqual(restarted.snapshot().failed.length, 0);

  const st2 = jsonStorage();
  const s2 = createStore(st2, { legacyBgMigration: null });
  s2.setMeta({ bgId: 'bg-02' });
  const [opOld] = s2.takeOutbox(10);
  s2.failOutbox([Object.assign({}, opOld, { error: 'ER_LOCK_DEADLOCK' })]);
  s2.setMeta({ bgId: 'bg-04', togetherSince: '2025-05-20' });
  const [opNew] = s2.takeOutbox(10);
  assert.deepStrictEqual(opNew.payload, { bgId: 'bg-04', togetherSince: '2025-05-20' });

  const restarted2 = createStore(st2, { legacyBgMigration: null });
  assert.strictEqual(restarted2.retryFailed(), 0, 'meta keys fully covered by a newer op may be dropped');
  assert.deepStrictEqual(restarted2.takeOutbox(10).map((o) => o.opId), [opNew.opId]);
  assert.strictEqual(restarted2.snapshot().failed.length, 0);
});

test('retryFailed and discardFailed treat an empty id array as a no-op instead of all', () => {
  const s = createStore(memoryStorage(), { legacyBgMigration: null });
  s.createAlbum({ title: 'a' });
  s.createAlbum({ title: 'b' });
  const ops = s.takeOutbox(10);
  s.failOutbox(ops.map((o) => Object.assign({}, o, { error: 'x' })));
  assert.strictEqual(s.snapshot().failed.length, 2);
  assert.strictEqual(s.retryFailed([]), 0, 'empty id list must not retry every failed op');
  assert.strictEqual(s.snapshot().failed.length, 2);
  assert.strictEqual(s.snapshot().outbox.length, 0);
  assert.strictEqual(s.discardFailed([]), 0, 'empty id list must not discard every failed op');
  assert.strictEqual(s.snapshot().failed.length, 2);
});

test('clearing profiles is a device-local meta update matching server pickSharedMeta', () => {
  const s = createStore(memoryStorage(), { legacyBgMigration: null });
  s.setMeta({ profiles: { 'u-old': { name: '旧名' } } });
  ackAll(s);
  s.setMeta({ profiles: {} });
  assert.deepStrictEqual(s.snapshot().meta.profiles, {});
  assert.strictEqual(s.snapshot().outbox.length, 0, 'empty profiles carry nothing shared and must not queue a meta op');
  s.setMeta({ profiles: {}, bgId: 'bg-03' });
  const ops = s.takeOutbox(10);
  assert.strictEqual(ops.length, 1);
  assert.deepStrictEqual(ops[0].payload, { bgId: 'bg-03' }, 'empty profiles must be dropped from a mixed shared patch');
});

test('sample photo and album edits stay local with zero outbox or seq', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(s.seedDemo(), true);
  const album = s.liveAlbums()[0];
  const photo = s.livePhotos()[0];
  const updated = s.updatePhoto(photo.id, { caption: '只在本机改文案', place: '只在本机改地点' });
  assert.strictEqual(updated.caption, '只在本机改文案');
  assert.strictEqual(updated.place, '只在本机改地点');
  assert.strictEqual(s.photoById(photo.id).caption, '只在本机改文案');
  assert.strictEqual(s.photoById(photo.id).place, '只在本机改地点');
  assert.strictEqual(s.photoById(photo.id).sample, true);
  s.addTag(photo.id, '只在本机加的标签');
  s.removeTag(photo.id, '海边');
  assert.strictEqual(s.photoById(photo.id).tags.indexOf('海边'), -1);
  assert.strictEqual(s.photoById(photo.id).tags.indexOf('只在本机加的标签') >= 0, true);
  s.renameAlbum(album.id, '只在本机改相册名');
  s.setAlbumOnRope(album.id, false);
  assert.strictEqual(s.albumById(album.id).title, '只在本机改相册名');
  assert.strictEqual(s.albumById(album.id).onRope, false);
  assert.deepStrictEqual(s.snapshot().outbox, []);
  assert.strictEqual(s.snapshot().seq, 0, 'sample edits must not advance seq');

  const reloaded = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(reloaded.photoById(photo.id).caption, '只在本机改文案');
  assert.strictEqual(reloaded.photoById(photo.id).place, '只在本机改地点');
  assert.strictEqual(reloaded.albumById(album.id).title, '只在本机改相册名');
  assert.ok(reloaded.snapshot().albums.every((a) => a.sample === true), 'sample album markers survive reload');
  assert.ok(reloaded.snapshot().photos.every((p) => p.sample === true), 'sample photo markers survive reload');
  assert.ok(reloaded.snapshot().comments.every((c) => c.sample === true), 'sample comment markers survive reload');
  assert.ok(reloaded.snapshot().likes.every((l) => l.sample === true), 'sample like markers survive reload');
  assert.deepStrictEqual(reloaded.snapshot().outbox, []);
  assert.strictEqual(reloaded.snapshot().seq, 0);
  reloaded.updatePhoto(photo.id, { caption: '重载后还能改' });
  assert.strictEqual(reloaded.photoById(photo.id).caption, '重载后还能改');
  assert.deepStrictEqual(reloaded.snapshot().outbox, []);
  assert.strictEqual(reloaded.snapshot().seq, 0);
});

test('deleting sample photos or albums and sample likes/comments stay local with zero outbox', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  s.seedDemo();
  const [firstAlbum, secondAlbum] = s.liveAlbums();
  const photos = s.livePhotos();
  const liked = photos[0];
  const likesBefore = s.likeCount(liked.id);
  assert.strictEqual(s.toggleLike(liked.id, 'u-me'), false, 'seeded like can still be toggled off locally');
  assert.strictEqual(s.likeCount(liked.id), likesBefore - 1);
  assert.strictEqual(s.toggleLike(liked.id, 'u-me'), true, 'like can be toggled on again locally');
  assert.strictEqual(s.likeCount(liked.id), likesBefore);

  const addedComment = s.addComment(liked.id, '示例照片下的本机评论');
  assert.ok(addedComment && s.commentsFor(liked.id).some((c) => c.id === addedComment.id));
  const seededComment = s.snapshot().comments.find((c) => c.sample === true);
  assert.ok(s.deleteComment(seededComment.id));
  assert.strictEqual(s.commentsFor(seededComment.photoId).some((c) => c.id === seededComment.id), false);
  assert.ok(s.deleteComment(addedComment.id));
  assert.strictEqual(s.commentsFor(liked.id).some((c) => c.id === addedComment.id), false);

  const victim = photos[1];
  assert.strictEqual(s.deletePhoto(victim.id).isDeleted, true);
  assert.strictEqual(s.restorePhoto(victim.id).isDeleted, false);
  const purged = photos[2];
  assert.strictEqual(s.purgePhoto(purged.id), true);
  assert.strictEqual(s.photoById(purged.id), null, 'sample photo purge still removes the local record');

  const cascade = s.albumPhotos(secondAlbum.id);
  s.deleteAlbum(secondAlbum.id);
  assert.strictEqual(s.albumById(secondAlbum.id).isDeleted, true);
  assert.ok(cascade.length > 0 && cascade.every((p) => s.photoById(p.id).isDeleted === true), 'deleting a sample album cascades locally');
  assert.strictEqual(s.restoreAlbum(secondAlbum.id).isDeleted, false);

  assert.ok(s.photoById(liked.id), 'first sample album/photo untouched');
  assert.strictEqual(s.albumById(firstAlbum.id).isDeleted, false);
  assert.deepStrictEqual(s.snapshot().outbox, []);
  assert.strictEqual(s.snapshot().seq, 0);
});

test('adding photos to a sample album marks them sample and keeps outbox empty', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  s.seedDemo();
  const album = s.liveAlbums()[0];
  const coverBefore = album.coverId;
  const created = s.addPhotos(album.id, [
    { path: '/real/a.jpg', caption: '放进示例夹的真实照片' },
    { path: '/real/b.jpg', caption: '第二张' }
  ]);
  assert.strictEqual(created.length, 2);
  assert.ok(created.every((p) => p.sample === true), 'new photos in a sample album carry the sample marker');
  assert.ok(created.every((p) => s.photoById(p.id).sample === true));
  assert.ok(s.albumPhotos(album.id).some((p) => p.id === created[0].id));
  assert.strictEqual(s.albumById(album.id).coverId, coverBefore, 'seeded cover stays unchanged');
  assert.deepStrictEqual(s.snapshot().outbox, []);
  assert.strictEqual(s.snapshot().seq, 0);

  s.updatePhoto(created[0].id, { caption: '示例夹里的后续编辑' });
  assert.strictEqual(s.toggleLike(created[0].id, 'u-me'), true);
  assert.ok(s.addComment(created[0].id, '示例夹里的本机评论'));
  s.deletePhoto(created[1].id);
  assert.deepStrictEqual(s.snapshot().outbox, [], 'follow-up ops on sample-marked photos stay local');
  assert.strictEqual(s.snapshot().seq, 0);

  const reloaded = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(reloaded.photoById(created[0].id).sample, true);
  assert.strictEqual(reloaded.photoById(created[0].id).caption, '示例夹里的后续编辑');
  assert.strictEqual(reloaded.photoById(created[1].id).isDeleted, true);
  assert.ok(reloaded.snapshot().photos.every((p) => p.sample === true));
  assert.deepStrictEqual(reloaded.snapshot().outbox, []);
  assert.strictEqual(reloaded.snapshot().seq, 0);
});

test('normal entities still enqueue while mixed batches filter only sample entries', () => {
  const s = createStore(memoryStorage(), { legacyBgMigration: null });
  s.seedDemo();
  const samplePhoto = s.livePhotos()[0];
  const album = s.createAlbum({ title: '正常夹' });
  assert.strictEqual(s.snapshot().seq, 1);
  const [normalPhoto] = s.addPhotos(album.id, [{ path: '/real/x.jpg', caption: '正常照片' }]);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(normalPhoto, 'sample'), false, 'normal photos stay unmarked');
  assert.strictEqual(s.snapshot().seq, 3, 'normal createAlbum + photo upsert + album cover upsert advance seq');
  const addedOps = s.takeOutbox(100);
  assert.deepStrictEqual(addedOps.map((o) => [o.entity, o.op]), [['album', 'upsert'], ['photo', 'upsert'], ['album', 'upsert']]);
  assert.deepStrictEqual(addedOps.map((o) => o.seq), [1, 2, 3]);
  assert.ok(addedOps.every((o) => !Object.prototype.hasOwnProperty.call(o.payload || {}, 'sample')), 'queued payloads never carry sample');
  ackAll(s);

  s.updatePhoto(normalPhoto.id, { caption: '正常更新' });
  s.toggleLike(normalPhoto.id, 'u-me');
  s.addComment(normalPhoto.id, '正常评论');
  const normalOps = s.takeOutbox(100);
  assert.deepStrictEqual(normalOps.map((o) => o.entity), ['photo', 'like', 'comment']);
  assert.deepStrictEqual(normalOps.map((o) => o.seq), [4, 5, 6]);
  ackAll(s);

  const seqBeforeMixed = s.snapshot().seq;
  s.deletePhotos([samplePhoto.id, normalPhoto.id]);
  const mixed = s.takeOutbox(100);
  assert.strictEqual(s.snapshot().seq, seqBeforeMixed + 1, 'mixed delete advances seq only for the normal photo');
  assert.strictEqual(mixed.length, 1);
  assert.strictEqual(mixed[0].entity, 'photo');
  assert.strictEqual(mixed[0].op, 'delete');
  assert.strictEqual(mixed[0].id, normalPhoto.id);
  assert.strictEqual(mixed[0].seq, seqBeforeMixed + 1);
  assert.strictEqual(s.photoById(samplePhoto.id).isDeleted, true, 'sample photo still soft-deleted locally');
  assert.strictEqual(s.photoById(normalPhoto.id).isDeleted, true);
  ackAll(s);

  const seqBeforePurge = s.snapshot().seq;
  s.purgePhotos([samplePhoto.id, normalPhoto.id]);
  assert.strictEqual(s.snapshot().seq, seqBeforePurge + 1, 'mixed purge advances seq only for the normal photo');
  assert.strictEqual(s.photoById(samplePhoto.id), null);
  assert.strictEqual(s.photoById(normalPhoto.id), null);
  const purgeOps = s.takeOutbox(100).filter((o) => o.op === 'purge');
  assert.strictEqual(purgeOps.length, 1);
  assert.strictEqual(purgeOps[0].id, normalPhoto.id);
  assert.strictEqual(purgeOps[0].seq, seqBeforePurge + 1);
});

test('wishes and checkins referencing sample photos stay local', () => {
  const st = jsonStorage();
  const s = createStore(st, { legacyBgMigration: null });
  s.seedDemo();
  const samplePhoto = s.livePhotos()[0];
  const wish = s.addWish({ title: '完成示例愿望' });
  assert.strictEqual(s.snapshot().seq, 1, 'creating an unrelated wish still queues normally');
  const completed = s.completeWish(wish.id, samplePhoto.id);
  assert.strictEqual(completed.status, 'done');
  assert.strictEqual(completed.donePhotoId, samplePhoto.id);
  assert.strictEqual(s.snapshot().seq, 1, 'completing a wish with a sample photo must not queue');
  s.deleteWish(wish.id);
  assert.strictEqual(s.snapshot().seq, 1, 'deleting a wish still tied to a sample photo must not queue');

  s.addCheckin('2026-12-20', '示例打卡', samplePhoto.id);
  assert.strictEqual(s.snapshot().seq, 1, 'checkin referencing a sample photo must not queue');
  assert.strictEqual(s.snapshot().checkins.find((c) => c.date === '2026-12-20').photoId, samplePhoto.id);

  const reloaded = createStore(st, { legacyBgMigration: null });
  assert.strictEqual(reloaded.snapshot().seq, 1);
  assert.strictEqual(reloaded.snapshot().checkins.find((c) => c.date === '2026-12-20').photoId, samplePhoto.id);
  assert.deepStrictEqual(reloaded.takeOutbox(100).map((o) => o.entity), ['wish']);
  reloaded.addCheckin('2026-12-21', '普通打卡', null);
  assert.strictEqual(reloaded.snapshot().seq, 2, 'normal checkin still advances seq');
  assert.strictEqual(reloaded.takeOutbox(100).pop().entity, 'checkin');
});

test('outbox payloads never carry the local-only sample field', () => {
  const s = createStore(memoryStorage(), { legacyBgMigration: null });
  const album = s.createAlbum({ title: '普通夹' });
  const [photo] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  assert.ok(s.takeOutbox(100).every((o) => !Object.prototype.hasOwnProperty.call(o.payload || {}, 'sample')));
  s.photoById(photo.id).sample = false;
  s.updatePhoto(photo.id, { caption: '带旧标记' });
  const op = s.takeOutbox(100).pop();
  assert.strictEqual(op.entity, 'photo');
  assert.strictEqual(op.payload.caption, '带旧标记');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(op.payload, 'sample'), false, 'sample stays out of outbox payload');
  assert.strictEqual(s.photoById(photo.id).sample, false, 'local entity keeps its own field untouched');
});
