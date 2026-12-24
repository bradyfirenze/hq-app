// HQ with no Mac (the owner 12-16): what the phone keeps so it stays useful while the Mac is off, asleep or out of reach.
// Reading: the lists, recent chats and pages are kept on the phone and shown when the Mac can't answer. Writing: app.js keeps one queue and sends it later.
const raw0 = window.fetch.bind(window);
export const on = !!window.hqOffline || !!window.webkit?.messageHandlers?.hqp || !['127.0.0.1', 'localhost'].includes(location.hostname);
const KEEP = /^\/api\/(sections|settings|tabs|chat\/[\w-]+|pages|needs|inbox|asks|routines|logos|archived|account)$/; // never keys, pairing or bank data
let drop, fell; const arm = () => { fell = new Promise((_, no) => drop = no); fell.catch(() => {}); }; arm();
export const net = { down: !!window.hqOffline, ok: +(localStorage.getItem('hq.lastOk') || 0), change: () => {} };
let wrote = 0;
export function alive() { net.ok = Date.now(); if (net.ok - wrote > 20000) { wrote = net.ok; try { localStorage.setItem('hq.lastOk', net.ok); } catch {} } }
export function setDown(d) { if (net.down === d) return; net.down = d; if (d) drop(new Error('Mac out of reach')); else arm(); net.change(d); }
// a call that gives up the moment the Mac is known to be gone, and after ms anyway
export function raw(u, o = {}, ms = 20000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms); o.signal?.addEventListener('abort', () => ac.abort());
  const p = raw0(u, { ...o, signal: ac.signal }).then(r => { alive(); return r; }).finally(() => clearTimeout(t));
  return net.down ? p : Promise.race([p, fell]);
}
let asking = null;
export const probe = (ms = 4000) => asking ||= raw0('/api/account', { cache: 'no-store', signal: AbortSignal.timeout(ms) }).then(r => { if (r.ok) alive(); return r.ok; }, () => false).finally(() => { asking = null; });

// ---------- the phone's own copy ----------
const db = () => new Promise((ok, no) => { const r = indexedDB.open('hq-keep', 1); r.onupgradeneeded = () => { r.result.createObjectStore('get', { keyPath: 'k' }); r.result.createObjectStore('files', { keyPath: 'id' }); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function tx(store, mode, fn) { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } }
export const keep = (k, text) => on ? tx('get', 'readwrite', s => s.put({ k, text, at: Date.now() })).catch(() => {}) : null;
export const kept = k => tx('get', 'readonly', s => s.get(k)).catch(() => null);
export const putFile = f => tx('files', 'readwrite', s => s.put({ ...f, at: Date.now() }));
export const getFile = id => tx('files', 'readonly', s => s.get(id)).catch(() => null);
export const dropFile = id => tx('files', 'readwrite', s => s.delete(id)).catch(() => {});
const fromKept = async k => { const x = await kept(k); return x && new Response(x.text, { headers: { 'content-type': 'application/json', 'x-hq-kept': String(x.at) } }); };
if (on) window.fetch = async (u, o = {}) => {
  if (typeof u !== 'string' || !u.startsWith('/api/')) return raw0(u, o);
  const get = !o.method || o.method === 'GET', k = get && KEEP.test(u);
  if (net.down) {
    if (k) { const r = await fromKept(u); if (r) return r; throw new TypeError('Mac out of reach'); }
    return raw(u, o, 5000);
  }
  try {
    const r = await (k ? raw(u, o) : Promise.race([raw0(u, o).then(x => { alive(); return x; }), fell]));
    if (k && r.ok) r.clone().text().then(t => keep(u, t)).catch(() => {});
    return r;
  } catch (e) {
    if (!o.signal?.aborted) probe().then(ok => { if (!ok) setDown(true); });
    if (k) { const r = await fromKept(u); if (r) return r; }
    throw e;
  }
};
// with the Mac there, quietly bring the newest chats and pages onto the phone, so they can be read later
let warming = false, warmAt = 0;
const nap = ms => new Promise(r => setTimeout(r, ms));
export async function warm(chats, pages) {
  if (!on || warming || net.down || Date.now() - warmAt < 120000) return; warming = true; warmAt = Date.now();
  try {
    for (const u of ['sections', 'inbox', 'needs', 'asks', 'tabs', 'settings', 'logos', 'pages', 'routines']) { const r = await raw('/api/' + u); if (r.ok) await keep('/api/' + u, await r.text()); await nap(60); }
    const have = new Map(((await tx('get', 'readonly', s => s.getAll())) || []).map(x => [x.k, x.at])), want = new Set();
    for (const c of [...chats].filter(c => !c.archived).sort((a, b) => (b.kind === 'ceo') - (a.kind === 'ceo') || b.updatedAt - a.updatedAt).slice(0, 30)) {
      const k = '/api/chat/' + c.id; want.add(k); if ((have.get(k) || 0) > c.updatedAt) continue;
      const r = await raw(k); if (r.ok) await keep(k, await r.text()); await nap(120);
    }
    const kit = {};
    for (const p of [...pages].filter(p => !p.hidden && !p.link && String(p.phoneUrl || '').startsWith('/hqpage/')).sort((a, b) => b.at - a.at).slice(0, 20)) {
      const k = 'page:' + p.id; want.add(k); if ((have.get(k) || 0) > p.at) continue;
      const r = await raw(p.phoneUrl); if (!r.ok) continue; let t = await r.text(); if (t.length > 3e6 || t.includes('<nav id="rail">')) continue;
      for (const f of new Set(t.match(/\/_kit\/[\w./-]+/g) || [])) kit[f] ??= await raw(f).then(x => x.ok ? x.text() : '', () => '');
      t = t.replace(/<link[^>]*href="(\/_kit\/[^"]+)"[^>]*>/g, (_, f) => `<style>${kit[f] || ''}</style>`).replace(/<script[^>]*src="(\/_kit\/[^"]+)"[^>]*><\/script>/g, (_, f) => `<script>${(kit[f] || '').replace(/<\/script/gi, '<\\/script')}</script>`);
      await keep(k, t); await nap(120);
    }
    const old = [...have].filter(([k]) => /^(page:|\/api\/chat\/)/.test(k) && !want.has(k)).sort((a, b) => b[1] - a[1]).slice(40);
    for (const [k] of old) await tx('get', 'readwrite', s => s.delete(k));
  } catch {} finally { warming = false; }
}
