import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isExplicitApproval, toolDefinitions } from '../src/tools.js';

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
