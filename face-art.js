// Hình vẽ các filter khuôn mặt (tự vẽ bằng canvas, không dùng ảnh/sticker của ai).
// Mọi hàm vẽ theo "hệ tọa độ khuôn mặt": gốc ở giữa hai mắt, trục x chạy theo đường mắt,
// đơn vị 1 = bề ngang khuôn mặt. Nhờ vậy tai, kính, mũ... tự xoay và phóng theo mặt.

const TAU = Math.PI * 2;

export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));

// Số "ngẫu nhiên" ổn định theo chỉ số, để hạt (tuyết, tim...) không nhảy lung tung giữa các khung hình.
export const noise = (index, salt = 1) => {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
};

function shadow(ctx, f, blur = 0.05, color = 'rgba(40, 10, 30, .28)', offsetY = 0.02) {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur * f.px;
  ctx.shadowOffsetY = offsetY * f.px;
}

function noShadow(ctx) {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

export function ellipse(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.abs(rx), Math.abs(ry), rotation, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function stroke(ctx, width, color) {
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

export function heartPath(ctx, x, y, size) {
  const s = size / 2;
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.85);
  ctx.bezierCurveTo(x - s * 1.5, y - s * 0.15, x - s * 0.95, y - s * 1.2, x, y - s * 0.45);
  ctx.bezierCurveTo(x + s * 0.95, y - s * 1.2, x + s * 1.5, y - s * 0.15, x, y + s * 0.85);
  ctx.closePath();
}

export function heart(ctx, x, y, size, fill, { outline = null, shine = true } = {}) {
  heartPath(ctx, x, y, size);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) stroke(ctx, size * 0.07, outline);
  if (shine) ellipse(ctx, x - size * 0.22, y - size * 0.17, size * 0.11, size * 0.07, 'rgba(255,255,255,.75)', -0.6);
}

function starPath(ctx, x, y, radius, points = 5, inner = 0.46, rotation = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? radius : radius * inner;
    const angle = rotation + (i * Math.PI) / points;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function twinkle(ctx, x, y, radius, color = '#fff') {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.quadraticCurveTo(x, y, x, y + radius);
  ctx.quadraticCurveTo(x, y, x - radius, y);
  ctx.quadraticCurveTo(x, y, x, y - radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function softSpot(ctx, x, y, rx, ry, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function blush(ctx, f, strength = 0.55, color = '255, 96, 140') {
  softSpot(ctx, f.cheekL.x - 0.03, f.cheekL.y + 0.02, 0.15, 0.09, `rgba(${color}, ${strength})`);
  softSpot(ctx, f.cheekR.x + 0.03, f.cheekR.y + 0.02, 0.15, 0.09, `rgba(${color}, ${strength})`);
}

export function flower(ctx, x, y, r, petal, center, petals = 5, rotation = 0) {
  for (let i = 0; i < petals; i += 1) {
    const angle = rotation + (i * TAU) / petals;
    ellipse(ctx, x + Math.cos(angle) * r * 0.62, y + Math.sin(angle) * r * 0.62, r * 0.55, r * 0.4, petal, angle);
  }
  ellipse(ctx, x, y, r * 0.36, r * 0.36, center);
  ellipse(ctx, x - r * 0.1, y - r * 0.1, r * 0.1, r * 0.1, 'rgba(255,255,255,.6)');
}

function leaf(ctx, x, y, length, angle, color = '#6fbf73') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(length * 0.45, -length * 0.38, length, 0);
  ctx.quadraticCurveTo(length * 0.45, length * 0.38, 0, 0);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(length * 0.1, 0);
  ctx.lineTo(length * 0.85, 0);
  stroke(ctx, length * 0.05, 'rgba(255,255,255,.45)');
  ctx.restore();
}

export function butterfly(ctx, x, y, size, colors, flap = 1, rotation = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  const open = 0.35 + 0.65 * Math.abs(flap);
  [-1, 1].forEach((side) => {
    ctx.save();
    ctx.scale(side * open, 1);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(size * 0.2, -size * 0.85, size * 0.95, -size * 0.6, size * 0.55, -size * 0.02);
    ctx.bezierCurveTo(size * 0.9, size * 0.35, size * 0.35, size * 0.8, 0, size * 0.1);
    ctx.fillStyle = colors[0];
    ctx.fill();
    stroke(ctx, size * 0.05, 'rgba(255,255,255,.85)');
    ellipse(ctx, size * 0.4, -size * 0.26, size * 0.15, size * 0.12, colors[1]);
    ellipse(ctx, size * 0.34, size * 0.27, size * 0.1, size * 0.09, colors[1]);
    ctx.restore();
  });
  ellipse(ctx, 0, 0, size * 0.07, size * 0.34, '#4a2b4f');
  ctx.beginPath();
  ctx.moveTo(-size * 0.03, -size * 0.3);
  ctx.quadraticCurveTo(-size * 0.2, -size * 0.6, -size * 0.28, -size * 0.52);
  ctx.moveTo(size * 0.03, -size * 0.3);
  ctx.quadraticCurveTo(size * 0.2, -size * 0.6, size * 0.28, -size * 0.52);
  stroke(ctx, size * 0.035, '#4a2b4f');
  ctx.restore();
}

// ---- Khối và chuyển động ------------------------------------------------------------------------------
/** Đổ khối cho hình vừa tô (đường vẽ vẫn còn): sáng phía trên, sẫm phía dưới. */
function shade(ctx, x0, y0, x1, y1, deep = 0.3) {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  gradient.addColorStop(0, 'rgba(255,255,255,.34)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,0)');
  gradient.addColorStop(1, `rgba(70,25,45,${deep})`);
  ctx.fillStyle = gradient;
  ctx.fill();
}

/** Tai mọc sau đầu: đung đưa theo quán tính; quay mặt thì tai bên xa hẹp lại, cả đôi trôi ngược hướng quay. */
function earBase(ctx, f, side, x, y, rest) {
  const turn = Math.sin(f.yaw || 0);
  ctx.translate(x - turn * 0.12, y);
  ctx.rotate(rest + (f.sway || 0) * 0.9);
  ctx.scale(clamp(1 - side * turn * 0.6, 0.45, 1.3), 1);
}

/** Mũ, vương miện: nghiêng nhẹ theo đà quanh điểm đội. */
function wobble(ctx, f, x, y, amount = 0.35) {
  ctx.translate(x, y);
  ctx.rotate((f.sway || 0) * amount);
  ctx.translate(-x, -y);
}

// ---- Bộ phận thú cưng ---------------------------------------------------------------------------------

// Tai nhọn (mèo, cáo, kỳ lân).
function pointyEar(ctx, f, side, { outer, inner, tip = null, height = 0.42, width = 0.3 }) {
  const baseX = f.top.x + side * 0.33;
  const baseY = f.top.y + 0.06;
  ctx.save();
  earBase(ctx, f, side, baseX, baseY, side * 0.32 + Math.sin(f.t * 2.2) * 0.012 * side);
  shadow(ctx, f);
  ctx.beginPath();
  ctx.moveTo(-width / 2, 0.02);
  ctx.quadraticCurveTo(-width * 0.34, -height * 0.7, side * width * 0.12, -height);
  ctx.quadraticCurveTo(width * 0.42, -height * 0.62, width / 2, 0.02);
  ctx.quadraticCurveTo(0, 0.09, -width / 2, 0.02);
  ctx.fillStyle = outer;
  ctx.fill();
  noShadow(ctx);
  shade(ctx, -width / 2, -height, width / 2, 0.06);
  ctx.beginPath();
  ctx.moveTo(-width * 0.27, -0.01);
  ctx.quadraticCurveTo(-width * 0.18, -height * 0.55, side * width * 0.09, -height * 0.72);
  ctx.quadraticCurveTo(width * 0.24, -height * 0.45, width * 0.27, -0.01);
  ctx.quadraticCurveTo(0, 0.03, -width * 0.27, -0.01);
  ctx.fillStyle = inner;
  ctx.fill();
  shade(ctx, 0, -height * 0.7, 0, 0.03, 0.22);
  if (tip) {
    ctx.beginPath();
    ctx.moveTo(side * width * 0.12, -height);
    ctx.quadraticCurveTo(-width * 0.12, -height * 0.84, -width * 0.2, -height * 0.66);
    ctx.quadraticCurveTo(side * width * 0.05, -height * 0.76, width * 0.24, -height * 0.66);
    ctx.quadraticCurveTo(width * 0.2, -height * 0.84, side * width * 0.12, -height);
    ctx.fillStyle = tip;
    ctx.fill();
  }
  ctx.restore();
}

function roundEar(ctx, f, side, { outer, inner, radius = 0.18 }) {
  ctx.save();
  earBase(ctx, f, side, f.top.x + side * 0.4, f.top.y + radius * 0.6, 0);
  const y = -radius * 0.6 - 0.02;
  shadow(ctx, f);
  ellipse(ctx, 0, y, radius, radius, outer);
  noShadow(ctx);
  shade(ctx, -radius, y - radius, radius, y + radius);
  ellipse(ctx, side * 0.005, y + 0.01, radius * 0.56, radius * 0.56, inner);
  shade(ctx, 0, y - radius * 0.5, 0, y + radius * 0.6, 0.24);
  ctx.restore();
}

function whiskers(ctx, f, color = 'rgba(255,255,255,.92)') {
  const y = f.nose.y + 0.07;
  [-1, 1].forEach((side) => {
    [-0.06, 0.01, 0.08].forEach((spread, index) => {
      ctx.beginPath();
      ctx.moveTo(f.nose.x + side * 0.15, y + spread * 0.35);
      ctx.quadraticCurveTo(f.nose.x + side * 0.33, y + spread * 0.6 - 0.02, f.nose.x + side * (0.5 - index * 0.01), y + spread * 1.35);
      stroke(ctx, 0.012, color);
    });
  });
}

function catNose(ctx, f, color = '#ff7fa8') {
  const { x, y } = f.nose;
  ctx.beginPath();
  ctx.moveTo(x - 0.065, y - 0.02);
  ctx.quadraticCurveTo(x, y - 0.055, x + 0.065, y - 0.02);
  ctx.quadraticCurveTo(x + 0.035, y + 0.045, x, y + 0.055);
  ctx.quadraticCurveTo(x - 0.035, y + 0.045, x - 0.065, y - 0.02);
  ctx.fillStyle = color;
  ctx.fill();
  ellipse(ctx, x - 0.022, y - 0.015, 0.014, 0.01, 'rgba(255,255,255,.8)');
}

function roundNose(ctx, f, color = '#2f2328', width = 0.1, height = 0.068) {
  const { x, y } = f.nose;
  shadow(ctx, f, 0.03);
  ellipse(ctx, x, y, width, height, color);
  noShadow(ctx);
  ellipse(ctx, x - width * 0.32, y - height * 0.36, width * 0.24, height * 0.2, 'rgba(255,255,255,.7)', -0.35);
}

function muzzleDots(ctx, f, color = 'rgba(70, 35, 35, .65)') {
  [-1, 1].forEach((side) => {
    [[0.14, 0.04], [0.2, 0.015], [0.19, 0.075]].forEach(([dx, dy]) => ellipse(ctx, f.nose.x + side * dx, f.nose.y + dy, 0.011, 0.011, color));
  });
}

// ---- Danh sách filter ---------------------------------------------------------------------------------

function drawPuppy(ctx, f) {
  [-1, 1].forEach((side) => {
    ctx.save();
    // "top" là chân tóc ở trán: tai phải gắn cao hơn đó một chút mới giống tai mọc trên đầu.
    // Tai cún rũ nặng nên đung đưa nhiều hơn.
    earBase(ctx, f, side, f.top.x + side * 0.44, f.top.y - 0.12, side * (0.12 + Math.sin(f.t * 2.4) * 0.025 + f.mouthOpen * 0.08) + (f.sway || 0) * 0.6);
    shadow(ctx, f);
    ctx.beginPath();
    ctx.moveTo(-side * 0.12, -0.08);
    ctx.bezierCurveTo(side * 0.12, -0.22, side * 0.33, -0.02, side * 0.3, 0.26);
    ctx.bezierCurveTo(side * 0.28, 0.5, side * 0.06, 0.52, side * 0.04, 0.3);
    ctx.bezierCurveTo(side * 0.02, 0.12, -side * 0.08, 0.06, -side * 0.12, -0.08);
    ctx.fillStyle = '#9a6440';
    ctx.fill();
    noShadow(ctx);
    shade(ctx, -side * 0.1, -0.2, side * 0.3, 0.5, 0.38);
    ellipse(ctx, side * 0.15, 0.2, 0.065, 0.17, '#c78f63', -side * 0.18);
    ctx.restore();
  });
  roundNose(ctx, f, '#2f2328', 0.12, 0.085);
  muzzleDots(ctx, f);
  if (f.mouthOpen > 0.28) {
    const x = f.lowerLip.x;
    const y = f.lowerLip.y - 0.02;
    const length = 0.2 + f.mouthOpen * 0.22 + Math.sin(f.t * 9) * 0.012;
    shadow(ctx, f, 0.03);
    ctx.beginPath();
    ctx.moveTo(x - 0.1, y);
    ctx.bezierCurveTo(x - 0.13, y + length * 0.9, x - 0.07, y + length, x, y + length);
    ctx.bezierCurveTo(x + 0.07, y + length, x + 0.13, y + length * 0.9, x + 0.1, y);
    ctx.quadraticCurveTo(x, y + 0.04, x - 0.1, y);
    ctx.fillStyle = '#ff6f8f';
    ctx.fill();
    noShadow(ctx);
    ctx.beginPath();
    ctx.moveTo(x, y + 0.05);
    ctx.lineTo(x, y + length * 0.72);
    stroke(ctx, 0.012, '#d94a6e');
  }
}

function drawCat(ctx, f) {
  [-1, 1].forEach((side) => pointyEar(ctx, f, side, { outer: '#fff4f6', inner: '#ff9fbd' }));
  blush(ctx, f, 0.45);
  catNose(ctx, f);
  whiskers(ctx, f);
}

function drawBunny(ctx, f) {
  [-1, 1].forEach((side) => {
    ctx.save();
    earBase(ctx, f, side, f.top.x + side * 0.2, f.top.y - 0.02, side * 0.16 + Math.sin(f.t * 2 + side) * 0.03 + (f.sway || 0) * 0.5);
    const bent = side === 1;
    shadow(ctx, f);
    ctx.beginPath();
    ctx.moveTo(-0.11, 0.04);
    if (bent) {
      ctx.bezierCurveTo(-0.17, -0.4, -0.08, -0.72, 0.08, -0.68);
      ctx.bezierCurveTo(0.22, -0.65, 0.34, -0.5, 0.33, -0.38);
      ctx.bezierCurveTo(0.24, -0.4, 0.16, -0.5, 0.1, -0.48);
      ctx.bezierCurveTo(0.12, -0.28, 0.15, -0.1, 0.11, 0.04);
    } else {
      ctx.bezierCurveTo(-0.2, -0.45, -0.12, -0.82, 0.01, -0.82);
      ctx.bezierCurveTo(0.16, -0.82, 0.18, -0.4, 0.11, 0.04);
    }
    ctx.closePath();
    ctx.fillStyle = '#fffafb';
    ctx.fill();
    noShadow(ctx);
    shade(ctx, -0.18, -0.8, 0.2, 0.05, 0.2);
    ellipse(ctx, bent ? 0.0 : -0.005, -0.34, 0.052, 0.25, '#ffb3c8', bent ? -0.05 : -0.02);
    ctx.restore();
  });
  blush(ctx, f, 0.5);
  catNose(ctx, f, '#ff86ab');
  whiskers(ctx, f, 'rgba(255,255,255,.8)');
  if (f.mouthOpen < 0.25) {
    // Hai chiếc răng thỏ bé xíu khi ngậm miệng.
    [-0.034, 0.004].forEach((dx) => {
      ctx.beginPath();
      ctx.rect(f.mouth.x + dx, f.mouth.y - 0.004, 0.03, 0.052);
      ctx.fillStyle = '#fff';
      ctx.fill();
      stroke(ctx, 0.005, 'rgba(120,70,80,.45)');
    });
  }
}

function drawBear(ctx, f) {
  [-1, 1].forEach((side) => roundEar(ctx, f, side, { outer: '#8a5a3b', inner: '#d9a47c' }));
  ellipse(ctx, f.nose.x, f.nose.y + 0.05, 0.17, 0.13, 'rgba(244, 214, 186, .9)');
  roundNose(ctx, f, '#4a2c22', 0.085, 0.058);
  ctx.beginPath();
  ctx.moveTo(f.nose.x, f.nose.y + 0.055);
  ctx.lineTo(f.nose.x, f.nose.y + 0.1);
  stroke(ctx, 0.012, '#4a2c22');
  blush(ctx, f, 0.32);
}

function drawPanda(ctx, f) {
  [-1, 1].forEach((side) => roundEar(ctx, f, side, { outer: '#26222a', inner: '#4a4452', radius: 0.19 }));
  [[f.eyeL, -1], [f.eyeR, 1]].forEach(([eye, side]) => {
    // Quầng mắt gấu trúc: vòng đậm quanh mắt nhưng chừa mắt ra để vẫn thấy.
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(eye.x + side * 0.015, eye.y + 0.03, 0.17, 0.14, side * -0.45, 0, TAU);
    ctx.ellipse(eye.x, eye.y, 0.095, 0.055, 0, 0, TAU, true);
    ctx.fillStyle = 'rgba(38, 34, 42, .78)';
    ctx.fill('evenodd');
    ctx.restore();
  });
  roundNose(ctx, f, '#26222a', 0.08, 0.055);
  blush(ctx, f, 0.45);
}

function drawFox(ctx, f) {
  [-1, 1].forEach((side) => pointyEar(ctx, f, side, { outer: '#f08a3c', inner: '#fff1e2', tip: '#3c2a22', height: 0.48, width: 0.34 }));
  roundNose(ctx, f, '#3c2a22', 0.075, 0.05);
  [-1, 1].forEach((side) => {
    softSpot(ctx, f.nose.x + side * 0.24, f.nose.y + 0.12, 0.17, 0.11, 'rgba(255, 244, 230, .7)');
    [0, 0.055].forEach((dy) => {
      ctx.beginPath();
      ctx.moveTo(f.nose.x + side * 0.25, f.nose.y + 0.04 + dy);
      ctx.lineTo(f.nose.x + side * 0.45, f.nose.y + 0.01 + dy * 1.6);
      stroke(ctx, 0.011, 'rgba(120, 60, 30, .75)');
    });
  });
  blush(ctx, f, 0.35, '255, 120, 80');
}

function antler(ctx, side) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(side * 0.06, -0.16, side * 0.17, -0.3);
  ctx.quadraticCurveTo(side * 0.24, -0.4, side * 0.22, -0.52);
  ctx.moveTo(side * 0.085, -0.19);
  ctx.quadraticCurveTo(side * 0.02, -0.28, side * 0.03, -0.38);
  ctx.moveTo(side * 0.17, -0.31);
  ctx.quadraticCurveTo(side * 0.3, -0.3, side * 0.36, -0.39);
}

function drawDeer(ctx, f) {
  [-1, 1].forEach((side) => {
    ctx.save();
    ctx.translate(f.top.x + side * 0.18, f.top.y);
    shadow(ctx, f);
    antler(ctx, side);
    stroke(ctx, 0.07, '#8b5e3c');
    noShadow(ctx);
    antler(ctx, side);
    stroke(ctx, 0.028, '#b9865c');
    ctx.restore();
    ctx.save();
    ctx.translate(f.top.x + side * 0.43, f.top.y + 0.08);
    ctx.rotate(side * 0.9);
    ellipse(ctx, 0, -0.07, 0.085, 0.17, '#a7714c');
    ellipse(ctx, 0, -0.07, 0.045, 0.11, '#ffc4c9');
    ctx.restore();
  });
  roundNose(ctx, f, '#e0454f', 0.08, 0.062);
  [[-0.03, -0.07], [0.04, -0.09], [0.0, -0.14], [-0.08, -0.1], [0.09, -0.12]].forEach(([dx, dy]) => ellipse(ctx, f.cheekL.x + dx, f.cheekL.y + dy + 0.04, 0.013, 0.013, 'rgba(255,255,255,.9)'));
  [[0.03, -0.07], [-0.04, -0.09], [0.0, -0.14], [0.08, -0.1], [-0.09, -0.12]].forEach(([dx, dy]) => ellipse(ctx, f.cheekR.x + dx, f.cheekR.y + dy + 0.04, 0.013, 0.013, 'rgba(255,255,255,.9)'));
  blush(ctx, f, 0.4);
}

function drawPig(ctx, f) {
  [-1, 1].forEach((side) => {
    ctx.save();
    ctx.translate(f.top.x + side * 0.36, f.top.y + 0.02);
    ctx.rotate(side * 0.55);
    shadow(ctx, f);
    ctx.beginPath();
    ctx.moveTo(-0.14, 0.05);
    ctx.quadraticCurveTo(-0.1, -0.24, 0.02, -0.27);
    ctx.quadraticCurveTo(0.16, -0.18, 0.14, 0.05);
    ctx.quadraticCurveTo(0, 0.12, -0.14, 0.05);
    ctx.fillStyle = '#ff9fb4';
    ctx.fill();
    noShadow(ctx);
    ellipse(ctx, 0, -0.07, 0.065, 0.12, '#ff7896');
    ctx.restore();
  });
  const { x, y } = f.nose;
  shadow(ctx, f, 0.04);
  ellipse(ctx, x, y + 0.005, 0.135, 0.1, '#ff9fb4');
  noShadow(ctx);
  ellipse(ctx, x, y - 0.012, 0.105, 0.06, '#ffb7c7');
  [-1, 1].forEach((side) => ellipse(ctx, x + side * 0.045, y + 0.012, 0.022, 0.038, '#c4506f', side * 0.18));
  blush(ctx, f, 0.5);
}

function drawFrog(ctx, f) {
  const x = f.top.x;
  const y = f.top.y + 0.02;
  shadow(ctx, f);
  ctx.beginPath();
  ctx.moveTo(x - 0.62, y + 0.28);
  ctx.bezierCurveTo(x - 0.6, y - 0.34, x - 0.25, y - 0.4, x, y - 0.4);
  ctx.bezierCurveTo(x + 0.25, y - 0.4, x + 0.6, y - 0.34, x + 0.62, y + 0.28);
  ctx.bezierCurveTo(x + 0.45, y - 0.02, x + 0.25, y - 0.1, x, y - 0.1);
  ctx.bezierCurveTo(x - 0.25, y - 0.1, x - 0.45, y - 0.02, x - 0.62, y + 0.28);
  ctx.fillStyle = '#7ccf6a';
  ctx.fill();
  noShadow(ctx);
  [-1, 1].forEach((side) => {
    const ex = x + side * 0.27;
    ellipse(ctx, ex, y - 0.4, 0.15, 0.15, '#7ccf6a');
    ellipse(ctx, ex, y - 0.41, 0.105, 0.105, '#fff');
    ellipse(ctx, ex + Math.sin(f.t * 1.3) * 0.02, y - 0.4, 0.055, 0.062, '#243524');
    ellipse(ctx, ex - 0.02, y - 0.43, 0.02, 0.02, '#fff');
  });
  blush(ctx, f, 0.55, '255, 120, 120');
}

function drawUnicorn(ctx, f) {
  [-1, 1].forEach((side) => pointyEar(ctx, f, side, { outer: '#fdf6ff', inner: '#d9b8ff', height: 0.34, width: 0.24 }));
  const x = f.top.x;
  const y = f.top.y + 0.02;
  shadow(ctx, f);
  ctx.beginPath();
  ctx.moveTo(x - 0.085, y);
  ctx.lineTo(x + 0.004, y - 0.56);
  ctx.lineTo(x + 0.085, y);
  ctx.quadraticCurveTo(x, y + 0.04, x - 0.085, y);
  const gradient = ctx.createLinearGradient(x, y, x, y - 0.56);
  gradient.addColorStop(0, '#ffd27a');
  gradient.addColorStop(1, '#fff3c4');
  ctx.fillStyle = gradient;
  ctx.fill();
  noShadow(ctx);
  [0.1, 0.21, 0.32, 0.42].forEach((h) => {
    const half = 0.085 * (1 - h / 0.56);
    ctx.beginPath();
    ctx.moveTo(x - half, y - h + 0.015);
    ctx.quadraticCurveTo(x, y - h + 0.04, x + half, y - h - 0.035);
    stroke(ctx, 0.016, '#f0a93a');
  });
  ['#ff9ecb', '#ffd28a', '#a6e8c0', '#9ccaff', '#cfa8ff'].forEach((color, index) => {
    [-1, 1].forEach((side) => {
      ctx.beginPath();
      ctx.moveTo(x + side * (0.07 + index * 0.012), y + 0.01);
      ctx.bezierCurveTo(side * (0.32 + index * 0.03), y - 0.08 + index * 0.02, side * (0.56 + index * 0.02), y + 0.12 + index * 0.05, side * (0.5 + index * 0.025), y + 0.34 + index * 0.075 + Math.sin(f.t * 2 + index) * 0.015);
      stroke(ctx, 0.03, color);
    });
  });
  blush(ctx, f, 0.4, '255, 140, 200');
  [[-0.5, -0.55], [0.47, -0.45], [0.2, -0.78], [-0.24, -0.7]].forEach(([sx, sy], index) => twinkle(ctx, x + sx, f.top.y + sy + 0.3, 0.05 + 0.03 * Math.abs(Math.sin(f.t * 3 + index * 1.7)), index % 2 ? '#fff' : '#ffe58a'));
}

function crownPath(ctx, x, y) {
  ctx.beginPath();
  ctx.moveTo(x - 0.33, y);
  ctx.lineTo(x - 0.38, y - 0.28);
  ctx.lineTo(x - 0.19, y - 0.15);
  ctx.lineTo(x, y - 0.36);
  ctx.lineTo(x + 0.19, y - 0.15);
  ctx.lineTo(x + 0.38, y - 0.28);
  ctx.lineTo(x + 0.33, y);
  ctx.quadraticCurveTo(x, y + 0.055, x - 0.33, y);
  ctx.closePath();
}

function drawCrown(ctx, f) {
  const x = f.top.x;
  const y = f.top.y - 0.01;
  ctx.save();
  wobble(ctx, f, x, y, 0.5);
  shadow(ctx, f);
  crownPath(ctx, x, y);
  const gradient = ctx.createLinearGradient(x, y - 0.36, x, y);
  gradient.addColorStop(0, '#ffe9a3');
  gradient.addColorStop(0.6, '#ffcb52');
  gradient.addColorStop(1, '#e8a42c');
  ctx.fillStyle = gradient;
  ctx.fill();
  noShadow(ctx);
  stroke(ctx, 0.014, '#fff1c2');
  [[-0.38, -0.29], [0, -0.37], [0.38, -0.29]].forEach(([dx, dy]) => ellipse(ctx, x + dx, y + dy, 0.035, 0.035, '#fff7d6'));
  ellipse(ctx, x, y - 0.09, 0.05, 0.065, '#ff5e93');
  [-0.18, 0.18].forEach((dx) => ellipse(ctx, x + dx, y - 0.065, 0.032, 0.042, '#7cc6ff'));
  twinkle(ctx, x - 0.3, y - 0.34, 0.05 + 0.025 * Math.sin(f.t * 4), '#fff');
  twinkle(ctx, x + 0.26, y - 0.3, 0.045 + 0.025 * Math.sin(f.t * 4 + 2), '#fff');
  ctx.restore();
  blush(ctx, f, 0.45);
}

function drawFlowerCrown(ctx, f) {
  const flowers = [
    [-0.5, 0.1, 0.09, '#ffd0e4', '#ffc94d'], [-0.34, -0.04, 0.12, '#ff8fb8', '#fff2a8'],
    [-0.13, -0.12, 0.1, '#fff', '#ffc94d'], [0.1, -0.13, 0.13, '#c9b0ff', '#fff2a8'],
    [0.33, -0.05, 0.11, '#ffb37a', '#fff'], [0.5, 0.1, 0.09, '#fff', '#ff8fb8']
  ];
  [[-0.43, 0.04, -2.6], [-0.23, -0.1, -1.9], [0.0, -0.12, -1.3], [0.22, -0.11, -1.2], [0.43, 0.02, -0.5], [-0.55, 0.14, 2.6], [0.56, 0.14, 0.5]]
    .forEach(([x, y, angle]) => leaf(ctx, f.top.x + x, f.top.y + y, 0.17, angle));
  shadow(ctx, f, 0.035);
  flowers.forEach(([x, y, r, petal, center], index) => flower(ctx, f.top.x + x, f.top.y + y, r, petal, center, 5, index + Math.sin(f.t * 1.5 + index) * 0.06));
  noShadow(ctx);
  blush(ctx, f, 0.4);
}

function drawBow(ctx, f) {
  const x = f.top.x + 0.2;
  const y = f.top.y - 0.04;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(0.18 + Math.sin(f.t * 1.8) * 0.02 + (f.sway || 0) * 0.8);
  shadow(ctx, f);
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(side * 0.1, -0.22, side * 0.36, -0.22, side * 0.34, -0.01);
    ctx.bezierCurveTo(side * 0.36, 0.19, side * 0.1, 0.16, 0, 0);
    ctx.fillStyle = '#ff5d9e';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(side * 0.02, 0.04);
    ctx.lineTo(side * 0.2, 0.3);
    ctx.lineTo(side * 0.08, 0.27);
    ctx.lineTo(side * 0.04, 0.33);
    ctx.lineTo(-side * 0.01, 0.06);
    ctx.fillStyle = '#ee4389';
    ctx.fill();
  });
  noShadow(ctx);
  [-1, 1].forEach((side) => ellipse(ctx, side * 0.17, -0.05, 0.07, 0.042, 'rgba(255,255,255,.38)', side * 0.4));
  ellipse(ctx, 0, 0, 0.065, 0.085, '#ff7db2');
  ctx.restore();
  blush(ctx, f, 0.5);
}

function drawHeartGlasses(ctx, f) {
  const y = (f.eyeL.y + f.eyeR.y) / 2 + 0.01;
  shadow(ctx, f);
  [f.eyeL, f.eyeR].forEach((eye) => {
    heartPath(ctx, eye.x, y, 0.33);
    ctx.fillStyle = 'rgba(255, 62, 142, .55)';
    ctx.fill();
    stroke(ctx, 0.035, '#ff2f86');
  });
  noShadow(ctx);
  ctx.beginPath();
  ctx.moveTo(f.eyeL.x + 0.13, y - 0.05);
  ctx.quadraticCurveTo((f.eyeL.x + f.eyeR.x) / 2, y - 0.1, f.eyeR.x - 0.13, y - 0.05);
  ctx.moveTo(f.eyeL.x - 0.16, y - 0.04);
  ctx.lineTo(f.left.x, y - 0.02);
  ctx.moveTo(f.eyeR.x + 0.16, y - 0.04);
  ctx.lineTo(f.right.x, y - 0.02);
  stroke(ctx, 0.028, '#ff2f86');
  const sweep = ((f.t * 0.55) % 1.8) - 0.4; // vệt sáng quét qua mắt kính
  [f.eyeL, f.eyeR].forEach((eye) => {
    ctx.save();
    heartPath(ctx, eye.x, y, 0.3);
    ctx.clip();
    const x = eye.x - 0.2 + sweep * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 0.2);
    ctx.lineTo(x + 0.06, y - 0.2);
    ctx.lineTo(x - 0.06, y + 0.2);
    ctx.lineTo(x - 0.12, y + 0.2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,.5)';
    ctx.fill();
    ctx.restore();
    ellipse(ctx, eye.x - 0.065, y - 0.055, 0.045, 0.022, 'rgba(255,255,255,.75)', -0.6);
  });
}

