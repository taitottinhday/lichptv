import test from 'node:test';
import assert from 'node:assert/strict';
import { slotAppliesToDay, slotDeadlineMs, slotStartMs } from '../attendance-core.js';
import { ATTENDANCE_SCHEMA_SQL, createAckTokenSigner, createAttendanceService, createMemoryAttendanceStore } from '../attendance-service.js';
import { getScheduleCode } from '../schedule-data.js';

const DAY = '2026-12-14'; // Thứ Hai, lịch lặp lại: ca hành chính (HC)
const SUNDAY = '2026-12-13'; // Chủ nhật: nghỉ (18)
const midnight = (day) => slotStartMs(day, 'checkin') - (7 * 60 + 30) * 60000;
const at = (hh, mm, day = DAY) => midnight(day) + (hh * 60 + mm) * 60000;

function harness({ schedule = {}, readSchedule, startMs = at(7, 0) } = {}) {
  let clock = startMs;
  const pushes = [];
  const store = createMemoryAttendanceStore();
  const tokens = createAckTokenSigner('unit-test-secret-unit-test-secret-1234');
  const service = createAttendanceService({
    store,
    tokens,
    now: () => clock,
    sendPush: async (role, payload) => { pushes.push({ role, payload, at: clock }); return 1; },
    countSubscriptions: async () => 1,
    readSchedule: readSchedule || (async () => schedule),
    getScheduleCode,
    logger: { warn() {}, error() {} }
  });
  return { service, store, tokens, pushes, setClock: (value) => { clock = value; }, get clock() { return clock; } };
}

async function runMinutes(h, fromMs, toMs) {
  for (let ms = fromMs; ms <= toMs; ms += 60000) {
    h.setClock(ms);
    await h.service.tick();
  }
}

test('07:30 Vy nhận chuông đầu tiên, quản trị chưa bật nên không nhận', async () => {
  const h = harness();
  await runMinutes(h, at(7, 28), at(7, 31));
  assert.equal(h.pushes.length, 1);
  assert.equal(h.pushes[0].role, 'vy');
  assert.equal(h.pushes[0].at, at(7, 30));
  assert.equal(h.pushes[0].payload.slot, 'checkin');
  assert.ok(h.pushes[0].payload.ackToken.length > 20);
});

test('gọi tick hai lần trong cùng một phút không gửi trùng', async () => {
  const h = harness({ startMs: at(7, 30) });
  await Promise.all([h.service.tick(), h.service.tick(), h.service.tick()]);
  assert.equal(h.pushes.length, 1);
});

test('chuông lặp mỗi 2 phút rồi dừng ngay khi bấm Đã chấm công bằng nút trên thông báo (token)', async () => {
  const h = harness();
  await runMinutes(h, at(7, 30), at(7, 37));
  assert.deepEqual(h.pushes.map((p) => p.at), [at(7, 30), at(7, 32), at(7, 34), at(7, 36)]);
  assert.deepEqual(h.pushes.map((p) => p.payload.ring), [1, 2, 3, 4]);
  const claims = h.tokens.verify(h.pushes.at(-1).payload.ackToken, h.clock);
  assert.deepEqual(claims, { role: 'vy', dateKey: DAY, slot: 'checkin' });
  h.setClock(at(7, 37));
  const result = await h.service.ack({ ...claims, action: 'done' });
  assert.equal(result.ok, true);
  await runMinutes(h, at(7, 38), at(8, 30));
  assert.equal(h.pushes.length, 4, 'không kêu thêm sau khi đã chấm công');
  const overview = await h.service.overview('vy');
  assert.equal(overview.ringingSlot, null);
  assert.equal(overview.slots[0].display, 'done');
  assert.equal(overview.history[0].checkin, 'done');
});

