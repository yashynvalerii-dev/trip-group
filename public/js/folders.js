// Folders: one shared tree for points, routes and shapes (owner decisions 2026-12-05).
// Any member creates; the folder's author or the organizer renames / deletes; up to 3 levels, 100 per group.
// Hiding a folder is per phone. Pure helpers (no DOM) are tested in check-folders.mjs.
export const MAX_FOLDERS = 100, MAX_DEPTH = 3;

let folders = {};             // id → { id, name, emoji, color, parent, depth, authorUid, authorName, t }
let hidden = new Set();
let gid = '';
const hkey = () => `tg.folderHidden.${gid}`;

export function setGroup(id) {
  gid = id || ''; folders = {};
  try { hidden = new Set(JSON.parse(localStorage.getItem(hkey()) || '[]')); } catch { hidden = new Set(); }
}
export function setFolders(list) { folders = Object.fromEntries(list.map(f => [f.id, f])); }
export const get = id => (id && folders[id]) || null;
export const list = () => Object.values(folders);
export const count = () => Object.keys(folders).length;

/** The folder an object really sits in (a deleted folder → none). */
export const of = obj => (obj?.folder && folders[obj.folder] ? obj.folder : null);

// ---------- pure tree helpers ----------
export function childrenOf(all, parent) {
  return Object.values(all).filter(f => (f.parent && all[f.parent] ? f.parent : null) === (parent || null))
    .sort((a, b) => a.name.localeCompare(b.name));
}
export function pathOf(all, id) {
  const out = []; let f = all[id], guard = 0;
  while (f && guard++ < 10) { out.unshift(f); f = f.parent ? all[f.parent] : null; }
  return out;
}
export function subtreeOf(all, id) {
  const out = new Set([id]); let grew = true;
  while (grew) { grew = false; for (const f of Object.values(all)) if (f.parent && out.has(f.parent) && !out.has(f.id)) { out.add(f.id); grew = true; } }
  return out;
}
/** Folder paths from an import (["A","B","C","D"]…) → plan of folders to create under `base`
 *  (deeper than 3 levels is cut, existing ones with the same name are reused, the 100 limit is kept). */
export function planImport(all, base, paths, max = MAX_FOLDERS) {
  const baseDepth = base ? pathOf(all, base).length : 0;
  const room = Math.max(0, MAX_DEPTH - baseDepth);
  const plan = [];                      // { key, name, parentKey }
  const keyOf = new Map();               // "parentKey/name" → key (existing id or new key)
  const resolve = (parentKey, name) => {
    const k = `${parentKey}\u0000${name}`;
    if (keyOf.has(k)) return keyOf.get(k);
    const parentId = parentKey.startsWith('new:') ? null : parentKey || null;
    const ex = parentKey.startsWith('new:') ? null : childrenOf(all, parentId).find(f => f.name === name);
    if (ex) { keyOf.set(k, ex.id); return ex.id; }
    if (Object.keys(all).length + plan.length >= max) { keyOf.set(k, parentKey); return parentKey; }
    const key = `new:${plan.length}`; plan.push({ key, name, parentKey }); keyOf.set(k, key); return key;
  };
  const target = paths.map(p => {
    let cur = base || '';
    for (const name of (p || []).map(s => String(s).trim().slice(0, 40)).filter(Boolean).slice(0, room)) cur = resolve(cur, name);
    return cur || null;
  });
  return { plan, target };
}

// ---------- hiding (this phone) ----------
export function isHidden(id) { return hidden.has(id); }
/** True when the object's folder or any folder above it is hidden on this phone. */
export function hides(obj) {
  const f = of(obj); if (!f) return false;
  return pathOf(folders, f).some(x => hidden.has(x.id));
}
export function toggleHidden(id) {
  hidden.has(id) ? hidden.delete(id) : hidden.add(id);
  try { localStorage.setItem(hkey(), JSON.stringify([...hidden])); } catch {}
}
