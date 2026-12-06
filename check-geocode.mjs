import assert from 'node:assert/strict';
const { shortAddress, photonAddress } = await import('./public/js/geocode.js');
assert.equal(shortAddress({ road: 'Hauptstraße', house_number: '5', postcode: '15848', village: 'Lindenberg', state: 'Brandenburg', country: 'Deutschland' }),
  'Hauptstraße 5, 15848 Lindenberg, Deutschland');
assert.equal(shortAddress({ state: 'Brandenburg', country: 'Deutschland' }), '');          // nothing below the state: no address
assert.equal(shortAddress({ track: 'Waldweg', state: 'Brandenburg', country: 'Deutschland' }), 'Waldweg, Brandenburg, Deutschland');
assert.equal(shortAddress(null), '');
assert.equal(photonAddress({ name: 'Bahnhof', city: 'Beeskow', postcode: '15848', country: 'Germany' }), 'Bahnhof, 15848 Beeskow, Germany');
console.log('check-geocode OK');
{
  const { parts, lineOf } = await import('./public/js/geocode.js');
  const p = parts({ road: 'Hauptstraße', house_number: '5', postcode: '15848', village: 'Lindenberg', state: 'Brandenburg', country: 'Deutschland', country_code: 'de', amenity: 'Bahnhof' });
  assert.equal(lineOf(p), 'Hauptstraße 5, 15848 Lindenberg');
  assert.equal(lineOf(parts({ track: 'Waldweg', postcode: '15848', village: 'Lindenberg', country_code: 'de' })), 'Waldweg, 15848 Lindenberg');
  assert.equal(lineOf(parts({ postcode: '15848', village: 'Lindenberg' })), '15848 Lindenberg');
  assert.equal(parts({ state: 'Brandenburg', country: 'Deutschland' }), null);
  assert.equal(lineOf(p, { format: () => ['Hauptstraße 5', '15848 Lindenberg'] }), 'Hauptstraße 5, 15848 Lindenberg');
  assert.equal(lineOf(p, { format: () => { throw new Error('x'); } }), 'Hauptstraße 5, 15848 Lindenberg');
  console.log('check-geocode line OK');
}
