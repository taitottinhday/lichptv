// Trang điểm và vẽ mặt bám theo lưới khuôn mặt 3D: hình được vẽ sẵn trên "da phẳng" (tọa độ UV của lưới),
// rồi WebGL dán lên 898 tam giác bám theo landmark, nên co giãn đúng theo nụ cười, chớp mắt, quay đầu.
import { FACE_TRIANGLES, FACE_UV } from './face-mesh-data.js';
import { scaleRing, tracePath } from './face-effects.js';

export const TEXTURE_SIZE = 1024;
const S = TEXTURE_SIZE;
const TAU = Math.PI * 2;

const at = (index) => ({ x: FACE_UV[index * 2] * S, y: FACE_UV[index * 2 + 1] * S });
const ring = (indexes) => indexes.map(at);
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const noise = (index, salt = 1) => {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
};

const LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const MOUTH = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
const EYE = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
const LID_TOP = [33, 246, 161, 160, 159, 158, 157, 173, 133];
const BROW = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];

/** Vẽ nửa trái rồi lật sang nửa phải (lưới chuẩn đối xứng). */
function mirrored(ctx, draw) {
  draw(ctx, 1);
  ctx.save();
  ctx.translate(S, 0);
  ctx.scale(-1, 1);
  draw(ctx, -1);
  ctx.restore();
}

/** Tô mềm viền: vẽ hình ra ngoài khung rồi chỉ lấy bóng mờ của nó (Safari không có ctx.filter). */
function soft(ctx, color, blur, path) {
  ctx.save();
  const scale = ctx.getTransform().a; // âm khi đang vẽ nửa lật
  ctx.shadowColor = color;
  ctx.shadowBlur = blur * Math.abs(scale);
  ctx.shadowOffsetX = S * 3; // bóng tính theo điểm ảnh thật, không theo phép biến đổi
  ctx.translate(-S * 3 / scale, 0);
  ctx.beginPath();
  path(ctx);
  ctx.fillStyle = '#000';
  ctx.fill('evenodd');
  ctx.restore();
}

