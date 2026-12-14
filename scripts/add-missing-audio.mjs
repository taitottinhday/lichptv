#!/usr/bin/env node
/**
 * Ghép nhạc cho các bài trong danh sách chưa có trong public/audio-manifest.json
 * (app báo "Chưa có audio được ghép với bài này trong manifest").
 *
 *  1. Bài đã có file trên máy (reports/karaoke-local-audio-overrides.json): dùng đúng file đó,
 *     vì lời đã canh (public/lyrics-sync) theo file này.
 *  2. Bài chưa có file: tìm trên YouTube theo tên bài và show (Anh Trai / Em Xinh / Tinh Hà Say Hi),
 *     chọn video khớp tên, bỏ bản karaoke/beat/remix/reaction..., ưu tiên kênh chính thức.
 * Mọi file được mã hóa MP3 CBR 160 kbps (iPhone tua đúng, xem reencode-audio-cbr.mjs) rồi tải lên R2
 * thành audio/<songId>.cbr.mp3.
 *
 *   node scripts/add-missing-audio.mjs --plan          chỉ tìm và ghi lựa chọn vào .audio-cbr/added-plan.json
 *   node scripts/add-missing-audio.mjs --upload        tải, mã hóa, tải lên theo kế hoạch đã duyệt
 *   .venv-align/Scripts/python scripts/find-song-bounds.py .audio-cbr/bounds.json <songId>=.audio-cbr/<songId>.mp3 ...
 *                                                      tìm đoạn không phải bài hát ở đầu/cuối (MV, MC, vỗ tay...)
 *   node scripts/add-missing-audio.mjs --trim          cắt các đoạn đó (sửa tay ở .audio-cbr/bounds-review.json), tải đè
 *   node scripts/add-missing-audio.mjs --apply         ghi các bài đã tải lên vào manifest
 * Sau đó canh lời trên đúng file đã tải lên: scripts/vocal_align.py rồi scripts/publish_sync.py.
 *   thêm --song-id=a,b để làm riêng vài bài
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
for (const line of (await readFile(resolve(root, '.env'), 'utf8').catch(() => '')).split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
}
const { r2Configured, signR2Url } = await import('../r2-storage.mjs');
const { UNIQUE_KARAOKE_SONGS } = await import('../karaoke-data.js');
const { foldName } = await import('../song-meta.js');

const BITRATE = '160k';
const workDir = resolve(root, '.audio-cbr');
const planPath = resolve(workDir, 'added-plan.json');
const donePath = resolve(workDir, 'added-done.json');
const manifestPath = resolve(root, 'public/audio-manifest.json');
const args = process.argv.slice(2);
const only = args.find((arg) => arg.startsWith('--song-id='))?.split('=')[1].split(',');
await mkdir(resolve(workDir, 'yt'), { recursive: true });

const readJson = async (path, fallback) => JSON.parse(await readFile(path, 'utf8').catch(() => JSON.stringify(fallback)));
const writeJson = async (path, value) => { await writeFile(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`); await rename(`${path}.tmp`, path); };
const manifest = await readJson(manifestPath, {});
const overrides = (await readJson(resolve(root, 'reports/karaoke-local-audio-overrides.json'), { entries: {} })).entries;
const plan = await readJson(planPath, {});
const done = await readJson(donePath, {});

const run = (command, commandArgs, { binary = false, timeout = 600_000 } = {}) => new Promise((resolveRun, reject) => {
  const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1' } });
  const chunks = [];
  let errors = '';
  const timer = setTimeout(() => child.kill(), timeout);
  child.stdout.on('data', (chunk) => chunks.push(chunk));
  child.stderr.on('data', (chunk) => { errors += chunk; });
  child.on('error', reject);
  child.on('close', (code) => {
    clearTimeout(timer);
    if (code !== 0) return reject(new Error(`${command} lỗi ${code}: ${errors.slice(-400)}`));
    const output = Buffer.concat(chunks);
    return resolveRun(binary ? output : output.toString('utf8'));
  });
});

// ---- Vị trí bài trong danh sách → show, để tìm đúng bản trình diễn ----
const source = (await readFile(resolve(root, 'karaoke-data.js'), 'utf8')).split('\n');
const SHOWS = [
  { from: /Anh Trai Say Hi mùa 1/, name: 'Anh Trai Say Hi', words: ['anh trai say hi', 'atsh'] },
  { from: /Anh Trai Say Hi mùa 2/, name: 'Anh Trai Say Hi 2025', words: ['anh trai say hi', 'atsh'] },
  { from: /Em Xinh Say Hi/, name: 'Em Xinh Say Hi', words: ['em xinh say hi', 'exsh'] },
  { from: /Tinh Hà Say Hi/, name: 'Tinh Hà Say Hi', words: ['tinh ha say hi', 'thsh'] }
];
function showOf(title) {
  const line = source.findIndex((text) => text.includes(`title: '${title.replace(/'/g, "\\'")}'`));
  let show = null;
  for (const item of SHOWS) {
    const start = source.findIndex((text) => item.from.test(text));
    if (start >= 0 && line > start) show = item;
  }
  return show;
}

const bare = (value) => foldName(String(value).replace(/\s*[([{].*?[)\]}]/g, ''));
const BAD_WORDS = ['karaoke', 'beat', 'instrumental', 'reaction', 'remix', 'lofi', 'lo fi', 'speed up', 'sped up', '8d', 'slowed',
  'tone nu', 'tone nam', 'acoustic cover', 'cover', 'piano', 'guitar', 'tutorial', 'huong dan', '1 hour', 'loop', 'live stage reaction',
  'phan tich', 'review', 'behind', 'hau truong', 'teaser', 'trailer', 'tap ', 'full show', 'mashup', 'medley', 'shorts', 'tiktok'];

function scoreCandidate(entry, song, show) {
  const title = foldName(entry.title || '');
  const wanted = bare(song.title);
  const words = ` ${title} `;
  if (!wanted || !words.includes(` ${wanted} `)) return -1;
  if (!(entry.duration >= 90 && entry.duration <= 540)) return -1;
  const ownBad = BAD_WORDS.filter((word) => foldName(song.title).includes(word));
  if (BAD_WORDS.some((word) => !ownBad.includes(word) && words.includes(` ${word.trim()} `))) return -1;
  let score = 0;
  const channel = foldName(entry.channel || entry.uploader || '');
  if (show) {
    if (show.words.some((word) => words.includes(` ${word} `) || channel.includes(word))) score += 50;
    else score -= 40;
  }
  if (/official|mv|music video|performance|audio|lyric/.test(title)) score += 15;
  if (/official/.test(channel) || /say hi|vie channel|datvietvac|yeah1/.test(channel)) score += 15;
  score += Math.min(25, Math.log10((entry.view_count || 0) + 1) * 3);
  // Tên bài đứng đầu tiêu đề (dạng "TÊN BÀI - ca sĩ") thường là bản chính.
  if (title.startsWith(wanted)) score += 10;
  return score;
}

async function searchSong(song) {
  const show = showOf(song.title);
  const queries = show ? [`${song.title} ${show.name}`, `${song.title} ${show.name} performance`] : [`${song.title} official`, `${song.title} MV`];
  const seen = new Map();
  for (const query of queries) {
    const raw = await run('yt-dlp', ['--flat-playlist', '-J', '--no-warnings', `ytsearch10:${query}`], { timeout: 120_000 }).catch(() => '{}');
    for (const entry of JSON.parse(raw).entries || []) if (entry.id && !seen.has(entry.id)) seen.set(entry.id, entry);
  }
  const ranked = [...seen.values()].map((entry) => ({ entry, score: scoreCandidate(entry, song, show) }))
    .filter((item) => item.score >= 0).sort((a, b) => b.score - a.score);
  const pick = ranked[0]?.entry;
  return {
    show: show?.name || null,
    pick: pick ? { id: pick.id, title: pick.title, channel: pick.channel || pick.uploader || '', duration: pick.duration, views: pick.view_count || 0 } : null,
    others: ranked.slice(1, 3).map(({ entry }) => `${entry.title} · ${entry.channel || ''}`)
  };
}

const durationOf = async (path) => Number(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]));

async function upload(songId, file) {
  const body = await readFile(file);
  // Đổi file nhạc của bài đang phát hành: đặt "version" trong kế hoạch để tải lên khóa mới, không ghi đè bản đang chạy.
  const version = plan[songId]?.version;
  const objectKey = `audio/${songId}${version ? `.v${version}` : ''}.cbr.mp3`;
  const response = await fetch(signR2Url('PUT', objectKey, 'audio/mpeg', 900), {
    method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body, signal: AbortSignal.timeout(300_000)
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Tải lên R2 lỗi HTTP ${response.status}`);
  const check = await fetch(signR2Url('GET', objectKey), { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(30_000) });
  await check.body?.cancel();
  if (Number((check.headers.get('content-range') || '').split('/')[1]) !== body.length) throw new Error('Dung lượng trên R2 không khớp.');
  return { objectKey, bytes: body.length, md5: createHash('md5').update(body).digest('hex') };
}

async function encode(input, songId) {
  const target = resolve(workDir, `${songId}.mp3`);
  await run('ffmpeg', ['-v', 'error', '-y', '-i', input, '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', BITRATE, '-id3v2_version', '0', target]);
  const [before, after] = await Promise.all([durationOf(input), durationOf(target)]);
  if (!(Math.abs(before - after) < 0.15)) throw new Error(`Thời lượng đổi ${before} → ${after}`);
  return { target, duration: after };
}

const missing = UNIQUE_KARAOKE_SONGS.filter((song) => !manifest.entries[song.songId] && (!only || only.includes(song.songId)));

if (args.includes('--plan')) {
  for (const song of missing) {
    if (plan[song.songId]) continue;
    const local = overrides[song.songId];
    if (local) {
      plan[song.songId] = { kind: 'local', title: song.title, sourceFile: local.sourceFile };
    } else {
      plan[song.songId] = { kind: 'youtube', title: song.title, ...(await searchSong(song)) };
      console.log(`${song.title} → ${plan[song.songId].pick ? `${plan[song.songId].pick.title} · ${plan[song.songId].pick.channel}` : 'KHÔNG TÌM THẤY'}`);
    }
    await writeJson(planPath, plan);
  }
  console.log(`Kế hoạch: ${Object.keys(plan).length} bài, ghi ở ${planPath}`);
}

if (args.includes('--upload')) {
  if (!r2Configured) throw new Error('Thiếu khóa R2 trong .env.');
  for (const song of missing) {
    const item = plan[song.songId];
    if (!item || done[song.songId] || item.skip) continue;
    if (item.kind === 'youtube' && !item.pick) continue;
    try {
      let input;
      let sourceFile;
      if (item.kind === 'local') {
        input = resolve(root, item.sourceFile);
        sourceFile = item.sourceFile;
      } else {
        const folder = resolve(workDir, 'yt', song.songId);
        await rm(folder, { recursive: true, force: true });
        await mkdir(folder, { recursive: true });
        // YouTube thỉnh thoảng trả 403 cho một lượt tải; tải lại sau vài giây thường được.
        for (let attempt = 1; ; attempt += 1) {
          try {
            await run('yt-dlp', ['--no-warnings', '--no-playlist', '-f', 'bestaudio/best', '-o', resolve(folder, 'audio.%(ext)s'), `https://www.youtube.com/watch?v=${item.pick.id}`]);
            break;
          } catch (error) {
            if (attempt >= 3) throw error;
            await new Promise((done) => setTimeout(done, 5_000 * attempt));
          }
        }
        input = resolve(folder, (await readdir(folder))[0]);
        sourceFile = `${item.pick.title.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 140)} [${item.pick.id}]`;
      }
      if (!(await stat(input).catch(() => null))?.size) throw new Error('Không có file nhạc nguồn.');
      const { target, duration } = await encode(input, song.songId);
      done[song.songId] = { ...(await upload(song.songId, target)), durationSeconds: Math.round(duration), sourceFile, kind: item.kind };
      await writeJson(donePath, done);
      console.log(`✓ ${song.title} (${Math.round(duration)} giây)`);
    } catch (error) {
      console.log(`✗ ${song.title}: ${error.message}`);
    }
  }
}

/** 20 giây tiếng một kênh 8 kHz từ giây `from`, giải mã từ đầu bài (-ss sau -i) để vị trí chính xác. */
async function pcmWindow(path, from) {
  const raw = await run('ffmpeg', ['-v', 'error', '-i', path, '-ss', String(from), '-t', '20', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { binary: true });
  return new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
}

/** Độ lệch (mili giây) để b khớp a nhất, tìm trong ±150 ms. */
function lagMs(a, b) {
  const maxLag = 1200;
  const length = Math.min(a.length, b.length) - 2 * maxLag;
  let best = { lag: 0, score: -Infinity };
  for (let lag = -maxLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    for (let index = maxLag; index < maxLag + length; index += 2) sum += a[index] * b[index + lag];
    if (sum > best.score) best = { lag, score: sum };
  }
  return Math.round((best.lag / 8000) * 1000);
}

async function sourceOf(songId) {
  const item = plan[songId];
  if (item.kind === 'local') return resolve(root, item.sourceFile);
  const folder = resolve(workDir, 'yt', songId);
  return resolve(folder, (await readdir(folder))[0]);
}

// Bộ nhớ đệm canh lời được tính trên file cũ (bản chưa cắt, hoặc file nhạc sai trước đây): bỏ để canh lại.
async function dropAlignmentCache(songId) {
  for (const path of [`.align-vocals/${songId}.flac`, `.align-ctc/${songId}.json`, `.align-cache/${songId}.json`, `.instrumentals/${songId}.mp3`]) {
    await rm(resolve(root, path), { force: true });
  }
}

/**
 * Cắt đoạn không phải bài hát ở đầu/cuối (mốc do scripts/find-song-bounds.py tìm, đã duyệt) từ file gốc,
 * mã hóa CBR, kiểm tra tiếng không lệch rồi tải đè lên R2.
 */
if (args.includes('--trim')) {
  if (!r2Configured) throw new Error('Thiếu khóa R2 trong .env.');
  const bounds = await readJson(resolve(workDir, 'bounds.json'), {});
  const review = await readJson(resolve(workDir, 'bounds-review.json'), {});
  await mkdir(resolve(root, '.align-audio'), { recursive: true });
  for (const songId of Object.keys(done)) {
    if (only && !only.includes(songId)) continue;
    const item = done[songId];
    const bound = { ...bounds[songId], ...review[songId] };
    try {
      if (!item.trim && bounds[songId] && !bound.skip && (bound.start > 0 || bound.end < bound.duration)) {
        const input = await sourceOf(songId);
        const target = resolve(workDir, `${songId}.mp3`);
        const length = bound.end - bound.start;
        const filters = [`atrim=start=${bound.start.toFixed(3)}:end=${bound.end.toFixed(3)}`, 'asetpts=PTS-STARTPTS'];
        if (bound.start > 0) filters.push('afade=t=in:st=0:d=0.25');
        if (bound.end < bound.duration) filters.push(`afade=t=out:st=${(length - 1.5).toFixed(3)}:d=1.5`);
        await run('ffmpeg', ['-v', 'error', '-y', '-i', input, '-map', '0:a:0', '-map_metadata', '-1', '-af', filters.join(','),
          '-c:a', 'libmp3lame', '-b:a', BITRATE, '-id3v2_version', '0', target]);
        const after = await durationOf(target);
        if (!(Math.abs(after - length) < 0.15)) throw new Error(`Độ dài sau khi cắt ${after}, cần ${length}`);
        const from = Math.max(2, Math.min(60, length / 3));
        const lag = lagMs(await pcmWindow(input, bound.start + from), await pcmWindow(target, from));
        if (Math.abs(lag) > 30) throw new Error(`Tiếng sau khi cắt lệch ${lag} ms`);
        done[songId] = {
          ...item, ...(await upload(songId, target)), durationSeconds: Math.round(after),
          trim: { start: bound.start, end: bound.end, sourceDuration: bound.duration, lagMs: lag }
        };
        await writeJson(donePath, done);
        await dropAlignmentCache(songId);
        console.log(`✂ ${songId}: bỏ ${bound.start.toFixed(1)} giây đầu, ${(bound.duration - bound.end).toFixed(1)} giây cuối (lệch ${lag} ms)`);
      } else if (item.kind === 'youtube' && !item.cacheChecked) {
        await dropAlignmentCache(songId); // file mới tải: bộ nhớ đệm (nếu có) thuộc file nhạc sai trước đây
        done[songId] = { ...item, cacheChecked: true };
        await writeJson(donePath, done);
      }
      // Bộ canh lời đọc file ở .align-audio: đặt đúng bản đang có trên R2.
      await writeFile(resolve(root, '.align-audio', `${songId}.mp3`), await readFile(resolve(workDir, `${songId}.mp3`)));
    } catch (error) {
      console.log(`✗ ${songId}: ${error.message}`);
    }
  }
}

if (args.includes('--apply')) {
  let added = 0;
  for (const song of UNIQUE_KARAOKE_SONGS) {
    const item = done[song.songId];
    if (!item || manifest.entries[song.songId]) continue;
    manifest.entries[song.songId] = {
      songId: song.songId,
      objectKey: item.objectKey,
      mimeType: 'audio/mpeg',
      title: song.title,
      artist: song.artist || '',
      sourceFile: item.sourceFile,
      matchMethod: item.kind === 'local' ? 'local-override-uploaded-2026-12' : 'youtube-search-2026-12',
      durationSeconds: item.durationSeconds,
      encoding: `cbr-${BITRATE}`,
      bytes: item.bytes,
      md5: item.md5,
      ...(item.trim ? { trimmed: { startSeconds: item.trim.start, endSeconds: item.trim.end, sourceSeconds: item.trim.sourceDuration } } : {})
    };
    added += 1;
  }
  await writeJson(manifestPath, manifest);
  console.log(`Đã thêm ${added} bài vào public/audio-manifest.json`);
}
