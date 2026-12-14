// Filter kiểu Messenger / Instagram: làm đẹp, mặt nạ nhiều màu, đốm sáng và biến hình.
// Vẽ theo cùng "hệ tọa độ khuôn mặt" với face-art.js (gốc giữa hai mắt, 1 đơn vị = bề ngang mặt),
// nhưng bám theo viền thật của mặt, mắt, môi (f.rings) chứ không chỉ vài điểm neo.
const TAU = Math.PI * 2;
const noise = (index, salt = 1) => {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
};

// Chỉ số landmark của MediaPipe Face Landmarker cho từng đường viền.
export const RING_POINTS = {
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  eyeL: [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7],
  eyeR: [362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382],
  lips: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146],
  mouth: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95],
  browL: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  browR: [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
  spots: [50, 101, 118, 117, 123, 205, 36, 147, 280, 330, 347, 346, 352, 425, 266, 376, 6, 197, 195, 5, 151, 9, 108, 337]
};

const centroid = (points) => points.reduce((sum, p) => ({ x: sum.x + p.x / points.length, y: sum.y + p.y / points.length }), { x: 0, y: 0 });

export const scaleRing = (points, sx, sy = sx) => {
  const c = centroid(points);
  return points.map((p) => ({ x: c.x + (p.x - c.x) * sx, y: c.y + (p.y - c.y) * sy }));
};

/** Đường cong khép kín mềm đi qua các điểm (nối trung điểm). Không tự gọi beginPath để ghép nhiều lỗ. */
export function tracePath(ctx, points) {
  if (!points?.length) return;
  const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const start = middle(points[points.length - 1], points[0]);
  ctx.moveTo(start.x, start.y);
  points.forEach((point, index) => {
    const end = middle(point, points[(index + 1) % points.length]);
    ctx.quadraticCurveTo(point.x, point.y, end.x, end.y);
  });
  ctx.closePath();
}

function glowDot(ctx, x, y, radius, color, alpha) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, `rgba(255,255,255,${alpha})`);
  gradient.addColorStop(0.35, `rgba(${color},${alpha * 0.75})`);
  gradient.addColorStop(1, `rgba(${color},0)`);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function sparkleStar(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.quadraticCurveTo(x, y, x, y + radius);
  ctx.quadraticCurveTo(x, y, x - radius, y);
  ctx.quadraticCurveTo(x, y, x, y - radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function softBlush(ctx, f, alpha, color = '255,105,140') {
  [[f.cheekL, -0.02], [f.cheekR, 0.02]].forEach(([cheek, dx]) => {
    const gradient = ctx.createRadialGradient(cheek.x + dx, cheek.y, 0, cheek.x + dx, cheek.y, 0.16);
    gradient.addColorStop(0, `rgba(${color},${alpha})`);
    gradient.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(cheek.x + dx, cheek.y, 0.16, 0, TAU);
    ctx.fill();
  });
}

// ---- Làm đẹp ------------------------------------------------------------------------------------------
// Son, má, mắt được dán theo lưới mặt (face-paint.js); ở đây chỉ còn đốm sáng trong mắt.
function drawDoll(ctx, f) {
  [f.eyeL, f.eyeR].forEach((eye) => {
    ctx.beginPath();
    ctx.arc(eye.x + 0.022, eye.y - 0.016, 0.012, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.fill();
  });
}
function drawDewy(ctx, f) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  glowDot(ctx, f.nose.x, f.nose.y - 0.03, 0.06, '255,235,225', 0.32);
  glowDot(ctx, f.cheekL.x, f.cheekL.y - 0.07, 0.12, '255,215,220', 0.2);
  glowDot(ctx, f.cheekR.x, f.cheekR.y - 0.07, 0.12, '255,215,220', 0.2);
  glowDot(ctx, f.top.x, f.top.y + 0.14, 0.17, '255,235,230', 0.14);
  ctx.restore();
}

// ---- Đốm sáng -----------------------------------------------------------------------------------------
const GLITTER = ['255,215,120', '255,150,200', '170,215,255', '255,255,255'];

function drawGlitter(ctx, f) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  f.rings.spots.forEach((spot, i) => {
    for (let k = 0; k < 3; k += 1) {
      const seed = i * 3 + k;
      const pulse = Math.abs(Math.sin(f.t * (1.6 + noise(seed, 4) * 2.4) + noise(seed, 5) * TAU));
      const x = spot.x + (noise(seed, 1) - 0.5) * 0.11;
      const y = spot.y + (noise(seed, 2) - 0.5) * 0.09;
      glowDot(ctx, x, y, 0.008 + noise(seed, 3) * 0.014, GLITTER[seed % GLITTER.length], 0.2 + 0.8 * pulse);
      if (seed % 7 === 0 && pulse > 0.7) sparkleStar(ctx, x, y, 0.035 * pulse, 'rgba(255,255,255,.95)');
    }
  });
  ctx.restore();
}

function drawBokeh(ctx, f) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 34; i += 1) {
    const drift = (noise(i, 3) + f.t * (0.02 + noise(i, 4) * 0.035)) % 1;
    const x = (noise(i, 1) - 0.5) * 1.5 + Math.sin(f.t + i) * 0.03;
    const y = 0.85 - drift * 1.75;
    const fade = Math.sin(drift * Math.PI);
    glowDot(ctx, x, y, 0.018 + noise(i, 2) * 0.05, GLITTER[i % GLITTER.length], 0.55 * fade);
  }
  ctx.restore();
  softBlush(ctx, f, 0.25);
}

