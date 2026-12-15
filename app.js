import { AVATAR_IMAGE_URL } from './avatar-config.js';
import { KARAOKE_CATEGORIES, UNIQUE_KARAOKE_SONGS } from './karaoke-data.js';
import { parseSyncedKaraokeLyrics } from './karaoke-timing.js';
import { getScheduleCode } from './schedule-data.js';
import { createAttendanceController } from './attendance-ui.js';
import { ATTENDANCE_SLOT_IDS } from './attendance-core.js';
import { audioDurationMatches, mapSyncToDisplay, syncPosition, validateSyncPayload } from './lyric-sync.js';
import { createLyricPainter, lineWordsHtml, seekTimeForLine } from './lyric-view.js';
import { OFFSET_STEP_SECONDS, clampOffset, offsetLabel } from './karaoke-stage.js';
import { createKaraokeRoom } from './karaoke-room.js';
import { createFilterEngine, FILTER_BY_ID } from './face-filters.js';
import { createFilterTray } from './filter-tray.js';
import { captureCanvasStream, createSourceVideo, openOtherCamera, playVideo, releaseSourceVideo } from './camera-source.js';
import { createCameraStudio, createPhotoReview } from './camera-studio.js';
import { createLocationCard } from './location-card.js';
import { createNotifyPanel } from './notify-panel.js';
import { createPhotoWall } from './photo-wall.js';
import { createVocabApp } from './vocab-app.js';
import { loadRingtone, openRingtonePicker, shareRingtone } from './ringtone.js';
import { openLuckyWheel } from './lucky-wheel.js';
import {
  artistInfo, artistOf, coverOf, loadPlayMode, loadSongMeta, nextRepeat, openLyricCard,
  renderSongCards, savePlayMode, shuffleQueue, thumbOf
} from './player.js';
import { NEW_KARAOKE_SONGS } from './karaoke-new-songs.js';
import { createMusicApp } from './music-app.js';
import { continuationSongs, nextPlayable, upcomingFrom } from './music-library.js';
import { sizedImage } from './song-meta.js';
import { paintIcons } from './music-icons.js';
import {
  applyTheme, bindBar, createSleepTimer, isDesktop, onLayoutChange, panelPreferred, preferPanel, renderBar, syncChrome,
  tintFor, toggleTheme
} from './player-chrome.js';

const ADMIN_TOKEN_KEY = 'lich-cua-vy-admin-token-v1';
const VY_TOKEN_KEY = 'lich-cua-vy-audio-session-v1';
const VY_SCHEDULE_CACHE_KEY = 'lich-cua-vy-offline-schedule-v1';
const OFFLINE_MEDIA_DB = 'lich-cua-vy-offline-media-v1';
const OFFLINE_AUDIO_STORE = 'audio';
const ADMIN_PUSH_ENABLED_KEY = 'lich-cua-vy-admin-push-enabled-v1';
const CHAT_IMAGE_PREFIX = '__lich_chat_image__:';
const CHAT_CALL_PREFIX = '__lich_call__:';
const CALL_MEDIA_PREFS_KEY = 'lich-cua-vy-call-media-prefs-v1';
const KARAOKE_STORAGE_KEY = 'lich-cua-vy-karaoke-selection-v1';
const KARAOKE_LYRICS_DIR = '/lyrics/';
const KARAOKE_LYRICS_STORAGE_KEY = 'lich-cua-vy-karaoke-lyrics-v2';
const KARAOKE_LYRICS_UI_STORAGE_KEY = 'lich-cua-vy-karaoke-lyrics-ui-v1';
const CHAT_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const LOVE_START_DATE = new Date(2022, 10, 3, 0, 0, 0);

const FOOD_MENU = [
  { category: 'Nước uống', emoji: '🥤', items: ['Trà sữa truyền thống', 'Trà sữa cốm', 'Trà sữa khoai môn', 'Trà sữa matcha', 'Trà sữa socola', 'Trà sữa ô long', 'Trà đào cam sả', 'Trà vải', 'Trà dâu', 'Trà chanh', 'Nước sen dừa', 'Nước dừa tắc', 'Nước cam', 'Nước ép dưa hấu', 'Nước ép táo', 'Sữa tươi trân châu đường đen', 'Cacao đá', 'Matcha latte', 'Cà phê sữa', 'Nước suối'] },
  { category: 'Món ăn', emoji: '🍱', items: ['Cơm gà', 'Cơm tấm sườn bì chả', 'Cơm chiên dương châu', 'Phở bò', 'Phở gà', 'Bún bò Huế', 'Bún chả', 'Bún thịt nướng', 'Mì cay', 'Mì trộn', 'Mì xào bò', 'Bánh mì thịt', 'Bánh mì xíu mại', 'Bánh cuốn', 'Bánh xèo', 'Cháo gà', 'Gà rán', 'Gà sốt cay', 'Pizza', 'Sushi', 'Kimbap', 'Tokbokki', 'Salad', 'Hamburger'] },
  { category: 'Bánh & ăn vặt', emoji: '🍰', items: ['Bánh flan', 'Bánh su kem', 'Bánh tiramisu', 'Bánh bông lan trứng muối', 'Bánh crepe', 'Bánh mochi', 'Bánh cá', 'Bánh gạo cay', 'Bánh tráng trộn', 'Bánh tráng cuốn', 'Khoai tây chiên', 'Xúc xích', 'Cá viên chiên', 'Há cảo', 'Nem chua rán', 'Chè', 'Sữa chua dẻo', 'Kem'] }
];

const QUICK_RESPONSES = {
  now: { text: 'Anh sẽ mua cho em bây giờ nha 💗', status: 'bought' },
  later: { text: 'Để anh sắp xếp rồi mua cho em sau nha 💌', status: 'pending' },
  evening: { text: 'Tối đi làm về anh mua cho em nha 🌙', status: 'pending' }
};

const state = {
  authenticatedRole: null,
  schedule: {},
  visibleMonth: new Date(),
  selectedDate: null,
  selectedCode: null,
  selectedFoods: [],
  offlineAudioSongIds: new Set(),
  karaokeSelected: loadKaraokeSelection(),
  karaokeLyrics: loadKaraokeLyrics(),
  // Live lyrics are kept in memory only when the provider does not grant offline caching rights.
  karaokeLyricsSession: {},
  karaokePlaybackQueue: [],   // danh sách đang phát (playlist, nghệ sĩ...)
  karaokeUserQueue: [],       // bài tự "Thêm vào hàng chờ", phát chen trước
  karaokeCursor: '',          // bài gần nhất phát từ danh sách
  karaokeContext: null,       // { key, kind, label, ids }
  karaokeActive: false,       // đang có bài trong trình phát
  karaokeLyricsModal: createKaraokeLyricsModalState(),
  karaokeAudio: { songId: null, status: 'idle', message: '', requestId: 0, controller: null, entry: null, activeLineIndex: -1, objectUrl: '', offlineSaved: false, savingOffline: false },
  toastTimer: null,
  countdownTimer: null,
  chatTimer: null,
  chatLoading: false,
  loveCounterTimer: null,
  selectedMood: 'loved',
  adminVisibleMonth: new Date(),
  adminSchedule: {}
};

function sessionToken(role = 'vy') {
  return localStorage.getItem(role === 'admin' ? ADMIN_TOKEN_KEY : VY_TOKEN_KEY) || '';
}

function sessionHeaders(role = 'vy', extra = {}) {
  const token = sessionToken(role);
  return { ...extra, ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function readCachedSchedule() {
  try {
    const cached = JSON.parse(localStorage.getItem(VY_SCHEDULE_CACHE_KEY) || 'null');
    if (cached?.version !== 1 || !cached.schedule || typeof cached.schedule !== 'object' || Array.isArray(cached.schedule)) return null;
    return cached;
  } catch {
    localStorage.removeItem(VY_SCHEDULE_CACHE_KEY);
    return null;
  }
}

function cacheSchedule(schedule) {
  try {
    localStorage.setItem(VY_SCHEDULE_CACHE_KEY, JSON.stringify({ version: 1, schedule, savedAt: new Date().toISOString() }));
  } catch (error) {
    console.warn('Không lưu được lịch để xem offline:', error);
  }
}

function showCachedScheduleOffline() {
  const cached = readCachedSchedule();
  if (!cached) return false;
  state.schedule = { ...cached.schedule };
  state.scheduleLoaded = true;
  renderOverview();
  renderCalendar();
  const savedAt = cached.savedAt ? new Date(cached.savedAt) : null;
  const savedLabel = savedAt && !Number.isNaN(savedAt.getTime())
    ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(savedAt)
    : 'lần gần nhất';
  const status = $('#scheduleSyncStatus');
  if (status) status.textContent = `Đang offline · hiển thị lịch đã tải ${savedLabel}. Kết nối mạng để cập nhật.`;
  const retry = $('#retryScheduleLoad');
  if (retry) retry.hidden = false;
  return true;
}

function openOfflineMediaDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('Thiết bị không hỗ trợ lưu nhạc offline.'));
    const request = indexedDB.open(OFFLINE_MEDIA_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(OFFLINE_AUDIO_STORE)) {
        request.result.createObjectStore(OFFLINE_AUDIO_STORE, { keyPath: 'songId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Không mở được kho nhạc offline.'));
  });
}

