/** Vòng quay "Hôm nay không biết ăn gì?": quay, chốt món, gạt món không thích, tự sửa danh sách. */
import { confetti } from './karaoke-score.js';

export const WHEEL_MENUS = {
  meal: { label: 'Bữa chính', icon: '🍚', items: ['Cơm tấm', 'Cơm gà', 'Phở bò', 'Bún bò Huế', 'Bún chả', 'Bún riêu', 'Bún đậu mắm tôm', 'Mì cay', 'Mì Quảng', 'Hủ tiếu', 'Bánh canh', 'Bánh cuốn', 'Bánh xèo', 'Bánh mì', 'Lẩu', 'Đồ nướng', 'Gà rán', 'Pizza', 'Sushi', 'Kimbap', 'Tokbokki', 'Cháo gà', 'Xôi', 'Cơm chiên'] },
  drink: { label: 'Đồ uống', icon: '🧋', items: ['Trà sữa trân châu', 'Trà sữa matcha', 'Trà sữa khoai môn', 'Trà đào cam sả', 'Trà vải', 'Trà chanh', 'Nước ép dưa hấu', 'Nước cam', 'Sinh tố bơ', 'Nước dừa', 'Cà phê sữa', 'Bạc xỉu', 'Cacao đá', 'Matcha latte', 'Sữa tươi đường đen'] },
  snack: { label: 'Ăn vặt', icon: '🍢', items: ['Bánh tráng trộn', 'Cá viên chiên', 'Ốc', 'Nem chua rán', 'Khoai tây chiên', 'Chè', 'Kem', 'Bánh flan', 'Sữa chua dẻo', 'Tàu hũ', 'Há cảo', 'Xiên que', 'Trái cây tô', 'Bánh su kem', 'Tiramisu', 'Bắp xào'] },
  mine: { label: 'Của em', icon: '💗', items: [] }
};

export const SEGMENTS = 10;
const STORE = 'lich-cua-vy-wheel-v1';
const COLORS = ['#ff9ecb', '#ffd97d', '#9ee6c9', '#b7a4ff', '#9ed3ff', '#ffb59e'];
const CHEERS = ['Nghe là thấy thèm rồi 😋', 'Vũ trụ đã chọn, em không được cãi nha ✨', 'Ngon thế này anh cũng muốn ăn 🥺', 'Chốt luôn cho nóng nào 🔥', 'Bụng em vừa reo "đồng ý" kìa 🐣'];

export function emojiFor(item) {
  const name = item.toLowerCase();
  const rules = [[/trà sữa|sữa tươi|trân châu/, '🧋'], [/cà phê|bạc xỉu|cacao|latte/, '☕'], [/trà|nước|sinh tố/, '🍹'], [/bánh mì/, '🥖'], [/cơm|xôi|kimbap/, '🍚'], [/phở|bún|mì |mì$|hủ tiếu|bánh canh|miến|cháo/, '🍜'], [/lẩu/, '🍲'], [/nướng|xiên/, '🍢'], [/gà|nem/, '🍗'], [/pizza/, '🍕'], [/sushi/, '🍣'], [/ốc|hải sản/, '🐚'], [/kem|sữa chua/, '🍦'], [/chè|tàu hũ/, '🍧'], [/khoai/, '🍟'], [/trái cây/, '🍉'], [/bánh|tiramisu|flan/, '🍰']];
  return rules.find(([pattern]) => pattern.test(name))?.[1] || '🍽️';
}

/** Tên món dài thì chia hai dòng để không chui xuống dưới nút QUAY. */
export function labelRows(item, width = 10) {
  if (item.length <= width) return [item];
  const words = item.split(' ');
  let first = words.shift();
  while (words.length && `${first} ${words[0]}`.length <= width) first += ` ${words.shift()}`;
  return [first, words.join(' ')].filter(Boolean).map((row) => (row.length > width + 1 ? `${row.slice(0, width)}…` : row));
}

