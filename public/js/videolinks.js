// Video by link (owner 2026-12-22): the video stays on the author's Google Drive / YouTube…, we keep only the link.
// Google Drive: Google's own "Embed item" player — https://drive.google.com/file/d/<ID>/preview (file shared as
// "Anyone with the link"). Other video sites: js-video-url-parser (MIT, loaded as the global `urlParser`) recognises
// the link and builds the site's official embed address. Anything else: a plain "Open" link.
export const MAX_LINKS = 5, MAX_LEN = 500;

/** Clean a typed / pasted link: https only, trimmed; '' when unusable. Pure. */
export function clean(u) {
  const s = String(u || '').trim();
  if (s.length > MAX_LEN) return '';
  try { const x = new URL(s); return x.protocol === 'https:' ? x.href : ''; } catch { return ''; }
}
/** Google Drive file id from the usual share links. Pure. */
export function driveId(u) {
  const m = /^https:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{20,})/.exec(u || '');
  return m ? m[1] : null;
}
/** What a link is and how to show it: { kind: 'drive'|'video'|'link', site, embed, open }. Pure (parser injectable). */
export function describe(u, parser = globalThis.urlParser) {
  const id = driveId(u);
  if (id) return { kind: 'drive', site: 'Google Drive', embed: `https://drive.google.com/file/d/${id}/preview`, open: `https://drive.google.com/file/d/${id}/view` };
  try {
    const info = parser?.parse(u);
    if (info?.provider) {
      let embed = parser.create({ videoInfo: info, format: 'embed' }) || '';
      if (embed.startsWith('//')) embed = 'https:' + embed;
      const site = { youtube: 'YouTube', vimeo: 'Vimeo', dailymotion: 'Dailymotion', twitch: 'Twitch', tiktok: 'TikTok', loom: 'Loom', facebook: 'Facebook' }[info.provider] || info.provider;
      if (embed.startsWith('https://')) return { kind: 'video', site, embed, open: u };
    }
  } catch {}
  let host = ''; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch {}
  return { kind: 'link', site: host, embed: '', open: u };
}


