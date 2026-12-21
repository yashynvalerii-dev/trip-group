// Video by link: Google Drive share links → Google's preview player; other links via an injected parser; https only.
import assert from 'node:assert';
import { clean, driveId, describe } from './public/js/videolinks.js';
const ID = '1UQyQdaQyuDxbUm5krcB7vckNwwhPHCJi';
assert.equal(driveId(`https://drive.google.com/file/d/${ID}/view?usp=sharing`), ID);
assert.equal(driveId(`https://drive.google.com/open?id=${ID}`), ID);
assert.equal(driveId('https://example.com/file/d/xyz'), null);
assert.deepEqual(describe(`https://drive.google.com/file/d/${ID}/view?usp=drive_link`, null),
  { kind: 'drive', site: 'Google Drive', embed: `https://drive.google.com/file/d/${ID}/preview`, open: `https://drive.google.com/file/d/${ID}/view` });
const fake = { parse: u => u.includes('youtu') ? { provider: 'youtube', id: 'HRb7B9fPhfA' } : undefined, create: () => '//youtube.com/embed/HRb7B9fPhfA' };
assert.equal(describe('https://youtu.be/HRb7B9fPhfA', fake).embed, 'https://youtube.com/embed/HRb7B9fPhfA');
assert.equal(describe('https://example.org/v.mp4', fake).kind, 'link');
assert.equal(clean(' https://a.b/c '), 'https://a.b/c');
assert.equal(clean('http://a.b/c'), '');
assert.equal(clean('javascript:alert(1)'), '');
console.log('PASS videolinks');
