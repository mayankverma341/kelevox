import assert from 'node:assert/strict';
import test from 'node:test';
import { answerFromPhone, createRide, endRide } from '../src/rides.js';
import { replyLanguage, runTool } from '../src/tools.js';
import { callEndedThink, callRingingThink, callVoiceLanguage } from '../src/prompt.js';

test('a missing location never erases the active delivery from the ETA result', async (t) => {
  const ride = createRide({ channel: 'test', uid: 1 });
  t.after(() => endRide(ride));
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const { id, action } = JSON.parse(JSON.parse(request.body).payload);
    if (action === 'order') {
      answerFromPhone(ride, { id, ok: true, data: { drop_address: 'Test drop' } });
    } else if (action === 'location') {
      answerFromPhone(ride, { id, ok: false, error: 'location_unavailable' });
    }
    return new Response(null, { status: 204 });
  });
  const result = await runTool(ride, 'getNextDropEta', {});
  assert.equal(result.body.error, 'location_unavailable');
  assert.equal(result.body.active_order, true);
  assert.equal(result.body.drop_address, 'Test drop');
  assert.equal(result.body.minutes, undefined);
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
    assert.equal(replyLanguage({ text: 'किती वाजले?', at: Date.now() }, 'mr-IN'), 'Marathi');
  } finally {
    endRide(ride);
  }
});

test('the current-delivery tool returns the name without other order details', async (t) => {
  const ride = createRide({ channel: 'customer-test', uid: 3 });
  t.after(() => endRide(ride));
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const { id } = JSON.parse(JSON.parse(request.body).payload);
    answerFromPhone(ride, { id, ok: true, data: { customer_name: 'Maya Sen', drop_address: 'Test drop' } });
    return new Response(null, { status: 204 });
  });
  assert.deepEqual((await runTool(ride, 'getActiveDelivery', {})).body, { customer_name: 'Maya Sen' });
});

test('incoming prompts fall back to the selected language until the rider speaks', () => {
  const caller = { caller: 'unknown', orderActive: false };
  assert.match(callRingingThink(caller, callVoiceLanguage('en-IN', null)), /Ask the rider in English/);
  assert.match(callRingingThink(caller, callVoiceLanguage('kn-IN', null)), /Ask the rider in Kannada/);
  assert.match(callEndedThink(callVoiceLanguage('mr-IN', null)), /in Marathi/);
  assert.match(callEndedThink(callVoiceLanguage('hi-IN', 'English only')), /in English/);
});
