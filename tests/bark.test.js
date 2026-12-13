import test from 'node:test';
import assert from 'node:assert/strict';
import { barkMessage, createBarkSender, looksLikeCaf, parseBarkKey } from '../bark.js';
import { cafFromSamples, loopStarts } from '../caf.js';
import { buildAttendancePayload, normalizeAttendanceSettings } from '../attendance-core.js';

const KEY = 'F5u42Bd3HyW8KxkUqo2gRA';
const HASH = 'a'.repeat(64);

test('đọc khóa Bark từ đường dẫn chép trong app hoặc từ khóa trần', () => {
  assert.equal(parseBarkKey(`https://api.day.app/${KEY}/Nội dung thử`), KEY);
  assert.equal(parseBarkKey(`  https://api.day.app/${KEY}/  `), KEY);
  assert.equal(parseBarkKey(KEY), KEY);
  assert.equal(parseBarkKey(''), '', 'chuỗi rỗng là gỡ kết nối');
  assert.equal(parseBarkKey('https://api.day.app/'), null);
  assert.equal(parseBarkKey('khong phai khoa'), null);
  assert.equal(parseBarkKey('abc'), null);
});

test('thiết lập Bark được kiểm tra trước khi lưu', () => {
  const clean = normalizeAttendanceSettings({ barkKey: KEY, barkVolume: 9, barkSound: HASH, barkSoundTitle: 'Bài hát' });
  assert.equal(clean.barkKey, KEY);
  assert.equal(clean.barkVolume, 9);
  assert.equal(clean.barkSound, HASH);
  assert.equal(clean.barkSoundTitle, 'Bài hát');
  const bad = normalizeAttendanceSettings({ barkKey: 'x y', barkVolume: 50, barkSound: '../etc' });
  assert.equal(bad.barkKey, '');
  assert.equal(bad.barkVolume, 7);
  assert.equal(bad.barkSound, '');
});

test('mỗi lần nhắc, Bark reo lặp 30 giây, reo cả khi im lặng, bấm vào mở trang tắt chuông', () => {
  const payload = buildAttendancePayload({ slotId: 'checkin', dateKey: '2026-12-14', ring: 2, ackToken: 'abc.def', time: '07:30' });
  const message = barkMessage({ key: KEY, payload, origin: 'https://app.test', settings: { barkVolume: 8, barkSound: HASH } });
  assert.equal(message.device_key, KEY);
  assert.equal(message.call, undefined, 'Bark 1.6.6 bỏ nhạc riêng khi có call=1, file .caf đã tự lặp đủ 30 giây');
  assert.equal(message.level, 'critical');
  assert.equal(message.volume, '8');
  assert.equal(message.id, 'attendance-2026-12-14-checkin');
  assert.equal(message.soundUrl, `https://app.test/api/attendance/ringtone/${HASH}.caf`);
  assert.equal(message.url, 'https://app.test/api/attendance/tap?t=abc.def');
  assert.match(message.title, /07:30/);
  const plain = barkMessage({ key: KEY, payload: { ...payload, test: true }, origin: 'https://app.test' });
  assert.equal(plain.soundUrl, undefined, 'chưa có nhạc riêng thì dùng tiếng báo thức của Bark');
  assert.equal(plain.sound, 'alarm');
  assert.equal(plain.call, '1', 'tiếng có sẵn của Bark thì nhờ Bark lặp 30 giây');
  assert.equal(plain.url, 'https://app.test/api/attendance/tap?test=1&slot=checkin');
});

test('gửi tới máy chủ Bark và báo lỗi khi Bark từ chối', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return calls.length === 1 ? new Response('{}') : new Response(JSON.stringify({ message: 'failed to get device token' }), { status: 400 });
  };
  const bark = createBarkSender({ origin: 'https://app.test', server: 'https://bark.test/', fetchImpl });
  const payload = buildAttendancePayload({ slotId: 'checkout', dateKey: '2026-12-14', ackToken: 't' });
  assert.equal(await bark.ring({ barkKey: '' }, payload), false, 'chưa nối Bark thì không gửi');
  assert.equal(await bark.ring({ barkKey: KEY }, payload), true);
  assert.equal(calls[0].url, 'https://bark.test/push');
  await assert.rejects(bark.clear({ barkKey: KEY }, 'attendance-2026-12-14-checkout'), /400.*device token/);
  assert.deepEqual(calls[1].body, { device_key: KEY, id: 'attendance-2026-12-14-checkout', delete: '1' });
});

test('đóng gói .caf đúng chuẩn để iPhone phát làm tiếng thông báo', () => {
  const samples = Float32Array.from({ length: 2205 }, (_, index) => Math.sin(index / 5) * 0.5);
  const bytes = cafFromSamples(samples, 22050);
  const view = new DataView(bytes.buffer);
  assert.equal(bytes.length, 68 + samples.length * 2);
  assert.ok(looksLikeCaf(bytes));
  assert.equal(view.getFloat64(20), 22050);
  assert.equal(String.fromCharCode(...bytes.subarray(28, 32)), 'lpcm');
  assert.equal(String.fromCharCode(...bytes.subarray(52, 56)), 'data');
  assert.equal(Number(view.getBigInt64(56)), samples.length * 2 + 4);
  // Đã nâng âm lượng: đỉnh gần mức tối đa.
  let peak = 0;
  for (let at = 68; at < bytes.length; at += 2) peak = Math.max(peak, Math.abs(view.getInt16(at, true)));
  assert.ok(peak > 0.9 * 0x7fff);
  assert.equal(looksLikeCaf(new Uint8Array(100)), false);
});

test('đoạn nhạc ngắn được lặp cho gần đủ 30 giây, đoạn dài thì phát một lượt', () => {
  assert.deepEqual(loopStarts(20, 29.5), [0, 20]);
  assert.deepEqual(loopStarts(15, 29.5), [0, 15]);
  assert.deepEqual(loopStarts(29, 29), [0]);
  assert.deepEqual(loopStarts(0, 29.5), []);
});
