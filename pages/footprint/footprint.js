const { getStore } = require('../../utils/store.js');
const { dateLabel } = require('../../utils/format.js');
const geo = require('../../utils/geo.js');
const { icon } = require('../../utils/icons.js');
const theme = require('../../theme/starry/theme.js');
const layout = require('../../utils/layout.js');

Page({
  data: {
    bgUrl: theme.bgUrl('bg-03'),
    pad: false,
    layoutStyle: '',
    latitude: 36.06,
    longitude: 120.38,
    markers: [],
    groups: [],
    sheet: null,
    syncState: 'local',
    pending: 0,
    reduceMotion: false,
    icons: {
      bow: icon('bow', theme.tokens.accentDeep)
    }
  },
  onLoad() {
    this._layout = layout.attach(this);
    this.store = getStore();
    this.setData({ reduceMotion: this.store.snapshot().meta.reduceMotion });
    const sync = getApp().globalData.sync;
    if (sync) this.unsubSync = sync.subscribe((s) => this.setData({ syncState: s, pending: sync.pending() }));
    this.refresh();
  },
  onShow() {
    this.setData({ reduceMotion: this.store.snapshot().meta.reduceMotion });
    this.refresh();
    const sync = getApp().globalData.sync;
    if (sync) this.setData({ syncState: sync.state(), pending: sync.pending() });
  },
  onUnload() {
    if (this.unsubSync) this.unsubSync();
  },
  onResize(res) {
    if (this.applyLayout) this.applyLayout(res);
  },
  refresh() {
    const photos = this.store.livePhotos().filter((p) => geo.cityOrCoords(p));
    const byCity = {};
    photos.forEach((p) => {
      const city = geo.cityOrCoords(p);
      if (!byCity[city]) byCity[city] = [];
      byCity[city].push(p);
    });
    const groups = Object.keys(byCity)
      .map((city) => {
        const list = byCity[city].slice().sort((a, b) => a.takenAt - b.takenAt);
        const cover = list[list.length - 1];
        const geo = list.find((p) => typeof p.lat === 'number' && typeof p.lng === 'number');
        return {
          city: city,
          count: list.length,
          cover: cover.thumb,
          firstDate: dateLabel(list[0].takenAt),
          lastDate: dateLabel(list[list.length - 1].takenAt),
          lat: geo ? geo.lat : null,
          lng: geo ? geo.lng : null
        };
      })
      .sort((a, b) => b.count - a.count);
    const markers = [];
    groups.forEach((g, idx) => {
      if (g.lat !== null) markers.push({ id: idx, latitude: g.lat, longitude: g.lng, width: 28, height: 28, callout: { content: g.city + ' · ' + g.count, display: 'ALWAYS', fontSize: 12 } });
    });
    this.setData({ bgUrl: theme.bgUrl(this.store.snapshot().meta.bgId), groups: groups, markers: markers });
  },
  openCity(e) {
    const city = e.currentTarget.dataset.city;
    const g = this.data.groups.find((x) => x.city === city);
    if (g) this.setData({ sheet: g });
  },
  onMarkerTap(e) {
    const idx = e.detail.markerId;
    const g = this.data.groups[idx];
    if (g) this.setData({ sheet: g });
  },
  closeSheet() {
    this.setData({ sheet: null });
  },
  goBack() {
    wx.navigateBack({ delta: 1 });
  }
});