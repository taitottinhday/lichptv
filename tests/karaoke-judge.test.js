import test from 'node:test';
import assert from 'node:assert/strict';
import { karaokePitchFromBuffer, lineGrade, lineScore, steadiness, summarizePerformance, voiceThreshold } from '../karaoke-judge.js';
import { saveBest } from '../karaoke-score.js';

const line = (active, total = 20, pitches = Array(active).fill(220)) => ({ total, active, pitches, rms: active * 0.05 });

test('im lặng được 0 điểm, hát đầy đủ và đều được điểm tối đa', () => {
  assert.equal(lineScore(line(0)), 0);
  assert.equal(lineScore(line(18)), 100);
  assert.equal(summarizePerformance([line(0), line(0)]).total, 0);
  const great = summarizePerformance([line(18), line(19), line(20)]);
  assert.equal(great.total, 100);
  assert.equal(great.stars, 5);
  assert.equal(great.bestCombo, 3);
  const half = summarizePerformance([line(18), line(0), line(18), line(0)]);
  assert.ok(half.total > 35 && half.total < 65, `nửa bài: ${half.total}`);
  assert.equal(half.parts.lyrics, 50);
  assert.equal(summarizePerformance([line(2, 2)]), null, 'câu quá ngắn thì chưa chấm');
});

test('giọng ngân ổn định hơn tiếng ồn nhảy loạn', () => {
  assert.equal(steadiness([220, 220, 220]), 100);
  assert.ok(steadiness([110, 190, 120, 200, 115]) < 20);
  assert.equal(steadiness([]), 0);
});

test('ngưỡng giọng tăng theo tiếng ồn nền nhưng có chặn trên dưới', () => {
  assert.equal(voiceThreshold([]), 0.009);
  assert.equal(voiceThreshold([0.001, 0.001, 0.001]), 0.009);
  assert.ok(Math.abs(voiceThreshold([0.02, 0.02, 0.02]) - 0.032) < 1e-9);
  assert.equal(voiceThreshold([0.5]), 0.05);
  assert.equal(lineGrade(90).good, true);
  assert.equal(lineGrade(10).good, false);
});

test('kỷ lục chỉ cập nhật khi điểm cao hơn', () => {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key) || null, setItem: (key, value) => data.set(key, value) };
  assert.deepEqual(saveBest('a', 70, storage), { previous: 0, record: true });
  assert.deepEqual(saveBest('a', 60, storage), { previous: 70, record: false });
  assert.deepEqual(saveBest('a', 90, storage), { previous: 70, record: true });
});

test('một nốt ngân cho ra đúng cao độ ở mọi khung đo, không nhảy sang bội số', () => {
  for (const hz of [110, 220, 330, 440]) {
    for (let start = 0; start < 5; start += 1) {
      const buffer = Float32Array.from({ length: 2048 }, (_, index) => 0.2 * Math.sin((2 * Math.PI * hz * (index + start * 701)) / 48000));
      const found = karaokePitchFromBuffer(buffer, 48000);
      assert.ok(Math.abs(found - hz) / hz < 0.02, `${hz} Hz ra ${found}`);
    }
  }
  assert.equal(karaokePitchFromBuffer(new Float32Array(2048), 48000), null);
});
