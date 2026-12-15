/**
 * Luật của "Vườn từ": mỗi từ là một cây, nhớ đúng lúc thì lớn, quên thì héo bớt.
 * Toàn hàm thuần, dùng chung cho app, server và test.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const STAGES = [
  { icon: '🌰', name: 'Hạt' },
  { icon: '🌱', name: 'Mầm' },
  { icon: '🌿', name: 'Lá' },
  { icon: '🌷', name: 'Nụ' },
  { icon: '🌸', name: 'Hoa' },
  { icon: '🌳', name: 'Cây' }
];
export const MAX_STAGE = STAGES.length - 1;
/** Sau khi trả lời đúng và lên mức này thì bao lâu nữa hỏi lại (giãn dần để nhớ lâu). */
export const INTERVALS = [0, 8 * HOUR, DAY, 3 * DAY, 7 * DAY, 21 * DAY];
const RETRY_AFTER = 10 * MINUTE;
const LONGEST_INTERVAL = 180 * DAY;
export const XP = { plant: 10, review: 5, practice: 2, wrong: 1 };
export const MAX_WORDS = 10_000;
export const REMINDER_WINDOW_MINUTES = 30;
export const ROLES = ['vy', 'admin'];

export function defaultSettings() {
  return { pack: 'a1', newPerSession: 5, goal: 50, remindersOn: false, reminders: ['08:00', '20:30'], updatedAt: 0 };
}

export function emptyState() {
  return { v: 1, words: {}, days: {}, settings: defaultSettings() };
}

/** Ngày theo giờ Việt Nam, dạng YYYY-MM-DD. */
export function dayKey(ms) {
  return new Date(ms + 7 * HOUR).toISOString().slice(0, 10);
}

