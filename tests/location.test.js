import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReverseGeocoder, formatNominatimAddress } from '../geocode.js';
import { LOCATION_SCHEMA_SQL, createLocationService, createMemoryLocationStore, distanceMeters } from '../location-service.js';
import { createCallState } from '../call-state.js';

test('địa chỉ: số nhà, ngõ, phố, phường, quận, thành phố theo đúng thứ tự, không lặp', () => {
  assert.equal(formatNominatimAddress({
    name: '',
    address: { house_number: '5', road: 'Ngõ 12 Hàng Bài', quarter: 'Phường Hàng Bài', suburb: 'Quận Hoàn Kiếm', city: 'Hà Nội' }
  }), 'Số 5 Ngõ 12 Hàng Bài, Phường Hàng Bài, Quận Hoàn Kiếm, Hà Nội');
  assert.equal(formatNominatimAddress({
    name: 'Phố Huế',
    address: { road: 'Phố Huế', city: 'Hà Nội' }
  }), 'Phố Huế, Hà Nội');
  assert.equal(formatNominatimAddress({
    name: 'Trường Đại học Bách Khoa',
    address: { house_number: 'Tòa D3', road: 'Đường Đại Cồ Việt', city: 'Hà Nội' }
  }), 'Trường Đại học Bách Khoa, Tòa D3 Đường Đại Cồ Việt, Hà Nội');
  assert.equal(formatNominatimAddress({ display_name: 'Đâu đó', address: {} }), 'Đâu đó');
});

test('tra địa chỉ: gửi User-Agent chung chung, lưu đệm theo ô ~11 m', async () => {
  const calls = [];
  const geocoder = createReverseGeocoder({
    minIntervalMs: 0,
    fetchImpl: async (url, options) => {
      calls.push({ url, agent: options.headers['User-Agent'] });
      return { ok: true, json: async () => ({ address: { road: 'Đường A', city: 'Huế' } }) };
    }
  });
  assert.equal(await geocoder.reverse(16.46, 107.59), 'Đường A, Huế');
  assert.equal(await geocoder.reverse(16.460001, 107.590001), 'Đường A, Huế');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].agent, 'private-couple-app/1.0');
  assert.doesNotMatch(calls[0].url + calls[0].agent, /@|mailto/);
});

test('Goong được dùng khi có API key', async () => {
  const geocoder = createReverseGeocoder({
    goongApiKey: 'k',
    fetchImpl: async (url) => {
      assert.match(url, /rsapi\.goong\.io\/Geocode\?latlng=10\.7,106\.6&api_key=k/);
      return { ok: true, json: async () => ({ results: [{ formatted_address: '12 Ngõ 3, Quận 1' }] }) };
    }
  });
  assert.equal(geocoder.provider, 'goong');
  assert.equal(await geocoder.reverse(10.7, 106.6), '12 Ngõ 3, Quận 1');
});

test('vị trí: chỉ tra lại địa chỉ khi đi quá 30 m; dịch vụ lỗi vẫn lưu được vị trí', async () => {
  let fail = false;
  let lookups = 0;
  const geocoder = {
    provider: 'fake',
    async reverse(latitude) {
      lookups += 1;
      if (fail) throw new Error('mất mạng');
      return `Địa chỉ ${latitude.toFixed(4)}`;
    }
  };
  const service = createLocationService({ store: createMemoryLocationStore(), geocoder, logger: { warn() {} } });
  let view = await service.update('vy', { latitude: 21.0000, longitude: 105.8 });
  assert.equal(view.me.address, 'Địa chỉ 21.0000');
  view = await service.update('vy', { latitude: 21.0001, longitude: 105.8 });
  assert.equal(lookups, 1, 'đi ~11 m thì giữ địa chỉ cũ');
  assert.equal(view.me.address, 'Địa chỉ 21.0000');
  view = await service.update('vy', { latitude: 21.0006, longitude: 105.8 });
  assert.equal(lookups, 2);
  assert.equal(view.me.address, 'Địa chỉ 21.0006');
  fail = true;
  view = await service.update('vy', { latitude: 21.0015, longitude: 105.8 });
  assert.equal(view.me.latitude, 21.0015);
  assert.equal(view.me.address, 'Địa chỉ 21.0006', 'mới đi ~100 m: tạm giữ địa chỉ gần nhất');
  view = await service.update('vy', { latitude: 21.02, longitude: 105.8 });
  assert.equal(view.me.address, null, 'đi xa mà không tra được thì không hiện địa chỉ cũ');
});

