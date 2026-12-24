// Apps: every app, dashboard and claude.ai artifact the owner has built, in one place.
// Found three ways: claude.ai pages the owner's Claude Code chats published, apps on this Mac
// (a folder with a "Start …"/"Open …" launcher, or a README that names a localhost port),
// and ones added by hand or by a chat (`hq app add`). Kept in data/apps.json; nothing found is ever deleted, only hidden.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const HOME = os.homedir();
const DESK = path.join(HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions');
let FILE = '';
export function init(dataDir) { FILE = path.join(dataDir, 'apps.json'); }
const blank = () => ({ items: [], hidden: [], pinned: [], names: {}, used: {}, sections: {}, areaMap: {} });
const db = () => { try { return { ...blank(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return blank(); } };
const save = d => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(d, null, 1)); fs.renameSync(FILE + '.tmp', FILE); };
const ls = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const hid = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);
const artId = u => (String(u).match(/claude\.ai\/(?:public\/)?artifacts?\/([\w-]+)/) || [])[1];

// ---------- 1. claude.ai pages from the owner's Claude Code chats ----------
let ART = null, artAt = 0;
function artifacts() {
  if (ART && Date.now() - artAt < 60000) return ART;
  const m = new Map();
  for (const a of ls(DESK)) for (const b of ls(path.join(DESK, a.name))) for (const f of ls(path.join(DESK, a.name, b.name))) {
    if (!/^local_.*\.json$/.test(f.name)) continue;
    let d; try { d = JSON.parse(fs.readFileSync(path.join(DESK, a.name, b.name, f.name), 'utf8')); } catch { continue; }
    for (const x of d.publishedArtifacts || []) {
      const id = artId(x.url); if (!id) continue;
      const at = x.updatedAt || d.lastActivityAt || 0;
      if (!m.has(id) || m.get(id).at < at) m.set(id, { id, kind: 'claude', name: x.title || 'Page', url: x.url, at, from: String(d.title || '').replace(/^\s*\p{Extended_Pictographic}\s*/u, '') });
    }
  }
  ART = m; artAt = Date.now(); return m;
}

