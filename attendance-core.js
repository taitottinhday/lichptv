/**
 * Lõi thuần của chức năng "nhắc điểm danh" (chấm công vào ca / check out).
 * Dùng chung cho server (cron + API) và trình duyệt (hiển thị trạng thái), nên không đụng DOM, DB hay mạng.
 *
 * Mô hình: mỗi (ngày, mốc, tài khoản) có một "state". Mỗi phút server gọi `decideAttendanceStep`
 * để biết có phải rung chuông lần nữa không. Đã reo thì cứ 2 phút reo lại cho đến khi bấm "Đã chấm công"
 * ("Báo lại" chỉ tạm hoãn); chỉ dừng khi đến giờ của mốc kế tiếp trong ngày hoặc hết ngày (đánh dấu bỏ lỡ).
 */

export const ATTENDANCE_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const ICT_OFFSET_MS = 7 * 60 * 60 * 1000; // Việt Nam không dùng giờ mùa hè.

export const ATTENDANCE_SLOT_IDS = ['checkin', 'checkout', 'evening'];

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
  },
  evening: {
    id: 'evening',
    // Chấm công được đến hết ngày; chưa có giờ mặc định: người dùng tự đặt, chưa đặt thì chưa nhắc.
    time: '',
    minuteOfDay: null,
    label: 'Chấm công buổi tối',
    emoji: '🌙',
    settingKey: 'eveningEnabled',
    // Mọi ngày đi làm (kể cả ca đêm); ngày nghỉ (18, 9) thì không nhắc.
    shiftCodes: ['HC', 'D', 'N', 'eAD']
  }
};

/**
 * Giọng nhắc chấm công của từng mốc: file /alarms/<file>.mp3 (trong app) và .caf (Bark).
 * Buổi sáng dùng giọng "check in"; buổi chiều và buổi tối dùng chung một giọng "check out".
 * Thay nội dung file thì đổi luôn tên file (checkout-v2...): Bark và bộ nhớ đệm giữ file theo tên nên sẽ không nhận bản mới.
 */
export const ALARM_VOICES = {
  checkin: [{ id: 'voice', file: 'checkin', label: '📣 Giọng check in' }],
  checkout: [{ id: 'voice', file: 'checkout-v2', label: '📣 Giọng check out' }],
  evening: [{ id: 'voice', file: 'checkout-v2', label: '📣 Giọng check out' }]
};

/** Ngoài giọng đọc: đoạn nhạc tự cắt từ bài hát ('custom') và các chuông tổng hợp sẵn. */
export const ALARM_SYNTH_IDS = ['classic', 'chime', 'melody'];

export const isAlarmSound = (slotId, value) => Boolean(ALARM_VOICES[slotId])
  && (value === 'custom' || ALARM_SYNTH_IDS.includes(value) || ALARM_VOICES[slotId].some((voice) => voice.id === value));

/** Đường dẫn file giọng đọc; '' nếu lựa chọn không phải giọng đọc. */
export const alarmVoicePath = (slotId, value, extension = 'mp3') => {
  const voice = ALARM_VOICES[slotId]?.find((item) => item.id === value);
  return voice ? `/alarms/${voice.file}.${extension}` : '';
};

export const ATTENDANCE_RING = {
  repeatMinutes: 2, // Nhắc lại mỗi 2 phút cho đến khi bấm "Đã chấm công".
  // Chuông chưa kêu lần nào mà đã quá giờ lâu thế này (mới bật nhắc, mới đổi giờ) thì thôi, không kêu muộn.
  startWindowMinutes: 45,
  snoozeMinutes: 5
};

export const DEFAULT_ATTENDANCE_SETTINGS = {
  enabled: true,
  checkinEnabled: true,
  checkoutEnabled: true,
  skipDaysOff: true,
  eveningEnabled: true,
  checkinTime: ATTENDANCE_SLOTS.checkin.time,
  checkoutTime: ATTENDANCE_SLOTS.checkout.time,
  eveningTime: '', // trống = chưa đặt giờ, chưa nhắc
  // Chuông của từng mốc (xem ALARM_VOICES).
  checkinSound: 'voice',
  checkoutSound: 'voice',
  eveningSound: 'voice',
  // App Bark trên iPhone: reo đoạn nhạc 30 giây mỗi lần nhắc, kể cả khi gạt im lặng.
  barkKey: '',
  barkVolume: 7,
  barkSound: '', // mã sha256 của file .caf đã tải lên
  barkSoundTitle: ''
};

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isValidTime = (value) => typeof value === 'string' && TIME_PATTERN.test(value);

