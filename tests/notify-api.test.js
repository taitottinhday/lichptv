// Kiểm thử các API mới với server thật: thông báo đẩy (giải mã đúng nội dung máy kia nhận),
// chuông cuộc gọi / cuộc gọi nhỡ, vị trí hai người và địa điểm đã lưu.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import webpush from 'web-push';

const port = 22000 + Math.floor(Math.random() * 20000);
const origin = `http://127.0.0.1:${port}`;
const credentials = {
  vy: { username: 'vy-test-user', password: 'vy-test-password-123' },
  admin: { username: 'admin-test-user', password: 'admin-test-password-123' }
};
const vapid = webpush.generateVAPIDKeys();
const childEnv = {
  ...process.env,
  NODE_ENV: 'test',
  PORT: String(port),
  DATABASE_URL: '',
  SUPABASE_URL: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  SUPABASE_SECRET_KEY: '',
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
  LIVEKIT_URL: 'wss://livekit.test.local',
  LIVEKIT_API_KEY: 'test-key',
  LIVEKIT_API_SECRET: 'test-secret-only-for-tests-0123456789abcdef',
  GEOCODING: 'off',
  VY_USERNAME: credentials.vy.username,
  VY_PASSWORD: credentials.vy.password,
  ADMIN_USERNAME: credentials.admin.username,
  ADMIN_PASSWORD: credentials.admin.password,
  ADMIN_SESSION_SECRET: 'notify-api-test-only-secret-0123456789'
};

let serverProcess;
let token = {};
const pushes = [];
const devices = new Map();

function createDevice(name) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const device = {
    ecdh,
    auth: randomBytes(16),
    subscription: null
  };
  device.subscription = {
    endpoint: `https://push.test.local/${name}`,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: device.auth.toString('base64url') }
  };
  devices.set(`/${name}`, device);
  return device;
}

// Giải mã theo RFC 8291 (aes128gcm), đúng như trình duyệt trên máy nhận làm.
function decryptPush(message) {
  const device = devices.get(message.path);
  const body = Buffer.from(message.body, 'base64');
  const salt = body.subarray(0, 16);
  const keyLength = body[20];
  const serverKey = body.subarray(21, 21 + keyLength);
  const encrypted = body.subarray(21 + keyLength);
  const shared = device.ecdh.computeSecret(serverKey);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), device.ecdh.getPublicKey(), serverKey]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, device.auth, info, 32));
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const decipher = createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAuthTag(encrypted.subarray(-16));
  let plain = Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]);
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 0) end -= 1;
  plain = plain.subarray(0, end - 1);
  return JSON.parse(plain.toString('utf8'));
}

async function request(path, { as, method = 'GET', body } = {}) {
  const headers = {};
  if (as) headers.Authorization = `Bearer ${token[as]}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${origin}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

// Đợi thông báo tới dịch vụ push giả (IPC từ server về tiến trình test).
async function takePushes(expected = 1) {
  const deadline = Date.now() + 3000;
  while (pushes.length < expected && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  await new Promise((resolve) => setTimeout(resolve, 60));
  return pushes.splice(0).map((message) => ({ path: message.path, headers: message.headers, payload: decryptPush(message) }));
}

before(async () => {
  serverProcess = spawn(process.execPath, ['--import', './tests/helpers/fake-push.mjs', 'server.mjs'], {
    cwd: process.cwd(), env: childEnv, stdio: ['ignore', 'ignore', 'pipe', 'ipc']
  });
  let startupError = '';
  serverProcess.stderr.setEncoding('utf8').on('data', (chunk) => { startupError += chunk; });
  serverProcess.on('message', (message) => { if (message?.type === 'push') pushes.push(message); });
  const deadline = Date.now() + 15000;
  for (;;) {
    if (serverProcess.exitCode !== null) throw new Error(`Server exited with ${serverProcess.exitCode}\n${startupError}`);
    try { if ((await fetch(`${origin}/api/health`)).ok) break; } catch { /* Chờ server mở cổng. */ }
    if (Date.now() > deadline) throw new Error(`Server did not start in time\n${startupError}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  token = {
    vy: (await request('/api/user/login', { method: 'POST', body: credentials.vy })).data.token,
    admin: (await request('/api/admin/login', { method: 'POST', body: credentials.admin })).data.token
  };
});