// ---------- 2. apps on this Mac ----------
const SKIP = new Set(['node_modules', 'Library', 'Applications', 'Music', 'Movies', 'Pictures', 'Downloads', 'Public', 'opt', 'go', 'dist', 'build', 'venv', '__pycache__', 'Sample Libraries', 'Splice', 'Spitfire', 'site-packages', 'Pods', 'DerivedData']);
const skipDir = n => n.startsWith('.') || SKIP.has(n) || /^(Dropbox|OneDrive|iCloud Drive|Creative Cloud)/.test(n);
const LAUNCH = /^(start|open|launch|run)\s+(.+)\.command$/i;
let LOC = null, locAt = 0;
function portIn(dir, extra = '') {
  const txt = extra + ['README.md', 'README.txt', 'readme.md', 'server.mjs', 'server.js', 'serve.js', 'vite.config.ts', 'package.json'].map(f => read(path.join(dir, f)).slice(0, 40000)).join('\n');
  const m = txt.match(/(?:localhost|127\.0\.0\.1):(\d{4,5})/) || txt.match(/\bPORT\b[^\d\n]{0,20}(\d{4,5})/);
  return m ? +m[1] : 0;
}
function titleOf(dir) {
  const h = (read(path.join(dir, 'README.md')) || read(path.join(dir, 'README.txt'))).match(/^#\s+(.+)$/m);
  return h ? h[1].replace(/\s*\(.*?\)/g, '').replace(/:.*$/, '').replace(/\s+[—–-]\s+/, ': ').trim() : '';
}
// "Dashboard" alone says little: put the nearest named folder in front ("Raceway Dashboard")
const VAGUE = new Set(['tools', 'apps', 'app', 'src', 'content-studio', 'projects', 'install', 'package']);
const cap = s => s.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
function fuller(name, dir) {
  if (name.trim().split(/\s+/).length > 1) return name;
  for (let d = path.dirname(dir); d.startsWith(HOME) && d !== HOME; d = path.dirname(d)) { const b = path.basename(d); if (!VAGUE.has(b.toLowerCase())) return `${cap(b)} ${name}`; }
  return name;
}
function locals() {
  if (LOC && Date.now() - locAt < 10 * 60000) return LOC;
  const found = new Map();
  const walk = (dir, depth) => {
    if (depth > 6) return;
    const ents = ls(dir);
    const names = new Set(ents.map(e => e.name));
    if (dir !== HOME && !dir.startsWith(path.join(HOME, 'HQ-App'))) {
      const launcher = ents.find(e => e.isFile() && LAUNCH.test(e.name));
      const readme = names.has('README.md') ? 'README.md' : names.has('README.txt') ? 'README.txt' : '';
      const runnable = ['server.mjs', 'server.js', 'serve.js', 'package.json', 'index.html'].some(f => names.has(f));
      const port = (launcher || (readme && runnable)) ? portIn(dir, launcher ? read(path.join(dir, launcher.name)) : '') : 0;
      if (launcher || (readme && runnable && port)) {
        const name = fuller(titleOf(dir) || (launcher ? launcher.name.match(LAUNCH)[2] : cap(path.basename(dir))), dir);
        let at = 0; try { at = fs.statSync(dir).mtimeMs; } catch {}
        found.set(dir, { id: 'l:' + hid(dir), kind: 'local', name, path: dir, launcher: launcher ? path.join(dir, launcher.name) : '', port, url: port ? `http://localhost:${port}` : '', at });
        return;  // an app's own subfolders are part of it
      }
    }
    for (const e of ents) if (e.isDirectory() && !skipDir(e.name)) walk(path.join(dir, e.name), depth + 1);
  };
  walk(HOME, 0);
  // the same app twice (an installer copy): keep the one with the shortest path
  const seen = new Map();
  for (const [dir, a] of [...found].sort((x, y) => x[0].length - y[0].length)) { const k = a.name.toLowerCase() + a.port; if (seen.has(k)) found.delete(dir); else seen.set(k, dir); }
  LOC = found; locAt = Date.now(); return found;
}

const up = port => new Promise(ok => { if (!port) return ok(false); const s = net.connect({ port, host: '127.0.0.1' }); const t = setTimeout(() => { s.destroy(); ok(false); }, 300); s.on('connect', () => { clearTimeout(t); s.end(); ok(true); }); s.on('error', () => { clearTimeout(t); ok(false); }); });

// ---------- the list ----------
// areas: [{id, name}] from HQ's folders, to sort each app under the part of life it belongs to
// secs: the sidebar's sections [{id, name, folders: [{project}]}]. An app sits in one of them: where the owner moved it, else the
// section its own name says, else its folder's section (areaMap in apps.json overrides a folder), else '' (Other)
export async function list(areas = [], secs = []) {
  const d = db(), byId = new Map();
  const secIds = new Set(secs.map(s => s.id)), folderSec = {}; for (const s of secs) for (const f of s.folders || []) folderSec[f.project] ??= s.id;
  const sectionOf = (id, name, area) => {
    if (id in d.sections) return secIds.has(d.sections[id]) ? d.sections[id] : '';
    const said = secs.find(s => new RegExp(`(^|[^a-z0-9])${s.name.toLowerCase().replace(/[^a-z0-9 ]/g, '')}([^a-z0-9]|$)`).test(name.toLowerCase()));
    return said?.id || d.areaMap[area] || folderSec[area] || (secIds.has(area) ? area : '');
  };
  for (const a of artifacts().values()) byId.set(a.id, a);
  for (const a of locals().values()) byId.set(a.id, a);
  for (const a of d.items) { const id = a.id; byId.set(id, { ...(byId.get(id) || {}), ...a }); }
  const words = areas.map(a => ({ id: a.id, name: a.name, w: [a.id, ...a.name.toLowerCase().split(/[^a-z0-9]+/)].filter(w => w && w.length > 2) }));
  const out = [];
  for (const a of byId.values()) {
    const hay = `${a.name} ${a.path || ''} ${a.from || ''}`.toLowerCase();
    // the area named deepest in the path wins (~/Work/…/shop/… is Shop)
    let area = a.area || '', best = -1;
    if (!area) for (const x of words) for (const w of x.w) { const i = hay.lastIndexOf(w); if (i > best) { best = i; area = x.id; } }
    out.push({ ...a, name: d.names[a.id] || a.name, area, section: sectionOf(a.id, d.names[a.id] || a.name, area), hidden: d.hidden.includes(a.id), pinned: d.pinned.includes(a.id), usedAt: d.used[a.id] || 0 });
  }
  await Promise.all(out.filter(a => a.kind === 'local').map(async a => { a.running = await up(a.port); }));
  return out.sort((x, y) => (y.pinned - x.pinned) || Math.max(y.usedAt, y.at || 0) - Math.max(x.usedAt, x.at || 0));
}
export function refresh() { ART = null; LOC = null; }

// "https://claude.ai/artifact/…", any https link, or a folder path
export function add({ text, name, area, at }) {
  text = String(text || '').trim(); if (!text) throw new Error('Paste a link or a folder.');
  const d = db(); let it;
  if (/^https?:\/\//i.test(text)) {
    let u; try { u = new URL(text); } catch { throw new Error('That link doesn\'t look right.'); }
    const aid = artId(u.href);
    it = { id: aid || 'u:' + hid(u.href), kind: aid ? 'claude' : 'web', url: u.href, name: String(name || '').trim() || (aid ? 'claude.ai page' : u.hostname.replace(/^www\./, '')), at: +at || Date.now() };
  } else {
    const p = path.resolve(text.replace(/^~(?=\/|$)/, HOME));
    if (fs.existsSync(p) && fs.statSync(p).isFile() && /\.html?$/i.test(p)) { // a page on this Mac: opens in the browser
      const t = (read(p).match(/<title>([^<]*)/i) || [])[1];
      it = { id: 'f:' + hid(p), kind: 'page', path: p, name: String(name || '').trim() || (t || '').trim() || path.basename(p, path.extname(p)), at: +at || fs.statSync(p).mtimeMs };
      if (area) it.area = String(area);
      d.items = d.items.filter(x => x.id !== it.id).concat(it); d.hidden = d.hidden.filter(x => x !== it.id);
      save(d); return it;
    }
    if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new Error('No folder or page there.');
    const launcher = ls(p).find(e => e.isFile() && LAUNCH.test(e.name));
    const port = portIn(p, launcher ? read(path.join(p, launcher.name)) : '');
    it = { id: 'l:' + hid(p), kind: 'local', path: p, launcher: launcher ? path.join(p, launcher.name) : '', port, url: port ? `http://localhost:${port}` : '', name: String(name || '').trim() || titleOf(p) || path.basename(p), at: Date.now() };
  }
  if (area) it.area = String(area);
  d.items = d.items.filter(x => x.id !== it.id).concat(it);
  d.hidden = d.hidden.filter(x => x !== it.id);
  save(d); return it;
}
const flip = (key, id, on) => { const d = db(); d[key] = d[key].filter(x => x !== id); if (on) d[key].push(id); save(d); };
export const hide = (id, on = true) => flip('hidden', id, on);
export const pin = (id, on = true) => flip('pinned', id, on);
export function rename(id, name) { const d = db(); name = String(name || '').trim().slice(0, 80); if (name) d.names[id] = name; else delete d.names[id]; save(d); }
export function setSection(id, section) { const d = db(); d.sections[id] = String(section || ''); save(d); }
export function used(id) { const d = db(); d.used[id] = Date.now(); save(d); }

// open a Mac app: if it's already running, its page; if not, its launcher (it opens in Terminal), then its page
export async function start(id) {
  const a = (await list()).find(x => x.id === id); if (!a || !['local', 'page'].includes(a.kind)) throw new Error('No app like that on this Mac.');
  used(id);
  if (a.kind === 'page') { if (!fs.existsSync(a.path)) throw new Error('That page was moved or deleted.'); spawn('/usr/bin/open', [a.path]); return { url: '', opened: true }; }
  if (a.running) return { url: a.url, started: false };
  if (!a.launcher) { spawn('/usr/bin/open', [a.path]); return { url: '', started: false, folder: true }; }
  spawn('/usr/bin/open', [a.launcher]);
  for (let i = 0; i < 20 && a.port; i++) { await new Promise(r => setTimeout(r, 500)); if (await up(a.port)) return { url: a.url, started: true }; }
  return { url: a.url, started: true, slow: true };
}

export async function folder(id) { const a = (await list()).find(x => x.id === id && (x.kind === 'local' || x.kind === 'page')); if (!a) throw new Error('No app like that on this Mac.'); spawn('/usr/bin/open', a.kind === 'page' ? ['-R', a.path] : [a.path]); return { ok: true }; }

export function promptLine(owner) {
  return `When you build ${owner} an app, dashboard, tool or claude.ai page they will open again, add it to HQ's Apps screen: \`~/HQ-App/bin/hq app add "<link or folder>" --name "<name>"\`. Apps folders with a "Start <Name>.command" launcher are found on their own.`;
}
