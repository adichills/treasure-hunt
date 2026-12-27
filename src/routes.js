// The API, independent of the host. app.js (Node) and worker-handler.js (Docklets) wrap it.
import { cleanHunt, publishProblems } from './huntSchema.js';
import { arrive, arriveWithCode, initialState, playerView, submitCheckpoint, submitRiddle, submitStart } from './progression.js';

export const MAX_BODY = 256 * 1024;

export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

export const tooMany = () => new HttpError(429, 'Too many attempts. Wait a minute and try again.');

export async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function parseBody(text, contentType) {
  if (text.length > MAX_BODY) throw new HttpError(413, 'Request is too large.');
  if (!text) return {};
  if (!contentType?.startsWith('application/json')) throw new HttpError(415, 'Send JSON.');
  try { return JSON.parse(text) ?? {}; }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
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

/**
 * store: hunt and player persistence (sync or async).
 * limit(bucket, key, max, windowMs = a minute): throws once a key passes max requests in the window.
 */
export function createRoutes({ store, limit, adminKeyHash, map, allowSimulated, joinsPerDay = 300 }) {
  const ok = (body, status = 200) => ({ status, body });

  async function requireAdmin({ token, ip }) {
    // Comparing hashes, so timing reveals nothing useful about the key itself.
    if ((await sha256(token)) === (await adminKeyHash)) return;
    await limit('bad-key', ip, 20);
    throw new HttpError(401, 'Organizer key is missing or wrong.');
  }

  async function findHunt(id) {
    const record = await store.getHunt(id);
    if (!record) throw new HttpError(404, 'Hunt not found.');
    return record;
  }

  async function adminRoutes(request, [id, action]) {
    await requireAdmin(request);
    const { method, readBody } = request;
    if (!id && method === 'GET') {
      const hunts = await store.listHunts();
      return ok({ hunts: hunts.map(({ id, status, updatedAt, hunt }) =>
        ({ id, status, updatedAt, title: hunt.title, checkpoints: hunt.checkpoints.length })) });
    }
    if (!id && method === 'POST') {
      const newId = await store.createHunt(parseHunt(await readBody()));
      return ok(await store.getHunt(newId), 201);
    }
    if (id && !action && method === 'GET') return ok(await findHunt(id));
    if (id && !action && method === 'PUT') {
      const hunt = parseHunt(await readBody());
      if ((await findHunt(id)).status === 'published') assertPlayable(hunt);
      await store.updateHunt(id, hunt);
      return ok(await store.getHunt(id));
    }
    if (id && !action && method === 'DELETE') {
      await findHunt(id);
      await store.deleteHunt(id);
      return ok({ ok: true });
    }
    if (id && method === 'POST' && action === 'rehearse') {
      const { hunt } = await findHunt(id);
      assertPlayable(hunt);
      const state = { ...initialState(), rehearsal: true };
      return ok({ token: await store.createPlayer(id, state), view: playerView(hunt, state) }, 201);
    }
    if (method === 'POST' && (action === 'publish' || action === 'unpublish')) {
      const { hunt } = await findHunt(id);
      if (action === 'publish') assertPlayable(hunt);
      await store.setStatus(id, action === 'publish' ? 'published' : 'draft');
      return ok(await store.getHunt(id));
    }
    throw new HttpError(404, 'Not found.');
  }

  async function playRoutes({ method, token, ip, readBody }, [action]) {
    const player = token && (await store.getPlayer(token));
    if (!player) throw new HttpError(401, 'This game session no longer exists. Start the hunt again.');
    const { hunt, status } = await findHunt(player.huntId);
    // Rehearsal is set only by the organizer route above, never from a player's request.
    const { rehearsal } = player.state;
    if (status !== 'published' && !rehearsal) throw new HttpError(409, 'The organizer has paused this hunt. Your progress is saved.');

    if (method === 'GET' && !action) return ok({ view: playerView(hunt, player.state) });
    if (method !== 'POST') throw new HttpError(404, 'Not found.');
    // Limits come before the body is read, so a refused client cannot make us buffer uploads.
    if (action === 'start' || action === 'riddle' || action === 'answer') await limit('guess', token, 10);
    else if (action === 'arrive') await limit('arrive', token, 30);
    else if (action === 'code') {
      // Codes are short, so limit by session and also by address (new sessions are cheap).
      await limit('code', token, 5);
      await limit('code-address', ip, 30);
    } else if (action !== 'reset') throw new HttpError(404, 'Not found.');
    const body = await readBody();
    // Re-read after the upload so two quick requests are unlikely to overwrite each other.
    const { state } = await store.getPlayer(token);
    // A cap per stop holds even against many sessions and addresses. It is decided on the same
    // state the code is checked against, and only charged when a code could actually open the stop.
    if (action === 'code') {
      const { stage, current } = playerView(hunt, state);
      if (stage === 'travel' && body.checkpointId === current.id) {
        await limit('code-stop', `${player.huntId}:${current.id}`, 60);
      }
    }
    const actions = {
      start: () => submitStart(hunt, state, body.answers),
      riddle: () => submitRiddle(hunt, state, body.checkpointId, body.answers),
      arrive: () => {
        const stop = rehearsal && body.pretend === true && hunt.checkpoints.find((c) => c.id === body.checkpointId);
        return arrive(hunt, state, body.checkpointId, stop ? { lat: stop.lat, lng: stop.lng, accuracy: 0 } : body.fix);
      },
      code: () => arriveWithCode(hunt, state, body.checkpointId, body.code),
      answer: () => submitCheckpoint(hunt, state, body.checkpointId, body.answers),
      reset: () => ({ ok: true, state: { ...initialState(), ...(rehearsal && { rehearsal }) } }),
    };
    const result = actions[action]();
    await store.savePlayer(token, result.state);
    const { ok: passed, error, wrong, fix } = result;
    // Game outcomes such as a wrong answer are normal responses, not HTTP errors.
    return ok({ ok: passed, error, wrong, fix, view: playerView(hunt, result.state) });
  }

  /** request: { method, parts, token, ip, readBody } */
  return async function handle(request) {
    const [area, ...rest] = request.parts;
    if (area === 'config') return ok({ map, allowSimulated });
    if (area === 'admin' && rest[0] === 'hunts') return adminRoutes(request, rest.slice(1));
    if (area === 'play') return playRoutes(request, rest);
    if (area === 'hunts' && !rest.length && request.method === 'GET') {
      const hunts = await store.listHunts();
      return ok({ hunts: hunts.filter((r) => r.status === 'published')
        .map(({ id, hunt }) => ({ id, title: hunt.title, description: hunt.description, checkpoints: hunt.checkpoints.length })) });
    }
    if (area === 'hunts' && rest[1] === 'join' && request.method === 'POST') {
      await limit('join', request.ip, 60);
      await limit('join-day', request.ip, joinsPerDay, 86_400_000);
      const record = await store.getHunt(rest[0]);
      if (record?.status !== 'published') throw new HttpError(404, 'That hunt is not available.');
      const state = initialState();
      return ok({ token: await store.createPlayer(record.id, state), view: playerView(record.hunt, state) }, 201);
    }
    throw new HttpError(404, 'Not found.');
  };
}
