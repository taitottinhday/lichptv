/**
 * Đồng bộ lời với nhạc ở phía app. Mốc thời gian lấy từ `public/lyrics-sync/<songId>.json`, được canh trực tiếp
 * trên đúng file audio của app (xem scripts/align_lyrics.py), nên không dùng LRC của bản thu khác.
 *
 * Quy tắc an toàn: thà không tô sáng còn hơn tô sai dòng. Mốc chỉ được dùng khi
 *  1. bài đạt trạng thái "verified" lúc canh,
 *  2. thời lượng audio đang phát khớp thời lượng lúc canh (đúng là cùng một file), và
 *  3. phần lớn dòng lời đang hiển thị khớp nội dung với dòng đã canh (lời không bị sửa tay).
 */

export const SYNC_SCHEMA_VERSION = 1;
export const MIN_MAPPED_RATIO = 0.8;
/** Dòng vẫn được coi là "đang hát" thêm một lúc sau khi hết tiếng, trước khi vào đoạn nhạc nền/dạo. */
export const LINE_HOLD_SECONDS = 1.2;
/**
 * Audio đang phát lệch quá ngần này so với audio lúc canh là bản thu khác (thêm/bớt đoạn dạo), không dùng mốc.
 * Cùng một file thì lệch chưa tới 0,01 giây (đo trên 346 bài); trình duyệt có thể tính dư vài phần trăm giây.
 */
export const SAME_RECORDING_SECONDS = 1;

export function normalizeLyricText(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
    .toLocaleLowerCase('vi-VN').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function audioDurationMatches(expectedSeconds, actualSeconds) {
  const expected = Number(expectedSeconds);
  const actual = Number(actualSeconds);
  if (!Number.isFinite(expected) || !Number.isFinite(actual) || expected <= 0 || actual <= 0) return false;
  return Math.abs(expected - actual) <= SAME_RECORDING_SECONDS;
}

/** Kiểm tra cấu trúc file mốc thời gian; trả về null nếu không đáng tin. */
export function validateSyncPayload(payload) {
  if (!payload || payload.schemaVersion !== SYNC_SCHEMA_VERSION || payload.status !== 'verified') return null;
  if (!Array.isArray(payload.lines) || payload.lines.length < 2) return null;
  if (!(Number(payload.audioDuration) > 0)) return null;
  let previousStart = -Infinity;
  const lines = [];
  for (const line of payload.lines) {
    const start = Number(line?.start);
    const end = Number(line?.end);
    const index = Number(line?.i);
    if (!Number.isInteger(index) || index < 0 || typeof line?.text !== 'string' || !line.text.trim()) return null;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null;
    if (start < previousStart - 1e-6) return null; // mốc phải tăng dần
    previousStart = start;
    const words = decodeWordTimes(line.w, line.text, start, end);
    lines.push({ i: index, text: line.text, start, end, estimated: line.estimated === true, ...(words ? { words } : {}) });
  }
  return { audioDuration: Number(payload.audioDuration), lines };
}

/**
 * Mốc từng chữ (tùy chọn, cho phòng karaoke): `w` là [bắt đầu, kết thúc, ...] tính bằng 1/100 giây so với đầu dòng,
 * mỗi chữ (tách theo khoảng trắng) một cặp. Sai cấu trúc thì bỏ, dòng vẫn dùng được.
 */
export function decodeWordTimes(values, text, start, end) {
  const count = String(text ?? '').trim().split(/\s+/).length;
  if (!Array.isArray(values) || values.length !== count * 2) return null;
  const words = [];
  let previous = 0;
  for (let index = 0; index < values.length; index += 2) {
    const from = Number(values[index]);
    const to = Number(values[index + 1]);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < previous || to < from) return null;
    previous = to;
    words.push([Math.min(end, start + from / 100), Math.min(end, start + to / 100)]);
  }
  return words;
}

/**
 * Ghép dòng đã canh vào dòng đang hiển thị. Ưu tiên cùng vị trí, sau đó tìm lân cận (lời có thể lệch vài dòng
 * nếu người dùng chèn/xóa nhãn đoạn). Trả về null nếu quá ít dòng khớp.
 */
export function mapSyncToDisplay(syncLines, displayLines, { minRatio = MIN_MAPPED_RATIO } = {}) {
  if (!Array.isArray(syncLines) || !Array.isArray(displayLines) || !syncLines.length) return null;
  const normalized = displayLines.map(normalizeLyricText);
  const used = new Set();
  const mapped = [];
  let searchFrom = 0;
  for (const line of syncLines) {
    const target = normalizeLyricText(line.text);
    if (!target) continue;
    let found = -1;
    if (normalized[line.i] === target && !used.has(line.i) && line.i >= searchFrom) found = line.i;
    else {
      for (let offset = 1; offset <= 6 && found < 0; offset += 1) {
        for (const candidate of [line.i + offset, line.i - offset]) {
          if (candidate >= searchFrom && candidate < normalized.length && !used.has(candidate) && normalized[candidate] === target) { found = candidate; break; }
        }
      }
    }
    if (found < 0) continue;
    used.add(found);
    searchFrom = found + 1;
    mapped.push({ index: found, start: line.start, end: line.end, estimated: line.estimated, ...(line.words ? { words: line.words } : {}) });
  }
  if (mapped.length / syncLines.length < minRatio) return null;
  return mapped;
}

/**
 * Vị trí phát hiện tại: `current` là chỉ số trong mảng `lines` của dòng đang hát (-1 nếu chưa tới hoặc đang nhạc dạo),
 * `done` là số dòng đã hát xong (các dòng trước `current`, hoặc tất cả dòng đã qua khi đang nhạc dạo).
 */
export function syncPosition(lines, time) {
  if (!Array.isArray(lines) || !lines.length || !Number.isFinite(time)) return { current: -1, done: 0 };
  let low = 0;
  let high = lines.length - 1;
  let last = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].start <= time) { last = middle; low = middle + 1; } else high = middle - 1;
  }
  if (last < 0) return { current: -1, done: 0 };
  const inBreak = time > lines[last].end + LINE_HOLD_SECONDS;
  return inBreak ? { current: -1, done: last + 1 } : { current: last, done: last };
}
