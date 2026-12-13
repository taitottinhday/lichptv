// Thẻ "Tụi mình đang ở đâu": vị trí hai người, địa chỉ chi tiết, khoảng cách và bản đồ.
// Chỉ gửi vị trí khi người dùng đã bấm "Bật chia sẻ" trên máy này và đang mở app.
import { distanceMeters } from './location-service.js';

const SHARE_KEY = 'lich-cua-vy-share-location:';
const POLL_MS = 20_000;
const SEND_EVERY_MS = 60_000;
const SEND_AFTER_METERS = 25;
const STALE_MS = 10 * 60_000;

export function formatDistance(meters) {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '';
  if (meters < 60) return 'Đang ở cạnh nhau 💞';
  if (meters < 1000) return `Cách nhau ${Math.round(meters / 10) * 10} m`;
  const km = meters / 1000;
  return `Cách nhau ${km.toLocaleString('vi-VN', { maximumFractionDigits: km < 20 ? 1 : 0 })} km`;
}

export function formatAge(milliseconds) {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return 'vừa xong';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} phút trước`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} giờ trước`;
  return `${Math.floor(seconds / 86400)} ngày trước`;
}

function directionsUrl({ latitude, longitude }) {
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent);
  return apple
    ? `https://maps.apple.com/?daddr=${latitude},${longitude}`
    : `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));

export function createLocationCard({ mount, role, getHeaders, showToast = () => {}, onUnauthorized = () => {} }) {
  if (!mount) return { start() {}, stop() {}, focus() {} };
  const partnerName = role === 'admin' ? 'Vy' : 'anh';
  const PartnerName = role === 'admin' ? 'Vy' : 'Anh';
  const myInitial = role === 'admin' ? 'Anh' : 'Vy';
  const partnerInitial = role === 'admin' ? 'Vy' : 'Anh';

  mount.innerHTML = `
    <header class="loc-head">
      <div>
        <p class="loc-kicker">📍 TỤI MÌNH ĐANG Ở ĐÂU</p>
        <h2 class="loc-distance" data-loc-distance>Đang tìm hai đứa…</h2>
      </div>
      <button type="button" class="loc-refresh" data-loc="refresh" aria-label="Cập nhật vị trí ngay">↻</button>
    </header>
    <div class="loc-people">
      <article class="loc-person is-me" data-loc-person="me"></article>
      <article class="loc-person is-partner" data-loc-person="partner"></article>
    </div>
    <div class="loc-map" data-loc-map hidden></div>
    <div class="loc-actions">
      <button type="button" class="loc-button is-primary" data-loc="share">Bật chia sẻ vị trí</button>
      <button type="button" class="loc-button" data-loc="ping">🙏 Nhờ ${escapeHtml(partnerName)} cập nhật</button>
      <button type="button" class="loc-button" data-loc="save">⭐ Lưu chỗ này</button>
      <button type="button" class="loc-button" data-loc="expand" hidden>⤢ Phóng to bản đồ</button>
    </div>
    <form class="loc-save-form" data-loc-save hidden>
      <label>Tên địa điểm<input name="name" maxlength="60" placeholder="Nhà Vy, Công ty anh…" required></label>
      <label>Địa chỉ chi tiết<input name="address" maxlength="200" placeholder="Số nhà, ngõ, phố…"></label>
      <div class="loc-save-row">
        <label>Vị trí của<select name="who"><option value="me">mình</option><option value="partner">${escapeHtml(partnerName)}</option></select></label>
        <label>Bán kính<select name="radius"><option value="50">50 m</option><option value="80" selected>80 m</option><option value="150">150 m</option><option value="300">300 m</option></select></label>
      </div>
      <div class="loc-save-row"><button type="submit" class="loc-button is-primary">Lưu địa điểm</button><button type="button" class="loc-button" data-loc="cancel-save">Hủy</button></div>
    </form>
    <details class="loc-places" data-loc-places hidden><summary>Địa điểm đã lưu</summary><ul></ul></details>
    <p class="loc-status" data-loc-status role="status" aria-live="polite"></p>
    <p class="loc-note">Vị trí chỉ cập nhật khi app đang mở (web không chạy ngầm được trên iPhone). Chỉ hai tài khoản trong app xem được. Địa chỉ lấy từ bản đồ nên có thể thiếu số nhà, hãy lưu địa điểm để hiện đúng tên.</p>`;

  const element = (selector) => mount.querySelector(selector);
  const mapElement = element('[data-loc-map]');
  const saveForm = element('[data-loc-save]');
  const statusElement = element('[data-loc-status]');

  let running = false;
  let generation = 0;
  let data = null;
  let places = [];
  let pollTimer = null;
  let watchId = null;
  let lastSent = null;
  let geoError = '';
  let Leaflet = null;
  let leafletPromise = null;
  let map = null;
  let layers = null;
  let zoomControl = null;
  let expanded = false;
  let lastFitKey = '';
  let resizeObserver = null;

  const sharing = () => localStorage.getItem(SHARE_KEY + role) === '1';
  const setStatus = (message) => { statusElement.textContent = message || ''; };

  async function api(path, { method = 'GET', body } = {}) {
    const headers = getHeaders(body ? { 'Content-Type': 'application/json' } : {});
    const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    if (response.status === 401) { onUnauthorized(); throw new Error('Phiên đăng nhập đã hết hạn.'); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Máy chủ chưa phản hồi.');
    return result;
  }

  async function refresh() {
    const current = generation;
    const result = await api('/api/location');
    if (current !== generation) return;
    data = result;
    render();
  }

  async function loadPlaces() {
    const current = generation;
    const result = await api('/api/places');
    if (current !== generation) return;
    places = result.places || [];
    renderPlaces();
  }

  async function send(point) {
    lastSent = { ...point, at: Date.now() };
    const current = generation;
    try {
      const result = await api('/api/location', { method: 'POST', body: point });
      if (current !== generation || !sharing()) return;
      data = result;
      render();
      if (statusElement.textContent.startsWith('Đang')) setStatus('');
    } catch (error) {
      lastSent = null;
      setStatus(`Chưa gửi được vị trí: ${error.message}`);
    }
  }

  function onPosition(position, force = false) {
    if (!running || !sharing()) return;
    if (geoError) { geoError = ''; setStatus(''); }
    const { latitude, longitude, accuracy } = position.coords;
    const moved = lastSent ? distanceMeters(lastSent, { latitude, longitude }) : Infinity;
    // Lần đo chính xác hơn hẳn (ví dụ GPS vừa bắt được) cũng đáng gửi lại.
    const sharper = lastSent && accuracy < lastSent.accuracy * 0.5;
    if (force || moved > SEND_AFTER_METERS || sharper || Date.now() - lastSent.at > SEND_EVERY_MS) send({ latitude, longitude, accuracy });
  }

  function onGeoError(error) {
    if (error.code === 1) {
      localStorage.setItem(SHARE_KEY + role, '0');
      stopWatching();
      geoError = 'Bạn đang chặn quyền vị trí. Trên iPhone: Cài đặt › Quyền riêng tư & Bảo mật › Dịch vụ định vị › bật cho Safari (hoặc app đã ghim), rồi bấm Bật chia sẻ lại.';
    } else {
      geoError = error.code === 3 ? 'Lấy vị trí hơi lâu, đang thử lại…' : 'Chưa lấy được vị trí, thử ra chỗ thoáng hơn nha.';
    }
    setStatus(geoError);
    render();
  }

  function requestPosition(force = false) {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((position) => onPosition(position, force), onGeoError, { enableHighAccuracy: true, maximumAge: force ? 0 : 15_000, timeout: 20_000 });
  }

  function startWatching() {
    if (!navigator.geolocation) {
      geoError = 'Thiết bị này không hỗ trợ định vị.';
      setStatus(geoError);
      return;
    }
    if (watchId !== null) return;
    watchId = navigator.geolocation.watchPosition((position) => onPosition(position), onGeoError, { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 });
  }

  function stopWatching() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  function personHtml(kind, info) {
    const mine = kind === 'me';
    const avatar = `<span class="loc-avatar">${escapeHtml(mine ? myInitial : partnerInitial)}</span>`;
    const title = mine ? 'Mình' : PartnerName;
    if (!info) {
      const reason = mine
        ? (sharing() ? 'Đang lấy vị trí…' : 'Chưa bật chia sẻ trên máy này.')
        : `${PartnerName} chưa chia sẻ vị trí. Nhờ ${partnerName} mở app và bật nha.`;
      return `${avatar}<div class="loc-info"><strong>${escapeHtml(title)}</strong><p class="loc-address is-empty">${escapeHtml(reason)}</p></div>`;
    }
    const age = Math.max(0, Date.parse(data.now) - Date.parse(info.updatedAt));
    const stale = age > STALE_MS;
    const coordinates = `${info.latitude.toFixed(5)}, ${info.longitude.toFixed(5)}`;
    const address = info.place?.address || info.address || `Tọa độ ${coordinates}`;
    const accuracy = info.accuracy ? ` · sai số ±${Math.round(info.accuracy)} m` : '';
    const paused = mine && !sharing() ? ' · đã tắt chia sẻ trên máy này' : '';
    return `${avatar}<div class="loc-info${stale ? ' is-stale' : ''}">
      <strong>${escapeHtml(title)}${info.place ? ` <em class="loc-place">📌 ${escapeHtml(info.place.name)}</em>` : ''}</strong>
      <p class="loc-address">${escapeHtml(address)}</p>
      <p class="loc-meta">${stale ? 'Vị trí cũ · ' : ''}${escapeHtml(formatAge(age))}${escapeHtml(accuracy + paused)}</p>
      ${mine ? '' : `<a class="loc-directions" href="${escapeHtml(directionsUrl(info))}" target="_blank" rel="noopener">🧭 Chỉ đường tới ${escapeHtml(partnerName)}</a>`}
    </div>`;
  }

  function render() {
    if (!running) return;
    const me = data?.me || null;
    const partner = data?.partner || null;
    element('[data-loc-person="me"]').innerHTML = personHtml('me', me);
    element('[data-loc-person="partner"]').innerHTML = personHtml('partner', partner);
    const distance = element('[data-loc-distance]');
    if (data?.distanceMeters !== null && data?.distanceMeters !== undefined) distance.textContent = formatDistance(data.distanceMeters);
    else if (!data) distance.textContent = 'Đang tìm hai đứa…';
    else distance.textContent = me || partner ? 'Chờ thêm vị trí để đo khoảng cách' : 'Bật chia sẻ để thấy nhau nha';
    const share = element('[data-loc="share"]');
    share.textContent = sharing() ? 'Tắt chia sẻ vị trí' : 'Bật chia sẻ vị trí';
    share.classList.toggle('is-primary', !sharing());
    element('[data-loc="save"]').hidden = !me && !partner;
    element('[data-loc="expand"]').hidden = !me && !partner;
    updateMap(me, partner);
  }

  function renderPlaces() {
    const details = element('[data-loc-places]');
    details.hidden = !places.length;
    details.querySelector('summary').textContent = `Địa điểm đã lưu (${places.length})`;
    details.querySelector('ul').innerHTML = places.map((place) => `<li><div><strong>📌 ${escapeHtml(place.name)}</strong><span>${escapeHtml(place.address || `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`)}</span></div><button type="button" data-loc-delete="${escapeHtml(place.id)}" aria-label="Xóa ${escapeHtml(place.name)}">×</button></li>`).join('');
  }

  async function loadLeaflet() {
    leafletPromise ||= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([module]) => module.default || module);
    Leaflet = await leafletPromise;
    return Leaflet;
  }

  function setExpanded(value) {
    expanded = value;
    mapElement.classList.toggle('is-expanded', expanded);
    element('[data-loc="expand"]').textContent = expanded ? '⤡ Thu nhỏ bản đồ' : '⤢ Phóng to bản đồ';
    if (!map) return;
    const handlers = [map.dragging, map.touchZoom, map.doubleClickZoom, map.scrollWheelZoom];
    handlers.forEach((handler) => (expanded ? handler.enable() : handler.disable()));
    if (expanded && !zoomControl) zoomControl = Leaflet.control.zoom({ position: 'topright' }).addTo(map);
    if (!expanded && zoomControl) { zoomControl.remove(); zoomControl = null; }
    window.setTimeout(() => { map?.invalidateSize(); lastFitKey = ''; render(); }, 250);
  }

  async function updateMap(me, partner) {
    if (!me && !partner) { mapElement.hidden = true; return; }
    mapElement.hidden = false;
    const current = generation;
    let L;
    try { L = await loadLeaflet(); }
    catch (error) {
      console.warn('Không tải được bản đồ:', error.message);
      mapElement.hidden = true;
      return;
    }
    if (current !== generation || mapElement.hidden) return;
    if (!map) {
      map = L.map(mapElement, { zoomControl: false, dragging: false, touchZoom: false, doubleClickZoom: false, scrollWheelZoom: false });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }).addTo(map);
      layers = L.layerGroup().addTo(map);
      resizeObserver = new ResizeObserver(() => { map?.invalidateSize(); });
      resizeObserver.observe(mapElement);
    }
    layers.clearLayers();
    const points = [];
    const add = (info, kind, label) => {
      const latlng = [info.latitude, info.longitude];
      points.push(latlng);
      const color = kind === 'me' ? '#7b5cff' : '#ff4f81';
      if (info.accuracy > 15) L.circle(latlng, { radius: Math.min(info.accuracy, 2000), color, weight: 1, fillOpacity: 0.1, interactive: false }).addTo(layers);
      L.marker(latlng, {
        icon: L.divIcon({ className: `loc-pin is-${kind}`, html: `<span><b>${escapeHtml(label)}</b></span>`, iconSize: [40, 40], iconAnchor: [20, 40] }),
        title: label,
        zIndexOffset: kind === 'partner' ? 500 : 0
      }).addTo(layers);
    };
    if (me) add(me, 'me', myInitial);
    if (partner) add(partner, 'partner', partnerInitial);
    if (points.length === 2) L.polyline(points, { color: '#ff4f81', weight: 3, dashArray: '6 8', interactive: false }).addTo(layers);
    // Chỉ căn lại khung khi vị trí đổi đáng kể, để không giật khi đang kéo xem bản đồ.
    const fitKey = points.map((point) => point.map((value) => value.toFixed(3)).join(',')).join(';') + expanded;
    if (fitKey !== lastFitKey) {
      lastFitKey = fitKey;
      map.invalidateSize();
      if (points.length === 2) map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 17 });
      else map.setView(points[0], 16);
    }
  }

  async function toggleSharing() {
    if (sharing()) {
      localStorage.setItem(SHARE_KEY + role, '0');
      stopWatching();
      lastSent = null;
      data = await api('/api/location', { method: 'DELETE' });
      render();
      setStatus('Đã tắt chia sẻ, vị trí của bạn đã được xóa khỏi máy chủ.');
      return;
    }
    if (!navigator.geolocation) { setStatus('Thiết bị này không hỗ trợ định vị.'); return; }
    localStorage.setItem(SHARE_KEY + role, '1');
    lastSent = null;
    setStatus('Đang xin quyền vị trí…');
    render();
    requestPosition(true);
    startWatching();
  }

  function openSaveForm() {
    const fill = () => {
      const who = saveForm.elements.who.value;
      const info = who === 'me' ? data?.me : data?.partner;
      saveForm.elements.address.value = info?.address || '';
    };
    saveForm.elements.who.value = data?.me ? 'me' : 'partner';
    saveForm.elements.name.value = '';
    fill();
    saveForm.elements.who.onchange = fill;
    saveForm.hidden = false;
    saveForm.elements.name.focus();
  }

  async function savePlace() {
    const info = saveForm.elements.who.value === 'me' ? data?.me : data?.partner;
    if (!info) { setStatus('Chưa có vị trí để lưu.'); return; }
    const result = await api('/api/places', {
      method: 'POST',
      body: {
        name: saveForm.elements.name.value.trim(),
        address: saveForm.elements.address.value.trim(),
        latitude: info.latitude,
        longitude: info.longitude,
        radius: Number(saveForm.elements.radius.value)
      }
    });
    places = result.places;
    saveForm.hidden = true;
    renderPlaces();
    showToast('Đã lưu địa điểm ⭐');
    await refresh();
  }

  async function handleClick(event) {
    const deleteButton = event.target.closest('[data-loc-delete]');
    const action = event.target.closest('[data-loc]')?.dataset.loc;
    try {
      if (deleteButton) {
        if (!window.confirm('Xóa địa điểm này?')) return;
        places = (await api(`/api/places/${encodeURIComponent(deleteButton.dataset.locDelete)}`, { method: 'DELETE' })).places;
        renderPlaces();
        await refresh();
      } else if (action === 'share') {
        await toggleSharing();
      } else if (action === 'refresh') {
        setStatus('Đang cập nhật…');
        if (sharing()) requestPosition(true);
        await refresh();
        if (!sharing()) setStatus('');
        else window.setTimeout(() => { if (statusElement.textContent === 'Đang cập nhật…') setStatus(''); }, 4000);
      } else if (action === 'ping') {
        const result = await api('/api/location/ping', { method: 'POST' });
        setStatus(result.delivered ? `Đã nhờ ${partnerName} mở app. Vị trí sẽ cập nhật khi ${partnerName} mở.` : `Máy của ${partnerName} chưa bật thông báo nên chưa nhắc được.`);
      } else if (action === 'save') {
        openSaveForm();
      } else if (action === 'cancel-save') {
        saveForm.hidden = true;
      } else if (action === 'expand') {
        setExpanded(!expanded);
      }
    } catch (error) {
      setStatus(error.message);
    }
  }

  mount.addEventListener('click', handleClick);
  saveForm.addEventListener('submit', (event) => {
    event.preventDefault();
    savePlace().catch((error) => setStatus(error.message));
  });

  function onVisibility() {
    if (!running) return;
    if (document.hidden) { stopWatching(); return; }
    if (sharing()) { lastSent = null; requestPosition(true); startWatching(); }
    refresh().catch((error) => setStatus(error.message));
  }

  function tick() {
    if (!running || document.hidden) return;
    // Đứng yên thì watchPosition ít khi báo lại: tự làm mới để bên kia biết vị trí còn mới.
    if (sharing() && (!lastSent || Date.now() - lastSent.at > SEND_EVERY_MS)) requestPosition(true);
    refresh().catch(() => {});
  }

  return {
    start() {
      if (running) return;
      running = true;
      generation += 1;
      data = null;
      lastSent = null;
      render();
      setStatus('');
      refresh().catch((error) => setStatus(error.message));
      loadPlaces().catch(() => {});
      if (sharing()) { requestPosition(true); startWatching(); }
      pollTimer = window.setInterval(tick, POLL_MS);
      document.addEventListener('visibilitychange', onVisibility);
    },
    stop() {
      if (!running) return;
      running = false;
      generation += 1;
      window.clearInterval(pollTimer);
      stopWatching();
      document.removeEventListener('visibilitychange', onVisibility);
      data = null;
      places = [];
      saveForm.hidden = true;
      mapElement.hidden = true;
      resizeObserver?.disconnect();
      map?.remove();
      map = null;
      layers = null;
      zoomControl = null;
      lastFitKey = '';
      expanded = false;
      mapElement.classList.remove('is-expanded');
      element('[data-loc-person="me"]').innerHTML = '';
      element('[data-loc-person="partner"]').innerHTML = '';
      renderPlaces();
    },
    focus() {
      mount.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (running) refresh().catch(() => {});
    }
  };
}
