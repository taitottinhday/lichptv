const CACHE_NAME = 'lich-cua-vy-v28';
// Ảnh nền riêng tư do photo-wall.js tự quản lý, không xóa khi đổi phiên bản app.
const PHOTO_CACHE_NAME = 'lich-cua-vy-photos-v1';
const OFFLINE_ASSET_EXTENSIONS = new Set(['.css', '.html', '.ico', '.jpeg', '.jpg', '.js', '.json', '.png', '.svg', '.txt', '.webmanifest', '.woff2']);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const response = await fetch('/offline-precache.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('Không tải được danh sách tài nguyên offline.');
    const payload = await response.json();
    const files = Array.isArray(payload.files) ? payload.files : [];
    const cache = await caches.open(CACHE_NAME);
    const shell = ['/', '/index.html', '/app-icon.jpg?v=2', ...files];
    await cache.addAll([...new Set(shell)]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE_NAME && key !== PHOTO_CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function fetchWithTimeout(request, timeoutMs = 2500) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleNavigation(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetchWithTimeout(request);
    if (response.ok) {
      await cache.put(request, response.clone());
      return response;
    }
  } catch {
    // Khi mất mạng hoặc mạng yếu, dùng trang app đã được lưu trước đó.
  }
  return (await cache.match(request, { ignoreSearch: true }))
    || (await cache.match('/index.html'))
    || (await cache.match('/'))
    || Response.error();
}

async function handleStaticAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

// Lời và mốc thời gian có thể được canh lại giữa hai lần deploy: lấy bản mới trên mạng trước,
// mất mạng (hoặc mạng quá yếu) thì dùng bản đã lưu.
async function handleLyricsAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetchWithTimeout(request);
    // Không có file thì server trả trang mặc định (HTML): xóa bản cũ để không dùng mốc đã bị gỡ.
    if (/text\/html/i.test(response.headers.get('content-type') || '')) {
      await cache.delete(request, { ignoreSearch: true });
      return response;
    }
    if (response.ok) {
      await cache.put(request, response.clone());
      return response;
    }
  } catch {
    // Mất mạng: dùng bản đã lưu.
  }
  return (await cache.match(request, { ignoreSearch: true })) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (url.pathname.startsWith('/lyrics-sync/') || url.pathname.startsWith('/lyrics/')) {
    event.respondWith(handleLyricsAsset(request));
    return;
  }

  const extension = url.pathname.slice(url.pathname.lastIndexOf('.')).toLowerCase();
  if (OFFLINE_ASSET_EXTENSIONS.has(extension) || (url.pathname.startsWith('/alarms/') && extension === '.mp3')) {
    event.respondWith(handleStaticAsset(request));
  }
});

async function showAttendanceNotification(payload) {
  const canUseActions = typeof Notification !== 'undefined' && Number(Notification.maxActions) >= 2;
  const baseTag = payload.tag || 'attendance';
  // iPhone không kêu lại khi thông báo mới trùng tag: gỡ cái cũ rồi hiện với tag mới để lần nào cũng reo.
  const earlier = await self.registration.getNotifications().catch(() => []);
  earlier.filter((item) => item.tag.startsWith(baseTag)).forEach((item) => item.close());
  await self.registration.showNotification(payload.title || '⏰ Đến giờ điểm danh', {
    body: payload.body || 'Vy ơi, nhớ chấm công nha!',
    tag: `${baseTag}-${payload.ring || 1}`,
    renotify: true,
    requireInteraction: true,
    silent: false,
    icon: '/app-icon.jpg?v=2',
    badge: '/app-icon.jpg?v=2',
    vibrate: Array.isArray(payload.vibrate) ? payload.vibrate : [600, 200, 600, 200, 600, 200, 900],
    actions: canUseActions && Array.isArray(payload.actions) ? payload.actions.slice(0, 2) : [],
    data: {
      url: payload.url || '/?attendance=checkin',
      attendance: { slot: payload.slot, dateKey: payload.dateKey, ackToken: payload.ackToken || '', test: payload.test === true, ring: payload.ring || 1 }
    }
  });
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  windows.forEach((client) => client.postMessage({
    type: 'attendance-ring', slot: payload.slot, dateKey: payload.dateKey, ring: payload.ring || 1, test: payload.test === true
  }));
}