test('báo lại 5 phút: im lặng rồi kêu lại', async () => {
  const h = harness();
  await runMinutes(h, at(7, 30), at(7, 31));
  h.setClock(at(7, 31));
  assert.equal((await h.service.ack({ role: 'vy', slot: 'checkin', dateKey: DAY, action: 'snooze' })).ok, true);
  await runMinutes(h, at(7, 32), at(7, 35));
  assert.equal(h.pushes.length, 1, 'đang báo lại thì im lặng');
  assert.equal((await h.service.overview('vy')).slots[0].display, 'snoozed');
  await runMinutes(h, at(7, 36), at(7, 36));
  assert.equal(h.pushes.length, 2);
  assert.equal(h.pushes[1].at, at(7, 36));
});

test('không phản hồi: kêu mãi tới giờ ra ca, khi đó chuông ra ca thay chuông vào ca', async () => {
  const h = harness();
  await runMinutes(h, at(7, 25), at(16, 36));
  const slots = h.pushes.map((p) => p.payload.slot);
  assert.equal(slots.filter((slot) => slot === 'checkin').length, 270);
  assert.equal(slots.filter((slot) => slot === 'checkout').length, 4);
  assert.ok(h.pushes.every((p, i) => !i || p.at - h.pushes[i - 1].at === 120000), 'luôn cách nhau đúng 2 phút');
  const overview = await h.service.overview('vy');
  assert.equal(overview.slots[0].display, 'missed');
  assert.equal(overview.history.length, 7);
  assert.equal(overview.history[0].checkin, 'missed');
  assert.equal(overview.ringingSlot, 'checkout');
});

test('buổi chiều 16:30 kêu riêng, độc lập với buổi sáng', async () => {
  const h = harness();
  h.setClock(at(7, 30));
  await h.service.tick();
  await h.service.ack({ role: 'vy', slot: 'checkin', dateKey: DAY, action: 'done' });
  await runMinutes(h, at(16, 28), at(16, 31));
  const checkout = h.pushes.filter((p) => p.payload.slot === 'checkout');
  assert.equal(checkout.length, 1);
  assert.equal(checkout[0].at, at(16, 30));
  assert.match(checkout[0].payload.title, /16:30/);
});

test('Chủ nhật được nghỉ: không kêu mốc nào, kể cả khi tắt "bỏ qua ngày nghỉ"', async () => {
  const h = harness({ startMs: at(7, 0, SUNDAY) });
  await runMinutes(h, at(7, 29, SUNDAY), at(7, 33, SUNDAY));
  assert.equal(h.pushes.length, 0);
  const sunday = await h.service.overview('vy');
  assert.deepEqual(sunday.slots.map((slot) => [slot.display, slot.appliesToday]), [['restday', false], ['restday', false], ['unset', false]], 'buổi tối chưa đặt giờ nên vẫn là chưa đặt');
  await h.service.updateSettings('vy', { skipDaysOff: false, eveningTime: '21:00' });
  assert.deepEqual((await h.service.overview('vy')).slots.map((slot) => slot.display), ['restday', 'restday', 'restday']);
  await runMinutes(h, at(7, 34, SUNDAY), at(7, 36, SUNDAY));
  await runMinutes(h, at(16, 29, SUNDAY), at(16, 31, SUNDAY));
  await runMinutes(h, at(20, 59, SUNDAY), at(21, 1, SUNDAY));
  assert.equal(h.pushes.length, 0, 'Chủ nhật không có thông báo nào');
});

test('ngày nghỉ rơi vào thứ 2 đến thứ 7 vẫn được bỏ qua, tắt "bỏ qua ngày nghỉ" thì kêu', async () => {
  const h = harness({ schedule: { [DAY]: '18' } });
  await runMinutes(h, at(7, 29), at(7, 33));
  assert.equal(h.pushes.length, 0);
  assert.equal((await h.service.overview('vy')).slots[0].display, 'skipped');
  await h.service.updateSettings('vy', { skipDaysOff: false });
  await runMinutes(h, at(7, 34), at(7, 35));
  assert.equal(h.pushes.length, 1);
});

