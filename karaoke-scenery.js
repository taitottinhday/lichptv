// Nền phòng karaoke theo từng bài: ảnh bìa làm mờ trôi chậm, đĩa than xoay ở khoảng trống phía trên lời,
// và hiệu ứng hợp với tên bài (mưa, sao đêm, cánh hoa...). Mọi thứ nằm SAU lời và không nhận chạm.
import { artistInfo, artistOf, coverOf, loadSongMeta } from './player.js';
import { sizedImage } from './song-meta.js';

// Xét theo thứ tự: cảnh vật trong tên bài trước, tâm trạng sau. So từng từ có dấu để "mùa" không thành "mưa".
const THEME_WORDS = [
  ['rain', ['mưa', 'giông', 'bão', 'rain']],
  ['snow', ['tuyết', 'giá lạnh', 'mùa đông', 'giáng sinh', 'noel', 'snow', 'winter', 'christmas']],
  ['sea', ['biển', 'sóng', 'đại dương', 'thuyền', 'khơi', 'sea', 'ocean', 'waves']],
  ['night', ['đêm', 'trăng', 'sao', 'khuya', 'night', 'moon', 'star', 'stars']],
  ['autumn', ['mùa thu', 'thu', 'lá', 'autumn']],
  ['petals', ['hoa', 'xuân', 'flower', 'flowers', 'bloom', 'spring']],
  ['sun', ['nắng', 'mùa hè', 'mặt trời', 'bình minh', 'sun', 'sunshine', 'summer']],
  ['rain', ['buồn', 'khóc', 'nước mắt', 'cô đơn', 'đau', 'sad']],
  ['hearts', ['yêu', 'thương', 'tim', 'cưới', 'love', 'heart']]
];
const FALLBACK = ['bokeh', 'hearts', 'night', 'petals'];
const PIECES = { rain: 34, snow: 30, night: 34, sea: 22, autumn: 14, petals: 18, sun: 14, hearts: 16, bokeh: 16 };
const GLYPHS = { autumn: ['🍂', '🍁'], petals: ['🌸', '🌸', '💮'], hearts: ['💗', '💕', '🤍'] };
const MIN_DISC_ROOM = 120;
const HUES = { rain: 214, snow: 205, night: 252, sea: 188, autumn: 26, petals: 330, sun: 34, hearts: 338, bokeh: 280 };

export function hashOf(text) {
  let hash = 0;
  for (const character of String(text)) hash = (hash * 31 + character.codePointAt(0)) >>> 0;
  return hash;
}

export function themeFor(song) {
  if (!song) return 'bokeh';
  const words = ` ${String(song.title).normalize('NFC').toLocaleLowerCase('vi').split(/[^\p{L}\p{M}]+/u).filter(Boolean).join(' ')} `;
  const match = THEME_WORDS.find(([, list]) => list.some((word) => words.includes(` ${word} `)));
  return match ? match[0] : FALLBACK[hashOf(song.songId) % FALLBACK.length];
}

/** Màu chủ đạo: theo cảnh, lệch một chút theo bài để hai bài cùng cảnh vẫn khác nhau. */
export function hueFor(song) {
  if (!song) return HUES.bokeh;
  return (HUES[themeFor(song)] + (hashOf(song.songId) % 37) - 18 + 360) % 360;
}

// Số "ngẫu nhiên" cố định theo vị trí, để mỗi lần vẽ lại hạt không nhảy chỗ.
const spread = (index, seed) => ((index + 1) * seed) % 101 / 100;

function particlesOf(theme) {
  return Array.from({ length: PIECES[theme] }, (_, index) => {
    const glyph = GLYPHS[theme]?.[index % GLYPHS[theme].length] || '';
    const style = `--x:${(spread(index, 47) * 100).toFixed(1)}%;--y:${(spread(index, 29) * 100).toFixed(1)}%;--s:${spread(index, 13).toFixed(2)};--d:${spread(index, 71).toFixed(2)};--n:${spread(index, 29).toFixed(2)}`;
    return `<i style="${style}">${glyph}</i>`;
  }).join('');
}

export function createKaraokeScenery({ root, stage }) {
  if (!root || !stage) return { show() {}, setPlaying() {}, clear() {} };
  const scene = document.createElement('div');
  scene.className = 'kr-scene';
  scene.setAttribute('aria-hidden', 'true');
  scene.innerHTML = '<div class="kr-scene-art"></div><div class="kr-scene-tint"></div><div class="kr-scene-fx"></div><div class="kr-scene-shade"></div>';
  root.prepend(scene);
  const art = document.createElement('div');
  art.className = 'kr-art';
  art.hidden = true;
  art.setAttribute('aria-hidden', 'true');
  art.innerHTML = '<div class="kr-disc"><div class="kr-disc-label"><span>🎤</span></div></div><div class="kr-eq"><i></i><i></i><i></i><i></i><i></i></div>';
  stage.querySelector('#krCard')?.before(art);

  const artwork = scene.querySelector('.kr-scene-art');
  const effects = scene.querySelector('.kr-scene-fx');
  const label = art.querySelector('.kr-disc-label');
  let turn = 0;

  // Đĩa lấy đúng phần trống còn lại phía trên lời. Đo bằng ResizeObserver: container query làm hoạt ảnh
  // bị chạy lại từ đầu mỗi khi phòng karaoke vẽ lại chữ (đĩa đứng yên).
  if (window.ResizeObserver) {
    new ResizeObserver(([entry]) => {
      const room = entry.contentRect.height;
      art.classList.toggle('is-tight', room < MIN_DISC_ROOM);
      art.style.setProperty('--room', `${Math.floor(room)}px`);
    }).observe(art);
  }

  function setArtwork(url) {
    artwork.style.backgroundImage = url ? `url("${url}")` : '';
    artwork.classList.toggle('is-empty', !url);
    label.style.backgroundImage = url ? `url("${url}")` : '';
    label.classList.toggle('has-art', Boolean(url));
  }

  /** Vẽ cảnh cho một bài; null là cảnh chờ lúc chưa chọn bài. */
  async function show(song) {
    const current = ++turn;
    const theme = themeFor(song);
    root.dataset.scene = theme;
    root.style.setProperty('--kr-hue', hueFor(song));
    effects.innerHTML = particlesOf(theme);
    art.hidden = !song;
    setArtwork('');
    if (!song) return;
    await loadSongMeta();
    if (current !== turn) return;
    const url = coverOf(song.songId) || sizedImage(artistInfo(artistOf(song))?.image || '', 600);
    if (!url || /["\\\n]/.test(url)) return;
    const image = new Image();
    image.onload = () => { if (current === turn) setArtwork(url); };
    image.src = url;
  }

  return {
    show,
    setPlaying: (playing) => root.classList.toggle('is-playing', playing),
    clear() {
      turn += 1;
      effects.textContent = '';
      setArtwork('');
      art.hidden = true;
      root.classList.remove('is-playing');
    }
  };
}
