// Runs the Docklets worker under Node, with env.DB faked on node:sqlite.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createWorker } from '../../src/worker-handler.js';

export const fakeEnv = (db) => ({ DB: {
  query: async (sql, params = []) => db.prepare(sql).all(...params),
  exec: async (sql, params = []) => {
    const r = db.prepare(sql).run(...params);
    return { changes: r.changes, lastId: r.lastInsertRowid };
  },
} });

export async function workerServer(path, adminKey, { seed = false } = {}) {
  const db = new DatabaseSync(path);
  const env = fakeEnv(db);
  const worker = createWorker({ adminKeyHash: createHash('sha256').update(adminKey).digest('hex'), seed });
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request(`http://local${req.url}`, {
      method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  return { server, store: { close: () => db.close() } };
}
