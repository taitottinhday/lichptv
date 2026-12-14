import test from 'node:test';
import assert from 'node:assert/strict';
import { hueFor, themeFor } from '../karaoke-scenery.js';

const song = (title, songId = title) => ({ title, songId });

test('tên bài quyết định cảnh nền', () => {
  assert.equal(themeFor(song('Cơn mưa tình yêu')), 'rain');
  assert.equal(themeFor(song('Gọi tên em trong đêm')), 'night');
  assert.equal(themeFor(song('Hoa nở không màu')), 'petals');
  assert.equal(themeFor(song('Nắng ấm xa dần')), 'sun');
  assert.equal(themeFor(song('Hạnh phúc mới, yêu em')), 'hearts');
  assert.equal(themeFor(song('Biển nhớ')), 'sea');
});

test('so đúng từ có dấu, không nhầm "mùa" với "mưa" hay "sao" trong "xao"', () => {
  assert.equal(themeFor(song('Mùa xuân')), 'petals');
  assert.notEqual(themeFor(song('Mùa yêu')), 'rain');
  assert.notEqual(themeFor(song('Xao xuyến')), 'night');
});

test('bài không có từ gợi ý vẫn có cảnh, màu cố định theo bài', () => {
  const unknown = song('Zzz', 'zzz');
  assert.ok(['bokeh', 'hearts', 'night', 'petals'].includes(themeFor(unknown)));
  assert.equal(themeFor(unknown), themeFor(unknown));
  assert.equal(themeFor(null), 'bokeh');
  const hue = hueFor(song('Cơn mưa tình yêu', 'con-mua'));
  assert.ok(hue >= 0 && hue < 360);
  assert.equal(hue, hueFor(song('Cơn mưa tình yêu', 'con-mua')));
});
