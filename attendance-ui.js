/**
 * Giao diện nhắc điểm danh trong app: thẻ cài đặt, màn hình báo thức toàn màn hình (chuông + rung + giữ sáng màn hình)
 * và vòng kiểm tra trạng thái với máy chủ. Máy chủ là nguồn sự thật: chuông chỉ dừng khi máy chủ ghi nhận đã chấm công.
 */
import { ATTENDANCE_SLOTS, ATTENDANCE_SLOT_IDS, isValidTime, slotTime } from './attendance-core.js';
import { BARK_APP_URL } from './bark.js';
import { clipToCaf } from './caf.js';

const TONE_STORAGE_KEY = 'lich-cua-vy-attendance-tone-v1';
// Mã file .caf đã gửi Bark theo kiểu lặp đủ 30 giây (bản trước chỉ phát một lượt).
const BARK_TONE_FORMAT_KEY = 'lich-cua-vy-bark-tone-v2';
const TIME_ZONE = 'Asia/Ho_Chi_Minh';
const POLL_MS = 30000;

/** Mỗi giai điệu là danh sách nốt trong một chu kỳ `period` giây; chu kỳ lặp lại đến khi tắt chuông. */
export const ALARM_TONES = {
  classic: {
    label: '⏰ Báo thức cổ điển',
    period: 1.7,
    notes: [0, 0.2, 0.4, 0.6].map((t) => ({ t, f: 1318, d: 0.13, type: 'square', gain: 0.5 }))
  },
  chime: {
    label: '🔔 Chuông gió',
    period: 2.6,
    notes: [
      { t: 0, f: 784, d: 0.9, type: 'sine', gain: 0.7 },
      { t: 0.3, f: 988, d: 0.9, type: 'sine', gain: 0.7 },
      { t: 0.6, f: 1175, d: 0.9, type: 'sine', gain: 0.7 },
      { t: 0.9, f: 1568, d: 1.4, type: 'sine', gain: 0.8 }
    ]
  },
  melody: {
    label: '🎵 Giai điệu vui',
    period: 3.2,
    notes: [
      { t: 0, f: 523, d: 0.25, type: 'triangle', gain: 0.8 }, { t: 0.3, f: 523, d: 0.25, type: 'triangle', gain: 0.8 },
      { t: 0.6, f: 784, d: 0.25, type: 'triangle', gain: 0.8 }, { t: 0.9, f: 784, d: 0.25, type: 'triangle', gain: 0.8 },
      { t: 1.2, f: 880, d: 0.25, type: 'triangle', gain: 0.8 }, { t: 1.5, f: 880, d: 0.25, type: 'triangle', gain: 0.8 },
      { t: 1.8, f: 784, d: 0.5, type: 'triangle', gain: 0.8 }, { t: 2.4, f: 698, d: 0.25, type: 'triangle', gain: 0.8 },
      { t: 2.7, f: 659, d: 0.4, type: 'triangle', gain: 0.8 }
    ]
  }
};

export function readSavedTone(storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem(TONE_STORAGE_KEY);
    return saved && (saved === 'custom' || ALARM_TONES[saved]) ? saved : 'classic';
  } catch {
    return 'classic';
  }
}

