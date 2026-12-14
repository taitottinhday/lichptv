// Máy ảnh có filter: chạm nút để chụp, giữ để quay video; lưu vào máy hoặc gửi ảnh cho người ấy.
// Khung xem lại cũng dùng cho ảnh chụp trong cuộc gọi.
import { createFilterEngine, FILTER_BY_ID } from './face-filters.js';
import { createFilterTray } from './filter-tray.js';
import { createSourceVideo, openCamera, openOtherCamera, playVideo, releaseSourceVideo } from './camera-source.js';
import { canRecord, MAX_RECORD_MS, startRecording } from './camera-record.js';

const TIMER_STEPS = [0, 3, 10];
const MIN_RECORD_MS = 700; // giữ nút ngắn hơn mức này thì coi như muốn chụp ảnh

function dataUrlToBlob(dataUrl) {
  const [header, data] = dataUrl.split(',');
  const type = /data:([^;]+)/.exec(header)?.[1] || 'image/jpeg';
  const bytes = atob(data);
  const buffer = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) buffer[i] = bytes.charCodeAt(i);
  return new Blob([buffer], { type });
}

// iPhone: bảng chia sẻ có "Lưu hình ảnh"/"Lưu video" (vào Ảnh); nơi khác thì tải file về.
export function savePhoto(dataUrl) {
  return saveFile(dataUrlToBlob(dataUrl), 'anh', 'jpg');
}

