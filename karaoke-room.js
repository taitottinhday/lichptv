/**
 * Phòng karaoke: màn hình riêng, chỉ phát beat (đã tách giọng ca sĩ) và lời chạy theo nhạc kiểu quán karaoke.
 * Tách hẳn khỏi trình nghe nhạc: muốn nghe thì phát bản gốc ở trình nghe, muốn hát thì vào phòng này.
 */
import { audioDurationMatches, normalizeLyricText, validateSyncPayload } from './lyric-sync.js';
import { OFFSET_STEP_SECONDS, clampOffset, lineTokens, nextInLine, offsetLabel, stageAt, wordFill, wordTimes } from './karaoke-stage.js';
import { MIN_LINE_SAMPLES, karaokePitchFromBuffer, lineGrade, lineScore, summarizePerformance, voiceThreshold } from './karaoke-judge.js';
import { showScore } from './karaoke-score.js';
import { createKaraokeScenery } from './karaoke-scenery.js';
import {
  KEY_LIMIT, TEMPO_MAX, TEMPO_MIN, TEMPO_STEP, clampKey, clampTempo, createKaraokeSound, keyLabel, readTune, readVocalMode, saveTune,
  saveVocalMode, tempoLabel
} from './karaoke-sound.js';

const NEXT_SONG_DELAY_MS = 2500;
const JUDGE_LIMIT_SECONDS = 480;
const START_HINT = 'Chạm ▶ để bắt đầu hát.';
// Mỗi chế độ giọng ca sĩ là một file riêng trên server ('' là bản gốc của trình nghe nhạc).
const VOCAL_VARIANTS = { off: 'karaoke', guide: 'guide', full: '' };
// Mức chỉnh chữ sớm/trễ lưu theo máy: độ trễ là do loa/tai nghe, không phải do bài hát.
const OFFSET_STORAGE_KEY = 'lichptv-karaoke-offset';

function readOffset() {
  try {
    return clampOffset(window.localStorage.getItem(OFFSET_STORAGE_KEY));
  } catch {
    return 0;
  }
}

function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** iPhone không cho web chỉnh âm lượng (chỉ nút cứng), nên chỉ hiện thanh âm lượng khi trình duyệt nghe lệnh. */
function volumeIsAdjustable() {
  try {
    const probe = document.createElement('audio');
    probe.volume = 0.5;
    return Math.abs(probe.volume - 0.5) < 0.01;
  } catch {
    return false;
  }
}

/**
 * @param {object} options
 * @param {Array<{songId: string, title: string, artist?: string}>} options.songs  toàn bộ bài của app
 * @param {() => string} options.getToken           token đăng nhập của màn hình đang xem
 * @param {(song: object) => boolean} options.isFavorite  bài trong "danh sách mình sẽ hát"
 * @param {() => void} options.beforeOpen           tắt trình nghe nhạc trước khi vào phòng
 */
