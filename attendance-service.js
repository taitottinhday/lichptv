/**
 * Dịch vụ nhắc điểm danh phía server. Mọi phụ thuộc bên ngoài (kho lưu trữ, gửi push, đọc lịch, đồng hồ)
 * được truyền vào để có thể kiểm thử bằng đồng hồ giả và kho trong bộ nhớ.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  ATTENDANCE_RING,
  ATTENDANCE_SLOTS,
  ATTENDANCE_SLOT_IDS,
  applyAttendanceAck,
  attendanceDateKey,
  buildAttendancePayload,
  decideAttendanceStep,
  defaultAttendanceSettings,
  describeAttendanceState,
  isValidDateKey,
  isValidTime,
  newAttendanceState,
  normalizeAttendanceSettings,
  shiftDateKey,
  slotAppliesToDay,
  slotDeadlineMs,
  slotStartMs,
  slotTime
} from './attendance-core.js';

export const ATTENDANCE_ROLES = ['vy', 'admin'];
const TOKEN_DOMAIN = 'attendance-ack.v1';
const HISTORY_DAYS = 7;

/** Token cho nút bấm ngay trên thông báo. Chữ ký có "tên miền" riêng nên KHÔNG dùng được làm token đăng nhập. */
export function createAckTokenSigner(secret) {
  const sign = (payload) => createHmac('sha256', secret).update(`${TOKEN_DOMAIN}.${payload}`).digest('base64url');
  return {
    create({ role, dateKey, slot }) {
      // Giờ chấm công đổi được, nên token sống hết ngày đó thêm vài tiếng.
      const expiresAt = slotStartMs(dateKey, slot, { [`${slot}Time`]: '23:59' }) + 7 * 60 * 60 * 1000;
      const payload = Buffer.from(JSON.stringify({ k: 'attendance-ack', r: role, d: dateKey, s: slot, e: expiresAt })).toString('base64url');
      return `${payload}.${sign(payload)}`;
    },
    verify(token, nowMs = Date.now()) {
      if (typeof token !== 'string' || token.length > 600) return null;
      const [payload, signature, extra] = token.split('.');
      if (!payload || !signature || extra !== undefined) return null;
      const expected = Buffer.from(sign(payload));
      const provided = Buffer.from(signature);
      if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return null;
      try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (data.k !== 'attendance-ack' || !ATTENDANCE_ROLES.includes(data.r) || !ATTENDANCE_SLOTS[data.s]
          || !isValidDateKey(data.d) || !(Number(data.e) > nowMs)) return null;
        return { role: data.r, dateKey: data.d, slot: data.s };
      } catch {
        return null;
      }
    }
  };
}

/** Kho lưu trữ trong bộ nhớ (dùng khi không có PostgreSQL và trong test). */
export function createMemoryAttendanceStore() {
  const settings = new Map();
  const states = new Map();
  const ringtones = new Map();
  const key = (role, dateKey, slot) => `${role}|${dateKey}|${slot}`;
  return {
    async saveRingtone(role, hash, data) { ringtones.set(role, { hash, data: Buffer.from(data) }); },
    async getRingtone(hash) { return [...ringtones.values()].find((item) => item.hash === hash)?.data || null; },
    async getSettings(role) { return settings.get(role) || null; },
    async saveSettings(role, value) { settings.set(role, { ...value }); },
    async getState(role, dateKey, slot) { const found = states.get(key(role, dateKey, slot)); return found ? { ...found } : null; },
    async saveState(role, dateKey, slot, state) { states.set(key(role, dateKey, slot), { ...state }); },
    async listStates(role, fromDateKey, toDateKey) {
      const rows = [];
      for (const [id, state] of states) {
        const [rowRole, dateKey, slot] = id.split('|');
        if (rowRole === role && dateKey >= fromDateKey && dateKey <= toDateKey) rows.push({ dateKey, slot, state: { ...state } });
      }
      return rows;
    }
  };
}

const toIso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const toMs = (value) => (value == null ? null : new Date(value).getTime());

