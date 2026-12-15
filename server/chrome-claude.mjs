// Chrome in chats. Some Claude versions (2.1.341) lose the Chrome tools whenever a chat is reopened, and HQ reopens every chat.
// So when chats can use the browser, they run on the newest signed-in version that passes a tiny real test: start a throwaway
// chat, reopen it, look for the Chrome tools. Every version is tested once; a newer one that passes takes over by itself.
// Undo: "chromeSafeVersion": false in data/settings.json (chats then run on HQ's normal pick; no restart needed).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';

const VERSIONS = path.join(os.homedir(), '.local/share/claude/versions');
let FILE, DIR, env = () => process.env, normal = () => [], log = () => {}, results = {}, busy = false, warned = '';
const onlyVer = f => (f.match(/(\d+\.\d+\.\d+)/) || [])[1] || '';
const byVersion = (a, b) => { const x = onlyVer(a).split('.').map(Number), y = onlyVer(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); return 0; };

export function init(data, o) {
  FILE = path.join(data, 'chrome-claude.json'); DIR = path.join(data, 'chrome-check');
  env = o.env; normal = o.candidates; log = o.log;
  fs.mkdirSync(DIR, { recursive: true });
  try { results = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  setTimeout(check, 60_000).unref(); setInterval(check, 6 * 3600_000).unref();
}

// every Claude on this Mac by its real, versioned path (a link like ~/.local/bin/claude can move to another version), newest first
function all() {
  const l = [...normal()];
  try { for (const v of fs.readdirSync(VERSIONS)) l.push(path.join(VERSIONS, v)); } catch {}
  const out = new Set();
  for (const f of l) try { const r = fs.realpathSync(f); if (onlyVer(r)) out.add(r); } catch {}
  return [...out].sort(byVersion);
}

// which Claude a chat starts on; `usual` is HQ's normal pick
export function pick(usual, prefs) {
  if (!prefs.toolBrowser || !prefs.chromeSafeVersion) return usual;
  const f = all().find(x => results[x]?.ok);
  if (!f && warned !== usual) { warned = usual; log('chrome: no Claude version here keeps Chrome when a chat reopens; using', usual); }
  return f || usual;
}
export const runEnv = (bin, usual) => bin === usual ? {} : { DISABLE_AUTOUPDATER: '1' };

// one tiny reply; the number of Chrome tools it had, or null if it did not work at all
const tools = (bin, args) => new Promise(done => {
  if (process.env.HQ_TEST_COPY === '1') return done(null);  // test copies run in a pretend home: touching Chrome there makes macOS ask about a keychain
  const p = spawn(bin, ['-p', ...args, '--chrome', '--model', 'claude-haiku-5-5', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--output-format', 'stream-json', '--verbose'], { cwd: DIR, env: { ...env(), DISABLE_AUTOUPDATER: '1' }, stdio: ['pipe', 'pipe', 'ignore'], timeout: 90_000 });
  let buf = '', n = null, ok = false;
  p.stdout.on('data', d => { buf += d; });
  p.on('error', () => done(null));
  p.on('close', () => {
    for (const l of buf.split('\n')) { let m; try { m = JSON.parse(l); } catch { continue; } if (m.type === 'system' && m.subtype === 'init') n = (m.tools || []).filter(t => t.startsWith('mcp__claude-in-chrome__')).length; if (m.type === 'result') ok = !m.is_error; }
    done(ok ? n : null);
  });
  p.stdin.on('error', () => {}); p.stdin.end('Reply with the word ok.');
});
const signedIn = bin => new Promise(done => execFile(bin, ['auth', 'status'], { env: env(), timeout: 15000 }, (e, out) => { try { done(!!JSON.parse(out).loggedIn); } catch { done(false); } }));

// test versions newest first, stopping at the first that passes; only a clear answer is remembered, anything else is tried again later
export async function check() {
  if (busy) return; busy = true;
  try {
    for (const bin of all()) {
      if (results[bin]?.ok) break;
      if (results[bin] || !(await signedIn(bin))) continue;
      const id = crypto.randomUUID(), first = await tools(bin, ['--session-id', id]);
      if (!first) continue;                     // Chrome is not connected at all, or no reply: says nothing about this version
      const again = await tools(bin, ['--resume', id]);
      if (again === null) continue;
      results[bin] = { ok: again > 0, at: new Date().toISOString() };
      fs.writeFileSync(FILE, JSON.stringify(results, null, 1));
      log('chrome check:', bin, again > 0 ? 'keeps Chrome' : 'loses Chrome', 'when a chat reopens');
      if (again > 0) break;
    }
  } catch (e) { log('chrome check failed', e.message); } finally { busy = false; }
}
