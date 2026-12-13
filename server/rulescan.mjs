// Rules check-up, step 1: what the owner really typed in the last 30 days. Reads Claude Code's own transcripts on this Mac
// (read only) and prints JSON. Run as a low priority child: node server/rulescan.mjs <days> <owner name>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
const SINCE = Date.now() - (Number(process.argv[2]) || 30) * 864e5, OWNER = (process.argv[3] || 'the owner').replace(/[^\p{L}\p{N} '-]/gu, '');
const ROOT = path.join(os.homedir(), '.claude', 'projects');
// messages other chats, timers and HQ itself put in: never counted as the owner's words
const NOT = new RegExp(`^(\\[|<|#|📬|🔁|From .{0,120}not ${OWNER}|You are |${OWNER} answered|${OWNER}, via|${OWNER} \\(|(?:DECISION|APPROVAL) from|From the CEO|\\(\\d+ notes?|TEST:|This session|Read BRIEF|Base directory|Caveat:|Stop hook|Another Claude|From ${OWNER}'s? (CEO|chat)|Rules check-up)`, 'iu');
const msgs = [], seen = new Set(); let files = 0;
// fingerprints of what the owner typed in HQ, and the prompts Claude Code itself logged as typed
const key = t => crypto.createHash('sha256').update(String(t || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 160)).digest('hex');
const typed = new Set();
try { for (const l of fs.readFileSync(process.argv[4] || '/nonexistent', 'utf8').split('\n')) { try { typed.add(JSON.parse(l).h); } catch {} } } catch {}
try { for (const l of fs.readFileSync(path.join(os.homedir(), '.claude', 'history.jsonl'), 'utf8').split('\n')) { try { typed.add(key(JSON.parse(l).display)); } catch {} } } catch {}
function line(sid, buf, dir) {
  if (buf.length > 60000 || !buf.includes('"type":"user"') || buf.includes('tool_use_id')) return;
  let o; try { o = JSON.parse(buf.toString()); } catch { return; }
  if (o.type !== 'user' || o.isSidechain || o.isMeta || (o.promptSource && o.promptSource === 'system')) return;
  const at = Date.parse(o.timestamp); if (!(at >= SINCE)) return;
  if (o.origin?.kind && o.origin.kind !== 'human') return;
  let t = o.message?.content; if (Array.isArray(t)) t = t.filter(b => b.type === 'text').map(b => b.text).join(' ');
  t = String(t || '').replace(/<(system-reminder|pasted_content)[^>]*>[\s\S]*?<\/\1[^>]*>/g, ' ').split(/\n\s*Attached from my phone:/)[0].replace(/\s+/g, ' ').trim();
  if (t.length < 14 || t.length > 2500 || NOT.test(t)) return;
  if (o.entrypoint === 'sdk-cli' && !o.origin && o.parentUuid == null && t.length > 500) return; // a brief another chat wrote
  const k = crypto.createHash('sha1').update(t.toLowerCase()).digest('hex'); if (seen.has(k)) return; seen.add(k);
  msgs.push({ at, sid, dir, cwd: o.cwd || '', typed: typed.has(key(t)), text: t.slice(0, 900) });
}
function scan(f, sid, dir) {
  let st; try { st = fs.statSync(f); } catch { return; } if (st.mtimeMs < SINCE) return; files++;
  const fd = fs.openSync(f, 'r'), chunk = Buffer.allocUnsafe(4 << 20); let rest = [], size = 0, pos = 0, n;
  while ((n = fs.readSync(fd, chunk, 0, chunk.length, pos)) > 0) {
    pos += n; let s = 0, i;
    while ((i = chunk.indexOf(10, s)) >= 0 && i < n) {
      if (rest.length) { if (size < 70000) line(sid, Buffer.concat([...rest, chunk.subarray(s, i)]), dir); rest = []; size = 0; } else if (i - s < 70000) line(sid, chunk.subarray(s, i), dir);
      s = i + 1;
    }
    if (s < n) { size += n - s; if (size < 70000) rest.push(Buffer.from(chunk.subarray(s, n))); else rest = [Buffer.alloc(1)]; }
  }
  fs.closeSync(fd);
}
for (const d of fs.existsSync(ROOT) ? fs.readdirSync(ROOT, { withFileTypes: true }) : []) {
  if (!d.isDirectory()) continue;
  for (const f of fs.readdirSync(path.join(ROOT, d.name))) if (f.endsWith('.jsonl')) scan(path.join(ROOT, d.name, f), f.slice(0, 36), d.name);
}
msgs.sort((a, b) => b.at - a.at);
process.stdout.write(JSON.stringify({ files, chats: new Set(msgs.map(m => m.sid)).size, total: msgs.length, msgs }));
