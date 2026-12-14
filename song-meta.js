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

/** Đổi cỡ ảnh của Apple (ảnh bìa iTunes, ảnh nghệ sĩ Apple Music) ngay trên đường dẫn; ảnh nguồn khác giữ nguyên. */
export function sizedImage(url, size) {
  const value = String(url || '');
  if (!/\.mzstatic\.com\/image\/thumb\//.test(value)) return value;
  return value.replace(/\/\d+x\d+([a-z]{2})?(-\d+)?\.(jpg|png|webp)$/, (_, crop, quality, ext) => `/${size}x${size}${crop || 'bb'}.${ext}`);
}

export const isArtistPhoto = (url) => /\.mzstatic\.com\/image\/thumb\/AMCArtistImages/.test(String(url || ''));

const unescapeHtml = (value) => value.replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"');

/** Ảnh chân dung chính thức trong trang nghệ sĩ Apple Music (bản vuông 1000px). Trang khác tên hoặc chưa có ảnh: ''. */
export function appleArtistImage(html, name) {
  const tag = (property) => unescapeHtml(new RegExp(`<meta[^>]+property="${property}"[^>]+content="([^"]*)"`, 'i').exec(html)?.[1] || '');
  const image = tag('og:image');
  if (!isArtistPhoto(image) || !foldName(tag('og:title')).includes(foldName(name))) return '';
  return image.replace(/\/[^/]+$/, '/1000x1000cc.jpg');
}

/** "Đen" và "Đen Vâu", "Soobin" và "Soobin Hoàng Sơn" là một người (đã đối chiếu thêm bằng tên bài). */
const sameArtistName = (left, right) => {
  const a = foldName(left);
  const b = foldName(right);
  return a === b || Boolean(a && b) && (a.startsWith(`${b} `) || b.startsWith(`${a} `));
};

/**
 * Tìm ảnh nghệ sĩ rõ nét trên Apple Music. Chỉ nhận khi nghệ sĩ đó có đúng một bài trong kho (titles),
 * để không gắn nhầm ảnh người trùng tên. Không chắc thì trả ''.
 */
export async function findArtistPhoto(name, titles, { fetchImpl = fetch, pause = async () => {} } = {}) {
  const wanted = new Set(titles.map(bareTitle).filter(Boolean));
  if (!foldName(name) || !wanted.size) return '';
  const itunes = async (path, params) => {
    await pause();
    const url = new URL(`https://itunes.apple.com/${path}`);
    url.search = new URLSearchParams({ country: 'vn', ...params });
    return (await getJson(url, fetchImpl)).results || [];
  };
  const ownSong = (results) => results.find((item) => wanted.has(bareTitle(item.trackName))
    && sameArtistName(splitArtists(item.artistName)[0], name));

  let found = null;
  for (const params of [{ term: name, attribute: 'artistTerm', limit: '50' }, { term: `${name} ${titles[0]}`, limit: '25' }]) {
    const hit = ownSong(await itunes('search', { entity: 'song', ...params }));
    if (hit) { found = { page: hit.artistViewUrl, name: splitArtists(hit.artistName)[0] }; break; }
  }
  if (!found) { // Ca sĩ chỉ hát chung: tìm theo tên rồi kiểm tra trong danh sách bài của người đó.
    const people = (await itunes('search', { entity: 'musicArtist', term: name, limit: '10' }))
      .filter((item) => foldName(item.artistName) === foldName(name)).slice(0, 2);
    for (const person of people) {
      const songs = await itunes('lookup', { id: person.artistId, entity: 'song', limit: '100' });
      if (songs.some((item) => wanted.has(bareTitle(item.trackName)))) { found = { page: person.artistLinkUrl, name: person.artistName }; break; }
    }
  }
  if (!found?.page) return '';
  const response = await fetchImpl(found.page.split('?')[0], { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20000) });
  if (response.status === 404) return '';
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return appleArtistImage(await response.text(), found.name);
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
  // Ảnh gốc quá nhỏ (phóng lên bị vỡ) hoặc là hình vẽ .svg như chữ ký, logo: bỏ, giao diện sẽ dùng ảnh bìa.
  const photo = page.thumbnail;
  const unusable = Math.min(photo?.width, photo?.height) < 500 || /\.svg/i.test(photo?.source || '');
  return {
    name,
    image: unusable ? '' : photo?.source || '',
    bio: String(page.extract || '').replace(/\s*\n\s*/g, ' ').trim(),
    url: `https://vi.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/\s+/g, '_'))}`
  };
}
