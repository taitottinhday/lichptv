import test from 'node:test';
import assert from 'node:assert/strict';
import { appleArtistImage, findArtist, findArtistPhoto, hintNames, pickTrack, sizedImage, splitArtists } from '../song-meta.js';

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

const PHOTO = 'https://is1-ssl.mzstatic.com/image/thumb/AMCArtistImages1/v4/ab/cd/x_cropped.png';
const artistHtml = (image, title) => `<meta property="og:image" content="${image}"><meta property="og:title" content="${title}">`;

test('đổi cỡ ảnh Apple ngay trên đường dẫn, ảnh nguồn khác giữ nguyên', () => {
  assert.equal(sizedImage('https://is1-ssl.mzstatic.com/image/thumb/Music/a/b/600x600bb.jpg', 1200), 'https://is1-ssl.mzstatic.com/image/thumb/Music/a/b/1200x1200bb.jpg');
  assert.equal(sizedImage(`${PHOTO}/1000x1000cc.jpg`, 450), `${PHOTO}/450x450cc.jpg`);
  assert.equal(sizedImage('https://upload.wikimedia.org/a.jpg', 450), 'https://upload.wikimedia.org/a.jpg');
  assert.equal(sizedImage(undefined, 450), '');
});

test('ảnh ca sĩ chỉ lấy khi trang Apple Music đúng tên và là ảnh nghệ sĩ thật', () => {
  assert.equal(appleArtistImage(artistHtml(`${PHOTO}/1200x630cw.png`, 'Mỹ Tâm trên Apple Music'), 'Mỹ Tâm'), `${PHOTO}/1000x1000cc.jpg`);
  assert.equal(appleArtistImage(artistHtml(`${PHOTO}/1200x630cw.png`, 'Người Khác trên Apple Music'), 'Mỹ Tâm'), '');
  assert.equal(appleArtistImage(artistHtml('https://music.apple.com/assets/logo.png', 'Mỹ Tâm'), 'Mỹ Tâm'), '');
});

test('tìm ảnh ca sĩ bằng bài có trong kho, không nhận người trùng tên', async () => {
  const hit = (artistName, trackName, id) => ({ artistName, trackName, artistViewUrl: `https://music.apple.com/vn/artist/x/${id}?uo=4` });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes('/artist/')) {
      return { ok: true, status: 200, text: async () => artistHtml(`${PHOTO}/1200x630cw.png`, 'MIN trên Apple Music') };
    }
    return { ok: true, status: 200, json: async () => ({ results: [hit('MIN', 'Bài của người khác', 1), hit('MIN', 'Ghen', 2)] }) };
  };
  assert.equal(await findArtistPhoto('MIN', ['Ghen'], { fetchImpl }), `${PHOTO}/1000x1000cc.jpg`);
  assert.equal(calls.at(-1), 'https://music.apple.com/vn/artist/x/2');
  assert.equal(await findArtistPhoto('MIN', ['Bài không ai có'], { fetchImpl }), '');
  assert.equal(await findArtistPhoto('MIN', [], { fetchImpl }), '');
});

test('ảnh Wikipedia quá nhỏ hoặc là chữ ký .svg thì không dùng làm ảnh ca sĩ', async () => {
  const wiki = (thumbnail) => async () => ({ ok: true, json: async () => ({ query: { pages: { 1: { index: 1, title: 'MONO', extract: 'Nam ca sĩ.', thumbnail } } } }) });
  const image = async (thumbnail) => (await findArtist('MONO', { fetchImpl: wiki(thumbnail) })).image;
  assert.equal(await image({ source: 'https://x/a.jpg', width: 960, height: 1200 }), 'https://x/a.jpg');
  assert.equal(await image({ source: 'https://x/a.jpg', width: 294, height: 368 }), '');
  assert.equal(await image({ source: 'https://x/960px-Signature.svg.png', width: 960, height: 528 }), '');
});
