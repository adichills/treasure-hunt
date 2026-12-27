import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getBestFix } from '../public/location.js';

// A stand-in for navigator.geolocation that replays a scripted series of events.
function fakeGeo(events) {
  const geo = {
    cleared: false,
    watchPosition(onFix, onError) {
      queueMicrotask(() => {
        for (const e of events) {
          if (e.code) onError({ code: e.code });
          else onFix({ coords: { latitude: 1, longitude: 2, accuracy: e.accuracy }, timestamp: Date.now() });
        }
      });
      return 7;
    },
    clearWatch(id) { geo.cleared = id === 7; },
  };
  return geo;
}
const run = (events, extra = {}) => getBestFix({ geolocation: fakeGeo(events), secure: true, timeoutMs: 30, ...extra });

test('stops as soon as a precise fix arrives and releases the watch', async () => {
  const geolocation = fakeGeo([{ accuracy: 300 }, { accuracy: 10 }]);
  const result = await getBestFix({ geolocation, secure: true, timeoutMs: 5000 });
  assert.equal(result.ok, true);
  assert.equal(result.fix.accuracy, 10);
  assert.ok(result.fix.ageMs >= 0);
  assert.ok(geolocation.cleared);
});
test('returns the best coarse fix when time runs out', async () => {
  const result = await run([{ accuracy: 300 }, { accuracy: 80 }, { accuracy: 200 }]);
  assert.equal(result.fix.accuracy, 80);
});
test('permission denial is reported immediately', async () => {
  assert.deepEqual(await run([{ code: 1 }], { timeoutMs: 5000 }), { ok: false, reason: 'denied' });
});
test('position unavailable and silence are distinguished', async () => {
  assert.equal((await run([{ code: 2 }])).reason, 'unavailable');
  assert.equal((await run([{ code: 3 }])).reason, 'timeout');
  assert.equal((await run([])).reason, 'timeout');
});
test('a later good fix overrides an early transient error', async () => {
  assert.equal((await run([{ code: 2 }, { accuracy: 10 }])).ok, true);
});
test('insecure pages and browsers without geolocation are explained', async () => {
  assert.equal((await getBestFix({ geolocation: fakeGeo([]), secure: false })).reason, 'insecure');
  assert.equal((await getBestFix({ geolocation: undefined, secure: true })).reason, 'unsupported');
});
