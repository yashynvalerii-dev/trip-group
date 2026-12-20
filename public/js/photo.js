// Client-side photo compression (free mode: photos live in Firestore, max ~1 MiB per document).
export const FULL_MAX_BYTES = 450000;   // must stay below the rules limit (500000)
export const THUMB_MAX_CHARS = 20000;   // data URL length, rules limit 24000
/** Photos per point and per comment (owner 2026-12-20: 10; was 3). Must match firestore.rules. */
export const MAX_PHOTOS = 10;

/** Fit (w,h) into a box of `max` px on the longer side. Pure — tested in check-photo.mjs. */
export function fitSize(w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

async function loadBitmap(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {}
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode(); return img;
  } finally { URL.revokeObjectURL(url); }
}
function draw(src, max) {
  const sw = src.width, sh = src.height;
  const { w, h } = fitSize(sw, sh, max);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(src, 0, 0, w, h);
  return c;
}
const toBlob = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));

export const AVA_SIZE = 96, AVA_MAX_CHARS = 16000;   // rules limit 24000
/** Profile picture: centre square, 96 px JPEG data URL. */
export async function compressAvatar(file) {
  const src = await loadBitmap(file);
  const s = Math.min(src.width, src.height);
  const c = document.createElement('canvas'); c.width = c.height = AVA_SIZE;
  c.getContext('2d').drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, AVA_SIZE, AVA_SIZE);
  src.close?.();
  for (const q of [0.75, 0.6, 0.45, 0.3]) { const u = c.toDataURL('image/jpeg', q); if (u.length <= AVA_MAX_CHARS) return u; }
  throw new Error('photo too large');
}
/** Slider 1–100 → icon scale: 30 is today's size, 1 ≈ 0.4×, 100 = 3×. */
export const iconScale = v => { v = Math.min(100, Math.max(1, Math.round(+v || 30))); return v <= 30 ? 0.4 + 0.6 * (v - 1) / 29 : 1 + 2 * (v - 30) / 70; };

/** → { full: Uint8Array, thumb: dataURL, w, h } */
export async function compressPhoto(file) {
  const src = await loadBitmap(file);
  let full = null, w = 0, h = 0;
  for (const [max, q] of [[1600, 0.75], [1280, 0.7], [1024, 0.65], [800, 0.6], [640, 0.55]]) {
    const c = draw(src, max);
    const blob = await toBlob(c, q);
    if (blob && blob.size <= FULL_MAX_BYTES) { full = new Uint8Array(await blob.arrayBuffer()); w = c.width; h = c.height; break; }
  }
  if (!full) throw new Error('photo too large');
  let thumb = '';
  for (const [max, q] of [[200, 0.6], [160, 0.5], [120, 0.45]]) {
    thumb = draw(src, max).toDataURL('image/jpeg', q);
    if (thumb.length <= THUMB_MAX_CHARS) break;
  }
  src.close?.();
  return { full, thumb, w, h };
}
