// HQ App server. Runs Claude Code headless (one process per chat) on the owner's own
// Claude login and streams it to the HQ window over Server-Sent Events.
// Local only: binds 127.0.0.1, checks Host, and every write needs the x-hq header.
import { OSDIR, MOVED } from './osdir.mjs';
import * as MC from './mac.mjs';
import http from 'node:http';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { plainAsk, readOnly } from '../web/plain.js';
import * as RU from './rules.mjs';
import * as VO from './voice.mjs';
import * as PK from './pick.mjs';
import { fileURLToPath } from 'node:url';
import * as P from './prefs.mjs';
import * as H from './home.mjs';
import * as C from './clientdb.mjs';
import * as U from './updater.mjs';
import * as K from './known.mjs';
import * as B from './bringin.mjs';
import * as F from './feedback.mjs';
import * as TL from './tools.mjs';
import * as AP from './apps.mjs';
import * as TB from './tabs.mjs';
import * as MN from './money.mjs';
import * as FL from './files.mjs';
import * as PW from './power.mjs';
import * as CX from './connect.mjs';
import * as TM from './team.mjs';
import * as CC from './chrome-claude.mjs';
import * as SR from './search.mjs'; // search inside messages
import * as KP from './keep.mjs'; // chats that keep going when HQ restarts

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const DATA = path.join(ROOT, 'data');
C.init(DATA); PW.init(DATA);
const CHATS_DIR = path.join(DATA, 'chats');
const PORT = Number(process.env.HQ_PORT || 4800);
const HOME = os.homedir();
const IDLE_MS = 10 * 60 * 1000;
// messages waiting: for a free spot (Chats at once), for the reply to end (Waits its turn), or for the plan to reset
const held = (() => { const f = path.join(DATA, 'held.json'); try { const h = JSON.parse(fs.readFileSync(f, 'utf8')); fs.unlinkSync(f); return h; } catch { return {}; } })(); // kept over a restart
const bgHeld = {}; // background work held by battery saver till the Mac is on power
// the queue's order: urgent chats first, then when each joined ("Go next" puts one in front; the owner 12-13)
const qAt = {};
const queueOrder = () => { const ids = [...new Set([...Object.keys(held), ...Object.keys(bgHeld)])].filter(id => held[id]?.length || bgHeld[id]?.length); ids.forEach((id, i) => { qAt[id] ??= Date.now() + i; }); return ids.sort((a, b) => qKey(a) - qKey(b)); };
const qKey = id => qAt[id] - (chats[id]?.mark === 'urgent' ? 1e13 : 0);
let limitUntil = 0;
const sentMids = new Set(); // a message the app had to send again (lost connection) only counts once
fs.mkdirSync(CHATS_DIR, { recursive: true });

const log = (...a) => console.log(new Date().toISOString(), ...a);
const logErr = (...a) => { log(...a); try { F.noteError('server', a.map(x => x && x.message ? x.message : String(x)).join(' ')); } catch {} };
process.on('uncaughtExceptionMonitor', e => { try { F.noteError('server crash', (e && e.stack || String(e)).split('\n').slice(0, 2).join(' ')); } catch {} });
U.init(ROOT, log);
F.init(ROOT, log); F.setProblems({ on: () => P.load().problemReports, health: async () => { let free = null; try { const st = await fs.promises.statfs(os.homedir()); free = Math.round(st.bavail * st.bsize / 1e9); } catch {} return { online: true, signedIn: !!ACCOUNT.signedIn, plan: ACCOUNT.plan || '', weekUsed: USAGE?.week?.utilization ?? null, fiveHourUsed: USAGE?.fiveHour?.utilization ?? null, diskFreeGB: free }; } }); TL.init(DATA); AP.init(DATA); TB.init(DATA, { decisions: () => loyaTab() });
MN.init({ dir: () => settings().moneyDir, logger: log });

// ---------- projects (folders), from data/projects.json; see home.mjs ----------
const PROJECTS = H.PROJECTS;
const O = () => H.owner();
const homeInfo = () => { const h = H.home(); return { setupDone: !!h.setupDone, owner: h.owner || '', words: h.words || [], areas: h.areas || {}, looks: h.looks || {}, product: h.product || null, root: H.root(), appName: settings().appName || 'HQ' }; };
const projectOf = id => PROJECTS.find(p => p.id === id) || PROJECTS[0];

const MODELS = [
  { id: 'claude-opus-5-5', name: 'Opus 5.5' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5' },
  { id: 'claude-fable-5-2', name: 'Fable 5.2' },
];

// ---------- claude binary: newest one that is signed in ----------
function candidates() {
  const list = [];
  const appDir = `${HOME}/Library/Application Support/Claude/claude-code`;
  try {
    for (const v of fs.readdirSync(appDir)) {
      for (const h of fs.readdirSync(path.join(appDir, v))) {
        const f = path.join(appDir, v, h, 'claude.app/Contents/MacOS/claude');
        if (fs.existsSync(f)) list.push(f);
      }
    }
  } catch {}
  list.sort().reverse();
  list.push(`${HOME}/.local/bin/claude`, '/opt/homebrew/bin/claude', '/usr/local/bin/claude');
  return list.filter(f => fs.existsSync(f));
}
function cleanEnv() {
  // Never pass a parent Claude session's env down: it would make the child think it is a sub-session.
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|ANTHROPIC)/.test(k) || k === 'CLAUDECODE') continue;
    env[k] = v;
  }
  // Naming the config dir explicitly makes Claude use the keychain login that stays refreshed.
  env.CLAUDE_CONFIG_DIR = process.env.HQ_CLAUDE_CONFIG || `${HOME}/.claude`;  // HQ_CLAUDE_CONFIG: only for testing setup in a separate home
  env.PATH = `${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`;
  return env;
}
let CLAUDE = null, SIGNED_IN = false;
function findClaude() {
  for (const f of candidates()) {
    try {
      const out = execFileSync(f, ['auth', 'status'], { env: cleanEnv(), timeout: 15000 }).toString();
      if (JSON.parse(out).loggedIn) { CLAUDE = f; SIGNED_IN = true; return; }
    } catch {}
  }
  CLAUDE = candidates()[0] || 'claude';
  SIGNED_IN = false;
}
findClaude();

// ---------- account, usage, settings ----------
let ACCOUNT = {};
function readAccount() {
  try { const a = JSON.parse(execFileSync(CLAUDE, ['auth', 'status'], { env: cleanEnv(), timeout: 15000 }).toString()); ACCOUNT = { email: a.email, plan: a.subscriptionType, org: a.orgName, method: a.authMethod, signedIn: a.loggedIn }; } catch {}
}
readAccount();
const USAGE_FILE = path.join(DATA, 'usage.json');
let USAGE = (() => { try { return JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')); } catch { return null; } })();
function takeUsage(info) {
  const w = info?.unifiedWindows; if (!w) return;
  USAGE = { fiveHour: w.five_hour, week: w.seven_day, status: info.status, at: Date.now() };
  try { fs.writeFileSync(USAGE_FILE, JSON.stringify(USAGE)); } catch {}
  broadcast('usage', USAGE);
  const pr = settings(), wk = USAGE.week;
  if (pr.warnAt && wk && wk.utilization * 100 >= pr.warnAt) {
    const key = `${pr.warnAt}@${wk.resetsAt}`, f = path.join(DATA, 'usage-warned.txt');
    let last = ''; try { last = fs.readFileSync(f, 'utf8'); } catch {}
    if (last !== key) {
      fs.writeFileSync(f, key);
      const text = `You have used ${Math.round(wk.utilization * 100)}% of this week's Claude plan. It resets ${new Date(wk.resetsAt * 1000).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`;
      broadcast('notice', { text, kind: 'usage' }); P.banner('Usage', text, pr);
    }
  }
}
// a tiny Haiku ping reads fresh numbers (costs almost nothing); only when the numbers are 15+ min old
let pinging = false;
function refreshUsage() {
  if (pinging || (USAGE && Date.now() - USAGE.at < 15 * 6e4)) return;
  pinging = true;
  const p = spawn(CLAUDE, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', 'claude-haiku-5-5', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence'], { cwd: DATA, env: cleanEnv() });
  let buf = '';
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); if (m.type === 'rate_limit_event') takeUsage(m.rate_limit_info); } catch {} } });
  p.on('close', () => { pinging = false; });
  p.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content: 'Reply with the word ok.' } }) + '\n');
}
const settings = () => P.load();
CC.init(DATA, { env: cleanEnv, candidates, log });
log('claude:', CLAUDE, 'signed in:', SIGNED_IN, 'chats on:', CC.pick(CLAUDE, settings()));

// ---------- chats on disk ----------
const INDEX = path.join(DATA, 'chats.json');
let chats = {};
try { chats = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch {}
const saveIndex = () => fs.writeFileSync(INDEX, JSON.stringify(chats, null, 1));
const itemsFile = id => path.join(CHATS_DIR, `${id}.json`);
const itemsCache = {};
function items(id) {
  // a chat woken by a message before anyone opened it still needs its whole past, not just what is new
  if (!itemsCache[id] && linked(chats[id])) { try { itemsCache[id] = readTranscript(chats[id].sessionId); } catch { itemsCache[id] = []; } }
  if (!itemsCache[id]) { try { itemsCache[id] = JSON.parse(fs.readFileSync(itemsFile(id), 'utf8')); } catch { itemsCache[id] = []; } }
  return itemsCache[id];
}
const saveItems = id => { if (!linked(chats[id])) fs.writeFileSync(itemsFile(id), JSON.stringify(items(id))); };
// what a chat runs with: its folder, the instruction files Claude Code loads for it (global, then folder by folder), and its size
function ruleFiles(cwd) {
  const rules = [];
  const add = (file, scope) => { if (rules.some(r => r.file === file)) return; try { const t = fs.readFileSync(file, 'utf8'); rules.push({ file, scope, lines: t.split('\n').length, tokens: Math.round(t.length / 4) }); } catch {} };
  add(path.join(HOME, '.claude', 'CLAUDE.md'), 'Everywhere');
  const chain = []; for (let d = path.resolve(cwd); ; d = path.dirname(d)) { chain.unshift(d); if (d === HOME || d === path.dirname(d)) break; }
  if (!chain[0].startsWith(HOME)) chain.splice(0, chain.length, path.resolve(cwd));
  for (const d of chain) { add(path.join(d, 'CLAUDE.md'), d === HOME ? 'Home folder' : path.basename(d)); add(path.join(d, '.claude', 'CLAUDE.md'), path.basename(d) + ' · 2nd file'); add(path.join(d, 'CLAUDE.local.md'), path.basename(d) + ' · local'); }
  add(path.join(HOME, '.claude', 'projects', path.resolve(cwd).replace(/[^A-Za-z0-9]/g, '-'), 'memory', 'MEMORY.md'), 'What it remembers in this folder');
  return rules;
}
// the size of a chat's very first turn: what it reads before the owner says a word
const firstTurns = {};
function firstTurn(c) {
  if (!c.sessionId) return null; if (firstTurns[c.sessionId]) return firstTurns[c.sessionId];
  const f = transcriptPath(c.sessionId); if (!f) return null;
  try {
    const fd = fs.openSync(f, 'r'), b = Buffer.alloc(4e6), n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd);
    for (const l of b.toString('utf8', 0, n).split('\n')) { if (!l.includes('"usage"')) continue; let o; try { o = JSON.parse(l); } catch { continue; } const u = o.type === 'assistant' && o.message?.usage; if (!u) continue;
      const t = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); if (t) return firstTurns[c.sessionId] = { tokens: t, at: Date.parse(o.timestamp) || 0 }; }
  } catch {}
  return null;
}
const hookCount = f => { try { return Object.values(JSON.parse(fs.readFileSync(f, 'utf8')).hooks || {}).reduce((a, l) => a + (Array.isArray(l) ? l.reduce((x, h) => x + (h.hooks?.length || 0), 0) : 0), 0); } catch { return 0; } };
function chatInfo(c) {
  const proj = projectOf(c.project), cwd = c.cwd || proj.dir || HOME;
  const share = {}; for (const m of Object.values(chats)) if (m.kind === 'ceo' && !m.archived) { const d = m.cwd || projectOf(m.project).dir || HOME; (share[d] ||= []).push(m); }
  const sets = Object.entries(share).map(([d, ms]) => [new Set(ruleFiles(d).map(r => r.file)), ms]);
  const rules = ruleFiles(cwd).map(r => ({ ...r, others: sets.reduce((a, [fs2, ms]) => a + (fs2.has(r.file) ? ms.filter(m => m.id !== c.id).length : 0), 0) }));
  const kids = Object.values(chats).filter(x => !x.archived && x.reportsTo && [c.name, c.fullName, String(c.title).replace(/^\W+\s*/u, '')].filter(Boolean).map(s => s.toLowerCase()).includes(x.reportsTo.toLowerCase()));
  return { id: c.id, title: c.title, name: c.name || '', fullName: c.fullName || '', role: c.role || '', kind: c.kind || '', project: proj.id, folderName: proj.name, cwd, reportsTo: c.reportsTo || '',
    team: kids.map(x => ({ id: x.id, title: x.title })), model: c.model, effort: c.effort || '', createdAt: c.createdAt, updatedAt: c.updatedAt, sessionId: c.sessionId || '',
    status: runners[c.id]?.status || 'idle', waiting: !!pendingAsk(c.id), blocked: c.blocked || '', lastWord: c.lastWord || '', lastUsage: c.lastUsage || null, pinned: !!c.pinned, done: !!c.done, rules,
    jobs: kids.filter(x => !x.done).map(x => ({ id: x.id, title: x.title, status: runners[x.id]?.status || 'idle' })), first: firstTurn(c), hooks: { own: path.resolve(cwd) === HOME ? 0 : hookCount(path.join(cwd, '.claude', 'settings.json')), all: hookCount(`${CLAUDE_DIR}/settings.json`) },
    skills: listSkills().skills.filter(x => x.on).length, tools: TL.list().filter(t => t.status !== 'missing').length };
}
const chatList = (q = queueOrder()) => Object.values(chats).filter(c => !c.archived && c.kind !== 'retired').sort((a, b) => b.updatedAt - a.updatedAt)
  .map(({ id, title, project, model, updatedAt, seat, kind, role, reportsTo, name, fullName, blocked, done }) =>
    ({ id, title, project, model, updatedAt, seat, kind, role, reportsTo, name, fullName, blocked: runners[id] ? null : blocked, done: !!done, status: runners[id]?.status || (held[id]?.length || bgHeld[id]?.length ? 'queued' : 'idle'), waiting: !!pendingAsk(id), pinned: !!chats[id].pinned, mark: chats[id].mark || null, everywhere: !!chats[id].everywhere, effort: chats[id].effort || null, ...(q.includes(id) && !(runners[id] && runners[id].status !== 'idle') ? { qpos: q.indexOf(id) + 1, power: !held[id]?.length } : {}), ...loyaLook(id) }));
// what LOYA says about this chat (see loyaStatus): l = work / you / going / done, lseen = when the owner last read it there
function loyaLook(id) { const x = LST[id]; if (!x || runners[id]) return {}; return { l: x.st, ...(x.st === 'you' && WHY[id]?.t ? { why: WHY[id].t } : {}), lseen: x.seen, updatedAt: Math.max(chats[id].updatedAt || 0, x.at), ...(x.st === 'done' ? { done: true } : x.st ? { done: false } : {}) }; }

// ---------- seats: the owner's existing Claude app chats, listed in AGENTS.md (only installs that list one) ----------
// AGENTS.md gives project, kind and role. The Claude app's session records give the
// Claude Code session id, folder and live title, so HQ can show and continue the same chat.
const AGENTS_MD = () => H.home().agentsMd ? H.tilde(H.home().agentsMd) : null;
const DESK = `${HOME}/Library/Application Support/Claude/claude-code-sessions`;
let deskFiles = {};
function indexDesk() {
  deskFiles = {};
  try {
    for (const a of fs.readdirSync(DESK)) for (const b of fs.readdirSync(path.join(DESK, a))) {
      const dir = path.join(DESK, a, b);
      try { for (const f of fs.readdirSync(dir)) if (f.startsWith('local_') && f.endsWith('.json')) deskFiles[f.slice(0, -5)] = path.join(dir, f); } catch {}
    }
  } catch {}
}
let pagesFound = {};
const splitEmoji = t => String(t || '').replace(/^\s*(🟢|🟡|🟠|⏸️?|🔴|🚨|🔥|✅|🔵)\s*/u, '');
// Page kinds, guessed from the title (same buckets LOYA uses)
function kindOf(title) {
  const t = title.toLowerCase();
  if (/status|at a glance|nudge|to send|tracker|today|queue|checklist|board|dashboard|\bhq\b|portal|control room|hub|office|desk|replies/.test(t)) return 'status';
  if (/report|recap|weekly|analytics|numbers|results|audit/.test(t)) return 'reports';
  if (/plan|roadmap|schedule|calendar|launch|timeline|playbook/.test(t)) return 'plans';
  if (/research|brief|analysis|teardown|competitor|market|notes|sheet|guardrails|guide/.test(t)) return 'research';
  if (/demo|assistant|prototype|runner|test copy/.test(t)) return 'creative';
  if (/video|ad |ads|post|reel|design|carousel|mock|kit|logo|brand|cover|art|deck|slides/.test(t)) return 'creative';
  if (/pick|option|choose| vs |compare|names|shortlist/.test(t)) return 'picks';
  return 'other';
}
const projectByName = n => (PROJECTS.find(p => p.id === n || p.name.toLowerCase() === n) || {}).id;
function loadSeats() {
  let md = '';
  const f = AGENTS_MD(); if (!f) return;
  try { md = fs.readFileSync(f, 'utf8'); } catch { return; }
  indexDesk();
  const seen = new Set();
  pagesFound = {};
  for (const line of md.split('\n')) {
    const cells = line.split('|').map(s => s.trim());
    if (cells.length < 9) continue;
    const [, projectName, title, sid, kind, role, reportsTo] = cells;
    const localId = (sid.match(/local_[0-9a-f-]{36}/) || [])[0];
    const project = projectByName(projectName.toLowerCase());
    if (!localId || !project) continue;
    let desk = null;
    try { desk = JSON.parse(fs.readFileSync(deskFiles[localId], 'utf8')); } catch {}
    if (!desk) continue;
    seen.add(localId);
    const c = chats[localId] || (chats[localId] = { id: localId, createdAt: desk.createdAt });
    Object.assign(c, {
      seat: true, titled: true, project, kind, role, reportsTo, name: title.replace(/\s*\(.*?\)\s*$/, '').trim(), fullName: title,
      title: fullTitle(desk) || title,
      cwd: desk.cwd || HOME,
      sessionId: desk.lastAssistantCliSessionId || desk.cliSessionId || c.sessionId,
      model: c.model || desk.model || MODELS[0].id,
      updatedAt: Math.max(c.updatedAt || 0, desk.lastActivityAt || 0),
      archived: !!desk.isArchived || !!c.replacedBy, // replacedBy: another app's copy of this chat won
      blocked: desk.postTurnSummary?.status_category === 'blocked' ? (desk.postTurnSummary.needs_action || 'Waiting on you') : null,
      lastWord: desk.turnWrapUp?.description || desk.postTurnSummary?.status_detail || c.lastWord || null,
      lastWordAt: desk.lastActivityAt || null,
    });
    for (const a of desk.publishedArtifacts || []) {
      const id = (a.url.match(/artifact\/([\w-]+)/) || [])[1];
      if (id) pagesFound[id] = { id, url: a.url, title: a.title || 'Page', at: a.updatedAt || desk.lastActivityAt, from: splitEmoji(desk.title || title), fromId: localId, project };
    }
  }
  for (const c of Object.values(chats)) if (c.seat && !seen.has(c.id)) c.archived = true;
}
loadSeats();
setInterval(() => { loadSeats(); pushList(); }, 30000);

// Sections: the owner's top-level areas (far-left tiles). Each has folders; each folder is a project with its manager.
const SECTIONS_FILE = path.join(DATA, 'sections.json');
const DEFAULT_SECTIONS = () => [];
function sections() { try { return JSON.parse(fs.readFileSync(SECTIONS_FILE, 'utf8')); } catch { const d = DEFAULT_SECTIONS(); fs.writeFileSync(SECTIONS_FILE, JSON.stringify(d, null, 2)); return d; } }

