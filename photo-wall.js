// Ảnh nền của hai đứa: ảnh đứng yên phía sau, nội dung trượt lên trên; chạm khoảng trống đầu trang để ngắm.
// Ảnh chỉ tải được sau khi đăng nhập và được lưu lại trên máy (Cache Storage) để lần sau hiện ngay.
const PREF_KEY = 'lich-cua-vy-photo-wall-v1';
const LIST_KEY = 'lich-cua-vy-photo-list-v1';
const PHOTO_CACHE = 'lich-cua-vy-photos-v1';
const SLIDE_MS = 12000;
// Độ đục của khung chữ: càng nhỏ càng thấy rõ ảnh phía sau.
const GLASS = [{ value: .55, label: 'Trong' }, { value: .7, label: 'Vừa' }, { value: .88, label: 'Đục' }];
const CUTE = ['💗', '✨', '🌸', '🤍', '💕'];
// Đang mở màn hình khác che mất trang chính thì không đổi ảnh.
const COVERED = ['pw-viewing', 'sp-open', 'studio-open', 'karaoke-room-open', 'attendance-alarm-open'];

function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Máy hết chỗ: chỉ giữ trong lần này. */ }
}

function element(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function floaters(count) {
  return Array.from({ length: count }, (_, index) => `<i class="pw-float" aria-hidden="true" style="--x:${(index * 37 + 9) % 96}%;--s:${12 + (index * 7) % 11}px;--d:${7 + (index * 3) % 6}s;--delay:-${((index * 1.9) % 11).toFixed(1)}s">${CUTE[index % CUTE.length]}</i>`).join('');
}

function heartBurst(x, y) {
  const layer = element('<div class="pw-burst" aria-hidden="true"></div>');
  layer.style.left = `${x}px`;
  layer.style.top = `${y}px`;
  for (let index = 0; index < 12; index += 1) {
    const angle = (index / 12) * Math.PI * 2;
    const distance = 58 + (index % 3) * 26;
    const piece = document.createElement('i');
    piece.textContent = CUTE[index % CUTE.length];
    piece.style.setProperty('--dx', `${Math.round(Math.cos(angle) * distance)}px`);
    piece.style.setProperty('--dy', `${Math.round(Math.sin(angle) * distance - 30)}px`);
    layer.append(piece);
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 1000);
}

const focusOf = (photo) => `${Math.round(photo.focusX * 100)}% ${Math.round(photo.focusY * 100)}%`;

export function createPhotoWall({ getHeaders }) {
  let role = null;
  let mount = null;
  let photos = [];
  let index = 0;
  let timer = 0;
  let run = 0;
  let shown = 0;
  let backdrop = null;
  let viewer = null;
  const urls = new Map();

  const prefs = () => ({ on: true, pinned: '', glass: GLASS[1].value, ...readJson(PREF_KEY, {}) });
  const glassOf = () => GLASS.find((level) => level.value === prefs().glass) || GLASS[1];
  const savePrefs = (patch) => writeJson(PREF_KEY, { ...prefs(), ...patch });

  async function loadList() {
    try {
      const response = await fetch('/api/wallpapers', { headers: getHeaders(role), cache: 'no-store' });
      if (response.status === 401) return [];
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const list = (await response.json()).photos || [];
      writeJson(LIST_KEY, list);
      return list;
    } catch {
      return readJson(LIST_KEY, []);
    }
  }

  async function loadPhoto(id, forRole) {
    const key = `/wallpaper-cache/${id}`;
    const cache = await window.caches?.open(PHOTO_CACHE).catch(() => null);
    const hit = await cache?.match(key);
    if (hit) return hit.blob();
    const response = await fetch(`/api/wallpapers/${id}`, { headers: getHeaders(forRole), cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await cache?.put(key, response.clone()).catch(() => {});
    return response.blob();
  }

  function photoUrl(id) {
    if (!urls.has(id)) {
      const task = loadPhoto(id, role).then((blob) => URL.createObjectURL(blob));
      task.catch(() => urls.delete(id));
      urls.set(id, task);
    }
    return urls.get(id);
  }

  // Ảnh đã gỡ khỏi danh sách thì xóa luôn bản lưu trên máy.
  async function prune() {
    const cache = await window.caches?.open(PHOTO_CACHE).catch(() => null);
    if (!cache) return;
    const keep = new Set(photos.map((photo) => photo.id));
    for (const request of await cache.keys()) {
      if (!keep.has(new URL(request.url).pathname.split('/').pop())) await cache.delete(request);
    }
  }

  const paused = () => document.hidden || !mount?.offsetParent || COVERED.some((name) => document.body.classList.contains(name));

  function setWash(photo) {
    if (!backdrop || !photo.tiny) return;
    const [under, over] = backdrop.querySelectorAll('.pw-wash');
    under.style.backgroundImage = over.style.backgroundImage;
    over.style.backgroundImage = `url("${photo.tiny}")`;
    over.style.animation = 'none';
    void over.offsetWidth;
    over.style.animation = '';
  }

  // Màn hình dọc: chỉ phóng ảnh đủ để không mất người (span = phần bề ngang phải thấy được), neo ngay chỗ
  // khoảng trống đầu trang. Màn hình ngang: phủ kín.
  function layout() {
    const box = mount?.querySelector('.pw-window');
    const scene = backdrop?.querySelector('.pw-scene');
    if (!box?.offsetParent || !scene) return;
    const viewWidth = scene.clientWidth;
    const viewHeight = scene.clientHeight;
    const top = Math.max(0, box.getBoundingClientRect().top + window.scrollY - 26);
    for (const image of scene.querySelectorAll('img')) {
      const ratio = image.naturalWidth / image.naturalHeight || 1.5;
      const full = viewWidth / viewHeight >= ratio * .8;
      image.classList.toggle('is-full', full);
      if (full) { Object.assign(image.style, { width: '', height: '', left: '', top: '' }); continue; }
      const width = viewWidth / Number(image.dataset.span);
      const left = Math.min(0, Math.max(viewWidth - width, viewWidth / 2 - Number(image.dataset.x) * width));
      Object.assign(image.style, { width: `${width}px`, height: `${width / ratio}px`, left: `${left}px`, top: `${top}px` });
    }
  }

  async function show(next) {
    const photo = photos[next];
    const scene = backdrop?.querySelector('.pw-scene');
    if (!photo || !scene) return;
    index = next;
    const current = run;
    const turn = ++shown;
    const stale = () => current !== run || turn !== shown || !scene.isConnected;
    const label = () => {
      setWash(photo);
      mount.querySelectorAll('.pw-dots i').forEach((dot, at) => dot.classList.toggle('is-on', at === next));
      const caption = mount.querySelector('.pw-caption');
      caption.textContent = photo.caption;
      caption.hidden = !photo.caption;
    };
    // Lần đầu chưa có gì để xem: hiện ngay nền mờ và chú thích trong khi chờ tải.
    if (!scene.querySelector('.pw-photo')) label();
    try {
      const image = new Image();
      image.alt = '';
      image.className = 'pw-photo';
      image.style.objectPosition = focusOf(photo);
      image.dataset.x = photo.focusX;
      image.dataset.span = photo.span || .6;
      image.src = await photoUrl(photo.id);
      await image.decode().catch(() => {});
      if (stale()) return;
      label();
      const older = [...scene.querySelectorAll('.pw-photo')];
      scene.append(image);
      layout();
      setTimeout(() => older.forEach((node) => node.remove()), 1300);
    } catch {
      // Chưa tải được (mất mạng): giữ ảnh đang hiện, lần đổi sau thử lại.
    }
  }

  function schedule() {
    clearTimeout(timer);
    const current = run;
    const wall = backdrop;
    timer = setTimeout(async () => {
      if (!paused()) await show((index + 1) % photos.length);
      if (current === run && wall === backdrop) schedule();
    }, SLIDE_MS);
  }

  function clearPage() {
    clearTimeout(timer);
    window.removeEventListener('resize', layout);
    backdrop?.remove();
    backdrop = null;
    document.body.classList.remove('has-photo-wall');
    mount?.replaceChildren();
  }

  function render() {
    clearPage();
    if (!mount || !photos.length) return;
    if (!prefs().on) {
      const chip = element('<button class="pw-enable" type="button">🎀 Bật ảnh nền của tụi mình</button>');
      chip.addEventListener('click', () => { savePrefs({ on: true }); render(); });
      mount.append(chip);
      return;
    }
    document.body.classList.add('has-photo-wall');
    document.body.style.setProperty('--pw-glass', glassOf().value);
    backdrop = element(`<div class="pw-backdrop" aria-hidden="true"><div class="pw-wash"></div><div class="pw-wash"></div><div class="pw-veil"></div><div class="pw-scene"></div>${floaters(9)}</div>`);
    document.body.prepend(backdrop);
    const space = element(`
      <figure class="pw-window">
        <figcaption class="pw-caption" hidden></figcaption>
        <div class="pw-dots" aria-hidden="true">${photos.length > 1 ? photos.map(() => '<i></i>').join('') : ''}</div>
        <button class="pw-open" type="button" aria-label="Ngắm ảnh của tụi mình"></button>
      </figure>`);
    space.querySelector('.pw-open').addEventListener('click', (event) => {
      if (event.clientX || event.clientY) heartBurst(event.clientX, event.clientY);
      openViewer(index);
    });
    mount.append(space);
    window.addEventListener('resize', layout);
    // Phông chữ tải xong có thể làm phần đầu trang cao thêm: đặt lại ảnh cho đúng chỗ.
    document.fonts?.ready.then(layout);
    const pinned = photos.findIndex((photo) => photo.id === prefs().pinned);
    const wall = backdrop;
    show(pinned >= 0 ? pinned : Math.min(index, photos.length - 1)).then(() => {
      if (wall === backdrop && pinned < 0 && photos.length > 1) schedule();
    });
  }

  // ---- Ngắm ảnh toàn màn hình ----------------------------------------------------------------------------

  function closeViewer() {
    if (!viewer) return;
    document.removeEventListener('keydown', viewer.onKey);
    viewer.node.remove();
    viewer = null;
    document.body.classList.remove('pw-viewing');
  }

  async function viewerShow(next) {
    if (!viewer) return;
    const { node } = viewer;
    viewer.index = (next + photos.length) % photos.length;
    const photo = photos[viewer.index];
    const at = viewer.index;
    const figure = node.querySelector('.pw-polaroid');
    const image = figure.querySelector('img');
    figure.style.setProperty('--tilt', at % 2 ? '1.6deg' : '-1.6deg');
    figure.querySelector('figcaption').textContent = photo.caption || 'Tụi mình 💗';
    node.querySelector('.pw-viewer-wash').style.backgroundImage = photo.tiny ? `url("${photo.tiny}")` : '';
    node.querySelector('.pw-count').textContent = `${at + 1} / ${photos.length}`;
    node.querySelector('[data-pw="pin"]').textContent = prefs().pinned === photo.id ? '🔁 Để ảnh tự đổi' : '📌 Ghim làm ảnh nền';
    node.querySelector('[data-pw="glass"]').textContent = `🫧 Khung chữ: ${glassOf().label}`;
    try {
      const url = await photoUrl(photo.id);
      if (!viewer || viewer.node !== node || viewer.index !== at) return;
      image.src = url;
      figure.style.animation = 'none';
      void figure.offsetWidth;
      figure.style.animation = '';
    } catch {
      image.removeAttribute('src');
      figure.querySelector('figcaption').textContent = 'Chưa tải được ảnh, có mạng rồi thử lại nha.';
    }
  }

  function openViewer(start) {
    closeViewer();
    const node = element(`
      <div class="pw-viewer" role="dialog" aria-modal="true" aria-label="Ảnh của tụi mình">
        <div class="pw-viewer-wash" aria-hidden="true"></div>
        ${floaters(12)}
        <header><strong>Tụi mình 💗</strong><button type="button" data-pw="close" aria-label="Đóng">✕</button></header>
        <div class="pw-stage">
          <figure class="pw-polaroid"><span class="pw-tape" aria-hidden="true"></span><img alt="Ảnh của tụi mình" draggable="false" /><figcaption></figcaption></figure>
          <button type="button" class="pw-arrow pw-prev" data-pw="prev" aria-label="Ảnh trước">‹</button>
          <button type="button" class="pw-arrow pw-next" data-pw="next" aria-label="Ảnh sau">›</button>
        </div>
        <p class="pw-count"></p>
        <footer><button type="button" data-pw="pin"></button><button type="button" data-pw="glass"></button><button type="button" data-pw="off">Tắt ảnh nền</button></footer>
      </div>`);
    const onKey = (event) => {
      if (event.key === 'Escape') { closeViewer(); render(); }
      if (event.key === 'ArrowLeft') viewerShow(viewer.index - 1);
      if (event.key === 'ArrowRight') viewerShow(viewer.index + 1);
    };
    viewer = { node, onKey, index: start };
    node.addEventListener('click', (event) => {
      const action = event.target.closest('[data-pw]')?.dataset.pw;
      if (action === 'close') { index = viewer.index; closeViewer(); render(); }
      else if (action === 'prev') viewerShow(viewer.index - 1);
      else if (action === 'next') viewerShow(viewer.index + 1);
      else if (action === 'pin') {
        const { id } = photos[viewer.index];
        savePrefs({ pinned: prefs().pinned === id ? '' : id });
        viewerShow(viewer.index);
      } else if (action === 'glass') {
        const next = GLASS[(GLASS.indexOf(glassOf()) + 1) % GLASS.length];
        savePrefs({ glass: next.value });
        document.body.style.setProperty('--pw-glass', next.value);
        viewerShow(viewer.index);
      } else if (action === 'off') { savePrefs({ on: false }); closeViewer(); render(); }
    });
    // Chạm vào ảnh thì tim bay ra; vuốt ngang thì đổi ảnh.
    let down = null;
    const stage = node.querySelector('.pw-stage');
    stage.addEventListener('pointerdown', (event) => {
      down = event.target.closest('button') ? null : { x: event.clientX, y: event.clientY };
    });
    stage.addEventListener('pointerup', (event) => {
      if (!down) return;
      const dx = event.clientX - down.x;
      const dy = event.clientY - down.y;
      down = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) viewerShow(viewer.index + (dx < 0 ? 1 : -1));
      else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && event.target.closest('.pw-polaroid')) heartBurst(event.clientX, event.clientY);
    });
    document.addEventListener('keydown', onKey);
    document.body.classList.add('pw-viewing');
    document.body.append(node);
    node.querySelector('[data-pw="close"]').focus({ preventScroll: true });
    viewerShow(start);
  }

  // ---- Bật/tắt theo phiên đăng nhập ------------------------------------------------------------------------

  function stop() {
    run += 1;
    role = null;
    closeViewer();
    clearPage();
    mount = null;
    photos = [];
    index = 0;
    for (const task of urls.values()) task.then((url) => URL.revokeObjectURL(url)).catch(() => {});
    urls.clear();
  }

  async function start(nextRole) {
    if (nextRole === role) return;
    stop();
    role = nextRole;
    mount = document.querySelector(`[data-photo-mount="${role}"]`);
    const current = run;
    const list = await loadList();
    if (current !== run) return;
    photos = list;
    render();
    prune().catch(() => {});
  }

  /** Đăng xuất: xóa cả ảnh đã lưu trên máy. */
  function forget() {
    stop();
    localStorage.removeItem(LIST_KEY);
    window.caches?.delete(PHOTO_CACHE).catch(() => {});
  }

  return { start, stop, forget };
}
