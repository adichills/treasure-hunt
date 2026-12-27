import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutPlaceLabels } from '../public/shared/mapstyle.js';

const style = { version: 8, sources: {}, layers: [
  { id: 'land', type: 'background' },
  { id: 'poi', type: 'symbol', 'source-layer': 'poi' },
  { id: 'park-name', type: 'symbol', 'source-layer': 'park' },
  { id: 'town', type: 'symbol', 'source-layer': 'place' },
  { id: 'house', type: 'symbol', 'source-layer': 'housenumber' },
  { id: 'street', type: 'symbol', 'source-layer': 'transportation_name' },
  { id: 'building', type: 'fill', 'source-layer': 'building' },
] };

test('keeps the map and street names but drops every label that could name a stop', () => {
  assert.deepEqual(withoutPlaceLabels(style).layers.map((l) => l.id), ['land', 'street', 'building']);
  assert.equal(style.layers.length, 7, 'the original is not changed');
});
test('rejects something that is not a map style', () => {
  assert.throws(() => withoutPlaceLabels({ error: 'nope' }));
});