/** Kho PostgreSQL. `ready` là promise tạo bảng đã xong. */
export function createPostgresAttendanceStore(pool, ready = Promise.resolve()) {
  const rowToState = (row) => ({
    status: row.status,
    rings: Number(row.rings) || 0,
    lastRingAtMs: toMs(row.last_ring_at),
    snoozedUntilMs: toMs(row.snoozed_until),
    ackedAtMs: toMs(row.acked_at)
  });
  return {
    async saveRingtone(role, hash, data) {
      await ready;
      await pool.query(
        `INSERT INTO attendance_ringtones (role, hash, data, updated_at) VALUES ($1, $2, $3, NOW())
         ON CONFLICT (role) DO UPDATE SET hash = EXCLUDED.hash, data = EXCLUDED.data, updated_at = NOW()`,
        [role, hash, Buffer.from(data)]
      );
    },
    async getRingtone(hash) {
      await ready;
      const result = await pool.query('SELECT data FROM attendance_ringtones WHERE hash = $1 LIMIT 1', [hash]);
      return result.rows[0]?.data || null;
    },
    async getSettings(role) {
      await ready;
      const result = await pool.query('SELECT settings FROM attendance_settings WHERE role = $1', [role]);
      return result.rows[0]?.settings || null;
    },
    async saveSettings(role, value) {
      await ready;
      await pool.query(
        `INSERT INTO attendance_settings (role, settings, updated_at) VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (role) DO UPDATE SET settings = EXCLUDED.settings, updated_at = NOW()`,
        [role, JSON.stringify(value)]
      );
    },
    async getState(role, dateKey, slot) {
      await ready;
      const result = await pool.query(
        'SELECT status, rings, last_ring_at, snoozed_until, acked_at FROM attendance_events WHERE role = $1 AND date_key = $2 AND slot = $3',
        [role, dateKey, slot]
      );
      return result.rows[0] ? rowToState(result.rows[0]) : null;
    },
    async saveState(role, dateKey, slot, state) {
      await ready;
      await pool.query(
        `INSERT INTO attendance_events (role, date_key, slot, status, rings, last_ring_at, snoozed_until, acked_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
         ON CONFLICT (role, date_key, slot) DO UPDATE SET status = EXCLUDED.status, rings = EXCLUDED.rings,
           last_ring_at = EXCLUDED.last_ring_at, snoozed_until = EXCLUDED.snoozed_until, acked_at = EXCLUDED.acked_at, updated_at = NOW()`,
        [role, dateKey, slot, state.status, state.rings, toIso(state.lastRingAtMs), toIso(state.snoozedUntilMs), toIso(state.ackedAtMs)]
      );
    },
    async listStates(role, fromDateKey, toDateKey) {
      await ready;
      const result = await pool.query(
        `SELECT date_key, slot, status, rings, last_ring_at, snoozed_until, acked_at FROM attendance_events
         WHERE role = $1 AND date_key >= $2 AND date_key <= $3`,
        [role, fromDateKey, toDateKey]
      );
      return result.rows.map((row) => ({ dateKey: row.date_key, slot: row.slot, state: rowToState(row) }));
    }
  };
}

