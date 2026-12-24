// Videos in Pages (the owner 12-22, via HANDOFF: "search 'HQ tour' and it would return me a card just like the rest of the pages").
// Finished videos in the folders listed in data/library.json show in Pages under Videos, with a cover, searchable, and play on the Mac
// and on the phone. The files never move: archived ones stay findable. Working files (build/out folders, names without a space) are left out.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
let DATA = '', HOME = '', FF = '', CL = null, THUMBS = '', thumbName = x => x, broadcast = () => {}, log = () => {};
const VID = /\.(mp4|m4v|mov|webm)$/i, SKIP = /^(build|out|tmp|temp|frames|cache|parts|segments|look|node_modules|jobs|old-versions|renders?)$/i;
// where a video belongs when its folder doesn't say: by words in its name and folders
const GUESS = [[/golf/i, 'golf-tournament-planning'], [/raceway|\brace\b|day \d+ voiced/i, 'raceway'], [/dayjob/i, 'dayjob'], [/sideshow|timp/i, 'sideshow'], [/hq tour|handoff|harvey|invoice chaser|week of content|\bad \d/i, 'handoff']];
const SEED = [
  { dir: '~/Bizapp/Media', project: 'handoff' },
  { dir: '~/Notes/HQ/Ventures/CONTENT VIDEOS', project: 'auto' },
  { dir: '~/Desktop/Right Now', project: 'auto' },
  { dir: '~/Notes/HQ/Archive/Right Now', project: 'auto', label: 'Archive' },
];
export function init(o) { ({ DATA, HOME, FF, CL, THUMBS, thumbName, broadcast, log } = o); }
const FILE = () => path.join(DATA, 'library.json');
const tilde = f => f.replace(/^~(?=\/)/, HOME);
export function folders() {
  try { const l = JSON.parse(fs.readFileSync(FILE(), 'utf8')); if (Array.isArray(l)) return l; } catch {}
  try { fs.writeFileSync(FILE(), JSON.stringify(SEED, null, 1)); } catch {} return SEED;
}
function walk(dir, depth, out) {
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth < 5 && !SKIP.test(e.name)) walk(f, depth + 1, out); }
    else if (VID.test(e.name) && e.name.includes(' ') && out.length < 1500) out.push(f);
  }
}
let cache = { at: 0, list: [], byId: new Map() };
export function list() {
  if (Date.now() - cache.at < 30000) return cache.list;
  const seen = new Set(), list = [], byId = new Map();
  for (const fo of folders()) {
    const root = tilde(String(fo.dir || '')); if (!root.startsWith(HOME + '/')) continue;
    const files = []; walk(root, 0, files);
    for (const f of files) {
      let st; try { st = fs.statSync(f); } catch { continue; } if (st.size < 50000) continue;
      const name = path.basename(f).replace(VID, ''), dup = name.toLowerCase() + '|' + st.size; if (seen.has(dup)) continue; seen.add(dup); // the same video in two places shows once, the first folder wins
      const rel = path.relative(root, f), project = fo.project && fo.project !== 'auto' ? fo.project : (GUESS.find(([re]) => re.test(rel)) || [])[1] || '';
      if (fo.project === 'auto' && !project) continue; // a folder of everything: only what clearly belongs somewhere
      const id = 'v:' + crypto.createHash('sha1').update(f).digest('hex').slice(0, 16), up = path.basename(path.dirname(f));
      const x = { id, kind: 'videos', video: true, title: name, from: fo.label || (path.dirname(f) === root ? path.basename(root) : up), project, at: st.mtimeMs, url: '/libview/' + id, phoneUrl: '/libview/' + id, file: f };
      list.push(x); byId.set(id, x);
    }
  }
  list.sort((a, b) => b.at - a.at);
  cache = { at: Date.now(), list, byId }; covers(list); return list;
}
export const find = id => { if (!cache.byId.has(id)) { cache.at = 0; list(); } return cache.byId.get(id) || null; };
// a cover picture for each, one at a time, from about two seconds in
const want = []; let making = false;
function covers(l) {
  if (!FF) return;
  for (const x of l) { const t = path.join(THUMBS, thumbName(x.id)); let st = null; try { st = fs.statSync(t); } catch {} if ((!st || st.mtimeMs < x.at - 1000) && !want.includes(x)) want.push(x); }
  next();
}
function next() {
  if (making || !want.length) return; const x = want.shift(); making = true;
  const out = path.join(THUMBS, thumbName(x.id)), part = out + '.part.jpg';
  const p = spawn(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '2', '-i', x.file, '-frames:v', '1', '-vf', 'scale=900:-2', '-q:v', '5', part], { stdio: 'ignore' });
  const t = setTimeout(() => p.kill('SIGKILL'), 30000);
  const end = ok => { clearTimeout(t); try { if (ok && fs.statSync(part).size > 2000) { fs.renameSync(part, out); broadcast('thumb', { id: x.id }); } else fs.unlinkSync(part); } catch {} making = false; setTimeout(next, 150); };
  p.on('error', () => end(false)); p.on('close', c => end(c === 0));
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// the player page: the Mac plays the file itself; the phone plays a small copy HQ makes once (it waits for it the first time)
export function view(id, phone) {
  const x = find(id); if (!x || !fs.existsSync(x.file)) return null;
  const k = CL.key(x.file), base = `/api/media?path=${encodeURIComponent(x.file)}&k=${k}`, h = phone ? CL.have(x.file) : null;
  if (phone && !h.clip) CL.make(x.file);
  const src = !phone ? base : h.clip ? base + '&clip=1' : '', poster = `/thumbs/${thumbName(id)}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(x.title)}</title><style>
html,body{margin:0;height:100%;background:#0b0e16;color:#e8ebf2;font:15px -apple-system,system-ui,sans-serif}main{height:100%;display:flex;flex-direction:column;gap:12px;padding:18px;box-sizing:border-box}
video{flex:1;min-height:0;width:100%;background:#000;border-radius:14px;object-fit:contain}.bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.bar b{font-weight:600;font-size:16px}.bar small{color:#8b93a7}
button{margin-left:auto;border:1px solid #2a3140;background:#161b26;color:#e8ebf2;border-radius:10px;padding:7px 12px;font:500 13px inherit;cursor:pointer}#wait{color:#f5b343}</style></head><body><main>
<video id="v" controls playsinline preload="metadata" poster="${poster}"${src ? ` src="${src}"` : ''}></video>
<div class="bar"><b>${esc(x.title)}</b><small>${esc(x.from)} · ${esc(path.dirname(x.file).replace(HOME, '~'))}</small>${phone ? '' : '<button id="rv">Show in Finder</button>'}</div>
${phone && !src ? '<p id="wait">Getting a phone copy ready. Long videos take a few minutes the first time; it starts by itself.</p>' : ''}
</main><script>
${phone && !src ? `const t=setInterval(async()=>{try{const j=await (await fetch(${JSON.stringify(base + '&clip=1&info=1')})).json();if(j.ready){clearInterval(t);document.getElementById('v').src=${JSON.stringify(base + '&clip=1')};document.getElementById('wait').remove();}else if(j.failed){clearInterval(t);document.getElementById('wait').textContent='The phone copy could not be made. It plays on the Mac.';}}catch{}},5000);` : ''}
const rv=document.getElementById('rv');if(rv)rv.onclick=()=>fetch('/api/libreveal',{method:'POST',headers:{'x-hq':'1','content-type':'application/json'},body:JSON.stringify({id:${JSON.stringify(id)}})});
</script></body></html>`;
}
export function reveal(id) { const x = find(id); if (!x) return false; if (!process.env.HQ_TEST_COPY) spawn('/usr/bin/open', ['-R', x.file], { stdio: 'ignore' }).on('error', () => {}); return true; }
