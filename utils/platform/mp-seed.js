function legacyBgMigration() {
  return { oldPrefix: '/theme/starry/backgrounds/bg-', newPrefix: '/theme/starry/backgrounds/opt/bg-' };
}

function defaultSeedSpec() {
  return {
    base: '/theme/starry/backgrounds/opt/',
    albums: [
      { title: '第一次旅行 · 海边', order: 0.22, photos: [
        { file: 'bg-04.jpg', caption: '趴在一起看海的那天', takenAt: '2024-10-01T10:20:00', place: '示例市 · 听潮海滩', city: '示例市', tags: ['海边', '第一次旅行'], note: '风很大，但手很暖。下次还要一起来。', favorite: true },
        { file: 'bg-05.jpg', caption: '笑到停不下来', takenAt: '2024-10-01T16:40:00', place: '示例市 · 白鹭栈桥', city: '示例市', tags: ['海边'] },
        { file: 'bg-03.jpg', caption: '民宿的窗帘是蝴蝶结的', takenAt: '2024-10-02T09:10:00', place: '示例市 · 海边民宿', city: '示例市', tags: ['住宿'] }
      ] },
      { title: '日常碎片 · 十一月', order: 0.62, photos: [
        { file: 'bg-06.jpg', caption: '早起刷牙也要同步', takenAt: '2026-11-02T08:05:00', place: '家', city: '本市', tags: ['日常'] },
        { file: 'bg-01.jpg', caption: '她选的壁纸，说像我们', takenAt: '2026-11-09T21:30:00', place: '家', city: '本市', tags: ['星夜', '壁纸'], note: '紫色是我们的颜色。' }
      ] }
    ],
    comments: [
      { albumIndex: 0, photoIndex: 0, body: '这张我要洗出来挂墙上', author: 'partner' },
      { albumIndex: 0, photoIndex: 1, body: '笑得太大声被路人看了哈哈', author: 'me' },
      { albumIndex: 1, photoIndex: 0, body: '明天也要一起刷牙', author: 'partner' }
    ],
    likes: [
      { albumIndex: 0, photoIndex: 0, by: 'partner' },
      { albumIndex: 0, photoIndex: 0, by: 'me' },
      { albumIndex: 1, photoIndex: 1, by: 'partner' }
    ]
  };
}

module.exports = { defaultSeedSpec, legacyBgMigration };
