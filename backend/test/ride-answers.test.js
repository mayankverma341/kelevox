import assert from 'node:assert/strict';
import test from 'node:test';
import { answerFromPhone, createRide, endRide } from '../src/rides.js';
import { replyLanguage, runTool } from '../src/tools.js';
import { callEndedThink, callRingingThink, callVoiceLanguage } from '../src/prompt.js';

test('a missing or stale location keeps the active delivery without inventing an ETA', async (t) => {
  const ride = createRide({ channel: 'test', uid: 1, platform: 'web' });
  t.after(() => endRide(ride));
  let stale = false;
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const { id, action } = JSON.parse(JSON.parse(request.body).payload);
    if (action === 'order') {
      answerFromPhone(ride, { id, ok: true, data: { drop_address: 'Test drop', sample_route: { distanceMeters: 4000, durationSeconds: 720 } } });
    } else if (stale) {
      answerFromPhone(ride, { id, ok: true, data: { lat: 26.4499, lng: 80.3319, age_s: 120 } });
    } else if (action === 'location') {
      answerFromPhone(ride, { id, ok: false, error: 'location_unavailable' });
    }
    return new Response(null, { status: 204 });
  });
  for (stale of [false, true]) {
    const result = await runTool(ride, 'getNextDropEta', {});
    assert.equal(result.body.error, 'location_unavailable');
    assert.equal(result.body.active_order, true);
    assert.equal(result.body.drop_address, 'Test drop');
    assert.equal(result.body.minutes, undefined);
  }
});

test('both ETA tools route from Kanpur to the selected Delhi drop, even with an old sample payload', async (t) => {
  const origin = { lat: 26.4499, lng: 80.3319, accuracy_m: 20 };
  const drop = { lat: 28.6411, lng: 77.2953 };
  const rides = ['web', 'android'].map(platform => createRide({ channel: platform, uid: 7, platform }));
  t.after(() => rides.forEach(endRide));
  let ride;
  let routed = 0;
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    const params = new URL(url).searchParams;
    if (params.has('waypoints')) {
      routed++;
      assert.equal(params.get('waypoints'), `${origin.lat},${origin.lng}|${drop.lat},${drop.lng}`);
      return Response.json({ results: [{ distance: 522810, time: 26718 }] });
    }
    const args = JSON.parse(request.body);
    if (args.origin) {
      routed++;
      assert.deepEqual(args.origin.location.latLng, { latitude: origin.lat, longitude: origin.lng });
      assert.deepEqual(args.destination.location.latLng, { latitude: drop.lat, longitude: drop.lng });
      return Response.json({ routes: [{ distanceMeters: 522810, duration: '26718s' }] });
    }
    const { id, action } = JSON.parse(args.payload);
    assert.ok(action === 'order' || action === 'location');
    answerFromPhone(ride, { id, ok: true, data: action === 'location' ? origin : {
      drop_address: 'Preet Vihar Metro Station, Delhi', drop_lat: drop.lat, drop_lng: drop.lng,
      sample_order: true, sample_route: { distanceMeters: 4000, durationSeconds: 720 },
    } });
    return new Response(null, { status: 204 });
  });
  for (ride of rides) {
    assert.equal((await runTool(ride, 'getNextDropEta', {})).body.minutes, 445);
    assert.equal((await runTool(ride, 'controlNavigation', { action: 'eta' })).body.minutes, 445);
  }
  assert.equal(routed, 4);
});

test('the clock tool uses Indian time and retains Gujarati when giving a language notice', async () => {
  const ride = createRide({ channel: 'clock-test', uid: 2 });
  try {
    const response = await runTool(ride, 'getCurrentTime', {});
    assert.equal(response.body.timezone, 'India Standard Time');
    assert.match(response.body.time, /\d{1,2}:\d{2}/);
    const month = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', month: 'long' }).format();
    assert.equal(response.body.month, month);
    assert.match(response.body.date, new RegExp(month));
    assert.match(replyLanguage({ text: 'કેમ છો?', at: Date.now() }, 'hinglish'), /^Gujarati/);
    assert.match(replyLanguage({ text: 'अभी टाइम क्या हुआ है?', at: Date.now() }, 'hinglish'), /^conversational Hinglish/);
    assert.match(replyLanguage({ text: 'अभी टाइम क्या हुआ है?', at: Date.now() }, 'hi-IN'), /^Hindi/);
    assert.equal(replyLanguage({ text: 'किती वाजले?', at: Date.now() }, 'mr-IN'), 'Marathi');
  } finally {
    endRide(ride);
  }
});

test('the current-delivery tool returns the name without other order details', async (t) => {
  const ride = createRide({ channel: 'customer-test', uid: 3, language: 'en-IN' });
  t.after(() => endRide(ride));
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const { id } = JSON.parse(JSON.parse(request.body).payload);
    answerFromPhone(ride, { id, ok: true, data: { customer_name: 'Maya Sen', drop_address: 'Test drop' } });
    return new Response(null, { status: 204 });
  });
  assert.deepEqual((await runTool(ride, 'getActiveDelivery', {})).body, { customer_name: 'Maya Sen' });
});

test('an inactive route shows a labeled navigation message', async (t) => {
  const ride = createRide({ channel: 'nav-test', uid: 4 });
  t.after(() => endRide(ride));
  const lines = [];
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const payload = JSON.parse(JSON.parse(request.body).payload);
    if (payload.id) answerFromPhone(ride, { id: payload.id, ok: false, error: 'no_active_navigation' });
    if (payload.text) lines.push(payload.text);
    return new Response(null, { status: 204 });
  });
  const result = await runTool(ride, 'controlNavigation', { action: 'repeat' });
  assert.equal(result.body.error, 'no_active_navigation');
  assert.deepEqual(lines, ['✗ Navigation · Start directions first']);
});

test('incoming prompts fall back to the selected language until the rider speaks', () => {
  const caller = { caller: 'unknown', orderActive: false };
  assert.match(callRingingThink(caller, callVoiceLanguage('en-IN', null)), /Ask the rider in English/);
  assert.match(callRingingThink(caller, callVoiceLanguage('kn-IN', null)), /Ask the rider in Kannada/);
  assert.match(callEndedThink(callVoiceLanguage('mr-IN', null)), /in Marathi/);
  assert.match(callEndedThink(callVoiceLanguage('hi-IN', 'English only')), /in English/);
});
