// Đổi tọa độ thành địa chỉ (số nhà, ngõ, phố...). Mặc định dùng OpenStreetMap (Nominatim),
// có GOONG_API_KEY thì dùng Goong (bản đồ Việt Nam, số nhà/ngõ đầy đủ hơn).

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/reverse';
const GOONG_URL = 'https://rsapi.goong.io/Geocode';

export function formatNominatimAddress(data) {
  const address = data?.address || {};
  const house = address.house_number
    ? (/^\d/.test(address.house_number) ? `Số ${address.house_number}` : address.house_number)
    : '';
  const road = address.road || address.pedestrian || address.footway || address.path || '';
  const street = [house, road].filter(Boolean).join(' ');
  const parts = [
    data?.name,
    street,
    address.neighbourhood || address.hamlet,
    address.quarter,
    address.suburb || address.village || address.town,
    address.city_district || address.district || address.county,
    address.city || address.state || address.province
  ].map((part) => String(part || '').trim()).filter(Boolean);
  const unique = parts.filter((part, index) => {
    const lower = part.toLowerCase();
    // Bỏ tên trùng với phố hoặc phần đã có (ví dụ name = tên đường).
    return !parts.some((other, otherIndex) => otherIndex !== index && other.toLowerCase().includes(lower)
      && (other.length > part.length || otherIndex < index));
  });
  return unique.join(', ') || data?.display_name || null;
}

export function createReverseGeocoder({ goongApiKey, userAgent = 'private-couple-app/1.0', fetchImpl = fetch, enabled = true, minIntervalMs = 1100 } = {}) {
  const cache = new Map();
  let queue = Promise.resolve();
  let lastRequestAt = 0;

  async function lookup(latitude, longitude) {
    if (goongApiKey) {
      const url = `${GOONG_URL}?latlng=${latitude},${longitude}&api_key=${encodeURIComponent(goongApiKey)}`;
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error(`Goong HTTP ${response.status}`);
      const data = await response.json();
      return data.results?.[0]?.formatted_address || null;
    }
    // Chính sách Nominatim: tối đa 1 yêu cầu mỗi giây, có User-Agent riêng.
    const wait = lastRequestAt + minIntervalMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequestAt = Date.now();
    const url = `${NOMINATIM_URL}?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=18&addressdetails=1&accept-language=vi`;
    const response = await fetchImpl(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error(`Nominatim HTTP ${response.status}`);
    return formatNominatimAddress(await response.json());
  }

  return {
    provider: goongApiKey ? 'goong' : 'openstreetmap',
    async reverse(latitude, longitude) {
      if (!enabled) return null;
      // Ô lưới ~11 m: đứng một chỗ thì không hỏi lại dịch vụ.
      const key = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
      if (cache.has(key)) return cache.get(key);
      const run = queue.then(async () => {
        if (cache.has(key)) return cache.get(key);
        const address = await lookup(latitude, longitude);
        if (address) {
          cache.set(key, address);
          if (cache.size > 500) cache.delete(cache.keys().next().value);
        }
        return address;
      });
      queue = run.catch(() => {});
      return run;
    }
  };
}
