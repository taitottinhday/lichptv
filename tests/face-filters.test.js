// Vẽ thử mọi filter lên một "canvas" ghi lại lệnh: lỗi ném ra hoặc tọa độ NaN (canvas sẽ lẳng lặng
// không vẽ) đều bị phát hiện mà không cần trình duyệt.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACE_FILTERS, FILTER_BY_ID, FILTER_GROUPS, drawFilterLayers, faceGeometry, smoothFace, trackFaces } from '../face-filters.js';
import { mergeBeauty, warpsFor } from '../face-effects.js';

function recordingContext() {
  const calls = [];
  const bad = [];
  const check = (name, values) => {
    for (const value of values) if (typeof value === 'number' && !Number.isFinite(value)) bad.push(`${name}(${values.join(', ')})`);
  };
  const gradient = { addColorStop: (offset, color) => { check('addColorStop', [offset]); assert.equal(typeof color, 'string'); } };
  const target = {};
  const ctx = new Proxy(target, {
    get(_object, property) {
      if (property in target) return target[property];
      return (...args) => {
        calls.push(property);
        check(String(property), args);
        return String(property).includes('Gradient') ? gradient : undefined;
      };
    },
    set(_object, property, value) {
      check(`set ${String(property)}`, [value]);
      target[property] = value;
      return true;
    }
  });
  return { ctx, calls, bad };
}

// Khuôn mặt giả theo đúng chỉ số landmark của MediaPipe, tâm (cx, cy), bề ngang w (tỉ lệ khung hình).
function syntheticLandmarks({ cx = 0.5, cy = 0.45, w = 0.3, open = 0, tilt = 0 } = {}) {
  const points = Array.from({ length: 478 }, () => ({ x: cx, y: cy }));
  const set = (index, dx, dy) => {
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    points[index] = { x: cx + (dx * cos - dy * sin) * w, y: cy + (dx * sin + dy * cos) * w };
  };
  set(33, -0.3, -0.12); set(133, -0.12, -0.12); set(362, 0.12, -0.12); set(263, 0.3, -0.12);
  set(234, -0.5, 0); set(454, 0.5, 0); set(10, 0, -0.62); set(152, 0, 0.62);
  set(1, 0, 0.1); set(61, -0.18, 0.3); set(291, 0.18, 0.3); set(13, 0, 0.28); set(14, 0, 0.3 + open * 0.2);
  set(50, -0.3, 0.14); set(280, 0.3, 0.14);
  return points;
}

const blendshapes = (values) => ({ categories: Object.entries(values).map(([categoryName, score]) => ({ categoryName, score })) });

test('hình học khuôn mặt: kích thước, góc nghiêng và biểu cảm', () => {
  const face = faceGeometry(syntheticLandmarks({ tilt: 0.2 }), 1000, 1000, blendshapes({ jawOpen: 0.8, mouthSmileLeft: 0.6, mouthSmileRight: 0.4, mouthPucker: 0.3 }));
  assert.ok(Math.abs(face.angle - 0.2) < 0.02, `góc ${face.angle}`);
  assert.ok(face.unit > 280 && face.unit < 320, `đơn vị ${face.unit}`);
  assert.ok(face.mouthOpen > 0.9);
  assert.ok(Math.abs(face.smile - 0.5) < 0.01);
  assert.ok(Math.abs(face.pucker - 0.3) < 0.01);
  assert.ok(face.anchors.eyeL.x < 0 && face.anchors.eyeR.x > 0 && face.anchors.top.y < 0 && face.anchors.chin.y > 0);
  assert.equal(faceGeometry(syntheticLandmarks({ w: 0.001 }), 1000, 1000), null, 'mặt quá nhỏ thì bỏ qua');
});

test('hai khuôn mặt không bị đổi chỗ khi theo dõi qua các khung hình', () => {
  const left = faceGeometry(syntheticLandmarks({ cx: 0.3 }), 640, 480);
  const right = faceGeometry(syntheticLandmarks({ cx: 0.7 }), 640, 480);
  const moved = [faceGeometry(syntheticLandmarks({ cx: 0.71 }), 640, 480), faceGeometry(syntheticLandmarks({ cx: 0.31 }), 640, 480)];
  const tracked = trackFaces([left, right], moved);
  assert.ok(tracked[0].center.x > tracked[1].center.x);
  assert.ok(tracked[0].center.x > right.center.x && tracked[0].center.x <= moved[0].center.x);
  assert.equal(smoothFace(null, left), left);
});