async function ackAttendanceFromNotification(info, action) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const notify = (ok) => windows.forEach((client) => client.postMessage({ type: 'attendance-ack', slot: info.slot, dateKey: info.dateKey, action, ok }));
  if (info.test) { notify(true); return; }
  try {
    const response = await fetch('/api/attendance/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: info.ackToken, action })
    });
    // 409: mốc này đã xong/bỏ lỡ từ trước, coi như đã xử lý.
    if (!response.ok && response.status !== 409) throw new Error(`HTTP ${response.status}`);
    notify(true);
  } catch {
    // Không xác nhận được (mất mạng...): giữ chuông bằng một thông báo yêu cầu mở app.
    await self.registration.showNotification('⚠️ Chưa xác nhận được điểm danh', {
      body: 'Mở app và bấm “Đã chấm công” để tắt chuông nha Vy ơi.',
      tag: `attendance-${info.dateKey}-${info.slot}`,
      renotify: true,
      requireInteraction: true,
      icon: '/app-icon.jpg?v=2',
      data: { url: `/?attendance=${info.slot}`, attendance: info }
    });
    notify(false);
  }
}

self.addEventListener('push', (event) => {
  const payload = event.data ? event.data.json() : {};
  if (payload.type === 'attendance') {
    event.waitUntil(showAttendanceNotification(payload));
    return;
  }
  const incomingCall = payload.incomingCall === true;
  event.waitUntil(self.registration.showNotification(payload.title || 'Lịch của Vy 🌷', {
    body: payload.body || 'Vy ơi, kiểm tra lịch làm việc nha.',
    tag: payload.tag || 'lich-cua-vy',
    icon: payload.icon || '/app-icon.jpg?v=2',
    badge: payload.badge || '/app-icon.jpg?v=2',
    requireInteraction: incomingCall,
    renotify: incomingCall,
    silent: false,
    vibrate: incomingCall ? (payload.vibrate || [450, 180, 450, 180, 800]) : undefined,
    actions: incomingCall ? [{ action: 'accept', title: 'Nhận' }, { action: 'decline', title: 'Từ chối' }] : [],
    data: { url: payload.url || '/', incomingCall, callerRole: payload.callerRole, callType: payload.callType }
  }).then(() => incomingCall
    ? self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => windows.forEach((client) => client.postMessage({
      type: 'incoming-call',
      role: payload.callerRole === 'admin' ? 'vy' : 'admin',
      callType: payload.callType === 'voice' ? 'voice' : 'video',
      url: payload.url || '/'
    })))
    : undefined));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const attendanceInfo = event.notification.data?.attendance;
  if (attendanceInfo && (event.action === 'done' || event.action === 'snooze')) {
    event.waitUntil(ackAttendanceFromNotification(attendanceInfo, event.action));
    return;
  }
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  if (event.notification.data?.incomingCall && event.action) target.searchParams.set('callAction', event.action);
  const targetUrl = target.href;
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
    const existing = windows.find((client) => client.url.startsWith(self.location.origin));
    if (!existing) return clients.openWindow(targetUrl);
    await existing.focus();
    if (typeof existing.navigate === 'function') {
      try {
        await existing.navigate(targetUrl);
        return existing;
      } catch {
        // Dùng postMessage nếu trình duyệt không cho service worker điều hướng trực tiếp.
      }
    }
    existing.postMessage({ type: 'notification-navigation', url: targetUrl, action: event.action || '' });
    return existing;
  }));
});
