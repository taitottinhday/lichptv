#!/usr/bin/env node
/**
 * Chuyển nhạc trên R2 từ MP3 VBR sang MP3 CBR để lời chạy đúng trên iPhone.
 *
 * iPhone/Safari (AVFoundation) tua không chính xác trong file MP3 VBR: sau khi tua, bấm vào một câu lời
 * hay khi mạng chập chờn phải tải lại giữa bài, `currentTime` lệch vài giây so với tiếng đang phát,
 * nên lời sáng sai đoạn. File CBR thì vị trí byte tỉ lệ thuận với thời gian nên tua đúng.
 * Đổi định dạng không đổi mốc thời gian, nên lời đã canh (public/lyrics-sync) vẫn dùng được:
 * script tự kiểm tra thời lượng và độ lệch tiếng giữa bản cũ và bản mới trước khi tải lên.
 *
 *   node scripts/reencode-audio-cbr.mjs [--limit=N] [--song-id=a,b] [--concurrency=2]
 *   node scripts/reencode-audio-cbr.mjs --apply      ghi đường dẫn bản mới vào public/audio-manifest.json
 *
 * Bản mới lưu thành audio/<songId>.cbr.mp3, KHÔNG ghi đè bản cũ (đổi lại chỉ cần trả manifest).
 * Tiến độ lưu ở .audio-cbr/progress.json, chạy lại thì làm tiếp phần còn thiếu.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
for (const line of (await readFile(resolve(root, '.env'), 'utf8').catch(() => '')).split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
}
const { r2Configured, signR2Url } = await import('../r2-storage.mjs');
if (!r2Configured) throw new Error('Thiếu khóa R2 trong .env.');

const BITRATE = '160k';
const workDir = resolve(root, '.audio-cbr');
const progressPath = resolve(workDir, 'progress.json');
const manifestPath = resolve(root, 'public/audio-manifest.json');
const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
await mkdir(resolve(workDir, 'src'), { recursive: true });
const progress = JSON.parse(await readFile(progressPath, 'utf8').catch(() => '{}'));
const cbrKey = (songId) => `audio/${songId}.cbr.mp3`;

async function saveProgress() {
  await writeFile(`${progressPath}.tmp`, JSON.stringify(progress, null, 1));
  await rename(`${progressPath}.tmp`, progressPath);
}

if (args.includes('--apply')) {
  let changed = 0;
  for (const [songId, done] of Object.entries(progress)) {
    const entry = manifest.entries[songId];
    if (!entry || done.objectKey !== cbrKey(songId)) continue;
    Object.assign(entry, { objectKey: done.objectKey, encoding: `cbr-${BITRATE}`, bytes: done.bytes, md5: done.md5 });
    changed += 1;
  }
  await writeFile(`${manifestPath}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(`${manifestPath}.tmp`, manifestPath);
  console.log(`Đã trỏ ${changed} bài sang bản CBR trong public/audio-manifest.json`);
  process.exit(0);
}

const run = (command, commandArgs, { binary = false } = {}) => new Promise((resolveRun, reject) => {
  const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  const chunks = [];
  let errors = '';
  child.stdout.on('data', (chunk) => chunks.push(chunk));
  child.stderr.on('data', (chunk) => { errors += chunk; });
  child.on('error', reject);
  child.on('close', (code) => {
    if (code !== 0) return reject(new Error(`${command} lỗi ${code}: ${errors.slice(-300)}`));
    const output = Buffer.concat(chunks);
    return resolveRun(binary ? output : output.toString('utf8'));
  });
});

const durationOf = async (path) => Number(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]));

/** 20 giây tiếng một kênh 8 kHz từ giây `from`, giải mã từ đầu bài (-ss sau -i) để vị trí chính xác. */
async function pcmWindow(path, from) {
  const raw = await run('ffmpeg', ['-v', 'error', '-i', path, '-ss', String(from), '-t', '20', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { binary: true });
  return new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
}

/** Độ lệch (mili giây) để bản mới khớp bản cũ nhất, tìm trong ±150 ms. */
function lagMs(a, b) {
  const maxLag = 1200; // ±150 ms ở 8 kHz
  const length = Math.min(a.length, b.length) - 2 * maxLag;
  let best = { lag: 0, score: -Infinity };
  for (let lag = -maxLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    for (let index = maxLag; index < maxLag + length; index += 2) sum += a[index] * b[index + lag];
    if (sum > best.score) best = { lag, score: sum };
  }
  return Math.round((best.lag / 8000) * 1000);
}

async function r2Size(objectKey) {
  const response = await fetch(signR2Url('GET', objectKey), { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(30_000) });
  await response.body?.cancel();
  if (response.status === 404) return 0;
  if (response.status !== 206 && response.status !== 200) throw new Error(`R2 HTTP ${response.status}`);
  return Number((response.headers.get('content-range') || '').split('/')[1] || response.headers.get('content-length') || 0);
}

async function sourceFor(songId, objectKey) {
  const size = await r2Size(objectKey);
  if (!size) throw new Error('Bản gốc không có trên R2.');
  for (const path of [resolve(root, '.align-audio', `${songId}.mp3`), resolve(workDir, 'src', `${songId}.mp3`)]) {
    if ((await stat(path).catch(() => null))?.size === size) return path;
  }
  const response = await fetch(signR2Url('GET', objectKey), { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`Tải bản gốc lỗi HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length !== size) throw new Error('Tải bản gốc thiếu dữ liệu.');
  const path = resolve(workDir, 'src', `${songId}.mp3`);
  await writeFile(path, bytes);
  return path;
}

async function convert(entry) {
  const { songId } = entry;
  const source = await sourceFor(songId, `audio/${songId}.mp3`);
  const target = resolve(workDir, `${songId}.mp3`);
  await run('ffmpeg', ['-v', 'error', '-y', '-i', source, '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', BITRATE, '-id3v2_version', '0', target]);
  const [before, after] = await Promise.all([durationOf(source), durationOf(target)]);
  if (!(Math.abs(before - after) < 0.15)) throw new Error(`Thời lượng đổi ${before} → ${after}`);
  const from = Math.max(0, Math.min(60, before / 3));
  const lag = lagMs(await pcmWindow(source, from), await pcmWindow(target, from));
  if (Math.abs(lag) > 60) throw new Error(`Tiếng bản mới lệch ${lag} ms`);
  const body = await readFile(target);
  const md5 = createHash('md5').update(body).digest('hex');
  const response = await fetch(signR2Url('PUT', cbrKey(songId), 'audio/mpeg', 900), {
    method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body, signal: AbortSignal.timeout(300_000)
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Tải lên R2 lỗi HTTP ${response.status}`);
  if (await r2Size(cbrKey(songId)) !== body.length) throw new Error('Kiểm tra sau khi tải lên không khớp dung lượng.');
  return { objectKey: cbrKey(songId), bytes: body.length, md5, durationBefore: before, durationAfter: after, lagMs: lag };
}

const only = option('song-id')?.split(',');
const todo = Object.values(manifest.entries)
  .filter((entry) => entry.objectKey === `audio/${entry.songId}.mp3` && entry.localOnly !== true && !progress[entry.songId])
  .filter((entry) => !only || only.includes(entry.songId))
  .slice(0, Number(option('limit')) || Infinity);
console.log(`Cần chuyển ${todo.length} bài (đã xong ${Object.keys(progress).length}).`);
const startedAt = Date.now();
let next = 0;
let failed = 0;
const worker = async () => {
  while (next < todo.length) {
    const entry = todo[next++];
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        progress[entry.songId] = await convert(entry);
        await saveProgress();
        const done = Object.keys(progress).length;
        console.log(`✓ ${entry.songId} (${(progress[entry.songId].bytes / 1e6).toFixed(1)} MB, lệch ${progress[entry.songId].lagMs} ms) · ${done} xong · ${Math.round((Date.now() - startedAt) / 1000)} giây`);
        break;
      } catch (error) {
        if (attempt === 3) { failed += 1; console.log(`✗ ${entry.songId}: ${error.message}`); }
      }
    }
  }
};
await Promise.all(Array.from({ length: Number(option('concurrency')) || 2 }, worker));
console.log(`Xong lượt này: ${Object.keys(progress).length} bài đã chuyển, ${failed} bài lỗi.`);