test('dịch vụ địa chỉ chậm không làm treo yêu cầu cập nhật vị trí', async () => {
  let release;
  const geocoder = { provider: 'fake', reverse: () => new Promise((resolve) => { release = resolve; }) };
  const store = createMemoryLocationStore();
  const service = createLocationService({ store, geocoder, addressWaitMs: 30 });
  const view = await service.update('admin', { latitude: 10, longitude: 106 });
  assert.equal(view.me.address, null);
  release('Số 1, Đường B');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await service.overview('admin')).me.address, 'Số 1, Đường B');
});

test('khoảng cách Hà Nội - TP.HCM khoảng 1.100–1.200 km', () => {
  const meters = distanceMeters({ latitude: 21.0285, longitude: 105.8542 }, { latitude: 10.7769, longitude: 106.7009 });
  assert.ok(meters > 1_100_000 && meters < 1_200_000);
});

test('đổ chuông: hết giờ tự thành cuộc gọi nhỡ; kết quả đến muộn không ghi thêm', () => {
  let time = 0;
  const events = [];
  const calls = createCallState({ ringTimeoutMs: 1000, keepMs: 5000, now: () => time, onEvent: (event) => events.push(event) });
  const { call } = calls.start('admin', 'video');
  time = 999;
  assert.equal(calls.snapshot().status, 'ringing');
  time = 1000;
  assert.equal(calls.snapshot().status, 'missed');
  assert.deepEqual(events, ['missed']);
  assert.equal(calls.answer('vy'), null);
  assert.equal(calls.end('admin', { callId: call.id }), null);
  time = 7000;
  assert.equal(calls.snapshot(), null, 'một lúc sau thì quên hẳn');
});

test('đổ chuông: người gọi không tự nhận máy được; mã cuộc gọi cũ bị bỏ qua', () => {
  const events = [];
  const calls = createCallState({ onEvent: (event) => events.push(event) });
  const first = calls.start('vy', 'voice').call;
  assert.equal(calls.answer('vy'), null);
  const second = calls.start('vy', 'video').call;
  assert.notEqual(first.id, second.id);
  assert.equal(calls.end('admin', { outcome: 'declined', callId: first.id }), null);
  assert.equal(calls.end('admin', { outcome: 'busy', callId: second.id }).status, 'declined');
  assert.deepEqual(events, ['busy']);
});

test('gọi lại: người gọi trước còn trên màn đổ chuông thì tính là nhận máy, đã tắt app thì đổ chuông máy đó', () => {
  let time = 0;
  const events = [];
  const calls = createCallState({ now: () => time, onEvent: (event) => events.push(event) });
  calls.start('vy', 'video');
  time = 20_000;
  calls.snapshot('vy'); // app của Vy vẫn đang hỏi
  time = 25_000;
  assert.equal(calls.start('admin', 'video').answered, true);

  calls.start('vy', 'video');
  time = 40_000;
  calls.snapshot('admin'); // chỉ máy bên kia hỏi: không tính là Vy còn đó
  const back = calls.start('admin', 'video');
  assert.equal(back.answered, false);
  assert.equal(back.call.callerRole, 'admin');
  assert.deepEqual(events, ['missed']);
});

test('người gọi báo "không ai nghe" sau khi máy kia vừa bấm nhận nhưng chưa vào được phòng', () => {
  const events = [];
  const calls = createCallState({ onEvent: (event) => events.push(event) });
  const { call } = calls.start('admin', 'video');
  calls.answer('vy');
  assert.equal(calls.end('admin', { outcome: 'missed', callId: call.id }).status, 'missed');
  assert.deepEqual(events, ['missed']);
});

test('bảng vị trí bật Row Level Security để API công khai của database không đọc được', () => {
  for (const table of ['live_locations', 'saved_places']) {
    assert.match(LOCATION_SCHEMA_SQL, new RegExp(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`));
  }
});