function saveTone(tone) {
  try { localStorage.setItem(TONE_STORAGE_KEY, tone); } catch { /* Trình duyệt chặn lưu trữ: bỏ qua. */ }
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function formatClock(ms = Date.now()) {
  return new Intl.DateTimeFormat('vi-VN', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

function formatDayLabel(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }).format(date);
}

const DISPLAY_LABELS = {
  done: ['✅', 'Đã chấm công', 'is-done'],
  missed: ['❌', 'Đã bỏ lỡ', 'is-missed'],
  ringing: ['🔔', 'Đang báo thức', 'is-ringing'],
  snoozed: ['💤', 'Đang báo lại', 'is-snoozed'],
  upcoming: ['⏳', 'Sắp tới', 'is-upcoming'],
  skipped: ['🌙', 'Hôm nay không áp dụng', 'is-off'],
  off: ['⏸', 'Đang tắt', 'is-off'],
  later: ['🗓', 'Giờ mới áp dụng từ lần sau', 'is-off'],
  unset: ['🕰', 'Chưa đặt giờ: chọn giờ ở ô bên dưới', 'is-off']
};

const ALARM_NOTES = {
  checkin: 'Đã đến giờ chấm công vào ca. Chấm công xong thì bấm nút bên dưới để tắt chuông.',
  checkout: 'Sắp tan ca rồi. Nhớ check out xong thì bấm nút bên dưới để tắt chuông.',
  evening: 'Đến giờ chấm công buổi tối rồi. Chấm công xong thì bấm nút bên dưới để tắt chuông.'
};
const TIME_LABELS = { checkin: 'Vào ca', checkout: 'Ra ca', evening: 'Buổi tối' };

/** Bộ phát chuông bằng WebAudio: giai điệu có sẵn, hoặc đoạn nhạc người dùng tự cắt (dùng được offline). */
export function createAlarmSound({ loadRingtone } = {}) {
  let context = null;
  let master = null;
  let timer = 0;
  let startedAt = 0;
  let gradual = true;
  let tone = 'classic';
  let source = null;
  let generation = 0;
  let patternAt = -10;

  // Để chuông vẫn kêu khi iPhone đang gạt nút im lặng (Safari 16.4 trở lên).
  const setAudioSession = (type) => { try { if (globalThis.navigator?.audioSession) navigator.audioSession.type = type; } catch { /* Không bắt buộc. */ } };

  function stopSource() {
    try { source?.stop(); } catch { /* Chưa phát. */ }
    source = null;
  }

  async function startClip(audio, mine) {
    const record = await loadRingtone?.();
    if (!record?.blob) return false;
    let buffer;
    try { buffer = await audio.decodeAudioData(await record.blob.arrayBuffer()); } catch { return false; }
    if (mine !== generation) return true;
    stopSource();
    source = audio.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(master);
    const now = audio.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(gradual ? 0.35 : 1, now);
    if (gradual) master.gain.linearRampToValueAtTime(1, now + 15);
    source.start();
    return true;
  }

  function ensureContext() {
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!context) {
      context = new AudioContextClass();
      master = context.createGain();
      master.connect(context.destination);
    }
    return context;
  }

  function schedulePattern() {
    if (!context || context.state !== 'running') return;
    patternAt = context.currentTime;
    const pattern = ALARM_TONES[tone] || ALARM_TONES.classic;
    // Âm lượng tăng dần trong 20 giây đầu để không giật mình; tắt tùy chọn này thì kêu to ngay.
    const level = gradual ? Math.min(1, 0.35 + ((context.currentTime - startedAt) / 20) * 0.65) : 1;
    master.gain.setTargetAtTime(level, context.currentTime, 0.1);
    const origin = context.currentTime + 0.05;
    for (const note of pattern.notes) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = note.type;
      oscillator.frequency.value = note.f;
      const begin = origin + note.t;
      gain.gain.setValueAtTime(0.0001, begin);
      gain.gain.exponentialRampToValueAtTime(0.25 * note.gain, begin + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, begin + note.d);
      oscillator.connect(gain);
      gain.connect(master);
      oscillator.start(begin);
      oscillator.stop(begin + note.d + 0.05);
    }
  }

  return {
    /** Trả về true nếu chuông đang thật sự kêu (false khi trình duyệt chặn tự phát, cần một lần chạm). */
    async start(selectedTone = 'classic', { gradualVolume = true } = {}) {
      gradual = gradualVolume;
      const audio = ensureContext();
      if (!audio) return false;
      const mine = ++generation;
      setAudioSession('playback');
      // Không chờ resume(): khi bị chặn tự phát, Safari giữ promise đến lần chạm đầu tiên.
      audio.resume().catch(() => {});
      window.clearInterval(timer);
      timer = 0;
      stopSource();
      if (selectedTone === 'custom' && await startClip(audio, mine)) return audio.state === 'running';
      if (mine !== generation) return false;
      tone = ALARM_TONES[selectedTone] ? selectedTone : 'classic';
      startedAt = audio.currentTime;
      const period = ALARM_TONES[tone].period * 1000;
      schedulePattern();
      timer = window.setInterval(schedulePattern, period);
      return audio.state === 'running';
    },
    async resume() {
      if (!context) return false;
      try { await context.resume(); } catch { /* Giữ nguyên trạng thái. */ }
      // Một lần chạm sinh nhiều sự kiện: không xếp chồng cùng một hồi chuông.
      if (context.state === 'running' && !source && context.currentTime - patternAt > 0.5) schedulePattern();
      return context.state === 'running';
    },
    stop() {
      generation += 1;
      window.clearInterval(timer);
      timer = 0;
      stopSource();
      if (master && context) {
        master.gain.cancelScheduledValues(context.currentTime);
        master.gain.setTargetAtTime(0, context.currentTime, 0.05);
      }
      setAudioSession('auto');
    },
    get running() { return (timer !== 0 || source !== null) && context?.state === 'running'; }
  };
}

/**
 * @param {object} options
 * @param {(role: string, extra?: object) => Record<string, string>} options.headers  header xác thực của app
 * @param {(message: string) => void} options.toast
 * @param {(role: string) => Promise<void>} options.enablePush                        bật thông báo nền cho tài khoản
 * @param {{ load: Function, pick: Function, share: Function }} [options.ringtone]     nhạc chuông cắt từ bài hát
 */