async function saveFile(blob, prefix, extension) {
  const file = new File([blob], `${prefix}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${extension}`, { type: blob.type });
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
      <video class="photo-review-image photo-review-video" playsinline loop controls hidden></video>
      <p class="photo-review-status" role="status" aria-live="polite"></p>
      <div class="photo-review-actions">
        <button type="button" class="studio-pill" data-review="close">↩ Chụp tiếp</button>
        <button type="button" class="studio-pill" data-review="save">⬇ Lưu vào máy</button>
        <button type="button" class="studio-pill is-primary" data-review="send">💌 Gửi</button>
      </div>
    </div>`);
  document.body.appendChild(root);
  const image = root.querySelector('img');
  const player = root.querySelector('video');
  const status = root.querySelector('.photo-review-status');
  const sendButton = root.querySelector('[data-review="send"]');
  const againButton = root.querySelector('[data-review="close"]');
  let current = null;
  let clip = null; // video vừa quay (Blob)
  let role = 'vy';

  function clearClip() {
    player.pause();
    if (player.src) URL.revokeObjectURL(player.src);
    player.removeAttribute('src');
    clip = null;
  }

  function hide() {
    clearClip();
    root.hidden = true;
  }

  function show(isVideo) {
    image.hidden = isVideo;
    player.hidden = !isVideo;
    sendButton.hidden = isVideo; // khung chat chỉ nhận ảnh
    againButton.textContent = isVideo ? '↩ Quay tiếp' : '↩ Chụp tiếp';
    root.setAttribute('aria-label', isVideo ? 'Xem lại video' : 'Xem lại ảnh');
    status.textContent = '';
    root.hidden = false;
  }

  root.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-review]')?.dataset.review;
    if (!action) return;
    if (action === 'close') { hide(); return; }
    if (action === 'save') {
      if (!clip && !current) return;
      const result = clip
        ? await saveFile(clip, 'video', clip.type.includes('webm') ? 'webm' : 'mp4')
        : await savePhoto(current);
      status.textContent = result === 'downloaded' ? 'Đã tải về máy 📥' : result === 'shared' ? 'Xong rồi nha 📸' : '';
      return;
    }
    if (!current) return;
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
      clearClip();
      current = dataUrl;
      role = ownerRole;
      image.src = dataUrl;
      sendButton.disabled = false;
      sendButton.textContent = role === 'admin' ? '💌 Gửi cho Vy' : '💌 Gửi cho anh';
      show(false);
    },
    openVideo(blob) {
      clearClip();
      current = null;
      clip = blob;
      player.src = URL.createObjectURL(blob);
      player.muted = false;
      show(true);
      // Trình duyệt có thể chặn tự phát có tiếng: phát tắt tiếng trước, người dùng bật lại trên thanh điều khiển.
      player.play().catch(() => { player.muted = true; player.play().catch(() => {}); });
    },
    close: hide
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
        <span class="studio-rec" role="timer" hidden></span>
        <button type="button" class="studio-pill" data-studio="timer">⏱ Tắt</button>
        <button type="button" class="studio-round" data-studio="switch" aria-label="Đổi camera trước/sau">⇄</button>
      </header>
      <footer class="studio-bottom">
        <div class="studio-tray"></div>
        <p class="studio-tip">Chạm nút giữa để chụp · Giữ để quay video</p>
        <button type="button" class="studio-sr" data-studio="shutter">Chụp ảnh</button>
      </footer>
    </div>`);
  document.body.appendChild(root);
  const canvas = root.querySelector('.studio-view');
  const status = root.querySelector('.studio-status');
  const countdown = root.querySelector('.studio-countdown');
  const flash = root.querySelector('.studio-flash');
  const stage = root.querySelector('.studio-stage');
  const shutter = root.querySelector('[data-studio="shutter"]');
  const timerButton = root.querySelector('[data-studio="timer"]');
  const recordClock = root.querySelector('.studio-rec');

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
  let cameraReady = false;
  let recording = null; // { recorder, startedAt, clock }
  let holding = false;
  let micStream = null;
  let micRequest = null;
  const selection = { filter: 'none', look: 'none', background: 'none' };

  const setStatus = (text) => { status.textContent = text; };
  const counting = () => Boolean(countdown.textContent);
  const setReady = (ready) => {
    cameraReady = ready;
    shutter.disabled = !ready;
    root.classList.toggle('is-ready', ready);
  };

  function refreshHint() {
    if (!engine) return;
    if (!engine.ready) return;
    const filter = FILTER_BY_ID.get(engine.filter);
    const needsFace = engine.filter !== 'none';
    setStatus(needsFace && !engine.faceCount ? 'Đưa khuôn mặt vào khung hình nha 🙂' : filter?.hint || statusHint);
  }

  const tray = createFilterTray(root.querySelector('.studio-tray'), {
    shutter: { tap: () => shoot(), holdStart: () => beginRecording(), holdEnd: () => endRecording() },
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

  function releaseMic() {
    micStream?.getTracks().forEach((track) => track.stop());
    micStream = null;
  }

  function releaseCamera() {
    holding = false;
    if (recording) finishRecording({ keep: false });
    releaseMic();
    engine?.stop();
    engine = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    releaseSourceVideo(video);
    video = null;
    setReady(false);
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
    setReady(true);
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
    if (!cameraReady || counting() || recording) return;
    let seconds = TIMER_STEPS[timerIndex];
    if (!seconds) { takePhoto(); return; }
    countdown.textContent = String(seconds);
    countdownTimer = window.setInterval(() => {
      seconds -= 1;
      countdown.textContent = seconds > 0 ? String(seconds) : '';
      if (seconds > 0) return;
      window.clearInterval(countdownTimer);
      takePhoto();
    }, 1000);
  }

  // Micro chỉ xin khi quay lần đầu, giữ lại cho các lần sau tới khi đóng máy ảnh.
  async function microphone() {
    if (micStream?.getAudioTracks()[0]?.readyState === 'live') return micStream;
    releaseMic();
    // Giữ nút nhiều lần khi máy còn đang hỏi quyền cũng chỉ xin micro một lần.
    micRequest ||= navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null).finally(() => { micRequest = null; });
    const next = await micRequest;
    if (next && root.hidden) next.getTracks().forEach((track) => track.stop());
    else micStream = next;
    return micStream;
  }

  async function beginRecording() {
    if (!cameraReady || counting() || recording || holding || switching) return;
    if (!canRecord()) { setStatus('Máy này chưa quay video được, chạm để chụp ảnh nha.'); return; }
    holding = true;
    const current = session;
    const asked = Date.now();
    await microphone();
    if (recording) return;
    if (!holding || current !== session || !engine) {
      // Lần đầu máy hỏi quyền micro nên ngón tay đã nhấc ra: nhắc giữ lại.
      if (current === session && Date.now() - asked > 600) setStatus('Xong rồi, giữ nút thêm lần nữa để quay nha 🎥');
      return;
    }
    let recorder;
    try {
      recorder = startRecording(canvas, { mirror: facingMode === 'user', audioTrack: micStream?.getAudioTracks()[0]?.clone() || null });
    } catch (error) {
      console.warn('Không quay được video:', error.message);
      holding = false;
      setStatus('Máy này chưa quay video được, chạm để chụp ảnh nha.');
      return;
    }
    const startedAt = Date.now();
    const tick = () => {
      const elapsed = Date.now() - startedAt;
      recordClock.textContent = `0:${String(Math.floor(elapsed / 1000)).padStart(2, '0')}`;
      if (elapsed >= MAX_RECORD_MS) { holding = false; finishRecording({ keep: true }); }
    };
    recording = { recorder, startedAt, clock: window.setInterval(tick, 200) };
    recordClock.hidden = false;
    root.style.setProperty('--record-ms', `${MAX_RECORD_MS}ms`);
    root.classList.add('is-recording');
    navigator.vibrate?.(18);
    tick();
  }

  function endRecording() {
    holding = false;
    if (recording) finishRecording({ keep: true });
  }

  async function finishRecording({ keep }) {
    const { recorder, startedAt, clock } = recording;
    recording = null;
    window.clearInterval(clock);
    const current = session;
    const tooShort = Date.now() - startedAt < MIN_RECORD_MS;
    if (keep && tooShort) takePhoto();
    const blob = await recorder.stop();
    recordClock.hidden = true;
    root.classList.remove('is-recording');
    if (!keep || tooShort || current !== session) return;
    if (!blob.size) { setStatus('Chưa quay được, thử giữ nút lại nha.'); return; }
    review.openVideo(blob);
  }

  async function switchCamera() {
    if (!engine || switching || recording) return;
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

  // Trên khung hình: chạm để bắn hiệu ứng, vuốt ngang để đổi filter (như Instagram).
  let swipe = null;
  stage.addEventListener('pointerdown', (event) => { swipe = { x: event.clientX, y: event.clientY, at: Date.now() }; });
  stage.addEventListener('pointercancel', () => { swipe = null; });
  stage.addEventListener('pointerup', (event) => {
    if (!swipe || !engine) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) tray.step(dx < 0 ? 1 : -1);
    else if (Math.hypot(dx, dy) < 12 && Date.now() - swipe.at < 500) engine.burst();
    swipe = null;
  });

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
    if (document.hidden) { endRecording(); releaseMic(); return; }
    if (root.hidden || !stream) return;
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
      tray.centre();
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
