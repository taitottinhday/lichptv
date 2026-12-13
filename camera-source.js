// Mở camera, đổi camera trước/sau và kiểm tra canvas có phát được video thật hay không
// (một số bản Safari trên iPhone trả về hình đen).

const VIDEO_SIZE = { width: { ideal: 1280 }, height: { ideal: 720 } };

export function openCamera({ facingMode = 'user', audio = false } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) return Promise.reject(new Error('Trình duyệt này chưa mở được camera.'));
  return navigator.mediaDevices.getUserMedia({ video: { facingMode, ...VIDEO_SIZE }, audio });
}

// Video nguồn phải nằm trong trang (dù ẩn đi) thì iPhone mới chịu giải mã khung hình.
export function createSourceVideo(stream) {
  const video = document.createElement('video');
  video.muted = true;
  video.autoplay = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.className = 'camera-source-video';
  video.setAttribute('aria-hidden', 'true');
  document.body.appendChild(video);
  video.srcObject = stream;
  return video;
}

export async function playVideo(video, timeoutMs = 6000) {
  await video.play().catch(() => {});
  const deadline = Date.now() + timeoutMs;
  while (!(video.videoWidth && video.readyState >= 2)) {
    if (Date.now() > deadline) throw new Error('Camera chưa trả về hình ảnh.');
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

export function releaseSourceVideo(video) {
  if (!video) return;
  video.pause();
  video.srcObject = null;
  video.remove();
}

// Đổi camera: luôn mở luồng mới (applyConstraints trên Safari hay trả khung trống).
export async function openOtherCamera(currentTrack, facingMode) {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facingMode }, ...VIDEO_SIZE }, audio: false });
  } catch (error) {
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const currentId = currentTrack?.getSettings?.().deviceId;
    const pattern = facingMode === 'environment' ? /back|rear|environment|world|sau/i : /front|user|facetime|trước/i;
    const camera = devices.find((device) => device.kind === 'videoinput' && device.deviceId !== currentId && pattern.test(device.label || ''));
    if (!camera) throw error;
    return navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: camera.deviceId }, ...VIDEO_SIZE }, audio: false });
  }
}

function brightness(source) {
  const probe = document.createElement('canvas');
  probe.width = 24;
  probe.height = 24;
  const context = probe.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, 24, 24);
  const data = context.getImageData(0, 0, 24, 24).data;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) total += data[i] + data[i + 1] + data[i + 2];
  return total / (data.length / 4) / 3;
}

// Trả về luồng video của canvas nếu thiết bị phát được, ngược lại null. Canvas phải đang được vẽ liên tục.
export async function captureCanvasStream(canvas, fps = 30) {
  if (typeof canvas.captureStream !== 'function') return null;
  let stream = null;
  let probe = null;
  try {
    stream = canvas.captureStream(fps);
    probe = createSourceVideo(stream);
    await playVideo(probe, 3500);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const expected = brightness(canvas);
    const received = brightness(probe);
    if (expected > 14 && received < expected * 0.35) throw new Error('Canvas trả về hình đen.');
    return stream;
  } catch (error) {
    console.warn('Thiết bị không gửi được video có filter:', error.message);
    stream?.getTracks().forEach((track) => track.stop());
    return null;
  } finally {
    releaseSourceVideo(probe);
  }
}