function drawRoundGlasses(ctx, f) {
  const y = (f.eyeL.y + f.eyeR.y) / 2 + 0.005;
  shadow(ctx, f, 0.02);
  [f.eyeL, f.eyeR].forEach((eye) => {
    ctx.beginPath();
    ctx.arc(eye.x, y, 0.158, 0, TAU);
    ctx.fillStyle = 'rgba(190, 225, 255, .14)';
    ctx.fill();
    stroke(ctx, 0.022, '#3b2b30');
  });
  ctx.beginPath();
  ctx.moveTo(f.eyeL.x + 0.15, y - 0.03);
  ctx.quadraticCurveTo((f.eyeL.x + f.eyeR.x) / 2, y - 0.09, f.eyeR.x - 0.15, y - 0.03);
  ctx.moveTo(f.eyeL.x - 0.155, y - 0.03);
  ctx.lineTo(f.left.x, y - 0.01);
  ctx.moveTo(f.eyeR.x + 0.155, y - 0.03);
  ctx.lineTo(f.right.x, y - 0.01);
  stroke(ctx, 0.022, '#3b2b30');
  noShadow(ctx);
  [f.eyeL, f.eyeR].forEach((eye) => {
    ctx.beginPath();
    ctx.arc(eye.x, y, 0.112, Math.PI * 1.08, Math.PI * 1.45);
    stroke(ctx, 0.018, 'rgba(255,255,255,.7)');
  });
}