function drawGems(ctx, f) {
  [f.rings.eyeL, f.rings.eyeR].forEach((ring, side) => {
    const c = centroid(ring);
    // Nửa dưới của viền mắt, đẩy xuống má rồi đính đá to dần về đuôi mắt.
    const lower = ring.filter((p) => p.y >= c.y).sort((a, b) => (side === 0 ? b.x - a.x : a.x - b.x));
    lower.forEach((p, i) => {
      const x = c.x + (p.x - c.x) * 1.25;
      const y = p.y + 0.065 + Math.sin((i / Math.max(1, lower.length - 1)) * Math.PI) * 0.016;
      const r = 0.015 + (i / Math.max(1, lower.length - 1)) * 0.016;
      const gradient = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r);
      gradient.addColorStop(0, '#ffffff');
      gradient.addColorStop(0.55, i % 2 ? '#ffb6dd' : '#b9dcff');
      gradient.addColorStop(1, '#7d6bd8');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
      const pulse = Math.sin(f.t * 3 + i + side * 2);
      if (pulse > 0.75) sparkleStar(ctx, x, y, r * 3.2 * pulse, 'rgba(255,255,255,.95)');
    });
  });
  softBlush(ctx, f, 0.22);
}

function drawFreckles(ctx, f) {
  softBlush(ctx, f, 0.34, '240,120,100');
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  const centers = [f.cheekL, { x: f.nose.x, y: f.nose.y - 0.08 }, f.cheekR];
  centers.forEach((center, group) => {
    for (let i = 0; i < (group === 1 ? 14 : 24); i += 1) {
      const seed = group * 40 + i;
      ctx.beginPath();
      ctx.arc(center.x + (noise(seed, 1) - 0.5) * (group === 1 ? 0.18 : 0.24), center.y + (noise(seed, 2) - 0.5) * 0.11, 0.0045 + noise(seed, 3) * 0.0055, 0, TAU);
      ctx.fillStyle = `rgba(150,85,60,${0.35 + noise(seed, 4) * 0.4})`;
      ctx.fill();
    }
  });
  ctx.restore();
}

