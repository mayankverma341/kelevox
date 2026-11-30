import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOrderText } from '../src/scan.ts';

test('a labeled drop keeps tower, neighborhood, and city on separate lines', () => {
  const order = parseOrderText([
    'Customer: Mira Sen', 'Drop Address: Flat 12', 'Tower B', 'Indiranagar',
    'Bengaluru 560038', 'Order Summary',
  ].join('\n'));
  assert.equal(order.address, 'Flat 12, Tower B, Indiranagar, Bengaluru 560038');
});

test('an unlabelled drop in the customer section keeps adjacent lines and stops at pickup', () => {
  const order = parseOrderText([
    'Rider Details', 'Name: Dev Kumar', 'Phone: +91 98100 00000',
    'Recipient Information', 'Name: Mira Sen', 'Mobile: +91 98200 00000',
    'Tower B', 'Indiranagar', 'Bengaluru', 'Pickup Address', 'Shop 2, Main Road',
  ].join('\n'));
  assert.deepEqual([order.name, order.phone, order.address], ['Mira Sen', '+919820000000', 'Tower B, Indiranagar, Bengaluru']);
});

test('separate customer details and controls are not appended to the address', () => {
  const order = parseOrderText([
    'Deliver to: Mira Sen', 'Delivery Address', 'Flat 12', 'Tower B',
    'Phone: 98200 00000', 'Customer note: use the other entrance', 'Call',
  ].join('\n'));
  assert.equal(order.address, 'Flat 12, Tower B');
});
