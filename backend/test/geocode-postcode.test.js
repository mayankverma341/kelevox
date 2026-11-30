import assert from 'node:assert/strict';
import test from 'node:test';

test('a verified postcode alone only qualifies as an approximate drop', async (context) => {
  process.env.GEOAPIFY_API_KEY = 'test-key';
  const { geocodeAddress } = await import('../src/maps/geoapify.js');
  context.mock.method(globalThis, 'fetch', async (url) => {
    const query = new URL(url).searchParams;
    const results = query.get('postcode') === '560038' ? [{
      lat: 12.9797, lon: 77.6417, result_type: 'postcode',
      rank: { match_type: 'full_match' }, formatted: 'Bengaluru 560038',
    }] : [];
    return Response.json({ results });
  });

  const result = await geocodeAddress('Unknown building, Bengaluru 560038', {
    area: 'Indiranagar', near: { lat: 12.9755, lng: 77.6068 },
  });
  assert.equal(result.status, 'approximate');
  assert.equal(result.lat, 12.9797);
  const unresolved = await geocodeAddress('Unknown building, Bengaluru', {
    near: { lat: 12.9755, lng: 77.6068 },
  });
  assert.deepEqual(unresolved, { status: 'not_found' });
});

test('a matching street inside the postal area is saved as an approximate point', async (context) => {
  process.env.GEOAPIFY_API_KEY = 'test-key';
  const { geocodeAddress } = await import('../src/maps/geoapify.js');
  context.mock.method(globalThis, 'fetch', async (url) => {
    const query = new URL(url).searchParams;
    const results = query.has('postcode')
      ? [{ lat: 12.9797, lon: 77.6417, result_type: 'postcode', rank: { match_type: 'full_match' } }]
      : [
          { lat: 12.9801, lon: 77.642, street: 'Test Main Road', result_type: 'street', formatted: 'Test Main Road, Bengaluru' },
          { lat: 13.12, lon: 77.77, street: 'Test Main Road', result_type: 'street' },
        ];
    return Response.json({ results });
  });
  const result = await geocodeAddress('Unknown House, Test Main Road, Bengaluru 560038', {});
  assert.equal(result.status, 'approximate');
  assert.equal(result.lat, 12.9801);
  assert.equal(result.label, 'Test Main Road, Bengaluru');
});

test('a fully named distant landmark stays in the city in the address', async (context) => {
  process.env.GEOAPIFY_API_KEY = 'test-key';
  const { geocodeAddress } = await import('../src/maps/geoapify.js');
  context.mock.method(globalThis, 'fetch', async () => Response.json({ results: [
    { lat: 28.6411, lon: 77.2953, city: 'Delhi', result_type: 'building', rank: { match_type: 'full_match' },
      formatted: 'Preet Vihar Metro Station, Vikas Marg, Delhi, India' },
  ] }));
  const near = { lat: 26.4499, lng: 80.3319 };
  const exact = await geocodeAddress('Preet Vihar Metro Station, Delhi', { near });
  assert.equal(exact.status, 'found');
  assert.equal(exact.lat, 28.6411);
  assert.equal((await geocodeAddress('Preet Vihar Metro Station', { near })).status, 'not_found');
});