// Read a seat's history from its Claude Code transcript (the tail only: some are 75 MB).
// The Claude app cuts long auto titles to "...". Find the full first line in the transcript so names show whole.
function fullTitle(desk) {
  const t = desk.title || ''; const m = t.match(/^(btw:\s*)?(.*?)(\.\.\.|…)$/s);
  if (!m || desk.titleSource === 'user') return t;
  if ((globalThis.__hqFullTitles ||= {})[desk.sessionId]) return (globalThis.__hqFullTitles ||= {})[desk.sessionId];
  let out = t;
  try {
    const f = transcriptPath(desk.cliSessionId); if (fs.statSync(f).size > 120e6) return t;
    const head = fs.readFileSync(f, 'utf8'), key = m[2].trim().slice(0, 40).replace(/[\\"]/g, c => '\\' + c);
    let best = '';
    for (let i = head.indexOf(key); i >= 0; i = head.indexOf(key, i + 1)) {
      let rest = ''; try { rest = JSON.parse('"' + head.slice(i).match(/^((?:[^"\\]|\\.)*)/)[1] + '"').split('\n')[0].trim(); } catch { continue; }
      if (!/(\.\.\.|…)$/.test(rest) && rest.length > best.length) best = rest;
    }
    if (best.length > m[2].length) out = (m[1] || '') + (best.length > 140 ? best.slice(0, 140).replace(/\s+\S*$/, '') + '…' : best);
  } catch {}
  return (globalThis.__hqFullTitles ||= {})[desk.sessionId] = out;
}
function transcriptPath(sessionId) {
  const dir = `${HOME}/.claude/projects`;
  try { for (const d of fs.readdirSync(dir)) { const f = path.join(dir, d, `${sessionId}.jsonl`); if (fs.existsSync(f)) return f; } } catch {}
  return null;
}
const stripTags = t => String(t || '').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/<\/?pasted_content[^>]*>\n?/g, '').trim();
// one page of a chat, newest first on disk: reads back from `before` (or the end) until there is enough to show.
// The first item is { kind: 'older', before } when there is more above it.
const TR_STEP = 4 * 1024 * 1024, TR_MAX = 48 * 1024 * 1024;
function readTranscript(sessionId, max = 300, before = 0) {
  const f = transcriptPath(sessionId);
  if (!f) return [];
  const fd = fs.openSync(f, 'r');
  try {
    const size = fs.fstatSync(fd).size, end = before > 0 ? Math.min(before, size) : size;
    let start = end, buf = Buffer.alloc(0), out = [];
    while (start > 0 && end - start < TR_MAX) {
      const n = Math.min(TR_STEP * (buf.length ? 2 : 1), start), more = Buffer.alloc(n);
      fs.readSync(fd, more, 0, n, start - n); start -= n; buf = Buffer.concat([more, buf]);
      out = parseTranscript(buf, start, sessionId);
      if (out.length >= max && out.filter(i => i.kind === 'user').length >= 12) break;
    }
    // keep whole replies together: cut on a line's own start, so the next page picks up exactly there
    const top = out.start0 || 0; let first = out[0]?.off ?? 0;
    if (out.length > max * 2) { const cut = out[out.length - max * 2].off; out = out.filter(i => i.off >= cut); first = cut; }
    if (start > 0 || first > top) { const at = out.length ? first : start; if (at > 0 && hasOlder(fd, at)) out.unshift({ kind: 'older', before: at, key: 'older', at: 0 }); }
    for (const i of out) delete i.off;
    return out;
  } finally { fs.closeSync(fd); }
}
// anything worth showing above this point? (the top of a file is often only bookkeeping)
function hasOlder(fd, at) {
  const n = Math.min(at, 262144), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, at - n);
  return at > n || b.includes('"role":"user"') || b.includes('"role":"assistant"');
}
const IMG_OK = /^image\/(png|jpeg|webp|gif)$/;
function parseTranscript(buf, base, sessionId) {
  const out = [], tools = {};
  let pos = 0;
  if (base > 0) { const nl = buf.indexOf(10); pos = nl < 0 ? buf.length : nl + 1; } // the first line is cut in half
  out.start0 = base + pos;
  const shot = (off, n) => `/api/shot/${sessionId}/${off}/${n}`;
  while (pos < buf.length) {
    let nl = buf.indexOf(10, pos); if (nl < 0) nl = buf.length;
    const line = buf.subarray(pos, nl), off = base + pos; pos = nl + 1;
    if (!line.includes('"message"') && !line.includes('"queued_command"')) continue;
    let d; try { d = JSON.parse(line.toString('utf8')); } catch { continue; }
    if (d.isSidechain || d.isMeta) continue;
    const at = Date.parse(d.timestamp) || 0, put = it => out.push(Object.defineProperty({ ...it, at }, 'off', { value: off, configurable: true, enumerable: true }));
    const say = (blocks, id) => (blocks || []).forEach((b, n) => {
      if (b.type === 'text') { const t = stripTags(b.text); if (t && !t.startsWith('<') && !t.startsWith('[Request interrupted')) put({ kind: 'user', text: t, key: `${id}:${n}` }); }
      if (b.type === 'image' && b.source?.type === 'base64' && IMG_OK.test(b.source.media_type)) put({ kind: 'user', text: '', img: shot(off, n), key: `${id}:${n}` });
    });
    // a message sent while Claude was still working is saved as a queued one
    const q = d.type === 'attachment' && d.attachment?.type === 'queued_command' ? d.attachment : null;
    if (q) {
      if (q.commandMode !== 'prompt' || q.isMeta) continue;
      if (typeof q.prompt === 'string') say([{ type: 'text', text: q.prompt }], d.uuid); else say(q.prompt, d.uuid);
      continue;
    }
    if (!d.message) continue;
    const content = d.message.content;
    if (d.type === 'user' && d.isCompactSummary) { put({ kind: 'memory', text: typeof content === 'string' ? content : (content || []).map(b => b.text || '').join('\n'), key: d.uuid }); continue; }
    if (d.type === 'user') {
      if (typeof content === 'string') { say([{ type: 'text', text: content }], d.uuid); continue; }
      say(content, d.uuid);
      for (const b of content || []) if (b.type === 'tool_result' && tools[b.tool_use_id]) {
        const r = typeof b.content === 'string' ? b.content : (b.content || []).map(c => c.text || '').join('\n');
        tools[b.tool_use_id].result = r.length > 3000 ? r.slice(0, 3000) + '\n…' : r;
        tools[b.tool_use_id].isError = !!b.is_error;
        const pics = (Array.isArray(b.content) ? b.content : []).filter(c => c.type === 'image' && c.source?.type === 'base64' && IMG_OK.test(c.source.media_type));
        if (pics.length) tools[b.tool_use_id].shots = pics.map((c, i) => shot(off, `t.${i}.${b.tool_use_id}`));
      }
    } else if (d.type === 'assistant') {
      (content || []).forEach((b, n) => {
        if (b.type === 'text' && b.text.trim()) put({ kind: 'assistant', text: b.text, key: `${d.uuid}:${n}` });
        if (b.type === 'tool_use') { put({ kind: 'tool', toolId: b.id, name: b.name, input: b.input, key: b.id }); tools[b.id] = out.at(-1); }
      });
    }
  }
  return out;
}
// screenshots a step took, kept two weeks in data/shots so they show in the steps (like LOYA)
const STEP_PICS = path.join(DATA, 'shots');
function keepShots(content) {
  const out = [];
  for (const c of Array.isArray(content) ? content : []) {
    if (c.type !== 'image' || c.source?.type !== 'base64' || !IMG_OK.test(c.source.media_type) || out.length >= 4) continue;
    try {
      const buf = Buffer.from(c.source.data, 'base64'), name = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20) + '.' + c.source.media_type.split('/')[1];
      fs.mkdirSync(STEP_PICS, { recursive: true }); fs.writeFileSync(path.join(STEP_PICS, name), buf); out.push('/api/toolshot/' + name);
    } catch {}
  }
  return out;
}
setTimeout(() => { try { for (const f of fs.readdirSync(STEP_PICS)) { const p = path.join(STEP_PICS, f); if (Date.now() - fs.statSync(p).mtimeMs > 14 * 864e5) fs.unlinkSync(p); } } catch {} }, 5000);

// a picture inside a chat: read straight from its line in the transcript
function transcriptShot(sessionId, off, n) {
  if (!/^[\w-]+$/.test(sessionId)) return null;
  const f = transcriptPath(sessionId); if (!f) return null;
  const fd = fs.openSync(f, 'r');
  try {
    const size = fs.fstatSync(fd).size; if (!(off >= 0 && off < size)) return null;
    const b = Buffer.alloc(Math.min(size - off, 40 * 1024 * 1024)); fs.readSync(fd, b, 0, b.length, off);
    const nl = b.indexOf(10), d = JSON.parse(b.toString('utf8', 0, nl < 0 ? b.length : nl));
    const list = d.attachment?.type === 'queued_command' ? d.attachment.prompt : d.message?.content;
    // a picture from a step (a screenshot): n is "t.<which>.<step id>"
    const [t, i, id] = String(n).split('.'), x = !Array.isArray(list) ? null : t === 't' ? (list.find(c => c.type === 'tool_result' && c.tool_use_id === id)?.content || []).filter(c => c.type === 'image')[+i] : list[+n];
    return x?.type === 'image' && IMG_OK.test(x.source?.media_type) ? { type: x.source.media_type, data: Buffer.from(x.source.data, 'base64') } : null;
  } catch { return null; } finally { fs.closeSync(fd); }
}

// A seat is busy elsewhere if another process is running its session, or its transcript changed in the last 90s.
// chats that already existed in Claude before HQ (the owner's linked seats, or ones brought in at setup): their history is Claude's own transcript
const linked = c => !!(c && (c.seat || c.imported));
function busyElsewhere(chat) {
  if (runners[chat.id]) return false;
  try {
    const rows = execFileSync('/bin/ps', ['-eo', 'pid=,ppid=,command=']).toString().split('\n').map(l => l.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean);
    for (const [, pid, , cmd] of rows) if (cmd.includes(chat.sessionId)) {
      // the app this chat moved from keeps finished chats open: once the team runs here, one sitting quiet with nothing running is free
      const idle = TM.on() && chat.loyaId && cmd.includes('/.loya-os/') && !rows.some(r => r[2] === pid && /\/(zsh|bash|sh) -c/.test(r[3]));
      const f0 = idle && transcriptPath(chat.sessionId);
      if (!(f0 && Date.now() - fs.statSync(f0).mtimeMs > 18e4)) return true;
    }
  } catch {}
  const f = transcriptPath(chat.sessionId);
  try { if (f && Date.now() - fs.statSync(f).mtimeMs < 90000) return true; } catch {}
  return false;
}

// ---------- battery saver ----------
let powerSig = '';
const powerStatus = () => PW.status({ holding: Object.values(bgHeld).filter(h => h.length).length, ask: PW.status().onBattery && PW.status().mode === 'off' && !PW.askedRecently() });
async function powerTick() {
  await PW.read(); PW.tick();
  const st = powerStatus(), sig = [st.onBattery, st.mode, st.until, st.level, st.pct, st.holding].join('|');
  if (sig !== powerSig) { powerSig = sig; broadcast('power', st); P.keepAwake(settings().keepAwake && !PW.on() && busyCount() > 0); setTimeout(drain, 50); }
}
setTimeout(powerTick, 1500); setInterval(powerTick, 60000);

// ---------- SSE ----------
const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
const pushList = () => { broadcast('chats', chatList()); broadcast('asks', askList()); };

// ---------- your asks: every message the owner types is tracked till it's done (going / waiting on you / done) ----------
const ASKS_FILE = path.join(DATA, 'asks.json');
let ASKS = []; try { ASKS = JSON.parse(fs.readFileSync(ASKS_FILE, 'utf8')); } catch {}
const saveAsks = () => { try { fs.writeFileSync(ASKS_FILE, JSON.stringify(ASKS, null, 1)); } catch {} };
const oneLine = (t, n) => { t = String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
function trackAsk(chat, text) {
  const now = Date.now(), open = ASKS.find(a => a.chatId === chat.id && !a.doneAt && !a.hidden);
  if (open) { open.lastAt = now; open.text = oneLine(text, 160); } // the owner 12-13: the row kept an old message's words
  else ASKS.unshift({ id: crypto.randomUUID().slice(0, 8), chatId: chat.id, text: oneLine(text, 160), at: now, lastAt: now });
  ASKS = ASKS.filter(a => !a.doneAt || now - a.doneAt < 7 * 864e5).slice(0, 200);
  saveAsks(); broadcast('asks', askList());
}
// the question a message leaves the owner with ('' when it asks nothing), and what it says in one line (the answer comes first; lists of commands that were run are left out)
const plainLines = t => String(t || '').replace(/```[\s\S]*?```/g, '\n').split('\n').map(l => l.replace(/[#*_`>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^\s*(?:[-+•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
function askedIn(t) {
  const l = plainLines(t), rb = l.findLast(x => /report back:/i.test(x)), i = l.indexOf(rb);
  if (rb) return rb.replace(/^.*report back:\s*/i, '') || l[i + 1] || '';
  const z = l.slice(-2).findLast(x => /\?\s*$/.test(x)); return z ? z.split(/(?<=[.!?])\s+/).at(-1) : '';
}
const gist = t => (plainLines(t).filter(x => !/^(commands?|what|here.s what|steps?)\b.{0,12}\b(ran|run)\b/i.test(x) && !/^[^.!?]{1,40}:$/.test(x))[0] || '').split(/(?<=[.!?])\s+(?=[A-Z])/)[0] || '';
function askState(a) {
  const c = chats[a.chatId]; if (!c) return null;
  const r = runners[a.chatId], since = a.lastAt || a.at;
  const lastSaid = items(a.chatId).filter(i => i.kind === 'assistant' && i.at >= since).at(-1)?.text || '';
  const note = oneLine(askedIn(lastSaid) || gist(lastSaid), 120);
  const openQ = items(a.chatId).findLast(i => i.kind === 'ask' && !i.answered), qText = openQ?.input?.questions?.[0]?.question;
  if (pendingAsk(a.chatId) || r?.status === 'waiting') return { state: 'waiting', note: oneLine(qText || '', 120) || note || 'Has a question for you' };
  if ((r && r.status !== 'idle') || held[a.chatId]?.length || bgHeld[a.chatId]?.length || !(c.lastResultAt > since)) return { state: 'going', note: bgHeld[a.chatId]?.length ? 'Waits for power' : held[a.chatId]?.length ? 'Queued' : 'Working' };
  if (c.blocked || /report back:|\?\s*$/i.test(lastSaid.trim()) || /\?\s*$/.test(note)) return { state: 'waiting', note: oneLine(c.blocked || note, 120) };
  return { state: 'done', note: note || 'Finished' };
}
function askList() {
  const now = Date.now(), out = []; let dirty = false;
  for (const a of ASKS) {
    if (a.hidden || (a.doneAt && now - a.doneAt > 864e5)) continue;
    const st = askState(a); if (!st) continue;
    if (st.state === 'done' && !a.doneAt) { a.doneAt = now; dirty = true; }
    if (st.state !== 'done' && a.doneAt) { a.doneAt = null; dirty = true; }
    const c = chats[a.chatId];
    const lastYou = items(a.chatId).findLast(i => i.kind === 'user' && i.at >= (a.at || 0) - 6e4 && String(i.text || '').trim());
    out.push({ id: a.id, chatId: a.chatId, text: lastYou ? oneLine(lastYou.text, 160) : a.text, chat: splitEmoji(c.title || 'Chat'), project: c.project, at: a.lastAt || a.at, doneAt: a.doneAt || null, ...st });
  }
  if (dirty) saveAsks();
  out.push(...loyaWork().asks);
  const rank = { waiting: 0, going: 1, done: 2 };
  return out.sort((x, y) => rank[x.state] - rank[y.state] || y.at - x.at);
}
setInterval(() => broadcast('asks', askList()), 60000);

// A yes/no card in plain words: one small Haiku call says what the step does. Only the words on the card change; the stop, and who answers it, do not.
// the last things said in a chat, so a card's recommendation knows what the step is for
function chatContext(id) {
  let l = []; try { l = items(id).filter(i => ['user', 'assistant'].includes(i.kind) && i.text).slice(-10); } catch {}
  return l.map(i => `${i.kind === 'user' ? (/^\s*\[(HQ|From HQ)/.test(i.text) ? 'Another chat or HQ itself' : `${O()} typed`) : 'The chat'}: ${String(i.text).slice(0, 900)}`).join('\n');
}
// the same, for the stops: HQ marks who said each line, so nothing said in a chat can pass for the owner
function chatRecord(id) {
  let l = []; try { l = items(id).slice(-60); } catch {}
  return l.flatMap(i => {
    const when = i.at ? new Date(i.at).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '', e = (from, text) => [{ from, at: i.at || 0, when, text }], t = String(i.text || '');
    if (i.kind === 'user') return i.hidden ? [] : e(/^\s*\[From HQ Decisions\]/.test(t) || !/^\s*[\[(<]/.test(t) ? 'owner' : 'other', t);
    if (i.kind === 'ask' && i.tool === 'AskUserQuestion' && i.answered && i.answers) return e('owner', 'Answered: ' + JSON.stringify(i.answers));
    if (i.kind === 'assistant') return e('chat', t);
    if (i.kind === 'tool') return e('chat', 'Ran: ' + toolLine(i.name || '', i.input || {}));
    return [];
  });
}
async function explainAsk(chatId, it) {
  if (!it || it.kind !== 'ask' || it.tool === 'AskUserQuestion' || !SIGNED_IN || plainAsk(it).ro) return;
  const plain = await PK.step({ tool: it.tool, input: it.input, label: it.input?.description, context: chatContext(chatId) }).catch(() => null);
  if (it.answered) return;
  updateItem(chatId, it.key, { plain: plain || { none: true } }); saveItems(chatId);
}
async function pickCard(id) {
  const x = readItem(id + '.json'); if (!x || x.status !== 'open' || x.kind !== 'decide' || x.pick || x.picked) return;
  const choices = x.opts?.length ? x.opts : [{ label: x.yes }, { label: x.no }];
  const main = choices.find(o => o.main || /\(recommended\)|\bmy pick\b/i.test(o.label)), r = await PK.card({ title: x.title, why: x.why, choices, context: x.chatId && chats[x.chatId] ? chatContext(x.chatId) : '' }).catch(() => null);
  const y = readItem(id + '.json'); if (!y || y.status !== 'open' || !r) return;
  Object.assign(y, { picked: Date.now(), pick: main ? main.label : r.pick, pickWhy: main && r.pick !== main.label ? '' : r.why, does: r.does, extra: y.source === 'loya' || choices.length > 2 ? null : r.extra });
  saveItem(y);
}
function addItem(chatId, item) {
  item.at = item.at || Date.now();
  item.key = item.key || crypto.randomUUID();
  items(chatId).push(item);
  broadcast('item', { chatId, item });
  return item;
}
function updateItem(chatId, key, patch) {
  const it = items(chatId).find(i => i.key === key);
  if (!it) return;
  Object.assign(it, patch);
  broadcast('item', { chatId, item: it });
}
const pendingAsk = id => (itemsCache[id] || (linked(chats[id]) ? [] : items(id))).find(i => i.kind === 'ask' && !i.answered);

// ---------- runners (one claude process per active chat) ----------
const runners = {};
function setStatus(chatId, status) {
  const r = runners[chatId]; if (r) r.status = status;
  broadcast('status', { chatId, status });
  pushList();
  P.keepAwake(settings().keepAwake && !PW.on() && busyCount() > 0);
}
// a chat sitting on a question for the owner isn't working, so it doesn't hold one of the run slots (a few open cards were blocking every routine, 12-14)
const busyCount = () => Object.values(runners).filter(r => r.status !== 'idle' && r.status !== 'waiting').length;
function drain() {
  if (!PW.on()) for (const id of Object.keys(bgHeld)) { if (chats[id]) (held[id] ||= []).push(...bgHeld[id]); delete bgHeld[id]; }
  if (Date.now() < limitUntil) return;
  const max = PW.cap(settings().maxRunning);
  for (const id of queueOrder().filter(id => held[id])) {
    const chat = chats[id], r = runners[id];
    if (!chat || !held[id]?.length) { delete held[id]; delete qAt[id]; continue; }
    if (r && r.status !== 'idle') continue;
    if (!r && busyCount() >= max) break;
    startHeld(id);
  }
}
function startHeld(id) {
  const chat = chats[id]; if (bgHeld[id]?.length) (held[id] ||= []).push(...bgHeld[id]); delete bgHeld[id];
  if (!chat || !held[id]?.length) { delete held[id]; delete qAt[id]; return false; }
  const text = held[id].join('\n\n'); delete held[id]; delete qAt[id];
  send(ensureRunner(chat), { type: 'user', message: { role: 'user', content: text } });
  setStatus(id, 'working');
  return true;
}
setInterval(drain, 30000); setTimeout(drain, 8000);

function systemPrompt(chat) {
  const p = projectOf(chat.project), o = O(), h = H.home();
  return [
    `You are running inside HQ, ${o}'s own Mac app. ${o} sees your replies rendered as markdown in a Claude-style chat window.`,
    h.globalRules ? `Project: ${p.name}. Project home: ${p.dir}. Follow ~/.claude/CLAUDE.md rule 1 for this project (read its START.md and your role file).`
      : `Project: ${p.name}. Project home: ${p.dir}. Before you start, read START.md and memory/MEMORY.md there (and roles/<your role>.md if it exists). ${o}'s rules are in ${H.root()}/CLAUDE.md. After any decision or new fact, add one short line to START.md or memory/MEMORY.md the same turn.`,
    `When you need ${o} to choose, use the AskUserQuestion tool: it shows as a tap card in HQ and the tap comes straight back to you. ${o} can't see your context, so give 2 to 4 real choices, put your pick first with "(Recommended)" on its label, and in each description say in plain words what happens, the upside and the downside.`,
    `HQ draws progress for you: a markdown task list (- [x] done, - [ ] open) shows as a checklist with an "N/M DONE" bar, and a fenced \`\`\`timeline block with one step per line ([x] done, [>] current, [ ] next) shows as connected step circles. Use them whenever work has steps.`,
    `Decisions, things to review and messages ${o} must send go in HQ's Decisions tab with the hq command: run \`~/HQ-App/bin/hq help\` to see how.`,
    chat.project === 'ceo' && !/^🔁/u.test(chat.title || '') ? `You are ${o}'s CEO: the one chat above every section and manager. Before anything else, read START.md and the files in memory/ in your home folder so you know ${o}, their goals and how they want you to work. You never build; you route to managers, check their work and bring ${o} decisions. Keep replies short. Pages for ${o} go in ~/HQ-Pages (see its README.md).` : '',
    `Pages ${o} acts on (things to send, checklists, status) go in ~/HQ-Pages/<kind>/<name>.html, see ~/HQ-Pages/README.md. They show in HQ's Pages tab.`,
    `Make few pages. Before making one, look in ~/HQ-Pages for a page on the same topic or project and update it instead (same file name). One page per topic per project; add a section rather than a new page. Small answers, single facts and quick updates go in the chat, never a page. Only make a page when ${o} has to act on it or will come back to it.`,
    linked(chat) ? `This is your existing chat (${chat.title}), now continued from HQ instead of the Claude desktop app. Desktop-only tools (ccd_*, Artifact, wrap_up) are not available here; just answer in the chat.` : '',
    TL.promptLine(o),
    PW.promptLine(o),
    AP.promptLine(o),
    ...P.promptLines(chat, settings(), { sectionId: sectionOf(chat.project) }),
    ...TM.promptLines(chat),
  ].filter(Boolean).join('\n');
}

function startRunner(chat, back) {
  // after a restart: the same Claude, still running, picked back up where HQ stopped reading
  if (back) return wire(chat, { proc: KP.attach(back), status: back.status || 'idle', buf: '', live: null, lastUsed: Date.now(), tools: back.tools || {}, model: back.model, effort: back.effort, back: true });
  const p = projectOf(chat.project);
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--append-system-prompt', systemPrompt(chat)];
  const prefs = settings(), setup = P.runnerSetup(chat, prefs);
  if (TM.on()) {
    args.push('--mcp-config', JSON.stringify({ mcpServers: { hq_team: { command: process.execPath, args: [path.join(ROOT, 'server/team-mcp.mjs')], env: { HQ_PORT: String(PORT), HQ_CHAT_ID: chat.id } } } }));
    // one --settings only: add the guard that keeps moved chats off the old app's commands
    const i = setup.args.indexOf('--settings'); if (i >= 0 && chat.loyaId) { const s = JSON.parse(setup.args[i + 1]); s.hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `"${process.execPath}" "${path.join(ROOT, 'server/old-app-guard.mjs')}"` }] }] }; setup.args[i + 1] = JSON.stringify(s); }
  }
  args.push(...setup.args);
  for (const d of TL.folders()) args.push('--add-dir', d);  // folders on the Tools page
  if (!linked(chat)) args.push('--name', chat.title);
  if (chat.sessionId) args.push('--resume', chat.sessionId);
  const claude = CC.pick(CLAUDE, prefs);  // the version that keeps Chrome when a chat reopens
  const bin = setup.nice ? '/usr/bin/nice' : claude, argv = setup.nice ? ['-n', String(setup.nice), claude, ...args] : args;
  const proc = KP.launch(chat.id, bin, argv, { cwd: chat.cwd || p.dir, env: { ...cleanEnv(), ...CC.runEnv(claude, CLAUDE), ...setup.env, HQ_CHAT_ID: chat.id, HQ_CHAT_NAME: String(chat.title || '').replace(/^\s*(🟢|🟡|🟠|⏸️?|🔴|🚨|🔥|✅|🔵)\s*/u, ''), HQ_PROJECT: chat.project }, stdio: ['pipe', 'pipe', 'pipe'] });
  const r = { proc, status: 'starting', buf: '', live: null, lastUsed: Date.now(), tools: {}, model: setup.model, effort: setup.effort };
  log('start', chat.id, chat.title, chat.sessionId || '(new)', setup.model, setup.effort);
  return wire(chat, r);
}
function wire(chat, r) {
  const proc = r.proc;
  runners[chat.id] = r;
  if (proc.kept) proc.info = () => ({ status: r.status, tools: r.tools, model: r.model, effort: r.effort });
  proc.stdout.on('data', d => {
    r.buf += d;
    let i;
    while ((i = r.buf.indexOf('\n')) >= 0) {
      const line = r.buf.slice(0, i); r.buf = r.buf.slice(i + 1);
      if (!line.trim()) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      try { onMessage(chat, r, m); } catch (e) { logErr('onMessage error', e); }
    }
  });
  let errTail = '';
  proc.stderr.on('data', d => { errTail = (errTail + d).slice(-2000); });
  if (!r.back) for (const it of items(chat.id)) if (it.kind === 'ask' && !it.answered) updateItem(chat.id, it.key, { answered: true, answer: 'expired' }); // left over from a process that is gone (a kept one still waits for its answer)
  proc.on('exit', code => {
    log('exit', chat.id, code);
    if (runners[chat.id] === r) delete runners[chat.id];
    if (code && code !== 143 && !r.stopping) addItem(chat.id, { kind: 'system', text: `Claude stopped (code ${code}). ${errTail.trim().split('\n').slice(-3).join(' ')}` });
    for (const it of items(chat.id)) if (it.kind === 'ask' && !it.answered) { it.answered = true; it.answer = 'expired'; }
    saveItems(chat.id);
    setStatus(chat.id, 'idle');
    setTimeout(drain, 50);
  });
  return r;
}

function send(r, obj) { r.proc.stdin.write(JSON.stringify(obj) + '\n'); r.lastUsed = Date.now(); }

function onMessage(chat, r, m) {
  r.lastUsed = Date.now();
  switch (m.type) {
    case 'system':
      if (m.subtype === 'init' && m.session_id && chat.sessionId !== m.session_id) {
        chat.sessionId = m.session_id; saveIndex();
      }
      if (m.subtype === 'status' && m.status === 'requesting') setStatus(chat.id, 'working');
      break;
    case 'stream_event': {
      const e = m.event;
      if (m.parent_tool_use_id) break; // sub-agent chatter stays folded
      if (e.type === 'content_block_start' && e.content_block?.type === 'text') r.live = '';
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
        r.live = (r.live || '') + e.delta.text;
        broadcast('delta', { chatId: chat.id, text: r.live });
      }
      if (e.type === 'content_block_start' && e.content_block?.type === 'thinking') broadcast('status', { chatId: chat.id, status: 'thinking' });
      break;
    }
    case 'assistant': {
      if (m.parent_tool_use_id) break;
      if (m.error || m.is_api_error_message) {
        const t = (m.message?.content || []).map(b => b.text).join(' ');
        addItem(chat.id, { kind: 'system', text: t || 'Claude returned an error.', err: true });
        if (/authenticat|log ?in/i.test(t)) { SIGNED_IN = false; broadcast('auth', { signedIn: false }); }
        break;
      }
      for (const b of m.message?.content || []) {
        if (b.type === 'thinking' && b.thinking?.trim() && settings().thinkingSummaries) addItem(chat.id, { kind: 'thinking', text: b.thinking });
        if (b.type === 'text' && b.text.trim()) { addItem(chat.id, { kind: 'assistant', text: b.text }); r.live = null; broadcast('delta', { chatId: chat.id, text: null }); }
        if (b.type === 'tool_use') {
          const it = addItem(chat.id, { kind: 'tool', toolId: b.id, name: b.name, input: b.input });
          r.tools[b.id] = it.key;
        }
      }
      break;
    }
    case 'user': {
      for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
        if (b.type === 'tool_result' && r.tools[b.tool_use_id]) {
          let out = typeof b.content === 'string' ? b.content : (b.content || []).map(c => c.text || (c.type === 'image' ? '[image]' : '')).join('\n');
          if (out.length > 6000) out = out.slice(0, 6000) + '\n…';
          const shots = keepShots(b.content);
          updateItem(chat.id, r.tools[b.tool_use_id], { result: out, isError: !!b.is_error, ...(shots.length ? { shots } : {}) });
        }
      }
      break;
    }
    case 'control_request': {
      const q = m.request || {};
      if (q.subtype === 'can_use_tool') {
        const prefs = settings(), tool = q.tool_name;
        const stopKind = tool === 'AskUserQuestion' ? null : P.stopFor(tool, q.input, prefs);
        const allow = () => {
          send(r, { type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'allow', updatedInput: q.input } } });
          if (prefs.showAutoYes) addItem(chat.id, { kind: 'auto', tool, text: toolLine(tool, q.input) });
        };
        const askOwner = () => {
          const STOPNAME = { money: 'Money', sending: 'Sending as you', posting: 'Posting', deleting: 'Deleting' };
          if (stopKind) P.logStop(stopKind, toolLine(tool, q.input), String(chat.title || ''));
          addItem(chat.id, { kind: 'ask', requestId: m.request_id, tool, input: q.input, reason: stopKind ? `Your stop: ${STOPNAME[stopKind]}. HQ asks you even in Full access.` : (q.decision_reason || ''), stop: stopKind || null });
          explainAsk(chat.id, items(chat.id).at(-1));
          setStatus(chat.id, 'waiting');
          if (prefs.notifyNeeds) P.banner('Needs you', String(chat.title || 'A chat'), prefs);
        };
        if (tool !== 'AskUserQuestion' && prefs.access === 'full' && !stopKind) { allow(); break; }
        // a stop word came up: only a real send, post, payment or delete gets to the owner, and not twice for one yes. Unsure, or no answer in time, still asks.
        if (stopKind && prefs.access === 'full' && prefs.smartStops) {
          if (tool === 'Bash' && readOnly(q.input?.command)) { allow(); break; }
          (async () => {
            const v = await PK.gate({ tool, input: q.input, record: chatRecord(chat.id) }).catch(() => null);
            if (runners[chat.id] !== r) return;
            const falseAlarm = v && !v.real && tool === 'Bash', yesAlready = v?.real && v.approved && ['sending', 'posting', 'deleting'].includes(v.kind) && stopKind !== 'money' && v.kind !== 'money';
            if (falseAlarm || yesAlready) { log('stop passed', falseAlarm ? 'not a real one' : 'already approved', stopKind, String(chat.title || ''), '|', v.why); P.logStop('passed', `${toolLine(tool, q.input)} (${v.why})`, String(chat.title || '')); allow(); }
            else askOwner();
          })();
          break;
        }
        // a question the owner already answered, here or in another chat or on a card: the chat gets that answer, the owner isn't asked again
        if (tool === 'AskUserQuestion' && (q.input?.questions || []).length) {
          (async () => {
            const was = await settledBefore(q.input.questions.map(askQ).join(' | '), 20000);
            if (runners[chat.id] !== r) return;
            if (!was) return askOwner();
            send(r, { type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'deny', message: `Not asked: ${alreadyLine(was)}. Use that answer and carry on; don't ask ${O()} this again. Only if something really changed since, ask again and say what changed.` } } });
            addItem(chat.id, { kind: 'system', text: `Not asked again: you already answered this${was.chat ? ` in ${was.chat}` : ''} (${was.a}).`, quiet: true });
            log('answer book: ask not shown in', String(chat.title || ''), '|', oneLine(was.a, 80));
          })();
          break;
        }
        askOwner();
      } else {
        send(r, { type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'not supported' } });
      }
      break;
    }
    case 'rate_limit_event': takeUsage(m.rate_limit_info); break;
    case 'result': {
      chat.updatedAt = Date.now();
      if (m.is_error && m.result && !items(chat.id).slice(-1)[0]?.text?.includes(m.result)) {
        addItem(chat.id, { kind: 'system', text: m.result, err: true });
      }
      if (m.usage) chat.lastUsage = { in: m.usage.input_tokens + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0), out: m.usage.output_tokens };
      chat.lastResultAt = Date.now();
      // how long the job took and what it would have cost, on the reply it ended with
      if (!r.compacting && m.duration_ms) { const last = [...items(chat.id)].reverse().find(x => x.kind === 'assistant'); if (last && !last.ran) last.ran = { ms: m.duration_ms, usd: +m.total_cost_usd || 0, turns: m.num_turns || 0 }; }
      saveIndex(); saveItems(chat.id);
      setStatus(chat.id, 'idle');
      const prefs = settings();
      if (r.compacting) { r.compacting = false; chat.lastUsage = null; addItem(chat.id, { kind: 'system', text: 'Squeezed while idle, so the next reply starts lighter.' }); }
      else if (m.is_error && /usage limit|rate limit|limit reached|out of usage/i.test(String(m.result || ''))) {
        if (prefs.onLimit === 'wait') {
          const reset = Math.min(...[USAGE?.fiveHour, USAGE?.week].filter(w => w && w.utilization >= 0.99).map(w => w.resetsAt * 1000).concat([Date.now() + 30 * 6e4]));
          limitUntil = reset; (held[chat.id] ||= []).push('Carry on where you left off.');
          addItem(chat.id, { kind: 'system', text: `Plan limit reached. HQ will carry on by itself at ${new Date(reset).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` });
          setTimeout(drain, reset - Date.now() + 5000);
        } else addItem(chat.id, { kind: 'system', text: 'Plan limit reached. Stopped here. Send a message when you want it to carry on.' });
        /* a plan limit always buzzes (the owner 12-14, like LOYA) */ P.banner('Plan limit', String(chat.title || ''), prefs);
      } else if (m.is_error) { if (prefs.notifyError) P.banner('Stopped with an error', String(chat.title || ''), prefs); }
      else if (prefs.notifyDone && !held[chat.id]?.length) P.banner('Done', String(chat.title || ''), prefs);
      setTimeout(drain, 50);
      break;
    }
  }
}

