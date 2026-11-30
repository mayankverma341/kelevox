import assert from 'node:assert/strict';
import test from 'node:test';
import { earningSummary, formatDuration, formatMeters, parsePayout, tripDisplay } from '../src/data.ts';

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

test('tripDisplay shows customer, area, address, and resolves legacy sample trips', () => {
  assert.deepEqual(
    tripDisplay({ endedAt: 1, customerName: 'Rahul Verma', area: 'Laxmi Nagar', address: 'Laxmi Nagar Metro Station, Delhi', drop: 'Laxmi Nagar', payout: 48 }),
    { title: 'Rahul Verma · Laxmi Nagar', address: 'Laxmi Nagar Metro Station, Delhi' },
  );
  assert.deepEqual(
    tripDisplay({ endedAt: 1, customerName: 'Priya Sharma', address: 'B-14 Sector 15, Noida', payout: 80 }),
    { title: 'Priya Sharma · B-14 Sector 15, Noida', address: undefined },
  );
  assert.deepEqual(
    tripDisplay({ endedAt: 1, payout: 54, sample: true }),
    { title: 'Aman Singh · Preet Vihar', address: 'Preet Vihar Metro Station, Delhi' },
  );
  assert.deepEqual(
    tripDisplay({ endedAt: 1, payout: 90 }),
    { title: 'Completed delivery', address: undefined },
  );
});

test('formatDuration and formatMeters format compact route distances and durations', () => {
  assert.equal(formatDuration(18), '18 min');
  assert.equal(formatDuration(120), '2 hr');
  assert.equal(formatDuration(452), '7 hr 32 min');
  assert.equal(formatMeters(354), '350 m');
  assert.equal(formatMeters(996), '1.0 km');
  assert.equal(formatMeters(498000), '498.0 km');
});
