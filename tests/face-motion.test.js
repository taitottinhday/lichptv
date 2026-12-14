// Phần tính toán của hiệu ứng "sống" (hạt, lắc theo đầu, biểu cảm) và dữ liệu lớp vẽ mặt.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACE_FILTERS } from '../face-filters.js';
import { FACE_TRIANGLES, FACE_UV } from '../face-mesh-data.js';
import { createParticleSystem, createSway, expressionState, headPose, MAX_PARTICLES, stepSway } from '../face-motion.js';
import { FACE_DESIGNS } from '../face-paint.js';
import { MAX_RECORD_MS, pickVideoType } from '../camera-record.js';

const anchor = (x, y) => ({ x, y });
const face = (extra = {}) => ({
  center: anchor(360, 500), angle: 0, unit: 300, mouthOpen: 0, smile: 0, pucker: 0, blink: 0,
  anchors: {
    top: anchor(0, -0.5), nose: anchor(0, 0.27), mouth: anchor(0, 0.48),
    eyeL: anchor(-0.22, 0), eyeR: anchor(0.22, 0), cheekL: anchor(-0.3, 0.24), cheekR: anchor(0.3, 0.24)
  },
  ...extra
});
const run = (system, emitters, faces, seconds) => {
  for (let i = 0; i < seconds * 30; i += 1) system.step(1 / 30, emitters, faces);
};

test('mỗi hiệu ứng phát hạt có đủ thông tin để vẽ', () => {
  const withEmitters = FACE_FILTERS.filter((filter) => filter.emit);
  assert.ok(withEmitters.length >= 5);
  for (const filter of withEmitters) {
    for (const emitter of filter.emit) {
      assert.match(emitter.when, /^(always|mouth|smile|pucker|blink)$/, filter.id);
      assert.ok(emitter.rate > 0 || emitter.burst > 0, filter.id);
      assert.ok(emitter.colors.length, filter.id);
    }
    const system = createParticleSystem();
    system.burst(filter.emit, [face()]);
    assert.ok(system.count > 0, filter.id);
    for (const particle of system.particles) {
      assert.ok([particle.x, particle.y, particle.vx, particle.vy, particle.size, particle.life].every(Number.isFinite), filter.id);
    }
  }
});

test('há miệng mới phát hạt, ngậm lại thì hạt tự tan', () => {
  const emitters = [{ when: 'mouth', from: 'mouth', shape: 'heart', rate: 20, life: [0.5, 0.5], colors: ['#f00'] }];
  const system = createParticleSystem();
  run(system, emitters, [face()], 1);
  assert.equal(system.count, 0);
  run(system, emitters, [face({ mouthOpen: 0.8 })], 1);
  assert.ok(system.count > 5);
  run(system, emitters, [face()], 1);
  assert.equal(system.count, 0);
});

test('chùm hạt theo chớp mắt chỉ bắn một lần cho mỗi cái chớp', () => {
  const emitters = [{ when: 'blink', from: 'eyes', shape: 'star', burst: 6, life: [5, 5], colors: ['#fff'] }];
  const system = createParticleSystem();
  run(system, emitters, [face({ blink: 0.9 })], 1);
  assert.equal(system.count, 6);
  run(system, emitters, [face()], 0.2);
  run(system, emitters, [face({ blink: 0.9 })], 0.2);
  assert.equal(system.count, 12);
});

test('số hạt có trần để máy yếu không bị đơ', () => {
  const emitters = [{ when: 'always', from: 'head', shape: 'star', rate: 5000, life: [9, 9], colors: ['#fff'] }];
  const system = createParticleSystem();
  run(system, emitters, [face()], 1);
  assert.equal(system.count, MAX_PARTICLES);
  system.clear();
  assert.equal(system.count, 0);
});

test('biểu cảm có ngưỡng giữ thấp hơn ngưỡng bắt đầu nên không chập chờn', () => {
  const open = expressionState(null, face({ mouthOpen: 0.5 }));
  assert.equal(open.started.mouth, true);
  const half = expressionState(open, face({ mouthOpen: 0.3 }));
  assert.equal(half.held.mouth, true);
  assert.equal(half.started.mouth, false);
  assert.equal(expressionState(null, face({ mouthOpen: 0.3 })).held.mouth, false);
});

test('tai, mũ đung đưa khi đầu lắc rồi đứng yên lại', () => {
  const sway = createSway();
  stepSway(sway, face(), 1 / 30);
  assert.equal(sway.angle, 0);
  stepSway(sway, face({ center: anchor(480, 500) }), 1 / 30);
  assert.ok(sway.angle < 0, 'đầu sang phải thì ngọn tai bị bỏ lại bên trái');
  for (let i = 0; i < 120; i += 1) stepSway(sway, face({ center: anchor(480, 500) }), 1 / 30);
  assert.ok(Math.abs(sway.angle) < 0.005);
});

test('đoán được hướng quay đầu từ độ sâu landmark', () => {
  const landmarks = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  landmarks[234] = { x: 0.3, y: 0.5, z: 0 };
  landmarks[454] = { x: 0.7, y: 0.5, z: 0 };
  landmarks[10] = { x: 0.5, y: 0.2, z: 0 };
  landmarks[152] = { x: 0.5, y: 0.8, z: 0 };
  assert.deepEqual(headPose(landmarks), { yaw: 0, pitch: 0 });
  landmarks[454].z = 0.1;
  assert.ok(headPose(landmarks).yaw > 0.2);
});

test('lưới mặt và các lớp trang điểm khớp nhau', () => {
  assert.equal(FACE_UV.length, 468 * 2);
  assert.equal(FACE_TRIANGLES.length % 3, 0);
  assert.ok(FACE_TRIANGLES.every((index) => index >= 0 && index < 468));
  assert.ok(FACE_UV.every((value) => value >= 0 && value <= 1));
  for (const filter of FACE_FILTERS.filter((item) => item.design)) {
    const layers = FACE_DESIGNS[filter.design];
    assert.ok(layers?.length, `${filter.id} thiếu lớp vẽ ${filter.design}`);
    for (const layer of layers) {
      assert.equal(typeof layer.paint, 'function', filter.id);
      assert.ok(layer.alpha > 0 && layer.alpha <= 1, filter.id);
    }
  }
});

test('quay video: ưu tiên mp4 cho iPhone, không có thì dùng webm', () => {
  assert.equal(pickVideoType((type) => type.startsWith('video/')).startsWith('video/mp4'), true);
  assert.equal(pickVideoType((type) => type.includes('webm')), 'video/webm;codecs=vp9,opus');
  assert.equal(pickVideoType(() => false), '');
  assert.equal(MAX_RECORD_MS, 30000);
});