function drawHeadphones(ctx, f) {
  const top = f.top.y - 0.14;
  shadow(ctx, f);
  ctx.beginPath();
  ctx.moveTo(f.left.x - 0.08, 0.02);
  ctx.bezierCurveTo(f.left.x - 0.14, top + 0.06, f.top.x - 0.24, top, f.top.x, top);
  ctx.bezierCurveTo(f.top.x + 0.24, top, f.right.x + 0.14, top + 0.06, f.right.x + 0.08, 0.02);
  stroke(ctx, 0.085, '#ff8ab8');
  noShadow(ctx);
  stroke(ctx, 0.028, '#ffd1e3');
  [-1, 1].forEach((side) => {
    const x = side < 0 ? f.left.x - 0.09 : f.right.x + 0.09;
    shadow(ctx, f);
    ellipse(ctx, x, 0.09, 0.12, 0.17, '#ff6aa5', side * 0.08);
    noShadow(ctx);
    ellipse(ctx, x - side * 0.015, 0.09, 0.07, 0.11, '#ffc2da', side * 0.08);
    heart(ctx, x - side * 0.01, 0.09, 0.07, '#ff4f92', { shine: false });
    ctx.save();
    ctx.translate(f.top.x + side * 0.27, top + 0.04);
    ctx.rotate(side * 0.35);
    ctx.beginPath();
    ctx.moveTo(-0.11, 0.02);
    ctx.quadraticCurveTo(-0.05, -0.2, 0.0, -0.22);
    ctx.quadraticCurveTo(0.08, -0.14, 0.11, 0.02);
    ctx.quadraticCurveTo(0, -0.03, -0.11, 0.02);
    ctx.fillStyle = '#ff6aa5';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-0.05, -0.02);
    ctx.quadraticCurveTo(-0.02, -0.13, 0.0, -0.14);
    ctx.quadraticCurveTo(0.045, -0.09, 0.055, -0.02);
    ctx.fillStyle = '#ffd1e3';
    ctx.fill();
    ctx.restore();
  });
  [0, 1].forEach((i) => {
    const phase = (f.t * 0.45 + i * 0.5) % 1;
    const x = (i ? 1 : -1) * (0.68 + Math.sin(phase * 6) * 0.04);
    const y = 0.15 - phase * 0.65;
    ctx.save();
    ctx.globalAlpha = Math.sin(Math.PI * phase);
    ellipse(ctx, x, y, 0.045, 0.034, '#fff', -0.35);
    ctx.beginPath();
    ctx.moveTo(x + 0.04, y - 0.01);
    ctx.lineTo(x + 0.04, y - 0.17);
    ctx.quadraticCurveTo(x + 0.09, y - 0.16, x + 0.1, y - 0.1);
    stroke(ctx, 0.016, '#fff');
    ctx.restore();
  });
  blush(ctx, f, 0.35);
}

