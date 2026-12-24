// Cards that close themselves (the owner 12-15: Day 28 to 30 cards sat in Review after the posts were live, and he had to tap "already handled").
// 1. A chat closes its own cards: hq close-card <id or words> [--why "posted"] (hq cards lists them with ids).
// 2. A new card that is a new version of an open one from the same chat (V2, corrected, fixed) replaces it; --replaces <id> says so outright.
// 3. A sweep reads what the chats in each area said since the cards went up and closes the ones that are plainly over (posted, sent, live,
//    replaced). It runs every hour, and 20 seconds after any chat turn that says it posted or sent something.
// 4. A card lands in the area of the chat it is about: its chat's folder, or the chat named in --from, never the generic "Other".
let X; // { log, chats(), projects(), items(id), list(), save(it), loyaAnswer(it), judge({cards, record}) }
export const init = x => { X = x; setTimeout(fixAreas, 10000); setTimeout(() => sweep().catch(() => {}), process.env.HQ_TEST_COPY === '1' && +process.env.HQ_CARD_SWEEP_FIRST || 3 * 6e4); setInterval(() => sweep().catch(() => {}), 36e5).unref?.(); };

const bare = s => String(s || '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s*\(.*?\)\s*$/, '').trim().toLowerCase();
const open = () => X.list().filter(x => x.status === 'open');
const hhmm = t => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// the area a card belongs in: a folder id as given, else the chat it came from, else the chat or folder its --from names
export function areaFor(b) {
  if (!X) return b.area || '';
  const P = X.projects(), ids = new Set(P.map(p => p.id).concat('ceo'));
  if (b.area && ids.has(b.area)) return b.area;
  const C = Object.values(X.chats());
  const c = (b.chatId && X.chats()[b.chatId]) || (b.from && C.find(x => !x.archived && [x.name, x.title, x.fullName].some(n => n && bare(n) === bare(b.from))));
  if (c?.project && ids.has(c.project)) return c.project;
  const f = bare(b.from) + ' ' + bare(b.area);
  const p = P.find(p => p.id !== 'general' && new RegExp(`\\b(${p.id}|${bare(p.name).replace(/[^\w ]/g, '')})\\b`, 'i').test(f));
  return p ? p.id : (b.area || '');
}

// cards already up with no area, or one HQ doesn't have, move to the right one
function fixAreas() { const ids = new Set(X.projects().map(p => p.id).concat('ceo')); for (const x of X.list()) if ((x.status === 'open' || x.status === 'later') && !ids.has(x.area)) { const a = areaFor({ ...x, area: '' }); if (a && a !== x.area) { X.log('card area', x.id, x.area || '(none)', '->', a); x.area = a; X.save(x); } } }

// "Money widget for your iPhone, DRAFT V2: smaller number" and "..., DRAFT: your real numbers" are the same thing
export const keyOf = t => {
  const k = String(t || '').toLowerCase().replace(/[^\p{L}\p{N}@.,:;()'\s-]/gu, ' ').split(/[:,;(]| - /)[0]
    .replace(/\b(draft|final|v\d+|version \d+|correct(ed)?|fixed|new|updated?|redo|again)\b/g, ' ').replace(/[^\p{L}\p{N}@ ]/gu, ' ').replace(/\s+/g, ' ').trim();
  return k.length >= 8 ? k : '';
};

function close(it, label, why, by) {
  it.status = 'handled'; it.answer = { choice: 'handled', label, note: String(why || '').slice(0, 300), at: Date.now(), by: by || '' };
  it.closedBy = by || 'HQ'; it.delivered = Date.now();
  if (it.source === 'loya') X.loyaAnswer(it);
  X.save(it); X.log('card closed', it.id, label, by || '', String(why || '').slice(0, 80));
  return it;
}

// a new card replaces the open one it is a new version of (same chat, same kind, same thing)
// (CEO 12-17: "Bizapp pitch: <business>" cards and "FRIENDS trial reel: <reel>" cards shared the part before the colon, so each new one in a batch
//  closed the one before and 11 cards the owner had OK'd closed unsent. Now the new title has to say it is a new version (V2, corrected, fixed...),
//  the version word has to sit in the part being compared, and cards put up within 30 seconds of each other (one batch) are never versions of each other.)
const NEWER = /\b(v\d+|version \d+|correct(ed|ion)?|fixed|updated?|redo|revised)\b/i;
const fullKey = t => String(t || '').toLowerCase().replace(/\b(draft|final|v\d+|version \d+|correct(ed|ion)?|fixed|new|updated?|redo|revised|again)\b/g, ' ').replace(/[^\p{L}\p{N}@]+/gu, ' ').trim();
export function supersede(it, replaces) {
  const out = [], m = NEWER.exec(it.title || ''), colon = String(it.title || '').search(/:| - /);
  const k = !m ? '' : (colon < 0 || m.index < colon) ? keyOf(it.title) : '', fk = m && !k ? fullKey(it.title) : '';
  for (const x of open()) {
    if (x.id === it.id || x.createdAt > it.createdAt) continue;
    const named = (replaces || []).includes(x.id);
    const sameChat = ((it.chatId && x.chatId === it.chatId) || (!it.chatId && it.from && x.from === it.from)) && flat(x.to) === flat(it.to); // a card to someone else is never a version of this one
    const same = (k || fk) && x.kind === it.kind && sameChat && it.createdAt - x.createdAt > 3e4 && (k ? keyOf(x.title) === k : fullKey(x.title) === fk);
    if (named || same) out.push(close(x, 'Replaced by a newer card', it.title, it.from || 'HQ'));
  }
  return out;
}

// the cards a chat may close: its own, and a manager's whole area
function closable(from) {
  const me = X.chats()[from];
  return open().filter(x => !from || x.chatId === from || (me && me.kind === 'ceo' && (x.area === me.project || (me.project === 'ceo'))) || (me && x.from && bare(x.from) === bare(me.name || me.title)));
}
export function mine(from) { return closable(from).map(x => ({ id: x.id, kind: x.kind, title: x.title, from: x.from, area: x.area, at: x.createdAt })); }
export function closeCmd({ from, what, why, all }) {
  const q = String(what || '').trim(); if (!q) return { error: 'Say which card: its id (hq cards lists them) or words from its title.' };
  const pool = closable(from), exact = X.list().find(x => x.id === q && x.status === 'open');
  if (exact) return { closed: [close(exact, 'Closed: already done', why, X.chats()[from]?.title || from)].map(x => x.title) };
  const lq = q.toLowerCase(), hit = pool.filter(x => x.title.toLowerCase().includes(lq) || (keyOf(q) && keyOf(x.title) === keyOf(q)));
  if (!hit.length) return { error: `No open card of yours matches "${q}". hq cards lists them.` };
  if (hit.length > 3 && !all) return { error: `${hit.length} cards match "${q}". Use an id, or add --all to close them all:\n${hit.map(x => `${x.id}  ${x.title.slice(0, 80)}`).join('\n')}` };
  return { closed: hit.map(x => close(x, 'Closed: already done', why, X.chats()[from]?.title || from).title) };
}

// ---------- the sweep ----------
let busy = false; const seen = {}, soon = {};
function record(area, since) {
  const lines = [];
  for (const c of Object.values(X.chats())) {
    if (c.archived || (area && c.project !== area)) continue;
    let its; try { its = X.items(c.id); } catch { continue; }
    for (const i of its.slice(-400)) if ((i.at || 0) >= since && (i.kind === 'assistant' || (i.kind === 'tool' && /\b(hq (send|close)|post|publish|upload|send)/i.test(i.text || ''))))
      lines.push({ at: i.at, t: `[${hhmm(i.at)}, ${bare(c.title)}] ${String(i.text || '').replace(/\s+/g, ' ').slice(0, i.kind === 'assistant' ? 700 : 200)}` });
  }
  return lines.sort((a, b) => a.at - b.at).map(l => l.t);
}
// a To Send card closes off the record only when the judge's quote is really there and says it went out (CEO 12-17: "all cleared" closed an unsent pitch)
const flat = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
export const sentShown = (quote, rec) => { const q = flat(quote); return q.length >= 6 && flat(rec.join('\n')).includes(q) && /\b(sent|posted|published|delivered|went out|submitted|replied)\b/.test(q) && !/\b(clear(ed)?|clos(e|ed|ing)|remov(e|ed)|dismiss(ed)?|card)\b/.test(q); };
export async function sweep(only) {
  if (busy) { if (only) soon[only] = setTimeout(() => sweep(only).catch(() => {}), 6e4); return; }
  busy = true;
  try {
    const by = {};
    for (const x of open()) if (Date.now() - x.createdAt > 5 * 6e4) (by[x.area || ''] ||= []).push(x);
    for (const [area, xs] of Object.entries(by)) {
      if (only && area !== only) continue;
      const cards = xs.sort((a, b) => a.createdAt - b.createdAt).slice(0, 40), rec = record(area, cards[0].createdAt - 36e5);
      const sig = cards.map(c => c.id).join() + '|' + rec.length; if (seen[area] === sig) continue; // nothing new since the last look
      const hits = await X.judge({ cards: cards.map(c => ({ kind: c.kind, title: c.title, why: c.why, to: c.to, from: c.from, when: hhmm(c.createdAt) })), record: rec.join('\n') });
      for (const h of hits) { const c = cards.find(c => c.title === h.card.title && c.from === h.card.from); if (c && c.status === 'open' && (c.kind !== 'send' || sentShown(h.quote, rec))) close(c, 'Closed: already done', h.why, 'HQ sweep'); }
      seen[area] = hits.length ? '' : sig;
      if (hits.length) X.log('card sweep', area || 'other', hits.length, 'closed');
    }
  } finally { busy = false; }
}
// a chat turn ended: if it says it posted or sent something, look at that area's cards in 20 seconds
export function turnEnded(chatId) {
  const c = X.chats()[chatId]; if (!c) return;
  const recent = X.items(chatId).slice(-30).filter(i => Date.now() - (i.at || 0) < 15 * 6e4 && (i.kind === 'assistant' || i.kind === 'tool'));
  if (!recent.some(i => /\b(posted|is live|went live|now live|live now|published|sent|uploaded|delivered|hq close-card)\b/i.test(i.text || ''))) return;
  const area = c.project || ''; clearTimeout(soon[area]);
  soon[area] = setTimeout(() => { delete seen[area]; sweep(area).catch(() => {}); }, 20000);
}
