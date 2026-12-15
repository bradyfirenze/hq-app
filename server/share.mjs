// What used the plan since the week began: reads Claude Code's own records on this Mac (read only, nothing leaves it).
// Run as a child: node server/share.mjs <sinceMs> -> one JSON line {s:{sessionId:{model:weight}}}
// Weight = tokens counted roughly the way they are priced (reading back cached words is cheap, writing replies is dear).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
const ROOT = path.join(os.homedir(), '.claude', 'projects');
const SINCE = +process.argv[2] || Date.now() - 7 * 864e5;
const price = m => /haiku/.test(m) ? 1 : /sonnet/.test(m) ? 3 : /opus/.test(m) ? 5 : /fable/.test(m) ? 10 : 3;
const seen = new Set(), out = {};
const list = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const files = [];
function walk(dir, sid) {
  for (const e of list(dir)) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, sid || e.name);
    else if (e.name.endsWith('.jsonl')) { try { if (fs.statSync(f).mtimeMs >= SINCE) files.push([f, sid || e.name.slice(0, -6)]); } catch {} }
  }
}
for (const p of list(ROOT)) if (p.isDirectory()) walk(path.join(ROOT, p.name), '');
for (const [f, sid] of files) {
  const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line.includes('"usage"') || !line.includes('"type":"assistant"')) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const m = o.message, u = m?.usage; if (o.type !== 'assistant' || !u || !m.id || !(Date.parse(o.timestamp) >= SINCE) || seen.has(m.id)) continue;
      seen.add(m.id);
      const w = ((u.input_tokens || 0) + 1.25 * (u.cache_creation_input_tokens || 0) + 0.1 * (u.cache_read_input_tokens || 0) + 5 * (u.output_tokens || 0)) * price(m.model || '');
      if (!w) continue;
      const s = (out[sid] ||= {}); s[m.model || '?'] = (s[m.model || '?'] || 0) + w;
    }
  } catch {}
}
process.stdout.write(JSON.stringify({ s: out }));
