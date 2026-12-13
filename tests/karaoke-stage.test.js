import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN_SECONDS, clampOffset, lineTokens, nextInLine, offsetLabel, stageAt, wordFill, wordTimes } from '../karaoke-stage.js';

const lines = [
  { text: 'câu số một', start: 12, end: 15 },
  { text: 'câu số hai', start: 15.5, end: 18 },
  { text: 'câu số ba', start: 19, end: 22 },
  { text: 'câu số bốn', start: 40, end: 43 }
];

test('dạo đầu dài: chưa hiện lời, gần vào câu thì hiện hai câu đầu kèm đếm ngược', () => {
  assert.equal(stageAt(lines, 0).phase, 'intro');
  const preview = stageAt(lines, 6.5);
  assert.equal(preview.phase, 'ready');
  assert.deepEqual([preview.top, preview.bottom, preview.countdown], [0, 1, COUNTDOWN_SECONDS]);
  assert.equal(stageAt(lines, 9.5).countdown, 3);
  assert.equal(stageAt(lines, 11.9).countdown, 1);
});

test('bài vào lời ngay thì không đếm ngược', () => {
  const view = stageAt([{ text: 'a', start: 1, end: 3 }, { text: 'b', start: 3.5, end: 5 }], 0);
  assert.equal(view.phase, 'ready');
  assert.equal(view.countdown, 0);
});

test('hai dòng xen kẽ: câu chẵn ở trên, câu lẻ ở dưới, dòng còn lại là câu kế', () => {
  assert.deepEqual(stageAt(lines, 13), { phase: 'singing', top: 0, bottom: 1, active: 0, countdown: 0, next: 1 });
  assert.deepEqual(stageAt(lines, 16), { phase: 'singing', top: 2, bottom: 1, active: 1, countdown: 0, next: 2 });
  assert.deepEqual(stageAt(lines, 20), { phase: 'singing', top: 2, bottom: 3, active: 2, countdown: 0, next: 3 });
});

test('nhạc dạo dài: ẩn lời rồi đếm ngược trước khi vào câu', () => {
  assert.equal(stageAt(lines, 23).active, 2, 'còn giữ câu vừa hát một chút');
  assert.equal(stageAt(lines, 25).phase, 'interlude');
  const preview = stageAt(lines, 34.5);
  assert.equal(preview.phase, 'ready');
  assert.deepEqual([preview.top, preview.bottom, preview.active], [null, 3, -1]);
  assert.equal(preview.countdown, COUNTDOWN_SECONDS);
  assert.equal(stageAt(lines, 39.2).countdown, 1);
});

test('hết bài và dữ liệu rỗng', () => {
  assert.deepEqual(stageAt(lines, 42), { phase: 'singing', top: null, bottom: 3, active: 3, countdown: 0, next: -1 });
  assert.equal(stageAt(lines, 60).phase, 'outro');
  assert.equal(stageAt([], 1).phase, 'empty');
  assert.equal(stageAt(lines, Number.NaN).phase, 'empty');
});

test('tô chữ theo mốc từng chữ', () => {
  const line = { text: 'Mình không tìm', start: 10, end: 13, words: [[10, 10.5], [10.5, 11.5], [12, 13]] };
  assert.deepEqual(wordTimes(line), line.words);
  assert.deepEqual(wordFill(wordTimes(line), 9), [0, 0, 0]);
  assert.deepEqual(wordFill(wordTimes(line), 11), [1, 0.5, 0]);
  assert.deepEqual(wordFill(wordTimes(line), 13), [1, 1, 1]);
});

test('chỉnh chữ sớm/trễ: làm tròn 0,1 giây, không quá 2 giây, giá trị lạ coi như không chỉnh', () => {
  assert.equal(clampOffset(0.1 + 0.2), 0.3);
  assert.equal(clampOffset('-0.4'), -0.4);
  assert.equal(clampOffset(9), 2);
  assert.equal(clampOffset(-9), -2);
  assert.equal(clampOffset('abc'), 0);
  assert.ok(Object.is(clampOffset(-0.01), 0));
  assert.equal(offsetLabel(0), 'Chuẩn');
  assert.equal(offsetLabel(0.3), 'Chữ chậm 0,3s');
  assert.equal(offsetLabel(-1), 'Chữ nhanh 1,0s');
});

test('bài kế tiếp: hàng chờ "hát sau" đứng trước thứ tự danh sách', () => {
  const order = ['a', 'b', 'c', 'd'];
  assert.equal(nextInLine(order, [], undefined), 'a');
  assert.equal(nextInLine(order, [], 'b'), 'c');
  assert.equal(nextInLine(order, [], 'd'), null);
  assert.equal(nextInLine(order, ['d', 'a'], 'b'), 'd');
  assert.equal(nextInLine(order, ['b', 'khong-co', 'a'], 'b'), 'a', 'bỏ qua bài đang hát và bài không còn trong phòng');
});

test('không có mốc từng chữ thì chia đều theo độ dài chữ, phủ đúng cả câu', () => {
  const line = { text: 'a bbb', start: 10, end: 16 };
  const times = wordTimes(line);
  assert.deepEqual(times, [[10, 12], [12, 16]]);
  assert.deepEqual(lineTokens('  a   bbb  '), ['a', 'bbb']);
  // Số mốc không khớp số chữ (lời đã sửa) thì cũng chia đều.
  assert.deepEqual(wordTimes({ ...line, words: [[10, 11]] }), times);
});