async function getOfflineAudio(songId) {
  const db = await openOfflineMediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(OFFLINE_AUDIO_STORE, 'readonly').objectStore(OFFLINE_AUDIO_STORE).get(songId);
    request.onsuccess = () => { db.close(); resolve(request.result || null); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function getOfflineAudioSongIds() {
  const db = await openOfflineMediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(OFFLINE_AUDIO_STORE, 'readonly').objectStore(OFFLINE_AUDIO_STORE).getAllKeys();
    request.onsuccess = () => { db.close(); resolve(new Set(request.result || [])); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function putOfflineAudio(record) {
  const db = await openOfflineMediaDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(OFFLINE_AUDIO_STORE, 'readwrite');
    transaction.objectStore(OFFLINE_AUDIO_STORE).put(record);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
    transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Không lưu được bài nhạc offline.')); };
  });
}

async function deleteOfflineAudio(songId) {
  const db = await openOfflineMediaDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(OFFLINE_AUDIO_STORE, 'readwrite');
    transaction.objectStore(OFFLINE_AUDIO_STORE).delete(songId);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

async function clearOfflineAudio() {
  const db = await openOfflineMediaDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(OFFLINE_AUDIO_STORE, 'readwrite');
    transaction.objectStore(OFFLINE_AUDIO_STORE).clear();
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

let nativeNotificationsPromise;
let liveKitSDK;
let liveKitSDKPromise;
let livekitRoom;
let activeCallRole;
let activeCallType = 'video';
let pendingIncomingCall = null;
let activeFilterPipeline;
let pipelineStart = null;
let pipelineGeneration = 0;
let callJoinInProgress = false;
const callFilterTrays = new Map();
const dismissedCallIds = new Set();
let callDeclinedAt = 0;
const CALL_RING_TIMEOUT_MS = 45000;
const CALL_REMOTE_LEAVE_GRACE_MS = 8000;
let incomingAlertTimer;
let incomingAudioContext;
let incomingAlertRole;
// Phát liên tục: nguồn của bài kế xin sẵn, các bài tự nối thêm khi hết danh sách, số bài lỗi liên tiếp.
const PREPARED_TRACK_TTL_MS = 5 * 60 * 60 * 1000; // đường dẫn nghe sống 6 giờ
let preparedTrack = null;
let preparingTrackId = '';
let prepareFailed = { songId: '', until: 0 };
let failedTracksInRow = 0;
const autoplayIds = new Set();
let karaokeLyricsFollowPaused = false;
let karaokeLyricsRafId = 0;
const callUiStates = new Map();

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));
}

function getCallMediaPrefs(role) {
  try {
    const saved = JSON.parse(localStorage.getItem(`${CALL_MEDIA_PREFS_KEY}:${role}`));
    return { camera: saved?.camera !== false, microphone: saved?.microphone !== false };
  } catch {
    return { camera: true, microphone: true };
  }
}

function saveCallMediaPref(role, key, value) {
  const prefs = getCallMediaPrefs(role);
  prefs[key] = value;
  localStorage.setItem(`${CALL_MEDIA_PREFS_KEY}:${role}`, JSON.stringify(prefs));
}

function loveDuration(now = new Date()) {
  if (now < LOVE_START_DATE) return { years: 0, months: 0, days: 0, totalDays: 0 };
  let cursor = new Date(LOVE_START_DATE);
  let years = 0;
  let months = 0;
  while (new Date(cursor.getFullYear() + 1, cursor.getMonth(), cursor.getDate()) <= now) {
    cursor.setFullYear(cursor.getFullYear() + 1);
    years += 1;
  }
  while (new Date(cursor.getFullYear(), cursor.getMonth() + 1, cursor.getDate()) <= now) {
    cursor.setMonth(cursor.getMonth() + 1);
    months += 1;
  }
  const days = Math.floor((now - cursor) / 86400000);
  const totalDays = Math.floor((now - LOVE_START_DATE) / 86400000);
  return { years, months, days, totalDays };
}

function nextLoveMilestone(now = new Date()) {
  const totalDays = loveDuration(now).totalDays;
  const options = [];
  [100, 365, 500, 1000, 1500, 2000].forEach((days) => {
    if (days > totalDays) options.push({ days, label: `${days} ngày yêu nhau` });
  });
  const anniversary = new Date(now.getFullYear(), 10, 3);
  if (anniversary <= now) anniversary.setFullYear(anniversary.getFullYear() + 1);
  options.push({ days: Math.ceil((anniversary - now) / 86400000), label: `kỷ niệm ${anniversary.getFullYear() - LOVE_START_DATE.getFullYear()} năm` });
  options.sort((a, b) => a.days - b.days);
  return options[0];
}

function renderLoveCounter() {
  const duration = loveDuration();
  const milestone = nextLoveMilestone();
  ['love', 'adminLove'].forEach((prefix) => {
    if (prefix === 'adminLove' && !$('#adminLoveTotalDaysBig')) {
      const main = $('#adminLoveCounter .love-counter-main');
      if (main) {
        const total = document.createElement('div');
        total.className = 'love-total-days';
        total.setAttribute('aria-live', 'polite');
        total.innerHTML = '<strong id="adminLoveTotalDaysBig">0</strong><span>ngày yêu nhau</span>';
        main.prepend(total);
      }
    }
    const set = (suffix, value) => { const element = $(`#${prefix}${suffix}`); if (element) element.textContent = value; };
    set('Years', duration.years);
    set('Months', duration.months);
    set('Days', duration.days);
    set('TotalDays', `${duration.totalDays} ngày`);
    set('TotalDaysBig', duration.totalDays);
    set('Milestone', `Còn ${milestone.days} ngày nữa tới ${milestone.label} ✨`);
  });
}

async function loadMood(role = 'vy') {
  if (role === 'admin') {
    const display = $('#adminMoodDisplay');
    if (display) display.textContent = 'Mood check-in được giữ riêng trên thiết bị của Vy.';
    return;
  }
  let localMood = null;
  try { localMood = JSON.parse(localStorage.getItem('lich-cua-vy-mood-v1') || 'null'); } catch { localStorage.removeItem('lich-cua-vy-mood-v1'); }
  if (localMood) {
    state.selectedMood = localMood.mood || state.selectedMood;
    $('#moodNote').value = localMood.note || '';
    $$('.mood-picker [data-mood]').forEach((button) => button.classList.toggle('active', button.dataset.mood === state.selectedMood));
    $('#moodStatus').textContent = `Đã lưu trên máy này: ${localMood.emoji || ''} ${localMood.label || ''}`;
  }
}

async function saveMood() {
  const status = $('#moodStatus');
  const note = $('#moodNote').value.trim();
  const moodMeta = { happy: ['😊', 'Vui'], loved: ['🥰', 'Được yêu'], tired: ['😴', 'Hơi mệt'], sad: ['🥺', 'Buồn'], excited: ['✨', 'Háo hức'] }[state.selectedMood] || ['💗', 'Được yêu'];
  localStorage.setItem('lich-cua-vy-mood-v1', JSON.stringify({ mood: state.selectedMood, note, emoji: moodMeta[0], label: moodMeta[1], savedAt: new Date().toISOString() }));
  status.textContent = 'Đã lưu mood riêng trên thiết bị này 💗';
}

async function syncScheduleToServer(schedule = state.schedule) {
  const response = await fetch('/api/schedule', {
    method: 'PUT',
    headers: sessionHeaders('vy', { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ schedule })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Chưa đồng bộ được lịch của Vy.');
  return data;
}

function renderFoodMenu() {
  const container = $('#foodCategories');
  if (!container) return;
  container.innerHTML = FOOD_MENU.map((group) => `
    <div class="food-category">
      <h3>${group.emoji} ${group.category}</h3>
      <div class="food-options">
        ${group.items.map((item) => `<button class="food-option" type="button" data-food="${item}" data-category="${group.category}">${item}</button>`).join('')}
      </div>
    </div>
  `).join('');
  $$('.food-option').forEach((button) => button.addEventListener('click', () => {
    const selectedIndex = state.selectedFoods.findIndex((food) => food.item === button.dataset.food);
    if (selectedIndex >= 0) {
      state.selectedFoods.splice(selectedIndex, 1);
      button.classList.remove('selected');
    } else {
      state.selectedFoods.push({ item: button.dataset.food, category: button.dataset.category });
      button.classList.add('selected');
    }
    const selectedItems = state.selectedFoods.map((food) => food.item);
    $('#foodRequestStatus').textContent = selectedItems.length
      ? `Em đang chọn: ${selectedItems.join(', ')} 💗`
      : 'Em chưa chọn món nào, chọn món em thích nha 💕';
  }));
}

function loadKaraokeSelection() {
  try {
    const saved = JSON.parse(localStorage.getItem(KARAOKE_STORAGE_KEY) || '[]');
    if (!Array.isArray(saved)) return new Set();
    const knownTitles = new Set(UNIQUE_KARAOKE_SONGS.map((song) => song.title));
    return new Set(saved.filter((title) => knownTitles.has(title)));
  } catch {
    return new Set();
  }
}

function saveKaraokeSelection() {
  localStorage.setItem(KARAOKE_STORAGE_KEY, JSON.stringify([...state.karaokeSelected]));
}

function loadKaraokeLyrics() {
  try {
    const saved = JSON.parse(localStorage.getItem(KARAOKE_LYRICS_STORAGE_KEY) || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    const knownIds = new Set(UNIQUE_KARAOKE_SONGS.map((song) => song.songId));
    const staticLyrics = Object.fromEntries(Object.entries(saved).filter(([songId, value]) => (
      knownIds.has(songId) && value && typeof value.text === 'string' && value.text.trim()
    )).map(([songId, value]) => [songId, {
      text: karaokeStaticLyricsText(value),
      source: ['user-lrc', 'user-input'].includes(value.source) ? 'user-input' : value.source || '',
      artist: value.artist || '',
      attribution: value.attribution || '',
      updatedAt: value.updatedAt || ''
    }]));
    try { localStorage.setItem(KARAOKE_LYRICS_STORAGE_KEY, JSON.stringify(staticLyrics)); } catch { /* Keep loaded lyrics in memory. */ }
    return staticLyrics;
  } catch {
    return {};
  }
}

function saveKaraokeLyrics() {
  localStorage.setItem(KARAOKE_LYRICS_STORAGE_KEY, JSON.stringify(state.karaokeLyrics));
}

function rememberKaraokeLyricsSession(song, data) {
  if (!song || !data?.lyrics?.trim()) return;
  state.karaokeLyricsSession[song.songId] = {
    text: data.lyrics,
    source: data.source || 'lrclib',
    artist: data.artist || '',
    attribution: data.attribution || '',
    sourceUrl: data.sourceUrl || '',
    updatedAt: new Date().toISOString()
  };
}

function karaokeLyricsForSong(song) {
  const saved = state.karaokeLyrics[song.songId];
  const live = state.karaokeLyricsSession[song.songId];
  return saved || live || null;
}

function loadKaraokeLyricsUi() {
  try {
    const saved = JSON.parse(localStorage.getItem(KARAOKE_LYRICS_UI_STORAGE_KEY) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function saveKaraokeLyricsUi() {
  const session = state.karaokeLyricsModal;
  const saved = loadKaraokeLyricsUi();
  if (session.songId) {
    saved[session.songId] = {
      hiddenLines: [...session.hiddenLines],
      importantLines: [...session.importantLines],
      studyMode: session.studyMode
    };
  }
  localStorage.setItem(KARAOKE_LYRICS_UI_STORAGE_KEY, JSON.stringify(saved));
}

function loadKaraokeLyricsPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(`${KARAOKE_LYRICS_UI_STORAGE_KEY}:prefs`) || '{}');
    return {
      fontSize: Math.min(34, Math.max(14, Number(saved.fontSize) || 26)),
      align: saved.align === 'center' ? 'center' : 'left'
    };
  } catch {
    return { fontSize: 26, align: 'left' };
  }
}

function saveKaraokeLyricsPrefs() {
  const { fontSize, align } = state.karaokeLyricsModal;
  localStorage.setItem(`${KARAOKE_LYRICS_UI_STORAGE_KEY}:prefs`, JSON.stringify({ fontSize, align }));
}

function createKaraokeLyricsModalState() {
  const prefs = loadKaraokeLyricsPrefs();
  return {
    songId: null,
    text: '',
    syncedLyrics: '',
    wordSyncLines: [],
    source: '',
    durationSeconds: null,
    metadata: null,
    providerTrackId: '',
    loading: false,
    error: false,
    editing: false,
    studyMode: false,
    hiddenLines: new Set(),
    importantLines: new Set(),
    fontSize: prefs.fontSize,
    align: prefs.align,
    fullscreen: false,
    sourceUrl: '',
    sourceName: '',
    requestId: '',
    // Mốc thời gian canh theo đúng file audio: state = none | loading | audio-mismatch | text-mismatch | ready
    sync: { state: 'none', lines: [] }
  };
}

function lyricsUiForSong(songId) {
  const saved = loadKaraokeLyricsUi()[songId] || {};
  return {
    hiddenLines: new Set(Array.isArray(saved.hiddenLines) ? saved.hiddenLines.map(Number).filter(Number.isInteger) : []),
    importantLines: new Set(Array.isArray(saved.importantLines) ? saved.importantLines.map(Number).filter(Number.isInteger) : []),
    studyMode: saved.studyMode === true
  };
}

function currentKaraokeLyricsSong() {
  return UNIQUE_KARAOKE_SONGS.find((song) => song.songId === state.karaokeLyricsModal.songId);
}

function formatKaraokeTime(value) {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

let lastPlayingSignature = '';

function renderKaraokeAudioControls() {
  const session = state.karaokeAudio;
  const audio = $('#karaokeAudioElement');
  const play = $('#karaokeAudioPlay');
  const seek = $('#karaokeAudioSeek');
  const status = $('#karaokeAudioStatus');
  const saveOffline = $('#saveKaraokeAudioOffline');
  if (!audio || !play || !seek || !status) return;
  status.textContent = session.message || 'Chưa mở audio';
  status.dataset.state = session.status;
  if (saveOffline) {
    const label = saveOffline.querySelector('[data-label]') || saveOffline;
    label.textContent = session.savingOffline ? 'Đang tải xuống…' : session.offlineSaved ? 'Xóa bản đã tải' : 'Tải xuống để nghe offline';
    saveOffline.classList.toggle('is-on', session.offlineSaved);
    saveOffline.disabled = session.savingOffline || !session.songId;
    saveOffline.setAttribute('aria-label', session.offlineSaved ? 'Xóa bản nhạc đã lưu offline' : 'Lưu bài nhạc để nghe offline');
  }
  play.disabled = session.status !== 'ready' && session.status !== 'buffering';
  play.setAttribute('aria-label', audio.paused ? 'Phát nhạc' : 'Tạm dừng nhạc');
  seek.disabled = !Number.isFinite(audio.duration) || audio.duration <= 0;
  if (Number.isFinite(audio.duration)) {
    seek.max = String(audio.duration);
    $('#karaokeAudioDuration').textContent = formatKaraokeTime(audio.duration);
  } else {
    seek.max = '0';
    $('#karaokeAudioDuration').textContent = '0:00';
  }
  if (!audio.seeking) seek.value = String(Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
  $('#karaokeAudioCurrentTime').textContent = formatKaraokeTime(audio.currentTime);
  const playing = !audio.paused && !audio.ended;
  const progress = `${audio.duration > 0 ? Math.min(100, (audio.currentTime / audio.duration) * 100) : 0}%`;
  ['#karaokeLyricsModal', '#npLyricsCard', '#npMini'].forEach((selector) => $(selector)?.classList.toggle('is-playing', playing));
  seek.style.setProperty('--np-progress', progress);
  $('#npMini')?.style.setProperty('--np-progress', progress);
  $('#karaokeLyricsModal')?.classList.toggle('is-loading', session.status === 'loading' || session.status === 'buffering');
  renderBar();
  const signature = `${state.karaokeActive}|${state.karaokeLyricsModal.songId}|${playing}`;
  if (signature !== lastPlayingSignature) {
    lastPlayingSignature = signature;
    musicApp?.updatePlaying();
  }
}

function setNowLine(text) {
  const node = $('#npNowLine');
  if (!node || node.textContent === text) return;
  node.textContent = text;
  node.classList.remove('is-new');
  void node.offsetWidth; // chạy lại hiệu ứng chữ trồi lên
  node.classList.add('is-new');
}

function setKaraokeAudioVolume(value) {
  const audio = $('#karaokeAudioElement');
  const volume = Math.max(0, Math.min(1, Number(value)));
  if (audio && Number.isFinite(volume)) audio.volume = volume;
}

function resetKaraokeAudio(message = '', status = 'idle', { keepElement = false } = {}) {
  stopKaraokeLyricsFrameLoop();
  karaokeLyricPainter.clear();
  const previous = state.karaokeAudio;
  previous.requestId += 1;
  previous.controller?.abort();
  const audio = $('#karaokeAudioElement');
  // Đổi thẳng sang nguồn mới thì không gỡ src: khi iPhone đang khóa màn hình, gỡ ra là mất quyền phát tiếp.
  if (audio && !keepElement) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  if (previous.objectUrl) URL.revokeObjectURL(previous.objectUrl);
  state.karaokeAudio = {
    songId: null,
    status,
    message,
    requestId: previous.requestId,
    controller: null,
    entry: null,
    activeLineIndex: -1,
    objectUrl: '',
    offlineSaved: false,
    savingOffline: false
  };
  renderKaraokeAudioControls();
  $('#karaokeLyricsText')?.querySelectorAll('.lyrics-line-row.is-current, .lyrics-line-row.is-done').forEach((line) => {
    line.classList.remove('is-current', 'is-done');
  });
  karaokeSyncAppliedDone = -1;
}

async function requestKaraokeAudioUrl(songId, signal) {
  const adminView = $('#adminScreen')?.hidden === false;
  const userView = !adminView;
  const token = sessionToken(userView ? 'vy' : 'admin');
  if (!token) throw new Error('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để nghe nhạc riêng tư.');

  const sendRequest = () => fetch(`/api/audio/url/${encodeURIComponent(songId)}`, {
    cache: 'no-store',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    signal
  });
  return sendRequest();
}

/** Nguồn phát của một bài: bản đã lưu trên máy trước, không có thì xin đường dẫn riêng tư từ máy chủ. */
async function resolveAudioSource(songId, signal) {
  try {
    const cached = await getOfflineAudio(songId);
    if (cached?.blob instanceof Blob && cached.blob.size > 0) {
      const objectUrl = URL.createObjectURL(cached.blob);
      return {
        songId, url: objectUrl, objectUrl, at: Date.now(),
        // Bản lưu trước khi nhạc chuyển sang bitrate cố định: iPhone tua sai trong file VBR làm lời chạy lệch.
        stale: !String(cached.encoding || '').startsWith('cbr'),
        entry: { songId, durationSeconds: Number(cached.durationSeconds) || null, audioSource: 'offline-cache', offline: true }
      };
    }
  } catch (error) {
    console.warn('Không đọc được bài nhạc offline:', error);
  }
  const urlResponse = await requestKaraokeAudioUrl(songId, signal);
  const payload = await urlResponse.json().catch(() => ({}));
  if (!urlResponse.ok) {
    const error = new Error(payload.error || 'Máy chủ chưa cấp được đường dẫn audio riêng tư.');
    error.code = payload.code || (urlResponse.status === 404 ? 'AUDIO_NOT_FOUND' : 'AUDIO_PRIVATE_UNAVAILABLE');
    throw error;
  }
  if (payload.songId !== songId || typeof payload.mimeType !== 'string'
    || !payload.mimeType.startsWith('audio/') || typeof payload.audioUrl !== 'string') {
    throw new Error('Thông tin audio từ máy chủ không hợp lệ hoặc không khớp bài hát.');
  }
  const resolvedUrl = new URL(payload.audioUrl, window.location.origin);
  if (resolvedUrl.protocol !== 'https:' && resolvedUrl.origin !== window.location.origin) throw new Error('Đường dẫn audio không an toàn; đã chặn phát.');
  return {
    songId, url: resolvedUrl.href, objectUrl: '', at: Date.now(), stale: false,
    entry: { songId, durationSeconds: Number(payload.durationSeconds) || null, audioSource: payload.audioSource || '' }
  };
}

const releaseAudioSource = (source) => { if (source?.objectUrl) URL.revokeObjectURL(source.objectUrl); };

function dropPreparedTrack() {
  releaseAudioSource(preparedTrack);
  preparedTrack = null;
}

/** Gắn nguồn đã tìm được vào thẻ audio; bản lưu cũ thì tải lại bản mới ở phía sau. */
function attachAudioSource(audio, audioState, source) {
  audioState.objectUrl = source.objectUrl;
  audioState.offlineSaved = Boolean(source.entry.offline);
  audioState.entry = source.entry;
  audio.src = source.url;
  audio.load();
  audioState.status = 'loading';
  audioState.message = source.entry.offline ? 'Đang mở bài đã lưu trên thiết bị…' : 'Đang tải audio…';
  if (source.stale) refreshStaleOfflineAudio(source.songId);
}

/**
 * Đã xin sẵn nguồn thì gắn và phát ngay trong lượt chạy này (không chờ mạng): iPhone khóa màn hình chỉ cho
 * chuyển bài theo cách đó. Chưa có sẵn thì tìm nguồn rồi chờ 'canplay' mới phát.
 * auto: tự chuyển bài hoặc bấm tới/lùi; mở không được thì nhảy bài kế.
 */
function prepareKaraokeAudio(songId, { play = false, auto = false } = {}) {
  const audio = $('#karaokeAudioElement');
  const ready = audio && preparedTrack?.songId === songId && Date.now() - preparedTrack.at < PREPARED_TRACK_TTL_MS
    ? preparedTrack : null;
  if (ready) preparedTrack = null;
  else if (preparedTrack?.songId === songId) dropPreparedTrack();
  resetKaraokeAudio('Đang kiểm tra audio riêng tư…', 'loading', { keepElement: Boolean(ready) });
  const audioState = state.karaokeAudio;
  audioState.songId = songId;
  audioState.autoAdvance = auto;
  audioState.playWhenReady = play && !ready;
  const controller = new AbortController();
  audioState.controller = controller;
  if (ready) {
    attachAudioSource(audio, audioState, ready);
    if (play) audio.play().catch(() => { audioState.playWhenReady = true; });
    renderKaraokeAudioControls();
    return;
  }
  renderKaraokeAudioControls();
  loadAudioSource(songId, audioState, controller.signal);
}

async function loadAudioSource(songId, audioState, signal) {
  const { requestId } = audioState;
  try {
    const source = await resolveAudioSource(songId, signal);
    const audio = $('#karaokeAudioElement');
    if (!audio || state.karaokeAudio.requestId !== requestId) { releaseAudioSource(source); return; }
    attachAudioSource(audio, audioState, source);
  } catch (error) {
    if (error.name === 'AbortError' || state.karaokeAudio.requestId !== requestId) return;
    audioState.status = error.code === 'AUDIO_NOT_FOUND' ? 'missing' : 'error';
    audioState.message = error.code === 'AUDIO_NOT_FOUND'
      ? 'Bài này chưa có nhạc, anh đang tìm bản chuẩn. Em vẫn xem lời được nhé.'
      : error.message || 'Không tải được audio.';
    renderKaraokeAudioControls();
    skipFailedTrack();
    return;
  }
  renderKaraokeAudioControls();
}

async function downloadKaraokeAudio(songId) {
  const response = await requestKaraokeAudioUrl(songId);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.songId !== songId || typeof payload.audioUrl !== 'string') {
    throw new Error(payload.error || 'Chưa tải được audio để lưu offline.');
  }
  const audioUrl = new URL(payload.audioUrl, window.location.origin);
  if (audioUrl.origin !== window.location.origin || audioUrl.protocol !== window.location.protocol) {
    throw new Error('Đường dẫn audio không an toàn; đã dừng tải.');
  }
  const audioResponse = await fetch(audioUrl.href, { cache: 'no-store' });
  if (!audioResponse.ok) throw new Error('Không tải được file nhạc. Hãy thử lại khi mạng ổn định.');
  const blob = await audioResponse.blob();
  if (!blob.size || !blob.type.startsWith('audio/')) throw new Error('File tải về không phải audio hợp lệ.');
  return {
    songId,
    blob,
    title: UNIQUE_KARAOKE_SONGS.find((song) => song.songId === songId)?.title || songId,
    mimeType: blob.type,
    durationSeconds: Number(payload.durationSeconds) || null,
    encoding: String(payload.encoding || ''),
    savedAt: new Date().toISOString()
  };
}

/**
 * Bản lưu offline có thể là bản cũ (file trên máy chủ đã thay, đoạn dạo khác) nên lời không khớp: tải lại bản mới.
 * Ghi đè chỉ khi tải xong, không tải được thì bản cũ vẫn còn.
 */
async function refreshStaleOfflineAudio(songId) {
  if (!state.karaokeAudio.entry?.offline || !navigator.onLine || staleOfflineRefreshed.has(songId)) return;
  staleOfflineRefreshed.add(songId);
  try {
    await putOfflineAudio(await downloadKaraokeAudio(songId));
    if (state.karaokeLyricsModal.songId !== songId) return;
    const audio = $('#karaokeAudioElement');
    const wasPlaying = Boolean(audio && !audio.paused);
    prepareKaraokeAudio(songId, { play: wasPlaying });
    showToast('Bản nhạc đã lưu là bản cũ, đã tải lại bản mới.');
  } catch (error) {
    console.warn('Chưa cập nhật được bản nhạc offline:', error);
  }
}

async function saveCurrentKaraokeAudioOffline() {
  const audioState = state.karaokeAudio;
  const songId = audioState.songId;
  if (!songId || audioState.savingOffline) return;
  audioState.savingOffline = true;
  renderKaraokeAudioControls();
  try {
    if (audioState.offlineSaved) {
      await deleteOfflineAudio(songId);
      audioState.offlineSaved = false;
      state.offlineAudioSongIds.delete(songId);
      renderKaraoke();
      showToast('Đã xóa bản nhạc offline khỏi thiết bị.');
      return;
    }
    await putOfflineAudio(await downloadKaraokeAudio(songId));
    if (state.karaokeAudio.songId === songId) audioState.offlineSaved = true;
    state.offlineAudioSongIds.add(songId);
    renderKaraoke();
    showToast('Đã lưu bài nhạc trên thiết bị để nghe offline 🎵');
  } catch (error) {
    showToast(error.message || 'Chưa lưu được bài nhạc offline.');
  } finally {
    if (state.karaokeAudio.songId === songId) {
      audioState.savingOffline = false;
      renderKaraokeAudioControls();
    }
  }
}

// ---- Đồng bộ lời theo nhạc -------------------------------------------------------------------------
const karaokeSyncPayloads = new Map(); // songId -> payload đã kiểm tra | null (không có / không đáng tin)
const karaokeSyncRequests = new Map();
let karaokeSyncRows = new Map(); // chỉ số dòng hiển thị -> phần tử hàng
let karaokeSyncAppliedDone = -1;
const karaokeLyricPainter = createLyricPainter();
const LYRIC_OFFSET_STORAGE_KEY = 'lichptv-karaoke-offset'; // dùng chung với phòng karaoke
let karaokeLyricOffset = 0; // giây; dương là chữ chạy trễ lại
const staleOfflineRefreshed = new Set();

function readKaraokeLyricOffset() {
  try { return clampOffset(window.localStorage.getItem(LYRIC_OFFSET_STORAGE_KEY)); } catch { return 0; }
}

function renderKaraokeLyricOffset() {
  const label = $('#karaokeLyricOffsetLabel');
  if (label) label.textContent = offsetLabel(karaokeLyricOffset);
}

function setKaraokeLyricOffset(value) {
  karaokeLyricOffset = clampOffset(value);
  try { window.localStorage.setItem(LYRIC_OFFSET_STORAGE_KEY, String(karaokeLyricOffset)); } catch { /* Chỉ giữ trong lần này. */ }
  renderKaraokeLyricOffset();
  updateKaraokeSyncedLyrics();
}

function ensureKaraokeSyncPayload(songId) {
  if (!songId || karaokeSyncPayloads.has(songId) || karaokeSyncRequests.has(songId)) return;
  const request = fetch(`/lyrics-sync/${encodeURIComponent(songId)}.json`, { cache: 'no-cache' })
    .then(async (response) => {
      // Bài chưa có mốc sẽ rơi vào trang mặc định (HTML): coi như không có.
      if (!response.ok || !/json/i.test(response.headers.get('content-type') || '')) return null;
      return validateSyncPayload(await response.json());
    })
    .then((payload) => { karaokeSyncPayloads.set(songId, payload); })
    .catch(() => { /* Mất mạng: không ghi nhớ kết quả để lần mở sau thử lại. */ })
    .finally(() => {
      karaokeSyncRequests.delete(songId);
      if (state.karaokeLyricsModal.songId === songId && !$('#karaokeLyricsModal')?.hidden) renderKaraokeLyricsModal();
    });
  karaokeSyncRequests.set(songId, request);
}

function applyKaraokeLineTimes() {
  const sync = state.karaokeLyricsModal.sync;
  const ready = sync?.state === 'ready';
  $('#karaokeLyricsText')?.classList.toggle('is-synced', ready);
  karaokeSyncRows.forEach((row) => { delete row.querySelector('.lyrics-line')?.dataset.lyricTime; });
  if (!ready) return;
  sync.lines.forEach((line) => {
    const button = karaokeSyncRows.get(line.index)?.querySelector('.lyrics-line');
    if (button) button.dataset.lyricTime = String(line.start);
  });
}

function rebuildKaraokeSync() {
  computeKaraokeSync();
  applyKaraokeLineTimes();
}

function computeKaraokeSync() {
  const session = state.karaokeLyricsModal;
  const audio = $('#karaokeAudioElement');
  const setState = (value, lines = []) => { session.sync = { state: value, lines }; };
  if (!session.songId || !karaokeStaticLyricsText(session).trim()) return setState('none');
  const payload = karaokeSyncPayloads.get(session.songId);
  if (payload === undefined) return setState('loading');
  if (!payload) return setState('none');
  const audioReady = state.karaokeAudio.songId === session.songId && audio && Number.isFinite(audio.duration) && audio.duration > 0;
  if (!audioReady) return setState('loading');
  if (!audioDurationMatches(payload.audioDuration, audio.duration)) {
    refreshStaleOfflineAudio(session.songId);
    return setState('audio-mismatch');
  }
  const lines = mapSyncToDisplay(payload.lines, karaokeStaticLyricsLines(session));
  return lines ? setState('ready', lines) : setState('text-mismatch');
}

function clearKaraokeSyncHighlight() {
  karaokeSyncRows.forEach((row) => {
    row.classList.remove('is-current', 'is-done');
    row.querySelector('.lyrics-line')?.removeAttribute('aria-current');
  });
  karaokeSyncAppliedDone = -1;
  state.karaokeAudio.activeLineIndex = -1;
}

function scrollKaraokeLineIntoView(row) {
  const body = $('#karaokeLyricsBody');
  if (!body || !row || body.scrollHeight <= body.clientHeight) return;
  const bodyRect = body.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const target = body.scrollTop + (rowRect.top - bodyRect.top) - body.clientHeight * 0.36 + rowRect.height / 2;
  body.scrollTo({ top: Math.max(0, target), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function updateKaraokeSyncedLyrics({ refreshRows = false } = {}) {
  const session = state.karaokeLyricsModal;
  const audioState = state.karaokeAudio;
  const audio = $('#karaokeAudioElement');
  const sync = session.sync;
  const usable = sync?.state === 'ready' && audio && audioState.songId === session.songId
    && audio.currentSrc && audioState.status !== 'error';
  if (!usable) {
    karaokeLyricPainter.clear();
    setNowLine('');
    if (audioState.activeLineIndex !== -1 || karaokeSyncAppliedDone !== -1 || refreshRows) clearKaraokeSyncHighlight();
    return;
  }
  const time = audio.currentTime - karaokeLyricOffset; // chỗ người nghe đang thực sự nghe thấy
  const { current, done } = syncPosition(sync.lines, time);
  if (refreshRows || current !== audioState.activeLineIndex || done !== karaokeSyncAppliedDone) {
    applyKaraokeLineClasses(sync, current, done);
  }
  // Chữ sáng dần và ba chấm đoạn dạo phải vẽ lại mỗi khung hình.
  const gap = karaokeLyricPainter.paint({ lines: sync.lines, rows: karaokeSyncRows, time, current });
  if (gap && !karaokeLyricsFollowPaused) scrollKaraokeLineIntoView(gap);
}

function applyKaraokeLineClasses(sync, current, done) {
  const audioState = state.karaokeAudio;
  clearKaraokeSyncHighlight();
  sync.lines.forEach((line, position) => {
    const row = karaokeSyncRows.get(line.index);
    if (!row) return;
    if (position === current) {
      row.classList.add('is-current');
      row.querySelector('.lyrics-line')?.setAttribute('aria-current', 'true');
    } else if (position < done) {
      row.classList.add('is-done');
    }
  });
  audioState.activeLineIndex = current;
  karaokeSyncAppliedDone = done;
  setNowLine(current >= 0 ? karaokeStaticLyricsLines(state.karaokeLyricsModal)[sync.lines[current].index]?.trim() || '' : '♪ ♪ ♪');
  if (current >= 0 && !karaokeLyricsFollowPaused) scrollKaraokeLineIntoView(karaokeSyncRows.get(sync.lines[current].index));
}

function startKaraokeLyricsFrameLoop() {
  if (karaokeLyricsRafId) return;
  const tick = () => {
    karaokeLyricsRafId = 0;
    const audio = $('#karaokeAudioElement');
    updateKaraokeSyncedLyrics();
    // Chỉ chạy mỗi khung hình khi nhạc đang phát; tạm dừng/tua vẫn được cập nhật qua sự kiện của audio.
    if (audio && !audio.paused && !audio.ended) karaokeLyricsRafId = requestAnimationFrame(tick);
  };
  karaokeLyricsRafId = requestAnimationFrame(tick);
}

function stopKaraokeLyricsFrameLoop() {
  if (!karaokeLyricsRafId) return;
  cancelAnimationFrame(karaokeLyricsRafId);
  karaokeLyricsRafId = 0;
}

function cacheKaraokeLyrics(song, data) {
  if (!song || !data?.lyrics || !data.cacheable) return false;
  state.karaokeLyrics[song.songId] = {
    text: karaokeStaticLyricsText(data),
    source: data.source || 'licensed-api',
    artist: data.artist || '',
    attribution: data.attribution || '',
    updatedAt: new Date().toISOString()
  };
  saveKaraokeLyrics();
  return true;
}

async function fetchLiveKaraokeLyrics(song, { store = true } = {}) {
  try {
    const response = await fetch(`/api/lyrics/resolve/${encodeURIComponent(song.songId)}`, { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.lyrics?.trim()) return null;
    if (store) {
      if (data.cacheable) cacheKaraokeLyrics(song, data);
      else rememberKaraokeLyricsSession(song, data);
    }
    return data;
  } catch {
    return null;
  }
}

function karaokeStaticLyricsLines(session) {
  return karaokeStaticLyricsText(session).replace(/\r\n?/g, '\n').split('\n');
}

function karaokeStaticLyricsText(value) {
  const text = String(value?.text || value?.lyrics || '');
  const parsedText = parseSyncedKaraokeLyrics(text);
  if (parsedText.length >= 2) return parsedText.map((line) => line.text).join('\n');
  if (text.trim()) return text;
  const parsedSynced = parseSyncedKaraokeLyrics(value?.syncedLyrics);
  if (parsedSynced.length >= 2) return parsedSynced.map((line) => line.text).join('\n');
  const wordLines = Array.isArray(value?.wordSyncLines) ? value.wordSyncLines : [];
  return wordLines.map((line) => line?.text || (Array.isArray(line?.words)
    ? line.words.map((word) => word?.text || '').join('') : '')).filter(Boolean).join('\n');
}

async function fetchStoredKaraokeLyrics(song) {
  try {
    const response = await fetch(`/api/lyrics/${encodeURIComponent(song.songId)}`, { cache: 'no-store' });
    if (!response.ok) return null;
    const data = await response.json();
    if (!data?.lyrics?.trim()) return null;
    cacheKaraokeLyrics(song, data);
    return data;
  } catch {
    return null;
  }
}

async function fetchKaraokeLyricsSource(song) {
  try {
    const response = await fetch(`/api/lyrics/source/${encodeURIComponent(song.songId)}`, { cache: 'no-store' });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function syncKaraokeSongFromProvider(song, token) {
  const response = await fetch('/api/lyrics/sync-one', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ songId: song.songId })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  cacheKaraokeLyrics(song, data);
  return data;
}

function waitBeforeLyricsRetry(attempt) {
  return new Promise((resolve) => window.setTimeout(resolve, 700 * (attempt + 1)));
}

async function syncKaraokeLibrary() {
  const button = $('#syncKaraokeLyrics');
  const progress = $('#karaokeSyncProgress');
  const progressText = $('#karaokeSyncProgressText');
  const resultBox = $('#karaokeSyncResult');
  const token = localStorage.getItem(ADMIN_TOKEN_KEY);
  if (!button || !progress || !progressText || !resultBox) return;
  if (!token) {
    progressText.textContent = 'Phiên quản trị đã hết hạn, hãy đăng nhập lại.';
    return;
  }
  const songs = UNIQUE_KARAOKE_SONGS.filter((song) => !state.karaokeLyrics[song.songId]);
  if (!songs.length) {
    progressText.textContent = 'Toàn bộ bài hiện có đã có lời lưu trên thiết bị này.';
    resultBox.hidden = false;
    resultBox.textContent = 'Không có bài mới cần đồng bộ.';
    return;
  }
  button.disabled = true;
  progress.hidden = false;
  progress.max = songs.length;
  progress.value = 0;
  resultBox.hidden = true;
  const counts = { saved: 0, skipped: 0, displayOnly: 0, linkOnly: 0, verify: 0, failed: 0 };
  const failures = [];
  for (let index = 0; index < songs.length; index += 1) {
    const song = songs[index];
    progressText.textContent = `Đang tìm ${index + 1}/${songs.length}: ${song.title}`;
    let data;
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        data = await syncKaraokeSongFromProvider(song, token);
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 2) await waitBeforeLyricsRetry(attempt);
      }
    }
    if (!data) {
      counts.failed += 1;
      failures.push(`${song.title}: ${lastError?.message || 'không rõ lỗi'}`);
    } else if (data.status === 'saved' || data.status === 'skipped') {
      counts[data.status] += 1;
    } else if (data.status === 'display_only') {
      counts.displayOnly += 1;
    } else if (data.status === 'link_only') {
      counts.linkOnly += 1;
    } else if (data.status === 'needs_verification') {
      counts.verify += 1;
    } else {
      counts.failed += 1;
      failures.push(`${song.title}: ${data.reason || data.status || 'không tìm thấy'}`);
    }
    progress.value = index + 1;
  }
  button.disabled = false;
  progressText.textContent = `Đã xử lý ${songs.length}/${songs.length} bài.`;
  resultBox.hidden = false;
  resultBox.innerHTML = [
    `Lưu offline: <strong>${counts.saved}</strong>`,
    `Đã bỏ qua: <strong>${counts.skipped}</strong>`,
    `Chỉ hiển thị online: <strong>${counts.displayOnly}</strong>`,
    `Có liên kết nguồn: <strong>${counts.linkOnly}</strong>`,
    `Cần xác minh: <strong>${counts.verify}</strong>`,
    `Thất bại: <strong>${counts.failed}</strong>`,
    failures.length ? `<details><summary>Xem lỗi</summary><ul>${failures.slice(0, 12).map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></details>` : ''
  ].filter(Boolean).join(' · ');
}

async function loadKaraokeSyncStatus() {
  const status = $('#karaokeSyncProviderStatus');
  if (!status) return;
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    const data = await response.json();
    if (!data.lyricsProviderConfigured) {
      status.textContent = data.lyricsLinkFallback ? 'Chưa có API · có fallback nguồn link' : 'Chưa cấu hình API lyrics';
      status.classList.add('is-warning');
      return;
    }
    status.textContent = data.lyricsPersistenceAllowed ? 'API + lưu offline' : 'API · chỉ online';
    status.classList.toggle('is-warning', !data.lyricsPersistenceAllowed);
  } catch {
    status.textContent = 'Không kết nối được server';
    status.classList.add('is-warning');
  }
}

function renderKaraokeLyricsLines() {
  const session = state.karaokeLyricsModal;
  const view = $('#karaokeLyricsText');
  if (!view) return;
  const lines = karaokeStaticLyricsLines(session);
  const languageMarkers = new Map();
  // Nhãn tiếng Hàn chỉ đúng với bản lời cũ mở đầu bằng phiên âm; lời tiếng Việt thì không gắn.
  if (session.songId === 'hanh-phuc-moi' && /^\s*sigan-i\b/i.test(lines[0] || '')) {
    languageMarkers.set(0, 'Tiếng Hàn · phiên âm Latin');
    const vietnameseStart = lines.findIndex((line, index) => index > 0 && /^nhưng giờ đây\b/i.test(line.trim()));
    if (vietnameseStart > 0) languageMarkers.set(vietnameseStart, 'Tiếng Việt');
  }
  view.innerHTML = lines.map((line, index) => {
    const languageMarker = languageMarkers.has(index)
      ? `<div class="lyrics-language-label">${escapeHtml(languageMarkers.get(index))}</div>`
      : '';
    if (!line.trim()) return `${languageMarker}<div class="lyrics-line-spacer" aria-hidden="true"></div>`;
    const section = line.trim().match(/^\[(verse|chorus|pre-chorus|bridge|điệp khúc|đoạn)\s*([^\]]*)\]$/i);
    if (section) {
      const label = `${section[1]}${section[2] ? ` ${section[2].trim()}` : ''}`;
      return `${languageMarker}<div class="lyrics-section-label">${escapeHtml(label)}</div>`;
    }
    const hidden = session.studyMode && session.hiddenLines.has(index);
    const important = session.importantLines.has(index);
    const lineContent = lineWordsHtml(line, escapeHtml);
    return `
      ${languageMarker}<div class="lyrics-line-row${important ? ' is-important' : ''}">
        <button class="lyrics-line${hidden ? ' is-hidden' : ''}" type="button" data-lyrics-line="${index}" aria-label="${hidden ? 'Hiện dòng lời bài hát' : escapeHtml(line)}">
          <span class="lyrics-line-text">${hidden ? '••• Nhấn để hiện dòng •••' : lineContent}</span>
        </button>
        <button class="lyrics-mark-button${important ? ' is-active' : ''}" type="button" data-lyrics-mark="${index}" aria-label="${important ? 'Bỏ đánh dấu dòng' : 'Đánh dấu dòng quan trọng'}">${important ? '★' : '☆'}</button>
      </div>
    `;
  }).join('');
  karaokeSyncRows = new Map();
  view.querySelectorAll('[data-lyrics-line]').forEach((button) => {
    const row = button.closest('.lyrics-line-row');
    if (row) karaokeSyncRows.set(Number(button.dataset.lyricsLine), row);
  });
  rebuildKaraokeSync();
  updateKaraokeSyncedLyrics({ refreshRows: true });
}

function renderKaraokeLyricsModal() {
  const modal = $('#karaokeLyricsModal');
  const song = currentKaraokeLyricsSong();
  if (!modal || !song) return;
  const session = state.karaokeLyricsModal;
  const hasLyrics = karaokeStaticLyricsLines(session).some((line) => line.trim());
  if (hasLyrics) rebuildKaraokeSync();
  const status = $('#karaokeLyricsStatus');
  const view = $('#karaokeLyricsText');
  const empty = $('#karaokeLyricsEmpty');
  const editor = $('#karaokeLyricsEditor');
  const textarea = $('#karaokeLyricsInput');
  const studyTools = $('#karaokeStudyTools');
  const studyToggle = $('#toggleLyricsStudy');
  const fullscreenToggle = $('#toggleLyricsFullscreen');
  const alignToggle = $('#toggleLyricsAlign');
  const fontSizeValue = $('#lyricsFontSizeValue');
  const sourceLink = $('#openKaraokeLyricsSource');
  const editorStatus = $('#karaokeLyricsEditorStatus');

  $('#karaokeLyricsTitle').textContent = song.title;
  $('#npLyricsTitle').textContent = song.title;
  const metadata = session.metadata || {};
  const artist = metadata.artist || artistOf(song) || 'Chưa có thông tin ca sĩ / nhạc sĩ';
  $('#karaokeLyricsArtist').textContent = artist;
  $('#npLyricsSubtitle').textContent = artist;
  const cover = $('#karaokeCoverArt');
  const coverUrl = sizedImage(coverOf(song.songId) || metadata.coverUrl || '', 1200); // ảnh bìa to cả màn hình
  if (!coverUrl) cover.removeAttribute('src');
  else if (cover.getAttribute('src') !== coverUrl) cover.src = coverUrl;
  cover.hidden = !coverUrl;
  paintPlayerTint(song.songId, coverUrl);
  renderPlayerModes(song);
  $('#karaokeAlbumMeta').textContent = [metadata.album, metadata.year, metadata.durationSeconds ? formatKaraokeTime(metadata.durationSeconds) : ''].filter(Boolean).join(' · ');
  $('#karaokeLyricsCategory').textContent = karaokeCategoryLabel(song.category);
  // Keep the source link available in the empty-lyrics editor so songs without
  // a local lyric file still have a direct path to look up a matching source.
  sourceLink.hidden = !session.sourceUrl || session.loading;
  sourceLink.href = session.sourceUrl || '#';
  sourceLink.textContent = session.sourceName ? `${session.sourceName} ↗` : 'Mở nguồn lời bài hát ↗';
  if (editorStatus) editorStatus.hidden = Boolean(session.text.trim());
  modal.classList.toggle('is-fullscreen', session.fullscreen);
  modal.style.setProperty('--lyrics-font-size', `${session.fontSize}px`);
  view.classList.toggle('is-left', session.align === 'left');
  view.classList.toggle('is-study', session.studyMode);
  if (fontSizeValue) fontSizeValue.textContent = `${session.fontSize}px`;
  if (alignToggle) {
    alignToggle.textContent = session.align === 'left' ? 'Căn giữa' : 'Căn trái';
    alignToggle.setAttribute('aria-label', session.align === 'left' ? 'Căn giữa lời bài hát' : 'Căn trái lời bài hát');
  }
  if (studyToggle) {
    studyToggle.classList.toggle('is-active', session.studyMode);
    studyToggle.setAttribute('aria-pressed', String(session.studyMode));
    (studyToggle.querySelector('[data-label]') || studyToggle).textContent = session.studyMode ? 'Đang học thuộc lời' : 'Học thuộc lời';
  }
  if (fullscreenToggle) {
    fullscreenToggle.setAttribute('aria-label', session.fullscreen ? 'Thu nhỏ lời' : 'Phóng to lời');
    fullscreenToggle.setAttribute('aria-pressed', String(session.fullscreen));
  }

  const hasLanguageNote = session.songId === 'hanh-phuc-moi' && hasLyrics && !session.editing && /^\s*sigan-i\b/i.test(session.text);
  if (session.loading) status.textContent = 'Đang tải lời bài hát…';
  else if (session.error) status.textContent = 'Không đọc được file lời bài hát';
  else if (!hasLyrics) status.textContent = 'Bài hát này chưa có lời';
  else if (session.studyMode) status.textContent = 'Chế độ học thuộc';
  else if (hasLanguageNote) status.textContent = 'Đoạn mở đầu là tiếng Hàn viết bằng phiên âm Latin; phần sau là lời tiếng Việt.';
  else if (session.sync?.state === 'ready') status.textContent = 'Lời chạy theo nhạc · bấm vào một câu để nghe từ câu đó.';
  else if (session.sync?.state === 'audio-mismatch') status.textContent = 'Bản nhạc này khác bản đã canh lời nên lời hiển thị tĩnh.';
  else if (session.sync?.state === 'loading') status.textContent = 'Đang chuẩn bị lời chạy theo nhạc…';
  else status.textContent = 'Bài này lời chưa chạy theo nhạc, bạn kéo để đọc.';
  status.hidden = !session.loading && !session.error && !session.studyMode && !hasLanguageNote && !hasLyrics;

  view.hidden = session.loading || !hasLyrics || session.editing;
  empty.hidden = session.loading || hasLyrics || session.editing;
  editor.hidden = !session.editing;
  studyTools.hidden = session.loading || !hasLyrics || !session.studyMode;
  if (session.editing && document.activeElement !== textarea) textarea.value = session.text;
  if (session.editing && hasLyrics) view.hidden = false;
  renderKaraokeAudioControls();
  if (hasLyrics) renderKaraokeLyricsLines();
  syncPlayerChrome();
}

function syncPlayerChrome() {
  syncChrome({ loaded: state.karaokeActive });
}

/** Máy tính: bảng "Đang phát" thuộc về trình nghe nhạc, nên cất đi khi về trang lịch và hiện lại khi mở nhạc. */
function followMusicApp() {
  if (isDesktop() && state.karaokeActive) {
    const modal = $('#karaokeLyricsModal');
    if (!musicApp.isOpen()) {
      state.karaokeLyricsModal.fullscreen = false;
      modal.classList.remove('is-fullscreen');
      modal.hidden = true;
    } else if (modal.hidden && panelPreferred() && !musicApp.isQueueOpen()) expandKaraokePlayer();
  }
  syncPlayerChrome();
}

/** Nền trình phát đổi theo màu ảnh bìa; chưa đọc được ảnh thì dùng màu riêng của từng bài. */
function paintPlayerTint(songId, coverUrl) {
  const apply = (color) => {
    if (state.karaokeLyricsModal.songId !== songId) return;
    $('#karaokeLyricsModal')?.style.setProperty('--np-tint', color);
    $('#npMini')?.style.setProperty('--np-tint', color);
  };
  const fallback = `hsl(${karaokeSongHue(songId)} 42% 32%)`;
  if (!coverUrl) { apply(fallback); return; }
  tintFor(coverUrl).then((color) => apply(color || fallback));
}

function closeKaraokeLyrics() {
  const modal = $('#karaokeLyricsModal');
  if (!modal) return;
  state.karaokeActive = false;
  dropPreparedTrack();
  resetKaraokeAudio();
  setKaraokeMorePanel(false);
  updateKaraokeMediaSession(null);
  state.karaokeLyricsModal.requestId = `${state.karaokeLyricsModal.songId || 'closed'}:${Date.now()}`;
  modal.hidden = true;
  state.karaokeLyricsModal.fullscreen = false;
  modal.classList.remove('is-fullscreen');
  syncPlayerChrome();
}

/** Mũi tên xuống / nút ×: cất trình phát vào thanh nhỏ, nhạc vẫn chạy. */
function minimizeKaraokePlayer() {
  const song = currentKaraokeLyricsSong();
  if (!song || !state.karaokeActive) { closeKaraokeLyrics(); return; }
  setKaraokeMorePanel(false);
  state.karaokeLyricsModal.fullscreen = false;
  $('#karaokeLyricsModal').classList.remove('is-fullscreen');
  $('#karaokeLyricsModal').hidden = true;
  if (isDesktop()) preferPanel(false);
  renderMiniPlayer(song);
  syncPlayerChrome();
}

function renderMiniPlayer(song) {
  const thumb = thumbOf(song.songId);
  const art = $('#npMiniArt');
  art.style.backgroundImage = thumb ? `url("${thumb}")` : '';
  art.textContent = thumb ? '' : '♫';
  $('#npMiniTitle').textContent = song.title;
  $('#npMiniArtist').textContent = artistOf(song);
}

function expandKaraokePlayer() {
  if (!state.karaokeActive) return;
  musicApp?.closeQueue();
  $('#karaokeLyricsModal').hidden = false;
  if (isDesktop()) preferPanel(true);
  renderKaraokeLyricsModal();
  syncPlayerChrome();
}

/** Trang lời phóng to (nút micro trên thanh dưới của máy tính). */
function showKaraokeLyricsView(full) {
  if (!state.karaokeActive) return;
  state.karaokeLyricsModal.fullscreen = full;
  if (full) expandKaraokePlayer();
  else renderKaraokeLyricsModal();
}

function renderPlayerModes(song) {
  const mode = loadPlayMode();
  const nextId = upNext().songId;
  $('#karaokePrevTrack').disabled = !state.karaokeActive;
  $('#karaokeNextTrack').disabled = !nextId;
  $('#barNext').disabled = !nextId;
  for (const id of ['#npShuffle', '#barShuffle']) {
    $(id).classList.toggle('is-on', mode.shuffle);
    $(id).setAttribute('aria-pressed', String(mode.shuffle));
  }
  const repeatLabel = { off: 'Lặp lại: tắt', all: 'Lặp cả danh sách', one: 'Lặp một bài' }[mode.repeat];
  for (const id of ['#npRepeat', '#barRepeat']) {
    $(id).classList.toggle('is-on', mode.repeat !== 'off');
    $(id).classList.toggle('is-one', mode.repeat === 'one');
    $(id).setAttribute('aria-label', repeatLabel);
  }
  $('#npRepeatOne').hidden = mode.repeat !== 'one';
  const liked = state.karaokeSelected.has(song.title);
  for (const id of ['#npFavorite', '#barLike']) {
    $(id).classList.toggle('is-on', liked);
    $(id).setAttribute('aria-pressed', String(liked));
  }
  $('[data-np-like-label]').textContent = liked ? 'Xóa khỏi Bài hát đã thích' : 'Thêm vào Bài hát đã thích';
  $('[data-np="like"]').classList.toggle('is-on', liked);
  const context = state.karaokeContext;
  const suggested = autoplayIds.has(song.songId);
  $('#npKicker').textContent = suggested ? 'Tự động phát' : `Đang phát từ ${context?.kind || 'Playlist'}`;
  $('#npContext').textContent = suggested ? 'Gợi ý tiếp theo' : context?.label || karaokeCategoryLabel(song.category);
}

function refreshSongCards(song) {
  renderSongCards({
    artistCard: $('#npArtistCard'),
    infoCard: $('#npInfoCard'),
    song,
    extra: state.karaokeLyricsModal.metadata,
    songs: UNIQUE_KARAOKE_SONGS,
    onArtist: showArtist
  });
}

function showArtist(name) {
  if (!isDesktop()) minimizeKaraokePlayer();
  else if (state.karaokeLyricsModal.fullscreen) showKaraokeLyricsView(false);
  musicApp?.openArtist(name);
}

function karaokeSongHue(songId) {
  let hash = 0;
  for (const char of String(songId)) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

// ---- Hàng chờ ------------------------------------------------------------------------------------------------
function queuePosition(step) {
  return {
    queue: state.karaokePlaybackQueue,
    cursor: state.karaokeCursor,
    userQueue: state.karaokeUserQueue,
    current: state.karaokeLyricsModal.songId,
    step,
    repeat: loadPlayMode().repeat
  };
}

// Bài nào phát được lúc này: có file nhạc, và khi mất mạng thì phải đã tải về máy.
const canPlayNow = (songId) => (navigator.onLine === false
  ? state.offlineAudioSongIds.has(songId) : musicApp?.hasAudio(songId) ?? true);

const upNext = (step = 1) => nextPlayable(queuePosition(step), canPlayNow);

/** Hết danh sách mà không bật lặp thì nối thêm bài tương tự, để nhạc không bao giờ dừng giữa chừng. */
function keepQueueGoing() {
  if (!state.karaokeActive || loadPlayMode().repeat !== 'off' || upNext().songId) return;
  const current = state.karaokeLyricsModal.songId;
  let queue = state.karaokePlaybackQueue;
  if (!queue.includes(state.karaokeCursor) && !queue.includes(current)) {
    queue = [...queue, current];
    state.karaokeCursor = current;
  }
  const more = continuationSongs({
    songs: UNIQUE_KARAOKE_SONGS, seedId: current, artistOf, isPlayable: canPlayNow, exclude: queue
  }).filter((songId) => songId !== state.karaokeCursor);
  const own = new Set(state.karaokeContext?.ids || []);
  more.forEach((songId) => { if (!own.has(songId)) autoplayIds.add(songId); });
  state.karaokePlaybackQueue = [...queue.filter((songId) => !more.includes(songId)), ...more];
}

/** Bật lặp lại thì bỏ phần gợi ý đã nối thêm, để lặp đúng danh sách đang nghe. */
function dropSuggestionsWhenRepeating() {
  if (loadPlayMode().repeat === 'off' || !autoplayIds.size) return;
  state.karaokePlaybackQueue = state.karaokePlaybackQueue
    .filter((songId) => !autoplayIds.has(songId) || songId === state.karaokeCursor);
  autoplayIds.clear();
}

/** Xin sẵn nguồn của bài kế để lúc hết bài chuyển được ngay. Gọi nhiều lần cũng không sao. */
async function prefetchNextTrack() {
  if (!state.karaokeActive || preparingTrackId || loadPlayMode().repeat === 'one') return;
  const { songId } = upNext();
  if (!songId || songId === state.karaokeLyricsModal.songId) return;
  if (songId === prepareFailed.songId && Date.now() < prepareFailed.until) return;
  if (preparedTrack?.songId === songId && Date.now() - preparedTrack.at < PREPARED_TRACK_TTL_MS) return;
  preparingTrackId = songId;
  try {
    const source = await resolveAudioSource(songId);
    dropPreparedTrack();
    preparedTrack = source;
  } catch {
    prepareFailed = { songId, until: Date.now() + 30000 }; // đến lượt bài đó thì vẫn tìm lại theo đường thường
  } finally {
    preparingTrackId = '';
  }
}

/** Bài tự chuyển tới mà không mở được thì nhảy bài kế (tối đa vài bài), không để nhạc đứng im. */
function skipFailedTrack() {
  const audioState = state.karaokeAudio;
  if (!audioState.autoAdvance || failedTracksInRow >= 4) return;
  audioState.autoAdvance = false;
  failedTracksInRow += 1;
  keepQueueGoing();
  const result = upNext();
  if (!result.songId || result.songId === audioState.songId) return;
  showToast('Bài đó chưa mở được, chuyển sang bài kế nhé.');
  playAdvanced(result);
}

function playAdvanced(result) {
  state.karaokeCursor = result.cursor;
  state.karaokeUserQueue = result.userQueue;
  openKaraokeLyrics(result.songId, { play: true, auto: true });
  if (musicApp?.isQueueOpen()) musicApp.renderQueue();
}

function skipKaraokeTrack(step) {
  const audio = $('#karaokeAudioElement');
  if (step > 0) keepQueueGoing();
  const result = upNext(step);
  if (step < 0 && audio && (audio.currentTime > 3 || !result.songId)) {
    audio.currentTime = 0;
    updateKaraokeSyncedLyrics();
    renderKaraokeAudioControls();
    return;
  }
  if (result.songId) playAdvanced(result);
}

function refreshPlayerQueueUi() {
  dropSuggestionsWhenRepeating();
  keepQueueGoing();
  const song = currentKaraokeLyricsSong();
  if (song && state.karaokeActive) renderPlayerModes(song);
  if (musicApp?.isQueueOpen()) musicApp.renderQueue();
  prefetchNextTrack();
}

function addToKaraokeQueue(...songIds) {
  if (!songIds.length) return;
  if (!state.karaokeActive) {
    const [first, ...rest] = songIds;
    state.karaokeUserQueue = rest;
    playFromContext(first, { key: 'queue', kind: 'Hàng chờ', label: 'Hàng chờ', ids: [first] });
    return;
  }
  state.karaokeUserQueue = [...state.karaokeUserQueue, ...songIds];
  refreshPlayerQueueUi();
  showToast(songIds.length > 1 ? `Đã thêm ${songIds.length} bài vào hàng chờ.` : 'Đã thêm vào hàng chờ.');
}

/**
 * iPhone chỉ cho phát tiếng ngay trong lúc chạm. Đường dẫn nhạc phải xin từ máy chủ nên khi có được thì đã trễ;
 * phát một đoạn im lặng ngay lúc chạm để thẻ audio được phép phát sau đó.
 */
let karaokeAudioUnlocked = false;
function unlockKaraokeAudio() {
  const audio = $('#karaokeAudioElement');
  if (karaokeAudioUnlocked || !audio || audio.getAttribute('src')) return;
  karaokeAudioUnlocked = true;
  audio.src = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
  audio.play().catch(() => { /* Bị hủy khi nạp bài thật: không sao. */ });
}

/** Phát một bài và lấy danh sách đang xem làm "danh sách đang phát". */
function playFromContext(songId, context) {
  unlockKaraokeAudio();
  state.karaokeContext = context;
  autoplayIds.clear();
  failedTracksInRow = 0;
  state.karaokePlaybackQueue = loadPlayMode().shuffle ? shuffleQueue(context.ids, songId) : [...context.ids];
  state.karaokeCursor = songId;
  openKaraokeLyrics(songId, { play: true });
}

function toggleKaraokePlayback() {
  $('#karaokeAudioPlay')?.click();
}

function toggleKaraokeShuffle() {
  const mode = loadPlayMode();
  mode.shuffle = !mode.shuffle;
  savePlayMode(mode);
  const ids = state.karaokeContext?.ids;
  if (ids) {
    const cursor = state.karaokeCursor;
    state.karaokePlaybackQueue = mode.shuffle ? shuffleQueue(ids, cursor) : [...ids];
  }
  refreshPlayerQueueUi();
  musicApp?.updatePlaying();
  showToast(mode.shuffle ? 'Đang trộn bài.' : 'Phát theo thứ tự.');
}

function toggleKaraokeLike(songId) {
  const song = UNIQUE_KARAOKE_SONGS.find((item) => item.songId === songId);
  if (!song) return;
  const liked = !state.karaokeSelected.has(song.title);
  if (liked) state.karaokeSelected.add(song.title);
  else state.karaokeSelected.delete(song.title);
  saveKaraokeSelection();
  renderKaraoke();
  const current = currentKaraokeLyricsSong();
  if (current && state.karaokeActive) renderPlayerModes(current);
  showToast(liked ? 'Đã thêm vào Bài hát đã thích.' : 'Đã xóa khỏi Bài hát đã thích.');
}

function updateKaraokeMediaSession(song) {
  if (!('mediaSession' in navigator) || typeof window.MediaMetadata !== 'function') return;
  navigator.mediaSession.metadata = song
    ? new window.MediaMetadata({
      title: song.title, artist: artistOf(song), album: 'Lịch của Vy',
      artwork: coverOf(song.songId) ? [600, 1200].map((size) => ({ src: sizedImage(coverOf(song.songId), size), sizes: `${size}x${size}`, type: 'image/jpeg' })) : []
    })
    : null;
}

function bindKaraokeMediaSession(audio) {
  if (!('mediaSession' in navigator) || !audio) return;
  const actions = {
    play: () => audio.play().catch(() => {}),
    pause: () => audio.pause(),
    previoustrack: () => skipKaraokeTrack(-1),
    nexttrack: () => skipKaraokeTrack(1),
    seekto: (details) => { if (Number.isFinite(details.seekTime)) audio.currentTime = details.seekTime; }
  };
  Object.entries(actions).forEach(([name, handler]) => {
    try { navigator.mediaSession.setActionHandler(name, handler); } catch { /* Trình duyệt không hỗ trợ nút này. */ }
  });
}

function setKaraokeMorePanel(open) {
  const panel = $('#karaokeMorePanel');
  const button = $('#karaokeMoreButton');
  if (!panel || !button) return;
  const song = currentKaraokeLyricsSong();
  if (open && song) {
    const head = $('#npMoreHead');
    const thumb = thumbOf(song.songId);
    head.innerHTML = '<span class="sp-art"></span><span><strong></strong><small></small></span>';
    if (thumb) head.firstElementChild.style.backgroundImage = `url("${thumb}")`;
    head.querySelector('strong').textContent = song.title;
    head.querySelector('small').textContent = artistOf(song);
  }
  panel.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
}

const karaokeRoom = createKaraokeRoom({
  songs: UNIQUE_KARAOKE_SONGS,
  getToken: () => sessionToken($('#adminScreen')?.hidden === false ? 'admin' : 'vy'),
  isFavorite: (song) => state.karaokeSelected.has(song.title),
  beforeOpen: () => { if (state.karaokeActive) closeKaraokeLyrics(); }
});

// ---- App nghe nhạc ----------------------------------------------------------------------------------------------
let musicApp = null;
const sleepTimer = createSleepTimer({ pause: () => $('#karaokeAudioElement')?.pause(), toast: (message) => showToast(message) });
let downloadingSongs = false;

async function downloadSongs(songIds, { confirmFirst = false, label = '' } = {}) {
  const wanted = songIds.filter((id) => !state.offlineAudioSongIds.has(id));
  if (!wanted.length) { showToast('Những bài này đã được tải sẵn rồi.'); return; }
  if (downloadingSongs) { showToast('Đang tải dở, chờ xong rồi tải tiếp nhé.'); return; }
  if (confirmFirst && !window.confirm(`Tải ${wanted.length} bài trong “${label}” về máy (khoảng ${Math.ceil(wanted.length * 5)} MB) để nghe offline?`)) return;
  downloadingSongs = true;
  let done = 0;
  let failed = 0;
  showToast(wanted.length > 1 ? `Đang tải ${wanted.length} bài…` : 'Đang tải xuống…');
  for (const songId of wanted) {
    try {
      await putOfflineAudio(await downloadKaraokeAudio(songId));
      state.offlineAudioSongIds.add(songId);
      if (state.karaokeAudio.songId === songId) state.karaokeAudio.offlineSaved = true;
      done += 1;
    } catch (error) {
      console.warn('Không tải được', songId, error);
      failed += 1;
      // Mất mạng hoặc hết phiên thì các bài sau cũng hỏng: dừng sớm.
      if (failed >= 3 && !done) break;
    }
    renderKaraoke();
    if (wanted.length > 5 && done && done % 5 === 0) showToast(`Đã tải ${done}/${wanted.length} bài…`);
  }
  downloadingSongs = false;
  renderKaraokeAudioControls();
  showToast(failed ? `Đã tải ${done} bài, ${wanted.length - done} bài chưa tải được.` : `Đã tải ${done} bài để nghe offline.`);
}

async function removeDownload(songId) {
  try {
    await deleteOfflineAudio(songId);
    state.offlineAudioSongIds.delete(songId);
    if (state.karaokeAudio.songId === songId) state.karaokeAudio.offlineSaved = false;
    renderKaraoke();
    renderKaraokeAudioControls();
    showToast('Đã xóa bản đã tải khỏi máy.');
  } catch (error) {
    showToast(error.message || 'Chưa xóa được bản đã tải.');
  }
}

// iPhone đã ghim app ra màn hình chính mở link web trong khung trình duyệt riêng, chưa đăng nhập TikTok.
// Gọi thẳng app TikTok (snssdk1233 là scheme TikTok đăng ký) để dùng tài khoản đang có trên máy.
function setupTikTokTiles() {
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIos) return; // Android và máy tính: link https tự mở app (nếu có) hoặc trang TikTok.
  document.querySelectorAll('[data-tiktok-open]').forEach((link) => {
    link.href = 'snssdk1233://';
    link.removeAttribute('target');
  });
  document.querySelectorAll('[data-tiktok-web]').forEach((link) => { link.hidden = false; });
}

function setupMusicApp() {
  const newestIds = [...NEW_KARAOKE_SONGS].reverse()
    .map((item) => UNIQUE_KARAOKE_SONGS.find((song) => song.title === item.title)?.songId).filter(Boolean);
  applyTheme();
  musicApp = createMusicApp({
    songs: UNIQUE_KARAOKE_SONGS,
    categories: KARAOKE_CATEGORIES,
    newestIds,
    isLiked: (songId) => state.karaokeSelected.has(UNIQUE_KARAOKE_SONGS.find((song) => song.songId === songId)?.title),
    toggleLike: toggleKaraokeLike,
    clearLikes: () => {
      if (!window.confirm('Bỏ thích toàn bộ bài hát?')) return;
      state.karaokeSelected.clear();
      saveKaraokeSelection();
      renderKaraoke();
      refreshPlayerQueueUi();
    },
    offlineIds: () => state.offlineAudioSongIds,
    download: downloadSongs,
    removeDownload,
    mode: loadPlayMode,
    current: () => {
      const audio = $('#karaokeAudioElement');
      return state.karaokeActive
        ? { songId: state.karaokeLyricsModal.songId, playing: Boolean(audio && !audio.paused && !audio.ended), contextKey: state.karaokeContext?.key || '' }
        : { songId: '', playing: false, contextKey: '' };
    },
    play: playFromContext,
    toggle: toggleKaraokePlayback,
    expand: expandKaraokePlayer,
    toggleShuffle: toggleKaraokeShuffle,
    addToQueue: addToKaraokeQueue,
    queueSnapshot: () => {
      const upcoming = state.karaokeActive ? upcomingFrom(state.karaokePlaybackQueue, state.karaokeCursor, loadPlayMode().repeat) : [];
      return {
        current: state.karaokeActive ? state.karaokeLyricsModal.songId : '',
        userQueue: state.karaokeUserQueue,
        upcoming,
        label: autoplayIds.has(upcoming[0]) ? 'Gợi ý tự động' : state.karaokeContext?.label || ''
      };
    },
    playQueued: (index) => {
      const songId = state.karaokeUserQueue[index];
      if (!songId) return;
      unlockKaraokeAudio();
      playAdvanced({ songId, cursor: state.karaokeCursor, userQueue: state.karaokeUserQueue.slice(index + 1) });
    },
    playUpcoming: (songId) => {
      unlockKaraokeAudio();
      playAdvanced({ songId, cursor: songId, userQueue: state.karaokeUserQueue });
    },
    removeFromQueue: (index) => {
      state.karaokeUserQueue = state.karaokeUserQueue.filter((_, position) => position !== index);
      refreshPlayerQueueUi();
    },
    clearQueue: () => { state.karaokeUserQueue = []; refreshPlayerQueueUi(); },
    openKaraoke: (songId) => karaokeRoom.open(songId),
    toggleTheme,
    onLayout: followMusicApp,
    // Chuyển trang thì đóng trang lời đang che vùng giữa; trên điện thoại trình phát vốn đã đóng.
    onNavigate: () => { if (state.karaokeLyricsModal.fullscreen) showKaraokeLyricsView(false); }
  });
  paintIcons();
  document.querySelectorAll('[data-music-open]').forEach((button) => button.addEventListener('click', () => musicApp.open()));
}

function openSleepMenu() {
  const options = [[5, '5 phút'], [15, '15 phút'], [30, '30 phút'], [45, '45 phút'], [60, '1 giờ'], ['end', 'Hết bài này']];
  musicApp.openSheet({
    anchor: $('#karaokeMoreButton'),
    items: [
      ...options.map(([value, label]) => ({ icon: sleepTimer.mode === value ? 'checkCircle' : 'timer', label, active: sleepTimer.mode === value, run: () => sleepTimer.set(value) })),
      ...(sleepTimer.mode ? [{ icon: 'close', label: 'Tắt hẹn giờ', run: () => sleepTimer.set(0) }] : [])
    ]
  });
}

function bindPlayerExtras(audio) {
  bindBar({ audio, toast: showToast, onSeek: () => { updateKaraokeSyncedLyrics(); renderKaraokeAudioControls(); } });
  $('#barPanel')?.addEventListener('click', () => {
    if ($('#karaokeLyricsModal').hidden || state.karaokeLyricsModal.fullscreen) {
      state.karaokeLyricsModal.fullscreen = false;
      expandKaraokePlayer();
    } else minimizeKaraokePlayer();
  });
  $('#barLyrics')?.addEventListener('click', () => {
    const showing = !$('#karaokeLyricsModal').hidden && state.karaokeLyricsModal.fullscreen;
    if (!showing) {
      const panelWasOpen = !$('#karaokeLyricsModal').hidden;
      showKaraokeLyricsView(true);
      preferPanel(panelWasOpen);
    } else if (panelPreferred()) showKaraokeLyricsView(false);
    else minimizeKaraokePlayer();
  });
  $('#barExpand')?.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => showToast('Trình duyệt này không cho phóng toàn màn hình.'));
  });
  $('#karaokeMorePanel')?.addEventListener('click', (event) => {
    if (event.target.id === 'karaokeMorePanel') { setKaraokeMorePanel(false); return; }
    const action = event.target.closest('[data-np]')?.dataset.np;
    const song = currentKaraokeLyricsSong();
    if (!action || !song) return;
    setKaraokeMorePanel(false);
    if (action === 'like') toggleKaraokeLike(song.songId);
    else if (action === 'queue') addToKaraokeQueue(song.songId);
    else if (action === 'artist') showArtist(state.karaokeLyricsModal.metadata?.artist || artistOf(song));
    else if (action === 'sleep') openSleepMenu();
  });
  onLayoutChange(() => { musicApp?.closeMenu(); syncPlayerChrome(); musicApp?.refresh(); });
}

/**
 * File lời đi kèm app là bản được canh theo nhạc. Bản nhớ trên máy (hoặc từ máy chủ) có thể là lời cũ hay sai bài,
 * nên mỗi lần mở đều đối chiếu lại; lời do người dùng tự sửa thì giữ nguyên. Mất mạng thì dùng bản đang có.
 */
async function refreshLyricsFromAppFile(song, requestId) {
  const session = state.karaokeLyricsModal;
  if (['user-input', 'user-lrc'].includes(session.source)) return; // lời người dùng tự dán thì giữ nguyên
  try {
    const response = await fetch(`${KARAOKE_LYRICS_DIR}${encodeURIComponent(song.songId)}.txt`, { cache: 'no-store' });
    // Máy chủ trả 404 hoặc trang mặc định (HTML) nghĩa là app không còn file lời cho bài này.
    const removed = response.status === 404 || (response.ok && /text\/html/i.test(response.headers.get('content-type') || ''));
    if (removed && session.source === 'public-file' && session.requestId === requestId && !session.editing) {
      // Bản nhớ trong máy lấy từ file đã bị gỡ (lời của bài khác trùng tên): bỏ đi, đừng hiện tiếp.
      Object.assign(session, { text: '', syncedLyrics: '', wordSyncLines: [], source: '', sourceName: '', loading: false });
      delete state.karaokeLyrics[song.songId];
      saveKaraokeLyrics();
      renderKaraokeLyricsModal();
      return;
    }
    if (removed || !response.ok) return;
    const text = await response.text();
    if (!text.trim() || session.requestId !== requestId || session.editing) return;
    if (karaokeStaticLyricsText({ text }) === karaokeStaticLyricsText(session)) return;
    Object.assign(session, { text, syncedLyrics: '', wordSyncLines: [], source: 'public-file', sourceName: '' });
    state.karaokeLyrics[song.songId] = { text, source: 'public-file', updatedAt: new Date().toISOString() };
    saveKaraokeLyrics();
    renderKaraokeLyricsModal();
  } catch { /* Giữ lời đang hiển thị. */ }
}

async function openKaraokeLyrics(songId, { play = false, expand, auto = false } = {}) {
  const modal = $('#karaokeLyricsModal');
  const song = UNIQUE_KARAOKE_SONGS.find((item) => item.songId === songId);
  if (!modal || !song) return;
  // Đang mở trình phát thì giữ mở, đang thu nhỏ thì giữ thu nhỏ. Bài đầu tiên: máy tính mở bảng bên phải,
  // điện thoại chỉ hiện thanh nhỏ (chạm vào mới mở cả màn hình), giống Spotify.
  const wasOpen = !modal.hidden;
  const show = expand ?? (state.karaokeActive ? wasOpen : isDesktop() && panelPreferred());
  state.karaokeActive = true;
  setKaraokeMorePanel(false);
  updateKaraokeMediaSession(song);
  musicApp?.noteRecent(songId);
  const lyricsBody = $('#karaokeLyricsBody');
  if (lyricsBody) lyricsBody.scrollTop = 0;
  const session = state.karaokeLyricsModal;
  karaokeLyricsFollowPaused = false;
  $('#karaokeLyricsFollow')?.setAttribute('hidden', '');
  karaokeLyricOffset = readKaraokeLyricOffset(); // có thể vừa chỉnh trong phòng karaoke
  renderKaraokeLyricOffset();
  const stored = karaokeLyricsForSong(song);
  const savedUi = lyricsUiForSong(song.songId);
  const requestId = `${song.songId}:${Date.now()}`;
  prepareKaraokeAudio(song.songId, { play, auto }); // bài trước/sau và tự chuyển bài thì phát luôn
  ensureKaraokeSyncPayload(song.songId);
  session.songId = song.songId;
  session.text = stored?.text || '';
  session.syncedLyrics = stored?.syncedLyrics || '';
  session.wordSyncLines = stored?.wordSyncLines || [];
  session.source = stored?.source || '';
  session.durationSeconds = stored?.durationSeconds || null;
  session.metadata = null;
  session.providerTrackId = stored?.providerTrackId || '';
  session.loading = !session.text;
  session.error = false;
  session.sourceUrl = '';
  session.sourceName = ['user-lrc', 'user-input'].includes(stored?.source) ? 'Lời bài hát tĩnh' : stored?.source || '';
  session.editing = false;
  session.studyMode = savedUi.studyMode;
  session.hiddenLines = savedUi.hiddenLines;
  session.importantLines = savedUi.importantLines;
  session.requestId = requestId;
  setNowLine('');
  modal.hidden = !show;
  keepQueueGoing(); // đang ở bài cuối thì nối thêm ngay, để nút Tiếp và danh sách chờ có bài
  $('#karaokeAudioPanel').hidden = false;
  $('#karaokeLyricsBody').hidden = false;
  renderMiniPlayer(song);
  if (show) $('#npScroll').scrollTop = 0;
  if (show && !wasOpen && !isDesktop()) $('#closeKaraokeLyrics')?.focus({ preventScroll: true });
  renderPlayerModes(song);
  renderKaraokeLyricsModal();
  refreshSongCards(song);
  loadSongMeta().then(async (meta) => {
    if (session.requestId !== requestId) return;
    const redraw = () => {
      renderKaraokeLyricsModal();
      refreshSongCards(song);
      renderMiniPlayer(song);
    };
    redraw();
    if (meta.songs[song.songId] && artistInfo(artistOf(song))) return;
    // Còn thiếu ảnh bìa hoặc lời giới thiệu ca sĩ: nhờ máy chủ tra trực tiếp.
    const response = await fetch(`/api/karaoke/metadata/${encodeURIComponent(song.songId)}`, { cache: 'no-store' });
    const metadata = response.ok ? await response.json() : null;
    if (!metadata?.ok || session.requestId !== requestId) return;
    session.metadata = metadata;
    redraw();
  }).catch(() => { /* Ảnh và thông tin ca sĩ chỉ để trang trí. */ });
  if (stored?.text) {
    await refreshLyricsFromAppFile(song, requestId);
    return;
  }
  const serverLyrics = await fetchStoredKaraokeLyrics(song);
  if (session.requestId !== requestId) return;
  if (serverLyrics?.lyrics) {
    session.text = serverLyrics.lyrics;
    session.syncedLyrics = serverLyrics.syncedLyrics || '';
    session.wordSyncLines = serverLyrics.wordSyncLines || [];
    session.source = serverLyrics.source || '';
    session.durationSeconds = serverLyrics.durationSeconds || null;
    session.providerTrackId = serverLyrics.providerTrackId || '';
    session.sourceName = serverLyrics.source || '';
    session.loading = false;
    session.error = false;
    renderKaraokeLyricsModal();
    await refreshLyricsFromAppFile(song, requestId);
    return;
  }
  try {
    const response = await fetch(`${KARAOKE_LYRICS_DIR}${encodeURIComponent(song.songId)}.txt`, { cache: 'no-store' });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || /text\/html/i.test(contentType)) throw new Error('lyrics-not-found');
    const text = await response.text();
    if (!text.trim()) throw new Error('lyrics-empty');
    if (session.requestId !== requestId) return;
    session.text = text;
    session.source = 'public-file';
    session.durationSeconds = null;
    session.loading = false;
    state.karaokeLyrics[song.songId] = { text, source: 'public-file', updatedAt: new Date().toISOString() };
    saveKaraokeLyrics();
    renderKaraokeLyricsModal();
    return;
  } catch {
    if (session.requestId !== requestId) return;
    session.loading = false;
    session.error = false;
  }
  const liveLyrics = await fetchLiveKaraokeLyrics(song);
  if (session.requestId !== requestId) return;
  if (liveLyrics?.lyrics) {
    session.text = liveLyrics.lyrics;
    session.syncedLyrics = liveLyrics.syncedLyrics || '';
    session.wordSyncLines = liveLyrics.wordSyncLines || [];
    session.source = liveLyrics.source || 'lrclib';
    session.durationSeconds = liveLyrics.durationSeconds || null;
    session.providerTrackId = liveLyrics.providerTrackId || '';
    session.sourceName = liveLyrics.sourceName || liveLyrics.source || '';
    session.sourceUrl = liveLyrics.sourceUrl || '';
    session.loading = false;
    session.error = false;
    renderKaraokeLyricsModal();
    return;
  }
  const adminToken = localStorage.getItem(ADMIN_TOKEN_KEY);
  if (adminToken) {
    try {
      const synced = await syncKaraokeSongFromProvider(song, adminToken);
      if (session.requestId !== requestId) return;
      if (synced?.lyrics) {
        session.text = synced.lyrics;
        session.syncedLyrics = synced.syncedLyrics || '';
        session.wordSyncLines = synced.wordSyncLines || [];
        session.source = synced.source || '';
        session.durationSeconds = synced.durationSeconds || null;
        session.providerTrackId = synced.providerTrackId || '';
        session.loading = false;
        session.editing = false;
        renderKaraokeLyricsModal();
        return;
      }
      if (synced?.sourceUrl) {
        session.sourceUrl = synced.sourceUrl;
        session.sourceName = synced.sourceName || 'Mở nguồn lời bài hát';
      }
    } catch {
      // Keep the editor available when the provider is unavailable or needs configuration.
    }
  }
  if (!session.sourceUrl) {
    const source = await fetchKaraokeLyricsSource(song);
    if (session.requestId !== requestId) return;
    session.sourceUrl = source?.url || '';
    session.sourceName = source?.sourceName || '';
  }
  if (session.requestId !== requestId) return;
  session.loading = false;
  session.editing = true;
  renderKaraokeLyricsModal();
}

function karaokeCategoryLabel(categoryId) {
  return KARAOKE_CATEGORIES.find((category) => category.id === categoryId)?.label || 'Karaoke';
}

/** Danh sách nhạc nằm trong app nghe nhạc; ở trang lịch chỉ còn ô mở app. */
function renderKaraoke() {
  const note = $('#musicTileNote');
  if (note) note.textContent = `${UNIQUE_KARAOKE_SONGS.length} bài hát · ${state.karaokeSelected.size} bài em đã thích`;
  musicApp?.refresh();
}

function toggleAllKaraokeLyricsLines(shouldHide) {
  const session = state.karaokeLyricsModal;
  const lines = karaokeStaticLyricsLines(session);
  session.hiddenLines = shouldHide
    ? new Set(lines.map((line, index) => line.trim() && !/^\[(verse|chorus|pre-chorus|bridge|điệp khúc|đoạn)\b/i.test(line.trim()) ? index : null).filter((index) => index !== null))
    : new Set();
  session.studyMode = shouldHide || session.studyMode;
  saveKaraokeLyricsUi();
  renderKaraokeLyricsModal();
}

function saveEditedKaraokeLyrics() {
  const song = currentKaraokeLyricsSong();
  const textarea = $('#karaokeLyricsInput');
  const status = $('#karaokeLyricsStatus');
  if (!song || !textarea || !status) return;
  const text = textarea.value.replace(/\r\n?/g, '\n').trim();
  if (!text) {
    status.textContent = 'Bạn hãy nhập lời bài hát trước khi lưu.';
    textarea.focus();
    return;
  }
  const syncedLines = parseSyncedKaraokeLyrics(text);
  const isLrc = syncedLines.length >= 2;
  const lyricsText = isLrc ? syncedLines.map((line) => line.text).join('\n') : text;
  state.karaokeLyrics[song.songId] = {
    text: lyricsText,
    syncedLyrics: '',
    source: 'user-input',
    updatedAt: new Date().toISOString()
  };
  saveKaraokeLyrics();
  state.karaokeLyricsModal.text = lyricsText;
  state.karaokeLyricsModal.syncedLyrics = '';
  state.karaokeLyricsModal.wordSyncLines = [];
  state.karaokeLyricsModal.source = 'user-input';
  state.karaokeLyricsModal.durationSeconds = null;
  state.karaokeLyricsModal.providerTrackId = '';
  state.karaokeLyricsModal.sourceName = 'Lời tự nhập';
  state.karaokeLyricsModal.editing = false;
  state.karaokeLyricsModal.error = false;
  state.karaokeLyricsModal.hiddenLines = new Set();
  state.karaokeLyricsModal.importantLines = new Set();
  saveKaraokeLyricsUi();
  renderKaraokeLyricsModal();
  showToast('Đã lưu lời bài hát tĩnh trên thiết bị này 💗');
}

function bindKaraoke() {
  setupMusicApp();
  setupTikTokTiles();
  const audio = $('#karaokeAudioElement');
  if (audio) {
    setKaraokeAudioVolume($('#karaokeAudioVolume')?.value ?? 0.8);
    audio.addEventListener('loadedmetadata', () => {
      const current = state.karaokeAudio;
      if (!current.songId || current.songId !== state.karaokeLyricsModal.songId) return;
      const expectedDuration = Number(current.entry?.durationSeconds);
      if (Number.isFinite(expectedDuration) && expectedDuration > 0
        && Math.abs(audio.duration - expectedDuration) > Math.max(8, expectedDuration * 0.1)) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        current.status = 'error';
        current.message = 'Thời lượng audio không khớp manifest; đã chặn phát nhầm bài.';
        renderKaraokeAudioControls();
        skipFailedTrack();
        return;
      } else {
        current.status = 'ready';
        current.message = 'Sẵn sàng phát · nhấn nút để bắt đầu';
      }
      renderKaraokeAudioControls();
      renderKaraokeLyricsLines();
      updateKaraokeSyncedLyrics();
      renderKaraokeLyricsModal();
    });
    audio.addEventListener('durationchange', () => {
      updateKaraokeSyncedLyrics();
      renderKaraokeLyricsModal();
    });
    audio.addEventListener('canplay', () => {
      const current = state.karaokeAudio;
      if (!current.songId || current.songId !== state.karaokeLyricsModal.songId || current.status === 'error') return;
      current.status = 'ready';
      current.message = 'Sẵn sàng phát · nhấn nút để bắt đầu';
      renderKaraokeAudioControls();
      renderKaraokeLyricsLines();
      updateKaraokeSyncedLyrics();
      const playNow = current.playWhenReady;
      current.playWhenReady = false;
      if (playNow) {
        audio.play().catch(() => {
          current.message = 'Chạm nút phát để nghe tiếp.';
          renderKaraokeAudioControls();
        });
      }
    });
    audio.addEventListener('playing', () => {
      const current = state.karaokeAudio;
      if (!current.songId || current.songId !== state.karaokeLyricsModal.songId) return;
      current.status = 'ready';
      current.message = 'Đang phát';
      current.autoAdvance = false; // đã phát được thì lỗi giữa chừng không tự nhảy bài
      current.playWhenReady = false;
      failedTracksInRow = 0;
      prefetchNextTrack();
      renderKaraokeAudioControls();
      updateKaraokeSyncedLyrics();
      startKaraokeLyricsFrameLoop();
      updateKaraokeMediaSession(currentKaraokeLyricsSong());
      bindKaraokeMediaSession(audio);
    });
    audio.addEventListener('waiting', () => {
      const current = state.karaokeAudio;
      if (!current.songId || current.songId !== state.karaokeLyricsModal.songId) return;
      current.status = 'buffering';
      current.message = 'Đang tải thêm audio…';
      renderKaraokeAudioControls();
    });
    audio.addEventListener('pause', () => {
      stopKaraokeLyricsFrameLoop();
      renderKaraokeAudioControls();
      updateKaraokeSyncedLyrics();
    });
    audio.addEventListener('seeking', () => { updateKaraokeSyncedLyrics(); renderKaraokeAudioControls(); });
    audio.addEventListener('seeked', () => { updateKaraokeSyncedLyrics(); renderKaraokeAudioControls(); });
    audio.addEventListener('timeupdate', () => {
      renderKaraokeAudioControls();
      updateKaraokeSyncedLyrics();
      if (!audio.paused) prefetchNextTrack(); // hàng chờ vừa đổi thì xin lại nguồn bài kế
    });
    audio.addEventListener('ended', () => {
      // Đoạn im lặng mở khóa âm thanh trên iPhone không phải bài hát.
      if (!state.karaokeAudio.songId || audio.currentSrc.startsWith('data:')) return;
      stopKaraokeLyricsFrameLoop();
      updateKaraokeSyncedLyrics();
      state.karaokeAudio.status = 'ready';
      state.karaokeAudio.message = 'Đã phát xong';
      renderKaraokeAudioControls();
      if (sleepTimer.consumeEnd()) { showToast('Hết bài rồi, nhạc tạm dừng theo hẹn giờ 🌙'); return; }
      if (loadPlayMode().repeat === 'one') {
        audio.currentTime = 0;
        audio.play().catch(() => {});
        return;
      }
      // Chuyển bài ngay trong sự kiện này, không hẹn giờ: iPhone đang khóa màn hình sẽ không chạy hẹn giờ.
      keepQueueGoing();
      const result = upNext();
      if (result.songId) playAdvanced(result);
    });
    audio.addEventListener('error', () => {
      stopKaraokeLyricsFrameLoop();
      const current = state.karaokeAudio;
      if (!current.songId || current.songId !== state.karaokeLyricsModal.songId || !audio.currentSrc) return;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      current.status = 'error';
      current.message = 'Audio lỗi hoặc định dạng không được trình duyệt hỗ trợ.';
      renderKaraokeAudioControls();
      updateKaraokeSyncedLyrics();
      renderKaraokeLyricsModal();
      skipFailedTrack();
    });
    audio.addEventListener('emptied', () => {
      stopKaraokeLyricsFrameLoop();
      updateKaraokeSyncedLyrics();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') updateKaraokeSyncedLyrics();
    });
  }
  $('#karaokeAudioPlay')?.addEventListener('click', async () => {
    if (!audio || state.karaokeAudio.status !== 'ready' && state.karaokeAudio.status !== 'buffering') return;
    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        state.karaokeAudio.status = 'error';
        state.karaokeAudio.message = 'Trình duyệt từ chối phát audio. Hãy nhấn phát lại.';
        renderKaraokeAudioControls();
      }
    } else audio.pause();
  });
  $('#saveKaraokeAudioOffline')?.addEventListener('click', saveCurrentKaraokeAudioOffline);
  $('#karaokeAudioSeek')?.addEventListener('input', (event) => {
    if (!audio || !Number.isFinite(audio.duration)) return;
    audio.currentTime = Number(event.target.value);
    updateKaraokeSyncedLyrics();
    renderKaraokeAudioControls();
  });
  $('#karaokeAudioVolume')?.addEventListener('input', (event) => {
    setKaraokeAudioVolume(event.target.value);
  });
  $('#closeKaraokeLyrics')?.addEventListener('click', minimizeKaraokePlayer);
  $('#npMiniOpen')?.addEventListener('click', () => {
    // Máy tính: bấm lại ảnh bìa trên thanh dưới thì đóng bảng.
    if (isDesktop() && !$('#karaokeLyricsModal').hidden) minimizeKaraokePlayer();
    else expandKaraokePlayer();
  });
  $('#npMiniClose')?.addEventListener('click', closeKaraokeLyrics);
  ['#npMiniPlay', '#npLyricsPlay'].forEach((selector) => $(selector)?.addEventListener('click', toggleKaraokePlayback));
  $('#npFavorite')?.addEventListener('click', () => toggleKaraokeLike(state.karaokeLyricsModal.songId));
  $('#npShuffle')?.addEventListener('click', toggleKaraokeShuffle);
  $('#npRepeat')?.addEventListener('click', () => {
    const mode = loadPlayMode();
    mode.repeat = nextRepeat(mode.repeat);
    savePlayMode(mode);
    refreshPlayerQueueUi();
    showToast({ off: 'Đã tắt lặp lại.', all: 'Lặp cả danh sách.', one: 'Lặp mãi bài này.' }[mode.repeat]);
  });
  $('#npQueueButton')?.addEventListener('click', () => {
    if (musicApp.isQueueOpen()) musicApp.closeQueue();
    else musicApp.openQueue();
  });
  $('#npShare')?.addEventListener('click', () => {
    const song = currentKaraokeLyricsSong();
    if (!song) return;
    const sync = state.karaokeLyricsModal.sync;
    const active = state.karaokeAudio.activeLineIndex;
    openLyricCard({
      title: song.title,
      artist: artistOf(song),
      cover: sizedImage(coverOf(song.songId) || state.karaokeLyricsModal.metadata?.coverUrl || '', 1000),
      lines: karaokeStaticLyricsLines(state.karaokeLyricsModal),
      current: active >= 0 ? sync?.lines?.[active]?.index || 0 : 0,
      toast: showToast
    });
  });
  bindPlayerExtras(audio);
  // Chọn sửa lời hay học thuộc xong thì cất bảng ⋯ đi cho khỏi che.
  ['#editKaraokeLyrics', '#toggleLyricsStudy'].forEach((selector) => $(selector)?.addEventListener('click', () => {
    setKaraokeMorePanel(false);
    $('#npLyricsCard')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }));
  $('#karaokeLyricsModal')?.addEventListener('pointerdown', (event) => {
    if (!$('#karaokeMorePanel').hidden && !event.target.closest('#karaokeMorePanel, #karaokeMoreButton')) setKaraokeMorePanel(false);
  });
  $('#karaokeMoreButton')?.addEventListener('click', () => setKaraokeMorePanel($('#karaokeMorePanel').hidden));
  $('#karaokePrevTrack')?.addEventListener('click', () => skipKaraokeTrack(-1));
  $('#karaokeNextTrack')?.addEventListener('click', () => skipKaraokeTrack(1));
  document.querySelectorAll('[data-karaoke-room-open]').forEach((button) => {
    button.addEventListener('click', () => karaokeRoom.open());
  });
  $('#karaokeRoomFromPlayer')?.addEventListener('click', () => karaokeRoom.open(state.karaokeLyricsModal.songId || ''));
  $('#karaokeLyricEarlier')?.addEventListener('click', () => setKaraokeLyricOffset(karaokeLyricOffset - OFFSET_STEP_SECONDS));
  $('#karaokeLyricLater')?.addEventListener('click', () => setKaraokeLyricOffset(karaokeLyricOffset + OFFSET_STEP_SECONDS));
  $('#karaokeLyricOffsetReset')?.addEventListener('click', () => setKaraokeLyricOffset(0));
  $('#karaokeLyricsFollow')?.addEventListener('click', () => {
    karaokeLyricsFollowPaused = false;
    $('#karaokeLyricsFollow').hidden = true;
    state.karaokeAudio.activeLineIndex = -1;
    updateKaraokeSyncedLyrics();
  });
  const pauseLyricsFollow = (event) => {
    // Chạm vào một câu là để nghe câu đó, không phải để rời chế độ theo lời; chỉ bài đang chạy lời mới cần nút này.
    if (event.type === 'pointerdown' && event.target.closest?.('[data-lyrics-line]')) return;
    // Thẻ lời thu gọn không cuộn tay được: vuốt trên đó là cuộn cả trang, không phải rời chế độ theo lời.
    if (getComputedStyle($('#karaokeLyricsBody')).overflowY === 'hidden') return;
    if (state.karaokeLyricsModal.sync?.state !== 'ready') return;
    karaokeLyricsFollowPaused = true;
    $('#karaokeLyricsFollow').hidden = false;
  };
  ['wheel', 'touchmove', 'pointerdown'].forEach((eventName) => {
    $('#karaokeLyricsBody')?.addEventListener(eventName, pauseLyricsFollow, { passive: true });
  });
  const lyricsModal = $('#karaokeLyricsModal');
  lyricsModal?.addEventListener('click', (event) => {
    if (event.target.id === 'karaokeLyricsModal' || event.target.id === 'npBackdrop') {
      minimizeKaraokePlayer();
      return;
    }
    const line = event.target.closest('[data-lyrics-line]');
    if (line) {
      const lineTime = Number(line.dataset.lyricTime);
      if (Number.isFinite(lineTime) && audio && state.karaokeAudio.songId === state.karaokeLyricsModal.songId && Number.isFinite(audio.duration)) {
        karaokeLyricsFollowPaused = false;
        $('#karaokeLyricsFollow').hidden = true;
        audio.currentTime = Math.min(seekTimeForLine(lineTime, karaokeLyricOffset), audio.duration);
        if (audio.paused) audio.play().catch(() => {});
        updateKaraokeSyncedLyrics();
        renderKaraokeAudioControls();
      }
      if (!state.karaokeLyricsModal.studyMode) return;
      const lineIndex = Number(line.dataset.lyricsLine);
      if (state.karaokeLyricsModal.hiddenLines.has(lineIndex)) state.karaokeLyricsModal.hiddenLines.delete(lineIndex);
      else state.karaokeLyricsModal.hiddenLines.add(lineIndex);
      saveKaraokeLyricsUi();
      renderKaraokeLyricsModal();
      return;
    }
    const mark = event.target.closest('[data-lyrics-mark]');
    if (mark) {
      const lineIndex = Number(mark.dataset.lyricsMark);
      if (state.karaokeLyricsModal.importantLines.has(lineIndex)) state.karaokeLyricsModal.importantLines.delete(lineIndex);
      else state.karaokeLyricsModal.importantLines.add(lineIndex);
      saveKaraokeLyricsUi();
      renderKaraokeLyricsModal();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (karaokeRoom.isOpen()) return;
    const typing = event.target.closest?.('input, textarea, select, button, a, [role="button"]');
    if (event.key === ' ' && !typing && state.karaokeActive && musicApp.isOpen()) {
      event.preventDefault();
      toggleKaraokePlayback();
      return;
    }
    if (event.key !== 'Escape') return;
    if (musicApp.isMenuOpen()) musicApp.closeMenu();
    else if (musicApp.isQueueOpen()) musicApp.closeQueue();
    else if (!$('#karaokeMorePanel').hidden) setKaraokeMorePanel(false);
    else if (!$('#karaokeLyricsModal').hidden && state.karaokeLyricsModal.fullscreen) showKaraokeLyricsView(false);
    else if (!$('#karaokeLyricsModal').hidden) minimizeKaraokePlayer();
    else if (musicApp.isOpen()) musicApp.close();
  });
  $('#editKaraokeLyrics')?.addEventListener('click', () => {
    state.karaokeLyricsModal.editing = true;
    renderKaraokeLyricsModal();
    $('#karaokeLyricsInput')?.focus();
  });
  $('#addKaraokeLyrics')?.addEventListener('click', () => {
    state.karaokeLyricsModal.editing = true;
    renderKaraokeLyricsModal();
    $('#karaokeLyricsInput')?.focus();
  });
  $('#cancelKaraokeLyricsEdit')?.addEventListener('click', () => {
    state.karaokeLyricsModal.editing = false;
    renderKaraokeLyricsModal();
  });
  $('#saveKaraokeLyrics')?.addEventListener('click', saveEditedKaraokeLyrics);
  $('#toggleLyricsStudy')?.addEventListener('click', () => {
    state.karaokeLyricsModal.studyMode = !state.karaokeLyricsModal.studyMode;
    saveKaraokeLyricsUi();
    renderKaraokeLyricsModal();
  });
  $('#hideAllLyrics')?.addEventListener('click', () => toggleAllKaraokeLyricsLines(true));
  $('#showAllLyrics')?.addEventListener('click', () => toggleAllKaraokeLyricsLines(false));
  $('#increaseLyricsFont')?.addEventListener('click', () => {
    state.karaokeLyricsModal.fontSize = Math.min(34, state.karaokeLyricsModal.fontSize + 2);
    saveKaraokeLyricsPrefs();
    renderKaraokeLyricsModal();
  });
  $('#decreaseLyricsFont')?.addEventListener('click', () => {
    state.karaokeLyricsModal.fontSize = Math.max(14, state.karaokeLyricsModal.fontSize - 2);
    saveKaraokeLyricsPrefs();
    renderKaraokeLyricsModal();
  });
  $('#toggleLyricsAlign')?.addEventListener('click', () => {
    state.karaokeLyricsModal.align = state.karaokeLyricsModal.align === 'left' ? 'center' : 'left';
    saveKaraokeLyricsPrefs();
    renderKaraokeLyricsModal();
  });
  $('#toggleLyricsFullscreen')?.addEventListener('click', () => {
    showKaraokeLyricsView(!state.karaokeLyricsModal.fullscreen);
  });
  $('#syncKaraokeLyrics')?.addEventListener('click', syncKaraokeLibrary);
  renderKaraoke();
  loadSongMeta().then(renderKaraoke);
  loadKaraokeSyncStatus();
}

