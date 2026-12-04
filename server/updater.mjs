// Updates for shared copies: checks the owner's public GitHub releases, downloads the newest code,
// checks its fingerprint, and swaps it in when the person clicks "Restart to update".
// Only code changes. data/ (chats, settings, keys) and runtime/ (node) are never touched.
// Off on the owner's own Mac (the one with the git history) and on any copy without update.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

let ROOT, DIR, CFG = null, log = () => {};
const S = { current: '', latest: '', notes: '', ready: false, checking: false, error: '', checkedAt: 0, url: '' };

export function init(root, logger) {
  ROOT = root; log = logger || log; DIR = path.join(root, 'data', 'update');
  try { CFG = JSON.parse(fs.readFileSync(path.join(root, 'update.json'), 'utf8')); } catch { CFG = null; }
  try { S.current = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim(); } catch { S.current = ''; }
  if (!on()) return;
  fs.mkdirSync(DIR, { recursive: true });
  try { const st = JSON.parse(fs.readFileSync(path.join(DIR, 'ready.json'), 'utf8')); if (newer(st.version, S.current) && fs.existsSync(path.join(DIR, 'staged', 'server', 'server.mjs'))) Object.assign(S, { latest: st.version, notes: st.notes || '', ready: true }); } catch {}
  setTimeout(check, 20_000); setInterval(check, 6 * 3600_000);
}
export const on = () => !!(CFG?.repo && /^[\w.-]+\/[\w.-]+$/.test(CFG.repo) && S.current && !fs.existsSync(path.join(ROOT, '.git')));
export const state = () => ({ enabled: on(), ...S });

const parts = v => String(v || '').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
function newer(a, b) { const x = parts(a), y = parts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }

async function get(url, binary) {
  const r = await fetch(url, { headers: { 'user-agent': 'HQ-updater', accept: binary ? 'application/octet-stream' : 'application/vnd.github+json' }, redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  return binary ? Buffer.from(await r.arrayBuffer()) : r.json();
}

export async function check() {
  if (!on() || S.checking) return state();
  S.checking = true; S.error = '';
  try {
    const rel = await get(`https://api.github.com/repos/${CFG.repo}/releases/latest`);
    S.checkedAt = Date.now(); S.url = rel.html_url || '';
    const v = rel.tag_name;
    if (!newer(v, S.current)) { S.latest = v; return state(); }
    if (S.ready && S.latest === v) return state();
    const zip = rel.assets?.find(a => a.name === 'hq-update.zip'), sum = rel.assets?.find(a => a.name === 'hq-update.sha256');
    if (!zip || !sum) throw new Error('release has no update files');
    const want = String(await get(sum.browser_download_url, true)).trim().split(/\s/)[0];
    const buf = await get(zip.browser_download_url, true);
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== want) throw new Error('download did not match its fingerprint; skipped');
    const zf = path.join(DIR, 'hq-update.zip'), tmp = path.join(DIR, 'unpack'), staged = path.join(DIR, 'staged');
    fs.writeFileSync(zf, buf);
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp);
    execFileSync('/usr/bin/ditto', ['-x', '-k', zf, tmp]);
    const top = fs.existsSync(path.join(tmp, 'HQ-App')) ? path.join(tmp, 'HQ-App') : tmp;
    for (const f of ['server/server.mjs', 'web/app.js', 'web/index.html']) if (!fs.existsSync(path.join(top, f))) throw new Error('update is missing ' + f);
    if (fs.existsSync(path.join(top, 'data'))) throw new Error('update carried a data folder; skipped');
    execFileSync(process.execPath, ['--check', path.join(top, 'server', 'server.mjs')]);
    fs.rmSync(staged, { recursive: true, force: true }); fs.renameSync(top, staged); fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(zf, { force: true });
    Object.assign(S, { latest: v, notes: String(rel.body || '').slice(0, 2000), ready: true });
    fs.writeFileSync(path.join(DIR, 'ready.json'), JSON.stringify({ version: v, notes: S.notes }));
    log(`update ${v} downloaded and ready`);
  } catch (e) { S.error = e.message; log('update check: ' + e.message); }
  finally { S.checking = false; }
  return state();
}

// swap the code in (keeping data/ and runtime/), keep the old code for one rollback, then exit so launchd restarts HQ
export function apply() {
  if (!on() || !S.ready) throw new Error('no update ready');
  const staged = path.join(DIR, 'staged'), prev = path.join(DIR, 'previous');
  fs.rmSync(prev, { recursive: true, force: true }); fs.mkdirSync(prev);
  const keep = ['data', 'runtime'];
  execFileSync('/usr/bin/rsync', ['-a', ...keep.flatMap(k => ['--exclude', `/${k}/`]), ROOT + '/', prev + '/']);
  execFileSync('/usr/bin/rsync', ['-a', '--delete', ...keep.flatMap(k => ['--exclude', `/${k}/`]), staged + '/', ROOT + '/']);
  fs.rmSync(staged, { recursive: true, force: true }); fs.rmSync(path.join(DIR, 'ready.json'), { force: true });
  log(`updated ${S.current} -> ${S.latest}; restarting`);
  setTimeout(() => process.exit(0), 300);
  return { ok: true, version: S.latest };
}