// Logos of the sites that play inside the app (Simple Icons, CC0 — simpleicons.org), shown next to the link field.
const SITES = [
  ['Google Drive', '#4285F4', 'M12.01 1.485c-2.082 0-3.754.02-3.743.047.01.02 1.708 3.001 3.774 6.62l3.76 6.574h3.76c2.081 0 3.753-.02 3.742-.047-.005-.02-1.708-3.001-3.775-6.62l-3.76-6.574zm-4.76 1.73a789.828 789.861 0 0 0-3.63 6.319L0 15.868l1.89 3.298 1.885 3.297 3.62-6.335 3.618-6.33-1.88-3.287C8.1 4.704 7.255 3.22 7.25 3.214zm2.259 12.653-.203.348c-.114.198-.96 1.672-1.88 3.287a423.93 423.948 0 0 1-1.698 2.97c-.01.026 3.24.042 7.222.042h7.244l1.796-3.157c.992-1.734 1.85-3.23 1.906-3.323l.104-.167h-7.249z'],
  ['YouTube', '#FF0000', 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z'],
  ['Vimeo', '#1AB7EA', 'M23.9765 6.4168c-.105 2.338-1.739 5.5429-4.894 9.6088-3.2679 4.247-6.0258 6.3699-8.2898 6.3699-1.409 0-2.578-1.294-3.553-3.881l-1.9179-7.1138c-.719-2.584-1.488-3.878-2.312-3.878-.179 0-.806.378-1.8809 1.132l-1.129-1.457a315.06 315.06 0 003.501-3.1279c1.579-1.368 2.765-2.085 3.5539-2.159 1.867-.18 3.016 1.1 3.447 3.838.465 2.953.789 4.789.971 5.5069.5389 2.45 1.1309 3.674 1.7759 3.674.502 0 1.256-.796 2.265-2.385 1.004-1.589 1.54-2.797 1.612-3.628.144-1.371-.395-2.061-1.614-2.061-.574 0-1.167.121-1.777.391 1.186-3.8679 3.434-5.7568 6.7619-5.6368 2.4729.06 3.6279 1.664 3.4929 4.7969z'],
  ['Dailymotion', '#0A0A0A', 'M21.823 7.327a11.928 11.928 0 0 0-2.606-3.814 12.126 12.126 0 0 0-3.866-2.57A12.246 12.246 0 0 0 10.617 0H1.831a.602.602 0 0 0-.609.603v3.764c0 .162.064.312.179.426l4.164 4.123a.612.612 0 0 0 .439.177h4.56c.806 0 1.56.313 2.125.88.557.559.856 1.296.843 2.075-.029 1.571-1.343 2.849-2.931 2.849h-6.74a.613.613 0 0 0-.432.176.619.619 0 0 0-.178.427v3.764c0 .162.063.312.178.427l4.139 4.099a.647.647 0 0 0 .476.21h2.572a12.276 12.276 0 0 0 4.733-.945 12.145 12.145 0 0 0 3.866-2.571 11.959 11.959 0 0 0 2.607-3.813c.633-1.479.956-3.051.956-4.67 0-1.619-.321-3.19-.956-4.669l.001-.005ZM2.441 4.118V1.982l2.945 2.755.001 2.297-2.946-2.916Zm4.975 17.813-2.945-2.917v-2.137l2.945 2.755v2.299Zm-2.004-5.832h5.19c2.248 0 4.107-1.807 4.147-4.03a4.027 4.027 0 0 0-1.192-2.937 4.203 4.203 0 0 0-2.996-1.239H6.606V5.216h3.996c1.831 0 3.553.706 4.849 1.986a6.724 6.724 0 0 1-.152 9.736 6.875 6.875 0 0 1-4.697 1.84H8.275L5.412 16.1v-.001Zm15.289.1a10.753 10.753 0 0 1-2.345 3.431 10.91 10.91 0 0 1-3.48 2.314 11.018 11.018 0 0 1-4.26.847H8.633v-2.814h1.916c2.145 0 4.161-.802 5.675-2.254a7.88 7.88 0 0 0 2.451-5.728c0-2.177-.87-4.21-2.451-5.728-1.514-1.454-3.528-2.254-5.675-2.254h-4.16L3.383 1.202h7.234c1.479 0 2.911.285 4.259.847a10.957 10.957 0 0 1 3.48 2.313 10.769 10.769 0 0 1 2.345 3.432c.571 1.33.86 2.743.86 4.202 0 1.46-.289 2.873-.86 4.203Z'],
  ['Twitch', '#9146FF', 'M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z'],
  ['Loom', '#625DF5', 'M24 10.665h-7.018l6.078-3.509-1.335-2.312-6.078 3.509 3.508-6.077L16.843.94l-3.508 6.077V0h-2.67v7.018L7.156.94 4.844 2.275l3.509 6.077-6.078-3.508L.94 7.156l6.078 3.509H0v2.67h7.017L.94 16.844l1.335 2.313 6.077-3.508-3.509 6.077 2.312 1.335 3.509-6.078V24h2.67v-7.017l3.508 6.077 2.312-1.335-3.509-6.078 6.078 3.509 1.335-2.313-6.077-3.508h7.017v-2.67H24zm-12 4.966a3.645 3.645 0 1 1 0-7.29 3.645 3.645 0 0 1 0 7.29z'],
];
export const sitesHtml = () => `<span class="vl-sites">${SITES.map(([n, c, d]) => `<svg viewBox="0 0 24 24" role="img" aria-label="${n}"><title>${n}</title><path fill="${c}" d="${d}"/></svg>`).join('')}</span>`;

let c = null;
export function init(ctx) {
  c = ctx;
  // one delegated handler for every ▶ button in popups, lists and comments
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-vlink]'); if (!b) return;
    e.preventDefault(); e.stopPropagation(); open(b.dataset.vlink);
  }, true);   // capture: Leaflet popups stop click bubbling
  document.getElementById('vid-close').onclick = close;
}
/** ▶ buttons for a list of links (HTML). */
export function buttons(links) {
  if (!links?.length) return '';
  return `<div class="row wrap vlinks">${links.map((u, i) => {
    const d = describe(u);
    return `<button class="btn small" data-vlink="${c.esc(u)}">${d.kind === 'link' ? '🔗' : '▶'} ${c.esc(d.kind === 'link' ? d.site : c.t('videoN').replace('{n}', i + 1))}</button>`;
  }).join('')}</div>`;
}
/** Embeddable → the site's player in a window here; otherwise the link opens in the browser / app. */
export function open(u) {
  const d = describe(u);
  c.dlog('video', { kind: d.kind, site: d.site });
  if (!d.embed) { window.open(d.open, '_blank', 'noopener'); return; }
  const fr = document.getElementById('vid-frame');
  fr.src = d.embed;
  const a = document.getElementById('vid-open'); a.href = d.open; a.textContent = `↗ ${c.t('openIn')} ${d.site}`;
  document.getElementById('dlg-video').classList.remove('hidden');
}
function close() {
  document.getElementById('vid-frame').src = 'about:blank';   // stops playback
  document.getElementById('dlg-video').classList.add('hidden');
}
/** Small editor: chips with ✕ and an input with "Add". `get`/`set` keep the list in the caller. */
export function editor(box, get, set) {
  const paint = () => {
    const list = get();
    box.innerHTML = `<div class="vl-chips">${list.map((u, i) => `<span class="vl-chip">${describe(u).kind === 'link' ? '🔗' : '▶'} ${c.esc(describe(u).site)}<button type="button" data-i="${i}">✕</button></span>`).join('')}</div>`
      + (list.length < MAX_LINKS ? `<div class="row"><input class="grow vl-in" inputmode="url" autocomplete="off" placeholder="${c.esc(c.t('videoLinkPh'))}"><button type="button" class="btn small vl-add">＋</button></div>` : '')
      + `<p class="muted small vl-hint">${sitesHtml()} ${c.esc(c.t('videoLinkHint'))}</p>`;
    box.querySelectorAll('.vl-chip button').forEach(b => { b.onclick = () => { const l = get().slice(); l.splice(Number(b.dataset.i), 1); set(l); paint(); }; });
    const add = () => {
      const u = clean(box.querySelector('.vl-in').value);
      if (!u) { c.toast(c.t('videoLinkBad')); return; }
      if (get().includes(u)) return;
      set([...get(), u].slice(0, MAX_LINKS)); paint();
    };
    box.querySelector('.vl-add')?.addEventListener('click', add);
    box.querySelector('.vl-in')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  };
  paint();
  return paint;
}
/** A link typed but not yet added with ＋ counts too when saving. */
export function pending(box) { return clean(box.querySelector('.vl-in')?.value || ''); }