function drawStickers(ctx, f) {
  f.rings.spots.filter((_, i) => i % 2 === 0 && i < 16).forEach((spot, i) => {
    const size = 0.022 + noise(i, 2) * 0.022;
    const x = spot.x + (noise(i, 3) - 0.5) * 0.05;
    const y = spot.y + Math.sin(f.t * 2 + i) * 0.006;
    if (i % 3 === 0) {
      ctx.beginPath();
      ctx.moveTo(x, y + size * 0.8);
      ctx.bezierCurveTo(x - size * 1.5, y - size * 0.2, x - size * 0.9, y - size * 1.2, x, y - size * 0.4);
      ctx.bezierCurveTo(x + size * 0.9, y - size * 1.2, x + size * 1.5, y - size * 0.2, x, y + size * 0.8);
      ctx.fillStyle = '#ff5c93';
      ctx.fill();
    } else sparkleStar(ctx, x, y, size * 1.4, i % 3 === 1 ? '#ffd23f' : '#ffffff');
  });
  softBlush(ctx, f, 0.3);
}

/** Sao lấp lánh chạy trên lớp vẽ ngân hà. */
function drawGalaxyShine(ctx, f) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  f.rings.spots.filter((_, i) => i % 3 === 0).forEach((spot, i) => {
    const pulse = Math.max(0, Math.sin(f.t * (2 + noise(i, 4)) + i * 1.9));
    if (pulse > 0.35) sparkleStar(ctx, spot.x, spot.y, 0.045 * pulse, `rgba(255,255,255,${pulse})`);
  });
  ctx.restore();
}

// ---- Mặt nạ (đổi màu được) ----------------------------------------------------------------------------
export const MASK_COLORS = [
  { id: 'black', label: 'Đen', hex: '#19161d' },
  { id: 'red', label: 'Đỏ', hex: '#c9173c' },
  { id: 'pink', label: 'Hồng', hex: '#ff6fab' },
  { id: 'purple', label: 'Tím', hex: '#7150d9' },
  { id: 'blue', label: 'Xanh dương', hex: '#2b6fe3' },
  { id: 'green', label: 'Xanh lá', hex: '#22a06f' },
  { id: 'white', label: 'Trắng', hex: '#f3eef2' }
];

/** Đường mặt nạ trùm: viền mặt nới rộng phủ cả tóc, khoét hai mắt và miệng. */
function hoodPath(ctx, f) {
  const oval = scaleRing(f.rings.oval, 1.2, 1.07);
  const c = centroid(oval);
  ctx.beginPath();
  tracePath(ctx, oval.map((p) => (p.y < c.y ? { x: c.x + (p.x - c.x) * 1.06, y: c.y + (p.y - c.y) * 1.5 } : p)));
  tracePath(ctx, scaleRing(f.rings.eyeL, 1.4, 2.1));
  tracePath(ctx, scaleRing(f.rings.eyeR, 1.4, 2.1));
  tracePath(ctx, scaleRing(f.rings.lips, 1.16, 1.28));
}

