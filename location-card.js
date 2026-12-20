// Thẻ "Tụi mình đang ở đâu": khoảng cách, vị trí hai người, địa chỉ chi tiết và bản đồ.
// Chỉ gửi vị trí khi người dùng đã bấm "Bật chia sẻ" trên máy này và đang mở app.
import { distanceMeters } from './location-service.js';

const SHARE_KEY = 'lich-cua-vy-share-location:';
const MAP_STYLE_KEY = 'lich-cua-vy-map-style';
const POLL_MS = 20_000;
const SEND_EVERY_MS = 60_000;
const SEND_AFTER_METERS = 25;
const LIVE_MS = 2 * 60_000;
const STALE_MS = 10 * 60_000;

// Bản đồ nền xám nhạt của Esri (nhãn chữ Latin, không lẫn chữ Lào/Thái) và ảnh vệ tinh. Không cần khóa API.
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const MAP_STYLES = {
  map: {
    attribution: 'Esri, HERE, Garmin · © OpenStreetMap',
    layers: [
      { url: `${ESRI}/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, maxNativeZoom: 16 },
      { url: `${ESRI}/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, maxNativeZoom: 16, className: 'loc-tiles-labels' }
    ]
  },
  sat: {
    attribution: 'Esri, Maxar, Earthstar Geographics',
    layers: [
      { url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, maxNativeZoom: 19 },
      { url: `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, maxNativeZoom: 17 }
    ]
  }
};

const icon = (body, extra = '') => `<svg class="loc-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;
const ICONS = {
  refresh: icon('<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>'),
  navigate: icon('<path d="M3 11 21 3l-8 18-2-8-8-2Z"/>'),
  copy: icon('<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/>'),
  expand: icon('<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/>'),
  collapse: icon('<path d="M20 10h-6V4"/><path d="M4 14h6v6"/><path d="m14 10 7-7"/><path d="m3 21 7-7"/>'),
  fit: icon('<circle cx="12" cy="12" r="3"/><path d="M12 2v4"/><path d="M12 18v4"/><path d="M2 12h4"/><path d="M18 12h4"/>'),
  layers: icon('<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>'),
  star: icon('<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>'),
  trash: icon('<path d="M4 7h16"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V4h6v3"/>')
};

export function formatDistance(meters) {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '';
  if (meters < 60) return 'Đang ở cạnh nhau 💞';
  if (meters < 1000) return `Cách nhau ${Math.round(meters / 10) * 10} m`;
  const km = meters / 1000;
  return `Cách nhau ${km.toLocaleString('vi-VN', { maximumFractionDigits: km < 20 ? 1 : 0 })} km`;
}

/** Khoảng cách tách thành nhãn, số và đơn vị để hiện số thật to; null nếu chưa đo được. */
export function distanceParts(meters) {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return null;
  if (meters < 60) return { together: true, label: 'Đang ở cạnh nhau', value: '💞', unit: '' };
  if (meters < 1000) return { label: 'Cách nhau', value: String(Math.round(meters / 10) * 10), unit: 'm' };
  const km = meters / 1000;
  return { label: 'Cách nhau', value: km.toLocaleString('vi-VN', { maximumFractionDigits: km < 20 ? 1 : 0 }), unit: 'km' };
}

export function formatAge(milliseconds) {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return 'vừa xong';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} phút trước`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} giờ trước`;
  return `${Math.floor(seconds / 86400)} ngày trước`;
}

/** Vị trí còn mới ('live'), hơi cũ ('recent') hay đã cũ ('stale') tùy tuổi của lần cập nhật cuối. */
export function freshness(ageMs) {
  if (ageMs > STALE_MS) return 'stale';
  return ageMs <= LIVE_MS ? 'live' : 'recent';
}

/** Địa chỉ dài tách làm hai dòng: tên/số nhà + đường, rồi phường/quận/thành phố. */
export function splitAddress(address) {
  const parts = String(address ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length <= 2) return { main: parts.join(', '), rest: '' };
  return { main: parts.slice(0, 2).join(', '), rest: parts.slice(2).join(', ') };
}

export function accuracyLabel(accuracy) {
  if (!Number.isFinite(accuracy) || accuracy <= 0) return '';
  const meters = Math.round(accuracy);
  if (meters <= 30) return `Chính xác ±${meters} m`;
  return meters <= 100 ? `Khá chính xác ±${meters} m` : `Sai số ±${meters} m`;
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
    <header class="loc-hero">
      <div class="loc-hero-bar">
        <p class="loc-kicker">📍 Tụi mình đang ở đâu</p>
        <button type="button" class="loc-icon-button" data-loc="refresh" aria-label="Cập nhật vị trí ngay">${ICONS.refresh}</button>
      </div>
      <div class="loc-duo">
        <div class="loc-duo-person is-me" data-loc-duo="me"><span class="loc-avatar">${escapeHtml(myInitial)}</span><small>Mình</small></div>
        <div class="loc-duo-mid">
          <p class="loc-distance" data-loc-distance aria-live="polite"><span class="loc-skeleton"></span></p>
          <div class="loc-thread" aria-hidden="true"><i></i><span>💗</span><i></i></div>
          <p class="loc-distance-sub" data-loc-distance-sub></p>
        </div>
        <div class="loc-duo-person is-partner" data-loc-duo="partner"><span class="loc-avatar">${escapeHtml(partnerInitial)}</span><small>${escapeHtml(PartnerName)}</small></div>
      </div>
    </header>
    <div class="loc-map-wrap" data-loc-map-wrap hidden>
      <div class="loc-map" data-loc-map></div>
      <div class="loc-map-tools">
        <button type="button" class="loc-tool" data-loc="layers" aria-label="Đổi sang ảnh vệ tinh" aria-pressed="false">${ICONS.layers}</button>
        <button type="button" class="loc-tool" data-loc="fit" aria-label="Xem cả hai đứa">${ICONS.fit}</button>
        <button type="button" class="loc-tool" data-loc="expand" aria-label="Phóng to bản đồ">${ICONS.expand}</button>
      </div>
    </div>
    <div class="loc-people">
      <article class="loc-person is-me" data-loc-person="me"></article>
      <article class="loc-person is-partner" data-loc-person="partner"></article>
    </div>
    <div class="loc-share">
      <div class="loc-share-text"><strong>Chia sẻ vị trí của mình</strong><span data-loc-share-hint></span></div>
      <button type="button" class="loc-switch" role="switch" aria-checked="false" aria-label="Chia sẻ vị trí của mình" data-loc="share"><i></i></button>
    </div>
    <div class="loc-actions">
      <button type="button" class="loc-button" data-loc="ping">🙏 Nhờ ${escapeHtml(partnerName)} cập nhật</button>
    </div>
    <form class="loc-save-form" data-loc-save hidden>
      <strong class="loc-save-title">⭐ Lưu địa điểm này</strong>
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
  const mapWrap = element('[data-loc-map-wrap]');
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
  let tileGroup = null;
  let zoomControl = null;
  let expanded = false;
  let lastFitKey = '';
  let resizeObserver = null;
  let mapStyle = localStorage.getItem(MAP_STYLE_KEY) === 'sat' ? 'sat' : 'map';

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

  const ageOf = (info) => Math.max(0, Date.parse(data.now) - Date.parse(info.updatedAt));
  const stateOf = (info) => (info ? freshness(ageOf(info)) : 'none');
  const addressOf = (info) => info.place?.address || info.address || `Tọa độ ${info.latitude.toFixed(5)}, ${info.longitude.toFixed(5)}`;

  function avatarHtml(kind, state) {
    return `<div class="loc-avatar-wrap is-${state}"><span class="loc-avatar">${escapeHtml(kind === 'me' ? myInitial : partnerInitial)}</span><i class="loc-dot"></i></div>`;
  }

  function personHtml(kind, info) {
    const mine = kind === 'me';
    const title = mine ? 'Mình' : PartnerName;
    if (!data) {
      return `${avatarHtml(kind, 'none')}<div class="loc-info"><span class="loc-skeleton is-short"></span><span class="loc-skeleton"></span></div>`;
    }
    if (!info) {
      const reason = mine
        ? (sharing() ? 'Đang lấy vị trí…' : 'Chưa bật chia sẻ trên máy này. Bật ở công tắc bên dưới nha.')
        : `${PartnerName} chưa chia sẻ vị trí. Nhờ ${partnerName} mở app và bật nha.`;
      return `${avatarHtml(kind, 'none')}<div class="loc-info"><div class="loc-name-row"><strong>${escapeHtml(title)}</strong></div><p class="loc-address-main is-empty">${escapeHtml(reason)}</p></div>`;
    }
    const state = stateOf(info);
    const age = ageOf(info);
    const { main, rest } = splitAddress(addressOf(info));
    const accuracy = accuracyLabel(info.accuracy);
    const ageChip = state === 'stale'
      ? `<span class="loc-chip is-stale">Vị trí cũ · ${escapeHtml(formatAge(age))}</span>`
      : `<span class="loc-chip is-${state}"><i class="loc-chip-dot"></i>${state === 'live' ? 'Trực tiếp · ' : ''}${escapeHtml(formatAge(age))}</span>`;
    const sharingChip = mine ? `<span class="loc-chip ${sharing() ? 'is-sharing' : 'is-off'}">${sharing() ? 'Đang chia sẻ' : 'Đã tắt chia sẻ'}</span>` : '';
    return `${avatarHtml(kind, state)}
      <div class="loc-info">
        <div class="loc-name-row"><strong>${escapeHtml(title)}</strong>${info.place ? `<em class="loc-place">📌 ${escapeHtml(info.place.name)}</em>` : ''}</div>
        <p class="loc-address-main">${escapeHtml(main)}</p>
        ${rest ? `<p class="loc-address-rest">${escapeHtml(rest)}</p>` : ''}
        <div class="loc-chips">${ageChip}${accuracy ? `<span class="loc-chip" title="Độ chính xác của GPS">🎯 ${escapeHtml(accuracy)}</span>` : ''}${sharingChip}</div>
      </div>
      <div class="loc-person-foot">
        ${mine ? '' : `<a class="loc-pill is-primary" href="${escapeHtml(directionsUrl(info))}" target="_blank" rel="noopener">${ICONS.navigate}Chỉ đường tới ${escapeHtml(partnerName)}</a>`}
        <button type="button" class="loc-pill" data-loc="copy" data-who="${kind}">${ICONS.copy}Chép địa chỉ</button>
        <button type="button" class="loc-pill" data-loc="save" data-who="${kind}">${ICONS.star}Lưu chỗ này</button>
      </div>`;
  }

  function renderHero(me, partner) {
    const distanceNode = element('[data-loc-distance]');
    const subNode = element('[data-loc-distance-sub]');
    const parts = data ? distanceParts(data.distanceMeters) : null;
    let sub = '';
    let warn = false;
    if (!data) {
      distanceNode.innerHTML = '<span class="loc-skeleton"></span>';
    } else if (parts) {
      distanceNode.innerHTML = `<span class="loc-distance-label">${escapeHtml(parts.label)}</span><span class="loc-distance-value">${escapeHtml(parts.value)}${parts.unit ? `<small>${escapeHtml(parts.unit)}</small>` : ''}</span>`;
      const oldest = [['của bạn', me], [`của ${partnerName}`, partner]]
        .filter(([, info]) => info && stateOf(info) === 'stale')
        .sort(([, a], [, b]) => ageOf(b) - ageOf(a))[0];
      if (oldest) {
        warn = true;
        sub = `⚠ Vị trí ${oldest[0]} đã cũ (${formatAge(ageOf(oldest[1]))})`;
      } else {
        const age = Math.max(ageOf(me), ageOf(partner));
        sub = `Đường chim bay · cập nhật ${formatAge(age)}`;
      }
    } else {
      let message = 'Bật chia sẻ để thấy nhau nha';
      if (me && !partner) { message = `Chờ ${PartnerName} chia sẻ`; sub = 'để đo khoảng cách hai đứa'; }
      else if (!me && partner) { message = 'Bật chia sẻ của mình'; sub = 'để đo khoảng cách hai đứa'; }
      distanceNode.innerHTML = `<span class="loc-distance-text">${message}</span>`;
    }
    subNode.textContent = sub;
    subNode.classList.toggle('is-warn', warn);
    element('[data-loc-duo="me"]').dataset.state = stateOf(me);
    element('[data-loc-duo="partner"]').dataset.state = stateOf(partner);
  }

  function render() {
    if (!running) return;
    const me = data?.me || null;
    const partner = data?.partner || null;
    [['me', me], ['partner', partner]].forEach(([kind, info]) => {
      const node = element(`[data-loc-person="${kind}"]`);
      node.className = `loc-person is-${kind} is-${data ? stateOf(info) : 'none'}`;
      if (info) node.dataset.locFocus = kind; else delete node.dataset.locFocus;
      node.innerHTML = personHtml(kind, info);
    });
    renderHero(me, partner);
    const share = element('[data-loc="share"]');
    share.setAttribute('aria-checked', String(sharing()));
    element('[data-loc-share-hint]').textContent = sharing()
      ? `Đang gửi cho ${partnerName} mỗi khi app mở`
      : `Đang tắt · ${PartnerName} chưa thấy mình`;
    renderPlaces();
    updateMap(me, partner);
  }

  function renderPlaces() {
    const details = element('[data-loc-places]');
    details.hidden = !places.length;
    details.querySelector('summary').textContent = `⭐ Địa điểm đã lưu (${places.length})`;
    const here = (place) => [['Mình', data?.me], [PartnerName, data?.partner]]
      .filter(([, info]) => info?.place && String(info.place.id) === String(place.id)).map(([name]) => name);
    details.querySelector('ul').innerHTML = places.map((place) => {
      const present = here(place);
      return `<li><div><strong>📌 ${escapeHtml(place.name)}</strong>${present.length ? `<em class="loc-here">${escapeHtml(present.join(' và '))} đang ở đây</em>` : ''}<span>${escapeHtml(place.address || `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`)}</span></div><button type="button" data-loc-delete="${escapeHtml(place.id)}" aria-label="Xóa ${escapeHtml(place.name)}">${ICONS.trash}</button></li>`;
    }).join('');
  }

  async function loadLeaflet() {
    leafletPromise ||= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([module]) => module.default || module);
    Leaflet = await leafletPromise;
    return Leaflet;
  }

  function paintLayerSwitch() {
    const button = element('[data-loc="layers"]');
    const satellite = mapStyle === 'sat';
    button.classList.toggle('is-on', satellite);
    button.setAttribute('aria-pressed', String(satellite));
    button.setAttribute('aria-label', satellite ? 'Đổi về bản đồ thường' : 'Đổi sang ảnh vệ tinh');
    mapWrap.classList.toggle('is-satellite', satellite);
  }

  function applyTiles() {
    paintLayerSwitch();
    if (!map || !Leaflet) return;
    tileGroup?.remove();
    const style = MAP_STYLES[mapStyle];
    tileGroup = Leaflet.layerGroup(style.layers.map((layer) => Leaflet.tileLayer(layer.url, {
      maxZoom: 19, maxNativeZoom: layer.maxNativeZoom, className: layer.className || '', attribution: style.attribution
    }))).addTo(map);
  }

  function setExpanded(value) {
    expanded = value;
    mapWrap.classList.toggle('is-expanded', expanded);
    const button = element('[data-loc="expand"]');
    button.innerHTML = expanded ? ICONS.collapse : ICONS.expand;
    button.setAttribute('aria-label', expanded ? 'Thu nhỏ bản đồ' : 'Phóng to bản đồ');
    if (!map) return;
    const handlers = [map.dragging, map.touchZoom, map.doubleClickZoom, map.scrollWheelZoom];
    handlers.forEach((handler) => (expanded ? handler.enable() : handler.disable()));
    if (expanded && !zoomControl) zoomControl = Leaflet.control.zoom({ position: 'bottomright' }).addTo(map);
    if (!expanded && zoomControl) { zoomControl.remove(); zoomControl = null; }
    window.setTimeout(() => { map?.invalidateSize(); lastFitKey = ''; render(); }, 250);
  }

  const pinIcon = (kind, label, state) => Leaflet.divIcon({
    className: `loc-pin is-${kind} is-${state}`,
    html: `<span class="loc-pin-pulse"></span><span class="loc-pin-face"><b>${escapeHtml(label)}</b></span><span class="loc-pin-tip"></span>`,
    iconSize: [48, 56],
    iconAnchor: [24, 54]
  });

  function fitMap(points) {
    map.invalidateSize();
    if (points.length === 2) map.fitBounds(Leaflet.latLngBounds(points), { paddingTopLeft: [46, 66], paddingBottomRight: [58, 50], maxZoom: 16 });
    else map.setView(points[0], 16);
  }

  async function updateMap(me, partner) {
    if (!me && !partner) { mapWrap.hidden = true; return; }
    mapWrap.hidden = false;
    const current = generation;
    let L;
    try { L = await loadLeaflet(); }
    catch (error) {
      console.warn('Không tải được bản đồ:', error.message);
      mapWrap.hidden = true;
      return;
    }
    if (current !== generation || mapWrap.hidden) return;
    if (!map) {
      map = L.map(mapElement, { zoomControl: false, attributionControl: false, dragging: false, touchZoom: false, doubleClickZoom: false, scrollWheelZoom: false });
      L.control.attribution({ prefix: false, position: 'bottomleft' }).addTo(map);
      applyTiles();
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
      const state = stateOf(info);
      if (info.accuracy > 15) L.circle(latlng, { radius: Math.min(info.accuracy, 2000), color, weight: 1.5, opacity: 0.45, fillColor: color, fillOpacity: 0.12, interactive: false }).addTo(layers);
      L.marker(latlng, { icon: pinIcon(kind, label, state), title: label, zIndexOffset: kind === 'partner' ? 500 : 0 }).addTo(layers);
    };
    if (me) add(me, 'me', myInitial);
    if (partner) add(partner, 'partner', partnerInitial);
    if (points.length === 2) {
      L.polyline(points, { color: '#ffffff', weight: 8, opacity: 0.9, lineCap: 'round', interactive: false }).addTo(layers);
      L.polyline(points, { color: '#f0457f', weight: 3.5, dashArray: '1 9', lineCap: 'round', className: 'loc-route', interactive: false }).addTo(layers);
      const middle = [(points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2];
      L.marker(middle, {
        icon: L.divIcon({ className: 'loc-mid', html: '<span>💗</span>', iconSize: [30, 30], iconAnchor: [15, 15] }),
        interactive: false, keyboard: false, zIndexOffset: 400
      }).addTo(layers);
    }
    // Chỉ căn lại khung khi vị trí đổi đáng kể, để không giật khi đang kéo xem bản đồ.
    const fitKey = points.map((point) => point.map((value) => value.toFixed(3)).join(',')).join(';') + expanded;
    if (fitKey !== lastFitKey) {
      lastFitKey = fitKey;
      fitMap(points);
    }
  }

  function currentPoints() {
    return [data?.me, data?.partner].filter(Boolean).map((info) => [info.latitude, info.longitude]);
  }

  function focusPerson(kind) {
    const info = kind === 'me' ? data?.me : data?.partner;
    if (!info || !map) return;
    mapWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    map.flyTo([info.latitude, info.longitude], Math.max(map.getZoom(), 16), { duration: 0.9 });
  }

  async function copyAddress(kind) {
    const info = kind === 'me' ? data?.me : data?.partner;
    if (!info) return;
    const text = addressOf(info);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const field = Object.assign(document.createElement('textarea'), { value: text });
      field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(field);
      field.select();
      document.execCommand('copy');
      field.remove();
    }
    showToast('Đã chép địa chỉ 📋');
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

  function openSaveForm(who) {
    const fill = () => {
      const info = saveForm.elements.who.value === 'me' ? data?.me : data?.partner;
      saveForm.elements.address.value = info?.address || '';
    };
    saveForm.elements.who.value = who === 'partner' ? 'partner' : (who === 'me' || data?.me ? 'me' : 'partner');
    saveForm.elements.name.value = '';
    fill();
    saveForm.elements.who.onchange = fill;
    saveForm.hidden = false;
    saveForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    saveForm.elements.name.focus({ preventScroll: true });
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
    const control = event.target.closest('[data-loc]');
    const action = control?.dataset.loc;
    try {
      if (action === 'layers') {
        mapStyle = mapStyle === 'sat' ? 'map' : 'sat';
        localStorage.setItem(MAP_STYLE_KEY, mapStyle);
        applyTiles();
      } else if (deleteButton) {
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
        openSaveForm(control.dataset.who);
      } else if (action === 'copy') {
        await copyAddress(control.dataset.who);
      } else if (action === 'cancel-save') {
        saveForm.hidden = true;
      } else if (action === 'expand') {
        setExpanded(!expanded);
      } else if (action === 'fit') {
        const points = currentPoints();
        if (points.length && map) { lastFitKey = ''; fitMap(points); }
      } else if (event.target.closest('[data-loc-focus]') && !event.target.closest('a, button')) {
        focusPerson(event.target.closest('[data-loc-focus]').dataset.locFocus);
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
  paintLayerSwitch();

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
      mapWrap.hidden = true;
      resizeObserver?.disconnect();
      map?.remove();
      map = null;
      layers = null;
      tileGroup = null;
      zoomControl = null;
      lastFitKey = '';
      expanded = false;
      mapWrap.classList.remove('is-expanded');
      element('[data-loc="expand"]').innerHTML = ICONS.expand;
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
