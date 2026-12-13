// Máy ảnh có filter: chụp, lưu vào máy hoặc gửi thẳng cho người ấy. Khung xem lại cũng dùng cho ảnh chụp trong cuộc gọi.
import { createFilterEngine, FILTER_BY_ID } from './face-filters.js';
import { createFilterTray } from './filter-tray.js';
import { createSourceVideo, openCamera, openOtherCamera, playVideo, releaseSourceVideo } from './camera-source.js';

const TIMER_STEPS = [0, 3, 10];

function dataUrlToBlob(dataUrl) {
  const [header, data] = dataUrl.split(',');
  const type = /data:([^;]+)/.exec(header)?.[1] || 'image/jpeg';
  const bytes = atob(data);
  const buffer = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) buffer[i] = bytes.charCodeAt(i);
  return new Blob([buffer], { type });
}

// iPhone: bảng chia sẻ có "Lưu hình ảnh" (vào Ảnh); nơi khác thì tải file về.
export async function savePhoto(dataUrl) {
  const blob = dataUrlToBlob(dataUrl);
  const file = new File([blob], `anh-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jpg`, { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (error) {
      if (error.name === 'AbortError') return 'cancelled';
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  return 'downloaded';
}

function element(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

export function createPhotoReview({ sendPhoto }) {
  const root = element(`
    <div class="photo-review" role="dialog" aria-modal="true" aria-label="Xem lại ảnh" hidden>
      <img class="photo-review-image" alt="Ảnh vừa chụp" />
      <p class="photo-review-status" role="status" aria-live="polite"></p>
      <div class="photo-review-actions">
        <button type="button" class="studio-pill" data-review="close">↩ Chụp tiếp</button>
        <button type="button" class="studio-pill" data-review="save">⬇ Lưu vào máy</button>
        <button type="button" class="studio-pill is-primary" data-review="send">💌 Gửi</button>
      </div>
    </div>`);
  document.body.appendChild(root);
  const image = root.querySelector('img');
  const status = root.querySelector('.photo-review-status');
  const sendButton = root.querySelector('[data-review="send"]');
  let current = null;
  let role = 'vy';

  root.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-review]')?.dataset.review;
    if (!action) return;
    if (action === 'close') { root.hidden = true; return; }
    if (!current) return;
    if (action === 'save') {
      const result = await savePhoto(current);
      status.textContent = result === 'downloaded' ? 'Đã tải ảnh về máy 📥' : result === 'shared' ? 'Xong rồi nha 📸' : '';
      return;
    }
    sendButton.disabled = true;
    status.textContent = 'Đang gửi ảnh…';
    try {
      const result = await sendPhoto(role, current);
      status.textContent = result?.notified === 0
        ? 'Đã gửi vào khung chat. Máy người ấy chưa bật thông báo nên mở app mới thấy nha.'
        : 'Đã gửi cho người ấy 💗';
    } catch (error) {
      status.textContent = error.message || 'Chưa gửi được ảnh.';
      sendButton.disabled = false;
    }
  });

  return {
    open(dataUrl, ownerRole) {
      current = dataUrl;
      role = ownerRole;
      image.src = dataUrl;
      status.textContent = '';
      sendButton.disabled = false;
      sendButton.textContent = role === 'admin' ? '💌 Gửi cho Vy' : '💌 Gửi cho anh';
      root.hidden = false;
    },
    close() { root.hidden = true; }
  };
}

export function createCameraStudio({ review }) {
  const root = element(`
    <div class="studio" role="dialog" aria-modal="true" aria-label="Máy ảnh filter" hidden>
      <div class="studio-stage">
        <canvas class="studio-view"></canvas>
        <p class="studio-status" role="status" aria-live="polite"></p>
        <div class="studio-countdown" aria-hidden="true"></div>
        <div class="studio-flash" aria-hidden="true"></div>
      </div>
      <header class="studio-top">
        <button type="button" class="studio-round" data-studio="close" aria-label="Đóng máy ảnh">✕</button>
        <strong class="studio-title">Máy ảnh</strong>
        <button type="button" class="studio-pill" data-studio="timer">⏱ Tắt</button>
        <button type="button" class="studio-round" data-studio="switch" aria-label="Đổi camera trước/sau">⇄</button>
      </header>
      <footer class="studio-bottom">
        <div class="studio-tray"></div>
        <div class="studio-shutter-row">
          <button type="button" class="studio-shutter" data-studio="shutter" aria-label="Chụp ảnh" disabled><span></span></button>
        </div>
      </footer>
    </div>`);
  document.body.appendChild(root);
  const canvas = root.querySelector('.studio-view');
  const status = root.querySelector('.studio-status');
  const countdown = root.querySelector('.studio-countdown');
  const flash = root.querySelector('.studio-flash');
  const shutter = root.querySelector('[data-studio="shutter"]');
  const timerButton = root.querySelector('[data-studio="timer"]');

  let session = 0;
  let stream = null;
  let video = null;
  let engine = null;
  let facingMode = 'user';
  let role = 'vy';
  let timerIndex = 0;
  let countdownTimer = 0;
  let switching = false;
  let statusHint = '';
  const selection = { filter: 'none', look: 'none', background: 'none' };

  const setStatus = (text) => { status.textContent = text; };

  function refreshHint() {
    if (!engine) return;
    if (!engine.ready) return;
    const filter = FILTER_BY_ID.get(engine.filter);
    const needsFace = engine.filter !== 'none';
    setStatus(needsFace && !engine.faceCount ? 'Đưa khuôn mặt vào khung hình nha 🙂' : filter?.hint || statusHint);
  }

  const tray = createFilterTray(root.querySelector('.studio-tray'), {
    onSelect: async ({ type, id }) => {
      selection[type] = id;
      if (!engine) return;
      statusHint = '';
      try {
        if (type === 'look') engine.setLook(id);
        else {
          const loading = type === 'filter' ? engine.setFilter(id) : engine.setBackground(id);
          if (!engine.ready) setStatus('Đang tải bộ nhận diện khuôn mặt…');
          await loading;
        }
        refreshHint();
      } catch (error) {
        console.warn('Không tải được filter:', error.message);
        setStatus('Chưa tải được filter, kiểm tra mạng rồi chọn lại nha.');
      }
    }
  });
  tray.render();

  function releaseCamera() {
    engine?.stop();
    engine = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    releaseSourceVideo(video);
    video = null;
    shutter.disabled = true;
  }

  async function startCamera(current) {
    setStatus('Đang mở camera…');
    const nextStream = await openCamera({ facingMode });
    if (current !== session) { nextStream.getTracks().forEach((track) => track.stop()); return; }
    stream = nextStream;
    video = createSourceVideo(stream);
    await playVideo(video);
    if (current !== session) return;
    engine = createFilterEngine({ video, canvas, maxSide: 1280, onFaceCount: refreshHint });
    canvas.classList.toggle('is-mirrored', facingMode === 'user');
    engine.setLook(selection.look);
    engine.start();
    shutter.disabled = false;
    setStatus('');
    Promise.all([engine.setFilter(selection.filter), engine.setBackground(selection.background)])
      .then(refreshHint)
      .catch(() => setStatus('Chưa tải được filter, kiểm tra mạng rồi chọn lại nha.'));
  }

  function takePhoto() {
    if (!engine) return;
    flash.classList.remove('is-on');
    void flash.offsetWidth;
    flash.classList.add('is-on');
    engine.renderNow();
    review.open(engine.snapshot({ mirror: facingMode === 'user' }), role);
  }

  function shoot() {
    window.clearInterval(countdownTimer);
    let seconds = TIMER_STEPS[timerIndex];
    if (!seconds) { takePhoto(); return; }
    shutter.disabled = true;
    countdown.textContent = String(seconds);
    countdownTimer = window.setInterval(() => {
      seconds -= 1;
      countdown.textContent = seconds > 0 ? String(seconds) : '';
      if (seconds > 0) return;
      window.clearInterval(countdownTimer);
      shutter.disabled = false;
      takePhoto();
    }, 1000);
  }

  async function switchCamera() {
    if (!engine || switching) return;
    switching = true;
    const next = facingMode === 'user' ? 'environment' : 'user';
    const current = session;
    try {
      const replacement = await openOtherCamera(stream.getVideoTracks()[0], next);
      // Đã đóng máy ảnh trong lúc đang đổi: tắt luôn camera vừa mở, không để đèn camera sáng.
      if (current !== session) { replacement.getTracks().forEach((track) => track.stop()); return; }
      stream.getTracks().forEach((track) => track.stop());
      stream = replacement;
      video.srcObject = replacement;
      await playVideo(video);
      facingMode = next;
      canvas.classList.toggle('is-mirrored', facingMode === 'user');
    } catch (error) {
      console.warn('Không đổi được camera:', error.message);
      setStatus('Máy này không đổi được camera.');
    } finally {
      switching = false;
    }
  }

  function close() {
    session += 1;
    window.clearInterval(countdownTimer);
    countdown.textContent = '';
    releaseCamera();
    review.close();
    root.hidden = true;
    document.body.classList.remove('studio-open');
  }

  root.addEventListener('click', (event) => {
    const action = event.target.closest('[data-studio]')?.dataset.studio;
    if (action === 'close') close();
    else if (action === 'shutter') shoot();
    else if (action === 'switch') switchCamera();
    else if (action === 'timer') {
      timerIndex = (timerIndex + 1) % TIMER_STEPS.length;
      timerButton.textContent = TIMER_STEPS[timerIndex] ? `⏱ ${TIMER_STEPS[timerIndex]}s` : '⏱ Tắt';
    }
  });

  // iPhone tắt camera khi chuyển app: mở lại khi quay về.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || root.hidden || !stream) return;
    if (stream.getVideoTracks()[0]?.readyState !== 'ended') { video?.play().catch(() => {}); return; }
    releaseCamera();
    startCamera(session).catch(() => setStatus('Mở lại camera giúp mình nha.'));
  });

  return {
    async open(ownerRole) {
      role = ownerRole;
      if (!root.hidden) return;
      root.hidden = false;
      document.body.classList.add('studio-open');
      session += 1;
      const current = session;
      try {
        await startCamera(current);
      } catch (error) {
        console.warn('Không mở được máy ảnh:', error.message);
        if (current === session) setStatus('Chưa mở được camera. Hãy cho phép camera trong cài đặt rồi thử lại nha.');
      }
    },
    close,
    get isOpen() { return !root.hidden; }
  };
}