test('ca D chỉ nhắc vào ca, ca N không nhắc, lịch đã chỉnh tay được ưu tiên hơn lịch lặp', async () => {
  const dShift = harness({ schedule: { [DAY]: 'D' } });
  await runMinutes(dShift, at(7, 29), at(7, 31));
  await runMinutes(dShift, at(16, 29), at(16, 31));
  // Ca D không có ra ca lúc 16:30 nên chỉ còn chuông vào ca (chưa bấm thì vẫn nhắc tiếp).
  assert.deepEqual([...new Set(dShift.pushes.map((p) => p.payload.slot))], ['checkin']);

  const nightShift = harness({ schedule: { [DAY]: 'N' } });
  await runMinutes(nightShift, at(7, 29), at(7, 31));
  assert.equal(nightShift.pushes.length, 0);
});

test('đọc lịch bị lỗi thì vẫn nhắc (thà nhắc dư còn hơn quên chấm công)', async () => {
  const h = harness({ readSchedule: async () => { throw new Error('PostgreSQL lỗi'); } });
  await runMinutes(h, at(7, 29), at(7, 31));
  assert.equal(h.pushes.length, 1);
});

test('gửi push lỗi không làm mất trạng thái; lần sau vẫn thử lại đúng nhịp', async () => {
  let fail = true;
  const store = createMemoryAttendanceStore();
  let clock = at(7, 30);
  const sent = [];
  const service = createAttendanceService({
    store,
    tokens: createAckTokenSigner('unit-test-secret-unit-test-secret-1234'),
    now: () => clock,
    sendPush: async (role, payload) => { if (fail) throw new Error('mạng lỗi'); sent.push(payload.ring); return 1; },
    countSubscriptions: async () => 0,
    readSchedule: async () => ({}),
    getScheduleCode,
    logger: { warn() {}, error() {} }
  });
  await service.tick();
  fail = false;
  clock = at(7, 32);
  await service.tick();
  assert.deepEqual(sent, [2], 'lần 1 đã tính là một lần kêu; lần 2 gửi được');
  assert.equal((await service.overview('vy')).pushSubscribed, false);
});

test('chạy tick và bấm tắt cùng lúc: chấm công luôn thắng, không bị tick ghi đè', async () => {
  for (let round = 0; round < 20; round += 1) {
    const h = harness({ startMs: at(7, 30) });
    await Promise.all([
      h.service.tick(),
      h.service.ack({ role: 'vy', slot: 'checkin', dateKey: DAY, action: 'done' }),
      h.service.tick()
    ]);
    const state = await h.store.getState('vy', DAY, 'checkin');
    assert.equal(state.status, 'done');
    h.setClock(at(7, 40));
    await h.service.tick();
    assert.equal((await h.store.getState('vy', DAY, 'checkin')).status, 'done');
  }
});

test('ack: từ chối mốc lạ, ngày xa, ngày sai định dạng, hành động lạ; cho phép xác nhận hôm qua', async () => {
  const h = harness({ startMs: at(8, 0) });
  assert.equal((await h.service.ack({ role: 'vy', slot: 'lunch', dateKey: DAY, action: 'done' })).code, 'INVALID_SLOT');
  assert.equal((await h.service.ack({ role: 'vy', slot: 'checkin', dateKey: '14/12/2026', action: 'done' })).code, 'INVALID_DATE');
  assert.equal((await h.service.ack({ role: 'vy', slot: 'checkin', dateKey: '2026-12-10', action: 'done' })).code, 'DATE_OUT_OF_RANGE');
  assert.equal((await h.service.ack({ role: 'vy', slot: 'checkin', dateKey: '2026-12-20', action: 'done' })).code, 'DATE_OUT_OF_RANGE');
  assert.equal((await h.service.ack({ role: 'vy', slot: 'checkin', dateKey: DAY, action: 'delete' })).ok, false);
  assert.equal((await h.service.ack({ role: 'hacker', slot: 'checkin', dateKey: DAY, action: 'done' })).code, 'INVALID_SLOT');
  assert.equal((await h.service.ack({ role: 'vy', slot: 'checkin', dateKey: '2026-12-13', action: 'done' })).ok, true);
});

