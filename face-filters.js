// Bộ máy filter camera: nhận diện khuôn mặt (MediaPipe), vẽ filter/màu/phông lên canvas.
// Canvas này vừa là khung xem trước, vừa là nguồn video gửi sang người kia khi gọi.
import { FACE_FILTERS as ART_FILTERS, FILTER_GROUPS as ART_GROUPS, clamp } from './face-art.js';
import { EFFECT_FILTERS, EFFECT_GROUPS, RING_POINTS, drawSkinMask, mergeBeauty, warpsFor } from './face-effects.js';
import { createBeautyPass } from './beauty-gl.js';
import { createFacePaint, renderDesignThumb } from './face-paint.js';
import { createParticleSystem, createSway, drawParticles, headPose, stepSway } from './face-motion.js';

export const FILTER_GROUPS = [...EFFECT_GROUPS, ...ART_GROUPS];
export const FACE_FILTERS = [...EFFECT_FILTERS, ...ART_FILTERS].map((filter) => (
  filter.paint ? { ...filter, draw: (ctx, f) => filter.paint(ctx, f, filter.colors[0].hex) } : filter
));
// Mỗi màu của một mặt nạ là một mã riêng ("hood:red") nên bên gọi chỉ cần setFilter như bình thường.
export const FILTER_BY_ID = new Map(FACE_FILTERS.flatMap((filter) => [
  [filter.id, filter],
  ...(filter.colors || []).map((color) => [`${filter.id}:${color.id}`, { ...filter, id: `${filter.id}:${color.id}`, draw: (ctx, f) => filter.paint(ctx, f, color.hex) }])
]));

