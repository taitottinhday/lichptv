/**
 * Lõi thuần của chức năng "nhắc điểm danh" (chấm công vào ca / check out).
 * Dùng chung cho server (cron + API) và trình duyệt (hiển thị trạng thái), nên không đụng DOM, DB hay mạng.
 *
 * Mô hình: mỗi (ngày, mốc, tài khoản) có một "state". Mỗi phút server gọi `decideAttendanceStep`
 * để biết có phải rung chuông lần nữa không. Chuông cứ lặp lại cho đến khi bấm "Đã chấm công",
 * bấm "Báo lại" (tạm hoãn), hoặc hết khung giờ (đánh dấu bỏ lỡ).
 */

export const ATTENDANCE_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const ICT_OFFSET_MS = 7 * 60 * 60 * 1000; // Việt Nam không dùng giờ mùa hè.

export const ATTENDANCE_SLOT_IDS = ['checkin', 'checkout'];

export const ATTENDANCE_SLOTS = {
  checkin: {
    id: 'checkin',
    time: '07:30',
    minuteOfDay: 7 * 60 + 30,
    label: 'Chấm công vào ca',
    emoji: '🌅',
    settingKey: 'checkinEnabled',
    // Ca đêm (N) và ngày nghỉ (18, 9) không có mốc vào ca lúc 07:30.
    shiftCodes: ['HC', 'D', 'eAD']
  },
  checkout: {
    id: 'checkout',
    time: '16:30',
    minuteOfDay: 16 * 60 + 30,
    label: 'Check out ra ca',
    emoji: '🌇',
    settingKey: 'checkoutEnabled',
    // Ca D tan lúc 20:00 nên không nhắc check out lúc 16:30.
    shiftCodes: ['HC', 'eAD']
  }
};

export const ATTENDANCE_RING = {
  repeatMinutes: 2, // Nhắc lại mỗi 2 phút cho đến khi bấm tắt.
  windowMinutes: 45, // Sau 45 phút không phản hồi thì ghi nhận là bỏ lỡ và dừng.
  snoozeMinutes: 5
};

export const DEFAULT_ATTENDANCE_SETTINGS = {
  enabled: true,
  checkinEnabled: true,
  checkoutEnabled: true,
  skipDaysOff: true
};

const KNOWN_SHIFT_CODES = new Set(['HC', 'D', 'N', '18', '9', 'eAD']);
const TERMINAL_STATUSES = new Set(['done', 'missed']);

export function defaultAttendanceSettings(role = 'vy') {
  // Tài khoản quản trị chỉ nhận khi tự bật; Vy nhận mặc định sau khi đã đăng ký thông báo.
  return { ...DEFAULT_ATTENDANCE_SETTINGS, enabled: role !== 'admin' };
}

export function normalizeAttendanceSettings(input, role = 'vy') {
  const base = defaultAttendanceSettings(role);
  const result = { ...base };
  for (const key of Object.keys(base)) {
    if (typeof input?.[key] === 'boolean') result[key] = input[key];
  }
  return result;
}

export function isValidDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Ngày theo giờ Việt Nam (YYYY-MM-DD) của một thời điểm. */
export function attendanceDateKey(nowMs) {
  return new Date(nowMs + ICT_OFFSET_MS).toISOString().slice(0, 10);
}

/** Thời điểm (ms UTC) của mốc `slotId` vào ngày `dateKey` theo giờ Việt Nam. */
export function slotStartMs(dateKey, slotId) {
  const slot = ATTENDANCE_SLOTS[slotId];
  if (!slot || !isValidDateKey(dateKey)) return Number.NaN;
  const [year, month, day] = dateKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day) - ICT_OFFSET_MS + slot.minuteOfDay * 60000;
}

export function slotDeadlineMs(dateKey, slotId) {
  return slotStartMs(dateKey, slotId) + ATTENDANCE_RING.windowMinutes * 60000;
}

export function shiftDateKey(dateKey, days) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Mốc có áp dụng cho ngày với mã ca `scheduleCode` không? Chưa biết lịch thì vẫn nhắc (thà nhắc dư còn hơn quên). */
export function slotAppliesToDay(slotId, scheduleCode, { skipDaysOff = true } = {}) {
  const slot = ATTENDANCE_SLOTS[slotId];
  if (!slot) return false;
  if (!skipDaysOff) return true;
  if (!scheduleCode || !KNOWN_SHIFT_CODES.has(scheduleCode)) return true;
  return slot.shiftCodes.includes(scheduleCode);
}

export function newAttendanceState() {
  return { status: 'pending', rings: 0, lastRingAtMs: null, snoozedUntilMs: null, ackedAtMs: null };
}

/**
 * Quyết định bước tiếp theo cho một mốc trong một ngày.
 * Trả về `{ action, state, reason }` với action: 'ring' | 'miss' | 'none'. Không sửa `state` đầu vào.
 */