/** Giờ Việt Nam tính bằng phút từ 0 giờ. */
export function minutesOfDay(ms) {
  const local = new Date(ms + 7 * HOUR);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

export const isDue = (word, now) => word.s > 0 && word.due <= now;

export function dueIds(state, now) {
  return Object.entries(state.words).filter(([, word]) => isDue(word, now)).sort((a, b) => a[1].due - b[1].due).map(([id]) => id);
}

/** Hạt đã nằm trong vườn mà chưa học (được tặng hoặc tự bấm "Trồng"). */
export function seedIds(state) {
  return Object.entries(state.words).filter(([, word]) => word.s === 0).sort((a, b) => a[1].t - b[1].t).map(([id]) => id);
}

export function plantSeed(state, id, now, extra = {}) {
  if (state.words[id]) return false;
  state.words[id] = { s: 0, due: now, t: now, l: 0, ...extra };
  return true;
}

/**
 * Ghi một câu trả lời. Đúng khi đến hạn thì lên một mức; ôn sớm thì không lên (tránh cày cho đẹp vườn);
 * sai thì tụt hai mức và hỏi lại sau 10 phút.
 */
export function recordAnswer(state, id, correct, now) {
  const before = state.words[id] || { s: 0, due: now, t: now, l: 0 };
  const word = { ...before, t: now };
  const planted = before.s === 0;
  const early = !planted && now < before.due - (INTERVALS[before.s] || 0) * 0.2;
  let gain;
  if (correct) {
    if (early) {
      gain = XP.practice;
    } else {
      const stage = Math.min(MAX_STAGE, before.s + 1);
      const gap = before.s >= MAX_STAGE ? Math.min(LONGEST_INTERVAL, (before.g || INTERVALS[MAX_STAGE]) * 2) : INTERVALS[stage];
      word.s = stage;
      word.g = gap;
      word.due = now + gap;
      gain = planted ? XP.plant : XP.review;
    }
  } else {
    word.s = planted ? 0 : Math.max(1, before.s - 2);
    word.due = now + (planted ? 0 : RETRY_AFTER);
    word.l = (before.l || 0) + 1;
    delete word.g;
    gain = XP.wrong;
  }
  state.words[id] = word;
  const key = dayKey(now);
  const day = state.days[key] || { xp: 0, right: 0, wrong: 0, planted: 0 };
  state.days[key] = {
    xp: day.xp + gain,
    right: day.right + (correct ? 1 : 0),
    wrong: day.wrong + (correct ? 0 : 1),
    planted: day.planted + (correct && planted ? 1 : 0)
  };
  return { stage: word.s, grew: word.s > before.s, gain };
}

/** Số ngày học liên tiếp; hôm nay chưa học thì chuỗi tính đến hôm qua vẫn còn. */
export function streakOf(days, now) {
  const studied = (offset) => {
    const day = days[dayKey(now - offset * DAY)];
    return Boolean(day && day.right + day.wrong > 0);
  };
  let count = 0;
  for (let offset = studied(0) ? 0 : 1; studied(offset); offset += 1) count += 1;
  return count;
}

export function summarize(state, now) {
  const stages = STAGES.map(() => 0);
  for (const word of Object.values(state.words)) stages[Math.min(MAX_STAGE, word.s)] += 1;
  const today = state.days[dayKey(now)] || { xp: 0, right: 0, wrong: 0, planted: 0 };
  return {
    stages,
    total: Object.keys(state.words).length,
    due: dueIds(state, now).length,
    seeds: stages[0],
    streak: streakOf(state.days, now),
    todayXp: today.xp,
    goal: state.settings.goal
  };
}

// ---- Dạng bài --------------------------------------------------------------------------------------------------

export function shuffle(items, random = Math.random) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Câu ví dụ có đục lỗ đúng chỗ từ đang học (kể cả dạng thêm s/ed/ing); không tìm được thì null. */
export function clozeOf(entry) {
  const stem = entry.w.length > 3 ? entry.w.replace(/(e|y)$/i, '') : entry.w;
  const doubled = escapeRegex(entry.w + entry.w.slice(-1)); // stop -> stopped, sit -> sitting
  const pattern = new RegExp(`(^|[^A-Za-z'])(${escapeRegex(entry.w)}(?:s|es|d|ed|ing)?|${escapeRegex(stem)}(?:ing|ies|ied)|${doubled}(?:ed|ing))(?![A-Za-z])`, 'i');
  for (const [english, vietnamese] of entry.x || []) {
    const match = pattern.exec(english);
    if (!match) continue;
    const start = match.index + match[1].length;
    return { before: english.slice(0, start), answer: match[2], after: english.slice(start + match[2].length), vi: vietnamese, sentence: english };
  }
  return null;
}

/** Câu đủ ngắn để xếp chữ: 3–9 từ. */
export function buildOf(entry) {
  for (const [english, vietnamese] of entry.x || []) {
    if (!vietnamese) continue; // đề bài chính là câu tiếng Việt
    const tokens = english.trim().split(/\s+/);
    if (tokens.length >= 3 && tokens.length <= 9) return { tokens, vi: vietnamese, sentence: english };
  }
  return null;
}

const canSpell = (entry) => /^[A-Za-z][A-Za-z' -]{1,18}$/.test(entry.w);

/** Cây càng lớn thì bài càng khó: nhận mặt chữ, rồi nhớ ra chữ, rồi tự viết và ghép câu. */
export function exerciseFor(entry, stage, { canSpeak = true, random = Math.random } = {}) {
  const phrase = /\s/.test(entry.w) && entry.w.split(/\s+/).length > 2;
  const byStage = [
    ['meaning'],
    ['meaning', 'listen'],
    ['word', 'listen'],
    ['cloze', 'word', 'listen'],
    ['spell', 'cloze'],
    ['build', 'spell', 'cloze']
  ];
  const usable = byStage[Math.min(MAX_STAGE, stage)].filter((type) => {
    if (type === 'listen') return canSpeak;
    if (type === 'cloze') return !phrase && Boolean(clozeOf(entry));
    if (type === 'spell') return !phrase && canSpell(entry);
    if (type === 'build') return Boolean(buildOf(entry));
    return true;
  });
  return usable.length ? usable[Math.floor(random() * usable.length)] : 'word';
}

/** Bốn lựa chọn: đáp án cùng ba từ khác, ưu tiên cùng loại từ để không đoán được nhờ ngữ pháp. */
export function optionsFor(entry, pool, field, random = Math.random) {
  const seen = new Set([String(entry[field]).toLowerCase()]);
  const others = [];
  // Cùng chữ khác loại từ (love n / love v) cũng đúng nghĩa nên không làm đáp án nhiễu.
  const word = entry.w.toLowerCase();
  const candidates = shuffle(pool.filter((item) => item.w.toLowerCase() !== word), random);
  for (const list of [candidates.filter((item) => item.p === entry.p), candidates]) {
    for (const item of list) {
      const value = String(item[field]).toLowerCase();
      if (others.length >= 3) break;
      if (seen.has(value)) continue;
      seen.add(value);
      others.push(item);
    }
  }
  return shuffle([entry, ...others], random);
}

const normalizeAnswer = (text) => String(text).toLowerCase().replace(/[’‘]/g, "'").replace(/[.,!?;:"]/g, '').replace(/\s+/g, ' ').trim();
export const sameAnswer = (typed, expected) => normalizeAnswer(typed) === normalizeAnswer(expected);

// ---- Đồng bộ giữa nhiều máy ------------------------------------------------------------------------------------

const finite = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);
const WORD_ID = /^[^\u0000-\u001f<>]{1,90}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const PACK = /^(topic:)?[a-z0-9]{1,20}$/;

/** Chỉ giữ những trường hợp lệ: dữ liệu từ máy khách không được tin. */
export function sanitizeState(input) {
  const state = emptyState();
  const source = input && typeof input === 'object' ? input : {};
  for (const [id, word] of Object.entries(source.words || {}).slice(0, MAX_WORDS)) {
    if (!WORD_ID.test(id) || id === '__proto__' || !word || typeof word !== 'object') continue;
    const clean = {
      s: Math.max(0, Math.min(MAX_STAGE, Math.trunc(finite(word.s)))),
      due: finite(word.due),
      t: finite(word.t),
      l: Math.max(0, Math.trunc(finite(word.l)))
    };
    if (Number.isFinite(word.g)) clean.g = word.g;
    if (ROLES.includes(word.from)) clean.from = word.from;
    if (typeof word.note === 'string' && word.note) clean.note = word.note.slice(0, 140);
    state.words[id] = clean;
  }
  for (const [key, day] of Object.entries(source.days || {}).sort().slice(-200)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !day || typeof day !== 'object') continue;
    state.days[key] = Object.fromEntries(['xp', 'right', 'wrong', 'planted'].map((field) => [field, Math.max(0, Math.trunc(finite(day[field])))]));
  }
  const settings = source.settings || {};
  state.settings = {
    pack: typeof settings.pack === 'string' && PACK.test(settings.pack) ? settings.pack : 'a1',
    newPerSession: [3, 5, 10, 15].includes(settings.newPerSession) ? settings.newPerSession : 5,
    goal: [20, 50, 100, 150].includes(settings.goal) ? settings.goal : 50,
    remindersOn: settings.remindersOn === true,
    reminders: [...new Set((Array.isArray(settings.reminders) ? settings.reminders : ['08:00', '20:30']).filter((time) => TIME.test(time)))].slice(0, 6).sort(),
    updatedAt: finite(settings.updatedAt)
  };
  return state;
}

/** Gộp hai bản tiến độ: từ nào đụng gần đây hơn thì theo bản đó, số liệu trong ngày lấy số lớn hơn. */
export function mergeStates(first, second) {
  const merged = sanitizeState(first);
  const other = sanitizeState(second);
  for (const [id, word] of Object.entries(other.words)) {
    const mine = merged.words[id];
    if (!mine || word.t > mine.t) merged.words[id] = word;
  }
  for (const [key, day] of Object.entries(other.days)) {
    const mine = merged.days[key];
    merged.days[key] = mine
      ? Object.fromEntries(Object.keys(day).map((field) => [field, Math.max(day[field], mine[field] || 0)]))
      : day;
  }
  if (other.settings.updatedAt > merged.settings.updatedAt) merged.settings = other.settings;
  return merged;
}

// ---- Nhắc học ---------------------------------------------------------------------------------------------------

/** Mốc nhắc đang đến lượt (trong 30 phút kể từ giờ đặt) mà hôm nay chưa nhắc; không có thì null. */
export function reminderDue(settings, sent, now) {
  if (!settings.remindersOn) return null;
  const minutes = minutesOfDay(now);
  const today = dayKey(now);
  return settings.reminders.find((time) => {
    const [hour, minute] = time.split(':').map(Number);
    const late = minutes - (hour * 60 + minute);
    return late >= 0 && late < REMINDER_WINDOW_MINUTES && sent?.[time] !== today;
  }) || null;
}

/** Từ để đem ra nhắc: cây đang khát trước, rồi hạt chờ trồng, rồi một từ mới trong gói đang học. */
export function reminderWord(state, packEntries, now, random = Math.random) {
  const byId = new Map(packEntries.map((entry) => [entry.id, entry]));
  for (const ids of [dueIds(state, now), seedIds(state)]) {
    const found = ids.map((id) => byId.get(id)).filter(Boolean);
    if (found.length) return found[Math.floor(random() * Math.min(found.length, 10))];
  }
  const fresh = packEntries.filter((entry) => !state.words[entry.id]).slice(0, 40);
  return fresh.length ? fresh[Math.floor(random() * fresh.length)] : packEntries[Math.floor(random() * packEntries.length)] || null;
}

export function reminderMessage(entry, dueCount) {
  const example = entry.x?.[0];
  const parts = [entry.m + (example ? ` · ${example[0]}` : '')];
  if (dueCount > 0) parts.push(`${dueCount} cây đang khát nước 💧`);
  return { title: `🌱 ${entry.w}${entry.i ? ` ${entry.i}` : ''}`, body: parts.join('\n') };
}

/** Từ của ngày: cả hai thấy cùng một từ, đổi mỗi ngày. */
export function wordOfDay(packEntries, now) {
  const sentences = packEntries.filter((entry) => /[.?!]$/.test(entry.x?.[0]?.[0] || ''));
  // Thẻ này ai mở cũng thấy đầu tiên: ưu tiên câu có kèm bản dịch.
  const translated = sentences.filter((entry) => entry.x[0][1]);
  const withExample = translated.length ? translated : sentences;
  if (!withExample.length) return packEntries[0] || null;
  let hash = 0;
  for (const char of dayKey(now)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return withExample[hash % withExample.length];
}

// ---- Kho tra cứu lớn: chia mảnh theo hai chữ đầu ---------------------------------------------------------------

/** Trùng với shard_key trong scripts/build-vocab.py. */
export function shardKey(word) {
  const text = String(word).toLowerCase();
  return text[0] + (/^[a-z]$/.test(text[1] || '') ? text[1] : '_');
}

/** Mã "take off:v" thuộc chữ "take off"; mã của gói soạn riêng (er:0:...) không nằm trong kho lớn. */
export const dictionaryWord = (id) => (id.split(':').length === 2 ? id.split(':')[0] : '');

export const foldText = (text) => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

/** Tra ngược Việt -> Anh: 0 đúng nguyên một nghĩa, 1 khớp trọn chữ, +0,5 nếu chỉ ở nghĩa phụ; không khớp thì null. */
export function meaningScore(entry, needle, fold = false) {
  const plain = (text) => (fold ? foldText(text) : text.toLowerCase().normalize('NFC'));
  const wanted = plain(needle);
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const whole = new RegExp(`(^|[^\\p{L}])${escaped}($|[^\\p{L}])`, 'u');
  const rate = (meanings) => {
    const all = plain(meanings);
    if (!all.includes(wanted)) return null;
    if (all.replace(/\([^)]*\)/g, '').split(/[;,]/).some((piece) => piece.trim() === wanted)) return 0;
    return whole.test(all) ? 1 : null;
  };
  const main = rate(entry.m);
  const other = main === 0 || !entry.d?.length ? null : rate(entry.d.join(' ; '));
  const scores = [main, other === null ? null : other + 0.5].filter((score) => score !== null);
  return scores.length ? Math.min(...scores) : null;
}

/** Gói từ nào nằm trong file nào: trình độ và gói riêng một file, chủ đề thì lọc từ các trình độ. */
export function packFiles(pack, manifest) {
  if (pack.startsWith('topic:')) return manifest.levels.map((level) => level.id);
  return [pack];
}

export function entriesOfPack(pack, filesById) {
  const rows = Object.values(filesById).flat();
  return pack.startsWith('topic:') ? rows.filter((entry) => entry.t?.includes(pack.slice(6))) : rows;
}
