import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCoordinates } from '../public/shared/coords.js';

test('reads "lat, lng, name" and "name, lat, lng" lines and skips a header', () => {
  const { points, errors } = parseCoordinates('name,lat,lng\n37.33,-121.89,Plaza\nPalms, 37.34, -121.88');
  assert.deepEqual(errors, []);
  assert.deepEqual(points, [
    { name: 'Plaza', lat: 37.33, lng: -121.89 },
    { name: 'Palms', lat: 37.34, lng: -121.88 },
  ]);
});
test('reads GeoJSON points as longitude then latitude', () => {
  const doc = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { name: 'A' }, geometry: { type: 'Point', coordinates: [-121.89, 37.33] } }] };
  assert.deepEqual(parseCoordinates(JSON.stringify(doc)).points, [{ name: 'A', lat: 37.33, lng: -121.89 }]);
});
test('reports bad lines by number and keeps the good ones', () => {
  const { points, errors } = parseCoordinates('37.33,-121.89\n200,10\nnonsense');
  assert.equal(points.length, 1);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /Line 2/);
});
test('broken JSON is reported, not thrown', () => {
  assert.equal(parseCoordinates('{oops').errors.length, 1);
});
