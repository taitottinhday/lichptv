/**
 * Phần "khung" của trình phát: thanh phát dưới cùng (máy tính) / thanh nhỏ (điện thoại), khi nào hiện bảng
 * "Đang phát", màu nền theo ảnh bìa, giao diện sáng/tối, hẹn giờ tắt và chuyển loa.
 * Nút trên thanh chỉ bấm hộ nút thật trong trình phát, nên logic phát nhạc không bị chép hai nơi.
 */
import { formatClock } from './music-library.js';
import { icon } from './music-icons.js';

const THEME_KEY = 'lich-cua-vy-music-theme';
const PANEL_KEY = 'lich-cua-vy-music-panel';
const desktopQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(min-width: 900px)') : null;
const $ = (selector) => document.querySelector(selector);

export const isDesktop = () => Boolean(desktopQuery?.matches);

// ---- Màu chủ đạo của ảnh bìa --------------------------------------------------------------------------------
/** Từ mảng điểm ảnh RGBA ra một màu đủ đậm để chữ trắng đọc được. Ưu tiên điểm ảnh có màu hơn xám. */
export function dominantColor(data) {
  let red = 0;
  let green = 0;
  let blue = 0;
  let total = 0;
  for (let index = 0; index + 3 < data.length; index += 4) {
    const [r, g, b] = [data[index], data[index + 1], data[index + 2]];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const saturation = max ? (max - min) / max : 0;
    const weight = (saturation * saturation + 0.04) * (max < 30 || min > 235 ? 0.15 : 1);
    red += r * weight;
    green += g * weight;
    blue += b * weight;
    total += weight;
  }
  if (!total) return '';
  const [r, g, b] = [red / total / 255, green / total / 255, blue / total / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const delta = max - min;
  let hue = 0;
  if (delta) {
    if (max === r) hue = ((g - b) / delta + 6) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
  }
  const saturation = delta ? delta / (1 - Math.abs(2 * light - 1)) : 0;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  return `hsl(${Math.round(hue * 60)} ${Math.round(clamp(saturation, 0, 0.68) * 100)}% ${Math.round(clamp(light, 0.26, 0.4) * 100)}%)`;
}

const tints = new Map();
export function tintFor(url) {
  if (!url) return Promise.resolve('');
  if (!tints.has(url)) {
    tints.set(url, new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => {
        try {
          const canvas = Object.assign(document.createElement('canvas'), { width: 24, height: 24 });
          const context = canvas.getContext('2d', { willReadFrequently: true });
          context.drawImage(image, 0, 0, 24, 24);
          resolve(dominantColor(context.getImageData(0, 0, 24, 24).data));
        } catch { resolve(''); }
      };
      image.onerror = () => { tints.delete(url); resolve(''); };
      // Cỡ riêng cho việc lấy màu: ảnh hiển thị tải không kèm CORS, dùng chung địa chỉ sẽ bị chặn đọc điểm ảnh.
      image.src = url.replace(/\d+x\d+bb/, '80x80bb');
    }));
  }
  return tints.get(url);
}

// ---- Giao diện sáng / tối --------------------------------------------------------------------------------------
export function currentTheme() {
  try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}

export function applyTheme(theme = currentTheme()) {
  document.documentElement.dataset.spTheme = theme;
}

export function toggleTheme() {
  const next = currentTheme() === 'light' ? 'dark' : 'light';
  try { localStorage.setItem(THEME_KEY, next); } catch { /* Chỉ giữ trong lần này. */ }
  applyTheme(next);
  return next;
}

// ---- Bảng "Đang phát" trên máy tính: nhớ người nghe đã đóng hay chưa -----------------------------------------
export const panelPreferred = () => { try { return localStorage.getItem(PANEL_KEY) !== 'closed'; } catch { return true; } };
export const preferPanel = (open) => { try { localStorage.setItem(PANEL_KEY, open ? 'open' : 'closed'); } catch { /* Bỏ qua. */ } };

/**
 * Sắp lại khung theo trạng thái:
 * - điện thoại: đang mở trình phát thì ẩn thanh nhỏ; đóng thì hiện thanh nhỏ.
 * - máy tính: thanh dưới luôn hiện khi có bài; trình phát là bảng bên phải (hoặc trang lời khi phóng to).
 */
export function syncChrome({ loaded }) {
  const modal = $('#karaokeLyricsModal');
  const bar = $('#npMini');
  if (!modal || !bar) return;
  const open = !modal.hidden;
  const full = open && modal.classList.contains('is-fullscreen');
  bar.hidden = !loaded || (!isDesktop() && open);
  const classes = document.body.classList;
  classes.toggle('np-mini-on', !bar.hidden);
  classes.toggle('np-panel-on', isDesktop() && open && !full);
  classes.toggle('np-lyrics-on', full);
  classes.toggle('karaoke-modal-open', !isDesktop() && open);
  $('#barPanel')?.classList.toggle('is-on', isDesktop() && open && !full);
  $('#barLyrics')?.classList.toggle('is-on', full);
}

