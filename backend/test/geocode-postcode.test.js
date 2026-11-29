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
