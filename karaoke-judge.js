/**
 * Chấm điểm "cho vui" bằng mic trong phòng karaoke: từng câu có được hát không, hát có đều hơi và giữ giọng không.
 * Không so với giai điệu gốc (app không có bản nhạc nốt) nên điểm chỉ mang tính giải trí.
 */
const clamp = (value, low = 0, high = 100) => Math.max(low, Math.min(high, value));

export const MIN_LINE_SAMPLES = 4;

export function karaokePitchFromBuffer(buffer, sampleRate) {
  const minLag = Math.max(2, Math.floor(sampleRate / 500));
  const maxLag = Math.min(buffer.length - 2, Math.floor(sampleRate / 75));
  let energy = 0;
  for (let index = 0; index < buffer.length; index += 2) energy += buffer[index] * buffer[index];
  if (energy / (buffer.length / 2) < 0.00008) return null;
  const scores = new Float32Array(maxLag + 1);
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let correlation = 0;
    let count = 0;
    for (let index = 0; index < buffer.length - lag; index += 2) {
      correlation += buffer[index] * buffer[index + lag];
      count += 1;
    }
    scores[lag] = correlation / (count || 1);
    if (scores[lag] > best) best = scores[lag];
  }
  // Nốt ngân lặp lại ở mọi bội số của chu kỳ: lấy đỉnh đầu tiên đủ cao, không thì cao độ nhảy quãng lung tung.
  for (let lag = minLag + 1; lag < maxLag; lag += 1) {
    if (scores[lag] >= best * 0.9 && scores[lag] >= scores[lag - 1] && scores[lag] >= scores[lag + 1]) return sampleRate / lag;
  }
  return null;
}

/** Độ đều cao độ (0 → 100): giọng ngân ổn định thì cao, nhảy loạn (tiếng ồn) thì thấp. */
export function steadiness(pitches) {
  const steps = [];
  for (let index = 1; index < pitches.length; index += 1) {
    const semitones = Math.abs(12 * Math.log2(pitches[index] / pitches[index - 1]));
    if (Number.isFinite(semitones) && semitones < 12) steps.push(semitones);
  }
  if (!steps.length) return 0;
  return Math.round(clamp(100 - (steps.reduce((sum, value) => sum + value, 0) / steps.length) * 13));
}

/** Ngưỡng coi là "đang hát": cao hơn tiếng ồn nền (kể cả tiếng beat lọt vào mic) đo lúc nhạc dạo. */
export function voiceThreshold(quietLevels) {
  if (!quietLevels.length) return 0.009;
  const sorted = [...quietLevels].sort((a, b) => a - b);
  return clamp(sorted[Math.floor(sorted.length / 2)] * 1.6, 0.009, 0.05);
}

/** Điểm một câu từ { total, active, pitches }. */
export function lineScore({ total, active, pitches = [] }) {
  if (!total || !active) return 0;
  const presence = clamp(((active / total - 0.12) / 0.6) * 100);
  return Math.round(presence * 0.65 + steadiness(pitches) * 0.35 * Math.min(1, presence / 50));
}

export function lineGrade(score) {
  if (score >= 85) return { label: 'Tuyệt đỉnh! 🌟', good: true };
  if (score >= 70) return { label: 'Hay quá! ✨', good: true };
  if (score >= 50) return { label: 'Được đó 💕', good: true };
  if (score >= 25) return { label: 'Cố lên nha 🌷', good: false };
  return { label: 'Hụt mất rồi 🙈', good: false };
}

export function scoreTitle(score) {
  if (score >= 95) return 'Diva của đời anh 👑';
  if (score >= 85) return 'Ca sĩ hạng A 🎤';
  if (score >= 70) return 'Giọng ca triển vọng ✨';
  if (score >= 50) return 'Nàng thơ phòng karaoke 🌷';
  if (score >= 25) return 'Tinh thần là chính 🐣';
  return 'Khán giả đang chờ em cất giọng 🙈';
}

export function karaokeJudgeCommentary(score) {
  if (score >= 95) return 'Giám khảo xin số để đặt show riêng.';
  if (score >= 85) return 'Hay đến mức bàn bên quên gọi món.';
  if (score >= 70) return 'Có tố chất! Mic đề nghị hát thêm một bài.';
  if (score >= 50) return 'Nhiệt tình cứu cả quán, bản phối hơi hồi hộp.';
  return 'Mic ghi nhận sự tự tin. Khán giả xin encore sau khi tập.';
}

/**
 * Tổng kết cả lượt hát.
 * @param {Array<{ total: number, active: number, pitches: number[], rms: number }>} lines các câu đã đi qua
 */
export function summarizePerformance(lines) {
  const heard = lines.filter((line) => line.total >= MIN_LINE_SAMPLES);
  if (!heard.length) return null;
  const scores = heard.map(lineScore);
  const sung = heard.filter((line) => line.active / line.total >= 0.3);
  const coverage = sung.length / heard.length;
  const average = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
  const total = Math.round(clamp(coverage * 35 + average(scores) * 0.65));
  let combo = 0;
  let bestCombo = 0;
  for (const score of scores) {
    combo = lineGrade(score).good ? combo + 1 : 0;
    bestCombo = Math.max(bestCombo, combo);
  }
  return {
    total,
    stars: total >= 90 ? 5 : total >= 75 ? 4 : total >= 55 ? 3 : total >= 30 ? 2 : 1,
    parts: {
      lyrics: Math.round(coverage * 100),
      timing: Math.round(average(heard.map((line) => clamp((line.active / line.total) * 135)))),
      energy: Math.round(clamp((average(sung.map((line) => line.rms / Math.max(1, line.active))) - 0.008) * 1350)),
      tone: Math.round(average(sung.map((line) => steadiness(line.pitches))))
    },
    perfect: scores.filter((score) => score >= 85).length,
    lines: heard.length,
    bestCombo,
    title: scoreTitle(total),
    comment: karaokeJudgeCommentary(total)
  };
}
