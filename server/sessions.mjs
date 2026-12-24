// Goal sessions: one section, one goal, a set time. The section's manager splits the goal into steps and leads it;
// the session ends on the timer or when the goal is hit, and the manager's recap feeds the next suggested goal (the owner 12-22)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let X = null, FILE = '';
const blank = () => ({ active: null, past: [], saved: {} });
const read = () => { try { return { ...blank(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return blank(); } };
const write = d => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(d, null, 2)); fs.renameSync(FILE + '.tmp', FILE); };
const txt = (s, n = 300) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const mins = m => m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${m} min`;

export function init(x) { X = x; FILE = path.join(x.data, 'sessions.json'); setInterval(tick, 10000); setTimeout(tick, 3000); }

// the manager who leads a section: the first group in it that has one
function managerOf(secId) {
  const s = X.sections().find(x => x.id === secId); if (!s) return null;
  const all = Object.values(X.chats()).filter(c => !c.archived && c.kind === 'ceo' && c.project !== 'ceo');
  for (const f of s.folders || []) { const m = all.find(c => c.project === f.project); if (m) return m; }
  return null;
}
const hq = () => path.join(X.root, 'bin/hq');
function tellMgr(a, text) {
  if (!a.mgrId) return;
  const r = X.tell({ fromName: 'Goal Sessions', to: a.mgrId, text });
  if (r?.error) X.log('session tell', r.error);
}

// what the screen gets: the running or just ended session, each section's counts, and the saved next goals
export function state() {
  const d = read(), week = Date.now() - 7 * 864e5, stats = {};
  for (const p of d.past) {
    const s = stats[p.sec] ||= { sessions: 0, hit: 0, weekMins: 0, dots: [] };
    s.sessions++; if (p.how === 'hit') s.hit++;
    if (p.endedAt > week) s.weekMins += Math.round((p.endedAt - p.startAt) / 6e4);
    s.dots.push(p.how === 'hit' ? 1 : 0);
  }
  for (const s of Object.values(stats)) s.dots = s.dots.slice(-10);
  const last = d.past[d.past.length - 1] || null;
  // past sessions stay findable after the end screen closes: the newest 12, with their steps and recap (the owner 12-23)
  const recent = d.past.slice(-12).reverse();
  return { active: d.active, last, recent, stats, saved: d.saved, goals: X.goals().sections || {}, now: Date.now() };
}
const push = () => X.broadcast('session', state());

export function start(b) {
  const d = read(); if (d.active) return { error: 'A session is already running. End it first.' };
  const sec = String(b.sec || ''), s = X.sections().find(x => x.id === sec); if (!s) return { error: 'Pick a section.' };
  const goal = txt(b.goal, 240); if (!goal) return { error: 'Say the goal for this session.' };
  const m = Math.max(5, Math.min(480, Math.round(+b.mins || 0))); if (!+b.mins) return { error: 'Pick how long.' };
  const mgr = managerOf(sec), now = Date.now();
  const a = { id: crypto.randomUUID().slice(0, 8), sec, secName: s.name, goal, mins: m, startAt: now, endsAt: now + m * 6e4,
    mgrId: mgr?.id || '', mgrName: mgr ? X.plain(mgr.title) : '', bigGoal: X.goals().sections?.[sec]?.text || '', steps: [], notes: [] };
  d.active = a; if (d.saved[sec]?.goal === goal) delete d.saved[sec]; write(d); push();
  tellMgr(a, `${X.owner()} started a goal session in ${s.name}: ${mins(m)}, ends ${new Date(a.endsAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}.
Session goal: ${goal}${a.bigGoal ? `\nThe section's big goal: ${a.bigGoal}` : ''}
You lead it. For the whole session, helping ${X.owner()} hit this goal is your first job; park anything else.
1. Right now, split the goal into 3 to 6 short steps ${X.owner()} can see, in order: ${hq()} session steps "first step" "second step" ...
2. Point your job chats at the steps (hq tell), and do what you can yourself.
3. As steps finish: ${hq()} session done <step number>. A short line for ${X.owner()} on the session screen (what moved, what's next, one line): ${hq()} session note "..."
4. The session ends on the timer or when ${X.owner()} taps Goal hit. You'll be asked for the recap then.`);
  return { ok: true, active: a };
}

export function end(how, by = '') {
  const d = read(), a = d.active; if (!a) return { error: 'No session is running.' };
  how = ['hit', 'early', 'timer'].includes(how) ? how : 'early';
  const p = { ...a, endedAt: Date.now(), how, recap: null };
  d.past.push(p); d.active = null; write(d); push();
  const took = Math.max(1, Math.round((p.endedAt - p.startAt) / 6e4));
  tellMgr(p, `The ${p.secName} goal session ended: ${how === 'hit' ? `${X.owner()} tapped Goal hit` : how === 'timer' ? 'the timer ran out' : `${X.owner()} ended it early`} after ${mins(took)}.
Goal was: ${p.goal}
Steps: ${p.steps.length ? p.steps.map((s, i) => `${i + 1}. ${s.t}${s.done ? ' (done)' : ''}`).join('; ') : 'none were posted'}
Write the recap now, from what really happened (no guesses), and plan the next session from what you learned:
${hq()} session recap --got "one thing done" --got "another" --learned "what worked or didn't, one or two lines" --next "the next session's goal" --mins 60 --why "why that's the next step, one line"`);
  return { ok: true, ended: p };
}

// the manager's side: steps, ticks, a line on the screen, the recap
export function fromChat(b) {
  const d = read(), op = String(b.op || '');
  if (op === 'show') { const s = state(); return { ok: true, active: s.active, last: s.last }; }
  if (op === 'recap') {
    const p = [...d.past].reverse().find(x => !b.sec || x.sec === b.sec); if (!p) return { error: 'No session has ended yet.' };
    const got = (Array.isArray(b.got) ? b.got : [b.got]).map(x => txt(x, 160)).filter(Boolean).slice(0, 8);
    const next = txt(b.next, 240), m = Math.max(5, Math.min(480, Math.round(+b.mins || 60)));
    p.recap = { got, learned: txt(b.learned, 400), next: next ? { goal: next, mins: m, why: txt(b.why, 240) } : null, at: Date.now() };
    if (next) d.saved[p.sec] = { goal: next, mins: m, why: p.recap.next.why, from: p.id, at: Date.now() };
    write(d); push(); return { ok: true, sec: p.secName, next: !!next };
  }
  const a = d.active; if (!a) return { error: 'No session is running.' };
  if (op === 'steps') { const l = (b.steps || []).map(x => txt(x, 140)).filter(Boolean).slice(0, 8); if (!l.length) return { error: 'Give the steps, each in quotes.' }; a.steps = l.map(t => ({ t, done: false })); }
  else if (op === 'done' || op === 'undo') { const s = a.steps[(+b.n || 0) - 1]; if (!s) return { error: `No step ${b.n}. There are ${a.steps.length}.` }; s.done = op === 'done'; }
  else if (op === 'note') { const t = txt(b.text, 280); if (!t) return { error: 'The note is empty.' }; a.notes.push({ at: Date.now(), text: t, by: X.plain(X.chats()[b.from]?.title || '') }); a.notes = a.notes.slice(-20); }
  else return { error: 'Use steps, done, undo, note, recap or show.' };
  write(d); push(); return { ok: true, active: a };
}

// from the screen: start, end, keep the next goal for later
export function api(b) {
  if (b.op === 'start') return start(b);
  if (b.op === 'end') return end(b.how);
  if (b.op === 'save') { const d = read(), sec = String(b.sec || ''); if (!sec || !txt(b.goal)) return { error: 'Nothing to save.' }; d.saved[sec] = { goal: txt(b.goal, 240), mins: Math.round(+b.mins || 60), why: txt(b.why, 240), at: Date.now() }; write(d); push(); return { ok: true }; }
  return { error: 'Unknown session step.' };
}

function tick() { const d = read(); if (d.active && Date.now() >= d.active.endsAt) end('timer'); }

// a line for every chat in the section while a session runs, so its job chats know the focus too
export function promptLine(secId) {
  const a = read().active; if (!a || a.sec !== secId) return '';
  const steps = a.steps.length ? ` Its steps: ${a.steps.map((s, i) => `${i + 1}. ${s.t}${s.done ? ' (done)' : ''}`).join('; ')}.` : ' Its steps are not posted yet.';
  return `A goal session is running in this section until ${new Date(a.endsAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}. Its goal: ${a.goal}.${steps} ${a.mgrName || 'The section manager'} leads it; work that moves this goal comes first. Until it ends, every answer you give, even to an unrelated question, closes with one short line naming the step your work moves or the next open step.`;
}
// what a chat was last told about the session, so it hears again only when that changes (a new session, a step posted or ticked, the end)
export const sig = secId => { const a = read().active; return a && a.sec === secId ? `${a.id}:${a.steps.map(s => (s.done ? '+' : '-') + s.t).join('|')}` : ''; };
