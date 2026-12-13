import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import {
  audioDurationMatches,
  LINE_HOLD_SECONDS,
  mapSyncToDisplay,
  normalizeLyricText,
  syncPosition,
  validateSyncPayload,
  decodeWordTimes
} from '../lyric-sync.js';

const payload = (overrides = {}) => ({
  schemaVersion: 1,
  status: 'verified',
  audioDuration: 200,
  lines: [
    { i: 1, text: 'Mình không tìm nhau', start: 10, end: 13 },
    { i: 2, text: 'Mà vô tình vương vấn', start: 14, end: 17 },
    { i: 4, text: 'Sau tiếng ca chiều mưa', start: 20, end: 23, estimated: true }
  ],
  ...overrides
});

test('chuẩn hóa lời: bỏ dấu, chữ thường, bỏ ký tự thừa', () => {
  assert.equal(normalizeLyricText('  Mình KHÔNG, tìm-nhau!! '), 'minh khong tim nhau');
  assert.equal(normalizeLyricText('Đừng đi (x2)'), 'dung di x2');
  assert.equal(normalizeLyricText(null), '');
});

test('chỉ dùng mốc khi thời lượng audio khớp lúc canh (cùng một file)', () => {
  assert.equal(audioDurationMatches(200, 200.4), true);
  assert.equal(audioDurationMatches(200, 201), true);
  assert.equal(audioDurationMatches(200, 201.5), false, 'thêm 1,5 giây dạo đầu là lời đã lệch thấy rõ');
  assert.equal(audioDurationMatches(200, 197), false);
  assert.equal(audioDurationMatches(300, 303), false, 'bài dài cũng không được nới theo phần trăm');
  for (const bad of [[0, 200], [200, 0], [NaN, 200], [200, Infinity], [null, 200], [200, undefined]]) {
    assert.equal(audioDurationMatches(...bad), false);
  }
});

test('file mốc hợp lệ được chấp nhận, file hỏng hoặc chưa kiểm chứng bị từ chối', () => {
  assert.equal(validateSyncPayload(payload()).lines.length, 3);
  assert.equal(validateSyncPayload(payload({ status: 'partial' })), null, 'bài chưa đủ độ phủ không được tô sáng');
  assert.equal(validateSyncPayload(payload({ schemaVersion: 2 })), null);
  assert.equal(validateSyncPayload(payload({ audioDuration: 0 })), null);
  assert.equal(validateSyncPayload(payload({ lines: [payload().lines[0]] })), null, 'quá ít dòng');
  assert.equal(validateSyncPayload(null), null);
  const reversed = payload({ lines: [{ i: 1, text: 'a', start: 20, end: 22 }, { i: 2, text: 'b', start: 10, end: 12 }] });
  assert.equal(validateSyncPayload(reversed), null, 'mốc phải tăng dần');
  const zeroLength = payload({ lines: [{ i: 1, text: 'a', start: 5, end: 5 }, { i: 2, text: 'b', start: 6, end: 8 }] });
  assert.equal(validateSyncPayload(zeroLength), null);
  const noText = payload({ lines: [{ i: 1, text: '  ', start: 5, end: 6 }, { i: 2, text: 'b', start: 6, end: 8 }] });
  assert.equal(validateSyncPayload(noText), null);
  const strings = payload({ lines: [{ i: 1, text: 'a', start: 'x', end: 6 }, { i: 2, text: 'b', start: 6, end: 8 }] });
  assert.equal(validateSyncPayload(strings), null);
});

test('ghép dòng đã canh vào lời đang hiển thị đúng chỗ, kể cả khi lời thêm/bớt vài dòng trống', () => {
  const lines = validateSyncPayload(payload()).lines;
  const same = ['', 'Mình không tìm nhau', 'Mà vô tình vương vấn', '', 'Sau tiếng ca chiều mưa'];
  assert.deepEqual(mapSyncToDisplay(lines, same).map((line) => line.index), [1, 2, 4]);

  const shifted = ['[Verse 1]', '', 'Mình không tìm nhau', 'Mà vô tình vương vấn', '', '', 'Sau tiếng ca chiều mưa'];
  assert.deepEqual(mapSyncToDisplay(lines, shifted).map((line) => line.index), [2, 3, 6], 'lệch vị trí vẫn tìm được dòng đúng');

  const accentless = ['', 'minh khong tim nhau', 'ma vo tinh vuong van', '', 'sau tieng ca chieu mua'];
  assert.equal(mapSyncToDisplay(lines, accentless).length, 3, 'khác dấu/hoa thường vẫn khớp');
});

test('lời bị sửa nhiều hoặc là bài khác thì không đồng bộ (tránh tô sai dòng)', () => {
  const lines = validateSyncPayload(payload()).lines;
  assert.equal(mapSyncToDisplay(lines, ['', 'Một bài hát hoàn toàn khác', 'Không liên quan', '', 'Gì đó']), null);
  assert.equal(mapSyncToDisplay(lines, []), null);
  assert.equal(mapSyncToDisplay([], ['a']), null);
  const oneWrong = ['', 'Mình không tìm nhau', 'Mà vô tình vương vấn', '', 'Câu bị sửa tay'];
  assert.equal(mapSyncToDisplay(lines, oneWrong), null, '1/3 dòng không khớp (<80%)');
});

