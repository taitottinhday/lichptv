import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { cafFromSamples } from '../caf.js';

// Máy chủ Bark giả: ghi lại mọi lần gửi, không có thông báo nào ra ngoài.
const barkCalls = [];
const fakeBark = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => {
    barkCalls.push({ path: request.url, body: JSON.parse(body || '{}') });
    response.setHeader('Content-Type', 'application/json');
    response.end('{"code":200}');
  });
});

const port = 22000 + Math.floor(Math.random() * 20000);
const origin = `http://127.0.0.1:${port}`;
const credentials = { username: 'vy-bark-user', password: 'vy-bark-password-123' };
const KEY = 'F5u42Bd3HyW8KxkUqo2gRA';
let serverProcess;
let token;

async function request(path, { auth = true, ...options } = {}) {
  const headers = new Headers(options.headers || {});
  if (auth && token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof options.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(`${origin}${path}`, { ...options, headers });
}

before(async () => {
  await new Promise((resolve) => fakeBark.listen(0, '127.0.0.1', resolve));
  serverProcess = spawn(process.execPath, ['server.mjs'], {
    cwd: process.cwd(),
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env, NODE_ENV: 'test', PORT: String(port), DATABASE_URL: '', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '',
      VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', RAILWAY_PUBLIC_DOMAIN: '', PUBLIC_APP_URL: 'https://lich.test',
      BARK_SERVER: `http://127.0.0.1:${fakeBark.address().port}`,
      VY_USERNAME: credentials.username, VY_PASSWORD: credentials.password,
      ADMIN_USERNAME: 'admin-bark-user', ADMIN_PASSWORD: 'admin-bark-password-123',
      ADMIN_SESSION_SECRET: 'bark-api-test-only-secret-0123456789'
    }
  });
  let output = '';
  serverProcess.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
  const deadline = Date.now() + 15000;
  for (;;) {
    if (serverProcess.exitCode !== null) throw new Error(`Server exited\n${output}`);
    try { if ((await fetch(`${origin}/api/health`)).ok) break; } catch { /* chờ */ }
    if (Date.now() > deadline) throw new Error(`Server did not start\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  token = (await (await request('/api/user/login', { auth: false, method: 'POST', body: JSON.stringify(credentials) })).json()).token;
});

after(() => {
  if (serverProcess?.exitCode === null) serverProcess.kill();
  fakeBark.close();
});

test('nối Bark bằng đường dẫn chép trong app, từ chối đường dẫn sai và không cho tự đặt mã nhạc', async () => {
  const bad = await request('/api/attendance/settings', { method: 'PUT', body: JSON.stringify({ barkKey: 'https://example.com/' }) });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).code, 'BARK_KEY_INVALID');
  const ok = await request('/api/attendance/settings', {
    method: 'PUT', body: JSON.stringify({ barkKey: `https://api.day.app/${KEY}/Thử`, barkSound: 'b'.repeat(64) })
  });
  const { settings } = await ok.json();
  assert.equal(settings.barkKey, KEY);
  assert.equal(settings.barkSound, '');
});

test('tải đoạn nhạc .caf lên, Bark tải lại được bằng đường dẫn công khai', async () => {
  assert.equal((await request('/api/attendance/ringtone', { method: 'PUT', body: new Uint8Array([1, 2, 3]), headers: { 'Content-Type': 'audio/x-caf' } })).status, 400);
  assert.equal((await request('/api/attendance/ringtone', { auth: false, method: 'PUT', body: new Uint8Array(10) })).status, 401);
  const caf = cafFromSamples(new Float32Array(22050).map((_, index) => Math.sin(index / 9)), 22050);
  const saved = await request(`/api/attendance/ringtone?title=${encodeURIComponent('Nơi này có anh')}`, { method: 'PUT', body: caf, headers: { 'Content-Type': 'audio/x-caf' } });
  assert.equal(saved.status, 200);
  const { settings } = await saved.json();
  assert.match(settings.barkSound, /^[a-f0-9]{64}$/);
  assert.equal(settings.barkSoundTitle, 'Nơi này có anh');
  // Mặc định mỗi mốc dùng giọng đọc; chuyển mốc vào ca sang đoạn nhạc vừa tải lên.
  const chosen = await (await request('/api/attendance/settings', { method: 'PUT', body: JSON.stringify({ checkinSound: 'custom' }) })).json();
  assert.equal(chosen.settings.checkinSound, 'custom');
  assert.equal(chosen.settings.checkoutSound, 'voice');
  const file = await fetch(`${origin}/api/attendance/ringtone/${settings.barkSound}.caf`);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'audio/x-caf');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), caf);
  assert.equal((await fetch(`${origin}/api/attendance/ringtone/${'c'.repeat(64)}.caf`)).status, 404);
  assert.equal((await fetch(`${origin}/api/attendance/ringtone/..%2Fserver.mjs`)).status, 404);
});

test('bấm thử: Bark nhận chuông có nhạc riêng, mở trang chuông thử', async () => {
  barkCalls.length = 0;
  const result = await (await request('/api/attendance/test', { method: 'POST', body: JSON.stringify({ slot: 'checkin' }) })).json();
  assert.equal(result.bark, true);
  assert.equal(barkCalls.length, 1);
  const { path, body } = barkCalls[0];
  assert.equal(path, '/push');
  assert.equal(body.device_key, KEY);
  assert.equal(body.call, undefined);
  assert.equal(body.level, 'critical');
  assert.match(body.soundUrl, /^https:\/\/lich\.test\/api\/attendance\/ringtone\/[a-f0-9]{64}\.caf$/);
  assert.equal(body.url, 'https://lich.test/api/attendance/tap?test=1&slot=checkin');
  const page = await (await fetch(`${origin}/api/attendance/tap?test=1`)).text();
  assert.match(page, /Chuông thử/);
});

test('trang tắt chuông: token sai báo hết hạn, mở trang không tự chấm công', async () => {
  const expired = await fetch(`${origin}/api/attendance/tap?t=abc.def`);
  assert.equal(expired.headers.get('cache-control'), 'no-store');
  assert.match(await expired.text(), /hết hạn/);
});

test('gỡ Bark thì thôi gửi sang Bark', async () => {
  const { settings } = await (await request('/api/attendance/settings', { method: 'PUT', body: JSON.stringify({ barkKey: '' }) })).json();
  assert.equal(settings.barkKey, '');
  barkCalls.length = 0;
  await new Promise((resolve) => setTimeout(resolve, 5100)); // nút thử chỉ cho bấm 5 giây một lần
  const result = await (await request('/api/attendance/test', { method: 'POST', body: JSON.stringify({ slot: 'checkout' }) })).json();
  assert.equal(result.bark, null);
  assert.equal(barkCalls.length, 0);
});
