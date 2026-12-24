// Mac Control: the phone sees this Mac's screen and sends taps and typing back.
// Off until the owner turns it on at the Mac. Only the paired phone may look or touch, never this Mac's own programs or chats.
// The helper app (mac/control.swift) does the work; it connects here over a private socket file, so nothing new is open to the network.
import fs from 'node:fs';
import * as SV from './safe.mjs'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { spawn, execFile } from 'node:child_process'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const HOME = os.homedir(), APP = path.join(HOME, 'Applications', 'HQ Mac Control.app');
let FILE = '', SOCK = '', srv = null, sock = null, st = null, log = () => {}, on = false, idn = 0, lastOpen = 0;
const waits = new Map(); let eye = null, quitOld = false; // eye: the phone looking right now, over the live link
export function init(dataDir, port, logger) {
  FILE = path.join(dataDir, 'mac-control.json'); ICONS = path.join(dataDir, 'mac-icons'); SOCK = path.join(os.tmpdir(), `hq-mac-${port}.sock`); log = logger || log;
  try { on = JSON.parse(fs.readFileSync(FILE, 'utf8')).on === true; } catch {}
  if (on) listen();
}
function listen() {
  if (srv) return;
  try { fs.unlinkSync(SOCK); } catch {}
  const old = process.umask(0o177); // only this Mac user can touch the socket
  srv = net.createServer(c => {
    if (sock) sock.destroy(); sock = c; let buf = Buffer.alloc(0);
    c.on('data', d => { buf = buf.length ? Buffer.concat([buf, d]) : d;
      while (buf.length >= 5) { const n = buf.readUInt32BE(0); if (n > 3e7) return c.destroy(); if (buf.length < 4 + n) break; got(buf[4], buf.subarray(5, 4 + n)); buf = buf.subarray(4 + n); } });
    c.on('error', () => {}); c.on('close', () => { if (sock === c) { sock = null; st = null; for (const w of waits.values()) w({ none: true }); waits.clear(); eye?.end('helper'); } });
  });
  srv.on('error', e => { log('mac control', e.message); srv = null; });
  srv.listen(SOCK, () => process.umask(old)); setTimeout(() => process.umask(old), 50);
}
function got(type, d) {
  if (type === 71) { if (eye && d.readUInt32BE(0) === eye.id) eye.send(2, d.subarray(4)); return; }
  if (type === 70) { const id = d.readUInt32BE(0), w = waits.get(id); if (w) { waits.delete(id); w({ seq: d.readUInt32BE(4), rect: [8, 12, 16, 20].map(o => d.readFloatBE(o)), jpg: Buffer.from(d.subarray(24)) }); } return; }
  let o; try { o = JSON.parse(d.toString()); } catch { return; }
  if (o.status && (o.v || 1) < 3 && !quitOld) { quitOld = true; lastOpen = 0; return send({ t: 'quit' }); } // an older helper: let it go, the new one opens on the next look
  if (o.status) { st = { v: o.v || 1, screen: o.screen, ax: o.ax, displays: o.displays }; eye?.status(); }
  if (o.live !== undefined && eye?.id === o.live) eye.end('error', o.error);
  if (o.none !== undefined) { const w = waits.get(o.none); if (w) { waits.delete(o.none); w({ none: true, error: o.error }); } }
  if (o.off) set(false);
  if (o.did) log('mac control test', JSON.stringify(o.did));
}
const send = o => { if (sock) sock.write(JSON.stringify(o) + '\n'); };
function wake() { if (sock || !fs.existsSync(APP) || Date.now() - lastOpen < 4000 || process.env.HQ_MACTEST) return; lastOpen = Date.now(); listen(); spawn('/usr/bin/open', ['-g', APP, '--args', '--sock', SOCK], { stdio: 'ignore' }).on('error', () => {}); }
async function ready(ms = 6000) { listen(); wake(); const t = Date.now(); while (!(sock && st) && Date.now() - t < ms) await new Promise(r => setTimeout(r, 100)); return !!(sock && st); }
export const state = () => ({ on, built: fs.existsSync(APP), connected: !!sock, screen: !!st?.screen, ax: !!st?.ax, displays: st?.displays || [] });
export async function set(v) { // the Mac only
  on = !!v; fs.writeFileSync(FILE, JSON.stringify({ on }));
  log('mac control', on ? 'on' : 'off'); if (!on) eye?.end('off');
  if (on) { if (await ready()) { send({ t: 'ask' }); await new Promise(r => setTimeout(r, 300)); } } else send({ t: 'quit' });
  return state();
}
export async function check() { if (on) await ready(2500); send({ t: 'status' }); await new Promise(r => setTimeout(r, 120)); return state(); }
export function ask() { send({ t: 'ask' }); }
const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export async function frame(url, req, res) {
  const bad = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (!on) return bad(409, { why: 'off' });
  if (!await ready()) return bad(409, { why: fs.existsSync(APP) ? 'helper' : 'missing' });
  if (!st.screen) return bad(409, { why: 'screen' });
  const g = k => url.searchParams.get(k), id = ++idn;
  const r = (g('r') || '0,0,1,1').split(',').map(x => num(x, 0, 0, 1));
  const reply = await new Promise(done => { waits.set(id, done);
    res.on('close', () => { if (waits.delete(id)) { send({ t: 'cancel', id }); done(null); } });
    setTimeout(() => { if (waits.delete(id)) { send({ t: 'cancel', id }); done({ none: true }); } }, 10000);
    send({ t: 'frame', id, after: num(g('after'), 0, 0, 4e9), d: num(g('d'), 0, 0, 7), r: r.length === 4 && r[2] > .02 && r[3] > .02 ? r : [0, 0, 1, 1], px: num(g('px'), 1200, 200, 2600), q: num(g('q'), .5, .2, .9) }); });
  if (!reply || res.destroyed) return;
  if (reply.error) return bad(409, { why: 'error', error: reply.error });
  if (reply.none) { res.writeHead(204); return res.end(); }
  const d = st?.displays?.[num(g('d'), 0, 0, 7)] || st?.displays?.[0] || { w: 16, h: 10 };
  res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'content-length': reply.jpg.length, 'x-seq': reply.seq, 'x-rect': reply.rect.join(','), 'x-size': `${d.w},${d.h}`, 'x-ax': st?.ax ? 1 : 0, 'x-n': st?.displays?.length || 1 });
  res.end(reply.jpg);
}
// ---------- apps: what is in the owner's Dock, what is running, and everything installed ----------
let APPS = { at: 0, list: [] }, ICONS = '';
const run = (cmd, args, ms = 5000) => new Promise(r => execFile(cmd, args, { timeout: ms, maxBuffer: 8e6 }, (e, out) => r(e ? '' : String(out))));
function scan() {
  if (Date.now() - APPS.at < 120000) return APPS.list;
  const out = [], add = f => out.push({ id: crypto.createHash('sha1').update(f).digest('hex').slice(0, 14), name: path.basename(f, '.app'), path: f });
  const look = (dir, deep) => { let l = []; try { l = fs.readdirSync(dir, { withFileTypes: true }); } catch {} for (const e of l) { if (e.name.startsWith('.')) continue; const f = path.join(dir, e.name); if (e.name.endsWith('.app')) add(f); else if (deep && e.isDirectory()) look(f, deep - 1); } };
  look('/Applications', 2); look('/System/Applications', 1); look(path.join(HOME, 'Applications'), 1); add('/System/Library/CoreServices/Finder.app');
  if (!out.some(a => a.name === 'Safari') && fs.existsSync('/Applications/Safari.app')) add('/Applications/Safari.app');
  const seen = new Set(); APPS = { at: Date.now(), list: out.filter(a => a.name !== 'HQ Mac Control' && !/uninstall|helper|agent$|cleanup|dialog$|updater|audioserver|GCClient/i.test(a.name) && !seen.has(a.path) && seen.add(a.path)).sort((a, b) => a.name.localeCompare(b.name)) };
  return APPS.list;
}
export async function apps() {
  if (!on) return { apps: [] };
  const list = scan(), by = new Map(list.map(a => [a.path, a]));
  const dock = (await run('/usr/bin/defaults', ['read', 'com.apple.dock', 'persistent-apps'])).match(/"_CFURLString" = "file:[^"]+"/g) || [];
  const dockIds = dock.map(x => { try { return by.get(fileURLToPath(x.slice(x.indexOf('file:'), -1)).replace(/\/$/, ''))?.id; } catch { return null; } }).filter(Boolean);
  const ls = await run('/bin/ps', ['-axo', 'comm=']), live = list.filter(a => ls.includes(a.path + '/Contents/MacOS/')).map(a => a.id);
  const finder = list.find(a => a.name === 'Finder')?.id;
  return { dock: [...new Set([finder, ...dockIds].filter(Boolean))], live, apps: list.map(({ id, name }) => ({ id, name })) };
}
export async function openApp(id) { // only something on the list above, and only by its id
  if (!on) return { ok: false }; const a = scan().find(x => x.id === id); if (!a) return { ok: false };
  if (process.env.HQ_MACTEST) { log('mac control test open', a.name); return { ok: true }; }
  await run('/usr/bin/open', ['-a', a.path], 10000); return { ok: true };
}
export async function icon(id, res) {
  const a = on && scan().find(x => x.id === id); if (!a) { res.writeHead(404); return res.end(); }
  const f = path.join(ICONS, id + '.png');
  if (!fs.existsSync(f)) { fs.mkdirSync(ICONS, { recursive: true }); await run(path.join(APP, 'Contents/MacOS/HQ Mac Control'), ['--icon', a.path, f], 8000); }
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=604800' }); SV.pipe(res, f);
}
// ---------- the live link: one open line (a WebSocket) that carries the picture down and taps up ----------
// server.mjs has already checked that this is the paired phone. Only one phone looks at a time; a newer look replaces an older one.
export async function live(req, s, head) {
  const key = req.headers['sec-websocket-key']; if (!key || req.headers['sec-websocket-version'] !== '13') return s.destroy();
  s.on('error', () => {}); s.setNoDelay(true); s.setTimeout(0);
  s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  const me = { id: ++idn, heard: Date.now(), gone: false,
    send(op, d) { if (s.destroyed || me.gone) return; const n = d.length, h = n < 126 ? Buffer.from([128 | op, n]) : n < 65536 ? Buffer.from([128 | op, 126, n >> 8, n & 255]) : Buffer.alloc(10); if (n >= 65536) { h[0] = 128 | op; h[1] = 127; h.writeUInt32BE(n, 6); } s.cork(); s.write(h); s.write(d); s.uncork(); },
    say(o) { me.send(1, Buffer.from(JSON.stringify(o))); },
    status() { if (st) me.say({ t: 'st', ax: !!st.ax, displays: st.displays || [] }); },
    end(why, error) { if (me.gone) return; if (why) me.say({ t: 'end', why, error }); me.send(8, Buffer.alloc(0)); me.gone = true; s.end(); setTimeout(() => s.destroy(), 1000).unref(); clearInterval(dog); if (eye === me) { eye = null; send({ t: 'leave', id: me.id }); } } }; // leave also lets go of a held mouse button
  const dog = setInterval(() => { if (Date.now() - me.heard > 10000) { log('mac control: phone went quiet'); me.end(); s.destroy(); } }, 2500);
  s.on('close', () => { if (!me.gone) log('mac control: line closed'); me.end(); }); s.on('end', () => me.end());
  const wants = []; let open = false, buf = Buffer.alloc(0);
  const heard = o => {
    if (o.t === 'ping') return me.say({ t: 'pong', c: num(o.c, 0, 0, 1e15) });
    if (eye !== me) return;
    if (o.t === 'ack') send({ t: 'ack', id: me.id, n: num(o.n, 0, 0, 4e9) });
    else if (o.t === 'in') input(o);
    else if (o.t === 'view') { const r = (Array.isArray(o.r) ? o.r : []).map(x => num(x, 0, 0, 1)); send({ t: 'live', id: me.id, ep: num(o.ep, 0, 0, 4e9), d: num(o.d, 0, 0, 7), r: r.length === 4 && r[2] > .02 && r[3] > .02 ? r : [0, 0, 1, 1], px: num(o.px, 1200, 200, 2600) }); }
  };
  const take = d => {
    buf = buf.length ? Buffer.concat([buf, d]) : d; me.heard = Date.now();
    while (buf.length >= 6 && !me.gone) {
      const op = buf[0] & 15; let n = buf[1] & 127, at = 2; const huge = n === 127; if (n === 126) { if (buf.length < 8) return; n = buf.readUInt16BE(2); at = 4; }
      if (huge || !(buf[0] & 128) || !(buf[1] & 128)) { log('mac control: odd message from the phone', op, n); me.end(); return s.destroy(); } // nothing the phone sends is that big, split or bare
      if (buf.length < at + 4 + n) return;
      const m = buf.subarray(at, at + 4), b = Buffer.from(buf.subarray(at + 4, at + 4 + n)); for (let i = 0; i < n; i++) b[i] ^= m[i & 3]; buf = buf.subarray(at + 4 + n);
      if (op === 8) { log('mac control: phone closed it', b.length > 1 ? b.readUInt16BE(0) : ''); return me.end(); } if (op === 9) { me.send(10, b.subarray(0, 125)); continue; } if (op !== 1) continue;
      let o; try { o = JSON.parse(b.toString()); } catch { continue; } if (!o || typeof o !== 'object') continue;
      if (open || o.t === 'ping') heard(o); else if (wants.length < 50) wants.push(o);
    }
  };
  s.on('data', take); if (head?.length) take(head);
  if (!on) return me.end('off');
  if (!await ready()) return me.end(fs.existsSync(APP) ? 'helper' : 'missing');
  if (me.gone) return; if (!st.screen) return me.end('screen'); if (st.v < 3) return me.end('old');
  if (eye) eye.end('moved'); eye = me; open = true; me.status(); for (const o of wants) if (o.t !== 'in') heard(o); // taps made before the line was open are not replayed
}
const KINDS = ['dock', 'move', 'click', 'down', 'drag', 'up', 'scroll', 'key', 'text'];
export function input(body) {
  if (!on || !sock) return { ok: false };
  send({ t: 'in', d: num(body.d, 0, 0, 7), e: (Array.isArray(body.e) ? body.e : []).filter(x => x && KINDS.includes(x.k)).slice(0, 200) });
  return { ok: !!st?.ax };
}
