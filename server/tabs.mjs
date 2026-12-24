// Tabs: small screens a chat made (one index.html plus a data.json beside it), shown inside HQ.
// The screen runs walled off in a sandboxed frame. Its only calls go to HQ by message:
//   data.get {key}, data.set {key, value}, data.del {key}, data.list, theme
// and HQ keeps them in that folder's data.json, so scripts that fill the file keep working.
// data/tabs.json lists them: [{ id, name, dir, area }]
import fs from 'node:fs';
import path from 'node:path';

// A tab can keep its data somewhere else: "data" is a file, or a name HQ looks up (like the live Decisions file). "ro" means look, never write.
let FILE = '', WHERE = {};
export function init(DATA, where = {}) { WHERE = where; FILE = path.join(DATA, 'tabs.json'); }
export function list() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } }
export function get(id) { return list().find(t => t.id === id) || null; }
export function add({ name, dir, area }) {
  dir = path.resolve(String(dir || ''));
  if (!fs.existsSync(path.join(dir, 'index.html'))) throw new Error('No index.html in that folder.');
  const id = path.basename(dir).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'tab';
  const all = list().filter(t => t.id !== id).concat({ id, name: String(name || id).slice(0, 60), dir, area: area || '' });
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2)); return all.find(t => t.id === id);
}

const dataFile = t => t.data ? (WHERE[t.data] ? WHERE[t.data]() : t.data) : path.join(t.dir, 'data.json');
const load = t => { try { return JSON.parse(fs.readFileSync(dataFile(t), 'utf8')); } catch { return {}; } };
// re-read right before writing, and swap the file in one step, so a script's write a moment ago is never lost
function change(t, fn) {
  const d = load(t); fn(d);
  const tmp = dataFile(t) + '.hq-tmp'; fs.writeFileSync(tmp, JSON.stringify(d)); fs.renameSync(tmp, dataFile(t));
}
export function call(id, op, args = {}) {
  const t = get(id); if (!t) throw new Error('No tab like that.');
  const key = String(args.key || '');
  // "more" lends whole extra files by name, look only (the Bank screen reads MONEY's spend and tax numbers this way, 12-23)
  if (op === 'data.get' && t.more?.[key] && !(key in load(t))) { try { return JSON.parse(fs.readFileSync(t.more[key], 'utf8')); } catch { return null; } }
  if (op === 'data.get') return load(t)[key] ?? null;
  if (op === 'data.list') return [...new Set([...Object.keys(load(t)), ...Object.keys(t.more || {})])];
  if (op === 'theme') return { dark: true };
  if (!key) throw new Error('Needs a key.');
  if (t.ro) throw new Error('This screen is look only.');
  if (op === 'data.set') { change(t, d => { d[key] = args.value; }); return true; }
  if (op === 'data.del') { change(t, d => { delete d[key]; }); return true; }
  throw new Error('Unknown call.');
}
export function frame(id) { const t = get(id); if (!t) return null; try { return fs.readFileSync(path.join(t.dir, 'index.html')); } catch { return null; } }

// the page around the frame: passes the screen's calls to HQ and the answers back
export function host(id) {
  const t = get(id); if (!t) return null;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(t.name)}</title><style>html,body{margin:0;height:100%;background:#141a21}body{box-sizing:border-box;padding-top:env(safe-area-inset-top)}iframe{border:0;width:100%;height:100%;display:block}#bk{position:fixed;left:12px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:9;display:none;padding:9px 14px;border-radius:99px;background:rgba(16,18,22,.92);border:1px solid rgba(255,255,255,.16);color:#3cc5f7;font:600 14px -apple-system,system-ui,sans-serif;text-decoration:none;backdrop-filter:blur(8px)}</style></head>
<body><a id="bk" href="/">‹ HQ</a><script>if(/[?&]back=1/.test(location.search))document.getElementById("bk").style.display="block"</script><iframe id="f" allow="clipboard-write" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms" src="/tab/${encodeURIComponent(t.id)}/frame"></iframe>
<script>
const f = document.getElementById('f'), id = ${JSON.stringify(t.id)};
addEventListener('message', async e => {
  if (e.source !== f.contentWindow || !e.data || !e.data.nt) return;
  const { nt, op, args } = e.data; let out;
  try {
    const r = await fetch('/api/tab/' + encodeURIComponent(id), { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify({ op, args }) });
    const j = await r.json(); out = j.error ? { nt, error: j.error } : { nt, value: j.value };
  } catch (err) { out = { nt, error: String(err.message || err) }; }
  f.contentWindow.postMessage(out, '*');
});
</script></body></html>`;
}
