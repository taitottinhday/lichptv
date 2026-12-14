/**
 * Âm thanh của phòng karaoke: đổi tông, nhịp nhanh chậm, mic dùng chung cho chấm điểm và vang.
 *
 * Chưa đụng tới đổi tông hay vang thì thẻ <audio> phát thẳng như cũ. Chỉ khi cần mới đưa nhạc qua Web Audio
 * (đã đưa vào thì ở luôn đó, trình duyệt không cho rút ra).
 */

export const KEY_LIMIT = 6; // nửa cung mỗi phía, xa hơn nữa nhạc méo nghe rõ
export const TEMPO_MIN = 0.8;
export const TEMPO_MAX = 1.2;
export const TEMPO_STEP = 0.05;
export const VOCAL_MODES = ['off', 'guide', 'full'];

const TUNE_KEY = 'lichptv-karaoke-tune'; // tông và nhịp nhớ riêng từng bài
const VOCAL_KEY = 'lichptv-karaoke-vocal';

export function clampKey(value) {
  const key = Math.round(Number(value));
  return Number.isFinite(key) ? Math.max(-KEY_LIMIT, Math.min(KEY_LIMIT, key)) || 0 : 0;
}

export function clampTempo(value) {
  const tempo = Number(value);
  if (!Number.isFinite(tempo) || tempo <= 0) return 1;
  const limited = Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, tempo));
  return Math.round(limited * 20) / 20;
}

export function keyLabel(value) {
  const key = clampKey(value);
  return key ? `${key > 0 ? '+' : '−'}${Math.abs(key)}` : 'Gốc';
}

export function tempoLabel(value) {
  const tempo = clampTempo(value);
  return tempo === 1 ? 'Gốc' : `${Math.round(tempo * 100)}%`;
}

function readAll(storage) {
  try {
    const all = JSON.parse(storage.getItem(TUNE_KEY) || '{}');
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

export function readTune(songId, storage = globalThis.localStorage) {
  const saved = readAll(storage)[songId];
  return { key: clampKey(saved?.key), tempo: clampTempo(saved?.tempo) };
}

export function saveTune(songId, tune, storage = globalThis.localStorage) {
  const all = readAll(storage);
  const key = clampKey(tune.key);
  const tempo = clampTempo(tune.tempo);
  if (!key && tempo === 1) delete all[songId];
  else all[songId] = { key, tempo };
  try { storage.setItem(TUNE_KEY, JSON.stringify(all)); } catch { /* Không lưu được thì chỉ giữ trong lần này. */ }
}

/** "Bản gốc" chỉ để nghe mẫu một lúc nên không nhớ; lần sau vào phòng vẫn là beat hoặc giọng dẫn. */
export function readVocalMode(storage = globalThis.localStorage) {
  try {
    return storage.getItem(VOCAL_KEY) === 'guide' ? 'guide' : 'off';
  } catch {
    return 'off';
  }
}

export function saveVocalMode(mode, storage = globalThis.localStorage) {
  if (mode === 'full') return;
  try { storage.setItem(VOCAL_KEY, mode === 'guide' ? 'guide' : 'off'); } catch { /* Không sao. */ }
}

/** iPhone: 'playback' để nút gạt im lặng không tắt tiếng Web Audio; dùng mic thì phải là 'play-and-record'. */
function setAudioSession(type) {
  try {
    if (globalThis.navigator?.audioSession) globalThis.navigator.audioSession.type = type;
  } catch { /* Trình duyệt không hỗ trợ. */ }
}

/** Thư viện đổi tông (signalsmith-stretch, MIT) chỉ tải khi có người bấm đổi tông lần đầu. */
async function createStretchNode(context) {
  const { default: url } = await import('./node_modules/signalsmith-stretch/SignalsmithStretch.mjs?url');
  const { default: SignalsmithStretch } = await import(/* @vite-ignore */ url);
  SignalsmithStretch.moduleUrl = url; // nạp thẳng file gốc vào AudioWorklet, không qua bước nén mã
  return SignalsmithStretch(context);
}

/** Tiếng phòng hát: đuôi vang 1,6 giây tự tạo, khỏi cần file. */
function roomImpulse(context, seconds = 1.6) {
  const length = Math.round(context.sampleRate * seconds);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < length; index += 1) data[index] = (Math.random() * 2 - 1) * (1 - index / length) ** 3;
  }
  return buffer;
}

