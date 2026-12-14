import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readdir, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { UNIQUE_KARAOKE_SONGS } from '../karaoke-data.js';

// Server test không cấu hình R2, nên chỉ thấy beat nằm trong .instrumentals: tạo một file giả để thử.
const port = 22000 + Math.floor(Math.random() * 20000);
const origin = `http://127.0.0.1:${port}`;
const folder = new URL('../.instrumentals/', import.meta.url);
const childEnv = {
  ...process.env,
  NODE_ENV: 'test',
  PORT: String(port),
  DATABASE_URL: '',
  SUPABASE_URL: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  VAPID_PUBLIC_KEY: '',
  VAPID_PRIVATE_KEY: '',
  CLOUDFLARE_R2_ACCOUNT_ID: '',
  R2_ACCOUNT_ID: '',
  VY_USERNAME: 'vy-test-user',
  VY_PASSWORD: 'vy-test-password-123',
  ADMIN_USERNAME: 'admin-test-user',
  ADMIN_PASSWORD: 'admin-test-password-123',
  ADMIN_SESSION_SECRET: 'unit-test-only-session-secret-0123456789'
};
const fakeBeat = Buffer.alloc(32_000, 7);
let songId;
let missingSongId;
let fakePath;
let createdFolder = false;
const guideFolder = new URL('../.guides/', import.meta.url);
const fakeGuide = Buffer.alloc(40_000, 9);
let guidePath;
let createdGuideFolder = false;
let serverProcess;
let token;

const exists = (url) => stat(url).then(() => true, () => false);

before(async () => {
  createdFolder = !await exists(folder);
  await mkdir(folder, { recursive: true });
  const taken = new Set(await readdir(folder));
  [songId, missingSongId] = UNIQUE_KARAOKE_SONGS.map((song) => song.songId).filter((id) => !taken.has(`${id}.mp3`));
  fakePath = new URL(`${songId}.mp3`, folder);
  await writeFile(fakePath, fakeBeat);
  createdGuideFolder = !await exists(guideFolder);
  await mkdir(guideFolder, { recursive: true });
  // Bài thử không có beat thật trên máy, nên cũng không đè lên bản giọng dẫn thật.
  if (!await exists(new URL(`${songId}.mp3`, guideFolder))) {
    guidePath = new URL(`${songId}.mp3`, guideFolder);
    await writeFile(guidePath, fakeGuide);
  }
  serverProcess = spawn(process.execPath, ['server.mjs'], { cwd: process.cwd(), env: childEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  let startupError = '';
  serverProcess.stderr.setEncoding('utf8').on('data', (chunk) => { startupError += chunk; });
  const deadline = Date.now() + 12000;
  for (;;) {
    if (serverProcess.exitCode !== null || Date.now() > deadline) throw new Error(`Server thử không chạy được.\n${startupError}`);
    const health = await fetch(`${origin}/api/health`).catch(() => null);
    if (health?.ok) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const login = await fetch(`${origin}/api/user/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: childEnv.VY_USERNAME, password: childEnv.VY_PASSWORD })
  });
  token = (await login.json()).token;
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) serverProcess.kill();
  if (fakePath) await rm(fakePath, { force: true });
  if (createdFolder) await rmdir(folder).catch(() => {});
  if (guidePath) await rm(guidePath, { force: true });
  if (createdGuideFolder) await rmdir(guideFolder).catch(() => {});
});

const authorized = () => ({ headers: { Authorization: `Bearer ${token}` } });

test('phòng karaoke: khách chưa đăng nhập không lấy được danh sách hay đường dẫn beat', async () => {
  for (const path of ['/api/karaoke/tracks', `/api/audio/url/${songId}?variant=karaoke`, `/api/audio/stream/${songId}?variant=karaoke`]) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 401, path);
  }
});

test('phòng karaoke: liệt kê bài có beat, cấp đường dẫn riêng và phát được từng đoạn (tua)', async () => {
  const tracks = await (await fetch(`${origin}/api/karaoke/tracks`, authorized())).json();
  assert.equal(tracks.ok, true);
  assert.ok(tracks.songIds.includes(songId));
  assert.ok(tracks.songIds.every((id) => UNIQUE_KARAOKE_SONGS.some((song) => song.songId === id)), 'không lộ file lạ');

  const data = await (await fetch(`${origin}/api/audio/url/${songId}?variant=karaoke`, authorized())).json();
  assert.equal(data.variant, 'karaoke');
  assert.equal(data.songId, songId);
  assert.equal(data.mimeType, 'audio/mpeg');
  assert.match(data.audioUrl, new RegExp(`^/api/audio/stream/${songId}\\?variant=karaoke&ticket=`));

  const part = await fetch(`${origin}${data.audioUrl}`, { headers: { Range: 'bytes=10-19' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 10-19/${fakeBeat.length}`);
  assert.equal((await part.arrayBuffer()).byteLength, 10);
});

test('phòng karaoke: đường dẫn của bài này không nghe được bài khác, bài chưa có beat trả 404', async () => {
  const data = await (await fetch(`${origin}/api/audio/url/${songId}?variant=karaoke`, authorized())).json();
  const ticket = new URL(data.audioUrl, origin).searchParams.get('ticket');
  const other = UNIQUE_KARAOKE_SONGS.find((song) => song.songId !== songId).songId;
  const stolen = await fetch(`${origin}/api/audio/stream/${other}?variant=karaoke&ticket=${encodeURIComponent(ticket)}`);
  assert.equal(stolen.status, 401);

  const unknown = await fetch(`${origin}/api/audio/url/khong-co-bai-nay?variant=karaoke`, authorized());
  assert.equal(unknown.status, 404);
  const withoutBeat = await fetch(`${origin}/api/audio/url/${missingSongId}?variant=karaoke`, authorized());
  assert.equal(withoutBeat.status, 404);
  assert.equal((await withoutBeat.json()).code, 'KARAOKE_NOT_FOUND');
});

test('phòng karaoke: bản giọng dẫn là file riêng, có danh sách riêng và phát đúng file đó', async () => {
  const tracks = await (await fetch(`${origin}/api/karaoke/tracks`, authorized())).json();
  assert.ok(tracks.guideIds.includes(songId));
  assert.ok(!tracks.guideIds.includes(missingSongId));

  const data = await (await fetch(`${origin}/api/audio/url/${songId}?variant=guide`, authorized())).json();
  assert.equal(data.variant, 'guide');
  assert.match(data.audioUrl, new RegExp(`^/api/audio/stream/${songId}\\?variant=guide&ticket=`));
  const whole = await fetch(`${origin}${data.audioUrl}`);
  assert.equal((await whole.arrayBuffer()).byteLength, guidePath ? fakeGuide.length : Number(whole.headers.get('content-length')));

  const missing = await fetch(`${origin}/api/audio/url/${missingSongId}?variant=guide`, authorized());
  assert.equal(missing.status, 404);
  assert.equal((await fetch(`${origin}/api/audio/url/${songId}?variant=guide`)).status, 401);
});