/** Chọn các món lên vòng quay: bỏ món đã gạt, ưu tiên món không trùng mấy lần vừa ăn. */
export function pickSegments(items, { excluded = [], recent = [], count = SEGMENTS, random = Math.random } = {}) {
  const pool = items.filter((item) => !excluded.includes(item));
  const shuffled = [...pool];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  const fresh = shuffled.filter((item) => !recent.includes(item));
  return [...fresh, ...shuffled.filter((item) => recent.includes(item))].slice(0, count);
}

/** Ô đang nằm dưới kim (kim ở đỉnh, vòng quay theo chiều kim đồng hồ `rotation` độ). */
export function segmentAt(rotation, count) {
  const angle = ((360 - (rotation % 360)) + 360) % 360;
  return Math.floor(angle / (360 / count)) % count;
}

/** Góc dừng để kim rơi vào ô `index`, lệch ngẫu nhiên trong ô cho tự nhiên. */
export function targetRotation(current, index, count, { random = Math.random, turns = 6 } = {}) {
  const size = 360 / count;
  const angle = (index + 0.15 + random() * 0.7) * size; // tính từ đỉnh vòng khi chưa quay
  const wanted = (360 - angle + 360) % 360;
  const delta = (wanted - (current % 360) + 360) % 360;
  return current + turns * 360 + delta;
}

function loadStore(storage = globalThis.localStorage) {
  try { return { custom: {}, history: [], category: 'meal', ...JSON.parse(storage?.getItem(STORE) || '{}') }; }
  catch { return { custom: {}, history: [], category: 'meal' }; }
}

function saveStore(store) {
  try { localStorage.setItem(STORE, JSON.stringify(store)); } catch { /* Lần sau dùng danh sách mặc định. */ }
}

const escapeText = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function drawWheel(canvas, segments) {
  const size = 720;
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const radius = size / 2;
  const step = (Math.PI * 2) / Math.max(1, segments.length);
  context.clearRect(0, 0, size, size);
  segments.forEach((item, index) => {
    const start = index * step - Math.PI / 2;
    context.beginPath();
    context.moveTo(radius, radius);
    context.arc(radius, radius, radius - 4, start, start + step);
    context.closePath();
    // Số ô lẻ thì ô cuối không được trùng màu ô đầu.
    context.fillStyle = COLORS[(index === segments.length - 1 && index % COLORS.length === 0 ? 2 : index) % COLORS.length];
    context.fill();
    context.strokeStyle = '#fff';
    context.lineWidth = 5;
    context.stroke();
    context.save();
    context.translate(radius, radius);
    context.rotate(start + step / 2);
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    context.fillStyle = '#4a1f3d';
    context.font = '52px sans-serif';
    context.fillText(emojiFor(item), radius - 24, 0);
    context.font = `800 ${segments.length > 12 ? 24 : 30}px "DM Sans", system-ui, sans-serif`;
    const rows = labelRows(item);
    const gap = segments.length > 12 ? 24 : 30;
    rows.forEach((row, line) => context.fillText(row, radius - 90, (line - (rows.length - 1) / 2) * gap));
    context.restore();
  });
}

function beep(context, frequency, length, level = 0.12, at = 0) {
  if (!context || context.state !== 'running') return;
  const start = context.currentTime + at;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = 'triangle';
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(level, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + length);
}

/**
 * @param {{ onBuy: (item: string, category: string) => Promise<void>, toast: (message: string) => void }} options
 */
