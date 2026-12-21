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

let c = null;
export function init(ctx) {
  c = ctx;
  // one delegated handler for every ▶ button in popups, lists and comments
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-vlink]'); if (!b) return;
    e.preventDefault(); e.stopPropagation(); open(b.dataset.vlink);
  });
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
      + `<p class="muted small">${c.esc(c.t('videoLinkHint'))}</p>`;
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
