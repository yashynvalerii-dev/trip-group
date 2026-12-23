// Link to an object: building and reading the ?o= part.
import assert from 'node:assert';
import { linkFor, parseObj } from './public/js/deeplink.js';
assert.equal(linkFor('https://tripgroup.web.app', 'AB12CD', 'points', 'x1'), 'https://tripgroup.web.app/?g=AB12CD&o=points:x1');
assert.deepEqual(parseObj('?g=AB12CD&o=shapes:Kq9_z-1'), { col: 'shapes', id: 'Kq9_z-1' });
assert.equal(parseObj('?g=AB12CD&o=users:x'), null);
assert.equal(parseObj('?g=AB12CD&o=points:<script>'), null);
assert.equal(parseObj('?g=AB12CD'), null);
console.log('PASS deeplink');
