import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/db.js';
import { createApp } from '../src/app.js';
import { sampleHunt } from '../src/sample.js';
import { workerServer } from './helpers/worker-server.js';

const KEY = 'test-organizer-key';
// worker.test.js runs this same suite against the hosted (Docklets) entry point.
const WORKER = process.env.BACKEND === 'worker';
let dir, store, server, base;

async function boot() {
  if (WORKER) {
    ({ server, store } = await workerServer(join(dir, 'test.db'), KEY));
  } else {
    store = openStore(join(dir, 'test.db'));
    server = createApp({ store, config: { adminKey: KEY, map: {}, allowSimulated: false } });
  }
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}
async function shutdown() {
  await new Promise((resolve) => server.close(resolve));
  store.close();
}
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'hunt-')); await boot(); });
afterEach(async () => { await shutdown(); rmSync(dir, { recursive: true, force: true }); });

async function call(method, path, { token, body, raw } = {}) {
  const res = await fetch(base + (WORKER ? path.replace(/^\/api/, '') : path), {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...((body || raw) && { 'content-type': 'application/json' }),
    },
    body: raw ?? (body && JSON.stringify(body)),
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data };
}
const admin = (method, path, body) => call(method, path, { token: KEY, body });

async function published() {
  const { data } = await admin('POST', '/api/admin/hunts', sampleHunt());
  await admin('POST', `/api/admin/hunts/${data.id}/publish`);
  return data.id;
}