test('hai tài khoản có thiết lập và trạng thái tách biệt', async () => {
  const h = harness({ startMs: at(7, 30) });
  await h.service.updateSettings('admin', { enabled: true });
  await h.service.tick();
  assert.deepEqual(h.pushes.map((p) => p.role).sort(), ['admin', 'vy']);
  await h.service.ack({ role: 'vy', slot: 'checkin', dateKey: DAY, action: 'done' });
  assert.equal((await h.service.overview('vy')).slots[0].display, 'done');
  assert.equal((await h.service.overview('admin')).slots[0].display, 'ringing');
  assert.equal((await h.service.overview('admin')).ringingSlot, 'checkin');
});

test('thiết lập: chỉ lưu giá trị boolean hợp lệ và giữ phần chưa đổi', async () => {
  const h = harness();
  const saved = await h.service.updateSettings('vy', { checkoutEnabled: false, enabled: 'không', lạ: 1 });
  assert.equal(saved.checkoutEnabled, false);
  assert.equal(saved.enabled, true);
  assert.equal(saved.checkinEnabled, true);
  assert.equal('lạ' in saved, false);
  assert.equal((await h.service.updateSettings('vy', { skipDaysOff: false })).checkoutEnabled, false);
});

test('token xác nhận: chữ ký sai, hết hạn, sửa nội dung hay định dạng lạ đều bị từ chối', () => {
  const signer = createAckTokenSigner('unit-test-secret-unit-test-secret-1234');
  const other = createAckTokenSigner('another-secret-another-secret-123456');
  const token = signer.create({ role: 'vy', dateKey: DAY, slot: 'checkin' });
  assert.deepEqual(signer.verify(token, at(7, 30)), { role: 'vy', dateKey: DAY, slot: 'checkin' });
  assert.equal(other.verify(token, at(7, 30)), null, 'khác khóa bí mật');
  assert.equal(signer.verify(token, at(23, 59, '2026-12-15')), null, 'hết hạn sau khung giờ');
  const [payload, signature] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ k: 'attendance-ack', r: 'admin', d: DAY, s: 'checkin', e: Date.now() + 1e9 })).toString('base64url');
  assert.equal(signer.verify(`${forged}.${signature}`, at(7, 30)), null, 'đổi vai trò làm hỏng chữ ký');
  assert.equal(signer.verify(`${payload}.${signature}.x`, at(7, 30)), null);
  for (const junk of ['', 'abc', '.', 'a.b', null, undefined, 42, {}, 'x'.repeat(1000)]) assert.equal(signer.verify(junk, at(7, 30)), null);
});

test('thông báo thử không ảnh hưởng trạng thái điểm danh thật', async () => {
  const h = harness({ startMs: at(7, 10) });
  const result = await h.service.sendTest('vy', 'checkin');
  assert.equal(result.sent, 1);
  assert.equal(h.pushes[0].payload.test, true);
  assert.equal((await h.service.overview('vy')).slots[0].display, 'upcoming');
  assert.equal((await h.service.sendTest('vy', 'lunch')).ok, false);
});

test('không còn reo dồn dập: kể cả thiết lập cũ đã lưu urgent, hai lần nhắc vẫn cách nhau 2 phút', async () => {
  const h = harness({ startMs: at(7, 30) });
  await h.store.saveSettings('vy', { urgent: true });
  for (let ms = at(7, 30); ms <= at(7, 46); ms += 15000) { h.setClock(ms); await h.service.tick(); }
  const gaps = h.pushes.slice(1).map((push, index) => (push.at - h.pushes[index].at) / 1000);
  assert.deepEqual(gaps, Array(8).fill(120));
});

