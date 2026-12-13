// The week report's numbers. Reads Claude Code's own transcripts on this Mac (read only, nothing leaves it), remembers
// how far it got in each file, and writes one small file per week. Run as a child: node server/week.mjs <dataDir>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const DATA = process.argv[2], OUT = path.join(DATA, 'weeks'), CACHE = path.join(OUT, 'cache.json');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.join(os.homedir(), '.claude', 'projects');
export const monday = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d; };
const from = monday(Date.now()); from.setDate(from.getDate() - 14); const SINCE = +from;
let C = { v: 1, files: {}, s: {}, days: {}, ids: [] };
try { const x = JSON.parse(fs.readFileSync(CACHE, 'utf8')); if (x.v === 1) C = x; } catch {}
const ids = new Set(C.ids);
const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const day = t => (C.days[dayKey(t)] ||= { tokens: 0, helpers: 0, timers: 0, web: 0, saves: 0, edits: 0, you: 0, auto: 0 });
const minute = (sid, t) => { const m = Math.floor(t / 60000), s = (C.s[sid] ||= {}); return (s[m] ||= [0]); };
function line(sid, buf, st, side) {
  const head = buf.subarray(0, 24).toString('latin1');
  if (head.startsWith('{"type":"api-') || head.startsWith('{"type":"file-') || head.startsWith('{"type":"data-')) return;
  const asst = buf.includes('"type":"assistant"'), user = !asst && buf.includes('"type":"user"'); if (!asst && !user) return;
  const ti = buf.lastIndexOf('"timestamp":"'); if (ti < 0 || !(Date.parse(buf.subarray(ti + 13, ti + 37).toString('latin1')) >= SINCE)) return;
  const big = buf.length > 400000, txt = big ? buf.subarray(0, 4000).toString() + '\u0000' + buf.subarray(-8000).toString() : buf.toString();
  let o = null; if (!big) try { o = JSON.parse(txt); } catch { return; }
  if (o && o.type !== 'assistant' && o.type !== 'user') return;
  const t = Date.parse(o ? o.timestamp : buf.subarray(ti + 13, ti + 37).toString('latin1')); if (!(t >= SINCE)) return;
  const id = o ? o.uuid : (txt.match(/.*"uuid":"([^"]+)"/s) || [])[1];
  if (id) { if (ids.has(id)) return; ids.add(id); }
  const result = user && buf.includes('tool_use_id'), work = asst || result;
  if (work) { if (st.last && t > st.last && t - st.last < 10 * 60000) for (let m = st.last; m < t; m += 60000) minute(sid, m); minute(sid, t); }
  st.last = t;
  const D = day(t);
  if (user && !result && !side && o && !o.isMeta) { const k = o.origin?.kind || o.turnOrigin; if (k && k !== 'human') D.auto++; else if (k === 'human') D.you++; }
  if (asst && o?.message) {
    const m = o.message, u = m.usage, mid = 'm:' + m.id;
    if (u && m.id && !ids.has(mid)) { ids.add(mid); D.tokens += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0); }
    for (const b of Array.isArray(m.content) ? m.content : []) if (b.type === 'tool_use') {
      minute(sid, t)[0]++;
      if (b.name === 'Task' || b.name === 'Agent') D.helpers++;
      else if (/^(ScheduleWakeup|CronCreate)$|create_scheduled_task$/.test(b.name)) D.timers++;
      else if (/^Web(Search|Fetch)$/.test(b.name)) D.web++;
      else if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name)) D.edits++;
      else if (b.name === 'Bash' && /\bgit commit\b/.test(b.input?.command || '')) D.saves++;
    }
  }
}
function scan(f, sid, side) {
  let st; try { st = fs.statSync(f); } catch { return; }
  if (st.mtimeMs < SINCE) return;
  const c = (C.files[f] ||= { off: 0, last: 0 }); if (st.size < c.off) c.off = 0; if (st.size === c.off) return;
  const fd = fs.openSync(f, 'r'), chunk = Buffer.allocUnsafe(4 << 20); let rest = [], pos = c.off, n;
  while ((n = fs.readSync(fd, chunk, 0, chunk.length, pos)) > 0) {
    pos += n; let a = 0, i; const part = chunk.subarray(0, n);
    while ((i = part.indexOf(10, a)) >= 0) {
      const piece = part.subarray(a, i), l = rest.length ? Buffer.concat([...rest, piece]) : piece; rest = [];
      c.off = pos - n + i + 1; if (l.length) line(sid, l, c, side); a = i + 1;
    }
    if (a < n) rest.push(Buffer.from(part.subarray(a)));
  }
  fs.closeSync(fd);
}
const all = [];
const walk = (dir, sid) => { let es = []; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, sid || (/^[0-9a-f-]{36}$/.test(e.name) ? e.name : '')); else if (e.name.endsWith('.jsonl')) all.push([p, sid || e.name.slice(0, -6), !!sid]); } };
walk(ROOT, '');
// a copied chat repeats the history it came from: read the chats HQ lists first, so shared history counts once, under the name in use
let chats = {}; try { chats = JSON.parse(fs.readFileSync(path.join(DATA, 'chats.json'), 'utf8')); } catch {}
const name = {}; for (const c of Object.values(chats)) if (c.sessionId && (!name[c.sessionId] || !c.archived)) name[c.sessionId] = { t: c.title, p: c.project, a: !!c.archived, id: c.id };
const rank = s => name[s] ? (name[s].a ? 1 : 0) : 2;
all.sort((a, b) => rank(a[1]) - rank(b[1]));
for (const [f, sid, side] of all) scan(f, sid, side);
// keep three weeks
for (const s of Object.keys(C.s)) { for (const m of Object.keys(C.s[s])) if (m * 60000 < SINCE) delete C.s[s][m]; if (!Object.keys(C.s[s]).length) delete C.s[s]; }
for (const f of Object.keys(C.files)) if (!fs.existsSync(f)) delete C.files[f];
C.ids = [...ids].slice(-600000);
const save = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); };
save(CACHE, C);
for (let w = 0; w < 3; w++) {
  const a = monday(Date.now()); a.setDate(a.getDate() - 7 * w); const b = new Date(a); b.setDate(b.getDate() + 7);
  const days = [...Array(7)].map((_, i) => { const d = new Date(a); d.setDate(d.getDate() + i); return { d: dayKey(d), at: +d, chats: [], hours: 0, steps: 0, peak: 0, ...C.days[dayKey(d)] }; });
  for (const [sid, ms] of Object.entries(C.s)) {
    const who = name[sid] || { t: 'Other Claude chats', p: '' }, per = {};
    for (const k of Object.keys(ms).map(Number).sort((x, y) => x - y)) { const t = k * 60000; if (t < a || t >= b) continue; const di = days.findLastIndex(d => d.at <= t); (per[di] ||= []).push([Math.floor((t - days[di].at) / 60000), ms[k][0]]); }
    for (const [di, list] of Object.entries(per)) {
      const sp = []; for (const [m] of list) { const l = sp.at(-1); if (l && m - l[1] <= 1) l[1] = m + 1; else sp.push([m, m + 1]); }
      days[di].chats.push({ id: who.id || '', t: who.t, p: who.p, sp, st: list.filter(x => x[1]), min: sp.reduce((n, x) => n + x[1] - x[0], 0) });
    }
  }
  for (const d of days) {
    const load = new Uint16Array(1501); for (const c of d.chats) for (const [x, y] of c.sp) for (let m = x; m < y; m++) load[m]++;
    d.peak = Math.max(...load); d.hours = d.chats.reduce((n, c) => n + c.min, 0) / 60; d.steps = d.chats.reduce((n, c) => n + c.st.reduce((k, x) => k + x[1], 0), 0); d.chats.sort((x, y) => x.sp[0][0] - y.sp[0][0]);
  }
  save(path.join(OUT, dayKey(a) + '.json'), { from: dayKey(a), to: dayKey(+b - 3600000), made: Date.now(), days });
}
