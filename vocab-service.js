/**
 * Phần server của "Vườn từ": lưu tiến độ từng người, cho xem vườn của người kia, tặng hạt và nhắc học.
 * Kho lưu trữ, gửi push và đồng hồ được truyền vào để kiểm thử không cần database.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ROLES, dueIds, emptyState, entriesOfPack, mergeStates, packFiles, plantSeed, reminderDue, reminderMessage,
  reminderWord, sanitizeState, summarize, dayKey, dictionaryWord, meaningScore, shardKey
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
  async function fileIds(withMore = false) {
    const index = await manifest();
    return [...index.levels, ...index.special, ...(withMore ? index.more || [] : [])].map((item) => item.id);
  }
  const shardKeys = async () => (await manifest()).dictionary?.shards || [];
  async function pack(name) {
    const index = await manifest();
    const known = await fileIds(true);
    const files = packFiles(name, index).filter((file) => known.includes(file));
    const rows = Object.fromEntries(await Promise.all(files.map(async (file) => [file, await read(file)])));
    return entriesOfPack(name, rows);
  }
  async function find(id) {
    for (const file of await fileIds()) {
      const found = (await read(file)).find((entry) => entry.id === id);
      if (found) return found;
    }
    const word = dictionaryWord(id);
    const key = word && shardKey(word);
    if (!key || !(await shardKeys()).includes(key)) return null;
    return (await read(`dict/${key}`)).find((entry) => entry.id === id) || null;
  }
  // Quét lần lượt từng mảnh và không giữ lại trong bộ nhớ; mỗi lúc chỉ một lượt quét.
  let scanning = Promise.resolve();
  async function scan(needle, fold, limit) {
    const found = [];
    const keys = await shardKeys();
    for (let start = 0; start < keys.length; start += 16) {
      const shards = await Promise.all(keys.slice(start, start + 16).map((key) => readFile(join(root, 'dict', `${key}.json`), 'utf8')));
      for (const shard of shards) {
        for (const entry of JSON.parse(shard)) {
          const score = meaningScore(entry, needle, fold);
          if (score !== null) found.push([score, -(entry.f || 0), entry.w.length, entry]);
        }
      }
    }
    found.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    return found.slice(0, limit).map((row) => row[3]);
  }
  function searchMeaning(query, limit = 30) {
    const needle = String(query).trim().toLowerCase().normalize('NFC');
    if (needle.length < 2 || needle.length > 60) return Promise.resolve([]);
    const run = scanning.then(() => scan(needle, !/[^\u0000-\u007f]/.test(needle), limit));
    scanning = run.catch(() => {});
    return run;
  }
  return { pack, find, searchMeaning };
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
    search: async (query) => ({ ok: true, results: await library.searchMeaning(query) }),
    sendTest: (role) => serialized(async () => ({ ok: true, sent: await remind(role, (await read(role)).state, '') }))
  };
}
