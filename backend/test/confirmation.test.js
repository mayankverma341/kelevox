import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerFromPhone, createRide, endRide } from '../src/rides.js';
import { isExplicitApproval, onRiderTurn, runTool, spokenPhoneNumber, toolDefinitions, whatsappMode } from '../src/tools.js';

test('SMS approval accepts explicit short replies in supported languages', () => {
  for (const reply of ['Yes.', 'Haan bhejo', 'हाँ भेजो।', 'ಹೌದು', 'हो पाठवा']) {
    assert.equal(isExplicitApproval(reply), true, reply);
  }
});

test('edits, mixed replies and other conversation cannot authorize an SMS', () => {
  for (const reply of ['', 'Yes?', 'Yes, but change five to ten', 'Yes? Maybe later', 'Don’t send', 'हाँ नहीं', 'Please read it again']) {
    assert.equal(isExplicitApproval(reply), false, reply);
  }
});

test('the browser voice toolset preserves drafts but omits native telephony and SOS', () => {
  const names = (platform) => toolDefinitions(platform).map(tool => tool.function.name);
  assert.ok(names('web').includes('prepareSms'));
  assert.ok(names('web').includes('controlNavigation'));
  assert.ok(!names('web').includes('prepareCall'));
  assert.ok(!names('web').includes('sendSos'));
  assert.ok(names('android').includes('sendSos'));
});

test('WhatsApp selection distinguishes draft, direct send, and an ambiguous yes', () => {
  for (const phrase of ['open draft', 'let me check', 'open WhatsApp']) assert.equal(whatsappMode(phrase), 'draft', phrase);
  for (const phrase of ['send directly', 'send it', 'bhej do', 'auto send']) assert.equal(whatsappMode(phrase), 'auto_send', phrase);
  for (const phrase of ['yes', 'yes, but change it', 'no']) assert.equal(whatsappMode(phrase), null, phrase);
});

test('Spoken call numbers are normalized without guessing incomplete or conflicting numbers', () => {
  assert.equal(spokenPhoneNumber('Call 919100000001'), '+919100000001');
  assert.equal(spokenPhoneNumber('Call nine one zero zero zero zero zero zero zero one'), '+919100000001');
  assert.equal(spokenPhoneNumber('कॉल ९१०००००००१'), '+919100000001');
  assert.equal(spokenPhoneNumber('9 100'), null);
  assert.equal(spokenPhoneNumber('9100000001 or 9200000002'), null);
});

test('a final voice approval confirms once even when Agora repeats the prepare or confirm tool', async (t) => {
  const ride = createRide({ channel: 'confirm-test', uid: 1, language: 'en-IN' });
  ride.handsFreeWhatsApp = true;
  ride.session = { say: async () => {} };
  t.after(() => endRide(ride));
  const relays = [];
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    if (!String(url).includes('/rtm/')) return new Response(null, { status: 503 });
    const { id, action, args } = JSON.parse(JSON.parse(request.body).payload);
    if (id) {
      relays.push({ action, args });
      const data = action === 'order' ? { customer_name: 'Maya Sen', order_ref: 'valid-order' }
        : { status: action === 'whatsapp' ? 'whatsapp_send_requested' : 'sent' };
      answerFromPhone(ride, { id, ok: true, data });
    }
    return new Response(null, { status: 204 });
  });
  const message = 'I am at the gate.';
  await runTool(ride, 'prepareSms', { message });
  const earlyConfirm = runTool(ride, 'confirmPendingAction', { answer: 'yes' });
  onRiderTurn(ride, { turnId: 4, text: 'Yes.' });
  assert.equal((await earlyConfirm).body.status, 'sms_sent');
  assert.equal((await runTool(ride, 'prepareSms', { message })).body.status, 'sms_sent');
  onRiderTurn(ride, { turnId: 5, text: 'How far is the drop?' });
  const delayed = await runTool(ride, 'confirmPendingAction', { answer: 'yes' });
  assert.equal(delayed.body.status, 'sms_sent');
  assert.equal(delayed.body.previous_action, true);
  assert.equal(relays.filter(relay => relay.action === 'sms').length, 1);

  onRiderTurn(ride, { turnId: 6, text: 'WhatsApp the customer.' });
  await runTool(ride, 'prepareWhatsApp', { message });
  const confirmsOldDraft = await runTool(ride, 'confirmPendingAction', { answer: 'yes' });
  assert.equal(confirmsOldDraft.body.error, 'rider_did_not_clearly_confirm');
  assert.equal(relays.filter(relay => relay.action === 'whatsapp').length, 0);
  onRiderTurn(ride, { turnId: 7, text: 'Send directly.' });
  assert.equal((await runTool(ride, 'confirmPendingAction', { answer: 'yes' })).body.status, 'whatsapp_send_requested');
  assert.deepEqual(relays.filter(relay => relay.action === 'whatsapp').map(relay => relay.args.mode), ['auto_send']);
});
