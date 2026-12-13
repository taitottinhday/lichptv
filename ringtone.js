/**
 * Nhạc chuông chấm công cắt từ bài hát: chọn đoạn trên dạng sóng, lưu trên máy để báo thức trong app phát,
 * và xuất file MP3 dưới 30 giây để đặt làm nhạc chuông iPhone (ứng dụng Đồng hồ mới reo liên tục được).
 *
 * Cắt thẳng theo khung MP3 nên không phải nén lại, không cần thư viện.
 */

export const RINGTONE_LENGTHS = [15, 20, 29]; // iPhone chỉ nhận nhạc chuông dưới 30 giây.
const DB_NAME = 'lich-cua-vy-ringtone-v1';
const STORE = 'tone';

// ---- Cắt MP3 ------------------------------------------------------------------------------------------
const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** Đọc đầu khung MPEG Layer III tại `offset`; không phải khung hợp lệ thì trả null. */
export function mp3Frame(bytes, offset) {
  if (offset + 4 > bytes.length || bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) return null;
  const version = (bytes[offset + 1] >> 3) & 3;
  const layer = (bytes[offset + 1] >> 1) & 3;
  const bitrateIndex = bytes[offset + 2] >> 4;
  const rateIndex = (bytes[offset + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const bitrate = (version === 3 ? BITRATES_V1 : BITRATES_V2)[bitrateIndex] * 1000;
  const sampleRate = SAMPLE_RATES[version][rateIndex];
  const samples = version === 3 ? 1152 : 576;
  const size = Math.floor((samples / 8) * bitrate / sampleRate) + ((bytes[offset + 2] >> 1) & 1);
  return { size, seconds: samples / sampleRate };
}

function firstFrameOffset(bytes) {
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return 10 + ((bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9]);
  }
  return 0;
}

/** Khung đầu của file VBR chỉ chứa mục lục (tổng thời lượng bài): chép theo sẽ làm đoạn cắt báo sai độ dài. */
function isInfoFrame(bytes, offset, size) {
  const head = String.fromCharCode(...bytes.subarray(offset + 4, offset + Math.min(size, 48)));
  return head.includes('Xing') || head.includes('Info') || head.includes('VBRI');
}

/** Lấy các khung trong [start, start + length). Trả về { bytes, start, duration }. */
export function sliceMp3(input, start, length) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const parts = [];
  let offset = firstFrameOffset(bytes);
  let time = 0;
  let from = null;
  let duration = 0;
  let total = 0;
  let first = true;
  while (offset + 4 <= bytes.length && duration < length) {
    const frame = mp3Frame(bytes, offset);
    const next = frame ? offset + frame.size : 0;
    // Chỉ nhận khung khi ngay sau nó lại là một khung (hoặc hết file), tránh bắt nhầm byte 0xFF trong dữ liệu.
    if (!frame || (next + 4 <= bytes.length && !mp3Frame(bytes, next) && bytes[next] !== 0x54)) { offset += 1; continue; }
    if (first) {
      first = false;
      if (isInfoFrame(bytes, offset, frame.size)) { offset = next; continue; }
    }
    if (time + frame.seconds / 2 >= start && next <= bytes.length) {
      if (from === null) from = time;
      const part = bytes.subarray(offset, next);
      parts.push(part);
      total += part.length;
      duration += frame.seconds;
    }
    time += frame.seconds;
    offset = next;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return { bytes: out, start: from ?? 0, duration };
}

/** Đỉnh biên độ theo từng ô thời gian, chuẩn hóa về 0 → 1 để vẽ dạng sóng. */
export function peaksOf(samples, count) {
  const peaks = new Array(Math.max(0, count)).fill(0);
  const size = samples.length / peaks.length;
  let loudest = 0;
  for (let index = 0; index < peaks.length; index += 1) {
    const end = Math.min(samples.length, Math.floor((index + 1) * size));
    let sum = 0;
    let seen = 0;
    for (let at = Math.floor(index * size); at < end; at += 8) { sum += samples[at] * samples[at]; seen += 1; }
    peaks[index] = seen ? Math.sqrt(sum / seen) : 0;
    loudest = Math.max(loudest, peaks[index]);
  }
  return peaks.map((value) => (loudest ? value / loudest : 0));
}

// ---- Lưu trên máy --------------------------------------------------------------------------------------
function withStore(mode, run) {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('Máy không hỗ trợ lưu nhạc chuông.')); return; }
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => { db.close(); resolve(request.result ?? null); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

export const loadRingtone = () => withStore('readonly', (store) => store.get('current')).catch(() => null);
export const saveRingtone = (record) => withStore('readwrite', (store) => store.put(record, 'current'));

/** Đưa file cho bảng chia sẻ của iPhone ("Lưu vào Tệp" → "Dùng làm nhạc chuông"); máy khác thì tải về. */
export async function shareRingtone(record) {
  const name = `${record.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'nhac-chuong'} (chuông).mp3`;
  const file = new File([record.blob], name, { type: 'audio/mpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; } catch (error) {
      if (error.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}

// ---- Màn hình chọn đoạn ---------------------------------------------------------------------------------
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const fold = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();

/**
 * @param {object} options
 * @param {Array<{ songId: string, title: string, artist?: string, saved?: boolean, cover?: string }>} options.songs
 * @param {(songId: string) => Promise<Blob>} options.loadSong
 * @param {(record: object) => void} options.onSaved
 * @param {(message: string) => void} options.toast
 */
export function openRingtonePicker({ songs, loadSong, onSaved, toast }) {
  const sheet = document.createElement('div');
  sheet.className = 'rt-backdrop';
  sheet.innerHTML = `<section class="rt-sheet" role="dialog" aria-modal="true" aria-label="Chọn nhạc chuông">
    <header class="rt-head"><button type="button" data-rt="close">Hủy</button><strong>🎀 Nhạc chuông của em</strong><span></span></header>
    <div class="rt-body"></div></section>`;
  document.body.appendChild(sheet);
  document.body.classList.add('rt-open');
  const body = sheet.querySelector('.rt-body');
  const audio = new Audio();
  audio.setAttribute('data-music', '');
  let url = '';
  let blob = null;
  let song = null;
  let duration = 0;
  let peaks = [];
  let length = 20;
  let start = 0;
  let frame = 0;
  let token = 0;

  const stopPreview = () => {
    audio.pause();
    cancelAnimationFrame(frame);
    const play = body.querySelector('[data-rt="play"]');
    if (play) play.textContent = '▶ Nghe thử';
    body.querySelector('.rt-window i')?.style.setProperty('width', '0%');
  };

  const close = () => {
    token += 1;
    stopPreview();
    if (url) URL.revokeObjectURL(url);
    sheet.remove();
    document.body.classList.remove('rt-open');
  };

  function showList() {
    stopPreview();
    token += 1;
    body.innerHTML = `<input class="rt-search" type="search" placeholder="Tìm bài hát…" aria-label="Tìm bài hát">
      <div class="rt-list"></div>`;
    const list = body.querySelector('.rt-list');
    const draw = (query = '') => {
      const wanted = fold(query);
      const found = songs.filter((item) => !wanted || fold(`${item.title} ${item.artist || ''}`).includes(wanted)).slice(0, 60);
      list.innerHTML = found.map((item) => `<button type="button" class="rt-song" data-song="${escapeHtml(item.songId)}">
        <span class="rt-art"${item.cover ? ` style="background-image:url('${escapeHtml(item.cover)}')"` : ''}>${item.cover ? '' : '♫'}</span>
        <span><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.artist || '')}${item.saved ? ' · ✓ đã tải' : ''}</small></span>
      </button>`).join('') || '<p class="rt-note">Không thấy bài nào khớp.</p>';
    };
    body.querySelector('.rt-search').addEventListener('input', (event) => draw(event.target.value));
    draw();
  }

  async function showSong(songId) {
    song = songs.find((item) => item.songId === songId);
    if (!song) return;
    const mine = ++token;
    body.innerHTML = `<p class="rt-note rt-loading">Đang mở “${escapeHtml(song.title)}”… 🎧</p>`;
    try {
      const loaded = await loadSong(songId);
      const Context = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const decoded = await new Context(1, 1, 22050).decodeAudioData(await loaded.arrayBuffer());
      if (mine !== token) return;
      blob = loaded;
      duration = decoded.duration;
      peaks = peaksOf(decoded.getChannelData(0), Math.ceil(duration * 4));
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      audio.src = url;
      start = Math.min(Math.max(0, duration * 0.3), Math.max(0, duration - length)); // thường rơi gần điệp khúc
      showWave();
    } catch (error) {
      if (mine !== token) return;
      toast(error.message || 'Chưa mở được bài này.');
      showList();
    }
  }

  function showWave() {
    stopPreview();
    body.innerHTML = `
      <div class="rt-now">
        <span class="rt-art rt-art-big"${song.cover ? ` style="background-image:url('${escapeHtml(song.cover)}')"` : ''}>${song.cover ? '' : '♫'}</span>
        <strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(song.artist || '')}</small>
      </div>
      <div class="rt-lengths" role="group" aria-label="Độ dài đoạn chuông">
        ${RINGTONE_LENGTHS.map((value) => `<button type="button" data-rt-length="${value}" class="${value === length ? 'is-on' : ''}">${value} giây</button>`).join('')}
      </div>
      <div class="rt-wave"><div class="rt-scroll"><div class="rt-bars"></div></div><div class="rt-window" aria-hidden="true"><i></i></div></div>
      <p class="rt-range" aria-live="polite"></p>
      <p class="rt-note">Vuốt dạng sóng để đưa đoạn em thích vào khung hồng.</p>
      <div class="rt-actions">
        <button type="button" class="rt-secondary" data-rt="list">Đổi bài</button>
        <button type="button" class="rt-secondary" data-rt="play">▶ Nghe thử</button>
        <button type="button" class="rt-primary" data-rt="save">Dùng đoạn này 💗</button>
      </div>`;
    const scroll = body.querySelector('.rt-scroll');
    const bars = body.querySelector('.rt-bars');
    const width = scroll.clientWidth || 320;
    const windowWidth = Math.round(width * 0.62);
    const perSecond = windowWidth / Math.min(length, duration);
    const count = Math.max(1, Math.round((duration * perSecond) / 6));
    body.querySelector('.rt-window').style.width = `${windowWidth}px`;
    bars.style.padding = `0 ${(width - windowWidth) / 2}px`;
    bars.innerHTML = Array.from({ length: count }, (_, index) => {
      const from = Math.floor((index / count) * peaks.length);
      const to = Math.max(from + 1, Math.floor(((index + 1) / count) * peaks.length));
      const level = Math.max(...peaks.slice(from, to));
      return `<b style="height:${Math.round(8 + level * 52)}px"></b>`;
    }).join('');
    const range = body.querySelector('.rt-range');
    const label = () => { range.textContent = `${clock(start)} – ${clock(Math.min(duration, start + length))}`; };
    let settle = 0;
    let ready = false;
    scroll.scrollLeft = start * perSecond;
    label();
    requestAnimationFrame(() => { ready = true; });
    scroll.addEventListener('scroll', () => {
      if (!ready) return;
      start = Math.max(0, Math.min(Math.max(0, duration - length), scroll.scrollLeft / perSecond));
      label();
      window.clearTimeout(settle);
      settle = window.setTimeout(() => { if (!audio.paused) audio.currentTime = start; }, 180);
    }, { passive: true });
  }

  function togglePreview() {
    if (!audio.paused) { stopPreview(); return; }
    audio.currentTime = start;
    audio.play().then(() => {
      const button = body.querySelector('[data-rt="play"]');
      if (button) button.textContent = '❚❚ Dừng';
      const tick = () => {
        if (audio.paused) return;
        if (audio.currentTime >= start + length || audio.currentTime < start - 0.5) audio.currentTime = start;
        const progress = Math.max(0, Math.min(1, (audio.currentTime - start) / length));
        body.querySelector('.rt-window i')?.style.setProperty('width', `${progress * 100}%`);
        frame = requestAnimationFrame(tick);
      };
      tick();
    }).catch(() => toast('Chạm “Nghe thử” lần nữa nhé.'));
  }

  async function save() {
    stopPreview();
    const clip = sliceMp3(await blob.arrayBuffer(), start, length);
    if (!clip.bytes.length) { toast('Bài này không cắt được, em chọn bài khác nhé.'); return; }
    const record = {
      songId: song.songId, title: song.title, artist: song.artist || '', start: clip.start, length: clip.duration,
      blob: new Blob([clip.bytes], { type: 'audio/mpeg' }), savedAt: new Date().toISOString()
    };
    try {
      await saveRingtone(record);
    } catch {
      toast('Máy chưa lưu được nhạc chuông.');
      return;
    }
    close();
    onSaved(record);
  }

  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) { close(); return; }
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.song) { showSong(target.dataset.song); return; }
    if (target.dataset.rtLength) {
      length = Number(target.dataset.rtLength);
      start = Math.min(start, Math.max(0, duration - length));
      showWave();
      return;
    }
    if (target.dataset.rt === 'close') close();
    else if (target.dataset.rt === 'list') showList();
    else if (target.dataset.rt === 'play') togglePreview();
    else if (target.dataset.rt === 'save') save();
  });

  showList();
  return { close };
}
