/**
 * Phần server của "Vườn từ": lưu tiến độ từng người, cho xem vườn của người kia, tặng hạt và nhắc học.
 * Kho lưu trữ, gửi push và đồng hồ được truyền vào để kiểm thử không cần database.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ROLES, dueIds, emptyState, entriesOfPack, mergeStates, packFiles, plantSeed, reminderDue, reminderMessage,
  reminderWord, sanitizeState, summarize, dayKey
} from './vocab-core.js';

export function createMemoryVocabStore() {
  const rows = new Map();
  return {
    async load(role) { return rows.has(role) ? structuredClone(rows.get(role)) : null; },
    async save(role, value) { rows.set(role, structuredClone(value)); }
  };
}

export const VOCAB_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS vocab_progress (
    role TEXT PRIMARY KEY CHECK (role IN ('vy', 'admin')),
    data JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE vocab_progress ENABLE ROW LEVEL SECURITY;
`;

export function createPostgresVocabStore(pool, ready = Promise.resolve()) {
  return {
    async load(role) {
      await ready;
      const result = await pool.query('SELECT data FROM vocab_progress WHERE role = $1', [role]);
      return result.rows[0]?.data || null;
    },
    async save(role, value) {
      await ready;
      await pool.query(
        `INSERT INTO vocab_progress (role, data, updated_at) VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (role) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [role, JSON.stringify(value)]
      );
    }
  };
}

/** Đọc kho từ đã dựng (public/vocab), nhớ lại sau lần đầu. */
export function createWordLibrary(root) {
  const cache = new Map();
  const read = (name) => {
    if (!cache.has(name)) {
      const pending = readFile(join(root, `${name}.json`), 'utf8').then(JSON.parse);
      pending.catch(() => cache.delete(name));
      cache.set(name, pending);
    }
    return cache.get(name);
  };
  const manifest = () => read('index');
  async function fileIds() {
    const index = await manifest();
    return [...index.levels, ...index.special].map((item) => item.id);
  }
  async function pack(name) {
    const index = await manifest();
    const known = await fileIds();
    const files = packFiles(name, index).filter((file) => known.includes(file));
    const rows = Object.fromEntries(await Promise.all(files.map(async (file) => [file, await read(file)])));
    return entriesOfPack(name, rows);
  }
  async function find(id) {
    for (const file of await fileIds()) {
      const found = (await read(file)).find((entry) => entry.id === id);
      if (found) return found;
    }
    return null;
  }
  return { pack, find };
}

const NAMES = { admin: 'Anh', vy: 'Vy' };
const partnerOf = (role) => (role === 'admin' ? 'vy' : 'admin');

export function createVocabService({ store, library, sendPush, now = Date.now, logger = console }) {
  // Một tiến trình: xếp hàng để đồng bộ, tặng hạt và nhắc học không ghi đè lên nhau.
  let queue = Promise.resolve();
  const serialized = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  async function read(role) {
    const saved = await store.load(role);
    return { state: saved?.state ? sanitizeState(saved.state) : emptyState(), sent: saved?.sent || {} };
  }

  async function partnerView(role) {
    const partner = partnerOf(role);
    const { state } = await read(partner);
    const summary = summarize(state, now());
    return { role: partner, name: NAMES[partner], streak: summary.streak, todayXp: summary.todayXp, goal: summary.goal, total: summary.total, stages: summary.stages };
  }

  async function overviewLocked(role) {
    const { state } = await read(role);
    return { ok: true, serverNowMs: now(), state, partner: await partnerView(role) };
  }

  async function syncLocked(role, clientState) {
    const current = await read(role);
    const state = mergeStates(current.state, clientState);
    await store.save(role, { state, sent: current.sent });
    return { ok: true, serverNowMs: now(), state, partner: await partnerView(role) };
  }

  async function giftLocked(role, { wordId, note }) {
    const entry = typeof wordId === 'string' ? await library.find(wordId) : null;
    if (!entry) return { ok: false, code: 'WORD_NOT_FOUND' };
    const partner = partnerOf(role);
    const current = await read(partner);
    const cleanNote = typeof note === 'string' ? note.trim().slice(0, 140) : '';
    if (!plantSeed(current.state, entry.id, now(), { from: role, ...(cleanNote ? { note: cleanNote } : {}) })) {
      return { ok: false, code: 'ALREADY_PLANTED' };
    }
    await store.save(partner, current);
    const sent = await sendPush(partner, {
      title: `🎁 ${NAMES[role]} gửi một hạt từ: ${entry.w}`,
      body: cleanNote ? `"${cleanNote}" · ${entry.m}` : entry.m,
      tag: `vocab-gift-${entry.id}`,
      url: '/?section=vocab'
    }).catch((error) => { logger.error('Không gửi được thông báo tặng từ:', error.message); return 0; });
    return { ok: true, word: entry.w, partner: NAMES[partner], notified: sent > 0 };
  }

  async function remind(role, state, time) {
    const entries = await library.pack(state.settings.pack);
    // Cây đang khát có thể thuộc gói khác gói đang học.
    const known = new Set(entries.map((entry) => entry.id));
    const extra = (await Promise.all(dueIds(state, now()).filter((id) => !known.has(id)).slice(0, 10).map((id) => library.find(id)))).filter(Boolean);
    const entry = reminderWord(state, [...extra, ...entries], now());
    if (!entry) return 0;
    return sendPush(role, { ...reminderMessage(entry, dueIds(state, now()).length), tag: `vocab-${time || 'test'}`, url: `/?section=vocab&word=${encodeURIComponent(entry.id)}` });
  }

  async function tickLocked() {
    let reminded = 0;
    for (const role of ROLES) {
      const current = await read(role);
      const time = reminderDue(current.state.settings, current.sent, now());
      if (!time) continue;
      // Đánh dấu trước khi gửi: gửi hỏng thì bỏ mốc đó, không dội lại mỗi phút.
      current.sent = { ...current.sent, [time]: dayKey(now()) };
      await store.save(role, current);
      try {
        await remind(role, current.state, time);
        reminded += 1;
      } catch (error) {
        logger.error('Không gửi được nhắc học từ:', error.message);
      }
    }
    return { reminded };
  }

  return {
    overview: (role) => serialized(() => overviewLocked(role)),
    sync: (role, state) => serialized(() => syncLocked(role, state)),
    gift: (role, body) => serialized(() => giftLocked(role, body || {})),
    tick: () => serialized(tickLocked),
    sendTest: (role) => serialized(async () => ({ ok: true, sent: await remind(role, (await read(role)).state, '') }))
  };
}
