// Where the owner's working folders live. On the first Mac they moved out of ~/LOYA OS on Dec 14 (bin/hq-move.py,
// which writes the new place into data/move-done.json). Imported first by server.mjs: if a move is waiting
// (data/move-pending.json) it runs here, before anything loads chats or sections, so no chat is mid-write.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..'), DATA = path.join(ROOT, 'data'), HOME = os.homedir();
const MOVER = path.join(ROOT, 'bin/hq-move.py');
if (fs.existsSync(MOVER) && fs.existsSync(path.join(DATA, 'move-pending.json')) && !fs.existsSync(path.join(DATA, 'move-done.json'))) {
  const t = Date.now();
  try { execFileSync('/usr/bin/python3', [MOVER, '--switch'], { stdio: 'pipe', timeout: 20 * 60000 }); console.log(new Date().toISOString(), 'folder move done in', Date.now() - t, 'ms'); }
  catch (e) { console.log(new Date().toISOString(), 'folder move FAILED, staying on the old folder:', String(e.stderr || e.message).slice(0, 400)); try { fs.renameSync(path.join(DATA, 'move-pending.json'), path.join(DATA, 'move-failed.json')); } catch {} }
}
let done = null; try { done = JSON.parse(fs.readFileSync(path.join(DATA, 'move-done.json'), 'utf8')); } catch {}
export const MOVED = !!done;
export const OSDIR = done && done.to ? done.to : path.join(HOME, 'LOYA OS');
export const OSDIR_SHORT = OSDIR.replace(HOME, '~');