async function requestWheelFood(item, category) {
  const response = await fetch('/api/food-requests', {
    method: 'POST',
    headers: sessionHeaders('vy', { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ category: `Vòng quay · ${category}`, item, note: 'Em quay vòng quay may mắn trúng món này 🎡' })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Chưa gửi được cho anh, em thử lại nha.');
  showToast('Đã gửi món trúng thưởng cho anh rồi 💗');
}

async function submitFoodRequest() {
  const note = $('#foodNote').value.trim();
  if (!state.selectedFoods.length && !note) {
    $('#foodRequestStatus').textContent = 'Em chọn một hoặc nhiều món, hoặc ghi chú món em thích trước nha 💕';
    return;
  }
  const button = $('#sendFoodRequest');
  button.disabled = true;
  try {
    const response = await fetch('/api/food-requests', {
      method: 'POST',
      headers: sessionHeaders('vy', { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        category: [...new Set(state.selectedFoods.map((food) => food.category))].join(' · ') || 'Món em ghi chú',
        item: state.selectedFoods.map((food) => food.item).join(', ') || 'Món theo ghi chú',
        note
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Chưa gửi được request món ăn.');
    $('#foodRequestStatus').textContent = 'Anh nhận được rồi nha, để anh đi mua cho em 💌';
    $('#foodNote').value = '';
    state.selectedFoods = [];
    $$('.food-option').forEach((item) => item.classList.remove('selected'));
    showToast('Đã gửi món em thích cho anh rồi 💗');
  } catch (error) {
    $('#foodRequestStatus').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function chatTime(createdAt) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('vi-VN', { timeZone: CHAT_TIME_ZONE, hour: '2-digit', minute: '2-digit' });
}

function chatDateKey(createdAt) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CHAT_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
}

function chatDateLabel(createdAt) {
  const key = chatDateKey(createdAt);
  if (!key) return 'Ngày không xác định';
  const todayKey = chatDateKey(new Date());
  if (key === todayKey) return 'Hôm nay';
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (key === chatDateKey(yesterday)) return 'Hôm qua';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: CHAT_TIME_ZONE,
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  }).format(new Date(createdAt));
}

function parseChatMessage(content) {
  const raw = String(content ?? '');
  if (raw.startsWith(CHAT_CALL_PREFIX)) {
    try {
      const payload = JSON.parse(raw.slice(CHAT_CALL_PREFIX.length));
      return { type: 'call', ...payload };
    } catch {
      return { type: 'text', text: raw };
    }
  }
  if (!raw.startsWith(CHAT_IMAGE_PREFIX)) return { type: 'text', text: raw };
  try {
    const payload = JSON.parse(raw.slice(CHAT_IMAGE_PREFIX.length));
    if (/^https?:\/\//i.test(payload.url || '')) {
      return { type: 'image', url: payload.url, caption: String(payload.caption || '') };
    }
  } catch {
    // Hiển thị nội dung thô nếu một tin nhắn ảnh cũ bị hỏng dữ liệu.
  }
  return { type: 'text', text: raw };
}

function renderChatMessages(messages, selector, viewerRole) {
  const container = $(selector);
  if (!container) return;
  // Chat được kiểm tra mỗi 4 giây. Nếu không có tin mới, không thay lại toàn
  // bộ DOM vì thao tác đó làm trình duyệt đưa khung chat về đầu.
  const messageSignature = JSON.stringify(messages.map(({ id, sender_role, content, created_at }) => ({
    id,
    sender_role,
    content,
    created_at
  })));
  if (container.dataset.messageSignature === messageSignature) return;

  const previousScrollTop = container.scrollTop;
  const shouldStickToBottom = !container.dataset.ready || container.scrollHeight - container.scrollTop - container.clientHeight < 90;
  let previousDateKey = '';
  container.innerHTML = messages.length ? messages.map((message) => {
    const own = message.sender_role === viewerRole;
    const sender = own ? (viewerRole === 'admin' ? 'Anh' : 'Vy') : (viewerRole === 'admin' ? 'Vy' : 'Anh');
    const parsed = parseChatMessage(message.content);
    const currentDateKey = chatDateKey(message.created_at);
    const dateSeparator = currentDateKey !== previousDateKey
      ? `<div class="chat-date-separator" role="separator"><span>${escapeHtml(chatDateLabel(message.created_at))}</span></div>`
      : '';
    previousDateKey = currentDateKey;
    let content = parsed.type === 'call'
      ? `<div class="chat-call-bubble"><span class="chat-call-icon">${parsed.callType === 'voice' ? '☎' : '▣'}</span><strong>${parsed.callType === 'voice' ? 'Cuộc gọi thoại' : 'Cuộc gọi video'}</strong><span>${parsed.status === 'declined' ? 'Cuộc gọi bị từ chối' : parsed.status === 'missed' ? 'Cuộc gọi nhỡ' : `Đã kết thúc · ${formatCallDuration(Number(parsed.duration || 0))}`}</span><button type="button" data-call-retry="${escapeHtml(parsed.callType || 'video')}">Gọi lại</button></div>`
      : parsed.type === 'image'
      ? `<a class="chat-image-link" href="${escapeHtml(parsed.url)}" target="_blank" rel="noopener"><img class="chat-image" src="${escapeHtml(parsed.url)}" alt="Ảnh ${sender} gửi" loading="lazy" /></a>${parsed.caption ? `<p class="chat-image-caption">${escapeHtml(parsed.caption).replace(/\r?\n/g, '<br />')}</p>` : ''}`
      : `<p>${escapeHtml(parsed.text).replace(/\r?\n/g, '<br />')}</p>`;
    return `${dateSeparator}<article class="chat-message ${own ? 'is-mine' : 'is-theirs'}" data-message-id="${escapeHtml(message.id)}">
      <div class="chat-bubble">${content}<time datetime="${escapeHtml(message.created_at)}">${sender} · ${chatTime(message.created_at)}</time></div>
    </article>`;
  }).join('') : '<p class="chat-empty">Chưa có tin nhắn nào. Nhắn một câu thật ngọt cho người thương nha 💗</p>';
  container.dataset.ready = 'true';
  container.dataset.messageSignature = messageSignature;
  messages.forEach((message) => {
    const article = container.querySelector(`article[data-message-id="${String(message.id)}"]`);
    const bubble = article?.querySelector('.chat-bubble');
    if (!bubble) return;
    const tools = document.createElement('div');
    tools.className = 'chat-message-tools';
    const counts = Object.values(message.reactions || {}).reduce((result, reaction) => { if (reaction) result[reaction] = (result[reaction] || 0) + 1; return result; }, {});
    Object.entries(counts).forEach(([reaction, count]) => { const badge = document.createElement('span'); badge.className = 'chat-reaction-count'; badge.textContent = `${reaction} ${count > 1 ? count : ''}`; tools.appendChild(badge); });
    const button = document.createElement('button');
    button.className = 'chat-reaction-button'; button.type = 'button'; button.dataset.chatReaction = String(message.id); button.setAttribute('aria-label', 'Thả reaction'); button.textContent = '💗';
    tools.appendChild(button); bubble.appendChild(tools);
  });
  container.querySelectorAll('[data-chat-reaction]').forEach((button) => button.addEventListener('click', async () => {
    const headers = sessionHeaders(viewerRole, { 'Content-Type': 'application/json' });
    button.disabled = true;
    try {
      const response = await fetch(`/api/chat/messages/${button.dataset.chatReaction}/reaction`, { method: 'POST', headers, body: JSON.stringify({ role: viewerRole, reaction: '💗' }) });
      if (!response.ok) throw new Error('Chưa thả reaction được nha.');
      await loadChatMessages(viewerRole, true);
    } catch (error) { showToast(error.message); } finally { button.disabled = false; }
  }));
  container.querySelectorAll('[data-call-retry]').forEach((button) => button.addEventListener('click', () => openCallLobby(viewerRole, button.dataset.callRetry === 'voice' ? 'voice' : 'video')));

  if (shouldStickToBottom) {
    container.scrollTop = container.scrollHeight;
  } else {
    // Người dùng đang đọc tin cũ: giữ nguyên đúng vị trí đó dù có tin mới.
    container.scrollTop = previousScrollTop;
  }
}

function handleAdminSessionExpired() {
  closeKaraokeLyrics();
  musicApp?.close();
  closeLiveFeatures();
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  state.authenticatedRole = null;
  stopChatPolling();
  startCoupleWidgets(null);
  $('#adminScreen').hidden = true;
  $('#appShell').hidden = true;
  $('#loginScreen').hidden = false;
  $('#loginForm').hidden = true;
  $('#showAdminLogin').hidden = true;
  $('#adminLoginPanel').hidden = false;
  $('#adminLoginError').textContent = 'Phiên của anh đã hết hạn, đăng nhập lại một lần nha.';
}

async function loadChatMessages(viewerRole = 'vy', silent = false) {
  if (state.chatLoading) return;
  const token = sessionToken(viewerRole);
  if (!token) return;
  state.chatLoading = true;
  const requestedAt = Date.now();
  const status = viewerRole === 'admin' ? $('#adminChatStatus') : $('#chatStatus');
  try {
    const headers = sessionHeaders(viewerRole);
    const response = await fetch(`/api/chat/messages?role=${viewerRole}`, { headers });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && viewerRole === 'admin') {
      handleAdminSessionExpired();
      return;
    }
    if (!response.ok) throw new Error(data.error || 'Chưa tải được tin nhắn.');
    renderChatMessages(data.messages || [], viewerRole === 'admin' ? '#adminChatMessages' : '#chatMessages', viewerRole);
    if ('call' in data) handleRemoteCallState(viewerRole, data.call, requestedAt);
    if (status && !silent) status.textContent = '';
  } catch (error) {
    if (status && !silent) status.textContent = error.message;
  } finally {
    state.chatLoading = false;
  }
}

async function sendChatMessage(senderRole = 'vy') {
  const input = senderRole === 'admin' ? $('#adminChatInput') : $('#chatInput');
  const imageInput = senderRole === 'admin' ? $('#adminChatImageInput') : $('#chatImageInput');
  const button = senderRole === 'admin' ? $('#sendAdminChat') : $('#sendChat');
  const status = senderRole === 'admin' ? $('#adminChatStatus') : $('#chatStatus');
  const content = input.value.trim();
  const file = imageInput?.files?.[0];
  if (!content && !file) {
    status.textContent = 'Viết một điều hoặc chọn ảnh muốn gửi trước nha 💗';
    input.focus();
    return;
  }
    const token = sessionToken(senderRole);
  button.disabled = true;
  try {
    status.textContent = file ? 'Đang chuẩn bị ảnh để gửi nha…' : '';
    const imageDataUrl = file ? await prepareChatImage(file) : '';
    const headers = sessionHeaders(senderRole, { 'Content-Type': 'application/json' });
    const response = await fetch('/api/chat/messages', {
      method: 'POST',
      headers,
      body: JSON.stringify({ senderRole, content, imageDataUrl })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Chưa gửi được tin nhắn.');
    input.value = '';
    if (imageInput) imageInput.value = '';
    clearChatImagePreview(senderRole);
    status.textContent = senderRole === 'admin' ? 'Đã gửi cho Vy 💌' : 'Đã gửi cho anh 💌';
    if (data.notified === 0) status.textContent += ` (máy ${partnerName(senderRole)} chưa bật thông báo)`;
    await loadChatMessages(senderRole);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    input.focus();
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Không đọc được ảnh, thử chọn ảnh khác nha.'));
    reader.readAsDataURL(file);
  });
}

async function prepareChatImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('Vui lòng chọn một file ảnh nha.');
  const source = await readFileAsDataUrl(file);
  const image = await new Promise((resolve, reject) => {
    const preview = new Image();
    preview.onload = () => resolve(preview);
    preview.onerror = () => reject(new Error('Ảnh này chưa được iPhone hỗ trợ, hãy chọn JPG hoặc PNG nha.'));
    preview.src = source;
  });
  const maxDimension = 1600;
  const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.84);
}

function clearChatImagePreview(senderRole) {
  const preview = $(senderRole === 'admin' ? '#adminChatImagePreview' : '#chatImagePreview');
  if (preview) preview.hidden = true;
}

function bindChatImagePicker(senderRole) {
  const input = $(senderRole === 'admin' ? '#adminChatImageInput' : '#chatImageInput');
  const preview = $(senderRole === 'admin' ? '#adminChatImagePreview' : '#chatImagePreview');
  const previewImage = $(senderRole === 'admin' ? '#adminChatImagePreviewImage' : '#chatImagePreviewImage');
  const removeButton = $(senderRole === 'admin' ? '#removeAdminChatImage' : '#removeChatImage');
  if (!input || !preview || !previewImage || !removeButton) return;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) {
      clearChatImagePreview(senderRole);
      return;
    }
    if (!file.type.startsWith('image/')) {
      input.value = '';
      clearChatImagePreview(senderRole);
      showToast('Vy hãy chọn đúng file ảnh nha 💗');
      return;
    }
    previewImage.src = URL.createObjectURL(file);
    preview.hidden = false;
  });
  removeButton.addEventListener('click', () => {
    input.value = '';
    clearChatImagePreview(senderRole);
  });
}

