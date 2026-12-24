// Files on disk, the careful way (nightly 12-21). A save writes a new file next to the old one and swaps it in, so a crash, a full
// disk or a dead battery halfway never leaves half a file. The few files HQ can't do without also keep a last good copy (<name>.last):
// if one turns up broken, HQ carries on from that instead of starting empty, and puts the broken one aside (<name>.broken).
import fs from 'node:fs';
import path from 'node:path';

const KEEP_MS = 10 * 60e3;
const good = new Map();   // file -> its last good text
const kept = new Map();   // file -> { at, text } of the .last copy
const told = new Map();   // file -> the broken version already reported
const early = []; let log = (...a) => early.push(a); // files are read before HQ's log is up
export const init = l => { log = l; for (const a of early.splice(0)) log(...a); };

export function save(f, text) {
  try { f = fs.realpathSync(f); } catch {}
  let mode; try { mode = fs.statSync(f).mode & 0o777; } catch {}
  const t = f + '.tmp'; fs.writeFileSync(t, text, mode === undefined ? undefined : { mode });
  fs.renameSync(t, f);
}
function keep(f, text) {
  good.set(f, text); const k = kept.get(f);
  if (k && (k.text === text || Date.now() - k.at < KEEP_MS)) return;
  kept.set(f, { at: Date.now(), text }); try { save(f + '.last', text); } catch (e) { log('last good copy', e.message); }
}
export function saveKept(f, text) { save(f, text); keep(f, text); }
const parse = t => { const v = JSON.parse(t); if (!v || typeof v !== 'object') throw new Error('empty'); return v; };
// none: what to give back when there is no such file yet
export function readKept(f, none) {
  let t; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return none; t = null; }
  if (t !== null) try { const v = parse(t); keep(f, t); return v; } catch {}
  let v = none, from = 'nothing'; // broken: never written over here, someone may be halfway through saving it
  for (const [w, get] of [['memory', () => good.get(f)], ['the last good copy', () => fs.readFileSync(f + '.last', 'utf8')]]) { try { v = parse(get()); from = w; break; } catch {} }
  if (told.get(f) !== t) { told.set(f, t); log('broken file', f, 'using', from); if (t) try { fs.writeFileSync(f + '.broken', t, { mode: 0o600 }); } catch {} }
  return v;
}

// send a file: one that can't be read ends that request only (without this it stopped HQ), and a closed screen lets go of the file
export function pipe(res, f, through) {
  const rs = fs.createReadStream(f);
  rs.on('error', () => res.destroy()); res.on('close', () => rs.destroy());
  return (through ? rs.pipe(through) : rs).pipe(res);
}

// A daily safety copy of HQ's own data (the owner 12-21, "HQ nightly: 5 improved"): data/safety/<day>, the newest 7 kept. Covers what a
// good save can't: something deleted or changed by mistake. Copies share their space on disk with the originals until those change.
// To put something back: copy it from data/safety/<day> to data while HQ is off. Phone alert keys are left out.
const DAY = /^\d{4}-\d\d-\d\d$/, FOLDERS = ['chats', 'inbox', 'team', 'custom', 'kits'];
let copying = false;
export async function dailyCopy(data, day = new Date().toLocaleDateString('en-CA'), keepDays = 7) {
  const root = path.join(data, 'safety'), to = path.join(root, day), tmp = to + '.tmp', P = fs.promises;
  if (copying || fs.existsSync(to)) return false;
  copying = true;
  try {
    await P.rm(tmp, { recursive: true, force: true }); await P.mkdir(tmp, { recursive: true, mode: 0o700 });
    const names = (await P.readdir(data, { withFileTypes: true })).filter(d => d.isDirectory() ? FOLDERS.includes(d.name) : d.name === 'profile.md' || /^[\w-]+\.jsonl?$/.test(d.name) && d.name !== 'apns.json').map(d => d.name);
    for (const n of names) await cp(path.join(data, n), path.join(tmp, n));
    await P.rename(tmp, to); // only a finished copy gets the day's name
    const days = (await P.readdir(root)).filter(n => DAY.test(n)).sort();
    for (const old of days.slice(0, -keepDays)) await P.rm(path.join(root, old), { recursive: true, force: true });
    return `${day}, ${names.length} items, ${Math.min(days.length, keepDays)} days kept`;
  } catch (e) { log('safety copy failed', e.message); return false; }
  finally { copying = false; }
}
// HQ keeps working while this runs, so a file that goes away in the middle is skipped, not an error
async function cp(a, b) {
  const P = fs.promises;
  try {
    if ((await P.stat(a)).isDirectory()) { await P.mkdir(b, { recursive: true }); for (const n of await P.readdir(a)) if (!n.endsWith('.tmp')) await cp(path.join(a, n), path.join(b, n)); }
    else await P.copyFile(a, b, fs.constants.COPYFILE_FICLONE);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
