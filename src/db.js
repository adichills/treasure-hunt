import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Player tokens are stored hashed, so a copied database does not hand out sessions.
const digest = (token) => createHash('sha256').update(token).digest('hex');

export function openStore(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS hunts (
      id TEXT PRIMARY KEY, doc TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS players (
      token_hash TEXT PRIMARY KEY, hunt_id TEXT NOT NULL REFERENCES hunts(id) ON DELETE CASCADE,
      state TEXT NOT NULL, updated_at TEXT NOT NULL);
  `);
  const now = () => new Date().toISOString();
  const toHunt = (row) => row && { id: row.id, status: row.status, updatedAt: row.updated_at, hunt: JSON.parse(row.doc) };

  return {
    listHunts: () => db.prepare('SELECT * FROM hunts ORDER BY updated_at DESC').all().map(toHunt),
    getHunt: (id) => toHunt(db.prepare('SELECT * FROM hunts WHERE id = ?').get(id)),
    createHunt(hunt) {
      const id = randomUUID();
      db.prepare('INSERT INTO hunts (id, doc, updated_at) VALUES (?, ?, ?)').run(id, JSON.stringify(hunt), now());
      return id;
    },
    updateHunt(id, hunt) {
      db.prepare('UPDATE hunts SET doc = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(hunt), now(), id);
    },
    setStatus(id, status) {
      db.prepare('UPDATE hunts SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), id);
    },
    deleteHunt: (id) => db.prepare('DELETE FROM hunts WHERE id = ?').run(id),
    createPlayer(huntId, state) {
      const token = randomBytes(24).toString('base64url');
      db.prepare('INSERT INTO players VALUES (?, ?, ?, ?)').run(digest(token), huntId, JSON.stringify(state), now());
      return token;
    },
    getPlayer(token) {
      const row = db.prepare('SELECT * FROM players WHERE token_hash = ?').get(digest(token));
      return row && { huntId: row.hunt_id, state: JSON.parse(row.state) };
    },
    savePlayer(token, state) {
      db.prepare('UPDATE players SET state = ?, updated_at = ? WHERE token_hash = ?')
        .run(JSON.stringify(state), now(), digest(token));
    },
    close: () => db.close(),
  };
}
