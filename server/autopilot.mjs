// Autopilot (the owner 12-19, CEO chat): "When I am on vacation or can't get to my phone for 8 to 10 hours, everything is on autopilot so all the
// questions that you would come to me with asking if you can post or send out comments you are just free to go ahead and do."
// While it is on, a card or chat question on the safe list gets its marked pick right away instead of waiting; the never list still waits.
// Every step it takes goes in a log with an Undo, shown as "While you were away" when it ends. Kept in data/autopilot.json.
import fs from 'node:fs';
import path from 'node:path';
let X; // { data, log, owner(), broadcast(ev, d), notify(title, body), areaOf(chatId), areas(), routines(areaId), routineOf(chatId), oooSet(until, text), oooClear(), mail(since, last) }
// areas: the sidebar sections Autopilot covers (the owner 12-19: "everything Raceway related for sure, as well as music content reels"); a chat outside them
// waits for him as usual. ooo: while it is on, his Dayjob Outlook answers with the out-of-office reply he approved (oooText, oooOk). 
// picks: inside each area, the kinds of work he ticked (the owner 12-19: "under Raceway it would show like posts, comments, renders ... and I can select each one individually ...
// anything that's routine based"). Dayjob starts with nothing ticked.
// secs (the owner 12-24): each section has its own switch and timer, "if I put raceway on autopilot, the rest of the chats would stay as they currently are".
// secs[area] = the time it ends, 0 = until turned off. on = some section is on; until = the last one to end (0 if any runs until turned off).
let S = { on: false, until: 0, secs: {}, startedAt: 0, endedAt: 0, seen: true, entries: [], areas: ['raceway', 'music'], picks: null, ooo: false, oooText: '', oooOk: 0, oooLive: false, mailAt: 0, mailTry: 0 };
const F = () => path.join(X.data, 'autopilot.json');
const save = () => { try { fs.writeFileSync(F(), JSON.stringify(S, null, 1)); } catch (e) { X.log('autopilot', e.message); } X.broadcast('autopilot', status()); };
export function init(x) {
  X = x; try { S = { ...S, ...JSON.parse(fs.readFileSync(F(), 'utf8')) }; } catch {}
  if (!S.secs || typeof S.secs !== 'object') S.secs = {};
  if (S.on && !Object.keys(S.secs).length) for (const a of S.areas || []) S.secs[a] = S.until || 0; // from before each section had its own switch
  setInterval(tick, 15000).unref?.(); setTimeout(tick, 3000);
}
const live = a => a in S.secs && (!S.secs[a] || Date.now() < S.secs[a]);
export const secOn = a => !!S.on && !!a && live(a);
export const on = () => !!S.on && Object.keys(S.secs).some(live);
const names = as => as.map(a => X.areas().find(x => x.id === a)?.name || a).join(' and ');
function sync() { const t = Object.values(S.secs); S.areas = Object.keys(S.secs); S.until = !t.length || t.includes(0) ? 0 : Math.max(...t); }
function tick() {
  if (!S.on) return;
  const gone = Object.keys(S.secs).filter(a => !live(a));
  if (gone.length && gone.length === Object.keys(S.secs).length) return turnOff('time');
  if (gone.length) { for (const a of gone) endSec(a); sync(); save(); X.log('autopilot section off', 'time', gone.join(',')); X.notify('Autopilot is off for ' + names(gone), 'Its time ended. Tap to see what it did.'); }
  mailTick();
}
// one section stops: Dayjob takes its last mail look and its away reply down with it
function endSec(a) {
  delete S.secs[a];
  if (a === 'dayjob') { if (S.mailAt) { X.mail(S.mailAt, true); S.mailAt = 0; } if (S.oooLive) { S.oooLive = false; X.oooClear(); } }
}
// the owner 12-19, on the away reply: "I don't just want my AI to respond with that email, I still want ... it starts building whatever was asked for or
// gathering information so draft an answer so that when i come back there is something already made". With Dayjob Emails ticked, the DAYJOB chat looks
// at the new mail every hour (6am to 11pm Pacific) and once more at the end. Drafts only.
const mailOn = () => secOn('dayjob') && picked('dayjob').includes('emails');
function mailTick() {
  if (!mailOn() || Date.now() - S.mailAt < 36e5 || Date.now() - S.mailTry < 5 * 6e4) return;
  const h = +new Date(Date.now()).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }); if (h < 6 || h >= 23) return;
  S.mailTry = Date.now(); if (X.mail(S.mailAt, false)) { S.mailAt = Date.now(); save(); }  // a busy chat is tried again in 5 minutes, from the same time
}