function drawNonLa(ctx, f) {
  const x = f.top.x;
  const brim = f.top.y + 0.06;
  shadow(ctx, f, 0.08, 'rgba(60, 30, 10, .35)', 0.04);
  ctx.beginPath();
  ctx.moveTo(x - 0.9, brim);
  ctx.quadraticCurveTo(x - 0.33, brim - 0.34, x, brim - 0.6);
  ctx.quadraticCurveTo(x + 0.33, brim - 0.34, x + 0.9, brim);
  ctx.quadraticCurveTo(x, brim + 0.13, x - 0.9, brim);
  const gradient = ctx.createLinearGradient(x - 0.9, brim - 0.4, x + 0.9, brim);
  gradient.addColorStop(0, '#f6e3b4');
  gradient.addColorStop(0.5, '#fff3cf');
  gradient.addColorStop(1, '#e8cc8f');
  ctx.fillStyle = gradient;
  ctx.fill();
  noShadow(ctx);
  [0.16, 0.3, 0.42, 0.52].forEach((rise) => {
    const half = 0.9 * (1 - rise / 0.62);
    ctx.beginPath();
    ctx.moveTo(x - half, brim - rise + 0.035);
    ctx.quadraticCurveTo(x, brim - rise + 0.105, x + half, brim - rise + 0.035);
    stroke(ctx, 0.008, 'rgba(160, 120, 60, .45)');
  });
  [-0.55, -0.2, 0.2, 0.55].forEach((dx) => {
    ctx.beginPath();
    ctx.moveTo(x, brim - 0.59);
    ctx.lineTo(x + dx, brim + 0.01);
    stroke(ctx, 0.006, 'rgba(160, 120, 60, .3)');
  });
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(x + side * 0.52, brim + 0.02);
    ctx.quadraticCurveTo(side * 0.56, 0.45, side * 0.09, f.chin.y + 0.06);
    stroke(ctx, 0.022, '#e0568b');
  });
  heart(ctx, f.chin.x, f.chin.y + 0.07, 0.11, '#e0568b', { shine: false });
  blush(ctx, f, 0.4);
}

function santaHat(ctx, f) {
  const x = f.top.x;
  const y = f.top.y + 0.06;
  shadow(ctx, f);
  ctx.beginPath();
  ctx.moveTo(x - 0.45, y);
  ctx.bezierCurveTo(x - 0.38, y - 0.5, x + 0.1, y - 0.72, x + 0.42, y - 0.42);
  ctx.quadraticCurveTo(x + 0.6, y - 0.24, x + 0.58, y - 0.04);
  ctx.quadraticCurveTo(x + 0.46, y - 0.25, x + 0.33, y - 0.24);
  ctx.quadraticCurveTo(x + 0.45, y - 0.08, x + 0.45, y);
  ctx.closePath();
  ctx.fillStyle = '#e0344f';
  ctx.fill();
  noShadow(ctx);
  ellipse(ctx, x + 0.58, y - 0.02, 0.095, 0.095, '#fff');
  ctx.beginPath();
  ctx.moveTo(x - 0.47, y + 0.015);
  ctx.quadraticCurveTo(x, y - 0.1, x + 0.47, y + 0.015);
  stroke(ctx, 0.14, '#fff');
}

function drawSanta(ctx, f) {
  santaHat(ctx, f);
  softSpot(ctx, f.nose.x, f.nose.y, 0.1, 0.08, 'rgba(255, 70, 80, .75)');
  blush(ctx, f, 0.55, '255, 80, 90');
  // Râu bông trắng khi há miệng.
  if (f.mouthOpen > 0.3) {
    [[-0.3, 0.02], [-0.17, 0.11], [0, 0.15], [0.17, 0.11], [0.3, 0.02], [-0.09, 0.2], [0.09, 0.2]].forEach(([dx, dy]) => ellipse(ctx, f.chin.x + dx, f.chin.y - 0.04 + dy, 0.12, 0.1, 'rgba(255,255,255,.96)'));
  }
}

