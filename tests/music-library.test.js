import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceQueue, buildArtists, continuationSongs, formatClock, formatTotal, nextPlayable, searchLibrary, songsInCategory, upcomingFrom } from '../music-library.js';
import { dominantColor } from '../player-chrome.js';

const songs = [
  { songId: 'a', title: 'Nơi này có anh', artist: 'Sơn Tùng M-TP', category: 'love' },
  { songId: 'b', title: 'Anh ơi ở lại', artist: 'Chi Pu', category: 'mood' },
  { songId: 'c', title: 'Đừng làm trái tim anh đau', artist: 'Sơn Tùng M-TP', category: 'love', show: 'thsh' },
  { songId: 'd', title: '바람', artist: 'Ai đó & Chi Pu', category: 'fun' }
];
const artistOf = (song) => song.artist;
const queue = ['a', 'b', 'c'];

test('hàng chờ tự thêm được phát chen trước rồi quay lại đúng chỗ trong danh sách', () => {
  const first = advanceQueue({ queue, cursor: 'a', current: 'a', userQueue: ['d'], step: 1 });
  assert.deepEqual(first, { songId: 'd', cursor: 'a', userQueue: [] });
  const second = advanceQueue({ queue, cursor: first.cursor, current: 'd', userQueue: first.userQueue, step: 1 });
  assert.deepEqual(second, { songId: 'b', cursor: 'b', userQueue: [] });
});

test('lùi khi đang nghe bài chen ngang thì về bài của danh sách', () => {
  assert.equal(advanceQueue({ queue, cursor: 'b', current: 'd', step: -1 }).songId, 'b');
  assert.equal(advanceQueue({ queue, cursor: 'b', current: 'b', step: -1 }).songId, 'a');
});

test('hết danh sách thì dừng, lặp cả danh sách thì quay đầu', () => {
  assert.equal(advanceQueue({ queue, cursor: 'c', current: 'c', step: 1 }).songId, '');
  assert.equal(advanceQueue({ queue, cursor: 'c', current: 'c', step: 1, repeat: 'all' }).songId, 'a');
  assert.equal(advanceQueue({ queue, cursor: 'a', current: 'a', step: -1 }).songId, '');
});

test('danh sách "tiếp theo" theo vị trí đang phát', () => {
  assert.deepEqual(upcomingFrom(queue, 'a'), ['b', 'c']);
  assert.deepEqual(upcomingFrom(queue, 'b', 'all'), ['c', 'a']);
  assert.deepEqual(upcomingFrom(queue, 'khong-co'), []);
});

test('danh mục gồm cả bài gắn theo chương trình', () => {
  assert.deepEqual(songsInCategory(songs, 'thsh').map((song) => song.songId), ['c']);
  assert.equal(songsInCategory(songs, 'all').length, 4);
});

test('gom nghệ sĩ: tách nhiều ca sĩ, nhiều bài đứng trước', () => {
  const artists = buildArtists(songs, artistOf);
  assert.deepEqual(artists.slice(0, 2).map((artist) => [artist.name, artist.songIds.length]), [['Chi Pu', 2], ['Sơn Tùng M-TP', 2]]);
  assert.ok(artists.some((artist) => artist.name === 'Ai đó'));
});

test('tìm không cần gõ dấu; khớp đầu tên đứng trước khớp giữa tên', () => {
  const artists = buildArtists(songs, artistOf);
  assert.deepEqual(searchLibrary(songs, artists, 'anh', artistOf).songs.map((song) => song.songId), ['b', 'a', 'c']);
  assert.deepEqual(searchLibrary(songs, artists, 'dung lam', artistOf).songs.map((song) => song.songId), ['c']);
  assert.deepEqual(searchLibrary(songs, artists, 'son tung', artistOf).artists.map((artist) => artist.name), ['Sơn Tùng M-TP']);
  assert.deepEqual(searchLibrary(songs, artists, '바람', artistOf).songs.map((song) => song.songId), ['d']);
  assert.deepEqual(searchLibrary(songs, artists, '  ', artistOf), { songs: [], artists: [] });
});

test('định dạng thời gian', () => {
  assert.equal(formatClock(215.9), '3:35');
  assert.equal(formatClock(NaN), '0:00');
  assert.equal(formatTotal(2688), '44 phút 48 giây');
  assert.equal(formatTotal(25920), '7 giờ 12 phút');
  assert.equal(formatTotal(0), '');
});

test('màu nền lấy theo ảnh bìa: ưu tiên phần có màu và đủ đậm cho chữ trắng', () => {
  const pixels = [...Array(9).fill([200, 200, 200, 255]), ...Array(3).fill([230, 30, 40, 255])].flat();
  const [, hue, saturation, light] = dominantColor(pixels).match(/hsl\((\d+) (\d+)% (\d+)%\)/).map(Number);
  assert.ok(hue > 350 || hue < 12, `hue ${hue}`);
  assert.ok(saturation >= 30);
  assert.ok(light >= 26 && light <= 40);
  assert.equal(dominantColor([]), '');
});

test('bài chưa có nhạc bị bỏ qua khi chuyển bài, kể cả trong hàng chờ tự thêm', () => {
  const playable = (id) => id !== 'b' && id !== 'x';
  assert.equal(nextPlayable({ queue, cursor: 'a', current: 'a', step: 1 }, playable).songId, 'c');
  assert.equal(nextPlayable({ queue, cursor: 'c', current: 'c', step: -1 }, playable).songId, 'a');
  assert.deepEqual(nextPlayable({ queue, cursor: 'a', current: 'a', userQueue: ['x', 'd'], step: 1 }, playable), { songId: 'd', cursor: 'a', userQueue: [] });
  assert.equal(nextPlayable({ queue, cursor: 'c', current: 'c', step: 1 }, playable).songId, '');
  assert.equal(nextPlayable({ queue, cursor: 'a', current: 'a', step: 1, repeat: 'all' }, () => false).songId, '');
});

test('hết danh sách thì có bài nối tiếp: cùng ca sĩ trước, rồi cùng mục', () => {
  const next = continuationSongs({ songs, seedId: 'a', artistOf, exclude: ['a'] });
  assert.equal(next[0], 'c', 'bài cùng ca sĩ đứng đầu');
  assert.deepEqual([...next].sort(), ['b', 'c', 'd']);
  assert.deepEqual(continuationSongs({ songs, seedId: 'a', artistOf, isPlayable: (id) => id === 'b' }), ['b']);
  // Đã nghe hết cả kho thì được lặp lại bài cũ chứ không dừng.
  assert.equal(continuationSongs({ songs, seedId: 'a', artistOf, exclude: ['a', 'b', 'c', 'd'] }).length, 3);
});
