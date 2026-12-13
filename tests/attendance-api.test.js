import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { attendanceDateKey } from '../attendance-core.js';
import { createAckTokenSigner } from '../attendance-service.js';

const port = 22000 + Math.floor(Math.random() * 20000);
const origin = `http://127.0.0.1:${port}`;
const secret = 'attendance-api-test-only-secret-0123456789';
const credentials = {
  vy: { username: 'vy-test-user', password: 'vy-test-password-123' },
  admin: { username: 'admin-test-user', password: 'admin-test-password-123' }
};
const childEnv = {
  ...process.env,
  NODE_ENV: 'test',
  PORT: String(port),
  DATABASE_URL: '',
  SUPABASE_URL: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  VAPID_PUBLIC_KEY: '',
  VAPID_PRIVATE_KEY: '',
  VY_USERNAME: credentials.vy.username,
  VY_PASSWORD: credentials.vy.password,
  ADMIN_USERNAME: credentials.admin.username,
  ADMIN_PASSWORD: credentials.admin.password,
  ADMIN_SESSION_SECRET: secret
};
const signer = createAckTokenSigner(secret);
let serverProcess;
let vyToken;
let adminToken;

async function request(path, { token, ...options } = {}) {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${origin}${path}`, { ...options, headers });
  return { response, data: await response.json().catch(() => ({})) };
}

before(async () => {
  serverProcess = spawn(process.execPath, ['server.mjs'], { cwd: process.cwd(), env: childEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  let startupError = '';
  serverProcess.stderr.setEncoding('utf8').on('data', (chunk) => { startupError += chunk; });
  const deadline = Date.now() + 15000;
  for (;;) {
    if (serverProcess.exitCode !== null) throw new Error(`Server exited with ${serverProcess.exitCode}\n${startupError}`);
    try { if ((await fetch(`${origin}/api/health`)).ok) break; } catch { /* Chờ server mở cổng. */ }
    if (Date.now() > deadline) throw new Error(`Server did not start in time\n${startupError}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  vyToken = (await request('/api/user/login', { method: 'POST', body: JSON.stringify(credentials.vy) })).data.token;
  adminToken = (await request('/api/admin/login', { method: 'POST', body: JSON.stringify(credentials.admin) })).data.token;
});

after(() => {
  if (serverProcess && serverProcess.exitCode === null) serverProcess.kill();
});