after(() => {
  if (serverProcess && serverProcess.exitCode === null) serverProcess.kill();
});

test('mọi API mới đều từ chối người chưa đăng nhập', async () => {
  for (const [method, path] of [
    ['GET', '/api/location'], ['POST', '/api/location'], ['DELETE', '/api/location'], ['POST', '/api/location/ping'],
    ['GET', '/api/places'], ['POST', '/api/places'], ['DELETE', '/api/places/1'],
    ['GET', '/api/call/state'], ['POST', '/api/call/end'],
    ['GET', '/api/push/status'], ['POST', '/api/push/test']
  ]) {
    const { status } = await request(path, { method, ...(method === 'GET' || method === 'DELETE' ? {} : { body: {} }) });
    assert.equal(status, 401, `${method} ${path}`);
  }
});

test('đăng ký thông báo: lần đầu có lời chào, tự đăng ký lại (silent) thì im lặng', async () => {
  const vyPhone = createDevice('vy-phone');
  const adminPhone = createDevice('admin-phone');
  assert.equal((await request('/api/push/subscribe', { as: 'vy', method: 'POST', body: { subscription: vyPhone.subscription, role: 'vy' } })).status, 201);
  let received = await takePushes(1);
  assert.equal(received.length, 1);
  assert.match(received[0].payload.title, /nhắc lịch cho Vy/);
  assert.equal((await request('/api/push/subscribe', { as: 'admin', method: 'POST', body: { subscription: adminPhone.subscription, role: 'admin', silent: true } })).status, 201);
  received = await takePushes(0);
  assert.equal(received.length, 0, 'silent thì không gửi lời chào');
  const status = await request('/api/push/status', { as: 'vy' });
  assert.deepEqual(status.data, { configured: true, mine: 1, partner: 1 });
});

test('gửi thử thông báo tới máy người kia và giới hạn tần suất', async () => {
  const first = await request('/api/push/test', { as: 'vy', method: 'POST', body: { target: 'partner' } });
  assert.equal(first.status, 200);
  assert.equal(first.data.delivered, 1);
  const [received] = await takePushes(1);
  assert.equal(received.path, '/admin-phone');
  assert.match(received.payload.title, /Vy đang thử thông báo/);
  assert.equal(received.headers.Urgency, 'high');
  assert.equal((await request('/api/push/test', { as: 'vy', method: 'POST', body: { target: 'partner' } })).status, 429);
  const self = await request('/api/push/test', { as: 'vy', method: 'POST', body: { target: 'me' } });
  assert.equal(self.data.delivered, 1, 'thử trên máy này có giới hạn riêng');
  assert.equal((await takePushes(1))[0].path, '/vy-phone');
});

test('thiết bị đã gỡ app (410) bị xóa khỏi danh sách', async () => {
  const oldPhone = createDevice('gone-old-phone');
  await request('/api/push/subscribe', { as: 'admin', method: 'POST', body: { subscription: oldPhone.subscription, silent: true } });
  assert.equal((await request('/api/push/status', { as: 'vy' })).data.partner, 2);
  const chat = await request('/api/chat/messages', { as: 'vy', method: 'POST', body: { content: 'thử máy cũ' } });
  assert.equal(chat.data.notified, 1, 'chỉ tính máy nhận được');
  await takePushes(2);
  assert.equal((await request('/api/push/status', { as: 'vy' })).data.partner, 1);
});