test('dòng trùng lặp (điệp khúc) được ghép theo thứ tự, không dồn về lần xuất hiện đầu', () => {
  const chorus = [
    { i: 0, text: 'Hay là đôi ta', start: 10, end: 12 },
    { i: 1, text: 'Hẹn ước từ hư vô', start: 12, end: 15 },
    { i: 3, text: 'Hay là đôi ta', start: 100, end: 102 },
    { i: 4, text: 'Hẹn ước từ hư vô', start: 102, end: 105 }
  ];
  const display = ['Hay là đôi ta', 'Hẹn ước từ hư vô', 'Lời giữa', 'Hay là đôi ta', 'Hẹn ước từ hư vô'];
  assert.deepEqual(mapSyncToDisplay(chorus, display).map((line) => [line.index, line.start]), [[0, 10], [1, 12], [3, 100], [4, 102]]);
});

test('vị trí phát: trước bài, đúng ranh giới dòng, giữa hai dòng, nhạc dạo, sau bài', () => {
  const lines = [{ start: 10, end: 13 }, { start: 14, end: 17 }, { start: 40, end: 43 }];
  assert.deepEqual(syncPosition(lines, 0), { current: -1, done: 0 });
  assert.deepEqual(syncPosition(lines, 9.999), { current: -1, done: 0 });
  assert.deepEqual(syncPosition(lines, 10), { current: 0, done: 0 });
  assert.deepEqual(syncPosition(lines, 13.5), { current: 0, done: 0 }, 'ngắt ngắn giữa hai dòng vẫn giữ dòng cũ');
  assert.deepEqual(syncPosition(lines, 14), { current: 1, done: 1 });
  assert.deepEqual(syncPosition(lines, 17 + LINE_HOLD_SECONDS - 0.01), { current: 1, done: 1 });
  assert.deepEqual(syncPosition(lines, 17 + LINE_HOLD_SECONDS + 0.5), { current: -1, done: 2 }, 'nhạc dạo: không dòng nào sáng, 2 dòng đã hát');
  assert.deepEqual(syncPosition(lines, 40), { current: 2, done: 2 });
  assert.deepEqual(syncPosition(lines, 500), { current: -1, done: 3 });
  assert.deepEqual(syncPosition(lines, NaN), { current: -1, done: 0 });
  assert.deepEqual(syncPosition([], 5), { current: -1, done: 0 });
});

test('tua tới/lui và tạm dừng chỉ phụ thuộc currentTime, không phụ thuộc trạng thái cũ', () => {
  const lines = Array.from({ length: 50 }, (_, index) => ({ start: index * 5, end: index * 5 + 4 }));
  const at = (time) => syncPosition(lines, time).current;
  assert.equal(at(123), 24);
  assert.equal(at(7), 1, 'tua lùi');
  assert.equal(at(243), 48, 'tua tới');
  assert.equal(at(123), 24, 'quay lại đúng chỗ cũ ra đúng kết quả cũ');
});

test('tìm dòng nhanh với bài rất dài (tìm nhị phân, không quét tuyến tính từng khung hình)', () => {
  const lines = Array.from({ length: 5000 }, (_, index) => ({ start: index, end: index + 0.9 }));
  const started = performance.now();
  for (let step = 0; step < 20000; step += 1) syncPosition(lines, (step * 0.25) % 5000);
  assert.ok(performance.now() - started < 400, 'quá chậm cho vòng lặp mỗi khung hình');
});

test('MỌI file mốc đã sinh trong public/lyrics-sync đều hợp lệ và khớp với file lời tĩnh', async () => {
  let files;
  try { files = (await readdir('public/lyrics-sync')).filter((name) => name.endsWith('.json') && name !== 'index.json'); }
  catch { files = []; }
  for (const name of files) {
    const songId = name.replace(/\.json$/, '');
    const data = JSON.parse(await readFile(`public/lyrics-sync/${name}`, 'utf8'));
    const valid = validateSyncPayload(data);
    assert.ok(valid, `${name}: không hợp lệ`);
    assert.equal(data.songId, songId);
    const text = await readFile(`public/lyrics/${songId}.txt`, 'utf8');
    const mapped = mapSyncToDisplay(valid.lines, text.replace(/\r\n?/g, '\n').split('\n'));
    assert.ok(mapped, `${name}: không khớp lời tĩnh hiện tại`);
    assert.ok(mapped.length >= valid.lines.length * 0.99, `${name}: mất dòng khi ghép`);
    assert.ok(valid.lines.at(-1).start < valid.audioDuration, `${name}: mốc vượt quá thời lượng bài`);
    assert.ok(valid.lines.every((line) => line.end <= valid.audioDuration + 0.01), `${name}: mốc kết thúc vượt thời lượng`);
  }
});

test('mốc từng chữ: đổi sang giây tuyệt đối, không vượt cuối dòng', () => {
  assert.deepEqual(decodeWordTimes([0, 50, 60, 120], 'Xin chào', 10, 13), [[10, 10.5], [10.6, 11.2]]);
  assert.deepEqual(decodeWordTimes([0, 500], 'Ơi', 10, 12), [[10, 12]]);
});

test('mốc từng chữ: sai số chữ hoặc không tăng dần thì bỏ, không làm hỏng dòng', () => {
  assert.equal(decodeWordTimes([0, 50], 'Xin chào', 10, 13), null);
  assert.equal(decodeWordTimes([60, 90, 0, 50], 'Xin chào', 10, 13), null);
  assert.equal(decodeWordTimes(undefined, 'Xin chào', 10, 13), null);
  const valid = validateSyncPayload(payload({ lines: [
    { i: 0, text: 'Xin chào', start: 1, end: 3, w: [0, 40, 50, 90] },
    { i: 1, text: 'Tạm biệt', start: 4, end: 6, w: [1] }
  ] }));
  assert.equal(valid.lines[0].words.length, 2);
  assert.equal('words' in valid.lines[1], false);
});