function drawParty(ctx, f) {
  const x = f.top.x - 0.12;
  const y = f.top.y + 0.04;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.22);
  shadow(ctx, f);
  ctx.beginPath();
  ctx.moveTo(-0.24, 0);
  ctx.lineTo(0, -0.58);
  ctx.lineTo(0.24, 0);
  ctx.quadraticCurveTo(0, 0.07, -0.24, 0);
  ctx.fillStyle = '#7c5cff';
  ctx.fill();
  noShadow(ctx);
  ctx.save();
  ctx.clip();
  ['#ffd35c', '#ff6fa8', '#5fe0c0'].forEach((color, index) => {
    ctx.beginPath();
    ctx.moveTo(-0.3, -0.06 - index * 0.17);
    ctx.lineTo(0.3, -0.2 - index * 0.17);
    stroke(ctx, 0.055, color);
  });
  ctx.restore();
  for (let i = 0; i < 7; i += 1) {
    const angle = (i / 7) * TAU + f.t;
    ctx.beginPath();
    ctx.moveTo(0, -0.58);
    ctx.lineTo(Math.cos(angle) * 0.09, -0.58 + Math.sin(angle) * 0.09);
    stroke(ctx, 0.022, i % 2 ? '#ffd35c' : '#ff6fa8');
  }
  ctx.restore();
  blush(ctx, f, 0.45);
}

function drawStrawberry(ctx, f) {
  const x = f.top.x;
  const y = f.top.y + 0.08;
  shadow(ctx, f);
  ctx.beginPath();
  ctx.moveTo(x - 0.52, y);
  ctx.bezierCurveTo(x - 0.5, y - 0.38, x - 0.22, y - 0.5, x, y - 0.5);
  ctx.bezierCurveTo(x + 0.22, y - 0.5, x + 0.5, y - 0.38, x + 0.52, y);
  ctx.quadraticCurveTo(x, y - 0.13, x - 0.52, y);
  ctx.fillStyle = '#ff4d6d';
  ctx.fill();
  noShadow(ctx);
  [[-0.32, -0.16], [-0.14, -0.3], [0.06, -0.17], [0.24, -0.3], [0.36, -0.13], [-0.04, -0.39]].forEach(([dx, dy]) => ellipse(ctx, x + dx, y + dy, 0.016, 0.027, '#ffe9a8', dx));
  for (let i = -2; i <= 2; i += 1) leaf(ctx, x, y - 0.48, 0.2, -Math.PI / 2 + i * 0.72, '#4fae5c');
  ctx.beginPath();
  ctx.moveTo(x, y - 0.5);
  ctx.quadraticCurveTo(x + 0.02, y - 0.64, x + 0.09, y - 0.67);
  stroke(ctx, 0.04, '#3f8f4a');
  blush(ctx, f, 0.6, '255, 70, 110');
  [f.cheekL, f.cheekR].forEach((cheek, index) => {
    const cx = cheek.x + (index ? 0.05 : -0.05);
    heart(ctx, cx, cheek.y + 0.02, 0.085, '#ff4d6d', { shine: false });
    leaf(ctx, cx, cheek.y - 0.012, 0.055, -2.2, '#4fae5c');
    leaf(ctx, cx, cheek.y - 0.012, 0.055, -0.9, '#4fae5c');
  });
}

function drawGentleman(ctx, f) {
  const x = f.top.x;
  const y = f.top.y + 0.02;
  shadow(ctx, f);
  ctx.beginPath();
  ctx.rect(x - 0.3, y - 0.52, 0.6, 0.5);
  ctx.fillStyle = '#26222c';
  ctx.fill();
  ellipse(ctx, x, y - 0.52, 0.3, 0.06, '#37323f');
  ellipse(ctx, x, y - 0.02, 0.48, 0.075, '#26222c');
  noShadow(ctx);
  ctx.beginPath();
  ctx.rect(x - 0.3, y - 0.17, 0.6, 0.085);
  ctx.fillStyle = '#d94f70';
  ctx.fill();
  const my = (f.nose.y + f.upperLip.y) / 2 + 0.025;
  shadow(ctx, f, 0.02);
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(f.nose.x, my - 0.025);
    ctx.bezierCurveTo(f.nose.x + side * 0.08, my - 0.07, f.nose.x + side * 0.17, my + 0.04, f.nose.x + side * 0.27, my - 0.045);
    ctx.bezierCurveTo(f.nose.x + side * 0.23, my + 0.07, f.nose.x + side * 0.09, my + 0.08, f.nose.x, my + 0.015);
    ctx.fillStyle = '#3a2a22';
    ctx.fill();
  });
  noShadow(ctx);
  ctx.beginPath();
  ctx.arc(f.eyeR.x, f.eyeR.y, 0.15, 0, TAU);
  stroke(ctx, 0.022, '#d9b45c');
  ctx.beginPath();
  ctx.moveTo(f.eyeR.x + 0.12, f.eyeR.y + 0.09);
  ctx.quadraticCurveTo(f.right.x + 0.06, 0.35, f.right.x - 0.08, 0.6);
  stroke(ctx, 0.011, '#d9b45c');
  const by = f.chin.y + 0.13;
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(f.chin.x, by);
    ctx.lineTo(f.chin.x + side * 0.2, by - 0.09);
    ctx.lineTo(f.chin.x + side * 0.2, by + 0.09);
    ctx.closePath();
    ctx.fillStyle = '#d94f70';
    ctx.fill();
  });
  ellipse(ctx, f.chin.x, by, 0.04, 0.045, '#b83a58');
}

function drawBlush(ctx, f) {
  blush(ctx, f, 0.75);
  softSpot(ctx, f.nose.x, f.nose.y - 0.02, 0.1, 0.07, 'rgba(255, 120, 150, .45)');
  [f.cheekL, f.cheekR].forEach((cheek, side) => {
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      const x = cheek.x + (side ? 0.01 : -0.11) + i * 0.045;
      ctx.moveTo(x + 0.02, cheek.y - 0.015);
      ctx.lineTo(x - 0.01, cheek.y + 0.045);
      stroke(ctx, 0.01, 'rgba(255, 255, 255, .7)');
    }
  });
  twinkle(ctx, f.cheekR.x + 0.12, f.cheekR.y - 0.12, 0.05 + 0.02 * Math.sin(f.t * 4), '#fff');
  twinkle(ctx, f.cheekL.x - 0.1, f.cheekL.y - 0.16, 0.035 + 0.02 * Math.sin(f.t * 4 + 2), '#fff');
}

function drawFloatingHearts(ctx, f) {
  const count = f.smile > 0.45 ? 16 : 9;
  for (let i = 0; i < count; i += 1) {
    const phase = (f.t * (0.2 + noise(i, 2) * 0.16) + noise(i, 3)) % 1;
    const side = i % 2 ? 1 : -1;
    const x = f.top.x + side * (0.42 + noise(i, 4) * 0.45) + Math.sin(f.t * 2 + i) * 0.05;
    const y = 0.75 - phase * 1.7;
    ctx.save();
    ctx.globalAlpha = Math.sin(Math.PI * phase);
    heart(ctx, x, y, 0.09 + noise(i, 5) * 0.13, ['#ff4f8b', '#ff8fb8', '#ffc2d8', '#ff6f7d'][i % 4], { outline: 'rgba(255,255,255,.8)' });
    ctx.restore();
  }
  blush(ctx, f, 0.4);
}

function drawHeartEyes(ctx, f) {
  const pulse = 1 + Math.sin(f.t * 6) * 0.07 + f.smile * 0.18 + f.mouthOpen * 0.25;
  shadow(ctx, f, 0.04);
  [f.eyeL, f.eyeR].forEach((eye) => heart(ctx, eye.x, eye.y + 0.01, 0.23 * pulse, '#ff2f6d', { outline: '#fff' }));
  noShadow(ctx);
  if (f.smile > 0.4 || f.mouthOpen > 0.3) {
    for (let i = 0; i < 6; i += 1) {
      const phase = (f.t * 0.8 + i / 6) % 1;
      const angle = (i / 6) * TAU;
      ctx.save();
      ctx.globalAlpha = 1 - phase;
      heart(ctx, Math.cos(angle) * (0.35 + phase * 0.5), Math.sin(angle) * (0.2 + phase * 0.4), 0.1, '#ff7aa8', { shine: false });
      ctx.restore();
    }
  }
  blush(ctx, f, 0.55);
}

function drawButterflies(ctx, f) {
  const palette = [['#8fd3ff', '#fff'], ['#ffa8d2', '#fff3a8'], ['#c9a7ff', '#fff'], ['#ffd07a', '#fff'], ['#9ff0c8', '#fff']];
  palette.forEach((colors, i) => {
    const angle = f.t * (0.5 + noise(i, 1) * 0.3) + (i / palette.length) * TAU;
    const x = f.top.x + Math.cos(angle) * (0.68 + noise(i, 2) * 0.12);
    const y = f.top.y + 0.18 + Math.sin(angle * 1.3) * 0.22 - (i % 2) * 0.1;
    butterfly(ctx, x, y, 0.15 + noise(i, 3) * 0.06, colors, Math.sin(f.t * 11 + i * 2), Math.sin(angle) * 0.35);
  });
  butterfly(ctx, f.nose.x + 0.03, f.nose.y - 0.04, 0.09, ['#ffa8d2', '#fff'], Math.sin(f.t * 3) * 0.6 + 0.4, -0.2);
  blush(ctx, f, 0.4);
}

function drawSparkle(ctx, f) {
  for (let i = 0; i < 26; i += 1) {
    const side = i % 2 ? 1 : -1;
    const cheek = side > 0 ? f.cheekR : f.cheekL;
    const x = cheek.x + (noise(i, 1) - 0.5) * 0.26;
    const y = cheek.y - 0.09 + (noise(i, 2) - 0.5) * 0.14;
    const glow = 0.45 + 0.55 * Math.abs(Math.sin(f.t * 3 + i));
    twinkle(ctx, x, y, 0.012 + noise(i, 3) * 0.022 * glow, ['#fff', '#ffd6f3', '#d8f3ff', '#ffedae'][i % 4]);
  }
  for (let i = 0; i < 9; i += 1) {
    const angle = -Math.PI + (i / 8) * Math.PI;
    const r = 0.72 + noise(i, 4) * 0.2;
    const size = 0.045 + 0.05 * Math.abs(Math.sin(f.t * 2.4 + i * 1.3));
    twinkle(ctx, f.top.x + Math.cos(angle) * r, 0.05 + Math.sin(angle) * r, size, i % 3 ? '#fff6c2' : '#fff');
  }
  blush(ctx, f, 0.35, '255, 130, 190');
}

