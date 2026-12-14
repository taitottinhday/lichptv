import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  KEY_LIMIT, TEMPO_MAX, TEMPO_MIN, clampKey, clampTempo, keyLabel, readTune, readVocalMode, saveTune, saveVocalMode, tempoLabel
} from '../karaoke-sound.js';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
}

test('tông và nhịp bị giới hạn trong khoảng còn nghe được', () => {
  assert.equal(clampKey(99), KEY_LIMIT);
  assert.equal(clampKey(-99), -KEY_LIMIT);
  assert.equal(clampKey('2.4'), 2);
  assert.equal(clampKey('abc'), 0);
  assert.ok(Object.is(clampKey(-0.2), 0), 'không ra -0');
  assert.equal(clampTempo(3), TEMPO_MAX);
  assert.equal(clampTempo(0.1), TEMPO_MIN);
  assert.equal(clampTempo(undefined), 1);
  assert.equal(clampTempo(0), 1);
  // Cộng dồn từng nấc 5% không bị lẻ số.
  assert.equal(clampTempo(clampTempo(clampTempo(1 - 0.05) - 0.05) + 0.1), 1);
});

test('nhãn hiển thị', () => {
  assert.equal(keyLabel(0), 'Gốc');
  assert.equal(keyLabel(3), '+3');
  assert.equal(keyLabel(-4), '−4');
  assert.equal(tempoLabel(1), 'Gốc');
  assert.equal(tempoLabel(0.9), '90%');
});

test('tông và nhịp nhớ riêng từng bài, về gốc thì xóa', () => {
  const storage = memoryStorage();
  saveTune('bai-a', { key: -3, tempo: 0.9 }, storage);
  saveTune('bai-b', { key: 2, tempo: 1 }, storage);
  assert.deepEqual(readTune('bai-a', storage), { key: -3, tempo: 0.9 });
  assert.deepEqual(readTune('bai-b', storage), { key: 2, tempo: 1 });
  assert.deepEqual(readTune('bai-c', storage), { key: 0, tempo: 1 });
  saveTune('bai-a', { key: 0, tempo: 1 }, storage);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem('lichptv-karaoke-tune'))), ['bai-b']);
});

test('bộ nhớ trình duyệt hỏng hoặc bị chặn thì dùng mặc định', () => {
  for (const bad of ['{', '[1]', 'null', '"x"']) {
    assert.deepEqual(readTune('bai-a', memoryStorage({ 'lichptv-karaoke-tune': bad })), { key: 0, tempo: 1 });
  }
  const blocked = { getItem() { throw new Error('chặn'); }, setItem() { throw new Error('chặn'); } };
  assert.deepEqual(readTune('bai-a', blocked), { key: 0, tempo: 1 });
  assert.equal(readVocalMode(blocked), 'off');
  saveTune('bai-a', { key: 1, tempo: 1 }, blocked);
  saveVocalMode('guide', blocked);
});

test('giọng dẫn được nhớ, “bản gốc” chỉ là nghe mẫu nên không nhớ', () => {
  const storage = memoryStorage();
  assert.equal(readVocalMode(storage), 'off');
  saveVocalMode('guide', storage);
  assert.equal(readVocalMode(storage), 'guide');
  saveVocalMode('full', storage);
  assert.equal(readVocalMode(storage), 'guide');
  saveVocalMode('off', storage);
  assert.equal(readVocalMode(storage), 'off');
});

test('mỗi bản giọng dẫn đã đưa lên đều có beat tương ứng và cùng độ dài', async () => {
  const load = async (name) => JSON.parse(await readFile(new URL(`../public/${name}`, import.meta.url), 'utf8')).entries;
  const [guides, beats] = await Promise.all([load('guide-manifest.json'), load('instrumental-manifest.json')]);
  assert.ok(Object.keys(guides).length > 0);
  for (const [songId, entry] of Object.entries(guides)) {
    assert.equal(entry.objectKey, `guide/${songId}.mp3`);
    assert.ok(beats[songId], `${songId} có giọng dẫn mà không có beat`);
    assert.equal(entry.durationSeconds, beats[songId].durationSeconds, songId);
  }
});
