import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTENDANCE_RING,
  applyAttendanceAck,
  attendanceDateKey,
  buildAttendancePayload,
  decideAttendanceStep,
  describeAttendanceState,
  isAttendanceWeekday,
  normalizeAttendanceSettings,
  shiftDateKey,
  slotAppliesToDay,
  slotDeadlineMs,
  slotStartLimitMs,
  slotStartMs
} from '../attendance-core.js';
import { ALARM_TONES, buildFallbackCalendar } from '../attendance-ui.js';

const DAY = '2026-12-14'; // Thứ Hai
const at = (hh, mm, ss = 0, day = DAY) => slotStartMs(day, 'checkin') - (7 * 3600 + 30 * 60) * 1000 + ((hh * 60 + mm) * 60 + ss) * 1000;
const settings = normalizeAttendanceSettings({}, 'vy');

test('mốc 07:30 và 16:30 theo giờ Việt Nam nằm đúng ở 00:30Z và 09:30Z', () => {
  assert.equal(new Date(slotStartMs(DAY, 'checkin')).toISOString(), '2026-12-14T00:30:00.000Z');
  assert.equal(new Date(slotStartMs(DAY, 'checkout')).toISOString(), '2026-12-14T09:30:00.000Z');
  assert.equal(slotDeadlineMs(DAY, 'checkin'), slotStartMs(DAY, 'checkout'), 'vào ca nhắc đến khi tới giờ ra ca');
  assert.equal(slotStartLimitMs(DAY, 'checkin') - slotStartMs(DAY, 'checkin'), ATTENDANCE_RING.startWindowMinutes * 60000);
  assert.ok(Number.isNaN(slotStartMs('2026-02-30', 'checkin')), 'ngày không tồn tại bị từ chối');
  assert.ok(Number.isNaN(slotStartMs(DAY, 'lunch')), 'mốc lạ bị từ chối');
});