function wing(ctx, side) {
  [[0, 0, 0.62, 0.15, -0.35], [0.02, 0.14, 0.55, 0.13, -0.05], [0.03, 0.27, 0.45, 0.11, 0.25], [0.02, 0.38, 0.32, 0.085, 0.55]].forEach(([x, y, length, width, angle]) => {
    ctx.save();
    ctx.translate(side * x, y);
    ctx.scale(side, 1);
    ctx.rotate(angle);
    ellipse(ctx, length / 2, 0, length / 2, width / 2, 'rgba(255,255,255,.93)');
    stroke(ctx, 0.008, 'rgba(170, 190, 255, .7)');
    ctx.restore();
  });
}

function drawAngel(ctx, f) {
  [-1, 1].forEach((side) => {
    ctx.save();
    ctx.translate(side * 0.66, 0.12);
    ctx.rotate(side * Math.sin(f.t * 2.2) * 0.07);
    shadow(ctx, f, 0.09, 'rgba(160, 190, 255, .8)', 0);
    wing(ctx, side);
    ctx.restore();
  });
  const y = f.top.y - 0.3 + Math.sin(f.t * 2) * 0.025;
  ctx.save();
  shadow(ctx, f, 0.11, 'rgba(255, 220, 90, .95)', 0);
  ctx.beginPath();
  ctx.ellipse(f.top.x, y, 0.33, 0.085, 0, 0, TAU);
  stroke(ctx, 0.05, '#ffe27a');
  noShadow(ctx);
  stroke(ctx, 0.016, '#fff8d8');
  ctx.restore();
  blush(ctx, f, 0.4);
}

function drawDevil(ctx, f) {
  [-1, 1].forEach((side) => {
    ctx.save();
    ctx.translate(f.top.x + side * 0.25, f.top.y + 0.05);
    ctx.rotate(side * 0.22);
    shadow(ctx, f);
    ctx.beginPath();
    ctx.moveTo(-0.09 * side, 0);
    ctx.quadraticCurveTo(-0.02 * side, -0.27, 0.17 * side, -0.32);
    ctx.quadraticCurveTo(0.08 * side, -0.16, 0.12 * side, 0.02);
    ctx.quadraticCurveTo(0, 0.05, -0.09 * side, 0);
    ctx.fillStyle = '#ff3d63';
    ctx.fill();
    noShadow(ctx);
    ctx.beginPath();
    ctx.moveTo(-0.02 * side, -0.06);
    ctx.quadraticCurveTo(0.02 * side, -0.19, 0.11 * side, -0.25);
    stroke(ctx, 0.018, 'rgba(255,255,255,.55)');
    ctx.restore();
  });
  const sway = Math.sin(f.t * 3) * 0.08;
  ctx.beginPath();
  ctx.moveTo(f.right.x - 0.06, 0.62);
  ctx.bezierCurveTo(f.right.x + 0.34, 0.72, f.right.x + 0.14 + sway, 0.22, f.right.x + 0.34 + sway, 0.14);
  stroke(ctx, 0.038, '#e8345c');
  ctx.save();
  ctx.translate(f.right.x + 0.34 + sway, 0.14);
  ctx.rotate(0.5);
  heart(ctx, 0, -0.03, 0.14, '#ff3d63', { shine: false });
  ctx.restore();
  blush(ctx, f, 0.6, '255, 60, 90');
  if (f.smile > 0.35) {
    [-0.075, 0.045].forEach((dx) => {
      ctx.beginPath();
      ctx.moveTo(f.upperLip.x + dx, f.upperLip.y - 0.005);
      ctx.lineTo(f.upperLip.x + dx + 0.03, f.upperLip.y - 0.005);
      ctx.lineTo(f.upperLip.x + dx + 0.015, f.upperLip.y + 0.055);
      ctx.closePath();
      ctx.fillStyle = '#fff';
      ctx.fill();
    });
  }
}

function drawRainbow(ctx, f) {
  const open = f.mouthOpen > 0.3;
  if (open) {
    const x = f.mouth.x;
    const y = f.mouth.y;
    ['#ff5d6c', '#ff9f45', '#ffe25c', '#6fdd8b', '#56b9ff', '#9d7bff'].forEach((color, index) => {
      const offset = (index - 2.5) * 0.052;
      ctx.beginPath();
      ctx.moveTo(x + offset * 0.55, y);
      for (let step = 1; step <= 12; step += 1) {
        const k = step / 12;
        ctx.lineTo(x + offset * (0.55 + k * 1.4) + Math.sin(f.t * 6 - k * 5) * 0.03 * k, y + k * 1.05);
      }
      stroke(ctx, 0.056, color);
    });
    for (let i = 0; i < 8; i += 1) {
      const phase = (f.t * 0.9 + i / 8) % 1;
      twinkle(ctx, x + (noise(i, 1) - 0.5) * 0.6, y + phase * 1.0, 0.035, '#fff');
    }
    [-1, 1].forEach((side) => {
      [[0, 0, 0.13], [0.1, 0.03, 0.1], [-0.1, 0.03, 0.09]].forEach(([dx, dy, r]) => ellipse(ctx, x + side * 0.22 + dx, y + 1.06 + dy, r, r * 0.8, 'rgba(255,255,255,.96)'));
    });
  }
  // Cầu vồng nhỏ trên đầu làm dấu hiệu "há miệng ra nha".
  ['#ff5d6c', '#ffb14a', '#ffe25c', '#6fdd8b', '#56b9ff'].forEach((color, index) => {
    ctx.beginPath();
    ctx.arc(f.top.x, f.top.y + 0.04, 0.5 - index * 0.045, Math.PI * 1.16, Math.PI * 1.84);
    stroke(ctx, 0.042, color);
  });
  blush(ctx, f, 0.45);
}

function drawKiss(ctx, f) {
  // Dấu son trên má.
  ctx.save();
  ctx.translate(f.cheekR.x + 0.02, f.cheekR.y + 0.05);
  ctx.rotate(-0.35);
  ellipse(ctx, -0.035, -0.016, 0.048, 0.026, 'rgba(225, 30, 80, .82)', 0.35);
  ellipse(ctx, 0.035, -0.016, 0.048, 0.026, 'rgba(225, 30, 80, .82)', -0.35);
  ellipse(ctx, 0, 0.022, 0.072, 0.028, 'rgba(225, 30, 80, .82)');
  ctx.restore();
  if (f.pucker > 0.55) {
    for (let i = 0; i < 7; i += 1) {
      const phase = (f.t * 0.75 + i / 7) % 1;
      const x = f.mouth.x + Math.sin(phase * 5 + i) * 0.12 + (noise(i, 2) - 0.5) * phase * 0.9;
      const y = f.mouth.y - phase * 0.35 + (noise(i, 3) - 0.5) * phase * 0.5;
      ctx.save();
      ctx.globalAlpha = 1 - phase;
      heart(ctx, x, y, 0.07 + phase * 0.14, '#ff3f7f', { outline: '#fff' });
      ctx.restore();
    }
  }
  heart(ctx, f.top.x + 0.42, f.top.y - 0.08 + Math.sin(f.t * 3) * 0.02, 0.16, '#ff5c93', { outline: '#fff' });
  heart(ctx, f.top.x + 0.56, f.top.y + 0.09 + Math.sin(f.t * 3 + 1) * 0.02, 0.09, '#ff9cc0', { outline: '#fff' });
  blush(ctx, f, 0.55);
}

function drawTears(ctx, f) {
  [[f.eyeL, -1], [f.eyeR, 1]].forEach(([eye, side]) => {
    const x = eye.x + side * 0.015;
    ctx.beginPath();
    ctx.moveTo(x - 0.055, eye.y + 0.05);
    ctx.quadraticCurveTo(x - 0.09 + side * 0.02, eye.y + 0.35, x - 0.075 + side * 0.04, f.chin.y - 0.06);
    ctx.lineTo(x + 0.065 + side * 0.04, f.chin.y - 0.06);
    ctx.quadraticCurveTo(x + 0.08 + side * 0.02, eye.y + 0.35, x + 0.055, eye.y + 0.05);
    ctx.closePath();
    ctx.fillStyle = 'rgba(110, 200, 255, .5)';
    ctx.fill();
    for (let i = 0; i < 3; i += 1) {
      const phase = (f.t * 0.9 + i / 3 + (side > 0 ? 0.17 : 0)) % 1;
      ellipse(ctx, x + side * 0.04 * phase, eye.y + 0.1 + phase * (f.chin.y - eye.y - 0.1), 0.03, 0.046, 'rgba(235, 250, 255, .92)');
    }
  });
  blush(ctx, f, 0.55, '255, 90, 110');
}

function cloud(ctx, x, y, size, color = 'rgba(255,255,255,.95)') {
  [[0, 0, 1], [-0.85, 0.22, 0.68], [0.85, 0.2, 0.72], [-0.35, -0.42, 0.7], [0.4, -0.34, 0.62]].forEach(([dx, dy, r]) => ellipse(ctx, x + dx * size, y + dy * size, r * size, r * size * 0.82, color));
}

function drawDreamCloud(ctx, f) {
  const drift = Math.sin(f.t * 0.9) * 0.05;
  cloud(ctx, f.top.x - 0.52 + drift, f.top.y - 0.14, 0.14);
  cloud(ctx, f.top.x + 0.56 - drift, f.top.y - 0.02, 0.12, 'rgba(230, 240, 255, .95)');
  cloud(ctx, f.top.x + 0.1, f.top.y - 0.34, 0.1, 'rgba(255, 236, 246, .95)');
  ctx.save();
  ctx.translate(f.top.x - 0.14, f.top.y - 0.42);
  ctx.beginPath();
  ctx.arc(0, 0, 0.14, Math.PI * 0.35, Math.PI * 1.65);
  ctx.quadraticCurveTo(-0.05, 0, Math.cos(Math.PI * 0.35) * 0.14, Math.sin(Math.PI * 0.35) * 0.14);
  ctx.fillStyle = '#ffe27a';
  ctx.fill();
  ctx.restore();
  [[0.38, -0.34], [-0.7, 0.12], [0.72, 0.28], [-0.42, -0.45]].forEach(([dx, dy], i) => {
    starPath(ctx, f.top.x + dx, f.top.y + dy, 0.04 + 0.018 * Math.abs(Math.sin(f.t * 2.5 + i)));
    ctx.fillStyle = '#ffe27a';
    ctx.fill();
  });
  blush(ctx, f, 0.45);
}

