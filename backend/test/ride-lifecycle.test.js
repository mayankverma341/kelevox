import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { config } from '../src/config.js';
import { guardianRideForToken, linkFor, registerLink, riderIsOk, statusOf, updateLocation } from '../src/guardian.js';
import { agentStarted, agentStopped, clientIp, rateLimiter, reserveRideStart, rideCallAllowed, usageToday } from '../src/limits.js';
import { guidanceRoute, placesNear, reverseLocation } from '../src/maps/index.js';
import { acceptCallEvent } from '../src/rides.js';
import { createStateStore } from '../src/stateStore.js';

test('ride slots and daily usage are reserved before provider start completes', () => {
  config.limits.maxConcurrentRides = 1;
  config.limits.maxRidesPerDay = 1;
  config.limits.ridesEnabled = true;
  const request = (ip) => ({ ip, get: () => undefined });
  const first = reserveRideStart(request('192.0.2.1'), 0);
  assert.ok(first.finish);
  assert.equal(reserveRideStart(request('192.0.2.2'), 0).refusal.error, 'server_busy');
  first.finish(false);
  const retry = reserveRideStart(request('192.0.2.3'), 0);
  assert.ok(retry.finish);
  retry.finish(true);
  assert.equal(reserveRideStart(request('192.0.2.4'), 0).refusal.error, 'demo_limit_reached');
});

test('the rate limiter keeps existing counters when its key capacity is reached', () => {
  const allow = rateLimiter({ max: 1, windowMs: 60_000 });
  assert.equal(allow('existing'), true);
  for (let i = 0; i < 10_000; i++) allow('key-' + i);
  assert.equal(allow('new'), false);
  assert.equal(allow('existing'), false);
  assert.equal(clientIp({ ip: '192.0.2.5', get: () => undefined }), '192.0.2.5');
});

test('cancelled Guardian registration stays closed and new SOS updates only its own link', () => {
  const ride = { token: 'test-ride', channel: 'test-channel', uid: 100000 };
  const first = 'a'.repeat(22);
  const second = 'b'.repeat(22);
  const third = 'c'.repeat(22);
  riderIsOk(ride, first);
  assert.equal(registerLink(ride, { token: first }), 'bad_token');
  assert.equal(registerLink(ride, { token: second }), null);
  assert.equal(registerLink(ride, { token: third }), null);
  updateLocation(ride, { lat: 28.61, lng: 77.20, ageMs: 0 }, third);
  assert.equal(linkFor(second).location, null);
  assert.equal(linkFor(third).location.lat, 28.61);
  riderIsOk(ride, second);
  assert.ok(linkFor(second).riderOkAt);
  assert.equal(linkFor(third).riderOkAt, null);
});

test('an end event received first blocks delayed ringing and duplicate end events', () => {
  const ride = {};
  assert.equal(acceptCallEvent(ride, 1, 'ended'), true);
  assert.equal(acceptCallEvent(ride, 1, 'ringing'), false);
  assert.equal(acceptCallEvent(ride, 1, 'ended'), false);
  assert.equal(acceptCallEvent(ride, 2, 'ringing'), true);
  assert.equal(acceptCallEvent(ride, 2, 'ended'), true);
  assert.equal(acceptCallEvent(ride, 1, 'ended'), false);
});

test('only time after IST midnight counts toward the new day', (t) => {
  const midnight = Date.parse('2026-11-30T18:30:00Z');
  t.mock.method(Date, 'now', () => midnight - 60_000);
  agentStarted('overnight');
  Date.now.mock.mockImplementation(() => midnight + 120_000);
  assert.equal(usageToday().agentMinutes, 2);
  agentStopped('overnight', midnight + 60_000);
  assert.equal(usageToday().agentMinutes, 1);
});

