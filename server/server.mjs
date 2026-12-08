// HQ App server. Runs Claude Code headless (one process per chat) on the owner's own
// Claude login and streams it to the HQ window over Server-Sent Events.
// Local only: binds 127.0.0.1, checks Host, and every write needs the x-hq header.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const DATA = path.join(ROOT, 'data');
C.init(DATA);
const CHATS_DIR = path.join(DATA, 'chats');
const PORT = Number(process.env.HQ_PORT || 4800);
const HOME = os.homedir();
const IDLE_MS = 10 * 60 * 1000;
// messages waiting: for a free spot (Chats at once), for the reply to end (Waits its turn), or for the plan to reset
const held = {};
let limitUntil = 0;
fs.mkdirSync(CHATS_DIR, { recursive: true });

const log = (...a) => console.log(new Date().toISOString(), ...a);
U.init(ROOT, log);
F.init(ROOT, log); TL.init(DATA); AP.init(DATA);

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
log('claude:', CLAUDE, 'signed in:', SIGNED_IN);

// ---------- chats on disk ----------
const INDEX = path.join(DATA, 'chats.json');
let chats = {};
try { chats = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch {}
const saveIndex = () => fs.writeFileSync(INDEX, JSON.stringify(chats, null, 1));
const itemsFile = id => path.join(CHATS_DIR, `${id}.json`);
const itemsCache = {};
function items(id) {
  if (!itemsCache[id]) { try { itemsCache[id] = JSON.parse(fs.readFileSync(itemsFile(id), 'utf8')); } catch { itemsCache[id] = []; } }
  return itemsCache[id];
}
const saveItems = id => { if (!linked(chats[id])) fs.writeFileSync(itemsFile(id), JSON.stringify(items(id))); };
// what a chat runs with: its folder, the instruction files Claude Code loads for it (global, then folder by folder), and its size
function chatInfo(c) {
  const proj = projectOf(c.project), cwd = c.cwd || proj.dir || HOME, rules = [];
  const add = (file, scope) => { if (rules.some(r => r.file === file)) return; try { const t = fs.readFileSync(file, 'utf8'); rules.push({ file, scope, lines: t.split('\n').length, kb: Math.round(t.length / 102.4) / 10 }); } catch {} };
  add(path.join(HOME, '.claude', 'CLAUDE.md'), 'Everywhere · every chat');
  const chain = []; for (let d = path.resolve(cwd); ; d = path.dirname(d)) { chain.unshift(d); if (d === HOME || d === path.dirname(d)) break; }
  if (!chain[0].startsWith(HOME)) chain.splice(0, chain.length, path.resolve(cwd));
  for (const d of chain) { add(path.join(d, 'CLAUDE.md'), d === HOME ? 'Home folder' : path.basename(d)); add(path.join(d, '.claude', 'CLAUDE.md'), path.basename(d) + ' · .claude'); add(path.join(d, 'CLAUDE.local.md'), path.basename(d) + ' · local'); }
  add(path.join(HOME, '.claude', 'projects', path.resolve(cwd).replace(/[^A-Za-z0-9]/g, '-'), 'memory', 'MEMORY.md'), 'Auto memory for this folder');
  const kids = Object.values(chats).filter(x => !x.archived && x.reportsTo && [c.name, c.fullName, String(c.title).replace(/^\W+\s*/u, '')].filter(Boolean).map(s => s.toLowerCase()).includes(x.reportsTo.toLowerCase()));
  return { id: c.id, title: c.title, name: c.name || '', fullName: c.fullName || '', role: c.role || '', kind: c.kind || '', project: proj.id, folderName: proj.name, cwd, reportsTo: c.reportsTo || '',
    team: kids.map(x => ({ id: x.id, title: x.title })), model: c.model, effort: c.effort || '', createdAt: c.createdAt, updatedAt: c.updatedAt, sessionId: c.sessionId || '',
    status: runners[c.id]?.status || 'idle', waiting: !!pendingAsk(c.id), blocked: c.blocked || '', lastWord: c.lastWord || '', lastUsage: c.lastUsage || null, pinned: !!c.pinned, done: !!c.done, rules };
}
const chatList = () => Object.values(chats).filter(c => !c.archived && c.kind !== 'retired').sort((a, b) => b.updatedAt - a.updatedAt)
  .map(({ id, title, project, model, updatedAt, seat, kind, role, reportsTo, name, fullName, blocked, done }) =>
    ({ id, title, project, model, updatedAt, seat, kind, role, reportsTo, name, fullName, blocked: runners[id] ? null : blocked, done: !!done, status: runners[id]?.status || (held[id]?.length ? 'queued' : 'idle'), waiting: !!pendingAsk(id), pinned: !!chats[id].pinned, effort: chats[id].effort || null }));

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
      archived: !!desk.isArchived,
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
const stripTags = t => String(t || '').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
function readTranscript(sessionId, max = 300) {
  const f = transcriptPath(sessionId);
  if (!f) return [];
  const size = fs.statSync(f).size, want = Math.min(size, 4 * 1024 * 1024);
  const fd = fs.openSync(f, 'r'); const buf = Buffer.alloc(want);
  fs.readSync(fd, buf, 0, want, size - want); fs.closeSync(fd);
  let lines = buf.toString('utf8').split('\n'); if (want < size) lines = lines.slice(1);
  const out = [], tools = {};
  for (const l of lines) {
    let d; try { d = JSON.parse(l); } catch { continue; }
    if (d.isSidechain || d.isMeta || !d.message) continue;
    const at = Date.parse(d.timestamp) || 0;
    const content = d.message.content;
    if (d.type === 'user' && d.isCompactSummary) { const t = typeof content === 'string' ? content : (content || []).map(b => b.text || '').join('\n'); out.push({ kind: 'memory', text: t, at, key: d.uuid }); continue; }
    if (d.type === 'user') {
      if (typeof content === 'string') { const t = stripTags(content); if (t && !t.startsWith('<')) out.push({ kind: 'user', text: t, at, key: d.uuid }); continue; }
      for (const b of content || []) {
        if (b.type === 'text') { const t = stripTags(b.text); if (t && !t.startsWith('<') && !t.startsWith('[Request interrupted')) out.push({ kind: 'user', text: t, at, key: d.uuid + out.length }); }
        if (b.type === 'tool_result' && tools[b.tool_use_id]) {
          let r = typeof b.content === 'string' ? b.content : (b.content || []).map(c => c.text || '').join('\n');
          tools[b.tool_use_id].result = r.length > 3000 ? r.slice(0, 3000) + '\n…' : r;
          tools[b.tool_use_id].isError = !!b.is_error;
        }
      }
    } else if (d.type === 'assistant') {
      for (const b of content || []) {
        if (b.type === 'text' && b.text.trim()) out.push({ kind: 'assistant', text: b.text, at, key: d.uuid + out.length });
        if (b.type === 'tool_use') { const it = { kind: 'tool', toolId: b.id, name: b.name, input: b.input, at, key: b.id }; tools[b.id] = it; out.push(it); }
      }
    }
  }
  const tail = out.slice(-max);
  if (out.length > max || want < size) tail.unshift({ kind: 'system', text: 'Older messages are in the Claude app.', key: 'older', at: 0 });
  return tail;
}

// A seat is busy elsewhere if another process is running its session, or its transcript changed in the last 90s.
// chats that already existed in Claude before HQ (the owner's linked seats, or ones brought in at setup): their history is Claude's own transcript
const linked = c => !!(c && (c.seat || c.imported));
function busyElsewhere(chat) {
  if (runners[chat.id]) return false;
  try {
    const ps = execFileSync('/bin/ps', ['-eo', 'command']).toString();
    if (ps.includes(chat.sessionId)) return true;
  } catch {}
  const f = transcriptPath(chat.sessionId);
  try { if (f && Date.now() - fs.statSync(f).mtimeMs < 90000) return true; } catch {}
  return false;
}

// ---------- SSE ----------
const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
const pushList = () => broadcast('chats', chatList());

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
const pendingAsk = id => items(id).find(i => i.kind === 'ask' && !i.answered);

// ---------- runners (one claude process per active chat) ----------
const runners = {};
function setStatus(chatId, status) {
  const r = runners[chatId]; if (r) r.status = status;
  broadcast('status', { chatId, status });
  pushList();
  P.keepAwake(settings().keepAwake && busyCount() > 0);
}
const busyCount = () => Object.values(runners).filter(r => r.status !== 'idle').length;
function drain() {
  if (Date.now() < limitUntil) return;
  const max = settings().maxRunning;
  for (const id of Object.keys(held)) {
    const chat = chats[id], r = runners[id];
    if (!chat || !held[id]?.length) { delete held[id]; continue; }
    if (r && r.status !== 'idle') continue;
    if (!r && busyCount() >= max) break;
    const text = held[id].join('\n\n'); delete held[id];
    const rr = ensureRunner(chat);
    send(rr, { type: 'user', message: { role: 'user', content: text } });
    setStatus(id, 'working');
  }
}
setInterval(drain, 30000);

function systemPrompt(chat) {
  const p = projectOf(chat.project), o = O(), h = H.home();
  return [
    `You are running inside HQ, ${o}'s own Mac app. ${o} sees your replies rendered as markdown in a Claude-style chat window.`,
    h.globalRules ? `Project: ${p.name}. Project home: ${p.dir}. Follow ~/.claude/CLAUDE.md rule 1 for this project (read its START.md and your role file).`
      : `Project: ${p.name}. Project home: ${p.dir}. Before you start, read START.md and memory/MEMORY.md there (and roles/<your role>.md if it exists). ${o}'s rules are in ${H.root()}/CLAUDE.md. After any decision or new fact, add one short line to START.md or memory/MEMORY.md the same turn.`,
    `When you need ${o} to choose, use the AskUserQuestion tool: it shows as a tap card in HQ and the tap comes straight back to you.`,
    `HQ draws progress for you: a markdown task list (- [x] done, - [ ] open) shows as a checklist with an "N/M DONE" bar, and a fenced \`\`\`timeline block with one step per line ([x] done, [>] current, [ ] next) shows as connected step circles. Use them whenever work has steps.`,
    `Decisions, things to review and messages ${o} must send go in HQ's Decisions tab with the hq command: run \`~/HQ-App/bin/hq help\` to see how.`,
    chat.project === 'ceo' ? `You are ${o}'s CEO: the one chat above every section and manager. Before anything else, read START.md and the files in memory/ in your home folder so you know ${o}, their goals and how they want you to work. You never build; you route to managers, check their work and bring ${o} decisions. Keep replies short. Pages for ${o} go in ~/HQ-Pages (see its README.md).` : '',
    `Pages ${o} acts on (things to send, checklists, status) go in ~/HQ-Pages/<kind>/<name>.html, see ~/HQ-Pages/README.md. They show in HQ's Pages tab.`,
    `Make few pages. Before making one, look in ~/HQ-Pages for a page on the same topic or project and update it instead (same file name). One page per topic per project; add a section rather than a new page. Small answers, single facts and quick updates go in the chat, never a page. Only make a page when ${o} has to act on it or will come back to it.`,
    linked(chat) ? `This is your existing chat (${chat.title}), now continued from HQ instead of the Claude desktop app. Desktop-only tools (ccd_*, Artifact, wrap_up) are not available here; just answer in the chat.` : '',
    TL.promptLine(o),
    AP.promptLine(o),
    ...P.promptLines(chat, settings(), { sectionId: sectionOf(chat.project) }),
  ].filter(Boolean).join('\n');
}

function startRunner(chat) {
  const p = projectOf(chat.project);
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--append-system-prompt', systemPrompt(chat)];
  const prefs = settings(), setup = P.runnerSetup(chat, prefs);
  args.push(...setup.args);
  for (const d of TL.folders()) args.push('--add-dir', d);  // folders on the Tools page
  if (!linked(chat)) args.push('--name', chat.title);
  if (chat.sessionId) args.push('--resume', chat.sessionId);
  const bin = setup.nice ? '/usr/bin/nice' : CLAUDE, argv = setup.nice ? ['-n', String(setup.nice), CLAUDE, ...args] : args;
  const proc = spawn(bin, argv, { cwd: chat.cwd || p.dir, env: { ...cleanEnv(), ...setup.env, HQ_CHAT_ID: chat.id, HQ_CHAT_NAME: String(chat.title || '').replace(/^\s*(🟢|🟡|🟠|⏸️?|🔴|🚨|🔥|✅|🔵)\s*/u, ''), HQ_PROJECT: chat.project }, stdio: ['pipe', 'pipe', 'pipe'] });
  const r = { proc, status: 'starting', buf: '', live: null, lastUsed: Date.now(), tools: {}, model: setup.model, effort: setup.effort };
  runners[chat.id] = r;
  log('start', chat.id, chat.title, chat.sessionId || '(new)', setup.model, setup.effort);
  proc.stdout.on('data', d => {
    r.buf += d;
    let i;
    while ((i = r.buf.indexOf('\n')) >= 0) {
      const line = r.buf.slice(0, i); r.buf = r.buf.slice(i + 1);
      if (!line.trim()) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      try { onMessage(chat, r, m); } catch (e) { log('onMessage error', e); }
    }
  });
  let errTail = '';
  proc.stderr.on('data', d => { errTail = (errTail + d).slice(-2000); });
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
        addItem(chat.id, { kind: 'system', text: t || 'Claude returned an error.' });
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
          updateItem(chat.id, r.tools[b.tool_use_id], { result: out, isError: !!b.is_error });
        }
      }
      break;
    }
    case 'control_request': {
      const q = m.request || {};
      if (q.subtype === 'can_use_tool') {
        const prefs = settings(), tool = q.tool_name;
        const stopKind = tool === 'AskUserQuestion' ? null : P.stopFor(tool, q.input, prefs);
        if (tool !== 'AskUserQuestion' && prefs.access === 'full' && !stopKind) {
          send(r, { type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'allow', updatedInput: q.input } } });
          if (prefs.showAutoYes) addItem(chat.id, { kind: 'auto', tool, text: toolLine(tool, q.input) });
          break;
        }
        const STOPNAME = { money: 'Money', sending: 'Sending as you', posting: 'Posting', deleting: 'Deleting' };
        if (stopKind) P.logStop(stopKind, toolLine(tool, q.input), String(chat.title || ''));
        addItem(chat.id, { kind: 'ask', requestId: m.request_id, tool, input: q.input, reason: stopKind ? `Your stop: ${STOPNAME[stopKind]}. HQ asks you even in Full access.` : (q.decision_reason || ''), stop: stopKind || null });
        setStatus(chat.id, 'waiting');
        if (prefs.notifyNeeds) P.banner('Needs you', String(chat.title || 'A chat'), prefs);
      } else {
        send(r, { type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'not supported' } });
      }
      break;
    }
    case 'rate_limit_event': takeUsage(m.rate_limit_info); break;
    case 'result': {
      chat.updatedAt = Date.now();
      if (m.is_error && m.result && !items(chat.id).slice(-1)[0]?.text?.includes(m.result)) {
        addItem(chat.id, { kind: 'system', text: m.result });
      }
      if (m.usage) chat.lastUsage = { in: m.usage.input_tokens + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0), out: m.usage.output_tokens };
      chat.lastResultAt = Date.now();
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
        if (prefs.notifyError) P.banner('Plan limit', String(chat.title || ''), prefs);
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
    addItem(chat.id, { kind: 'system', text: 'This chat is open in the Claude app right now, so HQ will not write to it (the two would write over each other). Close or archive it there, or keep talking to it in the Claude app.' });
    return false;
  }
  if (!opts.hidden) addItem(chat.id, { kind: 'user', text });
  if (!chat.titled && items(chat.id).filter(i => i.kind === 'user').length === 1) {
    chat.title = text.replace(/\s+/g, ' ').slice(0, 60); chat.titled = true;
  }
  chat.updatedAt = Date.now(); saveIndex(); saveItems(chat.id);
  if (!SIGNED_IN) findClaude();
  const prefs = settings(), r0 = runners[chat.id];
  if (r0 && r0.status !== 'idle' && prefs.msgWhileWorking === 'wait') {
    (held[chat.id] ||= []).push(text);
    addItem(chat.id, { kind: 'system', text: 'Waits its turn: this goes in when the current reply ends.', quiet: true });
    return true;
  }
  if ((!r0 || r0.status === 'idle') && (busyCount() >= prefs.maxRunning || Date.now() < limitUntil)) {
    (held[chat.id] ||= []).push(text);
    addItem(chat.id, { kind: 'system', text: Date.now() < limitUntil ? `Waiting for the plan to reset (${new Date(limitUntil).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}).` : `Queued: ${busyCount()} chats are already working (your limit is ${prefs.maxRunning}). This starts when one finishes.`, quiet: true });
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
  if (!r) { it.answered = true; it.answer = 'expired'; return { ok: false, error: 'chat restarted, send a new message' }; }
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
  updateItem(chat.id, key, { answered: true, answer: body.allow ? (body.answers ? Object.values(body.answers).join(', ') : 'allowed') : `no${body.note ? ': ' + body.note : ''}` });
  saveItems(chat.id);
  setStatus(chat.id, 'working');
  return { ok: true };
}

