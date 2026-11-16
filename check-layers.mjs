import assert from 'node:assert/strict';
const { quadkey, checkCustom } = await import('./public/js/layers.js');
assert.equal(quadkey(3, 5, 3), '213');           // Bing docs example
assert.equal(checkCustom({ url: 'http://a/{z}/{x}/{y}.png' }), 'https');
assert.equal(checkCustom({ url: 'https://a/{x}/{y}.png' }), 'placeholders');
assert.equal(checkCustom({ url: 'https://{s}.a/{z}/{x}/{y}.png' }), 'subdomains');
assert.equal(checkCustom({ url: 'https://{s}.a/{z}/{x}/{y}.png', subdomains: 'abc' }), null);
assert.equal(checkCustom({ url: 'https://a/tiles/{q}.jpeg' }), null);
assert.equal(checkCustom({ url: 'https://a/{z}/{x}/{-y}.png' }), null);
console.log('check-layers OK');
