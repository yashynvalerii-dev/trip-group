import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync('public/js/i18n.js', 'utf8');
// i18n: ru and en have the same keys; every data-t / data-tp / t('…') key exists.
const { _dict } = await import('./public/js/i18n.js').catch(() => ({}));
// i18n.js touches localStorage only inside try — import works in Node.
const d = _dict();
assert.deepEqual(Object.keys(d.ru).sort(), Object.keys(d.en).sort(), 'ru/en key mismatch');
const html = readFileSync('public/index.html', 'utf8');
const app = readFileSync('public/js/app.js', 'utf8');
const used = new Set([...html.matchAll(/data-tp?="([a-zA-Z]+)"/g)].map(m => m[1]));
for (const m of app.matchAll(/\bt\('([a-zA-Z]+)'\)/g)) used.add(m[1]);
for (const k of used) assert.ok(k in d.ru, `missing i18n key: ${k}`);
// Every element id used by app.js / points-manager.js exists in index.html.
const pmSrc = readFileSync('public/js/points-manager.js', 'utf8') + readFileSync('public/js/routes.js', 'utf8') + readFileSync('public/js/offline.js', 'utf8') + readFileSync('public/js/shapes.js', 'utf8') + readFileSync('public/js/images.js', 'utf8') + readFileSync('public/js/kmz.js', 'utf8') + readFileSync('public/js/wikimapia.js', 'utf8');
for (const src of [app, pmSrc]) for (const m of src.matchAll(/\$\('#([a-z0-9-]+)/g)) assert.ok(html.includes(`id="${m[1]}"`), `missing #${m[1]}`);
for (const k of pmSrc.matchAll(/c\.t\('([a-zA-Z]+)'\)/g)) assert.ok(k[1] in d.ru, `missing i18n key: ${k[1]}`);
for (const k of ['line', 'polygon', 'rect', 'circle', 'cmarker', 'text', 'marker']) for (const p of ['shape_', 'shpHint_']) assert.ok(p + k in d.ru && p + k in d.en, `missing ${p}${k}`);
for (const k of ['uploading', 'requested', 'ready', 'error', 'gone']) assert.ok('imgSt_' + k in d.ru && 'imgSt_' + k in d.en, `missing imgSt_${k}`);
for (const k of ['drag', 'scale', 'freeRotate', 'distort']) assert.ok('imgMode_' + k in d.ru && 'imgMode_' + k in d.en, `missing imgMode_${k}`);
for (const k of ['vertex', 'drag', 'rotate', 'cut', 'style']) assert.ok('shpMode_' + k in d.ru && 'shpMode_' + k in d.en, `missing shpMode_${k}`);
// Service worker must not intercept Firebase reserved URLs.
const sw = readFileSync('public/sw.js', 'utf8');
assert.ok(/startsWith\('\/__\/'\)\) return;/.test(sw), 'sw must skip /__/');
// Rules files are valid JSON / present.
JSON.parse(readFileSync('database.rules.json', 'utf8'));
assert.ok(readFileSync('firestore.rules', 'utf8').includes("rules_version = '2'"));
assert.ok(src.length > 0);
console.log('check-ui OK');
