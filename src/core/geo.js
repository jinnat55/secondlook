// Distances and GBIF occurrence lookups (public API, no key).
export function distanceKm(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function parseCoords(text) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text || '');
  if (!m) return null;
  const lat = +m[1], lng = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export function gbifUrl(scientific, at, radiusKm) {
  const q = new URLSearchParams({ scientificName: scientific, limit: '0', hasCoordinate: 'true' });
  if (at) q.set('geoDistance', `${at.lat},${at.lng},${radiusKm}km`);
  return `https://api.gbif.org/v1/occurrence/search?${q}`;
}

/** Records near the report. No records is never proof of absence, so the result is at most a warning. */
export async function rangeLookup(scientific, at, fetchFn = fetch, radii = [50, 300]) {
  const count = async (radius) => {
    const res = await fetchFn(gbifUrl(scientific, at, radius), { signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(`GBIF ${res.status}`);
    const n = (await res.json()).count;
    if (!Number.isFinite(n)) throw new Error('GBIF reply had no count');
    return n;
  };
  for (const radius of radii) {
    const n = await count(radius);
    if (n > 0) return { radiusKm: radius, count: n };
  }
  return { radiusKm: radii.at(-1), count: 0 };
}
