/**
 * "App nghe nhạc" toàn màn hình: thanh trên + thư viện bên trái (máy tính), thanh tab (điện thoại),
 * Trang chủ, Tìm kiếm, Thư viện, trang danh sách phát, trang nghệ sĩ, menu từng bài và hàng chờ.
 * Việc phát nhạc vẫn nằm ở app.js; module này chỉ gọi lại qua `api`.
 */
import { icon } from './music-icons.js';
import { buildArtists, formatClock, formatTotal, searchLibrary, songsInCategory } from './music-library.js';
import { artistInfo, artistOf, coverOf, loadSongMeta, songMeta, thumbOf } from './player.js';
import { foldName, sizedImage, splitArtists } from './song-meta.js';
import { tintFor } from './player-chrome.js';

const RECENT_KEY = 'lich-cua-vy-music-recent';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bg = (url) => (url ? ` style="background-image:url('${escapeHtml(url)}')"` : '');
const mediumCover = (songId) => sizedImage(coverOf(songId), 450); // thẻ ~150pt trên màn hình 3x
const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;

/** Màu thẻ ở trang Tìm kiếm, theo tông hồng – tím của app. */
const TILE_COLORS = {
  all: '#b0306f', love: '#d9467a', mood: '#5b4a9e', fun: '#e0662f', country: '#b3243f', bolero: '#8c2f5c',
  international: '#3d5aa8', 'atsh-2024': '#a13a9a', 'atsh-2025': '#7a3bb5', thsh: '#2f6f8f', exsh: '#1f7a68',
  liked: '#7b45c9', offline: '#1f7a68'
};