export const ATTENDANCE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS attendance_settings (
    role TEXT PRIMARY KEY CHECK (role IN ('vy', 'admin')),
    settings JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS attendance_events (
    role TEXT NOT NULL CHECK (role IN ('vy', 'admin')),
    date_key TEXT NOT NULL,
    slot TEXT NOT NULL CHECK (slot IN ('checkin', 'checkout', 'evening')),
    status TEXT NOT NULL,
    rings INTEGER NOT NULL DEFAULT 0,
    last_ring_at TIMESTAMPTZ,
    snoozed_until TIMESTAMPTZ,
    acked_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (role, date_key, slot)
  );
  -- Bảng tạo trước khi có mốc buổi tối chỉ nhận checkin/checkout: thay ràng buộc (cùng tên Postgres tự đặt).
  ALTER TABLE attendance_events DROP CONSTRAINT IF EXISTS attendance_events_slot_check;
  ALTER TABLE attendance_events ADD CONSTRAINT attendance_events_slot_check CHECK (slot IN ('checkin', 'checkout', 'evening'));
  CREATE TABLE IF NOT EXISTS attendance_ringtones (
    role TEXT PRIMARY KEY CHECK (role IN ('vy', 'admin')),
    hash TEXT NOT NULL,
    data BYTEA NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  -- Thiết lập có khóa Bark (ai có khóa là gửi được thông báo tới máy). Trên Supabase, bảng không bật RLS
  -- đọc được qua API công khai; server là chủ bảng nên không bị chặn.
  ALTER TABLE attendance_settings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE attendance_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE attendance_ringtones ENABLE ROW LEVEL SECURITY;
`;

/**
 * @param {object} deps
 * @param {ReturnType<typeof createMemoryAttendanceStore>} deps.store
 * @param {(role: string, payload: object) => Promise<number>} deps.sendPush   trả về số thiết bị đã gửi
 * @param {(role: string) => Promise<number>} deps.countSubscriptions
 * @param {() => Promise<Record<string, string>>} deps.readSchedule            trả về lịch { 'YYYY-MM-DD': mã ca }
 * @param {(schedule: object, dateKey: string) => string | null} deps.getScheduleCode
 * @param {{ create: Function }} deps.tokens
 * @param {{ ring: Function, clear: Function }} [deps.bark]   chuông qua app Bark (tùy chọn)
 * @param {() => number} [deps.now]
 * @param {{ warn: Function, error: Function }} [deps.logger]
 */
export function createAttendanceService({ store, sendPush, countSubscriptions, readSchedule, getScheduleCode, tokens, bark, now = Date.now, logger = console }) {
  // Một tiến trình duy nhất: xếp hàng các thao tác để cron và nút bấm không ghi đè lên nhau.
  let queue = Promise.resolve();
  const serialized = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  async function settingsFor(role) {
    const saved = await store.getSettings(role);
    return normalizeAttendanceSettings(saved, role);
  }

  async function scheduleCodeFor(schedulePromise, dateKey) {
    try {
      return getScheduleCode(await schedulePromise, dateKey);
    } catch (error) {
      logger.warn('Không đọc được lịch để quyết định nhắc điểm danh:', error.message);
      return null; // Không biết lịch thì vẫn nhắc.
    }
  }

  async function tickLocked() {
    const nowMs = now();
    const dateKey = attendanceDateKey(nowMs);
    const schedulePromise = Promise.resolve().then(readSchedule);
    schedulePromise.catch(() => {});
    const summary = { rang: 0, missed: 0 };
    for (const role of ATTENDANCE_ROLES) {
      const settings = await settingsFor(role);
      if (!settings.enabled) continue;
      for (const slot of ATTENDANCE_SLOT_IDS) {
        const stored = await store.getState(role, dateKey, slot);
        const decision = decideAttendanceStep({
          nowMs, dateKey, slotId: slot, settings, state: stored,
          scheduleCode: await scheduleCodeFor(schedulePromise, dateKey)
        });
        if (decision.action === 'none') continue;
        await store.saveState(role, dateKey, slot, decision.state);
        if (decision.action === 'miss') { summary.missed += 1; continue; }
        summary.rang += 1;
        const payload = buildAttendancePayload({
          slotId: slot, dateKey, ring: decision.state.rings, time: slotTime(slot, settings),
          ackToken: tokens.create({ role, dateKey, slot })
        });
        try {
          await sendPush(role, payload);
        } catch (error) {
          logger.error('Không gửi được thông báo điểm danh:', error.message);
        }
        await ringBark(settings, payload);
      }
    }
    return summary;
  }

  async function overviewLocked(role) {
    const nowMs = now();
    const dateKey = attendanceDateKey(nowMs);
    const fromKey = shiftDateKey(dateKey, -(HISTORY_DAYS - 1));
    const [settings, rows, subscriptions] = await Promise.all([settingsFor(role), store.listStates(role, fromKey, dateKey), countSubscriptions(role)]);
    let schedule = {};
    try { schedule = await readSchedule(); } catch (error) { logger.warn('Không đọc được lịch cho màn hình điểm danh:', error.message); }
    const stateOf = (day, slot) => rows.find((row) => row.dateKey === day && row.slot === slot)?.state || null;
    const describe = (day, slot) => describeAttendanceState({
      nowMs, dateKey: day, slotId: slot, settings, scheduleCode: getScheduleCode(schedule, day), state: stateOf(day, slot)
    });
    const slots = ATTENDANCE_SLOT_IDS.map((slot) => {
      const def = ATTENDANCE_SLOTS[slot];
      const state = { ...newAttendanceState(), ...(stateOf(dateKey, slot) || {}) };
      return {
        slot, time: slotTime(slot, settings), label: def.label, emoji: def.emoji,
        startMs: slotStartMs(dateKey, slot, settings), deadlineMs: slotDeadlineMs(dateKey, slot, settings),
        appliesToday: slotAppliesToDay(slot, getScheduleCode(schedule, dateKey), settings),
        display: describe(dateKey, slot), state
      };
    });
    const history = [];
    for (let offset = 0; offset < HISTORY_DAYS; offset += 1) {
      const day = shiftDateKey(dateKey, -offset);
      history.push({ dateKey: day, ...Object.fromEntries(ATTENDANCE_SLOT_IDS.map((slot) => [slot, describe(day, slot)])) });
    }
    return {
      ok: true,
      serverNowMs: nowMs,
      dateKey,
      settings,
      pushSubscribed: subscriptions > 0,
      ringRepeatMinutes: ATTENDANCE_RING.repeatMinutes,
      burstSeconds: ATTENDANCE_RING.burstSeconds,
      burstMinutes: ATTENDANCE_RING.burstMinutes,
      snoozeMinutes: ATTENDANCE_RING.snoozeMinutes,
      ringingSlot: slots.find((slot) => slot.display === 'ringing')?.slot || null,
      slots,
      history
    };
  }

  async function ringBark(settings, payload) {
    if (!bark || !settings.barkKey) return false;
    try {
      return await bark.ring(settings, payload);
    } catch (error) {
      logger.error('Không gửi được chuông Bark:', error.message);
      return false;
    }
  }

  async function ackLocked({ role, slot, dateKey, action }) {
    const nowMs = now();
    if (!ATTENDANCE_ROLES.includes(role) || !ATTENDANCE_SLOTS[slot]) return { ok: false, code: 'INVALID_SLOT' };
    if (!isValidDateKey(dateKey)) return { ok: false, code: 'INVALID_DATE' };
    const today = attendanceDateKey(nowMs);
    // Chỉ cho xác nhận hôm nay hoặc hôm qua (ca đêm / lệch múi giờ), không sửa lịch sử xa.
    if (dateKey > today || dateKey < shiftDateKey(today, -1)) return { ok: false, code: 'DATE_OUT_OF_RANGE' };
    const stored = await store.getState(role, dateKey, slot);
    const next = applyAttendanceAck(stored, action, nowMs);
    if (!next) return { ok: false, code: stored ? 'ALREADY_FINISHED' : 'INVALID_ACTION' };
    await store.saveState(role, dateKey, slot, next);
    if (bark) {
      // Tắt rồi thì gỡ luôn thông báo Bark còn nằm trên màn hình khóa; không chờ.
      settingsFor(role).then((settings) => bark.clear(settings, `attendance-${dateKey}-${slot}`))
        .catch((error) => logger.warn('Không gỡ được thông báo Bark:', error.message));
    }
    return { ok: true, status: next.status, ackedAtMs: next.ackedAtMs, snoozedUntilMs: next.snoozedUntilMs };
  }

  return {
    tick: () => serialized(tickLocked),
    overview: (role) => serialized(() => overviewLocked(role)),
    ack: (args) => serialized(() => ackLocked(args)),
    async updateSettings(role, patch) {
      return serialized(async () => {
        const current = await settingsFor(role);
        const clean = { ...patch };
        for (const slot of ATTENDANCE_SLOT_IDS) {
          delete clean[`${slot}TimeChangedAtMs`];
          // Giờ sai thì bỏ qua, giữ giờ đang đặt (không rơi về mặc định, không xóa trắng giờ buổi tối).
          const value = clean[`${slot}Time`];
          if (value !== undefined && !isValidTime(value) && !(value === '' && !ATTENDANCE_SLOTS[slot].time)) delete clean[`${slot}Time`];
        }
        const next = normalizeAttendanceSettings({ ...current, ...clean }, role);
        const nowMs = now();
        const today = attendanceDateKey(nowMs);
        for (const slot of ATTENDANCE_SLOT_IDS) {
          if (slotTime(slot, next) === slotTime(slot, current)) continue;
          next[`${slot}TimeChangedAtMs`] = nowMs;
          // Giờ mới áp dụng ngay hôm nay: mốc chưa chấm công và khung giờ mới chưa hết thì tính lại từ đầu.
          const state = await store.getState(role, today, slot);
          if (state && state.status !== 'done' && slotDeadlineMs(today, slot, next) > nowMs) {
            await store.saveState(role, today, slot, newAttendanceState());
          }
        }
        await store.saveSettings(role, next);
        return next;
      });
    },
    async sendTest(role, slot = 'checkin') {
      if (!ATTENDANCE_SLOTS[slot]) return { ok: false, code: 'INVALID_SLOT' };
      const dateKey = attendanceDateKey(now());
      const settings = await settingsFor(role);
      const payload = buildAttendancePayload({ slotId: slot, dateKey, ring: 1, test: true, time: slotTime(slot, settings) });
      const [sent, barkSent] = await Promise.all([
        sendPush(role, payload).catch((error) => { logger.error('Không gửi được thông báo thử:', error.message); return 0; }),
        settings.barkKey ? ringBark(settings, payload) : Promise.resolve(null)
      ]);
      // bark: null = chưa nối Bark, false = gửi hỏng (khóa sai, Bark lỗi), true = đã gửi.
      return { ok: true, sent, bark: barkSent };
    },
    /** Lưu file .caf làm chuông Bark và trỏ thiết lập tới nó. */
    async saveRingtone(role, data, title = '') {
      const hash = createHash('sha256').update(data).digest('hex');
      await store.saveRingtone(role, hash, data);
      return this.updateSettings(role, { barkSound: hash, barkSoundTitle: String(title).slice(0, 80) });
    },
    getRingtone: (hash) => (/^[a-f0-9]{64}$/.test(hash) ? store.getRingtone(hash) : Promise.resolve(null))
  };
}

export { defaultAttendanceSettings };
