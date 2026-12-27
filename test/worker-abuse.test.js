// Abuse limits of the public worker, called directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createWorker } from '../src/worker-handler.js';
import { fakeEnv } from './helpers/worker-server.js';

function setup(options = {}) {
  const db = new DatabaseSync(':memory:');
  const env = fakeEnv(db);
  const worker = createWorker({ adminKeyHash: createHash('sha256').update('k').digest('hex'), ...options });
  const send = async (path, { token, body, headers = {}, method = 'POST' } = {}) => {
    const response = await worker.fetch(new Request(`http://local${path}`, {
      method, duplex: 'half', body: body && (body instanceof ReadableStream ? body : JSON.stringify(body)),
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...headers },
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const join = async (ip = '1.1.1.1') => send('/hunts/sample/join', { headers: { 'cf-connecting-ip': ip } });
  const solveStart = (token) => send('/play/start', { token, body: { answers: { 'start-q1': 'Joseph' } } });
  return { db, send, join, solveStart };
}

// An endless upload that records how much was pulled and whether it was cancelled.
function endless() {
  const seen = { bytes: 0, cancelled: false };
  const stream = new ReadableStream({
    pull(controller) {
      seen.bytes += 64 * 1024;
      if (seen.bytes > 8 * 1024 * 1024) return controller.close();
      controller.enqueue(new Uint8Array(64 * 1024));
    },
    cancel() { seen.cancelled = true; },
  });
  return { stream, seen };
}

test('an oversized upload is cut off instead of being read whole', async () => {
  const { send, join } = setup();
  const { token } = (await join()).data;
  const { stream, seen } = endless();
  assert.equal((await send('/play/start', { token, body: stream })).status, 413);
  assert.ok(seen.cancelled);
  assert.ok(seen.bytes < 1024 * 1024, `read ${seen.bytes}`);
});
test('a rate-limited player is refused before the body is read', async () => {
  const { send, join } = setup();
  const { token } = (await join()).data;
  for (let i = 0; i < 10; i++) await send('/play/start', { token, body: { answers: {} } });
  const { stream } = endless();
  assert.equal((await send('/play/start', { token, body: stream })).status, 429);
});
test('a full game makes room by dropping sessions that never progressed', async () => {
  const { send, join, solveStart } = setup({ maxPlayers: 3 });
  const player = (await join()).data.token;
  await solveStart(player);
  for (let i = 0; i < 6; i++) assert.equal((await join()).status, 201, `join ${i}`);
  assert.equal((await send('/play', { token: player, method: 'GET' })).status, 200);
});
test('a wrong answer alone does not protect an idle session from being dropped', async () => {
  const { send, join } = setup({ maxPlayers: 3 });
  for (let i = 0; i < 6; i++) {
    const res = await join();
    assert.equal(res.status, 201, `join ${i}`);
    await send('/play/start', { token: res.data.token, body: { answers: {} } });
  }
});
test('a game full of active players still refuses newcomers', async () => {
  const { join, solveStart } = setup({ maxPlayers: 2 });
  for (let i = 0; i < 2; i++) await solveStart((await join()).data.token);
  assert.equal((await join()).status, 503);
});
test('one address can only join so many times a day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { join } = setup({ joinsPerDay: 3 });
  for (let i = 0; i < 3; i++) assert.equal((await join()).status, 201);
  t.mock.timers.tick(10 * 60_000);
  assert.equal((await join()).status, 429);
  assert.equal((await join('2.2.2.2')).status, 201);
});
test('changing an unverified address header does not reset limits', async () => {
  const { send } = setup({ joinsPerDay: 2 });
  const attempt = (n) => send('/hunts/sample/join', { headers: { 'x-real-ip': `9.9.9.${n}` } });
  await attempt(1); await attempt(2);
  assert.equal((await attempt(3)).status, 429);
});
test('code guesses on one stop are capped across sessions and addresses', async () => {
  const { db, send, join, solveStart } = setup();
  await send('/config', { method: 'GET' });
  const { doc } = db.prepare("SELECT doc FROM hunts WHERE id = 'sample'").get();
  const hunt = JSON.parse(doc);
  hunt.checkpoints[0].arrivalCode = 'PALM-42';
  db.prepare("UPDATE hunts SET doc = ? WHERE id = 'sample'").run(JSON.stringify(hunt));
  const statuses = [];
  for (let p = 0; p < 13; p++) {
    const ip = `10.0.0.${p}`;
    const { token } = (await join(ip)).data;
    await solveStart(token);
    for (let i = 0; i < 5; i++) {
      statuses.push((await send('/play/code', { token, body: { checkpointId: 'plaza', code: 'nope' },
        headers: { 'cf-connecting-ip': ip } })).status);
    }
  }
  assert.equal(statuses.filter((s) => s === 200).length, 60);
});
test('code requests sent before the puzzle is solved do not use up the stop cap', async () => {
  const { db, send, join, solveStart } = setup();
  await send('/config', { method: 'GET' });
  const hunt = JSON.parse(db.prepare("SELECT doc FROM hunts WHERE id = 'sample'").get().doc);
  Object.assign(hunt.checkpoints[0], { arrivalCode: 'PALM-42', puzzle: { id: 'p', prompt: '?', answers: ['yes'], hint: '' } });
  db.prepare("UPDATE hunts SET doc = ? WHERE id = 'sample'").run(JSON.stringify(hunt));
  const player = async (ip) => {
    const { token } = (await join(ip)).data;
    await solveStart(token);
    const code = (value) => send('/play/code', { token, body: { checkpointId: 'plaza', code: value },
      headers: { 'cf-connecting-ip': ip } });
    return { token, code };
  };
  for (let p = 0; p < 13; p++) {
    const idle = await player(`10.0.1.${p}`);
    for (let i = 0; i < 5; i++) await idle.code('nope');
  }
  const real = await player('10.0.2.1');
  await send('/play/riddle', { token: real.token, body: { checkpointId: 'plaza', answers: { p: 'yes' } } });
  assert.equal((await real.code('palm42')).data.ok, true);
});
test('a rehearsal is not dropped to make room', async () => {
  const { send, join } = setup({ maxPlayers: 3 });
  await send('/config', { method: 'GET' });
  const { token } = (await send('/admin/hunts/sample/rehearse', { token: 'k' })).data;
  for (let i = 0; i < 6; i++) await join();
  assert.equal((await send('/play', { token, method: 'GET' })).status, 200);
});
