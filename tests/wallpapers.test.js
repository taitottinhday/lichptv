import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_WALLPAPERS, createWallpaperStore, normalizePhotos } from '../wallpaper-service.js';

const ID_A = 'a'.repeat(32);
const ID_B = 'b'.repeat(32);

test('chỉ giữ ảnh có mã hợp lệ, không trùng, và ép các giá trị vào khoảng cho phép', () => {
  const photos = normalizePhotos({ photos: [
    { id: ID_A, focusX: 4, focusY: -1, caption: 'x'.repeat(200), tiny: 'data:image/jpeg;base64,abcd', secret: 1 },
    { id: ID_A },
    { id: '../manifest' },
    { id: ID_B, tiny: 'javascript:alert(1)' }
  ] });
  assert.deepEqual(photos.map((photo) => photo.id), [ID_A, ID_B]);
  assert.equal(photos[0].focusX, 1);
  assert.equal(photos[0].focusY, 0);
  assert.equal(photos[0].caption.length, 60);
  assert.equal('secret' in photos[0], false);
  assert.equal(photos[1].tiny, '');
  assert.equal(photos[1].focusX, 0.5);
  assert.equal(photos[1].span, 0.6);
  assert.equal(normalizePhotos({ photos: [{ id: ID_A, span: 0.01 }] })[0].span, 0.3);
});

test('giới hạn số ảnh', () => {
  const many = Array.from({ length: MAX_WALLPAPERS + 5 }, (_, index) => ({ id: index.toString(16).padStart(32, '0') }));
  assert.equal(normalizePhotos({ photos: many }).length, MAX_WALLPAPERS);
});

function fakeStore(objects) {
  const requested = [];
  let time = 0;
  const store = createWallpaperStore({
    signUrl: (key) => key,
    now: () => time,
    fetchImpl: async (key) => {
      requested.push(key);
      return key in objects ? new Response(objects[key]) : new Response('', { status: 404 });
    }
  });
  return { store, requested, advance: (ms) => { time += ms; } };
}

test('không có manifest thì danh sách rỗng', async () => {
  const { store } = fakeStore({});
  assert.deepEqual(await store.list(), []);
});

test('chỉ đọc ảnh nằm trong danh sách, không đọc khoá khác trong bucket', async () => {
  const { store, requested, advance } = fakeStore({
    'wallpapers/manifest.json': JSON.stringify({ photos: [{ id: ID_A }] }),
    [`wallpapers/${ID_A}.jpg`]: 'ảnh',
    [`wallpapers/${ID_B}.jpg`]: 'ảnh đã gỡ'
  });
  assert.equal((await store.read(ID_A)).toString(), 'ảnh');
  assert.equal(await store.read(ID_B), null);
  assert.equal(await store.read('../audio/bai-hat'), null);
  assert.deepEqual(requested, ['wallpapers/manifest.json', `wallpapers/${ID_A}.jpg`]);
  advance(61_000);
  await store.list();
  assert.equal(requested.filter((key) => key === 'wallpapers/manifest.json').length, 2);
});

test('R2 lỗi thì báo lỗi, không coi như hết ảnh', async () => {
  const store = createWallpaperStore({ signUrl: (key) => key, fetchImpl: async () => new Response('', { status: 500 }) });
  await assert.rejects(store.list(), /500/);
});
