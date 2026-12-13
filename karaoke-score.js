/** Màn công bố điểm karaoke: trống dồn, điểm chạy, sao, pháo giấy, vỗ tay và kỷ lục từng bài. */
const BEST_KEY = 'lich-cua-vy-karaoke-best';
const PARTS = [['lyrics', 'Thuộc lời', '📖'], ['timing', 'Bắt nhịp', '🥁'], ['energy', 'Nhiệt tình', '🔥'], ['tone', 'Giữ giọng', '🎵']];

export function saveBest(songId, score, storage = globalThis.localStorage) {
  let all = {};
  try { all = JSON.parse(storage.getItem(BEST_KEY) || '{}'); } catch { /* Bắt đầu lại. */ }
  const previous = Number(all[songId]) || 0;
  if (score > previous) {
    all[songId] = score;
    try { storage.setItem(BEST_KEY, JSON.stringify(all)); } catch { /* Không lưu được cũng không sao. */ }
  }
  return { previous, record: score > previous };
}

// ---- Âm thanh tự tổng hợp (không cần file) -------------------------------------------------------------
function note(context, frequency, at, length, type = 'triangle', level = 0.16) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = type;
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(at);
  oscillator.stop(at + length + 0.05);
}

function noise(context, at, length, frequency, level) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * length), context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < data.length; index += 1) data[index] = (Math.random() * 2 - 1) * (1 - index / data.length);
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  source.buffer = buffer;
  filter.type = 'bandpass';
  filter.frequency.value = frequency;
  gain.gain.value = level;
  source.connect(filter).connect(gain).connect(context.destination);
  source.start(at);
}

export function playReveal(context, score) {
  if (!context || context.state !== 'running') return;
  const now = context.currentTime;
  for (let index = 0; index < 26; index += 1) noise(context, now + index * 0.055, 0.05, 220, 0.25 + index * 0.012); // trống dồn
  const reveal = now + 1.5;
  const fanfare = score >= 70 ? [523, 659, 784, 1047, 784, 1047] : score >= 40 ? [440, 523, 659] : [392, 330, 262];
  fanfare.forEach((frequency, index) => note(context, frequency, reveal + index * 0.13, index === fanfare.length - 1 ? 0.7 : 0.18));
  if (score >= 55) {
    const claps = score >= 85 ? 130 : 70;
    for (let index = 0; index < claps; index += 1) noise(context, reveal + 0.7 + Math.random() * 2.2, 0.035, 900 + Math.random() * 1600, 0.22);
  }
}

export function confetti(canvas) {
  const context = canvas.getContext('2d');
  const width = canvas.width = canvas.clientWidth;
  const height = canvas.height = canvas.clientHeight;
  const colors = ['#ff5fa2', '#ffd23f', '#9d7bff', '#7ee0c2', '#8ac6ff', '#ffffff'];
  const pieces = Array.from({ length: 140 }, () => ({
    x: Math.random() * width, y: -Math.random() * height, size: 5 + Math.random() * 7, speed: 2 + Math.random() * 3.5,
    sway: Math.random() * Math.PI * 2, color: colors[Math.floor(Math.random() * colors.length)], heart: Math.random() < 0.18
  }));
  const startedAt = performance.now();
  const frame = (now) => {
    if (!canvas.isConnected) return;
    context.clearRect(0, 0, width, height);
    if (now - startedAt > 4200) return;
    for (const piece of pieces) {
      piece.y += piece.speed;
      piece.sway += 0.07;
      const x = piece.x + Math.sin(piece.sway) * 14;
      context.fillStyle = piece.color;
      if (piece.heart) { context.font = `${piece.size * 2}px sans-serif`; context.fillText('♥', x, piece.y); }
      else context.fillRect(x, piece.y, piece.size, piece.size * 0.55);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/**
 * @param {HTMLElement} popup lớp phủ bảng điểm
 * @param {object} result kết quả từ summarizePerformance
 */
export function showScore(popup, result, { songId, title, context }) {
  const { previous, record } = saveBest(songId, result.total);
  const card = popup.querySelector('.ks-card');
  card.classList.remove('is-revealed');
  card.querySelector('[data-ks-song]').textContent = title;
  card.querySelector('[data-ks-title]').textContent = result.title;
  card.querySelector('[data-ks-comment]').textContent = result.comment;
  card.querySelector('[data-ks-record]').textContent = record
    ? (previous ? `🏆 Kỷ lục mới! Hơn lần trước ${result.total - previous} điểm` : '🏆 Kỷ lục đầu tiên của bài này')
    : `Kỷ lục của em: ${previous} điểm`;
  card.querySelector('[data-ks-stars]').innerHTML = Array.from({ length: 5 }, (_, index) => `<i class="${index < result.stars ? 'is-on' : ''}" style="--i:${index}">★</i>`).join('');
  card.querySelector('[data-ks-parts]').innerHTML = PARTS.map(([key, label, icon]) => `<li><span>${icon} ${label}</span><b><i style="--w:${result.parts[key]}%"></i></b><em>${result.parts[key]}</em></li>`).join('');
  card.querySelector('[data-ks-extra]').textContent = `${result.perfect}/${result.lines} câu tuyệt đỉnh · chuỗi hay liên tiếp ${result.bestCombo}`;
  const number = card.querySelector('#karaokeFinalScore');
  number.textContent = '0';
  popup.hidden = false;
  playReveal(context, result.total);

  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const startedAt = performance.now();
  const delay = still ? 0 : 1500; // đợi hết hồi trống
  const count = (now) => {
    if (popup.hidden) return;
    const passed = now - startedAt - delay;
    if (passed < 0) { number.textContent = String(Math.floor(Math.random() * 90) + 10); requestAnimationFrame(count); return; }
    const progress = still ? 1 : Math.min(1, passed / 900);
    number.textContent = String(Math.round(result.total * (1 - (1 - progress) ** 3)));
    if (progress < 1) { requestAnimationFrame(count); return; }
    card.classList.add('is-revealed');
    if (result.total >= 60 && !still) confetti(popup.querySelector('canvas'));
  };
  requestAnimationFrame(count);
}
