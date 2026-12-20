/**
 * Dựng lại 2 giọng nhắc chấm công từ video quay màn hình (tách tiếng): public/alarms/checkin.* và checkout.*.
 *   node scripts/build-alarm-voices.mjs <video check in .mp4> <video check out .mp4>
 *
 * Mỗi giọng ra 2 file: .mp3 (phát trong app) và .caf (app Bark phát khi thông báo; iPhone chỉ nhận PCM, dưới 30 giây,
 * nên đoạn ngắn được lặp nguyên vẹn nhiều lượt cho gần đủ 29,5 giây). Cần ffmpeg trong PATH.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CAF_MAX_SECONDS, CAF_SAMPLE_RATE, cafFromSamples } from '../caf.js';

// Mốc cắt (giây) đo trên chính 2 video: chừa một nhịp trước tiếng đầu và một nhịp nghỉ sau câu cuối để các lượt lặp không dính nhau.
// `file` phải khớp ALARM_VOICES trong attendance-core.js; đổi nội dung thì đổi luôn tên (xem ghi chú ở đó).
const VOICES = {
  checkin: { file: 'checkin', start: 0.8, end: 5.7 },
  checkout: { file: 'checkout-v2', start: 1.42, end: 6.6 } // video check out có "À, Vy ơi!" của lần phát trước ở 1,4 giây đầu
};
const TARGET = { loudness: -12, peak: -1, range: 7 }; // chuông cũ khoảng -11 LUFS
const OUT = resolve(import.meta.dirname, '..', 'public', 'alarms');

function ffmpeg(args, { capture = false } = {}) {
  const run = spawnSync('ffmpeg', ['-v', capture ? 'info' : 'error', '-y', ...args], { encoding: capture ? 'utf8' : 'buffer', maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error(`ffmpeg lỗi: ${String(run.stderr).slice(-400)}`);
  return run;
}

/** Đo độ to lần 1 để lần 2 chỉnh tuyến tính (không bóp méo tiếng). */
function loudnormFilter(input, trim) {
  const { loudness, peak, range } = TARGET;
  const base = `loudnorm=I=${loudness}:TP=${peak}:LRA=${range}`;
  const probe = ffmpeg(['-ss', trim.start, '-to', trim.end, '-i', input, '-vn', '-ac', '1', '-af', `${base}:print_format=json`, '-f', 'null', '-'], { capture: true });
  const json = JSON.parse(probe.stderr.slice(probe.stderr.lastIndexOf('{'), probe.stderr.lastIndexOf('}') + 1));
  return `${base}:measured_I=${json.input_i}:measured_TP=${json.input_tp}:measured_LRA=${json.input_lra}:measured_thresh=${json.input_thresh}:offset=${json.target_offset}:linear=true`;
}

function build(input, trim, folder) {
  const name = trim.file;
  const length = trim.end - trim.start;
  // Vào nhỏ 25 ms (video quay bị cắt ngang đầu tiếng), ra nhỏ 80 ms.
  const edges = `afade=t=in:d=0.025,afade=t=out:st=${(length - 0.08).toFixed(3)}:d=0.08`;
  const chain = `${loudnormFilter(input, trim)},aresample=44100,${edges}`;
  const cut = ['-ss', String(trim.start), '-to', String(trim.end), '-i', input, '-vn', '-ac', '1'];
  ffmpeg([...cut, '-af', chain, '-c:a', 'libmp3lame', '-b:a', '128k', join(OUT, `${name}.mp3`)]);

  // .caf: cùng đoạn, 22,05 kHz một kênh, lặp nguyên vẹn các lượt cho gần đủ 29,5 giây.
  const raw = join(folder, `${name}.s16`);
  ffmpeg([...cut, '-af', `${chain},aresample=${CAF_SAMPLE_RATE}`, '-f', 's16le', '-acodec', 'pcm_s16le', raw]);
  const pcm = readFileSync(raw);
  const once = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const loops = Math.max(1, Math.floor(CAF_MAX_SECONDS / (once.length / CAF_SAMPLE_RATE)));
  const samples = new Float32Array(once.length * loops);
  for (let loop = 0; loop < loops; loop += 1) once.forEach((value, index) => { samples[loop * once.length + index] = value / 32768; });
  writeFileSync(join(OUT, `${name}.caf`), cafFromSamples(samples, CAF_SAMPLE_RATE));
  console.log(`${name}: một lượt ${(once.length / CAF_SAMPLE_RATE).toFixed(2)} giây, .caf lặp ${loops} lượt = ${(samples.length / CAF_SAMPLE_RATE).toFixed(1)} giây`);
}

const [checkin, checkout] = process.argv.slice(2).map((path) => path && resolve(path));
if (!checkin || !checkout) {
  console.error('Cách dùng: node scripts/build-alarm-voices.mjs <video check in> <video check out>');
  process.exit(1);
}
const folder = mkdtempSync(join(tmpdir(), 'alarm-voices-'));
try {
  build(checkin, VOICES.checkin, folder);
  build(checkout, VOICES.checkout, folder);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
