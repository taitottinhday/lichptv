#!/usr/bin/env node
/**
 * Tạo bản "giọng ca sĩ dẫn" cho phòng karaoke: nhạc beat giữ nguyên độ to, cộng thêm giọng ca sĩ nhỏ để hát theo.
 *
 * Giọng ca sĩ = bản gốc − beat. Beat tách bằng demucs đôi khi bị giảm âm lượng để khỏi vỡ tiếng, nên trước khi trộn
 * phải đo hệ số giữa hai bản; nhờ vậy chuyển qua lại giữa beat và giọng dẫn thì nhạc không to nhỏ thất thường.
 *
 *   node scripts/build-guide-tracks.mjs [--limit=N] [--song-id=a,b] [--concurrency=3]
 *
 * Đọc .audio-cbr/<bài>.mp3 và .instrumentals/<bài>.mp3, ghi .guides/<bài>.mp3. Chỉ trộn khi hai file trên máy
 * đúng là bản đang nằm trên R2 (so md5 với manifest), để bản giọng dẫn không lệch với beat và lời đang phát.
 * Bài đã trộn thì bỏ qua, trừ khi file nguồn mới hơn.
 * Sau đó tải lên R2: node scripts/upload-audio-to-r2.mjs --guides --upload
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
/** Giọng ca sĩ còn lại bao nhiêu (1 = như bản gốc): đủ nghe để bắt giai điệu, không lấn giọng người hát. */
const VOCAL_LEVEL = 0.35;
const RATE = 8000;

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];
const limit = Number(option('limit')) || Infinity;
const concurrency = Number(option('concurrency')) || 3;
const selected = option('song-id')?.split(',').map((id) => id.trim()).filter(Boolean);

function ffmpeg(parameters) {
  return new Promise((done, fail) => {
    const child = spawn('ffmpeg', ['-v', 'error', ...parameters], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let errors = '';
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => { errors += chunk; });
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? done(Buffer.concat(chunks)) : fail(new Error(errors.trim() || `ffmpeg thoát mã ${code}`))));
  });
}

async function samples(path) {
  const raw = await ffmpeg(['-i', path, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']);
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
}

/** Hệ số "bản gốc ≈ hệ số × beat + giọng" và độ giống nhau của hai bản. */
function compare(original, beat) {
  const length = Math.min(original.length, beat.length);
  let cross = 0;
  let beatEnergy = 0;
  let originalEnergy = 0;
  for (let index = 0; index < length; index += 1) {
    cross += original[index] * beat[index];
    beatEnergy += beat[index] * beat[index];
    originalEnergy += original[index] * original[index];
  }
  return {
    scale: cross / beatEnergy,
    similarity: cross / Math.sqrt(beatEnergy * originalEnergy),
    seconds: Math.abs(original.length - beat.length) / RATE
  };
}

const modified = (path) => stat(path).then((info) => info.mtimeMs, () => 0);
const md5 = async (path) => createHash('md5').update(await readFile(path)).digest('hex');

async function build(songId) {
  const original = resolve(root, `.audio-cbr/${songId}.mp3`);
  const beat = resolve(root, `.instrumentals/${songId}.mp3`);
  const output = resolve(root, `.guides/${songId}.mp3`);
  const [originalAt, beatAt, outputAt] = await Promise.all([modified(original), modified(beat), modified(output)]);
  if (!originalAt || !beatAt) return 'thiếu file nguồn';
  const listedOriginal = audio.entries[songId]?.md5;
  if (await md5(beat) !== manifest.entries[songId]?.md5 || (listedOriginal && await md5(original) !== listedOriginal)) {
    await rm(output, { force: true }); // bản trộn cũ (nếu có) không còn đúng, đừng để bị tải lên
    return 'file trên máy khác bản trên R2';
  }
  if (outputAt > Math.max(originalAt, beatAt)) return 'có sẵn';
  const { scale, similarity, seconds } = compare(await samples(original), await samples(beat));
  // Hai file không phải cùng một bản thu thì trộn vào sẽ thành hai bài chồng nhau.
  if (!(similarity > 0.3) || !(scale > 0.5 && scale < 3) || seconds > 1) {
    return `không khớp (giống ${similarity.toFixed(2)}, hệ số ${scale.toFixed(2)}, lệch ${seconds.toFixed(1)}s)`;
  }
  const temporary = resolve(root, `.guides/${songId}.tmp.mp3`);
  const filter = `[0:a]aresample=44100,volume=${(VOCAL_LEVEL / scale).toFixed(5)}[voice];`
    + `[1:a]aresample=44100,volume=${(1 - VOCAL_LEVEL).toFixed(5)}[music];`
    + '[voice][music]amix=inputs=2:duration=longest:normalize=0';
  try {
    await ffmpeg(['-y', '-i', original, '-i', beat, '-filter_complex', filter, '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '128k', '-map_metadata', '-1', temporary]);
    await rename(temporary, output);
  } finally {
    await rm(temporary, { force: true });
  }
  return 'đã tạo';
}

const manifest = JSON.parse(await readFile(resolve(root, 'public/instrumental-manifest.json'), 'utf8'));
const audio = JSON.parse(await readFile(resolve(root, 'public/audio-manifest.json'), 'utf8'));
const songIds = (selected || Object.keys(manifest.entries)).filter((songId) => /^[a-z0-9-]+$/.test(songId)).slice(0, limit);
await mkdir(resolve(root, '.guides'), { recursive: true });

const tally = new Map();
let next = 0;
let finished = 0;
await Promise.all(Array.from({ length: Math.min(concurrency, songIds.length) }, async () => {
  while (next < songIds.length) {
    const songId = songIds[next++];
    let result;
    try {
      result = await build(songId);
    } catch (error) {
      result = `lỗi: ${error.message.slice(0, 160)}`;
    }
    finished += 1;
    const kind = result.startsWith('không khớp') ? 'không khớp' : result.startsWith('lỗi') ? 'lỗi' : result;
    // Bài chưa có trong manifest beat (chọn bằng --song-id) sẽ rơi vào "khác bản trên R2".
    tally.set(kind, (tally.get(kind) || 0) + 1);
    if (result !== 'đã tạo' && result !== 'có sẵn') console.log(`${songId}: ${result}`);
    if (finished % 25 === 0) console.log(`${finished}/${songIds.length}`);
  }
}));
console.log([...tally].map(([kind, count]) => `${kind}: ${count}`).join(' · '));
