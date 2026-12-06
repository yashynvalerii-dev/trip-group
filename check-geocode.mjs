import assert from 'node:assert/strict';
const { shortAddress, photonAddress } = await import('./public/js/geocode.js');
assert.equal(shortAddress({ road: 'Hauptstraße', house_number: '5', postcode: '15848', village: 'Lindenberg', state: 'Brandenburg', country: 'Deutschland' }),
  'Hauptstraße 5, 15848 Lindenberg, Deutschland');
assert.equal(shortAddress({ state: 'Brandenburg', country: 'Deutschland' }), '');          // nothing below the state: no address
assert.equal(shortAddress({ track: 'Waldweg', state: 'Brandenburg', country: 'Deutschland' }), 'Waldweg, Brandenburg, Deutschland');
assert.equal(shortAddress(null), '');
assert.equal(photonAddress({ name: 'Bahnhof', city: 'Beeskow', postcode: '15848', country: 'Germany' }), 'Bahnhof, 15848 Beeskow, Germany');
console.log('check-geocode OK');