export function decideAttendanceStep({ nowMs, dateKey, slotId, settings, scheduleCode, state }) {
  const current = { ...newAttendanceState(), ...(state || {}) };
  const none = (reason) => ({ action: 'none', state: current, reason });
  if (!ATTENDANCE_SLOTS[slotId] || !isValidDateKey(dateKey) || !Number.isFinite(nowMs)) return none('invalid');
  if (TERMINAL_STATUSES.has(current.status)) return none('finished');
  const merged = normalizeAttendanceSettings(settings);
  if (!merged.enabled || !merged[ATTENDANCE_SLOTS[slotId].settingKey]) return none('disabled');
  if (!slotAppliesToDay(slotId, scheduleCode, merged)) return none('not-applicable');

  const start = slotStartMs(dateKey, slotId);
  const deadline = slotDeadlineMs(dateKey, slotId);
  if (nowMs < start) return none('not-yet');
  if (nowMs >= deadline) return { action: 'miss', state: { ...current, status: 'missed' }, reason: 'window-over' };
  if (current.snoozedUntilMs && nowMs < current.snoozedUntilMs) return none('snoozed');
  const interval = ATTENDANCE_RING.repeatMinutes * 60000;
  if (current.rings > 0 && current.lastRingAtMs != null && nowMs < current.lastRingAtMs + interval - 1000) return none('waiting');
  return {
    action: 'ring',
    state: { ...current, status: 'ringing', rings: current.rings + 1, lastRingAtMs: nowMs, snoozedUntilMs: null },
    reason: current.rings === 0 ? 'first-ring' : 'repeat-ring'
  };
}

/** Áp dụng hành động của người dùng ('done' | 'snooze') lên state. Trả về state mới hoặc null nếu không hợp lệ. */
export function applyAttendanceAck(state, action, nowMs) {
  const current = { ...newAttendanceState(), ...(state || {}) };
  if (action === 'done') {
    if (current.status === 'done') return current; // Bấm lặp lại vẫn là đã xong, giữ giờ chấm công đầu tiên.
    return { ...current, status: 'done', ackedAtMs: nowMs, snoozedUntilMs: null };
  }
  if (action === 'snooze') {
    if (TERMINAL_STATUSES.has(current.status)) return null;
    return { ...current, status: 'snoozed', snoozedUntilMs: nowMs + ATTENDANCE_RING.snoozeMinutes * 60000 };
  }
  return null;
}

/** Trạng thái hiển thị cho người dùng, tính ở thời điểm `nowMs`. */
export function describeAttendanceState({ nowMs, dateKey, slotId, settings, scheduleCode, state }) {
  const current = { ...newAttendanceState(), ...(state || {}) };
  const merged = normalizeAttendanceSettings(settings);
  if (current.status === 'done') return 'done';
  if (current.status === 'missed') return 'missed';
  if (!merged.enabled || !merged[ATTENDANCE_SLOTS[slotId].settingKey]) return 'off';
  if (!slotAppliesToDay(slotId, scheduleCode, merged)) return 'skipped';
  const start = slotStartMs(dateKey, slotId);
  if (nowMs < start) return 'upcoming';
  if (nowMs >= slotDeadlineMs(dateKey, slotId)) return 'missed';
  if (current.snoozedUntilMs && nowMs < current.snoozedUntilMs) return 'snoozed';
  return 'ringing';
}

const RING_BODIES = {
  checkin: [
    'Vy ơi, đến giờ chấm công vào ca rồi! Mở app bấm “Đã chấm công” để tắt chuông nha ⏰',
    'Chưa thấy chấm công vào ca nè Vy ơi! Chấm ngay kẻo quên nha 🥺',
    'Vy ơi, chấm công vào ca đi em! Chuông sẽ còn kêu đến khi em bấm tắt đó 🔔'
  ],
  checkout: [
    'Sắp tan ca rồi! Nhớ check out trước khi về nha Vy ơi ⏰',
    'Chưa check out nè Vy ơi! Check out ngay kẻo quên nha 🥺',
    'Vy ơi, check out đi em! Chuông sẽ còn kêu đến khi em bấm tắt đó 🔔'
  ]
};

/** Nội dung thông báo đẩy cho lần rung thứ `ring` (bắt đầu từ 1). */
export function buildAttendancePayload({ slotId, dateKey, ring = 1, ackToken = '', test = false }) {
  const slot = ATTENDANCE_SLOTS[slotId];
  if (!slot) throw new Error('Mốc điểm danh không hợp lệ.');
  const bodies = RING_BODIES[slotId];
  const body = bodies[Math.min(bodies.length - 1, Math.max(0, ring - 1))];
  const prefix = test ? '🔔 [Thử] ' : '⏰ ';
  return {
    type: 'attendance',
    title: `${prefix}${slot.label} · ${slot.time}`,
    body: ring > 1 ? `${body} (nhắc lần ${ring})` : body,
    tag: test ? `attendance-test-${slotId}` : `attendance-${dateKey}-${slotId}`,
    url: `/?attendance=${slotId}`,
    slot: slotId,
    dateKey,
    ring,
    test: Boolean(test),
    ackToken,
    // Rung dài kiểu báo thức (Android; iOS bỏ qua và dùng rung mặc định của hệ thống).
    vibrate: [600, 200, 600, 200, 600, 200, 900],
    actions: [
      { action: 'done', title: '✅ Đã chấm công' },
      { action: 'snooze', title: `⏰ Báo lại ${ATTENDANCE_RING.snoozeMinutes} phút` }
    ]
  };
}