function drawHood(ctx, f, color) {
  ctx.save();
  // Cổ mũ vẽ trước, đầu mũ đè lên.
  ctx.beginPath();
  ctx.moveTo(f.chin.x - 0.34, f.chin.y - 0.22);
  ctx.bezierCurveTo(f.chin.x - 0.28, f.chin.y + 0.18, f.chin.x - 0.4, f.chin.y + 0.34, f.chin.x - 0.66, f.chin.y + 0.5);
  ctx.quadraticCurveTo(f.chin.x, f.chin.y + 0.66, f.chin.x + 0.66, f.chin.y + 0.5);
  ctx.bezierCurveTo(f.chin.x + 0.4, f.chin.y + 0.34, f.chin.x + 0.28, f.chin.y + 0.18, f.chin.x + 0.34, f.chin.y - 0.22);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  const neck = ctx.createLinearGradient(f.chin.x - 0.55, 0, f.chin.x + 0.55, 0);
  neck.addColorStop(0, 'rgba(0,0,0,.62)');
  neck.addColorStop(0.5, 'rgba(0,0,0,.18)');
  neck.addColorStop(1, 'rgba(0,0,0,.62)');
  ctx.fillStyle = neck;
  ctx.fill();
  hoodPath(ctx, f);
  ctx.fillStyle = color;
  ctx.fill('evenodd');
  ctx.clip('evenodd');
  // Khối 3D: sáng ở sống mũi và trán, tối dần ra rìa.
  const shade = ctx.createRadialGradient(f.nose.x, f.nose.y - 0.14, 0.05, f.nose.x, f.nose.y - 0.1, 0.85);
  shade.addColorStop(0, 'rgba(255,255,255,.24)');
  shade.addColorStop(0.5, 'rgba(255,255,255,0)');
  shade.addColorStop(1, 'rgba(0,0,0,.55)');
  ctx.fillStyle = shade;
  ctx.fillRect(-1.5, -1.8, 3, 3.6);
  // Vân len dệt.
  ctx.lineWidth = 0.006;
  ctx.strokeStyle = 'rgba(255,255,255,.07)';
  ctx.beginPath();
  for (let x = -1; x <= 1; x += 0.04) { ctx.moveTo(x, -1.2); ctx.lineTo(x, 1.2); }
  ctx.stroke();
  // Vệt sáng trên đỉnh đầu, sống mũi và đường may giữa trán.
  ctx.globalCompositeOperation = 'lighter';
  glowDot(ctx, f.top.x - 0.16, f.top.y - 0.12, 0.22, '255,255,255', 0.2);
  glowDot(ctx, f.nose.x, f.nose.y - 0.06, 0.09, '255,255,255', 0.16);
  ctx.globalCompositeOperation = 'source-over';
  ctx.beginPath();
  ctx.moveTo(f.top.x, f.top.y - 0.4);
  ctx.quadraticCurveTo(f.top.x + Math.sin(f.yaw || 0) * 0.2, f.top.y - 0.05, f.nose.x, f.nose.y - 0.3);
  ctx.lineWidth = 0.012;
  ctx.strokeStyle = 'rgba(0,0,0,.35)';
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = 0.022;
  ctx.strokeStyle = 'rgba(0,0,0,.35)';
  [scaleRing(f.rings.eyeL, 1.4, 2.1), scaleRing(f.rings.eyeR, 1.4, 2.1), scaleRing(f.rings.lips, 1.16, 1.28)].forEach((ring) => {
    ctx.beginPath();
    tracePath(ctx, ring);
    ctx.stroke();
  });
}

function drawMasquerade(ctx, f, color) {
  const left = f.eyeL;
  const right = f.eyeR;
  const shape = () => {
    ctx.beginPath();
    ctx.moveTo(0, -0.05);
    ctx.bezierCurveTo(-0.14, -0.2, -0.42, -0.2, -0.56, -0.27);
    ctx.bezierCurveTo(-0.54, -0.04, -0.46, 0.13, -0.27, 0.13);
    ctx.bezierCurveTo(-0.14, 0.13, -0.08, 0.04, 0, 0.03);
    ctx.bezierCurveTo(0.08, 0.04, 0.14, 0.13, 0.27, 0.13);
    ctx.bezierCurveTo(0.46, 0.13, 0.54, -0.04, 0.56, -0.27);
    ctx.bezierCurveTo(0.42, -0.2, 0.14, -0.2, 0, -0.05);
    ctx.closePath();
    tracePath(ctx, scaleRing(f.rings.eyeL, 1.3, 1.8));
    tracePath(ctx, scaleRing(f.rings.eyeR, 1.3, 1.8));
  };
  ctx.save();
  shape();
  ctx.fillStyle = color;
  ctx.fill('evenodd');
  ctx.lineWidth = 0.018;
  ctx.strokeStyle = '#ffd76a';
  ctx.stroke();
  ctx.restore();
  [left, right].forEach((eye, side) => {
    for (let i = 0; i < 9; i += 1) {
      const angle = Math.PI * (1.05 + (i / 8) * 0.9);
      glowDot(ctx, eye.x + Math.cos(angle) * 0.13, eye.y + Math.sin(angle) * 0.1, 0.014, '255,215,120', 0.6 + 0.4 * Math.sin(f.t * 3 + i + side));
    }
  });
}