export function createKaraokeRoom({ songs, getToken, isFavorite = () => false, beforeOpen }) {
  const $ = (id) => document.getElementById(id);
  const root = $('karaokeRoom');
  const audio = $('karaokeRoomAudio');
  if (!root || !audio) return { open() {}, close() {}, isOpen: () => false };

  const play = $('krPlay');
  const seek = $('krSeek');
  const card = $('krCard');
  const countdown = $('krCountdown');
  const lineElements = [$('krLineTop'), $('krLineBottom')];
  const slotState = new WeakMap();
  const scenery = createKaraokeScenery({ root, stage: $('krStage') });
  const sound = createKaraokeSound({ audio });

  let readySongs = [];
  let catalogMessage = '';
  let current = null; // { song, lines, audioDuration, ready, failed }
  let requestId = 0;
  let autoplay = false;
  let frameId = 0;
  let nextTimer = 0;
  let wakeLock = null;
  let judge = null;
  let judgeRequest = 0;
  let autoJudge = false; // đã bật chấm điểm thì bài sau tự chấm tiếp
  let dragging = false;
  let opener = null;
  let historyEntry = false;
  let ignorePop = false;
  let waiting = []; // songId trong hàng "hát sau"
  let offset = readOffset(); // giây; dương là chữ chạy trễ lại
  let tune = { key: 0, tempo: 1 }; // tông và nhịp của bài đang chọn
  let vocalMode = readVocalMode();
  let vocalRequest = 0;
  let guideIds = new Set();
  let echoBusy = false; // đang chờ cấp quyền mic

  const isOpen = () => !root.hidden;
  const setStatus = (message = '') => { $('krStatus').textContent = message; };

  // ---- Danh sách bài hát được --------------------------------------------------------------------------
  async function loadCatalog() {
    const token = getToken();
    if (!token) throw new Error('Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.');
    const [tracksResponse, indexResponse] = await Promise.all([
      fetch('/api/karaoke/tracks', { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } }),
      fetch('/lyrics-sync/index.json', { cache: 'no-cache' })
    ]);
    if (tracksResponse.status === 401) throw new Error('Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.');
    const tracks = await tracksResponse.json().catch(() => ({}));
    if (!tracksResponse.ok || !Array.isArray(tracks.songIds) || !indexResponse.ok) throw new Error('Chưa tải được danh sách bài.');
    const index = await indexResponse.json();
    const beats = new Set(tracks.songIds);
    guideIds = new Set(Array.isArray(tracks.guideIds) ? tracks.guideIds : []);
    return songs.filter((song) => beats.has(song.songId) && index.songs?.[song.songId]?.status === 'verified');
  }

  /** Bài trong danh sách mình sẽ hát đứng trước, còn lại giữ thứ tự của app. */
  function orderedSongs() {
    return [...readySongs].sort((a, b) => Number(isFavorite(b)) - Number(isFavorite(a)));
  }

  function nextSong() {
    const songId = nextInLine(orderedSongs().map((song) => song.songId), waiting, current?.song.songId);
    return readySongs.find((song) => song.songId === songId) || null;
  }

  function showPicker(open) {
    $('krPicker').hidden = !open;
    $('krToggleSongs').setAttribute('aria-expanded', String(open));
    renderToggleSongs();
  }

  function renderToggleSongs() {
    const open = !$('krPicker').hidden;
    $('krToggleSongs').textContent = open ? '✕ Đóng danh sách' : `☰ Chọn bài${waiting.length ? ` (${waiting.length})` : ''}`;
  }

  function renderPicker() {
    const list = $('krSongList');
    const query = normalizeLyricText($('krSearch').value);
    const matches = orderedSongs().filter((song) => !query || normalizeLyricText(`${song.title} ${song.artist || ''}`).includes(query));
    list.textContent = '';
    matches.forEach((song) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'kr-song';
      button.dataset.krSong = song.songId;
      if (song.songId === current?.song.songId) button.setAttribute('aria-current', 'true');
      const title = document.createElement('strong');
      title.textContent = `${isFavorite(song) ? '♥ ' : ''}${song.title}`;
      const artist = document.createElement('small');
      artist.textContent = song.artist || '';
      button.append(title, artist);
      const position = waiting.indexOf(song.songId);
      const later = document.createElement('button');
      later.type = 'button';
      later.className = 'kr-later';
      later.dataset.krLater = song.songId;
      later.setAttribute('aria-pressed', String(position >= 0));
      later.setAttribute('aria-label', `${position >= 0 ? 'Bỏ khỏi hàng chờ' : 'Hát sau'}: ${song.title}`);
      later.textContent = position >= 0 ? `✓ ${position + 1}` : '＋';
      const row = document.createElement('div');
      row.className = 'kr-row';
      row.append(button, later);
      list.append(row);
    });
    let message = catalogMessage;
    if (!message && !readySongs.length) message = 'Chưa có bài nào có đủ beat và lời chạy theo nhạc.';
    else if (!message && !matches.length) message = 'Không tìm thấy bài này trong phòng karaoke (bài chưa có lời chạy theo nhạc thì chưa vào được).';
    else if (!message) message = `${readySongs.length} bài hát được · ♥ là bài trong danh sách mình sẽ hát · ＋ để hát sau.`;
    $('krPickerStatus').textContent = message;
    renderToggleSongs();
  }

  /** Thêm vào / bỏ khỏi hàng chờ, giữ nguyên chỗ đang cuộn trong danh sách. */
  function toggleLater(songId) {
    waiting = waiting.includes(songId) ? waiting.filter((id) => id !== songId) : [...waiting, songId];
    const scroll = $('krSongList').scrollTop;
    renderPicker();
    $('krSongList').scrollTop = scroll;
    $('krSongList').querySelector(`[data-kr-later="${songId}"]`)?.focus({ preventScroll: true });
    renderControls();
  }

  // ---- Chỉnh chữ sớm/trễ --------------------------------------------------------------------------------
  function renderOffset() {
    $('krSyncValue').textContent = offsetLabel(offset);
    $('krSyncReset').disabled = !offset;
  }

  function setOffset(value) {
    offset = clampOffset(value);
    try {
      window.localStorage.setItem(OFFSET_STORAGE_KEY, String(offset));
    } catch { /* Trình duyệt chặn lưu thì chỉ giữ trong lần này. */ }
    renderOffset();
    render();
  }

  // ---- Tông, nhịp, giọng ca sĩ, vang mic ----------------------------------------------------------------
  /** Giọng ca sĩ đang hiện trên nút: đang đổi thì là cái vừa bấm, không thì là file đang phát. */
  const shownVocal = () => current?.pending || current?.mode || vocalMode;

  function renderTune() {
    const key = sound.canShift ? tune.key : 0;
    $('krKeyValue').textContent = keyLabel(key);
    $('krKeyReset').disabled = !key;
    $('krKeyDown').disabled = !sound.canShift || key <= -KEY_LIMIT;
    $('krKeyUp').disabled = !sound.canShift || key >= KEY_LIMIT;
    $('krTempoValue').textContent = tempoLabel(tune.tempo);
    $('krTempoReset').disabled = tune.tempo === 1;
    $('krTempoDown').disabled = tune.tempo <= TEMPO_MIN;
    $('krTempoUp').disabled = tune.tempo >= TEMPO_MAX;
    ['krKeyDown', 'krKeyUp', 'krTempoDown', 'krTempoUp'].forEach((id) => { if (!current) $(id).disabled = true; });
    $('krEcho').disabled = !sound.canEcho || echoBusy;
    const noGuide = Boolean(current) && !guideIds.has(current.song.songId);
    root.querySelectorAll('[data-kr-vocal]').forEach((button) => {
      // Đánh dấu đúng thứ đang nghe: bài chưa có giọng dẫn thì đang là beat, dù máy vẫn nhớ "Hát dẫn".
      button.setAttribute('aria-pressed', String(button.dataset.krVocal === shownVocal()));
      button.disabled = button.dataset.krVocal === 'guide' && noGuide;
    });
    const echoOn = sound.echoOn;
    $('krEcho').textContent = echoOn ? '■ Tắt mic' : '🎤 Bật mic';
    $('krEcho').classList.toggle('is-on', echoOn);
    $('krMix').hidden = !echoOn;
    const toggle = $('krTuneToggle');
    const changed = [key ? `Tông ${keyLabel(key)}` : '', tune.tempo !== 1 ? `Nhịp ${tempoLabel(tune.tempo)}` : ''].filter(Boolean);
    toggle.textContent = `🎚 ${changed.join(' · ') || 'Chỉnh giọng'}`;
    toggle.classList.toggle('is-adjusted', Boolean(changed.length || offset));
  }

  /** Áp tông + nhịp của bài đang chọn. Gọi được nhiều lần; chưa đổi được tông thì chạm ▶ sẽ thử lại. */
  async function applyTune() {
    const song = current?.song;
    sound.setTempo(tune.tempo);
    renderTune();
    if (!sound.canShift) return;
    let applied = false;
    try {
      applied = await sound.setKey(tune.key);
    } catch (error) {
      console.error('Không đổi được tông:', error);
    }
    if (!applied && current?.song === song) setStatus('Chưa đổi được tông, đang hát tông gốc. Chạm ▶ để thử lại.');
    render();
  }

  function changeTune(changes) {
    if (!current) return;
    tune = { key: clampKey(changes.key ?? tune.key), tempo: clampTempo(changes.tempo ?? tune.tempo) };
    saveTune(current.song.songId, tune);
    applyTune();
  }

  /** Chuẩn bị Web Audio ngay trong thao tác chạm nếu bài sắp hát có tông riêng (iPhone đòi vậy). */
  function unlockFor(song) {
    sound.resume(); // nhạc đã đi qua Web Audio mà context đang ngủ thì bài mới sẽ câm
    if (song && readTune(song.songId).key) sound.unlock();
  }

  async function audioUrlFor(songId, mode) {
    const variant = VOCAL_VARIANTS[mode];
    const response = await fetch(`/api/audio/url/${encodeURIComponent(songId)}${variant ? `?variant=${variant}` : ''}`, {
      cache: 'no-store', headers: { Authorization: `Bearer ${getToken()}` }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.songId !== songId || (data.variant || '') !== variant || typeof data.audioUrl !== 'string') {
      throw Object.assign(new Error(data.error || 'Chưa mở được nhạc beat.'), { status: response.status });
    }
    const url = new URL(data.audioUrl, window.location.origin);
    if (url.origin !== window.location.origin) throw new Error('Đường dẫn audio không an toàn; đã chặn phát.');
    return url.href;
  }

  /** Bài chưa có bản giọng dẫn thì hát với beat, không báo lỗi cả bài. */
  async function audioUrlOrBeat(songId, mode) {
    try {
      return { url: await audioUrlFor(songId, mode), mode };
    } catch (error) {
      if (mode === 'off' || error.status !== 404) throw error;
      return { url: await audioUrlFor(songId, 'off'), mode: 'off' };
    }
  }

  /** Đổi giọng ca sĩ giữa chừng: thay file, giữ nguyên chỗ đang hát. */
  async function setVocal(mode) {
    if (mode === shownVocal()) return;
    vocalMode = mode;
    saveVocalMode(mode);
    if (current) current.pending = mode;
    renderTune();
    if (!current || current.failed) return;
    if (!current.ready && !current.resume) { loadSong(current.song, { start: autoplay }); return; }
    const target = current;
    const id = ++vocalRequest;
    try {
      const { url, mode: got } = await audioUrlOrBeat(target.song.songId, mode);
      if (id !== vocalRequest || current !== target) return;
      target.resume ||= { time: audio.currentTime, playing: !audio.paused && !audio.ended };
      target.ready = false;
      target.mode = got;
      target.pending = '';
      audio.src = url;
      audio.load();
      if (got !== mode) setStatus('Bài này chưa có giọng dẫn.');
    } catch (error) {
      if (id !== vocalRequest || current !== target) return;
      target.pending = ''; // chưa đổi được: nút trở lại đúng cái đang nghe, bấm lại để thử
      renderTune();
      setStatus(error instanceof TypeError ? 'Mất mạng, chưa đổi được.' : error.message);
    }
  }

  async function toggleEcho() {
    if (sound.echoOn) {
      sound.stopEcho();
      sound.setMusicLevel(1);
      renderTune();
      return;
    }
    echoBusy = true;
    $('krEcho').disabled = true;
    setStatus('Đang bật mic…');
    try {
      sound.setMusicLevel(Number($('krMusicLevel').value));
      const started = await sound.startEcho();
      setStatus(started ? 'Mic đã có vang. Nếu nghe hú thì tắt mic ngay nhé.' : 'Chưa bật được vang, thử lại nhé.');
      if (!started) sound.setMusicLevel(1);
      renderTune();
      if (started) $('krMix').scrollIntoView({ block: 'nearest' }); // ba thanh chỉnh nằm cuối bảng
    } catch (error) {
      sound.stopEcho();
      sound.setMusicLevel(1);
      setStatus(error.name === 'NotAllowedError'
        ? 'Mic đang bị từ chối quyền. Cho phép dùng mic trong cài đặt rồi thử lại nha.'
        : 'Chưa bật được mic, thử lại nhé.');
    } finally {
      echoBusy = false;
      renderTune();
    }
  }

  // ---- Màn hình lời ------------------------------------------------------------------------------------
  function showCard(kicker, title = '', detail = '') {
    card.hidden = false;
    $('krCardKicker').textContent = kicker;
    $('krCardTitle').textContent = title;
    $('krCardArtist').textContent = detail;
  }

  function paintLine(element, index, activeIndex, time) {
    let state = slotState.get(element);
    if (index === null) {
      if (state) { element.textContent = ''; element.removeAttribute('aria-label'); slotState.delete(element); }
      element.classList.remove('is-active');
      return;
    }
    if (!state || state.index !== index || state.lines !== current.lines) {
      const line = current.lines[index];
      element.textContent = '';
      const spans = lineTokens(line.text).map((token, position) => {
        if (position) element.append(' ');
        const span = document.createElement('span');
        span.className = 'kr-word';
        span.dataset.text = token;
        span.textContent = token;
        element.append(span);
        return span;
      });
      element.setAttribute('aria-label', line.text);
      state = { index, lines: current.lines, spans, times: wordTimes(line), fills: [] };
      slotState.set(element, state);
    }
    element.classList.toggle('is-active', index === activeIndex);
    wordFill(state.times, time).forEach((fill, position) => {
      const percent = Math.round(fill * 100);
      if (state.fills[position] === percent || !state.spans[position]) return;
      state.fills[position] = percent;
      state.spans[position].style.setProperty('--fill', `${percent}%`);
    });
  }

  function clearStage() {
    lineElements.forEach((element) => paintLine(element, null, -1, 0));
    countdown.textContent = '';
  }

  /** Phần thay đổi theo từng khung hình: thanh tua, ô lời, đếm ngược. */
  function render() {
    renderProgress();
    if (!current?.ready) return;
    const time = audio.currentTime - sound.delay - offset; // vị trí mà người hát thực sự đang nghe thấy
    const view = stageAt(current.lines, time);
    paintLine(lineElements[0], view.top, view.active, time);
    paintLine(lineElements[1], view.bottom, view.active, time);
    const dots = '●'.repeat(view.countdown);
    if (countdown.textContent !== dots) countdown.textContent = dots;
    const { title, artist = '' } = current.song;
    if (view.phase === 'intro') showCard('♪ NHẠC DẠO', title, artist);
    else if (view.phase === 'interlude') showCard('♪ NHẠC DẠO ♪', '', 'Chuẩn bị vào câu tiếp nhé…');
    else if (view.phase === 'outro' || audio.ended) showCard('👏 HẾT BÀI', title, artist);
    else card.hidden = true;
  }

  function renderProgress() {
    const time = current?.ready ? audio.currentTime : current?.resume?.time || 0;
    if (!dragging) seek.value = String(time);
    const elapsed = formatTime(time);
    if ($('krElapsed').textContent !== elapsed) $('krElapsed').textContent = elapsed;
  }

  /** Trạng thái các nút: chỉ cần cập nhật khi có sự kiện. */
  function renderControls() {
    const ready = Boolean(current?.ready);
    const duration = ready && Number.isFinite(audio.duration) ? audio.duration : 0;
    play.disabled = !ready && !current?.failed;
    play.textContent = current?.failed ? '↻' : audio.paused ? '▶' : 'Ⅱ';
    play.setAttribute('aria-label', current?.failed ? 'Thử tải lại' : audio.paused ? 'Phát' : 'Tạm dừng');
    seek.disabled = !ready;
    seek.max = String(duration);
    $('krDuration').textContent = formatTime(duration);
    $('krRestart').disabled = !ready;
    $('krNext').disabled = !nextSong();
    $('krJudge').disabled = !ready && !judge;
    renderProgress();
    renderTune();
  }

  function startLoop() {
    if (frameId) return;
    const tick = () => {
      frameId = 0;
      render();
      if (!audio.paused && !audio.ended) frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
  }

  // ---- Phát nhạc ---------------------------------------------------------------------------------------
  async function keepAwake(on) {
    if (!on) {
      wakeLock?.release?.().catch(() => {});
      wakeLock = null;
      return;
    }
    try {
      if (!wakeLock && navigator.wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch { /* Không bắt buộc. */ }
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator) || typeof window.MediaMetadata !== 'function' || !current) return;
    navigator.mediaSession.metadata = new window.MediaMetadata({ title: current.song.title, artist: current.song.artist || '', album: 'Phòng karaoke' });
    const actions = {
      play: () => audio.play().catch(() => {}),
      pause: () => audio.pause(),
      previoustrack: () => restart(),
      nexttrack: () => skip(),
      seekto: (details) => { if (Number.isFinite(details.seekTime)) audio.currentTime = details.seekTime; }
    };
    Object.entries(actions).forEach(([name, handler]) => {
      try { navigator.mediaSession.setActionHandler(name, handler); } catch { /* Trình duyệt không hỗ trợ. */ }
    });
  }

  function stopAudio() {
    stopLoop();
    audio.pause();
    if (audio.getAttribute('src')) {
      audio.removeAttribute('src');
      audio.load();
    }
  }

  function failSong(message) {
    if (!current) return;
    stopAudio();
    current.ready = false;
    current.failed = true;
    clearStage();
    showCard('⚠️ CHƯA HÁT ĐƯỢC', current.song.title, message);
    setStatus('Chạm ↻ để thử lại hoặc chọn bài khác.');
    renderControls();
  }

  async function loadSong(song, { start = true } = {}) {
    const id = ++requestId;
    vocalRequest += 1;
    window.clearTimeout(nextTimer);
    discardJudge();
    hideScore();
    stopAudio();
    if (vocalMode === 'full' && current?.song !== song) vocalMode = readVocalMode(); // nghe mẫu chỉ cho bài đang chọn
    current = { song, lines: [], audioDuration: 0, ready: false, failed: false, resume: null };
    tune = readTune(song.songId);
    applyTune();
    autoplay = start;
    waiting = waiting.filter((songId) => songId !== song.songId);
    clearStage();
    showCard('♪ BÀI TIẾP THEO', song.title, song.artist || '');
    scenery.show(song);
    $('krSongMeta').textContent = [song.title, song.artist].filter(Boolean).join(' · ');
    setStatus('Đang tải beat và lời…');
    renderControls();
    renderPicker();
    try {
      const [syncResponse, track] = await Promise.all([
        fetch(`/lyrics-sync/${encodeURIComponent(song.songId)}.json`, { cache: 'no-cache' }),
        audioUrlOrBeat(song.songId, vocalMode)
      ]);
      if (id !== requestId) return;
      const isJson = /json/i.test(syncResponse.headers.get('content-type') || '');
      const payload = syncResponse.ok && isJson ? validateSyncPayload(await syncResponse.json()) : null;
      if (id !== requestId) return;
      if (!payload) throw new Error('Bài này chưa có lời chạy theo nhạc.');
      current.lines = payload.lines;
      current.audioDuration = payload.audioDuration;
      current.mode = track.mode;
      audio.src = track.url;
      audio.load();
    } catch (error) {
      if (id !== requestId) return;
      failSong(error instanceof TypeError ? 'Mất mạng, chưa tải được bài này.' : error.message);
    }
  }

  function tryPlay() {
    audio.play().catch(() => {
      setStatus(START_HINT);
      renderControls();
    });
  }

  function restart() {
    if (!current?.ready) return;
    window.clearTimeout(nextTimer);
    audio.currentTime = 0;
    tryPlay();
    render();
  }

  function skip() {
    const next = nextSong();
    if (next) loadSong(next);
  }

  // ---- Chấm điểm bằng mic --------------------------------------------------------------------------------
  function renderJudgeButton() {
    const button = $('krJudge');
    button.classList.toggle('is-recording', Boolean(judge));
    button.textContent = judge ? '■ Xem điểm' : '🎙️ Chấm điểm';
  }

  function releaseJudge(session) {
    cancelAnimationFrame(session.frameId);
    session.source.disconnect();
    sound.dropMic('judge');
    $('krHud').hidden = true;
  }

  function discardJudge() {
    judgeRequest += 1;
    if (judge) releaseJudge(judge);
    judge = null;
    renderJudgeButton();
  }

  /** Kết thúc chấm và hiện điểm; trả về true nếu đã hiện bảng điểm. */
  function finishJudge() {
    const session = judge;
    if (!session) return false;
    judge = null;
    releaseJudge(session);
    renderJudgeButton();
    const result = summarizePerformance([...session.lines.values()]);
    if (!result) {
      setStatus('Hát thêm vài câu nữa ban giám khảo mới chấm được nha.');
      return false;
    }
    showScore($('karaokeScorePopup'), result, { songId: current.song.songId, title: current.song.title, context: session.context });
    $('doneKaraokeScorePopup').focus({ preventScroll: true });
    return true;
  }

  /** Khen chê ngay khi vừa hết một câu, cộng dồn lên thanh điểm. */
  function praise(session, line) {
    const score = lineScore(line);
    const grade = lineGrade(score);
    session.combo = grade.good ? session.combo + 1 : 0;
    const summary = summarizePerformance([...session.lines.values()].filter((item) => item.graded));
    $('krHudScore').textContent = String(summary?.total || 0);
    $('krMeter').style.width = `${summary?.total || 0}%`;
    const node = $('krPraise');
    node.textContent = session.combo >= 3 ? `${grade.label} ×${session.combo}` : grade.label;
    node.classList.remove('is-pop');
    void node.offsetWidth;
    node.classList.add('is-pop');
  }

  function listen(session) {
    const { analyser, buffer, context } = session;
    analyser.getFloatTimeDomainData(buffer);
    let sum = 0;
    for (let index = 0; index < buffer.length; index += 1) sum += buffer[index] * buffer[index];
    const rms = Math.sqrt(sum / buffer.length);
    const time = audio.currentTime - sound.delay - offset;
    const at = current.lines.findIndex((item) => time >= item.start && time <= item.end);
    // Câu vừa trôi qua thì chấm luôn.
    session.lines.forEach((line, index) => {
      if (line.graded || index === at || time < current.lines[index].end || line.total < MIN_LINE_SAMPLES) return;
      line.graded = true;
      praise(session, line);
    });
    if (at < 0) {
      // Chỉ lấy tiếng ồn nền ở chỗ cách xa câu hát, để giọng ngân không bị tính là ồn.
      if (!current.lines.some((item) => time > item.start - 1.5 && time < item.end + 1.5)) {
        session.quiet.push(rms);
        if (session.quiet.length > 80) session.quiet.shift();
      }
      return;
    }
    if (!session.lines.has(at)) session.lines.set(at, { total: 0, active: 0, rms: 0, pitches: [], graded: false });
    const line = session.lines.get(at);
    line.total += 1;
    if (rms >= voiceThreshold(session.quiet)) {
      line.active += 1;
      line.rms += rms;
      const pitch = karaokePitchFromBuffer(buffer, context.sampleRate);
      if (pitch) line.pitches.push(pitch);
    }
  }

  async function startJudge() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!navigator.mediaDevices?.getUserMedia || !AudioContextClass) {
      setStatus('Trình duyệt này chưa hỗ trợ chấm bằng mic.');
      return;
    }
    const id = ++judgeRequest;
    $('krJudge').disabled = true;
    setStatus('Đang bật mic…');
    try {
      const context = sound.ensureContext();
      const stream = await sound.takeMic('judge');
      if (id !== judgeRequest || !isOpen()) { if (!judge) sound.dropMic('judge'); return; }
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.2;
      const session = judge = {
        context, analyser, buffer: new Float32Array(analyser.fftSize),
        lines: new Map(), quiet: [], combo: 0, frameId: 0, lastSampleAt: 0, source: null,
        // Bật vang giữa chừng thì mic được mở lại, phải nối lại chỗ nghe.
        listenTo(next) {
          this.source?.disconnect();
          this.source = context.createMediaStreamSource(next);
          this.source.connect(analyser);
        }
      };
      session.listenTo(stream);
      autoJudge = true;
      $('krHud').hidden = false;
      $('krHudScore').textContent = '0';
      $('krMeter').style.width = '0%';
      $('krPraise').textContent = 'Hát thôi nào 🎤';
      const sample = (now) => {
        if (judge !== session) return;
        // Chỉ tính lúc nhạc đang chạy: tạm dừng không bị trừ điểm.
        if (now - session.lastSampleAt >= 120 && !audio.paused && current?.ready) {
          session.lastSampleAt = now;
          listen(session);
        }
        session.frameId = requestAnimationFrame(sample);
      };
      session.frameId = requestAnimationFrame(sample);
      setStatus(audio.paused ? 'Mic đã bật · chạm ▶ rồi hát nhé.' : 'Mic đã bật, hát thôi! Đeo tai nghe thì chấm chuẩn hơn.');
      renderJudgeButton();
    } catch (error) {
      if (!judge) sound.dropMic('judge');
      setStatus(error.name === 'NotAllowedError'
        ? 'Mic đang bị từ chối quyền. Cho phép dùng mic trong cài đặt rồi thử lại nha.'
        : 'Chưa bật được mic, thử lại nhé.');
    } finally {
      renderControls();
    }
  }

  function hideScore() {
    $('karaokeScorePopup').hidden = true;
  }

  /** Đóng bảng điểm: hát xong bài thì sang bài kế tiếp. */
  function closeScore() {
    hideScore();
    if (audio.ended) {
      const next = nextSong();
      if (next) { loadSong(next); return; }
    }
    $('krJudge').focus();
  }

  // ---- Vào / ra phòng ------------------------------------------------------------------------------------
  async function open(songId = '') {
    if (!isOpen()) {
      offset = readOffset();
      renderOffset();
      vocalMode = readVocalMode();
      sound.enter();
      opener = document.activeElement;
      beforeOpen?.();
      root.hidden = false;
      document.body.classList.add('karaoke-room-open');
      window.history.pushState({ karaokeRoom: true }, '');
      historyEntry = true;
    }
    stopAudio();
    current = null;
    tune = { key: 0, tempo: 1 };
    vocalRequest += 1;
    clearStage();
    scenery.show(null);
    unlockFor(songs.find((item) => item.songId === songId));
    showPicker(!songId);
    showCard('🎤 PHÒNG KARAOKE', 'Chọn một bài để hát', 'Chưa thuộc bài thì bật “Hát dẫn” trong 🎚 Chỉnh giọng.');
    $('krSongMeta').textContent = 'Chọn một bài để hát';
    setStatus('');
    catalogMessage = readySongs.length ? '' : 'Đang tải danh sách bài…';
    renderPicker();
    renderControls();
    $('krExit').focus();
    const id = ++requestId;
    try {
      readySongs = await loadCatalog();
      catalogMessage = '';
    } catch (error) {
      catalogMessage = error instanceof TypeError ? 'Phòng karaoke cần có mạng.' : error.message;
    }
    if (!isOpen()) return;
    renderPicker();
    renderControls();
    // Đã chọn bài khác (hoặc thoát rồi vào lại) trong lúc chờ thì không chen ngang.
    if (!songId || id !== requestId) return;
    const song = readySongs.find((item) => item.songId === songId);
    if (song) { loadSong(song); return; }
    showPicker(true);
    if (!catalogMessage) $('krPickerStatus').textContent = 'Bài vừa nghe chưa có beat hoặc lời chạy theo nhạc. Chọn bài khác nhé.';
  }

  function close({ fromHistory = false } = {}) {
    if (!isOpen()) return;
    requestId += 1;
    vocalRequest += 1;
    window.clearTimeout(nextTimer);
    autoJudge = false;
    discardJudge();
    hideScore();
    stopAudio();
    sound.leave();
    sound.setMusicLevel(1);
    $('krTune').hidden = true;
    $('krTuneToggle').setAttribute('aria-expanded', 'false');
    keepAwake(false);
    current = null;
    clearStage();
    scenery.clear();
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
    root.hidden = true;
    document.body.classList.remove('karaoke-room-open');
    if (historyEntry) {
      historyEntry = false;
      if (!fromHistory) { ignorePop = true; window.history.back(); }
    }
    opener?.focus?.();
  }

  // ---- Sự kiện -------------------------------------------------------------------------------------------
  audio.addEventListener('loadedmetadata', () => {
    if (!current || !current.lines.length) return;
    if (!audioDurationMatches(current.audioDuration, audio.duration)) {
      failSong('Beat và lời không cùng một bản thu nên chưa chạy lời được.');
      return;
    }
    current.ready = true;
    const { resume } = current;
    if (resume) { // vừa đổi giọng ca sĩ: quay lại đúng chỗ đang hát
      current.resume = null;
      audio.currentTime = resume.time;
      renderControls();
      render();
      if (resume.playing) tryPlay();
      return;
    }
    setStatus(autoplay ? '' : START_HINT);
    renderControls();
    render();
    if (autoplay) tryPlay();
  });
  audio.addEventListener('playing', () => {
    sound.resume();
    scenery.setPlaying(true);
    setStatus(judge ? 'Mic đã bật, hát thôi!' : '');
    keepAwake(true);
    updateMediaSession();
    renderControls();
    startLoop();
  });
  audio.addEventListener('pause', () => { scenery.setPlaying(false); stopLoop(); keepAwake(false); renderControls(); render(); });
  audio.addEventListener('waiting', () => { if (current?.ready) setStatus('Đang tải thêm nhạc…'); });
  audio.addEventListener('seeked', render);
  audio.addEventListener('timeupdate', () => { if (!frameId) render(); });
  audio.addEventListener('ended', () => {
    stopLoop();
    keepAwake(false);
    render();
    if (finishJudge()) return; // chờ bấm "Hát tiếp" trên bảng điểm
    const next = nextSong();
    if (!next) return;
    setStatus(`Tiếp theo: ${next.title}`);
    const ended = requestId;
    // Hỏi lại lúc hết giờ chờ: trong 2,5 giây đó có thể vừa đổi hàng chờ.
    nextTimer = window.setTimeout(() => { if (ended === requestId && isOpen()) skip(); }, NEXT_SONG_DELAY_MS);
  });
  audio.addEventListener('error', () => {
    if (audio.getAttribute('src')) failSong('Không phát được nhạc beat. Kiểm tra mạng rồi thử lại.');
  });

  $('krExit').addEventListener('click', () => close());
  $('krToggleSongs').addEventListener('click', () => {
    const openPicker = $('krPicker').hidden;
    showPicker(openPicker);
    if (openPicker) renderPicker();
  });
  $('krSearch').addEventListener('input', renderPicker);
  $('krSongList').addEventListener('click', (event) => {
    const later = event.target.closest('[data-kr-later]');
    if (later) { toggleLater(later.dataset.krLater); return; }
    const button = event.target.closest('[data-kr-song]');
    const song = button && readySongs.find((item) => item.songId === button.dataset.krSong);
    if (!song) return;
    audio.load(); // trong thao tác chạm: cho phép iPhone tự phát sau khi tải xong
    unlockFor(song);
    showPicker(false);
    loadSong(song);
  });
  play.addEventListener('click', () => {
    if (current?.failed) { loadSong(current.song); return; }
    if (!current?.ready) return;
    window.clearTimeout(nextTimer);
    if (audio.paused) {
      sound.resume();
      if (sound.key !== tune.key) applyTune(); // lần trước chưa đổi được tông
      tryPlay();
    } else audio.pause();
  });
  $('krRestart').addEventListener('click', restart);
  $('krNext').addEventListener('click', () => {
    if (!nextSong()) return;
    audio.load(); // như khi chọn bài: cho phép iPhone tự phát
    unlockFor(nextSong());
    skip();
  });
  seek.addEventListener('input', () => {
    if (!current?.ready) return;
    dragging = true;
    window.clearTimeout(nextTimer);
    audio.currentTime = Number(seek.value);
    render();
  });
  seek.addEventListener('change', () => { dragging = false; });
  function showTune(open) {
    $('krTune').hidden = !open;
    $('krTuneToggle').setAttribute('aria-expanded', String(open));
    renderTune();
  }

  $('krTuneToggle').addEventListener('click', () => showTune($('krTune').hidden));
  $('krKeyDown').addEventListener('click', () => changeTune({ key: tune.key - 1 }));
  $('krKeyUp').addEventListener('click', () => changeTune({ key: tune.key + 1 }));
  $('krKeyReset').addEventListener('click', () => changeTune({ key: 0 }));
  $('krTempoDown').addEventListener('click', () => changeTune({ tempo: tune.tempo - TEMPO_STEP }));
  $('krTempoUp').addEventListener('click', () => changeTune({ tempo: tune.tempo + TEMPO_STEP }));
  $('krTempoReset').addEventListener('click', () => changeTune({ tempo: 1 }));
  root.querySelectorAll('[data-kr-vocal]').forEach((button) => button.addEventListener('click', () => setVocal(button.dataset.krVocal)));
  $('krEcho').addEventListener('click', toggleEcho);
  $('krEchoAmount').addEventListener('input', (event) => sound.setEcho({ amount: Number(event.target.value) }));
  $('krMicLevel').addEventListener('input', (event) => sound.setEcho({ level: Number(event.target.value) }));
  $('krMusicLevel').addEventListener('input', (event) => sound.setMusicLevel(Number(event.target.value)));
  sound.onMicChange((stream) => judge?.listenTo(stream));
  $('krSyncSlower').addEventListener('click', () => { setOffset(offset + OFFSET_STEP_SECONDS); renderTune(); });
  $('krSyncFaster').addEventListener('click', () => { setOffset(offset - OFFSET_STEP_SECONDS); renderTune(); });
  $('krSyncReset').addEventListener('click', () => { setOffset(0); renderTune(); });
  renderOffset();
  const volume = $('krVolume');
  if (volumeIsAdjustable()) volume.addEventListener('input', () => { audio.volume = Number(volume.value); });
  else volume.closest('.kr-volume').hidden = true;
  $('krJudge').addEventListener('click', () => (judge ? finishJudge() : startJudge()));
  audio.addEventListener('playing', () => { if (autoJudge && !judge) startJudge(); });
  $('stopAutoScore').addEventListener('click', () => { autoJudge = false; closeScore(); });
  $('closeKaraokeScorePopup').addEventListener('click', closeScore);
  $('doneKaraokeScorePopup').addEventListener('click', closeScore);
  $('karaokeScorePopup').addEventListener('click', (event) => { if (event.target === $('karaokeScorePopup')) closeScore(); });
  document.addEventListener('keydown', (event) => {
    if (!isOpen() || document.body.classList.contains('attendance-alarm-open')) return;
    if (event.key === 'Escape') {
      if (!$('karaokeScorePopup').hidden) closeScore();
      else if (!$('krTune').hidden) showTune(false);
      else close();
    } else if (event.key === ' ' && !event.target.closest('input, button, select, textarea')) {
      event.preventDefault();
      play.click();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!isOpen()) return;
    if (document.visibilityState !== 'visible') {
      if (sound.echoOn) toggleEcho(); // rời app thì không để mic mở
      return;
    }
    sound.resume();
    if (!audio.paused) keepAwake(true);
    render();
  });
  window.addEventListener('popstate', () => {
    if (ignorePop) { ignorePop = false; return; }
    if (isOpen()) close({ fromHistory: true });
  });

  return { open, close, isOpen };
}
