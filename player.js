/**
 * Phần trang trí và mở rộng của trình phát nhạc: thông tin bài/ca sĩ, hàng chờ, chế độ trộn/lặp
 * và thiệp lời bài hát để gửi cho nhau. Phần phát nhạc vẫn nằm ở app.js.
 */
import { foldName, splitArtists } from './song-meta.js';

const MODE_KEY = 'lich-cua-vy-player-mode';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const artStyle = (url) => (url ? ` style="background-image:url('${escapeHtml(url)}')"` : '');

// ---- Ảnh bìa và ca sĩ tải sẵn -----------------------------------------------------------------------------
let metaPromise = null;
let metaData = { songs: {}, artists: {} };

export function loadSongMeta() {
  metaPromise ||= fetch('/song-meta.json')
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => { if (data?.songs) metaData = data; return metaData; })
    .catch(() => { metaPromise = null; return metaData; });
  return metaPromise;
}

export const songMeta = (songId) => metaData.songs[songId] || null;
export const coverOf = (songId) => metaData.songs[songId]?.cover || '';
export const thumbOf = (songId) => coverOf(songId).replace('600x600bb', '160x160bb');
export const artistOf = (song) => song?.artist || metaData.songs[song?.songId]?.artist || song?.composer || '';
export const artistInfo = (name) => metaData.artists[foldName(splitArtists(name)[0])] || null;

// ---- Trộn bài và lặp lại --------------------------------------------------------------------------------
export function loadPlayMode() {
  try {
    const saved = JSON.parse(localStorage.getItem(MODE_KEY) || '{}');
    return { shuffle: saved.shuffle === true, repeat: ['all', 'one'].includes(saved.repeat) ? saved.repeat : 'off' };
  } catch {
    return { shuffle: false, repeat: 'off' };
  }
}

export const savePlayMode = (mode) => { try { localStorage.setItem(MODE_KEY, JSON.stringify(mode)); } catch { /* Chỉ giữ trong lần này. */ } };
export const nextRepeat = (value) => ({ off: 'all', all: 'one', one: 'off' }[value] || 'off');

/** Bài đang nghe đứng đầu, phần còn lại xáo trộn. */
export function shuffleQueue(ids, current, random = Math.random) {
  const rest = ids.filter((id) => id !== current);
  for (let index = rest.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [rest[index], rest[other]] = [rest[other], rest[index]];
  }
  return ids.includes(current) ? [current, ...rest] : rest;
}

/** Bài kế tiếp trong hàng chờ; hết hàng thì quay lại đầu nếu đang lặp cả danh sách. */
export function neighbourInQueue(queue, current, step, repeat) {
  const index = queue.indexOf(current);
  if (index < 0 || !queue.length) return '';
  const target = index + step;
  if (target >= 0 && target < queue.length) return queue[target];
  return repeat === 'all' ? queue[(target + queue.length) % queue.length] : '';
}

// ---- Thẻ ca sĩ và thông tin bài ---------------------------------------------------------------------------
export function renderSongCards({ artistCard, infoCard, song, extra, songs, onPick }) {
  if (!artistCard || !infoCard) return;
  const meta = { ...songMeta(song.songId), ...Object.fromEntries(Object.entries(extra || {}).filter(([, value]) => value)) };
  const artist = meta.artist || artistOf(song);
  const main = splitArtists(artist)[0] || '';
  const info = main ? artistInfo(artist) || (meta.artistBio ? { name: main, image: meta.artistImageUrl, bio: meta.artistBio, url: meta.artistWikiUrl } : null) : null;
  const photo = info?.image || meta.artistImageUrl || meta.cover || meta.coverUrl || '';
  const key = foldName(main);
  const others = key ? songs.filter((item) => item.songId !== song.songId
    && splitArtists(artistOf(item)).some((name) => foldName(name) === key)).slice(0, 8) : [];

  artistCard.hidden = !main;
  artistCard.innerHTML = main ? `
    <div class="np-artist-photo"${artStyle(photo)}><span>Về ca sĩ 🌸</span></div>
    <div class="np-artist-body">
      <h4>${escapeHtml(info?.name || main)} <i aria-hidden="true">✿</i></h4>
      ${info?.bio ? `<p class="np-bio">${escapeHtml(info.bio)}</p>
        <div class="np-bio-actions"><button type="button" data-np-more>Đọc thêm</button>
        <a href="${escapeHtml(info.url)}" target="_blank" rel="noopener noreferrer">Theo Wikipedia ↗</a></div>` : '<p class="np-bio">Chưa có lời giới thiệu cho ca sĩ này.</p>'}
      ${others.length ? `<h5>Bài khác của ${escapeHtml(info?.name || main)}</h5><div class="np-others">${others.map((item) => `
        <button type="button" data-np-song="${escapeHtml(item.songId)}">
          <span class="np-thumb"${artStyle(thumbOf(item.songId))}>${thumbOf(item.songId) ? '' : '♫'}</span>
          <b>${escapeHtml(item.title)}</b>
        </button>`).join('')}</div>` : ''}
    </div>` : '';
  artistCard.querySelector('[data-np-more]')?.addEventListener('click', (event) => {
    const open = artistCard.classList.toggle('is-open');
    event.currentTarget.textContent = open ? 'Thu gọn' : 'Đọc thêm';
  });
  artistCard.querySelectorAll('[data-np-song]').forEach((button) => button.addEventListener('click', () => onPick(button.dataset.npSong)));

  const rows = [['Ca sĩ', artist], ['Album', meta.album], ['Phát hành', meta.year], ['Thể loại', meta.genre]].filter(([, value]) => value);
  infoCard.hidden = !rows.length;
  infoCard.innerHTML = rows.length ? `<h4>Thông tin bài hát 📖</h4><dl>${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>` : '';
}

