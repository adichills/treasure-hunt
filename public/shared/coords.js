import { validCoord } from './geo.js';

const isNumber = (s) => s !== '' && Number.isFinite(Number(s));

function fromGeoJson(doc) {
  const features = doc?.type === 'FeatureCollection' ? doc.features : [doc];
  const points = [];
  const errors = [];
  (Array.isArray(features) ? features : []).forEach((f, i) => {
    const [lng, lat] = f?.geometry?.type === 'Point' ? f.geometry.coordinates ?? [] : [];
    if (validCoord(lat, lng)) points.push({ name: String(f.properties?.name ?? ''), lat, lng });
    else errors.push(`Feature ${i + 1}: not a valid Point.`);
  });
  if (!points.length && !errors.length) errors.push('No points found in that GeoJSON.');
  return { points, errors };
}

/** Accepts CSV-style lines ("lat,lng,name" or "name,lat,lng") or GeoJSON points. */
export function parseCoordinates(text) {
  const trimmed = String(text).trim();
  if (trimmed.startsWith('{')) {
    try { return fromGeoJson(JSON.parse(trimmed)); }
    catch { return { points: [], errors: ['That looks like JSON but could not be read.'] }; }
  }
  const points = [];
  const errors = [];
  trimmed.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || (i === 0 && /\blat/i.test(line))) return;
    const cells = line.split(/[,;\t]/).map((c) => c.trim());
    const at = cells.findIndex((c, j) => isNumber(c) && isNumber(cells[j + 1] ?? ''));
    const lat = Number(cells[at]);
    const lng = Number(cells[at + 1]);
    if (at < 0 || !validCoord(lat, lng)) {
      errors.push(`Line ${i + 1}: expected latitude and longitude, got "${line.trim().slice(0, 60)}".`);
      return;
    }
    const name = cells.filter((_, j) => j !== at && j !== at + 1).join(', ');
    points.push({ name, lat, lng });
  });
  return { points, errors };
}