function stopChatPolling() {
  if (state.chatTimer) clearInterval(state.chatTimer);
  state.chatTimer = null;
}

function startChatPolling(viewerRole) {
  stopChatPolling();
  loadChatMessages(viewerRole);
  state.chatTimer = setInterval(() => loadChatMessages(viewerRole, true), 4000);
}

function bindChatQuickReplies() {
  $$('[data-chat-quick]').forEach((button) => button.addEventListener('click', () => {
    const input = $(button.dataset.chatTarget);
    if (!input) return;
    input.value = `${input.value}${input.value ? ' ' : ''}${button.dataset.chatQuick}`;
    input.focus();
  }));
}

function callElements(role) {
  const admin = role === 'admin';
  return {
    section: $(admin ? '#adminCallSection' : '#callSection'),
    incoming: $(admin ? '#adminIncomingCall' : '#incomingCall'),
    incomingTitle: $(admin ? '#adminIncomingCallTitle' : '#incomingCallTitle'),
    incomingDescription: $(admin ? '#adminIncomingCallDescription' : '#incomingCallDescription'),
    accept: $(admin ? '#acceptAdminCall' : '#acceptCall'),
    decline: $(admin ? '#declineAdminCall' : '#declineCall'),
    stage: $(admin ? '#adminCallStage' : '#callStage'),
    videos: $(admin ? '#adminCallVideos' : '#callVideos'),
    filters: $(admin ? '#adminCallFilters' : '#callFilters'),
    filterToggle: $(admin ? '#toggleAdminCallFilters' : '#toggleCallFilters'),
    shortcuts: $(admin ? '#adminCallShortcuts' : '#callShortcuts'),
    waiting: $(admin ? '#adminCallWaiting' : '#callWaiting'),
    waitingTitle: $(admin ? '#adminCallWaitingTitle' : '#callWaitingTitle'),
    waitingStatus: $(admin ? '#adminCallWaitingStatus' : '#callWaitingStatus'),
    timer: $(admin ? '#adminCallTimer' : '#callTimer'),
    lobby: $(admin ? '#adminCallLobby' : '#callLobby'),
    miniChat: $(admin ? '#adminCallMiniChat' : '#callMiniChat'),
    miniChatToggle: $(admin ? '#adminCallMiniChatToggle' : '#callMiniChatToggle'),
    speaker: $(admin ? '#adminCallSpeaker' : '#callSpeaker'),
    layout: $(admin ? '#adminCallLayout' : '#callLayout'),
    close: $(admin ? '#closeAdminCall' : '#closeCall'),
    status: $(admin ? '#adminCallStatus' : '#callStatus'),
    start: $(admin ? '#startAdminVideoCall' : '#startVideoCall'),
    join: $(admin ? '#joinAdminVideoCall' : '#joinVideoCall'),
    camera: $(admin ? '#toggleAdminCamera' : '#toggleCamera'),
    microphone: $(admin ? '#toggleAdminMicrophone' : '#toggleMicrophone'),
    share: $(admin ? '#adminShareCallScreen' : '#shareCallScreen'),
    end: $(admin ? '#endAdminCall' : '#endCall')
  };
}