test('có nhiều filter dễ thương ở đủ bốn nhóm, mã không trùng nhau', () => {
  assert.ok(FACE_FILTERS.length >= 30, `chỉ có ${FACE_FILTERS.length}`);
  assert.equal(new Set(FACE_FILTERS.map((filter) => filter.id)).size, FACE_FILTERS.length);
  for (const group of FILTER_GROUPS) assert.ok(FACE_FILTERS.filter((filter) => filter.group === group.id).length >= 2, group.id);
  for (const filter of FACE_FILTERS) assert.ok(filter.label && FILTER_BY_ID.get(filter.id) === filter);
});

test('vẽ được mọi filter với một và hai khuôn mặt, mọi biểu cảm, không lỗi và không có NaN', () => {
  const neutral = blendshapes({});
  const expressive = blendshapes({ jawOpen: 1, mouthSmileLeft: 1, mouthSmileRight: 1, mouthPucker: 1 });
  const cases = [
    [faceGeometry(syntheticLandmarks(), 720, 960, neutral)],
    [faceGeometry(syntheticLandmarks({ cx: 0.3, w: 0.22, open: 1, tilt: -0.4 }), 720, 960, expressive), faceGeometry(syntheticLandmarks({ cx: 0.72, w: 0.25, tilt: 0.3 }), 720, 960, expressive)]
  ];
  const problems = [];
  for (const filter of FACE_FILTERS) {
    for (const faces of cases) {
      for (const t of [0, 3.7]) {
        const { ctx, calls, bad } = recordingContext();
        try {
          drawFilterLayers(ctx, filter.id, faces, t, { width: 720, height: 960 });
        } catch (error) {
          problems.push(`${filter.id}: ${error.message}`);
          continue;
        }
        if (bad.length) problems.push(`${filter.id}: ${bad[0]}`);
        if (calls.length < 5) problems.push(`${filter.id}: gần như không vẽ gì (${calls.length} lệnh)`);
      }
    }
  }
  assert.deepEqual([...new Set(problems)], []);
});

test('hiệu ứng toàn khung vẫn chạy khi không thấy khuôn mặt', () => {
  for (const id of ['party', 'santa', 'couple', 'wedding']) {
    const { ctx, bad } = recordingContext();
    drawFilterLayers(ctx, id, [], 1.2, { width: 720, height: 960 });
    assert.deepEqual(bad, [], id);
  }
});

test('biến hình: điểm bóp nắn nằm đúng chỗ trên mặt nghiêng và tối đa 12 điểm', () => {
  const face = faceGeometry(syntheticLandmarks({ tilt: 0.3 }), 1000, 1000);
  const warps = warpsFor(FILTER_BY_ID.get('zoiao'), [face, face, face]);
  assert.equal(warps.length, 6, 'chỉ tính hai khuôn mặt');
  const [left, right, mouth] = warps;
  assert.ok(left.x < right.x && left.y < right.y, 'mắt nghiêng theo đầu');
  assert.ok(mouth.y > left.y && mouth.radius > 100);
  assert.ok(warps.every((warp) => [warp.x, warp.y, warp.radius, warp.strength, warp.pushX, warp.pushY].every(Number.isFinite)));
  assert.equal(warpsFor(FILTER_BY_ID.get('vline'), [face, face]).length, 8);
  assert.deepEqual(warpsFor(FILTER_BY_ID.get('cat'), [face]), []);
  assert.deepEqual(mergeBeauty({ smooth: 0.5 }, { whiten: 0.6, smooth: 0.2 }, undefined), { smooth: 0.5, whiten: 0.6, rosy: 0 });
  assert.equal(mergeBeauty(undefined, null), null);
});

test('mỗi màu mặt nạ là một mã filter riêng', () => {
  for (const id of ['hood:red', 'masquerade:white', 'clay:pink']) assert.equal(FILTER_BY_ID.get(id)?.id, id);
  assert.equal(FILTER_BY_ID.has('clay:red'), false);
});
