import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { config } from './config.js';
import { defaultStateStore } from './stateStore.js';

// What keeps a public backend from spending the Agora / Sarvam / maps accounts without limit:
// the release app's key (a speed bump: it can be pulled out of the APK), rate limits per IP,
// device and ride, a cap on concurrent rides, daily caps on rides and agent minutes, and a kill
// switch. All in memory: a restart resets the day's counters (the providers' own budgets are the
// backstop). The per-ride secret on tool calls stays as it was.

/** Fixed-window request counter per key (IP, device, ride). Returns false once over `max`. */
export function rateLimiter({ max, windowMs }) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now - entry.start >= windowMs) {
      if (hits.size >= 10_000) {
        // Entries are ordered by window creation. Preserve existing clients' usage at capacity.
        for (const [oldKey, oldEntry] of hits) {
          if (now - oldEntry.start < windowMs) break;
          hits.delete(oldKey);
        }
        if (hits.size >= 10_000 && !entry) return false;
      }
      hits.delete(key);
      hits.set(key, { start: now, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
}

/**
 * The caller's address. Behind Cloudflare (the tunnel, and Render's edge) Cloudflare sets
 * cf-connecting-ip itself; other proxies append the client to x-forwarded-for.
 */
export function clientIp(req) {
  // Railway's public HTTP edge replaces this header. Only trust it within that deployment.
  const edgeIp = process.env.RAILWAY_ENVIRONMENT_ID ? req.get('x-real-ip') : undefined;
  return (edgeIp && isIP(edgeIp) ? edgeIp : req.ip) || req.socket.remoteAddress || 'unknown';
}

export const publicMode = () => Boolean(config.appKey);

export function hasAppKey(req) {
  const given = Buffer.from(String(req.get('x-kelevox-key') ?? req.get('x-pillion-key') ?? ''));
  const expected = Buffer.from(config.appKey);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ---- Starting rides

const startsPerIp = rateLimiter({ max: config.limits.startsPer10Min, windowMs: 10 * 60_000 });
const startsPerDevice = rateLimiter({ max: config.limits.startsPer10Min, windowMs: 10 * 60_000 });

// India time: the day's caps reset at midnight IST.
const IST_OFFSET = 5.5 * 3600_000;
const DAY_MS = 24 * 3600_000;
const usageDayStart = (now = Date.now()) => Math.floor((now + IST_OFFSET) / DAY_MS) * DAY_MS - IST_OFFSET;
let usage = defaultStateStore.loadUsage(usageDayStart());
const liveAgents = new Map(); // agent id → start time, for minutes not yet counted

function currentUsage() {
  const day = usageDayStart();
  if (usage.day !== day) usage = defaultStateStore.loadUsage(day);
  return usage;
}

/** Agent minutes today: finished agents plus the running ones so far. */
function agentMinutesToday() {
  const day = currentUsage();
  const now = Date.now();
  const running = [...liveAgents.values()].reduce((sum, since) => sum + Math.max(0, now - Math.max(day.day, since)), 0);
  return (day.agentMs + running) / 60_000;
}

/**
 * Can this request start a ride? Returns null, or { status, error } for the app to explain:
 * rides_paused (kill switch), server_busy, slow_down (rate limit), demo_limit_reached (daily caps).
 */
export function refuseRideStart(req, activeRides) {
  const { limits } = config;
  if (!limits.ridesEnabled) return { status: 503, error: 'rides_paused' };
  if (limits.maxConcurrentRides && activeRides >= limits.maxConcurrentRides) return { status: 503, error: 'server_busy' };
  const device = String(req.get('x-kelevox-device') ?? req.get('x-pillion-device') ?? '').slice(0, 64);
  if (!startsPerIp(clientIp(req)) || (device && !startsPerDevice(device))) return { status: 429, error: 'slow_down' };
  const day = currentUsage();
  if (limits.maxRidesPerDay && day.rides >= limits.maxRidesPerDay) return { status: 429, error: 'demo_limit_reached' };
  if (limits.maxAgentMinutesPerDay && agentMinutesToday() >= limits.maxAgentMinutesPerDay) {
    return { status: 429, error: 'demo_limit_reached' };
  }
  return null;
}

let startingRides = 0;

export function reserveRideStart(req, activeRides) {
  const refusal = refuseRideStart(req, activeRides + startingRides);
  if (refusal) return { refusal };
  const day = currentUsage();
  day.rides++;
  defaultStateStore.saveUsage(day);
  startingRides++;
  let settled = false;
  return { finish(success) {
    if (settled) return;
    settled = true;
    startingRides--;
    if (!success) {
      day.rides--;
      defaultStateStore.saveUsage(day);
    }
  } };
}

/** Every agent counts towards the day's minutes from its start until it is stopped. */
export function agentStarted(agentId) {
  liveAgents.set(agentId, Date.now());
}

export function agentStopped(agentId, stoppedAt = Date.now()) {
  const since = liveAgents.get(agentId);
  if (since === undefined) return;
  liveAgents.delete(agentId);
  const day = currentUsage();
  day.agentMs += Math.max(0, Math.min(stoppedAt, Date.now()) - Math.max(since, day.day));
  defaultStateStore.saveUsage(day);
}

export const usageToday = () => ({
  rides: currentUsage().rides,
  agentMinutes: Math.round(agentMinutesToday()),
});

// ---- Per-ride request limits (the app's own calls and Agora's tool calls)

const ridePosts = rateLimiter({ max: 120, windowMs: 60_000 });
const rideTranslations = rateLimiter({ max: 30, windowMs: 60_000 }); // each one is a Sarvam call
const geocodes = rateLimiter({ max: 20, windowMs: 10 * 60_000 }); // three maps lookups each

export const rideCallAllowed = (ride) => ridePosts(ride.token);
export const translateAllowed = (ride) => rideTranslations(ride.token);
export const geocodeAllowed = (req) => geocodes(clientIp(req));
