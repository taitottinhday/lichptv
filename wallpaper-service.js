// Ảnh nền riêng tư: ảnh và danh sách ảnh nằm trong bucket R2 riêng tư, không nằm trong repo hay thư mục public.
// Server chỉ trả cho người đã đăng nhập. Thêm/bớt ảnh bằng scripts/upload-wallpapers.mjs, không cần deploy lại.
export const WALLPAPER_PREFIX = 'wallpapers/';
export const WALLPAPER_MANIFEST_KEY = 'wallpapers/manifest.json';
export const MAX_WALLPAPERS = 60;

const PHOTO_ID = /^[a-f0-9]{32}$/;
const TINY_PREVIEW = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

const unit = (value, fallback) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback);

/** Lọc danh sách đọc từ R2: chỉ giữ ảnh có mã hợp lệ và các trường đã biết. */
export function normalizePhotos(manifest) {
  const photos = Array.isArray(manifest?.photos) ? manifest.photos : [];
  const seen = new Set();
  return photos
    .filter((photo) => PHOTO_ID.test(photo?.id || '') && !seen.has(photo.id) && seen.add(photo.id))
    .slice(0, MAX_WALLPAPERS)
    .map((photo) => ({
      id: photo.id,
      focusX: unit(photo.focusX, 0.5),
      focusY: unit(photo.focusY, 0.35),
      // Phần bề ngang của ảnh phải thấy được trên màn hình dọc (người đứng cách xa nhau thì lớn hơn).
      span: Math.max(0.3, unit(photo.span, 0.6)),
      caption: typeof photo.caption === 'string' ? photo.caption.slice(0, 60) : '',
      tiny: typeof photo.tiny === 'string' && photo.tiny.length <= 4000 && TINY_PREVIEW.test(photo.tiny) ? photo.tiny : ''
    }));
}

export function createWallpaperStore({ signUrl, fetchImpl = fetch, now = () => Date.now(), ttlMs = 60_000 }) {
  let cache = null;

  async function list() {
    if (cache && now() - cache.at < ttlMs) return cache.photos;
    const response = await fetchImpl(signUrl(WALLPAPER_MANIFEST_KEY), { signal: AbortSignal.timeout(8000) });
    if (response.status !== 404 && !response.ok) throw new Error(`R2 trả mã ${response.status}`);
    const photos = response.status === 404 ? [] : normalizePhotos(await response.json());
    cache = { at: now(), photos };
    return photos;
  }

  /** Trả nội dung một ảnh, hoặc null nếu mã không nằm trong danh sách. */
  async function read(id) {
    if (!PHOTO_ID.test(id || '') || !(await list()).some((photo) => photo.id === id)) return null;
    const response = await fetchImpl(signUrl(`${WALLPAPER_PREFIX}${id}.jpg`), { signal: AbortSignal.timeout(20_000) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`R2 trả mã ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }

  return { list, read };
}