/** Giờ của mốc theo thiết lập riêng; chưa đặt thì dùng giờ mặc định ('' nếu mốc không có giờ mặc định). */
export function slotTime(slotId, settings) {
  const custom = settings?.[`${slotId}Time`];
  return isValidTime(custom) ? custom : (ATTENDANCE_SLOTS[slotId]?.time ?? '');
}

/** Mốc đã có giờ để nhắc chưa (mốc buổi tối để trống cho đến khi người dùng tự đặt). */
export const slotHasTime = (slotId, settings) => isValidTime(slotTime(slotId, settings));

/** Ngày trong tuần không nhắc (0 = Chủ nhật): Chủ nhật được nghỉ nên chỉ nhắc từ thứ 2 đến thứ 7. */
export const ATTENDANCE_REST_WEEKDAYS = [0];

/** Ngày `dateKey` (YYYY-MM-DD) có phải ngày đi làm trong tuần không (không phải Chủ nhật)? */
export function isAttendanceWeekday(dateKey) {
  if (!isValidDateKey(dateKey)) return true; // không rõ ngày thì cứ coi là có (thà nhắc dư còn hơn quên)
  const [year, month, day] = dateKey.split('-').map(Number);
  return !ATTENDANCE_REST_WEEKDAYS.includes(new Date(Date.UTC(year, month - 1, day)).getUTCDay());
}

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
    if (typeof base[key] === 'boolean' && typeof input?.[key] === 'boolean') result[key] = input[key];
  }
  if (typeof input?.barkKey === 'string' && /^([A-Za-z0-9_-]{8,64})?$/.test(input.barkKey)) result.barkKey = input.barkKey;
  const volume = Number(input?.barkVolume);
  if (Number.isInteger(volume) && volume >= 1 && volume <= 10) result.barkVolume = volume;
  if (typeof input?.barkSound === 'string' && /^([a-f0-9]{64})?$/.test(input.barkSound)) {
    result.barkSound = input.barkSound;
    result.barkSoundTitle = input.barkSound && typeof input.barkSoundTitle === 'string' ? input.barkSoundTitle.slice(0, 80) : '';
  }
  for (const slotId of ATTENDANCE_SLOT_IDS) {
    if (isValidTime(input?.[`${slotId}Time`])) result[`${slotId}Time`] = input[`${slotId}Time`];
    // Mốc không có giờ mặc định thì xóa giờ được (để trống = thôi nhắc mốc đó).
    else if (input?.[`${slotId}Time`] === '' && !ATTENDANCE_SLOTS[slotId].time) result[`${slotId}Time`] = '';
    if (isAlarmSound(slotId, input?.[`${slotId}Sound`])) result[`${slotId}Sound`] = input[`${slotId}Sound`];
    const changedAt = input?.[`${slotId}TimeChangedAtMs`];
    if (Number.isFinite(changedAt)) result[`${slotId}TimeChangedAtMs`] = changedAt;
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
export function slotStartMs(dateKey, slotId, settings) {
  if (!ATTENDANCE_SLOTS[slotId] || !isValidDateKey(dateKey) || !slotHasTime(slotId, settings)) return Number.NaN;
  const [year, month, day] = dateKey.split('-').map(Number);
  const [hours, minutes] = slotTime(slotId, settings).split(':').map(Number);
  return Date.UTC(year, month - 1, day) - ICT_OFFSET_MS + (hours * 60 + minutes) * 60000;
}

/** Nửa đêm (giờ Việt Nam) kết thúc ngày `dateKey`: chấm công chỉ tính trong ngày. */
function dayEndMs(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day + 1) - ICT_OFFSET_MS;
}

/** Hạn để chuông còn được bắt đầu kêu lần đầu. */
export function slotStartLimitMs(dateKey, slotId, settings) {
  const start = slotStartMs(dateKey, slotId, settings);
  if (!Number.isFinite(start)) return Number.NaN;
  return Math.min(start + ATTENDANCE_RING.startWindowMinutes * 60000, dayEndMs(dateKey));
}

/**
 * Chuông đã kêu thì kêu tới lúc này nếu chưa ai bấm: giờ của mốc kế tiếp có nhắc trong ngày (để hai chuông
 * không reo chồng lên nhau), không có thì hết ngày.
 */
export function slotDeadlineMs(dateKey, slotId, settings, scheduleCode) {
  const start = slotStartMs(dateKey, slotId, settings);
  if (!Number.isFinite(start)) return Number.NaN;
  const merged = normalizeAttendanceSettings(settings);
  return ATTENDANCE_SLOT_IDS.reduce((end, other) => {
    if (other === slotId || !merged[ATTENDANCE_SLOTS[other].settingKey] || !slotAppliesToDay(other, scheduleCode, merged, dateKey)) return end;
    const next = slotStartMs(dateKey, other, merged); // NaN nếu chưa đặt giờ, so sánh sẽ sai và bị bỏ qua
    return next > start && next < end ? next : end;
  }, dayEndMs(dateKey));
}