test('tin nhắn: máy kia nhận đúng nội dung; lịch sử cuộc gọi không bắn thông báo dạng mã thô', async () => {
  const sent = await request('/api/chat/messages', { as: 'admin', method: 'POST', body: { content: 'Anh nhớ em 💗' } });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.notified, 1);
  const [received] = await takePushes(1);
  assert.equal(received.path, '/vy-phone');
  assert.equal(received.payload.body, 'Anh: Anh nhớ em 💗');
  assert.equal(received.payload.url, '/?section=vy-chat');

  const history = await request('/api/chat/messages', { as: 'admin', method: 'POST', body: { content: '__lich_call__:{"callType":"video","duration":61,"status":"ended"}' } });
  assert.equal(history.status, 201);
  assert.equal((await takePushes(0)).length, 0);
});

test('gọi video: đổ chuông máy kia, người gọi cúp trước khi bắt máy thì thành cuộc gọi nhỡ', async () => {
  const call = await request('/api/livekit/token', { as: 'admin', method: 'POST', body: { callType: 'video', announce: true } });
  assert.equal(call.status, 200);
  assert.ok(call.data.callId);
  assert.equal(call.data.answered, false);
  assert.equal(call.data.notified, 1);
  const [ring] = await takePushes(1);
  assert.equal(ring.path, '/vy-phone');
  assert.equal(ring.payload.incomingCall, true);
  assert.equal(ring.payload.tag, 'call');
  assert.equal(ring.headers.TTL, 45);
  assert.equal(ring.headers.Urgency, 'high');
  assert.equal(ring.headers.Topic, 'call');

  const seenByVy = await request('/api/chat/messages?role=vy', { as: 'vy' });
  assert.equal(seenByVy.data.call.status, 'ringing', 'mở app là thấy cuộc gọi đến dù không bấm thông báo');
  assert.equal(seenByVy.data.call.callerRole, 'admin');

  const ended = await request('/api/call/end', { as: 'admin', method: 'POST', body: { outcome: 'cancelled', callId: call.data.callId } });
  assert.deepEqual(ended.data, { ok: true, recorded: true });
  const [missed] = await takePushes(1);
  assert.equal(missed.path, '/vy-phone');
  assert.match(missed.payload.title, /Cuộc gọi nhỡ từ Anh/);
  const chat = await request('/api/chat/messages?role=vy', { as: 'vy' });
  const last = chat.data.messages.at(-1);
  assert.equal(last.sender_role, 'admin');
  assert.match(last.content, /"status":"missed"/);
  assert.equal(chat.data.call.status, 'missed');

  const again = await request('/api/call/end', { as: 'admin', method: 'POST', body: { outcome: 'missed', callId: call.data.callId } });
  assert.equal(again.data.recorded, false, 'không ghi trùng');
});

test('gọi thoại: người nghe từ chối thì người gọi thấy trạng thái, chỉ ghi một dòng lịch sử', async () => {
  const before = (await request('/api/chat/messages?role=vy', { as: 'vy' })).data.messages.length;
  const call = await request('/api/livekit/token', { as: 'vy', method: 'POST', body: { callType: 'voice' } });
  await takePushes(1);
  const declined = await request('/api/call/end', { as: 'admin', method: 'POST', body: { outcome: 'declined', callId: call.data.callId } });
  assert.equal(declined.data.recorded, true);
  const state = await request('/api/call/state', { as: 'vy' });
  assert.equal(state.data.call.status, 'declined');
  await request('/api/call/end', { as: 'vy', method: 'POST', body: { outcome: 'declined', callId: call.data.callId } });
  const messages = (await request('/api/chat/messages?role=vy', { as: 'vy' })).data.messages;
  assert.equal(messages.length, before + 1);
  assert.match(messages.at(-1).content, /"status":"declined"/);
  assert.equal((await takePushes(0)).length, 0, 'bị từ chối thì không báo nhỡ');
});

