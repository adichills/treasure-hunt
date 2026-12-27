import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRoutes, HttpError, MAX_BODY, parseBody, sha256, tooMany } from './routes.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const LEAFLET_DIR = fileURLToPath(new URL('../node_modules/leaflet/dist', import.meta.url));
const VENDOR = {
  '/vendor/leaflet/': LEAFLET_DIR,
  '/vendor/maplibre/': fileURLToPath(new URL('../node_modules/maplibre-gl/dist', import.meta.url)),
  '/vendor/maplibre-leaflet/': fileURLToPath(new URL('../node_modules/@maplibre/maplibre-gl-leaflet', import.meta.url)),
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

function memoryLimiter() {
  const hits = new Map();
  return (bucket, key, max, windowMs = 60_000) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    const id = `${bucket}:${key}`;
    let entry = hits.get(id);
    if (!entry || entry.reset < now) hits.set(id, (entry = { count: 0, reset: now + windowMs }));
    if (++entry.count > max) throw tooMany();
  };
}

async function readText(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk); // keep draining so the client receives the 413
  }
  if (size > MAX_BODY) throw new HttpError(413, 'Request is too large.');
  return Buffer.concat(chunks).toString('utf8');
}

const bearer = (req) => req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] ?? '';

export function createApp({ store, config }) {
  const handle = createRoutes({
    store, limit: memoryLimiter(), adminKeyHash: sha256(config.adminKey),
    map: config.map, allowSimulated: config.allowSimulated,
  });

  const tileOrigin = config.map.tileUrl?.match(/^https?:\/\/[^/]+/)?.[0].replace('{s}', '*') ?? '';
  const styleOrigin = config.map.playerStyleUrl?.match(/^https?:\/\/[^/]+/)?.[0] ?? '';
  const headers = {
    'content-security-policy': `default-src 'self'; img-src 'self' data: blob: ${tileOrigin} ${styleOrigin}; connect-src 'self' ${styleOrigin}; worker-src blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    'referrer-policy': 'strict-origin-when-cross-origin', // tile providers such as OSM require a referer
    'x-content-type-options': 'nosniff',
    'permissions-policy': 'geolocation=(self)',
  };

  function send(res, status, body, type = 'application/json; charset=utf-8') {
    res.writeHead(status, { ...headers, 'content-type': type, 'cache-control': 'no-cache' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  }

  async function staticFile(res, pathname) {
    const prefix = Object.keys(VENDOR).find((p) => pathname.startsWith(p));
    const root = prefix ? VENDOR[prefix] : PUBLIC_DIR;
    let relative = pathname.slice(prefix ? prefix.length : 1);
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
      if (!pathname.startsWith('/api/')) return await staticFile(res, pathname);
      const { status, body } = await handle({
        method: req.method,
        parts: pathname.slice(5).split('/').filter(Boolean),
        token: bearer(req),
        ip: req.socket.remoteAddress,
        readBody: async () => parseBody(await readText(req), req.headers['content-type']),
      });
      send(res, status, body);
    } catch (error) {
      const status = error.status ?? (error instanceof URIError ? 400 : 500);
      if (status === 500) console.error(error);
      send(res, status, { error: status === 500 ? 'Something went wrong on the server.' : error.message, ...error.extra });
    }
  });
}
