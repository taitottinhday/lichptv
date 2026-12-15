import { readdir, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';

const CACHEABLE_EXTENSIONS = new Set([
  '.css', '.html', '.ico', '.jpeg', '.jpg', '.js', '.json', '.png', '.svg', '.txt', '.webmanifest', '.woff2'
]);
const MAX_CACHEABLE_FILE_SIZE = 1_500_000;

async function listOfflineFiles(distRoot, directory = distRoot) {
  const files = [];
  const entries = await readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    const filePath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listOfflineFiles(distRoot, filePath));
      continue;
    }
    if (!entry.isFile()) continue;
    // Giọng đọc chuông chấm công cũng lưu sẵn để mất mạng vẫn reo đúng giọng (các file MP3 khác thì không).
    const isAlarmVoice = relative(distRoot, directory) === 'alarms' && extname(entry.name).toLowerCase() === '.mp3';
    if (!isAlarmVoice && !CACHEABLE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
    const fileInfo = await stat(filePath);
    if (fileInfo.size > MAX_CACHEABLE_FILE_SIZE) continue;
    const served = relative(distRoot, filePath).split(sep).join('/');
    // Kho từ mở rộng (hàng trăm file, hơn chục MB) chỉ tải khi tra hay học tới, không tải trước.
    if (/^vocab\/(dict\/|x\d+\.json$|phrasal\.json$|idiom\.json$)/.test(served)) continue;
    files.push(`/${served}`);
  }

  return files;
}

export function registerOfflineShellRoute(app, distRoot) {
  app.get('/offline-precache.json', async (_request, response) => {
    try {
      const files = await listOfflineFiles(distRoot);
      return response.set('Cache-Control', 'no-store').json({ files: [...new Set(files)] });
    } catch (error) {
      console.error('Không tạo được danh sách tài nguyên offline:', error.message);
      return response.status(503).json({ error: 'Chưa tạo được danh sách tài nguyên offline.' });
    }
  });
}
