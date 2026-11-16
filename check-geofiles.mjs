import assert from 'node:assert/strict';
import { toKml, toGpx, parseKml, parseGpx, importText, pointTitle } from './public/js/geofiles.js';
const pts = [
  { id: 'a', emoji: '⛺', authorName: 'fox', t: Date.UTC(2026, 10, 16, 12, 51), text: 'Лагерь <у реки> & "ок"', lat: 50.978123, lng: 11.029456, media: [{ id: 'm1' }] },
  { id: 'b', emoji: '💧', authorName: 'owl', t: Date.UTC(2026, 10, 16, 13, 0), text: '', lat: -33.5, lng: -70.6 },
];
// KML round trip (no photos)
const kml = toKml(pts, { name: 'Тест' });
const back = parseKml(kml);
assert.equal(back.length, 2);
assert.equal(back[0].lat, 50.978123); assert.equal(back[0].lng, 11.029456);
assert.equal(back[0].desc, 'Лагерь <у реки> & "ок"');
assert.equal(back[0].t, pts[0].t);
assert.ok(back[0].name.startsWith('⛺ fox · '));
// KMZ-style description with images
const kmz = toKml(pts, { photoHref: id => `files/${id}.jpg` });
const back2 = parseKml(kmz);
assert.deepEqual(back2[0].images, ['files/m1.jpg']);
assert.equal(back2[0].desc, 'Лагерь <у реки> & "ок"');
// GPX round trip
const g = parseGpx(toGpx(pts));
assert.equal(g.length, 2); assert.equal(g[1].lat, -33.5); assert.equal(g[1].lng, -70.6); assert.equal(g[0].desc, pts[0].text);
// foreign files: Google My Maps style KML with CDATA, line strings ignored, prefixes
const foreign = `<kml><Document><Placemark><name>Родник</name><description><![CDATA[Вода<br>чистая]]></description>
<Point><coordinates> 11.1,50.9,0 </coordinates></Point></Placemark>
<Placemark><name>Route</name><LineString><coordinates>11,50 12,51</coordinates></LineString></Placemark>
<Placemark><name>bad</name><Point><coordinates>200,95</coordinates></Point></Placemark></Document></kml>`;
const f = parseKml(foreign);
assert.equal(f.length, 1); assert.equal(f[0].name, 'Родник'); assert.equal(f[0].desc, 'Вода\nчистая'); assert.equal(f[0].t, null);
assert.equal(importText(f[0]), 'Родник\nВода\nчистая');
assert.equal(importText({ name: 'x'.repeat(600) }).length, 500);
const gx = parseGpx(`<gpx><wpt lon="11.5" lat="50.5"><name>Gipfel</name><cmt>view</cmt></wpt><trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk></gpx>`);
assert.equal(gx.length, 1); assert.equal(gx[0].desc, 'view');
assert.ok(pointTitle(pts[1]).startsWith('💧 owl · '));
console.log('check-geofiles OK');
