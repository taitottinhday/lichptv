// Khay chọn filter kiểu Messenger/Instagram.
// Trong cuộc gọi: tab nhóm + dải nút tròn vuốt ngang.
// Trong máy ảnh (có `shutter`): vòng quay filter, nút đang ở giữa chính là nút chụp (chạm) / quay (giữ).
import { BACKGROUNDS, COLOR_LOOKS, FACE_FILTERS, FILTER_BY_ID, FILTER_GROUPS, renderFilterThumb } from './face-filters.js';

const TABS = [...FILTER_GROUPS, { id: 'look', label: 'Màu' }, { id: 'background', label: 'Phông' }];
const HOLD_MS = 320;
const thumbCache = new Map();

function thumbUrl(filterId) {
  if (!thumbCache.has(filterId)) {
    const canvas = document.createElement('canvas');
    canvas.width = 112;
    canvas.height = 112;
    renderFilterThumb(canvas, filterId);
    thumbCache.set(filterId, canvas.toDataURL('image/png'));
  }
  return thumbCache.get(filterId);
}

export function createFilterTray(container, { onSelect, onClose, title = '', shutter = null } = {}) {
  const active = { filter: 'none', look: 'none', background: 'none' };
  let currentTab = 'beauty';
  container.classList.add('filter-tray');
  container.classList.toggle('is-carousel', Boolean(shutter));
  const head = title || onClose
    ? `<div class="ft-head"><strong class="ft-title">${title}</strong>${onClose ? '<button type="button" class="ft-close" data-ft-close aria-label="Đóng khay filter">×</button>' : ''}</div>`
    : '';
  const tabs = `<div class="ft-tabs" role="tablist" aria-label="Nhóm filter">
      ${TABS.map((tab) => `<button type="button" role="tab" class="ft-tab" data-ft-tab="${tab.id}">${tab.label}</button>`).join('')}
    </div>`;
  const colors = '<div class="ft-colors" role="group" aria-label="Màu mặt nạ" hidden></div>';
  const list = '<div class="ft-strip" role="listbox" aria-label="Filter"></div>';
  container.innerHTML = shutter
    ? `${colors}<p class="fc-name" aria-live="polite"></p>
      <div class="fc-wheel">${list}
        <div class="fc-ring" aria-hidden="true"><svg viewBox="0 0 100 100"><circle class="fc-track" cx="50" cy="50" r="46"></circle><circle class="fc-progress" cx="50" cy="50" r="46" pathLength="100"></circle></svg></div>
      </div>${tabs}`
    : `${head}${tabs}${colors}${list}`;
  const strip = container.querySelector('.ft-strip');
  const palette = container.querySelector('.ft-colors');
  const nameTag = container.querySelector('.fc-name');
  const isSelected = (type, id) => (type === 'filter' ? active.filter.split(':')[0] : active[type]) === id;

  function renderColors() {
    const filter = FILTER_BY_ID.get(active.filter);
    palette.hidden = !filter?.colors || currentTab !== filter.group;
    if (palette.hidden) return;
    const base = active.filter.split(':')[0];
    const chosen = active.filter.split(':')[1] || filter.colors[0].id;
    palette.innerHTML = filter.colors.map((color) => `<button type="button" class="ft-color${color.id === chosen ? ' active' : ''}" data-ft-color="${base}:${color.id}" style="--dot:${color.hex}" aria-label="Màu ${color.label}" aria-pressed="${color.id === chosen}"></button>`).join('');
  }

  function itemsFor(tab) {
    if (tab === 'look') return COLOR_LOOKS.map((item) => ({ ...item, type: 'look' }));
    if (tab === 'background') return BACKGROUNDS.map((item) => ({ ...item, type: 'background' }));
    return [{ id: 'none', label: 'Tắt', icon: shutter ? '' : '🚫', type: 'filter' }, ...FACE_FILTERS.filter((item) => item.group === tab).map((item) => ({ id: item.id, label: item.label, type: 'filter' }))];
  }

  function render() {
    strip.innerHTML = itemsFor(currentTab).map((item) => {
      const selected = isSelected(item.type, item.id);
      let face;
      if (item.type === 'filter' && item.id !== 'none') face = `<img alt="" draggable="false" src="${thumbUrl(item.id)}" />`;
      else if (item.colors) face = `<span class="ft-icon" style="background:linear-gradient(145deg, ${item.colors.join(', ')})">${item.icon}</span>`;
      else face = `<span class="ft-icon ft-look-${item.id}">${item.icon}</span>`;
      return `<button type="button" role="option" class="ft-item${selected ? ' active' : ''}" data-ft-type="${item.type}" data-ft-id="${item.id}" aria-selected="${selected}" aria-label="${item.label}"><span class="ft-circle">${face}</span><b>${item.label}</b></button>`;
    }).join('');
    container.querySelectorAll('[data-ft-tab]').forEach((button) => {
      const isActive = button.dataset.ftTab === currentTab;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-selected', String(isActive));
    });
    renderColors();
    showName();
  }

  function showName() {
    if (!nameTag) return;
    const item = strip.querySelector('.ft-item.active');
    const label = item && item.dataset.ftId !== 'none' ? item.getAttribute('aria-label') : '';
    if (nameTag.textContent === label) return;
    nameTag.textContent = label;
    nameTag.classList.remove('is-new');
    void nameTag.offsetWidth; // chạy lại hiệu ứng nảy tên
    nameTag.classList.add('is-new');
  }

  function setActive(next) {
    Object.assign(active, next);
    strip.querySelectorAll('.ft-item').forEach((button) => {
      const selected = isSelected(button.dataset.ftType, button.dataset.ftId);
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
    });
    renderColors();
    showName();
  }

  function choose(button) {
    const { ftType: type, ftId: id } = button.dataset;
    // Trong cuộc gọi, chạm lại filter đang chọn là thử tải lại (khi lần trước lỗi mạng).
    if (shutter && isSelected(type, id)) return;
    setActive({ [type]: id });
    if (shutter) navigator.vibrate?.(8);
    onSelect?.({ type, id });
  }

  // ---- Vòng quay (máy ảnh) ---------------------------------------------------------------------------------
  const centreOf = (element) => { const box = element.getBoundingClientRect(); return box.left + box.width / 2; };
  const centred = () => {
    const middle = centreOf(strip);
    return [...strip.children].reduce((best, item) => (!best || Math.abs(centreOf(item) - middle) < Math.abs(centreOf(best) - middle) ? item : best), null);
  };
  function scrollToItem(item, behavior = 'smooth') {
    if (item) strip.scrollTo({ left: strip.scrollLeft + centreOf(item) - centreOf(strip), behavior });
  }

  /** Mở một nhóm: đưa filter đang dùng vào giữa; nhóm khác thì áp luôn filter đầu tiên cho thấy ngay. */
  function settleTab({ pickFirst }) {
    let target = strip.querySelector('.ft-item.active');
    const effectTab = currentTab !== 'look' && currentTab !== 'background';
    if (pickFirst && effectTab && (!target || target.dataset.ftId === 'none') && strip.children[1]) {
      target = strip.children[1];
      choose(target);
    }
    scrollToItem(target || strip.children[0], 'auto');
  }

  let userScrolling = false;
  let settleTimer = 0;
  let press = null;
  let swallowClick = false;

  function endPress() {
    if (!press) return;
    window.clearTimeout(press.timer);
    if (press.held) { swallowClick = true; shutter.holdEnd(); }
    press = null;
  }

  if (shutter) {
    ['pointerdown', 'wheel', 'touchstart'].forEach((name) => strip.addEventListener(name, () => { userScrolling = true; }, { passive: true }));
    strip.addEventListener('scroll', () => {
      if (!userScrolling) return;
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        userScrolling = false;
        const item = centred();
        if (item) choose(item);
      }, 120);
    }, { passive: true });
    strip.addEventListener('pointerdown', (event) => {
      swallowClick = false;
      const item = event.target.closest('.ft-item');
      if (!item || !item.classList.contains('active') || item !== centred()) return;
      press = { x: event.clientX, y: event.clientY, held: false, timer: 0 };
      press.timer = window.setTimeout(() => { if (press) { press.held = true; shutter.holdStart(); } }, HOLD_MS);
    });
    strip.addEventListener('pointermove', (event) => {
      if (press && !press.held && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) endPress();
    });
    ['pointerup', 'pointercancel'].forEach((name) => window.addEventListener(name, endPress));
    // Đang giữ để quay thì ngón tay xê dịch không được làm trôi dải filter.
    strip.addEventListener('touchmove', (event) => { if (press?.held) event.preventDefault(); }, { passive: false });
    strip.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  container.querySelector('[data-ft-close]')?.addEventListener('click', () => onClose?.());
  container.querySelector('.ft-tabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-ft-tab]');
    if (!button) return;
    currentTab = button.dataset.ftTab;
    render();
    if (!shutter) return;
    button.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    settleTab({ pickFirst: true });
  });
  palette.addEventListener('click', (event) => {
    const id = event.target.closest('[data-ft-color]')?.dataset.ftColor;
    if (!id) return;
    setActive({ filter: id });
    onSelect?.({ type: 'filter', id });
  });
  strip.addEventListener('click', (event) => {
    const button = event.target.closest('.ft-item');
    if (!button) return;
    if (shutter) {
      if (swallowClick) { swallowClick = false; return; }
      userScrolling = false;
      if (button.classList.contains('active') && button === centred()) { shutter.tap(); return; }
      choose(button);
      scrollToItem(button);
      return;
    }
    choose(button);
    button.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  });

  return {
    setActive,
    openTab(tab) {
      currentTab = TABS.some((item) => item.id === tab) ? tab : 'beauty';
      render();
    },
    render,
    /** Vuốt trên khung hình: chuyển sang filter liền trước / liền sau trong nhóm. */
    step(direction) {
      const items = [...strip.children];
      const index = items.findIndex((item) => item.classList.contains('active'));
      const next = items[Math.min(items.length - 1, Math.max(0, (index < 0 ? 0 : index) + direction))];
      if (!next) return;
      userScrolling = false;
      choose(next);
      scrollToItem(next);
    },
    /** Gọi khi khay vừa hiện ra (lúc đang ẩn thì chưa đo được vị trí). */
    centre() { if (shutter) settleTab({ pickFirst: false }); }
  };
}
