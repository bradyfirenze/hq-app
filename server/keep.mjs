// Chats that keep going when HQ restarts (the owner 12-13: "in Loya a restart doesn't stop chats").
// Each chat's Claude runs on its own (its own process group), reads what HQ says from a pipe file and writes what it says
// to a log file, both in data/run. If HQ stops, Claude keeps working and keeps writing. When HQ comes back it finds the
// ones still alive and reads on from exactly where it stopped, so nothing is lost and nothing is shown twice.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';

let RUN = '';
export const setup = dir => { RUN = dir; fs.mkdirSync(RUN, { recursive: true }); try { fs.chmodSync(RUN, 0o700); } catch {} }; // HQ's file mask would leave a folder you can't enter
const F = id => { const b = path.join(RUN, String(id).replace(/[^\w.-]/g, '_')); return { in: b + '.in', out: b + '.out', err: b + '.err', meta: b + '.json' }; };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// a pid can be reused by something else after a reboot: only a Claude chat counts
const isChat = pid => { try { return /stream-json/.test(execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { timeout: 3000 }).toString()); } catch { return false; } };
const rm = f => { try { fs.unlinkSync(f); } catch {} };

// reads a growing file and hands on whole lines only, remembering the byte just after the last whole line
class Tail extends EventEmitter {
  constructor(file, at) { super(); this.file = file; this.pos = at || 0; this.done = at || 0; this.part = Buffer.alloc(0); }
  read() {
    let fd = null;
    try {
      fd = fs.openSync(this.file, 'r'); const size = fs.fstatSync(fd).size; let text = '';
      while (this.pos < size) {
        const b = Buffer.alloc(Math.min(size - this.pos, 1 << 20)), got = fs.readSync(fd, b, 0, b.length, this.pos); if (!got) break;
        this.pos += got; this.part = this.part.length ? Buffer.concat([this.part, b.subarray(0, got)]) : b.subarray(0, got);
        const i = this.part.lastIndexOf(10); if (i < 0) continue;
        text += this.part.subarray(0, i + 1).toString('utf8'); this.done += i + 1; this.part = this.part.subarray(i + 1);
      }
      if (text) this.emit('data', text);
    } catch {} finally { if (fd !== null) try { fs.closeSync(fd); } catch {} }
  }
}

// looks like a child process to the rest of HQ: pid, stdin.write/end, stdout/stderr 'data', kill(), 'exit'
class Kept extends EventEmitter {
  constructor(id, pid, child, at = {}) {
    super(); this.id = id; this.pid = pid; this.kept = true; this.f = F(id); this.over = false;
    this.stdout = new Tail(this.f.out, at.out); this.stderr = new Tail(this.f.err, at.err);
    this.chain = Promise.resolve(); this.wfd = null;
    this.stdin = { write: s => this.write(s), end: () => {} };
    const tick = () => { this.stdout.read(); this.stderr.read(); };
    try { this.watch = fs.watch(this.f.out, tick); } catch {}
    this.info = () => ({}); let saved = -1, n = 0;
    this.timer = setInterval(() => { tick(); if (!child && !alive(this.pid)) return this.finish(0); if (++n % 8 === 0 && saved !== this.stdout.done) { saved = this.stdout.done; this.save(this.info()); } }, 600); // saved every few seconds too, in case HQ crashes
    if (child) child.on('exit', (code, sig) => this.finish(code ?? (sig === 'SIGTERM' ? 143 : 1)));
    setImmediate(tick);
  }
  write(s) {
    if (this.over) return;
    let buf = Buffer.from(String(s));
    this.chain = this.chain.then(() => new Promise(done => {
      // read-write: never blocks on open, and never closes Claude's side. Non-blocking too (Dec 14): a blocking write into a full
      // pipe (Claude froze and stopped reading) plus closing that pipe when the chat ended locked HQ for good, even kill -9 failed
      try { if (this.wfd === null) this.wfd = fs.openSync(this.f.in, fs.constants.O_RDWR | fs.constants.O_NONBLOCK); } catch { return done(); }
      const go = () => {
        if (this.over || this.wfd === null || !buf.length) return done();
        fs.write(this.wfd, buf, 0, buf.length, null, (e, n) => {
          if (e && e.code !== 'EAGAIN') return done();
          if (n) buf = buf.subarray(n);
          buf.length ? setTimeout(go, e ? 250 : 0) : done(); // pipe full: wait for Claude to read, try again
        });
      };
      go();
    }));
  }
  kill(sig = 'SIGTERM') { try { process.kill(-this.pid, sig); } catch { try { process.kill(this.pid, sig); } catch {} } } // its whole group: its tool helpers go too
  finish(code) {
    if (this.over) return; this.over = true;
    this.stdout.read(); this.stderr.read(); clearInterval(this.timer); try { this.watch?.close(); } catch {}
    if (this.wfd !== null) { const w = this.wfd; this.wfd = null; fs.close(w, () => {}); }
    for (const f of Object.values(this.f)) rm(f);
    this.emit('exit', code);
  }
  // what HQ needs to pick this chat back up after a restart
  save(extra) { if (this.over) return; try { fs.writeFileSync(this.f.meta, JSON.stringify({ id: this.id, pid: this.pid, out: this.stdout.done, err: this.stderr.done, at: Date.now(), ...extra })); } catch {} }
}

