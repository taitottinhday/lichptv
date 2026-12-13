/**
 * Đổi đoạn nhạc chuông (MP3) thành file .caf để app Bark phát làm tiếng thông báo.
 * iPhone chỉ nhận âm thanh thông báo dạng PCM trong .caf/.wav/.aiff, dưới 30 giây.
 */
export const CAF_SAMPLE_RATE = 22050;
export const CAF_MAX_SECONDS = 29.5;

/** Đóng gói mẫu âm thanh (-1..1, một kênh) thành .caf PCM 16-bit little-endian. */
export function cafFromSamples(samples, sampleRate = CAF_SAMPLE_RATE) {
  const dataBytes = samples.length * 2;
  const bytes = new Uint8Array(68 + dataBytes);
  const view = new DataView(bytes.buffer);
  let at = 0;
  const tag = (text) => { for (const char of text) bytes[at++] = char.charCodeAt(0); };
  const u32 = (value) => { view.setUint32(at, value); at += 4; };
  const i64 = (value) => { view.setBigInt64(at, BigInt(value)); at += 8; };
  tag('caff'); view.setUint16(at, 1); view.setUint16(at + 2, 0); at += 4;
  tag('desc'); i64(32);
  view.setFloat64(at, sampleRate); at += 8;
  tag('lpcm');
  u32(2); // kCAFLinearPCMFormatFlagIsLittleEndian
  u32(2); // byte mỗi gói
  u32(1); // khung mỗi gói
  u32(1); // một kênh
  u32(16); // bit mỗi mẫu
  tag('data'); i64(dataBytes + 4);
  u32(0); // edit count
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  // Đẩy to hết mức không vỡ tiếng: chuông báo thức cần nghe rõ.
  const gain = peak > 0.01 ? 0.97 / peak : 1;
  for (const sample of samples) {
    view.setInt16(at, Math.round(Math.max(-1, Math.min(1, sample * gain)) * 0x7fff), true);
    at += 2;
  }
  return bytes;
}

/** Thời điểm bắt đầu từng lượt phát để lặp đoạn nhạc dài `clip` giây cho gần đủ `total` giây. */
export function loopStarts(clip, total = CAF_MAX_SECONDS) {
  if (!(clip > 0)) return [];
  const starts = [];
  for (let at = 0; at < total - 1; at += clip) starts.push(Math.round(at * 1000) / 1000);
  return starts;
}

/**
 * Giải mã đoạn nhạc đã cắt, trộn về một kênh 22 kHz, rồi đóng thành .caf.
 * Đoạn ngắn hơn 30 giây được lặp lại cho đủ, như chuông báo thức; mỗi lượt vào nhỏ ra nhỏ cho êm.
 */
export async function clipToCaf(blob) {
  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Context || !Offline) throw new Error('Máy này không đổi được nhạc chuông.');
  const context = new Context();
  let decoded;
  try {
    decoded = await new Promise((resolve, reject) => {
      blob.arrayBuffer().then((buffer) => {
        const result = context.decodeAudioData(buffer, resolve, reject);
        result?.then?.(resolve, reject);
      }, reject);
    });
  } finally {
    context.close?.().catch?.(() => {});
  }
  const clip = Math.min(decoded.duration, CAF_MAX_SECONDS);
  const seconds = decoded.duration >= CAF_MAX_SECONDS - 4 ? clip : CAF_MAX_SECONDS;
  const offline = new Offline(1, Math.ceil(seconds * CAF_SAMPLE_RATE), CAF_SAMPLE_RATE);
  for (const start of loopStarts(clip, seconds)) {
    const length = Math.min(clip, seconds - start);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    const fade = offline.createGain();
    fade.gain.setValueAtTime(0, start);
    fade.gain.linearRampToValueAtTime(1, start + Math.min(0.12, length / 4));
    fade.gain.setValueAtTime(1, start + Math.max(0, length - 0.5));
    fade.gain.linearRampToValueAtTime(0, start + length);
    source.connect(fade);
    fade.connect(offline.destination);
    source.start(start, 0, length);
  }
  const rendered = await offline.startRendering();
  return cafFromSamples(rendered.getChannelData(0), CAF_SAMPLE_RATE);
}
