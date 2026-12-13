// Money widget: hands the iPhone widget the spending numbers MONEY writes, and saves the limits the owner sets.
// HQ never works out a number itself: MONEY's spend.json is passed through as is, and after a limit changes
// MONEY's own script rebuilds spend.json (no network). Where MONEY lives: settings "moneyDir", else the usual folder.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

const DEFAULT_DIR = path.join(os.homedir(), 'LOYA OS', 'Ventures', 'MONEY');
let dirOf = () => DEFAULT_DIR, log = () => {};
export function init({ dir, logger } = {}) { if (dir) dirOf = dir; if (logger) log = logger; }
const files = () => { const d = dirOf() || DEFAULT_DIR; return { spend: path.join(d, 'data', 'spend.json'), limits: path.join(d, 'data', 'limits.json'), script: path.join(d, 'spend', 'spend.py') }; };

// what the widget reads: spend.json exactly as MONEY wrote it, plus the limits as saved
export function get() {
  const f = files(); let spend = null, limits = null;
  try { spend = JSON.parse(fs.readFileSync(f.spend, 'utf8')); } catch {}
  try { limits = JSON.parse(fs.readFileSync(f.limits, 'utf8')); } catch {}
  return { spend, limits, ready: !!spend };
}

const money = v => typeof v === 'number' && isFinite(v) && v >= 0 && v < 1e7 ? Math.round(v * 100) / 100 : null;
let running = null;
// the owner set new limits: save them, then let MONEY rebuild spend.json and answer with the new numbers
export async function setLimits(b = {}) {
  const day = money(Number(b.day)), week = money(Number(b.week)), month = money(Number(b.month));
  if (day === null || week === null || month === null) return { error: 'Each limit is a dollar amount.' };
  const f = files();
  fs.mkdirSync(path.dirname(f.limits), { recursive: true });
  const tmp = f.limits + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ day, week, month, at: new Date().toISOString(), by: 'phone' }, null, 1)); fs.renameSync(tmp, f.limits);
  const rebuilt = await rebuild();
  return { ...get(), rebuilt };
}
export function rebuild() {
  const f = files();
  if (!fs.existsSync(f.script)) return Promise.resolve(false);
  if (running) return running;
  running = new Promise(ok => execFile('/usr/bin/python3', [f.script], { cwd: path.dirname(f.script), timeout: 30000 }, (e, out, err) => {
    running = null; if (e) log('money rebuild failed', String(err || e.message).slice(0, 300)); ok(!e);
  }));
  return running;
}