function ensureRunner(chat) { return runners[chat.id] || startRunner(chat); }

function sendUser(chat, text, opts = {}) {
  if (linked(chat) && busyElsewhere(chat)) {
    addItem(chat.id, { kind: 'system', text: chat.loyaId ? 'This chat is busy in LOYA right now, so HQ will not write to it yet (the two would write over each other). Try again a few minutes after it finishes there.' : 'This chat is open in the Claude app right now, so HQ will not write to it (the two would write over each other). Close or archive it there, or keep talking to it in the Claude app.' });
    return false;
  }
  if (linked(chat) && !runners[chat.id]) try { itemsCache[chat.id] = readTranscript(chat.sessionId); } catch {}
  if (!opts.hidden) addItem(chat.id, { kind: 'user', text });
  if (!opts.hidden) text += TM.riding(chat.id);
  if (!chat.titled && items(chat.id).filter(i => i.kind === 'user').length === 1) {
    chat.title = text.replace(/\s+/g, ' ').slice(0, 60); chat.titled = true;
  }
  chat.updatedAt = Date.now(); saveIndex(); saveItems(chat.id);
  if (opts.owner) setTimeout(() => typedAnswers(chat, text), 100);
  if (!SIGNED_IN) findClaude();
  const prefs = settings(), r0 = runners[chat.id], cap = PW.cap(prefs.maxRunning);
  if (opts.bg && PW.on()) {
    (bgHeld[chat.id] ||= []).push(text);
    addItem(chat.id, { kind: 'system', text: 'Waits for power: battery saver is on, so this background job starts when the Mac is plugged in.', quiet: true });
    broadcast('status', { chatId: chat.id, status: 'queued' }); pushList();
    return true;
  }
  // it stopped to ask the owner something and they typed instead of tapping: that IS the reply, so it goes in now (a yes/no card counts as no)
  const open = opts.owner && r0 ? items(chat.id).filter(i => i.kind === 'ask' && !i.answered && i.requestId) : [];
  if (open.length) {
    send(r0, { type: 'user', message: { role: 'user', content: text } });
    for (const it of open) {
      const q = it.tool === 'AskUserQuestion';
      send(r0, { type: 'control_response', response: { subtype: 'success', request_id: it.requestId, response: { behavior: 'deny', message: `${O()} typed a message instead of ${q ? 'picking an answer' : 'saying yes, so this was not approved'}. Read it next and deal with it first.${q ? ' Then ask again only what it left open.' : ''}` } } });
      updateItem(chat.id, it.key, { answered: true, typed: true, answer: 'You typed a reply' });
      if (q) noteAnswer({ q: (it.input?.questions || []).map(askQ).join(' | '), a: text, chatId: chat.id, ref: it.key });
    }
    saveItems(chat.id); setStatus(chat.id, 'working');
    return true;
  }
  if (r0 && r0.status !== 'idle' && prefs.msgWhileWorking === 'wait' && !opts.now) {
    (held[chat.id] ||= []).push(text);
    addItem(chat.id, { kind: 'system', text: 'Waits its turn: this goes in when the current reply ends.', quiet: true });
    return true;
  }
  if ((!r0 || r0.status === 'idle') && (busyCount() >= cap || Date.now() < limitUntil)) {
    (held[chat.id] ||= []).push(text);
    addItem(chat.id, { kind: 'system', text: Date.now() < limitUntil ? `Waiting for the plan to reset (${new Date(limitUntil).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}).` : cap < prefs.maxRunning ? `Queued: battery saver lets ${cap} chat${cap === 1 ? '' : 's'} work at once on battery. This starts when one finishes.` : `Queued: ${busyCount()} chats are already working (your limit is ${prefs.maxRunning}). This starts when one finishes.`, quiet: true });
    broadcast('status', { chatId: chat.id, status: 'queued' }); pushList();
    return true;
  }
  const r = ensureRunner(chat);
  send(r, { type: 'user', message: { role: 'user', content: text } });
  setStatus(chat.id, 'working');
  return true;
}

function answer(chat, key, body) {
  const it = items(chat.id).find(i => i.key === key);
  const r = runners[chat.id];
  if (!it || it.answered) return { ok: false, error: 'already answered' };
  if (!r) { // HQ restarted while this card was open: the tap still counts, it goes in as a message
    if (linked(chat)) { it.answered = true; it.answer = 'expired'; return { ok: false, error: 'chat restarted, send a new message' }; }
    const q = it.tool === 'AskUserQuestion', said = body.allow ? (q && body.answers ? Object.entries(body.answers).map(([k, v]) => `${k} ${v}`).join(' | ') : 'yes') : `no${body.note ? ': ' + body.note : ''}`;
    updateItem(chat.id, key, { answered: true, ...(body.allow && body.answers ? { answers: body.answers } : {}), answer: body.allow ? (body.answers ? Object.values(body.answers).join(', ') : 'allowed') : `no${body.note ? ': ' + body.note : ''}` });
    saveItems(chat.id);
    sendUser(chat, `[From HQ Decisions] ${O()} answered what you were waiting on when HQ restarted. ${q ? `Answer: ${said}` : `You asked: "${plainAsk(it).q}" (${toolLine(it.tool, it.input).slice(0, 300)}). ${O()} said ${said}`}. Carry on from there.`);
    return { ok: true };
  }
  let response;
  if (body.allow) {
    const input = { ...it.input };
    if (it.tool === 'AskUserQuestion' && body.answers) input.answers = body.answers;
    response = { behavior: 'allow', updatedInput: input };
    if (body.always && it.tool !== 'AskUserQuestion') response.updatedPermissions = [{ type: 'addRules', rules: [{ toolName: it.tool }], behavior: 'allow', destination: 'session' }];
  } else {
    response = { behavior: 'deny', message: body.note ? `${O()} said no: ${body.note}` : `${O()} said no.` };
  }
  send(r, { type: 'control_response', response: { subtype: 'success', request_id: it.requestId, response } });
  updateItem(chat.id, key, { answered: true, ...(body.allow && body.answers ? { answers: body.answers } : {}), answer: body.allow ? (body.answers ? Object.values(body.answers).join(', ') : 'allowed') : `no${body.note ? ': ' + body.note : ''}` });
  saveItems(chat.id);
  if (it.tool === 'AskUserQuestion' && body.allow && body.answers) for (const v of Object.values(body.answers)) closeTwinDecision(chat.id, v);
  if (it.tool === 'AskUserQuestion' && body.allow && body.answers) for (const q of it.input?.questions || []) if (body.answers[q.question]) noteAnswer({ q: askQ(q), a: body.answers[q.question], chatId: chat.id, ref: it.key });
  setStatus(chat.id, 'working');
  return { ok: true };
}

function stop(chat) {
  const r = runners[chat.id];
  if (!r) return;
  send(r, { type: 'control_request', request_id: crypto.randomUUID(), request: { subtype: 'interrupt' } });
  addItem(chat.id, { kind: 'system', text: 'Stopped.' });
  // a hung tool call can ignore the interrupt (Daily briefing 12-14 ran on 90 min after Stop): still busy after 30s, end the process; the next message resumes the chat
  setTimeout(() => {
    if (runners[chat.id] !== r || r.status === 'idle') return;
    log('stop: interrupt ignored, ending', chat.id);
    r.stopping = true; r.proc.kill(); setTimeout(() => { if (runners[chat.id] === r) r.proc.kill('SIGKILL'); }, 5000);
  }, 30000);
}

// let idle processes go; resume picks the chat back up on the next message
setInterval(() => {
  for (const [id, r] of Object.entries(runners)) {
    const c = chats[id];
    if (r.status === 'idle' && !r.compacted && settings().idleCompact && c?.lastUsage?.in > 200000 && Date.now() - r.lastUsed > 2 * 6e4 && !held[id]?.length) {
      r.compacted = r.compacting = true; send(r, { type: 'user', message: { role: 'user', content: '/compact' } }); setStatus(id, 'working'); continue;
    }
    if (r.status === 'idle' && Date.now() - r.lastUsed > IDLE_MS) { r.stopping = true; r.proc.stdin.end(); setTimeout(() => r.proc.kill(), 5000); }
  }
}, 60000);

// ---------- the team: chats message each other, routines start chats (see team.mjs; off until data/team.json turns it on) ----------
TM.init(DATA, {
  chats: () => chats, owner: O, log,
  busy: c => runners[c.id] && runners[c.id].status !== 'idle' ? runners[c.id].status : held[c.id]?.length || bgHeld[c.id]?.length ? 'queued' : linked(c) && busyElsewhere(c) ? 'elsewhere' : 'idle',
  room: () => Date.now() >= limitUntil && busyCount() < PW.cap(settings().maxRunning),
  send: (c, text) => sendUser(c, text),
  asking: c => !!pendingAsk(c.id),
  start: ({ title, project, cwd, reportsTo }) => {
    const id = crypto.randomUUID().slice(0, 8);
    chats[id] = { id, title, titled: true, project: projectOf(project).id, cwd: cwd || undefined, reportsTo: reportsTo || '', model: settings().workerModel, modelSet: false, createdAt: Date.now(), updatedAt: Date.now() };
    saveIndex(); pushList(); return chats[id];
  },
  close: c => { c.archived = true; c.archivedAt = Date.now(); runners[c.id]?.proc.kill(); saveIndex(); pushList(); },
  // did this chat answer after a time? (a reply from Claude, not a system line)
  answered: (c, since) => { try { return items(c.id).some(i => i.kind === 'assistant' && (i.at || 0) >= since - 1000) || (c.lastResultAt || 0) >= since; } catch { return true; } },
  review: ({ title, why, chatId, from }) => { const it = addItem2({ kind: 'review', title, why, chatId, from, area: 'ceo', due: 'today' }); if (it && from === 'HQ watch') { it.status = 'fyi'; saveItem(it); } return it; },
  clockCheck: alert => clockCheck(alert),
});
// the Mac clock (clock/clock.py, launchd com.bradyos.clock): ticks every 30s and runs schedule.txt
const CLOCK_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'clock');
function clockCheck(alert) {
  let st; try { st = JSON.parse(fs.readFileSync(path.join(CLOCK_DIR, 'state.json'), 'utf8')); } catch { return; }
  const tick = (st._tick?.at || 0) * 1000;
  if (tick && Date.now() - tick > 10 * 6e4) alert('clock-stopped-' + new Date().toLocaleDateString('en-CA'), 'The Mac clock stopped', `It last ticked ${new Date(tick).toLocaleString('en-US')}. Clock jobs (daily video wake-up, car checks, comment sends) are not running. Tell the CTO.`);
  // the old clock folder (before Dec 12 it lived in LOYA OS): a job added there would never run now
  try { const o = `${HOME}/LOYA OS/Ventures/CTO/tools/clock/schedule.txt`, m = fs.statSync(o).mtimeMs; if (m > Date.parse('2026-12-12T21:00:00Z')) alert('oldclock-' + Math.round(m), 'A clock job was added to the old clock, which no longer runs', `Someone changed ${o}. Move the line into ~/HQ-App/clock/schedule.txt (or use ~/HQ-App/clock/clock add).`); } catch {}
  // a job whose last run failed (rc not 0) in the last day
  let names = []; try { names = fs.readdirSync(path.join(CLOCK_DIR, 'logs')).filter(f => f.endsWith('.log')); } catch {}
  for (const f of names) {
    let tail = ''; try { const b = fs.readFileSync(path.join(CLOCK_DIR, 'logs', f), 'utf8'); tail = b.slice(-3000); } catch { continue; }
    const lines = tail.trim().split('\n'), last = [...lines].reverse().find(l => /\brc[= ]-?\d+/.test(l)); if (!last) continue;
    const rc = +last.match(/\brc[= ](-?\d+)/)[1], when = Date.parse(last.slice(0, 19).replace(' ', 'T')) || 0;
    if (rc !== 0 && when && Date.now() - when < 864e5) alert(`clockjob-${f}-${new Date().toLocaleDateString('en-CA')}`, `Clock job "${f.replace(/\.log$/, '')}" failed`, last.slice(0, 280));
  }
}
function teamApi(p, b) {
  if (p === '/api/team/tell') return TM.tell(b);
  if (p === '/api/team/start') return TM.start(b);
  if (p === '/api/team/wake') return TM.wake(b);
  if (p === '/api/team/inbox') return { messages: TM.inbox(b.from || '') };
  if (p === '/api/team/routine') return b.op === 'run' ? TM.run(b.id, b.why) : b.op === 'on' || b.op === 'off' ? TM.setRoutine(b.id, b.op === 'on') : { routines: TM.routines().map(({ job, ...r }) => r) };
  if (p === '/api/team/read') {
    const f = TM.find(b.to, chats[b.from]); if (f.error) return f;
    const list = (linked(f.chat) || f.chat.sessionId) && transcriptPath(f.chat.sessionId) ? readTranscript(f.chat.sessionId, 120) : items(f.chat.id);
    const n = Math.min(40, Math.max(1, +b.n || 8));
    return { title: f.chat.title, id: f.chat.id, messages: list.filter(i => (i.kind === 'user' || i.kind === 'assistant') && i.text).slice(-n).map(i => ({ who: i.kind === 'user' ? (/^\[HQ /.test(i.text) ? 'another chat' : O()) : 'chat', at: i.at, text: i.text.slice(0, 6000) })) };
  }
  // hq chat rename|pin|unpin|unhide: tidy a chat so the owner can find it (big project = its own pinned chat)
  if (p === '/api/team/chat') {
    const t = String(b.to || '').trim(), bare = t.replace(/^local_(cp-)?/, ''), sl = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const all = Object.values(chats).filter(c => c.kind !== 'retired');
    let c = all.find(x => x.id === t || x.loyaId === t || x.sessionId === bare || (x.loyaId && x.loyaId.replace(/^local_(cp-)?/, '') === bare));
    if (!c && t) { const hits = all.filter(x => sl(x.title) === sl(t) || sl(x.name) === sl(t)); const near = hits.length ? hits : all.filter(x => sl(x.title).includes(sl(t))); if (near.length > 1) return { error: `More than one chat matches: ${near.slice(0, 5).map(x => `${x.title} (${x.id})`).join(', ')}. Use the id.` }; c = near[0]; }
    if (!c) return { error: `No chat called "${t}". See hq team.` };
    if (b.op === 'rename') { const title = String(b.text || '').replace(/\s+/g, ' ').trim().slice(0, 80); if (!title) return { error: 'Give the new name.' }; c.title = title; c.titled = c.userTitled = true; }
    else if (b.op === 'pin') c.pinned = true;
    else if (b.op === 'unpin') c.pinned = false;
    else if (b.op === 'unhide') { c.archived = false; c.done = false; c.autoArchived = false; c.loyaArch = true; c.archivedAt = undefined; }
    else return { error: 'chat needs rename, pin, unpin or unhide.' };
    c.updatedAt = Date.now(); saveIndex(); pushList();
    return { ok: true, title: c.title, id: c.id };
  }
  if (p === '/api/team/close') {
    const f = TM.find(b.to, chats[b.from]); if (f.error) return f;
    const me = chats[b.from];
    if (f.chat.kind === 'ceo') return { error: 'Managers are never put away.' };
    if (f.chat.pinned) return { error: 'The owner pinned that chat.' };
    if (me && me.id !== f.chat.id && me.project !== 'ceo' && TM.bossOf(f.chat)?.id !== me.id) return { error: 'That chat is not under you.' };
    if (runners[f.chat.id] && runners[f.chat.id].status !== 'idle' && me?.id !== f.chat.id) return { error: 'It is still working.' };
    if (pendingAsk(f.chat.id)) return { error: 'It is waiting on the owner.' };
    const shut = () => { f.chat.archived = true; f.chat.archivedAt = Date.now(); runners[f.chat.id]?.proc.kill(); saveIndex(); pushList(); };
    if (me?.id === f.chat.id) setTimeout(shut, 90000); else shut();
    return { ok: true, title: f.chat.title };
  }
  return { error: 'unknown' };
}

// ---------- voice: local speech-to-text (whisper.cpp), nothing leaves the Mac ----------
const WHISPER_PORT = 4810;
// the big model (large-v3-turbo) when it is there, else the small English one
const WHISPER_MODEL = [`${HOME}/.cache/whisper-cpp/ggml-large-v3-turbo-q5_0.bin`, `${HOME}/.cache/whisper-cpp/ggml-small.en-q5_1.bin`].find(f => fs.existsSync(f)) || `${HOME}/.cache/whisper-cpp/ggml-small.en-q5_1.bin`;
const WHISPER_VAD = `${HOME}/.cache/whisper-cpp/ggml-silero-v5.1.2.bin`;  // skips silence so whisper doesn't invent words
const WHISPER_BIN = ['/opt/homebrew/bin/whisper-server', '/usr/local/bin/whisper-server'].find(f => fs.existsSync(f));
const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(f => fs.existsSync(f));
let whisper = null;
const voiceReady = () => !!(WHISPER_BIN && FFMPEG && fs.existsSync(WHISPER_MODEL));
async function whisperUp() {
  try { const r = await fetch(`http://127.0.0.1:${WHISPER_PORT}/`, { signal: AbortSignal.timeout(500) }); return r.status < 500; } catch { return false; }
}
async function ensureWhisper() {
  if (await whisperUp()) return true;
  if (!whisper) {
    const vad = fs.existsSync(WHISPER_VAD) ? ['--vad', '-vm', WHISPER_VAD] : [];
    whisper = spawn(WHISPER_BIN, ['-m', WHISPER_MODEL, '--host', '127.0.0.1', '--port', String(WHISPER_PORT), '-nt', ...vad], { stdio: 'ignore' });
    whisper.on('exit', () => { whisper = null; });
    log('whisper started');
  }
  for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 250)); if (await whisperUp()) return true; }
  return false;
}
function toWav(input) {
  const file = typeof input === 'string';
  return new Promise((resolve, reject) => {
    const ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file ? input : 'pipe:0', '-ar', '16000', '-ac', '1', '-f', 'wav', 'pipe:1']);
    const out = []; ff.stdout.on('data', d => out.push(d));
    ff.on('error', reject);
    ff.stdin.on('error', () => {});
    ff.on('close', code => { const b = Buffer.concat(out); (code === 0 || file) && b.length > 3200 ? resolve(b) : reject(new Error('Could not read the recording')); });
    if (file) ff.stdin.end(); else ff.stdin.end(input);
  });
}
const VOCAB = () => H.words(sections()).join(', ');
async function transcribe(audio, words) {
  if (!voiceReady()) throw new Error('Voice needs whisper-cpp and ffmpeg (brew install whisper-cpp ffmpeg).');
  if (!(await ensureWhisper())) throw new Error('Speech-to-text did not start.');
  return hearWav(await toWav(audio), (Array.isArray(words) && words.length ? words.slice(0, 60).join(', ') : VOCAB()).slice(0, 600) + '.');
}
async function hearWav(wav, hint) {
  if (!(await ensureWhisper())) throw new Error('Speech-to-text did not start.');
  const fd = new FormData();
  fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'voice.wav');
  fd.append('response_format', 'json');
  fd.append('temperature', '0');
  fd.append('language', 'en');
  // names he uses, so whisper spells them right
  fd.append('prompt', hint || '');
  const r = await fetch(`http://127.0.0.1:${WHISPER_PORT}/inference`, { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) });
  const j = await r.json(); if (!r.ok || j.error) throw new Error(String(j.error || r.status));
  return String(j.text || '').replace(/\[(BLANK_AUDIO|MUSIC|Music)\]/g, '').replace(/\s+/g, ' ').trim();
}
PK.init({ claude: () => CLAUDE, env: cleanEnv, cwd: path.join(DATA, 'cleanup'), owner: O, signedIn: () => SIGNED_IN });
setTimeout(() => { for (const x of listInbox()) pickCard(x.id); }, 45000); // open decisions that came without a pick
VO.init({ dir: path.join(DATA, 'voice'), ready: () => { ensureWhisper(); }, hear: async (wav, hint) => (await hearWav(wav, hint)).replace(/\b(um+|uh+|erm)\b[,.]?\s*/gi, '').trim() });
setTimeout(() => { if (voiceReady() && os.totalmem() > 15e9) ensureWhisper(); }, 6000); // warm, so the first words aren't slow
// Dictation cleanup: Haiku turns raw speech into what the owner meant (drops "no wait" take-backs, filler, false starts).
const CLEAN_RAW = fs.readFileSync(path.join(ROOT, 'server/dictation-prompt.txt'), 'utf8');
const CLEAN_PROMPT = () => CLEAN_RAW.replace(/^Spell these names exactly like this:.*$/m, `Spell these names exactly like this: ${H.words(sections()).join(', ')}.`);
const CLEAN_DIR = path.join(DATA, 'cleanup'); fs.mkdirSync(CLEAN_DIR, { recursive: true });
function cleanup(text) {
  return new Promise(resolve => {
    if (!text || text.split(/\s+/).length < 4) return resolve(text);
    const p = spawn(CLAUDE, ['-p', '--model', 'claude-haiku-5-5', '--tools', '', '--strict-mcp-config', '--setting-sources', '',
      '--no-session-persistence', '--system-prompt', CLEAN_PROMPT()], { cwd: CLEAN_DIR, env: cleanEnv() });
    let out = ''; p.stdout.on('data', d => out += d);
    const t = setTimeout(() => { p.kill(); resolve(text); }, 15000);
    p.on('close', code => { clearTimeout(t); const o = out.trim(); resolve(code === 0 && o && o.length < text.length * 1.5 + 40 ? o : text); });
    p.on('error', () => { clearTimeout(t); resolve(text); });
    p.stdin.end(text);
  });
}

