// Coordinate text parser — adapted from Radar Fox (RADAR_FOX/public/app.js parseCoordinateText).
// Offline and bounded: never fetches URLs and never treats a map viewport (@camera) as a marker.
// Accepts: "50.97, 11.02" / "50.97;11.02" / geo:50.97,11.02 / OSM ?mlat=&mlon= links /
// Google Maps links with an explicit ?q= or ?query= numeric pair or a /maps/place/…!3d…!4d… marker /
// decimal commas (51,0056 10,9945) / N/S/E/W with degrees, minutes, seconds.
export class CoordError extends Error {}

export function parseCoordinateText(value) {
  const invalid = () => { throw new CoordError('coords'); };
  if (typeof value !== 'string' || value.length > 2048) return invalid();
  let text = value.trim().replace(/−/g, '-');
  if (/^geo:/i.test(text)) {
    const m = text.match(/^geo:([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)(?:\?z=\d+)?$/i);
    if (!m) return invalid(); text = m[1] + ',' + m[2];
  } else if (/^https?:\/\//i.test(text)) {
    let u; try { u = new URL(text); } catch { return invalid(); }
    if (u.username || u.password) return invalid();
    const host = u.hostname.toLowerCase(); let pair = null;
    if (['openstreetmap.org', 'www.openstreetmap.org'].includes(host)) {
      if (u.searchParams.getAll('mlat').length !== 1 || u.searchParams.getAll('mlon').length !== 1) return invalid();
      pair = u.searchParams.get('mlat') + ',' + u.searchParams.get('mlon');
    } else if (['maps.google.com', 'www.google.com', 'google.com'].includes(host)
        && /^\/maps\/place\//.test(u.pathname) && /!3d-?\d+(?:\.\d+)?!4d-?\d+(?:\.\d+)?/.test(u.pathname)) {
      // Full "place" link: !3d<lat>!4d<lng> is the place marker itself (not the @camera viewport).
      const m = u.pathname.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
      pair = m[1] + ',' + m[2];
    } else if (['maps.google.com', 'www.google.com', 'google.com'].includes(host)) {
      if (host !== 'maps.google.com' && !/^\/maps(?:\/|$)/.test(u.pathname)) return invalid();
      const keys = ['q', 'query'].filter(k => u.searchParams.has(k));
      if (keys.length !== 1 || u.searchParams.getAll(keys[0]).length !== 1 || u.searchParams.has('query_place_id') || /\/data=/.test(u.pathname)) return invalid();
      pair = u.searchParams.get(keys[0]);
    } else return invalid();
    if (!/^\s*[+-]?\d+(?:\.\d+)?\s*,\s*[+-]?\d+(?:\.\d+)?\s*$/.test(pair)) return invalid();
    text = pair;
  }
  // Decimal commas (German/Russian Google Maps): "51,0056638, 10,9945343" or "51,0056638;10,9945343"
  // or "51,0056638 10,9945343" or "51,0056638,10,9945343" (exactly two numbers with fractional parts).
  const dc = text.match(/^\s*([+-]?\d+),(\d+)\s*(?:[;\s]|,\s*)\s*([+-]?\d+),(\d+)\s*$/);
  if (dc) text = `${dc[1]}.${dc[2]}, ${dc[3]}.${dc[4]}`;
  let lat, lng;
  const plain = text.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)\s*$/);
  if (plain) { lat = Number(plain[1]); lng = Number(plain[2]); }
  else {
    text = text.toUpperCase().replace(/[′’]/g, "'").replace(/[″“”]/g, '"');
    const body = "([+\\-0-9.°'\\\"\\s]+?)";
    const prefix = new RegExp('^\\s*([NS])\\s*' + body + '\\s*[,;]?\\s*([EW])\\s*' + body + '\\s*$');
    const suffix = new RegExp('^\\s*' + body + '\\s*([NS])\\s*[,;]?\\s*' + body + '\\s*([EW])\\s*$');
    const a = text.match(prefix), b = text.match(suffix);
    if (!a && !b) return invalid();
    const component = (raw, hem) => {
      const v = raw.trim();
      let m = v.match(/^([+]?\d+(?:\.\d+)?)\s*°?$/), deg, min = 0, sec = 0;
      if (m) deg = Number(m[1]);
      else {
        m = v.match(/^(\d+)\s*°\s*(\d+(?:\.\d+)?)\s*'(?:\s*(\d+(?:\.\d+)?)\s*")?$/);
        if (!m) return invalid(); deg = Number(m[1]); min = Number(m[2]); sec = Number(m[3] || 0);
        if (min >= 60 || sec >= 60 || (m[3] && !Number.isInteger(min))) return invalid();
      }
      return (deg + min / 60 + sec / 3600) * ('SW'.includes(hem) ? -1 : 1);
    };
    lat = a ? component(a[2], a[1]) : component(b[1], b[2]);
    lng = a ? component(a[4], a[3]) : component(b[3], b[4]);
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return invalid();
  return { lat, lng };
}
