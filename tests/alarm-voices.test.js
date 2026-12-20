import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { barkMessage } from '../bark.js';
import {
  ALARM_SYNTH_IDS, ALARM_VOICES, ATTENDANCE_SLOT_IDS, DEFAULT_ATTENDANCE_SETTINGS,
  alarmVoicePath, buildAttendancePayload, normalizeAttendanceSettings
} from '../attendance-core.js';
import { ALARM_TONES } from '../attendance-ui.js';

const KEY = 'F5u42Bd3HyW8KxkUqo2gRA';
const HASH = 'a'.repeat(64);
const bark = (slotId, settings) => barkMessage({
  key: KEY, origin: 'https://app.test', settings, payload: buildAttendancePayload({ slotId, dateKey: '2026-12-14' })
});

test('mỗi mốc mặc định một giọng nhắc, chỉ nhận lựa chọn hợp lệ của đúng mốc đó', () => {
  assert.deepEqual(ATTENDANCE_SLOT_IDS.map((slot) => DEFAULT_ATTENDANCE_SETTINGS[`${slot}Sound`]), ['voice', 'voice', 'voice']);
  const picked = normalizeAttendanceSettings({ checkinSound: 'melody', checkoutSound: 'custom', eveningSound: 'chime' });
  assert.deepEqual([picked.checkinSound, picked.checkoutSound, picked.eveningSound], ['melody', 'custom', 'chime']);
  const bad = normalizeAttendanceSettings({ checkinSound: 'duet', checkoutSound: '../etc', eveningSound: 'eva' });
  assert.deepEqual([bad.checkinSound, bad.checkoutSound, bad.eveningSound], ['voice', 'voice', 'voice']);
  // Chuông cũ (Adam, Eva, hai giọng) đã bỏ: ai đang lưu lựa chọn cũ thì về giọng mới.
  const legacy = normalizeAttendanceSettings({ checkinSound: 'adam', checkoutSound: 'eva', eveningSound: 'duet' });
  assert.deepEqual([legacy.checkinSound, legacy.checkoutSound, legacy.eveningSound], ['voice', 'voice', 'voice']);
  assert.deepEqual([...ALARM_SYNTH_IDS].sort(), Object.keys(ALARM_TONES).sort(), 'danh sách chuông tổng hợp khớp bộ phát');
});

test('buổi sáng dùng giọng check in; buổi chiều và buổi tối dùng chung một giọng check out', () => {
  assert.equal(alarmVoicePath('checkin', 'voice'), '/alarms/checkin.mp3');
  assert.equal(alarmVoicePath('checkout', 'voice'), '/alarms/checkout-v2.mp3');
  assert.equal(alarmVoicePath('evening', 'voice'), '/alarms/checkout-v2.mp3');
  assert.equal(alarmVoicePath('evening', 'voice', 'caf'), '/alarms/checkout-v2.caf');
  assert.equal(alarmVoicePath('checkin', 'adam'), '', 'giọng cũ không còn');
  assert.deepEqual(readdirSync('public/alarms').sort(), ['checkin.caf', 'checkin.mp3', 'checkout-v2.caf', 'checkout-v2.mp3'], 'không còn file chuông cũ');
});

test('đủ file cho mọi giọng, file CAF đúng định dạng và dưới 30 giây để iPhone chịu phát', () => {
  for (const [slot, voices] of Object.entries(ALARM_VOICES)) {
    for (const voice of voices) {
      assert.ok(statSync(`public${alarmVoicePath(slot, voice.id)}`).size > 50_000, `${slot} ${voice.id}: mp3`);
      const caf = readFileSync(`public${alarmVoicePath(slot, voice.id, 'caf')}`);
      assert.equal(caf.toString('latin1', 0, 4), 'caff');
      const rate = caf.readDoubleBE(20);
      const seconds = (caf.length - 68) / 2 / rate;
      assert.ok(seconds > 8 && seconds < 30, `${slot} ${voice.id}: ${seconds.toFixed(1)} giây`);
    }
  }
});

test('Bark reo đúng chuông của từng mốc', () => {
  const settings = { checkinSound: 'voice', checkoutSound: 'custom', eveningSound: 'classic', barkSound: HASH };
  assert.equal(bark('checkin', settings).soundUrl, 'https://app.test/alarms/checkin.caf');
  assert.equal(bark('evening', { eveningSound: 'voice' }).soundUrl, 'https://app.test/alarms/checkout-v2.caf');
  assert.equal(bark('checkout', { checkoutSound: 'voice' }).soundUrl, 'https://app.test/alarms/checkout-v2.caf');
  assert.equal(bark('checkin', settings).call, undefined);
  assert.equal(bark('checkout', settings).soundUrl, `https://app.test/api/attendance/ringtone/${HASH}.caf`);
  const synth = bark('evening', settings);
  assert.equal(synth.soundUrl, undefined, 'chuông tổng hợp: Bark dùng tiếng báo thức của nó');
  assert.equal(synth.call, '1');
  assert.equal(bark('checkout', { checkoutSound: 'custom' }).soundUrl, undefined, 'chưa gửi đoạn nhạc lên thì dùng tiếng Bark');
});
