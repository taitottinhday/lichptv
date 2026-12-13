/**
 * Chấm điểm "cho vui" bằng mic trong phòng karaoke: đo mức tham gia, độ to và độ đều cao độ của giọng.
 * Không so với giai điệu gốc nên chỉ mang tính giải trí.
 */

export function karaokeJudgeStats(session) {
  const activeRatio = session.samples ? session.activeSamples / session.samples : 0;
  const activeVolume = session.activeSamples ? session.activeRms / session.activeSamples : 0;
  const participation = Math.max(0, Math.min(100, Math.round((activeRatio - 0.06) * 165)));
  const volume = Math.max(0, Math.min(100, Math.round((activeVolume - 0.008) * 1350)));
  const steps = [];
  for (let index = 1; index < session.pitches.length; index += 1) {
    const semitones = Math.abs(12 * Math.log2(session.pitches[index] / session.pitches[index - 1]));
    if (Number.isFinite(semitones) && semitones < 12) steps.push(semitones);
  }
  const averageStep = steps.length ? steps.reduce((sum, value) => sum + value, 0) / steps.length : null;
  const pitch = averageStep === null ? 0 : Math.max(0, Math.min(100, Math.round(100 - averageStep * 13)));
  return { participation, volume, pitch, total: Math.round(participation * 0.4 + volume * 0.25 + pitch * 0.35) };
}

export function karaokeJudgeCommentary(score) {
  if (score >= 95) return 'Giám khảo xin số để đặt show riêng.';
  if (score >= 85) return 'Hay đến mức bàn bên quên gọi món.';
  if (score >= 70) return 'Có tố chất! Mic đề nghị hát thêm một bài.';
  if (score >= 50) return 'Nhiệt tình cứu cả quán, bản phối hơi hồi hộp.';
  return 'Mic ghi nhận sự tự tin. Khán giả xin encore sau khi tập.';
}

export function karaokePitchFromBuffer(buffer, sampleRate) {
  const minLag = Math.max(2, Math.floor(sampleRate / 500));
  const maxLag = Math.min(buffer.length - 2, Math.floor(sampleRate / 75));
  let energy = 0;
  for (let index = 0; index < buffer.length; index += 2) energy += buffer[index] * buffer[index];
  if (energy / (buffer.length / 2) < 0.00008) return null;
  let bestLag = 0;
  let bestCorrelation = 0;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let correlation = 0;
    let count = 0;
    for (let index = 0; index < buffer.length - lag; index += 2) {
      correlation += buffer[index] * buffer[index + lag];
      count += 1;
    }
    correlation /= count || 1;
    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }
  return bestLag ? sampleRate / bestLag : null;
}
