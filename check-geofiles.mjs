import assert from 'node:assert/strict';
import { toKml, toGpx, parseKml, parseGpx, importFields, pointTitle, pointLabel } from './public/js/geofiles.js';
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
assert.deepEqual(importFields(f[0]), { name: 'Родник', text: 'Вода\nчистая' });
assert.equal(importFields({ name: 'x'.repeat(600) }).text.length, 500);
assert.equal(importFields({ name: 'x'.repeat(600) }).name, '');
assert.equal(pointLabel({ name: 'Родник', authorName: 'owl', t: 0 }), 'Родник');
assert.ok(toGpx([{ lat: 1, lng: 2, t: 0, emoji: '💧', name: 'Родник', authorName: 'owl' }]).includes('<name>💧 Родник</name>'));
const gx = parseGpx(`<gpx><wpt lon="11.5" lat="50.5"><name>Gipfel</name><cmt>view</cmt></wpt><trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk></gpx>`);
assert.equal(gx.length, 1); assert.equal(gx[0].desc, 'view');
assert.ok(pointTitle(pts[1]).startsWith('💧 owl · '));
console.log('check-geofiles OK');
{
  const { routesToKml, routesToGpx, parseLines } = await import('./public/js/geofiles.js');
  const R = [
    { kind: 'drawn', name: 'Круг', authorName: 'fox', t: Date.UTC(2026, 10, 16), color: '#e53935', pts: [{ lat: 50, lng: 11 }, { lat: 50.01, lng: 11.01 }, { lat: 50.02, lng: 11 }] },
    { kind: 'rec', name: 'Трек 1', authorName: 'owl', t: Date.UTC(2026, 10, 16), color: '#1e88e5', pts: [{ lat: 51, lng: 10, alt: 300, t: 1000 }, { lat: 51.001, lng: 10.001, alt: 305, t: 2000 }] },
  ];
  const k = parseLines(routesToKml(R));
  assert.equal(k.length, 2); assert.equal(k[0].name, 'Круг'); assert.equal(k[0].kind, 'drawn'); assert.equal(k[0].pts.length, 3); assert.equal(k[1].pts[0].alt, 300);
  assert.ok(routesToKml(R).includes('<color>ff3539e5</color>'), 'KML colour is aabbggrr');
  const g = parseLines(routesToGpx(R));
  assert.equal(g.length, 2);
  const rec = g.find(x => x.kind === 'rec'), drawn = g.find(x => x.kind === 'drawn');
  assert.equal(rec.name, 'Трек 1'); assert.equal(rec.pts[1].alt, 305); assert.equal(rec.pts[1].t, 2000);
  assert.equal(drawn.name, 'Круг'); assert.equal(drawn.pts.length, 3);
  // points parsers ignore lines and vice versa
  assert.equal(parseKml(routesToKml(R)).length, 0);
  assert.equal(parseLines(toKml(pts)).length, 0);
  const komoot = `<gpx><trk><name>Tour</name><trkseg><trkpt lat="50.1" lon="11.1"><ele>200</ele></trkpt><trkpt lat="50.2" lon="11.2"/></trkseg><trkseg><trkpt lat="50.3" lon="11.3"></trkpt></trkseg></trk></gpx>`;
  const kk = parseLines(komoot); assert.equal(kk.length, 1); assert.equal(kk[0].pts.length, 3); assert.equal(kk[0].name, 'Tour');
  console.log('check-geofiles routes OK');
}
{
  const g = await import('./public/js/geofiles.js');
  const P = { emoji: '📍', name: 'A', text: '', lat: 50, lng: 10, t: 0, authorName: 'x' };
  const kml = g.treeToKml({ name: 'Doc', points: [P], children: [{ name: 'Поход', points: [{ ...P, name: 'B' }],
    children: [{ name: 'День 2 & ночь', points: [{ ...P, name: 'C' }], routes: [{ name: 'R', color: '#e53935', pts: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }], authorName: 'x', t: 0 }] }] }] });
  const pts = g.parseKml(kml);
  if (JSON.stringify(pts.map(p => p.path)) !== JSON.stringify([[], ['Поход'], ['Поход', 'День 2 & ночь']])) throw new Error('folder paths ' + JSON.stringify(pts.map(p => p.path)));
  const ln = g.parseLines(kml);
  if (JSON.stringify(ln[0].path) !== JSON.stringify(['Поход', 'День 2 & ночь'])) throw new Error('line path');
  const gpx = g.pointsRoutesGpx([P], [{ kind: 'rec', name: 'T', pts: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }] }]);
  if ((gpx.match(/<gpx\b/g) || []).length !== 1 || !/<wpt/.test(gpx) || !/<trk>/.test(gpx) || !/<\/gpx>\n$/.test(gpx)) throw new Error('combined gpx');
  console.log('check-geofiles folders OK');
}
