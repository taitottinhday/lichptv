import test from 'node:test';
import assert from 'node:assert/strict';
import { mp3Frame, peaksOf, sliceMp3 } from '../ringtone.js';

// Khung MPEG1 Layer III 128 kbps 44.1 kHz: 417 byte, 1152 mẫu.
const frame = (mark = 0, tag = '') => {
  const bytes = new Uint8Array(417).fill(mark);
  bytes.set([0xff, 0xfb, 0x90, 0x00]);
  [...tag].forEach((char, index) => { bytes[36 + index] = char.charCodeAt(0); });
  return bytes;
};
const join = (parts) => new Uint8Array(parts.flatMap((part) => [...part]));
const FRAME_SECONDS = 1152 / 44100;

test('đọc đúng khung và từ chối byte rác', () => {
  assert.deepEqual(mp3Frame(frame(), 0), { size: 417, seconds: FRAME_SECONDS });
  assert.equal(mp3Frame(new Uint8Array([0xff, 0x00, 0x90, 0x00]), 0), null);
});

test('cắt đúng đoạn, bỏ thẻ ID3 và khung mục lục Info', () => {
  const id3 = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 5, 1, 2, 3, 4, 5]);
  const file = join([id3, frame(0, 'Info'), ...Array.from({ length: 200 }, (_, index) => frame(index % 100 + 1))]);
  const clip = sliceMp3(file, 100 * FRAME_SECONDS, 10 * FRAME_SECONDS);
  assert.equal(clip.bytes.length, 10 * 417);
  assert.equal(clip.bytes[4], 1, 'bắt đầu đúng khung thứ 100');
  assert.ok(Math.abs(clip.duration - 10 * FRAME_SECONDS) < 1e-9);
  assert.ok(Math.abs(clip.start - 100 * FRAME_SECONDS) < 1e-9);
  assert.equal(sliceMp3(file, 0, 1000).bytes.length, 200 * 417, 'dài quá thì lấy đến hết bài');
  assert.equal(sliceMp3(new Uint8Array(100), 0, 10).bytes.length, 0, 'không phải MP3 thì rỗng');
});

test('dạng sóng chuẩn hóa về 0 đến 1', () => {
  const samples = new Float32Array(800);
  samples.fill(0.5, 400);
  assert.deepEqual(peaksOf(samples, 2), [0, 1]);
  assert.deepEqual(peaksOf(new Float32Array(10), 2), [0, 0]);
});