// ---- Hàng chờ ----------------------------------------------------------------------------------------------
export function openQueueSheet({ queue, current, songs, onPick }) {
  const byId = new Map(songs.map((song) => [song.songId, song]));
  const from = Math.max(0, queue.indexOf(current));
  const upcoming = queue.slice(from, from + 40).map((id) => byId.get(id)).filter(Boolean);
  const sheet = document.createElement('div');
  sheet.className = 'np-sheet-backdrop';
  sheet.innerHTML = `<section class="np-sheet" role="dialog" aria-modal="true" aria-label="Hàng chờ">
    <header><strong>Sắp phát 🎀</strong><button type="button" data-close>Đóng</button></header>
    <div class="np-queue-list">${upcoming.map((song) => `
      <button type="button" data-song="${escapeHtml(song.songId)}" class="${song.songId === current ? 'is-now' : ''}">
        <span class="np-thumb"${artStyle(thumbOf(song.songId))}>${thumbOf(song.songId) ? '' : '♫'}</span>
        <span><b>${escapeHtml(song.title)}</b><small>${escapeHtml(artistOf(song))}</small></span>
        <em>${song.songId === current ? '♪ đang phát' : ''}</em>
      </button>`).join('')}</div></section>`;
  sheet.addEventListener('click', (event) => {
    const picked = event.target.closest('[data-song]');
    if (picked) onPick(picked.dataset.song);
    if (picked || event.target === sheet || event.target.closest('[data-close]')) sheet.remove();
  });
  document.body.appendChild(sheet);
}

// ---- Thiệp lời bài hát --------------------------------------------------------------------------------------
export const CARD_THEMES = [
  { id: 'dau', name: 'Dâu sữa', from: '#ffd1e3', to: '#ff9fc4', ink: '#5a1f42', paper: 'rgba(255,255,255,.82)' },
  { id: 'mo', name: 'Mơ màng', from: '#e2d8ff', to: '#b9a4ff', ink: '#33215f', paper: 'rgba(255,255,255,.82)' },
  { id: 'bac-ha', name: 'Bạc hà', from: '#d4f7ea', to: '#9ee3cd', ink: '#135446', paper: 'rgba(255,255,255,.82)' },
  { id: 'dem', name: 'Đêm sao', from: '#2d2455', to: '#120f2b', ink: '#fff2f8', paper: 'rgba(255,255,255,.12)' }
];
export const CARD_MAX_LINES = 4;

export function wrapText(measure, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const trial = line ? `${line} ${word}` : word;
    if (line && measure(trial) > maxWidth) { lines.push(line); line = word; } else line = trial;
  }
  if (line) lines.push(line);
  return lines;
}

const loadImage = (url) => new Promise((resolve) => {
  if (!url) { resolve(null); return; }
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => resolve(image);
  image.onerror = () => resolve(null);
  image.src = url;
});

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCard(canvas, { theme, image, title, artist, lines }) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const font = "'DM Sans', system-ui, sans-serif";
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, theme.from);
  gradient.addColorStop(1, theme.to);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  // Tim và sao rải nền, vị trí cố định để mỗi lần vẽ giống nhau.
  ctx.textAlign = 'center';
  [[90, 150, '✿', 62], [990, 250, '♡', 70], [120, 1700, '✦', 58], [960, 1780, '♪', 76], [930, 90, '✦', 40], [80, 940, '♡', 44], [1010, 1120, '✿', 48]]
    .forEach(([x, y, glyph, size]) => {
      ctx.fillStyle = theme.id === 'dem' ? 'rgba(255,220,240,.7)' : 'rgba(255,255,255,.9)';
      ctx.font = `${size}px ${font}`;
      ctx.fillText(glyph, x, y);
    });

  // Đo chữ trước để thẻ giấy cao vừa đủ.
  ctx.font = `800 58px ${font}`;
  const wrapped = lines.flatMap((line) => wrapText((value) => ctx.measureText(value).width, line, 760));
  const cardHeight = 800 + wrapped.length * 82 + 150;
  const top = Math.max(120, (height - cardHeight) / 2);
  ctx.save();
  ctx.shadowColor = 'rgba(60, 10, 50, .25)';
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 26;
  ctx.fillStyle = theme.paper;
  roundRect(ctx, 100, top, width - 200, cardHeight, 70);
  ctx.fill();
  ctx.restore();

  const art = 560;
  const artX = (width - art) / 2;
  const artY = top + 80;
  ctx.save();
  roundRect(ctx, artX, artY, art, art, 52);
  ctx.clip();
  if (image) ctx.drawImage(image, artX, artY, art, art);
  else {
    ctx.fillStyle = theme.to;
    ctx.fillRect(artX, artY, art, art);
    ctx.fillStyle = '#fff';
    ctx.font = `220px ${font}`;
    ctx.fillText('♫', width / 2, artY + art / 2 + 76);
  }
  ctx.restore();

  ctx.fillStyle = theme.ink;
  ctx.font = `800 54px ${font}`;
  ctx.fillText(wrapText((value) => ctx.measureText(value).width, title, 780)[0] || '', width / 2, artY + art + 90);
  ctx.globalAlpha = 0.7;
  ctx.font = `500 36px ${font}`;
  ctx.fillText(artist.slice(0, 48), width / 2, artY + art + 144);
  ctx.globalAlpha = 1;
  ctx.font = `800 58px ${font}`;
  wrapped.forEach((line, index) => ctx.fillText(line, width / 2, artY + art + 250 + index * 82));
  ctx.globalAlpha = 0.75;
  ctx.font = `700 34px ${font}`;
  ctx.fillText('🌷 Lịch của Vy', width / 2, top + cardHeight - 56);
  ctx.globalAlpha = 1;
}

