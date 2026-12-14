/**
 * Chuông qua app Bark trên iPhone (miễn phí, mã nguồn mở: github.com/Finb/Bark).
 * Web đã đóng chỉ được "ting" một tiếng; Bark thì reo lặp 30 giây (call=1), reo cả khi gạt im lặng
 * (level=critical) và phát được đoạn nhạc riêng (soundUrl, file .caf dưới 30 giây).
 */
import { ALARM_SYNTH_IDS, alarmVoicePath } from './attendance-core.js';

export const BARK_SERVER = 'https://api.day.app';
export const BARK_APP_URL = 'https://apps.apple.com/app/id1403753865';
export const BARK_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
export const BARK_DEFAULT_VOLUME = 7;
export const MAX_RINGTONE_BYTES = 6 * 1024 * 1024; // giới hạn của Bark cho soundUrl

/**
 * Lấy khóa thiết bị từ đường dẫn mẫu chép trong app Bark (https://api.day.app/KHÓA/nội-dung...)
 * hoặc từ chính khóa. Chuỗi rỗng là gỡ kết nối; null là không đọc được.
 */
export function parseBarkKey(input) {
  const text = String(input ?? '').trim();
  if (!text) return '';
  let candidate = text;
  if (/^https?:\/\//i.test(text)) {
    try {
      candidate = new URL(text).pathname.split('/').filter(Boolean)[0] || '';
    } catch {
      return null;
    }
  }
  return BARK_KEY_PATTERN.test(candidate) ? candidate : null;
}

export const clampBarkVolume = (value) => {
  const volume = Math.round(Number(value));
  return Number.isFinite(volume) ? Math.min(10, Math.max(1, volume)) : BARK_DEFAULT_VOLUME;
};

export const ringtonePath = (hash) => `/api/attendance/ringtone/${hash}.caf`;

/** Một file .caf hợp lệ bắt đầu bằng "caff", phiên bản 1, rồi tới khối "desc". */
export function looksLikeCaf(bytes) {
  if (!bytes || bytes.length < 68 || bytes.length > MAX_RINGTONE_BYTES) return false;
  const text = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  return text(0, 4) === 'caff' && bytes[4] === 0 && bytes[5] === 1 && text(8, 12) === 'desc';
}

/** Nội dung gửi Bark cho một lần nhắc, từ payload thông báo web của cùng lần nhắc đó. */
export function barkMessage({ key, payload, origin, settings = {} }) {
  const message = {
    device_key: key,
    title: payload.title,
    body: payload.body,
    level: 'critical',
    volume: String(clampBarkVolume(settings.barkVolume)),
    call: '1',
    sound: 'alarm',
    group: 'cham-cong',
    id: payload.tag,
    isArchive: '0',
    icon: `${origin}/app-icon.jpg?v=2`,
    // Bấm vào thông báo mở Safari (không phải app đã thêm vào màn hình chính, nơi đang đăng nhập),
    // nên dẫn tới trang bấm "Đã chấm công" bằng token riêng, không cần đăng nhập.
    url: payload.test
      ? `${origin}/api/attendance/tap?test=1&slot=${payload.slot}`
      : `${origin}/api/attendance/tap?t=${encodeURIComponent(payload.ackToken || '')}`
  };
  // Mỗi mốc một chuông: giọng đọc có sẵn file .caf; đoạn nhạc tự cắt là file đã tải lên; chuông tổng hợp
  // thì dùng tiếng báo thức của Bark.
  const choice = settings[`${payload.slot}Sound`];
  const voice = alarmVoicePath(payload.slot, choice, 'caf');
  const uploaded = !ALARM_SYNTH_IDS.includes(choice) && /^[a-f0-9]{64}$/.test(settings.barkSound || '') ? ringtonePath(settings.barkSound) : '';
  if (voice || uploaded) {
    message.soundUrl = `${origin}${voice || uploaded}`;
    // Bark 1.6.6 lỗi khi dùng call=1 cùng soundUrl: tên file tải về có dấu chấm nên phần reo lặp
    // không nhận ra, thay bằng tiếng "multiwayinvitation". File .caf của mình đã dài gần 30 giây
    // (trình duyệt lặp sẵn đoạn nhạc), nên bỏ call để iPhone phát đúng đoạn nhạc đã chọn.
    delete message.call;
  }
  return message;
}

/**
 * @param {object} options
 * @param {string} options.origin       địa chỉ công khai của app, để Bark tải nhạc chuông và mở trang bấm
 * @param {string} [options.server]     máy chủ Bark
 * @param {typeof fetch} [options.fetchImpl]
 */
export function createBarkSender({ origin, server = BARK_SERVER, fetchImpl = globalThis.fetch }) {
  async function post(body) {
    const response = await fetchImpl(`${server.replace(/\/+$/, '')}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(`Bark HTTP ${response.status}${data.message ? `: ${data.message}` : ''}`);
    }
    return true;
  }
  return {
    /** Reo một lần nhắc. Chưa nối Bark thì bỏ qua. */
    async ring(settings, payload) {
      if (!settings?.barkKey) return false;
      return post(barkMessage({ key: settings.barkKey, payload, origin, settings }));
    },
    /** Gỡ thông báo khi đã chấm công hoặc hẹn báo lại (cần bật "Làm mới ứng dụng trong nền" cho Bark). */
    async clear(settings, id) {
      if (!settings?.barkKey) return false;
      return post({ device_key: settings.barkKey, id, delete: '1' });
    }
  };
}
