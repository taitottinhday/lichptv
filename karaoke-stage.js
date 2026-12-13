/**
 * Logic màn hình phòng karaoke (thuần, không đụng DOM): chọn câu nào hiện ở dòng trên/dòng dưới, đếm ngược trước
 * khi vào câu, và phần chữ đã hát của từng câu.
 *
 * Bố cục như quán karaoke: câu chẵn ở dòng trên, câu lẻ ở dòng dưới; dòng đang hát tô dần, dòng còn lại cho xem
 * trước câu kế tiếp.
 */

/** Số chấm đếm ngược (mỗi chấm một giây) trước khi vào câu. */
export const COUNTDOWN_SECONDS = 4;
/** Khoảng trống từ đây trở lên coi là nhạc dạo: ẩn lời rồi đếm ngược lại. */
export const LONG_GAP_SECONDS = 5;
/** Giữ câu vừa hát xong thêm một lúc trước khi ẩn. */
export const LINE_TAIL_SECONDS = 1.5;
/** Hiện câu sắp hát (kèm đếm ngược) sớm hơn đếm ngược bấy nhiêu giây để kịp đọc. */
export const PREVIEW_LEAD_SECONDS = 2;

/** Bước chỉnh chữ sớm/trễ, và mức chỉnh tối đa mỗi phía (giây). */
export const OFFSET_STEP_SECONDS = 0.1;
export const MAX_OFFSET_SECONDS = 2;

/**
 * Mức chỉnh chữ của một máy: số dương là chữ chạy trễ lại, để bù loa hoặc tai nghe Bluetooth làm tiếng tới trễ.
 * Giá trị lạ (bộ nhớ trình duyệt bị sửa) thì coi như không chỉnh.
 */
export function clampOffset(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return 0;
  const limited = Math.max(-MAX_OFFSET_SECONDS, Math.min(MAX_OFFSET_SECONDS, seconds));
  return Math.round(limited * 10) / 10 || 0; // tránh -0
}

export function offsetLabel(value) {
  const seconds = clampOffset(value);
  if (!seconds) return 'Chuẩn';
  return `${seconds > 0 ? 'Chữ chậm' : 'Chữ nhanh'} ${Math.abs(seconds).toFixed(1).replace('.', ',')}s`;
}

/**
 * Bài kế tiếp: lấy theo hàng chờ "hát sau" trước, hết hàng chờ thì theo thứ tự danh sách.
 * Trả về songId, hoặc null khi đã ở cuối danh sách.
 */
export function nextInLine(order, waiting, currentId) {
  const queued = waiting.find((songId) => songId !== currentId && order.includes(songId));
  if (queued) return queued;
  const index = order.indexOf(currentId);
  return order[index + 1] || null; // index = -1 (chưa hát bài nào) thì là bài đầu
}

function lastStartedLine(lines, time) {
  let low = 0;
  let high = lines.length - 1;
  let last = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].start <= time) { last = middle; low = middle + 1; } else high = middle - 1;
  }
  return last;
}

/** Hai ô hiển thị: câu `index` nằm ở ô theo chẵn/lẻ, ô kia là câu kế tiếp. */
function slots(lines, index) {
  const result = { top: null, bottom: null };
  for (const line of [index, index + 1]) {
    if (line < 0 || line >= lines.length) continue;
    result[line % 2 === 0 ? 'top' : 'bottom'] = line;
  }
  return result;
}

function countdownAt(lead) {
  return lead > 0 ? Math.min(COUNTDOWN_SECONDS, Math.ceil(lead)) : 0;
}

/**
 * Trạng thái màn hình tại thời điểm `time`.
 * phase: intro (dạo đầu) · ready (sắp vào câu, có thể đếm ngược) · singing · interlude (nhạc dạo) · outro · empty
 */
export function stageAt(lines, time) {
  if (!Array.isArray(lines) || !lines.length || !Number.isFinite(time)) {
    return { phase: 'empty', top: null, bottom: null, active: -1, countdown: 0, next: -1 };
  }
  const previewWindow = COUNTDOWN_SECONDS + PREVIEW_LEAD_SECONDS;
  const current = lastStartedLine(lines, time);

  if (current < 0) {
    const lead = lines[0].start - time;
    if (lead > previewWindow) return { phase: 'intro', top: null, bottom: null, active: -1, countdown: 0, next: 0 };
    // Bài vào lời gần như ngay thì không đếm ngược.
    const countdown = lines[0].start >= 3 ? countdownAt(lead) : 0;
    return { phase: 'ready', ...slots(lines, 0), active: -1, countdown, next: 0 };
  }

  const line = lines[current];
  const next = current + 1;
  const tailOver = time > line.end + LINE_TAIL_SECONDS;
  if (next >= lines.length) {
    if (tailOver) return { phase: 'outro', top: null, bottom: null, active: -1, countdown: 0, next: -1 };
    const own = current % 2 === 0 ? { top: current, bottom: null } : { top: null, bottom: current };
    return { phase: 'singing', ...own, active: current, countdown: 0, next: -1 };
  }
  if (tailOver && lines[next].start - line.end >= LONG_GAP_SECONDS) {
    const lead = lines[next].start - time;
    if (lead > previewWindow) return { phase: 'interlude', top: null, bottom: null, active: -1, countdown: 0, next };
    return { phase: 'ready', ...slots(lines, next), active: -1, countdown: countdownAt(lead), next };
  }
  return { phase: 'singing', ...slots(lines, current), active: current, countdown: 0, next };
}

export function lineTokens(text) {
  return String(text ?? '').trim().split(/\s+/).filter(Boolean);
}

/** Mốc từng chữ: dùng mốc đã canh nếu có, không thì chia đều thời gian của câu theo độ dài chữ. */
export function wordTimes(line) {
  const tokens = lineTokens(line?.text);
  if (Array.isArray(line?.words) && line.words.length === tokens.length) return line.words;
  const weights = tokens.map((token) => token.length + 1);
  const total = weights.reduce((sum, value) => sum + value, 0);
  const duration = Math.max(0, line.end - line.start);
  let passed = 0;
  return weights.map((weight) => {
    const from = line.start + (duration * passed) / total;
    passed += weight;
    return [from, line.start + (duration * passed) / total];
  });
}

/** Tỉ lệ đã hát của từng chữ (0 → 1) tại thời điểm `time`. */
export function wordFill(times, time) {
  return times.map(([from, to]) => {
    if (time >= to) return 1;
    if (time <= from) return 0;
    return (time - from) / (to - from);
  });
}
