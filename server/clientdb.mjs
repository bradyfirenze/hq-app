// Client mode: HQ serves the client dashboard page itself, backed by a local copy of its data.
// The page talks to window.claude.use('db'); a shim (web/client-shim.js) answers from data/client/db.json.
// Nothing here ever writes to the live hosted copy.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

let DIR, DB_FILE, PREFS_FILE, mem = null, memAt = 0, ver = 1;

export function init(dataDir) {
  DIR = path.join(dataDir, 'client'); fs.mkdirSync(DIR, { recursive: true });
  DB_FILE = path.join(DIR, 'db.json'); PREFS_FILE = path.join(DIR, 'prefs.json');
}

// reload when an agent edits the file by hand; bump the version so open pages refresh
function load() {
  let st = null; try { st = fs.statSync(DB_FILE); } catch {}
  if (!st) { if (!mem) mem = { docs: {}, vers: {} }; return mem; }
  if (!mem || st.mtimeMs !== memAt) { try { mem = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); mem.docs ||= {}; } catch { mem ||= { docs: {} }; } memAt = st.mtimeMs; ver++; }
  mem.vers ||= {};
  return mem;
}
function save() { const t = DB_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(mem)); fs.renameSync(t, DB_FILE); memAt = fs.statSync(DB_FILE).mtimeMs; ver++; }

const okPath = p => typeof p === 'string' && /^[A-Za-z0-9_\-.~:@+]+(\/[A-Za-z0-9_\-.~:@+]+)*$/.test(p) && p.length < 1000;

export function snapshot(since) { const m = load(); return +since === ver ? { v: ver } : { v: ver, docs: m.docs }; }
export function set(p, data, merge) {
  if (!okPath(p) || !data || typeof data !== 'object') throw new Error('bad write');
  const m = load(); m.docs[p] = merge ? { ...(m.docs[p] || {}), ...data } : data; bump(m, p); save(); return { v: ver };
}
export function add(col, data) {
  if (!okPath(col) || !data || typeof data !== 'object') throw new Error('bad write');
  const id = crypto.randomBytes(10).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
  const m = load(); m.docs[col + '/' + id] = data; bump(m, col + '/' + id); save(); return { id, v: ver };
}
const bump = (m, p) => { m.vers[p] = (m.vers[p] || 0) + 1; return m.vers[p]; };
const docVer = (m, p) => p in m.docs ? (m.vers[p] || 1) : 0;

// ---------- the agent API (the hqdb tool): reads carry a version; every write to an existing doc must name it ----------
const strip = d => { if (!d || typeof d !== 'object' || Array.isArray(d)) return d; const o = {}; for (const [k, v] of Object.entries(d)) if (!(v && typeof v === 'object' && v.__delete__ === true)) o[k] = strip(v); return o; };
function mergeDeep(a, b) {
  const o = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) {
    if (v && typeof v === 'object' && v.__delete__ === true) delete o[k];
    else if (v && typeof v === 'object' && !Array.isArray(v) && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) o[k] = mergeDeep(o[k], v);
    else o[k] = v;
  }
  return o;
}
export function agentGet(p) { const m = load(); if (!okPath(p)) throw new Error('bad path'); return p in m.docs ? { path: p, version: docVer(m, p), data: m.docs[p] } : { path: p, exists: false }; }
export function agentList(col, prefix) {
  if (!okPath(col)) throw new Error('bad path');
  const m = load(), out = [];
  for (const k of Object.keys(m.docs)) {
    if (!k.startsWith(col + '/')) continue; const rest = k.slice(col.length + 1);
    if (rest.includes('/')) continue; if (prefix && !rest.startsWith(prefix)) continue;
    out.push({ id: rest, version: docVer(m, k), data: m.docs[k] });
  }
  return out.sort((a, b) => a.id < b.id ? -1 : 1);
}
// check every write first, then apply them all (all or nothing)
export function agentWrite(writes) {
  const m = load(), errs = [];
  writes.forEach((w, i) => {
    const p = w.path, have = docVer(m, p);
    if (!okPath(p) || p.split('/').length % 2) return errs.push(`#${i} ${p}: bad document path (needs collection/doc pairs)`);
    if (!['set', 'update', 'delete'].includes(w.op)) return errs.push(`#${i} ${p}: op must be set, update or delete`);
    if (w.op !== 'delete' && (!w.data || typeof w.data !== 'object' || Array.isArray(w.data))) return errs.push(`#${i} ${p}: data must be an object`);
    if (have && w.if_version == null) return errs.push(`#${i} ${p}: exists at version ${have}; read it and pass if_version`);
    if (have && +w.if_version !== have) return errs.push(`#${i} ${p}: changed, now at version ${have} (you sent ${w.if_version}); re-read and redo`);
    if (!have && w.op !== 'set' && w.op !== 'update') return errs.push(`#${i} ${p}: does not exist`);
  });
  if (errs.length) return { ok: false, errors: errs };
  const res = writes.map(w => {
    if (w.op === 'delete') { delete m.docs[w.path]; delete m.vers[w.path]; return { path: w.path, deleted: true }; }
    m.docs[w.path] = w.op === 'update' ? mergeDeep(m.docs[w.path], w.data) : strip(w.data);
    return { path: w.path, version: bump(m, w.path) };
  });
  save(); return { ok: true, results: res };
}
export function count() { return Object.keys(load().docs).length; }

// client view settings: which companies show, light or dark, which device size
const DEF = { only: [], theme: 'dark', device: 'mac' };
export function prefs() { try { return { ...DEF, ...JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')) }; } catch { return { ...DEF }; } }
export function setPrefs(v) { const n = { ...prefs() }; for (const k of Object.keys(DEF)) if (k in v) n[k] = v[k]; fs.writeFileSync(PREFS_FILE, JSON.stringify(n, null, 2)); return n; }

// the page: the owner's working copy if there is one, else the copy bundled with HQ
export function pageFile(root, product) {
  const want = [product?.src && product.src.replace(/^~/, os.homedir()), path.join(root, 'client', 'index.html')].filter(Boolean);
  return want.find(f => fs.existsSync(f));
}
export function page(file) {
  const html = fs.readFileSync(file, 'utf8');
  const shim = '<script src="/client/shim.js"></script>';
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + shim) : shim + html;
}