function glow(ctx, center, rx, ry, rgb, alpha) {
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(${rgb},${alpha})`);
  gradient.addColorStop(0.55, `rgba(${rgb},${alpha * 0.55})`);
  gradient.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function line(ctx, points, width, color) {
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** Chừa mắt và lòng miệng ra khỏi lớp sơn. */
function cutOpenings(ctx, eyeScale = 1.04) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  mirrored(ctx, () => {
    ctx.beginPath();
    tracePath(ctx, scaleRing(ring(EYE), eyeScale, eyeScale * 1.1));
    ctx.fill();
  });
  ctx.beginPath();
  tracePath(ctx, ring(MOUTH));
  ctx.fill();
  ctx.restore();
}

function lips(ctx, color, blur = 7) {
  soft(ctx, color, blur, () => { tracePath(ctx, scaleRing(ring(LIPS), 0.99, 0.98)); tracePath(ctx, ring(MOUTH)); });
}

function eyeshadow(ctx, color, lift, blur = 26) {
  mirrored(ctx, () => {
    const lid = ring(LID_TOP);
    const top = [mix(at(133), at(55), lift * 0.85), mix(at(159), at(52), lift), mix(at(33), at(46), lift)];
    soft(ctx, color, blur, () => tracePath(ctx, [...lid, ...top, mix(at(33), at(46), 0.1)]));
  });
}

function eyeliner(ctx, width, wing) {
  mirrored(ctx, () => {
    const lid = ring(LID_TOP);
    const tail = { x: at(33).x - wing, y: at(33).y - wing * 0.55 };
    line(ctx, [tail, ...lid], width, 'rgba(25,12,20,.92)');
    lid.slice(0, 6).forEach((p, i) => {
      const length = 26 - i * 2.4;
      line(ctx, [p, { x: p.x - length * (0.75 - i * 0.12), y: p.y - length }], width * 0.34, 'rgba(25,12,20,.8)');
    });
  });
}

const BRIDGE = [168, 6, 197, 195, 5];

function highlights(ctx, strength = 1) {
  BRIDGE.forEach((index) => glow(ctx, at(index), 16, 34, '255,240,232', 0.42 * strength));
  glow(ctx, at(4), 26, 22, '255,240,232', 0.55 * strength);
  mirrored(ctx, () => {
    glow(ctx, mix(at(117), at(116), 0.4), 74, 30, '255,232,226', 0.55 * strength);
    glow(ctx, at(133), 20, 18, '255,245,238', 0.6 * strength);
  });
  glow(ctx, mix(at(0), at(164), 0.35), 24, 9, '255,240,232', 0.6 * strength);
  glow(ctx, at(151), 90, 62, '255,238,230', 0.26 * strength);
  glow(ctx, at(199), 34, 24, '255,238,230', 0.3 * strength);
}

function blush(ctx, rgb, alpha, { y = 0, rx = 108, ry = 72 } = {}) {
  mirrored(ctx, () => {
    const center = mix(at(50), at(101), 0.35);
    glow(ctx, { x: center.x - 6, y: center.y + y }, rx, ry, rgb, alpha);
  });
}

function heartShape(ctx, x, y, size, color) {
  const s = size / 2;
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.85);
  ctx.bezierCurveTo(x - s * 1.5, y - s * 0.15, x - s * 0.95, y - s * 1.2, x, y - s * 0.45);
  ctx.bezierCurveTo(x + s * 0.95, y - s * 1.2, x + s * 1.5, y - s * 0.15, x, y + s * 0.85);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(x - s * 0.45, y - s * 0.35, s * 0.2, s * 0.12, -0.6, 0, TAU);
  ctx.fillStyle = 'rgba(255,255,255,.8)';
  ctx.fill();
}

// ---- Vẽ mặt ----------------------------------------------------------------------------------------------
function tigerFur(ctx) {
  const face = scaleRing(ring([10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]), 0.97);
  soft(ctx, 'rgba(255,150,30,.92)', 40, () => tracePath(ctx, face));
  glow(ctx, at(10), 210, 120, '255,196,70', 0.8);
  cutOpenings(ctx, 1.3);
}

function tigerMarks(ctx) {
  // Mõm trắng quanh mũi, miệng và trên mắt.
  soft(ctx, 'rgba(255,252,246,.95)', 34, () => tracePath(ctx, [at(197), at(205), at(207), at(214), at(169), at(152), at(394), at(434), at(427), at(425)]));
  mirrored(ctx, () => glow(ctx, mix(at(52), at(105), 0.6), 86, 42, '255,252,246', 0.95));
  const stripe = (from, mid, to, width) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = (-dy / length) * width;
    const ny = (dx / length) * width;
    ctx.beginPath();
    ctx.moveTo(from.x + nx, from.y + ny);
    ctx.quadraticCurveTo(mid.x + nx * 0.4, mid.y + ny * 0.4, to.x, to.y);
    ctx.quadraticCurveTo(mid.x - nx * 0.4, mid.y - ny * 0.4, from.x - nx, from.y - ny);
    ctx.fillStyle = '#1d1216';
    ctx.fill();
  };
  // Trán: một sọc giữa và hai cặp sọc bên.
  stripe(at(10), at(151), at(9), 24);
  mirrored(ctx, () => {
    stripe(at(67), mix(at(69), at(108), 0.5), at(107), 22);
    stripe(at(54), mix(at(68), at(104), 0.6), at(66), 19);
    stripe(at(127), mix(at(34), at(143), 0.5), at(111), 17);
    stripe(at(93), mix(at(123), at(137), 0.5), at(50), 24);
    stripe(at(132), mix(at(147), at(213), 0.3), at(205), 20);
    stripe(at(172), mix(at(135), at(172), 0.5), at(214), 15);
    // Chấm ria.
    [[206, 0.35], [92, 0.4], [165, 0.45]].forEach(([index, t]) => glow(ctx, mix(at(index), at(165), t), 9, 9, '30,16,20', 1));
    line(ctx, [...ring(LID_TOP)].reverse().concat({ x: at(33).x - 44, y: at(33).y - 30 }), 13, '#1d1216');
    line(ctx, [at(133), at(243), at(174)], 10, '#1d1216');
  });
  // Đầu mũi đen bóng và đường nhân trung.
  soft(ctx, 'rgba(40,20,26,.96)', 8, () => tracePath(ctx, [at(195), at(45), at(44), at(1), at(274), at(275)]));
  glow(ctx, mix(at(5), at(4), 0.4), 18, 10, '255,255,255', 0.7);
  line(ctx, [at(2), at(0)], 8, '#2a161c');
  cutOpenings(ctx);
}

function butterflyWings(ctx) {
  mirrored(ctx, () => {
    const inner = at(168);
    const outerTop = { x: at(54).x + 14, y: at(54).y + 26 };
    const outerLow = { x: at(123).x - 8, y: at(123).y + 46 };
    const wing = () => {
      ctx.beginPath();
      ctx.moveTo(inner.x - 4, inner.y - 6);
      ctx.bezierCurveTo(at(65).x + 40, at(105).y - 70, outerTop.x + 70, outerTop.y - 70, outerTop.x, outerTop.y);
      ctx.bezierCurveTo(at(127).x - 6, at(70).y + 60, at(143).x + 10, at(33).y + 6, at(143).x - 2, at(111).y);
      ctx.bezierCurveTo(at(127).x - 16, at(123).y - 20, outerLow.x - 26, outerLow.y + 22, outerLow.x + 34, outerLow.y + 6);
      ctx.bezierCurveTo(at(101).x + 4, outerLow.y - 6, at(120).x + 30, at(120).y + 10, inner.x - 4, inner.y + 26);
      ctx.closePath();
    };
    wing();
    const gradient = ctx.createLinearGradient(inner.x, inner.y, outerTop.x, outerLow.y);
    gradient.addColorStop(0, 'rgba(255,120,200,.55)');
    gradient.addColorStop(0.45, 'rgba(170,110,255,.9)');
    gradient.addColorStop(1, 'rgba(60,190,255,.95)');
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.lineWidth = 11;
    ctx.strokeStyle = 'rgba(34,14,48,.92)';
    ctx.stroke();
    [outerTop, outerLow, at(127), at(116)].forEach((end) => line(ctx, [mix(inner, end, 0.34), mix(inner, end, 0.9)], 4, 'rgba(34,14,48,.55)'));
    for (let i = 0; i < 9; i += 1) {
      const t = i / 8;
      const p = { x: outerTop.x + 10 + Math.sin(t * Math.PI) * -20 + t * 30, y: outerTop.y + (outerLow.y - outerTop.y) * t };
      glow(ctx, p, 11 - (i % 3) * 2.5, 11 - (i % 3) * 2.5, '255,255,255', 1);
    }
    line(ctx, [at(168), { x: at(107).x, y: at(107).y - 60 }, { x: at(66).x, y: at(67).y + 30 }], 6, 'rgba(34,14,48,.9)');
    glow(ctx, { x: at(66).x, y: at(67).y + 30 }, 13, 13, '255,120,200', 1);
  });
  cutOpenings(ctx, 1.25);
}

function galaxyClouds(ctx) {
  mirrored(ctx, () => {
    glow(ctx, mix(at(50), at(123), 0.3), 190, 140, '90,70,255', 0.85);
    glow(ctx, at(116), 130, 110, '255,60,190', 0.7);
    glow(ctx, at(105), 140, 90, '40,190,255', 0.6);
  });
  glow(ctx, at(151), 220, 130, '140,70,255', 0.55);
  cutOpenings(ctx, 1.2);
}

function galaxyStars(ctx) {
  const spots = [50, 101, 118, 117, 123, 205, 116, 143, 36, 280, 330, 347, 346, 352, 425, 345, 372, 266, 9, 151, 108, 337, 69, 299, 6, 197];
  spots.forEach((index, i) => {
    for (let k = 0; k < 4; k += 1) {
      const seed = i * 4 + k;
      const p = { x: at(index).x + (noise(seed, 1) - 0.5) * 90, y: at(index).y + (noise(seed, 2) - 0.5) * 80 };
      const r = 2 + noise(seed, 3) * (seed % 9 === 0 ? 14 : 5);
      glow(ctx, p, r, r, '255,255,255', 1);
      if (seed % 9 === 0) { line(ctx, [{ x: p.x - r * 2, y: p.y }, { x: p.x + r * 2, y: p.y }], 2, '#fff'); line(ctx, [{ x: p.x, y: p.y - r * 2 }, { x: p.x, y: p.y + r * 2 }], 2, '#fff'); }
    }
  });
  mirrored(ctx, () => line(ctx, [at(143), at(116), at(123), at(50), at(101)], 2.5, 'rgba(255,255,255,.65)'));
  cutOpenings(ctx);
}

function paintedHearts(ctx) {
  const colors = ['#ff2d6f', '#ff6fa8', '#ff4d8d'];
  mirrored(ctx, () => {
    [[117, 62, 0, -4], [50, 96, -10, 8], [101, 48, 22, -14], [205, 38, -6, 16], [123, 42, -22, 0], [119, 30, 4, 18], [126, 26, 14, 6]].forEach(([index, size, dx, dy], i) => {
      heartShape(ctx, at(index).x + dx, at(index).y + dy, size, colors[i % colors.length]);
    });
  });
  heartShape(ctx, at(4).x, at(4).y - 8, 46, '#ff3d7c');
  [197, 5].forEach((index, i) => heartShape(ctx, at(index).x + (i ? 26 : -22), at(index).y, 22, '#ff6fa8'));
}

// ---- Danh sách: mỗi lớp có một kiểu hòa trộn riêng -------------------------------------------------------
const multiply = (paint, alpha = 1) => ({ blend: 'multiply', alpha, paint });
const screen = (paint, alpha = 1) => ({ blend: 'screen', alpha, paint });
const over = (paint, alpha = 1) => ({ blend: 'source-over', alpha, paint });

export const FACE_DESIGNS = {
  fresh: [
    multiply((ctx) => { blush(ctx, '255,118,132', 0.42); lips(ctx, 'rgba(226,74,100,.72)'); cutOpenings(ctx); }),
    screen((ctx) => highlights(ctx, 0.6))
  ],
  peach: [
    multiply((ctx) => {
      eyeshadow(ctx, 'rgba(226,128,104,.62)', 0.72);
      blush(ctx, '255,128,104', 0.6);
      glow(ctx, at(5), 44, 30, '255,128,110', 0.4);
      lips(ctx, 'rgba(232,80,72,.88)');
      cutOpenings(ctx);
    }),
    screen((ctx) => { highlights(ctx, 0.85); glow(ctx, { x: at(17).x, y: at(17).y - 24 }, 44, 10, '255,225,225', 0.8); })
  ],
  korean: [
    multiply((ctx) => {
      eyeshadow(ctx, 'rgba(214,112,128,.46)', 0.55);
      blush(ctx, '255,100,140', 0.46, { y: -30, rx: 134, ry: 80 });
      glow(ctx, at(4), 40, 30, '255,92,140', 0.3);
      // Son lòng môi: đậm giữa, nhạt dần ra viền.
      ctx.save();
      ctx.beginPath();
      tracePath(ctx, ring(LIPS));
      ctx.clip();
      glow(ctx, mix(at(13), at(14), 0.5), 92, 46, '220,20,80', 1);
      ctx.restore();
      lips(ctx, 'rgba(240,90,130,.42)');
      cutOpenings(ctx);
    }),
    screen((ctx) => {
      highlights(ctx, 1);
      // Bọng mắt cười.
      mirrored(ctx, () => soft(ctx, 'rgba(255,228,220,.6)', 9, () => tracePath(ctx, [at(33), at(24), at(23), at(22), at(133), at(112), at(26), at(31)])));
      cutOpenings(ctx, 1);
    })
  ],
  glam: [
    multiply((ctx) => {
      eyeshadow(ctx, 'rgba(96,34,92,.78)', 0.82, 30);
      mirrored(ctx, () => soft(ctx, 'rgba(120,50,100,.55)', 16, () => tracePath(ctx, [at(33), at(7), at(163), at(144), at(145), at(153), at(154), at(133), at(23), at(31)])));
      mirrored(ctx, () => glow(ctx, mix(at(132), at(205), 0.5), 120, 46, '170,100,84', 0.45));
      blush(ctx, '226,86,110', 0.42, { y: -10 });
      lips(ctx, 'rgba(182,10,52,.96)', 6);
      cutOpenings(ctx);
    }),
    over((ctx) => { eyeliner(ctx, 10, 52); cutOpenings(ctx, 0.96); }),
    screen((ctx) => {
      highlights(ctx, 0.9);
      mirrored(ctx, () => glow(ctx, mix(at(159), at(52), 0.35), 52, 18, '255,214,170', 0.75));
      glow(ctx, { x: at(17).x, y: at(17).y - 22 }, 36, 9, '255,200,210', 0.85);
      cutOpenings(ctx);
    })
  ],
  tiger: [multiply(tigerFur, 0.86), over(tigerMarks, 0.94)],
  butterfly: [over(butterflyWings, 0.9), screen((ctx) => highlights(ctx, 0.6))],
  galaxy: [multiply(galaxyClouds, 0.9), screen((ctx) => { galaxyClouds(ctx); }, 0.45), screen(galaxyStars)],
  hearts: [
    multiply((ctx) => { blush(ctx, '255,108,150', 0.55, { y: -16 }); lips(ctx, 'rgba(234,50,110,.8)'); cutOpenings(ctx); }),
    over((ctx) => { paintedHearts(ctx); cutOpenings(ctx); }, 0.94),
    screen((ctx) => highlights(ctx, 0.75))
  ]
};

export function renderLayer(layer, size = TEXTURE_SIZE) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.scale(size / S, size / S);
  layer.paint(ctx);
  return canvas;
}

/** Ảnh thu nhỏ cho nút chọn: khuôn mặt hoạt hình phẳng theo đúng bố cục UV rồi phủ lớp trang điểm lên. */
export function renderDesignThumb(ctx, size, designId) {
  const scale = size / S;
  const background = ctx.createLinearGradient(0, 0, size, size);
  background.addColorStop(0, '#e9ddff');
  background.addColorStop(1, '#ffc9dd');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, size, size);
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.scale(1.02, 1.02);
  ctx.translate(-size / 2, -size / 2);
  ctx.save();
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.ellipse(S / 2, S * 0.52, S * 0.47, S * 0.49, 0, 0, TAU);
  ctx.fillStyle = '#ffdcc6';
  ctx.fill();
  mirrored(ctx, () => {
    ctx.beginPath();
    tracePath(ctx, ring(BROW));
    ctx.fillStyle = '#7a4a3c';
    ctx.fill();
    ctx.beginPath();
    tracePath(ctx, ring(EYE));
    ctx.fillStyle = '#fff';
    ctx.fill();
    glow(ctx, mix(at(33), at(133), 0.5), 34, 34, '60,34,40', 1);
  });
  ctx.beginPath();
  tracePath(ctx, ring(LIPS));
  ctx.fillStyle = '#e9929c';
  ctx.fill();
  ctx.restore();
  for (const layer of FACE_DESIGNS[designId] || []) {
    ctx.globalCompositeOperation = layer.blend;
    ctx.globalAlpha = layer.alpha;
    ctx.drawImage(renderLayer(layer, 256), 0, 0, size, size);
  }
  ctx.restore();
}

// ---- WebGL -----------------------------------------------------------------------------------------------
const VERTEX = `
attribute vec3 aPosition;
attribute vec2 aUv;
uniform vec2 uSize;
varying vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPosition.x / uSize.x * 2.0 - 1.0, 1.0 - aPosition.y / uSize.y * 2.0, aPosition.z / uSize.x, 1.0);
}`;
const FRAGMENT = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTexture;
void main() { gl_FragColor = texture2D(uTexture, vUv); }`;