function ensureCallExperience(role) {
  const elements = callElements(role);
  if (!elements.section || !elements.stage) return elements;
  const admin = role === 'admin';
  const prefix = admin ? 'admin' : '';
  if (!elements.waiting) {
    const waiting = document.createElement('div');
    waiting.id = admin ? 'adminCallWaiting' : 'callWaiting';
    waiting.className = 'call-waiting-hero';
    waiting.innerHTML = `<div class="call-waiting-avatar"><img src="${AVATAR_IMAGE_URL}" alt="" /></div><h3 id="${admin ? 'adminCallWaitingTitle' : 'callWaitingTitle'}">${admin ? 'Vy' : 'Anh'}</h3><p id="${admin ? 'adminCallWaitingStatus' : 'callWaitingStatus'}">Đang gọi…</p>`;
    useAvatarFallback(waiting.querySelector('img'));
    elements.section.insertBefore(waiting, elements.incoming);
  }
  if (!elements.timer) {
    const timer = document.createElement('span');
    timer.id = admin ? 'adminCallTimer' : 'callTimer';
    timer.className = 'call-timer';
    timer.hidden = true;
    timer.textContent = '00:00';
    elements.section.querySelector('.section-heading')?.appendChild(timer);
  }
  if (!elements.lobby) {
    const lobby = document.createElement('div');
    lobby.id = admin ? 'adminCallLobby' : 'callLobby';
    lobby.className = 'call-lobby';
    lobby.hidden = true;
    lobby.innerHTML = `<div class="call-lobby-copy"><span class="call-lobby-kicker">GÓC HẸN RIÊNG</span><h3 data-call-lobby-name>${admin ? 'Vy' : 'Anh'}</h3><p data-call-lobby-type>Chuẩn bị cuộc gọi video</p></div><div class="call-lobby-permissions"><span data-call-permission="camera">Camera đang chờ quyền</span><span data-call-permission="microphone">Micro đang chờ quyền</span></div><div class="call-lobby-actions"><button type="button" class="call-lobby-circle" data-call-lobby-camera aria-label="Bật hoặc tắt camera">▣</button><button type="button" class="call-lobby-circle" data-call-lobby-mic aria-label="Bật hoặc tắt microphone">🎙</button><button type="button" class="call-lobby-circle" data-call-lobby-switch aria-label="Đổi camera">⇄</button></div><div class="call-lobby-buttons"><button type="button" class="button button-light" data-call-lobby-cancel>Hủy</button><button type="button" class="button button-primary" data-call-lobby-voice>Gọi thoại</button><button type="button" class="button button-primary" data-call-lobby-video>Gọi video</button></div>`;
    elements.section.insertBefore(lobby, elements.incoming);
  }
  if (!elements.shortcuts) {
    const shortcuts = document.createElement('div');
    shortcuts.id = admin ? 'adminCallShortcuts' : 'callShortcuts';
    shortcuts.className = 'call-shortcuts';
    shortcuts.setAttribute('aria-label', 'Công cụ cuộc gọi');
    shortcuts.innerHTML = [
      ['edit', '✣', 'Chỉnh sửa'],
      ['blur', '◌', 'Làm mờ'],
      ['effects', '☻', 'Hiệu ứng'],
      ['background', '▧', 'Phông nền'],
      ['color', '◉', 'Bộ lọc màu']
    ].map(([id, icon, label]) => `<button type="button" class="call-shortcut" data-call-tool="${id}"><span>${icon}</span>${label}</button>`).join('');
    elements.stage.insertBefore(shortcuts, elements.stage.querySelector('.call-controls'));
  }
  if (elements.filters && !callFilterTrays.has(role)) {
    const tray = createFilterTray(elements.filters, {
      onSelect: ({ type, id }) => applyCallEffect(role, type, id),
      onClose: () => toggleCallFilters(role, false)
    });
    tray.render();
    callFilterTrays.set(role, tray);
  }
  if (!elements.miniChat) {
    const miniChat = document.createElement('div');
    miniChat.id = admin ? 'adminCallMiniChat' : 'callMiniChat';
    miniChat.className = 'call-mini-chat';
    miniChat.hidden = true;
    miniChat.innerHTML = `<div class="call-mini-chat-header"><strong>Nhắn nhanh</strong><button type="button" data-call-mini-close aria-label="Đóng chat">×</button></div><div class="call-mini-chat-messages" data-call-mini-messages></div><form class="call-mini-chat-form"><input type="text" maxlength="300" placeholder="Nhắn một câu…" aria-label="Tin nhắn trong cuộc gọi" /><button type="submit" aria-label="Gửi tin nhắn">➤</button></form>`;
    elements.stage.appendChild(miniChat);
  }
  const refreshed = callElements(role);
  const incomingAvatar = refreshed.incoming?.querySelector('.call-incoming-avatar');
  if (incomingAvatar && !incomingAvatar.dataset.enhanced) {
    incomingAvatar.dataset.enhanced = 'true';
    incomingAvatar.innerHTML = `<img src="${AVATAR_IMAGE_URL}" alt="" />`;
    useAvatarFallback(incomingAvatar.querySelector('img'));
  }
  const incomingActions = refreshed.incoming?.querySelector('.call-incoming-actions');
  if (incomingActions && !incomingActions.querySelector('[data-call-message]')) {
    const messageButton = document.createElement('button');
    messageButton.type = 'button';
    messageButton.className = 'button button-light call-incoming-secondary';
    messageButton.dataset.callMessage = role;
    messageButton.textContent = 'Nhắn tin';
    incomingActions.appendChild(messageButton);
    messageButton.addEventListener('click', () => focusChatAfterCall(role));
  }
  if (incomingActions && !incomingActions.querySelector('[data-call-remind]')) {
    const remindButton = document.createElement('button');
    remindButton.type = 'button';
    remindButton.className = 'button button-light call-incoming-secondary';
    remindButton.dataset.callRemind = role;
    remindButton.textContent = 'Nhắc tôi sau';
    incomingActions.appendChild(remindButton);
    remindButton.addEventListener('click', () => declineIncomingCall(role, 'busy'));
  }
  if (!refreshed.shortcuts.dataset.bound) {
    refreshed.shortcuts.dataset.bound = 'true';
    refreshed.shortcuts.querySelectorAll('[data-call-tool]').forEach((button) => button.addEventListener('click', () => setCallTool(role, button.dataset.callTool)));
    refreshed.lobby.querySelector('[data-call-lobby-cancel]')?.addEventListener('click', () => closeCallOverlay(role));
    refreshed.lobby.querySelector('[data-call-lobby-video]')?.addEventListener('click', () => joinLiveKitCall(role, true, 'video'));
    refreshed.lobby.querySelector('[data-call-lobby-voice]')?.addEventListener('click', () => joinLiveKitCall(role, true, 'voice'));
    refreshed.lobby.querySelector('[data-call-lobby-camera]')?.addEventListener('click', () => toggleCallCamera(role));
    refreshed.lobby.querySelector('[data-call-lobby-mic]')?.addEventListener('click', () => toggleCallMicrophone(role));
    refreshed.lobby.querySelector('[data-call-lobby-switch]')?.addEventListener('click', () => switchCallCamera(role));
    refreshed.miniChat.querySelector('[data-call-mini-close]')?.addEventListener('click', () => toggleMiniCallChat(role, false));
    refreshed.miniChat.querySelector('form')?.addEventListener('submit', (event) => { event.preventDefault(); sendMiniCallMessage(role); });
    bindCallSurfaceInteractions(role);
  }
  ensureExtraCallButtons(role);
  ensureCallReactionButton(role, '😮');
  return refreshed;
}

function focusChatAfterCall(role) {
  stopIncomingCallAlert();
  closeCallOverlay(role);
  const input = $(role === 'admin' ? '#adminChatInput' : '#chatInput');
  input?.focus();
  input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function ensureCallReactionButton(role, emoji) {
  const elements = callElements(role);
  const tray = elements.stage?.querySelector('.call-reaction-tray');
  if (!tray || tray.querySelector(`[data-call-reaction="${emoji}"]`)) return;
  const button = document.createElement('button');
  button.className = 'call-reaction-button';
  button.type = 'button';
  button.dataset.callReaction = emoji;
  button.textContent = emoji;
  button.setAttribute('aria-label', `Gửi reaction ${emoji}`);
  tray.appendChild(button);
  button.addEventListener('click', () => sendCallReaction(role, emoji));
}

function ensureExtraCallButtons(role) {
  const elements = callElements(role);
  const controls = elements.stage?.querySelector('.call-controls');
  if (!controls || !elements.end) return;
  const create = (id, dataName, title, icon, before = elements.end) => {
    const dataAttribute = dataName.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    let button = controls.querySelector(`[data-${dataAttribute}]`);
    if (!button) {
      button = document.createElement('button');
      button.id = id;
      button.type = 'button';
      button.className = 'button button-light call-control-icon';
      button.setAttribute(`data-${dataAttribute}`, role);
      button.title = title;
      button.setAttribute('aria-label', title);
      button.textContent = title;
      button.innerHTML = `<span aria-hidden="true">${icon}</span>`;
      controls.insertBefore(button, before);
    }
    return button;
  };
  const speaker = create(role === 'admin' ? 'adminCallSpeaker' : 'callSpeaker', 'callSpeaker', 'Bật hoặc tắt loa', '🔊');
  const layout = create(role === 'admin' ? 'adminCallLayout' : 'callLayout', 'callLayout', 'Đổi bố cục video', '▦', speaker);
  const chat = create(role === 'admin' ? 'adminCallMiniChatToggle' : 'callMiniChatToggle', 'callMiniChatToggle', 'Mở chat mini', '💬', layout);
  const react = create(role === 'admin' ? 'adminCallReact' : 'callReact', 'callReact', 'Thả cảm xúc', '💗', chat);
  // Thanh cảm xúc nằm trong hàng nút (cuộn ngang) sẽ bị cắt, nên đưa ra nổi phía trên.
  const tray = controls.querySelector('.call-reaction-tray');
  if (tray) {
    tray.hidden = true;
    elements.stage.appendChild(tray);
  }
  if (!react.dataset.bound) { react.dataset.bound = 'true'; react.addEventListener('click', () => toggleCallReactions(role)); }
  if (!speaker.dataset.bound) { speaker.dataset.bound = 'true'; speaker.addEventListener('click', () => toggleCallSpeaker(role)); }
  if (!layout.dataset.bound) { layout.dataset.bound = 'true'; layout.addEventListener('click', () => toggleCallLayout(role)); }
  if (!chat.dataset.bound) { chat.dataset.bound = 'true'; chat.addEventListener('click', () => toggleMiniCallChat(role)); }
}

function getCallUiState(role) {
  if (!callUiStates.has(role)) callUiStates.set(role, { status: 'idle', startedAt: 0, timer: null, idleTimer: null, controlsHidden: false, speakerOn: true, reactionCooldownUntil: 0, historySent: false, callType: 'video' });
  return callUiStates.get(role);
}

function setCallUiState(role, status) {
  const state = getCallUiState(role);
  state.status = status;
  const elements = callElements(role);
  elements.section?.classList.toggle('is-incoming', status === 'incoming');
  elements.section?.classList.toggle('is-connecting', status === 'connecting');
  elements.section?.classList.toggle('is-connected', status === 'connected');
  elements.section?.classList.toggle('is-ended', status === 'ended' || status === 'declined');
}

function formatCallDuration(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const seconds = Math.floor(totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function stopCallUiTimer(role) {
  const state = getCallUiState(role);
  if (state.timer) window.clearInterval(state.timer);
  state.timer = null;
  state.startedAt = 0;
  const elements = callElements(role);
  if (elements.timer) {
    elements.timer.hidden = true;
    elements.timer.textContent = '00:00';
  }
}

function startCallUiTimer(role) {
  const state = getCallUiState(role);
  if (state.timer) return;
  state.startedAt = Date.now();
  setCallUiState(role, 'connected');
  const elements = callElements(role);
  if (elements.timer) elements.timer.hidden = false;
  const tick = () => {
    const elapsed = Math.floor((Date.now() - state.startedAt) / 1000);
    if (elements.timer) elements.timer.textContent = formatCallDuration(elapsed);
  };
  tick();
  state.timer = window.setInterval(tick, 1000);
}

function showCallControls(role, visible = true) {
  const state = getCallUiState(role);
  const elements = callElements(role);
  state.controlsHidden = !visible;
  elements.section?.classList.toggle('call-ui-idle', !visible);
  if (visible) scheduleCallControlsHide(role);
}

function scheduleCallControlsHide(role) {
  const state = getCallUiState(role);
  if (state.idleTimer) window.clearTimeout(state.idleTimer);
  if (state.status !== 'connected') return;
  state.idleTimer = window.setTimeout(() => showCallControls(role, false), 4000);
}

function bindCallSurfaceInteractions(role) {
  const elements = callElements(role);
  if (!elements.stage || elements.stage.dataset.surfaceBound) return;
  elements.stage.dataset.surfaceBound = 'true';
  elements.stage.addEventListener('click', (event) => {
    if (event.target.closest('.call-controls, .call-shortcuts, .call-tool-sheet, .call-filters, .call-mini-chat, .call-close, .call-incoming, button')) return;
    if (closeCallPanels(role)) {
      showCallControls(role, true);
      return;
    }
    if (getCallUiState(role).status === 'connected') showCallControls(role, getCallUiState(role).controlsHidden);
  });
  // Đang bấm/kéo hàng nút thì tính giờ tự ẩn lại từ đầu, không biến mất ngay dưới ngón tay.
  elements.stage.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.call-controls, .call-shortcuts, .call-reaction-tray')) showCallControls(role, true);
  });
  elements.videos.addEventListener('pointerdown', (event) => {
    const tile = event.target.closest('.call-tile.is-local-preview');
    if (!tile || !elements.videos.classList.contains('has-remote')) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const startLeft = tile.offsetLeft;
    const startTop = tile.offsetTop;
    const stageRect = elements.videos.getBoundingClientRect();
    const tileRect = tile.getBoundingClientRect();
    let moved = false;
    tile.setPointerCapture?.(event.pointerId);
    const move = (moveEvent) => {
      const nextLeft = Math.max(8, Math.min(stageRect.width - tileRect.width - 8, startLeft + moveEvent.clientX - startX));
      const nextTop = Math.max(62, Math.min(stageRect.height - tileRect.height - 90, startTop + moveEvent.clientY - startY));
      if (Math.abs(moveEvent.clientX - startX) > 4 || Math.abs(moveEvent.clientY - startY) > 4) moved = true;
      tile.style.left = `${nextLeft}px`;
      tile.style.top = `${nextTop}px`;
      tile.style.right = 'auto';
      tile.style.bottom = 'auto';
    };
    const end = () => {
      tile.releasePointerCapture?.(event.pointerId);
      tile.removeEventListener('pointermove', move);
      tile.removeEventListener('pointerup', end);
      tile.removeEventListener('pointercancel', end);
      tile.classList.toggle('is-dragging', moved);
    };
    tile.addEventListener('pointermove', move);
    tile.addEventListener('pointerup', end);
    tile.addEventListener('pointercancel', end);
  });
}

function closeCallPanels(role) {
  const elements = callElements(role);
  const reactions = elements.stage?.querySelector('.call-reaction-tray');
  const wasOpen = [elements.filters, elements.miniChat, reactions].some((panel) => panel && !panel.hidden);
  toggleCallFilters(role, false);
  toggleCallReactions(role, false);
  if (elements.miniChat) elements.miniChat.hidden = true;
  return wasOpen;
}

function toggleCallReactions(role, forceOpen = null) {
  const { stage } = callElements(role);
  const tray = stage?.querySelector('.call-reaction-tray');
  if (!tray) return;
  const open = forceOpen === null ? tray.hidden : forceOpen;
  tray.hidden = !open;
  stage.querySelector('[data-call-react]')?.setAttribute('aria-expanded', String(open));
}

function openFilterTray(role, tab) {
  callFilterTrays.get(role)?.openTab(tab);
  toggleCallFilters(role, true);
}

function setCallTool(role, tool) {
  const elements = ensureCallExperience(role);
  elements.shortcuts?.querySelectorAll('[data-call-tool]').forEach((button) => button.classList.toggle('active', button.dataset.callTool === tool));
  if (tool === 'effects') return openFilterTray(role, 'beauty');
  if (tool === 'background' || tool === 'color') return openFilterTray(role, tool === 'color' ? 'look' : 'background');
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  if (!pipeline) return setCallStatus(role, 'Camera chưa sẵn sàng nha.');
  if (tool === 'blur') applyCallEffect(role, 'background', pipeline.engine.background === 'blur' ? 'none' : 'blur');
  else if (tool === 'edit') applyCallEffect(role, 'look', pipeline.engine.look === 'smooth' ? 'none' : 'smooth');
}

async function applyCallEffect(role, type, id) {
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  if (!pipeline) return setCallStatus(role, 'Camera chưa sẵn sàng nha.');
  callFilterTrays.get(role)?.setActive({ [type]: id });
  const { engine } = pipeline;
  try {
    if (type === 'look') engine.setLook(id);
    else {
      const loading = type === 'filter' ? engine.setFilter(id) : engine.setBackground(id);
      if (!engine.ready) setCallStatus(role, 'Đang tải bộ nhận diện khuôn mặt…');
      await loading;
    }
    if (activeFilterPipeline !== pipeline) return;
    if (id !== 'none' && !pipeline.sendsFilters) setCallStatus(role, 'Máy này chưa gửi được filter sang người kia, chỉ mình thấy thôi nha.');
    else if (type === 'filter') refreshCallFilterHint(role);
    else setCallStatus(role, id === 'none' ? 'Đã tắt hiệu ứng.' : 'Đã bật hiệu ứng ✨');
  } catch (error) {
    console.warn('Không tải được filter:', error.message);
    setCallStatus(role, 'Chưa tải được filter, kiểm tra mạng rồi chọn lại nha.');
  }
}

function refreshCallFilterHint(role) {
  // Đang nối máy hoặc đổ chuông thì giữ dòng trạng thái cuộc gọi, không đè bằng gợi ý filter.
  if (callJoinInProgress || (livekitRoom && !livekitRoom.remoteParticipants.size)) return;
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  if (!pipeline?.engine.ready || pipeline.engine.filter === 'none') return;
  const filter = FILTER_BY_ID.get(pipeline.engine.filter);
  if (!pipeline.engine.faceCount) setCallStatus(role, 'Đưa khuôn mặt vào khung hình nha 🙂');
  else setCallStatus(role, filter?.hint || `Đang dùng filter ${filter?.label} ✨`);
}

function updateCallLobbyPermissions(role) {
  const elements = callElements(role);
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  const cameraTrack = pipeline?.sourceStream?.getVideoTracks?.()[0];
  const micTrack = pipeline?.sourceStream?.getAudioTracks?.()[0];
  const cameraLabel = elements.lobby?.querySelector('[data-call-permission="camera"]');
  const micLabel = elements.lobby?.querySelector('[data-call-permission="microphone"]');
  // Gọi thoại không mở camera/micro trước, nên đừng báo là "chưa được cấp quyền".
  const voice = !pipeline && getCallUiState(role).callType === 'voice';
  if (cameraLabel) cameraLabel.textContent = voice ? 'Không dùng camera' : cameraTrack ? (pipeline.cameraOn ? 'Camera đã sẵn sàng' : 'Camera đang tắt') : 'Camera chưa được cấp quyền';
  if (micLabel) micLabel.textContent = voice ? 'Micro bật khi gọi' : micTrack ? (micTrack.enabled ? 'Micro đã sẵn sàng' : 'Micro đang tắt') : 'Micro chưa được cấp quyền';
}

function setCallStatus(role, message) {
  const elements = callElements(role);
  if (elements.status) elements.status.textContent = message;
  if (elements.waitingStatus) elements.waitingStatus.textContent = message;
  // Dòng trạng thái chung bị ẩn ở màn chuẩn bị gọi, nên hiện ngay trong khung (đang tải filter, chưa cấp quyền…).
  const lobbyNote = elements.lobby && !elements.lobby.hidden ? elements.lobby.querySelector('[data-call-lobby-type]') : null;
  if (lobbyNote) lobbyNote.textContent = message;
  updateCallLobbyPermissions(role);
}

function ensureSwitchCameraButton(role) {
  const elements = callElements(role);
  const controls = elements.stage?.querySelector('.call-controls');
  if (!controls || !elements.filterToggle) return null;
  let button = controls.querySelector('[data-switch-call-camera]');
  if (!button) {
    button = document.createElement('button');
    button.className = 'button button-light call-control-icon';
    button.type = 'button';
    button.dataset.switchCallCamera = role;
    button.title = 'Đổi camera trước/sau';
    button.setAttribute('aria-label', 'Đổi camera trước sau');
    button.textContent = 'Đổi camera';
    controls.insertBefore(button, elements.filterToggle);
    button.addEventListener('click', () => switchCallCamera(role));
  }
  return button;
}

function ensureScreenShareButton(role) {
  const elements = callElements(role);
  const controls = elements.stage?.querySelector('.call-controls');
  if (!controls || !elements.end) return null;
  let button = controls.querySelector('[data-call-screen-share]');
  if (!button) {
    button = document.createElement('button');
    button.id = role === 'admin' ? 'adminShareCallScreen' : 'shareCallScreen';
    button.className = 'button button-light call-control-icon';
    button.type = 'button';
    button.dataset.callScreenShare = role;
    button.title = 'Chia sẻ màn hình';
    button.setAttribute('aria-label', 'Chia sẻ màn hình');
    button.textContent = 'Chia sẻ';
    controls.insertBefore(button, elements.end);
    button.addEventListener('click', () => toggleCallScreenShare(role));
  }
  return button;
}

function setCallControls(role, connected) {
  const elements = ensureCallExperience(role);
  if (!elements.stage) return;
  const switchCamera = ensureSwitchCameraButton(role);
  const screenShare = ensureScreenShareButton(role);
  elements.stage.hidden = !connected;
  elements.waiting.hidden = connected && activeFilterPipeline?.role === role;
  // Gọi thoại thì bỏ các nút chỉ dành cho video.
  elements.section.classList.toggle('is-voice', activeCallType === 'voice');
  if (elements.shortcuts) elements.shortcuts.hidden = activeCallType === 'voice';
  elements.incoming.hidden = true;
  elements.start.disabled = connected;
  elements.join.disabled = connected;
  elements.camera.disabled = !connected || activeCallType === 'voice';
  elements.microphone.disabled = !connected;
  elements.filterToggle.disabled = !connected || activeCallType === 'voice';
  if (switchCamera) switchCamera.disabled = !connected || activeCallType === 'voice';
  if (screenShare) {
    const canShare = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
    screenShare.hidden = !canShare; // iPhone không chia sẻ màn hình được: ẩn cho gọn hàng nút
    screenShare.disabled = !connected || activeCallType === 'voice' || !canShare;
  }
  if (!connected && screenShare) {
    screenShare.classList.remove('is-active');
    screenShare.setAttribute('aria-pressed', 'false');
  }
  elements.filterToggle.setAttribute('aria-expanded', connected && !elements.filters.hidden ? 'true' : 'false');
  if (connected && activeCallType === 'video') toggleCallFilters(role, false);
  elements.end.disabled = !connected;
}

// Ở màn chuẩn bị gọi, hàng nút hiệu ứng nằm trong khung chuẩn bị để không bị khung đó che mất.
function placeCallShortcuts(role, inLobby) {
  const { shortcuts, lobby, stage } = callElements(role);
  if (!shortcuts || !lobby || !stage) return;
  if (inLobby) lobby.querySelector('.call-lobby-buttons').before(shortcuts);
  else stage.insertBefore(shortcuts, stage.querySelector('.call-controls'));
  shortcuts.hidden = false;
}

function openCallOverlay(role) {
  const elements = ensureCallExperience(role);
  if (!elements.section) return;
  // Có cuộc gọi (đến hoặc đi) thì dừng nhạc, karaoke đang phát.
  document.querySelectorAll('audio[data-music]').forEach((music) => { if (!music.paused) music.pause(); });
  placeCallShortcuts(role, false);
  setCallUiState(role, 'connecting');
  stopCallUiTimer(role);
  clearCallWatchers(role);
  const uiState = getCallUiState(role);
  Object.assign(uiState, { historySent: false, callType: 'video', isCaller: false, remoteJoined: false, callId: null, outcome: null });
  if (uiState.idleTimer) window.clearTimeout(uiState.idleTimer);
  uiState.controlsHidden = false;
  elements.section.hidden = false;
  // Gỡ trạng thái của màn trước: còn "is-lobby" thì CSS ẩn hết nút điều khiển (kể cả "Kết thúc") suốt cuộc gọi.
  elements.section.classList.remove('call-ui-idle', 'is-lobby', 'is-ringing', 'is-reconnecting', 'is-voice');
  elements.lobby.hidden = true;
  elements.incoming.hidden = true;
  elements.stage.hidden = true;
  elements.waiting.hidden = false;
  elements.waitingStatus.textContent = 'Đang gọi…';
  closeCallPanels(role); // filter, cảm xúc, chat nhỏ còn mở từ cuộc gọi trước
  elements.videos.innerHTML = '';
}

async function openCallLobby(role, callType = 'video') {
  const elements = ensureCallExperience(role);
  openCallOverlay(role);
  elements.lobby.hidden = false;
  elements.incoming.hidden = true;
  elements.waiting.hidden = true;
  elements.stage.hidden = callType !== 'video';
  elements.section.classList.add('is-lobby');
  placeCallShortcuts(role, true);
  elements.shortcuts.hidden = callType !== 'video';
  elements.lobby.querySelector('[data-call-lobby-type]').textContent = callType === 'voice' ? 'Chuẩn bị cuộc gọi thoại' : 'Chuẩn bị cuộc gọi video';
  elements.lobby.querySelector('[data-call-lobby-video]').hidden = callType === 'voice';
  elements.lobby.querySelector('.call-lobby-actions').hidden = callType === 'voice';
  setCallUiState(role, 'connecting');
  getCallUiState(role).callType = callType;
  setCallStatus(role, callType === 'voice' ? 'Sẵn sàng gọi thoại.' : 'Đang xin quyền camera và microphone…');
  if (callType !== 'video') return;
  try {
    const pipeline = await ensureFaceFilterPipeline(role);
    if (activeFilterPipeline !== pipeline || elements.section.hidden || elements.lobby.hidden) {
      // Đã bấm "Hủy" trong lúc camera đang mở: tắt camera luôn.
      if (activeFilterPipeline === pipeline && !livekitRoom) stopFaceFilterPipeline();
      return;
    }
    attachLocalPreview(role);
    updateCallLobbyPermissions(role);
    setCallStatus(role, 'Camera sẵn sàng. Chọn hiệu ứng rồi gọi nha.');
  } catch (error) {
    if (error.name === 'AbortError') return;
    setCallStatus(role, 'Chưa mở được camera. Hãy cấp quyền camera và microphone rồi thử lại nha.');
    console.warn('Không mở được camera preview:', error.message);
  }
}

function closeCallOverlay(role) {
  const elements = ensureCallExperience(role);
  if (!elements.section) return;
  if (!livekitRoom) stopFaceFilterPipeline();
  clearCallWatchers(role);
  placeCallShortcuts(role, false);
  const uiState = getCallUiState(role);
  if (uiState.idleTimer) window.clearTimeout(uiState.idleTimer);
  stopCallUiTimer(role);
  setCallUiState(role, 'idle');
  elements.section.hidden = true;
  elements.section.classList.remove('is-lobby');
  elements.lobby.hidden = true;
  elements.section.classList.remove('is-ringing');
  elements.incoming.hidden = true;
  elements.stage.hidden = true;
  elements.waiting.hidden = true;
  toggleCallFilters(role, false);
  elements.videos.innerHTML = '';
  pendingIncomingCall = null;
  stopIncomingCallAlert();
}

function playIncomingCallTone() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!incomingAudioContext) incomingAudioContext = new AudioContextClass();
    const context = incomingAudioContext;
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001, now);
    gain.gain.exponentialRampToValueAtTime(.12, now + .03);
    gain.gain.exponentialRampToValueAtTime(.0001, now + .38);
    gain.connect(context.destination);
    const oscillator = context.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, now);
    oscillator.frequency.setValueAtTime(660, now + .19);
    oscillator.connect(gain);
    oscillator.start(now);
    oscillator.stop(now + .4);
  } catch (error) { console.warn('Không phát được chuông cuộc gọi:', error.message); }
}

