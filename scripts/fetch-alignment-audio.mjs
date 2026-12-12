#!/usr/bin/env node
/**
 * Lấy đúng file audio mà app đang phát (bản local override hoặc bản trên R2 riêng tư)
 * để canh thời gian lời. Chỉ đọc, không ghi gì lên R2.
 *
 *   node --env-file=.env scripts/fetch-alignment-audio.mjs <thư-mục-đích> [songId ...]
 *
 * File được lưu thành <thư-mục-đích>/<songId>.mp3. Bài đã tải đủ dung lượng sẽ được bỏ qua.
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
for (const [songId, entry] of Object.entries(overrides.entries || {})) {
  manifest.entries[songId] = { ...manifest.entries[songId], ...entry };
}

const wanted = onlyIds.length ? onlyIds : Object.keys(manifest.entries);
const index = {};
let copied = 0; let downloaded = 0; let skipped = 0; const failed = [];

async function download(songId, entry, target) {
  const response = await fetch(signR2Url('GET', entry.objectKey));
  if (!response.ok) throw new Error(`R2 trả về HTTP ${response.status}`);
  await writeFile(target, Buffer.from(await response.arrayBuffer()));
}

for (const songId of wanted) {
  const entry = manifest.entries[songId];
  if (!entry) { failed.push(`${songId}: không có trong manifest`); continue; }
  const target = resolve(outDir, `${songId}.mp3`);
  try {
    const existing = await stat(target).catch(() => null);
    if (existing && existing.size > 16_000) { skipped += 1; index[songId] = { file: target, expectedDuration: entry.durationSeconds || null }; continue; }
    let usedLocal = false;
    if (entry.localPlayback === true && typeof entry.sourceFile === 'string'
      && basename(entry.sourceFile) === entry.sourceFile && extname(entry.sourceFile).toLowerCase() === '.mp3') {
      const localPath = resolve(root, entry.sourceFile);
      if (await stat(localPath).then((info) => info.isFile() && info.size > 16_000, () => false)) {
        await copyFile(localPath, target);
        copied += 1; usedLocal = true;
      }
    }
    if (!usedLocal) {
      if (entry.localOnly === true) throw new Error('bản local-only chưa có file trong project');
      if (!r2Configured) throw new Error('thiếu biến R2 trong .env');
      await download(songId, entry, target);
      downloaded += 1;
    }
    index[songId] = { file: target, expectedDuration: entry.durationSeconds || null };
  } catch (error) {
    failed.push(`${songId}: ${error.message}`);
  }
}

await writeFile(resolve(outDir, 'index.json'), JSON.stringify(index, null, 2));
console.log(`Xong. Local: ${copied}, R2: ${downloaded}, đã có: ${skipped}, lỗi: ${failed.length}.`);
failed.forEach((line) => console.log(`  ✗ ${line}`));