/** Chuỗi xử lý mic kiểu dàn karaoke: cắt ù, nén cho đều, rồi nhại (echo) và vang (reverb). */
export function buildEchoChain(context, input, { level = 1, amount = 0.45 } = {}) {
  const node = (type, settings = {}) => {
    const created = context[`create${type}`]();
    Object.entries(settings).forEach(([name, value]) => {
      if (created[name] instanceof globalThis.AudioParam) created[name].value = value;
      else created[name] = value;
    });
    return created;
  };
  const rumble = node('BiquadFilter', { type: 'highpass', frequency: 110 });
  const compressor = node('DynamicsCompressor', { threshold: -20, ratio: 3, attack: 0.005, release: 0.18 });
  const voice = node('Gain', { gain: level });
  const delay = context.createDelay(1);
  delay.delayTime.value = 0.19;
  const feedback = node('Gain', { gain: 0.34 });
  const damping = node('BiquadFilter', { type: 'lowpass', frequency: 3200 });
  const reverb = node('Convolver');
  reverb.buffer = roomImpulse(context);
  const reverbGain = node('Gain', { gain: 0.5 });
  const wet = node('Gain', { gain: amount });

  input.connect(rumble).connect(compressor).connect(voice);
  voice.connect(context.destination); // giọng thật
  voice.connect(delay).connect(damping).connect(feedback).connect(delay);
  damping.connect(wet);
  voice.connect(reverb).connect(reverbGain).connect(wet);
  wet.connect(context.destination);

  const nodes = [rumble, compressor, voice, delay, feedback, damping, reverb, reverbGain, wet];
  return {
    setAmount: (value) => { wet.gain.value = value; },
    setLevel: (value) => { voice.gain.value = value; },
    stop: () => { input.disconnect(); nodes.forEach((item) => item.disconnect()); }
  };
}

/**
 * @param {object} options
 * @param {HTMLAudioElement} options.audio  thẻ phát nhạc của phòng karaoke
 */