function stopIncomingCallAlert() {
  if (incomingAlertTimer) window.clearInterval(incomingAlertTimer);
  incomingAlertTimer = null;
  incomingAlertRole = null;
  if (navigator.vibrate) navigator.vibrate(0);
  if (incomingAudioContext) {
    incomingAudioContext.close().catch(() => {});
    incomingAudioContext = null;
  }
}

function startIncomingCallAlert(role) {
  stopIncomingCallAlert();
  incomingAlertRole = role;
  const vibrate = () => { if (navigator.vibrate) navigator.vibrate([450, 180, 450, 180, 800]); };
  vibrate();
  playIncomingCallTone();
  incomingAlertTimer = window.setInterval(() => { vibrate(); playIncomingCallTone(); }, 2200);
}

function showIncomingCall(role, callType = 'video', callId = null) {
  const elements = ensureCallExperience(role);
  if (!elements.section || !elements.incoming || activeCallRole === role) return;
  cameraStudio.close();
  openCallOverlay(role);
  pendingIncomingCall = { role, callType, callId, shownAt: Date.now() };
  getCallUiState(role).callType = callType;
  const caller = role === 'admin' ? 'Vy' : 'Anh';
  const callLabel = callType === 'voice' ? 'gọi thoại' : 'gọi video';
  elements.incomingTitle.textContent = `${caller} đang ${callLabel} cho ${role === 'admin' ? 'anh' : 'Vy'}`;
  elements.incomingDescription.textContent = callType === 'voice'
    ? 'Bấm nhận để mở cuộc gọi thoại riêng của hai đứa.'
    : 'Bấm nhận để mở camera và micro, rồi mình gặp nhau nha.';
  elements.accept.textContent = callType === 'voice' ? 'Nhận cuộc gọi' : 'Nhận video';
  elements.incoming.hidden = false;
  elements.waiting.hidden = true;
  elements.section.classList.add('is-ringing');
  setCallUiState(role, 'incoming');
  startIncomingCallAlert(role);
  setCallStatus(role, `${caller} đang chờ em nhận máy 💗`);
}

function toggleCallFilters(role, forceOpen = null) {
  const elements = callElements(role);
  if (!elements.filters) return;
  const open = forceOpen === null ? elements.filters.hidden : forceOpen;
  elements.filters.hidden = !open;
  elements.filters.style.display = open ? 'block' : 'none';
  elements.filters.classList.toggle('is-open', open);
  // Trong lúc chọn filter thì ẩn khung "Gọi video" và nút điều khiển để nhìn rõ mặt.
  elements.section?.classList.toggle('is-filter-open', open);
  elements.filterToggle?.setAttribute('aria-expanded', String(open));
  if (!open) elements.shortcuts?.querySelectorAll('[data-call-tool]').forEach((button) => button.classList.remove('active'));
}

// Một lần chỉ mở một camera: nếu đang mở dở thì dùng lại, không mở thêm.
function ensureFaceFilterPipeline(role) {
  if (activeFilterPipeline?.role === role) return Promise.resolve(activeFilterPipeline);
  if (pipelineStart?.role === role) return pipelineStart.promise;
  if (activeFilterPipeline) stopFaceFilterPipeline();
  const promise = startFaceFilterPipeline(role).finally(() => {
    if (pipelineStart?.promise === promise) pipelineStart = null;
  });
  pipelineStart = { role, promise };
  return promise;
}

function releaseFilterPipeline(pipeline) {
  pipeline.engine?.stop();
  pipeline.sourceStream?.getTracks().forEach((track) => track.stop());
  pipeline.canvasStream?.getTracks().forEach((track) => track.stop());
  releaseSourceVideo(pipeline.sourceVideo);
  pipeline.canvas?.remove();
}

async function startFaceFilterPipeline(role) {
  const generation = pipelineGeneration;
  liveKitSDK ||= await (liveKitSDKPromise ||= import('livekit-client'));
  const { LocalAudioTrack, LocalVideoTrack } = liveKitSDK;
  const sourceStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true });
  const mediaPrefs = getCallMediaPrefs(role);
  sourceStream.getVideoTracks().forEach((track) => { track.enabled = mediaPrefs.camera; });
  sourceStream.getAudioTracks().forEach((track) => { track.enabled = mediaPrefs.microphone; });
  // cameraOn là ý muốn của người dùng; track.enabled có thể bị LiveKit đổi khi app vào nền.
  const pipeline = { role, sourceStream, facingMode: 'user', cameraOn: mediaPrefs.camera };
  try {
    pipeline.sourceVideo = createSourceVideo(new MediaStream(sourceStream.getVideoTracks()));
    await playVideo(pipeline.sourceVideo);
    pipeline.canvas = document.createElement('canvas');
    pipeline.canvas.className = 'call-video call-canvas camera-source-video';
    document.body.appendChild(pipeline.canvas);
    pipeline.engine = createFilterEngine({
      video: pipeline.sourceVideo,
      canvas: pipeline.canvas,
      maxSide: 960,
      onFaceCount: () => refreshCallFilterHint(role)
    });
    pipeline.engine.renderNow();
    pipeline.engine.start();
    // Kiểm tra máy có phát được video từ canvas không; nếu không thì gửi camera gốc.
    pipeline.canvasStream = await captureCanvasStream(pipeline.canvas);
    if (generation !== pipelineGeneration) throw new DOMException('Đã đóng camera.', 'AbortError');
  } catch (error) {
    releaseFilterPipeline(pipeline);
    throw error;
  }
  const rawTrack = sourceStream.getVideoTracks()[0];
  const outputTrack = pipeline.canvasStream?.getVideoTracks()[0] || rawTrack;
  outputTrack.enabled = rawTrack.enabled;
  pipeline.sendsFilters = Boolean(pipeline.canvasStream);
  pipeline.outputTrack = outputTrack;
  pipeline.localVideoTrack = new LocalVideoTrack(outputTrack);
  pipeline.localAudioTrack = new LocalAudioTrack(sourceStream.getAudioTracks()[0]);
  activeFilterPipeline = pipeline;
  callFilterTrays.get(role)?.setActive({ filter: 'none', look: 'none', background: 'none' });
  return pipeline;
}

function stopFaceFilterPipeline() {
  pipelineGeneration += 1;
  pipelineStart = null;
  const pipeline = activeFilterPipeline;
  if (!pipeline) return;
  activeFilterPipeline = null;
  releaseFilterPipeline(pipeline);
}

// Khung xem trước của mình chính là canvas có filter (camera trước thì soi như gương).
function attachLocalPreview(role) {
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  if (!pipeline) return;
  const tile = ensureCallTile(role, role === 'admin' ? 'anh' : 'vy', role === 'admin' ? 'Anh' : 'Vy');
  tile.classList.add('is-local-preview');
  tile.classList.toggle('is-selfie-preview', pipeline.facingMode === 'user');
  tile.querySelectorAll('video, canvas').forEach((node) => node.remove());
  pipeline.canvas.classList.remove('camera-source-video');
  tile.prepend(pipeline.canvas);
  updateRemoteLayout(role);
}

function updateRemoteLayout(role) {
  const { videos } = callElements(role);
  videos?.classList.toggle('has-remote', [...videos.querySelectorAll('.call-tile')].some((item) => !item.classList.contains('is-local-preview')));
}

function ensureCallTile(role, identity, name) {
  const elements = callElements(role);
  let tile = [...elements.videos.querySelectorAll('.call-tile')].find((item) => item.dataset.identity === identity);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'call-tile';
    tile.dataset.identity = identity;
    tile.innerHTML = `<span class="call-participant-name">${escapeHtml(name || identity)}</span>`;
    elements.videos.appendChild(tile);
  }
  return tile;
}

function attachCallTrack(role, track, participant) {
  const tile = ensureCallTile(role, participant.identity, participant.name || participant.identity);
  const isLocal = participant.identity === (role === 'admin' ? 'anh' : 'vy');
  tile.classList.toggle('is-local-preview', isLocal);
  tile.classList.toggle('is-selfie-preview', isLocal && (activeFilterPipeline?.facingMode || 'user') === 'user');
  callElements(role).videos.classList.toggle('has-remote', [...callElements(role).videos.querySelectorAll('.call-tile')].some((item) => !item.classList.contains('is-local-preview')));
  if (track.kind === liveKitSDK?.Track.Kind.Video) {
    tile.querySelectorAll('video').forEach((element) => element.remove());
    const video = track.attach();
    video.className = 'call-video';
    video.autoplay = true;
    video.playsInline = true;
    video.muted = isLocal;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    tile.prepend(video);
    const startPlayback = () => { video.play().catch(() => {}); };
    video.addEventListener('loadedmetadata', startPlayback, { once: true });
    startPlayback();
  } else if (track.kind === liveKitSDK?.Track.Kind.Audio) {
    tile.querySelectorAll('audio').forEach((element) => element.remove());
    const audio = track.attach();
    audio.autoplay = true;
    audio.muted = getCallUiState(role).speakerOn === false;
    audio.dataset.callAudio = 'true';
    audio.setAttribute('aria-label', `Âm thanh của ${participant.name || participant.identity}`);
    tile.appendChild(audio);
  }
}

function removeCallTrack(track) {
  track.detach().forEach((element) => element.remove());
}

function friendlyCallError(error) {
  const message = String(error?.message || '');
  if (/permission|denied|notallowed|NotAllowedError/i.test(message)) return 'Bạn hãy cho phép camera và microphone trong cài đặt trình duyệt rồi thử lại nha.';
  if (/token|401|unauthor/i.test(message)) return 'Phiên gọi đã hết hạn, hãy tải lại trang rồi gọi lại nha.';
  if (/livekit|serverUrl|participantToken/i.test(message)) return 'Phòng gọi hiện chưa sẵn sàng, bạn thử lại sau một chút nha.';
  if (/network|fetch|failed to fetch/i.test(message)) return 'Mạng đang không ổn định, kiểm tra kết nối rồi thử lại nha.';
  return message && message.length < 140 ? message : 'Chưa mở được cuộc gọi. Bạn thử lại nha.';
}

function partnerName(role) {
  return role === 'admin' ? 'Vy' : 'anh';
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function updateCallStatus(role) {
  if (!livekitRoom || activeCallRole !== role) return;
  const uiState = getCallUiState(role);
  const remoteCount = livekitRoom.remoteParticipants.size;
  window.clearTimeout(uiState.leaveTimer);
  if (remoteCount) {
    uiState.remoteJoined = true;
    window.clearTimeout(uiState.ringTimer);
    window.clearInterval(uiState.stateTimer);
    startCallUiTimer(role);
    showCallControls(role, true);
    setCallStatus(role, 'Đã kết nối với người thương 💗');
    return;
  }
  setCallUiState(role, 'connecting');
  if (uiState.remoteJoined) {
    // Người kia rời phòng: chờ một chút phòng khi chỉ là mạng chập chờn rồi tự kết thúc.
    setCallStatus(role, `${capitalize(partnerName(role))} vừa rời cuộc gọi…`);
    uiState.leaveTimer = window.setTimeout(() => {
      if (livekitRoom && activeCallRole === role && !livekitRoom.remoteParticipants.size) leaveLiveKitCall();
    }, CALL_REMOTE_LEAVE_GRACE_MS);
    return;
  }
  setCallStatus(role, uiState.isCaller ? `Đang đổ chuông bên ${partnerName(role)}…` : 'Đang chờ người kia tham gia phòng…');
}

function clearCallWatchers(role) {
  const uiState = getCallUiState(role);
  window.clearTimeout(uiState.ringTimer);
  window.clearInterval(uiState.stateTimer);
  window.clearTimeout(uiState.leaveTimer);
}

async function reportCallOutcome(role, outcome) {
  try {
    await fetch('/api/call/end', {
      method: 'POST',
      headers: sessionHeaders(role, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ outcome, callId: getCallUiState(role).callId || pendingIncomingCall?.callId || null }),
      keepalive: true
    });
    loadChatMessages(role, true).catch(() => {});
  } catch (error) {
    console.warn('Không báo được kết thúc cuộc gọi:', error.message);
  }
}

async function endCallWith(role, outcome, message) {
  getCallUiState(role).outcome = outcome;
  await leaveLiveKitCall();
  if (message) showToast(message);
}

// Người gọi: hết chuông mà chưa bắt máy, hoặc bên kia bấm từ chối thì tự tắt.
function watchOutgoingCall(role, room) {
  const uiState = getCallUiState(role);
  const stillRinging = () => livekitRoom === room && !uiState.remoteJoined;
  uiState.ringTimer = window.setTimeout(() => {
    if (stillRinging()) endCallWith(role, 'missed', `${capitalize(partnerName(role))} chưa bắt máy, lát gọi lại nha.`);
  }, CALL_RING_TIMEOUT_MS);
  uiState.stateTimer = window.setInterval(async () => {
    if (!stillRinging()) return;
    try {
      const response = await fetch('/api/call/state', { headers: sessionHeaders(role), cache: 'no-store' });
      const data = await response.json();
      if (stillRinging() && data.call?.id === uiState.callId && data.call.status === 'declined') {
        endCallWith(role, 'declined', `${capitalize(partnerName(role))} đang bận, chút nữa gọi lại nha.`);
      }
    } catch { /* thử lại ở lần sau */ }
  }, 2500);
}

async function joinLiveKitCall(role = 'vy', announce = false, callType = 'video') {
  const elements = callElements(role);
  if (!elements.status || callJoinInProgress) return;
  callJoinInProgress = true;
  try {
    if (livekitRoom) await leaveLiveKitCall();
    await connectLiveKitCall(role, announce, callType);
  } finally {
    callJoinInProgress = false;
  }
}

async function connectLiveKitCall(role, announce, callType) {
  const elements = callElements(role);
  // Giữ lại filter đã chọn ở màn chuẩn bị gọi.
  const preview = callType === 'video' && activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  if (!preview) stopFaceFilterPipeline();
  activeCallType = callType;
  openCallOverlay(role);
  const uiState = getCallUiState(role);
  uiState.callType = callType;
  uiState.isCaller = announce;
  callElements(role).lobby.hidden = true;
  setCallUiState(role, 'connecting');
  elements.start.disabled = true;
  elements.join.disabled = true;
  setCallStatus(role, callType === 'voice' ? 'Đang gọi thoại cho người thương…' : 'Đang gọi video cho người thương…');
  try {
    const headers = { 'Content-Type': 'application/json' };
    const token = sessionToken(role);
    if (!token) throw new Error('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại trước khi gọi.');
    headers.Authorization = `Bearer ${token}`;
    const tokenResponse = await fetch('/api/livekit/token', {
      method: 'POST',
      headers,
      body: JSON.stringify({ role, announce, callType })
    });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (tokenResponse.status === 401) {
      stopFaceFilterPipeline();
      if (role === 'admin') handleAdminSessionExpired();
      else { localStorage.removeItem(VY_TOKEN_KEY); setAuthenticated(false); }
      return;
    }
    if (!tokenResponse.ok) throw new Error(tokenData.error || 'Chưa mở được phòng video.');
    uiState.callId = tokenData.callId || null;
    // Người gọi nếu lúc đó mình cũng đang được gọi thì coi như đang nhận máy.
    if (tokenData.answered) uiState.isCaller = false;
    if (announce && tokenData.notified === 0) showToast(`Máy của ${partnerName(role)} chưa bật thông báo, chỉ thấy cuộc gọi khi đang mở app.`);

    liveKitSDK ||= await (liveKitSDKPromise ||= import('livekit-client'));
    const { Room, RoomEvent, Track, VideoPresets } = liveKitSDK;

    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: { resolution: VideoPresets.h720.resolution }
    });
    livekitRoom = room;
    activeCallRole = role;
    elements.videos.innerHTML = '';
    room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => attachCallTrack(role, track, participant));
    room.on(RoomEvent.TrackUnsubscribed, (track) => removeCallTrack(track));
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      const tile = [...elements.videos.querySelectorAll('.call-tile')].find((item) => item.dataset.identity === participant.identity);
      if (tile) tile.remove();
      updateRemoteLayout(role);
      updateCallStatus(role);
    });
    room.on(RoomEvent.ParticipantConnected, () => updateCallStatus(role));
    room.on(RoomEvent.Reconnecting, () => {
      elements.section.classList.add('is-reconnecting');
      showCallControls(role, true);
      setCallStatus(role, 'Mạng đang chập chờn, đang kết nối lại…');
    });
    room.on(RoomEvent.Reconnected, () => {
      elements.section.classList.remove('is-reconnecting');
      setCallStatus(role, livekitRoom?.remoteParticipants.size ? 'Đã kết nối lại với người thương 💗' : 'Đã kết nối lại, đang chờ người kia…');
      updateCallStatus(role);
    });
    room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
      if (participant?.identity !== (role === 'admin' ? 'anh' : 'vy')) return;
      if (quality === 'poor' || quality === 'lost') setCallStatus(role, 'Mạng yếu, hình ảnh có thể bị trễ một chút nha.');
    });
    room.on(RoomEvent.DataReceived, (payload) => {
      try {
        const message = JSON.parse(new TextDecoder().decode(payload));
        if (message.type === 'call-reaction' && message.emoji) showCallReaction(role, message.emoji);
      } catch { /* ignore non-app call data */ }
    });
    room.on(RoomEvent.Disconnected, () => {
      if (livekitRoom !== room) return;
      recordCallEnd(role).catch(() => {});
      clearCallWatchers(role);
      stopFaceFilterPipeline();
      livekitRoom = null;
      activeCallRole = null;
      stopCallUiTimer(role);
      setCallUiState(role, 'ended');
      setCallControls(role, false);
      setCallStatus(role, 'Cuộc gọi đã kết thúc.');
    });

    await room.connect(tokenData.serverUrl, tokenData.participantToken);
    // Mở quyền điều khiển ngay sau khi vào phòng; model face filter có thể tải nền khá lâu.
    setCallControls(role, true);
    if (callType === 'video') {
      const pipeline = await ensureFaceFilterPipeline(role);
      // Hiện preview ngay khi camera sẵn sàng, để màn hình "Đang gọi…" có hình nền giống giao diện gọi hiện đại.
      elements.videos.innerHTML = '';
      attachLocalPreview(role);
      await room.localParticipant.publishTrack(pipeline.localAudioTrack, { source: Track.Source.Microphone });
      await room.localParticipant.publishTrack(pipeline.localVideoTrack, { source: Track.Source.Camera });
    } else {
      await room.localParticipant.setMicrophoneEnabled(true);
    }
    room.remoteParticipants.forEach((participant) => {
      participant.trackPublications.forEach((publication) => {
        if (publication.track) attachCallTrack(role, publication.track, participant);
      });
    });
    setCallControls(role, true);
    updateCallStatus(role);
    if (uiState.isCaller) watchOutgoingCall(role, room);
  } catch (error) {
    if (uiState.isCaller) reportCallOutcome(role, 'cancelled');
    clearCallWatchers(role);
    stopFaceFilterPipeline();
    if (livekitRoom) {
      const room = livekitRoom;
      livekitRoom = null;
      activeCallRole = null;
      await room.disconnect().catch(() => {});
    }
    setCallControls(role, false);
    setCallStatus(role, friendlyCallError(error));
  }
}

// Chỉ người gọi ghi lịch sử cuộc gọi đã nghe máy; các trường hợp nhỡ/bận máy chủ tự ghi.
async function recordCallEnd(role) {
  const uiState = getCallUiState(role);
  if (uiState.historySent) return;
  uiState.historySent = true;
  if (uiState.remoteJoined) {
    if (uiState.isCaller) await sendCallHistoryMessage(role, 'ended');
  } else if (uiState.isCaller) {
    await reportCallOutcome(role, uiState.outcome || 'cancelled');
  }
}

async function leaveLiveKitCall() {
  const role = activeCallRole;
  const room = livekitRoom;
  livekitRoom = null;
  activeCallRole = null;
  if (role) {
    clearCallWatchers(role);
    recordCallEnd(role).catch(() => {});
  }
  stopFaceFilterPipeline();
  if (room) await room.disconnect().catch(() => {});
  if (role) {
    setCallUiState(role, 'ended');
    const elements = callElements(role);
    elements.videos.innerHTML = '';
    setCallControls(role, false);
    setCallStatus(role, 'Đã rời cuộc gọi.');
    closeCallOverlay(role);
  }
}

async function toggleCallCamera(role) {
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  const sourceTrack = pipeline?.sourceStream?.getVideoTracks?.()[0];
  if (sourceTrack) {
    pipeline.cameraOn = !pipeline.cameraOn;
    sourceTrack.enabled = pipeline.cameraOn;
    if (pipeline.outputTrack) pipeline.outputTrack.enabled = pipeline.cameraOn;
    saveCallMediaPref(role, 'camera', pipeline.cameraOn);
    callElements(role).camera.textContent = pipeline.cameraOn ? 'Tắt camera' : 'Bật camera';
    updateCallLobbyPermissions(role);
    return;
  }
  if (!livekitRoom || activeCallRole !== role) return;
  const enabled = !livekitRoom.localParticipant.isCameraEnabled;
  await livekitRoom.localParticipant.setCameraEnabled(enabled);
  saveCallMediaPref(role, 'camera', enabled);
  callElements(role).camera.textContent = enabled ? 'Tắt camera' : 'Bật camera';
}

async function toggleCallMicrophone(role) {
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  const sourceTrack = pipeline?.sourceStream?.getAudioTracks?.()[0];
  if (sourceTrack) {
    sourceTrack.enabled = !sourceTrack.enabled;
    saveCallMediaPref(role, 'microphone', sourceTrack.enabled);
    callElements(role).microphone.textContent = sourceTrack.enabled ? 'Tắt mic' : 'Bật mic';
    updateCallLobbyPermissions(role);
    return;
  }
  if (!livekitRoom || activeCallRole !== role) return;
  const enabled = !livekitRoom.localParticipant.isMicrophoneEnabled;
  await livekitRoom.localParticipant.setMicrophoneEnabled(enabled);
  saveCallMediaPref(role, 'microphone', enabled);
  callElements(role).microphone.textContent = enabled ? 'Tắt mic' : 'Bật mic';
}

async function switchCallCamera(role) {
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  const track = pipeline?.sourceStream?.getVideoTracks?.()[0];
  if (!track) { setCallStatus(role, 'Cuộc gọi này chưa bật camera để đổi nha.'); return; }
  if (pipeline.switchingCamera) return;
  const current = pipeline.facingMode || track.getSettings().facingMode || 'user';
  const next = current === 'environment' ? 'user' : 'environment';
  pipeline.switchingCamera = true;
  setCallStatus(role, 'Đang chuyển camera…');
  try {
    const replacement = await openOtherCamera(track, next);
    const nextTrack = replacement.getVideoTracks()[0];
    if (!nextTrack || nextTrack.readyState !== 'live') {
      replacement.getTracks().forEach((item) => item.stop());
      throw new Error('Thiết bị không trả đúng camera được yêu cầu.');
    }
    if (activeFilterPipeline !== pipeline) {
      nextTrack.stop();
      return;
    }
    nextTrack.enabled = pipeline.cameraOn;
    pipeline.sourceStream = new MediaStream([nextTrack, ...pipeline.sourceStream.getAudioTracks()]);
    pipeline.sourceVideo.srcObject = new MediaStream([nextTrack]);
    await playVideo(pipeline.sourceVideo).catch(() => {});
    // Đang gửi canvas thì chỉ cần đổi nguồn vẽ; đang gửi camera gốc thì đổi luôn track.
    if (!pipeline.sendsFilters) {
      pipeline.outputTrack = nextTrack;
      if (pipeline.localVideoTrack.sender) {
        await pipeline.localVideoTrack.replaceTrack(nextTrack);
        nextTrack.enabled = pipeline.cameraOn; // replaceTrack tự bật lại track mới
      } else {
        // Chưa phát lên phòng (đang ở màn chuẩn bị gọi): phải gói lại track mới, track cũ sắp dừng.
        pipeline.localVideoTrack = new liveKitSDK.LocalVideoTrack(nextTrack);
      }
    }
    track.stop();
    pipeline.facingMode = next;
    attachLocalPreview(role);
    setCallStatus(role, next === 'user' ? 'Đã chuyển sang camera trước.' : 'Đã chuyển sang camera sau.');
  } catch (error) {
    setCallStatus(role, 'Không chuyển được camera, camera hiện tại vẫn đang hoạt động.');
    console.warn('Không đổi được camera:', error.message);
  } finally {
    pipeline.switchingCamera = false;
  }
}

// Xử lý khi chuyển app/tab trong lúc có camera:
// - Điện thoại: LiveKit tự tắt track camera sau vài giây ở nền và không bật lại track do app tạo,
//   nên khi quay lại phải tự bật, nếu không người kia thấy đen đến hết cuộc gọi.
// - requestAnimationFrame dừng khi bị ẩn nên canvas đứng hình: tạm gửi thẳng camera, quay lại gửi canvas.
function syncOutgoingVideoWithVisibility() {
  const pipeline = activeFilterPipeline;
  const camera = pipeline?.sourceStream?.getVideoTracks()[0];
  if (!camera) return;
  const filtered = pipeline.canvasStream?.getVideoTracks()[0];
  if (!document.hidden) {
    camera.enabled = pipeline.cameraOn;
    if (filtered) filtered.enabled = pipeline.cameraOn;
  }
  // Camera đang tắt thì giữ nguyên: replaceTrack sẽ tự bật lại track mới.
  if (!livekitRoom || !pipeline.sendsFilters || !filtered || !pipeline.cameraOn || !pipeline.localVideoTrack.sender) return;
  const next = document.hidden ? camera : filtered;
  if (next === (pipeline.sentTrack || filtered)) return;
  pipeline.sentTrack = next;
  pipeline.localVideoTrack.replaceTrack(next)
    .then(() => { next.enabled = pipeline.cameraOn; })
    .catch((error) => console.warn('Không đổi được video gửi đi:', error.message));
}

async function toggleCallScreenShare(role) {
  if (!livekitRoom || activeCallRole !== role || activeCallType === 'voice') return;
  const elements = callElements(role);
  const publication = livekitRoom.localParticipant.getTrackPublication(liveKitSDK?.Track.Source.ScreenShare);
  const sharing = Boolean(publication?.track && !publication.isMuted);
  try {
    await livekitRoom.localParticipant.setScreenShareEnabled(!sharing);
    const button = elements.share;
    if (button) {
      button.classList.toggle('is-active', !sharing);
      button.setAttribute('aria-pressed', String(!sharing));
    }
    setCallStatus(role, !sharing ? 'Đã bật chia sẻ màn hình.' : 'Đã tắt chia sẻ màn hình.');
  } catch (error) {
    setCallStatus(role, 'Thiết bị chưa cho phép chia sẻ màn hình.');
    console.warn('Không chia sẻ được màn hình:', error.message);
  }
}

function toggleCallLayout(role) {
  const elements = callElements(role);
  const split = elements.videos.classList.toggle('is-split-layout');
  if (elements.layout) {
    elements.layout.classList.toggle('is-active', split);
    elements.layout.setAttribute('aria-pressed', String(split));
  }
  setCallStatus(role, split ? 'Đã bật bố cục chia đôi.' : 'Đã chuyển về video người kia toàn màn hình.');
}