test('người nghe bấm nhận, hoặc hai người cùng gọi nhau: không còn đổ chuông', async () => {
  const call = await request('/api/livekit/token', { as: 'admin', method: 'POST', body: { callType: 'video' } });
  await takePushes(1);
  const accept = await request('/api/livekit/token', { as: 'vy', method: 'POST', body: { callType: 'video', announce: false } });
  assert.equal(accept.data.callId, call.data.callId);
  assert.equal((await request('/api/call/state', { as: 'admin' })).data.call.status, 'answered');

  const first = await request('/api/livekit/token', { as: 'vy', method: 'POST', body: { callType: 'video' } });
  await takePushes(1);
  const mutual = await request('/api/livekit/token', { as: 'admin', method: 'POST', body: { callType: 'video' } });
  assert.equal(mutual.data.answered, true);
  assert.equal(mutual.data.callId, first.data.callId);
  assert.equal((await takePushes(0)).length, 0, 'không đổ chuông ngược lại');
});

test('vị trí: hai người thấy nhau, khoảng cách, tên địa điểm đã lưu và tắt chia sẻ', async () => {
  assert.equal((await request('/api/location', { as: 'vy', method: 'POST', body: { latitude: 'x', longitude: 2 } })).status, 400);
  assert.equal((await request('/api/location', { as: 'vy', method: 'POST', body: { latitude: 200, longitude: 2 } })).status, 400);

  const mine = await request('/api/location', { as: 'vy', method: 'POST', body: { latitude: 21.0285, longitude: 105.8542, accuracy: 12 } });
  assert.equal(mine.status, 200);
  assert.equal(mine.data.me.latitude, 21.0285);
  assert.equal(mine.data.partner, null);
  assert.equal(mine.data.distanceMeters, null);

  const both = await request('/api/location', { as: 'admin', method: 'POST', body: { latitude: 21.0385, longitude: 105.8542, accuracy: 8 } });
  assert.equal(both.data.partner.latitude, 21.0285);
  assert.ok(both.data.distanceMeters > 1090 && both.data.distanceMeters < 1130, `khoảng cách ${both.data.distanceMeters} m`);

  const place = await request('/api/places', { as: 'admin', method: 'POST', body: { name: 'Nhà Vy', address: 'Số 5, ngõ 12 Hàng Bài', latitude: 21.0286, longitude: 105.8542 } });
  assert.equal(place.status, 201);
  const view = await request('/api/location', { as: 'admin' });
  assert.equal(view.data.partner.place.name, 'Nhà Vy');
  assert.equal(view.data.partner.place.address, 'Số 5, ngõ 12 Hàng Bài');
  assert.equal(view.data.me.place, null);
  assert.equal((await request('/api/places', { as: 'vy' })).data.places.length, 1, 'người kia cũng thấy địa điểm');
  assert.equal((await request('/api/places', { as: 'vy', method: 'POST', body: { name: '', latitude: 1, longitude: 1 } })).status, 400);
  assert.equal((await request(`/api/places/${place.data.place.id}`, { as: 'vy', method: 'DELETE' })).status, 200);
  assert.equal((await request(`/api/places/${place.data.place.id}`, { as: 'vy', method: 'DELETE' })).status, 404);

  const off = await request('/api/location', { as: 'vy', method: 'DELETE' });
  assert.equal(off.data.me, null);
  assert.equal((await request('/api/location', { as: 'admin' })).data.partner, null, 'tắt chia sẻ thì bên kia không còn thấy');
});

test('nhờ người kia cập nhật vị trí: gửi thông báo và chỉ một lần mỗi phút', async () => {
  const ping = await request('/api/location/ping', { as: 'admin', method: 'POST', body: {} });
  assert.equal(ping.data.delivered, 1);
  const [received] = await takePushes(1);
  assert.equal(received.path, '/vy-phone');
  assert.equal(received.payload.url, '/?section=location');
  assert.equal((await request('/api/location/ping', { as: 'admin', method: 'POST', body: {} })).status, 429);
});
