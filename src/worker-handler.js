// Hosted entry point for a Docklets worker: env.DB is its SQLite database.
// The /<slug> prefix is already stripped, so paths look like /hunts or /play/arrive.
import { createRoutes, HttpError, MAX_BODY, parseBody, sha256, tooMany } from './routes.js';
import { initialState } from './progression.js';
import { cleanHunt } from './huntSchema.js';
import { sampleHunt } from './sample.js';

const MAX_PLAYERS = 3000; // the database is capped at 20 MB and joining is open to anyone
const STALE_DAYS = 60;
const MAP = {
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 19,
  playerStyleUrl: 'https://tiles.openfreemap.org/styles/liberty',
  style: 'playful',
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS hunts (
    id TEXT PRIMARY KEY, doc TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS players (
    token_hash TEXT PRIMARY KEY, hunt_id TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  'CREATE TABLE IF NOT EXISTS limits (k TEXT PRIMARY KEY, count INTEGER NOT NULL, reset INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY)',
];

async function setUp(db, seed) {
  for (const statement of SCHEMA) await db.exec(statement);
  if (!seed || (await db.query("SELECT k FROM meta WHERE k = 'seeded'")).length) return;
  // A fixed id makes two simultaneous first requests harmless.
  await db.exec('INSERT OR IGNORE INTO hunts (id, doc, status, updated_at) VALUES (?, ?, ?, ?)',
    ['sample', JSON.stringify(cleanHunt(sampleHunt()).hunt), 'published', new Date().toISOString()]);
  await db.exec("INSERT OR IGNORE INTO meta (k) VALUES ('seeded')");
}

function store(db, maxPlayers) {
  const now = () => new Date().toISOString();
  const toHunt = (row) => row && { id: row.id, status: row.status, updatedAt: row.updated_at, hunt: JSON.parse(row.doc) };
  return {
    listHunts: async () => (await db.query('SELECT * FROM hunts ORDER BY updated_at DESC')).map(toHunt),
    getHunt: async (id) => toHunt((await db.query('SELECT * FROM hunts WHERE id = ?', [id]))[0]),
    async createHunt(hunt) {
      const id = crypto.randomUUID();
      await db.exec('INSERT INTO hunts (id, doc, updated_at) VALUES (?, ?, ?)', [id, JSON.stringify(hunt), now()]);
      return id;
    },
    updateHunt: (id, hunt) =>
      db.exec('UPDATE hunts SET doc = ?, updated_at = ? WHERE id = ?', [JSON.stringify(hunt), now(), id]),
    setStatus: (id, status) =>
      db.exec('UPDATE hunts SET status = ?, updated_at = ? WHERE id = ?', [status, now(), id]),
    async deleteHunt(id) {
      await db.exec('DELETE FROM players WHERE hunt_id = ?', [id]);
      await db.exec('DELETE FROM hunts WHERE id = ?', [id]);
    },
    async createPlayer(huntId, state) {
      const cutoff = new Date(Date.now() - STALE_DAYS * 86_400_000).toISOString();
      await db.exec('DELETE FROM players WHERE updated_at < ?', [cutoff]);
      const count = async () => (await db.query('SELECT COUNT(*) AS total FROM players'))[0].total;
      if ((await count()) >= maxPlayers) {
        // Make room by dropping the oldest sessions that never got anywhere, so idle joins cannot lock the game.
        // Wrong guesses are stored after these fields, so a prefix match ignores them.
        const untouched = JSON.stringify(initialState()).slice(0, -1);
        await db.exec(`DELETE FROM players WHERE token_hash IN
          (SELECT token_hash FROM players WHERE substr(state, 1, ?) = ? AND instr(state, '"revealed"') = 0
             AND instr(state, '"rehearsal"') = 0
           ORDER BY updated_at LIMIT ?)`,
          [untouched.length, untouched, Math.ceil(maxPlayers / 30)]);
        if ((await count()) >= maxPlayers) throw new HttpError(503, 'The game is full right now. Try again later.');
      }
      const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
      await db.exec('INSERT INTO players VALUES (?, ?, ?, ?)', [await sha256(token), huntId, JSON.stringify(state), now()]);
      return token;
    },
    async getPlayer(token) {
      const [row] = await db.query('SELECT * FROM players WHERE token_hash = ?', [await sha256(token)]);
      return row && { huntId: row.hunt_id, state: JSON.parse(row.state) };
    },
    savePlayer: async (token, state) => db.exec('UPDATE players SET state = ?, updated_at = ? WHERE token_hash = ?',
      [JSON.stringify(state), now(), await sha256(token)]),
  };
}

// Kept in the database because a worker's memory does not last between requests.
const limiter = (db) => async (bucket, key, max, windowMs = 60_000) => {
  const now = Date.now();
  const id = `${bucket}:${await sha256(String(key))}`;
  await db.exec('DELETE FROM limits WHERE reset < ?', [now]);
  await db.exec(`INSERT INTO limits (k, count, reset) VALUES (?, 1, ?)
    ON CONFLICT(k) DO UPDATE SET count = count + 1`, [id, now + windowMs]);
  const [{ count }] = await db.query('SELECT count FROM limits WHERE k = ?', [id]);
  if (count > max) throw tooMany();
};

// Counts bytes as they arrive and stops early, instead of buffering whatever a client sends.
async function readText(request) {
  const tooLarge = () => new HttpError(413, 'Request is too large.');
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw tooLarge();
  if (!request.body?.getReader) return request.text();
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw tooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
}

const reply = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

export function createWorker({ adminKeyHash, seed = true, maxPlayers = MAX_PLAYERS, joinsPerDay }) {
  let ready = null;
  return {
    async fetch(request, env) {
      try {
        ready ??= setUp(env.DB, seed).catch((error) => { ready = null; throw error; });
        await ready;
        const handle = createRoutes({
          store: store(env.DB, maxPlayers), limit: limiter(env.DB), adminKeyHash, map: MAP, allowSimulated: false,
          joinsPerDay,
        });
        const { status, body } = await handle({
          method: request.method,
          parts: new URL(request.url).pathname.split('/').filter(Boolean),
          token: request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1] ?? '',
          // Only the CDN's header is used; other address headers could come from the client.
          ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
          readBody: async () => parseBody(await readText(request), request.headers.get('content-type')),
        });
        return reply(status, body);
      } catch (error) {
        const status = error.status ?? 500;
        if (status === 500) console.error(error);
        return reply(status, { error: status === 500 ? 'Something went wrong on the server.' : error.message, ...error.extra });
      }
    },
  };
}
