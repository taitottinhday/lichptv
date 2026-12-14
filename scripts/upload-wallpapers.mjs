// Đưa ảnh nền từ một thư mục trên máy lên R2 riêng tư (ảnh không đi vào git).
//
//   node --env-file=.env scripts/upload-wallpapers.mjs <thư mục ảnh> [--dry-run]
//
// Trong thư mục ảnh có thể đặt wallpapers.json để chọn thứ tự, điểm lấy nét và lời chú thích:
//   { "photos": [ { "file": "a.jpg", "focusX": 0.5, "focusY": 0.3, "span": 0.6, "caption": "Tụi mình 💗" } ] }
// focusX: tâm người theo bề ngang; span: phần bề ngang phải thấy được trên điện thoại (0.3–1).
// Ảnh không được liệt kê sẽ xếp sau, theo tên file. Mỗi lần chạy là thay toàn bộ danh sách.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import sharp from 'sharp';
import { r2Configured, signR2Url } from '../r2-storage.mjs';
import { MAX_WALLPAPERS, WALLPAPER_MANIFEST_KEY, WALLPAPER_PREFIX, normalizePhotos } from '../wallpaper-service.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const folder = args.find((value) => !value.startsWith('--'));
if (!folder) {
  console.error('Thiếu thư mục ảnh: node --env-file=.env scripts/upload-wallpapers.mjs <thư mục ảnh> [--dry-run]');
  process.exit(1);
}
if (!dryRun && !r2Configured) {
  console.error('Thiếu biến R2_* trong .env.');
  process.exit(1);
}

async function readConfig(directory) {
  try {
    return JSON.parse(await readFile(join(directory, 'wallpapers.json'), 'utf8')).photos || [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function put(objectKey, contentType, body) {
  const response = await fetch(signR2Url('PUT', objectKey, contentType, 900), {
    method: 'PUT', headers: { 'Content-Type': contentType }, body, signal: AbortSignal.timeout(120_000)
  });
  if (!response.ok) throw new Error(`R2 từ chối ${objectKey}: ${response.status}`);
}

const directory = resolve(folder);
const config = await readConfig(directory);
const images = (await readdir(directory)).filter((name) => ['.jpg', '.jpeg', '.png', '.webp'].includes(extname(name).toLowerCase())).sort();
const listed = config.map((item) => item.file).filter((name) => images.includes(name));
const ordered = [...new Set([...listed, ...images])].slice(0, MAX_WALLPAPERS);
if (!ordered.length) {
  console.error('Thư mục không có ảnh jpg/png/webp nào.');
  process.exit(1);
}

const photos = [];
for (const file of ordered) {
  // sharp bỏ toàn bộ EXIF (vị trí chụp, tên máy) khi xuất lại; rotate() giữ đúng chiều ảnh.
  const source = sharp(await readFile(join(directory, file))).rotate();
  const full = await source.clone().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
  const tiny = await source.clone().resize(28, 28, { fit: 'inside' }).jpeg({ quality: 55 }).toBuffer();
  const id = createHash('sha256').update(full).digest('hex').slice(0, 32);
  const { focusX, focusY, span, caption } = config.find((item) => item.file === file) || {};
  if (!dryRun) await put(`${WALLPAPER_PREFIX}${id}.jpg`, 'image/jpeg', full);
  photos.push({ id, focusX, focusY, span, caption, tiny: `data:image/jpeg;base64,${tiny.toString('base64')}` });
  console.log(`${dryRun ? '[thử] ' : ''}${photos.length}/${ordered.length} ${Math.round(full.length / 1024)} KB`);
}

const manifest = { updatedAt: new Date().toISOString(), photos: normalizePhotos({ photos }) };
if (!dryRun) await put(WALLPAPER_MANIFEST_KEY, 'application/json', Buffer.from(JSON.stringify(manifest)));
console.log(`${dryRun ? 'Chạy thử' : 'Đã đưa lên R2'}: ${manifest.photos.length} ảnh.`);
