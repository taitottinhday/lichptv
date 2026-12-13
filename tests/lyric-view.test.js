import test from 'node:test';
import assert from 'node:assert/strict';
import { gapAt, gapDotLevels, lineFill, lineWordsHtml, seekTimeForLine, GAP_MIN_SECONDS } from '../lyric-view.js';
import { LINE_HOLD_SECONDS, mapSyncToDisplay, syncPosition, validateSyncPayload } from '../lyric-sync.js';

const lines = [
  { index: 0, start: 20, end: 23 },
  { index: 1, start: 24, end: 27 },
  { index: 2, start: 45, end: 48 }
];

test('đoạn dạo đầu dài: ba chấm chạy từ đầu bài đến câu đầu', () => {
  assert.deepEqual(gapAt(lines, 0), { next: 0, progress: 0 });
  assert.deepEqual(gapAt(lines, 10), { next: 0, progress: 0.5 });
  assert.equal(gapAt(lines, 20), null, 'vào câu là hết chấm');
  assert.equal(gapAt([{ start: 3, end: 5 }], 1), null, 'dạo ngắn thì không hiện');
});

test('dạo giữa bài: chỉ hiện sau khi câu vừa hát tắt, ngắt câu ngắn thì không', () => {
  assert.equal(gapAt(lines, 23.5), null, 'khoảng nghỉ 1 giây giữa hai câu');
  assert.equal(gapAt(lines, 27 + LINE_HOLD_SECONDS), null);
  const middle = gapAt(lines, 36.6);
  assert.equal(middle.next, 2);
  assert.ok(Math.abs(middle.progress - 0.5) < 1e-9);
  assert.equal(gapAt(lines, 47), null);
  assert.equal(gapAt(lines, 200), null, 'hết bài không có câu kế');
  assert.equal(gapAt([], 5), null);
  assert.equal(gapAt(lines, NaN), null);
});

test('có ba chấm thì không câu nào đang sáng', () => {
  for (let time = 0; time < 60; time += 0.05) {
    if (gapAt(lines, time)) assert.equal(syncPosition(lines, time).current, -1, `t=${time}`);
  }
  assert.ok(GAP_MIN_SECONDS > LINE_HOLD_SECONDS);
});

test('ba chấm sáng lần lượt', () => {
  assert.deepEqual(gapDotLevels(0), [0, 0, 0]);
  assert.deepEqual(gapDotLevels(0.5), [1, 0.5, 0]);
  assert.deepEqual(gapDotLevels(1), [1, 1, 1]);
  assert.deepEqual(gapDotLevels(7), [1, 1, 1]);
});

test('mỗi chữ một thẻ, giữ khoảng trắng và thoát ký tự HTML', () => {
  const escape = (value) => value.replaceAll('<', '&lt;');
  assert.equal(lineWordsHtml('Xin  <chào>', escape), '<span class="lw">Xin</span>  <span class="lw">&lt;chào></span>');
  assert.equal(lineWordsHtml('', escape), '');
});

test('tô từng chữ đúng mốc hát; câu không chắc thì sáng nguyên câu', () => {
  const line = { words: [[10, 11], [12, 14]] };
  assert.deepEqual(lineFill(line, 'Xin chào', 9), [0, 0]);
  assert.deepEqual(lineFill(line, 'Xin chào', 10.5), [0.5, 0]);
  assert.deepEqual(lineFill(line, 'Xin chào', 11.5), [1, 0], 'ca sĩ ngân giữa hai chữ thì chữ sau chưa sáng');
  assert.deepEqual(lineFill(line, 'Xin chào', 13), [1, 0.5]);
  assert.equal(lineFill({ ...line, estimated: true }, 'Xin chào', 13), null);
  assert.equal(lineFill({ start: 1, end: 2 }, 'Xin chào', 1.5), null, 'không có mốc chữ thì không bịa');
  assert.equal(lineFill(line, 'Xin chào bạn', 13), null, 'lời hiển thị khác số chữ');
  assert.equal(lineFill(null, 'Xin chào', 13), null);
});

test('mốc từng chữ đi qua được khâu ghép lời đang hiển thị', () => {
  const payload = validateSyncPayload({ schemaVersion: 1, status: 'verified', audioDuration: 100, lines: [
    { i: 0, text: 'Xin chào', start: 10, end: 13, w: [0, 100, 150, 280] },
    { i: 1, text: 'Tạm biệt', start: 14, end: 16 }
  ] });
  const mapped = mapSyncToDisplay(payload.lines, ['Xin chào', 'Tạm biệt']);
  assert.deepEqual(mapped[0].words, [[10, 11], [11.5, 12.8]]);
  assert.equal('words' in mapped[1], false);
});

test('bấm vào câu: tua tới đúng câu đó kể cả khi đã chỉnh chữ sớm/trễ', () => {
  for (const offset of [-2, -0.3, 0, 0.1, 0.7, 2]) {
    for (const [position, line] of lines.entries()) {
      const time = seekTimeForLine(line.start, offset) - offset;
      assert.equal(syncPosition(lines, time).current, position, `offset=${offset} câu ${position}`);
    }
  }
  assert.equal(seekTimeForLine(0.5, -2), 0);
});
