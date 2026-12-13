/**
 * Tra ảnh bìa, album và thông tin ca sĩ từ nguồn công khai (iTunes Search, Wikipedia tiếng Việt).
 * Dùng chung cho server và script tải sẵn (scripts/fetch-song-meta.mjs). Chỉ lưu đường dẫn ảnh, không chép ảnh.
 */
const USER_AGENT = 'lichptv-meta/1.0';

/** Tên ca sĩ trong kho → tên bài Wikipedia, cho những tên quá ngắn hoặc trùng nghĩa. */
export const ARTIST_ALIASES = {
  den: 'Đen Vâu', 'den vau': 'Đen Vâu', min: 'Min (ca sĩ)', erik: 'Erik (ca sĩ Việt Nam)', amee: 'Amee',
  'mono': 'Mono (ca sĩ)', 'wren evans': 'Wren Evans', 'orange': 'Orange (ca sĩ)', 'soobin': 'Soobin Hoàng Sơn',
  'soobin hoang son': 'Soobin Hoàng Sơn', 'mck': 'RPT MCK', 'tlinh': 'Tlinh', 'vu': 'Vũ (ca sĩ)', 'vu.': 'Vũ (ca sĩ)'
};

export const foldName = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
  .toLowerCase().replace(/[^a-z0-9$]+/g, ' ').trim();

const bareTitle = (value) => foldName(String(value ?? '').replace(/\s*[([{].*?[)\]}]/g, '').replace(/\s+(feat|ft)\.?\s.*$/i, ''));

/** Tách "A, B ft. C" thành từng ca sĩ. */
export function splitArtists(value) {
  return String(value ?? '').split(/\s*(?:,|&|\bft\.?|\bfeat\.?|\s[x×]\s|;)\s*/i).map((name) => name.trim()).filter(Boolean);
}

export function artistsOverlap(left, right) {
  const wanted = splitArtists(left).map(foldName).filter(Boolean);
  const found = splitArtists(right).map(foldName).filter(Boolean);
  return wanted.some((a) => found.some((b) => a === b || (a.length > 3 && b.includes(a)) || (b.length > 3 && a.includes(b))));
}

/** Tên file nhạc (tiêu đề YouTube) thường ghi ca sĩ: ca sĩ của kết quả có nằm trong đó không. */
export function hintNames(hint, artistName, title = '') {
  const rest = ` ${foldName(hint)} `.replace(` ${foldName(title)} `, ' ');
  return splitArtists(artistName).map(foldName).some((name) => name.length >= 4 && rest.includes(` ${name} `));
}

/** Chọn kết quả iTunes khớp đúng bài; không chắc thì trả null (thà để ảnh mặc định còn hơn gắn nhầm). */
export function pickTrack(results, { title, artist = '', duration = 0, hint = '' }) {
  const wanted = bareTitle(title);
  let best = null;
  let bestScore = 0;
  for (const item of results || []) {
    if (bareTitle(item.trackName) !== wanted) continue;
    const gap = duration > 0 && item.trackTimeMillis ? Math.abs(item.trackTimeMillis / 1000 - duration) : Infinity;
    const sameArtist = (Boolean(artist) && artistsOverlap(artist, item.artistName))
      || (Boolean(hint) && hintNames(hint, item.artistName, title));
    const score = (sameArtist ? 4 : 0) + (gap <= 3 ? 3 : gap <= 10 ? 1 : 0);
    // Đã biết ca sĩ mà không trùng thì chỉ nhận khi thời lượng gần như y hệt.
    if (!sameArtist && (artist ? gap > 2 : gap > 10)) continue;
    if (score > bestScore) { best = item; bestScore = score; }
  }
  return best;
}

async function getJson(url, fetchImpl, timeoutMs = 9000) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return response.json();
}

export async function findTrack(song, { fetchImpl = fetch } = {}) {
  const artist = song.artist || '';
  const terms = artist ? [`${splitArtists(artist)[0]} ${song.title}`, song.title] : [song.title];
  for (const term of terms) {
    const url = new URL('https://itunes.apple.com/search');
    url.search = new URLSearchParams({ term, entity: 'song', limit: '25', country: 'vn' });
    const match = pickTrack((await getJson(url, fetchImpl)).results, song);
    if (match) {
      return {
        artist: match.artistName || artist,
        album: match.collectionName || '',
        year: match.releaseDate ? String(match.releaseDate).slice(0, 4) : '',
        genre: match.primaryGenreName || '',
        cover: String(match.artworkUrl100 || '').replace(/^http:/i, 'https:').replace(/100x100bb/, '600x600bb')
      };
    }
  }
  return null;
}

const MUSICIAN = /ca sĩ|rapper|nhạc sĩ|nhóm nhạc|ban nhạc|nghệ sĩ|singer|diễn viên lồng tiếng/i;

/** Bài Wikipedia tiếng Việt về ca sĩ: ảnh và vài câu giới thiệu. Không chắc đúng người thì trả null. */
export async function findArtist(name, { fetchImpl = fetch } = {}) {
  const alias = ARTIST_ALIASES[foldName(name)];
  const url = new URL('https://vi.wikipedia.org/w/api.php');
  url.search = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrsearch: alias || `${name} ca sĩ`, gsrlimit: '6',
    prop: 'pageimages|extracts', exintro: '1', explaintext: '1', exsentences: '4', exlimit: 'max',
    piprop: 'thumbnail', pithumbsize: '800', pilimit: 'max'
  });
  const pages = Object.values((await getJson(url, fetchImpl)).query?.pages || {}).sort((a, b) => a.index - b.index);
  const wanted = foldName(alias ? alias.replace(/\s*\(.*\)$/, '') : name);
  const page = pages.find((item) => foldName(item.title.replace(/\s*\(.*\)$/, '')) === wanted && MUSICIAN.test(item.extract || ''));
  if (!page) return null;
  return {
    name,
    image: page.thumbnail?.source || '',
    bio: String(page.extract || '').replace(/\s*\n\s*/g, ' ').trim(),
    url: `https://vi.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/\s+/g, '_'))}`
  };
}
