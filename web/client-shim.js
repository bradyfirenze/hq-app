// Client mode shim: gives the client page the same window.claude.use('db') it gets when hosted,
// but every read and write goes to HQ's local copy (/api/cdb). Query string: ?only=a,b&theme=light
(() => {
  const q = new URLSearchParams(location.search);
  const only = (q.get('only') || '').split(',').filter(Boolean);
  const theme = q.get('theme') || 'dark';

  if (theme === 'light') {
    const css = `:root{--bg:#f5f5f3;--card:#ffffff;--raise:#efefec;--ink:#17171a;--mute:#55575d;--faint:#8a8c92;--line:#e2e2de;--dark:#f5f5f3;color-scheme:light}
      html,body{background:var(--bg)!important;color:var(--ink)}`;
    const add = () => { const s = document.createElement('style'); s.id = 'hq-light'; s.textContent = css; document.head.appendChild(s); };
    document.head ? add() : document.addEventListener('DOMContentLoaded', add);
    // keep it last so it wins over the page's own :root
    document.addEventListener('DOMContentLoaded', () => { const s = document.getElementById('hq-light'); s && document.head.appendChild(s); });
  }

  let D = {}, v = 0;
  const subs = new Set();
  const post = (u, b) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => { if (!r.ok) throw new Error('save failed'); return r.json(); });

  // narrow the company list to the chosen ones (reads only; a write puts the hidden ones back)
  const view = (p, d) => {
    if (p === 'registry/projects' && d && Array.isArray(d.list) && only.length) return { ...d, list: d.list.filter(x => only.includes(x.id)) };
    if (p === 'registry/prefs' && d && only.length && !only.includes(d.lastProject)) return { ...d, lastProject: only[0] };
    return d;
  };
  const unview = (p, d) => {
    if (p === 'registry/projects' && only.length && D[p] && Array.isArray(d?.list)) {
      const shown = new Set(d.list.map(x => x.id));
      return { ...d, list: d.list.concat(D[p].list.filter(x => !only.includes(x.id) && !shown.has(x.id))) };
    }
    return d;
  };

  const kids = p => Object.keys(D).filter(k => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'));
  const snapDoc = p => ({ exists: p in D, id: p.split('/').pop(), data: () => view(p, D[p]), metadata: { fromCache: false } });
  const snapCol = p => { const docs = kids(p).map(k => ({ id: k.split('/').pop(), exists: true, data: () => D[k] })); return { docs, size: docs.length, empty: !docs.length, forEach: f => docs.forEach(f), metadata: { fromCache: false } }; };
  const fire = () => subs.forEach(s => { try { s(); } catch (e) { console.error(e); } });

  const ready = fetch('/api/cdb').then(r => r.json()).then(r => { D = r.docs || {}; v = r.v; });
  async function poll() {
    try { const r = await fetch('/api/cdb?since=' + v).then(r => r.json()); if (r.docs) { D = r.docs; v = r.v; fire(); } } catch {}
    setTimeout(poll, 2000);
  }
  ready.then(() => setTimeout(poll, 2000));

  const watch = fn => { subs.add(fn); ready.then(fn); return () => subs.delete(fn); };
  const doc = p => ({
    get: async () => { await ready; return snapDoc(p); },
    set: async (d, o) => { await ready; d = unview(p, d); const merge = !!(o && o.merge); D[p] = merge ? { ...(D[p] || {}), ...d } : d; fire(); const r = await post('/api/cdb/set', { path: p, data: d, merge }); v = r.v; },
    update: async d => { await ready; D[p] = { ...(D[p] || {}), ...d }; fire(); const r = await post('/api/cdb/set', { path: p, data: d, merge: true }); v = r.v; },
    onSnapshot: (fn, err) => watch(() => fn(snapDoc(p))),
  });
  const collection = p => {
    const c = {
      get: async () => { await ready; return snapCol(p); },
      add: async d => { await ready; const r = await post('/api/cdb/add', { path: p, data: d }); D[p + '/' + r.id] = d; v = r.v; fire(); return { id: r.id }; },
      doc: id => doc(p + '/' + id),
      onSnapshot: (fn, err) => watch(() => fn(snapCol(p))),
      orderBy: () => c, limit: () => c, where: () => c,
    };
    return c;
  };
  // Talk to Claude: sample() goes to HQ, which asks Claude on this Mac (read only, no tools)
  const sample = async (messages, opts) => {
    const r = await fetch('/api/client/sample', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages }), signal: opts && opts.signal })
      .catch(e => { throw Object.assign(new Error('x'), { code: e && e.name === 'AbortError' ? 'cancelled' : 'error' }); });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error('x'), { code: b.code || 'error' });
    opts && opts.onText && opts.onText({ text: b.text });
    return { text: b.text };
  };
  window.claude = { use: async k => k === 'db' ? { doc, collection } : k === 'sample' ? sample : null };
  window.__hqClient = { only, theme };
})();
