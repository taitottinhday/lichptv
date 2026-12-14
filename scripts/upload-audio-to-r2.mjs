import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, basename } from 'node:path';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifestPath = resolve(projectRoot, 'public/audio-manifest.json');
const instrumentalManifestPath = resolve(projectRoot, 'public/instrumental-manifest.json');

async function loadLocalEnvironment() {
  let contents;
  try {
    contents = await readFile(resolve(projectRoot, '.env'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || process.env[match[1]]) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

await loadLocalEnvironment();
const { r2Configured, signR2Url } = await import('../r2-storage.mjs');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
// --instrumentals: đưa nhạc beat (.instrumentals/) cho phòng karaoke. Chỉ những bài bản gốc đã có trên R2 (bài chỉ
// có trên máy thì không tự ý đưa lên) và đã có lời chạy theo nhạc, rồi ghi public/instrumental-manifest.json.
// --guides: tương tự cho bản giọng dẫn (.guides/, tạo bằng scripts/build-guide-tracks.mjs).
const guideMode = process.argv.includes('--guides');
const instrumentalMode = guideMode || process.argv.includes('--instrumentals');
const folder = guideMode ? 'guide' : 'instrumental';
const localFolder = guideMode ? '.guides' : '.instrumentals';
const karaokeManifestPath = guideMode ? resolve(projectRoot, 'public/guide-manifest.json') : instrumentalManifestPath;
const uploadRequested = process.argv.includes('--upload');
const limitArgument = process.argv.find((argument) => argument.startsWith('--limit='));
const uploadLimit = limitArgument ? Number(limitArgument.slice('--limit='.length)) : Infinity;
const songIdArgument = process.argv.find((argument) => argument.startsWith('--song-id='));
const selectedSongIds = songIdArgument?.slice('--song-id='.length).split(',').map((id) => id.trim()).filter(Boolean);
const concurrencyArgument = process.argv.find((argument) => argument.startsWith('--concurrency='));
const concurrency = concurrencyArgument ? Number(concurrencyArgument.slice('--concurrency='.length)) : 2;

if (!(uploadLimit > 0) || !(concurrency > 0)) throw new Error('Limit and concurrency must be positive numbers.');
if (!r2Configured) throw new Error('R2 credentials are missing. Configure them in a private .env or server environment.');
if (manifest.schemaVersion !== 1 || manifest.storage !== 'cloudflare-r2-private') throw new Error('Unsupported or non-private audio manifest.');

async function instrumentalEntries() {
  const index = JSON.parse(await readFile(resolve(projectRoot, 'public/lyrics-sync/index.json'), 'utf8')).songs || {};
  const list = [];
  for (const [songId, original] of Object.entries(manifest.entries || {})) {
    if (original.localOnly === true || index[songId]?.status !== 'verified') continue;
    const sourceFile = `${localFolder}/${songId}.mp3`;
    if (!await stat(resolve(projectRoot, sourceFile)).then(() => true, () => false)) continue;
    list.push({ songId, objectKey: `${folder}/${songId}.mp3`, mimeType: 'audio/mpeg', sourceFile, durationSeconds: index[songId].audioDuration });
  }
  return list;
}

// Bài đã chuyển sang bản CBR (audio/<id>.cbr.mp3, xem scripts/reencode-audio-cbr.mjs) không tải lên từ file trên máy nữa.
const entries = instrumentalMode ? await instrumentalEntries() : Object.values(manifest.entries || {}).filter((entry) => !entry.objectKey?.endsWith('.cbr.mp3'));
const songFilteredEntries = selectedSongIds?.length ? entries.filter((entry) => selectedSongIds.includes(entry.songId)) : entries;
const missingSongIds = (selectedSongIds || []).filter((songId) => !songFilteredEntries.some((entry) => entry.songId === songId));
if (missingSongIds.length) throw new Error(`songId is not in the audio manifest: ${missingSongIds.join(', ')}`);
const selectedEntries = songFilteredEntries.slice(0, uploadLimit);
const files = [];
for (const entry of selectedEntries) {
  if (!instrumentalMode) {
    if (!entry.songId || manifest.entries[entry.songId] !== entry
      || entry.objectKey !== `audio/${entry.songId}.mp3` || entry.mimeType !== 'audio/mpeg') {
      throw new Error(`Invalid manifest entry for ${entry.songId || 'unknown song'}.`);
    }
    if (typeof entry.sourceFile !== 'string' || basename(entry.sourceFile) !== entry.sourceFile) {
      throw new Error(`Missing safe source filename for ${entry.songId}.`);
    }
  } else if (!/^[a-z0-9-]+$/.test(entry.songId)) {
    throw new Error(`Unsafe songId ${entry.songId}.`);
  }
  const sourcePath = resolve(projectRoot, entry.sourceFile);
  const fileInfo = await stat(sourcePath);
  const file = await open(sourcePath, 'r');
  const header = Buffer.alloc(3);
  await file.read(header, 0, 3, 0);
  await file.close();
  const isMp3 = header.toString('ascii') === 'ID3'
    || (header[0] === 0xff && [0xfb, 0xf3, 0xf2].includes(header[1]));
  if (!fileInfo.isFile() || fileInfo.size < 16_000 || !isMp3) {
    throw new Error(`Source is missing, empty, or not an MP3 for ${entry.songId}.`);
  }
  // Beat nén 128 kbps cố định (16.000 byte mỗi giây): cỡ tệp phải khớp độ dài bản thu mà lời đã canh.
  if (instrumentalMode && !(Math.abs(fileInfo.size / 16_000 - entry.durationSeconds) <= 2)) {
    throw new Error(`Instrumental of ${entry.songId} is ${(fileInfo.size / 16_000).toFixed(1)}s but its lyrics were timed on ${entry.durationSeconds}s.`);
  }
  files.push({ entry, sourcePath, size: fileInfo.size });
}
const verifiedOnR2 = [];

async function md5File(sourcePath) {
  const hash = createHash('md5');
  for await (const chunk of createReadStream(sourcePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function getObjectState(file) {
  const response = await fetch(signR2Url('GET', file.entry.objectKey), {
    headers: { Range: 'bytes=0-0' },
    signal: AbortSignal.timeout(30_000)
  });
  const status = response.status;
  const contentRange = response.headers.get('content-range') || '';
  const size = Number(contentRange.split('/')[1] || response.headers.get('content-length') || 0);
  const etag = (response.headers.get('etag') || '').replace(/^"|"$/g, '').toLowerCase();
  await response.body?.cancel();
  if (status === 404) return { exists: false };
  if (status !== 206 && status !== 200) throw new Error(`R2 object check returned HTTP ${status}.`);
  return { exists: true, status, size, etag };
}

async function withRetry(operation, label) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === 2 || (error.status && ![429, 500, 502, 503, 504].includes(error.status))) break;
      await new Promise((resolveWait) => setTimeout(resolveWait, 500 * (2 ** attempt)));
    }
  }
  throw new Error(`${label}: ${lastError?.message || 'unknown error'}`);
}

const summary = { mapped: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0), presentAndVerified: 0, presentUnverified: 0, missingOnR2: 0, uploadedAndVerified: 0, conflicts: [], errors: [] };
console.log(`${uploadRequested ? 'Upload mode' : 'Dry run'}: ${files.length} private ${instrumentalMode ? folder : 'MP3'} objects (${(summary.bytes / 1024 ** 3).toFixed(2)} GiB); R2 object checks use one-byte range requests.`);

let nextIndex = 0;
const worker = async () => {
  while (nextIndex < files.length) {
    const file = files[nextIndex++];
    try {
      const localMd5 = await md5File(file.sourcePath);
      const existing = await withRetry(() => getObjectState(file), `Check ${file.entry.songId}`);
      if (existing.exists) {
        if (existing.size === file.size && existing.etag === localMd5) {
          summary.presentAndVerified += 1;
          verifiedOnR2.push({ ...file, md5: localMd5 });
        }
        else {
          summary.presentUnverified += 1;
          summary.conflicts.push({ songId: file.entry.songId, localBytes: file.size, r2Bytes: existing.size, checksumMatches: existing.etag === localMd5 });
        }
        continue;
      }
      summary.missingOnR2 += 1;
      if (!uploadRequested) continue;

      await withRetry(async () => {
        // Recheck before every attempt so an interrupted PUT is resumed without overwriting an object.
        const beforePut = await getObjectState(file);
        if (beforePut.exists) {
          if (beforePut.size === file.size && beforePut.etag === localMd5) return;
          throw new Error('Object appeared with different or unverifiable content; refusing to overwrite.');
        }
        const response = await fetch(signR2Url('PUT', file.entry.objectKey, file.entry.mimeType, 900), {
          method: 'PUT',
          headers: { 'Content-Type': file.entry.mimeType },
          body: await readFile(file.sourcePath),
          signal: AbortSignal.timeout(180_000)
        });
        if (!response.ok) {
          const error = new Error(`R2 PUT returned HTTP ${response.status}.`);
          error.status = response.status;
          await response.body?.cancel();
          throw error;
        }
        await response.body?.cancel();
      }, `Upload ${file.entry.songId}`);

      const verified = await withRetry(() => getObjectState(file), `Verify ${file.entry.songId}`);
      if (!verified.exists || verified.size !== file.size || verified.etag !== localMd5) {
        throw new Error('Uploaded object failed size/checksum verification.');
      }
      summary.uploadedAndVerified += 1;
      verifiedOnR2.push({ ...file, md5: localMd5 });
      console.log(`Verified ${summary.uploadedAndVerified} new object(s), latest: ${file.entry.songId}.`);
    } catch (error) {
      summary.errors.push({ songId: file.entry.songId, message: error.message });
    }
  }
};

await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));

// Manifest beat chỉ ghi những object đã kiểm chứng đúng nội dung trên R2; giữ nguyên các bài đã có từ trước.
if (instrumentalMode && uploadRequested && verifiedOnR2.length) {
  const previous = await readFile(karaokeManifestPath, 'utf8').then((text) => JSON.parse(text).entries || {}, () => ({}));
  for (const file of verifiedOnR2) {
    previous[file.entry.songId] = { objectKey: file.entry.objectKey, bytes: file.size, md5: file.md5, durationSeconds: file.entry.durationSeconds };
  }
  const sorted = Object.fromEntries(Object.entries(previous).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(`${karaokeManifestPath}.tmp`, `${JSON.stringify({ schemaVersion: 1, storage: 'cloudflare-r2-private', entries: sorted }, null, 1)}\n`, 'utf8');
  await rename(`${karaokeManifestPath}.tmp`, karaokeManifestPath);
  console.log(`Đã ghi public/${basename(karaokeManifestPath)} (${Object.keys(sorted).length} bài).`);
}
console.log(JSON.stringify(summary, null, 2));
if (summary.conflicts.length || summary.errors.length) process.exitCode = 1;
