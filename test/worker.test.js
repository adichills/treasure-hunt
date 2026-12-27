// The API suite again, against the hosted (Docklets) worker.
process.env.BACKEND = 'worker';
await import('./api.test.js');

const { test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { mkdtempSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { workerServer } = await import('./helpers/worker-server.js');

test('worker: the draft sample hunt is seeded once and stays deleted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'seed-'));
  const run = async (fn) => {
    const { server, store } = await workerServer(join(dir, 'db'), 'k', { seed: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const result = await fn(async (path, method = 'GET') =>
      (await fetch(base + path, { method, headers: { authorization: 'Bearer k' } })).json());
    await new Promise((r) => server.close(r));
    store.close();
    return result;
  };
  await run(async (call) => {
    const { hunts } = await call('/hunts');
    assert.equal(hunts.length, 1);
    await call(`/admin/hunts/${hunts[0].id}`, 'DELETE');
  });
  await run(async (call) => assert.deepEqual((await call('/hunts')).hunts, []));
  rmSync(dir, { recursive: true, force: true });
});