function drawClayMask(ctx, f, color) {
  ctx.save();
  ctx.beginPath();
  tracePath(ctx, scaleRing(f.rings.oval, 0.97, 0.95));
  tracePath(ctx, scaleRing(f.rings.eyeL, 1.6, 2.6));
  tracePath(ctx, scaleRing(f.rings.eyeR, 1.6, 2.6));
  tracePath(ctx, scaleRing(f.rings.lips, 1.25, 1.4));
  ctx.globalAlpha = 0.82;
  ctx.fillStyle = color;
  ctx.fill('evenodd');
  ctx.clip('evenodd');
  // Lớp đất sét loang không đều và bóng ướt.
  ctx.globalAlpha = 1;
  for (let i = 0; i < 90; i += 1) {
    ctx.beginPath();
    ctx.arc((noise(i, 1) - 0.5) * 1.1, (noise(i, 2) - 0.5) * 1.3 + 0.1, 0.006 + noise(i, 3) * 0.012, 0, TAU);
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,.22)' : 'rgba(0,0,0,.16)';
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'lighter';
  glowDot(ctx, f.nose.x, f.nose.y - 0.08, 0.08, '255,255,255', 0.34);
  glowDot(ctx, f.cheekL.x, f.cheekL.y - 0.08, 0.14, '255,255,255', 0.2);
  glowDot(ctx, f.cheekR.x, f.cheekR.y - 0.08, 0.14, '255,255,255', 0.2);
  glowDot(ctx, f.top.x, f.top.y + 0.16, 0.2, '255,255,255', 0.18);
  ctx.restore();
  // Băng đô nơ và hai lát dưa leo trên trán.
  ctx.lineWidth = 0.14;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#ffb3d1';
  ctx.beginPath();
  ctx.moveTo(f.top.x - 0.46, f.top.y + 0.1);
  ctx.quadraticCurveTo(f.top.x, f.top.y - 0.16, f.top.x + 0.46, f.top.y + 0.1);
  ctx.stroke();
  [-1, 1].forEach((side) => {
    const x = side * 0.25;
    const y = f.top.y + 0.17;
    [['#4f9d52', 0.09], ['#d9f3bd', 0.074], ['#f1fbdc', 0.035]].forEach(([fill, r]) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fillStyle = fill;
      ctx.fill();
    });
    for (let i = 0; i < 6; i += 1) {
      ctx.beginPath();
      ctx.arc(x + Math.cos((i * TAU) / 6) * 0.047, y + Math.sin((i * TAU) / 6) * 0.047, 0.008, 0, TAU);
      ctx.fillStyle = '#b7d98c';
      ctx.fill();
    }
  });
}

// ---- Danh sách ----------------------------------------------------------------------------------------
const EYES = (radius, strength) => [{ at: 'eyeL', radius, strength }, { at: 'eyeR', radius, strength }];
const SLIM = (amount) => [{ at: 'jawL', radius: 0.54, push: [amount, -amount * 0.3] }, { at: 'jawR', radius: 0.54, push: [-amount, -amount * 0.3] }];

export const EFFECT_GROUPS = [
  { id: 'beauty', label: 'Làm đẹp' },
  { id: 'makeup', label: 'Trang điểm' },
  { id: 'paint', label: 'Vẽ mặt' },
  { id: 'spark', label: 'Đốm sáng' },
  { id: 'mask', label: 'Mặt nạ' },
  { id: 'warp', label: 'Biến hình' }
];