function drawSnowFace(ctx, f) {
  ctx.beginPath();
  ctx.moveTo(f.top.x - 0.5, f.top.y + 0.05);
  ctx.quadraticCurveTo(f.top.x, f.top.y - 0.25, f.top.x + 0.5, f.top.y + 0.05);
  stroke(ctx, 0.11, '#7cc6ef');
  [-1, 1].forEach((side) => {
    const x = side < 0 ? f.left.x - 0.04 : f.right.x + 0.04;
    ellipse(ctx, x, 0.08, 0.12, 0.14, '#bfe6ff');
    ellipse(ctx, x, 0.08, 0.075, 0.09, '#fff');
  });
  blush(ctx, f, 0.6, '255, 90, 120');
  softSpot(ctx, f.nose.x, f.nose.y, 0.085, 0.065, 'rgba(255, 80, 100, .55)');
}

function drawWeddingBride(ctx, f) {
  ctx.save();
  ctx.globalAlpha = 0.42;
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(f.top.x, f.top.y - 0.08);
    ctx.bezierCurveTo(side * 0.72, f.top.y - 0.12, side * 0.8, 0.35, side * 0.95, f.chin.y + 0.35);
    ctx.bezierCurveTo(side * 0.66, f.chin.y + 0.2, side * 0.58, 0.2, side * 0.46, f.top.y + 0.16);
    ctx.quadraticCurveTo(side * 0.24, f.top.y - 0.02, f.top.x, f.top.y - 0.08);
    ctx.fillStyle = '#fff';
    ctx.fill();
  });
  ctx.restore();
  [-0.36, -0.18, 0, 0.18, 0.36].forEach((dx, i) => flower(ctx, f.top.x + dx, f.top.y - 0.03 - (0.36 - Math.abs(dx)) * 0.2, i === 2 ? 0.1 : 0.075, '#fff', i === 2 ? '#ff8fb8' : '#ffd35c', 5, i));
  twinkle(ctx, f.top.x, f.top.y - 0.24, 0.07 + 0.02 * Math.sin(f.t * 3), '#fff');
  blush(ctx, f, 0.6);
}

function drawWeddingGroom(ctx, f) {
  drawGentlemanHatOnly(ctx, f);
  const by = f.chin.y + 0.13;
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(f.chin.x, by);
    ctx.lineTo(f.chin.x + side * 0.21, by - 0.095);
    ctx.lineTo(f.chin.x + side * 0.21, by + 0.095);
    ctx.closePath();
    ctx.fillStyle = '#26222c';
    ctx.fill();
  });
  ellipse(ctx, f.chin.x, by, 0.045, 0.05, '#4a4452');
  flower(ctx, f.chin.x + 0.36, by + 0.08, 0.075, '#ff8fb8', '#fff2a8');
  blush(ctx, f, 0.3);
}

function drawGentlemanHatOnly(ctx, f) {
  const x = f.top.x;
  const y = f.top.y + 0.02;
  shadow(ctx, f);
  ctx.beginPath();
  ctx.rect(x - 0.28, y - 0.46, 0.56, 0.44);
  ctx.fillStyle = '#26222c';
  ctx.fill();
  ellipse(ctx, x, y - 0.46, 0.28, 0.055, '#37323f');
  ellipse(ctx, x, y - 0.02, 0.45, 0.07, '#26222c');
  noShadow(ctx);
  ctx.beginPath();
  ctx.rect(x - 0.28, y - 0.16, 0.56, 0.08);
  ctx.fillStyle = '#fff';
  ctx.fill();
}

// Trái tim lớn đung đưa giữa hai người (hoặc trên đầu nếu chỉ có một người).
function coupleScene(ctx, faces, env) {
  if (!faces.length) return;
  const sorted = [...faces].sort((a, b) => a.center.x - b.center.x);
  const t = env.t;
  if (sorted.length >= 2) {
    const [a, b] = sorted;
    const unit = (a.unit + b.unit) / 2;
    const x1 = a.center.x;
    const y1 = a.topPoint.y - unit * 0.15;
    const x2 = b.center.x;
    const y2 = b.topPoint.y - unit * 0.15;
    const midX = (x1 + x2) / 2;
    const peak = Math.min(y1, y2) - unit * 0.55;
    for (let i = 0; i <= 12; i += 1) {
      const k = i / 12;
      const x = (1 - k) ** 2 * x1 + 2 * (1 - k) * k * midX + k ** 2 * x2;
      const y = (1 - k) ** 2 * y1 + 2 * (1 - k) * k * peak + k ** 2 * y2;
      const beat = 1 + Math.sin(t * 5 - i * 0.7) * 0.22;
      heart(ctx, x, y, unit * (i === 6 ? 0.3 : 0.11) * beat, i % 2 ? '#ff8fb8' : '#ff4f8b', { outline: '#fff' });
    }
  } else {
    const face = sorted[0];
    const beat = 1 + Math.sin(t * 5) * 0.1;
    heart(ctx, face.center.x, face.topPoint.y - face.unit * 0.42, face.unit * 0.36 * beat, '#ff4f8b', { outline: '#fff' });
    heart(ctx, face.center.x + face.unit * 0.38, face.topPoint.y - face.unit * 0.22, face.unit * 0.15, '#ff9cc0', { outline: '#fff' });
  }
}

function drawCouple(ctx, f) {
  blush(ctx, f, 0.6);
  [f.cheekL, f.cheekR].forEach((cheek, i) => heart(ctx, cheek.x + (i ? 0.04 : -0.04), cheek.y, 0.085, '#ff5c93', { outline: '#fff', shine: false }));
}

// Người bên trái làm chú rể, người bên phải làm cô dâu; một mình thì đội voan cô dâu.
function drawWedding(ctx, f) {
  if (f.count >= 2 && f.index === 0) drawWeddingGroom(ctx, f);
  else drawWeddingBride(ctx, f);
}

function drawMatching(ctx, f) {
  if (f.index % 2 === 0) drawBunny(ctx, f);
  else drawCat(ctx, f);
}

// ---- Hiệu ứng toàn khung hình -------------------------------------------------------------------------

function snowScene(ctx, faces, env) {
  const { width, height, t } = env;
  const count = 90;
  for (let i = 0; i < count; i += 1) {
    const depth = noise(i, 1);
    const size = (0.003 + depth * 0.008) * width;
    const x = (noise(i, 2) * width + Math.sin(t * (0.6 + depth) + i) * width * 0.02 + width) % width;
    const y = ((noise(i, 3) + t * (0.04 + depth * 0.09)) % 1) * (height + size * 2) - size;
    ellipse(ctx, x, y, size, size, `rgba(255,255,255,${0.55 + depth * 0.4})`);
  }
}

function confettiScene(ctx, faces, env) {
  const { width, height, t } = env;
  for (let i = 0; i < 60; i += 1) {
    const y = ((noise(i, 3) + t * (0.08 + noise(i, 4) * 0.12)) % 1) * height;
    const x = (noise(i, 2) * width + Math.sin(t * 2 + i) * width * 0.015 + width) % width;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(t * (2 + noise(i, 5) * 3) + i);
    ctx.fillStyle = ['#ff6fa8', '#ffd35c', '#5fe0c0', '#7c9cff', '#c77dff'][i % 5];
    ctx.fillRect(-width * 0.007, -width * 0.0035, width * 0.014, width * 0.007);
    ctx.restore();
  }
}

// ---- Hiệu ứng theo biểu cảm ----------------------------------------------------------------------------
const PINKS = ['#ff3d7f', '#ff6fa8', '#ff9fc4', '#ff5c8a'];
const STARS = ['#fff6a8', '#ffc1e3', '#ffffff', '#b9e3ff'];
const SOAP = ['rgba(150,200,255,.95)', 'rgba(255,170,220,.95)', 'rgba(175,255,215,.95)'];

/** Tim và sao xoay quanh đầu: nửa vòng phía sau bị đầu che nên trông như bay thật quanh người. */
function drawOrbit(ctx, f) {
  const items = Array.from({ length: 8 }, (_, i) => {
    const angle = f.t * 1.7 + (i * TAU) / 8 + (f.yaw || 0);
    const depth = Math.sin(angle);
    return { i, depth, x: Math.cos(angle) * 0.86, y: f.top.y - 0.14 + depth * 0.14 + Math.sin(f.t * 3 + i) * 0.02 };
  }).sort((a, b) => a.depth - b.depth);
  for (const item of items) {
    ctx.save();
    if (item.depth < 0) {
      ctx.beginPath();
      ctx.rect(-4, -4, 8, 8);
      ctx.moveTo(0.54, 0.02);
      ctx.ellipse(0, 0.02, 0.54, 0.84, 0, 0, TAU);
      ctx.clip('evenodd');
    }
    const size = 0.2 + item.depth * 0.065;
    if (item.i % 2) heart(ctx, item.x, item.y, size, item.i % 4 === 1 ? '#ff4f8b' : '#ff9fc4', { outline: 'rgba(255,255,255,.9)' });
    else twinkle(ctx, item.x, item.y, size * 0.7, item.i % 4 ? '#fff6a8' : '#ffffff');
    ctx.restore();
  }
  blush(ctx, f, 0.35);
}

function drawBubbles(ctx, f) {
  [[-0.68, -0.22, 0.17], [0.7, -0.42, 0.13], [0.64, 0.36, 0.095], [-0.6, 0.42, 0.07]].forEach(([x, y, r], i) => {
    const bob = Math.sin(f.t * 1.6 + i * 2) * 0.05;
    const gradient = ctx.createRadialGradient(x - r * 0.3, y + bob - r * 0.3, r * 0.1, x, y + bob, r);
    gradient.addColorStop(0, 'rgba(255,255,255,.3)');
    gradient.addColorStop(0.72, 'rgba(255,255,255,.04)');
    gradient.addColorStop(1, SOAP[i % SOAP.length]);
    ellipse(ctx, x, y + bob, r, r, gradient);
    ellipse(ctx, x - r * 0.36, y + bob - r * 0.42, r * 0.24, r * 0.13, 'rgba(255,255,255,.95)', -0.7);
  });
  // Chu môi: que thổi bong bóng hiện ra trước miệng.
  if (f.pucker > 0.4) {
    const { x, y } = f.mouth;
    ctx.beginPath();
    ctx.moveTo(x + 0.04, y + 0.02);
    ctx.lineTo(x + 0.3, y + 0.14);
    stroke(ctx, 0.022, '#ff7db2');
    ctx.beginPath();
    ctx.arc(x, y, 0.05, 0, TAU);
    stroke(ctx, 0.018, '#ff7db2');
  }
  blush(ctx, f, 0.4);
}

