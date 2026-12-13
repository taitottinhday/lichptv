import test from 'node:test';
import assert from 'node:assert/strict';
import { hintNames, pickTrack, splitArtists } from '../song-meta.js';

const track = (trackName, artistName, seconds = 200) => ({ trackName, artistName, trackTimeMillis: seconds * 1000 });

test('chỉ nhận ảnh bìa khi đúng bài và đúng ca sĩ hoặc đúng thời lượng', () => {
  const results = [track('Vị Nhà', 'Người Khác', 260), track('Vị Nhà', 'Đen', 299)];
  assert.equal(pickTrack(results, { title: 'Vị Nhà', artist: 'Đen', duration: 299 }).artistName, 'Đen');
  assert.equal(pickTrack(results, { title: 'Vị Nhà', duration: 0 }), null, 'không biết ca sĩ, không biết độ dài thì thôi');
  assert.equal(pickTrack(results, { title: 'Bài Khác', artist: 'Đen', duration: 299 }), null);
});

test('tên ca sĩ trong tên file nhạc giúp chọn đúng bản', () => {
  const hint = 'NƠI NÀY CÓ ANH ｜ OFFICIAL MUSIC VIDEO ｜ SƠN TÙNG M-TP';
  const results = [track('Nơi Này Có Anh', 'Cover Band', 180), track('Nơi Này Có Anh', 'Sơn Tùng M-TP', 261)];
  assert.equal(pickTrack(results, { title: 'Nơi này có anh', duration: 278, hint }).artistName, 'Sơn Tùng M-TP');
  assert.equal(hintNames(hint, 'Cover Band', 'Nơi này có anh'), false);
  // Tên ca sĩ trùng chữ trong tên bài thì không tính là manh mối.
  assert.equal(hintNames('Hương Tràm | Official', 'Trung Quân', 'Hương Tràm'), false);
  assert.equal(hintNames('Người yêu cũ | Official', 'Người', 'Người yêu cũ'), false);
  assert.deepEqual(splitArtists('Mai Tiến Dũng & LyLy'), ['Mai Tiến Dũng', 'LyLy']);
});