function setup(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, premultipliedAlpha: true });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const attribute = (name, size, data, usage) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    return buffer;
  };
  attribute('aUv', 2, new Float32Array(FACE_UV), gl.STATIC_DRAW);
  const positions = attribute('aPosition', 3, new Float32Array((FACE_UV.length / 2) * 3), gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(FACE_TRIANGLES), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, positions);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.enable(gl.DEPTH_TEST);
  return { gl, positions, size: gl.getUniformLocation(program, 'uSize'), textures: new Map() };
}

export function createFacePaint() {
  let canvas = null;
  let context = null;
  let failed = false;

  function textureFor(key, layer) {
    const { gl, textures } = context;
    if (!textures.has(key)) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]
        .forEach(([name, value]) => gl.texParameteri(gl.TEXTURE_2D, name, value));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, renderLayer(layer));
      textures.set(key, texture);
    }
    return textures.get(key);
  }

  return {
    /** Dán lớp trang điểm lên mọi khuôn mặt (face.mesh: x, y, z của 468 điểm theo điểm ảnh). */
    draw(ctx, faces, designId, strength = 1) {
      const layers = FACE_DESIGNS[designId];
      const meshes = faces.map((face) => face.mesh).filter(Boolean);
      if (!layers || !meshes.length || failed || typeof document === 'undefined') return false;
      try {
        if (!context || context.gl.isContextLost()) {
          canvas = document.createElement('canvas');
          context = setup(canvas);
          if (!context) { failed = true; return false; }
        }
        const { gl, positions, size } = context;
        const { width, height } = ctx.canvas;
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        gl.viewport(0, 0, width, height);
        gl.uniform2f(size, width, height);
        layers.forEach((layer, index) => {
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          gl.bindTexture(gl.TEXTURE_2D, textureFor(`${designId}:${index}`, layer));
          gl.bindBuffer(gl.ARRAY_BUFFER, positions);
          for (const mesh of meshes) {
            gl.clear(gl.DEPTH_BUFFER_BIT);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh);
            gl.drawElements(gl.TRIANGLES, FACE_TRIANGLES.length, gl.UNSIGNED_SHORT, 0);
          }
          ctx.save();
          ctx.globalCompositeOperation = layer.blend;
          ctx.globalAlpha = layer.alpha * strength;
          ctx.drawImage(canvas, 0, 0);
          ctx.restore();
        });
        return true;
      } catch (error) {
        console.warn('Không vẽ được lớp trang điểm:', error.message);
        failed = true;
        return false;
      }
    }
  };
}