export function createKaraokeSound({ audio, loadStretch = createStretchNode }) {
  let context = null;
  let source = null; // nhạc đã đưa qua Web Audio
  let music = null;
  let stretch = null;
  let stretchLoading = null;
  let stretchDelay = 0;
  let key = 0;
  let keyRequest = 0;
  let musicLevel = 1;
  let mic = null; // { stream, raw }
  let micQueue = Promise.resolve(); // mở mic lần lượt, không để hai lần mở đè lên nhau
  const micUsers = new Set();
  const micListeners = new Set();
  let echo = null;
  let echoRequest = 0;
  const echoSettings = { level: 1, amount: 0.45 };

  function ensureContext() {
    if (!context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('Trình duyệt này chưa xử lý được âm thanh.');
      context = new AudioContextClass({ latencyHint: 'interactive' });
    }
    if (context.state !== 'running') context.resume().catch(() => {});
    return context;
  }

  /** Chỉ đưa nhạc qua Web Audio khi context chạy thật, không thì nhạc câm luôn. */
  async function running() {
    ensureContext();
    if (context.state === 'running') return true;
    await Promise.race([context.resume().catch(() => {}), new Promise((done) => setTimeout(done, 700))]);
    return context.state === 'running';
  }

  function session() {
    if (mic) setAudioSession('play-and-record');
    else if (source) setAudioSession('playback');
  }

  function wire() {
    if (!source) {
      source = context.createMediaElementSource(audio);
      music = context.createGain();
      music.connect(context.destination);
      session();
    }
    music.gain.value = musicLevel;
    source.disconnect();
    stretch?.disconnect();
    if (key && stretch) source.connect(stretch).connect(music);
    else source.connect(music);
  }

  /** Đổi tông (nửa cung). Chưa áp dụng được (chưa chạm màn hình, trình duyệt cũ…) thì phát tông gốc, trả về false. */
  async function setKey(value) {
    const wanted = clampKey(value);
    const request = ++keyRequest;
    if (!wanted) {
      key = 0;
      if (source) wire();
      await stretch?.schedule({ active: false });
      return true;
    }
    const original = () => { // không để tông của bài trước dính sang bài này
      if (request !== keyRequest) return;
      key = 0;
      if (source) wire();
    };
    if (!await running() || !context.audioWorklet) { original(); return false; }
    if (!stretch) {
      stretchLoading ||= loadStretch(context).then(async (node) => {
        stretchDelay = Number(await node.latency()) || 0;
        return node;
      }).catch((error) => { stretchLoading = null; throw error; });
      try {
        stretch = await stretchLoading;
      } catch (error) {
        original();
        throw error;
      }
    }
    if (request !== keyRequest) return true; // đã bấm tiếp trong lúc chờ
    key = wanted;
    await stretch.schedule({ active: true, semitones: wanted });
    wire();
    return true;
  }

  // ---- Mic dùng chung ------------------------------------------------------------------------------------
  /** `raw`: giữ nguyên giọng (vang qua tai nghe); không thì để máy lọc tiếng beat lọt vào (chấm điểm). */
  async function openMic(user, raw) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Trình duyệt này chưa dùng được mic.');
    ensureContext();
    if (!mic || (raw && !mic.raw)) {
      setAudioSession('play-and-record');
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: !raw, noiseSuppression: !raw, autoGainControl: !raw }
        });
      } catch (error) {
        setAudioSession(mic ? 'play-and-record' : source ? 'playback' : 'auto'); // bị từ chối thì trả lại như cũ
        throw error;
      }
      const old = mic;
      mic = { stream, raw };
      micListeners.forEach((listener) => listener(stream));
      old?.stream.getTracks().forEach((track) => track.stop());
    }
    micUsers.add(user);
    return mic.stream;
  }

  function takeMic(user, { raw = false } = {}) {
    const opened = micQueue.then(() => openMic(user, raw));
    micQueue = opened.catch(() => {});
    return opened;
  }

  function dropMic(user) {
    micUsers.delete(user);
    if (micUsers.size || !mic) return;
    mic.stream.getTracks().forEach((track) => track.stop());
    mic = null;
    setAudioSession(source ? 'playback' : 'auto');
  }

  function stopEcho() {
    echoRequest += 1;
    echo?.chain.stop();
    echo = null;
    dropMic('echo');
  }

  function connectEcho(stream) {
    echo?.chain.stop();
    echo = { chain: buildEchoChain(context, context.createMediaStreamSource(stream), echoSettings) };
  }

  async function startEcho() {
    const request = ++echoRequest;
    const ready = running(); // gọi ngay trong thao tác chạm
    const stream = await takeMic('echo', { raw: true });
    await ready;
    // iPhone có thể tạm ngắt context khi đổi sang chế độ thu âm, nên kiểm tra lại sau khi có mic.
    if (!await running() || request !== echoRequest) {
      if (!echo) dropMic('echo'); // đã rời phòng hoặc đã tắt trong lúc chờ quyền: đừng để mic mở
      return false;
    }
    wire(); // nhạc đi chung đường để chỉnh được to nhỏ, kể cả trên iPhone
    connectEcho(stream);
    return true;
  }

  const hasWebAudio = () => Boolean(globalThis.AudioContext || globalThis.webkitAudioContext);

  return {
    ensureContext,
    /** Trình duyệt có đổi được tông / dùng được vang mic không; không thì khóa nút thay vì báo lỗi. */
    get canShift() { return hasWebAudio() && Boolean(globalThis.AudioWorkletNode); },
    get canEcho() { return hasWebAudio() && Boolean(globalThis.navigator?.mediaDevices?.getUserMedia); },
    unlock: () => { try { ensureContext(); } catch { /* Không đổi được tông thì vẫn hát bình thường. */ } },
    resume: () => { if (context && context.state !== 'running') context.resume().catch(() => {}); },
    get context() { return context; },
    get key() { return key; },
    /** Số giây tiếng nhạc bị trễ do đổi tông, tính theo thời gian của bài. */
    get delay() { return key && stretch ? stretchDelay * (audio.playbackRate || 1) : 0; },
    setKey,
    setTempo(value) {
      const tempo = clampTempo(value);
      audio.preservesPitch = true;
      audio.webkitPreservesPitch = true;
      audio.defaultPlaybackRate = tempo; // load() bài mới sẽ trả nhịp về giá trị này
      audio.playbackRate = tempo;
    },
    takeMic,
    dropMic,
    onMicChange(listener) { micListeners.add(listener); return () => micListeners.delete(listener); },
    startEcho,
    stopEcho,
    get echoOn() { return Boolean(echo); },
    setEcho({ level, amount } = {}) {
      if (Number.isFinite(level)) { echoSettings.level = level; echo?.chain.setLevel(level); }
      if (Number.isFinite(amount)) { echoSettings.amount = amount; echo?.chain.setAmount(amount); }
    },
    setMusicLevel(value) {
      musicLevel = value;
      if (music) music.gain.value = value;
    },
    /** Rời phòng karaoke: tắt mic, trả lại chế độ âm thanh bình thường cho app. */
    leave() {
      stopEcho();
      micUsers.clear();
      mic?.stream.getTracks().forEach((track) => track.stop());
      mic = null;
      setAudioSession('auto');
    },
    /** Vào lại phòng. */
    enter: session
  };
}