// Talk to Claude on the client page: the page's claude.use('sample'), answered by Haiku on this Mac's own Claude. No tools, one at a time.
let sampleBusy = false;
function clientSample(msgs, res) {
  if (!SIGNED_IN) return json(res, 503, { code: 'not_granted' });
  if (!Array.isArray(msgs) || !msgs.length) return json(res, 400, { code: 'error' });
  if (sampleBusy) return json(res, 429, { code: 'rate_limited' });
  const prompt = msgs.slice(-14).map(m => (m.role === 'user' ? 'USER: ' : 'ASSISTANT: ') + String(m.content || '').slice(0, 200000)).join('\n\n') + '\n\nASSISTANT:';
  sampleBusy = true;
  const p = spawn(CLAUDE, ['-p', '--model', 'claude-haiku-5-5', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence'], { cwd: CLEAN_DIR, env: cleanEnv() });
  let out = '', done = false;
  const end = (code, body) => { if (done) return; done = true; sampleBusy = false; clearTimeout(t); json(res, code, body); };
  const t = setTimeout(() => { p.kill(); end(504, { code: 'error' }); }, 120000);
  p.stdout.on('data', d => out += d);
  p.on('close', c => out.trim() && !c ? end(200, { text: out.trim() }) : end(500, { code: 'error' }));
  p.on('error', () => end(500, { code: 'error' }));
  res.on('close', () => { if (!done) { p.kill(); done = true; sampleBusy = false; clearTimeout(t); } });
  p.stdin.end(prompt);
}

// ---------- first-run setup (a new install): sign in, tell HQ about you, plan, build ----------
// Answers are kept in data/setup.json so a refresh picks up where it left off.
const SETUP_FILE = path.join(DATA, 'setup.json');
const setupState = () => { try { return JSON.parse(fs.readFileSync(SETUP_FILE, 'utf8')); } catch { return { answers: {}, plan: null, step: 'signin' }; } };
const saveSetup = s => { fs.writeFileSync(SETUP_FILE, JSON.stringify(s, null, 2)); return s; };
let signinProc = null, signinUrl = '';
function startSignin() {
  if (SIGNED_IN) return { signedIn: true };
  if (!signinProc) {
    signinUrl = '';
    signinProc = spawn(CLAUDE, ['auth', 'login', '--claudeai'], { env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    const grab = d => { const m = String(d).match(/https:\/\/\S+/); if (m && !signinUrl) { signinUrl = m[0]; broadcast('signin', { url: signinUrl }); } };
    signinProc.stdout.on('data', grab); signinProc.stderr.on('data', grab);
    signinProc.on('close', () => { signinProc = null; findClaude(); readAccount(); broadcast('auth', { signedIn: SIGNED_IN }); });
    signinProc.on('error', () => { signinProc = null; });
    // poll too, in case the login finishes in the browser before the process exits
    const t0 = Date.now(), iv = setInterval(() => { findClaude(); if (SIGNED_IN || Date.now() - t0 > 10 * 60e3) { clearInterval(iv); if (SIGNED_IN) { readAccount(); broadcast('auth', { signedIn: true }); signinProc?.kill(); } } }, 3000);
  }
  return { signedIn: false, url: signinUrl };
}
const PLAN_ICONS = ['briefcase', 'chart', 'rocket', 'target', 'mail', 'calendar', 'shop', 'people', 'money', 'doc', 'flame', 'home', 'heart', 'leaf', 'sun', 'plane', 'dumbbell', 'coffee', 'book', 'car', 'music', 'mic', 'camera', 'film', 'pen', 'brush', 'code', 'wrench', 'bulb', 'game', 'star', 'ball', 'ticket', 'puzzle', 'grid', 'compass'];
const PLAN_PROMPT = `You set up HQ, a Mac app where a person talks to one CEO chat that hands jobs to manager chats, one manager per folder.
From what the person wrote, plan their sections (big areas of their life and work) and the folders inside each (one per business, project or area they actually named).
Reply with ONLY a JSON object, no other text:
{"sections":[{"name":"Work","icon":"briefcase","folders":[{"name":"Acme Studio","about":"one plain line on what this folder is for"}]}],"words":["names, brands and odd words they used"],"firstJobs":["three small first jobs the CEO could start on, each one short line"]}
Rules: 2 to 5 sections. 1 to 3 folders per section. Use their own names for businesses and projects. Section and folder names 1 to 3 words. Every icon must be one of: ${PLAN_ICONS.join(', ')}. Put a folder named "Tools" (for building and fixing their setup and automations) in the most work-like section. Keep personal life in its own section if they mention it.`;
const starterPlan = a => ({ sections: [
  { name: 'Work', icon: 'briefcase', folders: [{ name: 'Work', about: 'The main work, until we know more.' }, { name: 'Tools', about: 'Building and fixing the setup and automations.' }] },
  { name: 'Life', icon: 'heart', folders: [{ name: 'Personal', about: 'Life admin, health, money and people.' }] },
], words: [], firstJobs: ['Tell me the one thing you want off your plate this week.'], starter: true });
function cleanPlan(j) {
  const secs = (Array.isArray(j?.sections) ? j.sections : []).slice(0, 5).map(s => ({
    name: String(s?.name || '').replace(/[^\w &'-]/g, '').trim().slice(0, 28), icon: PLAN_ICONS.includes(s?.icon) ? s.icon : 'grid',
    folders: (Array.isArray(s?.folders) ? s.folders : []).slice(0, 3).map(f => ({ name: String(f?.name || '').replace(/[^\w &'-]/g, '').trim().slice(0, 32), about: String(f?.about || '').slice(0, 200) })).filter(f => f.name),
  })).filter(s => s.name && s.folders.length);
  if (!secs.length) return null;
  return { sections: secs, words: (j.words || []).map(String).filter(Boolean).slice(0, 40), firstJobs: (j.firstJobs || []).map(String).filter(Boolean).slice(0, 3) };
}
// setup step "Start from what Claude knows about me": one Claude call, no tools, writes a first-person profile
function knownProfile(text) {
  return new Promise(resolve => {
    if (!SIGNED_IN) return resolve({ error: 'Sign in first.' });
    if (!text.trim()) return resolve({ error: 'Nothing found to read.' });
    const p = spawn(CLAUDE, ['-p', '--model', 'claude-sonnet-5-5', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', K.PROMPT], { cwd: CLEAN_DIR, env: cleanEnv() });
    let out = ''; p.stdout.on('data', d => out += d);
    const t = setTimeout(() => { p.kill(); resolve({ error: 'Claude took too long. Try fewer sources, or skip.' }); }, 180000);
    p.on('close', () => { clearTimeout(t); const prof = out.trim(); resolve(prof ? { profile: prof.slice(0, 6000) } : { error: 'Claude did not answer. Try again, or skip.' }); });
    p.on('error', () => { clearTimeout(t); resolve({ error: 'Could not start Claude.' }); });
    p.stdin.end(text);
  });
}
// setup step "Bring in my Claude Code chats": Claude sorts the titles into folders (falls back to word matching)
function sortChats(items, folders) {
  const fallback = B.suggest(items, folders);
  return new Promise(resolve => {
    if (!SIGNED_IN || !items.length) return resolve(fallback);
    const ask = 'Folders:\n' + folders.map(f => `${f.project}: ${f.name}${f.about ? ' (' + f.about + ')' : ''}`).join('\n') + '\nceo: the CEO, for anything general\n\nChats:\n' + items.map((it, i) => `${i}. ${it.title} [ran in ${it.cwd.replace(HOME, '~')}]`).join('\n');
    const p = spawn(CLAUDE, ['-p', '--model', 'claude-sonnet-5-5', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', B.SORT_PROMPT], { cwd: CLEAN_DIR, env: cleanEnv() });
    let out = ''; p.stdout.on('data', d => out += d);
    const ok = new Set(['ceo', ...folders.map(f => f.project)]);
    const t = setTimeout(() => { p.kill(); resolve(fallback); }, 60000);
    p.on('close', () => { clearTimeout(t); let j = {}; try { j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)); } catch {} resolve(items.map((_, i) => ok.has(j[i]) ? j[i] : fallback[i])); });
    p.on('error', () => { clearTimeout(t); resolve(fallback); });
    p.stdin.end(ask);
  });
}
// Feedback › Ask a question: answered from HELP.md only
function feedbackAsk(q) {
  return new Promise(resolve => {
    const no = { answer: `I couldn't reach Claude just now. You can send the question on instead.`, known: false };
    if (!SIGNED_IN) return resolve(no);
    const p = spawn(CLAUDE, ['-p', '--model', 'claude-sonnet-5-5', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', F.ASK_PROMPT + F.guide()], { cwd: CLEAN_DIR, env: cleanEnv() });
    let out = ''; p.stdout.on('data', d => out += d);
    const t = setTimeout(() => { p.kill(); resolve(no); }, 60000);
    p.on('close', () => { clearTimeout(t); try { const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)); resolve({ answer: String(j.answer || '').slice(0, 2000), known: !!j.known }); } catch { resolve(out.trim() ? { answer: out.trim().slice(0, 2000), known: false } : no); } });
    p.on('error', () => { clearTimeout(t); resolve(no); });
    p.stdin.end(String(q).slice(0, 2000));
  });
}
function makePlan(answers, change, prev) {
  return new Promise(resolve => {
    if (!SIGNED_IN) return resolve(starterPlan(answers));
    const ask = [`Name: ${answers.name || ''}`, `About them and everything they do:\n${answers.dump || ''}`, answers.thin1 ? `Kind of work: ${answers.thin1}` : '', answers.thin2 ? `What they would hand off first: ${answers.thin2}` : '',
      `What they use Claude for: ${answers.useFor || ''}`, `What they wish it did on its own: ${answers.wish || ''}`,
      prev && change ? `\nThe current plan is:\n${JSON.stringify(prev)}\nThey want this changed: ${change}\nReturn the whole new plan.` : ''].filter(Boolean).join('\n');
    const p = spawn(CLAUDE, ['-p', '--model', 'claude-sonnet-5-5', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', PLAN_PROMPT], { cwd: CLEAN_DIR, env: cleanEnv() });
    let out = ''; p.stdout.on('data', d => out += d);
    const t = setTimeout(() => { p.kill(); resolve(prev || starterPlan(answers)); }, 90000);
    p.on('close', () => { clearTimeout(t); let j = null; try { j = cleanPlan(JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1))); } catch {} resolve(j || prev || starterPlan(answers)); });
    p.on('error', () => { clearTimeout(t); resolve(prev || starterPlan(answers)); });
    p.stdin.end(ask);
  });
}
const ASK_WORDS = { money: 'spending money', sending: 'sending messages as me', posting: 'posting in public', deleting: 'deleting things' };
const LEVEL_WORDS = { quick: 'uses Claude for quick questions', days: 'uses Claude most days', real: 'does real work with Claude', build: 'builds with Claude' };
const STYLE_WORDS = { plain: 'short and plain', why: 'plain, with a short why', teach: 'plain, and teach as you go' };
function buildSetup() {
  const st = setupState(), a = st.answers, plan = st.plan || starterPlan(a);
  const name = String(a.name || '').trim().slice(0, 60) || 'You', goesBy = name.split(/\s+/)[0];
  const root = H.root();
  fs.mkdirSync(root, { recursive: true });
  const asks = Object.keys(ASK_WORDS).filter(k => (a.asks || Object.keys(ASK_WORDS)).includes(k));
  // the owner's rules: every chat reads this (it sits above every folder)
  const rules = path.join(root, 'CLAUDE.md');
  if (!fs.existsSync(rules)) fs.writeFileSync(rules, [`# ${goesBy}'s rules`, '', `Made by HQ setup on ${new Date().toISOString().slice(0, 10)}. Edit freely: HQ never rewrites this file.`, '',
    `- Who I am: ${name}. Call me ${goesBy}.`, `- Talk style: ${STYLE_WORDS[a.style] || STYLE_WORDS.plain}.`,
    `- Claude level: ${LEVEL_WORDS[a.level] || 'not said'}${a.since ? `, for ${a.since}` : ''}.`,
    '', '## How my HQ works (always, whatever else is said)',
    '- One CEO chat sits above everything. It routes jobs to managers, checks their work and brings me only decisions and big items. It does not do the building itself.',
    '- Each big part of my work or life is a section, and each folder in it has a manager chat. The managers are where I do most of my talking.',
    '- A manager starts a new chat for each real job, checks it, and reports back to me and the CEO.',
    '- New big things get their own folder and manager instead of piling into an existing chat.', '',
    asks.length ? `- Always ask me first before: ${asks.map(k => ASK_WORDS[k]).join(', ')}.` : '- I said nothing needs asking first, but never spend money without asking.',
    '- Each folder has START.md (what it is, decisions) and memory/MEMORY.md (facts). Read them before you start; add a short line after any decision or new fact.',
    '- When I need to choose, ask with a question card (AskUserQuestion), your pick first.', ''].join('\n'));
  // the CEO's home holds everything said during setup
  const ceoDir = path.join(root, 'CEO');
  H.makeProjectDir(ceoDir, 'CEO', `${goesBy}'s CEO: the one chat above every section and manager. Routes jobs to managers, checks their work, brings ${goesBy} decisions.`);
  fs.writeFileSync(path.join(ceoDir, 'memory', 'about-me.md'), [`# About ${goesBy} (from HQ setup)`, '', `## In their words`, a.dump || '', a.thin1 ? `\nKind of work: ${a.thin1}` : '', a.thin2 ? `\nWould hand off first: ${a.thin2}` : '',
    `\n## Claude`, `Uses it for: ${a.useFor || '(not said)'}`, `Wishes it did on its own: ${a.wish || '(not said)'}`].join('\n') + '\n');
  H.addProject({ id: 'ceo', name: 'CEO', dir: ceoDir });
  const used = new Set(['ceo']), slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'folder';
  const secs = [];
  for (const s of plan.sections) {
    let sid = slug(s.name), n = 1; while (secs.some(x => x.id === sid)) sid = `${slug(s.name)}-${++n}`;
    const folders = [];
    for (const f of s.folders) {
      let pid = slug(f.name), k = 1; while (used.has(pid)) pid = `${slug(f.name)}-${++k}`; used.add(pid);
      const dir = s.folders.length === 1 && f.name === s.name ? path.join(root, s.name) : path.join(root, s.name, f.name);  // ~/HQ/<Section>/<Folder>
      H.makeProjectDir(dir, f.name, f.about);
      H.addProject({ id: pid, name: f.name, dir });
      folders.push({ project: pid, name: f.name });
    }
    secs.push({ id: sid, name: s.name, icon: s.icon, folders });
  }
  fs.writeFileSync(SECTIONS_FILE, JSON.stringify(secs, null, 2));
  H.setHome({ setupDone: true, owner: goesBy, ownerFull: name, root, agentsMd: null, globalRules: false, words: plan.words || [] });
  P.setProfile({ ...P.profile(), name, goesBy });
  P.save({ answerStyle: ['plain', 'why', 'teach'].includes(a.style) ? a.style : 'plain', stopMoney: true, stopSending: asks.includes('sending'), stopPosting: asks.includes('posting'), stopDeleting: asks.includes('deleting'), ...(a.appName ? { appName: String(a.appName).slice(0, 30) } : {}) });
  // the CEO chat, and one manager chat per folder (they start when first spoken to)
  const mk = (project, title, kind) => { const id = crypto.randomUUID().slice(0, 8); chats[id] = { id, title, titled: true, userTitled: true, project, kind, model: settings().workerModel, createdAt: Date.now(), updatedAt: Date.now() }; return chats[id]; };
  if (!Object.values(chats).some(c => c.project === 'ceo' && c.kind === 'ceo')) { const c = mk('ceo', 'CEO', 'ceo'); c.model = settings().headModel || c.model; }
  for (const s of secs) for (const f of s.folders) mk(f.project, `${f.name} manager`, 'ceo');
  saveIndex(); pushList(); broadcast('sections', secs);
  st.step = 'bring'; st.builtAt = Date.now(); saveSetup(st);
  return { ok: true, sections: secs, projects: PROJECTS, home: homeInfo() };
}
function finishSetup() {
  const st = setupState(), a = st.answers, ceo = Object.values(chats).find(c => c.project === 'ceo' && c.kind === 'ceo' && !c.archived);
  if (a.goal) P.setGoal({ main: { text: a.goal } }, GOAL_FILE());
  st.step = 'done'; st.doneAt = Date.now(); saveSetup(st);
  if (ceo && !st.kickedOff) {
    st.kickedOff = true; saveSetup(st);
    sendUser(ceo, [`[HQ setup just finished. This message is from HQ, not typed by ${H.owner()}.]`,
      `Read START.md and memory/about-me.md in your home folder, and ${H.root()}/CLAUDE.md for their rules.`,
      `Their sections and folders: ${sections().map(s => `${s.name} (${s.folders.map(f => f.name).join(', ')})`).join('; ')}. Each folder has a manager chat you can hand jobs to.`,
      a.goal ? `Their main goal: ${a.goal}.` : '', (st.plan?.firstJobs || []).length ? `First jobs you could suggest: ${st.plan.firstJobs.join(' | ')}.` : '',
      `Now greet ${H.owner()} in one or two short lines, then offer ONE first job as a yes/no question card (AskUserQuestion). Do not start work until they say yes.`].filter(Boolean).join('\n'), { hidden: true });
  }
  return { ok: true, ceoId: ceo?.id };
}

function readRaw(req, max = 25e6) {
  return new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > max) { req.destroy(); reject(new Error('too big')); } else parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts)));
  });
}

// ---------- pages: HTML files the owner's chats save in ~/HQ-Pages/<kind>/ ----------
// Served from their own port (4801), so a page can never reach HQ's own controls.
const PAGES_DIR = `${HOME}/HQ-Pages`;
const PAGE_KINDS = ['reports', 'picks', 'creative', 'plans', 'research', 'status'];
for (const k of PAGE_KINDS) fs.mkdirSync(path.join(PAGES_DIR, k), { recursive: true });
const HIDDEN_FILE = path.join(DATA, 'hidden-pages.json');
const hiddenPages = () => { try { return new Set(JSON.parse(fs.readFileSync(HIDDEN_FILE, 'utf8'))); } catch { return new Set(); } };
// claude.ai pages built for clients, demos and tests stay out of Pages
const TEST_PAGE = /test|demo|juniper|hollow oak|ruiz|coffee|assistant|sales sheet|portal test|runner up|control room|post kit/i;
const metaOf = (html, name) => (html.match(new RegExp(`<meta[^>]+name=["']${name}["'][^>]+content=["']([^"']*)`, 'i')) || [])[1];
function localPages() {
  const out = [];
  for (const k of PAGE_KINDS) {
    let files = []; try { files = fs.readdirSync(path.join(PAGES_DIR, k)).filter(f => f.endsWith('.html')); } catch {}
    for (const f of files) {
      const full = path.join(PAGES_DIR, k, f), st = fs.statSync(full);
      const html = fs.readFileSync(full, 'utf8').slice(0, 4000);
      const title = (html.match(/<title>([^<]*)/i) || [])[1]?.trim() || f.replace(/\.html$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-/g, ' ');
      out.push({ id: `f:${k}/${f}`, kind: k, title, from: metaOf(html, 'hq-from') || '', project: metaOf(html, 'hq-project') || '', at: st.mtimeMs, url: `http://127.0.0.1:${PORT + 1}/${k}/${encodeURIComponent(f)}`, phoneUrl: `/hqpage/${k}/${encodeURIComponent(f)}` });
    }
  }
  return out;
}
// a page saved again tells open windows, so a page shown beside its chat refreshes itself
// a new screenshot on the Mac: the open chat on the Mac offers to add it (never sent anywhere by itself)
const SHOT_DIR = (() => { try { const l = execFileSync('/usr/bin/defaults', ['read', 'com.apple.screencapture', 'location'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); if (l) return l.replace(/^~(?=\/)/, HOME); } catch {} return path.join(HOME, 'Desktop'); })();
const shotSeen = new Set();
try { fs.watch(SHOT_DIR, (ev, f) => { if (!f || !/^(Screenshot|Screen Shot|CleanShot).*\.(png|jpe?g)$/i.test(f) || shotSeen.has(f)) return; const full = path.join(SHOT_DIR, f); setTimeout(() => { try { const st = fs.statSync(full); if (Date.now() - st.birthtimeMs > 20000 || shotSeen.has(f)) return; shotSeen.add(f); broadcast('shot', { path: full, at: Date.now() }); } catch {} }, 700); }); } catch (e) { log('shot watch off', e.message); }
let pageTick = null;
try { fs.watch(PAGES_DIR, { recursive: true }, (ev, f) => { if (!f || !/\.html$/.test(f) || /(^|\/)(old|_kit)\//.test(f)) return; clearTimeout(pageTick); pageTick = setTimeout(() => broadcast('pages', { at: Date.now() }), 400); }); } catch (e) { log('page watch off', e.message); }
// preview pictures of pages (taken by the Mac app) and names the owner gave pages
const THUMBS = path.join(DATA, 'thumbs'); fs.mkdirSync(THUMBS, { recursive: true });
const thumbName = id => crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 20) + '.jpg';
const NAMES_FILE = path.join(DATA, 'page-names.json');
const pageNames = () => { try { return JSON.parse(fs.readFileSync(NAMES_FILE, 'utf8')); } catch { return {}; } };
const ORDER_FILE = path.join(DATA, 'page-order.json');  // the owner's drag order on the Pages screen
const pageOrder = () => { try { return JSON.parse(fs.readFileSync(ORDER_FILE, 'utf8')); } catch { return []; } };
function withExtras(list) {
  const names = pageNames();
  return list.map(x => {
    const f = path.join(THUMBS, thumbName(x.id)); let st = null; try { st = fs.statSync(f); } catch {}
    const fresh = st && st.mtimeMs >= (x.at || 0) - 1000;
    const chatId = x.fromId && chats[x.fromId] ? x.fromId : (Object.values(chats).find(c => !c.archived && x.from && splitEmoji(c.title).toLowerCase() === String(x.from).toLowerCase()) || {}).id || null;
    return { ...x, title: names[x.id] || x.title, thumb: st ? `/thumbs/${thumbName(x.id)}?v=${Math.round(st.mtimeMs)}` : null, needThumb: !fresh, chatId };
  });
}
// HQ's own pages get their picture here, in headless Chrome, so every card has one even with the Mac app closed.
// claude.ai pages need a signed-in browser, so the Mac app still takes those.
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shotQueue = new Map(); let shooting = false;
function queueShots(list) {
  if (!fs.existsSync(CHROME)) return new Set();
  for (const x of list) if (x.needThumb && !x.link && !x.hidden && x.url) shotQueue.set(x.id, x.url);
  shootNext();
  return new Set([...shotQueue.keys(), shooting].filter(Boolean));
}
function shootNext() {
  if (shooting || !shotQueue.size) return;
  const [id, url] = shotQueue.entries().next().value; shotQueue.delete(id); shooting = id;
  const tmp = path.join(os.tmpdir(), `hq-shot-${thumbName(id)}`), png = tmp + '.png', jpg = tmp + '.jpg';
  const done = ok => { if (ok) { try { fs.renameSync(jpg, path.join(THUMBS, thumbName(id))); broadcast('thumb', { id }); } catch {} } for (const f of [png, jpg]) try { fs.unlinkSync(f); } catch {} shooting = false; setTimeout(shootNext, 300); };
  const c = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${path.join(DATA, 'shot-profile')}`, '--window-size=1280,800', '--virtual-time-budget=3000', `--screenshot=${png}`, url], { stdio: 'ignore' });
  const kill = setTimeout(() => c.kill('SIGKILL'), 20000);
  c.on('exit', () => {
    clearTimeout(kill);
    if (!fs.existsSync(png)) return done(false);
    spawn('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '72', '--resampleWidth', '640', png, '--out', jpg], { stdio: 'ignore' }).on('exit', code => done(!code));
  });
}
const pagesServer = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const f = path.normalize(path.join(PAGES_DIR, decodeURIComponent(u.pathname)));
  if (req.method !== 'GET' || !f.startsWith(PAGES_DIR + '/') || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
});
pagesServer.listen(PORT + 1, '127.0.0.1');

// ---------- skills, plugins, connections ----------
const CLAUDE_DIR = `${HOME}/.claude`;
function frontmatter(file) {
  try {
    const t = fs.readFileSync(file, 'utf8').slice(0, 3000), m = t.match(/^---\n([\s\S]*?)\n---/);
    const get = k => ((m?.[1] || '').match(new RegExp(`^${k}:\\s*(.*)$`, 'm')) || [])[1]?.trim().replace(/^["']|["']$/g, '');
    return { name: get('name'), description: get('description') };
  } catch { return {}; }
}
// Skill use, counted in the background from Claude transcripts. Each file is scanned once and
// again only when it changes, so the server never waits on it.
const USE_FILE = path.join(DATA, 'skill-use.json');
let useCache = (() => { try { return JSON.parse(fs.readFileSync(USE_FILE, 'utf8')); } catch { return {}; } })(); // file -> {m, counts}
let scanning = false;
async function scanSkillUse() {
  if (scanning) return; scanning = true;
  try {
    const cutoff = Date.now() - 30 * 864e5, files = [];
    for (const d of fs.readdirSync(`${CLAUDE_DIR}/projects`)) {
      let names = []; try { names = fs.readdirSync(`${CLAUDE_DIR}/projects/${d}`); } catch { continue; }
      for (const n of names) if (n.endsWith('.jsonl')) { const f = `${CLAUDE_DIR}/projects/${d}/${n}`; const m = fs.statSync(f).mtimeMs; if (m > cutoff) files.push([f, m]); }
    }
    const keep = new Set(files.map(x => x[0]));
    for (const k of Object.keys(useCache)) if (!keep.has(k)) delete useCache[k];
    for (const [f, m] of files) {
      if (useCache[f]?.m === m) continue;
      const out = await new Promise(res => { const g = spawn('/usr/bin/grep', ['-o', '"name":"Skill","input":{"skill":"[^"]*"', f]); let o = ''; g.stdout.on('data', d => o += d); g.on('close', () => res(o)); g.on('error', () => res('')); });
      const counts = {};
      for (const line of out.split('\n')) { const k = (line.match(/"skill":"([^"]*)"/) || [])[1]; if (k) { const n = k.replace(/^.*:/, ''); counts[n] = (counts[n] || 0) + 1; } }
      useCache[f] = { m, counts };
    }
    fs.writeFileSync(USE_FILE, JSON.stringify(useCache));
  } catch (e) { log('skill scan', e.message); }
  scanning = false;
}
function countSkillUse() {
  const counts = {}, last = {};
  for (const v of Object.values(useCache)) for (const [n, c] of Object.entries(v.counts)) { counts[n] = (counts[n] || 0) + c; if (v.m > (last[n] || 0)) last[n] = v.m; }
  scanSkillUse();
  return { counts, last };
}
setTimeout(scanSkillUse, 5000);
setInterval(scanSkillUse, 15 * 6e4);
function listSkills() {
  const s = (() => { try { return JSON.parse(fs.readFileSync(`${CLAUDE_DIR}/settings.json`, 'utf8')); } catch { return {}; } })();
  const off = s.skillOverrides || {};
  const use = countSkillUse();
  const out = [];
  const add = (dir, source) => {
    let names = []; try { names = fs.readdirSync(dir); } catch {}
    for (const n of names) {
      const f = path.join(dir, n, 'SKILL.md'); if (!fs.existsSync(f)) continue;
      const fm = frontmatter(f), name = fm.name || n;
      out.push({ name, description: fm.description || '', source, on: off[name] !== 'off', uses: use.counts[name] || 0, lastUsed: use.last[name] || null, file: f });
    }
  };
  add(`${CLAUDE_DIR}/skills`, 'yours');
  try { for (const d of fs.readdirSync(`${CLAUDE_DIR}/skills/synced`)) if (!d.startsWith('.')) add(`${CLAUDE_DIR}/skills/synced/${d}`, 'claude.ai'); } catch {}
  const plugins = [];
  try {
    for (const d of fs.readdirSync(`${CLAUDE_DIR}/plugins/synced`)) {
      const dir = `${CLAUDE_DIR}/plugins/synced/${d}`;
      if (d.startsWith('.') || !fs.statSync(dir).isDirectory()) continue;
      for (const n of fs.readdirSync(dir)) {
        if (n.startsWith('.') || !fs.statSync(path.join(dir, n)).isDirectory()) continue;
        let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(dir, n + '.meta.json'), 'utf8')); } catch {}
        let pj = {}; try { pj = JSON.parse(fs.readFileSync(path.join(dir, n, '.claude-plugin/plugin.json'), 'utf8')); } catch {}
        add(path.join(dir, n, 'skills'), 'plugin: ' + (pj.name || n));
        plugins.push({ name: pj.name || n, description: pj.description || meta.description || '', source: 'claude.ai', version: pj.version || meta.version || '' });
      }
    }
  } catch {}
  let mcp = [];
  try { const c = JSON.parse(fs.readFileSync(`${HOME}/.claude.json`, 'utf8')); mcp = Object.entries(c.mcpServers || {}).map(([name, v]) => ({ name, kind: v.type || (v.url ? 'http' : 'local'), where: v.url || v.command || '' })); } catch {}
  out.sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
  return { skills: out, plugins, mcp, connectorsNote: 'claude.ai connectors (Gmail, Drive, Calendar, Make and more) come with your Claude login and show in every chat.' };
}
function setSkill(name, on) {
  const f = `${CLAUDE_DIR}/settings.json`;
  const s = JSON.parse(fs.readFileSync(f, 'utf8'));
  const bak = path.join(DATA, 'claude-settings.backup.json'); if (!fs.existsSync(bak)) fs.writeFileSync(bak, JSON.stringify(s, null, 2));
  s.skillOverrides = s.skillOverrides || {};
  if (on) delete s.skillOverrides[name]; else s.skillOverrides[name] = 'off';
  fs.writeFileSync(f, JSON.stringify(s, null, 2));
}
function macStatus() {
  const tail = readTailscale().state;
  let ver = ''; try { ver = execFileSync(CLAUDE, ['--version'], { env: cleanEnv(), timeout: 8000 }).toString().trim(); } catch {}
  return { claude: CLAUDE, version: ver, signedIn: SIGNED_IN, voice: voiceReady(), whisperRunning: !!whisper, tailscale: tail, running: Object.keys(runners).length, uptime: process.uptime(), data: DATA, pages: PAGES_DIR };
}
const GOAL_FILE = () => path.join(PROJECTS.find(p => p.id === 'ceo')?.dir || path.join(H.root(), 'CEO'), 'memory', 'goal.md');
P.migrateGoal(GOAL_FILE());
function sectionOf(project) { return sections().find(s => (s.folders || []).some(f => f.project === project))?.id || null; }
P.setSectionLookup(sectionOf);
function toolLine(tool, input) {
  const i = input || {};
  const what = i.command || i.file_path || i.path || i.url || i.pattern || i.description || '';
  return `${tool.replace(/^mcp__[^_]+__/, '')}${what ? ': ' + String(what).replace(/\s+/g, ' ').slice(0, 140) : ''}`;
}

// Finished chats archive themselves (Chats > Archive). Never: the CEO, seats, pinned, a typed title, an open ask, queued work, a running reply.
setInterval(() => {
  const pr = settings(); if (!pr.autoArchive) return;
  let n = 0;
  for (const c of Object.values(chats)) {
    if (c.archived || c.seat || c.kind === 'ceo' || c.project === 'ceo' || c.pinned || c.userTitled || !c.done) continue;
    if (runners[c.id] && runners[c.id].status !== 'idle') continue;
    if (pendingAsk(c.id) || held[c.id]?.length) continue;
    if (Date.now() - (c.doneAt || c.updatedAt) < pr.archiveAfterMin * 6e4) continue;
    if (pr.archiveOnlyOpened && !(c.openedAt > (c.lastResultAt || c.updatedAt))) continue;
    c.archived = true; c.archivedAt = Date.now(); c.autoArchived = true; runners[c.id]?.proc.kill(); n++;
  }
  if (n) { saveIndex(); pushList(); log('auto-archived', n); }
}, 60000);

// New skills wait for a yes (Skills > New skills wait for your yes)
const SEEN_FILE = path.join(DATA, 'skills-seen.json');
function gateSkills() {
  let seen = null; try { seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')); } catch {}
  const all = listSkills().skills;
  if (!seen) { fs.writeFileSync(SEEN_FILE, JSON.stringify({ names: all.map(s => s.name), held: [] })); return; }
  const fresh = all.filter(s => !seen.names.includes(s.name));
  if (!fresh.length) return;
  for (const s of fresh) {
    seen.names.push(s.name);
    if (s.source === 'yours' && settings().ownSkillsOn) { (seen.lately ||= []).unshift({ name: s.name, at: Date.now(), how: 'own' }); continue; }
    if (settings().holdNewSkills && s.on) { try { setSkill(s.name, false); seen.held.push({ name: s.name, description: s.description, source: s.source, file: s.file, at: Date.now() }); } catch {} }
  }
  if (seen.lately) seen.lately = seen.lately.slice(0, 12);
  fs.writeFileSync(SEEN_FILE, JSON.stringify(seen));
  if (seen.held.length) broadcast('notice', { text: `${fresh.length} new skill${fresh.length > 1 ? 's' : ''} waiting for your yes in Settings > Skills.`, kind: 'skills' });
}
const heldSkills = () => { try { return JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')).held || []; } catch { return []; } };
const skillsLately = () => { try { return JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')).lately || []; } catch { return []; } };
function decideSkill(name, yes) {
  const seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8'));
  seen.held = seen.held.filter(h => h.name !== name); if (yes) seen.lately = [{ name, at: Date.now(), how: 'yes' }, ...(seen.lately || [])].slice(0, 12); fs.writeFileSync(SEEN_FILE, JSON.stringify(seen));
  if (yes) setSkill(name, true);
}
setTimeout(gateSkills, 8000); setInterval(gateSkills, 5 * 6e4);

// Rules check-up (server/rules.mjs): finds what the owner had to repeat and what is stale. It applies nothing without their tap.
RU.init({ data: DATA, home: HOME, root: () => H.root(), dirs: () => PROJECTS.map(x => x.dir).filter(Boolean), chatDirs: () => [...new Set(Object.values(chats).filter(c => !c.archived && c.cwd).map(c => c.cwd))], teamRules: () => { try { return (JSON.parse(fs.readFileSync(path.join(DATA, 'team', 'rules.json'), 'utf8')).files || []).map(r => path.resolve(DATA, 'team', String(r.file).replace(/^~(?=\/)/, HOME))); } catch { return []; } }, owner: () => O(), claude: () => CLAUDE, env: cleanEnv, cwd: CLEAN_DIR, changed: () => broadcast('rules', { busy: RU.running() }) });
setInterval(() => { if (settings().rulesMonthly && SIGNED_IN && !PW.on() && busyCount() === 0 && RU.due()) RU.check('monthly'); }, 60 * 6e4);

// Evening recap: one Mac banner at the hour the owner picked (only if banners are on)
let recapDay = '';
setInterval(() => {
  const pr = settings(), now = new Date();
  if (!pr.eveningRecap || now.getHours() !== pr.eveningRecap || recapDay === now.toDateString()) return;
  recapDay = now.toDateString();
  const today = Object.values(chats).filter(c => c.updatedAt > now.setHours(0, 0, 0, 0));
  const open = listInbox().filter(x => x.status === 'open').length;
  P.banner('Evening recap', `${today.length} chats worked today. ${open} decisions waiting.`, pr);
}, 5 * 6e4);

// every message, page by page, for exports
function wholeTranscript(sid) {
  let all = readTranscript(sid);
  while (all[0]?.kind === 'older') { const b = all[0].before, more = readTranscript(sid, 300, b); if (!more.length || (more[0].kind === 'older' && more[0].before >= b)) { all.shift(); break; } all = more.concat(all.slice(1)); }
  return all;
}
// Export chats to Markdown (Privacy & data)
function exportChats() {
  const dir = path.join(HOME, 'HQ-Exports', new Date().toISOString().slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  for (const c of Object.values(chats)) {
    const list = linked(c) ? wholeTranscript(c.sessionId) : items(c.id);
    if (!list?.length) continue;
    const md = [`# ${c.title}`, '', `Project: ${c.project}. Started ${new Date(c.createdAt || c.updatedAt).toLocaleString()}.`, '',
      ...list.filter(i => ['user', 'assistant'].includes(i.kind)).map(i => `**${i.kind === 'user' ? O() : 'Claude'}** (${new Date(i.at).toLocaleString()})\n\n${i.text}\n`)].join('\n');
    fs.writeFileSync(path.join(dir, `${String(c.title).replace(/[^\w .-]+/g, '').trim().slice(0, 60) || c.id}-${c.id}.md`), md); n++;
  }
  return { dir, count: n };
}

// ---------- Decisions: things only the owner can do (decide, review, send) ----------
// Chats add items with ~/HQ-App/bin/hq. One JSON file per item in data/inbox/.
const INBOX = path.join(DATA, 'inbox'); fs.mkdirSync(INBOX, { recursive: true });
const RIGHT_NOW = `${HOME}/Desktop/Right Now`;
const readItem = f => { try { return JSON.parse(fs.readFileSync(path.join(INBOX, f), 'utf8')); } catch { return null; } };
// the owner 12-14: HQ watch notes already sitting in Review become notes (Settings > Rules check-up)
setTimeout(() => { try { for (const it of listInbox()) if (it.from === 'HQ watch' && it.status === 'open') { it.status = 'fyi'; saveItem(it); } } catch {} }, 5000);
const listInbox = () => fs.readdirSync(INBOX).filter(f => f.endsWith('.json')).map(readItem).filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
const saveItem = it => { fs.writeFileSync(path.join(INBOX, it.id + '.json'), JSON.stringify(it, null, 1)); broadcast('inbox', { id: it.id }); };
const enc = encodeURIComponent;
function autoLink(it) {
  if (it.link) return { url: it.link, label: it.linkLabel || 'Open' };
  const via = (it.via || '').toLowerCase();
  if ((via === 'outlook' || via === 'email') && it.email) return { url: `mailto:${it.email}?subject=${enc(it.subject || '')}&body=${enc(it.msg || '')}`, label: via === 'outlook' ? 'Open in Outlook' : 'Open email' };
  if (via === 'instagram' && it.handle) return { url: `https://ig.me/m/${String(it.handle).replace(/^@/, '')}`, label: `Open ${it.to || '@' + it.handle}'s DM` };
  if ((via === 'sms' || via === 'text' || via === 'imessage') && it.phone) return { url: `sms:${it.phone}&body=${enc(it.msg || '')}`, label: 'Open text' };
  return null;
}
function addItem2(b) {
  const kind = ['decide', 'review', 'send'].includes(b.kind) ? b.kind : 'decide';
  const it = {
    id: `${kind}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`, kind, status: 'open', createdAt: Date.now(),
    title: String(b.title || b.to || 'Untitled').slice(0, 300), why: b.why || '', area: b.area || chats[b.chatId]?.project || '',
    from: b.from || (b.chatId && chats[b.chatId] ? String(chats[b.chatId].title).replace(/^\s*(🟢|🟡|🟠|⏸️?|🔴|🚨|🔥|✅|🔵)\s*/u, '') : ''), chatId: b.chatId || null,
    due: b.due || '', yes: b.yes || (kind === 'review' ? 'Looks good' : 'Yes'), no: b.no || (kind === 'review' ? 'Change it' : 'No'),
    link: b.link || '', linkLabel: b.linkLabel || '', file: b.file || '',
    to: b.to || '', via: b.via || '', email: b.email || '', subject: b.subject || '', handle: b.handle || '', phone: b.phone || '', msg: b.msg || '',
    attach: Array.isArray(b.attach) ? b.attach : (b.attach ? [b.attach] : []), group: b.group || '',
    opts: Array.isArray(b.opts) ? b.opts : Array.isArray(b.option) && b.option.length > 1 ? b.option.map(o => { const [l, ...d] = String(o).split('|'); return { label: l.trim().slice(0, 80), does: d.join('|').trim().slice(0, 200) }; }) : null,
    pick: String(b.pick || '').slice(0, 80), pickWhy: String(b.pickWhy || '').slice(0, 300), files: Array.isArray(b.files) ? b.files : (b.file ? [b.file] : []),
    source: b.source || 'hq', loya: b.loya || null,
  };
  if (b.id) it.id = b.id;
  if (b.createdAt) it.createdAt = b.createdAt;
  it.auto = autoLink(it);
  saveItem(it); pickCard(it.id);
  return it;
}
// The owner's answer goes straight back to the chat that asked (when HQ can reach it); otherwise it waits for `hq answers`.
// the same question can sit in the chat and in Decisions: answering either one answers both (the owner 12-13: he answered a card and it came right back)
const optKey = s => String(s || '').replace(/\s*\(recommended\)/i, '').trim().toLowerCase();
function answerTwinInChat(c, it) {
  const a = it.answer; if (!runners[c.id] || it.kind !== 'decide' || !a || !['pick', 'yes', 'no'].includes(a.choice)) return false;
  const want = optKey(a.label || (a.choice === 'yes' ? it.yes : a.choice === 'no' ? it.no : ''));
  for (const q of items(c.id).filter(i => i.kind === 'ask' && !i.answered && i.requestId && i.tool === 'AskUserQuestion')) {
    const qs = q.input?.questions || [], o = qs.length === 1 && (qs[0].options || []).find(o => optKey(o.label) === want);
    if (o) return answer(c, q.key, { allow: true, answers: { [qs[0].question]: o.label } }).ok;
  }
  return false;
}
function closeTwinDecision(chatId, label) {
  const want = optKey(label); if (!want) return;
  for (const x of listInbox()) {
    if (x.chatId !== chatId || x.kind !== 'decide' || x.status !== 'open') continue;
    const opts = x.opts?.length ? x.opts.map(o => o.label) : [x.yes, x.no];
    if (!opts.some(l => optKey(l) === want)) continue;
    Object.assign(x, { status: 'answered', answer: { choice: 'pick', label: opts.find(l => optKey(l) === want), note: 'Answered in the chat', at: Date.now() }, delivered: Date.now() }); saveItem(x);
  }
}
function deliverAnswer(it) {
  const c = it.chatId && chats[it.chatId];
  if (!c || (linked(c) && busyElsewhere(c))) return false;
  if (answerTwinInChat(c, it)) { it.delivered = Date.now(); return true; }
  const a = it.answer;
  const words = it.kind === 'send' ? (a.choice === 'sent' ? 'sent it' : 'marked it handled') : a.choice === 'handled' ? 'marked it already handled' : a.choice === 'already' ? `already answered this (${a.note}): "${a.label}"` : `chose "${a.label || a.choice}"`;
  const text = `[From HQ Decisions] ${O()} ${words} on: "${it.title}"${a.note && a.choice !== 'already' ? `. Their note: ${a.note}` : ''}. Carry on from here.`;
  try { if (sendUser(c, text) !== false) { it.delivered = Date.now(); return true; } } catch {}
  return false;
}

// ---------- the answer book: what the owner already answered, anywhere, so no chat asks it again (the owner 12-14) ----------
// A tap on a card, a pick in a chat, or a typed reply to a question goes in. A new card or chat question that an answer here already settles
// never reaches the owner: the chat gets the answer instead. A new answer also closes the same question still waiting in other chats.
const ANSWERS = path.join(DATA, 'answers.json');
let answerBook = []; try { answerBook = JSON.parse(fs.readFileSync(ANSWERS, 'utf8')); } catch {}
const whenSaid = t => new Date(t).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const cardQ = x => [x.title, oneLine(x.why, 300), x.opts?.length ? 'Choices: ' + x.opts.map(o => o.label).join(' / ') : ''].filter(Boolean).join(' | ');
const askQ = q => [q.question, (q.options || []).length ? 'Choices: ' + q.options.map(o => o.label).join(' / ') : ''].filter(Boolean).join(' ');
const cardSaid = x => { const a = x.answer || {}, base = a.choice === 'handled' ? 'already handled it' : a.choice === 'sent' ? 'sent it' : a.choice === 'note' ? '' : a.label || (a.choice === 'yes' ? x.yes : a.choice === 'no' ? x.no : a.choice); return [base, a.note && `note: ${a.note}`].filter(Boolean).join('. '); };
function noteAnswer({ q, a, chatId, ref = '' }) {
  q = oneLine(q, 700); a = oneLine(a, 400); if (!q || !a || /^(loya|already)$/.test(a)) return null;
  const e = { at: Date.now(), q, a, chatId: chatId || '', chat: chatId && chats[chatId] ? String(chats[chatId].title) : '', ref };
  answerBook = [...answerBook.filter(x => Date.now() - x.at < 30 * 864e5), e].slice(-300);
  try { fs.writeFileSync(ANSWERS, JSON.stringify(answerBook, null, 1)); } catch (err) { log('answer book', err.message); }
  setTimeout(() => closeSettled(e), 200);
  return e;
}
const pastFor = () => answerBook.slice(-60).map(x => ({ ...x, when: whenSaid(x.at) }));
async function settledBefore(q, ms = 25000) {
  const key = oneLine(q, 700).toLowerCase(), exact = [...answerBook].reverse().find(x => x.q.toLowerCase() === key);
  if (exact) return { ...exact, when: whenSaid(exact.at) };
  if (!answerBook.length || !SIGNED_IN) return null;
  return Promise.race([PK.same({ q, past: pastFor() }).catch(() => null), new Promise(r => setTimeout(() => r(null), ms))]);
}
const alreadyLine = p => `${O()} already answered this ${p.chat ? `in "${p.chat}" ` : ''}on ${whenSaid(p.at)}: "${p.a}" (they were asked: "${oneLine(p.q, 200)}")`;
// the owner typed in a chat instead of tapping its card: a card from that chat the message plainly answers is closed, and the answer goes in the book
async function typedAnswers(chat, text) {
  const open = listInbox().filter(x => x.status === 'open' && x.source !== 'loya' && x.kind !== 'send' && x.chatId === chat.id).map(x => ({ x, q: cardQ(x), chat: x.from || '' }));
  if (!open.length || String(text).trim().length < 2) return;
  const hits = await PK.covers({ answer: { q: `(a message ${O()} typed in the chat "${chat.title}")`, a: oneLine(text, 400), chat: String(chat.title), when: whenSaid(Date.now()) }, open }).catch(() => []);
  for (const h of hits) {
    const x = readItem(h.x.id + '.json'); if (!x || x.status !== 'open') continue;
    Object.assign(x, { status: 'answered', answer: { choice: 'already', label: oneLine(text, 300), note: 'Answered in the chat', at: Date.now() }, delivered: Date.now() }); saveItem(x);
    log('answer book: typed reply closed card', x.id, '|', oneLine(x.title, 80));
    noteAnswer({ q: h.q, a: text, chatId: chat.id, ref: x.id });
  }
}
// a new answer: the same question still open on another card or in another chat gets it too
async function closeSettled(e) {
  const open = [];
  for (const x of listInbox()) if (x.status === 'open' && x.source !== 'loya' && x.kind !== 'send' && x.id !== e.ref) open.push({ type: 'card', x, q: cardQ(x), chat: x.from || '' });
  for (const c of Object.values(chats)) {
    if (!runners[c.id] || c.archived) continue;
    for (const it of items(c.id)) if (it.kind === 'ask' && !it.answered && it.requestId && it.tool === 'AskUserQuestion' && it.key !== e.ref)
      open.push({ type: 'ask', c, it, q: (it.input?.questions || []).map(askQ).join(' | '), chat: String(c.title) });
  }
  if (!open.length) return;
  const hits = await PK.covers({ answer: e, open: open.slice(0, 40) }).catch(() => []);
  for (const h of hits) {
    if (h.type === 'card') {
      const x = readItem(h.x.id + '.json'); if (!x || x.status !== 'open') continue;
      Object.assign(x, { status: 'answered', answer: { choice: 'already', label: e.a, note: `Answered ${e.chat ? `in ${e.chat} ` : ''}on ${whenSaid(e.at)}`, at: Date.now() } });
      deliverAnswer(x); saveItem(x); log('answer book: closed card', x.id, '|', oneLine(x.title, 80));
    } else {
      const r = runners[h.c.id]; if (!r || h.it.answered) continue;
      send(r, { type: 'control_response', response: { subtype: 'success', request_id: h.it.requestId, response: { behavior: 'deny', message: `Not asked: ${alreadyLine(e)}. Use that answer and carry on; don't ask ${O()} this again.` } } });
      updateItem(h.c.id, h.it.key, { answered: true, answer: `Already answered: ${e.a}` }); saveItems(h.c.id); setStatus(h.c.id, 'working');
      log('answer book: closed ask in', h.c.title);
    }
  }
}

// ---------- LOYA bridge: LOYA's open Decide, Review and To Send items show in HQ, taps flow back ----------
// where LOYA's Decisions tab keeps its data right now: its own relays say (it moved once, Dec 9, and HQ went stale)
function loyaTab() {
  let id = 'nt-mxgm55cmdeaa';
  try { id = fs.readFileSync(`${OSDIR}/Ventures/CTO/tools/decisions-relay/tabdata.py`, 'utf8').match(/^TABDIR = .*newtabs\/([\w-]+)"/m)?.[1] || id; } catch {}
  return `${HOME}/.loya-os/data/newtabs/${id}/data.json`;
}
const LOYA_REVIEW = `${OSDIR}/Ventures/CTO/tools/review/items.json`;
const LOYA_AREA = { life: 'personal', money: 'personal', people: 'personal', travel: 'personal' };
const batchName = b => { const w = String(b || '').split('-').slice(1).join(' '); return ({ instagram: 'Instagram DMs', email: 'emails', craigslist: 'Craigslist replies', upwork: 'Upwork proposals', 'ko fi': 'Ko-fi messages', soundbetter: 'SoundBetter messages', other: 'messages' })[w] || (w ? w + ' messages' : ''); };
function loyaSync() {
  let d, rv = [];
  try { d = JSON.parse(fs.readFileSync(loyaTab(), 'utf8')); } catch { return; }
  try { rv = JSON.parse(fs.readFileSync(LOYA_REVIEW, 'utf8')); if (!Array.isArray(rv)) rv = rv.items || []; } catch {}
  // An answer hides a card only if it came after the card was posted, so a repost with the same id shows again.
  // Decide cards from before Dec 10 carry only a date: their answer stays final. Review's "posted" is Mac local time.
  const lastAt = list => { const m = new Map(); for (const a of list || []) if (!a.undone) m.set(a.id, Date.parse(a.at) || 0); return m; };
  const dAt = lastAt(d.answers), rAt = lastAt(d.rv_answers), cleared = new Set(d.cleared || []), sent = new Set(d.ts_sent || []);
  // (reposts from before this fix on Dec 10 stay settled: they were stale by then)
  const postedAt = x => (x.posted >= '2026-12-10' && Date.parse(x.posted)) || 0, answeredBefore = (m, x) => m.has(x.id) && !(postedAt(x) > m.get(x.id));
  const want = new Map();
  const area = p => LOYA_AREA[p] || p || '';
  for (const x of d.items || []) if (!answeredBefore(dAt, x) && !cleared.has(x.id))
    want.set('loya-d-' + x.id, { kind: 'decide', title: x.q, area: area(x.p), from: x.to || '', due: x.due || '', link: x.link || '', linkLabel: x.linkLabel || '', opts: x.opts || null, files: x.file ? [x.file] : (x.files || []), loya: { kind: 'decide', id: x.id, chat: x.chat, to: x.to, q: x.q }, postedAt: postedAt(x), createdAt: postedAt(x) || Date.parse(x.date) || Date.now() });
  for (const x of rv) if (!answeredBefore(rAt, x) && !cleared.has(x.id))
    want.set('loya-r-' + x.id, { kind: 'review', title: x.q, area: area(x.p), from: x.to || '', due: x.due || '', link: x.link || '', opts: x.opts || null, files: x.files || (x.file ? [x.file] : []), loya: { kind: 'review', id: x.id, chat: x.chat, to: x.to, q: x.q }, postedAt: postedAt(x), createdAt: postedAt(x) || Date.parse(x.date) || Date.now() });
  const batches = {};
  for (const x of d.ts_items || []) if (!sent.has(x.id)) (batches[x.batch] ||= []).push(x);
  for (const xs of Object.values(batches)) for (const x of xs)
    want.set('loya-s-' + x.id, { kind: 'send', title: x.to, to: x.to, area: area(x.p), from: x.from || '', msg: x.text || '', link: x.link || '', linkLabel: x.linkLabel || '', attach: x.files || [], group: xs.length > 1 ? batchName(x.batch) : '', loya: { kind: 'send', id: x.id, chat: x.chat, to: x.to }, createdAt: Date.parse(x.date) || Date.now() });
  const have = new Map(listInbox().filter(x => x.source === 'loya').map(x => [x.id, x]));
  let changed = 0; const ids = [];
  for (const [id, b] of want) {
    const cur = have.get(id);
    if (!cur) { ids.push('a:' + id); addItem2({ ...b, id, source: 'loya' }); changed++; }
    // posted again after it was answered here: open it again; the old answer is kept in history, never dropped
    else if (cur.status !== 'open' && b.postedAt && b.postedAt > (cur.answer?.at ?? Infinity)) {
      ids.push('r:' + id); (cur.history ||= []).push({ status: cur.status, answer: cur.answer, delivered: cur.delivered, postedAt: cur.postedAt || 0 });
      delete cur.answer; delete cur.delivered; Object.assign(cur, b, { status: 'open', title: String(b.title || '').slice(0, 300) }); cur.auto = autoLink(cur); saveItem(cur); changed++;
    }
    else if (cur.status === 'open' && (cur.title !== String(b.title || '').slice(0, 300) || cur.msg !== (b.msg || ''))) { ids.push('u:' + id); Object.assign(cur, b, { title: String(b.title || '').slice(0, 300) }); cur.auto = autoLink(cur); saveItem(cur); changed++; }
  }
  for (const [id, cur] of have) if (!want.has(id) && cur.status === 'open') { cur.status = 'answered'; cur.answer = { choice: 'loya', label: 'Answered in LOYA', at: Date.now() }; cur.delivered = Date.now(); saveItem(cur); changed++; }
  if (changed) log(`loya sync: ${changed} changed ${ids.join(' ')}`);
}
function loyaAnswer(it) {
  const a = it.answer, L = it.loya; if (!L) return false;
  const opt = (it.opts || []).find(o => o.label === a.label);
  const payload = L.kind === 'send' ? { kind: 'send', id: L.id, what: a.choice === 'handled' ? 'handled' : 'sent' }
    : { kind: L.kind, id: L.id, chat: L.chat, to: L.to, q: L.q, a: a.choice === 'note' ? a.note : (a.label || a.choice), does: opt?.does || '', note: a.choice === 'note' ? '' : a.note, handled: a.choice === 'handled' };
  try { execFileSync('/usr/bin/python3', [path.join(ROOT, 'server/loya_bridge.py')], { env: { ...process.env, HQ_OSDIR: OSDIR }, input: JSON.stringify(payload), timeout: 15000 }); it.delivered = Date.now(); return true; }
  catch (e) { log('loya answer failed', e.message); return false; }
}
// read-only: the owner's open asks, to-dos and finished work from LOYA, shown in HQ's asks bar and Needs you panel. HQ never writes to LOYA's files;
// hiding a row here only hides it in HQ.
const LOYA_DATA = `${HOME}/.loya-os/data`, MIRROR_HIDE = path.join(DATA, 'mirror-hidden.json');
let mirrorHidden = new Set(); try { mirrorHidden = new Set(JSON.parse(fs.readFileSync(MIRROR_HIDE, 'utf8'))); } catch {}
const mirrorFiles = new Map();
function mirrorRead(f) {
  try { const m = fs.statSync(f).mtimeMs, c = mirrorFiles.get(f); if (c?.m === m) return c.d; const d = JSON.parse(fs.readFileSync(f, 'utf8')); mirrorFiles.set(f, { m, d }); return d; } catch { return mirrorFiles.get(f)?.d || null; }
}
const loyaFresh = at => Date.now() - lwhen(at) < 2 * 36e5; // LOYA's word on what is moving counts only while it is recent: the owner works in HQ now
function loyaWork() {
  const out = { asks: [], todo: [], needs: [] };
  const list = mirrorRead(`${LOYA_DATA}/engine/chats.json`); if (!Array.isArray(list)) return out;
  const them = new Map(list.map(c => [c.id, c])), mine = new Map(Object.values(chats).filter(c => c.loyaId).map(c => [c.loyaId, c]));
  const who = id => { const c = mine.get(id), t = c?.title || them.get(id)?.title || 'Chat'; return { chatId: c?.id || '', chat: splitEmoji(t), title: t, project: c?.project || '', loya: true }; };
  const show = id => !mirrorHidden.has(id), past = (id, at) => { const c = mine.get(id); return !!c && (!!runners[c.id] && !!itemsCache[c.id]?.length && runners[c.id].lastUsed > at || (c.lastResultAt || 0) > at); };
  for (const a of Object.values(mirrorRead(`${LOYA_DATA}/ready-asks.json`)?.asks || {})) {
    if (!show(a.id)) continue;
    const r = a.ready;
    if (r?.at > (a.acked || 0)) { if (!r.fold) out.asks.push({ id: a.id, text: oneLine(a.text, 160), at: a.at, doneAt: r.at, state: 'done', note: oneLine(r.what, 140), link: r.link || '', ...who(r.chat || a.chat) }); }
    else if (!r && !a.acked) { const v = a.verdict; if (past(a.chat, a.at) || past(v?.chat, a.at) || !loyaFresh(them.get(a.chat)?.lastActivityAt)) continue; out.asks.push({ id: a.id, text: oneLine(a.text, 160), at: a.at, doneAt: null, state: 'going', note: oneLine(v?.now || 'Working', 120), ...who(v?.kind === 'waiting' && v.chat || a.chat) }); }
  }
  for (const c of Object.values(mirrorRead(`${LOYA_DATA}/action-cards.json`)?.cards || {}))
    if (!c.done && !c.dismissed && !/^app:/.test(c.do || '') && show(c.id)) // (LOYA's own app updates aren't HQ's to show)
      out.todo.push({ id: c.id, text: oneLine(c.what, 140), detail: c.detail || '', link: /^https:\/\//.test(c.do || '') ? c.do : '', label: oneLine(c.label || '', 12), at: c.at, ...who(c.chat) });
  for (const c of list) if (!c.archived) for (const k of c.cards || []) {
    if (/^(ready_|act_)/.test(k.toolUseId || '') || !show(k.toolUseId)) continue;
    const q = k.questions?.[0]?.question; if (q && !past(c.id, Date.parse(k.at) || 0)) out.needs.push({ id: k.toolUseId, kind: 'question', text: 'Asks: ' + oneLine(q, 140), at: Date.parse(k.at) || Date.now(), ...who(c.id) });
  }
  for (const k of ['asks', 'needs']) out[k] = out[k].filter(x => x.chatId); // a chat HQ doesn't have can't be opened or answered here
  return out;
}
// what used the plan this week, by chat and model (server/share.mjs reads this Mac's own records at low priority, off the main loop)
let SHARE = null, shareRun = null;
function planShare() {
  const reset = (USAGE?.week?.resetsAt || 0) * 1000, since = (reset > Date.now() ? reset : Date.now()) - 7 * 864e5;
  if (SHARE && SHARE.since === since && Date.now() - SHARE.at < 30 * 60e3) return SHARE;
  return shareRun ||= new Promise(done => {
    let out = '';
    const p = spawn('/usr/bin/nice', ['-n', '10', process.execPath, path.join(ROOT, 'server', 'share.mjs'), String(since)], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    const t = setTimeout(() => p.kill(), 120000);
    p.stdout.on('data', d => out += d);
    p.on('error', () => {});
    p.on('close', () => {
      clearTimeout(t); shareRun = null;
      let s; try { s = JSON.parse(out).s; } catch { return done({ error: true, chats: [], models: [] }); }
      const mine = new Map(Object.values(chats).filter(c => c.sessionId).map(c => [c.sessionId, c])), by = new Map(), model = new Map(); let all = 0, other = 0;
      for (const [sid, m] of Object.entries(s)) {
        const c = mine.get(sid); let sum = 0;
        for (const [k, v] of Object.entries(m)) { if (!/^claude-/.test(k)) continue; sum += v; const n = k.replace(/^claude-/, '').replace(/-(\d+)-(\d{1,2})(?!\d).*/, ' $1.$2').replace(/^./, x => x.toUpperCase()); model.set(n, (model.get(n) || 0) + v); }
        all += sum; if (c) by.set(c, (by.get(c) || 0) + sum); else other += sum;
      }
      const pc = v => all ? Math.round(v / all * 1000) / 10 : 0, top = [...by].sort((a, b) => b[1] - a[1]);
      const rows = top.slice(0, 10).map(([c, v]) => ({ id: c.id, title: c.title, pct: pc(v) }));
      const rest = top.slice(10).reduce((n, x) => n + x[1], 0);
      if (rest) rows.push({ id: '', title: `${top.length - 10} other chats`, pct: pc(rest) });
      if (other) rows.push({ id: '', title: 'Outside HQ (Claude app, terminal, background work)', pct: pc(other) });
      done(SHARE = { at: Date.now(), since, chats: rows, models: [...model].sort((a, b) => b[1] - a[1]).map(([name, v]) => ({ name, pct: pc(v) })) });
    });
  });
}

// the week report: numbers from this Mac's own Claude history, added up by a low priority helper (server/week.mjs) only when someone looks
const WEEKS = path.join(DATA, 'weeks');
let weekProc = null, weekAt = 0;
function weekScan() {
  if (weekProc || Date.now() - weekAt < 60000 || PW.on()) return; weekAt = Date.now();
  weekProc = spawn('/usr/bin/nice', ['-n', '10', process.execPath, path.join(ROOT, 'server', 'week.mjs'), DATA], { stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  weekProc.on('close', code => { weekProc = null; if (code) log('week report', 'code ' + code); }); weekProc.on('error', e => { weekProc = null; log('week report', e.message); });
}
const weekList = () => { try { return fs.readdirSync(WEEKS).filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).map(f => f.slice(0, 10)).sort().reverse(); } catch { return []; } };
const weekRead = w => mirrorRead(path.join(WEEKS, w + '.json'));
const weekEnd = w => { const d = new Date(w + 'T00:00'); d.setDate(d.getDate() + 7); return +d; };
const weekName = w => { const f = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); return `Your week, ${f(w + 'T12:00')} to ${f(weekEnd(w) - 36e5)}`; };
// what LOYA worked out it saved that week (read only); left out when it makes no claim
const weekSaved = w => { const d = mirrorRead(`${LOYA_DATA}/weekly/${w}/data.json`), n = Math.round(d?.saved?.net || 0); return d?.saved_claim && n > 0 ? { saved: n } : {}; };
// the routines that are switched on, read only: name, when, and the newest chat each one made
// the Routines sheet, like LOYA: what each job does, when it runs next, its last runs, and the alarms chats set for themselves
function routineSheet() {
  if (!TM.routinesOn()) return { routines: [], alarms: [] };
  const all = Object.values(chats).filter(c => /^🔁/u.test(c.title || ''));
  const next = r => { if (!r.on) return 0; const base = Math.floor(Date.now() / 6e4) * 6e4; for (let i = 1; i <= 8 * 1440; i++) if (TM.due(r.cron, new Date(base + i * 6e4))) return r.until && new Date(base + i * 6e4).toLocaleDateString('en-CA') > r.until ? 0 : base + i * 6e4; return 0; };
  const routines = TM.routines().map(r => ({ id: r.id, name: r.title, on: r.on, when: r.when || r.cron, job: r.job.slice(0, 4000), next: next(r),
    runs: all.filter(c => c.title.startsWith(`🔁 ${r.title} · `)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6).map(c => ({ chatId: c.id, at: c.createdAt, said: String(c.lastWord || '').slice(0, 220), state: runners[c.id] && runners[c.id].status !== 'idle' ? 'working' : pendingAsk(c.id) ? 'needs you' : '' })) }));
  const alarms = (TM.wake({ op: 'list' }).alarms || []).map(a => ({ at: a.at, text: String(a.text || '').slice(0, 200), chatId: a.chatId, toName: a.toName })).sort((a, b) => a.at - b.at);
  return { routines: routines.sort((a, b) => b.on - a.on || (a.next || 9e15) - (b.next || 9e15)), alarms };
}
function routineList() {
  if (TM.routinesOn()) return TM.routines().map(r => ({ id: r.id, name: r.title, when: r.on ? (r.when && r.when[0].toUpperCase() + r.when.slice(1)) : 'Off', last: r.last, chatId: r.chatId, on: r.on })).sort((a, b) => b.on - a.on || b.last - a.last);
  let on = []; try { on = fs.readdirSync(`${HOME}/Library/LaunchAgents`).map(f => f.match(/^com\.loyaos\.routine\.([\w-]+)\.plist$/)?.[1]).filter(Boolean); } catch {}
  const runs = Object.values(chats).filter(c => /^🔁/u.test(c.title || ''));
  return on.map(id => {
    let t = ''; try { t = fs.readFileSync(`${OSDIR}/routines/${id}.md`, 'utf8').slice(0, 1500); } catch {}
    const get = k => (t.match(new RegExp(`^${k}: *"?(.*?)"? *$`, 'm')) || [])[1] || '';
    const name = get('title') || get('name') || id.replace(/-/g, ' ').replace(/^./, m => m.toUpperCase()), when = get('when');
    const last = runs.filter(c => c.title.replace(/^🔁\s*/u, '').toLowerCase().startsWith(name.toLowerCase())).sort((a, b) => (!!a.archived - !!b.archived) || b.updatedAt - a.updatedAt);
    return { id, name, when: when && when[0].toUpperCase() + when.slice(1), last: Math.max(0, ...last.map(c => c.updatedAt || 0)), chatId: last[0]?.id || '' };
  }).sort((a, b) => b.last - a.last);
}
const weekPages = () => weekList().filter(w => weekEnd(w) <= Date.now() && (weekRead(w)?.days || []).some(d => d.chats.length)).map(w => ({ id: 'week:' + w, kind: 'reports', title: weekName(w), from: '', project: '', at: weekEnd(w), ...weekSaved(w), hours: Math.round((weekRead(w)?.days || []).reduce((n, d) => n + (d.hours || 0), 0)), url: `http://127.0.0.1:${PORT}/week.html?w=${w}`, phoneUrl: `/week.html?w=${w}` }));
function weekData(w) {
  const all = weekList(); if (!all.includes(w)) w = all[0]; const x = w && weekRead(w); if (!x) return {};
  const pv = weekRead(all[all.indexOf(w) + 1] || ''), secs = {}; for (const s of sections()) for (const f of s.folders) secs[f.project] = s.name; secs.ceo = 'CEO';
  const a = +new Date(w + 'T00:00'), b = weekEnd(w);
  return { ...x, weeks: all, prev: pv ? { hours: pv.days.reduce((n, d) => n + d.hours, 0) } : null, sections: secs, built: localPages().filter(p => p.at >= a && p.at < b && !p.id.startsWith('week:')).map(p => ({ title: p.title, kind: p.kind })) };
}
// live status from LOYA, read-only: who is working, waiting on the owner, or done, plus chats started there since the move.
// It only decorates HQ's list (nothing here is written back), and HQ's own run or Done tap always wins when it's newer.
let LST = {};
const tPaths = new Map();
const tPath = sid => { if (!tPaths.get(sid)) tPaths.set(sid, transcriptPath(sid)); return tPaths.get(sid); };
const lwhen = t => Date.parse(t) || 0;
// it counts as needing the owner only if its last message really asks something
const WHY = {};
function whyYou(c, at) {
  const k = c.id + at; if (WHY[c.id]?.k !== k) { let t = ''; try { t = askedIn(items(c.id).filter(i => i.kind === 'assistant' && i.text).at(-1)?.text); } catch {} WHY[c.id] = { k, t: oneLine(t, 220) }; }
  return WHY[c.id].t;
}
function loyaStatus() {
  if (!clients.size) return; // nobody is looking: do nothing, save the battery
  const list = mirrorRead(`${LOYA_DATA}/engine/chats.json`); if (!Array.isArray(list)) return;
  const ver = mirrorRead(`${LOYA_DATA}/verdicts.json`) || {}, sn = mirrorRead(`${LOYA_DATA}/seen.json`) || {}, nest = mirrorRead(`${LOYA_DATA}/nest.json`) || {}, sb = mirrorRead(`${LOYA_DATA}/sidebar-store.json`) || {}, os_ = mirrorRead(`${LOYA_DATA}/os.json`) || {};
  const mine = new Map(Object.values(chats).filter(c => c.loyaId).map(c => [c.loyaId, c])), them = new Map(list.map(c => [c.id, c]));
  const sids = new Set(Object.values(chats).map(c => c.sessionId)), plain = t => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
  const groupOf = c => (sb.chats?.[c.id] || {}).g ?? c.groupId, gname = id => (sb.sections || []).find(x => x.id === id && x.kind === 'manual')?.name;
  // 1. chats started in LOYA since the move: same session, same folder on disk, put under the same group
  if (mine.size) for (const c of list) {
    const own = mine.get(c.id);
    if (own && c.archived && !own.archived && !own.loyaArch && lwhen(c.lastActivityAt) >= (own.lastResultAt || 0)) { own.archived = own.loyaArch = true; saveIndex(); pushList(); }
    // a chat made a manager in LOYA after it came over (GENERAL, Dec 13): becomes one here too
    if (own && c.seat && !c.archived && !own.archived && own.kind !== 'ceo') { own.kind = 'ceo'; own.name ||= plain(c.title); own.reportsTo = ''; saveIndex(); pushList(); log('loya manager', c.title); }
    const run = /^🔁/u.test(c.title || '');
    if (own || sids.has(c.cliSessionId) || !c.cliSessionId || !(gname(groupOf(c)) || c.archived || run) || !tPath(c.cliSessionId)) continue;
    const g = groupOf(c), kin = list.find(x => mine.has(x.id) && groupOf(x) === g && PROJECTS.some(y => y.id === mine.get(x.id).project) && mine.get(x.id).project !== 'ceo');
    let project = kin && mine.get(kin.id).project;
    if (!project && (c.archived || !gname(g))) project = mine.get(them.get(nest[c.id]?.parentId)?.id)?.project || 'ceo';
    if (!project) {
      project = plain(gname(g)).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-') || 'folder';
      const secs = sections(), space = { company: 'ventures' }[os_.groupSpace?.[g]] || os_.groupSpace?.[g] || 'ventures';
      const seat = list.find(x => x.seat && groupOf(x) === g);
      if (!PROJECTS.some(x => x.id === project)) H.addProject({ id: project, name: plain(gname(g)), dir: seat?.cwd || c.cwd });
      if (!secs.some(x => x.folders.some(f => f.project === project))) { (secs.find(x => x.id === space) || secs[0]).folders.push({ project, name: gname(g) }); fs.writeFileSync(SECTIONS_FILE, JSON.stringify(secs, null, 2)); broadcast('sections', secs); }
    }
    const id = 'ly-' + c.cliSessionId.slice(0, 8), par = them.get(nest[c.id]?.parentId); if (chats[id]) continue;
    chats[id] = { id, title: c.title, titled: true, userTitled: true, project, cwd: c.cwd, sessionId: c.cliSessionId, imported: 'LOYA', loyaId: c.id, model: c.model || 'claude-opus-5-5', effort: c.effort || '', kind: c.seat ? 'ceo' : '', name: c.seat ? plain(c.title) : '',
      reportsTo: par ? plain(par.title) : '', pinned: false, archived: !!c.archived, createdAt: lwhen(c.createdAt) || Date.now(), updatedAt: lwhen(c.lastActivityAt) || Date.now() };
    mine.set(c.id, chats[id]); saveIndex(); log('loya chat added', c.title);
  }
  // 2. where each one stands
  const next = {}, past10 = Date.now() - 10 * 864e5;
  for (const [lid, c] of mine) {
    const l = them.get(lid); if (!l || l.archived || c.archived) continue;
    const at = lwhen(l.lastActivityAt); if (at <= Math.max(c.lastResultAt || 0, c.doneTouched || 0)) continue;
    const v = ver[lid], cur = v && at - v.turn < 5000, f = tPath(c.sessionId); let mt = 0; try { mt = fs.statSync(f).mtimeMs; } catch {}
    const work = !!l.runnerPid && Date.now() - Math.max(at, mt) < 90000 && !cur, ask = (l.cards || []).some(k => !/^(ready_|act_)/.test(k.toolUseId || ''));
    next[c.id] = { at, seen: sn[lid] || 0, st: ask ? 'you' : work ? 'work' : cur && !l.seat ? ({ done: 'done', needs_you: at > past10 && whyYou(c, at) ? 'you' : '', waiting: loyaFresh(at) ? 'going' : '' }[v.kind] || '') : '' };
  }
  const sig = JSON.stringify(next); if (sig !== loyaStatus.sig) { loyaStatus.sig = sig; LST = next; pushList(); }
}
setTimeout(loyaStatus, 4000); setInterval(loyaStatus, 15000);
setTimeout(loyaSync, 3000);
setInterval(loyaSync, 60000);
// a folder with no manager: the chat the folder's other chats report to is its manager (the owner 12-13: GENERAL had no ring and wasn't on top)
function adoptManagers() {
  const live = Object.values(chats).filter(c => !c.archived), bare = t => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '').trim().toLowerCase();
  let n = 0;
  for (const proj of new Set(live.map(c => c.project))) {
    if (!proj || proj === 'ceo' || live.some(c => c.project === proj && c.kind === 'ceo')) continue;
    const here = live.filter(c => c.project === proj);
    const best = here.map(c => ({ c, k: here.filter(x => x !== c && x.reportsTo && bare(x.reportsTo) === bare(c.name || c.title)).length })).filter(x => x.k).sort((a, b) => b.k - a.k)[0];
    if (!best) continue;
    best.c.kind = 'ceo'; best.c.name ||= String(best.c.title || '').replace(/^[^\p{L}\p{N}]+/u, '').trim(); best.c.reportsTo = ''; n++; log('folder manager', proj, best.c.title);
  }
  if (n) { saveIndex(); pushList(); }
}
setTimeout(adoptManagers, 4000);
setInterval(adoptManagers, 10 * 6e4);
// ---------- end LOYA bridge ----------

// ---------- http ----------
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4', '.pdf': 'application/pdf',  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const okHost = h => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h || '');
// big answers go out squeezed when they travel (a phone on cell data), about 5 times smaller
const squeeze = (res, n) => n > 2000 && /\bgzip\b/.test(res.req?.headers['accept-encoding'] || '') && !/^(::1|(::ffff:)?127\.)/.test(res.req.socket.remoteAddress || '');
function json(res, code, obj) {
  const b = JSON.stringify(obj);
  if (!squeeze(res, b?.length || 0)) { res.writeHead(code, { 'content-type': 'application/json' }); return res.end(b); }
  zlib.gzip(b, { level: 5 }, (e, z) => { if (e) { res.writeHead(code, { 'content-type': 'application/json' }); return res.end(b); } res.writeHead(code, { 'content-type': 'application/json', 'content-encoding': 'gzip' }); res.end(z); });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = ''; req.on('data', d => { b += d; if (b.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
  });
}

// ---------- phone: HQ also listens on this Mac's private Tailscale address ----------
// Only the owner's own devices are on their tailnet, and each must pair once with the code (QR in Settings > Phone & voice).
const TOKEN_FILE = path.join(DATA, 'phone-token');
const PHONE_TOKEN = (() => { try { return fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch { const t = crypto.randomBytes(24).toString('hex'); fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 }); return t; } })();
const TS_BINS = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'].filter(f => fs.existsSync(f));
let TS = { state: 'off', ip: null, name: null };
function readTailscale() {
  for (const b of TS_BINS) {
    try {
      const t = JSON.parse(execFileSync(b, ['status', '--json'], { timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }).toString());
      TS = { state: t.BackendState === 'Running' ? 'on' : (t.BackendState || 'off').toLowerCase(), ip: (t.Self?.TailscaleIPs || []).find(x => x.includes('.')) || null, name: (t.Self?.DNSName || '').replace(/\.$/, '') || null };
      return TS;
    } catch {}
  }
  TS = { state: 'off', ip: null, name: null }; return TS;
}
let phoneServer = null, phoneIp = null, phoneSeen = 0;
const MAC_NAME = (() => { try { return execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { timeout: 3000 }).toString().trim(); } catch { return os.hostname().replace(/\.local$/, ''); } })();
function syncPhoneListener() {
  readTailscale();
  const want = TS.state === 'on' ? TS.ip : null;
  if (want === phoneIp) return;
  if (phoneServer) { phoneServer.close(); phoneServer = null; phoneIp = null; log('phone listener off'); }
  if (want) { phoneServer = http.createServer(phoneHandler); phoneServer.on('error', e => log('phone listener', e.message)); phoneServer.listen(PORT, want, () => log(`phone listener on http://${want}:${PORT}`)); phoneIp = want; }
}
const cookieOf = (req, k) => (String(req.headers.cookie || '').match(new RegExp(`(?:^|; )${k}=([^;]+)`)) || [])[1];
function phoneHandler(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.searchParams.get('pair') === PHONE_TOKEN) {
    res.writeHead(302, { 'set-cookie': `hq_phone=${PHONE_TOKEN}; Max-Age=31536000; Path=/; HttpOnly; SameSite=Strict`, location: '/' });
    return res.end();
  }
  if (cookieOf(req, 'hq_phone') !== PHONE_TOKEN) { res.writeHead(401, { 'content-type': 'text/plain' }); return res.end('This phone is not paired. Scan the code in HQ on your Mac: Settings, Phone & voice.'); }
  phoneSeen = Date.now();
  // pages are served sandboxed so a page can never reach HQ's controls
  if (url.pathname.startsWith('/hqpage/') || url.pathname.startsWith('/_kit/')) {
    const rel = url.pathname.startsWith('/_kit/') ? url.pathname : url.pathname.slice(8);
    const f = path.normalize(path.join(PAGES_DIR, decodeURIComponent(rel)));
    if (!f.startsWith(PAGES_DIR + '/') || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'content-security-policy': 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals' });
    return fs.createReadStream(f).pipe(res);
  }
  return handle(req, res, true);
}
const islandSince = new Map(); // chat -> when it started working, as the phone's island first saw it
MC.init(DATA, PORT, log);
// Mac Control answers the paired phone only: not this Mac's browser, not a chat on this Mac calling the phone's address
const macPhone = (req, phone) => (phone && req.socket.remoteAddress !== TS.ip) || process.env.HQ_MACTEST === '1';
setTimeout(syncPhoneListener, 2000);
setInterval(syncPhoneListener, 60000);

const handle = async (req, res, phone = false) => {
  if (!phone && !okHost(req.headers.host)) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    // ---------- client mode: the client dashboard page, run from HQ's local copy of its data ----------
    if (req.method === 'GET' && (p === '/client' || p === '/client/')) {
      const f = C.pageFile(ROOT, H.home().product);
      if (!f) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('No client page found.'); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(C.page(f));
    }
    if (req.method === 'GET' && p === '/client/shim.js') { res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); return fs.createReadStream(path.join(ROOT, 'web', 'client-shim.js')).pipe(res); }
    if (req.method === 'GET' && p === '/api/cdb') return json(res, 200, C.snapshot(url.searchParams.get('since')));
    if (req.method === 'POST' && p === '/api/client/sample') { const b = await readBody(req); return clientSample(b.messages, res); }
    if (req.method === 'POST' && p === '/api/cdb/set') { const b = await readBody(req); return json(res, 200, C.set(b.path, b.data, b.merge)); }
    if (req.method === 'POST' && p === '/api/cdb/add') { const b = await readBody(req); return json(res, 200, C.add(b.path, b.data)); }
    // the hqdb agent tool (local only, never the phone)
    if (p.startsWith('/api/hqdb/') && phone) return json(res, 403, {});
    if (req.method === 'GET' && p === '/api/hqdb/get') return json(res, 200, C.agentGet(url.searchParams.get('path')));
    if (req.method === 'GET' && p === '/api/hqdb/list') return json(res, 200, C.agentList(url.searchParams.get('collection'), url.searchParams.get('prefix')));
    if (req.method === 'POST' && p === '/api/hqdb/write') { const b = await readBody(req); return json(res, 200, C.agentWrite(Array.isArray(b.writes) ? b.writes.slice(0, 200) : [])); }
    if (req.method === 'GET' && p === '/api/client') return json(res, 200, { prefs: C.prefs(), count: C.count(), projects: ((C.snapshot().docs || {})['registry/projects']?.list || []).map(({ id, name, color }) => ({ id, name, color })) });
    if (req.method === 'POST' && p === '/api/client') { const b = await readBody(req); return json(res, 200, { prefs: C.setPrefs(b) }); }
    if (req.method === 'GET' && p === '/api/search') return json(res, 200, SR.find(DATA, chats, String(url.searchParams.get('q') || '').slice(0, 100)));
    if (req.method === 'GET' && p === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ chats: chatList(), projects: PROJECTS, models: MODELS, signedIn: SIGNED_IN, voice: voiceReady(), prefs: settings(), home: homeInfo() })}\n\n`);
      clients.add(res); setTimeout(loyaStatus, 30);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clients.delete(res); clearInterval(ping); });
      return;
    }
    if (req.method === 'GET' && p === '/api/asks') return json(res, 200, askList());
    if (req.method === 'GET' && p === '/week.html') { // the numbers ride along, so the page (and its preview picture) is never blank
      const d = JSON.stringify(weekData(url.searchParams.get('w') || '')).replace(/</g, '\\u003c');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(fs.readFileSync(path.join(WEB, 'week.html'), 'utf8').replace('<script>', () => `<script>window.WK = ${d};`));
    }
    if (req.method === 'GET' && p === '/api/team') return json(res, 200, { on: TM.on(), routines: TM.routinesOn(), team: TM.team(), waiting: TM.waiting(), history: TM.history() });
    if (req.method === 'GET' && p === '/api/routines') return json(res, 200, routineList());
    if (req.method === 'GET' && p === '/api/routines/full') return json(res, 200, routineSheet());
    if (req.method === 'GET' && p === '/api/week') { weekScan(); return json(res, 200, weekData(url.searchParams.get('w') || '')); }
    if (req.method === 'GET' && p === '/api/needs') {
      const out = [];
      for (const c of Object.values(chats)) {
        if (c.archived) continue;
        const a = pendingAsk(c.id);
        if (a) out.push({ chatId: c.id, chat: splitEmoji(c.title), project: c.project, key: a.key, tool: a.tool, input: a.input, stop: a.stop || null, plain: a.plain || null, at: a.at, kind: a.tool === 'AskUserQuestion' ? 'question' : 'permission' });
        else if (LST[c.id]?.st === 'you' && !runners[c.id] && !c.done && WHY[c.id]?.t) out.push({ chatId: c.id, chat: splitEmoji(c.title), project: c.project, kind: 'blocked', text: WHY[c.id].t, at: LST[c.id].at });
        else if (c.blocked && !runners[c.id] && !c.done && Date.now() - c.updatedAt < 10 * 864e5) out.push({ chatId: c.id, chat: splitEmoji(c.title), project: c.project, kind: 'blocked', text: c.blocked, at: c.updatedAt });
      }
      const lw = loyaWork(); out.push(...lw.needs, ...lw.todo.map(t => ({ ...t, kind: 'todo' })));
      out.sort((a, b) => (b.kind !== 'blocked') - (a.kind !== 'blocked') || b.at - a.at);
      return json(res, 200, out);
    }
    if (req.method === 'GET' && p === '/api/pages') {
      weekScan();
      // hidden pages still come back (flagged) so the Hidden list can bring them back; nothing is ever deleted
      const hidden = hiddenPages(), order = pageOrder(), pos = new Map(order.map((id, i) => [id, i]));
      const links = Object.values(pagesFound).filter(x => !TEST_PAGE.test(x.title)).map(x => ({ ...x, kind: 'links', link: true }));
      const pages = withExtras(localPages().concat(weekPages(), links)).map(x => hidden.has(x.id) ? { ...x, hidden: true } : x)
        .sort((a, b) => (pos.has(a.id) ? 1 : 0) - (pos.has(b.id) ? 1 : 0) || (pos.has(a.id) ? pos.get(a.id) - pos.get(b.id) : b.at - a.at));
      const mine = queueShots(pages); // the ones the server is taking itself, so the Mac app skips them
      return json(res, 200, pages.map(x => mine.has(x.id) ? { ...x, needThumb: false } : x));
    }
    if (req.method === 'GET' && p.startsWith('/thumbs/')) {
      const f = path.join(THUMBS, path.basename(p));
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' }); return fs.createReadStream(f).pipe(res);
    }
    // archived chats (the count sits at the bottom of the sidebar; the list can restore them)
    if (req.method === 'GET' && p === '/api/archived') {
      const list = Object.values(chats).filter(c => c.archived && !c.seat && c.kind !== 'retired').sort((a, b) => (b.archivedAt || b.updatedAt) - (a.archivedAt || a.updatedAt));
      return json(res, 200, { count: list.length, chats: list.slice(0, 500).map(c => ({ id: c.id, title: c.title, project: c.project, at: c.archivedAt || c.updatedAt, auto: !!c.autoArchived, reportsTo: c.reportsTo || '' })) });
    }
    if (req.method === 'GET' && p === '/api/setup') { if (phone) return json(res, 403, {}); return json(res, 200, { state: setupState(), signedIn: SIGNED_IN, signinUrl, home: homeInfo(), hasClaude: fs.existsSync(CLAUDE) }); }
    if (req.method === 'GET' && (p === '/custom/custom.css' || p === '/custom/custom.js')) {
      const f = path.join(F.customDir(), path.basename(p));
      res.writeHead(200, { 'content-type': p.endsWith('.css') ? 'text/css' : 'text/javascript', 'cache-control': 'no-store' });
      return res.end(fs.existsSync(f) ? fs.readFileSync(f) : '');
    }
    // tabs a chat made: the page, its walled-off screen, and its list
    if (req.method === 'GET' && p.startsWith('/tab/')) {
      const [, , tid, part] = p.split('/'); const body = part === 'frame' ? TB.frame(decodeURIComponent(tid)) : TB.host(decodeURIComponent(tid));
      if (!body) { res.writeHead(404); return res.end('No tab like that.'); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...(part === 'frame' ? { 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src data: blob:; media-src data: blob:" } : {}) });
      return res.end(body);
    }
    if (req.method === 'GET' && p === '/api/tabs') return json(res, 200, { tabs: TB.list().map(({ dir, data, ...t }) => t) });
    if (req.method === 'GET' && p === '/api/apps') {
      if (url.searchParams.get('fresh')) AP.refresh();
      const areas = PROJECTS.filter(x => x.id !== 'ceo').map(x => ({ id: x.id, name: x.name }));
      const apps = withExtras((await AP.list(areas)).map(a => ({ ...a, title: a.name, at: a.at || 0 }))).map(({ title, chatId, ...a }) => a);
      return json(res, 200, { apps, areas });
    }
    // the phone sees key names, the last 4 and whether they work (read only, like LOYA); adding and removing stays on the Mac
    if (req.method === 'GET' && p === '/api/keys') return json(res, 200, { keys: P.keysMeta(), phone: !!phone });
    if (req.method === 'GET' && p === '/api/connect') { CX.setup(CLAUDE, cleanEnv()); return json(res, 200, await CX.state(url.searchParams.has('fresh') && !phone)); }
    if (req.method === 'GET' && p === '/api/connect/browse') { if (phone) return json(res, 403, {}); CX.setup(CLAUDE, cleanEnv()); return json(res, 200, { list: await CX.browse(url.searchParams.get('q')) }); }
    if (req.method === 'GET' && p === '/api/tools') return json(res, 200, { tools: TL.list(), suggestions: TL.suggestions(), line: TL.promptLine(O()), chrome: !!settings().toolBrowser });
    if (req.method === 'GET' && p === '/api/problems') return json(res, 200, F.problemState());
    if (req.method === 'GET' && p === '/api/feedback') return json(res, 200, { items: F.list(), sharedBy: F.sharedBy(), connected: F.connected(), owner: fs.existsSync(path.join(ROOT, '.git')) });
    if (req.method === 'GET' && p === '/api/update') return json(res, 200, U.state());
    // a card whose chat you've written to since it came in is probably answered there (the owner 12-13): say so on the card
    if (req.method === 'GET' && p === '/api/inbox') return json(res, 200, listInbox().map(x => { const y = x.status === 'open' && chats[x.chatId]?.youAt; return y && y > x.createdAt ? { ...x, talkedSince: y } : x; }));
    if (req.method === 'GET' && p === '/api/account') { refreshUsage(); return json(res, 200, { account: ACCOUNT, usage: USAGE, running: Object.values(runners).filter(r => r.status !== 'idle').length }); }
    if (req.method === 'GET' && p === '/api/usage/share') return json(res, 200, await planShare());
    // the iPhone's money widget: MONEY's own numbers, passed through untouched
    if (req.method === 'GET' && p === '/api/money') return json(res, 200, MN.get());
    // the iPhone's Dynamic Island and lock screen card
    if (req.method === 'GET' && p === '/api/island') {
      loyaStatus(); const needs = [], seen = new Set(), trim = t => t.length > 60 ? t.slice(0, 59) + '…' : t, name = t => trim(String(t?.title ?? t ?? '').trim() || 'Chat');
      const ttl = id => name(chats[id]?.title || '');
      for (const c of Object.values(chats)) { if (c.archived) continue; const a = pendingAsk(c.id); if (a && !seen.has(c.id)) { seen.add(c.id); needs.push({ id: c.id, name: ttl(c.id), need: true, word: a.tool === 'AskUserQuestion' ? 'asks you' : 'needs a yes' }); } }
      for (const n of loyaWork().needs) { const id = n.chatId || ''; if (!id || !chats[id] || seen.has(id)) continue; seen.add(id); needs.push({ id, name: ttl(id), need: true, word: n.kind === 'permission' ? 'needs a yes' : 'asks you' }); }
      const work = chatList().filter(c => c.status && c.status !== 'idle' && c.status !== 'queued' && !c.waiting && !c.archived && !c.done && !seen.has(c.id));
      for (const id of islandSince.keys()) if (!work.some(c => c.id === id)) islandSince.delete(id);
      for (const c of work) if (!islandSince.has(c.id)) islandSince.set(c.id, Date.now());
      const w = work.map(c => ({ id: c.id, name: ttl(c.id), need: false, word: '', since: islandSince.get(c.id) / 1000 })).sort((a, b) => b.since - a.since);
      const room = needs.length ? Math.max(2, 4 - needs.length) : 4;
      // badge: the red number on the iPhone icon. Chats asking you, plus open Decide cards (Review and To Send would make it 80+)
      const badge = needs.length + listInbox().filter(x => x.status === 'open' && x.kind === 'decide').length;
      return json(res, 200, { rows: [...w.slice(0, room), ...needs].slice(0, 4), working: w.length, needs: needs.length, badge, at: Date.now() / 1000 });
    }
    if (req.method === 'GET' && p === '/api/mac') return json(res, 200, phone ? MC.state() : await MC.check());
    if (req.method === 'GET' && (p === '/api/mac/apps' || p === '/api/mac/icon')) { if (!macPhone(req, phone)) return json(res, 403, {}); return p.endsWith('apps') ? json(res, 200, await MC.apps()) : await MC.icon(url.searchParams.get('id') || '', res); }
    if (req.method === 'GET' && p === '/api/mac/frame') { if (!macPhone(req, phone)) return json(res, 403, {}); return await MC.frame(url, req, res); }
    if (req.method === 'GET' && p === '/api/phone') {
      if (phone) return json(res, 403, {});
      syncPhoneListener();
      const host = TS.ip || TS.name; // the number works even when the phone's MagicDNS is off
      return json(res, 200, { tailscale: TS.state, ip: TS.ip, name: TS.name, url: host ? `http://${host}:${PORT}/?pair=${PHONE_TOKEN}` : null });
    }
    // Network page: this Mac and the paired phone
    if (req.method === 'GET' && p === '/api/network') { if (phone) return json(res, 403, {}); return json(res, 200, { mac: { name: MAC_NAME, running: busyCount() }, phone: { tailscale: TS.state, seen: phoneSeen }, now: Date.now() }); }
    if (req.method === 'GET' && p === '/api/power') return json(res, 200, powerStatus());
    // Files panel: a chat's folder, read only, Mac only
    if (req.method === 'GET' && (p === '/api/files' || p === '/api/file')) {
      // the paired phone may read too (read only); Show in Finder stays Mac only
      const c = chats[url.searchParams.get('chat')]; if (!c) return json(res, 404, { error: 'no chat' });
      const root = c.cwd || projectOf(c.project).dir; if (!root) return json(res, 200, { error: 'This chat has no folder yet.' });
      return json(res, 200, p === '/api/files' ? FL.list(root, url.searchParams.get('rel') || '', H.root()) : FL.read(root, url.searchParams.get('rel') || ''));
    }
    // a file named in a reply opens right there, like LOYA. Words files and PDFs in your home folder only; never hidden or Library
    // folders, never anything that looks like it holds a key or bank login (the phone reads this too)
    if (req.method === 'GET' && p === '/api/peek') {
      const c = chats[url.searchParams.get('chat')];
      let f = String(url.searchParams.get('path') || '').replace(/^~(?=\/)/, HOME);
      if (!path.isAbsolute(f)) { const root = c && (c.cwd || projectOf(c.project)?.dir); if (!root) return json(res, 200, { error: 'Not found.' }); f = path.join(root, f); }
      try { f = fs.realpathSync(path.resolve(f)); } catch { return json(res, 200, { error: 'That file is not there any more.' }); }
      const rel = path.relative(HOME, f);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep).some(s => s.startsWith('.') || s === 'Library' || /token|secret|credential|passw|plaid|keychain|(^|[-_ ])keys?([-_ .]|$)|^relay\.json|^seen\.json/i.test(s))) return json(res, 200, { error: 'HQ does not open that one here.' });
      if (!/\.(md|markdown|txt|csv|tsv|json|jsonl|js|mjs|cjs|ts|tsx|jsx|py|sh|css|html|xml|yml|yaml|toml|log|srt|vtt|swift|sql|pdf)$/i.test(f)) return json(res, 200, { error: 'HQ cannot show this kind of file yet.' });
      let st; try { st = fs.statSync(f); } catch { return json(res, 200, { error: 'That file is not there any more.' }); }
      if (!st.isFile()) return json(res, 200, { error: 'That is a folder.' });
      if (/\.pdf$/i.test(f)) {
        if (!url.searchParams.has('raw')) return json(res, 200, { name: path.basename(f), path: f, pdf: true, size: st.size });
        res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': st.size, 'cache-control': 'no-store' }); return fs.createReadStream(f).pipe(res);
      }
      const buf = Buffer.alloc(Math.min(st.size, 400 * 1024)), fd = fs.openSync(f, 'r'); try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
      const text = buf.toString('utf8');
      if (/sk-ant-|sk_live_|BEGIN [A-Z ]*PRIVATE KEY|access-production-[0-9a-f-]{20}/.test(text)) return json(res, 200, { error: 'This file holds a key, so HQ does not show it here.' });
      return json(res, 200, { name: path.basename(f), path: f, size: st.size, text, cut: st.size > buf.length });
    }
    // a picture or video a chat made, shown in the chat (and Review). Only media files in your home folder, never hidden or Library folders
    if (req.method === 'GET' && p === '/api/media') {
      const MT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
      let f = String(url.searchParams.get('path') || '').replace(/^~(?=\/)/, HOME); try { f = fs.realpathSync(path.resolve(f)); } catch { return json(res, 404, { error: 'not found' }); }
      const type = MT[path.extname(f).toLowerCase()], rel = path.relative(HOME, f);
      if (!type || rel.startsWith('..') || path.isAbsolute(rel) || /(^|\/)\.|^Library\//.test(rel)) return json(res, 403, { error: 'not allowed' });
      const st = fs.statSync(f); if (!st.isFile()) return json(res, 404, {});
      if (url.searchParams.get('info')) return json(res, 200, { size: st.size, at: st.mtimeMs, type });
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (range) {
        const a = range[1] ? +range[1] : Math.max(0, st.size - +range[2]), b = range[1] && range[2] ? Math.min(+range[2], st.size - 1) : st.size - 1;
        if (a > b || a >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
        res.writeHead(206, { 'content-type': type, 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/${st.size}`, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' });
        return fs.createReadStream(f, { start: a, end: b }).pipe(res);
      }
      res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' });
      return fs.createReadStream(f).pipe(res);
    }
    if (req.method === 'GET' && p === '/api/skills') return json(res, 200, listSkills());
    if (req.method === 'GET' && p === '/api/skill/text') { const n = url.searchParams.get('name'), f = listSkills().skills.find(x => x.name === n)?.file || heldSkills().find(x => x.name === n)?.file; let text = ''; try { text = fs.readFileSync(f, 'utf8').slice(0, 60000); } catch {} return json(res, 200, { text }); }
    if (req.method === 'GET' && p === '/api/settings') {
      return json(res, 200, { settings: settings(), schema: P.SCHEMA, goals: P.goals(), business: P.business(), profile: phone ? null : P.profile(), owners: P.owners(), buzzes: P.buzzToday(),
        keys: P.keysMeta(), stops: P.stopLog().slice(0, 50), version: P.version(ROOT), disk: P.disk(), awake: P.awake(), heldSkills: heldSkills(), skillsLately: skillsLately(), rules: RU.state(),
        archived: Object.values(chats).filter(c => c.archived && !c.seat).length, running: busyCount(), queued: Object.values(held).filter(h => h.length).length,
        mac: macStatus(), account: ACCOUNT, usage: USAGE, sections: sections(), models: MODELS, projects: PROJECTS.map(({ id, name }) => ({ id, name })), port: PORT });
    }
    if (req.method === 'GET' && p === '/api/voice') return json(res, 200, VO.list());
    if (req.method === 'GET' && p === '/api/rules') return json(res, 200, RU.state());
    if (req.method === 'GET' && p === '/api/sections') return json(res, 200, sections());
    if (req.method === 'GET' && p.startsWith('/api/toolshot/')) {
      const m = p.slice(14).match(/^[a-f0-9]{20}\.(png|jpeg|webp|gif)$/), f = m && path.join(DATA, 'shots', m[0]);
      if (!f || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'image/' + m[1], 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' }); return fs.createReadStream(f).pipe(res);
    }
    if (req.method === 'GET' && p.startsWith('/api/shot/')) {
      const [, , , sid, off, n] = p.split('/'), x = transcriptShot(sid, +off, n || '');
      if (!x) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': x.type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' }); return res.end(x.data);
    }
    if (req.method === 'GET' && p.startsWith('/api/chat/')) {
      const id = p.split('/')[3];
      if (!chats[id]) return json(res, 404, { error: 'no chat' });
      // one chat as plain text, for the phone sheet's Export chat (like LOYA)
      if (p.endsWith('/export')) { const c = chats[id], list = (linked(c) ? wholeTranscript(c.sessionId) : items(c.id)) || [];
        const md = [`# ${c.title}`, '', ...list.filter(i => ['user', 'assistant'].includes(i.kind)).map(i => `**${i.kind === 'user' ? O() : 'Claude'}** (${new Date(i.at).toLocaleString()})\n\n${i.text}\n`)].join('\n');
        res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' }); return res.end(md); }
      const before = +url.searchParams.get('before') || 0;
      if (before) return json(res, 200, { items: linked(chats[id]) ? readTranscript(chats[id].sessionId, 300, before) : [] });
      if (linked(chats[id]) && !runners[id]) itemsCache[id] = readTranscript(chats[id].sessionId);
      const lastA = [...items(id)].reverse().find(i => i.kind === 'assistant');
      const lw = runners[id] || !linked(chats[id]) ? (lastA ? { text: lastA.text, at: lastA.at } : null) : (chats[id].lastWord ? { text: chats[id].lastWord, at: chats[id].lastWordAt } : (lastA ? { text: lastA.text, at: lastA.at } : null));
      return json(res, 200, { lastWord: lw, chat: chats[id], items: items(id), live: runners[id]?.live || null, status: runners[id]?.status || 'idle' });
    }
    if (req.method === 'POST' && p.startsWith('/api/')) {
      if (req.headers['x-hq'] !== '1') { res.writeHead(403); return res.end(); }
      if (p.startsWith('/api/team/')) { if (phone) return json(res, 403, {}); return json(res, 200, teamApi(p, await readBody(req))); }
      if (p === '/api/money/limits') return json(res, 200, await MN.setLimits(await readBody(req)));
      if (p === '/api/money/log') return json(res, 200, await MN.logSpend(await readBody(req)));
      if (p === '/api/money/unlog') return json(res, 200, await MN.unlogSpend(await readBody(req)));
      if (p.startsWith('/api/tab/')) {
        const b = JSON.parse((await readRaw(req, 20e6)).toString() || '{}');
        try { return json(res, 200, { value: TB.call(decodeURIComponent(p.slice(9)), String(b.op || ''), b.args || {}) }); }
        catch (e) { return json(res, 200, { error: String(e.message || e) }); }
      }
      if (p.startsWith('/api/feedback/')) {
        if (phone) return json(res, 403, {});
        const b = JSON.parse((await readRaw(req, 1e5)).toString() || '{}');
        if (p === '/api/feedback/problems') return json(res, 200, F.noteClient(b));
        if (p === '/api/feedback/ask') return json(res, 200, await feedbackAsk(b.q || ''));
        if (p === '/api/feedback/send') { try { return json(res, 200, F.add({ kind: b.kind, text: b.text, from: H.home().owner || P.profile()?.goesBy || '', withLog: !!b.withLog })); } catch (e) { return json(res, 400, { error: e.message }); } }
        if (p === '/api/feedback/change') {
          const want = String(b.text || '').trim().slice(0, 3000); if (!want) return json(res, 400, { error: 'Say what to change first.' });
          if (!PROJECTS.length) return json(res, 400, { error: 'Finish setting up HQ first.' });
          const owner = fs.existsSync(path.join(ROOT, '.git')), dir = owner ? ROOT : F.customDir();
          const id = crypto.randomUUID().slice(0, 8);
          const c = chats[id] = { id, title: 'Change my HQ: ' + want.replace(/\s+/g, ' ').slice(0, 40), titled: true, userTitled: true, project: PROJECTS.some(x => x.id === 'ceo') ? 'ceo' : PROJECTS[0].id, cwd: dir, model: settings().workerModel, createdAt: Date.now(), updatedAt: Date.now() };
          saveIndex(); pushList();
          sendUser(c, owner ? `Change my HQ app (its code is in this folder): ${want}` : [
            `Change my HQ app: ${want}`, '',
            `How: HQ loads two files of mine after its own code: custom.css and custom.js in this folder (${dir}). Make the change there only. They are kept when HQ updates.`,
            `HQ's own code is in ${ROOT} (web/index.html, web/app.css, web/app.js). Read it to find the right ids and classes, but never edit anything outside this folder.`,
            `When it's saved, tell me to quit HQ and open it again to see it.`,
            `If it can't be done with CSS or a small script (it needs HQ's own code or its server), don't force it. Write the request in two or three plain sentences and send it to ${F.sharedBy()} with:`,
            `curl -s -X POST -H 'x-hq: 1' -H 'content-type: application/json' http://127.0.0.1:${PORT}/api/feedback/send -d '{"kind":"request","text":"<the request>"}'`,
            `then tell me it was sent.`].join('\n'));
          return json(res, 200, { chatId: id });
        }
        return json(res, 404, {});
      }
      if (p === '/api/phonefit') { const b = await readBody(req); fs.writeFileSync(path.join(DATA, 'phone-fit.json'), JSON.stringify({ at: new Date().toISOString(), ...b }).slice(0, 2000)); return json(res, 200, {}); }
      if (p === '/api/mac/input') { if (!macPhone(req, phone)) return json(res, 403, {}); return json(res, 200, MC.input(await readBody(req))); }
      if (p === '/api/mac/open') { if (!macPhone(req, phone)) return json(res, 403, {}); return json(res, 200, await MC.openApp(String((await readBody(req)).id || ''))); }
      if (p === '/api/mac/set') { if (phone) return json(res, 403, {}); const body = await readBody(req); if (body.ask) { MC.ask(); return json(res, 200, await MC.check()); } return json(res, 200, await MC.set(body.on === true)); }
      if (p === '/api/update/check') { if (phone) return json(res, 403, {}); return json(res, 200, await U.check()); }
      if (p === '/api/update/apply') {
        if (phone) return json(res, 403, {});
        const busy = Object.values(runners).filter(r => r.status !== 'idle').length;
        if (busy) return json(res, 409, { error: `${busy} chat${busy > 1 ? 's are' : ' is'} still working. Try again when ${busy > 1 ? 'they finish' : 'it finishes'}.` });
        try { return json(res, 200, U.apply()); } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (p === '/api/cleanup') {
        const b = JSON.parse((await readRaw(req, 1e5)).toString() || '{}');
        return json(res, 200, { text: await cleanup(String(b.text || '').slice(0, 8000)) });
      }
      if (p === '/api/thumb') {
        if (phone) return json(res, 403, {});
        const id = url.searchParams.get('id') || '', buf = await readRaw(req, 8e6);
        if (!id || buf.length < 500) return json(res, 400, { error: 'empty' });
        fs.writeFileSync(path.join(THUMBS, thumbName(id)), buf); broadcast('thumb', { id });
        return json(res, 200, { ok: true });
      }
      // a file attached in the composer: saved under data/uploads, its path goes into the message
      if (p === '/api/upload') {
        const name = path.basename(String(url.searchParams.get('name') || 'file')).replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'file';
        const dir = path.join(DATA, 'uploads', new Date().toISOString().slice(0, 10)); fs.mkdirSync(dir, { recursive: true });
        let f = path.join(dir, name), n = 1; while (fs.existsSync(f)) f = path.join(dir, name.replace(/(\.[^.]*)?$/, ` (${++n})$1`));
        try { fs.writeFileSync(f, await readRaw(req, 300e6)); return json(res, 200, { path: f }); }
        catch (e) { return json(res, 413, { error: 'That file is too big (300 MB max).' }); }
      }
      if (p === '/api/voice/chunk') { try { return json(res, 200, VO.chunk(url.searchParams.get('id'), Math.max(0, +url.searchParams.get('at') || 0), await readRaw(req))); } catch (e) { return json(res, 500, { error: String(e.message || e) }); } }
      if (p === '/api/voice/finish') { await readRaw(req); return json(res, 200, await VO.finish(url.searchParams.get('id'), +url.searchParams.get('len') || 0)); }
      if (p === '/api/transcribe') {
        // quick=1: live words while he is still talking (no tidy)
        if (url.searchParams.get('quick')) { try { return json(res, 200, { text: await transcribe(await readRaw(req)) }); } catch (e) { return json(res, 200, { error: String(e.message || e) }); } }
        try { return json(res, 200, { text: await cleanup(await transcribe(await readRaw(req))) }); }
        catch (e) { return json(res, 200, { error: String(e.message || e) }); }
      }
      const body = await readBody(req);
      const chat = body.chatId ? chats[body.chatId] : null;
      if (p === '/api/voice/begin') return json(res, 200, VO.begin(body.id, body.words));
      if (p === '/api/voice/redo') return json(res, 200, await VO.redo(body.id));
      // first-run setup (only until it is finished)
      if (p.startsWith('/api/setup/')) {
        if (phone) return json(res, 403, {});
        const st = setupState();
        if (st.doneAt && p !== '/api/setup/signin') return json(res, 409, { error: 'Setup is already done.' });
        if (p === '/api/setup/signin') return json(res, 200, startSignin());
        if (p === '/api/setup/chats/list') {
          const have = new Set(Object.values(chats).map(c => c.sessionId).filter(Boolean));
          const items = B.list({ skipIds: have, skipRoots: [H.root(), ROOT] });
          const about = {}; for (const s of (st.plan?.sections || [])) for (const f of s.folders) about[f.name] = f.about || '';
          const folders = sections().flatMap(s => s.folders.map(f => ({ project: f.project, name: f.name, section: s.name, about: about[f.name] || '' })));
          const picks = await sortChats(items.slice(0, 80), folders);
          return json(res, 200, { items: items.map((it, i) => ({ ...it, project: picks[i] || B.suggest([it], folders)[0] })), folders: [{ project: 'ceo', name: 'CEO', section: '' }, ...folders] });
        }
        if (p === '/api/setup/chats/bring') {
          const ok = new Set(PROJECTS.map(x => x.id)), have = new Set(Object.values(chats).map(c => c.sessionId).filter(Boolean));
          const real = new Map(B.list({ skipIds: have, skipRoots: [H.root(), ROOT] }).map(it => [it.sessionId, it]));
          let n = 0;
          for (const w of (Array.isArray(body.items) ? body.items : []).slice(0, 200)) {
            const it = real.get(String(w.sessionId)); if (!it) continue;
            const project = ok.has(w.project) ? w.project : 'ceo';
            const mgr = project === 'ceo' ? null : Object.values(chats).find(c => c.project === project && c.kind === 'ceo' && !c.archived);
            const id = crypto.randomUUID().slice(0, 8);
            chats[id] = { id, title: it.title, titled: true, userTitled: true, project, cwd: it.cwd, sessionId: it.sessionId, imported: it.from, reportsTo: mgr ? mgr.title : '',
              model: settings().workerModel, createdAt: it.at || Date.now(), updatedAt: it.at || Date.now() };
            n++;
          }
          saveIndex(); pushList();
          return json(res, 200, { ok: true, brought: n });
        }
        if (p === '/api/setup/known/scan') return json(res, 200, { ...K.scan(H.root()), copyPrompt: K.COPY_PROMPT });
        if (p === '/api/setup/known') {
          let file = '';
          if (body.exportFile) { file = path.resolve(String(body.exportFile)); if (!file.startsWith(path.join(DATA, 'uploads') + path.sep) || !fs.existsSync(file)) return json(res, 400, { error: 'Pick the export file again.' }); }
          let text = '';
          try { text = K.gather({ code: !!body.code, paste: String(body.paste || '').slice(0, 40000), exportFile: file }, H.root(), CLEAN_DIR); } catch (e) { return json(res, 200, { error: 'Could not read that export: ' + String(e.message || e).slice(0, 120) }); }
          finally { if (file) fs.rmSync(file, { force: true }); }
          return json(res, 200, await knownProfile(text));
        }
        if (p === '/api/setup/save') { st.answers = { ...st.answers, ...(body.answers || {}) }; if (body.step) st.step = String(body.step); return json(res, 200, { state: saveSetup(st) }); }
        if (p === '/api/setup/plan') { if (H.home().setupDone) return json(res, 409, { error: 'Already built.' }); st.plan = await makePlan(st.answers, String(body.change || ''), body.change ? st.plan : null); st.step = 'plan'; saveSetup(st); return json(res, 200, { plan: st.plan, signedIn: SIGNED_IN }); }
        if (p === '/api/setup/build') { if (H.home().setupDone) return json(res, 200, { ok: true, home: homeInfo(), sections: sections(), projects: PROJECTS }); return json(res, 200, buildSetup()); }
        if (p === '/api/setup/access') { const r = P.save({ access: body.full ? 'full' : 'ask', keepAwake: !!body.keepAwake, toolBrowser: !!body.chrome }); broadcast('prefs', r.prefs); st.step = String(body.next || 'phone'); saveSetup(st); return json(res, 200, { ok: true }); }
        if (p === '/api/setup/finish') { if (body.goal) { st.answers.goal = String(body.goal).slice(0, 300); saveSetup(st); } return json(res, 200, finishSetup()); }
        return json(res, 404, {});
      }
      // the Mac app's saved dictation audio: whisper gives the accurate final text, then the file is removed
      if (p === '/api/transcribe-file') {
        const dir = path.join(DATA, 'dict'), f = path.resolve(String(body.file || ''));
        if (path.dirname(f) !== dir || !fs.existsSync(f)) return json(res, 400, { error: 'no audio' });
        try { const t = await transcribe(f, body.words); if (!body.live && t) fs.rmSync(f, { force: true }); return json(res, 200, { text: t }); }
        catch (e) { return json(res, 200, { error: String(e.message || e) }); } // the recording stays if it could not be written down
      }
      if (p === '/api/inbox/add') {
        if (phone) return json(res, 403, {});
        if (body.kind !== 'send' && !body.again) { const was = await settledBefore(cardQ({ title: String(body.title || ''), why: body.why, opts: Array.isArray(body.option) && body.option.length > 1 ? body.option.map(o => ({ label: String(o).split('|')[0].trim() })) : null })); if (was) { log('answer book: card not posted', oneLine(body.title, 80)); return json(res, 200, { item: null, already: alreadyLine(was) }); } }
        return json(res, 200, { item: addItem2(body) });
      }
      if (p === '/api/inbox/answer') {
        const it = readItem(String(body.id).replace(/[^\w-]/g, '') + '.json'); if (!it) return json(res, 404, { error: 'not found' });
        if (body.choice === 'undo') { it.status = 'open'; delete it.answer; delete it.delivered; saveItem(it); return json(res, 200, { ok: true }); }
        it.answer = { choice: body.choice, label: body.label || '', note: String(body.note || '').slice(0, 2000), at: Date.now() };
        it.status = body.choice === 'sent' ? 'sent' : body.choice === 'handled' ? 'handled' : 'answered';
        if (it.source === 'loya') { if (body.choice !== 'undo') loyaAnswer(it); }
        else if (body.choice !== 'sent' || it.chatId) deliverAnswer(it);
        saveItem(it);
        if (it.kind !== 'send') noteAnswer({ q: cardQ(it), a: cardSaid(it), chatId: it.chatId, ref: it.id });
        return json(res, 200, { ok: true, delivered: !!it.delivered });
      }
      if (p === '/api/inbox/acked') { for (const id of body.ids || []) { const it = readItem(String(id).replace(/[^\w-]/g, '') + '.json'); if (it) { it.delivered = it.delivered || Date.now(); saveItem(it); } } return json(res, 200, { ok: true }); }
      if (p === '/api/inbox/open') {
        if (phone) return json(res, 403, {});
        const it = readItem(String(body.id).replace(/[^\w-]/g, '') + '.json'); const f = (it?.files?.[body.n || 0] || it?.file || '').replace(/^~/, HOME);
        if (!f || !fs.existsSync(f)) return json(res, 404, { error: 'file not found' });
        spawn('/usr/bin/open', [f]); return json(res, 200, { ok: true });
      }
      if (p === '/api/inbox/rightnow') {
        const it = readItem(String(body.id).replace(/[^\w-]/g, '') + '.json'); if (!it) return json(res, 404, {});
        fs.mkdirSync(RIGHT_NOW, { recursive: true });
        const done = [];
        for (const f of it.attach) { try { const src = (typeof f === 'string' ? f : f.path).replace(/^~/, HOME), name = (typeof f === 'string' ? '' : f.name) || path.basename(src); fs.copyFileSync(src, path.join(RIGHT_NOW, name)); done.push(name); } catch {} }
        return json(res, 200, { ok: true, copied: done });
      }
      if (p === '/api/skill') { try { setSkill(String(body.name), !!body.on); return json(res, 200, { ok: true }); } catch (e) { return json(res, 200, { error: String(e.message) }); } }
      // New section pop-up: a rail section, plus its own project folder in the owner's home (START.md + memory/) unless an existing folder is picked
      // tidy: take groups with no open chats out of the sidebar (their folders and files stay as they are; a copy of the old layout is kept)
      if (p === '/api/folders/tidy') {
        if (phone) return json(res, 403, {});
        const want = new Set((body.projects || []).map(String)), live = new Set(Object.values(chats).filter(c => !c.archived).map(c => c.project));
        const secs = sections(); let n = 0;
        try { fs.copyFileSync(SECTIONS_FILE, SECTIONS_FILE + '.before-tidy'); } catch {}
        for (const sec of secs) { const keep = sec.folders.filter(f => !(want.has(f.project) && !live.has(f.project))); if (keep.length && keep.length < sec.folders.length) { n += sec.folders.length - keep.length; sec.folders = keep; } }
        fs.writeFileSync(SECTIONS_FILE, JSON.stringify(secs, null, 2)); broadcast('sections', secs);
        return json(res, 200, { ok: true, removed: n });
      }
      if (p === '/api/section/add') {
        const name = String(body.name || '').replace(/[^\w &'-]/g, '').trim().slice(0, 28);
        if (!name) return json(res, 400, { error: 'Give the section a name' });
        const secs = sections();
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
        let id = slug, n = 1; while (secs.some(x => x.id === id)) id = `${slug}-${++n}`;
        let proj = PROJECTS.find(x => x.id === body.project);
        if (!proj) {
          let pid = slug, k = 1; while (PROJECTS.some(x => x.id === pid)) pid = `${slug}-${++k}`;
          const dir = path.join(H.root(), name);
          H.makeProjectDir(dir, name);
          proj = { id: pid, name, dir };
          H.addProject(proj);
        }
        const icon = /^[a-z]{2,12}$/.test(String(body.icon || '')) ? body.icon : 'grid';
        secs.push({ id, name, icon, folders: [{ project: proj.id, name: proj.name }] });
        fs.writeFileSync(SECTIONS_FILE, JSON.stringify(secs, null, 2));
        broadcast('sections', secs);
        return json(res, 200, { ok: true, id, sections: secs, projects: PROJECTS });
      }
      // New group: a folder inside a section, with its own project folder
      if (p === '/api/group/add') {
        const name = String(body.name || '').replace(/[^\w &'-]/g, '').trim().slice(0, 28);
        const secs = sections(), s = secs.find(x => x.id === body.section);
        if (!name || !s) return json(res, 400, { error: 'Give the group a name' });
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'group';
        let pid = slug, k = 1; while (PROJECTS.some(x => x.id === pid)) pid = `${slug}-${++k}`;
        const dir = path.join(H.root(), pid === slug ? name : `${name} ${k}`);
        H.makeProjectDir(dir, name); H.addProject({ id: pid, name, dir });
        s.folders.push({ project: pid, name });
        fs.writeFileSync(SECTIONS_FILE, JSON.stringify(secs, null, 2)); broadcast('sections', secs);
        return json(res, 200, { ok: true, id: pid, sections: secs, projects: PROJECTS });
      }
      if (p === '/api/settings') {
        const { prefs, changed } = P.save(body);
        if (Array.isArray(body.sections) && body.sections.length && body.sections.every(x => x && typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.folders))) { fs.writeFileSync(SECTIONS_FILE, JSON.stringify(body.sections, null, 2)); broadcast('sections', body.sections); }
        if (changed.includes('keepChatsDays')) P.setClaudeSetting('cleanupPeriodDays', prefs.keepChatsDays);
        if (changed.includes('keepAwake')) P.keepAwake(prefs.keepAwake && !PW.on() && busyCount() > 0);
        if (changed.includes('maxRunning')) setTimeout(drain, 50);
        if (changed.length) broadcast('prefs', prefs);
        return json(res, 200, { ok: true, settings: prefs, changed });
      }
      if (p === '/api/goal') return json(res, 200, { goals: P.setGoal(body, GOAL_FILE()) });
      if (p === '/api/business') return json(res, 200, { business: P.setBusiness(body) });
      if (p === '/api/profile') { if (phone) return json(res, 403, {}); return json(res, 200, { profile: P.setProfile(body) }); }
      if (p === '/api/owners') return json(res, 200, { owners: P.setOwners(body.owners) });
      if (p === '/api/apps') {
        try {
          const id = String(body.id || '');
          if (body.op === 'add') return json(res, 200, { app: AP.add(body) });
          if (body.op === 'hide') { AP.hide(id, body.on !== false); return json(res, 200, { ok: true }); }
          if (body.op === 'pin') { AP.pin(id, body.on !== false); return json(res, 200, { ok: true }); }
          if (body.op === 'rename') { AP.rename(id, body.name); return json(res, 200, { ok: true }); }
          if (body.op === 'used') { AP.used(id); return json(res, 200, { ok: true }); }
          if (body.op === 'folder') { if (phone) return json(res, 403, {}); return json(res, 200, await AP.folder(id)); }
          if (body.op === 'start') { if (phone) return json(res, 403, {}); return json(res, 200, await AP.start(id)); }
        } catch (e) { return json(res, 200, { error: String(e.message) }); }
        return json(res, 400, { error: 'op?' });
      }
      if (p === '/api/tools') {
        try {
          const k = String(body.name || body.id || '');
          if (body.op === 'add') return json(res, 200, { tool: TL.add(body) });
          if (body.op === 'pick') { if (phone) return json(res, 403, {}); return json(res, 200, { tool: await TL.pick(body.kind) }); }
          if (body.op === 'remove') return json(res, 200, { tools: TL.remove(k) });
          if (body.op === 'allow') return json(res, 200, { tool: TL.allow(k, body.yes !== false) });
          if (body.op === 'used') return json(res, 200, { tool: TL.used(k) });
          if (body.op === 'asked') return json(res, 200, { tool: TL.asked(k, body.by) });
          if (body.op === 'note') return json(res, 200, { tool: TL.setNote(k, body.note) });
        } catch (e) { return json(res, 200, { error: String(e.message) }); }
        return json(res, 400, { error: 'op?' });
      }
      // the phone may only Connect one of the listed apps (a known address); everything else stays on the Mac
      if (p === '/api/connect') { if (phone && !(body.op === 'mcpadd' && CX.CATALOG.some(c => c.id === body.name && c.url === body.url))) return json(res, 403, {}); CX.setup(CLAUDE, cleanEnv()); try { return json(res, 200, await CX.op(body)); } catch (e) { return json(res, 200, { error: String(e.message) }); } }
      if (p === '/api/keys') {
        if (phone) return json(res, 403, {});
        try {
          if (body.op === 'add') return json(res, 200, { keys: P.addKey(body) });
          if (body.op === 'remove') return json(res, 200, { keys: P.removeKey(body) });
          if (body.op === 'check') return json(res, 200, { keys: await P.checkKeys() });
        } catch (e) { return json(res, 200, { error: String(e.message) }); }
        return json(res, 400, { error: 'op?' });
      }
      if (p === '/api/login-item') { if (phone) return json(res, 403, {}); try { return json(res, 200, { on: body.on === undefined ? P.loginItem() : P.loginItem(!!body.on) }); } catch (e) { return json(res, 200, { error: String(e.message) }); } }
      if (p === '/api/export') { if (phone) return json(res, 403, {}); const r = exportChats(); spawn('/usr/bin/open', [r.dir]); return json(res, 200, r); }
      if (p === '/api/testbuzz') return json(res, 200, { ok: P.banner('Test buzz', 'This is what a Mac banner from HQ looks like.', settings(), true) });
      if (p === '/api/rulescheck') { if (!SIGNED_IN) return json(res, 200, { error: 'Sign in to Claude first.' }); RU.check(); return json(res, 200, RU.state()); }
      if (p === '/api/rules') return json(res, 200, RU.act(String(body.op), String(body.id)));
      if (p === '/api/skill/decide') { try { decideSkill(String(body.name), !!body.yes); return json(res, 200, { ok: true }); } catch (e) { return json(res, 200, { error: String(e.message) }); } }
      if (p === '/api/reveal') { if (phone) return json(res, 403, {}); const where = { data: DATA, transcripts: `${HOME}/.claude/projects`, exports: `${HOME}/HQ-Exports`, pages: `${HOME}/HQ-Pages`, team: H.root(), logs: path.join(DATA, '..'), folder: chat ? (chat.cwd || projectOf(chat.project).dir) : null }[body.what]; if (body.what === 'file' && chat) { const fp = FL.inside(chat.cwd || projectOf(chat.project).dir, body.rel); if (fp) spawn('/usr/bin/open', ['-R', fp]); return json(res, 200, { ok: !!fp }); } if (where) { fs.mkdirSync(where, { recursive: true }); spawn('/usr/bin/open', [where]); } return json(res, 200, { ok: !!where }); }
      if (p === '/api/ceo') {
        if (!PROJECTS.some(x => x.id === 'ceo')) return json(res, 409, { error: 'Finish setup first.' });
        let c = Object.values(chats).find(x => x.project === 'ceo' && x.kind === 'ceo' && !x.archived);
        if (!c) { c = { id: 'ceo', title: 'CEO', titled: true, kind: 'ceo', project: 'ceo', model: MODELS[0].id, createdAt: Date.now(), updatedAt: Date.now() }; chats[c.id] = c; saveIndex(); pushList(); }
        return json(res, 200, { chat: c });
      }
      if (p === '/api/page/rename') { const n = pageNames(); const t = String(body.title || '').trim().slice(0, 120); t ? n[body.id] = t : delete n[body.id]; fs.writeFileSync(NAMES_FILE, JSON.stringify(n, null, 1)); return json(res, 200, { ok: true }); }
      if (p === '/api/openurl') { if (phone) return json(res, 403, {}); const u = String(body.url || ''); if (!/^https?:\/\//.test(u)) return json(res, 400, {}); spawn('/usr/bin/open', [u]); return json(res, 200, { ok: true }); }
      if (p === '/api/page/order') { const ids = Array.isArray(body.ids) ? body.ids.filter(x => typeof x === 'string').slice(0, 5000) : []; fs.writeFileSync(ORDER_FILE, JSON.stringify(ids)); return json(res, 200, { ok: true }); }
      if (p === '/api/hidepage') { const h = hiddenPages(); body.hide ? h.add(body.id) : h.delete(body.id); fs.writeFileSync(HIDDEN_FILE, JSON.stringify([...h])); return json(res, 200, { ok: true }); }
      if (p === '/api/power') {
        try { if (body.op === 'asked') PW.asked(); else PW.set(body.mode, body.until); } catch (e) { return json(res, 400, { error: e.message }); }
        powerSig = ''; await powerTick(); return json(res, 200, powerStatus());
      }
      if (p === '/api/asks/hide' && /^(a-|act_|toolu_)/.test(body.id || '')) { mirrorHidden.add(body.id); fs.writeFileSync(MIRROR_HIDE, JSON.stringify([...mirrorHidden].slice(-500))); broadcast('asks', askList()); return json(res, 200, { ok: true }); }
      if (p === '/api/asks/hide') { const a = ASKS.find(x => x.id === body.id); if (a) { a.hidden = true; saveAsks(); broadcast('asks', askList()); } return json(res, 200, { ok: !!a }); }
      // the Routines sheet: turn one on or off, or run it now
      if (p === '/api/routine') return json(res, 200, body.op === 'run' ? TM.run(String(body.id), 'asked') : body.op === 'on' || body.op === 'off' ? TM.setRoutine(String(body.id), body.op === 'on') : { error: 'unknown' });
      if (p === '/api/new') {
        const id = crypto.randomUUID().slice(0, 8);
        const pickedModel = MODELS.some(m => m.id === body.model);
        const c = { id, title: 'New chat', project: projectOf(body.project).id, model: pickedModel ? body.model : settings().workerModel, modelSet: pickedModel, createdAt: Date.now(), updatedAt: Date.now() };
        chats[id] = c; saveIndex(); pushList();
        if (body.text && sendUser(c, body.text) !== false) trackAsk(c, body.text);
        return json(res, 200, { chat: c });
      }
      if (!chat) return json(res, 404, { error: 'no chat' });
      if (p === '/api/send') { if (!body.text?.trim()) return json(res, 400, { error: 'empty' }); if (body.mid) { if (sentMids.has(body.mid)) return json(res, 200, { ok: true }); sentMids.add(body.mid); if (sentMids.size > 500) sentMids.delete(sentMids.values().next().value); } chat.youAt = Date.now(); try { fs.appendFileSync(path.join(DATA, 'typed.jsonl'), JSON.stringify({ at: Date.now(), h: RU.typedKey(body.text) }) + '\n'); } catch {} if (sendUser(chat, body.text, { owner: true, now: body.now === true }) !== false && !body.noTrack) trackAsk(chat, body.text); return json(res, 200, { ok: true }); }
      if (p === '/api/answer') return json(res, 200, answer(chat, body.key, body));
      if (p === '/api/stop') { stop(chat); return json(res, 200, { ok: true }); }
      if (p === '/api/rename') { chat.title = String(body.title || '').slice(0, 80) || chat.title; chat.titled = true; chat.userTitled = true; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/opened') { chat.openedAt = Date.now(); saveIndex(); return json(res, 200, { ok: true }); }
      if (p === '/api/pin') { chat.pinned = !!body.pinned; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      // "Send this chat to HQ" and "Feedback" from the phone sheet: notes for the nightly HQ checkup (data/nightly/notes.jsonl)
      if (p === '/api/nightly/note') { fs.mkdirSync(path.join(DATA, 'nightly'), { recursive: true }); fs.appendFileSync(path.join(DATA, 'nightly', 'notes.jsonl'), JSON.stringify({ at: Date.now(), chatId: chat.id, title: chat.title, rating: String(body.rating || '').slice(0, 10), text: String(body.text || '').slice(0, 4000) }) + '\n'); return json(res, 200, { ok: true }); }
      // the chat's mark (urgent, normal, low) and "show in every section", from the phone sheet like LOYA
      if (p === '/api/mark') { const m = ['urgent', 'normal', 'low'].includes(body.mark) ? body.mark : null; if (m) chat.mark = m; else delete chat.mark; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      // the battery saver queue: "Go next" puts it at the front, "Start now" runs it past the cap
      if (p === '/api/queue/next') { const q = queueOrder(); if (q.includes(chat.id)) { qAt[chat.id] = Math.min(...q.map(qKey)) - 1 + (chat.mark === 'urgent' ? 1e13 : 0); pushList(); } return json(res, 200, { ok: true }); }
      // messages still waiting their turn: see them, take one back, or send it now
      if (p === '/api/held') {
        const q = held[chat.id] || [], words = t => t.split(/\n\n\[HQ (?:message|note|job) from /)[0], list = () => (held[chat.id] || []).map(words);
        if (body.op !== 'remove' && body.op !== 'now') return json(res, 200, { list: list() });
        const at = q[body.i] !== undefined && words(q[body.i]) === body.text ? body.i : q.findIndex(t => words(t) === body.text);
        if (at < 0) return json(res, 200, { ok: false, list: list() }); // it already went in
        const [text] = q.splice(at, 1); if (!q.length) { delete held[chat.id]; if (!bgHeld[chat.id]?.length) delete qAt[chat.id]; }
        if (body.op === 'now') { send(ensureRunner(chat), { type: 'user', message: { role: 'user', content: text } }); setStatus(chat.id, 'working'); }
        else {
          const all = items(chat.id), i = all.findLastIndex(x => x.kind === 'user' && x.text === words(text));
          if (i >= 0) { const note = all[i + 1]; all.splice(i, note?.kind === 'system' && note.quiet ? 2 : 1); saveItems(chat.id); }
          if (!runners[chat.id] || runners[chat.id].status === 'idle') broadcast('status', { chatId: chat.id, status: held[chat.id]?.length ? 'queued' : 'idle' });
          pushList();
        }
        return json(res, 200, { ok: true, list: list() });
      }
      if (p === '/api/queue/now') { const r = runners[chat.id]; if (r && r.status !== 'idle') return json(res, 200, { ok: false, error: 'already working' }); log('queue start now', chat.title); return json(res, 200, { ok: startHeld(chat.id) }); }
      if (p === '/api/everywhere') { if (body.on) chat.everywhere = true; else delete chat.everywhere; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/unarchive') { chat.archived = false; delete chat.archivedAt; delete chat.autoArchived; chat.updatedAt = Date.now(); saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      // ---------- right-click menu: move, put under, details ----------
      if (p === '/api/move') { if (!PROJECTS.some(x => x.id === body.project)) return json(res, 400, { error: 'no such folder' }); if (!chat.cwd) chat.cwd = projectOf(chat.project).dir; /* keep running in the same folder so its history still resumes */ chat.project = body.project; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/parent') {
        const boss = body.parentId ? chats[body.parentId] : null;
        if (body.parentId && (!boss || boss.id === chat.id)) return json(res, 400, { error: 'no such chat' });
        chat.reportsTo = boss ? (boss.name || String(boss.title).replace(/^\W+\s*/u, '').trim()) : '';
        if (boss && !boss.name) { boss.name = chat.reportsTo; }
        saveIndex(); pushList(); return json(res, 200, { ok: true, reportsTo: chat.reportsTo });
      }
      // drag in the sidebar: the order of one branch, top to bottom (chat.order, smaller is higher)
      if (p === '/api/order') { (Array.isArray(body.ids) ? body.ids : []).slice(0, 500).forEach((id, i) => { if (chats[id]) chats[id].order = i; }); saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/chatinfo') return json(res, 200, chatInfo(chat));
      if (p === '/api/chatinfo/open') { if (phone) return json(res, 403, {}); const f = chatInfo(chat).rules[+body.i]?.file; if (f) spawn('/usr/bin/open', ['-t', f]); return json(res, 200, { ok: !!f }); }
      if (p === '/api/archive') { chat.archived = true; chat.archivedAt = Date.now(); runners[chat.id]?.proc.kill(); saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/done') { chat.done = !!body.done; chat.doneTouched = Date.now(); delete LST[chat.id]; loyaStatus.sig = ''; chat.doneAt = chat.done ? Date.now() : null; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/model') { const EFFS = ['low', 'medium', 'high', 'xhigh', 'max']; if (EFFS.includes(body.effort)) { chat.effort = body.effort; saveIndex(); const r = runners[chat.id]; if (r && r.status === 'idle') { r.stopping = true; r.proc.kill(); } pushList(); }
        if (MODELS.some(m => m.id === body.model)) { chat.model = body.model; chat.modelSet = true; saveIndex(); const r = runners[chat.id]; if (r && r.status === 'idle') { r.stopping = true; r.proc.kill(); } pushList(); } return json(res, 200, { ok: true }); }
      return json(res, 404, { error: 'unknown' });
    }
    if (req.method === 'GET') {
      let f = path.normalize(path.join(WEB, p === '/' ? 'index.html' : p));
      if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(WEB, 'index.html');
      const st = fs.statSync(f), tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`, head = { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache', etag: tag, vary: 'accept-encoding' };
      if (req.headers['if-none-match'] === tag) { res.writeHead(304, head); return res.end(); } // the phone already has this exact file
      if (/\.(html|m?js|css|svg|json)$/.test(f) && squeeze(res, st.size)) { res.writeHead(200, { ...head, 'content-encoding': 'gzip' }); return fs.createReadStream(f).pipe(zlib.createGzip({ level: 6 })).pipe(res); }
      res.writeHead(200, head);
      return fs.createReadStream(f).pipe(res);
    }
    res.writeHead(405); res.end();
  } catch (e) {
    log('http error', e); json(res, 500, { error: String(e.message || e) });
  }
};
// chats that were running when HQ last stopped: pick up the live ones; a gone one that was mid-reply says so
KP.setup(path.join(DATA, 'run'));
for (const m of KP.leftovers()) {
  const c = chats[m.id], was = m.status && !['idle', 'starting'].includes(m.status);
  if (!c || c.archived || !m.alive || runners[m.id]) {
    KP.clear(m);
    if (c && !c.archived && was && !m.alive) addItem(c.id, { kind: 'system', text: 'HQ restarted while this was working and the reply was cut off. Say "carry on" to pick it back up.' });
    continue;
  }
  startRunner(c, m); setStatus(c.id, m.status || 'idle'); log('kept running through the restart', c.id, c.title, m.status);
}
const server = http.createServer((req, res) => handle(req, res, false));
server.listen(PORT, '127.0.0.1', () => log(`HQ on http://127.0.0.1:${PORT}`));
const shutdown = () => { P.keepAwake(false); try { const h = Object.fromEntries(Object.entries(held).filter(([, v]) => v?.length)); if (Object.keys(h).length) fs.writeFileSync(path.join(DATA, "held.json"), JSON.stringify(h)); } catch {} whisper?.kill(); for (const [cid, r] of Object.entries(runners)) { if (r.proc.kept && !r.stopping) { r.proc.stdout.read(); try { saveItems(cid); } catch {} r.proc.save({ status: r.status, tools: r.tools, model: r.model, effort: r.effort }); continue; } r.stopping = true; r.proc.kill(); } process.exit(0); };
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