export async function openLyricCard({ title, artist, cover, lines, current = 0, toast }) {
  const singable = lines.map((text, index) => ({ text: text.trim(), index })).filter((line) => line.text && !/^\[.*\]$/.test(line.text));
  if (!singable.length) { toast('Bài này chưa có lời để làm thiệp.'); return; }
  const start = Math.max(0, singable.findIndex((line) => line.index >= current));
  const chosen = new Set(singable.slice(start, start + 2).map((line) => line.index));
  let theme = CARD_THEMES[0];
  const sheet = document.createElement('div');
  sheet.className = 'np-sheet-backdrop';
  sheet.innerHTML = `<section class="np-sheet np-card-sheet" role="dialog" aria-modal="true" aria-label="Thiệp lời bài hát">
    <header><strong>Thiệp lời bài hát 💌</strong><button type="button" data-close>Đóng</button></header>
    <canvas width="1080" height="1920" aria-label="Xem trước thiệp"></canvas>
    <div class="np-swatches">${CARD_THEMES.map((item) => `<button type="button" data-theme="${item.id}" aria-label="${item.name}" style="background:linear-gradient(135deg,${item.from},${item.to})"></button>`).join('')}</div>
    <p>Chạm chọn tối đa ${CARD_MAX_LINES} câu</p>
    <div class="np-card-lines">${singable.map((line) => `<button type="button" data-line="${line.index}">${escapeHtml(line.text)}</button>`).join('')}</div>
    <button type="button" class="np-primary" data-send>Gửi thiệp 💗</button></section>`;
  document.body.appendChild(sheet);
  const canvas = sheet.querySelector('canvas');
  const image = await loadImage(cover);
  const draw = () => {
    sheet.querySelectorAll('[data-line]').forEach((button) => button.classList.toggle('is-on', chosen.has(Number(button.dataset.line))));
    sheet.querySelectorAll('[data-theme]').forEach((button) => button.classList.toggle('is-on', button.dataset.theme === theme.id));
    drawCard(canvas, { theme, image, title, artist, lines: singable.filter((line) => chosen.has(line.index)).map((line) => line.text) });
  };
  draw();
  const list = sheet.querySelector('.np-card-lines');
  const first = list.querySelector('.is-on');
  if (first) list.scrollTop = first.offsetTop - list.offsetTop - 8;

  sheet.addEventListener('click', (event) => {
    if (event.target === sheet || event.target.closest('[data-close]')) { sheet.remove(); return; }
    const line = event.target.closest('[data-line]');
    if (line) {
      const index = Number(line.dataset.line);
      if (chosen.has(index)) chosen.delete(index);
      else if (chosen.size >= CARD_MAX_LINES) toast(`Thiệp đẹp nhất với tối đa ${CARD_MAX_LINES} câu nha.`);
      else chosen.add(index);
      draw();
      return;
    }
    const swatch = event.target.closest('[data-theme]');
    if (swatch) { theme = CARD_THEMES.find((item) => item.id === swatch.dataset.theme) || theme; draw(); return; }
    if (event.target.closest('[data-send]')) {
      canvas.toBlob(async (blob) => {
        if (!blob) { toast('Chưa tạo được ảnh thiệp.'); return; }
        const file = new File([blob], `thiep-${foldName(title).replace(/ /g, '-')}.png`, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          try { await navigator.share({ files: [file] }); return; } catch (error) { if (error.name === 'AbortError') return; }
        }
        const url = URL.createObjectURL(file);
        const link = Object.assign(document.createElement('a'), { href: url, download: file.name });
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast('Đã tải thiệp về máy 💌');
      }, 'image/png');
    }
  });
}