test('mọi API điểm danh đều từ chối người chưa đăng nhập', async () => {
  for (const [method, path, body] of [
    ['GET', '/api/attendance'],
    ['PUT', '/api/attendance/settings', { enabled: false }],
    ['POST', '/api/attendance/test', { slot: 'checkin' }],
    ['POST', '/api/attendance/ack', { slot: 'checkin', action: 'done' }]
  ]) {
    const { response } = await request(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(response.status, 401, `${method} ${path}`);
  }
});

test('Vy xem được tổng quan: mốc 07:30, 16:30 và buổi tối chưa đặt giờ, lịch sử 7 ngày, bật sẵn', async () => {
  const { response, data } = await request('/api/attendance', { token: vyToken });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(data.slots.map((slot) => slot.time), ['07:30', '16:30', '']);
  assert.equal(data.slots[2].display, 'unset');
  assert.equal(data.history.length, 7);
  assert.equal(data.settings.enabled, true);
  assert.equal(data.pushSubscribed, false, 'chưa đăng ký thiết bị nào');
  assert.equal(data.dateKey, attendanceDateKey(data.serverNowMs));
  assert.equal(data.ringRepeatMinutes, 2);
});

test('tài khoản quản trị có thiết lập riêng, mặc định tắt', async () => {
  const { data } = await request('/api/attendance', { token: adminToken });
  assert.equal(data.settings.enabled, false);
  const vy = await request('/api/attendance', { token: vyToken });
  assert.equal(vy.data.settings.enabled, true, 'thiết lập của hai tài khoản không lẫn vào nhau');
});

test('lưu thiết lập: chỉ nhận boolean, từ chối thân yêu cầu sai kiểu, không ảnh hưởng tài khoản kia', async () => {
  const saved = await request('/api/attendance/settings', { method: 'PUT', token: vyToken, body: JSON.stringify({ checkoutEnabled: false, enabled: 'x', hack: true }) });
  assert.equal(saved.response.status, 200);
  assert.equal(saved.data.settings.checkoutEnabled, false);
  assert.equal(saved.data.settings.enabled, true);
  assert.equal('hack' in saved.data.settings, false);
  const array = await request('/api/attendance/settings', { method: 'PUT', token: vyToken, body: JSON.stringify([1, 2]) });
  assert.equal(array.response.status, 400);
  const adminView = await request('/api/attendance', { token: adminToken });
  assert.equal(adminView.data.settings.checkoutEnabled, true);
  await request('/api/attendance/settings', { method: 'PUT', token: vyToken, body: JSON.stringify({ checkoutEnabled: true }) });
});

test('mốc buổi tối: đặt giờ, xóa giờ, giờ sai bị bỏ qua; chấm công buổi tối được ghi nhận', async () => {
  const set = await request('/api/attendance/settings', { method: 'PUT', token: vyToken, body: JSON.stringify({ eveningTime: '21:30' }) });
  assert.equal(set.response.status, 200);
  assert.equal(set.data.settings.eveningTime, '21:30');
  const view = await request('/api/attendance', { token: vyToken });
  assert.equal(view.data.slots[2].time, '21:30');
  assert.notEqual(view.data.slots[2].display, 'unset');
  const bad = await request('/api/attendance/settings', { method: 'PUT', token: vyToken, body: JSON.stringify({ eveningTime: '24:10' }) });
  assert.equal(bad.data.settings.eveningTime, '21:30');
  const cleared = await request('/api/attendance/settings', { method: 'PUT', token: vyToken, body: JSON.stringify({ eveningTime: '' }) });
  assert.equal(cleared.data.settings.eveningTime, '');
  const done = await request('/api/attendance/ack', { method: 'POST', token: vyToken, body: JSON.stringify({ slot: 'evening', action: 'done' }) });
  assert.equal(done.response.status, 200);
  assert.equal((await request('/api/attendance', { token: vyToken })).data.history[0].evening, 'done');
});

test('bấm Đã chấm công bằng phiên đăng nhập: ghi nhận, lặp lại vẫn ổn, báo lại sau khi xong bị từ chối', async () => {
  const bad = await request('/api/attendance/ack', { method: 'POST', token: vyToken, body: JSON.stringify({ slot: 'checkin', action: 'xóa' }) });
  assert.equal(bad.response.status, 400);
  const wrongSlot = await request('/api/attendance/ack', { method: 'POST', token: vyToken, body: JSON.stringify({ slot: 'lunch', action: 'done' }) });
  assert.equal(wrongSlot.response.status, 400);
  const done = await request('/api/attendance/ack', { method: 'POST', token: vyToken, body: JSON.stringify({ slot: 'checkin', action: 'done' }) });
  assert.equal(done.response.status, 200);
  assert.equal(done.data.status, 'done');
  const again = await request('/api/attendance/ack', { method: 'POST', token: vyToken, body: JSON.stringify({ slot: 'checkin', action: 'done' }) });
  assert.equal(again.response.status, 200);
  assert.equal(again.data.ackedAtMs, done.data.ackedAtMs);
  const snooze = await request('/api/attendance/ack', { method: 'POST', token: vyToken, body: JSON.stringify({ slot: 'checkin', action: 'snooze' }) });
  assert.equal(snooze.response.status, 409);
  const view = await request('/api/attendance', { token: vyToken });
  assert.equal(view.data.slots[0].display, 'done');
  assert.equal(view.data.history[0].checkin, 'done');
  const adminView = await request('/api/attendance', { token: adminToken });
  assert.notEqual(adminView.data.slots[0].display, 'done', 'chấm công của Vy không tính cho tài khoản quản trị');
});

test('nút trên thông báo: token hợp lệ xác nhận được mà không cần đăng nhập; token sai bị từ chối', async () => {
  const dateKey = attendanceDateKey(Date.now());
  const token = signer.create({ role: 'vy', dateKey, slot: 'checkout' });
  const ok = await request('/api/attendance/ack', { method: 'POST', body: JSON.stringify({ token, action: 'done' }) });
  assert.equal(ok.response.status, 200);
  assert.equal((await request('/api/attendance', { token: vyToken })).data.slots[1].display, 'done');
  const tampered = `${token.slice(0, -2)}xx`;
  assert.equal((await request('/api/attendance/ack', { method: 'POST', body: JSON.stringify({ token: tampered, action: 'done' }) })).response.status, 401);
  assert.equal((await request('/api/attendance/ack', { method: 'POST', body: JSON.stringify({ token: 'rác', action: 'done' }) })).response.status, 401);
  const expired = createAckTokenSigner(secret).create({ role: 'vy', dateKey: '2020-01-01', slot: 'checkin' });
  assert.equal((await request('/api/attendance/ack', { method: 'POST', body: JSON.stringify({ token: expired, action: 'done' }) })).response.status, 401);
});

test('BẢO MẬT: token của thông báo không dùng được làm token đăng nhập (kể cả token vai trò quản trị)', async () => {
  const dateKey = attendanceDateKey(Date.now());
  const adminAckToken = signer.create({ role: 'admin', dateKey, slot: 'checkin' });
  for (const path of ['/api/attendance', '/api/schedule', '/api/chat/messages?role=admin', '/api/session']) {
    const { response } = await request(path, { token: adminAckToken });
    assert.equal(response.status, 401, `${path} không được chấp nhận token điểm danh`);
  }
});

test('BẢO MẬT: token đăng nhập không dùng được làm token xác nhận', async () => {
  const { response } = await request('/api/attendance/ack', { method: 'POST', body: JSON.stringify({ token: adminToken, action: 'done' }) });
  assert.equal(response.status, 401);
});

test('thử báo thức: chạy được khi chưa có thiết bị, và giới hạn tần suất', async () => {
  const first = await request('/api/attendance/test', { method: 'POST', token: vyToken, body: JSON.stringify({ slot: 'checkout' }) });
  assert.equal(first.response.status, 200);
  assert.equal(first.data.sent, 0);
  const second = await request('/api/attendance/test', { method: 'POST', token: vyToken, body: JSON.stringify({ slot: 'checkout' }) });
  assert.equal(second.response.status, 429);
  const adminFirst = await request('/api/attendance/test', { method: 'POST', token: adminToken, body: '{}' });
  assert.equal(adminFirst.response.status, 200, 'giới hạn tính riêng theo tài khoản');
});

test('mã nguồn: service worker xử lý thông báo điểm danh và trang có khung báo thức', async () => {
  const [sw, html] = await Promise.all([readFile('public/sw.js', 'utf8'), readFile('index.html', 'utf8')]);
  assert.match(sw, /payload\.type === 'attendance'/);
  assert.match(sw, /requireInteraction: true/);
  assert.match(sw, /\/api\/attendance\/ack/);
  assert.match(html, /id="attendanceAlarm"/);
  assert.match(html, /data-attendance-mount="vy"/);
  assert.match(html, /data-attendance-mount="admin"/);
});