// Phải là phiên bản có thật trên CDN: bản 0.10.22 không tồn tại nên trước đây filter khuôn mặt không tải được.
const VISION_VERSION = '0.10.35';
const VISION_BUNDLE_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/vision_bundle.mjs`;
const VISION_WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;
const FACE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const SEGMENT_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

export const COLOR_LOOKS = [
  { id: 'none', label: 'Gốc', icon: '◌' },
  { id: 'smooth', label: 'Mịn da', icon: '🫧', beauty: { smooth: 0.85, whiten: 0.12, rosy: 0.1 } },
  { id: 'white', label: 'Trắng da', icon: '🤍', beauty: { smooth: 0.6, whiten: 0.62, rosy: 0.15 } },
  { id: 'rosy', label: 'Trắng hồng', icon: '🍑', beauty: { smooth: 0.7, whiten: 0.48, rosy: 0.75 } },
  { id: 'dreamy', label: 'Mơ màng', icon: '✨' },
  { id: 'warm', label: 'Ấm áp', icon: '☀️' },
  { id: 'pink', label: 'Hồng xinh', icon: '🌸' },
  { id: 'cool', label: 'Băng tuyết', icon: '❄️' },
  { id: 'film', label: 'Phim xưa', icon: '🎞️' },
  { id: 'vivid', label: 'Rực rỡ', icon: '🌈' },
  { id: 'mono', label: 'Đen trắng', icon: '◐' }
];

export const BACKGROUNDS = [
  { id: 'none', label: 'Gốc', icon: '◌' },
  { id: 'blur', label: 'Làm mờ', icon: '💧' },
  { id: 'sunset', label: 'Hoàng hôn', icon: '🌅', colors: ['#ff9a9e', '#fecf9c', '#c79bf2'] },
  { id: 'ocean', label: 'Biển', icon: '🌊', colors: ['#0f4c75', '#3282b8', '#bbe1fa'] },
  { id: 'aurora', label: 'Đêm sao', icon: '🌌', colors: ['#10162b', '#243b55', '#7f53ac'] },
  { id: 'hearts', label: 'Tim hồng', icon: '💗', colors: ['#7f1d5a', '#e83e8c', '#ffd0e6'] },
  { id: 'sakura', label: 'Hoa đào', icon: '🌸', colors: ['#ffe3ec', '#ffc2d4', '#ffeef3'] },
  { id: 'lavender', label: 'Lavender', icon: '🪻', colors: ['#654ea3', '#b88bb9', '#eaafc8'] }
];

// ---- Hình học khuôn mặt (thuần, test được) -------------------------------------------------------------

const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Tên điểm neo -> chỉ số landmark của MediaPipe Face Landmarker.
const ANCHOR_POINTS = {
  top: 10, chin: 152, left: 234, right: 454, nose: 1, mouthL: 61, mouthR: 291,
  upperLip: 13, lowerLip: 14, cheekL: 50, cheekR: 280, jawL: 172, jawR: 397
};

export function faceGeometry(landmarks, width, height, blendshapes) {
  if (!landmarks || landmarks.length < 400) return null;
  const point = (index) => ({ x: landmarks[index].x * width, y: landmarks[index].y * height });
  const eyeL = midpoint(point(33), point(133));
  const eyeR = midpoint(point(362), point(263));
  const center = midpoint(eyeL, eyeR);
  const angle = Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x);
  const unit = Math.max(distance(point(234), point(454)), distance(point(10), point(152)) * 0.74);
  if (!(unit > 4)) return null;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const local = (p) => {
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    return { x: (dx * cos + dy * sin) / unit, y: (-dx * sin + dy * cos) / unit };
  };
  const anchors = {};
  Object.entries(ANCHOR_POINTS).forEach(([name, index]) => { anchors[name] = local(point(index)); });
  anchors.eyeL = local(eyeL);
  anchors.eyeR = local(eyeR);
  anchors.mouth = midpoint(anchors.upperLip, anchors.lowerLip);
  const score = (name) => blendshapes?.categories?.find((item) => item.categoryName === name)?.score || 0;
  const lipGap = distance(anchors.upperLip, anchors.lowerLip);
  // Toàn bộ lưới 468 điểm (x, y, z theo điểm ảnh) cho lớp trang điểm 3D.
  const mesh = new Float32Array(468 * 3);
  for (let i = 0; i < 468 && i < landmarks.length; i += 1) {
    mesh[i * 3] = landmarks[i].x * width;
    mesh[i * 3 + 1] = landmarks[i].y * height;
    mesh[i * 3 + 2] = (landmarks[i].z || 0) * width;
  }
  const rings = Object.fromEntries(Object.entries(RING_POINTS).map(([name, indexes]) => [name, indexes.map((index) => local(point(index)))]));
  return {
    center,
    angle,
    unit,
    topPoint: point(10),
    anchors,
    rings,
    mouthOpen: clamp(Math.max(score('jawOpen') * 1.4, (lipGap - 0.035) / 0.12)),
    smile: clamp((score('mouthSmileLeft') + score('mouthSmileRight')) / 2),
    pucker: clamp(score('mouthPucker')),
    blink: clamp((score('eyeBlinkLeft') + score('eyeBlinkRight')) / 2),
    ...headPose(landmarks),
    mesh
  };
}

const mix = (from, to, alpha) => from + (to - from) * alpha;
const mixPoint = (from, to, alpha) => ({ x: mix(from.x, to.x, alpha), y: mix(from.y, to.y, alpha) });

// Làm mượt để filter không rung, nhưng vẫn bám kịp khi quay đầu nhanh.
export function smoothFace(previous, next) {
  if (!previous) return next;
  const motion = distance(previous.center, next.center) / next.unit;
  const alpha = clamp(0.45 + motion * 7, 0.45, 1);
  let turn = next.angle - previous.angle;
  if (turn > Math.PI) turn -= Math.PI * 2;
  if (turn < -Math.PI) turn += Math.PI * 2;
  const anchors = {};
  Object.entries(next.anchors).forEach(([name, value]) => { anchors[name] = mixPoint(previous.anchors[name] || value, value, Math.max(alpha, 0.6)); });
  return {
    center: mixPoint(previous.center, next.center, alpha),
    angle: previous.angle + turn * alpha,
    unit: mix(previous.unit, next.unit, alpha),
    topPoint: mixPoint(previous.topPoint, next.topPoint, alpha),
    anchors,
    rings: Object.fromEntries(Object.entries(next.rings || {}).map(([name, points]) => [name, points.map((value, i) => mixPoint(previous.rings?.[name]?.[i] || value, value, Math.max(alpha, 0.6)))])),
    mouthOpen: mix(previous.mouthOpen, next.mouthOpen, 0.6),
    smile: mix(previous.smile, next.smile, 0.4),
    pucker: mix(previous.pucker, next.pucker, 0.5),
    blink: next.blink, // chớp mắt rất nhanh, làm mượt là mất
    yaw: mix(previous.yaw || 0, next.yaw || 0, 0.6),
    pitch: mix(previous.pitch || 0, next.pitch || 0, 0.6),
    mesh: next.mesh && previous.mesh ? next.mesh.map((value, i) => mix(previous.mesh[i], value, Math.max(alpha, 0.65))) : next.mesh,
    sway: previous.sway
  };
}

// Ghép mặt mới với mặt của khung trước theo vị trí gần nhất (hai người không bị đổi chỗ).
export function trackFaces(previous, detected) {
  const unused = [...previous];
  return detected.map((face) => {
    let bestIndex = -1;
    let best = Infinity;
    unused.forEach((candidate, index) => {
      const gap = distance(candidate.center, face.center);
      if (gap < best && gap < face.unit * 0.9) { best = gap; bestIndex = index; }
    });
    const match = bestIndex >= 0 ? unused.splice(bestIndex, 1)[0] : null;
    return smoothFace(match, face);
  });
}

// ---- Vẽ -----------------------------------------------------------------------------------------------

// Bật ra hơi quá rồi thu về, như sticker của Instagram khi vừa chọn.
const popScale = (value) => (value >= 1 ? 1 : 1 + 2.4 * (value - 1) ** 3 + 1.4 * (value - 1) ** 2);

export function drawFilterLayers(ctx, filterId, faces, t, size, { appear = 1 } = {}) {
  const filter = FILTER_BY_ID.get(filterId);
  if (!filter) return;
  const env = { ...size, t };
  const sorted = [...faces].sort((a, b) => a.center.x - b.center.x);
  if (filter.scene) {
    ctx.save();
    filter.scene(ctx, sorted, env);
    ctx.restore();
  }
  sorted.forEach((face, index) => {
    ctx.save();
    ctx.translate(face.center.x, face.center.y);
    ctx.rotate(face.angle);
    ctx.scale(face.unit, face.unit);
    if (appear < 1) {
      const scale = 0.55 + 0.45 * popScale(appear);
      ctx.scale(scale, scale);
      ctx.globalAlpha = clamp(appear * 2.2);
    }
    filter.draw?.(ctx, {
      ...face.anchors, rings: face.rings, mouthOpen: face.mouthOpen, smile: face.smile, pucker: face.pucker,
      yaw: face.yaw || 0, pitch: face.pitch || 0, sway: face.sway?.angle || 0, px: face.unit, t, index, count: sorted.length
    });
    ctx.restore();
  });
  if (filter.overlay) {
    ctx.save();
    filter.overlay(ctx, sorted, env);
    ctx.restore();
  }
}

// Màu được làm bằng chế độ hòa trộn thay vì ctx.filter (Safari trên iPhone không hỗ trợ ctx.filter).
export function applyLook(ctx, width, height, scratch, lookId) {
  if (!lookId || lookId === 'none') return;
  ctx.save();
  const wash = (color, mode, alpha) => {
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
  };
  const soften = (alpha) => {
    scratch.width = Math.max(1, Math.round(width / 5));
    scratch.height = Math.max(1, Math.round(height / 5));
    scratch.getContext('2d').drawImage(ctx.canvas, 0, 0, scratch.width, scratch.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = alpha;
    ctx.drawImage(scratch, 0, 0, width, height);
  };
  const punch = (alpha) => {
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = alpha;
    ctx.drawImage(ctx.canvas, 0, 0);
  };
  if (lookId === 'dreamy') {
    soften(0.42);
    wash('#ffd9ec', 'screen', 0.16);
    wash('#ffffff', 'soft-light', 0.3);
  } else if (lookId === 'warm') {
    wash('#ff8a1f', 'soft-light', 0.5);
    wash('#ffd9ad', 'multiply', 0.18);
  } else if (lookId === 'pink') {
    soften(0.2);
    wash('#ff3d98', 'soft-light', 0.55);
    wash('#ffd6ea', 'screen', 0.12);
  } else if (lookId === 'cool') {
    wash('#1d7bff', 'soft-light', 0.55);
    wash('#d9ecff', 'screen', 0.08);
  } else if (lookId === 'film') {
    wash('#c59a5c', 'soft-light', 0.6);
    wash('#1d3b53', 'screen', 0.12);
    const vignette = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.35, width / 2, height / 2, Math.max(width, height) * 0.72);
    vignette.addColorStop(0, 'rgba(30,18,10,0)');
    vignette.addColorStop(1, 'rgba(30,18,10,.55)');
    wash(vignette, 'source-over', 1);
  } else if (lookId === 'vivid') {
    punch(0.65);
  } else if (lookId === 'mono') {
    wash('#000000', 'saturation', 1);
    punch(0.4);
  }
  ctx.restore();
}

export function drawBackdrop(ctx, width, height, backgroundId, t = 0) {
  const preset = BACKGROUNDS.find((item) => item.id === backgroundId);
  const colors = preset?.colors || ['#ff9a9e', '#fbc2eb'];
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  colors.forEach((color, index) => gradient.addColorStop(index / Math.max(1, colors.length - 1), color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  const seed = (i, k) => { const v = Math.sin(i * 91.7 + k * 17.3) * 9631.7; return v - Math.floor(v); };
  if (backgroundId === 'hearts' || backgroundId === 'sakura') {
    for (let i = 0; i < 26; i += 1) {
      const x = seed(i, 1) * width;
      const y = ((seed(i, 2) + t * 0.03 * (0.5 + seed(i, 3))) % 1) * height;
      const r = (0.012 + seed(i, 4) * 0.02) * width;
      ctx.beginPath();
      if (backgroundId === 'hearts') {
        ctx.moveTo(x, y + r * 0.85);
        ctx.bezierCurveTo(x - r * 1.5, y - r * 0.15, x - r * 0.95, y - r * 1.2, x, y - r * 0.45);
        ctx.bezierCurveTo(x + r * 0.95, y - r * 1.2, x + r * 1.5, y - r * 0.15, x, y + r * 0.85);
        ctx.fillStyle = 'rgba(255,255,255,.42)';
      } else {
        ctx.ellipse(x, y, r, r * 0.6, i + t, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 120, 160, .5)';
      }
      ctx.fill();
    }
  } else if (backgroundId === 'aurora') {
    for (let i = 0; i < 70; i += 1) {
      ctx.beginPath();
      ctx.arc(seed(i, 1) * width, seed(i, 2) * height, (0.0015 + seed(i, 3) * 0.003) * width, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${0.35 + 0.6 * Math.abs(Math.sin(t * 1.5 + i))})`;
      ctx.fill();
    }
  }
}

