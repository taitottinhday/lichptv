import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { accuracyLabel, distanceParts, formatAge, formatDistance, freshness, splitAddress } from '../location-card.js';

test('khoảng cách tách thành nhãn, số và đơn vị để hiện số thật to', () => {
  assert.deepEqual(distanceParts(257_300), { label: 'Cách nhau', value: '257', unit: 'km' });
  assert.deepEqual(distanceParts(4_260), { label: 'Cách nhau', value: '4,3', unit: 'km' });
  assert.deepEqual(distanceParts(430), { label: 'Cách nhau', value: '430', unit: 'm' });
  assert.equal(distanceParts(20).together, true, 'dưới 60 m là đang ở cạnh nhau');
  assert.equal(distanceParts(null), null);
  assert.equal(distanceParts(undefined), null);
  assert.equal(distanceParts(Number.NaN), null);
  assert.equal(formatDistance(257_300), 'Cách nhau 257 km', 'câu đầy đủ vẫn như cũ');
});

test('vị trí còn mới, hơi cũ hay đã cũ theo tuổi lần cập nhật cuối', () => {
  assert.equal(freshness(30_000), 'live');
  assert.equal(freshness(5 * 60_000), 'recent');
  assert.equal(freshness(11 * 60_000), 'stale');
  assert.equal(formatAge(86_400_000), '1 ngày trước');
});

test('địa chỉ dài tách thành dòng chính và dòng phụ, địa chỉ ngắn giữ nguyên', () => {
  assert.deepEqual(splitAddress('VinFast, Số 458 Phố Minh Khai, Mơ Táo, Phường Vĩnh Tuy, Hà Nội'),
    { main: 'VinFast, Số 458 Phố Minh Khai', rest: 'Mơ Táo, Phường Vĩnh Tuy, Hà Nội' });
  assert.deepEqual(splitAddress('Xã Vạn An, Tỉnh Nghệ An'), { main: 'Xã Vạn An, Tỉnh Nghệ An', rest: '' });
  assert.deepEqual(splitAddress(''), { main: '', rest: '' });
  assert.deepEqual(splitAddress(null), { main: '', rest: '' });
  assert.deepEqual(splitAddress(' A ,, B , C '), { main: 'A, B', rest: 'C' });
});

test('độ chính xác GPS nói bằng lời dễ hiểu', () => {
  assert.equal(accuracyLabel(14), 'Chính xác ±14 m');
  assert.equal(accuracyLabel(60.4), 'Khá chính xác ±60 m');
  assert.equal(accuracyLabel(450), 'Sai số ±450 m');
  assert.equal(accuracyLabel(null), '');
  assert.equal(accuracyLabel(0), '');
});

test('thẻ vị trí không còn bị ảnh nền làm mờ và dùng bản đồ không lẫn chữ nước ngoài', () => {
  const photoWall = readFileSync('photo-wall.css', 'utf8');
  const glassRule = photoWall.split('\n').find((line) => line.includes('background: rgba(255, 255, 255, var(--pw-glass))') && line.includes('.topbar'));
  assert.ok(glassRule && !glassRule.includes('.location-card'), 'thẻ vị trí không nằm trong danh sách kính mờ');
  const source = readFileSync('location-card.js', 'utf8');
  assert.ok(!source.includes('tile.openstreetmap.org'), 'không dùng ô OSM chuẩn (hiện chữ Lào, Thái, Trung)');
  assert.match(source, /World_Light_Gray_Base/);
  assert.ok(readFileSync('index.html', 'utf8').includes('href="location-card.css"'), 'trang nạp CSS của thẻ vị trí');
});