export function openLuckyWheel({ onBuy, toast }) {
  if (document.querySelector('.lw-overlay')) return;
  const store = loadStore();
  const overlay = document.createElement('div');
  overlay.className = 'lw-overlay';
  overlay.innerHTML = `
    <canvas class="lw-confetti" aria-hidden="true"></canvas>
    <section class="lw-card" role="dialog" aria-modal="true" aria-labelledby="lwTitle">
      <button class="lw-close" type="button" data-lw-close aria-label="Đóng vòng quay">×</button>
      <h2 id="lwTitle">Hôm nay ăn gì ta? 🤔</h2>
      <div class="lw-tabs" role="tablist">
        ${Object.entries(WHEEL_MENUS).map(([key, menu]) => `<button type="button" role="tab" data-lw-tab="${key}">${menu.icon} ${menu.label}</button>`).join('')}
      </div>
      <div class="lw-stage">
        <span class="lw-cat" aria-hidden="true">🐱</span>
        <span class="lw-pointer" aria-hidden="true"></span>
        <canvas class="lw-wheel" aria-label="Vòng quay món ăn"></canvas>
        <button class="lw-spin" type="button" data-lw-spin>QUAY</button>
      </div>
      <p class="lw-hint" role="status" aria-live="polite"></p>
      <div class="lw-result" hidden></div>
      <div class="lw-tools">
        <button type="button" data-lw-shuffle>🔀 Đổi món khác</button>
        <button type="button" data-lw-edit>✏️ Sửa danh sách</button>
      </div>
      <form class="lw-editor" hidden>
        <label for="lwItems">Mỗi dòng một món (ít nhất 2 món)</label>
        <textarea id="lwItems" rows="7" maxlength="1500"></textarea>
        <div><button type="submit">Lưu lại 💗</button><button type="button" data-lw-reset>Về mặc định</button></div>
      </form>
      <p class="lw-history"></p>
    </section>`;
  document.body.append(overlay);
  document.body.classList.add('lw-open');

  const $ = (selector) => overlay.querySelector(selector);
  const wheel = $('.lw-wheel');
  const hint = $('.lw-hint');
  const result = $('.lw-result');
  const editor = $('.lw-editor');
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  let audio = null;
  let category = WHEEL_MENUS[store.category] ? store.category : 'meal';
  let segments = [];
  let excluded = [];
  let rotation = 0;
  let spinning = false;
  let winner = '';

  const itemsOf = (key) => (Array.isArray(store.custom[key]) && store.custom[key].length ? store.custom[key] : WHEEL_MENUS[key].items);

  function renderHistory() {
    const recent = store.history.slice(0, 4).map((entry) => `${emojiFor(entry.item)} ${escapeText(entry.item)}`);
    $('.lw-history').innerHTML = recent.length ? `Mấy lần trước: ${recent.join(' · ')}` : '';
  }

  function refill() {
    const recent = store.history.slice(0, 3).map((entry) => entry.item);
    segments = pickSegments(itemsOf(category), { excluded, recent });
    drawWheel(wheel, segments);
    rotation = 0;
    wheel.style.transform = 'rotate(0deg)';
    result.hidden = true;
    const ready = segments.length >= 2;
    $('[data-lw-spin]').disabled = !ready;
    hint.textContent = ready ? 'Chạm QUAY để vũ trụ chọn giúp em' : 'Thêm ít nhất 2 món của em vào danh sách nha ✏️';
    overlay.querySelectorAll('[data-lw-tab]').forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.lwTab === category)));
  }

  function showResult(item) {
    winner = item;
    store.history = [{ item, at: Date.now() }, ...store.history].slice(0, 12);
    saveStore(store);
    result.hidden = false;
    result.innerHTML = `
      <span class="lw-emoji" aria-hidden="true">${emojiFor(item)}</span>
      <strong>${escapeText(item)}</strong>
      <p>${CHEERS[Math.floor(Math.random() * CHEERS.length)]}</p>
      <button type="button" class="lw-primary" data-lw-buy>Chốt! Nhờ anh mua 💌</button>
      <div>
        <a href="https://www.google.com/maps/search/${encodeURIComponent(`${item} gần đây`)}" target="_blank" rel="noopener">📍 Tìm quán</a>
        <button type="button" data-lw-veto>🙅 Hổng thích</button>
        <button type="button" data-lw-spin>🔁 Quay lại</button>
      </div>`;
    hint.textContent = '';
    renderHistory();
    [523, 659, 784, 1047].forEach((frequency, index) => beep(audio, frequency, index === 3 ? 0.6 : 0.16, 0.16, index * 0.11));
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) confetti($('.lw-confetti'));
    result.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function spin() {
    if (spinning || segments.length < 2) return;
    spinning = true;
    result.hidden = true;
    editor.hidden = true;
    if (AudioContextClass) { audio ||= new AudioContextClass(); audio.resume().catch(() => {}); }
    hint.textContent = 'Đang quay… hồi hộp quá 🥁';
    const index = Math.floor(Math.random() * segments.length);
    const from = rotation;
    const to = targetRotation(from, index, segments.length);
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 600 : 4600;
    const startedAt = performance.now();
    let under = segmentAt(from, segments.length);
    const pointer = $('.lw-pointer');
    const frame = (now) => {
      if (!overlay.isConnected) return;
      const progress = Math.min(1, (now - startedAt) / duration);
      rotation = from + (to - from) * (1 - (1 - progress) ** 4);
      wheel.style.transform = `rotate(${rotation}deg)`;
      const next = segmentAt(rotation, segments.length);
      if (next !== under) {
        under = next;
        beep(audio, 880, 0.04, 0.08);
        pointer.classList.remove('is-tick');
        void pointer.offsetWidth;
        pointer.classList.add('is-tick');
      }
      if (progress < 1) { requestAnimationFrame(frame); return; }
      spinning = false;
      showResult(segments[segmentAt(rotation, segments.length)]);
    };
    requestAnimationFrame(frame);
  }

  const close = () => {
    overlay.remove();
    document.body.classList.remove('lw-open');
    document.removeEventListener('keydown', onKey);
    audio?.close().catch(() => {});
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  overlay.addEventListener('click', async (event) => {
    const target = event.target.closest('button');
    if (event.target === overlay || target?.hasAttribute('data-lw-close')) { close(); return; }
    if (!target) return;
    if (target.hasAttribute('data-lw-spin')) spin();
    if (spinning) return;
    if (target.dataset.lwTab) {
      category = target.dataset.lwTab;
      store.category = category;
      saveStore(store);
      excluded = [];
      editor.hidden = true;
      refill();
      if (category === 'mine' && !itemsOf('mine').length) target.closest('.lw-card').querySelector('[data-lw-edit]').click();
    }
    if (target.hasAttribute('data-lw-shuffle')) refill();
    if (target.hasAttribute('data-lw-veto')) {
      excluded.push(winner);
      store.history = store.history.filter((entry, index) => !(index === 0 && entry.item === winner));
      saveStore(store);
      renderHistory();
      refill();
      hint.textContent = `Đã gạt "${winner}" ra khỏi vòng hôm nay. Quay tiếp nha!`;
    }
    if (target.hasAttribute('data-lw-edit')) {
      editor.hidden = !editor.hidden;
      if (!editor.hidden) $('#lwItems').value = itemsOf(category).join('\n');
    }
    if (target.hasAttribute('data-lw-reset')) {
      delete store.custom[category];
      saveStore(store);
      editor.hidden = true;
      excluded = [];
      refill();
    }
    if (target.hasAttribute('data-lw-buy')) {
      target.disabled = true;
      try {
        await onBuy(winner, WHEEL_MENUS[category].label);
        target.textContent = 'Anh nhận được rồi nha 💗';
      } catch (error) {
        target.disabled = false;
        toast(error.message);
      }
    }
  });
  editor.addEventListener('submit', (event) => {
    event.preventDefault();
    const items = [...new Set($('#lwItems').value.split('\n').map((line) => line.trim().slice(0, 40)).filter(Boolean))].slice(0, 60);
    if (items.length < 2) { toast('Cần ít nhất 2 món mới quay được nha.'); return; }
    store.custom[category] = items;
    saveStore(store);
    editor.hidden = true;
    excluded = [];
    refill();
    toast('Đã lưu danh sách món của em 💗');
  });

  renderHistory();
  refill();
}
