// Làm filter "sống": hướng quay của đầu, độ lắc theo quán tính, sự kiện biểu cảm và hạt hiệu ứng.
// Phần tính toán thuần (kiểm thử được bằng node --test); chỉ drawParticles đụng tới canvas.
const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Góc quay trái/phải (yaw) và ngửa/cúi (pitch) từ độ sâu z của landmark. yaw > 0: mặt quay về phía phải ảnh. */
export function headPose(landmarks) {
  const depth = (index) => landmarks[index].z || 0;
  const span = (a, b, axis) => landmarks[b][axis] - landmarks[a][axis];
  return {
    yaw: clamp(Math.atan2(depth(454) - depth(234), Math.abs(span(234, 454, 'x')) || 1e-6), -1, 1),
    pitch: clamp(Math.atan2(depth(152) - depth(10), Math.abs(span(10, 152, 'y')) || 1e-6), -1, 1)
  };
}

/** Lò xo tắt dần cho tai, mũ: đầu chuyển động thì phụ kiện đung đưa trễ một nhịp. */
export const createSway = () => ({ angle: 0, speed: 0, x: null, roll: 0 });

export function stepSway(sway, face, dt) {
  const step = clamp(dt, 0.001, 0.05);
  if (sway.x !== null) {
    // Đầu đi sang phải thì ngọn tai bị bỏ lại bên trái; nghiêng đầu cũng đẩy lò xo đi.
    sway.speed -= ((face.center.x - sway.x) / face.unit) * 9;
    sway.speed -= (face.angle - sway.roll) * 6;
  }
  sway.x = face.center.x;
  sway.roll = face.angle;
  sway.speed += (-160 * sway.angle - 9 * sway.speed) * step;
  sway.angle = clamp(sway.angle + sway.speed * step, -0.45, 0.45);
  return sway.angle;
}

/** Biểu cảm vừa bắt đầu ở khung hình này (cạnh lên), và biểu cảm đang giữ. */
export function expressionState(previous, face) {
  const held = {
    mouth: face.mouthOpen > (previous?.held.mouth ? 0.22 : 0.38),
    smile: face.smile > (previous?.held.smile ? 0.3 : 0.5),
    pucker: face.pucker > (previous?.held.pucker ? 0.3 : 0.5),
    blink: (face.blink || 0) > (previous?.held.blink ? 0.3 : 0.55)
  };
  const started = Object.fromEntries(Object.entries(held).map(([name, value]) => [name, value && !previous?.held[name]]));
  return { held, started };
}

// ---- Hạt hiệu ứng ----------------------------------------------------------------------------------------
export const MAX_PARTICLES = 180;

/** Điểm phát hạt trên khuôn mặt, theo tọa độ ảnh. */
export function emitterPoint(face, from, random = Math.random) {
  const local = {
    mouth: face.anchors.mouth,
    eyes: random() < 0.5 ? face.anchors.eyeL : face.anchors.eyeR,
    head: { x: (random() - 0.5) * 1.3, y: face.anchors.top.y - 0.1 - random() * 0.35 },
    cheeks: random() < 0.5 ? face.anchors.cheekL : face.anchors.cheekR
  }[from] || face.anchors.nose;
  const cos = Math.cos(face.angle);
  const sin = Math.sin(face.angle);
  return {
    x: face.center.x + (local.x * cos - local.y * sin) * face.unit,
    y: face.center.y + (local.x * sin + local.y * cos) * face.unit
  };
}

const between = (range, random) => range[0] + (range[1] - range[0]) * random();

export function createParticle(emitter, face, random = Math.random) {
  const origin = emitterPoint(face, emitter.from, random);
  const angle = between(emitter.angle || [-Math.PI, 0], random) + face.angle;
  const speed = between(emitter.speed || [0.4, 0.9], random) * face.unit;
  return {
    shape: emitter.shape,
    color: emitter.colors[Math.floor(random() * emitter.colors.length)],
    x: origin.x,
    y: origin.y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    gravity: (emitter.gravity || 0) * face.unit,
    size: between(emitter.size || [0.08, 0.16], random) * face.unit,
    spin: (random() - 0.5) * (emitter.spin ?? 3),
    turn: emitter.shape === 'bubble' ? 0 : (random() - 0.5) * 0.6,
    age: 0,
    life: between(emitter.life || [0.9, 1.6], random)
  };
}