export function launch(id, bin, argv, opts) {
  const f = F(id); for (const x of Object.values(f)) rm(x);
  spawnSync('/usr/bin/mkfifo', ['-m', '600', f.in]);
  const inFd = fs.openSync(f.in, fs.constants.O_RDWR), outFd = fs.openSync(f.out, 'w', 0o600), errFd = fs.openSync(f.err, 'w', 0o600);
  let child;
  try { child = spawn(bin, argv, { ...opts, detached: true, stdio: [inFd, outFd, errFd] }); }
  finally { for (const x of [inFd, outFd, errFd]) try { fs.closeSync(x); } catch {} }
  const k = new Kept(id, child.pid, child);
  child.on('error', () => k.finish(1));
  k.save({});
  return k;
}

// after a restart: every chat that was running, alive or not
export function leftovers() {
  const out = [];
  let names = []; try { names = fs.readdirSync(RUN).filter(n => n.endsWith('.json')); } catch {}
  for (const n of names) {
    let m; try { m = JSON.parse(fs.readFileSync(path.join(RUN, n), 'utf8')); } catch { continue; }
    if (!m?.id || !m.pid) continue;
    out.push({ ...m, alive: alive(m.pid) && isChat(m.pid) });
  }
  return out;
}
// questions a chat is still paused on: asked in the part HQ already read, with no answer, cancel or result since
export function openAsks(m) {
  const open = new Map(); let text = '';
  try { const fd = fs.openSync(F(m.id).out, 'r'); try { const b = Buffer.alloc(Math.min(m.out || 0, fs.fstatSync(fd).size)); fs.readSync(fd, b, 0, b.length, 0); text = b.toString('utf8'); } finally { fs.closeSync(fd); } } catch { return []; }
  for (const l of text.split('\n')) {
    if (!/control_request|control_cancel_request|tool_result/.test(l)) continue;
    let d; try { d = JSON.parse(l); } catch { continue; }
    if (d.type === 'control_request' && d.request?.subtype === 'can_use_tool') open.set(d.request_id, d.request);
    else if (d.type === 'control_cancel_request') open.delete(d.request_id);
    else if (d.type === 'user' && Array.isArray(d.message?.content)) for (const c of d.message.content) if (c.type === 'tool_result') for (const [k, q] of open) if (q.tool_use_id === c.tool_use_id) open.delete(k);
  }
  return [...open].filter(([k]) => m.said ? !m.said.includes(k) : m.status === 'waiting').map(([requestId, q]) => ({ requestId, ...q }));
}
export const attach = m => new Kept(m.id, m.pid, null, { out: m.out, err: m.err });
export function clear(m) { if (m.alive) try { process.kill(-m.pid, 'SIGTERM'); } catch { try { process.kill(m.pid, 'SIGTERM'); } catch {} } for (const f of Object.values(F(m.id))) rm(f); }
