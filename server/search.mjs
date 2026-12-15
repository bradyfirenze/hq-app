// Search inside messages, like LOYA. Transcripts run to gigabytes (tool output, mostly), so HQ keeps a small
// words-only copy of each chat in data/search and reads just what was added since last time.
// The build runs as its own low-priority process (node search.mjs build) so HQ stays quick.
import fs from 'fs';
import os from 'os';
import path from 'path';
import readline from 'readline';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const SELF = fileURLToPath(import.meta.url);
const clean = t => String(t || '')
  .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ')
  .split(/\[HQ (?:message|note|job) from /)[0]
  .replace(/\s+/g, ' ').trim();

const transcripts = () => {
  const out = new Map(), dir = path.join(os.homedir(), '.claude/projects');
  try { for (const d of fs.readdirSync(dir)) { try { for (const f of fs.readdirSync(path.join(dir, d))) if (f.endsWith('.jsonl')) out.set(f.slice(0, -6), path.join(dir, d, f)); } catch {} } } catch {}
  return out;
};

function words(line) {
  if (line.includes('"tool_use_id"') || !(line.includes('"type":"text"') || line.includes('"content":"'))) return '';
  let j; try { j = JSON.parse(line); } catch { return ''; }
  if ((j.type !== 'user' && j.type !== 'assistant') || j.isMeta || j.isSidechain) return '';
  const c = j.message?.content;
  const t = clean(typeof c === 'string' ? c : (c || []).filter(x => x.type === 'text').map(x => x.text).join(' '));
  return t ? `${j.type === 'user' ? 'U' : 'A'}\t${t.slice(0, 8000)}\n` : '';
}

async function build(data) {
  const dir = path.join(data, 'search'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stateFile = path.join(dir, 'state.json'), lock = path.join(dir, 'building');
  try { if (Date.now() - fs.statSync(lock).mtimeMs < 10 * 60e3) return; } catch {}
  let state = {}; try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
  let chats = {}; try { chats = JSON.parse(fs.readFileSync(path.join(data, 'chats.json'), 'utf8')); } catch {}
  const files = transcripts();
  const list = Object.values(chats).filter(c => c.sessionId && files.has(c.sessionId)).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const c of list) {
    fs.writeFileSync(lock, '');
    const f = files.get(c.sessionId), size = fs.statSync(f).size; let from = state[c.sessionId] || 0;
    if (size === from) continue;
    const out = path.join(dir, c.sessionId + '.txt');
    if (size < from) { from = 0; fs.rmSync(out, { force: true }); }
    let text = '', done = from;
    const rl = readline.createInterface({ input: fs.createReadStream(f, { start: from, end: size - 1 }), crlfDelay: Infinity });
    for await (const line of rl) {
      const n = Buffer.byteLength(line) + 1; if (done + n > size) break; // a line still being written waits for next time
      done += n; text += words(line);
    }
    fs.appendFileSync(out, text, { mode: 0o600 });
    state[c.sessionId] = done;
    fs.writeFileSync(stateFile, JSON.stringify(state));
  }
  fs.rmSync(lock, { force: true });
}

let child = null, last = 0;
export function refresh(data) {
  if (child || Date.now() - last < 60e3) return;
  last = Date.now();
  child = spawn(process.execPath, [SELF, 'build', data], { stdio: 'ignore' });
  try { os.setPriority(child.pid, 10); } catch {}
  child.on('exit', () => { child = null; }); child.on('error', () => { child = null; });
}

const snip = (t, i, n) => (i > 40 ? '…' : '') + t.slice(Math.max(0, i - 40), i + n + 70).trim() + (t.length > i + n + 70 ? '…' : '');

// newest first: chats whose name or messages hold the words
export function find(data, chats, q, max = 20) {
  refresh(data);
  const want = q.toLowerCase().replace(/\s+/g, ' ').trim(), out = [];
  if (want.length < 3) return { hits: out, building: !!child };
  // a quick case-blind test first: only a chat that holds the words gets lowercased (that copy of every chat was most of a search's time)
  const re = new RegExp(want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  for (const c of Object.values(chats).sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (out.length >= max) break;
    let snippet = '', who = '', indexed = 0;
    try {
      if (c.sessionId) {
        const f = path.join(data, 'search', c.sessionId + '.txt'), st = fs.statSync(f, { throwIfNoEntry: false });
        const t = st ? fs.readFileSync(f, 'utf8') : ''; if (st) indexed = st.mtimeMs;
        const i = re.test(t) ? t.toLowerCase().lastIndexOf(want) : -1;
        if (i >= 0) { const a = t.lastIndexOf('\n', i) + 1, b = t.indexOf('\n', i), l = t.slice(a, b < 0 ? undefined : b); who = l[0]; snippet = snip(l.slice(2), i - a - 2, want.length); }
      }
    } catch {}
    // HQ's own copy of the chat is read only when it may hold words the search copy doesn't have yet (changed within 10 minutes of it)
    const own = path.join(data, 'chats', c.id + '.json'), ost = snippet ? null : fs.statSync(own, { throwIfNoEntry: false });
    if (ost && ost.mtimeMs > indexed - 10 * 60e3) {
      try {
        for (const it of JSON.parse(fs.readFileSync(own, 'utf8')).reverse()) {
          if (it.kind !== 'user' && it.kind !== 'assistant') continue;
          const t = clean(it.text), i = t.toLowerCase().indexOf(want);
          if (i >= 0) { who = it.kind === 'user' ? 'U' : 'A'; snippet = snip(t, i, want.length); break; }
        }
      } catch {}
    }
    const named = String(c.title || '').toLowerCase().includes(want);
    if (snippet || (named && c.archived)) out.push({ id: c.id, title: c.title, at: c.updatedAt, archived: !!c.archived, mine: who === 'U', snippet });
  }
  return { hits: out, building: !!child };
}

if (process.argv[1] === SELF && process.argv[2] === 'build') build(process.argv[3]).catch(e => { console.error(e); process.exit(1); });
