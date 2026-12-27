import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Without ADMIN_KEY, a random one is generated once and kept in the git-ignored data folder.
function adminKey(env, dataDir) {
  if (env.ADMIN_KEY) return env.ADMIN_KEY;
  const file = join(dataDir, 'admin-key');
  if (!existsSync(file)) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, randomBytes(18).toString('base64url'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}

export function loadConfig(env = process.env) {
  const databasePath = resolve(ROOT, env.DATABASE_PATH || 'data/hunt.db');
  return {
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT) || 3000,
    databasePath,
    adminKey: adminKey(env, dirname(databasePath)),
    adminKeyFromEnv: Boolean(env.ADMIN_KEY),
    allowSimulated: env.ALLOW_SIMULATED_LOCATION === '1',
    map: {
      tileUrl: env.MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: env.MAP_ATTRIBUTION ||
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: Number(env.MAP_MAX_ZOOM) || 19,
      // Vector style for players, shown without place names. "off" uses the raster tiles above.
      playerStyleUrl: env.MAP_PLAYER_STYLE_URL === 'off' ? '' : env.MAP_PLAYER_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty',
      style: env.MAP_STYLE === 'plain' ? 'plain' : 'playful',
    },
  };
}
