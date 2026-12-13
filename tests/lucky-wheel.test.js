import test from 'node:test';
import assert from 'node:assert/strict';
import { SEGMENTS, WHEEL_MENUS, emojiFor, labelRows, pickSegments, segmentAt, targetRotation } from '../lucky-wheel.js';

test('kim luôn dừng đúng ô đã chọn, kể cả quay nhiều lần liên tiếp', () => {
  for (const count of [2, 3, 7, 10]) {
    let rotation = 0;
    for (let round = 0; round < 60; round += 1) {
      const index = round % count;
      const next = targetRotation(rotation, index, count);
      assert.ok(next - rotation >= 6 * 360, 'phải quay đủ vòng');
      assert.equal(segmentAt(next, count), index, `${count} ô, lượt ${round}`);
      rotation = next;
    }
  }
});

test('vòng quay bỏ món đã gạt và tránh món vừa ăn', () => {
  const items = WHEEL_MENUS.meal.items;
  const picked = pickSegments(items, { excluded: ['Pizza'], recent: ['Phở bò', 'Sushi'] });
  assert.equal(picked.length, SEGMENTS);
  assert.equal(new Set(picked).size, SEGMENTS);
  for (const item of ['Pizza', 'Phở bò', 'Sushi']) assert.ok(!picked.includes(item), item);
  // Danh sách ngắn thì món vừa ăn vẫn được giữ cho đủ ô.
  assert.deepEqual(pickSegments(['A', 'B'], { recent: ['A'] }), ['B', 'A']);
});

test('tên món dài được chia tối đa hai dòng ngắn', () => {
  assert.deepEqual(labelRows('Cơm tấm'), ['Cơm tấm']);
  assert.deepEqual(labelRows('Bún đậu mắm tôm'), ['Bún đậu', 'mắm tôm']);
  for (const item of Object.values(WHEEL_MENUS).flatMap((menu) => menu.items)) {
    const rows = labelRows(item);
    assert.ok(rows.length <= 2 && rows.every((row) => row.length <= 11), item);
  }
});

test('mỗi món có biểu tượng hợp lý', () => {
  assert.equal(emojiFor('Trà sữa matcha'), '🧋');
  assert.equal(emojiFor('Bún chả'), '🍜');
  assert.equal(emojiFor('Cơm tấm'), '🍚');
  assert.equal(emojiFor('Món lạ'), '🍽️');
});