export const onLayoutChange = (handler) => desktopQuery?.addEventListener('change', handler);

// ---- Thanh phát --------------------------------------------------------------------------------------------------
function paintRange(input, ratio) {
  input?.style.setProperty('--np-progress', `${Math.min(100, Math.max(0, ratio * 100))}%`);
}

/** Chép thời gian, thanh tua và âm lượng sang thanh dưới và chân trang lời. */
export function renderBar() {
  const audio = $('#karaokeAudioElement');
  if (!audio) return;
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  const time = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  for (const [seekId, timeId, durationId] of [['#barSeek', '#barTime', '#barDuration'], ['#npLyricsSeek', '#npLyricsTime', '#npLyricsDuration']]) {
    const seek = $(seekId);
    if (!seek) continue;
    seek.disabled = !duration;
    seek.max = String(duration);
    if (seek.dataset.dragging !== 'true') seek.value = String(time);
    paintRange(seek, duration ? Number(seek.value) / duration : 0);
    $(timeId).textContent = formatClock(time);
    $(durationId).textContent = formatClock(duration);
  }
  const volume = $('#barVolume');
  if (volume) {
    const level = audio.muted ? 0 : audio.volume;
    volume.value = String(level);
    paintRange(volume, level);
    const name = level === 0 ? 'volumeOff' : level < 0.5 ? 'volumeLow' : 'volume';
    const mute = $('#barMute');
    if (mute && mute.dataset.shown !== name) { mute.innerHTML = icon(name); mute.dataset.shown = name; }
  }
}

export function bindBar({ audio, toast, onSeek }) {
  const click = (from, to) => $(from)?.addEventListener('click', () => $(to)?.click());
  click('#barShuffle', '#npShuffle');
  click('#barPrev', '#karaokePrevTrack');
  click('#barNext', '#karaokeNextTrack');
  click('#barRepeat', '#npRepeat');
  click('#barLike', '#npFavorite');
  click('#barQueue', '#npQueueButton');
  click('#barDevices', '#npDevices');
  for (const id of ['#barSeek', '#npLyricsSeek']) {
    const seek = $(id);
    seek?.addEventListener('input', () => {
      seek.dataset.dragging = 'true';
      if (Number.isFinite(audio.duration)) audio.currentTime = Number(seek.value);
      onSeek();
    });
    seek?.addEventListener('change', () => { delete seek.dataset.dragging; });
    seek?.addEventListener('pointerup', () => { delete seek.dataset.dragging; });
  }
  const setVolume = (value) => {
    audio.muted = false;
    audio.volume = Math.max(0, Math.min(1, value));
    const other = $('#karaokeAudioVolume');
    if (other) other.value = String(audio.volume);
    renderBar();
  };
  $('#barVolume')?.addEventListener('input', (event) => setVolume(Number(event.target.value)));
  $('#karaokeAudioVolume')?.addEventListener('input', renderBar);
  $('#barMute')?.addEventListener('click', () => { audio.muted = !audio.muted; renderBar(); });
  $('#npDevices')?.addEventListener('click', () => {
    // iPhone/Safari mở bảng AirPlay; Chrome mở bảng truyền tới loa/TV.
    if (typeof audio.webkitShowPlaybackTargetPicker === 'function') { audio.webkitShowPlaybackTargetPicker(); return; }
    const unsupported = () => toast('Máy này không chuyển loa từ web được. Em đổi loa trong cài đặt của máy nhé.');
    if (audio.remote?.prompt) audio.remote.prompt().catch(unsupported);
    else unsupported();
  });
  renderBar();
}

// ---- Hẹn giờ tắt nhạc ---------------------------------------------------------------------------------------------
export function createSleepTimer({ pause, toast }) {
  let timer = 0;
  let mode = 0; // số phút, 'end' = hết bài này, 0 = tắt
  function set(next) {
    window.clearTimeout(timer);
    mode = next;
    if (typeof next === 'number' && next > 0) {
      timer = window.setTimeout(() => { mode = 0; pause(); toast('Đã hết giờ hẹn, nhạc tạm dừng. Ngủ ngon nha 🌙'); }, next * 60_000);
    }
    toast(next === 'end' ? 'Sẽ tắt khi hết bài này.' : next ? `Nhạc sẽ tắt sau ${next} phút.` : 'Đã tắt hẹn giờ.');
  }
  return {
    set,
    get mode() { return mode; },
    /** Gọi khi một bài phát xong: true nghĩa là dừng tại đây. */
    consumeEnd() {
      if (mode !== 'end') return false;
      mode = 0;
      return true;
    }
  };
}
