import { test } from 'node:test';
import assert from 'node:assert/strict';
import { haversineMeters, evaluateFix } from '../public/shared/geo.js';

const target = { lat: 37.3337, lng: -121.89 };
// 0.001 degrees of latitude is about 111 m.
const north = (metres) => target.lat + metres / 111_195;
const fix = (metres, accuracy, extra = {}) => ({ lat: north(metres), lng: target.lng, accuracy, ...extra });
const status = (f, radius = 40) => evaluateFix(f, target, radius).status;

test('haversine measures about 111 m per 0.001 degree of latitude', () => {
  const d = haversineMeters(target, { lat: target.lat + 0.001, lng: target.lng });
  assert.ok(Math.abs(d - 111.2) < 1, `got ${d}`);
});
test('a precise fix within the radius is inside', () => assert.equal(status(fix(20, 5)), 'inside'));
test('a precise fix well beyond the radius is outside', () => assert.equal(status(fix(120, 5)), 'outside'));
test('reported accuracy widens the radius a little', () => assert.equal(status(fix(60, 25)), 'inside'));
test('the accuracy allowance is capped', () => assert.equal(status(fix(85, 75)), 'outside'));
test('a very vague fix is rejected even when centred on the target', () =>
  assert.equal(status(fix(0, 500)), 'inaccurate'));
test('an old cached fix is stale', () => assert.equal(status(fix(0, 5, { ageMs: 120_000 })), 'stale'));
test('missing, non-numeric or out-of-range values are invalid', () => {
  for (const bad of [null, {}, { lat: 'x', lng: 0, accuracy: 5 }, { lat: 91, lng: 0, accuracy: 5 },
    { lat: 0, lng: 0 }, { lat: 0, lng: 0, accuracy: -1 }, { lat: NaN, lng: 0, accuracy: 5 }]) {
    assert.equal(status(bad), 'invalid', JSON.stringify(bad));
  }
});