function toggleCallSpeaker(role) {
  const state = getCallUiState(role);
  state.speakerOn = state.speakerOn !== false ? false : true;
  const elements = callElements(role);
  elements.stage?.querySelectorAll('audio').forEach((audio) => { audio.muted = !state.speakerOn; });
  if (elements.speaker) {
    elements.speaker.classList.toggle('is-active', state.speakerOn);
    elements.speaker.querySelector('span')?.replaceChildren(document.createTextNode(state.speakerOn ? '🔊' : '🔇'));
    elements.speaker.setAttribute('aria-pressed', String(state.speakerOn));
  }
  setCallStatus(role, state.speakerOn ? 'Đã bật loa.' : 'Đã tắt loa.');
}

async function loadMiniCallMessages(role) {
  const elements = callElements(role);
  const container = elements.miniChat?.querySelector('[data-call-mini-messages]');
  if (!container) return;
  try {
    const response = await fetch(`/api/chat/messages?role=${role}`, { headers: sessionHeaders(role) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Chưa tải được tin nhắn.');
    const messages = (data.messages || []).slice(-5);
    container.innerHTML = messages.length ? messages.map((message) => `<p class="${message.sender_role === role ? 'is-mine' : ''}">${escapeHtml(parseChatMessage(message.content).text || '📎')}</p>`).join('') : '<p class="is-empty">Chưa có tin nhắn gần đây.</p>';
    container.scrollTop = container.scrollHeight;
  } catch (error) {
    container.innerHTML = `<p class="is-empty">${escapeHtml(error.message)}</p>`;
  }
}

async function sendMiniCallMessage(role) {
  const elements = callElements(role);
  const input = elements.miniChat?.querySelector('input');
  const content = input?.value.trim();
  if (!content) return;
  try {
    const response = await fetch('/api/chat/messages', {
      method: 'POST',
      headers: sessionHeaders(role, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ senderRole: role, content, imageDataUrl: '' })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Chưa gửi được tin nhắn.');
    input.value = '';
    await loadMiniCallMessages(role);
  } catch (error) {
    setCallStatus(role, error.message);
  }
}

async function toggleMiniCallChat(role, forceOpen = null) {
  const elements = callElements(role);
  if (!elements.miniChat) return;
  const open = forceOpen === null ? elements.miniChat.hidden : forceOpen;
  elements.miniChat.hidden = !open;
  elements.stage.classList.toggle('is-chat-open', open);
  if (open) await loadMiniCallMessages(role);
}

// Gửi ảnh chụp (máy ảnh filter hoặc chụp trong cuộc gọi) vào khung chat của hai đứa.
async function sendPhotoMessage(role, imageDataUrl) {
  const response = await fetch('/api/chat/messages', {
    method: 'POST',
    headers: sessionHeaders(role, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ senderRole: role, content: '', imageDataUrl })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Chưa gửi được ảnh.');
  loadChatMessages(role, true).catch(() => {});
  return data;
}

async function sendCallHistoryMessage(role, status = 'ended') {
  const uiState = getCallUiState(role);
  const duration = uiState.startedAt ? Math.floor((Date.now() - uiState.startedAt) / 1000) : 0;
  const content = `${CHAT_CALL_PREFIX}${JSON.stringify({ callType: uiState.callType || activeCallType, duration, status })}`;
  try {
    await fetch('/api/chat/messages', {
      method: 'POST',
      headers: sessionHeaders(role, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ senderRole: role, content, imageDataUrl: '' }),
      keepalive: true
    });
    loadChatMessages(role, true).catch(() => {});
  } catch (error) {
    console.warn('Không lưu được lịch sử cuộc gọi:', error.message);
  }
}

function showCallReaction(role, emoji) {
  const stage = callElements(role).stage;
  if (!stage) return;
  const item = document.createElement('span');
  item.className = 'call-reaction-float';
  item.textContent = emoji;
  stage.appendChild(item);
  window.setTimeout(() => item.remove(), 1900);
}

async function sendCallReaction(role, emoji) {
  if (!livekitRoom || activeCallRole !== role) return;
  const state = getCallUiState(role);
  if (Date.now() < state.reactionCooldownUntil) return;
  state.reactionCooldownUntil = Date.now() + 700;
  showCallReaction(role, emoji);
  try { await livekitRoom.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ type: 'call-reaction', emoji })), { reliable: true }); } catch (error) { console.warn('Không gửi được reaction cuộc gọi:', error.message); }
}

// Ảnh chụp cuộc gọi: hình người kia toàn khung, mình ở góc (giống ảnh kỷ niệm của hai đứa).
function captureCallSnapshot(role) {
  const { videos } = callElements(role);
  const remote = videos?.querySelector('.call-tile:not(.is-local-preview) video');
  const pipeline = activeFilterPipeline?.role === role ? activeFilterPipeline : null;
  const local = pipeline?.canvas;
  const main = remote?.videoWidth ? remote : local;
  const mainWidth = main?.videoWidth || main?.width || 0;
  const mainHeight = main?.videoHeight || main?.height || 0;
  if (!mainWidth) { setCallStatus(role, 'Chưa có hình ảnh để chụp nha.'); return; }
  const scale = Math.min(1, 1280 / Math.max(mainWidth, mainHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(mainWidth * scale);
  canvas.height = Math.round(mainHeight * scale);
  const context = canvas.getContext('2d');
  const draw = (source, x, y, width, height, mirror) => {
    context.save();
    if (mirror) { context.translate(x + width, y); context.scale(-1, 1); context.drawImage(source, 0, 0, width, height); }
    else context.drawImage(source, x, y, width, height);
    context.restore();
  };
  draw(main, 0, 0, canvas.width, canvas.height, main === local && pipeline.facingMode === 'user');
  if (main !== local && local?.width) {
    const width = Math.round(canvas.width * 0.3);
    const height = Math.round((width * local.height) / local.width);
    const margin = Math.round(canvas.width * 0.03);
    draw(local, canvas.width - width - margin, margin, width, height, pipeline.facingMode === 'user');
    context.strokeStyle = '#fff';
    context.lineWidth = Math.max(3, canvas.width * 0.006);
    context.strokeRect(canvas.width - width - margin, margin, width, height);
  }
  photoReview.open(canvas.toDataURL('image/jpeg', 0.9), role);
}

function handleIncomingCallHint() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('call') !== '1') return;
  const role = params.get('admin') === '1' ? 'admin' : 'vy';
  if (state.authenticatedRole !== role) return;
  const action = params.get('callAction');
  window.history.replaceState({}, document.title, window.location.pathname);
  showIncomingCall(role, params.get('kind') === 'voice' ? 'voice' : 'video');
  if (action === 'accept') window.setTimeout(() => acceptIncomingCall(role), 250);
  if (action === 'decline') window.setTimeout(() => declineIncomingCall(role), 250);
}

// Đồng bộ màn "cuộc gọi đến" với máy chủ: hiện khi đang đổ chuông (kể cả khi thông báo không tới),
// tự tắt khi người gọi đã cúp hoặc hết giờ.
function handleRemoteCallState(role, call, requestedAt) {
  if (state.authenticatedRole !== role || activeCallRole === role || callJoinInProgress) return;
  if (call?.status === 'ringing' && call.callerRole !== role) {
    // Bỏ qua câu trả lời của lần hỏi gửi trước khi mình bấm từ chối.
    if (dismissedCallIds.has(call.id) || requestedAt < callDeclinedAt) return;
    if (pendingIncomingCall?.role === role) { pendingIncomingCall.callId = call.id; return; }
    showIncomingCall(role, call.callType, call.id);
    return;
  }
  if (pendingIncomingCall?.role === role && pendingIncomingCall.shownAt < requestedAt) {
    closeCallOverlay(role);
    // 'answered' nghĩa là đã nghe máy ở thiết bị khác, không phải cuộc gọi nhỡ.
    if (call?.status !== 'answered') showToast(`Bạn vừa lỡ cuộc gọi của ${partnerName(role)} 💗`);
  }
}

function dismissIncomingCall(role) {
  const callId = pendingIncomingCall?.role === role ? pendingIncomingCall.callId : null;
  if (callId) dismissedCallIds.add(callId);
  stopIncomingCallAlert();
}

function acceptIncomingCall(role) {
  const callType = pendingIncomingCall?.role === role ? pendingIncomingCall.callType : 'video';
  dismissIncomingCall(role);
  pendingIncomingCall = null;
  joinLiveKitCall(role, false, callType);
}

function declineIncomingCall(role, outcome = 'declined') {
  callDeclinedAt = Date.now();
  dismissIncomingCall(role);
  getCallUiState(role).callId = pendingIncomingCall?.callId || null;
  reportCallOutcome(role, outcome);
  setCallUiState(role, 'declined');
  setCallStatus(role, 'Đã từ chối cuộc gọi.');
  closeCallOverlay(role);
}

function handleIncomingNotificationTarget() {
  const params = new URLSearchParams(window.location.search);
  const attendanceSlot = params.get('attendance');
  if (ATTENDANCE_SLOT_IDS.includes(attendanceSlot)) {
    if (!state.authenticatedRole) return false;
    window.history.replaceState({}, document.title, window.location.pathname);
    attendance.openFromNotification(attendanceSlot);
    return true;
  }
  const section = params.get('section');
  if (!section) return false;
  if (section === 'vocab') {
    if (!state.authenticatedRole) return false;
    const wordId = params.get('word') || '';
    window.history.replaceState({}, document.title, window.location.pathname);
    musicApp?.close();
    if (state.authenticatedRole === 'admin' && $('#adminScreen').hidden) showAdminScreen();
    vocabApp.open(wordId);
    return true;
  }
  musicApp?.close(); // thông báo trỏ tới một mục trên trang lịch: đừng để trình nghe nhạc che mất
  if (section === 'location') {
    const role = state.authenticatedRole;
    if (!role) return false;
    window.history.replaceState({}, document.title, window.location.pathname);
    if (role === 'admin' && $('#adminScreen').hidden) showAdminScreen();
    window.setTimeout(() => coupleWidgets[role].location.focus(), 80);
    return true;
  }
  const selectorBySection = {
    calendar: '#calendarSection',
    food: '#foodSection',
    'vy-chat': '#vyChatSection',
    'admin-chat': '#adminChatSection',
    'food-requests': '#foodRequestList',
    'admin-calendar': '#adminScheduleSection'
  };
  const target = $(selectorBySection[section]);
  const adminTarget = section === 'admin-chat' || section === 'food-requests' || section === 'admin-calendar';
  const screen = adminTarget ? $('#adminScreen') : $('#appShell');
  if (!target || screen?.hidden) return false;
  window.setTimeout(() => {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.classList.add('notification-target');
    window.setTimeout(() => target.classList.remove('notification-target'), 1900);
  }, 80);
  window.history.replaceState({}, document.title, window.location.pathname);
  return true;
}

function handleNotificationNavigation(url) {
  const targetUrl = new URL(url || '/', window.location.origin);
  if (targetUrl.origin !== window.location.origin) return;
  window.history.replaceState({}, document.title, `${targetUrl.pathname}${targetUrl.search}`);
  if (targetUrl.searchParams.get('admin') === '1' && state.authenticatedRole === 'admin' && $('#adminScreen').hidden) {
    showAdminScreen();
  }
  handleIncomingCallHint();
  handleIncomingNotificationTarget();
}

function bindNotificationNavigation() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'notification-navigation') handleNotificationNavigation(event.data.url);
    if (event.data?.type === 'incoming-call') {
      const role = event.data.role === 'admin' ? 'admin' : 'vy';
      if (role !== state.authenticatedRole) return;
      if (role === 'admin' && $('#adminScreen').hidden) showAdminScreen();
      showIncomingCall(role, event.data.callType === 'voice' ? 'voice' : 'video');
    }
  });
}