// hours: one number for every ticked section, or { area: hours | 'keep' } so each section gets its own time ('keep': a section already on keeps its end time).
// Sections with nothing ticked are off; the others are left as they are.
export function turnOn(hours, o = {}) {
  const hrs = a => { const v = hours && typeof hours === 'object' ? hours[a] : hours; return v === 'keep' && live(a) && S.on ? 'keep' : Number(v) || 0; };
  let want;
  if (o.picks && typeof o.picks === 'object') {
    S.picks = {}; for (const a of X.areas()) S.picks[a.id] = itemsOf(a.id).filter(i => !i.locked && (o.picks[a.id] || []).includes(i.id)).map(i => i.id);
    want = Object.keys(S.picks).filter(a => S.picks[a].length);
  } else if (Array.isArray(o.areas)) { want = o.areas.map(String).filter(a => a && a !== 'dayjob').slice(0, 20); S.picks = null; }
  else want = Object.keys(S.secs);
  if (typeof o.ooo === 'boolean') S.ooo = o.ooo;
  if (!want.length) return turnOff('you');
  const was = S.on && S.mailAt, wasPx = secOn('dayjob'); if (!S.on) { S.startedAt = Date.now(); S.entries = []; S.seen = false; S.endedAt = 0; S.secs = {}; }
  const secs = {}; for (const a of want) { const h = hrs(a); secs[a] = h === 'keep' ? S.secs[a] : h > 0 ? Date.now() + h * 36e5 : 0; }
  for (const a of Object.keys(S.secs)) if (!(a in secs)) endSec(a);
  S.secs = secs; S.on = true; sync();
  if ('dayjob' in secs && S.ooo && S.oooOk && S.oooText) { if (!S.oooLive || !wasPx || hrs('dayjob') !== 'keep') { S.oooLive = true; X.oooSet(secs.dayjob, S.oooText); } }
  else if (S.oooLive) { S.oooLive = false; X.oooClear(); }
  S.mailAt = mailOn() ? (was && S.mailAt) || Date.now() : 0; S.mailTry = 0;
  save();
  X.log('autopilot on', Object.entries(secs).map(([a, t]) => `${a}:${t ? Math.round((t - Date.now()) / 36e5) + 'h' : 'until off'}`).join(','), S.ooo ? 'ooo' : '');
  return status();
}
export function turnOff(why = 'you', area) {
  if (!S.on) return status();
  if (area && Object.keys(S.secs).some(a => a !== area && live(a))) { endSec(area); sync(); save(); X.log('autopilot section off', why, area); return status(); } // the other sections keep going
  for (const a of Object.keys(S.secs)) endSec(a);
  if (S.mailAt) { X.mail(S.mailAt, true); S.mailAt = 0; }
  S.on = false; S.endedAt = Date.now(); S.seen = !S.entries.length; S.secs = {}; sync();
  if (S.oooLive) { S.oooLive = false; X.oooClear(); }
  save();
  X.log('autopilot off', why, S.entries.length, 'entries');
  const done = S.entries.filter(e => e.kind !== 'held' && !e.undone).length, held = S.entries.filter(e => e.kind === 'held').length;
  if (why === 'time') X.notify('Autopilot is off', `It did ${done} thing${done === 1 ? '' : 's'} while you were away${held ? ` and held ${held} for you` : ''}. Tap to see them.`);
  return status();
}
export const seen = () => { S.seen = true; save(); return status(); };
export function status() {
  return { on: on(), until: S.until, secs: S.on ? { ...S.secs } : {}, startedAt: S.startedAt, endedAt: S.endedAt, unseen: !S.on && !S.seen && S.entries.length > 0, entries: S.entries.slice().reverse(), areas: S.areas, choices: X.areas().map(a => { const p = picked(a.id); return { ...a, on: secOn(a.id), until: secOn(a.id) ? S.secs[a.id] : null, items: itemsOf(a.id).map(i => ({ ...i, on: p.includes(i.id) })) }; }), ooo: S.ooo, oooText: S.oooText, oooOk: S.oooOk, oooLive: S.oooLive };
}
// ---------- the kinds of work in each area: the steady ones by hand, then every routine that runs there ----------
const KINDS = {
  raceway: [['posts', 'Posts', 'Race videos and reels'], ['comments', 'Comment replies', ''], ['renders', 'Renders', 'Race video drafts, stills and covers'], ['cars', 'Custom cars', 'Orders and builds']],
  music: [['posts', 'Posts and reels', ''], ['renders', 'Renders', 'Lyric videos and clips']],
  handoff: [['posts', 'Posts', ''], ['renders', 'Renders', 'Sales and ad videos']],
  dayjob: [['posts', 'Posts', 'Content week posts'], ['emails', 'Emails', 'Each new email gets started on, with a draft reply ready for you. You send it']],
};
const ROUTINE_KIND = { 'ims-comment-replies': 'comments', 'handoff-daily-content': 'posts', 'dayjob-content-refresh': 'posts', 'dayjob-hq-inbox-pull': 'emails', 'packaging-leads-email': 'emails' };
const LOCKED = { 'recurring-expenses-refresh': 'Money always waits for you', 'dayjob-expense-packet': 'Money always waits for you' };
const REMINDERS = ['instagram-post-key-renewal', 'linkedin-premium-trial-check']; // one-time reminders, not steady work
export function itemsOf(area) {
  const rs = X.routines(area).filter(r => !REMINDERS.includes(r.id)), kinds = KINDS[area] || [];
  const own = r => kinds.some(k => k[0] === ROUTINE_KIND[r.id]);
  return [
    ...kinds.map(([id, name, hint]) => ({ id, name, hint: hint || rs.filter(r => ROUTINE_KIND[r.id] === id).map(r => r.when).join(', ') })),
    ...rs.filter(r => !own(r)).map(r => ({ id: 'r:' + r.id, name: r.name, hint: LOCKED[r.id] || r.when, locked: !!LOCKED[r.id] })),
    ...(area === 'dayjob' ? [] : [{ id: 'next', name: 'Next steps and fixes', hint: 'Anything else these chats ask' }]),
  ];
}
// nothing picked box by box yet: every box in the areas he ticked
const picked = area => S.picks ? S.picks[area] || [] : S.areas.includes(area) && area !== 'dayjob' ? itemsOf(area).filter(i => !i.locked).map(i => i.id) : [];
const WORDS = { comments: /\b(comments?|repl(y|ies|ying))\b/i, posts: /\b((re)?post(s|ed|ing)?|schedul\w*|publish\w*|captions?|go live)\b/i, cars: /\b(custom cars?|car orders?|sponsors?)\b/i, renders: /\b(render\w*|draft|videos?|stills?|covers?|cuts?|clips?|voice|storyboard|script)\b/i, emails: /\b(e-?mails?|outlook|inbox)\b/i };
// which boxes a card, question or step falls under; two kinds at once needs both ticked
function kindsOf(area, chatId, text, stop) {
  const rid = X.routineOf(chatId), has = (KINDS[area] || []).map(k => k[0]);
  const own = rid ? (has.includes(ROUTINE_KIND[rid]) ? ROUTINE_KIND[rid] : 'r:' + rid) : '';
  let k = stop === 'posting' ? ['posts'] : stop === 'sending' ? [/\bcomment/i.test(text) ? 'comments' : 'emails'] : Object.keys(WORDS).filter(w => WORDS[w].test(text));
  if (k.includes('posts')) k = k.filter(x => x !== 'renders'); // a finished video that is ready to go up is a post
  if (own) return stop && has.includes(k[0]) ? [...new Set([own, k[0]])] : [own];
  if (area !== 'dayjob') k = k.filter(x => has.includes(x)); // Dayjob: anything that isn't one of its boxes waits
  return k.length ? k : ['next'];
}
// Autopilot answers only when it is on and the owner ticked that kind of work in the chat's area. stop: 'posting' or 'sending' for a tool step
export function covers(chatId, text, stop) {
  if (!on() || !chatId) return false;
  const a = X.areaOf(chatId), p = secOn(a) ? picked(a) : []; if (!p.length) return false;
  return kindsOf(a, chatId, String(text || ''), stop).every(k => p.includes(k));
}
const phx = chatId => X.areaOf(chatId) === 'dayjob';
// the out-of-office wording, set once the owner OK'd it (it speaks for them); a new wording needs a new OK
export function setOoo(text, ok) { S.oooText = String(text || '').trim().slice(0, 1500); S.oooOk = ok && S.oooText ? Date.now() : 0; save(); return status(); }
export const entry = id => S.entries.find(e => e.id === id);
export function note(e) {
  if (e.kind === 'held' && e.cardId && S.entries.some(y => y.kind === 'held' && y.cardId === e.cardId)) return null; // the same card looked at twice
  const x = { id: Math.random().toString(36).slice(2, 10), at: Date.now(), ...e };
  S.entries = [...S.entries, x].slice(-400); save();
  X.log('autopilot', x.kind, x.did || x.why || '', '|', String(x.title || '').slice(0, 80));
  return x;
}
export function undone(id, by) { const e = entry(id); if (e) { e.undone = Date.now(); e.undoneBy = by || ''; save(); } return e; }