// ---- Model (tải một lần, dùng chung cho gọi video và máy ảnh) -----------------------------------------

let visionPromise;
let landmarkerPromise;
let segmenterPromise;
let lastTimestamp = 0;

// MediaPipe yêu cầu mốc thời gian tăng dần trên cùng một model, kể cả khi đổi màn hình.
function nextTimestamp() {
  lastTimestamp = Math.max(lastTimestamp + 1, performance.now());
  return lastTimestamp;
}

function loadVision() {
  visionPromise ||= (async () => {
    const vision = await import(/* @vite-ignore */ VISION_BUNDLE_URL);
    return { vision, fileset: await vision.FilesetResolver.forVisionTasks(VISION_WASM_URL) };
  })().catch((error) => { visionPromise = null; throw error; });
  return visionPromise;
}

async function createWithFallback(factory) {
  try {
    return await factory('GPU');
  } catch (error) {
    console.warn('Không chạy được model trên GPU, chuyển sang CPU:', error.message);
    return factory('CPU');
  }
}

export function loadFaceLandmarker() {
  landmarkerPromise ||= (async () => {
    const { vision, fileset } = await loadVision();
    return createWithFallback((delegate) => vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numFaces: 2,
      outputFaceBlendshapes: true,
      minFaceDetectionConfidence: 0.45,
      minFacePresenceConfidence: 0.45,
      minTrackingConfidence: 0.45
    }));
  })().catch((error) => { landmarkerPromise = null; throw error; });
  return landmarkerPromise;
}