export function createMusicApp(api) {
  const byId = new Map(api.songs.map((song) => [song.songId, song]));
  const root = document.createElement('div');
  root.className = 'sp sp-app';
  root.id = 'musicApp';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Nghe nhạc');
  root.innerHTML = `
    <header class="sp-top">
      <img class="sp-logo" src="/app-icon.jpg?v=2" alt="" />
      <button class="sp-round" type="button" data-nav="home" aria-label="Trang chủ">${icon('homeFill')}</button>
      <label class="sp-searchbox">${icon('search')}<input id="spTopSearch" type="search" autocomplete="off" placeholder="Bạn muốn nghe gì?" aria-label="Tìm bài hát hoặc nghệ sĩ" /></label>
      <span class="sp-top-gap"></span>
      <button class="sp-textlink" type="button" data-action="karaoke-room">${icon('mic')}Phòng karaoke</button>
      <button class="sp-round sp-small" type="button" data-action="theme" aria-label="Đổi giao diện sáng tối"></button>
      <button class="sp-pill sp-pill-solid" type="button" data-action="close">Về lịch</button>
    </header>
    <aside class="sp-side" aria-label="Thư viện"></aside>
    <main class="sp-main" tabindex="-1"></main>
    <nav class="sp-tabs" aria-label="Điều hướng">
      <button type="button" data-nav="home">${icon('home', 'off')}${icon('homeFill', 'on')}<span>Trang chủ</span></button>
      <button type="button" data-nav="search">${icon('search', 'off')}${icon('searchBold', 'on')}<span>Tìm kiếm</span></button>
      <button type="button" data-nav="library">${icon('library', 'off')}${icon('libraryFill', 'on')}<span>Thư viện</span></button>
      <button type="button" data-action="close">${icon('calendar')}<span>Lịch</span></button>
    </nav>`;
  document.body.appendChild(root);

  const main = root.querySelector('.sp-main');
  const side = root.querySelector('.sp-side');
  const topSearch = root.querySelector('#spTopSearch');

  let route = 'home';
  let history = [];
  let query = '';
  let filter = '';          // ô "Tìm trong danh sách"
  let libraryTab = 'playlists';
  let durations = null;     // songId -> giây, chỉ có các bài đã có nhạc
  let artistsCache = null;

  // ---- Dữ liệu ----------------------------------------------------------------------------------------------
  const artists = () => (artistsCache ||= buildArtists(api.songs, artistOf));
  const hasAudio = (songId) => !durations || durations.has(songId) || api.offlineIds().has(songId);

  function loadDurations() {
    return fetch('/audio-manifest.json')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data?.entries) return;
        durations = new Map(Object.entries(data.entries).map(([id, entry]) => [id, Number(entry.durationSeconds) || 0]));
        if (!root.hidden) refresh();
      })
      .catch(() => { /* Chỉ để hiện thời lượng. */ });
  }

  function playlist(id) {
    if (id === 'liked') return { id, title: 'Bài hát đã thích', songs: api.songs.filter((song) => api.isLiked(song.songId)) };
    if (id === 'offline') return { id, title: 'Đã tải xuống', songs: api.songs.filter((song) => api.offlineIds().has(song.songId)) };
    if (id === 'all') return { id, title: 'Tất cả bài hát', songs: api.songs };
    const category = api.categories.find((item) => item.id === id);
    return category ? { id, title: category.label, emoji: category.emoji, songs: songsInCategory(api.songs, id) } : null;
  }

  const playlistIds = () => ['liked', 'all', ...api.categories.map((item) => item.id).filter((id) => id !== 'all'), ...(api.offlineIds().size ? ['offline'] : [])];

  /** Ghép 4 ảnh bìa đầu tiên, giống ảnh danh sách phát chưa có bìa riêng. */
  function playlistArt(id, className = '') {
    if (id === 'liked') return `<span class="sp-art sp-art-liked ${className}">${icon('heartFill')}</span>`;
    if (id === 'offline') return `<span class="sp-art sp-art-offline ${className}">${icon('downloaded')}</span>`;
    const covers = [];
    for (const song of playlist(id)?.songs || []) {
      const cover = mediumCover(song.songId);
      if (cover && !covers.includes(cover)) covers.push(cover);
      if (covers.length === 4) break;
    }
    if (covers.length < 4) return `<span class="sp-art ${className}"${bg(covers[0])}>${covers[0] ? '' : icon('note')}</span>`;
    return `<span class="sp-art sp-art-grid ${className}">${covers.map((cover) => `<i${bg(cover)}></i>`).join('')}</span>`;
  }

  const songArt = (songId, className = '', url = thumbOf(songId)) => `<span class="sp-art ${className}"${bg(url)}>${url ? '' : icon('note')}</span>`;
  const artistImage = (artist) => sizedImage(artistInfo(artist.name)?.image, 450) || mediumCover(artist.songIds.find((id) => coverOf(id)) || '');

  // ---- Nghe gần đây ----------------------------------------------------------------------------------------
  function readRecent() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').filter((id) => byId.has(id)); } catch { return []; }
  }
  function noteRecent(songId) {
    const next = [songId, ...readRecent().filter((id) => id !== songId)].slice(0, 16);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* Không lưu được thì thôi. */ }
  }

  // ---- Mảnh giao diện ---------------------------------------------------------------------------------------
  function likeButton(songId) {
    const liked = api.isLiked(songId);
    return `<button class="sp-like${liked ? ' is-on' : ''}" type="button" data-action="like" aria-pressed="${liked}" aria-label="${liked ? 'Xóa khỏi' : 'Thêm vào'} Bài hát đã thích">${icon(liked ? 'checkCircle' : 'plusCircle')}</button>`;
  }

  function row(song, index, { album = true, thumb = true } = {}) {
    const artist = artistOf(song);
    const duration = durations?.get(song.songId);
    return `
      <div class="sp-row${hasAudio(song.songId) ? '' : ' is-unavailable'}" role="button" tabindex="0" data-song="${escapeHtml(song.songId)}" aria-label="Phát ${escapeHtml(song.title)}">
        <span class="sp-num"><i>${index + 1}</i>${icon('play', 'sp-hover-play')}${icon('pause', 'sp-hover-pause')}<em class="sp-eq"><s></s><s></s><s></s><s></s></em></span>
        <span class="sp-cell-title">
          ${thumb ? songArt(song.songId, 'sp-thumb') : ''}
          <span class="sp-names">
            <strong>${escapeHtml(song.title)}</strong>
            <small>${api.offlineIds().has(song.songId) ? icon('downloaded', 'sp-dl') : ''}${splitArtists(artist).map((name) => `<a data-artist="${escapeHtml(foldName(name))}">${escapeHtml(name)}</a>`).join(', ') || 'Chưa rõ ca sĩ'}</small>
          </span>
        </span>
        ${album ? `<span class="sp-cell-album">${escapeHtml(songMeta(song.songId)?.album || '')}</span>` : ''}
        ${likeButton(song.songId)}
        <span class="sp-dur">${duration ? formatClock(duration) : '—'}</span>
        <button class="sp-rowmore" type="button" data-action="menu" aria-label="Tùy chọn của ${escapeHtml(song.title)}">${icon('more')}</button>
      </div>`;
  }

  function table(songs, options = {}) {
    const album = options.album !== false;
    return `
      <div class="sp-table${album ? '' : ' no-album'}">
        <div class="sp-row sp-row-head" aria-hidden="true"><span class="sp-num">#</span><span>Tiêu đề</span>${album ? '<span class="sp-cell-album">Album</span>' : ''}<span></span><span class="sp-dur">${icon('clock')}</span><span></span></div>
        ${songs.map((song, index) => row(song, index, options)).join('')}
      </div>`;
  }

  const sectionTitle = (title, nav = '') => `<div class="sp-shelf-head"><h2>${escapeHtml(title)}</h2>${nav ? `<button type="button" data-nav="${nav}">Hiện tất cả</button>` : ''}</div>`;

  const playlistCard = (id) => {
    const item = playlist(id);
    return `<button class="sp-card" type="button" data-nav="playlist:${id}">
      <span class="sp-card-art">${playlistArt(id)}<span class="sp-card-play" data-action="play-playlist" data-id="${id}">${icon('play')}</span></span>
      <strong>${escapeHtml(item.title)}</strong><small>${item.songs.length} bài hát</small></button>`;
  };

  const songCard = (songId) => {
    const song = byId.get(songId);
    return `<button class="sp-card" type="button" data-play="${escapeHtml(songId)}">
      <span class="sp-card-art">${songArt(songId, '', mediumCover(songId))}<span class="sp-card-play">${icon('play')}</span></span>
      <strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(artistOf(song))}</small></button>`;
  };

  const artistCard = (artist) => `<button class="sp-card sp-card-artist" type="button" data-nav="artist:${escapeHtml(artist.key)}">
      <span class="sp-card-art"><span class="sp-art"${bg(artistImage(artist))}>${artistImage(artist) ? '' : icon('user')}</span></span>
      <strong>${escapeHtml(artist.name)}</strong><small>Nghệ sĩ</small></button>`;

  const shelf = (title, cards, nav) => (cards.length ? `<section class="sp-shelf">${sectionTitle(title, nav)}<div class="sp-cards">${cards.join('')}</div></section>` : '');

  // ---- Các trang ---------------------------------------------------------------------------------------------
  function homePage() {
    const recent = readRecent();
    const quick = ['liked', 'all', 'love', 'mood', 'fun', 'bolero', 'international', 'atsh-2025'];
    const popular = artists().slice(0, 14);
    const added = api.newestIds.filter((id) => byId.has(id) && coverOf(id)).slice(0, 14);
    return `
      <div class="sp-page sp-home">
        <div class="sp-chips">
          <img class="sp-avatar" src="/app-icon.jpg?v=2" alt="" />
          <button type="button" class="is-on">Tất cả</button>
          <button type="button" data-nav="playlist:liked">Đã thích</button>
          <button type="button" data-nav="playlist:offline">Đã tải</button>
          <button type="button" data-action="karaoke-room">Karaoke</button>
        </div>
        <div class="sp-quick">${quick.map((id) => `<button type="button" class="sp-tile" data-nav="playlist:${id}" data-context="playlist:${id}">${playlistArt(id)}<strong>${escapeHtml(playlist(id).title)}</strong><em class="sp-eq"><s></s><s></s><s></s><s></s></em></button>`).join('')}</div>
        ${shelf('Nghe gần đây', recent.map(songCard))}
        ${shelf('Dành cho Vy', ['love', 'mood', 'fun', 'country', 'bolero', 'international', 'atsh-2024', 'atsh-2025', 'thsh', 'exsh'].filter(playlist).map(playlistCard), 'library')}
        ${shelf('Nghệ sĩ nổi bật', popular.map(artistCard))}
        ${shelf('Mới thêm vào kho', added.map(songCard))}
      </div>`;
  }

  const collectionKey = () => (route.startsWith('artist:') || route.startsWith('playlist:') ? route : '');

  function collection(key) {
    const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    if (kind === 'playlist') {
      const list = playlist(id);
      return list && { key, kind: 'Playlist', title: list.title, songs: list.songs, ids: list.songs.map((song) => song.songId), playlistId: id };
    }
    if (kind === 'artist') {
      const artist = artists().find((item) => item.key === id);
      if (!artist) return null;
      return { key, kind: 'Nghệ sĩ', title: artist.name, songs: artist.songIds.map((songId) => byId.get(songId)), ids: artist.songIds, artist };
    }
    return null;
  }

  /** Danh sách đang phát khi bấm một bài ở trang hiện tại. */
  function contextFor(key, songId) {
    const found = collection(key);
    if (found) return { key, kind: found.kind, label: found.title, ids: found.ids };
    // Trang chủ / tìm kiếm: phát tiếp trong danh mục của bài đó, giống "radio" của bài.
    const song = byId.get(songId);
    const category = api.categories.find((item) => item.id === song?.category) || api.categories[0];
    const list = playlist(category.id);
    return { key: `playlist:${category.id}`, kind: 'Playlist', label: list.title, ids: list.songs.map((item) => item.songId) };
  }

  function actionBar(found, extra = '') {
    const offline = api.offlineIds();
    const allOffline = found.ids.length > 0 && found.ids.every((id) => offline.has(id));
    return `
      <div class="sp-actions">
        <button class="sp-bigplay" type="button" data-action="play-collection" aria-label="Phát ${escapeHtml(found.title)}" ${found.ids.length ? '' : 'disabled'}>${icon('play', 'i-play')}${icon('pause', 'i-pause')}</button>
        <button class="sp-act sp-shuffle${api.mode().shuffle ? ' is-on' : ''}" type="button" data-action="shuffle" aria-pressed="${api.mode().shuffle}" aria-label="Trộn bài">${icon('shuffle')}</button>
        <button class="sp-act${allOffline ? ' is-on' : ''}" type="button" data-action="download-all" aria-label="Tải cả danh sách để nghe offline" ${found.ids.length ? '' : 'disabled'}>${icon(allOffline ? 'downloaded' : 'download')}</button>
        <button class="sp-act" type="button" data-action="collection-menu" aria-label="Tùy chọn danh sách">${icon('more')}</button>
        ${extra}
      </div>`;
  }

  const filterBox = () => `<label class="sp-filter">${icon('search')}<input type="search" autocomplete="off" placeholder="Tìm trong danh sách" value="${escapeHtml(filter)}" data-filter /></label>`;

  function filtered(songs) {
    if (!filter.trim()) return songs;
    return searchLibrary(songs, [], filter, artistOf).songs;
  }

  function emptyState(found) {
    const text = filter.trim() ? ['Không có bài nào khớp', 'Thử gõ từ khóa khác nhé.']
      : found.playlistId === 'liked' ? ['Những bài em thích sẽ ở đây', 'Bấm dấu ⊕ cạnh tên bài để thêm vào.']
        : found.playlistId === 'offline' ? ['Chưa tải bài nào', 'Mở menu ⋯ của một bài rồi chọn Tải xuống.'] : ['Danh sách đang trống', ''];
    return `<div class="sp-empty"><strong>${text[0]}</strong><span>${text[1]}</span></div>`;
  }

  function metaLine(found) {
    const total = formatTotal(found.ids.reduce((sum, id) => sum + (durations?.get(id) || 0), 0));
    return [`<b>Lịch của Vy</b>`, `${found.ids.length} bài hát${total ? `, <span class="sp-total">${total}</span>` : ''}`].join(' • ');
  }

  function playlistPage(found) {
    const songs = filtered(found.songs);
    const title = found.title;
    return `
      <div class="sp-page sp-collection">
        ${stickyHead(found)}
        <header class="sp-hero">
          <button class="sp-back" type="button" data-action="back" aria-label="Quay lại">${icon('left')}</button>
          <div class="sp-hero-cover">${playlistArt(found.playlistId)}</div>
          <div class="sp-hero-text">
            <span class="sp-hero-kind">Playlist</span>
            <h1 class="${title.length > 22 ? 'is-long' : title.length > 12 ? 'is-medium' : ''}">${escapeHtml(title)}</h1>
            <p class="sp-hero-meta"><img src="/app-icon.jpg?v=2" alt="" />${metaLine(found)}</p>
          </div>
        </header>
        <div class="sp-body">
          ${actionBar(found, filterBox())}
          <div data-rows>${songs.length ? table(songs) : emptyState(found)}</div>
        </div>
      </div>`;
  }

  function artistPage(found) {
    const info = artistInfo(found.title);
    const image = sizedImage(info?.image || coverOf(found.ids.find((id) => coverOf(id)) || ''), 1200);
    const songs = filtered(found.songs);
    return `
      <div class="sp-page sp-collection sp-artist-page">
        ${stickyHead(found)}
        <header class="sp-hero sp-hero-artist"${bg(image)}>
          <button class="sp-back" type="button" data-action="back" aria-label="Quay lại">${icon('left')}</button>
          <div class="sp-hero-text">
            <h1 class="${found.title.length > 18 ? 'is-long' : ''}">${escapeHtml(found.title)}</h1>
            <p class="sp-hero-meta">${metaLine(found)}</p>
          </div>
        </header>
        <div class="sp-body">
          ${actionBar(found)}
          <section class="sp-shelf">${sectionTitle('Phổ biến')}<div data-rows>${table(songs, { album: true })}</div></section>
          ${info?.bio ? `<section class="sp-shelf">${sectionTitle('Giới thiệu')}
            <a class="sp-about" href="${escapeHtml(info.url)}" target="_blank" rel="noopener noreferrer"${bg(info.image)}><span><p>${escapeHtml(info.bio)}</p><small>Theo Wikipedia ↗</small></span></a></section>` : ''}
        </div>
      </div>`;
  }

  function stickyHead(found) {
    return `<div class="sp-sticky" aria-hidden="true">
      <button class="sp-back" type="button" data-action="back" tabindex="-1">${icon('left')}</button>
      <button class="sp-bigplay" type="button" data-action="play-collection" tabindex="-1">${icon('play', 'i-play')}${icon('pause', 'i-pause')}</button>
      <strong>${escapeHtml(found.title)}</strong></div>`;
  }

  function browseGrid() {
    const ids = playlistIds();
    return `<h2 class="sp-browse-title">Duyệt tìm tất cả</h2>
      <div class="sp-browse">${ids.map((id) => {
        const item = playlist(id);
        const sample = item.songs.find((song) => coverOf(song.songId));
        return `<button type="button" data-nav="playlist:${id}" style="background-color:${TILE_COLORS[id] || '#8c2f5c'}"><strong>${escapeHtml(item.title)}</strong>${sample ? songArt(sample.songId, '', mediumCover(sample.songId)) : ''}</button>`;
      }).join('')}</div>`;
  }

  function searchResults() {
    if (!query.trim()) return browseGrid();
    const result = searchLibrary(api.songs, artists(), query, artistOf);
    if (!result.songs.length && !result.artists.length) {
      return `<div class="sp-empty"><strong>Không tìm thấy “${escapeHtml(query.trim())}”</strong><span>Kiểm tra lại chính tả hoặc thử từ khóa khác.</span></div>`;
    }
    // Gõ đúng tên ca sĩ thì ca sĩ là kết quả hàng đầu, còn lại là bài hát.
    const topArtist = result.artists.find((artist) => artist.key === foldName(query)) || (!result.songs.length ? result.artists[0] : null);
    const topSong = topArtist ? null : result.songs[0];
    const top = topArtist
      ? `<button class="sp-top-result" type="button" data-nav="artist:${escapeHtml(topArtist.key)}"><span class="sp-art is-round"${bg(artistImage(topArtist))}></span><strong>${escapeHtml(topArtist.name)}</strong><small>Nghệ sĩ</small></button>`
      : `<button class="sp-top-result" type="button" data-play="${escapeHtml(topSong.songId)}">${songArt(topSong.songId, '', mediumCover(topSong.songId))}<strong>${escapeHtml(topSong.title)}</strong><small>Bài hát • ${escapeHtml(artistOf(topSong))}</small><span class="sp-card-play">${icon('play')}</span></button>`;
    const listed = result.songs.slice(0, 80);
    return `
      <div class="sp-search-top">
        <section class="sp-shelf">${sectionTitle('Kết quả hàng đầu')}${top}</section>
        <section class="sp-shelf sp-search-first">${sectionTitle('Bài hát')}${listed.length ? table(listed.slice(0, 4), { album: false }) : '<p class="sp-muted">Không có bài hát.</p>'}</section>
      </div>
      ${shelf('Nghệ sĩ', result.artists.slice(0, 8).map(artistCard))}
      ${listed.length > 4 ? `<section class="sp-shelf sp-search-rest">${sectionTitle('Tất cả bài hát khớp')}${table(listed, { album: true })}</section>` : ''}`;
  }

  function searchPage() {
    return `
      <div class="sp-page sp-search">
        <div class="sp-search-mobile">
          <h1><img class="sp-avatar" src="/app-icon.jpg?v=2" alt="" />Tìm kiếm</h1>
          <label class="sp-whitebox">${icon('search')}<input id="spPageSearch" type="search" autocomplete="off" placeholder="Bạn muốn nghe gì?" value="${escapeHtml(query)}" aria-label="Tìm bài hát hoặc nghệ sĩ" /></label>
        </div>
        <div data-results>${searchResults()}</div>
      </div>`;
  }

  function libraryRows() {
    if (libraryTab === 'artists') {
      return artists().slice(0, 80).map((artist) => `
        <button type="button" class="sp-lib-row" data-nav="artist:${escapeHtml(artist.key)}" data-context="artist:${escapeHtml(artist.key)}">
          <span class="sp-art is-round"${bg(artistImage(artist))}>${artistImage(artist) ? '' : icon('user')}</span>
          <span><strong>${escapeHtml(artist.name)}</strong><small>Nghệ sĩ • ${artist.songIds.length} bài</small></span><em class="sp-eq"><s></s><s></s><s></s><s></s></em></button>`).join('');
    }
    const ids = libraryTab === 'offline' ? ['offline'] : playlistIds();
    return ids.map((id) => {
      const item = playlist(id);
      return `<button type="button" class="sp-lib-row" data-nav="playlist:${id}" data-context="playlist:${id}">
        ${playlistArt(id)}<span><strong>${escapeHtml(item.title)}</strong><small>Playlist • ${item.songs.length} bài hát</small></span><em class="sp-eq"><s></s><s></s><s></s><s></s></em></button>`;
    }).join('');
  }

  const libraryChips = () => [['playlists', 'Playlist'], ['artists', 'Nghệ sĩ'], ['offline', 'Đã tải xuống']]
    .map(([id, label]) => `<button type="button" class="${libraryTab === id ? 'is-on' : ''}" data-library="${id}">${label}</button>`).join('');

  function libraryPage() {
    return `
      <div class="sp-page sp-library">
        <div class="sp-lib-head">
          <img class="sp-avatar" src="/app-icon.jpg?v=2" alt="" /><h1>Thư viện</h1>
          <button type="button" class="sp-act" data-nav="search" aria-label="Tìm kiếm">${icon('search')}</button>
          <button type="button" class="sp-act" data-action="theme" aria-label="Đổi giao diện sáng tối"></button>
        </div>
        <div class="sp-chips">${libraryChips()}</div>
        <div class="sp-lib-list">${libraryRows()}</div>
      </div>`;
  }

  function renderSide() {
    const scroll = side.querySelector('.sp-lib-list')?.scrollTop || 0;
    side.innerHTML = `
      <div class="sp-side-head"><button type="button" data-nav="library">${icon('library')}Thư viện</button></div>
      <div class="sp-chips">${libraryChips()}</div>
      <div class="sp-lib-list">${libraryRows()}</div>`;
    side.querySelector('.sp-lib-list').scrollTop = scroll;
  }

  // ---- Vẽ trang -----------------------------------------------------------------------------------------------
  function pageHtml() {
    if (route === 'search') return searchPage();
    if (route === 'library') return libraryPage();
    const found = collection(route);
    if (found) return found.artist ? artistPage(found) : playlistPage(found);
    return homePage();
  }

  function applyTint() {
    const page = main.querySelector('.sp-page');
    const found = collection(route);
    if (!page) return;
    let url = '';
    let fallback = 'hsl(330 46% 36%)';
    if (found?.playlistId === 'liked') fallback = '#5b3a9e';
    else if (found?.playlistId === 'offline') fallback = '#1f6a5c';
    else if (found) url = mediumCover(found.ids.find((id) => coverOf(id)) || '');
    page.style.setProperty('--tint', fallback);
    if (url) tintFor(url).then((color) => { if (color && page.isConnected) page.style.setProperty('--tint', color); });
  }

  function render({ keepScroll = false } = {}) {
    const top = main.scrollTop;
    const focused = document.activeElement;
    const refocus = main.contains(focused) && (focused.id === 'spPageSearch' ? '#spPageSearch' : focused.matches('[data-filter]') ? '[data-filter]' : '');
    main.innerHTML = pageHtml();
    main.scrollTop = keepScroll ? top : 0;
    if (refocus) {
      const input = main.querySelector(refocus);
      input?.focus({ preventScroll: true });
      input?.setSelectionRange?.(input.value.length, input.value.length);
    }
    root.querySelectorAll('.sp-tabs [data-nav], .sp-top [data-nav]').forEach((button) => {
      button.classList.toggle('is-on', button.dataset.nav === route);
    });
    root.dataset.route = route.split(':')[0];
    applyTint();
    paintTheme();
    updatePlaying();
    onScroll();
  }

  function refresh() {
    if (root.hidden) return;
    render({ keepScroll: true });
    renderSide();
    updatePlaying();
    if (!queuePanel.hidden) renderQueue();
  }

  function navigate(next, { replace = false } = {}) {
    if (next === route) { main.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (!replace) history.push({ route, top: main.scrollTop });
    route = next;
    filter = '';
    closeQueue();
    api.onNavigate();
    render();
  }

  function back() {
    const previous = history.pop();
    route = previous?.route || 'home';
    filter = '';
    render();
    main.scrollTop = previous?.top || 0;
    onScroll();
  }

  /** Đánh dấu bài/danh sách đang phát mà không vẽ lại cả trang. */
  function updatePlaying() {
    const { songId, playing, contextKey } = api.current();
    [root, queuePanel].forEach((scope) => scope.querySelectorAll('.sp-row[data-song]').forEach((element) => {
      const now = element.dataset.song === songId;
      element.classList.toggle('is-now', now);
      element.classList.toggle('is-sounding', now && playing);
    }));
    root.querySelectorAll('[data-context]').forEach((element) => {
      element.classList.toggle('is-now', element.dataset.context === contextKey);
      element.classList.toggle('is-sounding', element.dataset.context === contextKey && playing);
    });
    const here = Boolean(songId) && contextKey === collectionKey();
    root.querySelectorAll('.sp-bigplay').forEach((button) => button.classList.toggle('is-playing', here && playing));
    root.querySelectorAll('[data-action="shuffle"]').forEach((button) => {
      button.classList.toggle('is-on', api.mode().shuffle);
      button.setAttribute('aria-pressed', String(api.mode().shuffle));
    });
  }

  function onScroll() {
    const sticky = main.querySelector('.sp-sticky');
    if (!sticky) return;
    const hero = main.querySelector('.sp-hero');
    const threshold = (hero?.offsetHeight || 280) - 64;
    sticky.classList.toggle('is-visible', main.scrollTop > threshold);
    sticky.classList.toggle('show-play', main.scrollTop > threshold + 50);
  }

  // ---- Giao diện sáng / tối ----------------------------------------------------------------------------------
  function paintTheme() {
    const light = document.documentElement.dataset.spTheme === 'light';
    root.querySelectorAll('[data-action="theme"]').forEach((button) => { button.innerHTML = icon(light ? 'moon' : 'sun'); });
  }

  // ---- Menu (tờ trượt trên điện thoại, menu nổi trên máy tính) ------------------------------------------------
  let menu = null;
  function closeMenu() { menu?.remove(); menu = null; }

  function openSheet({ head = '', items, anchor = null }) {
    closeMenu();
    menu = document.createElement('div');
    menu.className = 'sp sp-menu-back';
    menu.innerHTML = `<div class="sp-menu" role="menu">${head}${items.map((item, index) => `
      <button type="button" role="menuitem" data-item="${index}" class="${item.active ? 'is-on' : ''}">${icon(item.icon)}<span>${escapeHtml(item.label)}</span></button>`).join('')}
      <button type="button" class="sp-menu-close" data-close>Đóng</button></div>`;
    menu.addEventListener('click', (event) => {
      const chosen = event.target.closest('[data-item]');
      if (chosen) {
        const item = items[Number(chosen.dataset.item)];
        closeMenu();
        item.run();
        return;
      }
      if (event.target === menu || event.target.closest('[data-close]')) closeMenu();
    });
    menu.addEventListener('contextmenu', (event) => { event.preventDefault(); closeMenu(); });
    document.body.appendChild(menu);
    const box = menu.querySelector('.sp-menu');
    if (isDesktop() && anchor) {
      const rect = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = box;
      box.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))}px`;
      box.style.top = `${rect.bottom + height + 8 > window.innerHeight ? Math.max(8, rect.top - height - 4) : rect.bottom + 4}px`;
    }
    box.querySelector('button')?.focus({ preventScroll: true });
  }

  const sheetHead = (art, title, subtitle) => `<div class="sp-menu-head">${art}<span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(subtitle)}</small></span></div>`;

  function songMenu(songId, anchor, extra = []) {
    const song = byId.get(songId);
    if (!song) return;
    const liked = api.isLiked(songId);
    const saved = api.offlineIds().has(songId);
    const artist = splitArtists(artistOf(song))[0];
    openSheet({
      anchor,
      head: sheetHead(songArt(songId), song.title, artistOf(song)),
      items: [
        { icon: liked ? 'checkCircle' : 'plusCircle', label: liked ? 'Xóa khỏi Bài hát đã thích' : 'Thêm vào Bài hát đã thích', active: liked, run: () => api.toggleLike(songId) },
        { icon: 'addQueue', label: 'Thêm vào hàng chờ', run: () => api.addToQueue(songId) },
        ...(artist ? [{ icon: 'user', label: 'Chuyển đến nghệ sĩ', run: () => openArtist(artist) }] : []),
        ...(hasAudio(songId) ? [{ icon: saved ? 'downloaded' : 'download', label: saved ? 'Xóa bản đã tải' : 'Tải xuống', active: saved, run: () => (saved ? api.removeDownload(songId) : api.download([songId])) }] : []),
        { icon: 'mic', label: 'Hát karaoke bài này', run: () => api.openKaraoke(songId) },
        ...extra
      ]
    });
  }

  function collectionMenu(anchor) {
    const found = collection(route);
    if (!found) return;
    const art = found.playlistId ? playlistArt(found.playlistId) : `<span class="sp-art is-round"${bg(artistImage(found.artist))}></span>`;
    openSheet({
      anchor,
      head: sheetHead(art, found.title, `${found.ids.length} bài hát`),
      items: [
        { icon: 'addQueue', label: 'Thêm tất cả vào hàng chờ', run: () => api.addToQueue(...found.ids) },
        { icon: 'mic', label: 'Vào phòng karaoke', run: () => api.openKaraoke('') },
        ...(found.playlistId === 'liked' && found.ids.length ? [{ icon: 'minus', label: 'Bỏ thích tất cả', run: () => api.clearLikes() }] : [])
      ]
    });
  }

  // ---- Hàng chờ ------------------------------------------------------------------------------------------------
  const queuePanel = document.createElement('aside');
  queuePanel.className = 'sp sp-queue';
  queuePanel.hidden = true;
  queuePanel.setAttribute('aria-label', 'Hàng chờ');
  document.body.appendChild(queuePanel);

  function queueRow(songId, attributes) {
    const song = byId.get(songId);
    if (!song) return '';
    return `<div class="sp-row" role="button" tabindex="0" data-song="${escapeHtml(songId)}" ${attributes}>
      ${songArt(songId, 'sp-thumb')}
      <span class="sp-names"><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(artistOf(song))}</small></span>
      <em class="sp-eq"><s></s><s></s><s></s><s></s></em>
      ${attributes.includes('data-queued') ? `<button class="sp-act" type="button" data-remove aria-label="Bỏ khỏi hàng chờ">${icon('minus')}</button>` : ''}
    </div>`;
  }

  function renderQueue() {
    const snapshot = api.queueSnapshot();
    const scroll = queuePanel.querySelector('.sp-queue-body')?.scrollTop || 0;
    queuePanel.innerHTML = `
      <header><strong>Hàng chờ</strong><button type="button" class="sp-act" data-close aria-label="Đóng hàng chờ">${icon('close')}</button></header>
      <div class="sp-queue-body">
        <h3>Đang phát</h3>
        ${snapshot.current ? queueRow(snapshot.current, 'data-current') : '<p class="sp-muted">Chưa phát bài nào.</p>'}
        ${snapshot.userQueue.length ? `<div class="sp-queue-title"><h3>Tiếp theo trong hàng chờ</h3><button type="button" data-clear>Xóa hàng chờ</button></div>
          ${snapshot.userQueue.map((id, index) => queueRow(id, `data-queued="${index}"`)).join('')}` : ''}
        ${snapshot.upcoming.length ? `<h3>Tiếp theo từ: ${escapeHtml(snapshot.label)}</h3>${snapshot.upcoming.map((id) => queueRow(id, 'data-upcoming')).join('')}` : ''}
      </div>`;
    queuePanel.querySelector('.sp-queue-body').scrollTop = scroll;
    updatePlaying();
  }

  function openQueue() {
    queuePanel.hidden = false;
    document.body.classList.add('sp-queue-on');
    renderQueue();
    api.onLayout();
  }
  function closeQueue() {
    if (queuePanel.hidden) return;
    queuePanel.hidden = true;
    document.body.classList.remove('sp-queue-on');
    api.onLayout();
  }

  queuePanel.addEventListener('click', (event) => {
    if (event.target.closest('[data-close]')) { closeQueue(); return; }
    if (event.target.closest('[data-clear]')) { api.clearQueue(); return; }
    const element = event.target.closest('[data-song]');
    if (!element) return;
    if (event.target.closest('[data-remove]')) { api.removeFromQueue(Number(element.dataset.queued)); return; }
    if (element.hasAttribute('data-current')) { api.toggle(); return; }
    if (element.hasAttribute('data-queued')) api.playQueued(Number(element.dataset.queued));
    else api.playUpcoming(element.dataset.song);
  });

  // ---- Thao tác ------------------------------------------------------------------------------------------------
  function playCollection(found, { toggleIfCurrent = true } = {}) {
    if (!found?.ids.length) return;
    const { songId, contextKey } = api.current();
    if (toggleIfCurrent && songId && contextKey === found.key) { api.toggle(); return; }
    const playable = found.ids.filter(hasAudio);
    const pool = playable.length ? playable : found.ids;
    const first = api.mode().shuffle ? pool[Math.floor(Math.random() * pool.length)] : pool[0];
    api.play(first, { key: found.key, kind: found.kind, label: found.title, ids: found.ids });
  }

  function playSong(songId, key) {
    const current = api.current();
    if (current.songId === songId && (!key || current.contextKey === key)) {
      // Chạm lại bài đang phát: máy tính thì tạm dừng/phát, điện thoại thì mở màn hình "Đang phát".
      if (isDesktop()) api.toggle();
      else api.expand();
      return;
    }
    api.play(songId, contextFor(key, songId));
  }

  root.addEventListener('click', (event) => {
    const artistLink = event.target.closest('a[data-artist]');
    if (artistLink && isDesktop()) { event.stopPropagation(); navigate(`artist:${artistLink.dataset.artist}`); return; }

    const action = event.target.closest('[data-action]');
    if (action) {
      const name = action.dataset.action;
      const songId = action.closest('[data-song]')?.dataset.song;
      if (name === 'like') api.toggleLike(songId);
      else if (name === 'menu') songMenu(songId, action);
      else if (name === 'back') back();
      else if (name === 'close') close();
      else if (name === 'theme') { api.toggleTheme(); paintTheme(); }
      else if (name === 'karaoke-room') api.openKaraoke('');
      else if (name === 'play-collection') playCollection(collection(route));
      else if (name === 'play-playlist') { event.stopPropagation(); playCollection(collection(`playlist:${action.dataset.id}`)); }
      else if (name === 'shuffle') api.toggleShuffle();
      else if (name === 'collection-menu') collectionMenu(action);
      else if (name === 'download-all') {
        const found = collection(route);
        if (found) api.download(found.ids.filter((id) => hasAudio(id) && !api.offlineIds().has(id)), { confirmFirst: true, label: found.title });
      }
      return;
    }
    const libraryButton = event.target.closest('[data-library]');
    if (libraryButton) {
      libraryTab = libraryButton.dataset.library;
      renderSide();
      if (route === 'library') render({ keepScroll: true });
      updatePlaying();
      return;
    }
    const nav = event.target.closest('[data-nav]');
    if (nav) {
      const fromTabs = Boolean(nav.closest('.sp-tabs'));
      if (fromTabs) history = [];
      navigate(nav.dataset.nav, { replace: fromTabs });
      return;
    }
    const card = event.target.closest('[data-play]');
    if (card) { playSong(card.dataset.play, ''); return; }
    const songRow = event.target.closest('.sp-row[data-song]');
    if (songRow) playSong(songRow.dataset.song, collectionKey());
  });

  root.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.sp-row[data-song]')) {
      event.preventDefault();
      playSong(event.target.dataset.song, collectionKey());
    }
  });
  root.addEventListener('contextmenu', (event) => {
    const songRow = event.target.closest('.sp-row[data-song]');
    if (!songRow) return;
    event.preventDefault();
    songMenu(songRow.dataset.song, songRow.querySelector('.sp-rowmore'));
  });

  root.addEventListener('input', (event) => {
    if (event.target.id === 'spTopSearch' || event.target.id === 'spPageSearch') {
      query = event.target.value;
      if (event.target.id === 'spPageSearch') topSearch.value = query;
      if (route !== 'search') { navigate('search'); return; }
      const results = main.querySelector('[data-results]');
      if (results) results.innerHTML = searchResults();
      main.scrollTop = 0;
      updatePlaying();
      return;
    }
    if (event.target.matches('[data-filter]')) {
      filter = event.target.value;
      const found = collection(route);
      const songs = found ? filtered(found.songs) : [];
      const rows = main.querySelector('[data-rows]');
      if (rows) rows.innerHTML = songs.length ? table(songs) : emptyState(found);
      updatePlaying();
    }
  });
  topSearch.addEventListener('focus', () => { if (route !== 'search') navigate('search'); });
  main.addEventListener('scroll', onScroll, { passive: true });

  function open() {
    root.hidden = false;
    document.body.classList.add('sp-open');
    render();
    renderSide();
    updatePlaying();
    api.onLayout();
    loadSongMeta().then(() => { artistsCache = null; refresh(); });
  }

  function close() {
    closeMenu();
    closeQueue();
    if (root.hidden) return;
    root.hidden = true;
    document.body.classList.remove('sp-open');
    api.onLayout();
  }

  function openArtist(name) {
    const key = foldName(splitArtists(name)[0]);
    if (!artists().some((artist) => artist.key === key)) return;
    if (root.hidden) open();
    api.onNavigate();
    navigate(`artist:${key}`);
  }

  loadDurations();

  return {
    open, close, refresh, updatePlaying, noteRecent, openArtist, openSheet, sheetHead, songArt, songMenu, closeMenu, hasAudio,
    openQueue, closeQueue, renderQueue,
    isOpen: () => !root.hidden,
    isQueueOpen: () => !queuePanel.hidden,
    isMenuOpen: () => Boolean(menu),
    hasAudio
  };
}