/** Vừa đổi giờ hôm nay sang một mốc đã qua hẳn: không tính là bỏ lỡ, giờ mới áp dụng từ ngày sau. */
function changedTooLate(dateKey, slotId, settings, state) {
  const changedAt = settings[`${slotId}TimeChangedAtMs`];
  return state.status === 'pending' && state.rings === 0 && Number.isFinite(changedAt)
    && attendanceDateKey(changedAt) === dateKey && changedAt >= slotStartLimitMs(dateKey, slotId, settings);
}

export function shiftDateKey(dateKey, days) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * Mốc có áp dụng cho ngày với mã ca `scheduleCode` không? Chưa biết lịch thì vẫn nhắc (thà nhắc dư còn hơn quên).
 * Có `dateKey` thì Chủ nhật luôn được nghỉ, không phụ thuộc lịch ca hay tùy chọn "bỏ qua ngày nghỉ".
 */
export function slotAppliesToDay(slotId, scheduleCode, { skipDaysOff = true } = {}, dateKey = '') {
  const slot = ATTENDANCE_SLOTS[slotId];
  if (!slot) return false;
  if (dateKey && !isAttendanceWeekday(dateKey)) return false;
  if (!skipDaysOff) return true;
  if (!scheduleCode || !KNOWN_SHIFT_CODES.has(scheduleCode)) return true;
  return slot.shiftCodes.includes(scheduleCode);
}

export function newAttendanceState() {
  return { status: 'pending', rings: 0, lastRingAtMs: null, snoozedUntilMs: null, ackedAtMs: null };
}

/** Đã hết lượt của mốc: tới mốc kế tiếp/hết ngày, hoặc quá muộn mà chuông chưa từng kêu. */
function isOver(nowMs, dateKey, slotId, settings, scheduleCode, state) {
  if (nowMs >= slotDeadlineMs(dateKey, slotId, settings, scheduleCode)) return true;
  return state.status === 'pending' && state.rings === 0 && nowMs >= slotStartLimitMs(dateKey, slotId, settings);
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
  if (!slotHasTime(slotId, merged)) return none('no-time');
  if (!slotAppliesToDay(slotId, scheduleCode, merged, dateKey)) return none('not-applicable');

  if (changedTooLate(dateKey, slotId, merged, current)) return none('applies-later');

  if (nowMs < slotStartMs(dateKey, slotId, merged)) return none('not-yet');
  if (isOver(nowMs, dateKey, slotId, merged, scheduleCode, current)) {
    return { action: 'miss', state: { ...current, status: 'missed' }, reason: 'window-over' };
  }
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
  if (!slotHasTime(slotId, merged)) return 'unset';
  if (!isAttendanceWeekday(dateKey)) return 'restday';
  if (!slotAppliesToDay(slotId, scheduleCode, merged, dateKey)) return 'skipped';
  if (changedTooLate(dateKey, slotId, merged, current)) return 'later';
  if (nowMs < slotStartMs(dateKey, slotId, merged)) return 'upcoming';
  if (isOver(nowMs, dateKey, slotId, merged, scheduleCode, current)) return 'missed';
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
  ],
  evening: [
    'Vy ơi, đến giờ chấm công buổi tối rồi! Chấm xong bấm “Đã chấm công” để tắt chuông nha 🌙',
    'Chưa thấy chấm công buổi tối nè Vy ơi! Chấm trước khi hết ngày nha 🥺',
    'Vy ơi, chấm công buổi tối đi em! Chuông sẽ còn kêu đến khi em bấm tắt đó 🔔'
  ]
};

/** Nội dung thông báo đẩy cho lần rung thứ `ring` (bắt đầu từ 1). */
export function buildAttendancePayload({ slotId, dateKey, ring = 1, ackToken = '', test = false, time }) {
  const slot = ATTENDANCE_SLOTS[slotId];
  if (!slot) throw new Error('Mốc điểm danh không hợp lệ.');
  const bodies = RING_BODIES[slotId];
  const body = bodies[Math.min(bodies.length - 1, Math.max(0, ring - 1))];
  const prefix = test ? '🔔 [Thử] ' : '⏰ ';
  return {
    type: 'attendance',
    title: `${prefix}${slot.label}${isValidTime(time) ? ` · ${time}` : slot.time ? ` · ${slot.time}` : ''}`,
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