function loadSegmenter() {
  segmenterPromise ||= (async () => {
    const { vision, fileset } = await loadVision();
    return createWithFallback((delegate) => vision.ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: SEGMENT_MODEL_URL, delegate },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false
    }));
  })().catch((error) => { segmenterPromise = null; throw error; });
  return segmenterPromise;
}

// ---- Engine --------------------------------------------------------------------------------------------

const TAP_EMITTERS = [{ from: 'head', shape: 'star', burst: 18, angle: [0, Math.PI * 2], speed: [0.3, 1], gravity: 0.6, life: [0.6, 1.2], colors: ['#fff6a8', '#ffc1e3', '#ffffff', '#b9e3ff'] }];

export function createFilterEngine({ video, canvas, maxSide = 960, onFaceCount } = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const scratch = document.createElement('canvas');
  const small = document.createElement('canvas');
  const person = document.createElement('canvas');
  const maskCanvas = document.createElement('canvas');
  const segmentInput = document.createElement('canvas');
  const skinMask = document.createElement('canvas');
  const beautyPass = createBeautyPass();
  const facePaint = createFacePaint();
  const particles = createParticleSystem();
  const state = {
    filter: 'none', look: 'none', background: 'none',
    running: false, frameRequest: 0, lastVideoTime: -1, frame: 0,
    faces: [], lastFaceAt: 0, reportedFaces: -1,
    landmarker: null, segmenter: null, detectCost: 0,
    invertMask: null, mask: null, filterSince: 0, lastRender: 0
  };

  const lookBeauty = () => COLOR_LOOKS.find((item) => item.id === state.look)?.beauty;
  const needsFaces = () => state.filter !== 'none' || state.background !== 'none' || Boolean(lookBeauty());

  /** Làm mịn, trắng hồng và bóp nắn trước khi vẽ phụ kiện lên. */
  function retouch(width, height) {
    const filter = FILTER_BY_ID.get(state.filter);
    const beauty = mergeBeauty(filter?.beauty, lookBeauty());
    const warps = warpsFor(filter, state.faces);
    if (!beauty && !warps.length) return;
    const scale = 1 / 6; // mặt nạ nhỏ rồi phóng lên thành viền mềm
    const maskWidth = Math.max(2, Math.round(width * scale));
    const maskHeight = Math.max(2, Math.round(height * scale));
    if (skinMask.width !== maskWidth || skinMask.height !== maskHeight) { skinMask.width = maskWidth; skinMask.height = maskHeight; }
    drawSkinMask(skinMask.getContext('2d'), state.faces, scale);
    const unit = state.faces[0]?.unit || width * 0.35;
    const output = beautyPass.apply(ctx.canvas, { mask: skinMask, warps, radius: Math.max(3, unit * 0.028), ...beauty });
    if (output) ctx.drawImage(output, 0, 0);
    else if (beauty) {
      // Máy không có WebGL: phủ sáng nhẹ để vẫn thấy khác.
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = 0.2 + beauty.whiten * 0.4;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  async function ensureModels() {
    const jobs = [];
    if (needsFaces() && !state.landmarker) jobs.push(loadFaceLandmarker().then((model) => { state.landmarker = model; }));
    if (state.background !== 'none' && !state.segmenter) jobs.push(loadSegmenter().then((model) => { state.segmenter = model; }));
    await Promise.all(jobs);
  }

  function detect(now) {
    const every = state.detectCost > 60 ? 3 : state.detectCost > 30 ? 2 : 1;
    if (state.frame % every !== 0) return;
    const started = performance.now();
    const result = state.landmarker.detectForVideo(canvas, nextTimestamp());
    state.detectCost = state.detectCost * 0.8 + (performance.now() - started) * 0.2;
    const detected = (result.faceLandmarks || [])
      .map((landmarks, index) => faceGeometry(landmarks, canvas.width, canvas.height, result.faceBlendshapes?.[index]))
      .filter(Boolean);
    if (detected.length) {
      state.faces = trackFaces(state.faces, detected);
      state.lastFaceAt = now;
    } else if (now - state.lastFaceAt > 280) {
      state.faces = [];
    }
    if (state.faces.length !== state.reportedFaces) {
      state.reportedFaces = state.faces.length;
      onFaceCount?.(state.faces.length);
    }
  }

  function segment() {
    // Tách người trên bản thu nhỏ: đủ mịn mà nhẹ máy hơn nhiều so với khung hình đầy đủ.
    segmentInput.width = 256;
    segmentInput.height = Math.max(2, Math.round((256 * canvas.height) / canvas.width));
    segmentInput.getContext('2d').drawImage(canvas, 0, 0, segmentInput.width, segmentInput.height);
    state.segmenter.segmentForVideo(segmentInput, nextTimestamp(), (result) => {
      const mask = result.confidenceMasks?.[0];
      if (!mask) return;
      const values = mask.getAsFloat32Array();
      const { width, height } = mask;
      // Tùy phiên bản model, mặt nạ có thể là "người" hoặc "nền": kiểm tra ngay giữa khuôn mặt.
      if (state.invertMask === null && state.faces.length) {
        const face = state.faces[0];
        const x = clamp(Math.round((face.center.x / canvas.width) * width), 0, width - 1);
        const y = clamp(Math.round(((face.center.y + face.unit * 0.2) / canvas.height) * height), 0, height - 1);
        state.invertMask = values[y * width + x] < 0.5;
      }
      maskCanvas.width = width;
      maskCanvas.height = height;
      const maskContext = maskCanvas.getContext('2d');
      const image = maskContext.createImageData(width, height);
      for (let i = 0; i < values.length; i += 1) {
        const value = state.invertMask ? 1 - values[i] : values[i];
        image.data[i * 4 + 3] = clamp((value - 0.3) / 0.4) * 255;
      }
      maskContext.putImageData(image, 0, 0);
      state.mask = true;
    });
  }

  function composeBackground(now) {
    const { width, height } = canvas;
    if (person.width !== width || person.height !== height) { person.width = width; person.height = height; }
    const personContext = person.getContext('2d');
    personContext.globalCompositeOperation = 'source-over';
    personContext.drawImage(video, 0, 0, width, height);
    if (state.segmenter) segment();
    if (state.background === 'blur') {
      // Làm mờ bằng thu nhỏ rồi phóng to (chạy được cả trên Safari).
      small.width = Math.max(1, Math.round(width / 22));
      small.height = Math.max(1, Math.round(height / 22));
      small.getContext('2d').drawImage(person, 0, 0, small.width, small.height);
      scratch.width = Math.max(1, Math.round(width / 6));
      scratch.height = Math.max(1, Math.round(height / 6));
      scratch.getContext('2d').drawImage(small, 0, 0, scratch.width, scratch.height);
      ctx.drawImage(scratch, 0, 0, width, height);
    } else {
      drawBackdrop(ctx, width, height, state.background, now / 1000);
    }
    personContext.globalCompositeOperation = 'destination-in';
    if (state.mask) {
      personContext.drawImage(maskCanvas, 0, 0, width, height);
    } else {
      // Chưa có model tách nền: giữ vùng bầu dục quanh khuôn mặt và thân trên.
      personContext.beginPath();
      const faces = state.faces.length ? state.faces : [{ center: { x: width / 2, y: height * 0.4 }, unit: width * 0.34 }];
      faces.forEach((face) => {
        personContext.moveTo(face.center.x + face.unit, face.center.y);
        personContext.ellipse(face.center.x, face.center.y + face.unit * 0.15, face.unit * 0.95, face.unit * 1.25, 0, 0, Math.PI * 2);
        personContext.ellipse(face.center.x, face.center.y + face.unit * 2.4, face.unit * 1.9, face.unit * 1.5, 0, 0, Math.PI * 2);
      });
      personContext.fill();
    }
    ctx.drawImage(person, 0, 0);
  }

  function render(now = performance.now()) {
    const { videoWidth, videoHeight } = video;
    if (!videoWidth || !videoHeight) return;
    const scale = Math.min(1, maxSide / Math.max(videoWidth, videoHeight));
    const width = Math.max(2, Math.round(videoWidth * scale));
    const height = Math.max(2, Math.round(videoHeight * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      state.faces = [];
      state.mask = null;
    }
    state.frame += 1;
    ctx.drawImage(video, 0, 0, width, height);
    try {
      if (needsFaces() && state.landmarker) detect(now);
      if (state.background !== 'none') composeBackground(now);
      retouch(width, height);
      applyLook(ctx, width, height, scratch, state.look);
      animate(now, width, height);
    } catch (error) {
      // Lỗi filter không được làm đứng hình: khung camera gốc đã được vẽ ở trên.
      console.warn('Filter tạm lỗi ở một khung hình:', error.message);
      state.faces = [];
    }
  }

  /** Trang điểm, phụ kiện và hạt hiệu ứng của filter đang chọn. */
  function animate(now, width, height) {
    const filter = FILTER_BY_ID.get(state.filter);
    const dt = state.lastRender ? Math.min(0.1, Math.max(0, (now - state.lastRender) / 1000)) : 0;
    state.lastRender = now;
    const appear = clamp((now - state.filterSince) / 420);
    for (const face of state.faces) {
      face.sway ||= createSway();
      stepSway(face.sway, face, dt);
    }
    if (filter?.design) facePaint.draw(ctx, state.faces, filter.design, appear);
    drawFilterLayers(ctx, state.filter, state.faces, now / 1000, { width, height }, { appear });
    particles.step(dt, filter?.emit, state.faces);
    drawParticles(ctx, particles.particles);
  }

  function loop(now) {
    if (!state.running) return;
    state.frameRequest = window.requestAnimationFrame(loop);
    if (video.readyState < 2 || video.currentTime === state.lastVideoTime) return;
    state.lastVideoTime = video.currentTime;
    render(now);
  }

  return {
    get filter() { return state.filter; },
    get look() { return state.look; },
    get background() { return state.background; },
    get faceCount() { return state.faces.length; },
    get ready() { return !needsFaces() || Boolean(state.landmarker); },
    start() {
      if (state.running) return;
      state.running = true;
      state.frameRequest = window.requestAnimationFrame(loop);
    },
    stop() {
      state.running = false;
      window.cancelAnimationFrame(state.frameRequest);
    },
    setFilter(id) {
      const next = FILTER_BY_ID.has(id) ? id : 'none';
      if (next !== state.filter) {
        // Đổi màu cùng một mặt nạ thì không bật lại hiệu ứng.
        if (next.split(':')[0] !== state.filter.split(':')[0]) { state.filterSince = performance.now(); particles.clear(); }
        state.filter = next;
      }
      state.lastVideoTime = -1;
      return ensureModels();
    },
    /** Chạm vào khung hình: bắn một chùm hiệu ứng. */
    burst() {
      const filter = FILTER_BY_ID.get(state.filter);
      if (!filter) return;
      particles.burst(filter.emit || TAP_EMITTERS, state.faces);
    },
    setLook(id) {
      state.look = COLOR_LOOKS.some((item) => item.id === id) ? id : 'none';
      state.lastVideoTime = -1;
      // Tông làm đẹp cần nhận diện khuôn mặt; chưa tải được thì vẫn làm sáng cả khung.
      return ensureModels().catch((error) => console.warn('Chưa tải được bộ nhận diện mặt:', error.message));
    },
    setBackground(id) {
      state.background = BACKGROUNDS.some((item) => item.id === id) ? id : 'none';
      state.lastVideoTime = -1;
      return ensureModels();
    },
    renderNow() { render(performance.now()); },
    // Ảnh chụp đúng như đang thấy (camera trước thì lật như soi gương).
    snapshot({ mirror = false, type = 'image/jpeg', quality = 0.9 } = {}) {
      const output = document.createElement('canvas');
      output.width = canvas.width;
      output.height = canvas.height;
      const context = output.getContext('2d');
      if (mirror) { context.translate(canvas.width, 0); context.scale(-1, 1); }
      context.drawImage(canvas, 0, 0);
      return output.toDataURL(type, quality);
    }
  };
}

// ---- Ảnh thu nhỏ cho nút chọn filter (vẽ bằng chính nét vẽ của filter trên mặt hoạt hình) -------------

function syntheticFace(x, y, unit, extra = {}) {
  const anchors = {
    top: { x: 0, y: -0.5 }, chin: { x: 0, y: 0.72 }, left: { x: -0.5, y: 0.08 }, right: { x: 0.5, y: 0.08 },
    nose: { x: 0, y: 0.27 }, mouthL: { x: -0.17, y: 0.48 }, mouthR: { x: 0.17, y: 0.48 },
    upperLip: { x: 0, y: 0.45 }, lowerLip: { x: 0, y: 0.51 }, cheekL: { x: -0.3, y: 0.24 }, cheekR: { x: 0.3, y: 0.24 },
    eyeL: { x: -0.22, y: 0 }, eyeR: { x: 0.22, y: 0 }, mouth: { x: 0, y: 0.48 }
  };
  const oval = (cx, cy, rx, ry, count = 16) => Array.from({ length: count }, (_, i) => ({ x: cx + Math.cos((i / count) * Math.PI * 2 - Math.PI / 2) * rx, y: cy + Math.sin((i / count) * Math.PI * 2 - Math.PI / 2) * ry }));
  anchors.jawL = { x: -0.38, y: 0.48 };
  anchors.jawR = { x: 0.38, y: 0.48 };
  const rings = {
    oval: oval(0, 0.08, 0.5, 0.6), eyeL: oval(-0.22, 0, 0.085, 0.045), eyeR: oval(0.22, 0, 0.085, 0.045),
    lips: oval(0, 0.48, 0.17, 0.08), mouth: oval(0, 0.48, 0.11, 0.025), browL: oval(-0.22, -0.13, 0.11, 0.025), browR: oval(0.22, -0.13, 0.11, 0.025),
    spots: [-1, 1].flatMap((side) => [[0.3, 0.2], [0.22, 0.25], [0.37, 0.15], [0.3, 0.3], [0.16, 0.19]].map(([dx, dy]) => ({ x: side * dx, y: dy }))).concat([{ x: 0, y: 0.12 }, { x: 0, y: -0.3 }])
  };
  return { center: { x, y }, angle: 0, unit, topPoint: { x, y: y - 0.5 * unit }, anchors, rings, mouthOpen: 0, smile: 0, pucker: 0, ...extra };
}

function drawCartoonFace(ctx, face) {
  const { x, y } = face.center;
  const u = face.unit;
  ctx.beginPath();
  ctx.ellipse(x, y + 0.08 * u, 0.5 * u * (face.faceWidth || 1), 0.6 * u, 0, 0, Math.PI * 2);
  ctx.fillStyle = face.skin || '#ffd9c2';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(x, y - 0.3 * u, 0.5 * u, 0.24 * u, 0, Math.PI, Math.PI * 2);
  ctx.fillStyle = '#5a3a34';
  ctx.fill();
  [-0.22, 0.22].forEach((dx) => {
    ctx.beginPath();
    ctx.arc(x + dx * u, y, 0.05 * u * (face.eyeScale || 1), 0, Math.PI * 2);
    ctx.fillStyle = '#43252d';
    ctx.fill();
  });
  if (face.noseScale) {
    ctx.beginPath();
    ctx.ellipse(x, y + 0.24 * u, 0.06 * u * face.noseScale, 0.05 * u * face.noseScale, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f0a58e';
    ctx.fill();
  }
  ctx.beginPath();
  if (face.mouthScale) {
    ctx.ellipse(x, y + 0.45 * u, 0.12 * u * face.mouthScale, 0.07 * u * face.mouthScale, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#8a3b4d';
    ctx.fill();
  } else if (face.mouthOpen > 0.3) {
    ctx.ellipse(x, y + 0.48 * u, 0.11 * u, 0.09 * u, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#8a3b4d';
    ctx.fill();
  } else {
    ctx.arc(x, y + 0.4 * u, 0.13 * u, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.lineWidth = 0.035 * u;
    ctx.strokeStyle = '#a04658';
    ctx.stroke();
  }
}

export function renderFilterThumb(canvas, filterId) {
  const size = canvas.width;
  const ctx = canvas.getContext('2d');
  const filter = FILTER_BY_ID.get(filterId);
  if (filter?.design && filter.group !== 'beauty') { renderDesignThumb(ctx, size, filter.design); return; }
  const background = ctx.createLinearGradient(0, 0, size, size);
  const [from, to] = filter?.thumb?.backdrop || [filter?.group === 'couple' ? '#ffd1e8' : '#e9ddff', filter?.group === 'pet' ? '#ffe4c4' : '#ffc9dd'];
  background.addColorStop(0, from);
  background.addColorStop(1, to);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, size, size);
  if (!filter) return;
  const couple = filter.group === 'couple';
  const faces = couple
    ? [syntheticFace(size * 0.3, size * 0.6, size * 0.34, filter.thumb), syntheticFace(size * 0.72, size * 0.62, size * 0.34, filter.thumb)]
    : [syntheticFace(size * 0.5, size * 0.58, size * 0.52, filter.thumb)];
  faces.forEach((face) => drawCartoonFace(ctx, face));
  drawFilterLayers(ctx, filterId, faces, 1.35, { width: size, height: size });
  // Các filter làm đẹp nhìn gần giống nhau trên mặt hoạt hình: gắn thêm huy hiệu để phân biệt.
  if (filter.thumb?.badge) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${size * 0.34}px sans-serif`;
    ctx.fillText(filter.thumb.badge, size * 0.74, size * 0.24);
    ctx.restore();
  }
}