test('ngày điểm danh chuyển sang ngày mới đúng lúc 00:00 giờ Việt Nam, không phải 00:00 UTC', () => {
  assert.equal(attendanceDateKey(Date.parse('2026-12-13T16:59:59Z')), '2026-12-13');
  assert.equal(attendanceDateKey(Date.parse('2026-12-13T17:00:00Z')), '2026-12-14');
  assert.equal(shiftDateKey('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDateKey('2026-03-01', -1), '2026-02-28');
});

test('mốc nào áp dụng cho ca nào: ngày nghỉ, ca đêm và ca D', () => {
  for (const code of ['18', '9', 'N']) {
    assert.equal(slotAppliesToDay('checkin', code), false, `${code} không có vào ca 07:30`);
    assert.equal(slotAppliesToDay('checkout', code), false, `${code} không có ra ca 16:30`);
  }
  assert.equal(slotAppliesToDay('checkin', 'HC'), true);
  assert.equal(slotAppliesToDay('checkout', 'HC'), true);
  assert.equal(slotAppliesToDay('checkin', 'D'), true);
  assert.equal(slotAppliesToDay('checkout', 'D'), false, 'ca D tan 20:00');
  assert.equal(slotAppliesToDay('checkin', null), true, 'chưa có lịch: vẫn nhắc');
  assert.equal(slotAppliesToDay('checkin', 'mã-lạ'), true, 'mã lạ: vẫn nhắc');
  assert.equal(slotAppliesToDay('checkin', '18', { skipDaysOff: false }), true, 'tắt bỏ qua ngày nghỉ thì nhắc mọi ngày');
});

test('chưa đến giờ thì không kêu; đúng 07:30 kêu lần 1; trong 2 phút không kêu lặp', () => {
  const base = { dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'HC', state: null };
  assert.equal(decideAttendanceStep({ ...base, nowMs: at(7, 29, 59) }).action, 'none');
  const first = decideAttendanceStep({ ...base, nowMs: at(7, 30) });
  assert.equal(first.action, 'ring');
  assert.equal(first.state.rings, 1);
  assert.equal(first.state.status, 'ringing');
  const tooSoon = decideAttendanceStep({ ...base, nowMs: at(7, 31, 30), state: first.state });
  assert.equal(tooSoon.action, 'none');
  const second = decideAttendanceStep({ ...base, nowMs: at(7, 32), state: first.state });
  assert.equal(second.action, 'ring');
  assert.equal(second.state.rings, 2);
});

test('không bấm gì: cứ 2 phút kêu một lần cho tới giờ ra ca rồi đánh dấu bỏ lỡ đúng một lần', () => {
  let state = null;
  const rangAt = [];
  let missed = 0;
  for (let minute = 7 * 60 + 25; minute <= 17 * 60; minute += 1) {
    const result = decideAttendanceStep({ nowMs: at(Math.floor(minute / 60), minute % 60), dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'HC', state });
    if (result.action === 'ring') rangAt.push(minute);
    if (result.action === 'miss') missed += 1;
    state = result.state;
  }
  assert.equal(rangAt.length, 270, 'từ 07:30 đến 16:28, mỗi 2 phút');
  assert.ok(rangAt.every((minute, index) => !index || minute - rangAt[index - 1] === 2), 'không có lúc nào dồn dập hơn 2 phút');
  assert.equal(missed, 1);
  assert.equal(state.status, 'missed');
});

test('mốc kế tiếp không nhắc (ca D, tắt nhắc ra ca) thì vào ca còn kêu đến hết ngày', () => {
  const midnight = at(0, 0, 0, '2026-12-15');
  assert.equal(slotDeadlineMs(DAY, 'checkin', settings, 'D'), midnight);
  assert.equal(slotDeadlineMs(DAY, 'checkin', { checkoutEnabled: false }, 'HC'), midnight);
  assert.equal(slotDeadlineMs(DAY, 'checkin', { eveningTime: '21:00' }, 'D'), at(21, 0), 'còn mốc buổi tối thì dừng ở đó');
  const ringing = { status: 'ringing', rings: 5, lastRingAtMs: at(21, 0) };
  assert.equal(decideAttendanceStep({ nowMs: at(23, 58), dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'D', state: ringing }).action, 'ring');
});

test('bấm Đã chấm công thì dừng hẳn, kể cả bấm sớm trước giờ; bấm lặp lại giữ giờ đầu tiên', () => {
  const early = applyAttendanceAck(null, 'done', at(7, 20));
  assert.equal(early.status, 'done');
  assert.equal(decideAttendanceStep({ nowMs: at(7, 31), dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'HC', state: early }).action, 'none');
  const again = applyAttendanceAck(early, 'done', at(7, 40));
  assert.equal(again.ackedAtMs, at(7, 20));
  assert.equal(applyAttendanceAck(early, 'snooze', at(7, 40)), null, 'xong rồi thì không báo lại được');
  assert.equal(applyAttendanceAck(null, 'explode', at(7, 40)), null);
});

test('báo lại 5 phút: im lặng trong 5 phút rồi kêu lại', () => {
  const ringing = decideAttendanceStep({ nowMs: at(7, 30), dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'HC', state: null }).state;
  const snoozed = applyAttendanceAck(ringing, 'snooze', at(7, 31));
  assert.equal(snoozed.snoozedUntilMs, at(7, 36));
  const quiet = decideAttendanceStep({ nowMs: at(7, 35, 59), dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'HC', state: snoozed });
  assert.equal(quiet.action, 'none');
  assert.equal(quiet.reason, 'snoozed');
  const resumed = decideAttendanceStep({ nowMs: at(7, 36), dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'HC', state: snoozed });
  assert.equal(resumed.action, 'ring');
  assert.equal(resumed.state.snoozedUntilMs, null);
});

test('báo lại chỉ tạm hoãn; quá 45 phút vẫn kêu tiếp, đến giờ ra ca thì dừng', () => {
  const run = (nowMs, state) => decideAttendanceStep({ nowMs, dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'HC', state });
  const snoozed = applyAttendanceAck({ status: 'ringing', rings: 20, lastRingAtMs: at(8, 10) }, 'snooze', at(8, 12));
  assert.equal(run(at(8, 17), snoozed).action, 'ring');
  assert.equal(run(at(16, 30), snoozed).action, 'miss');
});

test('tắt thiết lập thì không kêu; ngày nghỉ và ca đêm không kêu; chưa có lịch vẫn kêu', () => {
  const run = (overrides, scheduleCode = 'HC', slotId = 'checkin') => decideAttendanceStep({
    nowMs: at(slotId === 'checkin' ? 7 : 16, 30), dateKey: DAY, slotId, scheduleCode, state: null,
    settings: normalizeAttendanceSettings(overrides, 'vy')
  });
  assert.equal(run({ enabled: false }).action, 'none');
  assert.equal(run({ checkinEnabled: false }).action, 'none');
  assert.equal(run({ checkoutEnabled: false }, 'HC', 'checkout').action, 'none');
  assert.equal(run({}, '18').reason, 'not-applicable');
  assert.equal(run({}, 'N').action, 'none');
  assert.equal(run({}, null).action, 'ring');
  assert.equal(run({ skipDaysOff: false }, '18').action, 'ring');
});

test('chưa kêu lần nào: trễ dưới 45 phút vẫn kêu, trễ hơn thì ghi nhận bỏ lỡ chứ không kêu muộn', () => {
  const base = { dateKey: DAY, slotId: 'checkin', settings, scheduleCode: 'HC', state: null };
  assert.equal(decideAttendanceStep({ ...base, nowMs: at(7, 52) }).action, 'ring');
  assert.equal(decideAttendanceStep({ ...base, nowMs: at(9, 0) }).action, 'miss');
  // Đã kêu rồi mà dịch vụ khởi động lại thì vẫn kêu tiếp.
  const ringing = { status: 'ringing', rings: 3, lastRingAtMs: at(8, 58) };
  assert.equal(decideAttendanceStep({ ...base, nowMs: at(9, 0), state: ringing }).action, 'ring');
});

test('thiết lập: chỉ nhận giá trị boolean, Vy bật sẵn còn quản trị tắt sẵn', () => {
  assert.equal(normalizeAttendanceSettings({}, 'vy').enabled, true);
  assert.equal(normalizeAttendanceSettings({}, 'admin').enabled, false);
  const dirty = normalizeAttendanceSettings({ enabled: 'false', checkinEnabled: 0, skipDaysOff: false, bậy: true }, 'vy');
  assert.equal(dirty.enabled, true);
  assert.equal(dirty.checkinEnabled, true);
  assert.equal(dirty.skipDaysOff, false);
  assert.equal('bậy' in dirty, false);
});

test('trạng thái hiển thị cho người dùng', () => {
  const view = (nowMs, state = null, scheduleCode = 'HC', extra = {}) => describeAttendanceState({
    nowMs, dateKey: DAY, slotId: 'checkin', scheduleCode, state, settings: normalizeAttendanceSettings(extra, 'vy')
  });
  assert.equal(view(at(7, 0)), 'upcoming');
  assert.equal(view(at(7, 31)), 'ringing');
  assert.equal(view(at(7, 31), { status: 'done' }), 'done');
  assert.equal(view(at(7, 31), { status: 'snoozed', snoozedUntilMs: at(7, 36) }), 'snoozed');
  assert.equal(view(at(8, 20)), 'missed');
  assert.equal(view(at(7, 31), null, '18'), 'skipped');
  assert.equal(view(at(7, 31), null, 'HC', { checkinEnabled: false }), 'off');
});

test('chỉ nhắc từ thứ 2 đến thứ 7: Chủ nhật được nghỉ, không phụ thuộc lịch ca hay tùy chọn', () => {
  const SUNDAY = '2026-12-13';
  assert.equal(isAttendanceWeekday(SUNDAY), false);
  for (const day of ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']) {
    assert.equal(isAttendanceWeekday(day), true, `${day} là ngày đi làm`);
  }
  assert.equal(isAttendanceWeekday('không-phải-ngày'), true, 'không rõ ngày thì vẫn nhắc');
  for (const slot of ['checkin', 'checkout', 'evening']) {
    assert.equal(slotAppliesToDay(slot, 'HC', { skipDaysOff: false }, SUNDAY), false, `${slot} không nhắc Chủ nhật`);
    assert.equal(slotAppliesToDay(slot, null, { skipDaysOff: true }, SUNDAY), false);
    assert.equal(slotAppliesToDay(slot, 'HC', { skipDaysOff: true }, '2026-12-19'), true, `${slot} vẫn nhắc thứ Bảy`);
  }
  const on = (day, hh, mm) => ({ nowMs: at(hh, mm, 0, day), dateKey: day, slotId: 'checkin', scheduleCode: 'HC', settings, state: null });
  assert.equal(decideAttendanceStep(on(SUNDAY, 7, 31)).action, 'none');
  assert.equal(decideAttendanceStep(on(SUNDAY, 7, 31)).reason, 'not-applicable');
  assert.equal(describeAttendanceState(on(SUNDAY, 7, 31)), 'restday');
  assert.equal(decideAttendanceStep(on('2026-12-19', 7, 31)).action, 'ring', 'thứ Bảy vẫn kêu');
  assert.equal(slotDeadlineMs('2026-12-19', 'checkin', settings, 'HC'), slotStartMs('2026-12-19', 'checkout'));
});

test('nội dung thông báo: có nút Đã chấm công / Báo lại, tag cố định để thay thế thông báo cũ', () => {
  const first = buildAttendancePayload({ slotId: 'checkin', dateKey: DAY, ring: 1, ackToken: 'abc' });
  const third = buildAttendancePayload({ slotId: 'checkin', dateKey: DAY, ring: 3, ackToken: 'abc' });
  assert.equal(first.type, 'attendance');
  assert.equal(first.tag, third.tag, 'cùng tag để mỗi lần nhắc thay thế lần trước');
  assert.match(first.title, /07:30/);
  assert.match(third.body, /nhắc lần 3/);
  assert.deepEqual(first.actions.map((action) => action.action), ['done', 'snooze']);
  assert.equal(first.url, '/?attendance=checkin');
  assert.ok(first.vibrate.length >= 5);
  const test = buildAttendancePayload({ slotId: 'checkout', dateKey: DAY, test: true });
  assert.match(test.title, /Thử/);
  assert.match(test.title, /16:30/);
  assert.notEqual(test.tag, first.tag, 'thông báo thử không đè thông báo thật');
  assert.throws(() => buildAttendancePayload({ slotId: 'lunch', dateKey: DAY }));
});

test('giai điệu chuông hợp lệ: nốt nằm trong chu kỳ, tần số hữu hạn', () => {
  assert.ok(Object.keys(ALARM_TONES).length >= 3);
  for (const [id, tone] of Object.entries(ALARM_TONES)) {
    assert.ok(tone.period > 0.5 && tone.period < 10, `${id}: chu kỳ`);
    assert.ok(tone.notes.length > 0, `${id}: có nốt`);
    for (const note of tone.notes) {
      assert.ok(Number.isFinite(note.f) && note.f > 100 && note.f < 4000, `${id}: tần số ${note.f}`);
      assert.ok(note.t >= 0 && note.d > 0 && note.t + note.d <= tone.period + 1.5, `${id}: nốt tràn chu kỳ quá nhiều`);
      assert.ok(['sine', 'square', 'triangle'].includes(note.type));
    }
  }
});

test('file .ics dự phòng: 2 sự kiện lặp Thứ Hai–Thứ Bảy, mỗi sự kiện 6 chuông nhắc, đúng giờ', () => {
  const ics = buildFallbackCalendar(new Date('2026-12-12T00:00:00Z'));
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR'));
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.equal(ics.match(/END:VEVENT/g).length, 2);
  assert.equal(ics.match(/BEGIN:VALARM/g).length, 12);
  assert.equal(ics.match(/END:VALARM/g).length, 12);
  assert.match(ics, /DTSTART:20260101T073000/);
  assert.match(ics, /DTSTART:20260101T163000/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA/);
  assert.equal(ics.match(/TRIGGER:-PT0S/g).length, 2);
  assert.equal(ics.match(/TRIGGER:PT10M/g).length, 2);
  assert.ok(!/(^|[^\r])\n/.test(ics), 'mọi dòng kết thúc bằng CRLF');
});