test('Vy tự đổi giờ: áp dụng ngay, mốc đã bỏ lỡ được tính lại theo giờ mới', async () => {
  const h = harness({ startMs: at(8, 20) });
  await h.service.tick();
  assert.equal((await h.service.overview('vy')).slots[0].display, 'missed');
  await h.service.updateSettings('vy', { checkinTime: '08:15', checkoutTime: '17:05' });
  await h.service.tick();
  const overview = await h.service.overview('vy');
  assert.deepEqual(overview.slots.map((slot) => slot.time), ['08:15', '17:05', '']);
  assert.equal(overview.ringingSlot, 'checkin');
  assert.equal(h.pushes.at(-1).payload.title.endsWith('08:15'), true);
  assert.ok(h.tokens.verify(h.pushes.at(-1).payload.ackToken, at(17, 30)), 'token còn dùng được với giờ muộn');
});

test('đổi sang giờ đã qua hẳn thì không tính bỏ lỡ; đã chấm công thì giữ nguyên; giờ sai bị bỏ qua', async () => {
  const h = harness({ startMs: at(12, 0) });
  await h.service.updateSettings('vy', { checkinTime: '06:00', checkoutTime: '25:99', checkinTimeChangedAtMs: 1 });
  await h.service.tick();
  const overview = await h.service.overview('vy');
  assert.equal(overview.slots[0].display, 'later');
  assert.equal(overview.slots[1].time, '16:30');
  assert.equal(overview.settings.checkinTimeChangedAtMs, at(12, 0), 'máy khách không tự đặt được mốc đổi giờ');
  assert.equal(h.pushes.length, 0);
  await h.service.ack({ role: 'vy', slot: 'checkout', dateKey: DAY, action: 'done' });
  await h.service.updateSettings('vy', { checkoutTime: '18:00' });
  assert.equal((await h.service.overview('vy')).slots[1].display, 'done');
});

