/** Giao diện "Vườn từ": trang vườn, bài học, tra từ và cài đặt nhắc học. */
import {
  STAGES, buildOf, clozeOf, dayKey, dueIds, emptyState, entriesOfPack, exerciseFor, mergeStates, optionsFor,
  packFiles, plantSeed, recordAnswer, sameAnswer, sanitizeState, seedIds, shuffle, summarize, wordOfDay,
  dictionaryWord, foldText as fold, meaningScore, shardKey
} from './vocab-core.js';

const STORE = 'lich-vocab-v1';
const REVIEW_LIMIT = 20;
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
// Cambridge có bản quyền nên không chép nội dung; chỉ mở đúng từ trên trang của họ.
const cambridgeLink = (entry) => (/^[A-Za-z][A-Za-z' -]*$/.test(entry.w)
  ? `<a class="vc-cambridge" href="https://dictionary.cambridge.org/dictionary/english-vietnamese/${encodeURIComponent(entry.w.toLowerCase().replace(/ /g, '-'))}" target="_blank" rel="noopener noreferrer">Xem trên Cambridge ↗</a>` : '');

const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
function speak(text) {
  if (!canSpeak) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-US';
  utterance.rate = 0.9;
  window.speechSynthesis.speak(utterance);
}
const sayButton = (text, label = 'Nghe phát âm') => (canSpeak
  ? `<button type="button" class="vc-say" data-say="${escapeHtml(text)}" aria-label="${label}">🔊</button>` : '');

export function createVocabApp({ getRole, getHeaders, toast, enablePush, onUnauthorized }) {
  let root = null;
  let role = null;
  let state = emptyState();
  let partner = null;
  let manifest = null;
  let view = 'home';
  let session = null;
  let sheetId = null;
  let syncTimer = 0;
  let online = true;
  let query = '';
  let lookupTimer = 0;
  let searching = false;
  const files = new Map();
  const known = new Map(); // id -> mục từ, từ mọi file đã tải

  // ---- Dữ liệu ----------------------------------------------------------------------------------------------
  async function fetchJson(name) {
    const response = await fetch(`/vocab/${name}.json`);
    if (!response.ok) throw new Error('Không tải được kho từ.');
    return response.json();
  }
  async function loadManifest() {
    manifest ||= await fetchJson('index');
    return manifest;
  }
  async function loadFile(id) {
    if (!files.has(id)) {
      const rows = await fetchJson(id);
      files.set(id, rows);
      for (const entry of rows) if (!known.has(entry.id)) known.set(entry.id, entry);
    }
    return files.get(id);
  }
  async function loadPack(pack) {
    await loadManifest();
    const ids = packFiles(pack, manifest);
    await Promise.all(ids.map(loadFile));
    return entriesOfPack(pack, Object.fromEntries(ids.map((id) => [id, files.get(id)])));
  }
  async function loadEverything() {
    await loadManifest();
    await Promise.all([...manifest.levels, ...manifest.special].map((item) => loadFile(item.id)));
  }
  async function loadShard(key) {
    await loadManifest();
    if (manifest.dictionary?.shards.includes(key)) await loadFile(`dict/${key}`);
  }
  /** Từ trong vườn có thể thuộc gói khác gói đang học (được tặng, tự tra): tải mảnh kho lớn, chưa có thì tải các trình độ. */
  async function ensureEntries(ids) {
    const missing = () => ids.filter((id) => !known.has(id));
    const keys = new Set(missing().map(dictionaryWord).filter(Boolean).map(shardKey));
    await Promise.all([...keys].map(loadShard));
    if (missing().length) await loadEverything();
    return ids.map((id) => known.get(id)).filter(Boolean);
  }

  const localKey = () => `${STORE}:${role}`;
  function readLocal() {
    try { return sanitizeState(JSON.parse(localStorage.getItem(localKey()))); } catch { return emptyState(); }
  }
  function writeLocal() {
    try { localStorage.setItem(localKey(), JSON.stringify(state)); } catch { /* Máy đầy: tiến độ vẫn nằm trên server. */ }
  }

  async function sync({ push = true } = {}) {
    const forRole = role;
    try {
      const response = await fetch('/api/vocab/state', {
        method: push ? 'PUT' : 'GET',
        headers: getHeaders(forRole, push ? { 'Content-Type': 'application/json' } : {}),
        body: push ? JSON.stringify({ state }) : undefined,
        cache: 'no-store'
      });
      if (response.status === 401) { close(); onUnauthorized(forRole); return false; }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (forRole !== role) return false;
      state = mergeStates(state, data.state);
      partner = data.partner;
      online = true;
      writeLocal();
      return true;
    } catch {
      online = false; // Mất mạng: học tiếp, lần sau đồng bộ.
      return false;
    }
  }
  function save() {
    writeLocal();
    updateTiles();
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(() => sync(), 1200);
  }

  // ---- Ô trên trang lịch ------------------------------------------------------------------------------------
  function updateTiles() {
    const current = getRole();
    if (!current) return;
    let local = current === role ? state : null;
    if (!local) {
      try { local = sanitizeState(JSON.parse(localStorage.getItem(`${STORE}:${current}`))); } catch { local = emptyState(); }
    }
    const summary = summarize(local, Date.now());
    let text = 'Mỗi ngày vài từ, trồng dần thành vườn';
    if (summary.due) text = `${summary.due} cây đang khát nước 💧`;
    else if (summary.total) text = `${summary.total} cây trong vườn${summary.streak ? ` · 🔥 ${summary.streak} ngày` : ''}`;
    document.querySelectorAll('[data-vocab-note]').forEach((note) => { note.textContent = text; });
  }

  // ---- Khung màn hình ---------------------------------------------------------------------------------------
  function mount() {
    if (root) return;
    root = document.createElement('div');
    root.className = 'vc-app';
    root.id = 'vocabApp';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Vườn từ tiếng Anh');
    document.body.appendChild(root);
    root.addEventListener('click', onClick);
    root.addEventListener('submit', onSubmit);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
  }

  async function open(wordId = '') {
    const current = getRole();
    if (!current) { toast('Đăng nhập rồi mới vào vườn được nha.'); return; }
    mount();
    if (current !== role) { role = current; state = readLocal(); partner = null; }
    view = 'home';
    session = null;
    sheetId = null;
    root.hidden = false;
    document.body.classList.add('vc-open');
    root.innerHTML = '<p class="vc-loading">Đang mở vườn… 🌱</p>';
    try {
      await loadManifest();
      await Promise.all([sync({ push: Object.keys(state.words).length > 0 }), loadPack(state.settings.pack), loadFile('b1')]);
      await ensureEntries(Object.keys(state.words));
      if (wordId) { await ensureEntries([wordId]); sheetId = known.has(wordId) ? wordId : null; }
      render();
    } catch (error) {
      root.innerHTML = `<div class="vc-loading"><p>${escapeHtml(error.message)}</p><button type="button" class="vc-button" data-action="close">Đóng</button></div>`;
    }
  }

  function close() {
    if (!root || root.hidden) return;
    root.hidden = true;
    document.body.classList.remove('vc-open');
    if (canSpeak) window.speechSynthesis.cancel();
    updateTiles();
  }

  const header = (title, back) => `<header class="vc-top">
      <button type="button" class="vc-icon" data-action="${back ? 'home' : 'close'}" aria-label="${back ? 'Về vườn' : 'Đóng'}">${back ? '‹' : '✕'}</button>
      <h2>${title}</h2>
      <span class="vc-streak" title="Số ngày học liên tiếp">🔥 ${summarize(state, Date.now()).streak}</span>
    </header>`;

  function render() {
    if (!root || root.hidden) return;
    const scroll = root.querySelector('.vc-scroll')?.scrollTop || 0;
    const sameView = root.dataset.view === view;
    root.dataset.view = view;
    if (view === 'lesson') root.innerHTML = lessonView();
    else if (view === 'search') root.innerHTML = searchView();
    else root.innerHTML = homeView();
    if (sheetId) root.insertAdjacentHTML('beforeend', sheetView(known.get(sheetId)));
    const body = root.querySelector('.vc-scroll');
    if (body && sameView) body.scrollTop = scroll;
  }

  // ---- Trang vườn -------------------------------------------------------------------------------------------
  function packName(pack) {
    if (pack.startsWith('topic:')) return manifest.topics.find((item) => item.id === pack.slice(6))?.name || pack;
    return [...manifest.special, ...(manifest.more || [])].find((item) => item.id === pack)?.name || `Trình độ ${pack.toUpperCase()}`;
  }

  function packRows() {
    const ids = packFiles(state.settings.pack, manifest);
    return entriesOfPack(state.settings.pack, Object.fromEntries(ids.map((id) => [id, files.get(id) || []])));
  }
  const freshEntries = () => packRows().filter((entry) => !state.words[entry.id]);
  const dictionarySize = () => manifest.levels.reduce((sum, level) => sum + level.count, 0) + (manifest.dictionary?.count || 0);

  function homeView() {
    const now = Date.now();
    const summary = summarize(state, now);
    const percent = Math.min(100, Math.round((summary.todayXp / summary.goal) * 100));
    const newCount = Math.min(state.settings.newPerSession, summary.seeds + freshEntries().length);
    const daily = wordOfDay(files.get('b1') || [], now);
    const plants = Object.entries(state.words)
      .filter(([id]) => known.has(id))
      .sort((a, b) => b[1].t - a[1].t)
      .slice(0, 60)
      .map(([id, word]) => {
        const thirsty = word.s > 0 && word.due <= now;
        return `<button type="button" class="vc-plant${thirsty ? ' is-thirsty' : ''}" data-action="word" data-id="${escapeHtml(id)}">
          <span aria-hidden="true">${STAGES[word.s].icon}${thirsty ? '<i>💧</i>' : ''}</span><small>${escapeHtml(known.get(id).w)}</small>${word.from && word.s === 0 ? '<b aria-label="Được tặng">🎁</b>' : ''}
        </button>`;
      }).join('');
    const chip = (id, label) => `<button type="button" class="vc-chip${state.settings.pack === id ? ' is-on' : ''}" data-action="pack" data-pack="${id}">${label}</button>`;
    return `${header('🌱 Vườn từ', false)}
    <div class="vc-scroll">
      ${online ? '' : '<p class="vc-offline">Đang mất mạng: bạn vẫn học được, tiến độ sẽ đồng bộ sau.</p>'}
      <section class="vc-card vc-today">
        <div class="vc-ring" style="--p:${percent}"><strong>${summary.todayXp}</strong><small>/ ${summary.goal} điểm</small></div>
        <div>
          <h3>${percent >= 100 ? 'Đủ mục tiêu hôm nay rồi! 🎉' : 'Hôm nay'}</h3>
          <p>${summary.total} cây trong vườn · ${summary.due} đang khát</p>
        </div>
      </section>
      <div class="vc-actions">
        <button type="button" class="vc-button vc-water" data-action="review" ${summary.total > summary.seeds ? '' : 'disabled'}>💧 ${summary.due ? `Tưới vườn (${summary.due})` : 'Ôn thêm'}</button>
        <button type="button" class="vc-button" data-action="learn" ${newCount ? '' : 'disabled'}>🌰 Gieo ${newCount} hạt mới</button>
      </div>
      <p class="vc-packline">Đang gieo từ: <b>${escapeHtml(packName(state.settings.pack))}</b> <button type="button" class="vc-small" data-action="show-packs">Đổi gói</button></p>
      <button type="button" class="vc-searchbar" data-action="search">🔎 Tra từ trong ${dictionarySize().toLocaleString('vi-VN')} mục từ…</button>
      ${daily ? `<section class="vc-card">
        <p class="vc-kicker">TỪ CỦA HÔM NAY</p>
        <div class="vc-headword"><button type="button" class="vc-link" data-action="word" data-id="${escapeHtml(daily.id)}">${escapeHtml(daily.w)}</button> <em>${escapeHtml(daily.i || '')}</em> ${sayButton(daily.w)}</div>
        <p>${escapeHtml(daily.m)}</p>
        ${daily.x?.[0] ? `<blockquote>${escapeHtml(daily.x[0][0])}${daily.x[0][1] ? `<small>${escapeHtml(daily.x[0][1])}</small>` : ''}</blockquote>` : ''}
      </section>` : ''}
      <section class="vc-card">
        <p class="vc-kicker">VƯỜN CỦA BẠN</p>
        <ul class="vc-stages">${STAGES.map((stage, index) => `<li><span>${stage.icon}</span><strong>${summary.stages[index]}</strong><small>${stage.name}</small></li>`).join('')}</ul>
        <div class="vc-garden">${plants || '<p class="vc-empty">Vườn còn trống. Bấm "Gieo hạt mới" để trồng cây đầu tiên nha.</p>'}</div>
      </section>
      ${partner ? `<section class="vc-card vc-partner">
        <p class="vc-kicker">VƯỜN CỦA ${escapeHtml(partner.name.toUpperCase())}</p>
        <p>🔥 ${partner.streak} ngày · ${partner.total} cây · hôm nay ${partner.todayXp}/${partner.goal} điểm</p>
        <p class="vc-partner-stages">${STAGES.map((stage, index) => (partner.stages[index] ? `${stage.icon}${partner.stages[index]}` : '')).join(' ')}</p>
        <small>Bấm vào một từ bất kỳ rồi chọn "Tặng" để gửi hạt cho ${escapeHtml(partner.name)}.</small>
      </section>` : ''}
      <section class="vc-card" id="vcPacks">
        <p class="vc-kicker">ĐANG GIEO TỪ GÓI: ${escapeHtml(packName(state.settings.pack).toUpperCase())}</p>
        <div class="vc-chips">${manifest.special.map((item) => chip(item.id, `${item.icon} ${escapeHtml(item.name)}`)).join('')}</div>
        <div class="vc-chips">${manifest.levels.map((level) => chip(level.id, `${level.name}`)).join('')}</div>
        <div class="vc-chips">${manifest.topics.map((topic) => chip(`topic:${topic.id}`, `${topic.icon} ${escapeHtml(topic.name)}`)).join('')}</div>
        <small>A1 là mới bắt đầu, C2 là rất giỏi.</small>
        <p class="vc-kicker">HỌC THÊM NỮA · TỪ HAY GẶP XẾP TRƯỚC</p>
        <div class="vc-chips">${(manifest.more || []).map((item) => chip(item.id, `${item.icon} ${escapeHtml(item.name)}`)).join('')}</div>
      </section>
      <section class="vc-card vc-settings">
        <p class="vc-kicker">CÀI ĐẶT</p>
        <label>Mỗi lần gieo <select data-setting="newPerSession">${[3, 5, 10, 15].map((n) => `<option value="${n}" ${state.settings.newPerSession === n ? 'selected' : ''}>${n} hạt</option>`).join('')}</select></label>
        <label>Mục tiêu mỗi ngày <select data-setting="goal">${[20, 50, 100, 150].map((n) => `<option value="${n}" ${state.settings.goal === n ? 'selected' : ''}>${n} điểm</option>`).join('')}</select></label>
        <label class="vc-switch"><input type="checkbox" data-setting="remindersOn" ${state.settings.remindersOn ? 'checked' : ''} /> Nhắc học bằng thông báo (kèm một từ và ví dụ)</label>
        ${state.settings.remindersOn ? `<div class="vc-times">
          ${state.settings.reminders.map((time) => `<span class="vc-time">${time}<button type="button" data-action="remove-time" data-time="${time}" aria-label="Bỏ giờ ${time}">✕</button></span>`).join('')}
          <input type="time" id="vcNewTime" aria-label="Thêm giờ nhắc" /><button type="button" class="vc-small" data-action="add-time">Thêm giờ</button>
          <button type="button" class="vc-small" data-action="test-reminder">Gửi thử cho tôi</button>
        </div>` : ''}
      </section>
      <p class="vc-credit">Nguồn từ: CEFR-J, Octanove, Wiktionary tiếng Việt, Tatoeba, ipa-dict. <a href="/vocab/ATTRIBUTION.md" target="_blank" rel="noopener">Giấy phép</a></p>
    </div>`;
  }

  // ---- Bài học ----------------------------------------------------------------------------------------------
  function distractorPool(entry) {
    // Mảnh kho tra cứu toàn chữ cùng vần và từ hiếm, không dùng làm đáp án nhiễu.
    for (const [name, rows] of files) {
      if (!name.startsWith('dict/') && rows.length >= 8 && rows.some((item) => item.id === entry.id)) return rows;
    }
    const current = packRows();
    return current.length >= 8 ? current : [...known.values()];
  }

  function makeStep(entry, type, extra = {}) {
    const step = { entry, type, done: false, ...extra };
    const pool = distractorPool(entry);
    if (type === 'meaning') step.options = optionsFor(entry, pool, 'm');
    if (['word', 'listen', 'cloze'].includes(type)) step.options = optionsFor(entry, pool, 'w');
    if (type === 'build') {
      step.build = buildOf(entry);
      step.tokens = shuffle(step.build.tokens.map((text, key) => ({ text, key })));
      step.picked = [];
    }
    return step;
  }

  const stepFor = (entry, extra) => makeStep(entry, exerciseFor(entry, state.words[entry.id]?.s || 0, { canSpeak }), extra);

  async function startLearn() {
    const count = state.settings.newPerSession;
    const seeds = await ensureEntries(seedIds(state).slice(0, count));
    await loadPack(state.settings.pack);
    const taken = new Set();
    const entries = [...seeds, ...freshEntries()].filter((entry) => {
      const word = entry.w.toLowerCase();
      if (taken.has(word)) return false;
      taken.add(word);
      return true;
    }).slice(0, count);
    if (!entries.length) { toast('Gói này bạn gieo hết rồi, chọn gói khác nha 🌷'); return; }
    const steps = [];
    for (const entry of entries) steps.push(makeStep(entry, 'intro'), makeStep(entry, 'meaning'));
    for (const entry of shuffle(entries)) steps.push(makeStep(entry, canSpeak && Math.random() < 0.5 ? 'listen' : 'word'));
    begin(steps);
  }

  async function startReview() {
    const due = dueIds(state, Date.now()).slice(0, REVIEW_LIMIT);
    const ids = due.length ? due : shuffle(Object.keys(state.words).filter((id) => state.words[id].s > 0)).slice(0, 10);
    const entries = await ensureEntries(ids);
    if (!entries.length) { toast('Vườn chưa có cây nào để tưới nha.'); return; }
    await loadPack(state.settings.pack);
    begin(entries.map((entry) => stepFor(entry)));
  }

  function begin(steps) {
    session = { steps, index: 0, answer: null, right: 0, wrong: 0, gain: 0, planted: 0 };
    view = 'lesson';
    render();
    autoSpeak();
  }

  function autoSpeak() {
    const step = session?.steps[session.index];
    if (step && !session.answer && (step.type === 'listen' || step.type === 'intro')) speak(step.entry.w);
  }

  function answer(correct) {
    const step = session.steps[session.index];
    let result = null;
    // Câu làm lại sau khi sai chỉ để nhớ, không tính lại mức cây (trừ hạt chưa nảy mầm).
    if (!step.retry || !(state.words[step.entry.id]?.s > 0)) {
      result = recordAnswer(state, step.entry.id, correct, Date.now());
      session.gain += result.gain;
      if (result.grew && result.stage === 1) session.planted += 1;
      save();
    }
    if (correct) session.right += 1;
    else {
      session.wrong += 1;
      if (!step.retry) session.steps.push(makeStep(step.entry, step.type, { retry: true }));
    }
    session.answer = { correct, result };
    step.done = true;
    if (step.type !== 'listen') speak(step.entry.w);
    render();
  }

  function next() {
    session.index += 1;
    session.answer = null;
    render();
    autoSpeak();
  }

  const exampleBlock = (entry, limit = 1) => (entry.x || []).slice(0, limit)
    .map(([english, vietnamese]) => `<blockquote>${escapeHtml(english)} ${sayButton(english, 'Nghe câu ví dụ')}${vietnamese ? `<small>${escapeHtml(vietnamese)}</small>` : ''}</blockquote>`).join('');

  function exerciseBody(step) {
    const { entry, type } = step;
    const locked = session.answer ? 'disabled' : '';
    const choices = (label) => `<div class="vc-options">${step.options.map((option) => {
      const mark = session.answer ? (option.id === entry.id ? ' is-right' : option.id === step.chosen ? ' is-wrong' : '') : '';
      return `<button type="button" class="vc-option${mark}" data-action="choose" data-id="${escapeHtml(option.id)}" ${locked}>${escapeHtml(option[label])}</button>`;
    }).join('')}</div>`;
    if (type === 'intro') {
      return `<p class="vc-kicker">HẠT MỚI${state.words[entry.id]?.from ? ' · 🎁 ĐƯỢC TẶNG' : ''}</p>
        <h3 class="vc-big">${escapeHtml(entry.w)} ${sayButton(entry.w)}</h3>
        <p class="vc-ipa">${escapeHtml(entry.i || '')} ${entry.p ? `<span>${escapeHtml(entry.p)}</span>` : ''}</p>
        <p class="vc-meaning">${escapeHtml(entry.m)}</p>
        ${entry.d?.length ? `<p class="vc-other">Nghĩa khác: ${entry.d.map(escapeHtml).join(' · ')}</p>` : ''}
        ${state.words[entry.id]?.note ? `<p class="vc-note">💌 ${escapeHtml(state.words[entry.id].note)}</p>` : ''}
        ${exampleBlock(entry, 2)}
        ${cambridgeLink(entry)}
        <button type="button" class="vc-button vc-wide" data-action="next">Đã hiểu, thử ngay</button>`;
    }
    if (type === 'meaning') return `<p class="vc-kicker">TỪ NÀY NGHĨA LÀ GÌ?</p><h3 class="vc-big">${escapeHtml(entry.w)} ${sayButton(entry.w)}</h3><p class="vc-ipa">${escapeHtml(entry.i || '')}</p>${choices('m')}`;
    if (type === 'word') return `<p class="vc-kicker">TỪ NÀO CÓ NGHĨA LÀ</p><h3 class="vc-question">${escapeHtml(entry.m)}</h3>${choices('w')}`;
    if (type === 'listen') return `<p class="vc-kicker">NGHE VÀ CHỌN TỪ ĐÚNG</p><button type="button" class="vc-listen" data-say="${escapeHtml(entry.w)}" aria-label="Nghe lại">🔊</button>${choices('w')}`;
    if (type === 'cloze') {
      const cloze = clozeOf(entry);
      return `<p class="vc-kicker">ĐIỀN VÀO CHỖ TRỐNG</p><h3 class="vc-question">${escapeHtml(cloze.before)}<u>${session.answer ? escapeHtml(cloze.answer) : '______'}</u>${escapeHtml(cloze.after)}</h3><p class="vc-other">${escapeHtml(cloze.vi || `Gợi ý: ${entry.m}`)}</p>${choices('w')}`;
    }
    if (type === 'spell') {
      return `<p class="vc-kicker">VIẾT TỪ TIẾNG ANH</p><h3 class="vc-question">${escapeHtml(entry.m)}</h3>
        <p class="vc-other">Bắt đầu bằng "<b>${escapeHtml(entry.w[0])}</b>", ${entry.w.replace(/[^A-Za-z]/g, '').length} chữ cái</p>
        <form class="vc-spell" data-form="spell"><input name="typed" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Gõ ở đây…" value="${escapeHtml(step.typed || '')}" ${locked} aria-label="Gõ từ tiếng Anh" /><button class="vc-button" ${locked}>Kiểm tra</button></form>`;
    }
    const pickedKeys = new Set(step.picked);
    return `<p class="vc-kicker">XẾP THÀNH CÂU TIẾNG ANH</p><h3 class="vc-question">${escapeHtml(step.build.vi)}</h3>
      <div class="vc-line">${step.picked.map((key) => `<button type="button" class="vc-token" data-action="unpick" data-key="${key}" ${locked}>${escapeHtml(step.build.tokens[key])}</button>`).join('')}</div>
      <div class="vc-tokens">${step.tokens.map((token) => `<button type="button" class="vc-token" data-action="pick" data-key="${token.key}" ${locked || pickedKeys.has(token.key) ? 'disabled' : ''}>${escapeHtml(token.text)}</button>`).join('')}</div>
      <button type="button" class="vc-button vc-wide" data-action="check-build" ${locked || step.picked.length !== step.build.tokens.length ? 'disabled' : ''}>Kiểm tra</button>`;
  }

  function feedback(step) {
    if (!session.answer) return '';
    const { correct, result } = session.answer;
    const { entry } = step;
    const answerText = step.type === 'build' ? step.build.sentence : `${entry.w} — ${entry.m}`;
    return `<div class="vc-feedback ${correct ? 'is-right' : 'is-wrong'}" role="status">
      <strong>${correct ? 'Đúng rồi! 🎉' : 'Chưa đúng, lát gặp lại nha'}</strong>
      <p>${escapeHtml(answerText)}</p>
      ${result?.grew ? `<p class="vc-grow">${STAGES[result.stage].icon} Cây lớn lên: ${STAGES[result.stage].name}</p>` : ''}
      ${step.type === 'cloze' || step.type === 'build' ? '' : exampleBlock(entry)}
      <button type="button" class="vc-button vc-wide" data-action="next">Tiếp</button>
    </div>`;
  }

  function lessonView() {
    const step = session.steps[session.index];
    if (!step) return summaryView();
    return `${header('Bài học', true)}
      <div class="vc-progress"><i style="width:${Math.round((session.index / session.steps.length) * 100)}%"></i></div>
      <div class="vc-scroll"><section class="vc-card vc-exercise">${exerciseBody(step)}</section>${feedback(step)}</div>`;
  }

  function summaryView() {
    const summary = summarize(state, Date.now());
    const total = session.right + session.wrong;
    return `${header('Xong rồi', true)}
      <div class="vc-scroll"><section class="vc-card vc-summary">
        <span class="vc-bloom" aria-hidden="true">${session.planted ? '🌱' : '🌷'}</span>
        <h3>${session.wrong === 0 ? 'Không sai câu nào! 🏆' : 'Vườn được chăm thêm rồi 💚'}</h3>
        <ul class="vc-stats">
          <li><strong>+${session.gain}</strong><small>điểm</small></li>
          <li><strong>${session.planted}</strong><small>cây mới</small></li>
          <li><strong>${total ? Math.round((session.right / total) * 100) : 0}%</strong><small>đúng</small></li>
          <li><strong>${summary.streak}</strong><small>ngày liên tiếp</small></li>
        </ul>
        <p>Hôm nay ${summary.todayXp}/${summary.goal} điểm</p>
        <button type="button" class="vc-button vc-wide" data-action="home">Về vườn</button>
      </section></div>`;
  }

  // ---- Tra từ ------------------------------------------------------------------------------------------------
  function searchResults() {
    const needle = fold(query.trim());
    if (needle.length < 2) return '<p class="vc-empty">Gõ từ tiếng Anh hoặc nghĩa tiếng Việt (ít nhất 2 chữ).</p>';
    const typed = query.trim().toLowerCase().normalize('NFC');
    const scored = [];
    for (const entry of known.values()) {
      const word = entry.w.toLowerCase();
      let score = word === needle ? 0 : word.startsWith(needle) ? 1 : null;
      if (score === null) {
        const meaning = meaningScore(entry, typed, !/[^\u0000-\u007f]/.test(typed));
        score = meaning !== null ? 2 + meaning : fold([entry.m, ...(entry.d || [])].join(' ; ')).includes(needle) ? 4 : word.includes(needle) ? 5 : null;
      }
      if (score !== null) scored.push([score, -(entry.f || 0), word.length, entry]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const busy = searching ? '<p class="vc-empty">Đang tìm trong kho lớn…</p>' : '';
    if (!scored.length) return busy || '<p class="vc-empty">Không thấy từ này trong kho.</p>';
    // Gói soạn riêng và kho lớn có thể cùng một mục: chỉ hiện một lần.
    const shown = new Set();
    const unique = scored.filter(([, , , entry]) => {
      const key = `${entry.w.toLowerCase()}|${entry.m}`;
      if (shown.has(key)) return false;
      shown.add(key);
      return true;
    });
    return unique.slice(0, 40).map(([, , , entry]) => `<button type="button" class="vc-result" data-action="word" data-id="${escapeHtml(entry.id)}">
      <span><strong>${escapeHtml(entry.w)}</strong> <em>${escapeHtml(entry.p)}</em><small>${escapeHtml(entry.m)}</small></span>
      <b aria-hidden="true">${state.words[entry.id] ? STAGES[state.words[entry.id].s].icon : '›'}</b></button>`).join('') + busy;
  }

  const showResults = () => { const list = root.querySelector('#vcResults'); if (list) list.innerHTML = searchResults(); };

  /** Chờ gõ xong rồi mới tra kho lớn: chữ tiếng Anh tải đúng mảnh, nghĩa tiếng Việt thì nhờ server tìm. */
  function lookup() {
    window.clearTimeout(lookupTimer);
    const typed = query.trim().toLowerCase().normalize('NFC');
    searching = typed.length >= 2;
    showResults();
    if (!searching) return;
    lookupTimer = window.setTimeout(async () => {
      try {
        const english = /^[a-z][a-z' -]*$/.test(typed);
        if (english) await loadShard(shardKey(typed));
        if (!english || ![...known.values()].some((entry) => entry.w.toLowerCase().startsWith(typed))) {
          const response = await fetch(`/api/vocab/search?q=${encodeURIComponent(typed)}`, { headers: getHeaders(role) });
          if (response.ok) for (const entry of (await response.json()).results) if (!known.has(entry.id)) known.set(entry.id, entry);
        }
      } catch { /* Mất mạng: vẫn còn kết quả từ phần đã tải. */ }
      if (typed !== query.trim().toLowerCase().normalize('NFC')) return;
      searching = false;
      showResults();
    }, 350);
  }

  function searchView() {
    return `${header('Tra từ', true)}
      <div class="vc-searchfield"><input type="search" id="vcSearch" autocomplete="off" autocapitalize="off" placeholder="resilient, kiên cường…" value="${escapeHtml(query)}" aria-label="Tra từ" /></div>
      <div class="vc-scroll" id="vcResults">${searchResults()}</div>`;
  }

  function sheetView(entry) {
    if (!entry) return '';
    const word = state.words[entry.id];
    return `<div class="vc-sheet-back" data-action="close-sheet">
      <section class="vc-sheet" role="dialog" aria-label="${escapeHtml(entry.w)}">
        <button type="button" class="vc-icon vc-sheet-close" data-action="close-sheet" aria-label="Đóng">✕</button>
        <h3 class="vc-big">${escapeHtml(entry.w)} ${sayButton(entry.w)}</h3>
        <p class="vc-ipa">${escapeHtml(entry.i || '')} ${entry.p ? `<span>${escapeHtml(entry.p)}</span>` : ''}</p>
        <p class="vc-meaning">${escapeHtml(entry.m)}</p>
        ${entry.d?.length ? `<p class="vc-other">Nghĩa khác: ${entry.d.map(escapeHtml).join(' · ')}</p>` : ''}
        ${word?.note ? `<p class="vc-note">💌 ${escapeHtml(word.note)}</p>` : ''}
        ${exampleBlock(entry, 2)}
        ${cambridgeLink(entry)}
        ${word ? `<p class="vc-other">${STAGES[word.s].icon} ${STAGES[word.s].name}${word.s ? ` · ôn lại ${word.due <= Date.now() ? 'ngay bây giờ' : `ngày ${dayKey(word.due).split('-').reverse().join('/')}`}` : ' · chờ gieo'}</p>`
          : `<button type="button" class="vc-button vc-wide" data-action="plant" data-id="${escapeHtml(entry.id)}">🌰 Thêm vào vườn</button>`}
        ${partner ? `<form class="vc-gift" data-form="gift" data-id="${escapeHtml(entry.id)}"><input name="note" maxlength="140" placeholder="Lời nhắn (tùy chọn)" aria-label="Lời nhắn kèm" /><button class="vc-small">🎁 Tặng ${escapeHtml(partner.name)}</button></form>` : ''}
      </section>
    </div>`;
  }

  // ---- Sự kiện -----------------------------------------------------------------------------------------------
  function changeSettings(patch) {
    state.settings = { ...state.settings, ...patch, updatedAt: Date.now() };
    state = sanitizeState(state);
    save();
    render();
  }

  async function turnOnReminders() {
    try {
      await enablePush(role);
      changeSettings({ remindersOn: true });
      toast('Đã bật nhắc học. Đến giờ sẽ có một từ gửi tới 💌');
    } catch (error) {
      toast(error.message || 'Chưa bật được thông báo.');
      render();
    }
  }

  async function testReminder() {
    await sync();
    try {
      const response = await fetch('/api/vocab/test-reminder', { method: 'POST', headers: getHeaders(role) });
      const data = await response.json().catch(() => ({}));
      toast(response.ok && data.sent ? 'Đã gửi, xem thông báo nha 🔔' : data.error || 'Máy này chưa nhận được thông báo.');
    } catch {
      toast('Mất mạng, thử lại sau nha.');
    }
  }

  async function onClick(event) {
    const say = event.target.closest('[data-say]');
    if (say) { speak(say.dataset.say); return; }
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    const { action, id } = button.dataset;
    const step = session?.steps[session.index];
    if (action === 'close-sheet') {
      if (event.target !== button && button.classList.contains('vc-sheet-back')) return;
      sheetId = null;
      render();
    } else if (action === 'close') close();
    else if (action === 'home') { view = 'home'; session = null; render(); sync().then(() => { if (view === 'home' && !sheetId) render(); }); }
    else if (action === 'learn') startLearn().catch((error) => toast(error.message));
    else if (action === 'review') startReview().catch((error) => toast(error.message));
    else if (action === 'search') {
      view = 'search';
      render();
      root.querySelector('#vcSearch')?.focus();
      loadEverything().then(() => lookup()).catch((error) => toast(error.message));
    } else if (action === 'show-packs') root.querySelector('#vcPacks')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else if (action === 'word') { await ensureEntries([id]); sheetId = id; render(); }
    else if (action === 'plant') { if (plantSeed(state, id, Date.now())) { save(); toast('Đã thêm hạt vào vườn 🌰'); render(); } }
    else if (action === 'pack') { try { await loadPack(button.dataset.pack); changeSettings({ pack: button.dataset.pack }); } catch (error) { toast(error.message); } }
    else if (action === 'choose' && !session.answer) { step.chosen = id; answer(id === step.entry.id); }
    else if (action === 'next') next();
    else if (action === 'pick') { step.picked.push(Number(button.dataset.key)); render(); }
    else if (action === 'unpick') { step.picked = step.picked.filter((key) => key !== Number(button.dataset.key)); render(); }
    else if (action === 'check-build') answer(sameAnswer(step.picked.map((key) => step.build.tokens[key]).join(' '), step.build.sentence));
    else if (action === 'remove-time') changeSettings({ reminders: state.settings.reminders.filter((time) => time !== button.dataset.time) });
    else if (action === 'add-time') {
      const time = root.querySelector('#vcNewTime')?.value;
      if (!time) toast('Chọn giờ trước đã nha.');
      else if (state.settings.reminders.length >= 6) toast('Tối đa 6 giờ nhắc mỗi ngày.');
      else changeSettings({ reminders: [...state.settings.reminders, time.slice(0, 5)] });
    } else if (action === 'test-reminder') testReminder();
  }

  async function onSubmit(event) {
    event.preventDefault();
    const form = event.target;
    if (form.dataset.form === 'spell') {
      const step = session.steps[session.index];
      step.typed = form.typed.value;
      if (!session.answer && step.typed.trim()) answer(sameAnswer(step.typed, step.entry.w));
      return;
    }
    if (form.dataset.form === 'gift') {
      try {
        const response = await fetch('/api/vocab/gift', { method: 'POST', headers: getHeaders(role, { 'Content-Type': 'application/json' }), body: JSON.stringify({ wordId: form.dataset.id, note: form.note.value }) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Chưa tặng được, thử lại sau nha.');
        toast(data.notified ? `Đã gửi hạt cho ${data.partner} 🎁` : `Hạt đã nằm trong vườn của ${data.partner} 🎁 (máy bên đó chưa bật thông báo)`);
        sheetId = null;
        render();
      } catch (error) {
        toast(error.message);
      }
    }
  }

  function onInput(event) {
    if (event.target.id !== 'vcSearch') return;
    query = event.target.value;
    lookup();
  }

  function onChange(event) {
    const name = event.target.dataset.setting;
    if (!name) return;
    if (name === 'remindersOn') {
      if (event.target.checked) turnOnReminders();
      else changeSettings({ remindersOn: false });
      return;
    }
    changeSettings({ [name]: Number(event.target.value) });
  }

  return { open, close, updateTiles, isOpen: () => Boolean(root && !root.hidden) };
}
