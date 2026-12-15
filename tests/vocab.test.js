import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  DAY, MAX_STAGE, buildOf, clozeOf,dayKey, dueIds, emptyState, exerciseFor, mergeStates, optionsFor, plantSeed, recordAnswer,
  reminderDue, reminderMessage, reminderWord, sameAnswer, sanitizeState, streakOf, wordOfDay, dictionaryWord, meaningScore, shardKey
} from '../vocab-core.js';
import { registerOfflineShellRoute } from '../offline-shell.js';
import { createMemoryVocabStore, createVocabService, createWordLibrary } from '../vocab-service.js';

const at = (text) => Date.parse(`${text}+07:00`);
const root = new URL('../public/vocab/', import.meta.url);
const load = async (name) => JSON.parse(await readFile(new URL(`${name}.json`, root), 'utf8'));
const libraryRoot = decodeURIComponent(root.pathname).replace(/^\/([A-Za-z]:)/, '$1');

test('cây lớn dần khi trả lời đúng lúc đến hạn, sai thì tụt và hỏi lại sớm', () => {
  const state = emptyState();
  let now = at('2026-12-15T08:00:00');
  assert.equal(recordAnswer(state, 'apple:n', true, now).stage, 1);
  assert.equal(dueIds(state, now).length, 0);
  // Ôn sớm không được lên mức.
  assert.equal(recordAnswer(state, 'apple:n', true, now + 60_000).stage, 1);
  for (let stage = 2; stage <= MAX_STAGE; stage += 1) {
    now = state.words['apple:n'].due;
    assert.equal(recordAnswer(state, 'apple:n', true, now).stage, stage);
  }
  const gap = state.words['apple:n'].due - now;
  now = state.words['apple:n'].due;
  recordAnswer(state, 'apple:n', true, now);
  assert.equal(state.words['apple:n'].due - now, gap * 2);
  const wrong = recordAnswer(state, 'apple:n', false, state.words['apple:n'].due);
  assert.equal(wrong.stage, MAX_STAGE - 2);
  assert.equal(state.words['apple:n'].l, 1);
});

test('hạt trả lời sai vẫn là hạt; chuỗi ngày tính theo giờ Việt Nam', () => {
  const state = emptyState();
  const now = at('2026-12-15T23:30:00');
  assert.equal(recordAnswer(state, 'tree:n', false, now).stage, 0);
  assert.equal(dayKey(now), '2026-12-15');
  assert.equal(dayKey(now + 60 * 60_000), '2026-12-16');
  assert.equal(streakOf(state.days, now), 1);
  assert.equal(streakOf(state.days, now + DAY), 1, 'hôm nay chưa học thì chuỗi hôm qua vẫn còn');
  assert.equal(streakOf(state.days, now + 2 * DAY), 0);
});

test('gộp hai máy: từ đụng sau thắng, dữ liệu lạ bị bỏ', () => {
  // Người mới chưa lưu gì: mọi cài đặt phải về mặc định.
  assert.deepEqual(sanitizeState(null), emptyState());
  const phone = emptyState();
  const laptop = emptyState();
  plantSeed(phone, 'a:n', 100);
  phone.words['a:n'] = { s: 2, due: 500, t: 100, l: 0 };
  laptop.words['a:n'] = { s: 3, due: 900, t: 200, l: 0 };
  laptop.settings = { ...laptop.settings, pack: 'b1', updatedAt: 5 };
  const merged = mergeStates(phone, laptop);
  assert.equal(merged.words['a:n'].s, 3);
  assert.equal(merged.settings.pack, 'b1');
  const dirty = sanitizeState({ words: { '<img>': { s: 1 }, 'ok:n': { s: 99, due: 'x', t: 1 } }, settings: { pack: '../../etc', reminders: ['25:00', '07:15'], goal: 7 } });
  assert.deepEqual(Object.keys(dirty.words), ['ok:n']);
  assert.equal(dirty.words['ok:n'].s, MAX_STAGE);
  assert.equal(dirty.settings.pack, 'a1');
  assert.deepEqual(dirty.settings.reminders, ['07:15']);
  assert.equal(dirty.settings.goal, 50);
});

