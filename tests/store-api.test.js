const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryStorage } = require('../utils/store.js');

const EXPECTED_API = ['ackOutbox', 'addAnniversary', 'addCheckin', 'addComment', 'addOssPolicies', 'addPhotos', 'addTag', 'addWish', 'albumById', 'albumPhotos', 'anniversaries', 'applyRemote', 'checkinMonth', 'commentsFor', 'completeWish', 'createAlbum', 'deleteAlbum', 'deleteAnniversary', 'deleteComment', 'deletePhoto', 'deletePhotos', 'deleteWish', 'deletedPhotos', 'discardFailed', 'failOutbox', 'failedOutbox', 'groups', 'likeCount', 'likedBy', 'liveAlbums', 'livePhotos', 'load', 'nextAlbumTitle', 'ossPolicies', 'patchLocalPhoto', 'photoById', 'pruneOssPolicies', 'purgePhoto', 'purgePhotos', 'removeTag', 'renameAlbum', 'resetAll', 'restoreAlbum', 'restoreOssPolicy', 'restorePhoto', 'restorePhotos', 'retryFailed', 'revision', 'ropeAlbums', 'seedDemo', 'setAlbumOnRope', 'setAlbumOrder', 'setCursor', 'setMeta', 'snapshot', 'state', 'statsHome', 'subscribe', 'takeOssPolicy', 'takeOssPolicyFor', 'takeOutbox', 'toggleLike', 'updateAnniversary', 'updatePhoto', 'wishes'];

test('store 公共 API 键集合与基线全等', () => {
  const store = createStore(memoryStorage());
  assert.deepStrictEqual(Object.keys(store).sort(), EXPECTED_API.slice().sort());
});
