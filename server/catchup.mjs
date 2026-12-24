// Catch-up after a dropped connection or a sleeping Mac (the owner 12-15: the Raceway chat stopped on a Wi-Fi blip at 7:49am and sat until he asked at 12:32).
// A board (data/inflight.json, never shown) holds every chat turn from the moment it starts until it ends well. A turn that ends on an
// offline or API error, or whose Claude is gone mid-turn, stays on the board as cut. A watch checks the connection every 15s; the moment
// it is back (or the Mac wakes), every cut turn is told to carry on, once per drop, at most 3 times in a row.
// data/net.json says online or not and when HQ was down, offline or asleep, so routines (team.mjs) and the Mac clock (clock/clock.py)
// can run a time that passed in a gap, once.
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';

const TRIES = 3, WAITS = [0, 2 * 6e4, 5 * 6e4], GAP_KEEP = 48 * 3600e3, TICK = 15000;
let BOARD, NET, X, board = {}, net = { online: true, since: Date.now(), at: 0, gaps: [] }, lastTick = Date.now(), checking = false;
const save = () => { try { fs.writeFileSync(BOARD, JSON.stringify(board, null, 1)); } catch (e) { X.log('catchup save', e.message); } };
const saveNet = () => { net.at = Date.now(); net.gaps = net.gaps.filter(g => g.to > Date.now() - GAP_KEEP).slice(-200); try { fs.writeFileSync(NET, JSON.stringify(net)); } catch {} };
const gap = (from, to, why) => { if (to - from > 30000) { net.gaps.push({ from, to, why }); X.log('catchup gap', why, new Date(from).toLocaleTimeString('en-US'), '->', new Date(to).toLocaleTimeString('en-US')); } };

// an error that means "couldn't reach Claude", not "Claude said no": worth trying again once the line is back
export const netError = t => /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ENETDOWN|reach the API|Connection error|fetch failed|socket hang up|network|internet|\bDNS\b|overloaded|API Error: 5\d\d|Internal server error|timed? ?out/i.test(String(t || ''))
  && !/usage limit|rate limit|limit reached|out of usage|authenticat|log ?in|invalid api key|permission/i.test(String(t || ''));

export function init(data, lend) {
  BOARD = path.join(data, 'inflight.json'); NET = path.join(data, 'net.json'); X = lend;
  try { board = JSON.parse(fs.readFileSync(BOARD, 'utf8')); } catch {}
  try { const o = JSON.parse(fs.readFileSync(NET, 'utf8')); net.gaps = o.gaps || []; if (o.at) gap(o.at, Date.now(), 'HQ was off'); } catch {}
  saveNet();
  setInterval(tick, TICK).unref?.(); setTimeout(tick, 4000);
}

// a turn starts: on the board until it ends well
export function start(id) { const b = board[id]; board[id] = { at: Date.now(), ...(b?.resuming ? { tries: b.tries || 0, first: b.first, resumedAt: b.resumedAt } : {}) }; save(); }  // a new message starts the count again; HQ's own carry-on keeps it
// a turn ended: off the board, or marked cut when it was the connection
export function end(id, cutWhy) {
  const b = board[id]; if (!b) return;
  if (!cutWhy) { delete board[id]; return save(); }
  board[id] = { ...b, cut: cutWhy, cutAt: Date.now(), first: b.first || Date.now() }; save();
  X.log('catchup cut', id, oneLine(cutWhy));
  setTimeout(tick, 1000);
}
// stopped on purpose (stop button, archive): not ours to restart
export function drop(id) { if (board[id]) { delete board[id]; save(); } }
export const online = () => net.online;
// a fresh look, not the last tick's: right after the Mac wakes, net.online still says the old 'online' for up to 15s while the
// Wi-Fi is down. A Claude started then gets none of the claude.ai connectors (Gmail, Calendar) for its whole run (GENERAL 12-21).
export const reachNow = () => reach();
// on the board: started and not finished well (auto-archive leaves it alone)
export const pending = id => !!board[id];
// was HQ off, the Mac asleep or offline at this time? (a routine time in a gap runs late, once)
export const wasDown = t => net.gaps.some(g => t >= g.from - 6e4 && t <= g.to) || (!net.online && t >= net.since);
// when the last sleep, offline or HQ-off gap ended (now, while still offline): the watch gives catch-up time before calling a run missed (CTO 12-23)
export const backAt = () => !net.online || Date.now() - lastTick > 3 * TICK + 30000 ? Date.now() : Math.max(0, ...net.gaps.map(g => g.to));  // offline, or just woke before the tick saw it: back is now
export const state = () => ({ online: net.online, since: net.since, board, gaps: net.gaps.slice(-10) });

const oneLine = t => String(t || '').replace(/\s+/g, ' ').slice(0, 140);
const reach = () => new Promise(done => {
  if (process.env.HQ_TEST_COPY === '1' && process.env.HQ_NET_TEST_FILE) return done(!fs.existsSync(process.env.HQ_NET_TEST_FILE));  // test copies pull the plug with a file
  const r = new dns.promises.Resolver({ timeout: 4000, tries: 1 }), t = setTimeout(() => done(false), 6000);
  r.resolve4('api.anthropic.com').then(a => { clearTimeout(t); done(a.length > 0); }, e => { clearTimeout(t); done(e.code === 'ENODATA'); });
});

async function tick() {
  if (checking) return; checking = true;
  try {
    const now = Date.now(), prev = lastTick, slept = now - prev > 3 * TICK + 30000; lastTick = now;
    if (slept) gap(prev, now, 'Mac asleep');
    const up = await reach(), was = net.online;
    if (up !== was) {
      if (!up) X.log('catchup: offline'); else { gap(net.since, Date.now(), 'offline'); X.log('catchup: back online after', Math.round((Date.now() - net.since) / 1000) + 's'); }
      net.online = up; net.since = Date.now();
    }
    saveNet();
    if (up) sweep(slept || (up && !was));
  } catch (e) { X.log('catchup tick', e.message); } finally { checking = false; }
}

// the connection is there: tell every cut turn to carry on; a turn whose Claude vanished mid-way counts as cut too
function sweep(back) {
  let changed = false;
  for (const [id, b] of Object.entries(board)) {
    const c = X.chats()[id];
    if (!c || c.archived) { delete board[id]; changed = true; continue; }
    const busy = X.busy(id);
    if (!b.cut) {
      // still on the board, nothing running it, for a minute: its Claude stopped mid-turn (HQ restart, crash, sleep)
      if (busy === 'idle' && Date.now() - b.at > 60000) { if ((b.lost = (b.lost || 0) + 1) >= 2) { b.cut = 'Claude stopped mid-turn'; b.cutAt = Date.now(); b.first ||= b.at; X.log('catchup cut', id, b.cut); } changed = true; }
      continue;
    }
    if (busy !== 'idle') continue;  // already going again, or queued
    const tries = b.tries || 0;
    if (tries >= TRIES) { if (!b.gaveUp) { b.gaveUp = Date.now(); changed = true; X.gaveUp(id, b); } continue; }
    if (!back && Date.now() - b.cutAt < WAITS[tries]) continue;
    b.tries = tries + 1; b.resumedAt = Date.now(); b.resuming = true; b.why = b.cut; delete b.cut; b.at = Date.now(); changed = true;
    X.log('catchup resume', id, 'try', b.tries);
    X.resume(id, b);
  }
  if (changed) save();
}