test('nhắc đúng khung giờ, mỗi mốc một lần một ngày', () => {
  const settings = { remindersOn: true, reminders: ['08:00', '20:30'] };
  assert.equal(reminderDue(settings, {}, at('2026-12-15T07:59:00')), null);
  assert.equal(reminderDue(settings, {}, at('2026-12-15T08:05:00')), '08:00');
  assert.equal(reminderDue(settings, { '08:00': '2026-12-15' }, at('2026-12-15T08:06:00')), null);
  assert.equal(reminderDue(settings, {}, at('2026-12-15T09:00:00')), null);
  assert.equal(reminderDue({ ...settings, remindersOn: false }, {}, at('2026-12-15T08:05:00')), null);
  const entry = { id: 'calm:adj', w: 'calm', i: '/kɑm/', m: 'bình tĩnh', x: [['Stay calm.', 'Hãy bình tĩnh.']] };
  const message = reminderMessage(entry, 3);
  assert.match(message.title, /calm/);
  assert.match(message.body, /Stay calm\.[\s\S]*3 cây/);
  const state = emptyState();
  state.words['calm:adj'] = { s: 2, due: 0, t: 0, l: 0 };
  assert.equal(reminderWord(state, [{ id: 'x:n', w: 'x', m: 'y' }, entry], 10).id, 'calm:adj');
});

test('bài tập: đục lỗ đúng từ, đủ bốn lựa chọn khác nhau, gõ không phân biệt hoa thường', async () => {
  const entry = { id: 'stop:v', w: 'stop', p: 'v', m: 'dừng', x: [['The bus stopped here.', 'Xe buýt dừng ở đây.']] };
  const cloze = clozeOf(entry);
  assert.equal(cloze.answer, 'stopped');
  assert.equal(`${cloze.before}${cloze.answer}${cloze.after}`, 'The bus stopped here.');
  assert.equal(clozeOf({ w: 'cat', x: [['A category.', 'Một loại.']] }), null);
  // Câu chỉ có tiếng Anh: vẫn đục lỗ được, nhưng không dùng để xếp câu (đề bài là câu tiếng Việt).
  const englishOnly = { id: 'calm:adj', w: 'calm', p: 'adj', m: 'bình tĩnh', x: [['Please stay calm today.', '']] };
  assert.equal(clozeOf(englishOnly).answer, 'calm');
  assert.equal(buildOf(englishOnly), null);
  const pool = await load('a1');
  const options = optionsFor(pool[0], pool, 'm');
  assert.equal(options.length, 4);
  assert.equal(new Set(options.map((item) => item.m.toLowerCase())).size, 4);
  const love = { id: 'love:n', w: 'love', p: 'n', m: 'tình yêu' };
  const mixed = optionsFor(love, [love, { id: 'love:v', w: 'love', p: 'v', m: 'yêu' }, ...pool.slice(0, 20)], 'm');
  assert.ok(!mixed.some((item) => item.id === 'love:v'));
  for (let stage = 0; stage <= MAX_STAGE; stage += 1) assert.ok(exerciseFor(pool[0], stage));
  assert.ok(sameAnswer("  Don’t  STOP! ", "don't stop"));
});

test('kho từ: đủ sáu trình độ và gói riêng, mỗi mục có nghĩa và mã không trùng', async () => {
  const manifest = await load('index');
  assert.deepEqual(manifest.levels.map((level) => level.id), ['a1', 'a2', 'b1', 'b2', 'c1', 'c2']);
  const ids = new Set();
  let examples = 0;
  for (const item of [...manifest.levels, ...manifest.special]) {
    const rows = await load(item.id);
    assert.equal(rows.length, item.count, item.id);
    for (const entry of rows) {
      assert.ok(entry.id && entry.w && entry.m, `${item.id}: ${JSON.stringify(entry)}`);
      assert.ok(!ids.has(entry.id), `trùng ${entry.id}`);
      ids.add(entry.id);
      // Nghĩa không được dính ngoặc lẻ hay mã wiki còn sót.
      for (const text of [entry.m, ...(entry.d || [])]) {
        assert.equal(text.split('(').length, text.split(')').length, `${entry.id}: ${text}`);
        assert.doesNotMatch(text, /[[\]{}_|]/, `${entry.id}: ${text}`);
      }
      if (entry.x) {
        examples += 1;
        assert.ok(entry.x.every(([english]) => english), entry.id);
      }
    }
  }
  assert.ok(ids.size > 8000 && examples > 8000, `${ids.size} mục, ${examples} có ví dụ`);
  assert.ok((await load('er')).length >= 60);
  assert.ok(wordOfDay(await load('b1'), at('2026-12-15T10:00:00')).x.length);
});

