import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanHunt, publishProblems } from './huntSchema.js';
import { arrive, arriveWithCode, initialState, playerView, submitCheckpoint, submitStart } from './progression.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const LEAFLET_DIR = fileURLToPath(new URL('../node_modules/leaflet/dist', import.meta.url));
const MAX_BODY = 256 * 1024;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

function rateLimiter(max, windowMs = 60_000) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    let entry = hits.get(key);
    if (!entry || entry.reset < now) hits.set(key, (entry = { count: 0, reset: now + windowMs }));
    if (++entry.count > max) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
  };
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk); // keep draining so the client receives the 413
  }
  if (size > MAX_BODY) throw new HttpError(413, 'Request is too large.');
  if (!size) return {};
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Send JSON.');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
}

const bearer = (req) => req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] ?? '';
const sha = (s) => createHash('sha256').update(s).digest();

export function createApp({ store, config }) {
  const limitGuess = rateLimiter(10);
  const limitArrive = rateLimiter(30);
  // Codes are short, so limit by session and also by address (new sessions are cheap).
  const limitCode = rateLimiter(5);
  const limitCodeAddress = rateLimiter(30);
  const limitJoin = rateLimiter(60);
  const limitBadKey = rateLimiter(20);

  const tileOrigin = config.map.tileUrl?.match(/^https?:\/\/[^/]+/)?.[0].replace('{s}', '*') ?? '';
  const headers = {
    'content-security-policy': `default-src 'self'; img-src 'self' data: ${tileOrigin}; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    'referrer-policy': 'strict-origin-when-cross-origin', // tile providers such as OSM require a referer
    'x-content-type-options': 'nosniff',
    'permissions-policy': 'geolocation=(self)',
  };

  function send(res, status, body, type = 'application/json; charset=utf-8') {
    res.writeHead(status, { ...headers, 'content-type': type, 'cache-control': 'no-cache' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  }

  function requireAdmin(req) {
    if (timingSafeEqual(sha(bearer(req)), sha(config.adminKey))) return;
    limitBadKey(req.socket.remoteAddress);
    throw new HttpError(401, 'Organizer key is missing or wrong.');
  }

  function findHunt(id) {
    const record = store.getHunt(id);
    if (!record) throw new HttpError(404, 'Hunt not found.');
    return record;
  }

  function parseHunt(body) {
    const { hunt, errors } = cleanHunt(body);
    if (errors.length) throw new HttpError(422, errors[0], { problems: errors });
    return hunt;
  }

  function assertPlayable(hunt) {
    const problems = publishProblems(hunt);
    if (problems.length) throw new HttpError(422, 'This hunt is not ready for players.', { problems });
  }

  async function adminRoutes(req, res, [id, action]) {
    requireAdmin(req);
    const method = req.method;
    if (!id && method === 'GET') {
      return send(res, 200, { hunts: store.listHunts().map(({ id, status, updatedAt, hunt }) =>
        ({ id, status, updatedAt, title: hunt.title, checkpoints: hunt.checkpoints.length })) });
    }
    if (!id && method === 'POST') {
      const newId = store.createHunt(parseHunt(await readJson(req)));
      return send(res, 201, store.getHunt(newId));
    }
    if (id && !action && method === 'GET') return send(res, 200, findHunt(id));
    if (id && !action && method === 'PUT') {
      const hunt = parseHunt(await readJson(req));
      if (findHunt(id).status === 'published') assertPlayable(hunt);
      store.updateHunt(id, hunt);
      return send(res, 200, store.getHunt(id));
    }
    if (id && !action && method === 'DELETE') {
      findHunt(id);
      store.deleteHunt(id);
      return send(res, 200, { ok: true });
    }
    if (method === 'POST' && (action === 'publish' || action === 'unpublish')) {
      const { hunt } = findHunt(id);
      if (action === 'publish') assertPlayable(hunt);
      store.setStatus(id, action === 'publish' ? 'published' : 'draft');
      return send(res, 200, store.getHunt(id));
    }
    throw new HttpError(404, 'Not found.');
  }

  async function playRoutes(req, res, [action]) {
    const token = bearer(req);
    const player = token && store.getPlayer(token);
    if (!player) throw new HttpError(401, 'This game session no longer exists. Start the hunt again.');
    const { hunt, status } = findHunt(player.huntId);
    if (status !== 'published') throw new HttpError(409, 'The organizer has paused this hunt. Your progress is saved.');

    if (req.method === 'GET' && !action) return send(res, 200, { view: playerView(hunt, player.state) });
    if (req.method !== 'POST') throw new HttpError(404, 'Not found.');
    const body = await readJson(req);
    // Re-read after the await so two quick requests cannot overwrite each other's progress.
    const { state } = store.getPlayer(token);
    let result;
    if (action === 'start') { limitGuess(token); result = submitStart(hunt, state, body.answers); }
    else if (action === 'arrive') { limitArrive(token); result = arrive(hunt, state, body.checkpointId, body.fix); }
    else if (action === 'code') {
      limitCode(token);
      limitCodeAddress(req.socket.remoteAddress);
      result = arriveWithCode(hunt, state, body.checkpointId, body.code);
    }
    else if (action === 'answer') { limitGuess(token); result = submitCheckpoint(hunt, state, body.checkpointId, body.answers); }
    else if (action === 'reset') result = { ok: true, state: initialState() };
    else throw new HttpError(404, 'Not found.');

    store.savePlayer(token, result.state);
    const { ok, error, wrong, fix } = result;
    // Game outcomes such as a wrong answer are normal responses, not HTTP errors.
    return send(res, 200, { ok, error, wrong, fix, view: playerView(hunt, result.state) });
  }

  async function api(req, res, [area, ...rest]) {
    if (area === 'config') return send(res, 200, { map: config.map, allowSimulated: config.allowSimulated });
    if (area === 'admin' && rest[0] === 'hunts') return adminRoutes(req, res, rest.slice(1));
    if (area === 'play') return playRoutes(req, res, rest);
    if (area === 'hunts' && !rest.length && req.method === 'GET') {
      return send(res, 200, { hunts: store.listHunts().filter((r) => r.status === 'published')
        .map(({ id, hunt }) => ({ id, title: hunt.title, description: hunt.description, checkpoints: hunt.checkpoints.length })) });
    }
    if (area === 'hunts' && rest[1] === 'join' && req.method === 'POST') {
      limitJoin(req.socket.remoteAddress);
      const record = store.getHunt(rest[0]);
      if (record?.status !== 'published') throw new HttpError(404, 'That hunt is not available.');
      const state = initialState();
      return send(res, 201, { token: store.createPlayer(record.id, state), view: playerView(record.hunt, state) });
    }
    throw new HttpError(404, 'Not found.');
  }

  async function staticFile(res, pathname) {
    const vendor = pathname.startsWith('/vendor/leaflet/');
    const root = vendor ? LEAFLET_DIR : PUBLIC_DIR;
    let relative = vendor ? pathname.slice('/vendor/leaflet/'.length) : pathname.slice(1);
    if (relative === '') relative = 'index.html';
    if (relative === 'admin') relative = 'admin.html';
    const file = resolve(join(root, relative));
    if (!file.startsWith(root + sep) || !TYPES[extname(file)]) throw new HttpError(404, 'Not found.');
    const data = await readFile(file).catch(() => { throw new HttpError(404, 'Not found.'); });
    send(res, 200, data, TYPES[extname(file)]);
  }

  return createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
      if (pathname.startsWith('/api/')) await api(req, res, pathname.slice(5).split('/').filter(Boolean));
      else await staticFile(res, pathname);
    } catch (error) {
      const status = error.status ?? (error instanceof URIError ? 400 : 500);
      if (status === 500) console.error(error);
      send(res, status, { error: status === 500 ? 'Something went wrong on the server.' : error.message, ...error.extra });
    }
  });
}
