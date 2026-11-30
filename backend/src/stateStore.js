import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Lightweight SQLite persistence (built-in node:sqlite) for Live Guardian links and daily usage
 * caps so single-instance server restarts do not drop active SOS links or reset daily limits.
 */
function openStore(explicitPath) {
  if (!explicitPath && process.env.NODE_TEST_CONTEXT) return null;
  const dbPath = explicitPath || process.env.KELEVOX_STATE_DB
    || resolve(process.env.KELEVOX_STATE_DIR || tmpdir(), 'kelevox-state.db');
  try {
    mkdirSync(dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE IF NOT EXISTS guardian_links (
        token TEXT PRIMARY KEY,
        ride_token TEXT NOT NULL,
        channel TEXT NOT NULL,
        rider_uid INTEGER NOT NULL,
        name TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        location_json TEXT,
        last_post_at INTEGER NOT NULL,
        rider_ok_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS daily_usage (
        day INTEGER PRIMARY KEY,
        rides INTEGER NOT NULL,
        agent_ms INTEGER NOT NULL
      );
    `);
    return db;
  } catch (error) {
    console.warn(`[state] SQLite persistence unavailable (${error.message}); using memory only`);
    return null;
  }
}

export function createStateStore(explicitPath) {
  const db = openStore(explicitPath);

  return {
    loadGuardianLinks(now = Date.now()) {
      if (!db) return [];
      try {
        db.prepare('DELETE FROM guardian_links WHERE expires_at <= ?').run(now);
        return db.prepare('SELECT * FROM guardian_links').all().map((row) => ({
          token: row.token,
          rideToken: row.ride_token,
          channel: row.channel,
          riderUid: row.rider_uid,
          name: row.name,
          expiresAt: row.expires_at,
          location: row.location_json ? JSON.parse(row.location_json) : null,
          lastPostAt: row.last_post_at,
          riderOkAt: row.rider_ok_at ?? null,
          joins: [],
        }));
      } catch {
        return [];
      }
    },

    saveGuardianLink(link) {
      if (!db) return;
      try {
        db.prepare(`
          INSERT INTO guardian_links (
            token, ride_token, channel, rider_uid, name, expires_at, location_json, last_post_at, rider_ok_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(token) DO UPDATE SET
            expires_at = excluded.expires_at,
            location_json = excluded.location_json,
            last_post_at = excluded.last_post_at,
            rider_ok_at = excluded.rider_ok_at
        `).run(
          link.token,
          link.rideToken,
          link.channel,
          link.riderUid,
          link.name,
          link.expiresAt,
          link.location ? JSON.stringify(link.location) : null,
          link.lastPostAt,
          link.riderOkAt ?? null,
        );
      } catch {}
    },

    deleteGuardianLink(token) {
      if (!db) return;
      try { db.prepare('DELETE FROM guardian_links WHERE token = ?').run(token); } catch {}
    },

    loadUsage(day) {
      if (!db) return { day, rides: 0, agentMs: 0 };
      try {
        const row = db.prepare('SELECT day, rides, agent_ms FROM daily_usage WHERE day = ?').get(day);
        return row ? { day: row.day, rides: row.rides, agentMs: row.agent_ms } : { day, rides: 0, agentMs: 0 };
      } catch {
        return { day, rides: 0, agentMs: 0 };
      }
    },

    saveUsage(usage) {
      if (!db) return;
      try {
        db.prepare(`
          INSERT INTO daily_usage (day, rides, agent_ms) VALUES (?, ?, ?)
          ON CONFLICT(day) DO UPDATE SET rides = excluded.rides, agent_ms = excluded.agent_ms
        `).run(usage.day, usage.rides, usage.agentMs);
      } catch {}
    },

    close() {
      db?.close();
    },
  };
}

export const defaultStateStore = createStateStore();