async function restoreAuthenticatedSession() {
  const adminToken = sessionToken('admin');
  if (adminToken) {
    try {
      const response = await fetch('/api/session', { headers: sessionHeaders('admin'), cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.role === 'admin') {
        state.authenticatedRole = 'admin';
        showAdminScreen();
        handleIncomingCallHint();
        handleIncomingNotificationTarget();
        return;
      }
    } catch { /* Keep the login screen visible while the server is unavailable. */ }
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    state.authenticatedRole = null;
  }
  const vyToken = sessionToken('vy');
  if (!vyToken) return;
  try {
    const response = await fetch('/api/session', { headers: sessionHeaders('vy'), cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 || (response.ok && data.role !== 'vy')) {
      localStorage.removeItem(VY_TOKEN_KEY);
      setAuthenticated(false);
      return;
    }
    if (!response.ok) throw new Error('Máy chủ chưa phản hồi.');
    state.authenticatedRole = 'vy';
    setAuthenticated(true);
    await loadSharedSchedule();
    handleIncomingCallHint();
    handleIncomingNotificationTarget();
  } catch {
    // Chỉ khôi phục chế độ xem cục bộ sau khi tài khoản đã đăng nhập thành công trước đó.
    state.authenticatedRole = 'vy';
    setAuthenticated(true);
    if (showCachedScheduleOffline()) {
      handleIncomingCallHint();
      handleIncomingNotificationTarget();
    } else {
      setAuthenticated(false);
      $('#loginError').textContent = 'Chưa có lịch lưu trên thiết bị này. Hãy kết nối mạng và đăng nhập để tải lịch trước.';
    }
  }
}

function showAdminScreen() {
  if (state.authenticatedRole !== 'admin') return;
  closeKaraokeLyrics();
  musicApp?.close();
  $('#loginScreen').hidden = true;
  $('#appShell').classList.remove('is-unlocked');
  $('#appShell').hidden = true;
  $('#adminScreen').hidden = false;
  updateAdminNotificationUi();
  renderAdminCalendar();
  attendance.start('admin');
  startChatPolling('admin');
  startCoupleWidgets('admin');
  loadFoodRequests();
  loadAdminSchedule();
  loadMood('admin');
}

function leaveAdminScreen() {
  closeKaraokeLyrics();
  musicApp?.close();
  closeLiveFeatures();
  startCoupleWidgets(null);
  attendance.stop();
  stopChatPolling();
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  state.authenticatedRole = null;
  photoWall.forget();
  $('#adminScreen').hidden = true;
  $('#appShell').hidden = false;
  $('#loginScreen').hidden = false;
  $('#adminLoginPanel').hidden = true;
  $('#loginForm').hidden = false;
}

async function handleAdminLogin(event) {
  event.preventDefault();
  const error = $('#adminLoginError');
  try {
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: $('#adminUsername').value.trim(), password: $('#adminPassword').value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Đăng nhập chưa thành công.');
    if (data.role !== 'admin' || typeof data.token !== 'string') throw new Error('Máy chủ không trả về phiên quản trị hợp lệ.');
    localStorage.setItem(ADMIN_TOKEN_KEY, data.token);
    state.authenticatedRole = 'admin';
    error.textContent = '';
    showAdminScreen();
    handleIncomingNotificationTarget();
  } catch (loginError) {
    error.textContent = loginError.message;
  }
}

async function enableAdminNotifications() {
  const token = localStorage.getItem(ADMIN_TOKEN_KEY);
  if (!token) return;
  try {
    await subscribeToWebPush('admin', token);
    localStorage.setItem(ADMIN_PUSH_ENABLED_KEY, 'true');
    $('#enableAdminNotifications').textContent = 'Đã bật thông báo nhận request';
    showToast('Từ giờ anh sẽ nhận thông báo khi Vy chọn món 💌');
  } catch (error) {
    showToast(error.message || 'Chưa bật được thông báo nhận request.');
  }
}

async function updateAdminNotificationUi() {
  const button = $('#enableAdminNotifications');
  if (!button) return;
  let enabled = localStorage.getItem(ADMIN_PUSH_ENABLED_KEY) === 'true';
  if (!enabled && 'serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      enabled = Boolean(subscription);
      if (enabled) localStorage.setItem(ADMIN_PUSH_ENABLED_KEY, 'true');
    } catch {
      // Hiển thị nút bật lại nếu trình duyệt không đọc được đăng ký cũ.
    }
  }
  button.textContent = enabled ? 'Đã bật thông báo nhận request' : 'Bật thông báo nhận request';
}

async function loadFoodRequests() {
  const token = localStorage.getItem(ADMIN_TOKEN_KEY);
  if (!token) return;
  const list = $('#foodRequestList');
  list.innerHTML = '<p class="empty-request">Đang tải các món Vy muốn ăn...</p>';
  try {
    const response = await fetch('/api/food-requests', { headers: sessionHeaders('admin') });
    const data = await response.json();
    if (response.status === 401) {
      handleAdminSessionExpired();
      return;
    }
    if (!response.ok) throw new Error(data.error || 'Chưa tải được request.');
    const displayRequests = data.requests.map((request) => ({
      ...request,
      category: escapeHtml(request.category),
      item: escapeHtml(request.item),
      note: escapeHtml(request.note),
      response: escapeHtml(request.response)
    }));
    list.innerHTML = displayRequests.length ? displayRequests.map((request) => `
      <article class="food-request-item ${request.status}">
        <div><span class="request-category">${request.category}</span><h3>${request.item}</h3>${request.note ? `<p>Ghi chú: ${request.note}</p>` : ''}<small>${new Date(request.created_at).toLocaleString('vi-VN')}</small></div>
        <select class="request-status" data-request-id="${request.id}" aria-label="Trạng thái request">
          <option value="pending" ${request.status === 'pending' ? 'selected' : ''}>Đang chờ mua</option>
          <option value="bought" ${request.status === 'bought' ? 'selected' : ''}>Anh mua rồi</option>
          <option value="done" ${request.status === 'done' ? 'selected' : ''}>Đã gửi Vy</option>
        </select>
      </article>
    `).join('') : '<p class="empty-request">Chưa có món nào, chờ Vy chọn món thật ngon nha 💗</p>';
    $$('.request-status').forEach((select) => select.addEventListener('change', () => updateFoodRequest(select.dataset.requestId, select.value)));
    data.requests.forEach((request) => {
      const select = document.querySelector(`.request-status[data-request-id="${request.id}"]`);
      if (!select) return;
      const panel = document.createElement('div');
      panel.className = 'response-panel';
      panel.innerHTML = `
        ${request.response ? `<p class="response-sent">Đã phản hồi: ${escapeHtml(request.response)}</p>` : ''}
        <div class="quick-responses">
          <button type="button" class="quick-response" data-response-key="now">Mua bây giờ</button>
          <button type="button" class="quick-response" data-response-key="later">Mua sau</button>
          <button type="button" class="quick-response" data-response-key="evening">Tối đi làm về mua</button>
        </div>
        <textarea class="response-note" id="response-note-${request.id}" rows="2" placeholder="Anh ghi chú thêm cho Vy ở đây..."></textarea>
        <button type="button" class="button button-primary response-send" data-request-id="${request.id}">Gửi phản hồi cho Vy 💌</button>
      `;
      select.parentElement.appendChild(panel);
      panel.querySelectorAll('.quick-response').forEach((button) => button.addEventListener('click', () => {
        const quick = QUICK_RESPONSES[button.dataset.responseKey];
        sendFoodResponse(request.id, quick.text, quick.status);
      }));
      panel.querySelector('.response-send').addEventListener('click', () => {
        const note = panel.querySelector('.response-note').value.trim();
        sendFoodResponse(request.id, note, 'pending');
      });
    });
  } catch (error) {
    list.innerHTML = `<p class="empty-request">${error.message}</p>`;
  }
}

async function loadSharedSchedule() {
  const status = $('#scheduleSyncStatus');
  const retry = $('#retryScheduleLoad');
  let serverFallback = null;
  if (status) status.textContent = 'Đang tải lịch từ máy chủ…';
  if (retry) retry.hidden = true;
  try {
    const response = await fetch('/api/schedule', { headers: sessionHeaders('vy'), cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      localStorage.removeItem(VY_TOKEN_KEY);
      setAuthenticated(false);
      throw new Error('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.');
    }
    if (data.fallback === true && data.schedule && typeof data.schedule === 'object') serverFallback = data;
    if (!response.ok) throw new Error(data.error || 'Chưa tải được lịch dùng chung.');
    state.schedule = { ...(data.schedule || {}) };
    state.scheduleLoaded = true;
    cacheSchedule(state.schedule);
    renderOverview();
    renderCalendar();
    if (status) status.textContent = data.hasStoredEntries ? '' : data.storageMode === 'memory'
      ? 'Chưa có lịch lưu bền vững; lịch mới sẽ mất khi máy chủ khởi động lại.'
      : 'Đang hiển thị lịch mẫu; lịch này chưa được lưu trong cơ sở dữ liệu.';
  } catch (error) {
    if (serverFallback) {
      state.schedule = { ...serverFallback.schedule };
      state.scheduleLoaded = false;
      renderOverview();
      renderCalendar();
      if (status) status.textContent = `Không tải được lịch mới nhất: ${error.message} Đang hiển thị lịch dự phòng đến hết 25/10/2026; hãy thử tải lại để kiểm tra máy chủ.`;
      if (retry) retry.hidden = false;
    } else if (!showCachedScheduleOffline()) {
      state.schedule = {};
      state.scheduleLoaded = false;
      renderOverview();
      renderCalendar();
      if (status) status.textContent = `Không tải được lịch: ${error.message}`;
      if (retry) retry.hidden = false;
    }
  }
}

function renderAdminCalendar() {
  const grid = $('#adminCalendarGrid');
  if (!grid) return;
  const year = state.adminVisibleMonth.getFullYear();
  const month = state.adminVisibleMonth.getMonth();
  $('#adminMonthLabel').textContent = new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(state.adminVisibleMonth);
  grid.innerHTML = '';
  const firstDay = new Date(year, month, 1);
  const offset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayKey = localDateKey(todayAtMidnight());
  const schedule = state.adminSchedule || {};
  for (let index = 0; index < offset; index += 1) {
    const cell = document.createElement('div');
    cell.className = 'day-cell empty';
    grid.appendChild(cell);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(year, month, day);
    const key = localDateKey(date);
    const code = getScheduleCode(schedule, key);
    const info = codeInfo(code);
    const cell = document.createElement('div');
    cell.className = `day-cell${key === todayKey ? ' is-today' : ''}`;
    cell.setAttribute('aria-label', `${displayDate(date)}: ${info.title}`);
    cell.innerHTML = `${key === todayKey ? '<span class="today-label">Hôm nay</span>' : ''}<span class="day-number">${day}</span>${code ? `<span class="shift-chip ${info.className}">${escapeHtml(code)}</span>` : '<span class="day-unassigned">Chưa cập nhật</span>'}`;
    grid.appendChild(cell);
  }
  const totalCells = offset + daysInMonth;
  const trailing = (7 - (totalCells % 7)) % 7;
  for (let index = 0; index < trailing; index += 1) {
    const cell = document.createElement('div');
    cell.className = 'day-cell empty';
    grid.appendChild(cell);
  }
}

async function loadAdminSchedule() {
  const token = localStorage.getItem(ADMIN_TOKEN_KEY);
  if (!token) return;
  const status = $('#adminScheduleStatus');
  if (status) status.textContent = 'Đang tải lịch của Vy...';
  try {
    const response = await fetch('/api/schedule?role=admin', { headers: sessionHeaders('admin'), cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      handleAdminSessionExpired();
      return;
    }
    if (!response.ok) throw new Error(data.error || 'Chưa tải được lịch của Vy.');
    state.adminSchedule = { ...(data.schedule || {}) };
    renderAdminCalendar();
    if (status) status.textContent = data.updatedAt ? `Cập nhật lần cuối ${new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(data.updatedAt))}` : 'Chưa có lịch được lưu trên máy chủ.';
  } catch (error) {
    state.adminSchedule = {};
    renderAdminCalendar();
    if (status) status.textContent = error.message;
  }
}

async function updateFoodRequest(id, status) {
  await fetch(`/api/food-requests/${id}`, {
    method: 'PATCH',
    headers: sessionHeaders('admin', { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status })
  });
  loadFoodRequests();
}

async function sendFoodResponse(id, responseText, status = 'pending') {
  if (!responseText) {
    showToast('Anh hãy ghi lời nhắn cho Vy trước nha 💕');
    return;
  }
  try {
    const response = await fetch(`/api/food-requests/${id}/respond`, {
      method: 'POST',
      headers: sessionHeaders('admin', { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ response: responseText, status })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Chưa gửi được phản hồi cho Vy.');
    showToast('Vy sẽ nhận được phản hồi của anh ngay 💌');
    loadFoodRequests();
  } catch (error) {
    showToast(error.message);
  }
}

// Link ảnh (ví dụ ảnh Facebook) trong avatar-config.js hết hạn sau một thời gian: khi đó dùng ảnh icon của app.
function useAvatarFallback(image) {
  image?.addEventListener('error', () => { image.src = '/app-icon.jpg?v=2'; }, { once: true });
}

function applyAvatarImage() {
  const imageUrl = AVATAR_IMAGE_URL.trim();
  if (!/^https:\/\//i.test(imageUrl)) return;

  $$('.avatar-image').forEach((image) => {
    const fallback = image.previousElementSibling;
    image.addEventListener('load', () => {
      image.hidden = false;
      if (fallback) fallback.hidden = true;
    }, { once: true });
    useAvatarFallback(image);
    image.src = imageUrl;
  });
}

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDate(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function getReminderDateKeys(schedule, futureDays = 365) {
  const keys = new Set(Object.keys(schedule || {}));
  const date = todayAtMidnight();
  for (let index = 0; index < futureDays; index += 1) {
    const key = localDateKey(date);
    if (getScheduleCode(schedule, key)) keys.add(key);
    date.setDate(date.getDate() + 1);
  }
  return [...keys].sort();
}

function displayDate(date, options = { day: 'numeric', month: 'long' }) {
  return new Intl.DateTimeFormat('vi-VN', options).format(date);
}

function codeInfo(code) {
  if (code === 'D') return { title: 'Ca ngày · 12 tiếng', subtitle: '07:30 — 20:00', className: 'day', note: '☀️ Chúc nàng một ca ngày thật suôn sẻ nha!' };
  if (code === 'N') return { title: 'Ca đêm · 12 tiếng', subtitle: '19:30 — 07:30 hôm sau', className: 'night', note: '🌙 Ca đêm cố lên, tan ca nhớ về nghỉ ngơi nhé!' };
  if (code === 'HC') return { title: 'Ca hành chính · 9 tiếng', subtitle: '07:30 — 16:30', className: 'work', note: '☀️ Chúc nàng một ngày làm việc vui vẻ, tan ca bình an nha!' };
  if (code === '18') return { title: 'Được nghỉ', subtitle: 'Một ngày để nạp lại năng lượng', className: 'off', note: '🧸 Hôm nay nàng được nghỉ rồi, ngủ thật ngon nha!' };
  if (code === '9') return { title: 'Được nghỉ', subtitle: 'Một ngày để nạp lại năng lượng', className: 'off', note: '🌷 Nghỉ ngơi vui vẻ nhé, Vy xứng đáng được yêu chiều!' };
  if (code === 'eAD') return { title: 'Lịch điều chỉnh', subtitle: 'Kiểm tra lại với điều dưỡng trưởng', className: 'adjusted', note: '💌 Nhớ kiểm tra lại lịch chi tiết nha!' };
  return { title: 'Chưa cập nhật', subtitle: 'Chưa có dữ liệu cho ngày này', className: 'unassigned', note: '💌 Lịch ngày này chưa được cập nhật.' };
}

function shiftWindow(date, code) {
  const start = new Date(date);
  const end = new Date(date);
  if (code === 'D') {
    start.setHours(7, 30, 0, 0);
    end.setHours(20, 0, 0, 0);
  } else if (code === 'N') {
    start.setHours(19, 30, 0, 0);
    end.setDate(end.getDate() + 1);
    end.setHours(7, 30, 0, 0);
  } else if (code === 'HC') {
    start.setHours(7, 30, 0, 0);
    end.setHours(16, 30, 0, 0);
  } else {
    return null;
  }
  return { start, end };
}

function getActiveShift(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = localDateKey(today);
  const todayCode = getScheduleCode(state.schedule, todayKey);
  const todayWindow = shiftWindow(today, todayCode);
  if (todayWindow && now >= todayWindow.start && now < todayWindow.end) {
    return { code: todayCode, date: today, ...todayWindow };
  }

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayCode = getScheduleCode(state.schedule, localDateKey(yesterday));
  const nightWindow = shiftWindow(yesterday, yesterdayCode);
  if (nightWindow && now >= nightWindow.start && now < nightWindow.end) {
    return { code: yesterdayCode, date: yesterday, ...nightWindow };
  }

  // Nếu người dùng nhập ca N theo ngày đang xem, vẫn nhận diện phần cuối ca
  // trước 07:30 để lời nhắc không bị trễ khi mở app sau nửa đêm.
  if (todayCode === 'N' && now.getHours() < 8) {
    const currentNight = shiftWindow(yesterday, 'N');
    return { code: todayCode, date: yesterday, ...currentNight };
  }
  return null;
}

function formatRemaining(milliseconds) {
  const totalMinutes = Math.max(0, Math.ceil(milliseconds / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} phút`;
  if (minutes === 0) return `${hours} tiếng`;
  return `${hours} tiếng ${minutes} phút`;
}

function renderLiveCountdown() {
  const countdown = $('#liveCountdown');
  const activeShift = getActiveShift(new Date());
  if (!activeShift) {
    countdown.hidden = true;
    return;
  }
  const remaining = activeShift.end.getTime() - Date.now();
  if (remaining <= 0) {
    countdown.hidden = true;
    return;
  }
  const destination = activeShift.code === 'N' ? 'về với anh iu' : 'tan ca về với anh iu';
  countdown.textContent = `Cố lên Vy, còn ${formatRemaining(remaining)} nữa là ${destination} rồi 💗`;
  countdown.hidden = false;
}

function todayAtMidnight() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function renderOverview() {
  const today = todayAtMidnight();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const todayCode = getScheduleCode(state.schedule, localDateKey(today)) || '';
  const tomorrowCode = getScheduleCode(state.schedule, localDateKey(tomorrow)) || '';
  renderShiftCard('today', today, todayCode);
  renderShiftCard('tomorrow', tomorrow, tomorrowCode);

  const hour = new Date().getHours();
  const greeting = hour < 11 ? 'Chào buổi sáng, Vy yêu 🌤️' : hour < 18 ? 'Chào buổi chiều, Vy yêu 🌼' : 'Chào buổi tối, Vy yêu 🌙';
  $('#welcomeTitle').textContent = greeting;
  $('#currentGreeting').textContent = 'Phan Thị Thảo Vy · số 6';
  $('#heroMessage').textContent = !todayCode ? 'Lịch hôm nay chưa được cập nhật; mình kiểm tra lại sau nhé.' : ['D', 'N', 'HC'].includes(todayCode) ? 'Nàng nhớ giữ sức, làm việc vui vẻ và tan ca bình an để về với anh iu nhé.' : 'Hôm nay nàng có thể thong thả một chút, nhớ chăm sóc bản thân và nhớ anh iu nha.';
}

function renderShiftCard(prefix, date, code) {
  const info = codeInfo(code);
  $(`#${prefix}DateLabel`).textContent = displayDate(date, { day: 'numeric', month: 'short' });
  $(`#${prefix}Code`).textContent = code || '—';
  $(`#${prefix}Title`).textContent = info.title;
  $(`#${prefix}Subtitle`).textContent = info.subtitle;
  $(`#${prefix}Note`).textContent = info.note;
  $(`#${prefix}Card`).classList.toggle('off-card', info.className === 'off');
}

function renderCalendar() {
  const year = state.visibleMonth.getFullYear();
  const month = state.visibleMonth.getMonth();
  $('#monthLabel').textContent = new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(state.visibleMonth);
  const grid = $('#calendarGrid');
  grid.innerHTML = '';
  const firstDay = new Date(year, month, 1);
  const offset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayKey = localDateKey(todayAtMidnight());
  const selectedKey = state.selectedDate;

  for (let index = 0; index < offset; index += 1) {
    const cell = document.createElement('div');
    cell.className = 'day-cell empty';
    grid.appendChild(cell);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(year, month, day);
    const key = localDateKey(date);
    const code = getScheduleCode(state.schedule, key);
    const info = codeInfo(code);
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = `day-cell${key === todayKey ? ' is-today' : ''}${key === selectedKey ? ' is-selected' : ''}`;
    cell.setAttribute('aria-label', `${displayDate(date)}: ${info.title}`);
    cell.innerHTML = `${key === todayKey ? '<span class="today-label">Hôm nay</span>' : ''}<span class="day-number">${day}</span>${code ? `<span class="shift-chip ${info.className}">${code}</span>` : '<span class="day-unassigned">Chưa cập nhật</span>'}`;
    cell.addEventListener('click', () => openDayModal(key));
    grid.appendChild(cell);
  }
  const totalCells = offset + daysInMonth;
  const trailing = (7 - (totalCells % 7)) % 7;
  for (let index = 0; index < trailing; index += 1) {
    const cell = document.createElement('div');
    cell.className = 'day-cell empty';
    grid.appendChild(cell);
  }
}

function changeVisibleMonth(amount) {
  state.visibleMonth = new Date(state.visibleMonth.getFullYear(), state.visibleMonth.getMonth() + amount, 1);
  renderCalendar();
}

function bindCalendarSwipe() {
  const calendarCard = $('#calendarCard');
  if (!calendarCard) return;
  let startX = 0;
  let startY = 0;

  calendarCard.addEventListener('touchstart', (event) => {
    const touch = event.changedTouches[0];
    startX = touch.clientX;
    startY = touch.clientY;
  }, { passive: true });

  calendarCard.addEventListener('touchend', (event) => {
    const touch = event.changedTouches[0];
    const deltaX = touch.clientX - startX;
    const deltaY = touch.clientY - startY;
    if (Math.abs(deltaX) < 55 || Math.abs(deltaX) < Math.abs(deltaY) * 1.2) return;
    state.suppressCalendarClick = true;
    changeVisibleMonth(deltaX < 0 ? 1 : -1);
    window.setTimeout(() => { state.suppressCalendarClick = false; }, 350);
  }, { passive: true });
}

function openDayModal(key) {
  if (state.suppressCalendarClick) return;
  state.selectedDate = key;
  state.selectedCode = getScheduleCode(state.schedule, key) || null;
  $('#modalDate').textContent = displayDate(parseDate(key), { weekday: 'long', day: 'numeric', month: 'long' });
  $('#modalTitle').textContent = `Lịch ngày ${parseDate(key).getDate()}${state.selectedCode ? '' : ' · Chưa cập nhật'}`;
  $('#modalSubtitle').textContent = state.selectedCode ? 'Chọn ca của Vy cho ngày này' : 'Ngày chưa có dữ liệu. Chỉ chọn ca khi lịch đã được xác nhận.';
  $('#saveShift').disabled = !state.selectedCode;
  $$('#shiftPicker button').forEach((button) => button.classList.toggle('active', button.dataset.code === state.selectedCode));
  $('#dayModal').hidden = false;
  renderCalendar();
}

function closeDayModal() {
  $('#dayModal').hidden = true;
  state.selectedDate = null;
  state.selectedCode = null;
  renderCalendar();
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

function setAuthenticated(authenticated) {
  const appShell = $('#appShell');
  const loginScreen = $('#loginScreen');
  appShell.classList.toggle('is-unlocked', authenticated);
  loginScreen.hidden = authenticated;
  if (!authenticated && state.authenticatedRole === 'vy') state.authenticatedRole = null;
  if (authenticated) {
    startChatPolling('vy');
    attendance.start('vy');
    startCoupleWidgets('vy');
  } else {
    closeKaraokeLyrics();
    musicApp?.close();
    stopChatPolling();
    attendance.stop();
    startCoupleWidgets(null);
  }
}

async function handleLogin(event) {
  event.preventDefault();
  const username = $('#username').value.trim();
  const password = $('#password').value;
  const error = $('#loginError');
  try {
    const response = await fetch('/api/user/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
      cache: 'no-store'
    });
    const session = await response.json().catch(() => ({}));
    if (!response.ok || typeof session.token !== 'string' || session.role !== 'vy') throw new Error(session.error || 'Tài khoản hoặc mật khẩu chưa đúng.');
    localStorage.setItem(VY_TOKEN_KEY, session.token);
    state.authenticatedRole = 'vy';
    error.textContent = '';
    setAuthenticated(true);
    renderOverview();
    renderCalendar();
    await loadSharedSchedule();
    handleIncomingNotificationTarget();
    showToast('Đăng nhập thành công, chào Vy yêu 💗');
  } catch (loginError) {
    localStorage.removeItem(VY_TOKEN_KEY);
    error.textContent = loginError.message || 'Không thể kết nối máy chủ đăng nhập.';
    $('#password').select();
  }
}

function handleLogout() {
  closeKaraokeLyrics();
  musicApp?.close();
  closeLiveFeatures();
  localStorage.removeItem(VY_TOKEN_KEY);
  localStorage.removeItem(VY_SCHEDULE_CACHE_KEY);
  clearOfflineAudio().catch((error) => console.warn('Không xóa được nhạc offline khi đăng xuất:', error));
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  state.authenticatedRole = null;
  setAuthenticated(false);
  photoWall.forget();
  $('#loginForm').reset();
  $('#loginError').textContent = '';
  showToast('Đã đăng xuất khỏi lịch của Vy.');
}

function isIosDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isHomeScreenApp() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function showIosInstallGuidance() {
  $('#reminderTitle').textContent = 'Cài app lên màn hình chính trước';
  $('#reminderDescription').textContent = 'Trong Safari: Chia sẻ → Thêm vào màn hình chính → mở app từ biểu tượng Lịch của Vy.';
  showToast('Vy hãy thêm app vào Màn hình chính rồi mở lại để bật thông báo nha 📱');
}

function reminderDescription(code) {
  if (code === 'D') return 'đi làm ca D · 07:30–20:00';
  if (code === 'N') return 'đi làm ca N · 19:30–07:30 hôm sau';
  if (code === 'HC') return 'đi làm ca hành chính · 07:30–16:30';
  if (code === '18' || code === '9') return 'được nghỉ';
  if (code === 'eAD') return 'lịch điều chỉnh · eAD';
  return 'chưa có lịch';
}

function icsEscape(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
}

function icsLocalDate(date, hour) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(hour).padStart(2, '0');
  return `${year}${month}${day}T${hours}0000`;
}

function createCalendarEvent(uid, start, title, description) {
  const end = new Date(start.getTime() + 30 * 60000);
  return [
    'BEGIN:VEVENT',
    `UID:${uid}@lich-cua-vy`,
    `DTSTAMP:${icsLocalDate(new Date(), 0)}`,
    `DTSTART:${icsLocalDate(start, start.getHours())}`,
    `DTEND:${icsLocalDate(end, end.getHours())}`,
    `SUMMARY:${icsEscape(title)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Nhắc lịch của Vy',
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT'
  ].join('\r\n');
}

function exportCalendarFile() {
  const events = [];
  getReminderDateKeys(state.schedule).forEach((key) => {
    const date = parseDate(key);
    const code = getScheduleCode(state.schedule, key);
    const description = reminderDescription(code);
    const todayStart = new Date(date);
    todayStart.setHours(6, 0, 0, 0);
    events.push(createCalendarEvent(`${key}-morning`, todayStart, 'Chào buổi sáng, Vy yêu', `Hôm nay ${description}. Chúc Vy một ngày thật vui vẻ và nhớ anh iu thật nhiều nhé 💗`));

    const noonStart = new Date(date);
    noonStart.setHours(12, 0, 0, 0);
    events.push(createCalendarEvent(`${key}-noon`, noonStart, 'Chúc em yêu buổi trưa vui vẻ', 'Giữa ngày rồi đó. Nhớ uống nước, ăn uống đầy đủ và giữ sức nha 💕'));

    const tomorrow = new Date(date);
    tomorrow.setDate(tomorrow.getDate() - 1);
    const tomorrowCode = getScheduleCode(state.schedule, localDateKey(date));
    const tomorrowStart = new Date(tomorrow);
    tomorrowStart.setHours(20, 0, 0, 0);
    events.push(createCalendarEvent(`${key}-evening`, tomorrowStart, 'Chúc em yêu buổi tối thật dịu dàng', `Ngày mai ${description}. Ngủ ngon để mai luôn tràn đầy năng lượng nha 💞`));
  });
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lich Cua Vy//VI', 'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Lịch nhắc của Vy', 'X-WR-TIMEZONE:Asia/Ho_Chi_Minh',
    ...events, 'END:VCALENDAR'
  ].join('\r\n');
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'lich-cua-vy-nhac-06h-12h-20h.ics';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast('Đã tạo lịch nhắc 06:00, 12:00 và 20:00. Hãy mở file bằng ứng dụng Lịch nhé 📅');
}

async function enableNotifications() {
  const nativeNotifications = await getNativeNotifications();
  if (nativeNotifications) {
    await scheduleNativeReminders(nativeNotifications);
    $('#notificationIcon').textContent = '♥';
    $('#reminderTitle').textContent = 'Nhắc lịch điện thoại đã bật';
    $('#reminderDescription').textContent = '';
    $('#enableNotification').textContent = 'Đã bật';
    showToast('Đã lập nhắc lịch trên điện thoại cho Vy rồi 💗');
    return;
  }
  if (isIosDevice() && !isHomeScreenApp()) {
    showIosInstallGuidance();
    return;
  }
  if (!('Notification' in window)) {
    if (isIosDevice()) showIosInstallGuidance();
    showToast('Trình duyệt này chưa hỗ trợ thông báo.');
    return;
  }
  try {
    await subscribeToWebPush();
    updateNotificationUi('granted');
    showToast('Đã bật lời nhắn 06:00, 12:00 và 20:00 cho Vy rồi 💗');
  } catch (error) {
    showToast(error.message || 'Chưa thể bật nhắc lịch. Vy thử lại sau nhé.');
  }
}

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const bytes = atob(base64);
  return Uint8Array.from(bytes, (character) => character.charCodeAt(0));
}

function sameServerKey(buffer, expected) {
  if (!buffer) return true;
  const current = new Uint8Array(buffer);
  return current.length === expected.length && current.every((value, index) => value === expected[index]);
}

// silent: chỉ đăng ký lại khi đã được cho phép từ trước, không hỏi quyền và không gửi lời chào.
async function subscribeToWebPush(role = 'vy', adminToken = '', { silent = false } = {}) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    throw new Error('Thiết bị này chưa hỗ trợ nhắc nền. Hãy mở app từ Màn hình chính trên iPhone.');
  }
  const permission = silent ? Notification.permission : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Vy chưa cho phép thông báo. Hãy bật lại trong Cài đặt iPhone nhé.');
  }
  const keyResponse = await fetch('/api/push/public-key');
  if (!keyResponse.ok) {
    throw new Error('Hệ thống nhắc lịch chưa được cấu hình trên Railway.');
  }
  const { publicKey } = await keyResponse.json();
  const applicationServerKey = urlBase64ToUint8Array(publicKey);
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  // Máy chủ đổi khóa VAPID thì đăng ký cũ không nhận được gì nữa: hủy rồi đăng ký lại.
  if (subscription && !sameServerKey(subscription.options?.applicationServerKey, applicationServerKey)) {
    await subscription.unsubscribe().catch(() => {});
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  }
  const headers = { 'Content-Type': 'application/json' };
  const token = role === 'admin' ? adminToken || sessionToken('admin') : sessionToken('vy');
  if (token) headers.Authorization = `Bearer ${token}`;
  const subscribeResponse = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers,
    body: JSON.stringify({ subscription, role, silent })
  });
  if (!subscribeResponse.ok) throw new Error('Không lưu được thiết bị nhận nhắc. Vy thử lại nhé.');
}

async function resyncPushSubscription(role) {
  if (window.Capacitor || !('Notification' in window) || Notification.permission !== 'granted') return;
  await subscribeToWebPush(role, '', { silent: true });
  if (role === 'admin') {
    localStorage.setItem(ADMIN_PUSH_ENABLED_KEY, 'true');
    updateAdminNotificationUi();
  }
}

async function getNativeNotifications() {
  if (!window.Capacitor) return null;
  nativeNotificationsPromise ||= import('@capacitor/local-notifications').then(async (module) => {
    const notifications = module.LocalNotifications;
    await notifications.addListener('localNotificationActionPerformed', (event) => {
      handleNotificationNavigation(event.notification?.extra?.url || '/?section=calendar');
    });
    return notifications;
  }).catch(() => null);
  return nativeNotificationsPromise;
}

function nativeReminderBody(moment, label, date) {
  const dateText = displayDate(date, { weekday: 'long', day: 'numeric', month: 'numeric' });
  if (moment === 'morning') return `Chào buổi sáng Vy yêu 🌷 Hôm nay ${dateText}: ${label}. Cố lên và nhớ giữ sức nhé 💗`;
  if (moment === 'noon') return `Chúc em yêu buổi trưa vui vẻ ☀️ Hôm nay ${label}. Nhớ uống nước và ăn uống đầy đủ nha 💕`;
  return `Chúc em yêu buổi tối thật dịu dàng 🌙 Ngày mai ${dateText}: ${label}. Ngủ ngon nha 💞`;
}

async function scheduleNativeReminders(localNotifications) {
  const permission = await localNotifications.requestPermissions();
  if (permission.display !== 'granted') {
    showToast('Vy chưa cấp quyền thông báo trên điện thoại.');
    return;
  }
  const notifications = [];
  const now = new Date();
  getReminderDateKeys(state.schedule, 18).forEach((key, index) => {
    const date = parseDate(key);
    const code = getScheduleCode(state.schedule, key);
    const label = reminderDescription(code);
    const morningAtSix = new Date(date);
    morningAtSix.setHours(6, 0, 0, 0);
    if (morningAtSix > now) {
      notifications.push({
        id: 600000 + index,
        title: '🌷 Chào buổi sáng, Vy yêu',
        body: nativeReminderBody('morning', label, date),
        schedule: { at: morningAtSix },
        extra: { url: '/?section=calendar' },
        smallIcon: 'ic_stat_icon_config_sample'
      });
    }
    const noonAtTwelve = new Date(date);
    noonAtTwelve.setHours(12, 0, 0, 0);
    if (noonAtTwelve > now) {
      notifications.push({
        id: 1200000 + index,
        title: '☀️ Chúc em yêu buổi trưa vui vẻ',
        body: nativeReminderBody('noon', label, date),
        schedule: { at: noonAtTwelve },
        extra: { url: '/?section=calendar' },
        smallIcon: 'ic_stat_icon_config_sample'
      });
    }
    const eveningAtEight = new Date(date);
    eveningAtEight.setDate(eveningAtEight.getDate() - 1);
    eveningAtEight.setHours(20, 0, 0, 0);
    if (eveningAtEight > now) {
      notifications.push({
        id: 2000000 + index,
        title: '🌙 Chúc em yêu buổi tối thật dịu dàng',
        body: nativeReminderBody('evening', label, date),
        schedule: { at: eveningAtEight },
        extra: { url: '/?section=calendar' },
        smallIcon: 'ic_stat_icon_config_sample'
      });
    }
  });
  if (notifications.length) await localNotifications.schedule({ notifications });
}

function updateNotificationUi(permission = ('Notification' in window ? Notification.permission : 'unsupported')) {
  const enabled = permission === 'granted';
  if (isIosDevice() && !isHomeScreenApp() && !enabled) {
    $('#reminderTitle').textContent = 'Cài app lên màn hình chính để bật nhắc';
    $('#reminderDescription').textContent = 'Safari thường không xin quyền thông báo cho app này. Hãy thêm vào màn hình chính trước.';
    $('#enableNotification').textContent = 'Cách bật';
    return;
  }
  $('#notificationIcon').textContent = enabled ? '♥' : '♡';
  $('#reminderTitle').textContent = enabled ? 'Nhắc lịch đã bật' : 'Nhắc lịch đang tắt';
  $('#reminderDescription').textContent = enabled ? '' : 'Bật thông báo để Vy không bỏ lỡ ca làm nhé.';
  $('#enableNotification').textContent = enabled ? 'Đã bật' : 'Bật nhắc';
}

function bindEvents() {
  $('#loginForm').addEventListener('submit', handleLogin);
  $('#showAdminLogin').addEventListener('click', () => {
    $('#loginForm').hidden = true;
    $('#showAdminLogin').hidden = true;
    $('#adminLoginPanel').hidden = false;
  });
  $('#backToVyLogin').addEventListener('click', () => {
    $('#loginForm').hidden = false;
    $('#showAdminLogin').hidden = false;
    $('#adminLoginPanel').hidden = true;
  });
  $('#adminLoginForm').addEventListener('submit', handleAdminLogin);
  $('#adminLogout').addEventListener('click', leaveAdminScreen);
  $('#enableAdminNotifications').addEventListener('click', enableAdminNotifications);
  $('#refreshFoodRequests').addEventListener('click', loadFoodRequests);
  $('#refreshAdminSchedule').addEventListener('click', loadAdminSchedule);
  $('#sendFoodRequest').addEventListener('click', submitFoodRequest);
  $('#openLuckyWheel')?.addEventListener('click', () => openLuckyWheel({ onBuy: requestWheelFood, toast: showToast }));
  $$('.mood-picker [data-mood]').forEach((button) => button.addEventListener('click', () => {
    state.selectedMood = button.dataset.mood;
    $$('.mood-picker [data-mood]').forEach((item) => item.classList.toggle('active', item === button));
  }));
  $('#saveMood').addEventListener('click', saveMood);
  $('#refreshMood').addEventListener('click', () => loadMood('admin'));
  $('#chatForm').addEventListener('submit', (event) => {
    event.preventDefault();
    sendChatMessage('vy');
  });
  $('#adminChatForm').addEventListener('submit', (event) => {
    event.preventDefault();
    sendChatMessage('admin');
  });
  bindChatQuickReplies();
  bindChatImagePicker('vy');
  bindChatImagePicker('admin');
  $('#startVoiceCall').addEventListener('click', () => openCallLobby('vy', 'voice'));
  $('#startVideoCall').addEventListener('click', () => openCallLobby('vy', 'video'));
  $('#joinVideoCall').addEventListener('click', () => joinLiveKitCall('vy', false));
  $('#acceptCall').addEventListener('click', () => acceptIncomingCall('vy'));
  $('#declineCall').addEventListener('click', () => declineIncomingCall('vy'));
  $('#closeCall').addEventListener('click', () => (livekitRoom ? leaveLiveKitCall() : closeCallOverlay('vy')));
  $('#toggleCamera').addEventListener('click', () => toggleCallCamera('vy'));
  $('#toggleMicrophone').addEventListener('click', () => toggleCallMicrophone('vy'));
  $('#toggleCallFilters').addEventListener('click', () => toggleCallFilters('vy'));
  $('#endCall').addEventListener('click', leaveLiveKitCall);
  $$('[data-call-snapshot]').forEach((button) => button.addEventListener('click', () => captureCallSnapshot(button.dataset.callSnapshot)));
  $$('[data-open-studio]').forEach((button) => button.addEventListener('click', () => openCameraStudio(button.dataset.openStudio)));
  document.addEventListener('visibilitychange', syncOutgoingVideoWithVisibility);
  $$('[data-call-reaction]').forEach((button) => button.addEventListener('click', () => {
    const role = button.closest('.call-overlay')?.id === 'adminCallSection' ? 'admin' : 'vy';
    sendCallReaction(role, button.dataset.callReaction);
  }));
  $('#startAdminVoiceCall').addEventListener('click', () => openCallLobby('admin', 'voice'));
  $('#startAdminVideoCall').addEventListener('click', () => openCallLobby('admin', 'video'));
  $('#joinAdminVideoCall').addEventListener('click', () => joinLiveKitCall('admin', false));
  $('#acceptAdminCall').addEventListener('click', () => acceptIncomingCall('admin'));
  $('#declineAdminCall').addEventListener('click', () => declineIncomingCall('admin'));
  $('#closeAdminCall').addEventListener('click', () => (livekitRoom ? leaveLiveKitCall() : closeCallOverlay('admin')));
  $('#toggleAdminCamera').addEventListener('click', () => toggleCallCamera('admin'));
  $('#toggleAdminMicrophone').addEventListener('click', () => toggleCallMicrophone('admin'));
  $('#toggleAdminCallFilters').addEventListener('click', () => toggleCallFilters('admin'));
  $('#endAdminCall').addEventListener('click', leaveLiveKitCall);
  $('#logoutButton').addEventListener('click', handleLogout);
  $('#enableNotification').addEventListener('click', enableNotifications);
  $('#exportCalendar').addEventListener('click', exportCalendarFile);
  $('#notificationButton').addEventListener('click', enableNotifications);
  $('#previousMonth').addEventListener('click', () => {
    changeVisibleMonth(-1);
  });
  $('#nextMonth').addEventListener('click', () => {
    changeVisibleMonth(1);
  });
  $('#adminPreviousMonth').addEventListener('click', () => {
    state.adminVisibleMonth = new Date(state.adminVisibleMonth.getFullYear(), state.adminVisibleMonth.getMonth() - 1, 1);
    renderAdminCalendar();
  });
  $('#adminNextMonth').addEventListener('click', () => {
    state.adminVisibleMonth = new Date(state.adminVisibleMonth.getFullYear(), state.adminVisibleMonth.getMonth() + 1, 1);
    renderAdminCalendar();
  });
  bindCalendarSwipe();
  $('#closeModal').addEventListener('click', closeDayModal);
  $('#dayModal').addEventListener('click', (event) => {
    if (event.target === $('#dayModal')) closeDayModal();
  });
  $$('#shiftPicker button').forEach((button) => button.addEventListener('click', () => {
    state.selectedCode = button.dataset.code;
    $('#saveShift').disabled = false;
    $$('#shiftPicker button').forEach((item) => item.classList.toggle('active', item === button));
  }));
  $('#saveShift').addEventListener('click', async () => {
    if (!state.selectedDate || !state.selectedCode) return;
    const previousSchedule = { ...state.schedule };
    state.schedule[state.selectedDate] = state.selectedCode;
    $('#saveShift').disabled = true;
    try {
      await syncScheduleToServer(state.schedule);
    } catch (error) {
      state.schedule = previousSchedule;
      renderOverview();
      renderCalendar();
      showToast(error.message || 'Chưa lưu được lịch.');
      $('#saveShift').disabled = false;
      return;
    }
    renderOverview();
    closeDayModal();
    showToast('Đã lưu lịch mới cho Vy rồi nha 🌷');
  });
  $('#retryScheduleLoad').addEventListener('click', () => loadSharedSchedule());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#dayModal').hidden) closeDayModal();
  });
}

async function enableAttendancePush(role) {
  if (role === 'admin') {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token) throw new Error('Phiên quản trị đã hết hạn, hãy đăng nhập lại.');
    await subscribeToWebPush('admin', token);
    localStorage.setItem(ADMIN_PUSH_ENABLED_KEY, 'true');
    return;
  }
  if (isIosDevice() && !isHomeScreenApp()) {
    showIosInstallGuidance();
    throw new Error('Hãy thêm app vào Màn hình chính rồi mở lại để bật thông báo nền nha.');
  }
  await subscribeToWebPush('vy');
  updateNotificationUi('granted');
}

/** Bài có file nhạc trong kho (kèm dấu đã lưu offline), dùng cho bộ chọn nhạc chuông. */
async function openAttendanceRingtonePicker(onSaved) {
  let entries = null;
  try {
    const response = await fetch('/audio-manifest.json');
    entries = response.ok ? (await response.json()).entries : null;
  } catch { /* Mất mạng: chỉ còn các bài đã lưu. */ }
  await loadSongMeta().catch(() => {});
  const saved = await getOfflineAudioSongIds().catch(() => new Set());
  const songs = UNIQUE_KARAOKE_SONGS
    .filter((song) => saved.has(song.songId) || entries?.[song.songId])
    .map((song) => ({ songId: song.songId, title: song.title, artist: artistOf(song), cover: thumbOf(song.songId), saved: saved.has(song.songId) }))
    .sort((left, right) => Number(right.saved) - Number(left.saved));
  if (!songs.length) { showToast('Chưa đọc được danh sách bài hát, em thử lại khi có mạng nhé.'); return; }
  openRingtonePicker({
    songs,
    loadSong: async (songId) => (await getOfflineAudio(songId).catch(() => null))?.blob || (await downloadKaraokeAudio(songId)).blob,
    onSaved,
    toast: showToast
  });
}

const attendance = createAttendanceController({
  headers: (role, extra) => sessionHeaders(role, extra),
  toast: (message) => showToast(message),
  enablePush: enableAttendancePush,
  ringtone: { load: loadRingtone, pick: openAttendanceRingtonePicker, share: shareRingtone }
});

// ---- Máy ảnh filter, bản đồ hai đứa, bảng thông báo ----------------------------------------------------
const photoReview = createPhotoReview({ sendPhoto: sendPhotoMessage });
const cameraStudio = createCameraStudio({ review: photoReview });

// ---- Vườn từ (học tiếng Anh) ---------------------------------------------------------------------------
const vocabApp = createVocabApp({
  getRole: () => ($('#adminScreen')?.hidden === false ? 'admin' : state.authenticatedRole === 'vy' ? 'vy' : null),
  getHeaders: (role, extra) => sessionHeaders(role, extra),
  toast: (message) => showToast(message),
  enablePush: enableAttendancePush,
  onUnauthorized: (role) => onWidgetSessionExpired(role)
});
document.querySelectorAll('[data-vocab-open]').forEach((button) => button.addEventListener('click', () => vocabApp.open()));

function onWidgetSessionExpired(role) {
  if (role === 'admin') handleAdminSessionExpired();
  else { localStorage.removeItem(VY_TOKEN_KEY); setAuthenticated(false); }
}

const coupleWidgets = Object.fromEntries(['vy', 'admin'].map((role) => {
  const getHeaders = (extra) => sessionHeaders(role, extra);
  const onUnauthorized = () => onWidgetSessionExpired(role);
  return [role, {
    location: createLocationCard({
      mount: document.querySelector(`[data-location-mount="${role}"]`),
      role,
      getHeaders,
      showToast: (message) => showToast(message),
      onUnauthorized
    }),
    notify: createNotifyPanel({
      mount: document.querySelector(`[data-notify-mount="${role}"]`),
      role,
      getHeaders,
      onUnauthorized,
      enable: () => (role === 'admin' ? enableAdminNotifications() : enableNotifications()),
      resync: () => resyncPushSubscription(role)
    })
  }];
}));

const photoWall = createPhotoWall({ getHeaders: (role) => sessionHeaders(role) });

// Chỉ tài khoản đang đăng nhập mới chạy bản đồ/thông báo/ảnh nền; null là tắt hết.
function startCoupleWidgets(activeRole) {
  for (const [role, widgets] of Object.entries(coupleWidgets)) {
    if (role === activeRole) {
      widgets.location.start();
      widgets.notify.start();
    } else {
      widgets.location.stop();
      widgets.notify.stop();
    }
  }
  if (activeRole) photoWall.start(activeRole);
  else photoWall.stop();
  if (activeRole) vocabApp.updateTiles();
  else vocabApp.close();
}

function openCameraStudio(role) {
  if (livekitRoom) { showToast('Đang trong cuộc gọi, kết thúc rồi mở máy ảnh nha.'); return; }
  if (activeFilterPipeline) closeCallOverlay(activeFilterPipeline.role);
  cameraStudio.open(role);
}

// Đăng xuất: tắt máy ảnh và cuộc gọi trước khi xóa phiên đăng nhập.
function closeLiveFeatures() {
  cameraStudio.close();
  if (livekitRoom) { leaveLiveKitCall().catch(() => {}); return; }
  for (const role of ['vy', 'admin']) {
    const { section } = callElements(role);
    if (section && !section.hidden) closeCallOverlay(role);
  }
}

function init() {
  applyAvatarImage();
  renderFoodMenu();
  bindKaraoke();
  getOfflineAudioSongIds().then((songIds) => {
    state.offlineAudioSongIds = songIds;
    renderKaraoke();
  }).catch((error) => console.warn('Không đọc được danh sách nhạc offline:', error));
  bindEvents();
  bindNotificationNavigation();
  setAuthenticated(false);
  renderOverview();
  renderCalendar();
  renderLoveCounter();
  loadMood('vy');
  updateNotificationUi();
  renderLiveCountdown();
  state.countdownTimer = setInterval(renderLiveCountdown, 30000);
  state.loveCounterTimer = setInterval(renderLoveCounter, 1000);
  $('#lastUpdated').textContent = `Cập nhật ${new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date())}`;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error) => {
      console.error('Không đăng ký được service worker:', error);
    });
  }
  window.addEventListener('online', () => {
    if (state.authenticatedRole === 'vy') loadSharedSchedule();
  });
  window.addEventListener('offline', () => {
    if (state.authenticatedRole === 'vy' && readCachedSchedule()) showCachedScheduleOffline();
  });
  restoreAuthenticatedSession();
}

init();