function drawBlinkStars(ctx, f) {
  [f.eyeL, f.eyeR].forEach((eye, side) => {
    for (let i = 0; i < 3; i += 1) {
      const pulse = Math.max(0, Math.sin(f.t * 3 + i * 2.1 + side));
      const angle = Math.PI * (side ? 1.7 + i * 0.16 : 1.3 - i * 0.16);
      twinkle(ctx, eye.x + Math.cos(angle) * 0.17, eye.y + Math.sin(angle) * 0.13, 0.02 + 0.032 * pulse, i % 2 ? '#fff6a8' : '#ffffff');
    }
  });
  blush(ctx, f, 0.3);
}

const EMITTERS = {
  hearts: [
    { when: 'mouth', from: 'mouth', shape: 'heart', rate: 16, speed: [0.8, 1.7], angle: [-2.35, -0.8], gravity: 0.5, life: [1, 1.9], size: [0.1, 0.22], colors: PINKS, spin: 1.5 },
    { when: 'smile', from: 'cheeks', shape: 'heart', rate: 3, speed: [0.25, 0.55], angle: [-2.4, -0.7], life: [0.9, 1.4], size: [0.07, 0.12], colors: PINKS, spin: 1 }
  ],
  kiss: [{ when: 'pucker', from: 'mouth', shape: 'heart', rate: 7, speed: [0.5, 1.1], angle: [-2, -1.1], gravity: -0.2, life: [1.1, 1.8], size: [0.12, 0.24], colors: PINKS, spin: 1 }],
  rainbow: [{ when: 'mouth', from: 'mouth', shape: 'star', rate: 14, speed: [0.7, 1.5], angle: [0.5, 2.6], gravity: 0.9, life: [0.8, 1.5], size: [0.08, 0.17], colors: STARS }],
  unicorn: [{ when: 'mouth', from: 'mouth', shape: 'star', rate: 18, speed: [0.6, 1.4], angle: [-2.5, -0.65], gravity: 0.4, life: [0.9, 1.6], size: [0.09, 0.18], colors: ['#ff9ecb', '#ffd28a', '#a6e8c0', '#9ccaff', '#cfa8ff'] }],
  sparkle: [
    { when: 'always', from: 'head', shape: 'star', rate: 5, speed: [0.05, 0.2], angle: [0, TAU], life: [0.5, 1], size: [0.07, 0.15], colors: STARS },
    { when: 'blink', from: 'eyes', shape: 'star', burst: 10, speed: [0.5, 1.2], angle: [0, TAU], gravity: 0.5, life: [0.5, 1], size: [0.07, 0.14], colors: STARS }
  ],
  flower: [{ when: 'always', from: 'head', shape: 'petal', rate: 4, speed: [0.1, 0.3], angle: [0.6, 2.5], gravity: 0.18, life: [1.6, 2.8], size: [0.07, 0.12], colors: ['#ffc2d8', '#ff9fc0', '#ffe3ee'], spin: 2.5 }],
  bubbles: [
    { when: 'pucker', from: 'mouth', shape: 'bubble', rate: 11, speed: [0.35, 0.85], angle: [-2.5, -0.65], gravity: -0.16, life: [1.6, 2.8], size: [0.08, 0.26], colors: SOAP, spin: 0 },
    { when: 'always', from: 'head', shape: 'bubble', rate: 1.4, speed: [0.08, 0.2], angle: [-2.2, -0.9], gravity: -0.05, life: [1.8, 2.6], size: [0.06, 0.13], colors: SOAP, spin: 0 }
  ],
  blinkstar: [
    { when: 'blink', from: 'eyes', shape: 'star', burst: 16, speed: [0.7, 1.7], angle: [0, TAU], gravity: 0.7, life: [0.6, 1.2], size: [0.09, 0.2], colors: STARS },
    { when: 'smile', from: 'cheeks', shape: 'star', rate: 5, speed: [0.3, 0.7], angle: [0, TAU], life: [0.5, 0.9], size: [0.06, 0.12], colors: STARS }
  ],
  confetti: [{ when: 'mouth', from: 'mouth', shape: 'petal', rate: 30, speed: [1, 2.2], angle: [-2.4, -0.75], gravity: 1.6, life: [1, 1.8], size: [0.06, 0.11], colors: ['#ff5d8f', '#ffd23f', '#4ecdc4', '#7c83ff', '#ffffff'], spin: 8 }]
};

export const FILTER_GROUPS = [
  { id: 'pet', label: 'Thú cưng' },
  { id: 'style', label: 'Phụ kiện' },
  { id: 'magic', label: 'Hiệu ứng' },
  { id: 'couple', label: 'Cặp đôi' }
];

export const FACE_FILTERS = [
  { id: 'puppy', label: 'Cún con', group: 'pet', draw: drawPuppy, hint: 'Há miệng cho cún thè lưỡi nha 🐶', thumb: { mouthOpen: 0.8 } },
  { id: 'cat', label: 'Mèo con', group: 'pet', draw: drawCat },
  { id: 'bunny', label: 'Thỏ bông', group: 'pet', draw: drawBunny },
  { id: 'bear', label: 'Gấu nâu', group: 'pet', draw: drawBear },
  { id: 'panda', label: 'Gấu trúc', group: 'pet', draw: drawPanda },
  { id: 'fox', label: 'Cáo nhỏ', group: 'pet', draw: drawFox },
  { id: 'deer', label: 'Nai xinh', group: 'pet', draw: drawDeer },
  { id: 'pig', label: 'Heo hồng', group: 'pet', draw: drawPig },
  { id: 'frog', label: 'Ếch xanh', group: 'pet', draw: drawFrog },
  { id: 'unicorn', label: 'Kỳ lân', group: 'pet', draw: drawUnicorn, emit: EMITTERS.unicorn, hint: 'Há miệng ra phép cầu vồng 🦄' },
  { id: 'crown', label: 'Công chúa', group: 'style', draw: drawCrown },
  { id: 'flower', label: 'Vòng hoa', group: 'style', draw: drawFlowerCrown, emit: EMITTERS.flower },
  { id: 'bow', label: 'Nơ tiểu thư', group: 'style', draw: drawBow },
  { id: 'heartglasses', label: 'Kính tim', group: 'style', draw: drawHeartGlasses },
  { id: 'glasses', label: 'Kính tròn', group: 'style', draw: drawRoundGlasses },
  { id: 'headphones', label: 'Tai nghe', group: 'style', draw: drawHeadphones },
  { id: 'nonla', label: 'Nón lá', group: 'style', draw: drawNonLa },
  { id: 'strawberry', label: 'Bé dâu', group: 'style', draw: drawStrawberry },
  { id: 'gentleman', label: 'Quý ông', group: 'style', draw: drawGentleman },
  { id: 'party', label: 'Sinh nhật', group: 'style', draw: drawParty, scene: confettiScene, emit: EMITTERS.confetti, hint: 'Há miệng thổi pháo giấy 🎉' },
  { id: 'santa', label: 'Noel', group: 'style', draw: drawSanta, scene: snowScene, hint: 'Há miệng để mọc râu ông già Noel 🎅' },
  { id: 'orbit', label: 'Tim xoay', group: 'magic', draw: drawOrbit },
  { id: 'blinkstar', label: 'Chớp sao', group: 'magic', draw: drawBlinkStars, emit: EMITTERS.blinkstar, hint: 'Chớp mắt là sao bắn ra ✨' },
  { id: 'bubbles', label: 'Bong bóng', group: 'magic', draw: drawBubbles, emit: EMITTERS.bubbles, hint: 'Chu môi để thổi bong bóng 🫧', thumb: { pucker: 1 } },
  { id: 'hearts', label: 'Tim bay', group: 'magic', draw: drawFloatingHearts, emit: EMITTERS.hearts, hint: 'Há miệng là tim bay ra 💗' },
  { id: 'blush', label: 'Má hồng', group: 'magic', draw: drawBlush },
  { id: 'hearteyes', label: 'Mắt tim', group: 'magic', draw: drawHeartEyes, hint: 'Cười hoặc há miệng nha 😍' },
  { id: 'kiss', label: 'Hôn gió', group: 'magic', draw: drawKiss, emit: EMITTERS.kiss, hint: 'Chu môi để gửi nụ hôn 😘', thumb: { pucker: 1 } },
  { id: 'rainbow', label: 'Cầu vồng', group: 'magic', draw: drawRainbow, emit: EMITTERS.rainbow, hint: 'Há miệng ra cho cầu vồng chảy 🌈', thumb: { mouthOpen: 1 } },
  { id: 'butterfly', label: 'Bướm xinh', group: 'magic', draw: drawButterflies },
  { id: 'sparkle', label: 'Lấp lánh', group: 'magic', draw: drawSparkle, emit: EMITTERS.sparkle },
  { id: 'angel', label: 'Thiên thần', group: 'magic', draw: drawAngel },
  { id: 'devil', label: 'Quỷ nhỏ', group: 'magic', draw: drawDevil, hint: 'Cười lên là lộ răng nanh 😈', thumb: { smile: 1 } },
  { id: 'cloud', label: 'Mơ màng', group: 'magic', draw: drawDreamCloud },
  { id: 'tears', label: 'Khóc nhè', group: 'magic', draw: drawTears },
  { id: 'snow', label: 'Tuyết rơi', group: 'magic', draw: drawSnowFace, scene: snowScene },
  { id: 'couple', label: 'Đôi mình', group: 'couple', draw: drawCouple, overlay: coupleScene, hint: 'Ghé sát vào nhau cho đủ hai người nha 💞' },
  { id: 'wedding', label: 'Đám cưới', group: 'couple', draw: drawWedding, hint: 'Hai người: một chú rể, một cô dâu 💍' },
  { id: 'matching', label: 'Thỏ & Mèo', group: 'couple', draw: drawMatching, hint: 'Mỗi người một đôi tai đáng yêu' }
];

export const FILTER_BY_ID = new Map(FACE_FILTERS.map((filter) => [filter.id, filter]));
