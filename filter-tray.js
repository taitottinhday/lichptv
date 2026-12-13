// Khay chọn filter kiểu Messenger/Instagram: tab nhóm + dải nút tròn vuốt ngang.
import { BACKGROUNDS, COLOR_LOOKS, FACE_FILTERS, FILTER_GROUPS, renderFilterThumb } from './face-filters.js';

const TABS = [...FILTER_GROUPS, { id: 'look', label: 'Màu' }, { id: 'background', label: 'Phông' }];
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

export function createFilterTray(container, { onSelect, onClose, title = '' } = {}) {
  const active = { filter: 'none', look: 'none', background: 'none' };
  let currentTab = 'pet';
  container.classList.add('filter-tray');
  const head = title || onClose
    ? `<div class="ft-head"><strong class="ft-title">${title}</strong>${onClose ? '<button type="button" class="ft-close" data-ft-close aria-label="Đóng khay filter">×</button>' : ''}</div>`
    : '';
  container.innerHTML = `
    ${head}
    <div class="ft-tabs" role="tablist" aria-label="Nhóm filter">
      ${TABS.map((tab) => `<button type="button" role="tab" class="ft-tab" data-ft-tab="${tab.id}">${tab.label}</button>`).join('')}
    </div>
    <div class="ft-strip" role="listbox" aria-label="Filter"></div>`;
  const strip = container.querySelector('.ft-strip');

  function itemsFor(tab) {
    if (tab === 'look') return COLOR_LOOKS.map((item) => ({ ...item, type: 'look' }));
    if (tab === 'background') return BACKGROUNDS.map((item) => ({ ...item, type: 'background' }));
    return [{ id: 'none', label: 'Tắt', icon: '🚫', type: 'filter' }, ...FACE_FILTERS.filter((item) => item.group === tab).map((item) => ({ id: item.id, label: item.label, type: 'filter' }))];
  }

  function render() {
    strip.innerHTML = itemsFor(currentTab).map((item) => {
      const selected = active[item.type] === item.id;
      let face;
      if (item.type === 'filter' && item.id !== 'none') face = `<img alt="" src="${thumbUrl(item.id)}" />`;
      else if (item.colors) face = `<span class="ft-icon" style="background:linear-gradient(145deg, ${item.colors.join(', ')})">${item.icon}</span>`;
      else face = `<span class="ft-icon ft-look-${item.id}">${item.icon}</span>`;
      return `<button type="button" role="option" class="ft-item${selected ? ' active' : ''}" data-ft-type="${item.type}" data-ft-id="${item.id}" aria-selected="${selected}"><span class="ft-circle">${face}</span><b>${item.label}</b></button>`;
    }).join('');
    container.querySelectorAll('[data-ft-tab]').forEach((button) => {
      const isActive = button.dataset.ftTab === currentTab;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-selected', String(isActive));
    });
  }

  function setActive(next) {
    Object.assign(active, next);
    strip.querySelectorAll('.ft-item').forEach((button) => {
      const selected = active[button.dataset.ftType] === button.dataset.ftId;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
    });
  }

  container.querySelector('[data-ft-close]')?.addEventListener('click', () => onClose?.());
  container.querySelector('.ft-tabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-ft-tab]');
    if (!button) return;
    currentTab = button.dataset.ftTab;
    render();
  });
  strip.addEventListener('click', (event) => {
    const button = event.target.closest('.ft-item');
    if (!button) return;
    const { ftType: type, ftId: id } = button.dataset;
    setActive({ [type]: id });
    button.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    onSelect?.({ type, id });
  });

  return {
    setActive,
    openTab(tab) {
      currentTab = TABS.some((item) => item.id === tab) ? tab : 'pet';
      render();
    },
    render
  };
}
