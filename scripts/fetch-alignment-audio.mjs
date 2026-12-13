#!/usr/bin/env node
/**
 * Lấy đúng file audio mà BẢN ĐÃ DEPLOY đang phát để canh thời gian lời: bản trên R2 riêng tư.
 * File mp3 trong project (kể cả bản override) chỉ dùng cho bài không có trên R2 (localOnly), vì
 * bản trên máy có thể là bản thu khác với bản trên R2. Chỉ đọc, không ghi gì lên R2.
 *
 *   node --env-file=.env scripts/fetch-alignment-audio.mjs <thư-mục-đích> [songId ...]
 *
 * File được lưu thành <thư-mục-đích>/<songId>.mp3. Bản đã có đúng dung lượng sẽ được bỏ qua.
 */
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { r2Configured, signR2Url } from '../r2-storage.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const [outArg, ...onlyIds] = process.argv.slice(2);
if (!outArg) {
  console.error('Cách dùng: node --env-file=.env scripts/fetch-alignment-audio.mjs <thư-mục-đích> [songId ...]');
  process.exit(2);
}
const outDir = resolve(outArg);
await mkdir(outDir, { recursive: true });

const manifest = JSON.parse(await readFile(resolve(root, 'public/audio-manifest.json'), 'utf8'));
let overrides = { entries: {} };
try { overrides = JSON.parse(await readFile(resolve(root, 'reports/karaoke-local-audio-overrides.json'), 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }

// Bài chỉ có trong file override (không có trên R2) thì lấy bản trong project.
const entries = { ...manifest.entries };
for (const [songId, entry] of Object.entries(overrides.entries || {})) {
  if (!entries[songId]) entries[songId] = entry;
}

const wanted = onlyIds.length ? onlyIds : Object.keys(entries);
const index = {};
let copied = 0; let downloaded = 0; let skipped = 0; const failed = [];
const sizeOf = (path) => stat(path).then((info) => (info.isFile() ? info.size : 0), () => 0);

async function remoteSize(entry) {
  const response = await fetch(signR2Url('GET', entry.objectKey), { headers: { Range: 'bytes=0-0' } });
  await response.body?.cancel();
  if (response.status === 404) return 0;
  if (response.status !== 206 && response.status !== 200) throw new Error(`R2 trả về HTTP ${response.status}`);
  return Number(response.headers.get('content-range')?.split('/')[1] || response.headers.get('content-length') || 0);
}

async function download(entry, target) {
  const response = await fetch(signR2Url('GET', entry.objectKey));
  if (!response.ok) throw new Error(`R2 trả về HTTP ${response.status}`);
  await writeFile(target, Buffer.from(await response.arrayBuffer()));
}

function localSource(entry) {
  const name = entry?.sourceFile;
  return typeof name === 'string' && basename(name) === name && extname(name).toLowerCase() === '.mp3'
    ? resolve(root, name) : null;
}

for (const songId of wanted) {
  const entry = entries[songId];
  if (!entry) { failed.push(`${songId}: không có trong manifest`); continue; }
  const target = resolve(outDir, `${songId}.mp3`);
  try {
    const existing = await sizeOf(target);
    const published = manifest.entries[songId] && entry.localOnly !== true && r2Configured
      ? await remoteSize(entry) : 0;
    if (published) {
      if (existing === published) skipped += 1;
      else { await download(entry, target); downloaded += 1; }
    } else {
      const path = localSource(overrides.entries?.[songId] || entry);
      const size = path ? await sizeOf(path) : 0;
      if (size <= 16_000) throw new Error('không có trên R2 và không có file trong project (hoặc thiếu biến R2 trong .env)');
      if (existing === size) skipped += 1;
      else { await copyFile(path, target); copied += 1; }
    }
    index[songId] = { file: target, expectedDuration: entry.durationSeconds || null };
  } catch (error) {
    failed.push(`${songId}: ${error.message}`);
  }
}

await writeFile(resolve(outDir, 'index.json'), JSON.stringify(index, null, 2));
console.log(`Xong. Local: ${copied}, R2: ${downloaded}, đã có: ${skipped}, lỗi: ${failed.length}.`);
failed.forEach((line) => console.log(`  ✗ ${line}`));