// ---------- the never list: these wait for the owner even with Autopilot on ----------
const NEVER = [
  ['money', /\$\s?\d|\b\d+\s?(usd|dollars?|bucks)\b|\b(pay|paid|payment|payout|spend|spending|buy|buying|purchase|order(ing)?|subscribe|subscription|upgrade|invoice|refund|charge|credits?|budget|pricing|price|cost|fee|deposit|wire|venmo|zelle|paypal|stripe|checkout|billing|tip|donat\w*|ad spend|boost(ed)? post|promote (the|this) post)\b/i],
  ['deleting', /\b(delete|deleting|deleted|erase|wipe|trash|purge|cancel (my|the|his|her|their) (account|plan|subscription)|close (the|my|his) account|unsubscribe)\b/i],
  ['Dayjob', /dayjob/i],
  ['contracts, legal or money', /\b(contract|agreement|nda|legal|lawyer|attorney|lawsuit|sue|terms of|license|licensing|copyright|royalt\w*|split sheet|publishing deal|tax(es)?|irs|bank|loan|lease|insurance|signature|e-?sign)\b/i],
  ['health', /\b(health|medical|doctor|dentist|therapy|therapist|prescription|pharmacy|hospital|diagnos\w*)\b/i],
  ['sign-ins and passwords', /\b(password|passcode|log ?in|sign ?in|sign ?up|2fa|two.factor|verification code|one.time code|api key|secret key|credentials?|security question)\b/i],
  ['a first message to someone new', /\b(first (message|email|dm|text)|cold (email|dm|message|outreach)|outreach|reach out|reaching out|introduc\w*|intro (email|message)|pitch(ing)? (to|them|him|her)|new (contact|client|lead|person)|never (talked|spoken|messaged))\b/i],
];
const flat = (...a) => a.flat().filter(Boolean).map(String).join(' \n ');
// okDayjob: a Dayjob chat doing something he ticked; every other never rule still holds
export function guard(text, okDayjob) { for (const [why, re] of NEVER) if (!(okDayjob && why === 'Dayjob') && re.test(text)) return why; return ''; }
const clean = l => String(l || '').replace(/\s*\(recommended\)\s*/i, '').trim();
const NO = /^(no|skip|not now|don'?t|hold|wait|later|change|cancel|stop|nope|pass)\b/i;

// a card: { go: true, choice, label } or { go: false, why }
// approvedBefore(chatId): the owner has said yes to a card from this chat before (so a review or post from it is a kind they've approved)
export function judgeCard(it, approvedBefore) {
  if (it.source === 'loya') return { go: false, why: 'it came from the old app' };
  if (it.hold) return { go: false, why: it.holdWhy ? `the chat marked it to wait: ${it.holdWhy}` : 'the chat marked it to wait for you' };
  const opts = (it.opts || []).map(o => o.label);
  const g = guard(flat(it.title, it.why, it.to, it.email, it.subject, it.msg, it.handle, (it.opts || []).map(o => `${o.label} ${o.does || ''}`), it.pick, it.pickWhy), phx(it.chatId));
  if (g) return { go: false, why: `${g} always waits for you` };
  if (it.kind === 'decide') {
    if (opts.length) {
      const want = it.pick ? opts.find(l => clean(l).toLowerCase() === clean(it.pick).toLowerCase()) : opts.find(l => /\(recommended\)/i.test(l));
      if (!want) return { go: false, why: 'no pick was marked' };
      return { go: true, choice: 'pick', label: want };
    }
    const pick = clean(it.pick);
    if (pick && pick.toLowerCase() === clean(it.no).toLowerCase()) return NO.test(it.no) ? { go: true, choice: 'no', label: it.no } : { go: false, why: 'its pick is the No button' };
    return { go: true, choice: 'yes', label: it.yes || 'Yes' };
  }
  if (it.kind === 'review') {
    if (!it.chatId || !approvedBefore(it.chatId)) return { go: false, why: 'a new kind of thing you have not approved from that chat before' };
    return { go: true, choice: 'yes', label: it.yes || 'Looks good' };
  }
  if (it.kind === 'send') {
    if (!it.isPost) return { go: false, why: 'only you can send this one (email, DM or text)' };
    if (!approvedBefore(it.chatId)) return { go: false, why: 'a new kind of post you have not approved from that chat before' };
    return { go: true, choice: 'postforme', label: 'Post it for me' };
  }
  return { go: false, why: 'unknown card' };
}

// a chat's question (AskUserQuestion): every question needs a (Recommended) choice, and none may touch the never list
export function judgeAsk(questions, chatId) {
  const answers = {};
  for (const q of questions || []) {
    if (q.multiSelect) return { go: false, why: 'a pick-several question' };
    const o = (q.options || []).find(o => /\(recommended\)/i.test(o.label || ''));
    if (!o) return { go: false, why: 'no recommended choice' };
    const g = guard(flat(q.question, q.header, o.label, o.description), phx(chatId));
    if (g) return { go: false, why: `${g} always waits for you` };
    answers[q.question] = o.label;
  }
  return Object.keys(answers).length ? { go: true, answers } : { go: false, why: 'no question' };
}

// a stop on a tool step (posting or sending): posting content and replies go; money, deleting and the never list wait
export function judgeStop(stopKind, v, text, chatId) {
  const g = guard(text, phx(chatId)); if (g) return { go: false, why: `${g} always waits for you` };
  if (stopKind === 'money' || stopKind === 'deleting') return { go: false, why: `${stopKind === 'money' ? 'money' : 'deleting'} always waits for you` };
  if (/(outlook|e-?mail|gmail|send_mail)/i.test(text)) return { go: false, why: 'an email always waits for you' };
  if (!v || !v.real) return { go: false, why: 'HQ could not tell what the step does' };
  const kind = v.kind || stopKind;
  if (kind === 'posting' && stopKind === 'posting') return { go: true };
  if (kind === 'sending' && stopKind === 'sending' && /\b(repl(y|ies|ied|ying)|respond\w*|comment\w*)\b/i.test(text)) return { go: true };
  return { go: false, why: stopKind === 'sending' ? 'a new message (not a reply) waits for you' : `${stopKind} waits for you` };
}
// "mcp__claude_ai_Microsoft_365__outlook_send_mail: ..." reads as "Microsoft 365: outlook send mail: ..."
export const stepTitle = s => String(s || '').replace(/^mcp__(claude_ai_)?([^_]+(?:_[^_]+)*?)__(\w+)/, (_, __, app, t) => `${app.replace(/_/g, ' ')}: ${t.replace(/_/g, ' ')}`).slice(0, 200);

export function promptLine(o, chatId) {
  const a = on() && chatId ? X.areaOf(chatId) : '', p = secOn(a) ? picked(a) : []; if (!p.length) return '';
  const where = itemsOf(a).filter(i => p.includes(i.id)).map(i => i.name).join(', ');
  const till = S.secs[a] ? `until ${new Date(S.secs[a]).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', hour: 'numeric', minute: '2-digit' })} PT` : 'until they turn it off';
  return `AUTOPILOT is on ${till} for these kinds of work in this area only: ${where}. ${o} is away from their phone. For those HQ answers Decisions cards and your questions on the safe list by itself with the pick you mark, so always mark one ("(Recommended)" / --pick), and a "[From HQ Autopilot]" answer counts as ${o}'s yes for that step. Still waits for ${o} even now: spending money or paid credits, deleting anything, a first message or email to someone new, ${a === 'dayjob' ? 'sending any email, anything to Dayjob people beyond the kinds above,' : 'anything from or about their Dayjob work email or Dayjob people,'} contracts, legal, money or health, sign-ins and passwords, and a brand new kind of creative they have never approved. For one of those, put up the card as usual (add --hold "why" to any card that must wait) and carry on with other work.`;
}
