import assert from 'node:assert/strict';
import test from 'node:test';
import { earningSummary, parsePayout } from '../src/data.ts';

test('completed samples appear in earnings history, and missing payouts still count as deliveries', () => {
  const now = new Date('2026-11-30T00:10:00+05:30');
  const trips = [
    { endedAt: +now - 20 * 60_000, payout: 58 },
    { endedAt: +now - 500, payout: 48, sample: true },
    { endedAt: +now - 100, payout: null },
  ];
  const displayed = earningSummary(trips, now, true);
  assert.deepEqual(displayed.today, { trips: 2, earned_rupees: 48, sample: true });
  assert.deepEqual(displayed.week.at(-2), { start: +new Date('2026-11-29T00:00:00+05:30'), day: 'Sun', trips: 1, earned_rupees: 58, sample: false });
  assert.equal(earningSummary(trips, now).today.earned_rupees, 0);
  assert.equal(parsePayout(''), null);
  assert.equal(parsePayout('0'), 0);
  assert.equal(parsePayout('76'), 76);
  assert.equal(parsePayout('-1'), undefined);
});
