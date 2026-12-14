/**
 * Phần tính toán của trình nghe nhạc: hàng chờ, danh sách phát, nghệ sĩ, tìm kiếm.
 * Không đụng tới trang web nên kiểm thử được bằng node --test.
 */
import { foldName, splitArtists } from './song-meta.js';
import { neighbourInQueue, shuffleQueue } from './player.js';

/**
 * Bài sẽ phát khi bấm tới/lùi hoặc khi hết bài.
 * - queue: danh sách đang phát (playlist, nghệ sĩ...); cursor: bài gần nhất phát từ danh sách đó.
 * - userQueue: bài người nghe tự "Thêm vào hàng chờ", được phát chen trước rồi mới quay lại danh sách.
 * Trả về songId rỗng khi đã hết.
 */
export function advanceQueue({ queue = [], cursor = '', userQueue = [], current = '', step = 1, repeat = 'off' }) {
  const anchor = queue.includes(cursor) ? cursor : current;
  if (step > 0 && userQueue.length) {
    const [songId, ...rest] = userQueue;
    return { songId, cursor: anchor, userQueue: rest };
  }
  // Đang nghe bài chen ngang mà bấm lùi: quay lại bài của danh sách.
  if (step < 0 && current && current !== anchor && queue.includes(anchor)) {
    return { songId: anchor, cursor: anchor, userQueue };
  }
  const songId = neighbourInQueue(queue, anchor, step, repeat);
  return { songId, cursor: songId || anchor, userQueue };
}

/** Như advanceQueue nhưng bỏ qua bài không phát được (chưa có nhạc, hoặc chưa tải về khi mất mạng). */
export function nextPlayable(position, isPlayable) {
  let { cursor = '', userQueue = [], current = '' } = position;
  const attempts = (position.queue?.length || 0) + userQueue.length;
  for (let index = 0; index <= attempts; index += 1) {
    const result = advanceQueue({ ...position, cursor, userQueue, current });
    if (!result.songId || isPlayable(result.songId)) return result;
    ({ cursor, userQueue, songId: current } = result);
  }
  return { songId: '', cursor: position.cursor, userQueue: position.userQueue || [] };
}

/**
 * Hết danh sách thì chọn bài phát nối tiếp để nhạc không dừng: vài bài cùng ca sĩ, rồi cùng mục, rồi cả kho.
 * exclude: những bài đã có trong danh sách; nghe hết cả kho rồi thì được lặp lại chúng.
 */
export function continuationSongs({ songs, seedId, artistOf, isPlayable = () => true, exclude = [], limit = 20, random = Math.random }) {
  const seed = songs.find((song) => song.songId === seedId);
  const skip = new Set(exclude);
  const playable = songs.filter((song) => song.songId !== seedId && isPlayable(song.songId));
  const fresh = playable.filter((song) => !skip.has(song.songId));
  const byId = new Map((fresh.length ? fresh : playable).map((song) => [song.songId, song]));
  const pool = shuffleQueue([...byId.keys()], '', random).map((songId) => byId.get(songId));
  const namesOf = (song) => splitArtists(artistOf(song)).map(foldName).filter(Boolean);
  const seedNames = new Set(seed ? namesOf(seed) : []);
  const sameArtist = pool.filter((song) => namesOf(song).some((name) => seedNames.has(name))).slice(0, 3);
  const rest = pool.filter((song) => !sameArtist.includes(song));
  const sameCategory = rest.filter((song) => seed && song.category === seed.category);
  const others = rest.filter((song) => !sameCategory.includes(song));
  return [...sameArtist, ...sameCategory, ...others].slice(0, limit).map((song) => song.songId);
}

/** Các bài sắp phát tiếp theo từ danh sách (không tính hàng chờ tự thêm). */
export function upcomingFrom(queue, cursor, repeat = 'off', limit = 30) {
  const index = queue.indexOf(cursor);
  if (index < 0) return [];
  const rest = queue.slice(index + 1);
  if (repeat === 'all') rest.push(...queue.slice(0, index));
  return rest.slice(0, limit);
}

export const songsInCategory = (songs, id) => (id === 'all' ? songs : songs.filter((song) => song.category === id || song.show === id));

/** Gom bài theo ca sĩ, ca sĩ nhiều bài đứng trước. */
export function buildArtists(songs, artistOf) {
  const artists = new Map();
  for (const song of songs) {
    for (const name of splitArtists(artistOf(song))) {
      const key = foldName(name);
      if (!key) continue;
      if (!artists.has(key)) artists.set(key, { key, name, songIds: [] });
      const artist = artists.get(key);
      if (!artist.songIds.includes(song.songId)) artist.songIds.push(song.songId);
    }
  }
  return [...artists.values()].sort((a, b) => b.songIds.length - a.songIds.length || a.name.localeCompare(b.name, 'vi'));
}

/**
 * Tìm không phân biệt dấu. Khớp đầu tên bài xếp trước, rồi khớp giữa tên, rồi khớp ca sĩ.
 * Chữ không phải Latin (Hàn, Nhật) bị foldName bỏ đi nên so thêm bằng chữ gốc.
 */
export function searchLibrary(songs, artists, query, artistOf) {
  const raw = String(query || '').trim().toLocaleLowerCase('vi');
  const needle = foldName(raw);
  if (!raw) return { songs: [], artists: [] };
  const rank = (song) => {
    const title = foldName(song.title);
    if (needle) {
      if (title.startsWith(needle)) return 0;
      if (` ${title}`.includes(` ${needle}`)) return 1;
      if (title.includes(needle)) return 2;
      if (foldName(artistOf(song)).includes(needle)) return 3;
    }
    return song.title.toLocaleLowerCase('vi').includes(raw) ? 4 : -1;
  };
  return {
    songs: songs.map((song) => ({ song, score: rank(song) })).filter((item) => item.score >= 0)
      .sort((a, b) => a.score - b.score).map((item) => item.song),
    artists: needle ? artists.filter((artist) => artist.key.includes(needle)) : []
  };
}

/** 215 -> "3:35" */
export function formatClock(value) {
  if (!Number.isFinite(value) || value <= 0) return '0:00';
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Tổng thời lượng kiểu Spotify: "7 giờ 12 phút" hoặc "44 phút 48 giây". */
export function formatTotal(value) {
  const seconds = Math.round(Number(value) || 0);
  if (seconds <= 0) return '';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours) return `${hours} giờ ${minutes} phút`;
  return `${minutes} phút ${seconds % 60} giây`;
}