export function createAttendanceController({ headers, toast, enablePush, ringtone }) {
  const sound = createAlarmSound({ loadRingtone: ringtone?.load });
  let clip = null; // đoạn nhạc đã chọn làm chuông
  let draftTimes = {}; // giờ đang gõ dở, chưa bấm Lưu
  let draftBark = ''; // đường dẫn Bark đang dán dở
  let barkBusy = false;
  let barkRefreshTried = false;
  let role = null;
  let overview = null;
  let pollTimer = 0;
  let clockTimer = 0;
  let vibrateTimer = 0;
  let wakeLock = null;
  let alarm = null; // { slot, dateKey, test }
  let busy = false;

  const overlay = () => document.getElementById('attendanceAlarm');
  const mounts = () => [...document.querySelectorAll('[data-attendance-mount]')].filter((node) => node.dataset.attendanceMount === role);

  async function api(path, options = {}) {
    const response = await fetch(path, {
      cache: 'no-store',
      ...options,
      headers: headers(role, options.body ? { 'Content-Type': 'application/json' } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || `HTTP ${response.status}`), { status: response.status, data });
    return data;
  }

  // ---- Màn hình báo thức -------------------------------------------------------------------------
  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch { /* Không bắt buộc. */ }
  }

  function releaseWakeLock() {
    wakeLock?.release?.().catch(() => {});
    wakeLock = null;
  }

  function startVibration() {
    window.clearInterval(vibrateTimer);
    const pattern = [600, 200, 600, 200, 600, 200, 900];
    const buzz = () => { try { navigator.vibrate?.(pattern); } catch { /* iOS không hỗ trợ rung từ web. */ } };
    buzz();
    vibrateTimer = window.setInterval(buzz, 3200);
  }

  function stopVibration() {
    window.clearInterval(vibrateTimer);
    vibrateTimer = 0;
    try { navigator.vibrate?.(0); } catch { /* Bỏ qua. */ }
  }

  function renderOverlay() {
    const node = overlay();
    if (!node || !alarm) return;
    const slot = ATTENDANCE_SLOTS[alarm.slot];
    node.querySelector('[data-alarm-emoji]').textContent = slot.emoji;
    node.querySelector('[data-alarm-title]').textContent = alarm.test ? `[Thử] ${slot.label}` : slot.label;
    const time = slotTime(alarm.slot, overview?.settings);
    node.querySelector('[data-alarm-slot-time]').textContent = time ? `Mốc ${time}` : '';
    node.querySelector('[data-alarm-clock]').textContent = formatClock();
    node.querySelector('[data-alarm-note]').textContent = alarm.test
      ? 'Đây là báo thức thử. Bấm “Tắt báo thức” để dừng.'
      : ALARM_NOTES[alarm.slot] || ALARM_NOTES.checkin;
    node.querySelector('[data-alarm-done]').textContent = alarm.test ? '🔕 Tắt báo thức' : '✅ Đã chấm công · Tắt chuông';
    node.querySelector('[data-alarm-snooze]').hidden = alarm.test;
  }

  async function showAlarm(next) {
    const node = overlay();
    if (!node) return;
    const same = alarm && alarm.slot === next.slot && alarm.dateKey === next.dateKey && alarm.test === Boolean(next.test);
    alarm = { slot: next.slot, dateKey: next.dateKey, test: Boolean(next.test) };
    renderOverlay();
    node.hidden = false;
    document.body.classList.add('attendance-alarm-open');
    const hint = node.querySelector('[data-alarm-sound-hint]');
    // Đang kêu rồi, hoặc đang chờ một lần chạm: đừng khởi động lại ở mỗi lần hỏi máy chủ.
    if (same && (sound.running || !hint.hidden)) return;
    hint.hidden = true;
    // Tạm dừng nhạc đang nghe/đang hát để chuông nghe rõ, không bị nhạc át.
    document.querySelectorAll('audio[data-music]').forEach((music) => { if (!music.paused) music.pause(); });
    window.clearInterval(clockTimer);
    clockTimer = window.setInterval(() => {
      const clock = node.querySelector('[data-alarm-clock]');
      if (clock) clock.textContent = formatClock();
    }, 1000);
    startVibration();
    requestWakeLock();
    // Bị chặn tự phát (mở app từ thông báo) thì hiện lời nhắc chạm; unlockSound lo phần còn lại.
    hint.hidden = await sound.start(readSavedTone(), { gradualVolume: true });
  }

  /**
   * iPhone chỉ cho phát tiếng ngay trong một thao tác thật. Chạm màn cảm ứng thì "pointerdown" không được tính,
   * nên nghe cả touchend, pointerup, click và thử lại cho đến khi chuông kêu.
   */
  async function unlockSound() {
    const hint = overlay()?.querySelector('[data-alarm-sound-hint]');
    if (!alarm || !hint || hint.hidden) return;
    if (await sound.resume()) hint.hidden = true;
  }

  function hideAlarm() {
    sound.stop();
    stopVibration();
    releaseWakeLock();
    window.clearInterval(clockTimer);
    clockTimer = 0;
    alarm = null;
    const node = overlay();
    if (node) node.hidden = true;
    document.body.classList.remove('attendance-alarm-open');
  }

  // ---- Đồng bộ với máy chủ -----------------------------------------------------------------------
  async function refresh({ allowAlarm = true } = {}) {
    if (!role) return null;
    try {
      overview = await api('/api/attendance');
    } catch (error) {
      if (error.status === 401) stop();
      return overview;
    }
    render();
    refreshOldBarkTone();
    if (alarm?.test) return overview;
    if (overview.ringingSlot && allowAlarm) {
      const slot = overview.slots.find((item) => item.slot === overview.ringingSlot);
      await showAlarm({ slot: slot.slot, dateKey: overview.dateKey });
    } else if (alarm) {
      hideAlarm(); // Đã chấm công/báo lại trên thiết bị khác hoặc đã hết khung giờ.
    }
    return overview;
  }

  async function act(slot, action) {
    if (busy) return;
    busy = true;
    try {
      const dateKey = overview?.dateKey;
      if (alarm?.test) { hideAlarm(); return; }
      await api('/api/attendance/ack', { method: 'POST', body: JSON.stringify({ slot, dateKey, action }) });
      hideAlarm();
      toast(action === 'done'
        ? `Đã ghi nhận ${ATTENDANCE_SLOTS[slot].label.toLowerCase()} 💗`
        : `Sẽ báo lại sau ${overview?.snoozeMinutes || 5} phút nha ⏰`);
      await refresh();
    } catch (error) {
      toast(error.status === 409 ? 'Mốc này đã được xử lý rồi nha.' : (error.message || 'Chưa xác nhận được, thử lại giúp mình nhé.'));
      await refresh();
    } finally {
      busy = false;
    }
  }

  async function changeSettings(patch) {
    try {
      await api('/api/attendance/settings', { method: 'PUT', body: JSON.stringify(patch) });
      await refresh();
    } catch (error) {
      toast(error.message || 'Chưa lưu được thiết lập.');
      await refresh();
    }
  }

  async function testAlarm() {
    const slot = overview?.slots?.find((item) => item.display !== 'done' && item.time)?.slot || 'checkin';
    // Đã nối Bark thì để Bark reo cho rõ, không bật thêm chuông trong app.
    if (!overview?.settings.barkKey) await showAlarm({ slot, dateKey: overview?.dateKey || '', test: true });
    try {
      const result = await api('/api/attendance/test', { method: 'POST', body: JSON.stringify({ slot }) });
      if (result.bark === true) toast('Đã gửi chuông thử sang Bark 📳 Khóa màn hình lại để nghe giống lúc thật nha.');
      else if (result.bark === false) toast('Bark chưa nhận được chuông thử. Em kiểm tra lại đường dẫn Bark và quyền thông báo của Bark nha.');
      else toast(result.sent > 0 ? 'Đã gửi thử thông báo nền tới điện thoại 🔔' : 'Chưa có thiết bị nào nhận thông báo nền. Bấm “Bật thông báo nền” nhé.');
    } catch (error) {
      if (error.status !== 429) toast(error.message || 'Chưa gửi được thông báo thử.');
    }
  }

  // ---- Thẻ cài đặt ------------------------------------------------------------------------------
  function slotRow(item) {
    const [icon, label, cls] = DISPLAY_LABELS[item.display] || DISPLAY_LABELS.off;
    const key = ATTENDANCE_SLOTS[item.slot].settingKey;
    const ackedAt = item.state.ackedAtMs ? ` lúc ${formatClock(item.state.ackedAtMs)}` : '';
    const canMark = ['upcoming', 'ringing', 'snoozed'].includes(item.display);
    return `
      <div class="attendance-slot ${cls}">
        <div class="attendance-slot-main">
          <span class="attendance-slot-emoji" aria-hidden="true">${item.emoji}</span>
          <div>
            <strong>${escapeHtml(item.label)} · <em>${escapeHtml(item.time || '--:--')}</em></strong>
            <span class="attendance-slot-status">${icon} ${escapeHtml(label)}${item.display === 'done' ? escapeHtml(ackedAt) : ''}</span>
          </div>
        </div>
        <div class="attendance-slot-actions">
          ${canMark ? `<button class="button button-light" type="button" data-attendance-done="${item.slot}">Đã chấm</button>` : ''}
          <label class="attendance-switch">
            <input type="checkbox" data-attendance-toggle="${key}" ${overview.settings[key] ? 'checked' : ''} aria-label="Bật nhắc ${escapeHtml(item.label)}${item.time ? ` lúc ${escapeHtml(item.time)}` : ''}">
            <span aria-hidden="true"></span>
          </label>
        </div>
      </div>`;
  }

  function historyRow(day) {
    const mark = (display) => (display === 'unset' ? '–' : (DISPLAY_LABELS[display] || DISPLAY_LABELS.off)[0]);
    return `<li><span>${escapeHtml(formatDayLabel(day.dateKey))}</span>${ATTENDANCE_SLOT_IDS
      .map((slot) => `<span title="${TIME_LABELS[slot]}">${mark(day[slot])}</span>`).join('')}</li>`;
  }

  function render() {
    if (!overview) return;
    // Đang mở bộ chọn giờ hay danh sách chuông thì đừng vẽ lại, iPhone sẽ đóng nó ngay.
    const active = document.activeElement;
    if (active?.matches?.('[data-attendance-time], [data-attendance-tone], [data-attendance-bark-key], [data-attendance-bark-volume]')
      && mounts().some((mount) => mount.contains(active))) return;
    const notificationBlocked = 'Notification' in window && Notification.permission === 'denied';
    const pushOk = overview.pushSubscribed && !notificationBlocked;
    const tone = readSavedTone();
    const timeOf = (slot) => draftTimes[slot] ?? slotTime(slot, overview.settings);
    const tones = Object.entries(ALARM_TONES).map(([id, item]) => [id, item.label]);
    if (clip) tones.push(['custom', `🎶 ${clip.title}`]);
    const html = `
      <div class="section-heading">
        <div>
          <p class="section-kicker">KHÔNG QUÊN CHẤM CÔNG</p>
          <h2>Nhắc điểm danh ⏰</h2>
        </div>
        <label class="attendance-switch attendance-master">
          <input type="checkbox" data-attendance-toggle="enabled" ${overview.settings.enabled ? 'checked' : ''} aria-label="Bật hoặc tắt toàn bộ nhắc điểm danh">
          <span aria-hidden="true"></span>
        </label>
      </div>
      <p class="attendance-intro">Đến giờ là điện thoại được nhắc ${overview.settings.urgent ? `<b>${overview.burstSeconds || 30} giây một lần trong ${overview.burstMinutes || 10} phút đầu</b>, sau đó ${overview.ringRepeatMinutes} phút một lần` : `${overview.ringRepeatMinutes} phút một lần`} cho đến khi bấm <b>Đã chấm công</b>.</p>
      ${pushOk ? '' : `<div class="attendance-warning" role="alert">
        <span>${notificationBlocked ? 'Thông báo đang bị chặn trong cài đặt điện thoại. Bật lại để được nhắc khi đã đóng app.' : 'Chưa bật thông báo nền: chuông chỉ kêu khi đang mở app.'}</span>
        ${notificationBlocked ? '' : '<button class="button button-dark" type="button" data-attendance-enable-push>Bật thông báo nền</button>'}
      </div>`}
      <div class="attendance-slots">${overview.slots.map(slotRow).join('')}</div>
      <div class="attendance-times">
        <strong>🕰 Giờ chấm công của em</strong>
        <label>Vào ca <input type="time" data-attendance-time="checkin" value="${escapeHtml(timeOf('checkin'))}"></label>
        <label>Ra ca <input type="time" data-attendance-time="checkout" value="${escapeHtml(timeOf('checkout'))}"></label>
        <label class="attendance-time-wide">Buổi tối <small>(được chấm đến hết ngày · để trống nếu chưa cần)</small>
          <input type="time" data-attendance-time="evening" value="${escapeHtml(timeOf('evening'))}"></label>
        <button class="button button-primary" type="button" data-attendance-save-times>Lưu giờ mới</button>
      </div>
      <div class="attendance-options">
        <label class="attendance-check"><input type="checkbox" data-attendance-toggle="urgent" ${overview.settings.urgent ? 'checked' : ''}> Nhắc dồn dập mỗi ${overview.burstSeconds || 30} giây (khó bỏ lỡ hơn)</label>
        <label class="attendance-check"><input type="checkbox" data-attendance-toggle="skipDaysOff" ${overview.settings.skipDaysOff ? 'checked' : ''}> Bỏ qua ngày nghỉ; ca đêm không nhắc vào ca, ca D không nhắc check out</label>
        <label class="attendance-tone">Nhạc chuông khi mở app
          <select data-attendance-tone aria-label="Chọn nhạc chuông">
            ${tones.map(([id, label]) => `<option value="${id}" ${id === tone ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}
          </select>
        </label>
        ${ringtone ? `<button class="attendance-pick" type="button" data-attendance-pick>🎀 Chọn đoạn nhạc yêu thích làm chuông
          <small>${clip ? `Đang chọn: ${escapeHtml(clip.title)} · ${Math.round(clip.length)} giây` : 'Lấy từ các bài hát trong app'}</small></button>` : ''}
      </div>
      <div class="attendance-buttons">
        <button class="button button-dark" type="button" data-attendance-test>🔔 Thử báo thức</button>
        <button class="button button-light" type="button" data-attendance-ics>📅 Tải báo thức dự phòng</button>
      </div>
      ${barkPanel()}
      <details class="attendance-real">
        <summary>⏰ Hoặc đặt báo thức trong app Đồng hồ</summary>
        <p>iPhone không cho web đã đóng tự reo liên tục. Báo thức của ứng dụng <b>Đồng hồ</b> thì reo đến khi tắt, và dùng được đoạn nhạc em chọn (iOS 26 trở lên):</p>
        <ol>
          <li>Chọn đoạn nhạc ở nút phía trên, rồi bấm <b>Lưu file chuông</b> → <b>Lưu vào Tệp</b>.</li>
          <li>Mở app <b>Tệp</b>, chạm giữ file vừa lưu → <b>Chia sẻ</b> → <b>Dùng làm nhạc chuông</b>.</li>
          <li>Mở <b>Đồng hồ</b> → <b>Báo thức</b> → thêm ${ATTENDANCE_SLOT_IDS.map(timeOf).filter(Boolean).map(escapeHtml).join(', ')}, lặp các ngày đi làm, chọn âm thanh vừa thêm.</li>
        </ol>
        ${ringtone ? `<button class="button button-primary" type="button" data-attendance-share ${clip ? '' : 'disabled'}>📲 Lưu file chuông</button>` : ''}
      </details>
      <details class="attendance-history">
        <summary>7 ngày gần đây</summary>
        <ul><li class="attendance-history-head"><span>Ngày</span><span>Vào ca</span><span>Ra ca</span><span>Tối</span></li>${overview.history.map(historyRow).join('')}</ul>
      </details>`;
    mounts().forEach((mount) => {
      // Giữ các mục đang mở sau khi vẽ lại (lớp đầu tiên là tên mục, lớp sau có thể đổi như is-on).
      const open = [...mount.querySelectorAll('details[open]')].map((node) => node.classList[0]);
      mount.innerHTML = html;
      open.forEach((name) => mount.querySelector(`details.${name}`)?.setAttribute('open', ''));
      mount.hidden = false;
    });
  }

  /** File gửi Bark trước bản lặp đủ 30 giây thì gửi lại một lần, không cần Vy bấm gì. */
  function refreshOldBarkTone() {
    const settings = overview?.settings;
    if (barkRefreshTried || !settings?.barkKey || !settings.barkSound || !clip?.blob) return;
    let uploaded = '';
    try { uploaded = localStorage.getItem(BARK_TONE_FORMAT_KEY) || ''; } catch { return; }
    if (uploaded === settings.barkSound) return;
    barkRefreshTried = true;
    uploadBarkTone({ quiet: true });
  }

  function barkPanel() {
    const settings = overview.settings;
    const cadence = settings.urgent
      ? `cứ ${overview.burstSeconds || 30} giây nhắc lại một lần trong ${overview.burstMinutes || 10} phút đầu`
      : `cứ ${overview.ringRepeatMinutes} phút nhắc lại một lần`;
    if (!settings.barkKey) {
      return `
      <details class="attendance-bark">
        <summary>📳 Đến giờ tự reo nhạc và rung như báo thức</summary>
        <p>Thông báo của web trên iPhone chỉ “ting” một tiếng rồi thôi. Cài thêm app miễn phí <b>Bark</b> thì mỗi lần nhắc, điện thoại <b>reo đoạn nhạc em chọn suốt 30 giây và rung</b>, kể cả khi đang khóa màn hình hay gạt im lặng.</p>
        <ol>
          <li>Tải <a href="${BARK_APP_URL}" target="_blank" rel="noopener">Bark trên App Store</a>, mở lên và bấm <b>Cho phép</b> thông báo.</li>
          <li>Để reo cả khi gạt im lặng: <b>Cài đặt</b> → <b>Thông báo</b> → <b>Bark</b> → bật <b>Cảnh báo quan trọng</b> (Critical Alerts).</li>
          <li>Trong Bark, chép đường dẫn thử bắt đầu bằng <code>https://api.day.app/</code>.</li>
          <li>Dán vào ô dưới rồi bấm <b>Kết nối</b>.</li>
        </ol>
        <div class="attendance-bark-form">
          <input type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://api.day.app/…" aria-label="Đường dẫn chép từ app Bark" data-attendance-bark-key value="${escapeHtml(draftBark)}">
          <button class="button button-primary" type="button" data-attendance-bark-save>Kết nối</button>
        </div>
      </details>`;
    }
    const tone = settings.barkSound ? `🎶 ${escapeHtml(settings.barkSoundTitle || 'đoạn nhạc em chọn')}` : '🔔 tiếng báo thức của Bark';
    const canUse = clip && (!settings.barkSound || settings.barkSoundTitle !== clip.title);
    return `
      <details class="attendance-bark is-on">
        <summary>📳 Reo nhạc như báo thức <em>Đã bật</em></summary>
        <p>Mỗi lần nhắc, điện thoại reo <b>30 giây</b> và ${cadence}, đến khi em bấm vào thông báo → <b>Đã chấm công</b>.</p>
        <p class="attendance-bark-tone">Nhạc chuông: <b>${tone}</b></p>
        ${canUse ? `<button class="attendance-pick" type="button" data-attendance-bark-upload ${barkBusy ? 'disabled' : ''}>${barkBusy ? '⏳ Đang gửi nhạc sang Bark…' : `🎶 Dùng đoạn “${escapeHtml(clip.title)}” cho Bark`}</button>` : ''}
        ${clip ? '' : '<p class="attendance-bark-tip">Chọn đoạn nhạc ở nút 🎀 phía trên để Bark reo bài em thích.</p>'}
        <label class="attendance-bark-volume">🔊 Âm lượng khi gạt im lặng
          <input type="range" min="1" max="10" step="1" value="${Number(settings.barkVolume) || 7}" data-attendance-bark-volume aria-label="Âm lượng chuông Bark">
        </label>
        <div class="attendance-bark-actions">
          <button class="button button-dark" type="button" data-attendance-test>🔔 Thử chuông</button>
          <button class="button button-light" type="button" data-attendance-bark-remove>Gỡ Bark</button>
        </div>
      </details>`;
  }

  async function connectBark(button) {
    const value = button.closest('[data-attendance-mount]')?.querySelector('[data-attendance-bark-key]')?.value || '';
    if (!value.trim()) { toast('Em dán đường dẫn chép từ app Bark vào ô trước nha.'); return; }
    button.disabled = true;
    try {
      await api('/api/attendance/settings', { method: 'PUT', body: JSON.stringify({ barkKey: value }) });
      draftBark = '';
      await refresh();
      toast('Đã nối Bark ✅ Bấm “Thử chuông” để nghe thử nha.');
      if (clip && !overview?.settings.barkSound) await uploadBarkTone();
    } catch (error) {
      toast(error.message || 'Chưa nối được Bark.');
      button.disabled = false;
    }
  }

  /** Đổi đoạn nhạc đang chọn sang .caf rồi gửi lên máy chủ để Bark tải về làm tiếng chuông. */
  async function uploadBarkTone({ quiet = false } = {}) {
    if (!clip?.blob || barkBusy) return;
    barkBusy = true;
    render();
    try {
      const caf = await clipToCaf(clip.blob);
      const response = await fetch(`/api/attendance/ringtone?title=${encodeURIComponent(clip.title || '')}`, {
        method: 'PUT', cache: 'no-store', headers: headers(role, { 'Content-Type': 'audio/x-caf' }), body: caf
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      try { localStorage.setItem(BARK_TONE_FORMAT_KEY, data.settings?.barkSound || ''); } catch { /* Không bắt buộc. */ }
      if (!quiet) toast(`Bark sẽ reo đoạn “${clip.title}” 🎶`);
    } catch (error) {
      toast(error.message || 'Chưa gửi được nhạc chuông sang Bark.');
    } finally {
      barkBusy = false;
      await refresh();
    }
  }

  async function saveTimes(button) {
    const mount = button.closest('[data-attendance-mount]');
    const patch = {};
    for (const slot of ATTENDANCE_SLOT_IDS) {
      const value = mount?.querySelector(`[data-attendance-time="${slot}"]`)?.value || '';
      // Mốc có giờ mặc định (vào ca, ra ca) bắt buộc có giờ; buổi tối để trống được.
      if (!isValidTime(value) && (ATTENDANCE_SLOTS[slot].time || value)) { toast('Em chọn đủ giờ vào ca và ra ca nhé.'); return; }
      patch[`${slot}Time`] = value;
    }
    draftTimes = {};
    button.blur();
    await changeSettings(patch);
    if (ATTENDANCE_SLOT_IDS.every((slot) => (overview?.settings[`${slot}Time`] || '') === patch[`${slot}Time`])) {
      const parts = ATTENDANCE_SLOT_IDS.filter((slot) => patch[`${slot}Time`]).map((slot) => `${TIME_LABELS[slot].toLowerCase()} ${patch[`${slot}Time`]}`);
      toast(`Đã đổi giờ: ${parts.join(', ')} 💗`);
    }
  }

  function pickRingtone() {
    ringtone.pick((record) => {
      clip = record;
      saveTone('custom');
      render();
      toast('Đã đặt đoạn nhạc làm chuông 🎶 Bấm “Thử báo thức” để nghe nhé.');
      if (overview?.settings.barkKey) uploadBarkTone();
    });
  }

  function handleClick(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const doneButton = target.closest('[data-attendance-done]');
    if (doneButton) return act(doneButton.dataset.attendanceDone, 'done');
    if (target.closest('[data-attendance-enable-push]')) {
      return enablePush(role).then(() => refresh()).catch((error) => toast(error.message || 'Chưa bật được thông báo.'));
    }
    if (target.closest('[data-attendance-test]')) return testAlarm();
    const save = target.closest('[data-attendance-save-times]');
    if (save) return saveTimes(save);
    if (target.closest('[data-attendance-pick]')) return pickRingtone();
    if (target.closest('[data-attendance-share]') && clip) return ringtone.share(clip);
    if (target.closest('[data-attendance-ics]')) return downloadFallbackCalendar(overview?.settings);
    const connect = target.closest('[data-attendance-bark-save]');
    if (connect) return connectBark(connect);
    if (target.closest('[data-attendance-bark-upload]')) return uploadBarkTone();
    if (target.closest('[data-attendance-bark-remove]')) {
      return changeSettings({ barkKey: '' }).then(() => toast('Đã gỡ Bark. Vẫn nhắc bằng thông báo thường nha.'));
    }
    return undefined;
  }

  function handleChange(event) {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (target.dataset.attendanceToggle) changeSettings({ [target.dataset.attendanceToggle]: target.checked });
    if (target.dataset.attendanceTone !== undefined) { saveTone(target.value); toast('Đã đổi nhạc chuông trong app 🎵'); }
    if (target.dataset.attendanceBarkVolume !== undefined) {
      target.blur();
      changeSettings({ barkVolume: Number(target.value) }).then(() => toast(`Âm lượng chuông Bark: ${target.value}/10 🔊`));
    }
  }

  function handleAlarmClick(event) {
    const target = event.target;
    if (!(target instanceof Element) || !alarm) return;
    if (target.closest('[data-alarm-done]')) act(alarm.slot, 'done');
    if (target.closest('[data-alarm-snooze]')) act(alarm.slot, 'snooze');
  }

  function onVisible() {
    if (document.visibilityState === 'visible' && role) {
      refresh();
      if (alarm) requestWakeLock();
    }
  }

  function onServiceWorkerMessage(event) {
    const data = event.data || {};
    if (!role) return;
    if (data.type === 'attendance-ring') {
      if (data.test) {
        if (!alarm) showAlarm({ slot: data.slot, dateKey: data.dateKey, test: true });
      } else {
        refresh();
      }
    }
    if (data.type === 'attendance-ack') {
      refresh();
      if (data.ok) toast(data.action === 'done' ? 'Đã ghi nhận chấm công 💗' : 'Sẽ báo lại sau ít phút nha ⏰');
    }
  }

  function handleInput(event) {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.dataset.attendanceTime) draftTimes[target.dataset.attendanceTime] = target.value;
    if (target instanceof HTMLInputElement && target.dataset.attendanceBarkKey !== undefined) draftBark = target.value;
  }

  let wired = false;
  function wire() {
    if (wired) return;
    wired = true;
    ringtone?.load().then((record) => { clip = record; render(); refreshOldBarkTone(); });
    document.addEventListener('input', handleInput);
    document.addEventListener('click', handleClick);
    document.addEventListener('change', handleChange);
    overlay()?.addEventListener('click', handleAlarmClick);
    ['touchend', 'pointerup', 'click', 'keydown'].forEach((name) => document.addEventListener(name, unlockSound, true));
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    window.addEventListener('focus', onVisible);
    navigator.serviceWorker?.addEventListener('message', onServiceWorkerMessage);
  }

  function start(nextRole) {
    if (role === nextRole) { refresh(); return; }
    stop();
    role = nextRole;
    wire();
    refresh();
    pollTimer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);
  }

  function stop() {
    window.clearInterval(pollTimer);
    pollTimer = 0;
    hideAlarm();
    document.querySelectorAll('[data-attendance-mount]').forEach((mount) => { mount.hidden = true; mount.innerHTML = ''; });
    role = null;
    overview = null;
    draftTimes = {};
    draftBark = '';
  }

  /** Mở từ thông báo (?attendance=checkin): lấy trạng thái mới nhất và hiện báo thức nếu đang kêu. */
  async function openFromNotification(slot) {
    const data = await refresh();
    if (!data?.ringingSlot) {
      toast(data?.slots?.find((item) => item.slot === slot)?.display === 'done' ? 'Mốc này đã chấm công rồi nha 💗' : 'Hiện không có báo thức nào đang kêu.');
      mounts()[0]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  return { start, stop, refresh, openFromNotification, get overview() { return overview; }, get alarmActive() { return Boolean(alarm); } };
}

/** File lịch (.ics) dự phòng: nhắc ngay trong ứng dụng Lịch của điện thoại, kể cả khi app và mạng đều không dùng được. */
export function buildFallbackCalendar(now = new Date(), settings) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const events = ATTENDANCE_SLOT_IDS.filter((id) => slotTime(id, settings)).map((id) => {
    const slot = ATTENDANCE_SLOTS[id];
    const [hours, minutes] = slotTime(id, settings).split(':');
    const endMinutes = Math.min(23 * 60 + 59, Number(hours) * 60 + Number(minutes) + 5);
    const end = `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}${String(endMinutes % 60).padStart(2, '0')}`;
    // Nhắc ngay lúc bắt đầu, rồi lặp lại sau mỗi 2 phút trong 10 phút để khó bỏ lỡ.
    const alarms = [0, 2, 4, 6, 8, 10].map((after) => [
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${slot.label}`,
      `TRIGGER:${after === 0 ? '-PT0S' : `PT${after}M`}`, 'END:VALARM'
    ].join('\r\n'));
    return [
      'BEGIN:VEVENT',
      `UID:diem-danh-${id}@lich-cua-vy`,
      `DTSTAMP:${stamp}`,
      `DTSTART:20260101T${hours}${minutes}00`,
      `DTEND:20260101T${end}00`,
      'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA',
      `SUMMARY:${slot.emoji} ${slot.label}`,
      'DESCRIPTION:Mở app Lịch của Vy và bấm Đã chấm công.',
      ...alarms,
      'END:VEVENT'
    ].join('\r\n');
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lich Cua Vy//Diem Danh//VI', 'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Báo thức điểm danh', `X-WR-TIMEZONE:${TIME_ZONE}`, ...events, 'END:VCALENDAR'].join('\r\n');
}

function downloadFallbackCalendar(settings) {
  const blob = new Blob([buildFallbackCalendar(new Date(), settings)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'bao-thuc-diem-danh.ics';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