export const EFFECT_FILTERS = [
  { id: 'natural', label: 'Tự nhiên', group: 'beauty', design: 'fresh', beauty: { smooth: 0.6, whiten: 0.18, rosy: 0.2 }, thumb: { skin: '#ffe0cc', backdrop: ['#eafbe7', '#ffd9b8'], badge: '🌿' } },
  { id: 'porcelain', label: 'Trắng hồng', group: 'beauty', design: 'korean', beauty: { smooth: 0.9, whiten: 0.74, rosy: 0.6 }, warp: [...EYES(0.17, 0.12), ...SLIM(0.025)], thumb: { skin: '#fff0ea', backdrop: ['#ffffff', '#ffbfd6'], badge: '🤍' } },
  { id: 'doll', label: 'Búp bê', group: 'beauty', design: 'peach', draw: drawDoll, beauty: { smooth: 0.95, whiten: 0.66, rosy: 0.5 }, warp: [...EYES(0.22, 0.3), ...SLIM(0.035)], thumb: { skin: '#fff0ea', eyeScale: 1.7, backdrop: ['#ffc4ec', '#c3b1ff'], badge: '🎀' } },
  { id: 'dewy', label: 'Căng bóng', group: 'beauty', design: 'fresh', draw: drawDewy, beauty: { smooth: 0.75, whiten: 0.32, rosy: 0.25 }, thumb: { skin: '#ffe6d6', backdrop: ['#bfe8ff', '#ffe3ef'], badge: '💧' } },
  { id: 'peach', label: 'Má đào', group: 'makeup', design: 'peach', beauty: { smooth: 0.75, whiten: 0.3, rosy: 0.3 } },
  { id: 'korean', label: 'Hàn Quốc', group: 'makeup', design: 'korean', beauty: { smooth: 0.9, whiten: 0.55, rosy: 0.4 }, warp: EYES(0.18, 0.12) },
  { id: 'glam', label: 'Dạ tiệc', group: 'makeup', design: 'glam', beauty: { smooth: 0.8, whiten: 0.28, rosy: 0.15 }, warp: [...EYES(0.18, 0.1), ...SLIM(0.02)] },
  { id: 'tiger', label: 'Hổ con', group: 'paint', design: 'tiger', beauty: { smooth: 0.4, whiten: 0.08 }, hint: 'Há miệng gầm lên nào 🐯' },
  { id: 'wingpaint', label: 'Cánh bướm', group: 'paint', design: 'butterfly', beauty: { smooth: 0.6, whiten: 0.2, rosy: 0.2 } },
  { id: 'galaxy', label: 'Ngân hà', group: 'paint', design: 'galaxy', draw: drawGalaxyShine, beauty: { smooth: 0.6, whiten: 0.15 } },
  { id: 'heartpaint', label: 'Tim má', group: 'paint', design: 'hearts', beauty: { smooth: 0.7, whiten: 0.3, rosy: 0.35 } },
  { id: 'glitter', label: 'Kim tuyến', group: 'spark', draw: drawGlitter, beauty: { smooth: 0.6, whiten: 0.25, rosy: 0.2 } },
  { id: 'bokeh', label: 'Đốm sáng', group: 'spark', draw: drawBokeh, beauty: { smooth: 0.55, whiten: 0.2, rosy: 0.2 } },
  { id: 'gems', label: 'Đính đá', group: 'spark', draw: drawGems, beauty: { smooth: 0.65, whiten: 0.3, rosy: 0.3 } },
  { id: 'freckles', label: 'Tàn nhang', group: 'spark', draw: drawFreckles, beauty: { smooth: 0.35, whiten: 0.1, rosy: 0.2 } },
  { id: 'stickers', label: 'Má sao', group: 'spark', draw: drawStickers, beauty: { smooth: 0.6, whiten: 0.3, rosy: 0.3 } },
  { id: 'hood', label: 'Trùm đầu', group: 'mask', paint: drawHood, colors: MASK_COLORS, hint: 'Chọn màu ở hàng chấm tròn nha 🥷' },
  { id: 'masquerade', label: 'Dạ hội', group: 'mask', paint: drawMasquerade, colors: MASK_COLORS },
  { id: 'clay', label: 'Đắp mặt', group: 'mask', paint: drawClayMask, colors: ['green', 'pink', 'white', 'purple', 'black'].map((id) => MASK_COLORS.find((color) => color.id === id)) },
  { id: 'bigeyes', label: 'Mắt to', group: 'warp', warp: EYES(0.25, 0.55), beauty: { smooth: 0.5, whiten: 0.15 }, thumb: { eyeScale: 2.6 } },
  { id: 'bigmouth', label: 'Miệng to', group: 'warp', warp: [{ at: 'mouth', radius: 0.4, strength: 0.6 }], thumb: { mouthScale: 2.2 } },
  { id: 'zoiao', label: 'Zoião', group: 'warp', warp: [...EYES(0.27, 0.66), { at: 'mouth', radius: 0.4, strength: 0.62 }], thumb: { eyeScale: 2.8, mouthScale: 2 }, hint: 'Cười hở răng là vui nhất 🤣' },
  { id: 'vline', label: 'Mặt V', group: 'warp', warp: [...SLIM(0.065), ...EYES(0.19, 0.18)], beauty: { smooth: 0.6, whiten: 0.25, rosy: 0.2 }, thumb: { faceWidth: 0.8 } },
  { id: 'bun', label: 'Bánh bao', group: 'warp', warp: [{ at: 'cheekL', radius: 0.34, strength: 0.45 }, { at: 'cheekR', radius: 0.34, strength: 0.45 }], beauty: { smooth: 0.5, whiten: 0.2, rosy: 0.5 }, thumb: { faceWidth: 1.22 } },
  { id: 'bignose', label: 'Mũi to', group: 'warp', warp: [{ at: 'nose', radius: 0.27, strength: 0.6 }], thumb: { noseScale: 2.4 } }
];