test('đã nối Bark: mỗi lần nhắc reo sang Bark, chấm công xong thì gỡ thông báo Bark', async () => {
  const h = harness();
  const bark = [];
  const service = createAttendanceService({
    store: h.store,
    tokens: h.tokens,
    now: () => h.clock,
    sendPush: async () => 1,
    countSubscriptions: async () => 1,
    readSchedule: async () => ({}),
    getScheduleCode,
    bark: {
      ring: async (settings, payload) => { bark.push({ kind: 'ring', key: settings.barkKey, ring: payload.ring, token: payload.ackToken }); return true; },
      clear: async (settings, id) => { bark.push({ kind: 'clear', key: settings.barkKey, id }); return true; }
    },
    logger: { warn() {}, error() {} }
  });
  await service.updateSettings('vy', { barkKey: 'F5u42Bd3HyW8KxkUqo2gRA' });
  for (let ms = at(7, 30); ms <= at(7, 33); ms += 60000) { h.setClock(ms); await service.tick(); }
  assert.deepEqual(bark.map((item) => [item.kind, item.ring]), [['ring', 1], ['ring', 2]]);
  assert.ok(bark.every((item) => item.key === 'F5u42Bd3HyW8KxkUqo2gRA' && item.token.length > 20));
  const claims = h.tokens.verify(bark[0].token, h.clock);
  assert.equal((await service.ack({ ...claims, action: 'done' })).ok, true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(bark.at(-1), { kind: 'clear', key: 'F5u42Bd3HyW8KxkUqo2gRA', id: `attendance-${DAY}-checkin` });
});

test('Bark hỏng không làm hỏng lần nhắc bằng thông báo thường', async () => {
  const h = harness();
  const pushes = [];
  const service = createAttendanceService({
    store: h.store, tokens: h.tokens, now: () => h.clock,
    sendPush: async (role, payload) => { pushes.push(payload.ring); return 1; },
    countSubscriptions: async () => 1, readSchedule: async () => ({}), getScheduleCode,
    bark: { ring: async () => { throw new Error('Bark HTTP 400'); }, clear: async () => true },
    logger: { warn() {}, error() {} }
  });
  await service.updateSettings('vy', { barkKey: 'F5u42Bd3HyW8KxkUqo2gRA' });
  h.setClock(at(7, 30));
  await service.tick();
  assert.deepEqual(pushes, [1]);
  assert.equal((await service.sendTest('vy')).bark, false);
});

test('mốc buổi tối: chưa đặt giờ thì không nhắc; đặt giờ thì nhắc và ghi vào lịch sử', async () => {
  const h = harness({ startMs: at(20, 0) });
  await runMinutes(h, at(20, 0), at(23, 59));
  assert.equal(h.pushes.filter((push) => push.payload.slot === 'evening').length, 0, 'chưa đặt giờ: không reo');
  let overview = await h.service.overview('vy');
  assert.equal(overview.slots[2].slot, 'evening');
  assert.equal(overview.slots[2].display, 'unset');
  assert.equal(overview.history[0].evening, 'unset');

  const next = at(21, 0, '2026-12-15');
  h.setClock(next - 3600000);
  await h.service.updateSettings('vy', { eveningTime: '21:00' });
  await runMinutes(h, next - 60000, next + 60000);
  const rings = h.pushes.filter((push) => push.payload.slot === 'evening');
  assert.equal(rings.length, 1);
  assert.equal(rings[0].payload.title, '⏰ Chấm công buổi tối · 21:00');
  assert.match(rings[0].payload.body, /buổi tối/);
  const claims = h.tokens.verify(rings[0].payload.ackToken, h.clock);
  assert.equal((await h.service.ack({ ...claims, action: 'done' })).ok, true);
  overview = await h.service.overview('vy');
  assert.equal(overview.slots[2].display, 'done');
  assert.equal(overview.history[0].evening, 'done');
});

test('mốc buổi tối: chấm được đến hết ngày nên khung nhắc dừng lúc nửa đêm; xóa giờ thì thôi nhắc', async () => {
  const h = harness({ startMs: at(22, 0) });
  await h.service.updateSettings('vy', { eveningTime: '23:40' });
  assert.equal(slotDeadlineMs(DAY, 'evening', { eveningTime: '23:40' }), midnight('2026-12-15'), 'không kéo sang ngày hôm sau');
  assert.equal(slotDeadlineMs(DAY, 'checkout', {}), midnight('2026-12-15'), 'chưa đặt giờ buổi tối thì ra ca nhắc đến hết ngày');
  assert.equal(slotDeadlineMs(DAY, 'checkout', { eveningTime: '20:00' }), at(20, 0));
  await runMinutes(h, at(23, 39), at(23, 59));
  assert.ok(h.pushes.some((push) => push.payload.slot === 'evening'));
  await h.service.updateSettings('vy', { eveningTime: '' });
  assert.equal((await h.service.overview('vy')).settings.eveningTime, '');
  // Mốc có giờ mặc định không xóa trắng được.
  await h.service.updateSettings('vy', { checkinTime: '' });
  assert.equal((await h.service.overview('vy')).settings.checkinTime, '07:30');
  const count = h.pushes.length;
  await runMinutes(h, at(23, 40, '2026-12-15'), at(23, 45, '2026-12-15'));
  assert.equal(h.pushes.length, count, 'đã xóa giờ: hôm sau không reo');
});

test('mốc buổi tối không áp dụng ngày nghỉ, vẫn áp dụng ca đêm', () => {
  assert.equal(slotAppliesToDay('evening', '18'), false);
  assert.equal(slotAppliesToDay('evening', '9'), false);
  assert.equal(slotAppliesToDay('evening', 'N'), true);
  assert.equal(slotAppliesToDay('evening', 'D'), true);
});

test('lược đồ Postgres: bảng cũ được đổi ràng buộc để nhận mốc buổi tối', () => {
  assert.match(ATTENDANCE_SCHEMA_SQL, /DROP CONSTRAINT IF EXISTS attendance_events_slot_check;/);
  assert.match(ATTENDANCE_SCHEMA_SQL, /ADD CONSTRAINT attendance_events_slot_check CHECK \(slot IN \('checkin', 'checkout', 'evening'\)\)/);
});