function stop(chat) {
  const r = runners[chat.id];
  if (!r) return;
  send(r, { type: 'control_request', request_id: crypto.randomUUID(), request: { subtype: 'interrupt' } });
  addItem(chat.id, { kind: 'system', text: 'Stopped.' });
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
  const wav = await toWav(audio);
  const fd = new FormData();
  fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'voice.wav');
  fd.append('response_format', 'json');
  fd.append('temperature', '0');
  fd.append('language', 'en');
  // names he uses, so whisper spells them right
  fd.append('prompt', (Array.isArray(words) && words.length ? words.slice(0, 60).join(', ') : VOCAB()).slice(0, 600) + '.');
  const r = await fetch(`http://127.0.0.1:${WHISPER_PORT}/inference`, { method: 'POST', body: fd });
  const j = await r.json();
  return String(j.text || '').replace(/\[(BLANK_AUDIO|MUSIC|Music)\]/g, '').replace(/\s+/g, ' ').trim();
}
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
      out.push({ name, description: fm.description || '', source, on: off[name] !== 'off', uses: use.counts[name] || 0, lastUsed: use.last[name] || null });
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
    if (settings().holdNewSkills && s.on) { try { setSkill(s.name, false); seen.held.push({ name: s.name, description: s.description, source: s.source, at: Date.now() }); } catch {} }
  }
  fs.writeFileSync(SEEN_FILE, JSON.stringify(seen));
  if (seen.held.length) broadcast('notice', { text: `${fresh.length} new skill${fresh.length > 1 ? 's' : ''} waiting for your yes in Settings > Skills.`, kind: 'skills' });
}
const heldSkills = () => { try { return JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')).held || []; } catch { return []; } };
function decideSkill(name, yes) {
  const seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8'));
  seen.held = seen.held.filter(h => h.name !== name); fs.writeFileSync(SEEN_FILE, JSON.stringify(seen));
  if (yes) setSkill(name, true);
}
setTimeout(gateSkills, 8000); setInterval(gateSkills, 5 * 6e4);

// Rules check-up: a System chat reads the last 30 days and suggests CLAUDE.md changes. It applies nothing without the owner's yes.
const RULES_FILE = path.join(DATA, 'rules-checkup.json');
function startRulesCheck() {
  const id = crypto.randomUUID().slice(0, 8);
  const c = { id, title: 'Rules check-up', titled: true, project: 'system', model: settings().workerModel, createdAt: Date.now(), updatedAt: Date.now() };
  chats[id] = c; saveIndex(); pushList();
  sendUser(c, `Rules check-up. Read ${O()}'s chats from the last 30 days (transcripts in ~/.claude/projects/*/*.jsonl, newest first; skim, do not read every line) and their rules in ~/.claude/CLAUDE.md${H.home().globalRules ? '' : ` and ${H.root()}/CLAUDE.md`}, the memory folder ~/.claude/projects/${HOME.replace(/\//g, '-')}/memory/ and each project's START.md. Find where they corrected a chat, repeated themselves, or a rule is stale or missing. Then suggest at most 8 small, exact changes, each with the file, the old line and the new line, and why (one line). Ask with AskUserQuestion which to apply. Before applying any, copy each file you change to ~/HQ-App/data/rules-backups/<date>/ so it can be undone. Apply nothing they did not pick.`);
  fs.writeFileSync(RULES_FILE, JSON.stringify({ last: Date.now(), chatId: id }));
  return c;
}
setInterval(() => {
  if (!settings().rulesMonthly) return;
  let last = 0; try { last = JSON.parse(fs.readFileSync(RULES_FILE, 'utf8')).last; } catch {}
  if (Date.now() - last > 30 * 864e5) startRulesCheck();
}, 60 * 6e4);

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

// Export chats to Markdown (Privacy & data)
function exportChats() {
  const dir = path.join(HOME, 'HQ-Exports', new Date().toISOString().slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  for (const c of Object.values(chats)) {
    const list = linked(c) ? readTranscript(c.sessionId) : items(c.id);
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
    opts: Array.isArray(b.opts) ? b.opts : null, files: Array.isArray(b.files) ? b.files : (b.file ? [b.file] : []),
    source: b.source || 'hq', loya: b.loya || null,
  };
  if (b.id) it.id = b.id;
  if (b.createdAt) it.createdAt = b.createdAt;
  it.auto = autoLink(it);
  saveItem(it);
  return it;
}
// The owner's answer goes straight back to the chat that asked (when HQ can reach it); otherwise it waits for `hq answers`.
function deliverAnswer(it) {
  const c = it.chatId && chats[it.chatId];
  if (!c || (linked(c) && busyElsewhere(c))) return false;
  const a = it.answer;
  const words = it.kind === 'send' ? (a.choice === 'sent' ? 'sent it' : 'marked it handled') : a.choice === 'handled' ? 'marked it already handled' : `chose "${a.label || a.choice}"`;
  const text = `[From HQ Decisions] ${O()} ${words} on: "${it.title}"${a.note ? `. Their note: ${a.note}` : ''}. Carry on from here.`;
  try { if (sendUser(c, text) !== false) { it.delivered = Date.now(); return true; } } catch {}
  return false;
}

function loyaAnswer() { return false; }

// ---------- http ----------
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4', '.pdf': 'application/pdf',  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const okHost = h => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h || '');
function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); }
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
let phoneServer = null, phoneIp = null;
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
    if (req.method === 'POST' && p === '/api/cdb/set') { const b = await readBody(req); return json(res, 200, C.set(b.path, b.data, b.merge)); }
    if (req.method === 'POST' && p === '/api/cdb/add') { const b = await readBody(req); return json(res, 200, C.add(b.path, b.data)); }
    // the hqdb agent tool (local only, never the phone)
    if (p.startsWith('/api/hqdb/') && phone) return json(res, 403, {});
    if (req.method === 'GET' && p === '/api/hqdb/get') return json(res, 200, C.agentGet(url.searchParams.get('path')));
    if (req.method === 'GET' && p === '/api/hqdb/list') return json(res, 200, C.agentList(url.searchParams.get('collection'), url.searchParams.get('prefix')));
    if (req.method === 'POST' && p === '/api/hqdb/write') { const b = await readBody(req); return json(res, 200, C.agentWrite(Array.isArray(b.writes) ? b.writes.slice(0, 200) : [])); }
    if (req.method === 'GET' && p === '/api/client') return json(res, 200, { prefs: C.prefs(), count: C.count(), projects: ((C.snapshot().docs || {})['registry/projects']?.list || []).map(({ id, name, color }) => ({ id, name, color })) });
    if (req.method === 'POST' && p === '/api/client') { const b = await readBody(req); return json(res, 200, { prefs: C.setPrefs(b) }); }
    if (req.method === 'GET' && p === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ chats: chatList(), projects: PROJECTS, models: MODELS, signedIn: SIGNED_IN, voice: voiceReady(), prefs: settings(), home: homeInfo() })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clients.delete(res); clearInterval(ping); });
      return;
    }
    if (req.method === 'GET' && p === '/api/needs') {
      const out = [];
      for (const c of Object.values(chats)) {
        if (c.archived) continue;
        const a = pendingAsk(c.id);
        if (a) out.push({ chatId: c.id, chat: splitEmoji(c.title), project: c.project, key: a.key, tool: a.tool, input: a.input, at: a.at, kind: a.tool === 'AskUserQuestion' ? 'question' : 'permission' });
        else if (c.blocked && !runners[c.id] && !c.done && Date.now() - c.updatedAt < 10 * 864e5) out.push({ chatId: c.id, chat: splitEmoji(c.title), project: c.project, kind: 'blocked', text: c.blocked, at: c.updatedAt });
      }
      out.sort((a, b) => (b.kind !== 'blocked') - (a.kind !== 'blocked') || b.at - a.at);
      return json(res, 200, out);
    }
    if (req.method === 'GET' && p === '/api/pages') {
      // hidden pages still come back (flagged) so the Hidden list can bring them back; nothing is ever deleted
      const hidden = hiddenPages(), order = pageOrder(), pos = new Map(order.map((id, i) => [id, i]));
      const links = Object.values(pagesFound).filter(x => !TEST_PAGE.test(x.title)).map(x => ({ ...x, kind: 'links', link: true }));
      const pages = withExtras(localPages().concat(links)).map(x => hidden.has(x.id) ? { ...x, hidden: true } : x)
        .sort((a, b) => (pos.has(a.id) ? 1 : 0) - (pos.has(b.id) ? 1 : 0) || (pos.has(a.id) ? pos.get(a.id) - pos.get(b.id) : b.at - a.at));
      return json(res, 200, pages);
    }
    if (req.method === 'GET' && p.startsWith('/thumbs/')) {
      const f = path.join(THUMBS, path.basename(p));
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' }); return fs.createReadStream(f).pipe(res);
    }
    // archived chats (the count sits at the bottom of the sidebar; the list can restore them)
    if (req.method === 'GET' && p === '/api/archived') {
      const list = Object.values(chats).filter(c => c.archived && !c.seat && c.kind !== 'retired').sort((a, b) => (b.archivedAt || b.updatedAt) - (a.archivedAt || a.updatedAt));
      return json(res, 200, { count: list.length, chats: list.slice(0, 500).map(c => ({ id: c.id, title: c.title, project: c.project, at: c.archivedAt || c.updatedAt, auto: !!c.autoArchived })) });
    }
    if (req.method === 'GET' && p === '/api/setup') { if (phone) return json(res, 403, {}); return json(res, 200, { state: setupState(), signedIn: SIGNED_IN, signinUrl, home: homeInfo(), hasClaude: fs.existsSync(CLAUDE) }); }
    if (req.method === 'GET' && (p === '/custom/custom.css' || p === '/custom/custom.js')) {
      const f = path.join(F.customDir(), path.basename(p));
      res.writeHead(200, { 'content-type': p.endsWith('.css') ? 'text/css' : 'text/javascript', 'cache-control': 'no-store' });
      return res.end(fs.existsSync(f) ? fs.readFileSync(f) : '');
    }
    if (req.method === 'GET' && p === '/api/apps') {
      if (url.searchParams.get('fresh')) AP.refresh();
      const areas = PROJECTS.filter(x => x.id !== 'ceo').map(x => ({ id: x.id, name: x.name }));
      const apps = withExtras((await AP.list(areas)).map(a => ({ ...a, title: a.name, at: a.at || 0 }))).map(({ title, chatId, ...a }) => a);
      return json(res, 200, { apps, areas });
    }
    if (req.method === 'GET' && p === '/api/tools') return json(res, 200, { tools: TL.list(), suggestions: TL.suggestions(), line: TL.promptLine(O()), chrome: !!settings().toolBrowser });
    if (req.method === 'GET' && p === '/api/feedback') return json(res, 200, { items: F.list(), sharedBy: F.sharedBy(), connected: F.connected(), owner: fs.existsSync(path.join(ROOT, '.git')) });
    if (req.method === 'GET' && p === '/api/update') return json(res, 200, U.state());
    if (req.method === 'GET' && p === '/api/inbox') return json(res, 200, listInbox());
    if (req.method === 'GET' && p === '/api/account') { refreshUsage(); return json(res, 200, { account: ACCOUNT, usage: USAGE, running: Object.values(runners).filter(r => r.status !== 'idle').length }); }
    if (req.method === 'GET' && p === '/api/phone') {
      if (phone) return json(res, 403, {});
      syncPhoneListener();
      const host = TS.ip || TS.name; // the number works even when the phone's MagicDNS is off
      return json(res, 200, { tailscale: TS.state, ip: TS.ip, name: TS.name, url: host ? `http://${host}:${PORT}/?pair=${PHONE_TOKEN}` : null });
    }
    if (req.method === 'GET' && p === '/api/skills') return json(res, 200, listSkills());
    if (req.method === 'GET' && p === '/api/settings') {
      return json(res, 200, { settings: settings(), schema: P.SCHEMA, goals: P.goals(), business: P.business(), profile: phone ? null : P.profile(), owners: P.owners(),
        keys: P.keysMeta(), stops: P.stopLog().slice(0, 50), version: P.version(ROOT), disk: P.disk(), awake: P.awake(), heldSkills: heldSkills(),
        archived: Object.values(chats).filter(c => c.archived && !c.seat).length, running: busyCount(), queued: Object.values(held).filter(h => h.length).length,
        mac: macStatus(), account: ACCOUNT, usage: USAGE, sections: sections(), models: MODELS, projects: PROJECTS.map(({ id, name }) => ({ id, name })), port: PORT });
    }
    if (req.method === 'GET' && p === '/api/sections') return json(res, 200, sections());
    if (req.method === 'GET' && p.startsWith('/api/chat/')) {
      const id = p.split('/')[3];
      if (!chats[id]) return json(res, 404, { error: 'no chat' });
      if (linked(chats[id]) && !runners[id]) itemsCache[id] = readTranscript(chats[id].sessionId);
      const lastA = [...items(id)].reverse().find(i => i.kind === 'assistant');
      const lw = runners[id] || !linked(chats[id]) ? (lastA ? { text: lastA.text, at: lastA.at } : null) : (chats[id].lastWord ? { text: chats[id].lastWord, at: chats[id].lastWordAt } : (lastA ? { text: lastA.text, at: lastA.at } : null));
      return json(res, 200, { lastWord: lw, chat: chats[id], items: items(id), live: runners[id]?.live || null, status: runners[id]?.status || 'idle' });
    }
    if (req.method === 'POST' && p.startsWith('/api/')) {
      if (req.headers['x-hq'] !== '1') { res.writeHead(403); return res.end(); }
      if (p.startsWith('/api/feedback/')) {
        if (phone) return json(res, 403, {});
        const b = JSON.parse((await readRaw(req, 1e5)).toString() || '{}');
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
      if (p === '/api/transcribe') {
        // quick=1: live words while he is still talking (no tidy)
        if (url.searchParams.get('quick')) { try { return json(res, 200, { text: await transcribe(await readRaw(req)) }); } catch (e) { return json(res, 200, { error: String(e.message || e) }); } }
        try { return json(res, 200, { text: await cleanup(await transcribe(await readRaw(req))) }); }
        catch (e) { return json(res, 200, { error: String(e.message || e) }); }
      }
      const body = await readBody(req);
      const chat = body.chatId ? chats[body.chatId] : null;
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
        try { return json(res, 200, { text: await transcribe(f, body.words) }); }
        catch (e) { return json(res, 200, { error: String(e.message || e) }); }
        finally { if (!body.live) fs.rmSync(f, { force: true }); }
      }
      if (p === '/api/inbox/add') { if (phone) return json(res, 403, {}); return json(res, 200, { item: addItem2(body) }); }
      if (p === '/api/inbox/answer') {
        const it = readItem(String(body.id).replace(/[^\w-]/g, '') + '.json'); if (!it) return json(res, 404, { error: 'not found' });
        if (body.choice === 'undo') { it.status = 'open'; delete it.answer; delete it.delivered; saveItem(it); return json(res, 200, { ok: true }); }
        it.answer = { choice: body.choice, label: body.label || '', note: String(body.note || '').slice(0, 2000), at: Date.now() };
        it.status = body.choice === 'sent' ? 'sent' : body.choice === 'handled' ? 'handled' : 'answered';
        if (it.source === 'loya') { if (body.choice !== 'undo') loyaAnswer(it); }
        else if (body.choice !== 'sent' || it.chatId) deliverAnswer(it);
        saveItem(it);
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
      if (p === '/api/settings') {
        const { prefs, changed } = P.save(body);
        if (Array.isArray(body.sections)) fs.writeFileSync(SECTIONS_FILE, JSON.stringify(body.sections, null, 2));
        if (changed.includes('keepChatsDays')) P.setClaudeSetting('cleanupPeriodDays', prefs.keepChatsDays);
        if (changed.includes('keepAwake')) P.keepAwake(prefs.keepAwake && busyCount() > 0);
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
          if (body.op === 'note') return json(res, 200, { tool: TL.setNote(k, body.note) });
        } catch (e) { return json(res, 200, { error: String(e.message) }); }
        return json(res, 400, { error: 'op?' });
      }
      if (p === '/api/keys') {
        if (phone) return json(res, 403, {});
        try {
          if (body.op === 'add') return json(res, 200, { keys: P.addKey(body) });
          if (body.op === 'remove') return json(res, 200, { keys: P.removeKey(body) });
          if (body.op === 'check') return json(res, 200, { keys: P.checkKeys() });
        } catch (e) { return json(res, 200, { error: String(e.message) }); }
        return json(res, 400, { error: 'op?' });
      }
      if (p === '/api/login-item') { if (phone) return json(res, 403, {}); try { return json(res, 200, { on: body.on === undefined ? P.loginItem() : P.loginItem(!!body.on) }); } catch (e) { return json(res, 200, { error: String(e.message) }); } }
      if (p === '/api/export') { if (phone) return json(res, 403, {}); const r = exportChats(); spawn('/usr/bin/open', [r.dir]); return json(res, 200, r); }
      if (p === '/api/testbuzz') return json(res, 200, { ok: P.banner('Test buzz', 'This is what a Mac banner from HQ looks like.', settings(), true) });
      if (p === '/api/rulescheck') return json(res, 200, { chat: startRulesCheck() });
      if (p === '/api/skill/decide') { try { decideSkill(String(body.name), !!body.yes); return json(res, 200, { ok: true }); } catch (e) { return json(res, 200, { error: String(e.message) }); } }
      if (p === '/api/reveal') { if (phone) return json(res, 403, {}); const where = { data: DATA, transcripts: `${HOME}/.claude/projects`, exports: `${HOME}/HQ-Exports`, pages: `${HOME}/HQ-Pages`, team: H.root(), logs: path.join(DATA, '..'), folder: chat ? projectOf(chat.project).dir : null }[body.what]; if (where) { fs.mkdirSync(where, { recursive: true }); spawn('/usr/bin/open', [where]); } return json(res, 200, { ok: !!where }); }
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
      if (p === '/api/new') {
        const id = crypto.randomUUID().slice(0, 8);
        const pickedModel = MODELS.some(m => m.id === body.model);
        const c = { id, title: 'New chat', project: projectOf(body.project).id, model: pickedModel ? body.model : settings().workerModel, modelSet: pickedModel, createdAt: Date.now(), updatedAt: Date.now() };
        chats[id] = c; saveIndex(); pushList();
        if (body.text) sendUser(c, body.text);
        return json(res, 200, { chat: c });
      }
      if (!chat) return json(res, 404, { error: 'no chat' });
      if (p === '/api/send') { if (!body.text?.trim()) return json(res, 400, { error: 'empty' }); sendUser(chat, body.text); return json(res, 200, { ok: true }); }
      if (p === '/api/answer') return json(res, 200, answer(chat, body.key, body));
      if (p === '/api/stop') { stop(chat); return json(res, 200, { ok: true }); }
      if (p === '/api/rename') { chat.title = String(body.title || '').slice(0, 80) || chat.title; chat.titled = true; chat.userTitled = true; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/opened') { chat.openedAt = Date.now(); saveIndex(); return json(res, 200, { ok: true }); }
      if (p === '/api/pin') { chat.pinned = !!body.pinned; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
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
      if (p === '/api/chatinfo') return json(res, 200, chatInfo(chat));
      if (p === '/api/chatinfo/open') { if (phone) return json(res, 403, {}); const f = chatInfo(chat).rules[+body.i]?.file; if (f) spawn('/usr/bin/open', ['-t', f]); return json(res, 200, { ok: !!f }); }
      if (p === '/api/archive') { chat.archived = true; chat.archivedAt = Date.now(); runners[chat.id]?.proc.kill(); saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/done') { chat.done = !!body.done; chat.doneAt = chat.done ? Date.now() : null; saveIndex(); pushList(); return json(res, 200, { ok: true }); }
      if (p === '/api/model') { const EFFS = ['low', 'medium', 'high', 'xhigh', 'max']; if (EFFS.includes(body.effort)) { chat.effort = body.effort; saveIndex(); const r = runners[chat.id]; if (r && r.status === 'idle') { r.stopping = true; r.proc.kill(); } pushList(); }
        if (MODELS.some(m => m.id === body.model)) { chat.model = body.model; chat.modelSet = true; saveIndex(); const r = runners[chat.id]; if (r && r.status === 'idle') { r.stopping = true; r.proc.kill(); } pushList(); } return json(res, 200, { ok: true }); }
      return json(res, 404, { error: 'unknown' });
    }
    if (req.method === 'GET') {
      let f = path.normalize(path.join(WEB, p === '/' ? 'index.html' : p));
      if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(WEB, 'index.html');
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      return fs.createReadStream(f).pipe(res);
    }
    res.writeHead(405); res.end();
  } catch (e) {
    log('http error', e); json(res, 500, { error: String(e.message || e) });
  }
};
const server = http.createServer((req, res) => handle(req, res, false));
server.listen(PORT, '127.0.0.1', () => log(`HQ on http://127.0.0.1:${PORT}`));
const shutdown = () => { P.keepAwake(false); whisper?.kill(); for (const r of Object.values(runners)) { r.stopping = true; r.proc.kill(); } process.exit(0); };
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