test('Google mode supplies web instructions, reverse geocoding and human-readable place queries', async (t) => {
  const previous = { ...config.maps };
  config.maps.provider = 'google';
  config.maps.googleApiKey = 'test-only';
  t.after(() => Object.assign(config.maps, previous));
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    const endpoint = String(url);
    if (endpoint.startsWith('https://routes.googleapis.com/')) {
      assert.match(request.headers['X-Goog-FieldMask'], /navigationInstruction/);
      return Response.json({ routes: [{ duration: '30s', distanceMeters: 100, legs: [{ steps: [{
        startLocation: { latLng: { latitude: 28.61, longitude: 77.21 } },
        navigationInstruction: { instructions: 'Turn right' },
        distanceMeters: 100,
      }] }] }] });
    }
    if (endpoint.startsWith('https://places.googleapis.com/')) {
      assert.equal(JSON.parse(request.body).textQuery, 'bike puncture repair');
      return Response.json({ places: [] });
    }
    return Response.json({ status: 'OK', results: [{
      formatted_address: 'Test address, Delhi',
      address_components: [{ types: ['locality'], long_name: 'Delhi' }],
    }] });
  });
  const from = { lat: 28.61, lng: 77.21 };
  assert.equal((await guidanceRoute(from, { lat: 28.62, lng: 77.21 })).steps[0].text, 'Turn right');
  assert.equal(await reverseLocation(from), 'Delhi');
  assert.equal(await reverseLocation({ ...from, accuracy_m: 8 }), 'Test address, Delhi');
  assert.deepEqual(await placesNear(from, { category: 'bike_repair' }), []);
});

test('File-backed state store persists active Guardian links and daily usage counters across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kelevox-state-'));
  const dbPath = join(dir, 'state.db');
  try {
    const first = createStateStore(dbPath);
    const now = 1_800_000_000_000;
    first.saveGuardianLink({
      token: 'x'.repeat(24),
      rideToken: 'ride-1',
      channel: 'chan-1',
      riderUid: 100123,
      name: 'Rahul',
      expiresAt: now + 7_200_000,
      location: { lat: 28.61, lng: 77.21, accuracyM: 10, at: now },
      lastPostAt: now,
      riderOkAt: null,
    });
    first.saveGuardianLink({
      token: 'y'.repeat(24),
      rideToken: 'ride-1',
      channel: 'chan-1',
      riderUid: 100123,
      name: 'Expired',
      expiresAt: now - 1000,
      location: null,
      lastPostAt: now - 2000,
      riderOkAt: null,
    });
    first.saveUsage({ day: 1_799_990_000_000, rides: 7, agentMs: 120_000 });
    first.close();

    const reloaded = createStateStore(dbPath);
    const links = reloaded.loadGuardianLinks(now);
    assert.equal(links.length, 1);
    assert.equal(links[0].name, 'Rahul');
    assert.equal(links[0].location.lat, 28.61);
    assert.deepEqual(reloaded.loadUsage(1_799_990_000_000), { day: 1_799_990_000_000, rides: 7, agentMs: 120_000 });
    reloaded.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guardianRideForToken authenticates persisted Guardian links without an active in-memory ride', () => {
  const token = 'g'.repeat(24);
  const ride = { token: 'persisted-ride-token', channel: 'kelevox-g', uid: 100456 };
  assert.equal(registerLink(ride, { token, name: 'Asha' }), null);

  // Simulates server restart recovery: look up ride stub solely from guardian links without rides.js.
  const stub = guardianRideForToken(ride.token);
  assert.ok(stub);
  assert.equal(stub.guardianOnly, true);
  assert.equal(rideCallAllowed(stub), true);

  updateLocation(stub, { lat: 28.62, lng: 77.22, accuracyM: 12, ageMs: 0 }, token);
  const status = statusOf(linkFor(token), Boolean(stub));
  assert.equal(status.rideEnded, false);
  assert.equal(status.online, true);
  assert.equal(status.location.lat, 28.62);

  riderIsOk(stub, token);
  assert.equal(statusOf(linkFor(token), Boolean(stub)).riderOk, true);
});