/**
 * Hệ hạt của một filter. emitters: [{ when, from, shape, rate (hạt/giây) hoặc burst (số hạt mỗi lần), ... }]
 * when: 'always' | 'mouth' | 'smile' | 'pucker' | 'blink'.
 */
export function createParticleSystem(random = Math.random) {
  const system = { particles: [], carry: [], expressions: [] };
  const add = (emitter, face, count) => {
    for (let i = 0; i < count && system.particles.length < MAX_PARTICLES; i += 1) system.particles.push(createParticle(emitter, face, random));
  };
  return {
    get count() { return system.particles.length; },
    get particles() { return system.particles; },
    clear() { system.particles = []; system.carry = []; system.expressions = []; },
    /** Chạm vào màn hình: bắn một chùm từ mọi nguồn của filter. */
    burst(emitters, faces) {
      faces.forEach((face) => (emitters || []).forEach((emitter) => add(emitter, face, emitter.burst || 14)));
    },
    step(dt, emitters = [], faces = []) {
      const step = clamp(dt, 0, 0.1);
      faces.forEach((face, faceIndex) => {
        const state = expressionState(system.expressions[faceIndex], face);
        system.expressions[faceIndex] = state;
        emitters.forEach((emitter, index) => {
          if (emitter.burst) {
            if (emitter.when === 'always' ? false : state.started[emitter.when]) add(emitter, face, emitter.burst);
            return;
          }
          if (emitter.when !== 'always' && !state.held[emitter.when]) return;
          const key = faceIndex * 16 + index;
          const due = (system.carry[key] || 0) + emitter.rate * step;
          add(emitter, face, Math.floor(due));
          system.carry[key] = due - Math.floor(due);
        });
      });
      system.particles = system.particles.filter((particle) => {
        particle.age += step;
        particle.vy += particle.gravity * step;
        particle.x += particle.vx * step;
        particle.y += particle.vy * step;
        particle.turn += particle.spin * step;
        return particle.age < particle.life;
      });
    }
  };
}

const SHAPES = {
  heart(ctx, size, color) {
    const s = size / 2;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.85);
    ctx.bezierCurveTo(-s * 1.5, -s * 0.15, -s * 0.95, -s * 1.2, 0, -s * 0.45);
    ctx.bezierCurveTo(s * 0.95, -s * 1.2, s * 1.5, -s * 0.15, 0, s * 0.85);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-s * 0.45, -s * 0.35, s * 0.22, s * 0.13, -0.6, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.fill();
  },
  star(ctx, size, color) {
    const r = size / 2;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.quadraticCurveTo(0, 0, 0, r);
    ctx.quadraticCurveTo(0, 0, -r, 0);
    ctx.quadraticCurveTo(0, 0, 0, -r);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, TAU);
    ctx.fillStyle = '#fff';
    ctx.fill();
  },
  bubble(ctx, size, color) {
    const r = size / 2;
    const gradient = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
    gradient.addColorStop(0, 'rgba(255,255,255,.35)');
    gradient.addColorStop(0.7, 'rgba(255,255,255,.04)');
    gradient.addColorStop(1, color);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-r * 0.36, -r * 0.42, r * 0.24, r * 0.13, -0.7, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,.95)';
    ctx.fill();
  },
  petal(ctx, size, color) {
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 0.5, size * 0.3, 0, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
  }
};

export function drawParticles(ctx, particles) {
  for (const particle of particles) {
    const left = 1 - particle.age / particle.life;
    // Bật ra nhanh lúc mới sinh, mờ dần lúc sắp hết.
    const grow = Math.min(1, particle.age / 0.14);
    ctx.save();
    ctx.globalAlpha = Math.min(1, left * 2.5);
    ctx.translate(particle.x, particle.y);
    ctx.rotate(particle.turn);
    (SHAPES[particle.shape] || SHAPES.star)(ctx, particle.size * (0.35 + 0.65 * grow), particle.color);
    ctx.restore();
  }
}
