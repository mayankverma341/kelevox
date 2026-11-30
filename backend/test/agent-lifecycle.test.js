import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { activeAgentCount, startRide, stopRide } from '../src/agora.js';
import { config } from '../src/config.js';

test('provider-stopped agents release their slots and failed stop requests are retried', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-11-30T12:00:00Z') });
  Object.assign(config.agora, { appId: '1'.repeat(32), appCertificate: '2'.repeat(32) });
  config.publicBaseUrl = 'https://test.example';
  config.voiceStack = 'sarvam';
  config.sarvam.apiKey = 'test-only';
  config.limits.maxRideMinutes = 0;
  let started = 0;
  let stopped = 0;
  t.mock.method(globalThis, 'fetch', async (input, request) => {
    const url = new URL(input.url ?? String(input));
    const method = request?.method ?? input.method;
    if (method === 'POST' && url.pathname.endsWith('/join')) {
      return Response.json({ agent_id: 'test-agent-' + ++started, status: 'RUNNING' });
    }
    if (method === 'GET' && url.pathname.endsWith('/agents/test-agent-1')) {
      return Response.json({ agent_id: 'test-agent-1', status: 'STOPPED', stop_ts: Date.now() / 1000 - 30 });
    }
    if (method === 'POST' && /test-agent-2\/(?:leave|stop)$/.test(url.pathname)) {
      if (++stopped === 1) return Response.json({ message: 'Temporary test rejection' }, { status: 403 });
      return Response.json({});
    }
    throw new Error('Unexpected mocked provider request: ' + method + ' ' + url.pathname);
  });

  const idle = await startRide();
  assert.equal(activeAgentCount(), 1);
  t.mock.timers.tick(60_000);
  await setImmediate();
  assert.equal(activeAgentCount(), 0);
  await stopRide(idle.agentId);

  const retry = await startRide();
  await assert.rejects(stopRide(retry.agentId));
  assert.equal(activeAgentCount(), 1);
  t.mock.timers.tick(15_000);
  await setImmediate();
  assert.equal(stopped, 2);
  assert.equal(activeAgentCount(), 0);
});
