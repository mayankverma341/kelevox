import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';

/**
 * Lightweight atomic JSON persistence for Live Guardian links and daily usage caps so
 * single-instance server restarts on Node 20/22/24 do not drop active SOS links or reset daily limits.
 */
function resolveStorePath(explicitPath) {
  if (!explicitPath && process.env.NODE_TEST_CONTEXT) return null;
  return explicitPath
    || process.env.KELEVOX_STATE_DB
    || resolve(process.env.KELEVOX_STATE_DIR || tmpdir(), 'kelevox-state.json');
}

function readState(filePath) {
  if (!filePath) return { guardianLinks: {}, dailyUsage: {} };
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return {
      guardianLinks: parsed?.guardianLinks && typeof parsed.guardianLinks === 'object' ? parsed.guardianLinks : {},
      dailyUsage: parsed?.dailyUsage && typeof parsed.dailyUsage === 'object' ? parsed.dailyUsage : {},
    };
  } catch {
    return { guardianLinks: {}, dailyUsage: {} };
  }
}

function writeState(filePath, state) {
  if (!filePath) return;
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(tmpPath, JSON.stringify(state), 'utf8');
    renameSync(tmpPath, filePath);
  } catch (error) {
    try { rmSync(tmpPath, { force: true }); } catch {}
    console.warn(`[state] persistence write failed (${error.message}); keeping in-memory copy`);
  }
}

export function createStateStore(explicitPath) {
  const filePath = resolveStorePath(explicitPath);
  let state = readState(filePath);

  if (filePath) {
    try {
      mkdirSync(dirname(filePath), { recursive: true });
    } catch (error) {
      console.warn(`[state] persistence unavailable (${error.message}); using memory only`);
    }
  }

  return {
    loadGuardianLinks(now = Date.now()) {
      if (!filePath) return [];
      state = readState(filePath);
      const active = {};
      const list = [];
      let expired = false;
      for (const [token, row] of Object.entries(state.guardianLinks)) {
        if (!row || row.expiresAt <= now) {
          expired = true;
          continue;
        }
        active[token] = row;
        list.push({
          token: row.token,
          rideToken: row.rideToken,
          channel: row.channel,
          riderUid: row.riderUid,
          name: row.name,
          expiresAt: row.expiresAt,
          location: row.location ?? null,
          lastPostAt: row.lastPostAt,
          riderOkAt: row.riderOkAt ?? null,
          joins: [],
        });
      }
      if (expired) {
        state.guardianLinks = active;
        writeState(filePath, state);
      }
      return list;
    },

    saveGuardianLink(link) {
      if (!filePath) return;
      state.guardianLinks[link.token] = {
        token: link.token,
        rideToken: link.rideToken,
        channel: link.channel,
        riderUid: link.riderUid,
        name: link.name,
        expiresAt: link.expiresAt,
        location: link.location ?? null,
        lastPostAt: link.lastPostAt,
        riderOkAt: link.riderOkAt ?? null,
      };
      writeState(filePath, state);
    },

    deleteGuardianLink(token) {
      if (!filePath || !(token in state.guardianLinks)) return;
      delete state.guardianLinks[token];
      writeState(filePath, state);
    },

    loadUsage(day) {
      if (!filePath) return { day, rides: 0, agentMs: 0 };
      state = readState(filePath);
      const row = state.dailyUsage[String(day)];
      return row ? { day: row.day, rides: row.rides, agentMs: row.agentMs } : { day, rides: 0, agentMs: 0 };
    },

    saveUsage(usage) {
      if (!filePath) return;
      state.dailyUsage[String(usage.day)] = {
        day: usage.day,
        rides: usage.rides,
        agentMs: usage.agentMs,
      };
      writeState(filePath, state);
    },

    close() {},
  };
}

export const defaultStateStore = createStateStore();