test('kho tra cứu lớn: hơn trăm nghìn mục, đúng mảnh, nghĩa sạch', async () => {
  const manifest = await load('index');
  const { count, shards } = manifest.dictionary;
  assert.ok(count > 100_000, `${count} mục`);
  assert.deepEqual((await readdir(new URL('dict/', root))).map((name) => name.replace('.json', '')).sort(), [...shards].sort());
  let total = 0;
  const bad = [];
  for (const key of shards) {
    for (const entry of await load(`dict/${key}`)) {
      total += 1;
      if (shardKey(entry.w) !== key || entry.id !== `${entry.w}:${entry.p}`) bad.push(`${key}: sai chỗ ${entry.id}`);
      for (const text of [entry.m, ...(entry.d || [])]) {
        if (!text || text.split('(').length !== text.split(')').length || /[[\]{}_|]/.test(text)) bad.push(`${entry.id}: ${text}`);
      }
    }
  }
  assert.equal(total, count);
  assert.deepEqual(bad.slice(0, 10), []);
  for (const pack of manifest.more) assert.equal((await load(pack.id)).length, pack.count, pack.id);
});

test('tra kho lớn: theo mã, theo nghĩa tiếng Việt, và gói học mở rộng', async () => {
  assert.equal(shardKey('Take off'), 'ta');
  assert.equal(shardKey('a bit'), 'a_');
  assert.equal(dictionaryWord('take off:v'), 'take off');
  assert.equal(dictionaryWord('er:0:triage'), '');
  assert.equal(meaningScore({ m: 'con mèo' }, 'con mèo'), 0);
  assert.equal(meaningScore({ m: 'mèo rừng, mèo hoang' }, 'mèo'), 1);
  assert.equal(meaningScore({ m: 'méo mó' }, 'mèo'), null);
  assert.equal(meaningScore({ m: 'trốn tránh', d: ['phù du'] }, 'phù du'), 0.5, 'nghĩa phụ xếp sau nghĩa chính');
  assert.equal(meaningScore({ m: 'kiên cường' }, 'kien cuong', true), 0);

  const library = createWordLibrary(libraryRoot);
  const manifest = await load('index');
  const sample = (await load('x3'))[0];
  assert.equal((await library.find(sample.id)).w, sample.w);
  assert.equal(await library.find('khong co chu nay:v'), null);
  assert.equal(await library.find('../../package:n'), null);
  assert.equal((await library.pack('x1')).length, manifest.more.find((item) => item.id === 'x1').count);
  const found = await library.searchMeaning('phù du');
  // Server chỉ quét kho lớn; từ theo trình độ (ephemeral) máy khách tự tra.
  assert.ok(found.some((entry) => entry.w === 'fleeting'), found.map((entry) => entry.w).join(', '));
  assert.ok(found.length <= 30);
  assert.deepEqual(await library.searchMeaning('a'), []);
});

test('điện thoại không tự tải trước hơn chục MB kho từ mở rộng', async () => {
  const dist = await mkdtemp(join(tmpdir(), 'vocab-offline-'));
  try {
    await mkdir(join(dist, 'vocab', 'dict'), { recursive: true });
    for (const name of ['index.json', 'a1.json', 'pv.json', 'x1.json', 'phrasal.json', 'idiom.json', 'dict/ta.json']) {
      await writeFile(join(dist, 'vocab', name), '[]');
    }
    let handler;
    registerOfflineShellRoute({ get: (_path, fn) => { handler = fn; } }, dist);
    let body;
    await handler({}, { set() { return this; }, json(value) { body = value; } });
    assert.deepEqual(body.files.sort(), ['/vocab/a1.json', '/vocab/index.json', '/vocab/pv.json']);
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});

test('server: đồng bộ, xem vườn người kia, tặng hạt và nhắc học', async () => {
  let clock = at('2026-12-15T07:00:00');
  const pushes = [];
  const service = createVocabService({
    store: createMemoryVocabStore(),
    library: createWordLibrary(libraryRoot),
    sendPush: async (role, payload) => { pushes.push({ role, payload }); return 1; },
    now: () => clock
  });
  const [first] = await load('love');
  const gift = await service.gift('admin', { wordId: first.id, note: 'nhớ em' });
  assert.equal(gift.ok, true);
  assert.equal(pushes[0].role, 'vy');
  assert.equal((await service.gift('admin', { wordId: first.id })).code, 'ALREADY_PLANTED');
  assert.equal((await service.gift('admin', { wordId: 'khong-co' })).code, 'WORD_NOT_FOUND');
  const mine = await service.overview('vy');
  assert.equal(mine.state.words[first.id].from, 'admin');
  assert.equal(mine.partner.name, 'Anh');

  const state = mine.state;
  state.settings = { ...state.settings, remindersOn: true, reminders: ['07:00'], pack: 'topic:food', updatedAt: clock };
  await service.sync('vy', state);
  assert.equal((await service.overview('admin')).partner.total, 1);
  pushes.length = 0;
  assert.equal((await service.tick()).reminded, 1);
  assert.equal((await service.tick()).reminded, 0);
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].payload.url, /section=vocab&word=/);
  clock += DAY;
  assert.equal((await service.tick()).reminded, 1);
});
