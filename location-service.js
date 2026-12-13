// Vị trí trực tiếp của hai người và các địa điểm đã lưu.
// Chỉ hai tài khoản đã đăng nhập mới đọc được; tắt chia sẻ thì vị trí bị xóa khỏi máy chủ.

export const LOCATION_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS live_locations (
    role TEXT PRIMARY KEY CHECK (role IN ('vy', 'admin')),
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    accuracy DOUBLE PRECISION,
    address TEXT,
    address_latitude DOUBLE PRECISION,
    address_longitude DOUBLE PRECISION,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS saved_places (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    radius INTEGER NOT NULL DEFAULT 80,
    created_by TEXT NOT NULL CHECK (created_by IN ('vy', 'admin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  -- Trên Supabase, bảng không bật RLS đọc được qua API công khai. Server là chủ bảng nên không bị chặn.
  ALTER TABLE live_locations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE saved_places ENABLE ROW LEVEL SECURITY;
`;

export const MAX_PLACES = 60;
const NEW_ADDRESS_AFTER_METERS = 30;
const KEEP_OLD_ADDRESS_METERS = 150;

export function distanceMeters(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function parseCoordinates(input) {
  const { latitude, longitude, accuracy } = input || {};
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return {
    latitude,
    longitude,
    accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0 ? Math.min(accuracy, 100000) : null
  };
}

export function createMemoryLocationStore() {
  const locations = new Map();
  let places = [];
  let nextId = 0;
  return {
    async getLocation(role) { const found = locations.get(role); return found ? { ...found } : null; },
    async saveLocation(role, record) { locations.set(role, { ...record }); },
    async saveAddress(role, address, point) {
      const found = locations.get(role);
      if (found && distanceMeters(found, point) <= NEW_ADDRESS_AFTER_METERS * 2) {
        locations.set(role, { ...found, address, addressLatitude: point.latitude, addressLongitude: point.longitude });
      }
    },
    async deleteLocation(role) { locations.delete(role); },
    async listPlaces() { return places.map((place) => ({ ...place })); },
    async addPlace(place) { const record = { ...place, id: ++nextId }; places.push(record); return { ...record }; },
    async removePlace(id) {
      const before = places.length;
      places = places.filter((place) => String(place.id) !== String(id));
      return places.length < before;
    }
  };
}

export function createPostgresLocationStore(pool, ready = Promise.resolve()) {
  const toPlace = (row) => ({
    id: Number(row.id), name: row.name, address: row.address, latitude: Number(row.latitude),
    longitude: Number(row.longitude), radius: Number(row.radius), createdBy: row.created_by
  });
  return {
    async getLocation(role) {
      await ready;
      const { rows } = await pool.query('SELECT * FROM live_locations WHERE role = $1', [role]);
      const row = rows[0];
      return row ? {
        latitude: row.latitude, longitude: row.longitude, accuracy: row.accuracy, address: row.address,
        addressLatitude: row.address_latitude, addressLongitude: row.address_longitude,
        updatedAt: new Date(row.updated_at).toISOString()
      } : null;
    },
    async saveLocation(role, record) {
      await ready;
      await pool.query(
        `INSERT INTO live_locations (role, latitude, longitude, accuracy, address, address_latitude, address_longitude, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (role) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, accuracy = EXCLUDED.accuracy,
           address = EXCLUDED.address, address_latitude = EXCLUDED.address_latitude, address_longitude = EXCLUDED.address_longitude,
           updated_at = EXCLUDED.updated_at`,
        [role, record.latitude, record.longitude, record.accuracy, record.address, record.addressLatitude, record.addressLongitude, record.updatedAt]
      );
    },
    async saveAddress(role, address, point) {
      await ready;
      // Chỉ gắn địa chỉ nếu từ lúc hỏi tới giờ người đó chưa đi xa (khoảng 60 m).
      await pool.query(
        `UPDATE live_locations SET address = $2, address_latitude = $3, address_longitude = $4
         WHERE role = $1 AND abs(latitude - $3) < 0.0006 AND abs(longitude - $4) < 0.0006`,
        [role, address, point.latitude, point.longitude]
      );
    },
    async deleteLocation(role) { await ready; await pool.query('DELETE FROM live_locations WHERE role = $1', [role]); },
    async listPlaces() {
      await ready;
      const { rows } = await pool.query('SELECT * FROM saved_places ORDER BY id');
      return rows.map(toPlace);
    },
    async addPlace(place) {
      await ready;
      const { rows } = await pool.query(
        `INSERT INTO saved_places (name, address, latitude, longitude, radius, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [place.name, place.address, place.latitude, place.longitude, place.radius, place.createdBy]
      );
      return toPlace(rows[0]);
    },
    async removePlace(id) {
      await ready;
      const result = await pool.query('DELETE FROM saved_places WHERE id = $1', [Number(id) || 0]);
      return result.rowCount > 0;
    }
  };
}

export function createLocationService({ store, geocoder, now = () => Date.now(), addressWaitMs = 2500, logger = console }) {
  const partnerOf = (role) => (role === 'admin' ? 'vy' : 'admin');

  function placeFor(location, places) {
    let best = null;
    for (const place of places) {
      const distance = distanceMeters(location, place);
      // Cộng một phần sai số GPS để đứng trong nhà vẫn nhận ra.
      const reach = place.radius + Math.min(location.accuracy || 0, 100) * 0.5;
      if (distance <= reach && (!best || distance < best.distance)) best = { place, distance };
    }
    return best ? { id: best.place.id, name: best.place.name, address: best.place.address } : null;
  }

  function present(location, places) {
    if (!location) return null;
    return {
      latitude: location.latitude,
      longitude: location.longitude,
      accuracy: location.accuracy,
      address: location.address || null,
      updatedAt: location.updatedAt,
      place: placeFor(location, places)
    };
  }

  async function overview(role) {
    const [mine, theirs, places] = await Promise.all([
      store.getLocation(role), store.getLocation(partnerOf(role)), store.listPlaces()
    ]);
    return {
      me: present(mine, places),
      partner: present(theirs, places),
      distanceMeters: mine && theirs ? Math.round(distanceMeters(mine, theirs)) : null,
      provider: geocoder.provider,
      now: new Date(now()).toISOString()
    };
  }

  return {
    overview,
    async update(role, input) {
      const position = parseCoordinates(input);
      if (!position) return null;
      const previous = await store.getLocation(role);
      const anchor = previous?.addressLatitude != null
        ? { latitude: previous.addressLatitude, longitude: previous.addressLongitude }
        : null;
      const moved = anchor ? distanceMeters(anchor, position) : Infinity;
      const needsAddress = !previous?.address || moved > NEW_ADDRESS_AFTER_METERS;
      const keepOld = Boolean(previous?.address) && moved <= KEEP_OLD_ADDRESS_METERS;
      await store.saveLocation(role, {
        ...position,
        address: keepOld ? previous.address : null,
        addressLatitude: keepOld ? previous.addressLatitude : null,
        addressLongitude: keepOld ? previous.addressLongitude : null,
        updatedAt: new Date(now()).toISOString()
      });
      if (needsAddress) {
        const lookup = geocoder.reverse(position.latitude, position.longitude)
          .then((address) => (address ? store.saveAddress(role, address, position) : null))
          .catch((error) => logger.warn('Không tra được địa chỉ:', error.message));
        // Chờ một chút để trả kèm địa chỉ; dịch vụ chậm thì lần làm mới sau sẽ có.
        let timer;
        await Promise.race([lookup, new Promise((resolve) => { timer = setTimeout(resolve, addressWaitMs); })]);
        clearTimeout(timer);
      }
      return overview(role);
    },
    async remove(role) {
      await store.deleteLocation(role);
      return overview(role);
    },
    listPlaces: () => store.listPlaces(),
    async addPlace(role, input) {
      const position = parseCoordinates(input);
      const name = String(input?.name || '').trim().slice(0, 60);
      if (!position || !name) return { error: 'Hãy đặt tên cho địa điểm và chọn vị trí.' };
      if ((await store.listPlaces()).length >= MAX_PLACES) return { error: `Chỉ lưu tối đa ${MAX_PLACES} địa điểm.` };
      const radius = Math.round(Number(input.radius) || 80);
      const place = await store.addPlace({
        name,
        address: String(input.address || '').trim().slice(0, 200),
        latitude: position.latitude,
        longitude: position.longitude,
        radius: Math.min(500, Math.max(30, radius)),
        createdBy: role
      });
      return { place };
    },
    removePlace: (id) => store.removePlace(id)
  };
}
