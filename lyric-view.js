/**
 * Màn lời của trình nghe nhạc, kiểu Spotify / Apple Music: hát đến đâu chữ sáng đến đó, đoạn dạo có ba chấm chạy.
 *
 * Phần tính toán là hàm thuần (test bằng node); `createLyricPainter` chỉ sửa các phần tử được truyền vào.
 * Chỉ tô từng chữ khi có mốc từng chữ đã canh: câu không chắc chắn thì sáng nguyên câu, không giả vờ chính xác.
 */
import { lineTokens, wordFill } from './karaoke-stage.js';
import { LINE_HOLD_SECONDS } from './lyric-sync.js';

/** Khoảng không hát từ đây trở lên mới hiện ba chấm (ngắn hơn thì chỉ là ngắt câu). */
export const GAP_MIN_SECONDS = 5;

/** Cộng thêm khi tua tới một câu: tránh sai số làm tròn đưa vị trí về cuối câu trước. */
export const SEEK_NUDGE_SECONDS = 0.02;

const clamp01 = (value) => Math.max(0, Math.min(1, value));

/**
 * Đang ở đoạn dạo (đầu bài hoặc giữa bài) thì trả về câu sắp hát và phần đoạn dạo đã qua (0 → 1), không thì null.
 */
export function gapAt(lines, time, { minGap = GAP_MIN_SECONDS } = {}) {
  if (!Array.isArray(lines) || !lines.length || !Number.isFinite(time)) return null;
  let low = 0;
  let high = lines.length - 1;
  let last = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].start <= time) { last = middle; low = middle + 1; } else high = middle - 1;
  }
  const next = last + 1;
  if (next >= lines.length) return null;
  const silentFrom = last < 0 ? 0 : lines[last].end;
  const to = lines[next].start;
  if (to - silentFrom < minGap) return null;
  // Câu vừa hát còn sáng thêm LINE_HOLD_SECONDS rồi mới tới ba chấm.
  const from = last < 0 ? 0 : silentFrom + LINE_HOLD_SECONDS;
  if (last >= 0 && time <= from) return null;
  return { next, progress: clamp01((time - from) / (to - from)) };
}

/** HTML của một câu, mỗi chữ một thẻ để tô dần; khoảng trắng giữ nguyên. */
export function lineWordsHtml(text, escape) {
  return String(text ?? '').split(/(\s+)/)
    .map((part) => (/^\s*$/.test(part) ? part : `<span class="lw">${escape(part)}</span>`))
    .join('');
}

/** Tỉ lệ đã hát của từng chữ, hoặc null khi không có mốc từng chữ khớp với câu đang hiển thị. */
export function lineFill(line, text, time) {
  if (!line || line.estimated || !Array.isArray(line.words)) return null;
  if (line.words.length !== lineTokens(text).length) return null;
  return wordFill(line.words, time);
}

/** Ba chấm sáng lần lượt theo tiến độ đoạn dạo. */
export function gapDotLevels(progress) {
  return [0, 1, 2].map((dot) => clamp01(clamp01(progress) * 3 - dot));
}

export function seekTimeForLine(start, offset = 0) {
  return Math.max(0, start + offset + SEEK_NUDGE_SECONDS);
}

export function createLyricPainter({ documentRef = globalThis.document } = {}) {
  const spanCache = new WeakMap();
  let sweeping = null;
  let dots = null;

  const spansOf = (row) => {
    let spans = spanCache.get(row);
    if (!spans) {
      spans = Array.from(row.querySelectorAll('.lw'));
      spanCache.set(row, spans);
    }
    return spans;
  };

  const stopSweeping = () => {
    sweeping?.classList.remove('is-sweeping');
    sweeping = null;
  };

  const removeDots = () => {
    dots?.remove();
  };

  return {
    /**
     * Vẽ một khung hình. `lines` là các câu đã ghép (lyric-sync.mapSyncToDisplay), `rows` là Map chỉ số dòng → hàng.
     * Trả về phần tử ba chấm khi vừa bước vào một đoạn dạo (để màn hình cuộn tới), còn lại null.
     */
    paint({ lines, rows, time, current }) {
      const line = current >= 0 ? lines[current] : null;
      const row = line ? rows.get(line.index) : null;
      const fills = row ? lineFill(line, row.querySelector('.lyrics-line-text')?.textContent, time) : null;
      if (!fills) stopSweeping();
      else {
        if (sweeping !== row) stopSweeping();
        sweeping = row;
        row.classList.add('is-sweeping');
        spansOf(row).forEach((span, index) => {
          const value = `${Math.round((fills[index] ?? 0) * 1000) / 10}%`;
          if (span.style.getPropertyValue('--fill') !== value) span.style.setProperty('--fill', value);
        });
      }

      const gap = current < 0 ? gapAt(lines, time) : null;
      const nextRow = gap ? rows.get(lines[gap.next].index) : null;
      if (!nextRow) { removeDots(); return null; }
      if (!dots) {
        dots = documentRef.createElement('div');
        dots.className = 'lyrics-gap';
        dots.setAttribute('aria-hidden', 'true');
        dots.innerHTML = '<i></i><i></i><i></i>';
      }
      const entered = dots.nextElementSibling !== nextRow;
      if (entered) nextRow.before(dots);
      gapDotLevels(gap.progress).forEach((level, index) => {
        dots.children[index].style.opacity = String(0.25 + 0.75 * level);
      });
      return entered ? dots : null;
    },
    clear() {
      stopSweeping();
      removeDots();
    }
  };
}
