// Money widget: hands the iPhone widget the spending numbers MONEY writes, and saves the limits the owner sets.
// HQ never works out a number itself: MONEY's spend.json is passed through as is, and after a limit changes
// MONEY's own script rebuilds spend.json (no network). Where MONEY lives: settings "moneyDir", else the usual folder.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

import { OSDIR } from './osdir.mjs';
const DEFAULT_DIR = path.join(OSDIR, 'Ventures', 'MONEY');
let dirOf = () => DEFAULT_DIR, log = () => {};
export function init({ dir, logger } = {}) { if (dir) dirOf = dir; if (logger) log = logger; }
const files = () => { const d = dirOf() || DEFAULT_DIR; return { spend: path.join(d, 'data', 'spend.json'), limits: path.join(d, 'data', 'limits.json'), manual: path.join(d, 'data', 'spend-manual.json'), script: path.join(d, 'spend', 'spend.py') }; };

// what the widget reads: spend.json exactly as MONEY wrote it, plus the limits as saved
export function get() {
  const f = files(); let spend = null, limits = null;
  try { spend = JSON.parse(fs.readFileSync(f.spend, 'utf8')); } catch {}
  try { limits = JSON.parse(fs.readFileSync(f.limits, 'utf8')); } catch {}
  return { spend, limits, logged: phoneLogs(), ready: !!spend };
}

const money = v => typeof v === 'number' && isFinite(v) && v >= 0 && v < 1e7 ? Math.round(v * 100) / 100 : null;
let running = null;
// the owner set new limits: save them, then let MONEY rebuild spend.json and answer with the new numbers
export async function setLimits(b = {}) {
  const day = money(Number(b.day)), week = money(Number(b.week)), month = money(Number(b.month));
  if (day === null || week === null || month === null) return { error: 'Each limit is a dollar amount.' };
  // a share of what's left after rent and bills (0.5 = 50%); MONEY's spend.py then works day, week and month out from it. Empty clears it.
  const pct = b.pct === null || b.pct === undefined || b.pct === '' ? null : Number(b.pct);
  if (pct !== null && !(isFinite(pct) && pct > 0 && pct <= 1)) return { error: 'The percent is a number from 1 to 100.' };
  const f = files();
  fs.mkdirSync(path.dirname(f.limits), { recursive: true });
  const tmp = f.limits + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ day, week, month, ...(pct !== null && { pct: Math.round(pct * 1000) / 1000 }), at: new Date().toISOString(), by: 'phone' }, null, 1)); fs.renameSync(tmp, f.limits);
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

// the owner logged a payment on the phone (a Venmo that hasn't reached the bank feed yet): MONEY's spend-manual.json
// takes it as free spend until the bank or Venmo shows about the same amount, then the real line takes over
const readManual = () => { try { const m = JSON.parse(fs.readFileSync(files().manual, 'utf8')); return Array.isArray(m) ? m : []; } catch { return []; } };
const writeManual = m => { const f = files().manual, tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(m)); fs.renameSync(tmp, f); };
const ptDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(d);
function phoneLogs() {
  const since = ptDate(new Date(Date.now() - 14 * 864e5));
  return readManual().filter(m => m.by === 'phone' && m.date >= since).map(m => ({ id: m.id, date: m.date, what: m.what, amount: m.amount }));
}
export async function logSpend(b = {}) {
  const amount = money(Number(b.amount));
  if (!amount) return { error: 'Put in the dollar amount.' };
  const what = String(b.what || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Logged on phone';
  const m = readManual();
  m.push({ date: ptDate(), what, amount, group: 'free', said: 'the owner on phone', by: 'phone', id: 'p' + Date.now().toString(36) });
  writeManual(m);
  const rebuilt = await rebuild();
  return { ...get(), rebuilt };
}
export async function unlogSpend(b = {}) {
  const m = readManual(), keep = m.filter(x => !(x.by === 'phone' && x.id && x.id === b.id));
  if (keep.length === m.length) return { error: 'Already gone.' };
  writeManual(keep);
  const rebuilt = await rebuild();
  return { ...get(), rebuilt };
}
