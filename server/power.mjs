// Battery saver: reads the Mac battery, keeps the saver mode, and says how hard HQ should hold back.
// Modes: off | plug (till the Mac is on power) | until (till a time). Saver only acts while on battery.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

let FILE = '';
let state = { mode: 'off', until: 0, askedAt: 0 };
let batt = { pct: null, onBattery: false, charging: false, minsLeft: null, at: 0, has: false };
const samples = []; // [time, pct] while on battery, for a drain rate when macOS gives no estimate

export function init(dataDir) {
  FILE = path.join(dataDir, 'power.json');
  try { state = { ...state, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch {}
}
const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(state)); } catch {} };

export function parse(out) {
  const m = out.match(/(\d+)%;\s*([^;]+);\s*(\d+:\d+|\(no estimate\))?/);
  if (!m) return { has: false, pct: null, onBattery: false, charging: false, minsLeft: null };
  const onBattery = /Battery Power/.test(out), st = m[2].trim();
  const t = m[3] && m[3] !== '(no estimate)' ? m[3].split(':').map(Number) : null;
  const minsLeft = t && onBattery && (t[0] || t[1]) ? t[0] * 60 + t[1] : null;
  return { has: true, pct: +m[1], onBattery, charging: /charging|charged|finishing/.test(st) && !/discharging/.test(st), minsLeft };
}

export function read() {
  return new Promise(res => execFile(process.env.HQ_PMSET || '/usr/bin/pmset', ['-g', 'batt'], { timeout: 5000 }, (e, out) => {
    const b = parse(String(out || ''));
    batt = { ...b, at: Date.now() };
    if (b.onBattery && b.pct != null) { samples.push([Date.now(), b.pct]); while (samples.length && Date.now() - samples[0][0] > 45 * 6e4) samples.shift(); }
    else samples.length = 0;
    res(batt);
  }));
}

// % lost per minute on battery
function rate() {
  if (batt.minsLeft && batt.pct) return batt.pct / batt.minsLeft;
  if (samples.length > 1) { const [t0, p0] = samples[0], [t1, p1] = samples.at(-1); const r = (p0 - p1) / ((t1 - t0) / 6e4); if (r > 0) return r; }
  return null;
}
const landsAt = (t, r) => r == null ? null : Math.max(0, Math.round(batt.pct - r * (t - Date.now()) / 6e4));

// Expire a finished mode. Returns true if it changed.
export function tick() {
  let changed = false;
  if (state.mode === 'until' && Date.now() > state.until) { state.mode = 'off'; changed = true; }
  if (state.mode === 'plug' && batt.has && !batt.onBattery) { state.mode = 'off'; changed = true; }
  if (changed) save();
  return changed;
}

export function set(mode, until) {
  if (mode === 'until') { const u = +until; if (!(u > Date.now())) throw new Error('pick a time later today'); state.mode = 'until'; state.until = u; }
  else if (mode === 'plug') { state.mode = 'plug'; state.until = 0; }
  else { state.mode = 'off'; state.until = 0; }
  save();
}
export function asked() { state.askedAt = Date.now(); save(); }
export const askedRecently = () => Date.now() - (state.askedAt || 0) < 3 * 36e5;

// none | light | strict. Saver holds back only while on battery.
export function level() {
  if (state.mode === 'off' || !batt.onBattery) return 'none';
  if (state.mode === 'until') { const l = landsAt(state.until, rate()); if (l == null || l < 15) return 'strict'; return 'light'; }
  return batt.pct != null && batt.pct <= 20 ? 'strict' : 'light';
}
// How many chats may work at once under the saver
export const cap = max => ({ none: max, light: Math.min(max, 2), strict: 1 }[level()]);
export const on = () => level() !== 'none';
// heavy jobs start once the Mac is on power AND has at least this much in it, so it doesn't just die again (the owner 12-16)
const ENOUGH = 5;
export const low = () => batt.has && batt.pct != null && batt.pct < ENOUGH;
export const heavyOk = () => !!batt.at && (!batt.has || (!batt.onBattery && !low()));
export const onBattery = () => batt.onBattery;

export function status(extra = {}) {
  const r = rate(), now = new Date(), opts = [];
  if (batt.onBattery) {
    const h = new Date(now); h.setMinutes(0, 0, 0);
    for (let i = 1; opts.length < 3 && i < 30; i++) { const t = new Date(h.getTime() + i * 36e5); if (t - now < 45 * 6e4) continue; if (t.getHours() < 7 && i > 6) break; opts.push({ at: t.getTime(), lands: landsAt(t.getTime(), r) }); }
  }
  return {
    has: batt.has, pct: batt.pct, onBattery: batt.onBattery, charging: batt.charging,
    lastsTo: batt.onBattery && r ? Date.now() + (batt.pct / r) * 6e4 : null,
    low: low(), heavyOk: heavyOk(), mode: state.mode, until: state.until || null, level: level(), options: opts, ...extra,
  };
}

export function promptLine(owner) {
  if (!on()) return '';
  return `Battery saver is on: ${owner}'s Mac is on battery. Keep working on normal chat work, but do not start heavy local jobs (video renders, Blender, big builds or installs, model downloads, long scripts). Tell ${owner} they wait till the Mac is on power, set \`hq wake power "what to run"\` and finish your turn: HQ wakes you the minute it is plugged in with at least ${ENOUGH}%. Never re-check the battery on a clock.`;
}
