// Quay video từ khung filter: vẽ lại lên một canvas riêng (lật gương nếu là camera trước) rồi ghi lại.
export const MAX_RECORD_MS = 30000;

const TYPES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

export const pickVideoType = (supports) => TYPES.find((type) => supports(type)) || '';

export const canRecord = () => typeof window !== 'undefined' && typeof window.MediaRecorder === 'function'
  && typeof HTMLCanvasElement.prototype.captureStream === 'function';

// `audioTrack` là bản sao riêng cho lần quay này (quay xong sẽ tắt), bản gốc của micro vẫn do nơi gọi giữ.
export function startRecording(source, { mirror = false, audioTrack = null } = {}) {
  const canvas = document.createElement('canvas');
  // Bộ mã hóa video cần kích thước chẵn.
  canvas.width = source.width - (source.width % 2);
  canvas.height = source.height - (source.height % 2);
  canvas.className = 'camera-source-video'; // phải nằm trong trang thì iPhone mới ghi được hình
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  const context = canvas.getContext('2d', { alpha: false });
  let frame = 0;
  const draw = () => {
    context.save();
    if (mirror) { context.translate(canvas.width, 0); context.scale(-1, 1); }
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    context.restore();
    frame = window.requestAnimationFrame(draw);
  };
  draw();

  const stream = canvas.captureStream(30);
  if (audioTrack) stream.addTrack(audioTrack);
  const type = pickVideoType((value) => window.MediaRecorder.isTypeSupported?.(value));
  const chunks = [];
  let recorder;
  const release = () => {
    window.cancelAnimationFrame(frame);
    stream.getTracks().forEach((track) => track.stop());
    canvas.remove();
  };
  try {
    recorder = new window.MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 5000000 });
    recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
    recorder.start(500);
  } catch (error) {
    release();
    throw error;
  }
  return {
    stop: () => new Promise((resolve) => {
      const done = () => { release(); resolve(new Blob(chunks, { type: (recorder.mimeType || type || 'video/mp4').split(';')[0] })); };
      if (recorder.state === 'inactive') { done(); return; }
      recorder.onstop = done;
      recorder.stop();
    })
  };
}