/** Đổi các điểm bóp nắn của filter sang tọa độ ảnh cho từng khuôn mặt. */
export function warpsFor(filter, faces) {
  if (!filter?.warp) return [];
  return faces.slice(0, 2).flatMap((face) => {
    const cos = Math.cos(face.angle);
    const sin = Math.sin(face.angle);
    return filter.warp.flatMap((warp) => {
      const anchor = face.anchors[warp.at];
      if (!anchor) return [];
      const [px = 0, py = 0] = warp.push || [];
      return [{
        x: face.center.x + (anchor.x * cos - anchor.y * sin) * face.unit,
        y: face.center.y + (anchor.x * sin + anchor.y * cos) * face.unit,
        radius: warp.radius * face.unit,
        strength: warp.strength || 0,
        pushX: (px * cos - py * sin) * face.unit,
        pushY: (px * sin + py * cos) * face.unit
      }];
    });
  });
}

/** Lấy mức mạnh nhất giữa filter và tông màu đang chọn. */
export function mergeBeauty(...items) {
  const used = items.filter(Boolean);
  if (!used.length) return null;
  return Object.fromEntries(['smooth', 'whiten', 'rosy'].map((key) => [key, Math.max(...used.map((item) => item[key] || 0))]));
}

/** Vẽ vùng da (trắng = được làm mịn, trắng hồng), khoét mắt, môi, lông mày cho khỏi mờ. */
export function drawSkinMask(ctx, faces, scale) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (const face of faces) {
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(face.center.x, face.center.y);
    ctx.rotate(face.angle);
    ctx.scale(face.unit, face.unit);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    tracePath(ctx, scaleRing(face.rings.oval, 1.02, 1.08));
    ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
    [[face.rings.eyeL, 1.35, 1.8], [face.rings.eyeR, 1.35, 1.8], [face.rings.lips, 1.08, 1.12], [face.rings.browL, 1.1, 1.4], [face.rings.browR, 1.1, 1.4]].forEach(([ring, sx, sy]) => {
      ctx.beginPath();
      tracePath(ctx, scaleRing(ring, sx, sy));
      ctx.fill();
    });
    ctx.restore();
  }
}