test('organizer routes need the key', async () => {
  assert.equal((await call('GET', '/api/admin/hunts')).status, 401);
  assert.equal((await call('GET', '/api/admin/hunts', { token: 'wrong' })).status, 401);
  assert.equal((await admin('GET', '/api/admin/hunts')).status, 200);
});
test('drafts are hidden from players until published', async () => {
  const { data } = await admin('POST', '/api/admin/hunts', sampleHunt());
  assert.deepEqual((await call('GET', '/api/hunts')).data.hunts, []);
  assert.equal((await call('POST', `/api/hunts/${data.id}/join`)).status, 404);
});
test('an incomplete hunt cannot be published', async () => {
  const { data } = await admin('POST', '/api/admin/hunts', { title: 'Empty' });
  const res = await admin('POST', `/api/admin/hunts/${data.id}/publish`);
  assert.equal(res.status, 422);
  assert.ok(res.data.problems.length);
});
test('a published hunt cannot be saved in an unplayable state', async () => {
  const id = await published();
  const res = await admin('PUT', `/api/admin/hunts/${id}`, { ...sampleHunt(), checkpoints: [] });
  assert.equal(res.status, 422);
});
test('a full game persists across a server restart', async () => {
  const id = await published();
  const { data: joined } = await call('POST', `/api/hunts/${id}/join`);
  const token = joined.token;
  let view = (await call('POST', '/api/play/start', { token, body: { answers: startAnswers() } })).data.view;
  const hunt = sampleHunt();
  for (const [i, c] of hunt.checkpoints.entries()) {
    assert.equal(view.current.number, i + 1);
    if (c.puzzle) {
      assert.equal(view.stage, 'clue');
      assert.equal(view.current.lat, undefined);
      const answers = { [view.current.puzzle.id]: c.puzzle.answers[0] };
      view = (await call('POST', '/api/play/riddle', { token, body: { checkpointId: view.current.id, answers } })).data.view;
      assert.equal(view.stage, 'travel');
    }
    const fix = { lat: c.lat, lng: c.lng, accuracy: 5, ageMs: 0 };
    view = (await call('POST', '/api/play/arrive', { token, body: { checkpointId: view.current.id, fix } })).data.view;
    assert.ok(!JSON.stringify(view).includes('"answers"'));
    const answers = Object.fromEntries(view.current.onsite.questions.map((q, j) => [q.id, c.questions[j].answers[0]]));
    view = (await call('POST', '/api/play/answer', { token, body: { checkpointId: view.current.id, answers } })).data.view;
    await shutdown();
    await boot();
    view = (await call('GET', '/api/play', { token })).data.view;
  }
  assert.equal(view.stage, 'complete');
  view = (await call('POST', '/api/play/reset', { token })).data.view;
  assert.equal(view.completed.length, 0);
});
test('unpublishing pauses players without deleting progress', async () => {
  const id = await published();
  const { data } = await call('POST', `/api/hunts/${id}/join`);
  await admin('POST', `/api/admin/hunts/${id}/unpublish`);
  assert.equal((await call('GET', '/api/play', { token: data.token })).status, 409);
  await admin('POST', `/api/admin/hunts/${id}/publish`);
  assert.equal((await call('GET', '/api/play', { token: data.token })).status, 200);
});
test('deleting a hunt ends its player sessions', async () => {
  const id = await published();
  const { data } = await call('POST', `/api/hunts/${id}/join`);
  await admin('DELETE', `/api/admin/hunts/${id}`);
  assert.equal((await call('GET', '/api/play', { token: data.token })).status, 401);
});
test('repeated guessing is rate limited', async () => {
  const id = await published();
  const { data } = await call('POST', `/api/hunts/${id}/join`);
  const statuses = [];
  for (let i = 0; i < 12; i++) {
    statuses.push((await call('POST', '/api/play/start', { token: data.token, body: { answers: {} } })).status);
  }
  assert.ok(statuses.includes(429));
});
test('bad bodies are rejected without crashing', async () => {
  assert.equal((await call('POST', '/api/admin/hunts', { token: KEY, raw: '{nope' })).status, 400);
  assert.equal((await call('POST', '/api/admin/hunts', { token: KEY, raw: `"${'x'.repeat(300_000)}"` })).status, 413);
  const form = await fetch(`${base}${WORKER ? '' : '/api'}/admin/hunts`, { method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(form.status, 415);
});
test('static files are served and cannot escape the public folder', { skip: WORKER }, async () => {
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/shared/geo.js')).status, 200);
  assert.equal((await call('GET', '/vendor/leaflet/leaflet.js')).status, 200);
  for (const path of ['/..%2f..%2fpackage.json', '/%2e%2e/src/app.js', '/vendor/leaflet/..%2f..%2fpackage.json']) {
    assert.equal((await call('GET', path)).status, 404, path);
  }
});

const rehearse = async (hunt = sampleHunt()) => {
  const { data } = await admin('POST', '/api/admin/hunts', hunt);
  return { id: data.id, res: await admin('POST', `/api/admin/hunts/${data.id}/rehearse`) };
};
const pretend = (token) => call('POST', '/api/play/arrive', { token, body: { checkpointId: 'plaza', pretend: true } });

test('an organizer can rehearse a draft with pretend arrival, keeping the flag after a restart of the game', async () => {
  const { id, res } = await rehearse();
  assert.equal(res.status, 201);
  const { token, view } = res.data;
  assert.equal(view.rehearsal, true);
  assert.equal((await call('POST', `/api/hunts/${id}/join`)).status, 404);
  await call('POST', '/api/play/start', { token, body: { answers: startAnswers() } });
  assert.equal((await pretend(token)).data.view.stage, 'onsite');
  assert.equal((await call('POST', '/api/play/reset', { token })).data.view.rehearsal, true);
});
test('only the organizer can start a rehearsal, and only of a complete hunt', async () => {
  const { id } = await rehearse();
  assert.equal((await call('POST', `/api/admin/hunts/${id}/rehearse`)).status, 401);
  assert.equal((await rehearse({ title: 'Empty' })).res.status, 422);
});
test('a normal player cannot pretend to arrive', async () => {
  const id = await published();
  const { token } = (await call('POST', `/api/hunts/${id}/join`)).data;
  await call('POST', '/api/play/start', { token, body: { answers: startAnswers() } });
  const res = await pretend(token);
  assert.equal(res.data.ok, false);
  assert.equal(res.data.view.stage, 'travel');
  assert.equal(res.data.view.rehearsal, false);
});

function startAnswers() {
  return Object.fromEntries(sampleHunt().start.questions.map((q) => [q.id, q.answers[0]]));
}

async function atFirstStop() {
  const hunt = sampleHunt();
  hunt.checkpoints[0].arrivalCode = 'PALM-42';
  const { data } = await admin('POST', '/api/admin/hunts', hunt);
  await admin('POST', `/api/admin/hunts/${data.id}/publish`);
  const token = (await call('POST', `/api/hunts/${data.id}/join`)).data.token;
  await call('POST', '/api/play/start', { token, body: { answers: startAnswers() } });
  return { token, send: (code) => call('POST', '/api/play/code', { token, body: { checkpointId: 'plaza', code } }) };
}

test('an arrival code unlocks a stop without any location, and the unlock is saved', async () => {
  const { token, send } = await atFirstStop();
  assert.equal((await send('nope')).data.error, 'wrong_code');
  const res = await send('palm42');
  assert.equal(res.data.ok, true);
  assert.ok(!JSON.stringify(res.data).includes('PALM'));
  assert.equal((await call('GET', '/api/play', { token })).data.view.stage, 'onsite');
});
test('arrival codes are tightly rate limited', async () => {
  const { send } = await atFirstStop();
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await send(`guess${i}`)).status);
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
});
