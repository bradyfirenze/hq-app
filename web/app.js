import { on as OFF, net, raw, probe, setDown, alive, keep, kept, putFile, getFile, dropFile, warm as warmKeep } from '/offline.js';
import { marked } from '/vendor/marked.esm.js';
import DOMPurify from '/vendor/purify.es.mjs';
import { plainAsk } from '/plain.js';
import { mergeSpoken } from '/words.js';
import { MORE, GROUPS, APPS, img as picIcon } from '/icons.js';
import '/reply.js';
import '/picview.js';
// Copy that works everywhere (the owner 12-11: copy on the phone did nothing). The phone reaches HQ over http, where iOS
// turns off navigator.clipboard, so fall back to a hidden textarea and also hand the text to the iPhone app.
window.hqCopy = async t => {
  t = String(t ?? '');
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(t); return true; } } catch {}
  let ok = false;
  try { const a = document.createElement('textarea'); a.value = t; a.setAttribute('readonly', ''); a.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'; document.body.appendChild(a); a.select(); a.setSelectionRange(0, t.length); ok = document.execCommand('copy'); a.remove(); } catch {}
  const h = window.webkit?.messageHandlers?.hqp; if (h) { try { h.postMessage({ cmd: 'copy', text: t }); ok = true; } catch {} }
  return ok;
};


const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = t => DOMPurify.sanitize(marked.parse(t || '', { gfm: true, breaks: false }));
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const jget = (k, d) => { try { return JSON.parse(store.get(k)) ?? d; } catch { return d; } };
const native = !!window.webkit?.messageHandlers?.hq;
const onMac = ['127.0.0.1', 'localhost'].includes(location.hostname);
const phoneQ = matchMedia('(max-width: 860px)');
const isPhone = () => phoneQ.matches;
// Settings > Phone & voice > Open links in: Chrome on the phone
const chromeUrl = u => isPhone() && PR?.phoneLinks === 'chrome' && /^https?:\/\//.test(u || '') && new URL(u, location.href).host !== location.host ? u.replace(/^http(s?):\/\//, (x, s) => `googlechrome${s}://`) : null;
document.addEventListener('click', e => { const a = e.target.closest?.('a[href]'); const c = a && chromeUrl(a.href); if (c) { e.preventDefault(); location.href = c; } }, true);
{ const wo = window.open; window.open = (u, ...r) => { const c = chromeUrl(String(u || '')); if (c) { location.href = c; return null; } return wo.call(window, u, ...r); }; }
// in the iPhone app HQ owns the whole screen: use its real height, so nothing stops short of the bottom edge
const phoneApp = /iPhone/.test(navigator.userAgent) && !/Safari\//.test(navigator.userAgent);
// on a phone HQ stays one size, like an app (Mac Control and the Team map do their own pinching)
if (/iPhone|iPad/.test(navigator.userAgent)) for (const g of ['gesturestart', 'gesturechange']) document.addEventListener(g, e => e.preventDefault(), { passive: false });
if (phoneApp) { document.documentElement.classList.add('papp'); const fit = () => document.documentElement.style.setProperty('--apph', (innerWidth > innerHeight ? innerHeight : Math.max(screen.height, innerHeight)) + 'px'); fit(); addEventListener('resize', fit);
  let told = ''; // the app says how tall the screen really is; the sizes go to the Mac's log so a gap can be traced
  window.hqFill = o => { document.documentElement.style.setProperty('--apph', o.h + 'px'); if (scrollY) scrollTo(0, 0); const r = q => { const e = document.querySelector(q); return e ? Math.round(e.getBoundingClientRect().bottom) : 0; }, m = JSON.stringify({ ...o, inner: innerHeight, vv: Math.round(visualViewport?.height || 0), vt: Math.round(visualViewport?.offsetTop || 0), app: r('#app'), side: r('#side'), list: r('#list'), main: r('#main'), box: r('#composer') }); if (m !== told) { told = m; fetch('/api/phonefit', { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/json' }, body: m }).catch(() => {}); } };
}
// the old home-screen shortcut: iOS leaves a strip at its bottom and gives it no Dynamic Island, so say so and offer the real app
const shortcut = phoneApp && navigator.standalone === true && !window.webkit?.messageHandlers?.hqp;
if (shortcut) addEventListener('load', () => { const b = document.createElement('div'); b.id = 'oldcut'; b.innerHTML = '<div><b>This is the old shortcut</b><span>The HQ app fills the whole screen and has the Dynamic Island.</span></div><a href="hq://open">Open app</a><button aria-label="Close">✕</button>'; document.body.append(b); b.querySelector('button').onclick = () => b.remove(); });
if (native) document.documentElement.classList.add('mac');

let S = { chats: [], projects: [], models: [], sections: [], pages: [], needs: [], current: null, items: [], live: null, status: 'idle', lastWord: null, voice: false };
let PR = {};
let view = 'chats', search = '', pkind = 'new', psearch = '';
let sec = store.get('hq.sec') || 'ventures';
const seen = jget('hq.seen', null) || {};
const firstRun = !store.get('hq.seen');
const pseen = jget('hq.pseen', {});
// not opened since it was last saved: a page saved over again (the Daily briefing, twice a day) counts as new again (the owner 12-21)
const unseen = p => { const t = pseen[p.id]; if (p.video && !t && Date.now() - (p.at || 0) > 3 * 864e5) return false; /* an old video is not news */ return typeof t === 'number' ? t < (p.at || 0) - 1000 : !t; };
const foldedF = new Set(jget('hq.foldedF', []));
const openF = new Set(jget('hq.openF', []));
let fp = { chat: null, open: new Set(), cache: {}, file: null }; // files panel state
// the owner 12-23: a dot only when a chat needs him or answered something he wrote. A manager prompting a chat and its report back stay quiet.
// answered[id] = the message of his whose reply he has already read (read while the chat was finished).
const answered0 = jget('hq.answered', null), answered = answered0 || {}; // first time: a chat he opened a minute or more after writing counts as read
const saveSeen = () => { try { for (const c of S.chats || []) if (c.youAt && c.status === 'idle' && c.updatedAt > c.youAt && (seen[c.id] || 0) >= c.updatedAt - 2000) answered[c.id] = c.youAt; store.set('hq.answered', JSON.stringify(answered)); } catch {} store.set('hq.seen', JSON.stringify(seen)); };
const repliedYou = c => { if (!answered0 && !(c.id in answered) && c.youAt && (seen[c.id] || 0) > c.youAt + 6e4) answered[c.id] = c.youAt; return !!c.youAt && c.updatedAt > c.youAt + 2000 && (answered[c.id] || 0) < c.youAt; };

// these can wait for the Mac: with no link they go in the queue (sendOrKeep) and the screen carries on
const CANWAIT = new Set(['/api/send', '/api/answer', '/api/done', '/api/pin', '/api/rename', '/api/mark']);
async function post(path, body) {
  if (CANWAIT.has(path)) return sendOrKeep(body, path);
  const tap = Date.now() - tapAt < 3000;
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(body) }).catch(e => { if (tap) try { e.hqTap = true; } catch {} throw e; });
  return r.json();
}
// a tap that can't reach HQ says so, wherever the button is; before, most of them did nothing at all (nightly 12-21)
let tapAt = 0;
for (const ev of ['pointerup', 'keydown']) addEventListener(ev, () => { tapAt = Date.now(); }, true);
addEventListener('unhandledrejection', e => { if (e.reason?.hqTap) toast("Can't reach your Mac. Try again in a moment.", 3500); });

// ---------- helpers ----------
const ICONS = {
  briefcase: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 12h18"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.4 1.3-3.6 2.4-4.8C10.5 7 11.6 5.6 12 3z"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  wrench: '<svg viewBox="0 0 24 24"><path d="M14.5 6.5a4 4 0 0 0 5 5L12 19l-3-3 7.5-7.5zM4 20l4-4"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7h6l2 2h10v10H3z"/></svg>',
  compass: '<svg viewBox="0 0 24 24"><path d="M15.5 8.5l-2 5-5 2 2-5z"/></svg>',
  crown: '<svg viewBox="0 0 24 24"><path d="M4 8l4 3 4-6 4 6 4-3-2 10H6z"/></svg>',
  q: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2L5 14h6l-1 8 8-12h-6z" fill="currentColor" stroke="none"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  out: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 15l6-6M10 9h5v5"/></svg>',
  doc: '<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></svg>',
};
const KINDS = [
  { id: 'reports', name: 'Reports', k: '#3cc5f7', icon: '<svg viewBox="0 0 24 24"><path d="M5 20V10M10 20V4M15 20v-7M20 20v-11"/></svg>' },
  { id: 'picks', name: 'Picks', k: '#f5b343', icon: ICONS.crown },
  { id: 'creative', name: 'Creative', k: '#ff7ab6', icon: '<svg viewBox="0 0 24 24"><path d="M7 4l12 8-12 8z"/></svg>' },
  { id: 'plans', name: 'Plans', k: '#3ddc84', icon: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>' },
  { id: 'research', name: 'Research', k: '#b18cff', icon: '<svg viewBox="0 0 24 24"><path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/></svg>' },
  { id: 'status', name: 'Status', k: '#7aa7ff', icon: '<svg viewBox="0 0 24 24"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>' },
  { id: 'videos', name: 'Videos', k: '#ff9f43', icon: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.500v5l4.500-2.500z"/></svg>' }, // finished videos in a few folders (server/library.mjs)
  { id: 'links', name: 'Links', k: '#9aa3ad', icon: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>' },
];
const ago = t => {
  if (!t) return '';
  const m = (Date.now() - t) / 6e4;
  return m < 1 ? 'now' : m < 60 ? Math.round(m) + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd';
};
const dayWord = t => { const d = Math.floor((Date.now() - t) / 864e5); return d < 1 ? 'Today' : d < 2 ? 'Yesterday' : d < 7 ? d + ' days ago' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
// when a card came in: "2:14 PM" today, "Yesterday 4:10 PM", "Mon 9:02 AM" this week, then "Dec 3"
const stampOf = t => { if (!t) return ''; const d = new Date(t), tm = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), sod = new Date().setHours(0, 0, 0, 0);
  return t >= sod ? tm : t >= sod - 864e5 ? 'Yesterday ' + tm : t >= sod - 6 * 864e5 ? d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + tm : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
const agoOf = t => { const m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };
const STALE_MS = 3 * 864e5;
const clean = t => String(t || '').replace(/^\s*(🟢|🟡|🟠|⏸️?|🔴|🚨|🔥|✅|🔵)\s*/u, '');
// a leading emoji is a chat's or folder's icon: it goes in the round badge, not in the name
const EMO = /^\s*((?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*))\s*/u;
const splitE = t => { t = clean(t); const m = t.match(EMO); return m ? [m[1], t.slice(m[0].length)] : ['', t]; };
const emoEl = e => `<span class="emo${e.startsWith('📁') ? ' gray' : ''}">${e}</span>`;
const chatEmoji = c => splitE(c.title)[0] || (c.kind === 'ceo' ? '🧭' : '');
const isWaiting = c => !!(c.waiting || c.blocked || c.l === 'you');
const isGoing = c => !isWaiting(c) && !c.done && (c.status !== 'idle' || c.l === 'work' || c.l === 'going');
// stopped and not marked done: it's waiting for the owner's next word (yellow, open circle). Managers and the old-chats folder stay plain.
// HQ Fixes is a standing desk, not a job: its own look at the top of its group, always ready, never in Done (the owner 12-17)
const isDesk = c => /^\W*HQ Fixes$/u.test(String(c.title || '').trim());
const isStill = c => !c.done && !c.desk && !isWaiting(c) && !isGoing(c) && c.kind !== 'ceo' && c.project !== 'ceo' && c.project !== 'earlier-chats';
// a folder with no manager: the chat its other chats report to is shown as the manager (ring, on top), same rule as the server, so it works before HQ restarts (the owner 12-13: GENERAL)
const mgrAdopt = list => { const bare = t => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '').trim().toLowerCase();
  for (const proj of new Set(list.map(c => c.project))) {
    if (!proj || proj === 'ceo' || list.some(c => c.project === proj && c.kind === 'ceo')) continue;
    const here = list.filter(c => c.project === proj), best = here.map(c => ({ c, k: here.filter(x => x !== c && x.reportsTo && bare(x.reportsTo) === bare(c.name || c.title)).length })).filter(x => x.k).sort((x, y) => y.k - x.k)[0];
    if (best) { best.c.kind = 'ceo'; best.c.name ||= String(best.c.title || '').replace(/^[^\p{L}\p{N}]+/u, '').trim(); best.c.reportsTo = ''; }
  } return list; };
const norm = list => mgrAdopt(list.map(c => isDesk(c) ? { ...c, desk: true, wasDone: !!c.done, done: false } : ({ ...c, done: !!(c.done || /^\s*✅/u.test(c.title || '') || (/^\s*🔁/u.test(c.title || '') && c.status === 'idle' && !c.waiting && !c.blocked && !c.bg && c.l !== 'work')) }))); // a scheduled run that has stopped is finished
// the owner 12-23: a reply that landed while he was on Decisions, a page or another app never got a dot, because the last chat opened counted as read the whole time.
// A chat is only being read while it is on screen: the chats view, this chat open, and HQ in front.
let winAway = false;
const lookingAt = c => view === 'chats' && S.current?.id === c.id && !document.hidden && !winAway;
const backAt = () => { const c = S.current && S.chats?.find(x => x.id === S.current.id); if (c && lookingAt(c)) { seen[c.id] = Date.now(); saveSeen(); } try { renderSide(); renderRail(); } catch {} };
addEventListener('blur', () => setTimeout(() => { winAway = document.activeElement?.tagName !== 'IFRAME'; }, 0)); /* a click into a page inside HQ is not leaving */ addEventListener('focus', () => { winAway = false; backAt(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) winAway = !document.hasFocus(); backAt(); });
const isUnread = c => !firstRun && !lookingAt(c) && c.updatedAt > Math.max(seen[c.id] || 0, (c.lseen || 0) + 2000) && (seen[c.id] === 0 || isWaiting(c) || repliedYou(c)); // Mark unread (seen 0) still shows
const ceoChat = () => S.chats.find(c => c.project === 'ceo' && c.kind === 'ceo');
const namesOf = c => [c.name, c.fullName, (c.fullName || '').match(/\((.*?)\)/)?.[1], clean(c.title)].filter(Boolean).map(s => s.toLowerCase().trim());
// folder look: icon + color per project (sections.json can override with "icon" and "color")
const FOLDER_LOOK = new Proxy({}, { get: (_, k) => S.home?.looks?.[k] });
ICONS.home = '<svg viewBox="0 0 24 24"><path d="M4 11l8-6 8 6v9H4z"/><path d="M10 20v-5h4v5"/></svg>';
ICONS.flag = '<svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>';
const secOf = id => S.sections.find(s => s.id === id) || S.sections[0];
const secProjects = s => (s?.folders || []).map(f => f.project);
const secOfProject = pid => S.sections.find(s => secProjects(s).includes(pid));

// plain-English tool labels
const short = (s, n = 70) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const base = p => String(p || '').split('/').pop();
function toolLabel(name, i = {}) {
  switch (name) {
    case 'Bash': return `Ran ${short(i.description || i.command)}`;
    case 'Read': return `Read ${base(i.file_path)}`;
    case 'Edit': case 'MultiEdit': return `Edited ${base(i.file_path)}`;
    case 'Write': return `Wrote ${base(i.file_path)}`;
    case 'Grep': return `Searched for "${short(i.pattern, 40)}"`;
    case 'Glob': return `Looked for ${short(i.pattern, 40)}`;
    case 'WebFetch': return `Read a page: ${short(i.url, 50)}`;
    case 'WebSearch': return `Searched the web: ${short(i.query, 50)}`;
    case 'Task': case 'Agent': return `Sent a helper: ${short(i.description, 50)}`;
    case 'AskUserQuestion': return 'Asked you a question';
    default: return `Used ${(name.startsWith('mcp__') ? name.slice(name.lastIndexOf('__') + 2) : name).replace(/[_-]/g, ' ')}`;
  }
}
function wantsTo(name, i = {}) {
  if (name === 'Bash') { const c = String(i.command || ''); return /(^|[;&|(`]\s*|\b(?:sudo|xargs|exec|then|do) )(?:rm|rmdir|trash|unlink)\b|\.Trash|-delete\b|rmtree|os\.remove/m.test(c) ? 'Wants to delete some files' : /\brm\b|trash|delete/i.test(c) ? `Check first, mentions deleting: ${short(i.description || c, 60)}` : `Wants to run: ${short(i.description || c, 60)}`; }
  if (['Edit', 'Write', 'MultiEdit'].includes(name)) return `Wants to change ${base(i.file_path)}`;
  return 'Wants to ' + toolLabel(name, i).replace(/^Used /, 'use ').replace(/^(\w)/, m => m.toLowerCase());
}
const HIDDEN_TOOLS = /^mcp__ccd_(turn|session|view|sidebar)__|^(TodoWrite|ToolSearch|ReadNotifications)$/;
const askTitle = (tool, i) => tool === 'Bash' ? 'Run this command?' : ['Edit', 'Write', 'MultiEdit'].includes(tool) ? `Change ${base(i.file_path)}?` : `${toolLabel(tool, i)}?`;

// looking through another section keeps the chat you have open, and what you're typing, until you click a chat (the owner 12-17)
// lookAt = that chat: opening it again by itself (a reload, HQ coming back) doesn't pull the list back to the chat's own section
let lookAt = store.get('hq.look') || '';
const setLook = id => { if (lookAt !== id) store.set('hq.look', lookAt = id); };
function pickSec(id) {
  if (id !== sec && typeof gsGuard === 'function') return gsGuard(id, () => pickSec2(id));
  pickSec2(id);
}
function pickSec2(id) {
  sec = id; store.set('hq.sec', sec);
  if (isPhone() || !S.current) { go(''); render(); return; }
  setLook(S.current.id);
  if (view === 'chats') { renderRail(); renderSide(); } else go('#/c/' + S.current.id);
}

// ---------- rail ----------
function renderRail() {
  $('#secs').innerHTML = S.sections.filter(s => s.id === sec || !(PR.secHidden || []).includes(s.id)).map(s => {
    const n = S.chats.filter(c => secProjects(s).includes(c.project) && !c.archived && !c.done && (isWaiting(c) || isUnread(c))).length; // waiting on you or answered you; finished chats and stopped routines don't count (the owner 12-23)
    const col = PR.buttonsSectionColor ? secColor(s) : '';
    return `<button class="tile ${s.id === sec && view === 'chats' ? 'on' : ''}" data-s="${s.id}" title="${esc(s.name)}"${col ? ` style="--blue:${col}"` : ''}>${ICONS[s.icon] || ICONS.grid}${n ? `<b>${n}</b>` : ''}</button>`;
  }).join('');
  $$('#secs .tile').forEach(b => b.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); popList(b, b.title, [['logo', 'Change its logo']], () => sectionLogos(b.dataset.s)); });
  $$('#secs .tile').forEach(b => { b.onmousedown = e => { if (!e.button) e.preventDefault(); }; b.onclick = () => pickSec(b.dataset.s); }); // mousedown: your cursor stays in what you were typing
  $$('#rail .rb[data-view]').forEach(b => { b.classList.toggle('on', b.dataset.view === view && !(view === 'pages' && pageOpen?.id === 'product')); b.hidden = (PR.railHidden || []).includes(b.dataset.view); });
  // no count on the Chats button: the owner 12-23 said it was overboard
  const pp = productPage(); $('#prod').hidden = !pp; if (pp) { $('#prod').title = pp.title + ': the client version, with your data'; $('#prod span').textContent = 'Client'; $('#prod').classList.toggle('on', view === 'pages' && pageOpen?.id === 'product'); }
  $('#speak').hidden = (PR.railHidden || []).includes('speak'); if ((PR.railHidden || []).includes('client')) $('#prod').hidden = true;
  $('#aprail').hidden = true; // Autopilot sits up top beside Goals now (the owner 12-23: the bar was too crowded)
  $('#fbk').hidden = (PR.railHidden || []).includes('feedback');
  railArrange();
  renderStabs();
  if (typeof GS !== 'undefined' && GS?.st) gsPaint();
  setTimeout(lensHome, 0);
}
// the rail's buttons go in the order dragged in Sidebar & keys; Chats stays first unless "Chats at the top" is off (the owner 12-22)
const RAILX = { chats: ['.rb[data-view=chats]'], decisions: ['.rb[data-view=decisions]'], stabs: ['#stabs', '#newtab'], gap: ['.grow', '.sep.low'], pages: ['.rb[data-view=pages]'], team: ['.rb[data-view=team]'], tools: ['.rb[data-view=tools]'], skills: ['.rb[data-view=skills]'], network: ['.rb[data-view=network]'], apps: ['.rb[data-view=apps]'], client: ['#prod'], feedback: ['#fbk'] };
const railOrder = () => { let o = (PR.railOrder || []).filter((k, i, l) => k in RAILX && l.indexOf(k) === i); for (const k of Object.keys(RAILX)) if (!o.includes(k)) o.splice(Object.keys(RAILX).indexOf(k), 0, k); return PR.chatsTop !== false ? ['chats', ...o.filter(k => k !== 'chats')] : o; };
function railArrange() {
  const r = $('#rail'), end = $('#railphone'); if (!r || !end) return;
  const want = railOrder().flatMap(k => RAILX[k].map(s => r.querySelector(':scope > ' + s))).filter(Boolean);
  const now = [...r.children].filter(x => want.includes(x));
  if (now.every((x, i) => x === want[i])) return;
  for (const x of want) r.insertBefore(x, end);
}
// press and drag to reorder: the list moves under your finger as you go, and the new order is saved on letting go.
// Pointer based, so it works the same in the Mac app, Chrome and on a touch screen (the old drag and drop was jumpy, the owner 12-22)
let sortJustDragged = 0;
function pSort(box, sel, done, opt = {}) {
  if (!box) return;
  box.addEventListener('pointerdown', e => {
    if (e.button) return;
    const it = e.target.closest(sel); if (!it || !box.contains(it) || it.matches('.pin')) return;
    // a name box that isn't being typed in drags the row; a plain tap on it still opens it for typing (the owner 12-22: grabbing a name selected text instead)
    const inp = e.target.closest('input'); let tapIn = null;
    if (inp && it.contains(inp) && document.activeElement !== inp) { e.preventDefault(); tapIn = inp; }
    else if (e.target.closest('input, button:not(.grip), select, textarea') && !e.target.closest('.grip')) { if (!opt.handleAny) return; }
    const x0 = e.clientX, y0 = e.clientY; let on = false, over = null;
    const items = () => [...box.querySelectorAll(sel)].filter(x => !x.matches('.pin'));
    const move = ev => {
      if (!on) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return; on = true; it.classList.add('dragging'); box.classList.add('sorting'); document.body.style.userSelect = 'none'; try { getSelection().removeAllRanges(); hideTip(); } catch {} }
      ev.preventDefault();
      const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(sel);
      if (!t || t === it || !box.contains(t) || t.matches('.pin')) return;
      const l = items(), a = l.indexOf(it), b = l.indexOf(t); if (b < 0) return;
      const rc = t.getBoundingClientRect(), same = Math.abs(it.getBoundingClientRect().left - rc.left) < 6, past = opt.axis === 'y' && same ? ev.clientY > rc.top + rc.height / 2 : a < b; // across columns it takes that row's place
      t.parentElement.insertBefore(it, past ? t.nextSibling : t); over = t;
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      document.body.style.userSelect = ''; box.classList.remove('sorting'); it.classList.remove('dragging');
      if (on) { sortJustDragged = Date.now(); done(items(), it, over); }
      else if (tapIn) { tapIn.focus(); const n = tapIn.value.length; try { tapIn.setSelectionRange(n, n); } catch {} }
    };
    addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
}
addEventListener('click', e => { if (Date.now() - sortJustDragged < 350) { e.preventDefault(); e.stopPropagation(); } }, true); // letting go after a drag is not a tap
// drag a section's button up or down on the rail itself to move it; hidden sections keep their place
pSort($('#secs'), '.tile', l => { const ids = l.map(b => b.dataset.s), q = S.sections.filter(s => ids.includes(s.id)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); saveSections(S.sections.map(s => ids.includes(s.id) ? q.shift() : s)); }, { handleAny: true, axis: 'y' });
function secColor(s) { const i = S.sections.indexOf(s), pal = (typeof PALETTES !== 'undefined' && PALETTES[PR.sectionPalette]) || ['#3cc5f7']; return PR.sectionColors?.[s.id] || pal[Math.max(0, i) % pal.length]; }

// ---------- a section's own tabs, under Chats on the left ----------
const TABI = '<svg viewBox="0 0 24 24"><rect x="3.500" y="4.500" width="17" height="15" rx="1.500"/><path d="M3.500 9h17M6.500 6.800h.01M9 6.800h.01"/></svg>';
let RTABS = null, STAB = jget('hq.stabs', {});
const tabsFor = id => { const x = secOf(id); return (RTABS || []).filter(t => t.area ? t.area === id || secProjects(x).includes(t.area) : id === S.sections[0]?.id); };
function stabList() {
  const mine = STAB[sec] || {}, own = tabsFor(sec).filter(t => t.rail !== false).map(t => ({ key: 'tab:' + t.id, name: t.name }));
  const brief = sec === S.sections[0]?.id ? S.pages.filter(p => p.id === 'f:status/daily-briefing.html').map(p => ({ key: p.id, name: 'Briefing' })) : []; // the owner 12-23: the briefing takes the old Dashboard's spot
  const add = (mine.add || []).map(k => k.startsWith('tab:') ? { key: k, name: RTABS?.find(t => 'tab:' + t.id === k)?.name } : { key: k, name: S.pages.find(p => p.id === k)?.title }).filter(x => x.name);
  const rv = (RTABS || []).map(t => ({ key: 'tab:' + t.id, name: t.name })).filter(isRevTab); // Review is in every section, right under Decisions (the owner 12-16: it only showed in Ventures)
  return [...rv, ...brief, ...own, ...add].filter((x, i, l) => !(mine.hide || []).includes(x.key) && l.findIndex(y => y.key === x.key) === i);
}
const stabSave = (key, on) => { const m = STAB[sec] ||= {}; m.add = (m.add || []).filter(x => x !== key); m.hide = (m.hide || []).filter(x => x !== key); (on ? m.add : m.hide).push(key); store.set('hq.stabs', JSON.stringify(STAB)); renderRail(); };
function openStab(x) {
  const tab = x.key.startsWith('tab:'), id = x.key.slice(4), p = tab ? { id: x.key, title: x.name, url: '/tab/' + encodeURIComponent(id), phoneUrl: '/tab/' + encodeURIComponent(id), link: false, kind: 'status', at: Date.now(), from: '' } : S.pages.find(y => y.id === x.key);
  if (!p) return; if (view !== 'pages') go('#/pages'); setTimeout(() => { openPage(p); renderRail(); }, 40);
}
function renderStabs() {
  const el = $('#stabs'); if (!el) return;
  if (!RTABS) { RTABS = []; fetch('/api/tabs').then(r => r.json()).then(t => { RTABS = t.tabs || t || []; renderRail(); }).catch(() => {}); }
  const list = stabList(), cur = view === 'pages' && pageOpen?.id;
  el.innerHTML = list.map((x, i) => `<button class="rb${cur === x.key ? ' on' : ''}" data-i="${i}" title="${esc(x.name)}">${TABI}<span>${esc(x.name)}</span>${isRevTab(x) ? `<b class="rbn rvn stabrv"${RVW ? '' : ' hidden'}>${revTxt()}</b>` : ''}</button>`).join('');
  if (list.some(x => x.key === cur)) $('#rail .rb[data-view=pages]').classList.remove('on');
  el.querySelectorAll('.rb').forEach(b => { const x = list[+b.dataset.i]; b.onclick = () => isRevTab(x) ? openRevTab() : openStab(x);
    b.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); popList(b, x.name, [['gone', 'Take off this section']], () => stabSave(x.key, false)); }; });
  try { railDec(); } catch {} // the first paint runs before the Decisions code is ready
}
function popList(btn, title, items, pick) {
  if ($('#pick')) return closePick(); hideTip();
  const r = btn.getBoundingClientRect(), m = document.createElement('div'); m.id = 'pick'; m.className = 'down';
  m.innerHTML = `<div class="pkh">${esc(title)}</div>` + items.map(([k, n]) => `<button class="pki" data-k="${esc(k)}"><span>${esc(n)}</span></button>`).join('');
  document.body.appendChild(m); m.style.width = '250px'; m.style.maxHeight = '60vh'; m.style.overflowY = 'auto'; const beside = r.right + 266 <= innerWidth; // no room beside it (the phone): under it, or over it near the bottom
  m.style.left = (beside ? r.right + 8 : Math.max(8, Math.min(r.left + 24, innerWidth - 258))) + 'px'; m.style.top = Math.max(8, beside ? Math.min(r.top, innerHeight - m.offsetHeight - 8) : r.bottom + 6 + m.offsetHeight > innerHeight - 30 ? r.top - m.offsetHeight - 6 : r.bottom + 6) + 'px';
  requestAnimationFrame(() => m.classList.add('show'));
  m.onclick = ev => { const k = ev.target.closest('.pki')?.dataset.k; if (k == null) return; closePick(); pick(k); };
}
$('#newtab').onclick = e => {
  e.stopPropagation(); const on = new Set(stabList().map(x => x.key));
  const items = [['new', 'Make a new one…'], ...(RTABS || []).map(t => ['tab:' + t.id, t.name]), ...S.pages.filter(p => !p.hidden && !p.link && !p.id.startsWith('week:')).map(p => [p.id, p.title])].filter(([k]) => !on.has(k));
  popList(e.currentTarget, 'Add a tab to ' + secOf(sec).name, items, k => { if (k !== 'new') return stabSave(k, true); go(''); setTimeout(() => { input.value = `Make me a new HQ page for ${secOf(sec).name}: `; input.focus(); }, 80); });
};
$('#railphone').onclick = () => go('#/settings/phone');

// ---------- side: CEO, folders, managers, chats ----------
function row(c, cls = '') {
  const b = document.createElement('button');
  const wait = isWaiting(c) && !c.done, un = isUnread(c), work = (c.status !== 'idle' && !c.waiting) || c.l === 'work', going = !work && isGoing(c), still = isStill(c);
  b.className = `row1 ${cls}${S.current?.id === c.id ? ' on' : ''}${wait ? ' wait' : ''}${un ? ' unread' : ''}${c.done ? ' donec' : ''}`;
  const dot = c.done ? 'done' : (work || going) && un ? 'unread' : work ? 'work' : going ? 'go' : wait ? (un && !cls.includes('mgr') ? 'unread' : 'ask') : un ? 'unread' : still ? 'wait' : 'none';
  const mark = dot === 'done' ? '<span class="st2 ok"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>' : dot === 'work' ? '<span class="st2 wave"><i></i><i></i><i></i><i></i></span>' : `<span class="dot ${dot}"></span>`;
  if (work) b.classList.add('working'); if (work || going) b.classList.add('going'); if (still) b.classList.add('still');
  if (c.mark && !c.done) b.classList.add('mk-' + c.mark); // Urgent / Low from the chat sheet: urgent gets a red dot, low goes quiet
  const mgr = cls.includes('mgr'), isCeo = cls.includes('ceo'), [em, nm] = splitE(c.title);
  const desk = cls.includes('desk'), lead = desk ? `<span class="deski">${emoEl(em || '🔧')}</span>` : isCeo ? `<span class="crowni">${ICONS.crown}</span>` : mgr ? `<span class="badge">${emoEl(em || '🧭')}</span>` : '';
  const sub = desk ? `<small>${wait ? 'Has a question for you' : work ? 'Working on a fix' : 'Changes to HQ go here'}</small>` : mgr && wait ? `<small>${esc(c.waiting || !c.blocked ? 'Has a question for you' : short(c.blocked, 60))}</small>` : '';
  b.innerHTML = `${mark}${lead}<span class="t">${esc(isCeo ? 'CEO' : mgr || desk ? nm : clean(c.title))}${sub}</span>${c._kids ? `<span class="kf${foldedG.has('kids:' + c.id) ? ' shut' : ''}" title="${foldedG.has('kids:' + c.id) ? 'Show' : 'Fold'} its chats"><svg viewBox="0 0 24 24"><path d="${foldedG.has('kids:' + c.id) ? 'M9 6l6 6-6 6' : 'M6 9l6 6 6-6'}"/></svg>${c._kids}</span>` : ''}${wait ? '<span class="wtag" title="It asked you something and you have not answered yet">Waiting</span>' : un && !work && !c.done && !desk ? '<span class="ntag" title="It answered since you last looked">New reply</span>' : ''}<span class="tm">${ago(c.updatedAt)}</span>`; // stays after you look, till it is answered (the owner 12-20)
  const kf = b.querySelector('.kf'); if (kf) kf.onclick = e => { e.stopPropagation(); const k = 'kids:' + c.id; foldedG.has(k) ? foldedG.delete(k) : foldedG.add(k); store.set('hq.foldedG', JSON.stringify([...foldedG])); renderSide(); };
  b.title = clean(c.title) + (c.blocked ? `\nWaiting on you: ${c.blocked}` : '');
  b.onclick = () => openChat(c.id);
  b.dataset.chat = c.id;
  if (!isPhone()) dragChat(b, c, cls);
  return b;
}

// ---------- drag a chat in the sidebar (like LOYA) ----------
// top or bottom edge of a chat: put it just above or below (same group, same branch); middle: make it a branch of that chat;
// a group's header: move it into that group. Managers and the CEO stay put; they can still take chats.
const ORD = jget('hq.order', {}); // a copy of the order on this device, so it holds even before the Mac's HQ has restarted
const ordOf = c => c.order ?? ORD[c.id];
const ordCmp = (a, b) => { const x = ordOf(a), y = ordOf(b); return x == null && y == null ? 0 : x == null ? -1 : y == null ? 1 : x - y; };
let dragC = null;
const DZ = ['dropin', 'dropb', 'dropa'];
const dropOffAll = () => document.querySelectorAll('.dropin,.dropb,.dropa').forEach(x => DZ.forEach(k => x.classList.toggle(k, false)));
const parentOf = c => { const k = (c.reportsTo || '').toLowerCase(); return k ? S.chats.find(p => p !== c && !p.archived && p.project === c.project && namesOf(p).includes(k)) || null : null; };
const below = (c, out = new Set()) => { branch(c, S.chats.filter(x => !x.archived)).forEach(k => { if (!out.has(k)) { out.add(k); below(k, out); } }); return out; };
const groupName = id => (S.sections || []).flatMap(s => s.folders || []).find(f => f.project === id)?.name || id;
function dragChat(b, c, cls) { b._dc = { c, boss: cls.includes('mgr') || cls.includes('ceo') || c.kind === 'ceo' }; }
function dropGroup(h, project) { if (project && project !== '__pins') h._grp = project; }
// where a dragged chat lands on a row: above, below, or inside it (as a branch); managers only take chats inside
function chatZone(b, m, y) {
  const { c, boss } = b._dc || {}; if (!c || c === m || below(m).has(c)) return '';
  const r = b.getBoundingClientRect(), f = (y - r.top) / r.height; return boss ? 'dropin' : f < .28 ? 'dropb' : f > .72 ? 'dropa' : 'dropin';
}
async function chatDrop(b, m, z) {
  const c = b._dc.c;
  if (z === 'dropin') return moveChat(m, c.project, c.id, `Now a branch of ${clean(c.title)}`);
  const p = parentOf(c), sibs = [...document.querySelectorAll('#list .row1[data-chat]')].map(x => S.chats.find(k => k.id === x.dataset.chat)).filter(k => k && k !== m && k.project === c.project && parentOf(k) === p);
  const ids = [...new Set(sibs.map(k => k.id))]; ids.splice(ids.indexOf(c.id) + (z === 'dropa' ? 1 : 0), 0, m.id);
  await moveChat(m, c.project, p ? p.id : '', null, ids);
}
// press and drag in the chat list, pointer based: the Mac app's window drops the browser's own drag and drop,
// so chats wouldn't move there; folders drag too, to reorder them (the owner 12-23: "unable to drag and reorder chats/folders")
let listJustDragged = 0;
function listDragInit() {
  const box = $('#list'); if (!box || box._ld) return; box._ld = 1;
  box.addEventListener('click', e => { if (Date.now() - listJustDragged < 400) { e.preventDefault(); e.stopPropagation(); } }, true);
  box.addEventListener('pointerdown', e => {
    if (e.button || e.pointerType === 'touch') return; // touch scrolls the list; the phone moves chats from the chat's sheet
    const row = e.target.closest('#list .row1[data-chat]'), fh = !row && e.target.closest('#list .fhead');
    if (e.target.closest('input, textarea, select, .car, .mgrfold, .kidfold')) return;
    let m = null, gp = '';
    if (row) { if (!row._dc || row._dc.boss) return; m = row._dc.c; } else if (fh && fh._grp) gp = fh._grp; else return;
    const src = row || fh, x0 = e.clientX, y0 = e.clientY; let on = false, tgt = null, z = '';
    const clear = () => { dropOffAll(); document.querySelectorAll('#list .fhead.dropb, #list .fhead.dropa').forEach(x => x.classList.remove('dropb', 'dropa')); };
    const move = ev => {
      if (!on) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return; on = true; src.classList.add('dragging'); document.body.style.userSelect = 'none'; document.body.style.cursor = 'grabbing'; try { getSelection().removeAllRanges(); hideTip(); } catch {} }
      ev.preventDefault();
      const el = document.elementFromPoint(ev.clientX, ev.clientY), r2 = el?.closest('#list .row1[data-chat]'), h2 = el?.closest('#list .fhead');
      let t = null, nz = '';
      if (m) { if (r2 && r2._dc) { nz = chatZone(r2, m, ev.clientY); t = nz ? r2 : null; } else if (h2 && h2._grp) { t = h2; nz = 'dropin'; } }
      else if (h2 && h2._grp && h2 !== fh) { const rc = h2.getBoundingClientRect(); t = h2; nz = ev.clientY < rc.top + rc.height / 2 ? 'dropb' : 'dropa'; }
      if (t === tgt && nz === z) return; clear(); tgt = t; z = nz; if (t && z) t.classList.add(z);
    };
    const up = async () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      document.body.style.userSelect = ''; document.body.style.cursor = ''; src.classList.remove('dragging'); clear();
      if (!on) return; listJustDragged = Date.now(); if (!tgt || !z) return;
      if (m && tgt._dc) return chatDrop(tgt, m, z);
      if (m) return moveChat(m, tgt._grp, '', `Moved to ${clean(groupName(tgt._grp))}`);
      const s = S.sections.find(x => x.folders?.some(f => f.project === gp)); if (!s || !s.folders.some(f => f.project === tgt._grp)) return toast('Folders move within their own section');
      const fl = s.folders.filter(f => f.project !== gp), i = fl.findIndex(f => f.project === tgt._grp); fl.splice(i + (z === 'dropa' ? 1 : 0), 0, s.folders.find(f => f.project === gp)); s.folders = fl;
      renderSide(); try { await saveSet({ sections: S.sections }, true); } catch { toast("Can't reach your Mac. Try again in a moment.", 3500); }
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
}
async function moveChat(m, project, parentId, say, ids) {
  if (m.project !== project) { const r = await post('/api/move', { chatId: m.id, project }); if (r?.error) return toast(r.error); m.project = project; }
  if ((parentOf(m)?.id || '') !== (parentId || '') || (!parentId && m.reportsTo)) { const r = await post('/api/parent', { chatId: m.id, parentId }); if (r?.error) return toast(r.error); if (r?.reportsTo != null) m.reportsTo = r.reportsTo; }
  if (ids) { ids.forEach((id, i) => { ORD[id] = i; const k = S.chats.find(x => x.id === id); if (k) k.order = i; }); store.set('hq.order', JSON.stringify(ORD)); post('/api/order', { chatId: m.id, ids }).catch(() => {}); }
  renderSide(); if (say) toast(say);
}

// Branch tree: each chat shows the chats that report to it, indented on a line, with Waiting first and Done folded.
const openDone = new Set(), moreG = new Set();
const foldedG = new Set((() => { try { return JSON.parse(store.get('hq.foldedG') || '[]'); } catch { return []; } })());
function branch(parent, pool, keyBase) {
  const keys = namesOf(parent);
  const kids = pool.filter(c => c !== parent && c.reportsTo && keys.includes(c.reportsTo.toLowerCase()));
  return kids;
}
function renderBranch(kids, pool, key, used, plain) {
  const box = document.createElement('div'); box.className = 'branch';
  let waiting = kids.filter(c => (isWaiting(c) || isStill(c)) && !c.done).sort((a, b) => (isWaiting(b) ? 1 : 0) - (isWaiting(a) ? 1 : 0) || (isUnread(b) ? 1 : 0) - (isUnread(a) ? 1 : 0) || b.updatedAt - a.updatedAt), working = kids.filter(isGoing), live = kids.filter(c => !isWaiting(c) && !isStill(c) && !c.done && !isGoing(c));
  const done = kids.filter(c => c.done);
  if (PR.sort === 'az') { live = [...working, ...waiting, ...live].sort((a, b) => clean(a.title).localeCompare(clean(b.title))); waiting = []; working = []; }
  waiting.sort(ordCmp); working.sort(ordCmp); live.sort(ordCmp); // the order you dragged them into
  if (PR.pinnedTop !== false) live.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  const add = c => {
    if (used.has(c.id)) return; used.add(c.id);
    const item = document.createElement('div'); item.className = 'leaf';
    item.appendChild(row(c, 'job'));
    const sub = branch(c, pool).filter(x => !used.has(x.id));
    if (sub.length) item.appendChild(renderBranch(sub, pool, key + '>' + c.id, used));
    box.appendChild(item);
  };
  const hold = c => { used.add(c.id); branch(c, pool).filter(x => !used.has(x.id)).forEach(hold); }; // folded away, but accounted for, so it isn't listed again below
  const group = (list, name, cls, k) => {
    if (!list.length) return; if (plain) return list.forEach(add);
    const shut = foldedG.has(key + k), l = document.createElement('button'); l.className = `wlabel leaf ${cls}`;
    l.innerHTML = `<i></i>${name} <span>${list.length}</span> <em>${shut ? '›' : '⌄'}</em>`;
    l.onclick = () => { shut ? foldedG.delete(key + k) : foldedG.add(key + k); store.set('hq.foldedG', JSON.stringify([...foldedG])); renderSide(); };
    box.appendChild(l); const cut = !shut && list.length > 9 && !moreG.has(key + k) ? 8 : list.length;
    list.forEach((c, i) => (shut || i >= cut ? hold : add)(c));
    if (cut < list.length) { const m = document.createElement('button'); m.className = 'gmore leaf'; m.textContent = `+${list.length - cut} more`; m.onclick = () => { moreG.add(key + k); renderSide(); }; box.appendChild(m); }
  };
  group(working, 'WORKING', 'wk', ':w');
  group(waiting, 'WAITING', 'wy', ':q');
  live.forEach(add);
  if (done.length) {
    const on = openDone.has(key);
    const d = document.createElement('button'); d.className = 'dlabel leaf'; d.innerHTML = `<i></i>DONE <span>${done.length}</span><svg viewBox="0 0 24 24" class="${on ? 'op' : ''}"><path d="M9 6l6 6-6 6"/></svg>`;
    d.onclick = () => { on ? openDone.delete(key) : openDone.add(key); renderSide(); };
    box.appendChild(d);
    if (on) done.forEach(add); else done.forEach(hold);
  }
  return box;
}

// phone: Chats | Routines at the top of the list, and the week report card under them
let sideTab = 'chats', ROUT = [];
const loadRoutines = () => fetch('/api/routines').then(r => r.json()).then(l => { ROUT = Array.isArray(l) ? l : []; $('#nrout').textContent = ROUT.length; $('#rtopen').hidden = !ROUT.length; if (sideTab === 'routines') renderSide(); }).catch(() => {});
function renderRoutines(nav) {
  if (!ROUT.length) { nav.innerHTML = '<div class="empty1">No routines yet.</div>'; return; }
  for (const r of ROUT) { const b = document.createElement('button'); b.className = 'rtrow'; b.innerHTML = `<span class="rti"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/></svg></span><span class="rtt"><b>${esc(r.name)}</b><small>${esc(r.when)}</small></span><span class="tm">${r.last ? ago(r.last) : ''}</span>`;
    b.onclick = () => openRoutines(r.id); nav.appendChild(b); }
}
// Routines, like LOYA: every job on a clock, what comes next, its past runs, on/off and Run now
// a week or more away says the date (Jan 1), not a weekday that reads as this week
const soon = t => { const d = new Date(t), m = Math.round((t - Date.now()) / 6e4), day = d.toDateString() === new Date().toDateString() ? '' : d.toLocaleDateString('en-US', Math.abs(t - Date.now()) > 6 * 864e5 ? { month: 'short', day: 'numeric' } : { weekday: 'short' }) + ' '; return `${day}${clock(t)}${m > 0 && m < 720 ? ` · in ${m < 60 ? m + ' min' : Math.round(m / 60) + ' h'}` : ''}`; };
async function openRoutines(openId) {
  const d = await fetch('/api/routines/full').then(r => r.json()).catch(() => null);
  if (!d?.routines) return toast('Restart HQ once to see this');
  const open = new Set([openId, ...[...$$('#modal .rtd[open]')].map(x => x.dataset.id)]);
  const m = modal(`<div class="mh"><h3>Routines</h3><button class="mx" title="Close">×</button></div>
    ${d.alarms.length ? `<div class="rth">Coming up</div>${d.alarms.map(a => `<button class="rta" data-chat2="${esc(a.chatId)}"><em>${esc(soon(a.at))}</em><span><b>${esc(a.toName || 'A chat')}</b> ${esc(a.text)}</span></button>`).join('')}<div class="rth">Jobs</div>` : ''}
    ${d.routines.map(r => `<details class="rtd${r.on ? '' : ' off'}" data-id="${esc(r.id)}"${open.has(r.id) ? ' open' : ''}><summary><span><b>${esc(r.name)}</b><small>${esc(r.when)}${r.next ? ` · next ${esc(soon(r.next))}` : ''}</small></span><button class="rtsw${r.on ? ' on' : ''}" role="switch" aria-checked="${r.on}" title="${r.on ? 'On. Tap to turn off' : 'Off. Tap to turn on'}"></button></summary>
      <div class="rtb">${r.on ? '<button class="rtrun">Run now</button>' : ''}<pre>${esc(r.job)}</pre>${r.runs.length ? r.runs.map(x => `<button class="rta" data-chat2="${esc(x.chatId)}"><em>${esc(soon(x.at))}</em><span>${x.state ? `<b>${x.state === 'working' ? 'Working' : 'Needs you'}</b> ` : ''}${esc(x.said || 'Open the run')}</span></button>`).join('') : '<p class="sub2">No runs in HQ yet.</p>'}</div></details>`).join('') || '<p class="sub2">No routines yet. Ask any chat to make one.</p>'}`, 'wide rtm');
  m.querySelector('.mx').onclick = closeModal;
  m.querySelectorAll('[data-chat2]').forEach(b => b.onclick = () => { closeModal(); openChat(b.dataset.chat2); });
  const act = async (el, op) => { const id = el.closest('.rtd').dataset.id, r = await post('/api/routine', { id, op }).catch(() => null); if (!r || r.error) return toast(r?.error || "Can't reach your Mac", 3000); if (op === 'run') toast('Started'); loadRoutines(); openRoutines(id); };
  m.querySelectorAll('.rtsw').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); act(b, b.classList.contains('on') ? 'off' : 'on'); });
  m.querySelectorAll('.rtrun').forEach(b => b.onclick = () => { b.disabled = true; act(b, 'run'); });
}
$('#rtopen').onclick = () => openRoutines();
function renderWeekCard() {
  const el = $('#wkcard'), wk = (S.pages || []).filter(p => p.id.startsWith('week:') && !p.hidden).sort((a, b) => b.at - a.at)[0];
  el.hidden = !(isPhone() && wk && unseen(wk) && Date.now() - wk.at < 7 * 864e5); if (el.hidden) return;
  // hours first; the dollars ride along only when the week report has them and they fit without cutting off
  const em = el.querySelector('em'), hrs = wk.hours ? `${wk.hours} HOURS` : '';
  const fit = () => {
    em.textContent = wk.saved && hrs ? `${hrs} · $${wk.saved}` : hrs || (wk.saved ? `$${wk.saved} SAVED` : '');
    if (wk.saved && hrs && el.scrollWidth > el.clientWidth) em.textContent = hrs;
    if (wk.hours && el.scrollWidth > el.clientWidth) em.textContent = `${wk.hours} HRS`;  // small phones
  };
  fit();
  // drawn while the list is put away there is nothing to measure, and the long words stayed and pushed Open past the edge: measure again when it shows
  el._fit = fit; if (!el._fitOn) { el._fitOn = new ResizeObserver(() => el._fit()); el._fitOn.observe(el); }
  el.onclick = () => { $('#app').classList.remove('menu'); go('#/pages'); setTimeout(() => { openPage(wk); renderWeekCard(); }, 60); };
}
// All, Unread or Working: tap to go round (Mac; starts on All each time)
const FILTERS = { all: 'All', unread: 'Unread', working: 'Working' };
let listFilter = 'all';
$('#lfilter').onclick = () => { const k = Object.keys(FILTERS); listFilter = k[(k.indexOf(listFilter) + 1) % k.length]; renderSide(); };
const PINI = '<svg viewBox="0 0 24 24"><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3zM12 14v7"/></svg>';
// the chats you opened, newest first (the owner 12-23: swiped out of a chat to send a screenshot, then couldn't find which chat he had been in)
let VISITS = jget('hq.visits', []); if (!Array.isArray(VISITS)) VISITS = [];
function justIn(id) { VISITS = [{ id, at: Date.now() }, ...VISITS.filter(v => v.id !== id)].slice(0, 30); store.set('hq.visits', JSON.stringify(VISITS)); }
const visited = (skip, n) => VISITS.map(v => ({ ...v, c: S.chats.find(c => c.id === v.id) })).filter(v => v.c && v.id !== skip).slice(0, n);
function justInRow() {
  const vs = visited('', 4); if (!vs.length) return null;
  const d = document.createElement('div'); d.className = 'justin';
  d.innerHTML = `<span class="jil">Just in</span><div class="jis">${vs.map(v => `<button data-id="${esc(v.id)}" title="${esc(clean(v.c.title))}"><b>${esc(clean(v.c.title))}</b><small>${esc(agoOf(v.at))}</small></button>`).join('')}</div>`;
  d.querySelectorAll('button').forEach(b => b.onclick = () => openChat(b.dataset.id));
  return d;
}
// the owner 12-23: chats jumped under his finger. Every live update rebuilt the list and threw it back to the top, and a rebuild mid-tap
// swapped the row he was pressing. Now the list keeps its spot, and waits to redraw until the finger lifts.
let sideTouch = false, sidePend = false;
function renderSide() {
  if (sideTouch && isPhone() && window.event?.type !== 'click') { sidePend = true; return; } // a tap's own redraw (a fold) goes right away
  sidePend = false; const l = $('#list'), y = l ? l.scrollTop : 0;
  renderSide0();
  if (l && y && l.scrollTop !== y) l.scrollTop = y;
}
{ const l = $('#list'), lift = () => { clearTimeout(l._lt); l._lt = setTimeout(() => { sideTouch = false; if (sidePend) renderSide(); }, 450); }; // after the tap's click has landed on the row it was meant for
  if (l) { l.addEventListener('touchstart', () => { clearTimeout(l._lt); sideTouch = true; }, { passive: true }); l.addEventListener('touchend', lift, { passive: true }); l.addEventListener('touchcancel', lift, { passive: true }); } }
function renderSide0() {
  listDragInit();
  const s = secOf(sec); if (!s) return;
  $('#secname').textContent = isPhone() ? s.name : s.name.toUpperCase(); $('#secname').style.setProperty('--n', s.name.length); $('#secname').classList.toggle('fresh', S.chats.some(c => secProjects(s).includes(c.project) && isUnread(c)));
  const nav = $('#list'); nav.innerHTML = '';
  if (false) {
    const chips = document.createElement('div'); chips.className = 'secchips';
    chips.innerHTML = S.sections.map(x => { const n = S.chats.filter(c => secProjects(x).includes(c.project) && isWaiting(c) && !c.done).length; return `<button class="${x.id === sec ? 'on' : ''}" data-s="${x.id}">${ICONS[x.icon] || ''}${esc(x.name)}${n ? `<b>${n}</b>` : ''}</button>`; }).join('');
    chips.querySelectorAll('button').forEach(b => b.onclick = () => { sec = b.dataset.s; store.set('hq.sec', sec); renderSide(); renderRail(); });
    nav.appendChild(chips);
  }
  const ceo = ceoChat();
  const q = search.toLowerCase();
  const inSec = S.chats.filter(c => (secProjects(s).includes(c.project) || c.everywhere) && c !== ceo); // 'Show in every section' (the owner 12-11)
  $('#nchats').textContent = inSec.filter(c => !c.done).length;
  const unread = inSec.filter(c => isUnread(c) && !c.done && !c.archived); // only ones that show a blue dot (the owner 12-23)
  $('#nunread').textContent = unread.length;
  $('#readall').hidden = !unread.length && !isPhone(); $('#readall').classList.toggle('zero', !unread.length); $('#nchats2').textContent = $('#nchats').textContent;
  const doneN = inSec.filter(c => c.done).length; $('#ndone').textContent = doneN; $('#archall').hidden = !doneN && !isPhone(); $('#archall').classList.toggle('zero', !doneN); renderWeekCard();
  const decN = +($('#ndec')?.textContent || 0); $('#ndec2').textContent = decN || ''; $('#ndec2').hidden = !decN;
  if (sideTab === 'routines' && isPhone() && !q) return renderRoutines(nav);
  const lf = isPhone() || q ? 'all' : listFilter; $('#lfilter').textContent = FILTERS[listFilter]; $('#lfilter').classList.toggle('on', listFilter !== 'all');
  if (lf !== 'all') {
    const hit = inSec.concat(ceo ? [ceo] : []).filter(c => lf === 'unread' ? isUnread(c) : c.status !== 'idle' || c.l === 'work').sort((a, b) => b.updatedAt - a.updatedAt);
    for (const c of hit) nav.appendChild(row(c, 'job'));
    if (!hit.length) nav.innerHTML = `<div class="empty1">${lf === 'unread' ? 'Nothing unread here.' : 'No chat is working right now.'}</div>`;
    return;
  }
  if (isPhone() && !q) { const ji = justInRow(); if (ji) nav.appendChild(ji); }
  if (ceo && !q) nav.appendChild(row(ceo, 'ceo'));
  // a chat in the CEO's own spot (not a routine run) shows under the CEO row, so it is never only findable from 'Your asks are done' (the owner 12-18)
  const atCeo = ceo && !q && lf === 'all' ? S.chats.filter(c => c.project === 'ceo' && c !== ceo && c.kind !== 'ceo' && !c.archived && !/^\u{1F501}/u.test(c.title || '')) : [];
  if (atCeo.length) nav.appendChild(renderBranch(atCeo, atCeo, 'ceo:loose', new Set()));

  if (q) { // search: flat list
    for (const c of S.chats.filter(c => clean(c.title).toLowerCase().includes(q))) nav.appendChild(row(c, 'job'));
    if (!nav.children.length) nav.innerHTML = '<div class="empty1">Nothing matches.</div>';
    return;
  }
  // a pinned manager stays in its own group (pulling it out left the group with no manager, 12-15); its group goes to the top instead
  const ownGroup = c => c.kind === 'ceo' && s.folders.some(f => f.project === c.project);
  const pins = inSec.filter(c => c.pinned && !ownGroup(c) && !c.desk || (c.everywhere && !secProjects(s).includes(c.project))), pset = new Set(pins);
  const pinnedG = new Set(inSec.filter(c => c.pinned && ownGroup(c)).map(c => c.project));
  // a pinned manager brings its own chats along, so they aren't listed again in the folder
  const under = m => { const out = [], walk = x => branch(x, inSec).forEach(k => { if (!pset.has(k) && !out.includes(k)) { out.push(k); walk(k); } }); walk(m); return out; };
  const taken = new Set(pins); pins.filter(c => c.kind === 'ceo').forEach(m => under(m).forEach(k => taken.add(k)));
  const mgrRow = (m, kids) => { m._kids = kids.filter(c => !c.done).length; return row(m, 'mgr'); };
  const groups = [...(pins.length ? [{ pin: true, name: 'Pinned' }] : []), ...s.folders.filter(f => pinnedG.has(f.project)), ...s.folders.filter(f => !pinnedG.has(f.project))];
  const empty = s.folders.filter(f => !S.chats.some(c => c.project === f.project && !c.archived)); if (empty.length && s.folders.length > empty.length && !store.get('hq.tidyno:' + s.id)) tidyCard = { s, empty };
  for (const f of groups) {
    const list = f.pin ? [...taken] : inSec.filter(c => c.project === f.project && !taken.has(c));
    if (f.pin) f.project = '__pins';
    const nNeed = list.filter(c => isWaiting(c) && !c.done).length, [fem, fname] = splitE(f.name);
    const mgr = f.pin ? null : list.find(c => c.kind === 'ceo'), tint = f.pin ? '' : f.color ? '--tint:' + f.color : !fem ? '' : { '💵': '--tint:#259159', '📣': '--tint:#e1536f' }[fem] || (/^🛠/u.test(fem) ? '--tint:#2869cb' : '') || (/^(🎥|🎧)/u.test(fem) ? '' : tileTint(fem)), nOpen = list.filter(c => !c.done).length;
    const [icon, color] = [f.icon || FOLDER_LOOK[f.project]?.[0] || 'folder', f.color || FOLDER_LOOK[f.project]?.[1] || '#8c96a0'];
    const key = s.id + ':' + f.project, isF = PR.groupsStart === 'folded' ? !openF.has(key) : foldedF.has(key);
    const active = list.some(c => (isWaiting(c) && !c.done) || c.status !== 'idle');
    const fold = document.createElement('div'); fold.className = 'folder'; fold.style.setProperty('--fc', color);
    const h = document.createElement('button'); h.className = 'fhead';
    h.innerHTML = `<span class="fi${tint ? ' tinted' : ''}"${tint ? ` style="${tint}"` : ''}>${f.pin ? PINI : fem ? emoEl(fem) : ICONS[icon] || ICONS.folder}</span><span class="fn">${esc(fname)}</span> <span class="c">${f.pin ? list.length : nOpen || ''}</span><span class="car">${nNeed ? `<b class="wn" title="Waiting on your answer">${nNeed}</b>` : ''}<svg viewBox="0 0 24 24" class="${isF ? 'shut' : ''}"><path d="M6 9l6 6 6-6"/></svg></span>`;
    h.onclick = () => { if (PR.groupsStart === 'folded') { openF.has(key) ? openF.delete(key) : openF.add(key); store.set('hq.openF', JSON.stringify([...openF])); } else { foldedF.has(key) ? foldedF.delete(key) : foldedF.add(key); store.set('hq.foldedF', JSON.stringify([...foldedF])); } renderSide(); };
    if (!f.pin) h.dataset.group = f.project;
    fold.appendChild(h); dropGroup(h, f.project);
    if (!isF) {
      const body = document.createElement('div'); body.className = 'fbody' + (active ? ' hot' : '');
      const used = new Set();
      if (f.pin) {
        for (const m of pins.filter(c => c.kind === 'ceo').sort((a, b) => b.updatedAt - a.updatedAt)) {
          used.add(m.id); const kids = branch(m, inSec).filter(c => !pset.has(c)); body.appendChild(mgrRow(m, kids));
          if (foldedG.has('kids:' + m.id)) under(m).forEach(c => used.add(c.id)); else if (kids.length) body.appendChild(renderBranch(kids, list, key + m.id, used, true));
        }
        const rest = list.filter(c => !used.has(c.id));
        if (rest.length) { const w = renderBranch(rest, list, key, used); w.classList.add('flat'); body.appendChild(w); }
      } else {
      const desk = list.find(c => c.desk); if (desk) { used.add(desk.id); body.appendChild(row(desk, 'job desk')); }
      const others = list.filter(c => c !== mgr && c !== desk);
      // the manager's tree: everyone who reports to it, plus anyone whose boss isn't in this folder
      const names = new Set(list.flatMap(namesOf));
      const orphans = others.filter(c => !c.reportsTo || !names.has(c.reportsTo.toLowerCase()));
      if (mgr) {
        used.add(mgr.id);
        const kids = branch(mgr, list), loose = orphans.filter(c => !kids.includes(c)); body.appendChild(mgrRow(mgr, others));
        if (foldedG.has('kids:' + mgr.id)) others.forEach(c => used.add(c.id));
        else if (kids.length || loose.length) body.appendChild(renderBranch([...kids, ...loose], list, key, used));
      } else if (others.length) { const w = renderBranch(orphans.length ? orphans : others, list, key, used); w.classList.add('flat'); body.appendChild(w); }
      const left = others.filter(c => !used.has(c.id));
      if (left.length) body.appendChild(renderBranch(left, list, key + ':rest', used));
      }
      if (body.children.length) fold.appendChild(body);
    }
    nav.appendChild(fold);
  }
  // groups with no chats left: one quiet card offers to take them out of the list
  if (tidyCard?.s === s) {
    const { empty } = tidyCard, t = document.createElement('div'); t.className = 'tidycard';
    t.innerHTML = `<b>${empty.length} empty group${empty.length === 1 ? '' : 's'}</b><span>${esc(empty.slice(0, 3).map(f => splitE(f.name)[1]).join(', '))}${empty.length > 3 ? '…' : ''}</span><div><button class="ty">Tidy up</button><button class="tn">Keep</button></div>`;
    t.querySelector('.ty').onclick = () => { const ids = new Set(empty.map(f => f.project).filter(p => !S.chats.some(c => c.project === p && !c.archived))), n = ids.size;
      if (n) saveGroups(S.sections.map(x => x.id === s.id ? { ...x, folders: x.folders.filter(f => !ids.has(f.project)) } : x), `Took ${n} empty group${n === 1 ? '' : 's'} out of the list. ${n === 1 ? 'Its folder is' : 'Their folders are'} still on your Mac.`, 3000); };
    t.querySelector('.tn').onclick = () => { store.set('hq.tidyno:' + s.id, '1'); t.remove(); };
    nav.appendChild(t);
  }
  tidyCard = null;
}
var tidyCard = null;

// ---------- team: a live tree, CEO at the top, sections as columns, managers and their jobs on stems ----------
const TM = { x: 0, y: 0, k: 1, fit: true, sel: null, jobs: store.get('hq.tjobs') === '1', off: jget('hq.toff', {}), drag: null, view: store.get('hq.tview') || '', open: new Set() };
const teamList = () => (TM.view || (isPhone() ? 'list' : 'map')) === 'list';
function teamData() {
  const ceo = ceoChat();
  const open = c => !c.done && c.kind !== 'fork';
  const work = c => c.status && c.status !== 'idle' && !c.waiting;
  const wait = c => isWaiting(c) && !c.done;
  const secs = S.sections.map(s => {
    const mgrs = [];
    for (const f of s.folders) for (const m of S.chats.filter(c => c.project === f.project && c.kind === 'ceo' && c !== ceo)) {
      const keys = namesOf(m), kids = S.chats.filter(c => c !== m && c.reportsTo && keys.includes(c.reportsTo.toLowerCase()) && c.kind !== 'fork');
      const jobs = kids.filter(open), done = kids.filter(c => c.done).length;
      const hot = work(m) || jobs.some(work) ? 'work' : wait(m) || jobs.some(wait) ? 'wait' : '';
      mgrs.push({ c: m, folder: f, jobs, done, hot, nwait: [m, ...jobs].filter(wait).length });
    }
    return { s, mgrs, hot: mgrs.some(m => m.hot === 'work') ? 'work' : mgrs.some(m => m.hot === 'wait') ? 'wait' : '' };
  }).filter(x => x.mgrs.length);
  return { ceo, secs, work, wait };
}
function teamLayout(D) {
  const NW = 210, NH = 56, JH = 32, SW = TM.jobs ? 270 : 250, GAP = 34, TOP = 250, L = [];
  let x = 0;
  for (const sd of D.secs) {
    const o = TM.off[sd.s.id] || { x: 0, y: 0 };
    const bx = x + o.x, by = TOP + o.y; let y = by + 40;
    const ms = sd.mgrs.map(m => {
      const n = { m, x: bx + 18, y, w: NW, h: NH, jobs: [] }; y += NH + 8;
      if (TM.jobs) for (const j of m.jobs) { n.jobs.push({ c: j, x: bx + 44, y, w: SW - 60, h: JH }); y += JH + 8; }
      if (m.done) { n.donePill = { x: bx + 44, y, w: SW - 60, h: 26 }; y += 34; }
      y += 10; return n;
    });
    L.push({ sd, x: bx, y: by, w: SW, h: y - by + 4, ms });
    x += SW + GAP;
  }
  const width = Math.max(x - GAP, 500), minX = Math.min(0, ...L.map(b => b.x)), maxX = Math.max(width, ...L.map(b => b.x + b.w));
  const mid = (minX + maxX) / 2;
  return { L, top: { x: mid - 125, y: 0, w: 250, h: 64 }, ceo: { x: mid - 105, y: 110, w: 210, h: 60 }, NW, NH };
}
function renderTeam() {
  mapTurn();
  if (TM.pts?.size) { TM.late = true; return; } // fingers are on the map: redraw when they lift
  const t = $('#team');
  const D = teamData(), G = teamLayout(D);
  const allJobs = D.secs.flatMap(s => s.mgrs.flatMap(m => m.jobs));
  const nMgr = D.secs.reduce((a, s) => a + s.mgrs.length, 0), nWork = S.chats.filter(c => D.work(c) && !c.done).length, nWait = S.chats.filter(D.wait).length;
  if (!t.querySelector('.tmv')) {
    t.innerHTML = `<div class="tmhead"><div class="tmstats"></div><div class="tmsw"><button data-tv="list">List</button><button data-tv="map">Map</button></div><div class="tmkey"><span><i class="k1"></i>working</span><span><i class="k2"></i>waits on you</span><span><i class="k3"></i>idle</span></div></div>
      <div class="tmv"><div class="tmw"><svg class="tml"></svg><div class="tmn"></div></div></div>
      <div class="tmctl"><button data-z="fit">⤢ Fit</button><button data-z="-">−</button><button data-z="+">+</button><button data-z="jobs" class="tmjobs">≡ Jobs</button><button data-z="tidy">✦ Tidy up</button></div>
      <div class="tmbar"></div><div class="tmlist"></div>`;
    teamWire(t); t.querySelectorAll('[data-tv]').forEach(b => b.onclick = () => { TM.view = b.dataset.tv; store.set('hq.tview', TM.view); TM.sel = null; TM.fit = true; TM.full = false; renderTeam(); });
  }
  t.querySelector('.tmstats').innerHTML = `<span><b>${nMgr}</b> managers</span><span><b>${allJobs.length}</b> jobs</span><span class="${nWork ? 'w' : ''}"><b>${nWork}</b> working</span><span class="${nWait ? 'o' : ''}"><b>${nWait}</b> wait on you</span>`;
  t.querySelector('.tmjobs').classList.toggle('on', TM.jobs);
  t.classList.toggle('aslist', teamList()); t.querySelectorAll('[data-tv]').forEach(b => b.classList.toggle('on', (b.dataset.tv === 'list') === teamList()));
  if (teamList()) return renderTeamList(t, D, nMgr);
  // nodes
  const st = c => D.work(c) ? 'work' : D.wait(c) ? 'wait' : '';
  const icon = c => { const m = String(c.title || '').match(/^\s*(\p{Extended_Pictographic}️?)/u); return m ? `<span class="tme">${m[1]}</span>` : '<span class="compass"><i></i></span>'; };
  const name = c => esc(clean(c.title).replace(/^\s*\p{Extended_Pictographic}️?\s*/u, '').toUpperCase());
  const node = (c, b, cls, sub) => `<div role="button" class="tmnode ${cls} ${st(c)}${TM.sel === c.id ? ' sel' : ''}" data-id="${c.id}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px">${cls === 'job' ? `<i class="dot ${D.work(c) ? 'work' : D.wait(c) ? 'need' : 'none'}"></i><span class="jt">${esc(clean(c.title))}</span><span class="tm2">${ago(c.updatedAt)}</span>` : `<div class="r1">${icon(c)}<b>${name(c)}</b>${D.wait(c) ? '<em class="wb">● 1</em>' : `<i class="sd ${st(c)}"></i>`}</div><div class="r2">${sub}</div>`}</div>`;
  let html = `<div class="tmnode boss" style="left:${G.top.x}px;top:${G.top.y}px;width:${G.top.w}px;height:${G.top.h}px"><span class="bav">${esc((S.home?.owner || 'You')[0])}</span><div><b>${esc(S.home?.owner || 'You')}</b><small>👑 your CEO runs ${nMgr} managers</small></div></div>`;
  if (D.ceo) html += node(D.ceo, G.ceo, 'ceo', '<span>runs the team · routes your asks</span>').replace(/<span class="(?:tme|compass)">.*?<\/span>/, '<span class="tme">👑</span>').replace(/<b>[^<]*<\/b>/, '<b>CEO</b>');
  for (const b of G.L) {
    html += `<div class="tmsec ${b.sd.hot}" data-sec="${esc(b.sd.s.id)}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px"><div class="tmst">${esc(b.sd.s.name.toUpperCase())} <small>${b.sd.mgrs.length}</small></div></div>`;
    for (const n of b.ms) {
      const m = n.m, sub = `<span>${esc(m.c.role || `Manages the ${m.folder.name} group`)}</span>` + (m.jobs.length ? `<small>${m.jobs.length} job${m.jobs.length === 1 ? '' : 's'} under it</small>` : '');
      html += node(m.c, n, 'mgr', sub);
      for (const j of n.jobs) html += node(j.c, j, 'job');
      if (n.donePill) html += `<div class="tmdone" style="left:${n.donePill.x}px;top:${n.donePill.y}px;width:${n.donePill.w}px;height:${n.donePill.h}px">${m.done} done</div>`;
    }
  }
  t.querySelector('.tmn').innerHTML = html;
  // stems
  const P = [], cx = G.ceo.x + G.ceo.w / 2, cy = G.ceo.y + G.ceo.h;
  P.push([`M${G.top.x + G.top.w / 2} ${G.top.y + G.top.h}V${G.ceo.y}`, 'dash']);
  for (const b of G.L) {
    const tx = b.x + 8, ty = b.y + 14, hot = b.sd.hot;
    P.push([`M${cx} ${cy}C${cx} ${cy + 60} ${tx} ${ty - 70} ${tx} ${ty}`, hot]);
    const last = b.ms.at(-1);
    P.push([`M${tx} ${ty}V${last.y + last.h / 2 - 8}`, '']);
    for (const n of b.ms) {
      const my = n.y + n.h / 2;
      P.push([`M${tx} ${my - 8}q0 8 8 8H${n.x}`, n.m.hot]);
      if (n.m.hot) P.push([`M${tx} ${ty}V${my - 8}`, n.m.hot]);
      const kids = [...n.jobs, ...(n.donePill ? [n.donePill] : [])];
      if (kids.length) {
        const jx = n.x + 14, lastK = kids.at(-1);
        P.push([`M${jx} ${n.y + n.h}V${lastK.y + lastK.h / 2 - 6}`, '']);
        for (const k of kids) { const kh = k.c ? (D.work(k.c) ? 'work' : D.wait(k.c) ? 'wait' : '') : ''; P.push([`M${jx} ${k.y + k.h / 2 - 6}q0 6 6 6H${k.x}`, kh]); if (kh) P.push([`M${jx} ${n.y + n.h}V${k.y + k.h / 2 - 6}`, kh]); }
      }
    }
  }
  const all = [G.top, G.ceo, ...G.L], maxX = Math.max(...all.map(b => b.x + b.w)) + 40, maxY = Math.max(...all.map(b => b.y + b.h)) + 40, minX = Math.min(...all.map(b => b.x)) - 40;
  const svg = t.querySelector('.tml');
  svg.setAttribute('viewBox', `${minX} -20 ${maxX - minX} ${maxY + 20}`); svg.style.left = minX + 'px'; svg.style.top = '-20px'; svg.style.width = (maxX - minX) + 'px'; svg.style.height = (maxY + 20) + 'px';
  svg.innerHTML = P.map(([d, c]) => `<path d="${d}" class="${c}"/>`).join('') + P.filter(p => p[1] === 'work').map(([d]) => `<path d="${d}" class="flow"/>`).join('');
  TM.box = { x: minX, y: -20, w: maxX - minX, h: maxY + 20 };
  if (TM.fit) teamFit(); else teamApply();
  teamBar();
}
function renderTeamList(t, D, nMgr) {
  const own = esc(S.home?.owner || 'You'), st = c => D.work(c) ? 'work' : D.wait(c) ? 'wait' : '';
  const row = m => { const c = m.c, [e, n] = splitE(c.title), k = m.jobs.length, op = TM.open.has(c.id);
    return `<div class="tl ${st(c) || m.hot}"><div class="tlr" data-id="${esc(c.id)}"><span class="tle">${e ? emoEl(e) : emoEl('🧭')}</span><b>${esc(n.toUpperCase())}</b><span class="tls">${esc(c.role || `Manages the ${m.folder.name} group`)}</span><i class="dot ${m.hot === 'work' ? 'work' : m.hot === 'wait' ? 'need' : 'none'}"></i>${k ? `<button class="tlj${op ? ' on' : ''}" data-jobs="${esc(c.id)}">${k} job${k > 1 ? 's' : ''}<svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg></button>` : ''}<u>›</u></div>
      ${op ? m.jobs.map(j => `<div class="tlk ${st(j)}" data-chat="${esc(j.id)}"><i class="dot ${D.work(j) ? 'work' : D.wait(j) ? 'need' : 'none'}"></i><span>${esc(clean(j.title))}</span><em>${ago(j.updatedAt)}</em></div>`).join('') : ''}</div>`; };
  const html = `<div class="tlme"><span class="bav">${own[0]}</span><div><b>${own}</b><small>👑 your CEO runs ${nMgr} managers</small></div></div>
    ${D.ceo ? `<div class="tlceo" data-id="${esc(D.ceo.id)}"><span>👑</span><b>CEO</b><em>runs the team · routes your asks</em><i class="dot ${D.work(D.ceo) ? 'work' : D.wait(D.ceo) ? 'need' : 'none'}"></i><u>›</u></div>` : ''}
    <div class="tlsecs">${D.secs.map(x => `<section class="tlsec ${x.hot}"><h4>${esc(x.s.name.toUpperCase())} <small>${x.mgrs.length}</small></h4>${x.mgrs.map(row).join('')}</section>`).join('')}</div>`;
  const el = t.querySelector('.tmlist'); if (el._h === html) return; el._h = html; el.innerHTML = html;
  el.querySelectorAll('[data-jobs]').forEach(b => b.onclick = e => { e.stopPropagation(); const id = b.dataset.jobs; TM.open.has(id) ? TM.open.delete(id) : TM.open.add(id); renderTeam(); });
  el.querySelectorAll('[data-id]').forEach(b => b.onclick = () => chatDetails(b.dataset.id));
  el.querySelectorAll('[data-chat]').forEach(b => b.onclick = () => openChat(b.dataset.chat));
}
function teamApply() { const w = $('#team .tmw'); if (w) w.style.transform = `translate(${TM.x}px,${TM.y}px) scale(${TM.k})`; }
// on an upright phone the map opens big enough to read; Fit, or turning the phone sideways, shows all of it
const teamWhole = r => Math.min((r.width - 40) / TM.box.w, (r.height - 30) / TM.box.h);
function teamFit(full) {
  const v = $('#team .tmv'); if (!v || !TM.box) return; const r = v.getBoundingClientRect(); if (!r.width) return;
  if (full !== undefined) TM.full = full;
  TM.k = Math.min(1.25, teamWhole(r));
  if (isPhone() && !TM.full && r.height > r.width) TM.k = Math.max(TM.k, .62); else if (!isPhone()) TM.k = Math.max(TM.k, .25);
  TM.x = (r.width - TM.box.w * TM.k) / 2 - TM.box.x * TM.k; TM.y = (TM.full || r.width > r.height ? Math.max(14, (r.height - TM.box.h * TM.k) / 2) : 14) - TM.box.y * TM.k; TM.fit = true; teamApply();
}
function teamZoom(f, px, py) {
  const v = $('#team .tmv').getBoundingClientRect(); px ??= v.width / 2; py ??= v.height / 2;
  const k = Math.min(2.5, Math.max(Math.min(.2, TM.box ? teamWhole(v) * .8 : .2), TM.k * f)); TM.x = px - (px - TM.x) * k / TM.k; TM.y = py - (py - TM.y) * k / TM.k; TM.k = k; TM.fit = false; teamApply();
}
// the iPhone app turns sideways only while the map (or Mac Control) is open
let mapTurned = '';
function mapTurn() {
  const want = phoneApp && view === 'team' && !teamList() && !$('#app').classList.contains('menu'), mac = !!$('#macv') && !$('#macv').hidden, key = want + '/' + mac;
  document.documentElement.classList.toggle('mapwide', want && !mac && innerWidth > innerHeight);
  if (mac || key === mapTurned) { mapTurned = key; return; }
  if (want || mapTurned.startsWith('true')) try { window.webkit.messageHandlers.hqp.postMessage({ cmd: 'turn', on: want }); } catch {}
  mapTurned = key;
}
addEventListener('resize', () => { const was = document.documentElement.classList.contains('mapwide'); mapTurn(); if (was !== document.documentElement.classList.contains('mapwide')) { TM.full = false; TM.fit = true; setTimeout(() => view === 'team' && !teamList() && teamFit(), 120); } });
const folderWord = id => { for (const x of S.sections) { const f = x.folders.find(f => f.project === id); if (f) return f.name; } return S.projects.find(x => x.id === id)?.name || 'folder'; };
function teamBar() {
  const bar = $('#team .tmbar'), c = S.chats.find(x => x.id === TM.sel);
  if (!c) { bar.hidden = true; return; } bar.hidden = false;
  const isCeo = c === ceoChat(), boss = c.reportsTo ? `${esc(c.reportsTo)} · ` : '';
  const sub = isCeo ? 'Front door: routes your asks to the right manager' : c.kind === 'ceo' ? esc(c.role || `Manages the ${folderWord(c.project)} group: its chats and its jobs`) : `${boss}${c.done ? 'done' : c.status !== 'idle' && !c.waiting ? 'working now' : isWaiting(c) ? 'waits on you' : 'in progress'} · ${ago(c.updatedAt) === "now" ? "just now" : ago(c.updatedAt) + " ago"}`;
  bar.innerHTML = `${isCeo ? '<span class="tme">👑</span>' : `<i class="dot ${c.status !== 'idle' && !c.waiting ? 'work' : isWaiting(c) ? 'need' : 'none'}"></i>`}<div><b>${isCeo ? 'CEO' : esc(clean(c.title))}</b><span>${sub}</span></div><button class="tmd">Details</button><button class="tmo">Open chat</button>`;
  bar.querySelector('.tmd').onclick = () => chatDetails(c.id);
  bar.querySelector('.tmo').onclick = () => openChat(c.id);
}
function teamWire(t) {
  const v = t.querySelector('.tmv');
  t.querySelector('.tmctl').onclick = e => { const z = e.target.closest('button')?.dataset.z; if (!z) return;
    if (z === 'fit') teamFit(true); if (z === '+') teamZoom(1.2); if (z === '-') teamZoom(1 / 1.2);
    if (z === 'jobs') { TM.jobs = !TM.jobs; store.set('hq.tjobs', TM.jobs ? '1' : ''); TM.fit = true; renderTeam(); }
    if (z === 'tidy') { TM.off = {}; store.set('hq.toff', '{}'); TM.fit = true; renderTeam(); } };
  v.addEventListener('wheel', e => { e.preventDefault(); const r = v.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) teamZoom(Math.exp(-e.deltaY / 200), e.clientX - r.left, e.clientY - r.top);
    else { TM.x -= e.deltaX; TM.y -= e.deltaY; TM.fit = false; teamApply(); } }, { passive: false });
  const pts = TM.pts = new Map(); let pinch = null; // two fingers zoom around the spot between them
  const mid = () => { const [a, b] = [...pts.values()], r = v.getBoundingClientRect(); return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }; };
  const lift = e => { if (!pts.delete(e.pointerId)) return false; const was = pinch; if (pts.size < 2) pinch = null;
    if (was && pts.size === 1) { const p = [...pts.values()][0]; TM.drag = { sx: p.x, sy: p.y, x: TM.x, y: TM.y, moved: true }; }
    if (!pts.size && TM.late) { TM.late = false; setTimeout(renderTeam, 0); }
    return was || pts.size > 0; };
  v.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') { if (e.isPrimary) pts.clear(); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size > 1) { TM.drag = null; pinch = mid(); return; } pinch = null; }
    const nodeB = e.target.closest('.tmnode[data-id]'), secB = !nodeB && e.pointerType !== 'touch' && e.target.closest('.tmsec');
    TM.drag = { sx: e.clientX, sy: e.clientY, x: TM.x, y: TM.y, sec: secB ? secB.dataset.sec : null, o: secB ? { ...(TM.off[secB.dataset.sec] || { x: 0, y: 0 }) } : null, moved: false, node: nodeB?.dataset.id };
  });
  window.addEventListener('pointermove', e => { if (pts.has(e.pointerId)) { pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pinch) { const m = mid(); TM.x += m.x - pinch.x; TM.y += m.y - pinch.y; teamZoom(m.d / pinch.d, m.x, m.y); pinch = m; return; } }
    const d = TM.drag; if (!d) return; const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 6) return; d.moved = true; v.classList.add('grab');
    if (d.sec) { TM.off[d.sec] = { x: d.o.x + dx / TM.k, y: d.o.y + dy / TM.k }; TM.fit = false; renderTeam(); }
    else { TM.x = d.x + dx; TM.y = d.y + dy; TM.fit = false; teamApply(); } });
  window.addEventListener('pointercancel', e => { lift(e); TM.drag = null; v.classList.remove('grab'); });
  window.addEventListener('pointerup', e => { if (lift(e)) return; const d = TM.drag; TM.drag = null; v.classList.remove('grab'); if (!d) return;
    if (d.sec && d.moved) store.set('hq.toff', JSON.stringify(TM.off));
    if (!d.moved) { TM.sel = d.node || null; renderTeam(); } });
  v.addEventListener('dblclick', e => { const n = e.target.closest('.tmnode[data-id]'); if (n) openChat(n.dataset.id); });
  new ResizeObserver(() => TM.fit && teamFit()).observe(v);
}

// ---------- network: this Mac, your phone, and what's next ----------
let NET = null, netTimer = 0;
async function loadNetwork() { NET = await fetch('/api/network').then(r => r.json()).catch(() => null); renderNetwork(); clearTimeout(netTimer); if (view === 'network') netTimer = setTimeout(loadNetwork, 20000); }
function renderNetwork() {
  const el = $('#network'); if (!NET) { el.innerHTML = '<p class="sub2">Loading…</p>'; return; }
  const ph = NET.phone, on = ph.seen && NET.now - ph.seen < 5 * 6e4, paired = !!ph.seen;
  const phWord = on ? 'Online now' : paired ? 'Last seen ' + (ago(ph.seen) === 'now' ? 'just now' : ago(ph.seen) + ' ago') : ph.tailscale === 'on' ? 'Not paired yet' : 'Turn on Tailscale to pair';
  const n = 1 + (paired ? 1 : 0);
  el.innerHTML = `<div class="nwhead"><h2>NETWORK<small>Your computers and the phone that reaches them</small></h2></div>
    <div class="nwmap"><div class="nwlbl">DEVICES <small>${n}</small></div>
      <div class="nwrow">
        <div class="nwdev mac"><div class="nwmac"><i></i></div><b>${esc((NET.mac.name || 'This Mac').toUpperCase())}</b><span><i class="dot work"></i>This Mac · runs your chats${NET.mac.running ? ' · ' + NET.mac.running + ' working' : ''}</span></div>
        <div class="nwlink${on ? ' on' : paired ? '' : ' off'}"></div>
        <div class="nwdev phone"><div class="nwphone${on ? ' on' : ''}"><i></i></div><b>IPHONE</b><span><i class="dot ${on ? 'work' : 'none'}"></i>${phWord}</span>${paired ? '' : '<a href="#/settings/phone" class="pill">Pair your phone</a>'}</div>
        <div class="nwlink off"></div>
        <div class="nwdev more"><div class="nwplus">+</div><b>ANOTHER COMPUTER</b><span>Coming later: send it big jobs</span></div>
      </div></div>
    <div class="nwph"><div class="nwcard"><button class="nwr" data-n="#/settings/mac"><span class="nwi mac"><i></i></span><div><b>${esc(NET.mac.name || 'This Mac')}</b><small><i class="dot work"></i>This Mac · runs your chats${NET.mac.running ? ' · ' + NET.mac.running + ' working' : ''}</small></div><u>›</u></button>
      <button class="nwr" data-n="#/settings/phone"><span class="nwi ph"><i></i></span><div><b>iPhone</b><small><i class="dot ${on ? 'work' : 'none'}"></i>${phWord}</small></div><u>›</u></button>
      <button class="nwgo" data-n="mac"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/></svg>Control this Mac</button></div>
      <div class="nwcard"><h4>TODAY</h4><button class="nwr sm" data-n="#/team"><span class="nwo">${S.chats.filter(c => c.status && c.status !== 'idle' && !c.waiting).length}</span><div><b>Chats working now</b><small>${S.chats.filter(c => !c.archived && new Date(c.updatedAt).toDateString() === new Date().toDateString()).length} active today</small></div><u>›</u></button></div></div>`;
  el.querySelectorAll('[data-n]').forEach(b => b.onclick = () => b.dataset.n === 'mac' ? openMac() : go(b.dataset.n));
}
// ---------- pages ----------
let pgIn = '', pgWeek = null; // phone: '' is the front page, else the folder you opened
let psec = store.get('hq.psec') || 'all'; // the section filter: 'all' or a section id
// the section a page was made in: its chat's folder's section, else the folder itself (CEO, Personal), else HQ
function pageSec(p) {
  const s = (p.sec && S.sections.find(x => x.id === p.sec)) || secOfProject(p.project); // a section the owner moved it to wins
  if (s) return { id: s.id, name: s.name, icon: ICONS[s.icon] || ICONS.folder, k: secColor(s) };
  if (!p.project) return { id: 'hq', name: 'HQ', icon: ICONS.home, k: '#9aa3ad' };
  const pr = S.projects.find(x => x.id === p.project);
  return { id: 'p:' + p.project, name: clean(pr?.name || p.project), icon: p.project === 'ceo' ? ICONS.flag : ICONS.folder, k: '#9aa3ad' };
}
// every section that has a page, in the switcher's order, then the rest
function pageSecs(list) {
  const m = new Map(); for (const p of list) { const s = pageSec(p); if (!m.has(s.id)) m.set(s.id, s); }
  const order = S.sections.map(s => s.id);
  return [...m.values()].sort((a, b) => (order.includes(a.id) ? order.indexOf(a.id) : 99) - (order.includes(b.id) ? order.indexOf(b.id) : 99) || a.name.localeCompare(b.name));
}
const inSec = p => psec === 'all' || pageSec(p).id === psec;
const isBrief = p => /^f:status\/daily-briefing\.html$/.test(p.id);  // the twice-a-day briefing, one file saved over each run
// picking a section shows all its pages, not just the kind picked before: the two filters stacking hid pages (the owner 12-21)
const setSec = id => { psec = id; store.set('hq.psec', id); if (!isPhone() && pkind !== 'hidden') pkind = 'all'; renderPages(); };
function renderPages() {
  if (isPhone()) return renderPagesPhone();
  const q = psearch.toLowerCase();
  // videos show under Videos and in a search, never in the other lists (there are a lot of them)
  const match = S.pages.concat(S.vids || []).filter(p => (!p.video || q || pkind === 'videos' || pkind === 'hidden') && (!q || `${p.title} ${p.from} ${pageSec(p).name}`.toLowerCase().includes(q)));
  const secs = pageSecs(S.pages.concat(S.vids || []).filter(p => !p.hidden));
  if (psec !== 'all' && !secs.some(s => s.id === psec)) psec = 'all';
  const isNew = p => unseen(p) && Date.now() - p.at < 7 * 864e5;
  const byKind = (l, k) => k === 'new' ? l.filter(isNew) : k === 'all' || k === 'hidden' ? l : l.filter(p => p.kind === k);
  const vis = match.filter(p => !p.hidden), hidAll = match.filter(p => p.hidden);
  const all = vis.filter(inSec), hid = hidAll.filter(inSec);
  const fresh = all.filter(isNew);
  const count = id => id === 'videos' ? (S.vids || []).filter(p => !p.hidden && inSec(p) && (!q || `${p.title} ${p.from} ${pageSec(p).name}`.toLowerCase().includes(q))).length : all.filter(p => p.kind === id).length;
  const secCount = id => byKind(pkind === 'hidden' ? hidAll : vis, pkind).filter(p => id === 'all' || pageSec(p).id === id).length;
  $('#kinds').innerHTML =
    `<button class="kd ${pkind === 'new' ? 'on' : ''}" data-k="new" style="--k:#3cc5f7"><span class="ki"><svg viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/></svg></span>New<span class="c ${fresh.length ? 'new' : ''}">${fresh.length}</span></button>` +
    `<button class="kd ${pkind === 'all' ? 'on' : ''}" data-k="all" style="--k:#9aa3ad"><span class="ki">${ICONS.doc}</span>All pages<span class="c">${all.length}</span></button>` +
    `<div class="ksep"></div><div class="klabel">KINDS</div>` +
    KINDS.map(k => `<button class="kd ${pkind === k.id ? 'on' : ''}" data-k="${k.id}" style="--k:${k.k}"><span class="ki">${k.icon}</span>${k.name}<span class="c">${count(k.id)}</span></button>`).join('') +
    `<div class="ksep"></div><div class="klabel">MADE IN</div>` +
    `<button class="kd ${psec === 'all' ? 'on' : ''}" data-s="all" style="--k:#9aa3ad"><span class="ki">${ICONS.grid}</span>Every section<span class="c">${secCount('all')}</span></button>` +
    secs.map(x => `<button class="kd ${psec === x.id ? 'on' : ''}" data-s="${esc(x.id)}" style="--k:${x.k}"><span class="ki">${x.icon}</span>${esc(x.name)}<span class="c">${secCount(x.id)}</span></button>`).join('') +
    `<div class="ksep"></div><button class="kd ${pkind === 'hidden' ? 'on' : ''}" data-k="hidden" style="--k:#7d8590"><span class="ki"><svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-3.1 3.6M6.6 6.7C4.3 8.3 3 12 3 12s4 6 9 6c1.6 0 3-.4 4.3-1.1"/></svg></span>Hidden<span class="c">${hid.length}</span></button>`;
  $$('#kinds .kd').forEach(b => b.onclick = () => { if (b.dataset.s) return setSec(b.dataset.s); pkind = b.dataset.k; renderPages(); });
  const isHid = pkind === 'hidden';
  const list = isHid ? hid : pkind === 'new' ? fresh : pkind === 'all' ? all : all.filter(p => p.kind === pkind);
  if (!isHid) list.sort((a, b) => isBrief(b) - isBrief(a));  // today's briefing always sits first (the owner 12-21: couldn't find it)
  const kname = isHid ? 'Hidden' : pkind === 'new' ? 'New' : pkind === 'all' ? 'All pages' : KINDS.find(k => k.id === pkind)?.name || 'Pages';
  const pg = $('#pages');
  const sname = psec === 'all' ? '' : ' · ' + (secs.find(x => x.id === psec)?.name || '');
  pg.innerHTML = `<h2>${esc((kname + sname).toUpperCase())}<small>${list.length} · ${isHid ? 'still saved, Bring back shows one again' : 'drag to reorder'}${pkind !== 'all' || psec !== 'all' ? ' · <a href="#" class="pgall">Show every page</a>' : ''}</small></h2><div class="pgrid${isHid ? ' hidgrid' : ''}"></div>`;
  const grid = pg.querySelector('.pgrid');
  const pa = pg.querySelector('.pgall'); if (pa) pa.onclick = e => { e.preventDefault(); pkind = 'all'; setSec('all'); };
  if (!list.length) grid.innerHTML = `<p style="color:var(--sub)">${isHid ? 'No hidden pages.' : pkind === 'new' ? 'Nothing new this week.' : psec !== 'all' ? 'No pages from this section here yet.' : 'No pages here yet.'}</p>`;
  for (const p of list) {
    const k = KINDS.find(x => x.id === p.kind) || KINDS.at(-1);
    const b = document.createElement('button'); b.className = 'pcard'; b.style.setProperty('--k', k.k);
    const th = (p.thumb ? `<img src="${esc(p.thumb)}" alt="" loading="lazy">` : p.video ? `<span class="thi">${k.icon}<small>Cover coming</small></span>` : !p.link ? `<iframe class="mini" src="${esc(onMac ? p.url : p.phoneUrl)}" loading="lazy" tabindex="-1" sandbox="allow-scripts"></iframe>` : `<span class="thi">${k.icon}<small>Preview coming</small></span>`) + (p.video ? '<span class="vplay"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>' : '');
    b.innerHTML = `<div class="th">${th}</div><div class="bd"><div class="pt">${esc(p.title)}${unseen(p) && !isHid ? '<span class="nw">New</span>' : ''}</div><div class="pm"><b class="psec" style="--s:${pageSec(p).k}">${esc(pageSec(p).name)}</b> · ${esc(p.from || (p.link ? 'claude.ai page' : 'HQ'))} · ${dayWord(p.at)}</div></div>` +
      (isHid ? `<span class="unhide">Bring back</span>` : `<span class="hide" data-tip="Remove from this page">×</span>`);
    b.dataset.id = p.id;
    b.onclick = e => {
      if (e.target.closest('.unhide')) { post('/api/hidepage', { id: p.id, hide: false }).then(() => { toast('Back on your Pages'); loadPages(); }); return; }
      if (e.target.closest('.hide')) { confirmHide(p); return; }
      openPage(p);
    };
    if (!isHid && !p.video) dragCard(b, grid);
    grid.appendChild(b);
  }
  askThumbs(list);
}
function renderPagesPhone() {
  const secs = pageSecs(S.pages.concat(S.vids || []).filter(p => !p.hidden)); if (psec !== 'all' && !secs.some(s => s.id === psec)) psec = 'all';
  const pg = $('#pages'), q = psearch.toLowerCase(), vis = S.pages.filter(p => !p.hidden && inSec(p)), hid = S.pages.concat(S.vids || []).filter(p => p.hidden && inSec(p)), vids = (S.vids || []).filter(p => !p.hidden && inSec(p));
  const fresh = vis.filter(p => unseen(p) && Date.now() - p.at < 7 * 864e5), of = k => k === 'new' ? fresh : k === 'all' ? vis : k === 'hidden' ? hid : k === 'videos' ? vids : vis.filter(p => p.kind === k);
  const card = p => { const k = KINDS.find(x => x.id === p.kind) || KINDS.at(-1);
    const th = p.thumb ? `<img src="${esc(p.thumb)}" alt="" loading="lazy">` : `<span class="pgw">${esc(p.title)}</span>`;
    return `<button class="pgc" data-id="${esc(p.id)}" style="--k:${k.k}"><div class="pgth">${th}${unseen(p) && !p.hidden ? '<span class="pgn">✦ NEW</span>' : ''}<span class="pgk">${k.icon}${esc(k.name)}</span></div><b>${esc(p.title)}</b><small><span><b class="psec" style="--s:${pageSec(p).k}">${esc(pageSec(p).name)}</b> · ${esc(p.from || (p.link ? 'claude.ai' : 'HQ'))}</span> · ${dayWord(p.at)}</small></button>`; };
  const all = S.pages.concat(S.vids || []).filter(p => !p.hidden), chips = `<div class="pgsec"><button class="pgsc${psec === 'all' ? ' on' : ''}" data-s="all">All<i>${all.length}</i></button>${secs.map(x => `<button class="pgsc${psec === x.id ? ' on' : ''}" data-s="${esc(x.id)}" style="--k:${x.k}">${x.icon}${esc(x.name)}<i>${all.filter(p => pageSec(p).id === x.id).length}</i></button>`).join('')}</div>`;
  const tile = (id, name, icon, k, sub) => `<button class="pgt" data-k="${id}" style="--k:${k}"><span>${icon}</span><div><b>${name}</b><small>${sub}</small></div></button>`;
  const wk = vis.filter(p => p.id.startsWith('week:')).sort((a, b) => b.at - a.at)[0], hrs = pgWeek?.hours;
  if (wk && !pgWeek) { pgWeek = {}; fetch('/api/week?w=' + encodeURIComponent(wk.id.slice(5))).then(r => r.json()).then(d => { pgWeek = { hours: d.days?.reduce((n, x) => n + x.hours, 0) || 0, prev: d.prev?.hours || 0 }; if (view === 'pages') renderPages(); }).catch(() => {}); }
  const spark = '<svg viewBox="0 0 24 24"><path d="M12 4l1.8 6.2L20 12l-6.2 1.8L12 20l-1.8-6.2L4 12l6.2-1.8z"/></svg>';
  const kname = k => k === 'new' ? 'New' : k === 'all' ? 'All pages' : k === 'hidden' ? 'Hidden' : KINDS.find(x => x.id === k)?.name || 'Pages';
  const grid = l => `<div class="pgg">${l.map(card).join('')}</div>` + (l.length ? '' : '<p class="sub2">Nothing here yet.</p>');
  let body;
  if (q) { const l = vis.concat(vids).filter(p => `${p.title} ${p.from} ${pageSec(p).name}`.toLowerCase().includes(q)); body = `<h3 class="pgh">FOUND <small>${l.length}</small></h3>` + grid(l); }
  else if (pgIn) { const l = [...of(pgIn)].sort((a, b) => isBrief(b) - isBrief(a)); body = `<button class="pgb">‹ Folders</button><h3 class="pgh">${kname(pgIn).toUpperCase()} <small>${l.length}</small></h3>` + grid(l); }
  else body = (wk ? `<div class="pgl">WEEKLY REPORT</div><button class="pgwk" data-id="${esc(wk.id)}"><span class="pgwi">${KINDS[0].icon}</span><div><small>${esc(wk.title.replace('Your week, ', ''))}${wk.saved ? ` · <i class="wks">$${wk.saved} saved</i>` : ''}</small><b>${hrs ? Math.round(hrs) + ' HOURS OF WORK' : 'YOUR WEEK IS IN'}</b></div><u>Open →</u>${hrs && pgWeek.prev ? `<p><span>${hrs >= pgWeek.prev ? 'Up' : 'Down'} from ${Math.round(pgWeek.prev)} the week before</span><em><i style="width:${Math.min(100, pgWeek.prev / Math.max(hrs, pgWeek.prev) * 100)}%"></i><i class="g" style="width:${Math.min(100, hrs / Math.max(hrs, pgWeek.prev) * 100)}%"></i></em></p>` : ''}</button>` : '')
    + `<div class="pgts">${tile('new', 'New', spark, '#3cc5f7', fresh.length + ' not opened')}${tile('all', 'All pages', ICONS.doc, '#9aa3ad', vis.length)}${KINDS.map(k => tile(k.id, k.name, k.icon, k.k, of(k.id).length)).join('')}${hid.length ? tile('hidden', 'Hidden', ICONS.doc, '#7d8590', hid.length) : ''}</div><h3 class="pgh">NEWEST</h3><div class="pgn2">${[...vis].sort((a, b) => isBrief(b) - isBrief(a) || b.at - a.at).slice(0, 8).map(card).join('') || '<p class="sub2">No pages yet.</p>'}</div>`;
  let box = pg.querySelector('.pgph'); if (!box) { pg.innerHTML = `<div class="pgph"><label class="pgs"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg><input type="search" placeholder="Search pages"></label><div class="pgbody"></div></div>`; box = pg.querySelector('.pgph'); box.querySelector('input').oninput = e => { psearch = e.target.value.trim(); renderPages(); }; }
  const inp = box.querySelector('input'); if (inp.value.trim() !== psearch) inp.value = psearch;
  body = chips + body;
  const bd = box.querySelector('.pgbody'); if (bd._h === body) return; bd._h = body; bd.innerHTML = body;
  bd.querySelectorAll('.pgsc').forEach(b => b.onclick = () => setSec(b.dataset.s));
  bd.querySelectorAll('.pgt').forEach(b => b.onclick = () => { trStep(); pgIn = b.dataset.k; renderPages(); $('#scroll').scrollTop = 0; });
  const bk = bd.querySelector('.pgb'); if (bk) bk.onclick = () => { if (TR[trN]?.from != null && TR[TR[trN].from]?.pgIn === '' && trBack()) return; pgIn = ''; renderPages(); };
  bd.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { const p = S.pages.concat(S.vids || []).find(x => x.id === b.dataset.id); if (!p) return; if (p.hidden) return post('/api/hidepage', { id: p.id, hide: false }).then(() => { toast('Back on your Pages'); loadPages(); }); openPage(p); });
}
// move a page to another folder (Creative, Plans...) and/or section; the file stays where it is, so links to it keep working (the owner 12-17)
const movable = p => p && !/^(tab:|week:|file:|v:|product$)/.test(p.id);
function movePage(p) {
  let kind = p.kind, sec = pageSec(p).id;
  const chip = (a, id, name, icon, k, on) => `<button class="pgsc${on ? ' on' : ''}" data-${a}="${esc(id)}" style="--k:${k}">${icon}${esc(name)}</button>`;
  const card = modal(`<div class="mh"><h3>Move page</h3><button class="mx" title="Close">×</button></div><p class="sub2">"${esc(p.title)}"</p>
    <div class="pmvl">FOLDER</div><div class="pmv kinds"></div><div class="pmvl">SECTION</div><div class="pmv secs"></div>
    <div class="mbtns"><button class="mbtn nscancel">Cancel</button><button class="mbtn p yes">Move</button></div>`, 'pmove');
  const draw = () => {
    card.querySelector('.kinds').innerHTML = KINDS.filter(k => k.id !== 'links' || p.kind === 'links' || p.kindWas === 'links').map(k => chip('k', k.id, k.name, k.icon, k.k, kind === k.id)).join('');
    card.querySelector('.secs').innerHTML = S.sections.map(x => chip('s', x.id, x.name, ICONS[x.icon] || ICONS.folder, secColor(x), sec === x.id)).join('');
    card.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { kind = b.dataset.k; draw(); });
    card.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { sec = b.dataset.s; draw(); });
  };
  draw();
  card.querySelector('.mx').onclick = card.querySelector('.nscancel').onclick = closeModal;
  card.querySelector('.yes').onclick = async () => {
    const own = { ...p, sec: '' }, body = { id: p.id, kind: kind === (p.kindWas || p.kind) ? '' : kind, sec: sec === pageSec(own).id ? '' : sec };
    closeModal(); const r = await post('/api/page/move', body).catch(() => null);
    if (!r?.ok) return toast('Could not move it', 2500);
    await loadPages(); const n = S.pages.find(x => x.id === p.id); if (n && pageOpen?.id === p.id) { pageOpen = n; renderPageView(); }
    toast(`Moved to ${KINDS.find(k => k.id === kind)?.name || kind} · ${S.sections.find(x => x.id === sec)?.name || pageSec(n || p).name}`);
  };
}
// × asks first, then only hides the page from this screen (the file stays; Hidden brings it back)
function confirmHide(p) {
  const card = modal(`<div class="mh"><h3>Remove this page?</h3><button class="mx" title="Close">×</button></div>
    <p class="sub2">"${esc(p.title)}" comes off your Pages screen. Nothing is deleted: it waits in the Hidden list at the bottom of the left side, one tap to bring it back.</p>
    <div class="mbtns"><button class="mbtn nscancel">Keep it</button><button class="mbtn r yes">Yes, remove</button></div>`);
  card.querySelector('.mx').onclick = card.querySelector('.nscancel').onclick = closeModal;
  card.querySelector('.yes').onclick = async () => { closeModal(); await post('/api/hidepage', { id: p.id, hide: true }); toast('Moved to Hidden'); loadPages(); };
  card.querySelector('.yes').focus();
}
// drag a card onto another to reorder; the order is saved and kept
let dragId = null;
const unmark = () => $$('.pcard.over').forEach(x => x.classList.toggle('over', false));
function dragCard(b, grid) {
  b.draggable = true;
  b.addEventListener('dragstart', e => { dragId = b.dataset.id; b.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); hideTip(); });
  b.addEventListener('dragend', () => { b.classList.toggle('dragging', false); unmark(); dragId = null; });
  b.addEventListener('dragover', e => {
    if (!dragId || dragId === b.dataset.id) return; e.preventDefault();
    const r = b.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
    if (!b.classList.contains('over')) unmark();
    b.classList.add('over'); b.classList.toggle('after', after);
  });
  b.addEventListener('drop', e => {
    e.preventDefault(); if (!dragId || dragId === b.dataset.id) return;
    const after = b.classList.contains('after'), from = grid.querySelector(`.pcard[data-id="${CSS.escape(dragId)}"]`);
    if (from) b.insertAdjacentElement(after ? 'afterend' : 'beforebegin', from);
    // the new full order: every page as it shows now, with this move applied
    const moved = dragId, target = b.dataset.id;
    const rest = S.pages.map(x => x.id).filter(x => x !== moved); rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, moved);
    S.pages.sort((x, y) => rest.indexOf(x.id) - rest.indexOf(y.id));
    post('/api/page/order', { ids: rest });
    unmark();
  });
}
// the Mac app takes a picture of each page for its card (once, and again when the page changes)
const thumbAsked = new Set();
function askThumbs(list) {
  if (!native) return;
  for (const p of list.filter(x => x.needThumb && !thumbAsked.has(x.id + x.at)).slice(0, 40)) { thumbAsked.add(p.id + p.at); window.webkit.messageHandlers.hq.postMessage({ cmd: 'thumb', id: p.id, url: p.url }); }
}
// pages open inside HQ. claude.ai pages show in a native view laid over the page area (Mac app); HQ pages in a frame.
let pageOpen = null, pvMenu = false, pvDev = store.get('hq.pvdev') || 'mac';
const DEVS = { mac: ['Mac', 'As it shows on the Mac', 0, 0], tablet: ['Tablet', 'As on an iPad · 768×1024', 768, 1024], phone: ['Phone', 'As on an iPhone · 402×874', 402, 874] };
const nativeOn = () => native && pageOpen?.link;
// the client version (home.json "product": {name, url}): the same page clients get, with the owner's own data in it
// client mode: HQ runs the client page itself (/client/) from a local copy of its data, so it can be narrowed and themed
const productPage = () => { const p = S.home?.product; return p?.url && { id: 'product', title: p.name || 'Client version', url: '/client/', live: p.url, link: false, kind: 'status', at: Date.now(), from: 'Client view' }; };
let CL = { prefs: { only: [], theme: 'dark', device: 'mac' }, projects: [], count: 0 };
async function openProduct() { const p = productPage(); if (!p) return; try { CL = await (await fetch('/api/client')).json(); } catch {} if (view !== 'pages') go('#/pages'); setTimeout(() => { openPage(p); renderRail(); }, 40); }
const clientSrc = () => `/client/?only=${encodeURIComponent((CL.prefs.only || []).join(','))}&theme=${CL.prefs.theme}`;
async function clientSet(patch) { CL.prefs = { ...CL.prefs, ...patch }; renderPageView(); try { await post('/api/client', patch); } catch {} }
function renderClientView(v, p) {
  const pr = CL.prefs, on = id => !pr.only?.length || pr.only.includes(id);
  const [, , dw, dh] = DEVS[pr.device] || DEVS.mac;
  v.innerHTML = `<div class="clbar">
    <div class="clt"><b>${esc(p.title)}</b><span>Client mode · test copy</span></div>
    <div class="clgrp clco">${CL.projects.map(x => `<button class="clchip${on(x.id) ? ' on' : ''}" data-co="${esc(x.id)}" style="--c:${esc(x.color || '#888')}"><i></i>${esc(x.name)}</button>`).join('')}</div>
    <div class="clgrp seg">${['dark', 'light'].map(t => `<button data-th="${t}" class="${pr.theme === t ? 'on' : ''}">${t === 'dark' ? 'Dark' : 'White'}</button>`).join('')}</div>
    <div class="clgrp seg">${Object.entries(DEVS).map(([id, [n]]) => `<button data-dv="${id}" class="${(pr.device || 'mac') === id ? 'on' : ''}">${n}</button>`).join('')}</div>
    <button class="clic" data-a="reload" title="Reload">⟳</button><button class="clic" data-a="live" title="Open the live hosted version">↗</button><button class="clic pvx" title="Close">✕</button>
  </div>
  <div class="pvbody clbody${pr.theme === 'light' ? ' light' : ''}"><div class="pvframe" style="${dw ? `width:${dw}px;max-height:${dh}px` : ''}"><iframe src="${esc(clientSrc())}" allow="clipboard-write"></iframe></div></div>`;
  v.querySelector('.pvx').onclick = closePage;
  v.querySelectorAll('[data-co]').forEach(b => b.onclick = e => {
    const id = b.dataset.co, all = CL.projects.map(x => x.id);
    let only = pr.only?.length ? [...pr.only] : [...all];
    if (e.altKey || e.metaKey) only = [id]; // alt-click: only this one
    else only = only.includes(id) ? only.filter(x => x !== id) : [...only, id];
    if (!only.length) return; // always keep one
    clientSet({ only: only.length === all.length ? [] : all.filter(x => only.includes(x)) });
  });
  v.querySelectorAll('[data-th]').forEach(b => b.onclick = () => clientSet({ theme: b.dataset.th }));
  v.querySelectorAll('[data-dv]').forEach(b => b.onclick = () => clientSet({ device: b.dataset.dv }));
  v.querySelector('[data-a=reload]').onclick = () => { const f = v.querySelector('iframe'); f.src = clientSrc(); };
  v.querySelector('[data-a=live]').onclick = async () => { if (onMac) await post('/api/openurl', { url: p.live }); else window.open(p.live, '_blank', 'noopener'); };
}
// pages a chat made or linked: a preview card in the chat opens the page beside it
const PGREF = [/HQ-Pages\/([a-z]+)\/([^\/?#"'\s)<>]+?\.html)/g, /(?:127\.0\.0\.1|localhost):4801\/([a-z]+)\/([^\/?#"'\s)<>]+)/g, /\/hqpage\/([a-z]+)\/([^\/?#"'\s)<>]+)/g];
function pagesIn(t) {
  const out = new Map(); t = String(t || '');
  for (const re of PGREF) for (const m of t.matchAll(re)) { let f = m[2]; try { f = decodeURIComponent(f); } catch {} const p = (S.pages || []).find(x => x.id === `f:${m[1]}/${f}` && !x.hidden); if (p) out.set(p.id, p); }
  return [...out.values()];
}

// pictures and videos a reply names (a path on this Mac): drawn in the chat. Videos play with sound, can go full screen or be saved
const MEDIA_EXT = /\.(png|jpe?g|gif|webp|heic|mp4|m4v|mov|webm)$/i, isVid = f => /\.(mp4|m4v|mov|webm)$/i.test(f);
const mediaUrl = f => '/api/media?path=' + encodeURIComponent(f);
// Save a picture or video. iPhone app: the iPhone's share sheet (Save Video, Instagram, AirDrop). Mac app: a copy in Downloads.
// Anywhere else the browser's own download. An older phone app can't save, so it shows no button.
const phoneApp2 = () => !!window.webkit?.messageHandlers?.hqp, macApp2 = () => !!window.webkit?.messageHandlers?.hq && !phoneApp2();
const canSave = () => !phoneApp2() || !!window.hqCanSave;
async function saveMedia(url) {
  const f = new URL(url, location.href).searchParams.get('path'); if (!f) return;
  if (phoneApp2()) { toast('Getting it…', 60000); window.webkit.messageHandlers.hqp.postMessage({ cmd: 'save', path: mediaUrl(f), name: base(f) }); return; }
  const r = await post('/api/savecopy', { path: f }).catch(() => null);
  toast(r?.ok ? `Saved to Downloads: ${r.name}` : r?.error || 'Could not save it. Try again after HQ restarts.', 3500);
}
window.hqSaved = ok => toast(ok ? '' : "Couldn't get it from your Mac. Try again.", ok ? 10 : 3500);
window.hqSaveMedia = saveMedia;
document.addEventListener('click', e => { const a = e.target.closest?.('a.vdl'); if (a && (phoneApp2() || macApp2())) { e.preventDefault(); e.stopPropagation(); saveMedia(a.href); } }, true);
function mediaIn(t) {
  const out = new Set(); t = String(t || '');
  for (const m of t.matchAll(/`([^`\n]+)`|\]\(([^)\n]+)\)|((?:~|\/Users\/[^\s/]+)\/[^\s"'`<>()|*]+)/g)) { let f = (m[1] || m[2] || m[3] || '').trim().replace(/[.,;:]+$/, ''); try { f = decodeURI(f); } catch {} if (/^(~|\/Users\/)/.test(f) && MEDIA_EXT.test(f)) out.add(f); }
  return [...out];
}
const fsize = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
// a video on the phone: a still picture right away, then a small copy made for the phone. If the iPhone's player can't get it, HQ brings the
// whole file over itself and plays that. The card always says what is going on.
function phoneVid(d, v, pl, f) {
  const say = d.querySelector('.vt em'), big = d.querySelector('.vbig'), at = (x, i) => mediaUrl(f) + '&' + x + '=1' + (i?.k ? '&k=' + i.k : '');
  let i = null, want = false, full = false, pulled = false, pulling = false, timer = 0, asks = 0, poll = 0;
  d.classList.add('onphone'); const pic = document.createElement('img'); pic.className = 'vstill'; pic.alt = ''; pic.hidden = true; v.after(pic);
  const size = () => { say.textContent = i ? fsize(i.ready && i.clipSize || i.size) : ''; };
  const tell = t => { d.classList.toggle('wait', !!t); if (t) say.textContent = t; else size(); };
  const stop = t => { want = pulling = false; clearTimeout(timer); d.classList.remove('wait'); pl.hidden = false; pic.hidden = !pic.src; say.textContent = t; };
  const info = s => fetch(mediaUrl(f) + '&info=1&clip=1' + (s ? '&say=' + encodeURIComponent(s) : '')).then(async r => r.status === 404 ? { gone: true } : r.ok ? r.json() : null).catch(() => null);
  const look = async () => {
    clearTimeout(poll); const x = await info(); if (!x) { if (want) stop("Can't reach your Mac. Tap to try again"); else if (!i) say.textContent = 'Plays when your Mac is back'; return; }
    if (x.gone) { d.classList.add('gone'); say.textContent = 'Not on this Mac anymore'; return; }
    i = x; if (i.ready === undefined) i.failed = true; // an HQ that hasn't restarted yet: the full video
    if (i.still && !pic.src) { pic.onload = () => { if (pl.hidden === false) pic.hidden = false; }; pic.src = at('still'); }
    if (i.ready || i.failed) { if (want) start(); else size(); return; }
    if (want) tell('Getting it ready for your phone'); else size();
    if (asks++ < 400) poll = setTimeout(look, d.isConnected ? 1500 : 5000);
  };
  const start = () => {
    tell('Loading'); if (!pulled && !v.getAttribute('src')) v.src = at('clip', i);
    v.controls = true; pl.hidden = true; v.play().catch(e => { if (e.name === 'NotAllowedError') stop('Tap to play'); });
    if (!pulled) { clearTimeout(timer); timer = setTimeout(() => { if (want && v.readyState < 2) pull('slow'); }, 8000); }
  };
  // HQ's own line to the Mac, when the player's doesn't work
  const pull = async why => {
    if (pulled || pulling) return; pulling = true; clearTimeout(timer); info(`${why} err${v.error?.code || 0} rs${v.readyState} ns${v.networkState}`);
    try {
      const r = await fetch(at('clip', i)); if (!r.ok) throw 0; const n = +r.headers.get('content-length') || 0, rd = r.body.getReader(), out = []; let got = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; out.push(value); got += value.length; if (!pulling) { rd.cancel(); return; } tell(n ? `Loading ${Math.round(got / n * 100)}%` : 'Loading'); }
      pulled = true; pulling = false; v.src = URL.createObjectURL(new Blob(out, { type: 'video/mp4' })); if (want) start(); else size();
    } catch { info('pull failed'); v.removeAttribute('src'); stop("It didn't load. Tap to try again"); }
  };
  const go = () => { if (want) return; want = true; pl.hidden = true; if (i?.ready || i?.failed) start(); else { tell('Getting it ready for your phone'); asks = 0; look(); } };
  pl.onclick = pic.onclick = go;
  v.onplaying = () => { if (pulling) pulling = false; clearTimeout(timer); pic.hidden = true; tell(''); if (full) { full = false; try { v.webkitEnterFullscreen?.(); } catch {} } };
  v.onerror = () => { if (!v.getAttribute('src')) return; if (pulled) { pulled = false; v.removeAttribute('src'); info('copy would not play err' + (v.error?.code || 0)); stop("It didn't play. Tap to try again"); } else if (want) pull('error'); };
  big.onclick = () => { if (v.readyState >= 1) { try { v.webkitEnterFullscreen ? v.webkitEnterFullscreen() : v.requestFullscreen?.(); } catch {} v.play().catch(() => {}); } else { full = true; go(); } };
  look();
}
function mediaCards(list) {
  const w = document.createElement('div'); w.className = 'mdcards';
  for (const f of list.slice(0, 6)) {
    const name = base(f), d = document.createElement('div');
    if (isVid(f)) {
      d.className = 'vidcard';
      d.innerHTML = `<video ${isPhone() ? 'preload="none" playsinline' : `preload="metadata" playsinline src="${esc(mediaUrl(f))}#t=0.1"`}></video><button class="vplay" aria-label="Play"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg></button>
        <div class="vbar"><div class="vt"><span class="vk">Sent you</span><b>${esc(name)}</b><em></em></div><button class="vbig" title="Full screen"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>${canSave() ? `<a class="vdl" title="Save a copy" href="${esc(mediaUrl(f))}" download="${esc(name)}"><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg></a>` : ''}</div>`;
      const v = d.querySelector('video'), pl = d.querySelector('.vplay');
      if (isPhone()) { phoneVid(d, v, pl, f); w.appendChild(d); continue; }
      pl.onclick = () => { v.controls = true; v.play().catch(() => {}); pl.hidden = true; };
      v.onplay = () => { pl.hidden = true; v.controls = true; };
      d.querySelector('.vbig').onclick = () => { v.controls = true; (v.requestFullscreen || v.webkitEnterFullscreen || v.webkitRequestFullscreen)?.call(v); v.play().catch(() => {}); };
      v.onerror = () => { d.classList.add('gone'); d.querySelector('.vt em').textContent = 'Not on this Mac anymore'; };
    } else {
      d.className = 'piccard';
      d.innerHTML = `<img src="${esc(mediaUrl(f))}" alt="${esc(name)}" loading="lazy"><span>${esc(name)}</span>`;
      d.querySelector('img').onerror = () => d.remove();
      d.onclick = () => window.PicView.open(mediaUrl(f), name);
    }
    fetch(mediaUrl(f) + '&info=1').then(r => r.json()).then(x => { const e = d.querySelector('.vt em'); if (e && x.size) e.textContent = fsize(x.size); }).catch(() => {});
    w.appendChild(d);
  }
  return w;
}
// a page pinned to a chat (hq chat page): a slim strip that floats over the top of the chat, so the newest reply is never pushed away.
// Folded it shows only where the steps are; tapping it drops the whole page down. (the owner 12-19: under the last reply it filled the phone and the chat kept snapping back to it)
// No page pinned? The chat's own newest page goes on the strip by itself, so every chat opens with its material on top (the owner 12-22, Denver call prep: 'when i dive into one, the necessary and related material is there'). 'none' = he took it off.
const autoPage = c => c && !c.pagePin ? (S.pages || []).filter(x => !x.hidden && x.id.startsWith('f:') && (x.chatId === c.id || x.fromId === c.id)).sort((a, b) => b.at - a.at)[0] : null;
// the owner 12-22 (Denver call prep): not a strip over the chat; the Pages button top right, next to the folder, opens the chat's page in the side panel. So the strip stays off.
function pinnedPage() { $('#pinpg')?.remove(); }
function pinnedPageStrip() {
  const c = view === 'chats' ? S.current : null, p = c && ((c.pagePin && c.pagePin !== 'none' && (S.pages || []).find(x => x.id === c.pagePin)) || autoPage(c));
  let el = $('#pinpg'); if (!p) { el?.remove(); return; }
  if (el?.dataset.chat !== c.id + '|' + p.id) {
    el?.remove(); el = document.createElement('div'); el.id = 'pinpg'; el.dataset.chat = c.id + '|' + p.id;
    el.innerHTML = '<div class="ppbox"><button class="ppbar" aria-expanded="false"></button><div class="ppfull" hidden></div></div>';
    el.querySelector('.ppbar').onclick = () => pinOpen(el.querySelector('.ppfull').hidden);
    $('#scroll').before(el);
  }
  const src0 = onMac ? p.url : p.phoneUrl, src = src0 + (src0.includes('?') ? '&' : '?') + 'v=' + Math.round(p.at || 0) + '#strip';
  el._p = p; el._c = c;
  const st = p.steps?.list || [], n = st.filter(x => x.s === 'done').length, cur = st.find(x => x.s === 'now') || st.find(x => x.s !== 'done');
  const h = `<span class="pprow"><b>${esc(p.steps?.head || p.title)}</b>${st.length ? `<span class="ppnow">${cur ? `Now: <em>${esc(cur.t)}</em>` : '<em class="ok">All done</em>'}</span><u>${n}/${st.length}</u>` : '<span class="ppnow"></span>'}<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></span>${st.length ? `<span class="ppseg">${st.map(x => `<i class="${x === cur && x.s !== 'miss' ? 'now' : x.s}"></i>`).join('')}</span>` : ''}`;
  if (el._h !== h) { el._h = h; el.querySelector('.ppbar').innerHTML = h; }
  if (el._src !== src) { el._src = src; const f = el.querySelector('iframe'); if (f) f.src = src; }
}
function pinOpen(on) {
  const el = $('#pinpg'); if (!el) return;
  const full = el.querySelector('.ppfull'), p = el._p, c = el._c;
  el.classList.toggle('open', on); el.querySelector('.ppbar').setAttribute('aria-expanded', on); full.hidden = !on;
  if (!on) { full.innerHTML = ''; return; }
  const more = sheetPages(c).filter(g => g.page?.id !== p.id).slice(0, 4);  // the chat's other pages and its folder's sites, one tap each
  full.innerHTML = `<iframe src="${esc(el._src)}" title="${esc(p.title)}" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms" allow="clipboard-write"></iframe>${more.length ? `<div class="ppmore"><span>Also here</span>${more.map((g, i) => `<button data-m="${i}" title="${esc(g.title)}">${esc(g.title)}</button>`).join('')}</div>` : ''}<div class="ppact"><button data-a="open">Open the page</button><button data-a="off">Take it off this chat</button></div>`;
  full.querySelector('[data-a=open]').onclick = () => { openPage(el._p); renderTopBits(); };
  full.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { const g = more[+b.dataset.m]; g.app ? launchApp(g.app) : (openPage(g.page), renderTopBits()); });
  full.querySelector('[data-a=off]').onclick = async () => { const r = await post('/api/pagepin', { chatId: c.id, page: 'none' }).catch(() => null); if (!r?.ok) return toast("Can't reach your Mac. It's still pinned.", 3000); c.pagePin = 'none'; const x = S.chats.find(y => y.id === c.id); if (x) x.pagePin = 'none'; el.remove(); toast('Page taken off this chat'); };
  el._hgt = 0; pinFit();
}
// as tall as the page itself, never past the typing box
function pinFit() {
  const el = $('#pinpg'), f = el?.querySelector('iframe'); if (!f) return;
  const room = $('#composer').getBoundingClientRect().top - f.getBoundingClientRect().top - el.querySelector('.ppact').offsetHeight - (el.querySelector('.ppmore')?.offsetHeight || 0) - 10;
  f.style.height = Math.max(140, Math.min(el._hgt || 420, room)) + 'px';
}
addEventListener('message', e => { const el = $('#pinpg'), f = el?.querySelector('iframe'), h = +e.data?.hqPageHeight; if (f && e.source === f.contentWindow && h > 0) { el._hgt = h; pinFit(); } });
addEventListener('resize', () => pinFit());
$('#scroll').addEventListener('click', () => { if (isPhone() && $('#pinpg.open')) pinOpen(false); }); // on the phone, tapping the chat folds it again
function pageCards(list) {
  const w = document.createElement('div'); w.className = 'pgcards';
  for (const p of list.slice(0, 3)) {
    const k = KINDS.find(x => x.id === p.kind) || KINDS.at(-1), b = document.createElement('button'); b.className = 'pgcard'; b.dataset.pid = p.id;
    b.innerHTML = `<div class="pgth">${p.thumb ? `<img src="${esc(p.thumb)}" alt="" loading="lazy">` : `<span>${k.icon}</span>`}<em>${esc(k.name.toUpperCase())}</em></div><div class="pgtt"><b>${esc(p.title)}</b><span>${isPhone() ? 'Tap to open' : 'Opens beside this chat'} ›</span></div>`;
    b.onclick = () => { const q = (S.pages || []).find(x => x.id === p.id) || p; openPage(q); renderTopBits(); };
    w.appendChild(b);
  }
  return w;
}
// a link to a page in a reply opens it beside the chat too
document.addEventListener('click', e => {
  const a = e.target.closest?.('#log a[href]'); if (!a) return;
  const p = pageAt(a.getAttribute('href')); if (!p) return;
  e.preventDefault(); e.stopPropagation(); openPage(p); renderTopBits();
}, true);
// any button or link anywhere in HQ that leads to one of the owner's pages (a file in ~/HQ-Pages, its 4801 or /hqpage/ address,
// or a site kept as a page) opens it in Pages, never a new Chrome tab (the owner 12-17: "Open the A/B player" opened a blank HQ tab)
const pageAt = u => { u = String(u || '').trim(); if (!u) return null; return pagesIn(u)[0] || (S.pages || []).find(x => !x.hidden && !x.link && x.url === u) || null; };
function showPage(p) { $('#app').classList.remove('menu'); if (view !== 'pages') go('#/pages'); setTimeout(() => { openPage(p); renderTopBits(); }, 60); }
const openLink = u => { const p = pageAt(u); if (p) return showPage(p); onMac ? post('/api/openurl', { url: u }) : window.open(u, '_blank', 'noopener'); };
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href]'); if (!a || a.closest('#log, #pageview')) return; // a reply's page link opens beside the chat (above); the page view's own buttons stay as they are
  const p = pageAt(a.getAttribute('href')); if (!p) return;
  e.preventDefault(); e.stopPropagation(); showPage(p);
}, true);
function openPage(p) {
  trArrive(); // opened right after jumping to Pages: that is one stop, not two
  if (pageOpen?.id !== p.id) { if (!(location.hash === '#/pages' && Date.now() - trBorn < 600 && !TR[trN].on)) trStep(); TR[trN].on = true; }
  pseen[p.id] = Date.now(); store.set('hq.pseen', JSON.stringify(pseen));
  pageOpen = p; pvMenu = false; renderPageView();
}
function closePage() {
  const f = TR[TR[trN]?.from]; if (f && !f.pg && !pgWent()) return history.back();
  pageOpen = null; renderPageView(); if (view === 'pages') renderPages(); renderRail(); renderTopBits(); trSave();
}
function placeNative() {
  if (!nativeOn() || pvMenu || !$('#needs').hidden || $('#srch, #modal, #pick')) { if (native) window.webkit.messageHandlers.hq.postMessage({ cmd: 'pageHide' }); return; }
  const f = $('#pageview .pvframe'); if (!f) return;
  const r = f.getBoundingClientRect();
  window.webkit.messageHandlers.hq.postMessage({ cmd: 'pageShow', url: pageOpen.link || !pageOpen.id.startsWith('f:') ? pageOpen.url : pageOpen.url + (pageOpen.url.includes('?') ? '&' : '?') + 'v=' + Math.round(pageOpen.at || 0), x: r.left, y: r.top, w: r.width, h: r.height });
}
const DEVI = { mac: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/></svg>', tablet: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 18h2"/></svg>', phone: '<svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg>' };
// the phone and tablet frames shrink to fit the space, keeping the real screen size inside
function fitDevice() {
  const d = $('#pageview .device'); if (!d) return; const b = d.parentElement.getBoundingClientRect();
  const k = Math.min(1, (b.width - 36) / (d.offsetWidth || 1), (b.height - 28) / (d.offsetHeight || 1)); d.style.transform = `scale(${k})`;
}
addEventListener('resize', () => { if (pageOpen) { fitDevice(); placeNative(); } });
function renderPageView(back) { // back: what this stop looked like, when you swiped back to it
  const v = $('#pageview'), p = pageOpen;
  const beside = !!p && view === 'chats' && !isPhone();
  v.hidden = !p; $('#main').classList.toggle('pv', !!p && !beside); $('#main').classList.toggle('pvside', beside);
  if (!p) { document.body.classList.remove('prodv'); if (native) window.webkit.messageHandlers.hq.postMessage({ cmd: 'pageHide' }); return; }
  const key = [p.id, Math.round(p.at || 0), pvDev].join('|');
  if (back && v.dataset.k === key && v.querySelector('iframe') && !v.querySelector('.pvmenu')) { if (back.pgTop) { PGW.top = back.pgTop; pgTell({ hqTo: back.pgTop }); } requestAnimationFrame(placeNative); return; } // still here, untouched: just show it again
  v.dataset.k = key;
  const k = p.kind === 'file' ? { ...KINDS.at(-1), name: 'File from a card' } : KINDS.find(x => x.id === p.kind) || KINDS.at(-1);
  const mine = view === 'chats' ? chatPages() : [], inChat = mine.some(x => x.id === p.id), byChat = inChat && mine.length > 1; // a chat's page only steps through that chat's own pages (the owner 12-22)
  const same = p.id === 'product' || p.id.startsWith('tab:') ? [] : inChat ? mine : S.pages.filter(x => x.kind === p.kind), i = same.findIndex(x => x.id === p.id);
  const fresh = p.at && Date.now() - p.at < 15 * 60e3;
  document.body.classList.toggle('prodv', p.id === 'product' || p.id.startsWith('tab:'));
  if (p.id === 'product') { if (native) window.webkit.messageHandlers.hq.postMessage({ cmd: 'pageHide' }); v.dataset.k = ''; return renderClientView(v, p); }
  const [, , dw, dh] = DEVS[pvDev];
  const src0 = onMac ? p.url : p.phoneUrl, src = p.link || !src0 ? src0 : src0 + (src0.includes('?') ? '&' : '?') + 'v=' + Math.round(p.at || 0);
  // a claude.ai page can't show inside HQ off the Mac app (claude.ai refuses to be framed). On the phone the picture and the button are
  // real links, so one tap opens it in Claude or Safari (the owner 12-24 hit this panel on old Bizapp pages and read it as broken)
  const ext = !onMac && /^https:\/\//.test(p.url || ''), lk = s => ext ? `<a href="${esc(p.url)}" target="_blank" rel="noopener" ${s}` : `<button data-a="browser" ${s}`;
  const inner = p.link && !native ? `<div class="pvoff">${p.thumb ? `${lk('class="pvoffpic">')}<img src="${esc(p.thumb)}" alt=""></${ext ? 'a' : 'button'}>` : ''}<p>This page lives on claude.ai, so it opens outside HQ.</p>${lk('class="sbtn p">')}${onMac ? 'Open in Chrome' : 'Open it'}</${ext ? 'a' : 'button'}></div>`
    : p.link ? '' : `<iframe src="${esc(src)}" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals" allow="clipboard-write; fullscreen" allowfullscreen></iframe>`;
  v.innerHTML = `<div class="pvhead" style="--k:${k.k}"><span class="ki">${k.icon}</span><div class="pvtt"><div class="pvt">${esc(p.title.toUpperCase())}</div><div class="pvm">${movable(p) ? `<button class="pvmove" title="Move this page">${k.name} · ${esc(pageSec(p).name)} <svg viewBox="0 0 24 24" class="chv"><path d="M7 10l5 5 5-5"/></svg></button>` : `<b>${k.name}</b>`} · ${dayWord(p.at)}${p.from ? ' · ' + esc(p.from) : ''}${fresh ? ' <span class="pvnew">New</span>' : ''}${same.length > 1 ? (byChat ? ` · <span class="pvjump"><button class="pvn" data-d="-1" title="Previous page" aria-label="Previous page">‹</button><button class="pvlist">${i + 1} of ${same.length} <svg viewBox="0 0 24 24" class="chv"><path d="M7 10l5 5 5-5"/></svg></button><button class="pvn" data-d="1" title="Next page" aria-label="Next page">›</button></span>` : '') : ''}</div></div>
    ${same.length > 1 && !byChat ? `<span class="pvnav"><button class="pvn" data-d="-1" aria-label="Previous">‹</button><em>${i + 1} of ${same.length}</em><button class="pvn" data-d="1" aria-label="Next">›</button></span>` : ''}
    <button class="pvdev" title="View and actions">${DEVI[pvDev]}<svg viewBox="0 0 24 24" class="chv"><path d="M7 10l5 5 5-5"/></svg></button><button class="pvx" title="Close">✕</button>
    ${pvMenu ? `<div class="pvmenu"><div class="pml">VIEW</div>${Object.entries(DEVS).map(([id, [n, d]]) => `<button data-dev="${id}">${DEVI[id]}<b>${n}</b><span>${d}</span>${pvDev === id ? '<i>✓</i>' : ''}</button>`).join('')}<div class="pmsep"></div>
      <button data-a="browser">↗ Open in the browser</button><button data-a="copy">⧉ Copy link</button>${p.chatId ? '<button data-a="chat">💬 Open its chat</button>' : ''}<button data-a="rename">✎ Rename</button>${movable(p) ? '<button data-a="move">⇄ Move to…</button>' : ''}</div>` : ''}</div>
    <div class="pvbody">${dw ? `<div class="device ${pvDev}" style="--dw:${dw}px;--dh:${dh}px"><div class="dstat"><b>${clock(Date.now())}</b>${pvDev === 'phone' ? '<u></u>' : ''}<span><svg viewBox="0 0 24 12"><path d="M2 11V8M7 11V6M12 11V4M17 11V2"/></svg><svg viewBox="0 0 26 12"><rect x="1" y="1" width="20" height="10" rx="3"/><path d="M4 6h13" stroke-width="5"/></svg></span></div><div class="pvframe">${inner}</div></div>` : `<div class="pvframe">${inner}</div>`}</div>`;
  if (net.down && !p.link && String(p.phoneUrl || '').startsWith('/hqpage/')) kept('page:' + p.id).then(x => { const f = v.querySelector('iframe'); if (!f || pageOpen?.id !== p.id) return; f.removeAttribute('src'); f.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals'); f.srcdoc = x?.text || '<body style="font:17px -apple-system;color:#aab;background:#0b0e16;padding:40px 24px;text-align:center">This page is not saved on your phone. It opens when your Mac is back.'; }); // the phone's own copy
  PGW = { top: 0, at: '', first: back?.pgAt && !onMac ? '-' : '' }; pgBack = back?.pgTop || null;
  { const fr = v.querySelector('iframe'); if (fr && back?.pgAt && !onMac) fr.src = back.pgAt; }
  fitDevice();
  v.querySelector('.pvx').onclick = closePage;
  v.querySelector('.pvdev').onclick = e => { e.stopPropagation(); pvMenu = !pvMenu; renderPageView(); };
  v.querySelector('.pvmove')?.addEventListener('click', e => { e.stopPropagation(); movePage(p); });
  v.querySelectorAll('.pvn').forEach(b => b.onclick = () => openPage(same[(i + +b.dataset.d + same.length) % same.length]));
  v.querySelector('.pvlist')?.addEventListener('click', e => {
    e.stopPropagation(); if ($('#pick')) return closePick();
    const r = e.currentTarget.getBoundingClientRect(), m = document.createElement('div'); m.id = 'pick'; m.className = 'down pgl';
    const mg = isMgrChat(S.current); m.innerHTML = `<div class="pkh">${mg ? 'PAGES FROM THIS SECTION' : "THIS CHAT'S PAGES"}</div>` + same.map((x, n) => `<button class="pki" data-n="${n}"><span>${esc(x.title)}${mg && x.from ? `<small style="display:block;opacity:.55;font-size:12px;margin-top:2px;font-family:inherit;letter-spacing:0;white-space:normal;overflow:visible;max-width:none">${esc(x.from)}</small>` : ''}</span><em>${dayWord(x.at)}</em>${x.id === p.id ? '<i>✓</i>' : ''}</button>`).join('');
    document.body.appendChild(m); m.style.maxHeight = Math.max(200, innerHeight - r.bottom - 24) + 'px'; m.style.overflowY = 'auto'; m.style.width = mg ? '380px' : '320px'; m.style.left = Math.max(8, Math.min(r.left, innerWidth - (mg ? 388 : 328))) + 'px'; m.style.top = (r.bottom + 8) + 'px';
    requestAnimationFrame(() => m.classList.add('show'));
    m.onclick = ev => { const n = ev.target.closest('.pki')?.dataset.n; if (n == null) return; closePick(); openPage(same[+n]); renderTopBits(); };
  });
  v.querySelectorAll('[data-dev]').forEach(b => b.onclick = () => { pvDev = b.dataset.dev; store.set('hq.pvdev', pvDev); pvMenu = false; renderPageView(); });
  v.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
    pvMenu = false; const a = b.dataset.a;
    if (a === 'browser') { if (onMac) await post('/api/openurl', { url: p.url }); else window.open(p.link ? p.url : p.phoneUrl, '_blank', 'noopener'); }
    if (a === 'chat') { if (location.hash === '#/c/' + p.chatId) return closePage(); openChat(p.chatId); return; }
    if (a === 'copy') toast(await hqCopy(p.url) ? 'Link copied' : 'Could not copy');
    if (a === 'move') return movePage(p);
    if (a === 'rename') { const t = prompt('Rename page', p.title); if (t && t.trim()) { await post('/api/page/rename', { id: p.id, title: t.trim() }); p.title = t.trim(); await loadPages(); } }
    renderPageView();
  });
  requestAnimationFrame(placeNative);
}
document.addEventListener('click', e => { if (pvMenu && !e.target.closest('.pvmenu') && !e.target.closest('.pvdev')) { pvMenu = false; renderPageView(); } });
async function loadPages() { [S.pages, S.vids] = await Promise.all([fetch('/api/pages').then(r => r.json()).catch(() => []), fetch('/api/videos').then(r => r.json()).catch(() => S.vids || [])]); askThumbs(S.pages.filter(p => !p.hidden)); renderHome(); renderWeekCard(); if (view === 'pages') renderPages(); renderTopBits(); pinnedPage(); renderStabs(); }  // the bar's Briefing needs the pages; a chat opened before the pages came in gets its pinned page now

// ---------- needs you pop-out ----------
const tucked = new Set((() => { try { return JSON.parse(localStorage.getItem('hq.tucked') || '[]'); } catch { return []; } })());
// hiding a row hides it on every screen you use (the owner 12-16: the phone and the Mac each kept their own list)
const tuckRow = n => { const k = needKey(n); tucked.add(k); try { localStorage.setItem('hq.tucked', JSON.stringify([...tucked])); } catch {} S.asks = (S.asks || []).filter(a => !(a.state === 'waiting' && n.chatId && a.chatId === n.chatId)); post('/api/needs/hide', { keys: [k] }).catch(() => {}); };
const needKey = n => `${n.chatId}:${n.key || n.at}`;
const liveNeeds = () => S.needs.filter(n => !tucked.has(needKey(n)));
async function loadNeeds() {
  const gotN = await fetch('/api/needs', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null); if (Array.isArray(gotN)) S.needs = gotN.filter(n => !OUTBOX.some(q => q._p === '/api/answer' && q.key === n.key && q.chatId === n.chatId)); // a dropped link keeps the last list
  const keep = new Set(S.needs.map(needKey)); for (const k of [...tucked]) if (!keep.has(k)) tucked.delete(k);
  if (gotN && tucked.size && !loadNeeds.up) { loadNeeds.up = true; post('/api/needs/hide', { keys: [...tucked] }).catch(() => {}); } // rows put away before the list was shared
  const kq = S.current && view === 'chats' ? S.needs.filter(x => x.kind === 'question' && kidsOf(S.current).some(k => k.id === x.chatId)).map(needKey).join() : ''; if (kq !== (loadNeeds.kq || '')) { loadNeeds.kq = kq; renderLog(); }
  try { localStorage.setItem('hq.tucked', JSON.stringify([...tucked])); } catch {}
  const n = needCount(), R = needRows();
  $('#needn').textContent = n;
  const face = x => `<i class="nf" style="${tileTint(x.emoji)}" data-tip="${esc(splitE(x.chat || x.from || '')[1])}">${x.emoji ? emoEl(x.emoji) : x.icon || ICONS.folder}</i>`;
  const pick = (l, k) => { const seen = new Set(); return l.map(x => ({ ...x, emoji: x.kind === 'todo' ? '' : rowEmoji(x), icon: x.kind === 'todo' ? ICONS.out : '' })).filter(x => { const key = x.emoji || x.icon + (x.chatId || x.chat); return !seen.has(key) && seen.add(key); }).slice(0, k); };
  const tdo = pick([...R.asks, ...R.todo], 2), rdy = pick(R.ready, tdo.length ? 1 : 2);
  $('#needtab').innerHTML = `<b id="needn">${n}</b>` + tdo.map(face).join('') + (tdo.length && rdy.length ? '<hr>' : '') + rdy.map(face).join('') + '<svg viewBox="0 0 24 24" class="chv"><path d="M15 6l-6 6 6 6"/></svg>';
  $('#needtab').hidden = !n; placeTab();
  $('#mneed').hidden = !n; $('#mneed').textContent = n;
  if (!n) $('#needs').hidden = true;
  if (!$('#needs').hidden) renderNeeds();
  renderAsks();
  renderHome(); renderCneeds();
  decCount();
  if (view === 'decisions' && heldSig() !== HELDSIG) { if (typingNote()) IBLATER = true; else renderDecisions(); }
}
const gotIt = new Set((() => { try { return JSON.parse(localStorage.getItem('hq.gotit') || '[]'); } catch { return []; } })());
const saveGot = id => { gotIt.add(id); try { localStorage.setItem('hq.gotit', JSON.stringify([...gotIt].slice(-400))); } catch {} };
// everything that needs the owner: a chat asking, a decision due, and finished work to look at
function needRows() {
  const live = liveNeeds().filter(n => !gotIt.has('t:' + n.id)), asks = live.filter(n => n.kind !== 'todo'), todo = live.filter(n => n.kind === 'todo');
  for (const a of S.asks || []) if (a.state === 'waiting' && !gotIt.has('t:' + a.id) && !asks.some(n => n.chatId && n.chatId === a.chatId)) asks.push({ id: a.id, chatId: a.chatId, chat: a.chat, title: a.title, at: a.at, kind: 'question', loya: true, text: a.note, link: a.link });
  const dec = (typeof IB === 'undefined' ? [] : IB).filter(x => x.status === 'open' && x.kind !== 'send' && !gotIt.has('d:' + x.id))
    .sort((a, b) => /today|now/i.test(b.due || '') - /today|now/i.test(a.due || '') || b.createdAt - a.createdAt);
  const ready = (S.asks || []).filter(a => a.state === 'done' && !gotIt.has('a:' + a.id));
  return { asks, todo, dec, ready };
}
const needCount = () => { const r = needRows(); return r.asks.length + r.todo.length + r.ready.length; }; // decisions keep their own count on the Decisions button
const ago2 = t => { const a = ago(t); return a === 'now' ? a : a + ' ago'; };
// an app-style tile in the emoji's own color, so each chat is easy to spot
const tints = {};
function tileTint(e) {
  if (!e || /^(🧭|📁)/u.test(e)) return '';
  if (/^[💵💰💸🤑]/u.test(e)) return '--tint:#57b06a';
  if (tints[e] == null) try {
    const c = document.createElement('canvas'); c.width = c.height = 24; const g = c.getContext('2d', { willReadFrequently: true }); g.font = '20px "Apple Color Emoji"'; g.textBaseline = 'top'; g.fillText(e, 0, 2);
    const d = g.getImageData(0, 0, 24, 24).data; let r = 0, q = 0, b = 0, w = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 120) { const sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); r += d[i] * sat; q += d[i + 1] * sat; b += d[i + 2] * sat; w += sat; }
    tints[e] = w > 4000 ? `--tint:rgb(${r / w | 0} ${q / w | 0} ${b / w | 0})` : '';
  } catch { tints[e] = ''; }
  return tints[e];
}
const rowEmoji = x => { const c = S.chats.find(y => y.id === x.chatId); return c ? chatEmoji(c) : splitE(x.title || x.chat || '')[0]; };
// the choices for a card, so it can be answered right in the Needs you list
function needOpts(n) {
  if (n.loya || !n.key) return [];
  if (n.kind === 'permission') { const P = plainAsk(n), l = [{ label: 'Yes, do it', does: P.yes, rec: P.pick === 'yes', body: { allow: true } }, ...(P.instead ? [{ label: P.instead.label, does: P.instead.does, rec: P.pick === 'instead', body: { allow: false, note: P.instead.label } }] : []), { label: 'No, skip it', does: P.no, rec: P.pick === 'no', body: { allow: false } }]; return l.sort((a, b) => !!b.rec - !!a.rec); }
  const q = n.input?.questions; if (n.kind !== 'question' || q?.length !== 1 || q[0].multiSelect || !q[0].options?.length) return [];
  return q[0].options.map(o => ({ label: o.label.replace(/\s*\(recommended\)/i, ''), does: o.description || '', rec: /\(recommended\)/i.test(o.label), body: { allow: true, answers: { [q[0].question]: o.label } } }));
}
function renderNeeds() {
  const box = $('#needs'), { asks, todo, dec, ready } = needRows(), total = needCount();
  const ico = x => { const e = rowEmoji(x); return `<span class="ic" style="${tileTint(e)}">${e ? emoEl(e) : ICONS.folder}</span>`; };
  const cell = (key, icon, title, at, text, acts, alts) => `<div class="ni${alts ? ' has' : ''}" data-key="${esc(key)}"><button class="nx" data-tip="Hide from this list">×</button><button class="m">${icon}<span class="mm"><span class="tt"><b>${esc(title)}</b><em>@${at || 0}</em></span><span class="dd">${esc(text)}</span></span></button>${acts.length ? `<div class="ab">${acts.map(([k, l, c]) => `<button data-do="${k}" class="${c || ''}">${l}</button>`).join('')}</div>` : ''}${alts ? `<div class="nopt">${alts.map((o, j) => `<button data-alt="${j}" class="${o.rec ? 'rec' : ''}"><b>${esc(o.label)}${o.rec ? '<u>My pick</u>' : ''}</b>${o.does ? `<small>${esc(o.does)}</small>` : ''}</button>`).join('')}</div>` : ''}</div>`;
  const CK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const sect = (n, name, icon) => `<div class="nsec"><i>${icon}</i><b>${n}</b> ${name}</div>`;
  let h = `<div class="nh"><h3>Needs you</h3><b>${total}</b><button id="tuck">Tuck away <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button></div>`;
  const both = asks.length + todo.length && ready.length; // the two headings only when there are two kinds
  if (asks.length + todo.length) h += (both ? sect(asks.length + todo.length, 'TO DO', ICONS.bolt) : '') + todo.map((t, i) => cell('t' + i, `<span class="ic act">${ICONS.out}</span>`, splitE(t.chat)[1], t.at, t.text, [t.link ? ['link', t.label || 'Open', 'go'] : ['open', 'Open', 'go'], ['hide', CK + 'Done'], ['hide', 'Dismiss']])).join('') + asks.map((n, i) => {
    const t = n.kind === 'permission' ? plainAsk(n).q + (plainAsk(n).pick ? ` My pick: ${plainAsk(n).pick === 'yes' ? 'Yes' : plainAsk(n).pick === 'instead' ? plainAsk(n).instead.label : 'No'}. ${plainAsk(n).pickWhy}` : '') : n.kind === 'question' && !n.loya ? 'Asks: ' + (qWords(n.input?.questions?.[0]?.question) || 'a question') : n.kind === 'blocked' && !/\?$/.test(n.text || '') ? 'Wants you to say: ' + n.text : n.text;
    const alts = needOpts(n); if (alts.length) return cell('n' + i, ico(n), splitE(n.chat)[1], n.at, n.kind === 'permission' ? [plainAsk(n).q, plainAsk(n).note].filter(Boolean).join(' ') : qWords(n.input.questions[0].question), [], alts, n);
    return cell('n' + i, ico(n), splitE(n.chat)[1], n.at, t, n.kind === 'permission' ? [['allow', 'Yes', 'go'], ['deny', 'No'], ['open', 'Open']] : [['open', n.kind === 'question' && !n.loya || n.kind === 'blocked' ? 'Answer' : 'Open', 'go']]);
  }).join('');
  if (ready.length) h += (both ? sect(ready.length, 'READY FOR YOU', CK) : '') + (ready.length > 1 ? `<button class="nclear">${CK}Got all ${ready.length}</button>` : '') + ready.map((a, i) => cell('r' + i, ico(a), splitE(a.chat)[1], a.doneAt || a.at, a.note, [['open', 'Open', 'go'], ['got', CK + 'Got it']])).join('');
  if (!total) h += '<div class="nempty">All clear. Nothing needs you.</div>';
  if (box.dataset.h === h && box.childElementCount) return; // unchanged: leave the buttons alone, so a tap is never lost to a redraw
  box.dataset.h = h; const keep = box.scrollTop; box.innerHTML = h.replace(/(<em>)@(\d+)(<\/em>)/g, (_, a, t, b) => a + ago2(+t) + b); box.scrollTop = keep;
  const close = tuckNeeds;
  box.querySelectorAll('.ni').forEach(d => {
    const k = d.dataset.key, x = { n: asks, t: todo, r: ready }[k[0]][+k.slice(1)];
    const gone = () => { d.classList.add('gone'); setTimeout(async () => { box.dataset.h = ''; await loadNeeds(); }, 200); };
    const main = () => { goTo(x); close(); };
    const hide = () => { if (k[0] === 'n' && !x.loya) { tuckRow(x); } else { saveGot((k[0] === 'r' ? 'a:' : 't:') + x.id); post('/api/asks/hide', { id: x.id }); } gone(); };
    const say = async body => { d.querySelectorAll('button').forEach(b => b.disabled = true); const r = await post('/api/answer', { chatId: x.chatId, key: x.key, ...body }).catch(() => null); if (!r?.ok) toast(/restarted/.test(r?.error || '') ? 'That chat restarted, so the question is gone. It will ask again if it needs to.' : r?.error ? 'Already answered' : "That didn't go through. Try again.", 4000); gone(); };
    d.querySelectorAll('[data-alt]').forEach(b => b.onclick = e => { e.stopPropagation(); const o = needOpts(x)[+b.dataset.alt]; if (o) say(o.body); });
    d.querySelector('.m').onclick = main; d.querySelector('.nx').onclick = hide;
    d.querySelectorAll('[data-do]').forEach(b => b.onclick = () => ({
      open: main, hide, got: hide, link: () => openLink(x.link),
      allow: () => say({ allow: true }), always: () => say({ allow: true, always: true }), deny: () => say({ allow: false }),
    })[b.dataset.do]());
  });
  box.querySelector('.nclear')?.addEventListener('click', async () => { for (const a of ready) { saveGot('a:' + a.id); post('/api/asks/hide', { id: a.id }); } box.dataset.h = ''; await loadNeeds(); });
  box.querySelector('.nmore')?.addEventListener('click', () => { dTab = 'decide'; go('#/decisions'); close(); });
  $('#tuck').onclick = close;
}
// slide back into the corner: the Tuck away button, or a click anywhere else (a page inside HQ takes the click, so its window losing focus counts too)
function tuckNeeds() { $('#needsdim').classList.remove('on'); const b = $('#needs'); if (b.hidden || b.classList.contains('bye')) return; b.classList.add('bye'); setTimeout(() => { b.hidden = true; b.classList.remove('bye'); }, isPhone() ? 240 : 170); }
{ // on the phone the list slides over a dimmed page: tap the page, or swipe the list right, to put it away
  const dim = document.createElement('div'), box = $('#needs'); dim.id = 'needsdim'; box.before(dim); dim.onclick = tuckNeeds;
  new MutationObserver(() => dim.classList.toggle('on', !box.hidden && !box.classList.contains('bye') && isPhone())).observe(box, { attributes: true, attributeFilter: ['hidden', 'class'] });
  let x = 0, y = 0, go = 0;
  box.addEventListener('touchstart', e => { x = e.touches[0].clientX; y = e.touches[0].clientY; go = 0; }, { passive: true });
  box.addEventListener('touchmove', e => { const dx = e.touches[0].clientX - x, dy = e.touches[0].clientY - y; if (!go && Math.abs(dy) > 10 && Math.abs(dy) > dx) go = -1; if (!go && dx > 12) go = 1; if (go > 0) { e.preventDefault(); box.style.transition = 'none'; box.style.translate = Math.max(0, dx) + 'px 0'; } }, { passive: false });
  const end = e => { if (go > 0) { const dx = e.changedTouches[0].clientX - x; box.style.transition = 'translate .2s'; box.style.translate = ''; if (dx > 70) tuckNeeds(); } go = 0; };
  box.addEventListener('touchend', end); box.addEventListener('touchcancel', end);
}
document.addEventListener('pointerdown', e => { if (!$('#needs').hidden && !e.target.closest('#needs, #pdrawer, #needtab, #asksbar, #mneed, #toast')) tuckNeeds(); }, true);
addEventListener('blur', () => { if (document.activeElement?.tagName === 'IFRAME') tuckNeeds(); });
$('#needtab').onclick = () => { if (tabDrag.moved) return; const b = $('#needs'); if (!b.hidden) return tuckNeeds(); b.hidden = false; renderNeeds(); placeNeeds(); };
// hold the tab and slide it up or down when it covers something (the owner 12-17). It stops at the line under the page title and at the page's bottom edge.
// Kept on this device as 0 (top) to 1 (bottom), so it still fits when the window changes size. Never moved = the place it always had.
var tabDrag = { moved: false, head: 64 }; // var: the first paint can run before this line
function tabRange() {
  const t = $('#needtab'), m = $('#main').getBoundingClientRect(), h = $('#top').getBoundingClientRect(); if (h.height) tabDrag.head = h.bottom - m.top;
  let end = m.bottom - 3;
  if (isPhone()) { const was = t.style.cssText; t.style.cssText = ''; end = t.getBoundingClientRect().bottom; t.style.cssText = was; } // the phone keeps clear of the message box and the home bar
  const lo = m.top + tabDrag.head + 1; return [lo, Math.max(lo, end - t.offsetHeight)];
}
function setTab(y) { const t = $('#needtab'); t.style.setProperty('top', y + 'px', 'important'); t.style.setProperty('bottom', 'auto', 'important'); }
function placeTab() {
  const at = parseFloat(store.get('hq.needtab')); if (isNaN(at) || !tabDrag || tabDrag.on || $('#needtab').hidden) return;
  const [lo, hi] = tabRange(); setTab(lo + (hi - lo) * Math.min(1, Math.max(0, at)));
}
// on the Mac the list opens beside the tab, wherever you left it
function placeNeeds() {
  const b = $('#needs'); b.style.top = b.style.bottom = b.style.maxHeight = b.style.transformOrigin = ''; if (isPhone() || store.get('hq.needtab') == null) return;
  const r = $('#needtab').getBoundingClientRect(), up = r.top + r.height / 2 < innerHeight / 2;
  if (up) { const y = Math.max(20, r.top - 10); b.style.top = y + 'px'; b.style.bottom = 'auto'; b.style.maxHeight = innerHeight - y - 20 + 'px'; b.style.transformOrigin = '100% 15%'; }
  else { const y = Math.max(20, innerHeight - r.bottom - 90); b.style.bottom = y + 'px'; b.style.maxHeight = innerHeight - y - 60 + 'px'; }
}
{
  const t = $('#needtab'); let y0 = 0, top0 = 0, lim = [0, 0];
  t.addEventListener('mousedown', e => { if (!e.button) e.preventDefault(); }); // or the Mac window highlights the page's text behind the tab as you drag (the owner 12-17)
  t.addEventListener('pointerdown', e => { tabDrag.moved = false; if (e.button) return; y0 = e.clientY; top0 = t.getBoundingClientRect().top; lim = tabRange(); tabDrag.on = true; try { t.setPointerCapture(e.pointerId); } catch {} });
  t.addEventListener('pointermove', e => {
    if (!tabDrag.on) return; const dy = e.clientY - y0; if (!tabDrag.moved && Math.abs(dy) < 5) return; // a small wobble is still a click
    if (!tabDrag.moved) { tabDrag.moved = true; t.classList.add('drag'); if (!$('#needs').hidden) tuckNeeds(); }
    setTab(Math.min(lim[1], Math.max(lim[0], top0 + dy)));
  });
  const end = () => { if (!tabDrag.on) return; tabDrag.on = false; t.classList.remove('drag'); if (!tabDrag.moved) return;
    const [lo, hi] = tabRange(); store.set('hq.needtab', hi > lo ? ((t.getBoundingClientRect().top - lo) / (hi - lo)).toFixed(4) : '1'); placeTab(); };
  t.addEventListener('pointerup', end); t.addEventListener('pointercancel', end); t.addEventListener('lostpointercapture', end);
  addEventListener('resize', placeTab); new MutationObserver(placeTab).observe($('#app'), { attributes: true, attributeFilter: ['class'] });
}

// above the CEO's text box: who else is waiting, one tap each
let cnOpen = false;
function renderCneeds() {
  const el = $('#cneeds'); if (!el) return; const on = view === 'chats' && S.current && S.current.id === ceoChat()?.id, l = on ? needRows().asks.filter((x, i, a) => x.chatId && x.chatId !== S.current.id && a.findIndex(y => y.chatId === x.chatId) === i) : [];
  el.hidden = !l.length; if (!l.length) return;
  // phone (the owner 12-13): the stack of chips covered the chat, so it's one small pill; tap it to see who
  const fold = isPhone() && !cnOpen, chips = l.slice(0, 4).map((x, i) => { const [e, n] = splitE(x.title || x.chat || ''); return `<button data-i="${i}"><i>${e ? emoEl(e) : esc((n[0] || '?').toUpperCase())}</i>${esc(short(n, 30))}<u></u></button>`; }).join('');
  el.classList.toggle('cnfold', isPhone()); el.classList.toggle('open', isPhone() && cnOpen);
  el.innerHTML = isPhone() ? `<button class="cnp"><u></u>${l.length} need${l.length === 1 ? 's' : ''} you<em>${cnOpen ? '⌄' : '›'}</em></button>${fold ? '' : `<div class="cnl">${chips}</div>`}` : `<span>${l.length} NEED${l.length === 1 ? 'S' : ''} YOU</span>` + chips;
  el.querySelector('.cnp')?.addEventListener('click', () => { cnOpen = !cnOpen; renderCneeds(); });
  el.querySelectorAll('button[data-i]').forEach(b => b.onclick = () => { cnOpen = false; openChat(l[+b.dataset.i].chatId); });
}

// ---------- last word + nudge ----------
const NUDGE = "Where does this stand? If you need me, ask me on a question card. If you're waiting on something, say what and set a timer to check back. If it's finished, say done.";
let lwOpen = false;
function lastLine(t) {
  const plain = String(t || '').replace(/```[\s\S]*?```/g, '').replace(/[#*_`>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
  const lines = plain.split('\n').map(x => x.trim().replace(/^(?:[-+]\s*)?(?:\[[ xX>]\]\s*)?(?:\d+\.\s*)?/, '')).filter(Boolean);
  return short(lines.at(-1) || plain, 160);
}
function renderLastWord() {
  const el = $('#lastword'), c = S.current, lw = S.lastWord;
  if (!c || !lw?.text || S.status !== 'idle' || S.live) { el.hidden = true; return; }
  el.hidden = false;
  // a one-tap Done beside it (the owner 12-15: "what do I press to make a chat green?"); managers are never done
  const doneB = c.kind === 'ceo' || c.desk ? '' : `<button class="lwdone${c.done ? ' on' : ''}" title="${c.done ? 'Marked done. Tap to undo' : 'Mark this chat done (green)'}">${c.done ? '✓ Done' : '✓ Mark done'}</button>`;
  const doneTap = () => { const d = el.querySelector('.lwdone'); if (d) d.onclick = () => post('/api/done', { chatId: c.id, done: !c.done }); };
  el.classList.toggle('ph', isPhone() && !!doneB);
  if (isPhone()) { el.innerHTML = doneB ? `<div class="lwrow">${doneB}</div>` : ''; el.hidden = !doneB; doneTap(); return; }
  const quote = lastLine(lw.text);
  const link = (lw.text.match(/https?:\/\/[^\s)\]>"']+/) || [])[0];
  if (!lwOpen) {
    el.innerHTML = `<div class="lwrow"><button class="lwpill"><i></i><span>“${esc(quote)}”</span> ⌄</button>${doneB}</div>`;
    el.querySelector('.lwpill').onclick = () => { lwOpen = true; renderLastWord(); }; doneTap();
    return;
  }
  const sub = c.done ? 'Marked done. Nudge it to pick it back up.' : c.blocked ? `Waiting on you: ${c.blocked}` : isWaiting(c) ? 'Waiting on your answer above.' : doneB ? 'Nudge asks where it stands. Mark done files it away.' : 'Nudge asks where it stands.';
  el.innerHTML = `<div class="lwbox"><div class="l"><div class="k">💬 Its last word <b>· ${ago(lw.at) || 'now'} ago</b></div><div class="q" title="Show all">“${esc(quote)}” ⌃</div><div class="s">${esc(sub)}</div></div>
    <div class="a"><button class="lwbtn p" id="nudge">Nudge</button>${doneB ? `<button class="lwbtn" id="mdone">${c.done ? 'Undo done' : 'Mark done'}</button>` : ''}${link ? `<a class="lwbtn" id="olink" href="${esc(link)}" target="_blank" rel="noopener">↗ Open link</a>` : ''}</div></div>`;
  el.querySelector('.q').onclick = () => { lwOpen = false; renderLastWord(); };
  $('#nudge').onclick = async () => { if (c.done) await post('/api/done', { chatId: c.id, done: false }); await post('/api/send', { chatId: c.id, text: NUDGE }); };
  if ($('#mdone')) $('#mdone').onclick = () => post('/api/done', { chatId: c.id, done: !c.done });
}

// ---------- transcript ----------
const CLAUDE_MARK = '<svg viewBox="0 0 24 24" class="cmark"><path d="M12 12L21.5 12M12 12L20.2 16.75M12 12L16.75 20.2M12 12L12 21.5M12 12L7.25 20.2M12 12L3.8 16.75M12 12L2.5 12M12 12L3.8 7.25M12 12L7.25 3.8M12 12L12 2.5M12 12L16.75 3.8M12 12L20.2 7.25"/></svg>'; // LOYA's blue star: 12 solid rays (the owner 12-11)
const COPY_ICON = '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>';
// messages that came from another chat or from HQ itself, folded to one grey line
const RELAY_RE = /^(Another Claude session sent|\[From |\[HQ |From .{1,80}?\((local_|uds:)|DECISION from |APPROVAL from |📬 )/;
const clock = t => t ? new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
function took(ms) { const s = Math.max(1, Math.round(ms / 1000)); if (s < 60) return s + 's'; const m = Math.round(s / 60); if (m < 60) return m + 'm'; return `${Math.floor(m / 60)}h ${m % 60}m`; }
const dashes = ms => '<span class="dash">' + '<i></i>'.repeat(ms < 30e3 ? 1 : ms < 120e3 ? 2 : ms < 600e3 ? 3 : 4) + '</span>';
// the note a chat writes itself is for the chat: sorted here into parts the owner can read (the owner 12-16)
const MEMPART = [
  [/current work|state now|where (it|things|we)/i, 'now', 'Working on'], [/next step/i, 'now', 'Next up'],
  [/pending|still to do|open items|to.?do/i, 'todo', ''], [/messages/i, 'msgs', ''], [/primary request|intent/i, 'ask', ''],
  [/concept|constraint|rules/i, 'tech', 'What it keeps in mind'], [/files|code/i, 'tech', 'Files it worked in'], [/error/i, 'tech', 'What went wrong and the fix'], [/problem|solving|checks/i, 'tech', 'What it worked out'],
];
const MEMNAME = { now: 'Where it left off', todo: 'Still to do', ask: 'What you asked for', msgs: 'Your messages', tech: 'Behind the scenes' };
function memoryParts(text) {
  const t = String(text || '').replace(/<(tools-used-before-summary|system-reminder|analysis)>[\s\S]*?<\/\1>/g, '').replace(/^[\s\S]*?\bSummary:\s*\n/, '').replace(/^\s*This session is being continued[^\n]*\n+/, '').replace(/<\/?summary>/g, '')
    .replace(/\n\s*(If you need specific details from before compaction|Continue the conversation from where it left off|The messages after this summary are the most recent)[\s\S]*$/, '\n');
  const secs = []; let last = 0, code = false;
  for (const line of t.split('\n')) {
    if (/^\s*```/.test(line)) code = !code;
    const m = !code && line.match(/^(?:#{1,4}\s*)?(?:\*\*)?(\d{1,2})\.\s+(.*)$/), head = m && m[2].split(/:(?!\/)/)[0], kind = m && +m[1] > last && +m[1] <= last + 3 && MEMPART.find(p => p[0].test(head.slice(0, 70)));
    if (kind) { last = +m[1]; const rest = m[2].slice(head.length).replace(/^[:*\s]+/, ''); secs.push({ k: kind[1], h: kind[2], lines: rest ? [rest] : [] }); }
    else if (secs.length) secs.at(-1).lines.push(line); else if (line.trim()) secs.push({ k: 'now', h: '', lines: [line] });
  }
  const out = {};
  for (const s of secs) {
    const ind = s.lines.slice(s.lines.length > 1 && !/^\s/.test(s.lines[0]) ? 1 : 0).filter(l => l.trim()).map(l => l.match(/^ */)[0].length), cut = ind.length ? Math.min(...ind) : 0;
    const body = s.lines.map(l => l.slice(0, cut).trim() ? l : l.slice(cut)).join('\n').trim(); if (!body) continue;
    (out[s.k] ||= []).push({ h: s.h, body, n: (body.match(/^(?:[-*]|\d+\.)\s+\S/gm) || []).length });
  }
  return out;
}
function memoryCounts(t) { const p = memoryParts(t), n = k => (p[k] || []).reduce((a, x) => a + x.n, 0); return { msgs: n('msgs'), todo: n('todo') }; }
function relayEl(it) {
  const d = document.createElement('details'); d.className = 'relay';
  const first = it.text.replace(/\s+/g, ' ').replace(/^Another Claude session sent a message:\s*/i, '').replace(/<[^>]+>/g, ' ').trim();
  const m = first.match(/^\[(?:HQ )?(?:message|job|note)? ?from ([^\],]+)[^\]]*\]\s*(.*)$/i), who = m ? m[1].replace(/^your routine /, '') : 'another chat', say = m ? m[2] : first;
  d.innerHTML = `<summary>Message from <u>${esc(who)}</u> <span>${esc(short(say, 140))}</span><em>›</em></summary><div class="rbody">${esc(it.text)}</div>`;
  return d;
}
const MEMEL = new Map(); // the log is rebuilt on every new line: the same card goes back in, so an open note or a half typed fix stays
function memoryEl(it) {
  const had = MEMEL.get(it.key); if (had && it.key) return had;
  const w = document.createElement('div'); w.className = 'memwrap'; if (MEMEL.size > 40) MEMEL.clear(); if (it.key) MEMEL.set(it.key, w);
  const n = memoryCounts(it.text), bits = [n.msgs && `${n.msgs} of your messages`, n.todo && `${n.todo} thing${n.todo === 1 ? '' : 's'} still to do`].filter(Boolean);
  w.innerHTML = `<div class="freshdiv"><span>Wrote itself a note and started fresh</span></div>
    <div class="membox"><div class="memcard"><span class="mi"><svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></svg></span><div class="mt"><b>What the chat remembers</b><span>${bits.length ? bits.join(' and ') + '.' : 'Its notes on everything so far.'}</span></div><button class="mread" aria-expanded="false">Read it <em>›</em></button></div></div>`;
  const box = w.querySelector('.membox'), btn = w.querySelector('.mread');
  // opens right here, and any line can be fixed; the fix goes to the chat (the owner 12-11)
  const toggle = () => {
    let full = w.querySelector('.memfull'); const open = !full || full.hidden;
    btn.innerHTML = open ? 'Close <em class="up">›</em>' : 'Read it <em>›</em>'; btn.setAttribute('aria-expanded', open); box.classList.toggle('open', open);
    if (full) full.hidden = !open; else box.appendChild(full = memoryFull(it, toggle));
    stick = false; pinUntil = 0; // bring it up to the top, so it is plain that it opened
    requestAnimationFrame(() => box.scrollIntoView({ block: open ? 'start' : 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  };
  btn.onclick = e => { e.stopPropagation(); toggle(); };
  w.querySelector('.memcard').onclick = toggle;
  return w;
}
function memoryFull(it, close) {
  const full = document.createElement('div'); full.className = 'memfull'; const parts = memoryParts(it.text), keys = Object.keys(MEMNAME).filter(k => parts[k]);
  full.innerHTML = `<p class="memtip">This chat got long, so it wrote itself these notes and carries on from them. See something wrong? ${innerWidth < 861 ? 'Tap' : 'Click'} the line and fix it.</p>` + keys.map((k, i) => {
    const c = (k === 'todo' || k === 'msgs') && parts[k].reduce((a, x) => a + x.n, 0);
    return `<section class="memsec ${k}${i ? '' : ' on'}"><button class="memh" aria-expanded="${!i}"><b>${MEMNAME[k]}</b>${c ? `<i>${c}</i>` : ''}${k === 'tech' ? '<span>The details only the chat needs</span>' : ''}<em>›</em></button><div class="memtext">${parts[k].map(x => (x.h && parts[k].length > 1 ? `<h5>${x.h}</h5>` : '') + md(x.body.replace(/(```[\s\S]*?```|`[^`\n]*`)|~/g, (m, c) => c || '\\~'))).join('')}</div></section>`;
  }).join('') + `<button class="memend">Close</button>`;
  full.querySelector('.memend').onclick = close;
  full.querySelectorAll('.memh').forEach(h => h.onclick = () => h.setAttribute('aria-expanded', h.parentNode.classList.toggle('on')));
  // each line's own words become one clickable line; the points under it stay their own lines
  full.querySelectorAll('.memtext li, .memtext p').forEach(el => {
    if (el.tagName === 'P' && el.closest('li')) return;
    const own = []; for (const c of el.childNodes) { if (c.nodeType === 1 && /^(UL|OL|PRE|TABLE|BLOCKQUOTE)$/.test(c.tagName)) break; own.push(c); }
    if (!own.some(c => c.textContent.trim())) return;
    const ln = document.createElement('div'); ln.className = 'memnote'; el.insertBefore(ln, own[0]); ln.append(...own);
    const pen = document.createElement('button'); pen.className = 'mempen'; pen.title = 'Fix this line'; pen.setAttribute('aria-label', 'Fix this line'); pen.innerHTML = EDIT_ICON; ln.appendChild(pen);
    ln.onclick = e => {
      if (ln.classList.contains('fixing') || e.target.closest('a') || String(getSelection())) return;
      const old = ln.innerText.trim(); ln.classList.add('fixing');
      const fx = document.createElement('div'); fx.className = 'memfix';
      fx.innerHTML = `<textarea rows="3" aria-label="The right version"></textarea><div class="memfb"><button class="mbtn p">Send fix to the chat</button><button class="mbtn">Cancel</button><span>The chat uses your version from now on.</span></div>`;
      const ta = fx.querySelector('textarea'), chat = S.current?.id; ta.value = old; ln.after(fx); ta.style.height = Math.min(260, ta.scrollHeight + 4) + 'px'; ta.focus({ preventScroll: true }); fx.scrollIntoView({ block: 'nearest' });
      const done = () => { fx.remove(); ln.classList.remove('fixing'); };
      fx.querySelectorAll('button')[1].onclick = done;
      fx.querySelectorAll('button')[0].onclick = async () => {
        const nw = ta.value.trim(); if (!nw || nw === old || !chat) return done();
        const r = await post('/api/send', { chatId: chat, text: `Fix to your notes (from your memory card): this line is wrong.\nWas: ${old}\nShould be: ${nw}\nUse the fixed version from now on. No need to reply beyond "Fixed".` }).catch(() => null);
        if (!r || r.error) return toast(r?.error || "Can't reach your Mac", 4000);
        ln.textContent = nw; ln.classList.add('fixed'); ln.onclick = null; done(); toast('Fix sent to the chat');
      };
    };
  });
  return full;
}
function footEl(it) {
  const f = document.createElement('div'); f.className = 'mfoot';
  const ran = it.ran && it.ran.ms > 20000 ? `<span class="mran" title="How long this job took, and what it would cost on the API (your plan covers it)">${it.ran.ms >= 3600e3 ? (it.ran.ms / 3600e3).toFixed(1) + ' hr' : Math.max(1, Math.round(it.ran.ms / 60e3)) + ' min'}${it.ran.usd >= 0.01 ? ' · $' + it.ran.usd.toFixed(2) : ''}</span>` : '';
  f.innerHTML = `${CLAUDE_MARK}<button class="mcopy" title="Copy">${COPY_ICON}</button><span>${clock(it.at)}</span>${ran}`;
  f.querySelector('.mcopy').onclick = async e => { const b = e.currentTarget; if (!(await hqCopy(it.text))) return toast('Could not copy'); b.classList.add('ok'); setTimeout(() => f.querySelector('.mcopy')?.classList.remove('ok'), 1200); };
  return f;
}
// under your own message, like LOYA: copy, edit (puts it back in the box), send again, and the time
const EDIT_ICON = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>', AGAIN_ICON = '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5"/></svg>';
const FORK_ICON = '<svg viewBox="0 0 24 24"><path d="M6 3v12M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 9c0 5-6 6-12 6"/></svg>';
function userFoot(it) {
  const cut = (it.text || '').search(/\n\n\[HQ (?:message|note|job) from /), text = cut > 0 ? it.text.slice(0, cut) : it.text || '';
  const f = document.createElement('div'); f.className = 'ufoot';
  f.innerHTML = `<button class="ucopy" title="Copy">${COPY_ICON}</button><button class="uedit" title="Edit">${EDIT_ICON}</button><button class="uagain" title="Send again">${AGAIN_ICON}</button><button class="ufork" title="New chat from here" aria-label="New chat from here">${FORK_ICON}</button><span>${clock(it.at)}</span>`;
  f.querySelector('.ucopy').onclick = async e => { const b = e.currentTarget; if (!(await hqCopy(text))) return toast('Could not copy'); b.classList.add('ok'); setTimeout(() => b.classList.remove('ok'), 1200); };
  f.querySelector('.ufork').onclick = async e => {
    const b = e.currentTarget; if (!S.current) return; b.disabled = true;
    const r = await post('/api/fork', { chatId: S.current.id, key: it.key }).catch(() => null);
    b.disabled = false;
    if (!r?.chat) return toast(r?.error || "Can't reach your Mac", 4000);
    boxSet(r.chat.id, r.text); location.hash = '#/c/' + r.chat.id; toast('New chat from here. The old one is unchanged.', 3500);
  };
  f.querySelector('.uedit').onclick = () => { input.value = text; input.dispatchEvent(new Event('input')); input.focus(); input.setSelectionRange(text.length, text.length); };
  f.querySelector('.uagain').onclick = async e => { if (!S.current) return; e.currentTarget.disabled = true; if (S.current.done) post('/api/done', { chatId: S.current.id, done: false }); await post('/api/send', { chatId: S.current.id, text }); toast('Sent again'); };
  return f;
}
// the top of a long chat: one button brings in the messages above it
function olderEl(it) {
  const d = document.createElement('div'); d.className = 'olderm'; d.innerHTML = '<button>Show earlier messages</button>';
  d.firstChild.onclick = async e => {
    const id = S.current?.id, b = e.currentTarget; b.disabled = true; b.textContent = 'Loading…';
    const r = await fetch(`/api/chat/${id}?before=${it.before}`).then(r => r.json()).catch(() => null);
    if (S.current?.id !== id) return;
    if (!r?.items) { b.disabled = false; b.textContent = 'Show earlier messages'; return; }
    const sc = $('#scroll'), was = sc.scrollHeight - sc.scrollTop, have = new Set(S.items.map(x => x.key)); have.delete('older');
    S.items = r.items.filter(x => !have.has(x.key)).concat(S.items.filter(x => x.kind !== 'older')); renderLog(); sc.scrollTop = sc.scrollHeight - was;
  };
  return d;
}
// the open chat moved on somewhere else (the Claude app, LOYA): bring in what's new without losing your place
let freshT = 0;
async function freshen(id) {
  if (Date.now() - freshT < 4000 || document.hidden) return; freshT = Date.now();
  const r = await fetch('/api/chat/' + id).then(r => r.json()).catch(() => null);
  if (!r?.chat || S.current?.id !== id || S.status !== 'idle' || S.live) return; overlay(id, r.items);
  const last = x => x.filter(i => i.kind !== 'older').at(-1), a = last(S.items), b = last(r.items); if (!b || (a && a.key === b.key && a.result === b.result)) return;
  const first = r.items.findIndex(i => S.items.some(x => x.key === i.key && i.kind !== 'older')), at = first < 0 ? -1 : S.items.findIndex(x => x.key === r.items[first].key);
  S.items = at > 0 ? S.items.slice(0, at).concat(r.items.slice(first)) : r.items; S.lastWord = r.lastWord; renderLog(); renderLastWord();
}
// files you attached show as pictures and named chips under your words, not as Mac paths
const splitFiles = t => { const m = String(t || '').match(/(?:^|\n\n)Files I attached:\n((?:- .+(?:\n|$))+)/); return m ? { text: t.slice(0, m.index) + t.slice(m.index + m[0].length), files: m[1].trim().split('\n').map(x => x.slice(2).trim()) } : { text: t, files: [] }; };
function filesEl(list) {
  const w = document.createElement('div'); w.className = 'ufiles';
  for (const p of list) {
    const img = /\.(png|jpe?g|gif|webp|heic)$/i.test(p), el = document.createElement(img ? 'img' : 'span'), name = p.split('/').pop();
    if (img) { el.src = mediaUrl(p); el.alt = name; el.loading = 'lazy'; el.onclick = () => window.PicView.open(el.src); el.onerror = () => { const c = document.createElement('span'); c.textContent = name; c.title = p; el.replaceWith(c); }; }
    else { el.textContent = name; el.title = p; }
    w.appendChild(el);
  }
  return w;
}
// what a step changed in a file, red and green like LOYA
const edits = it => { const i = it.input || {}; return it.name === 'Edit' ? [[i.old_string, i.new_string]] : it.name === 'MultiEdit' ? (i.edits || []).map(e => [e.old_string, e.new_string]) : it.name === 'Write' ? [['', i.content]] : null; };
const lines = t => t ? String(t).replace(/\n$/, '').split('\n') : [];
function trimmed(a, b) { let s = 0, e = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++; return { head: a.slice(Math.max(0, s - 2), s), del: a.slice(s, a.length - e), add: b.slice(s, b.length - e), tail: a.slice(a.length - e, a.length - e + 2) }; }
function diffCount(it) { const l = edits(it); if (!l) return null; let p = 0, m = 0; for (const [a, b] of l) { const d = trimmed(lines(a), lines(b)); p += d.add.length; m += d.del.length; } return [p, m]; }
function diffHtml(it) {
  const l = edits(it); if (!l) return '';
  const row = (k, list) => list.slice(0, 80).map(x => `<span class="${k}">${esc(x.slice(0, 400)) || ' '}</span>`).join('') + (list.length > 80 ? `<span class="same">… ${list.length - 80} more lines</span>` : '');
  return `<div class="dfp">${esc(String(it.input.file_path || ''))}</div>` + l.map(([a, b]) => { const d = trimmed(lines(a), lines(b)); return `<pre class="df">${row('same', d.head)}${row('del', d.del)}${row('add', d.add)}${row('same', d.tail)}</pre>`; }).join('');
}
// What changed (like LOYA): every file this chat wrote or edited, with its added and removed lines. From the messages on screen.
function openChanges() {
  if (!S.current) return;
  const files = new Map();
  for (const it of S.items) if (it.kind === 'tool' && !it.isError && edits(it) && it.input?.file_path) (files.get(it.input.file_path) || files.set(it.input.file_path, []).get(it.input.file_path)).push(it);
  if (!files.size) return toast('No file changes in the messages on screen', 3000);
  const list = [...files].sort((a, b) => (b[1].at(-1).at || 0) - (a[1].at(-1).at || 0));
  const card = modal(`<div class="mh"><h3>What changed</h3><button class="mx" title="Close">×</button></div><p class="sub2">${list.length} file${list.length === 1 ? '' : 's'}${S.items.some(i => i.kind === 'older') ? '. Load older messages in the chat to include earlier changes.' : ''}</p><div class="chg">${list.map(([f, its], i) => {
    const [a, d] = its.reduce((n, it) => { const c = diffCount(it); return [n[0] + c[0], n[1] + c[1]]; }, [0, 0]);
    return `<details data-i="${i}"><summary><b>${esc(f.split('/').pop())}</b><small>${esc(f.split('/').slice(0, -1).join('/').replace(/^\/Users\/[^/]+/, '~'))}</small><span class="dfn"><b>+${a}</b> <i>−${d}</i></span></summary><div></div></details>`;
  }).join('')}</div>`, 'chgm');
  card.querySelector('.mx').onclick = closeModal;
  card.querySelectorAll('details').forEach(el => el.ontoggle = () => { const box = el.lastElementChild; if (el.open && !box.childElementCount) box.innerHTML = list[+el.dataset.i][1].map(diffHtml).join(''); });
}
// a file named in a reply (`~/x/notes.md`, `server/app.js:12`) opens on a tap
const FILE_PATH = /^(?:~\/|\/Users\/|[\w@.-]+\/)[^\n`<>|*?]*\.(?:md|markdown|txt|csv|tsv|json|jsonl|js|mjs|cjs|ts|tsx|jsx|py|sh|css|html|xml|yml|yaml|toml|log|srt|vtt|swift|sql|pdf)(?::\d+(?:-\d+)?)?$/i;
function markPaths(d) {
  d.querySelectorAll('code, a[href]').forEach(el => {
    if (el.closest('pre')) return;
    const raw = el.tagName === 'A' ? (() => { try { return decodeURIComponent(el.getAttribute('href')); } catch { return ''; } })() : el.textContent.trim();
    if (!FILE_PATH.test(raw) || /^[a-z]+:\/\//i.test(raw)) return;
    el.classList.add('fpath'); el.onclick = e => { e.preventDefault(); e.stopPropagation(); peekFile(raw.replace(/:\d+(-\d+)?$/, '')); };
  });
}
async function peekFile(p) {
  const q = `chat=${encodeURIComponent(S.current?.id || '')}&path=${encodeURIComponent(p)}`;
  const f = await fetch('/api/peek?' + q).then(r => r.json()).catch(() => null);
  if (!f || (!f.error && !f.name)) return toast("Can't open that yet");
  if (f.error) return toast(f.error, 3000);
  const body = f.pdf ? (isPhone() ? '<p class="sub2">PDFs open on the Mac for now.</p>' : `<iframe class="pkpdf" src="/api/peek?${esc(q)}&raw=1"></iframe>`) : /\.(md|markdown)$/i.test(f.name) ? `<div class="pkmd msg assistant">${md(f.text)}</div>` : `<pre class="pkpre">${esc(f.text)}</pre>`;
  const m = modal(`<div class="mh"><h3>${esc(f.name)}</h3><button class="mx" title="Close">×</button></div><div class="pkbar"><span title="${esc(f.path)}">${esc(f.path.replace(/^\/Users\/[^/]+/, '~'))}</span><button class="pkcopy">Copy path</button></div>${body}${f.cut ? '<p class="sub2">Only the first 400 KB is shown.</p>' : ''}`, 'wide pkm');
  m.querySelector('.mx').onclick = closeModal;
  m.querySelector('.pkcopy').onclick = async e => { const b = e.currentTarget; if (!(await hqCopy(f.path))) return toast('Could not copy'); b.textContent = 'Copied'; };
}
// a Copy button on every block of code in a reply
function codeCopies(d) {
  d.querySelectorAll('pre').forEach(pre => {
    const code = pre.querySelector('code'); if (!code || pre.parentElement?.classList.contains('cwrap')) return;
    const w = document.createElement('div'); w.className = 'cwrap'; const b = document.createElement('button'); b.className = 'ccopy'; b.textContent = 'Copy';
    b.onclick = async e => { e.stopPropagation(); if (!(await hqCopy(code.textContent.replace(/\n$/, '')))) return toast('Could not copy'); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1400); };
    pre.replaceWith(w); w.append(pre, b);
  });
}
function itemEl(it) {
  const d = document.createElement('div');
  if (it.kind === 'user' && RELAY_RE.test(it.text)) return relayEl(it);
  if (it.kind === 'memory') return memoryEl(it);
  if (it.kind === 'older') return olderEl(it);
  if (it.kind === 'user' && it.img) { d.className = 'msg user pic'; d.innerHTML = `<img src="${esc(it.img)}" loading="lazy" alt="Picture you sent">`; d.firstChild.onclick = () => window.PicView.open(it.img); }
  else if (it.kind === 'user') {
    // notes from other chats ride along with your message: show yours, and fold theirs under it
    const cut = it.text.search(/\n\n\[HQ (?:message|note|job) from /); d.className = 'msg user'; d.textContent = splitFiles(cut > 0 ? it.text.slice(0, cut) : it.text).text; Reply.bubble(d, it.key || it.at);
    if (cut > 0) { const w = document.createElement('div'); w.className = 'withnotes'; const fl = splitFiles(it.text.slice(0, cut)).files; w.append(d, ...(fl.length ? [filesEl(fl)] : []), relayEl({ text: it.text.slice(cut).trim() })); return w; }
  }
  else if (it.kind === 'assistant') { d.className = 'msg assistant'; d.innerHTML = md(it.text); Reply.cards(d); if (PR.replies !== 'words') enhance(d); Reply.tidy(d, it.key || it.at); codeCopies(d); markPaths(d); }
  else if (it.kind === 'auto') { d.className = 'autoy'; d.innerHTML = `<b>✓ Auto yes</b> · ${esc(it.text)}`; }
  else if (it.kind === 'thinking') { const t = document.createElement('details'); t.className = 'think'; t.innerHTML = `<summary>Thinking</summary><div>${esc(it.text)}</div>`; return t; }
  else if (it.kind === 'system') {
    d.className = 'msg system'; d.textContent = it.text;
    // the newest thing is a failed reply: one tap sends your last message again
    const last = it.err && S.items.at(-1) === it && S.items.findLast(x => x.kind === 'user' && !x.img && !RELAY_RE.test(x.text || ''));
    if (last) { const b = document.createElement('button'); b.className = 'retry'; b.textContent = 'Try again'; b.onclick = async () => { b.disabled = true; await sendOrKeep({ chatId: S.current.id, text: last.text.split(/\n\n\[HQ (?:message|note|job) from /)[0], mid: Date.now() + '-' + Math.random() }); }; d.append(' ', b); }
  }
  else if (it.kind === 'tool') {
    if (it.name === 'AskUserQuestion') return null;
    const det = document.createElement('details'); det.className = 'tool' + (it.isError ? ' err' : ''); if (it.key) det.dataset.key = it.key;
    det.innerHTML = `<summary>${esc((it.isError ? "✕ Didn't work: " : '') + toolLabel(it.name, it.input))}</summary>${diffHtml(it) || `<pre>${esc(JSON.stringify(it.input, null, 2))}</pre>`}${it.result != null ? `<pre>${esc(it.result)}</pre>` : ''}`;
    if (it.shots?.length) det.insertAdjacentHTML('beforeend', `<div class="tshots">${it.shots.map(u => `<img src="${esc(u)}" loading="lazy" alt="Screenshot from this step">`).join('')}</div>`);
    if (it.shots?.length) { det.querySelector('summary').insertAdjacentHTML('beforeend', ' <span class="dfn">picture</span>'); det.querySelectorAll('.tshots img').forEach(im => { im.onclick = () => window.PicView.open(im.src); im.onerror = () => im.remove(); }); }
    const df = diffCount(it); if (df) det.querySelector('summary').insertAdjacentHTML('beforeend', ` <span class="dfn"><b>+${df[0]}</b> <i>−${df[1]}</i></span>`);
    return det;
  }
  else if (it.kind === 'ask') { const a = askEl(it); if (a && it.key) a.dataset.ask = it.key; return a; }
  return d;
}
function askEl(it) {
  const d = document.createElement('div');
  if (it.answered) {
    if (it.tool === 'AskUserQuestion') return askedEl(it);
    d.className = 'card done';
    const q = it.tool === 'AskUserQuestion' ? (qWords(it.input?.questions?.[0]?.question) || 'Question') : plainAsk(it).q;
    d.innerHTML = `<div class="ans">${esc(short(q, 90))} <b>· ${esc(it.answer === 'expired' ? 'expired' : 'You: ' + it.answer)}</b></div>`;
    return d;
  }
  d.className = 'card';
  if (it.tool === 'AskUserQuestion') return questionEl(it);
  d.className = 'card perm';
  const detail = it.tool === 'Bash' ? it.input?.command : JSON.stringify(it.input, null, 2), P = plainAsk(it), cid = S.current.id, pk = askId(cid, it);
  const opts = [['yes', 'Yes, do it', P.yes], ...(P.instead ? [['alt', P.instead.label, P.instead.does]] : []), ['no', 'No, skip it', P.no]], rec = P.pick === 'instead' ? 'alt' : P.pick;
  opts.sort((a, b) => (b[0] === rec) - (a[0] === rec)); // the pick comes first
  d.innerHTML = `<div class="who">Needs your OK</div><div class="q">${esc(P.q)}</div>${P.note ? `<p class="pmn">${esc(P.note)}</p>` : ''}${P.why ? `<div class="stopw">${esc(P.why)}</div>` : ''}
    ${P.pick ? `<div class="mypick"><b>My pick: ${P.pick === 'yes' ? 'Yes' : rec === 'alt' ? esc(P.instead.label) : 'No'}</b>${P.pickWhy ? `<span>${esc(P.pickWhy)}</span>` : ''}</div>` : P.thinking ? '<div class="mypick wait"><span>Working out my pick…</span></div>' : ''}
    <div class="pops">${opts.map(([k, l, t]) => `<button class="pop ${rec === k ? 'rec' : ''}" data-a="${k}"><b>${esc(l)}${rec === k ? '<u>Recommended</u>' : ''}${k !== 'no' ? '<i class="wtag">(me)</i>' : ''}</b>${t ? `<small>${esc(t)}</small>` : ''}</button>`).join('')}
      <div class="pop own"><input placeholder="Something else: tell it what to do"></div></div>
    <details class="pmx"><summary>Technical details</summary>${detail ? `<pre>${esc(detail)}</pre>` : ''}<button class="no al">Always say yes to ${it.tool === 'Bash' ? 'every Terminal command' : `every ${esc(String(it.tool).replace(/^mcp__.*__/, '').replace(/_/g, ' '))} step`} in this chat, without asking</button></details><div class="pkeys"><kbd>Esc</kbd> skip it · <kbd>⌘</kbd><kbd>↵</kbd> yes, do it</div>`;
  const say = b => { permDraft.delete(pk); keepPerm(); return post('/api/answer', { chatId: cid, key: it.key, ...b }); }, note = d.querySelector('input'); note.dataset.draft = pk;
  d.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { d.querySelectorAll('button').forEach(x => x.disabled = true); say(b.dataset.a === 'yes' ? { allow: true } : b.dataset.a === 'alt' ? { allow: false, note: P.instead.label } : { allow: false, tapped: 'no', note: note.value.trim() }); });
  d.querySelector('.al').onclick = () => say({ allow: true, always: true });
  note.value = permDraft.get(pk) || ''; note.oninput = () => { permDraft.set(pk, note.value); keepPerm(); };
  note.onkeydown = e => { if (e.key === 'Enter' && note.value.trim()) say({ allow: false, note: note.value.trim() }); };
  return d;
}
// what you were typing on a card, kept when the card redraws and over a reload
const permDraft = new Map(Object.entries(jget('hq.permdraft', {}))), keepPerm = () => store.set('hq.permdraft', JSON.stringify(Object.fromEntries([...permDraft].filter(([, v]) => v).slice(-40))));
// keys for the newest approval card: Esc skips it, cmd-enter says yes (not while you type in a box with words in it)
document.addEventListener('keydown', e => {
  if (view !== 'chats' || !(e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey)))) return;
  const cards = [...document.querySelectorAll('#log .card.perm')].filter(x => x.querySelector('[data-a]:not(:disabled)')), card = cards.at(-1); if (!card) return;
  const a = document.activeElement; if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.value.trim() && !card.contains(a)) return;
  if (e.key === 'Escape' && $('#modal') && !$('#modal').hidden) return;
  e.preventDefault(); e.stopPropagation(); card.querySelector(e.key === 'Escape' ? '[data-a="no"]' : '[data-a="yes"]')?.click();
}, true);

// ---------- live-call view (LOYA style): what it is doing, who it started or told, what it checked ----------
// "Check the page" -> "Checking the page", for the live line
const ingWord = w => { const l = w.toLowerCase(); if (/ing$/.test(l)) return w; if (/^(run|stop|get|set|put|cut|shut|plan|ship|drop|tap|swap|log|map|pin|trim|grab|scan)$/.test(l)) return w + w.slice(-1) + 'ing'; if (/[^aeiou]e$/.test(l) && !/(ee|ye|oe)$/.test(l)) return w.slice(0, -1) + 'ing'; return w + 'ing'; };
function doingText(t) {
  if (t.name === 'Bash' && t.input?.description) { const d = String(t.input.description).trim(), m = d.match(/^([A-Za-z]+)\b(.*)$/); return m ? ingWord(m[1]) + m[2] : d; }
  return toolLabel(t.name, t.input).replace(/^Ran /, 'Running ').replace(/^Read /, 'Reading ').replace(/^Edited /, 'Editing ').replace(/^Wrote /, 'Writing ').replace(/^Searched /, 'Searching ').replace(/^Looked /, 'Looking ').replace(/^Used /, 'Using ').replace(/^Sent /, 'Sending ');
}
const secsFmt = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : `${Math.floor(s / 60)}m ${s % 60}s`; };
setInterval(() => { for (const el of $$('[data-tick]')) el.textContent = secsFmt(Date.now() - +el.dataset.tick); }, 1000);
const kidNames = c => [c.name, c.fullName, clean(c.title || '')].filter(Boolean).map(x => x.toLowerCase());
const kidsOf = c => c ? S.chats.filter(x => x.id !== c.id && x.reportsTo && kidNames(c).includes(String(x.reportsTo).toLowerCase())) : [];
function chatByName(n) {
  const k = String(n || '').toLowerCase().replace(/^["']|["']$/g, '').trim(); if (!k) return null;
  return S.chats.find(x => x.id === k) || S.chats.find(x => [x.name, x.fullName, clean(x.title || '')].some(y => y && y.toLowerCase() === k)) || S.chats.find(x => clean(x.title || '').toLowerCase().includes(k));
}
const kidState = x => x.done ? 'done' : (x.waiting || isWaiting(x)) ? 'wait' : ['working', 'thinking', 'starting'].includes(x.status) ? 'work' : x.status === 'queued' ? 'queue' : 'idle';
// what a turn's steps did, read from its tools
function turnTags(steps) {
  const T = { started: new Map(), sent: new Map(), shots: 0, checks: 0, failed: 0 };
  const arg = (cmd, verb) => { const m = String(cmd || '').match(new RegExp(`\\bhq\\s+${verb}\\s+(?:"([^"]+)"|'([^']+)'|(\\S+))`)); return m ? m[1] || m[2] || m[3] : null; };
  for (const t of steps) {
    if (t.kind !== 'tool') continue; const n = t.name || '', i = t.input || {}, res = String(t.result || '');
    if (n === 'Bash') {
      const st = arg(i.command, 'start'), tl = arg(i.command, 'tell');
      if (st) { const m = res.match(/Started "(.+?)" \(([^)]+)\)/); T.started.set(m ? m[2] : st, { name: m ? m[1] : st, id: m?.[2] }); }
      if (tl && !t.isError) T.sent.set(tl.toLowerCase(), { name: tl, ok: t.result != null && !t.isError });
      if (/\b(curl|node --check|npm (run )?test|pytest|xcodebuild test)\b/.test(i.command || '') && !st && !tl) { T.checks++; if (t.isError) T.failed++; }
    } else if (/hq_team__tell$/.test(n) && i.to) T.sent.set(String(i.to).toLowerCase(), { name: i.to, ok: t.result != null && !t.isError });
    else if (/hq_team__start$/.test(n) && i.title) { const m = res.match(/"id"\s*:\s*"([^"]+)"|\(([\w-]+)\)/); T.started.set(i.title, { name: i.title, id: m?.[1] || m?.[2] }); }
    else if (/screenshot/i.test(n) || (/computer$/.test(n) && /screenshot|zoom/.test(i.action || '')) || (n === 'Read' && /\.(png|jpe?g|webp|gif)$/i.test(i.file_path || ''))) T.shots++;
  }
  return T;
}
function tagRow(T) {
  const bits = [];
  const chipFor = (label, v) => { const c = (v.id && S.chats.find(x => x.id === v.id)) || chatByName(v.name), st = c ? kidState(c) : 'idle', nm = c ? clean(c.title) : v.name;
    return `<button class="tchip" ${c ? `data-open="${c.id}"` : 'disabled'}><span class="tk">${label}</span><i class="av">${esc((splitE(nm)[1] || nm || '?').trim()[0]?.toUpperCase() || '?')}</i><b>${esc(short(splitE(nm)[1] || nm, 34))}</b><em class="ts ${label === 'SENT TO' ? (v.ok ? 'done' : 'idle') : st}"></em></button>`; };
  for (const v of T.started.values()) bits.push(chipFor('STARTED', v));
  for (const v of T.sent.values()) bits.push(chipFor('SENT TO', v));
  if (T.shots || T.checks) { const parts = [T.shots && `${T.shots} shot${T.shots === 1 ? '' : 's'}`, T.checks && `${T.checks} check${T.checks === 1 ? '' : 's'}`, T.failed && `${T.failed} failed`].filter(Boolean); bits.push(`<span class="tchip chk${T.failed ? ' bad' : ''}"><em>${T.failed ? '!' : '✓'}</em>Checked <u>${parts.join(' · ')}</u></span>`); }
  if (!bits.length) return null;
  const d = document.createElement('div'); d.className = 'tagrow'; d.innerHTML = bits.join('');
  d.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openChat(b.dataset.open)); return d;
}
// messages from other chats: one box, a line each
function relayParts(text) {
  const first = String(text).replace(/\s+/g, ' ').replace(/^Another Claude session sent a message:\s*/i, '').replace(/<[^>]+>/g, ' ').trim();
  const m = first.match(/^\[(?:HQ )?(?:message|job|note)? ?from ([^\],(]+)[^\]]*\]\s*(.*)$/i) || first.match(/^From (.{1,80}?) \((?:local_|uds:)[^)]*\),?\s*(?:not \w+\.?)?\s*(.*)$/i);
  return { who: m ? m[1].replace(/^your routine /, '').trim() : 'another chat', say: m ? m[2] : first };
}
function relayGroup(list) {
  const d = document.createElement('div'); d.className = 'rgroup';
  const P = list.map(it => ({ it, ...relayParts(it.text) })), who = [...new Set(P.map(x => x.who))];
  const head = who.length === 1 ? `${who[0]} answered ${list.length === 2 ? 'twice' : list.length + ' times'}` : `${who.length} chats answered`;
  d.innerHTML = `<div class="rgh">${esc(head)}</div>` + P.map((x, j) => `<details class="rgr"><summary><em>✓</em><b>${esc(x.who)}</b><span>${esc(short(x.say, 120))}</span><i>›</i></summary><div class="rbody">${esc(x.it.text)}</div></details>`).join('');
  return d;
}
// the top bar: the chats this one started, and where its plan is
function planOf(items) {
  for (let i = items.length - 1, seen = 0; i >= 0 && seen < 6; i--) {
    const it = items[i]; if (it.kind !== 'assistant') continue; seen++;
    const t = it.text || '', rows = [];
    for (const m of t.matchAll(/^\s*(?:[-*]\s*)?\[( |x|X|>)\]\s+(.+)$/gm)) rows.push({ done: /x/i.test(m[1]), now: m[1] === '>', text: m[2].replace(/[*_`]/g, '').trim() });
    if (rows.length >= 2) return rows;
  }
  return null;
}
function topStatus(c) {
  const kids = kidsOf(c), bits = [];
  if (kids.length) {
    const n = k => kids.filter(x => kidState(x) === k).length, work = n('work') + n('queue'), wait = n('wait'), done = n('done');
    bits.push(`<button class="hkids" title="Chats this one started"><i class="${work ? 'spin' : 'dot'}"></i>Chats${work ? ` <u>${work} working</u>` : ''}${wait ? ` <u class="w">${wait} waiting</u>` : ''}${done ? ` <u class="d">${done} done</u>` : ''}${!work && !wait && !done ? ` <u>${kids.length}</u>` : ''}</button>`);
  }
  const plan = planOf(S.items || []);
  if (plan && (plan.some(x => !x.done) || S.status !== 'idle')) {
    const d = plan.filter(x => x.done).length, cur = plan.find(x => x.now) || plan.find(x => !x.done);
    bits.push(`<span class="hplan"><span class="seg">${plan.map(x => `<i class="${x.done ? 'd' : x === cur ? 'n' : ''}"></i>`).join('')}</span><b>${d}/${plan.length}</b>${cur ? `<span>${esc(short(cur.text, 60))}</span>` : ''}</span>`);
  }
  // like LOYA, the line under the name always says something: "Chats · nothing needs you", or what it's doing
  if (!bits.length) bits.push(`<span class="hnone"><i class="${S.status !== 'idle' ? 'spin' : 'dot'}"></i>${S.status !== 'idle' ? 'Working' : 'Nothing needs you'}</span>`);
  else if (bits.length === 1 && kids.length && !kids.some(x => kidState(x) === 'wait')) bits.push('<span class="hnone2">· nothing needs you</span>');
  return bits.join('');
}
function kidMenu(btn, c) {
  const old = $('#kidmenu'); if (old) { old.remove(); return; }
  const m = document.createElement('div'); m.id = 'kidmenu'; const r = btn.getBoundingClientRect();
  const lbl = { done: 'Done', wait: 'Needs you', work: 'Working', queue: 'In line', idle: 'Quiet' };
  // grouped like LOYA's job list: what needs you, what is moving, what is quiet, what is done
  const kids = kidsOf(c).sort((a, b) => b.updatedAt - a.updatedAt);
  const groups = [['Needs you', ['wait']], ['Moving', ['work', 'queue']], ['Quiet', ['idle']], ['Done', ['done']]].map(([t, states]) => [t, kids.filter(x => states.includes(kidState(x)))]).filter(g => g[1].length);
  // only finished chats with nothing still going, on them or under them
  const tidy = kids.filter(x => kidState(x) === 'done' && x.status === 'idle' && !x.bg && !x.pinned && kidsOf(x).every(k => kidState(k) === 'done'));
  m.innerHTML = (kids.length > 8 ? '<input class="kmfind" placeholder="Find a chat" spellcheck="false" autocomplete="off">' : '')
    + groups.map(([t, list]) => `<div class="kmg"><div class="kmt"><span>${t.toUpperCase()} <b>${list.length}</b></span>${t === 'Done' && tidy.length ? '<button class="kmarch">Archive done</button>' : ''}</div>${list.map(x => `<button class="kmr" data-id="${x.id}"><em class="ts ${kidState(x)}"></em><b>${esc(short(clean(x.title), 44))}</b><span>${lbl[kidState(x)]} · ${ago(x.updatedAt) || 'now'}</span></button>`).join('')}</div>`).join('');
  m.style.left = Math.max(8, Math.min(innerWidth - 330, r.left)) + 'px'; m.style.top = r.bottom + 6 + 'px'; document.body.append(m);
  m.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { m.remove(); openChat(b.dataset.id); });
  const find = m.querySelector('.kmfind');
  if (find) find.oninput = () => { const q = find.value.trim().toLowerCase(); m.querySelectorAll('.kmg').forEach(g => { let n = 0; g.querySelectorAll('.kmr').forEach(b => { b.hidden = !!q && !b.querySelector('b').textContent.toLowerCase().includes(q); n += !b.hidden; }); g.hidden = !n; }); };
  const arch = m.querySelector('.kmarch');
  if (arch) arch.onclick = async () => {
    arch.disabled = true; m.remove();
    const gone = []; for (const x of tidy) { const res = await post('/api/archive', { chatId: x.id }).catch(() => null); if (res?.ok) gone.push(x.id); }
    if (gone.length) undoPop(`Archived ${gone.length} finished chat${gone.length === 1 ? '' : 's'}`, async () => { for (const id of gone) await post('/api/unarchive', { chatId: id }); });
  };
  // chats it started that were put away: bring one back
  const names = kidNames(c);
  fetch('/api/archived').then(r => r.json()).then(a => {
    const gone = (a.chats || []).filter(x => x.reportsTo && names.includes(String(x.reportsTo).toLowerCase())).slice(0, 8); if (!gone.length || !m.isConnected) return;
    m.insertAdjacentHTML('beforeend', `<div class="kmh">PUT AWAY</div>` + gone.map(x => `<div class="kmo"><b>${esc(short(clean(x.title), 36))}</b><button data-back="${x.id}">Bring back</button></div>`).join(''));
    m.querySelectorAll('[data-back]').forEach(b => b.onclick = async () => { b.disabled = true; b.textContent = 'Bringing back…'; await post('/api/unarchive', { chatId: b.dataset.back }); m.remove(); setTimeout(() => openChat(b.dataset.back), 400); });
  }).catch(() => {});
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!e.target.closest('#kidmenu')) { m.remove(); document.removeEventListener('pointerdown', off, true); } }, true));
}
// a question from a chat this one started shows here too, with where it came from
const kidTucked = new Set();
function kidAsks(c) {
  const ids = new Set(kidsOf(c).map(x => x.id)), out = [];
  for (const n of liveNeeds()) {
    if (!ids.has(n.chatId) || n.kind !== 'question' || !n.input?.questions?.length || kidTucked.has(n.chatId + ':' + n.key)) continue;
    const kid = S.chats.find(x => x.id === n.chatId), w = document.createElement('div'); w.className = 'kidask';
    w.innerHTML = `<div class="kah"><span>From</span><b>${esc(short(clean(kid?.title || 'a chat'), 50))}</b><button class="kao">Open ›</button><button class="kax" title="Hide here (it stays in its own chat and Needs you)">✕</button></div>`;
    w.append(questionEl(n, n.chatId));
    w.querySelector('.kao').onclick = () => openChat(n.chatId);
    w.querySelector('.kax').onclick = () => { kidTucked.add(n.chatId + ':' + n.key); w.remove(); };
    out.push(w);
  }
  return out;
}
// the owner 12-19 (voice note): "caption checks out", "saving the new posting rule", and only then the part that answered him. The short notes between steps
// go in the "Worked for" row with those steps; the reply he reads is the last message. Anything long or with something to look at stays out.
const NOTE_RICH = /```|^\s*\||!\[|https?:|\.(png|jpe?g|gif|webp|mp4|mov|mp3|wav|pdf|html)\b|\?|^\s*(?:[-*]\s*)?\[[ xX>]\]/m;
function tuckedNotes(shown) {
  const out = new Set(); let seg = [];
  const close = () => {
    const says = seg.filter(x => x.kind === 'assistant'), last = says.at(-1), lastStep = seg.findLastIndex((x, i) => x.kind === 'tool' && i < seg.indexOf(last));
    const small = (last?.text || '').trim().length < 80, prev = small ? says.at(-2) : null; // "Done." on its own: the note before it stays too
    seg.forEach((x, i) => { if (x.kind === 'assistant' && i < lastStep && x !== prev && (x.text || '').length <= 400 && !NOTE_RICH.test(x.text || '')) out.add(x); });
    seg = [];
  };
  for (const x of shown) if (['user', 'ask', 'memory'].includes(x.kind) || (x.kind === 'tool' && x.name === 'AskUserQuestion')) close(); else seg.push(x);
  close(); return out;
}
// steps that land together (a reply and its tool calls, a batch of results): one redraw for all of them, on the next frame
const logSoon = () => { renderLog.raf ||= requestAnimationFrame(() => { renderLog.raf = 0; renderLog(); }); };
function renderLog() {
  if (renderLog.raf) { cancelAnimationFrame(renderLog.raf); renderLog.raf = 0; }
  const log = $('#log'), sc = $('#scroll');
  const atBottom = stick, wasTop = sc.scrollTop, wasChat = lastSig.split(':')[0];
  let typing = document.activeElement?.closest?.('#log .askq, #log .memfix, #log .card.perm') ? document.activeElement : null; const caret = typing?.selectionStart;
  log.innerHTML = '';
  let run = [], prevAt = 0; const NOW = Date.now() + .5;
  const flush = endAt => {
    if (run.length) {
      const d = document.createElement('details'); d.className = 'tool steps';
      const live = !endAt ? false : endAt === NOW; d.classList.toggle('going', live);
      const errs = run.filter(i => i.isError).length, n = run.filter(i => i.kind === 'tool').length || run.length;
      const start = prevAt || run[0].at, end = endAt || run.at(-1).at, ms = start && end > start ? end - start : 0;
      const lastT = [...run].reverse().find(x => x.kind === 'tool'), doing = live && lastT ? doingText(lastT) : '';
      d.innerHTML = live
        ? `<summary><span class="spark">${CLAUDE_MARK}</span><span class="doing">${esc(short(doing || 'Working', 80))}</span><span class="sn"> · ${n} step${n === 1 ? '' : 's'} · <span data-tick="${start || Date.now()}">${secsFmt(Date.now() - (start || Date.now()))}</span>${errs ? ` (${errs} didn't work)` : ''}</span> <em>›</em></summary>`
        : `<summary>${dashes(ms)}${ms ? `Worked for ${took(ms)}` : 'Worked'}<span class="sn"> · ${n} step${n === 1 ? '' : 's'}${errs ? ` (${errs} didn't work)` : ''}</span> <em>›</em></summary>`;
      for (const t of run) { const e = itemEl(t); if (t.kind === 'assistant') e.classList.add('tucknote'); d.appendChild(e); }
      log.appendChild(d);
    }
    run = [];
  };
  let shown = view === 'chats' ? S.items.filter(it => !(it.kind === 'tool' && HIDDEN_TOOLS.test(it.name)) && !(it.kind === 'assistant' && Reply.nothing(it.text))) : [];
  // the CEO's start screen (the owner 12-15): the crown opens the CEO with its history folded away above; pull down for See previous
  const homeOn = view === 'chats' && ceoFresh && S.current?.id === ceoFresh.id && !ceoFresh.all, hiddenN = homeOn ? shown.filter(it => !(it.at > ceoFresh.at)).length : 0;
  if (homeOn) shown = shown.filter(it => it.at > ceoFresh.at);
  if (homeOn && hiddenN) { const b = document.createElement('button'); b.id = 'seeprev'; b.className = 'seeprev' + (ceoFresh.pulled ? ' show' : ''); b.textContent = 'See previous'; b.onclick = () => { ceoFresh.all = true; renderLog(); pinBottom(); }; log.appendChild(b); }
  if (homeOn && !shown.length && !S.live) { const h = document.createElement('div'); h.className = 'ceohome'; h.innerHTML = `<h1>What are we working on?</h1><p>Talk or type. It runs on your own Claude plan.</p>${weekBtn()}${apHomeBtn()}`; const w = h.querySelector('.hmw'); if (w) w.onclick = openWeek; const ap = h.querySelector('.hmap'); if (ap) ap.onclick = apOpen; log.appendChild(h); }
  // a squeeze while idle is not a new turn: the last reply keeps its videos, pages and footer (the owner 12-15: the Cold Chain players vanished mid-notes)
  const busy = S.current && ((S.status !== 'idle' && S.status !== 'squeezing') || S.live);
  const turnPg = new Map(); // pages this turn made or linked: shown as cards under its last reply
  let turnSteps = [], rgroup = null, turnAt = 0, updFrom = null; const turnMedia = new Set();
  const pgScan = t => { for (const p of pagesIn(t)) turnPg.set(p.id, p); };
  const tucked = tuckedNotes(shown);
  shown.forEach((it, i) => {
    if (it.kind === 'user' && !RELAY_RE.test(it.text || '')) { turnPg.clear(); turnSteps = []; turnMedia.clear(); turnAt = it.at || turnAt; updFrom = null; }
    if (it.kind === 'user' && RELAY_RE.test(it.text || '')) updFrom = relayParts(it.text).who;
    if (it.kind === 'tool') turnSteps.push(it);
    // other chats' messages in a row: one box
    if (it.kind === 'user' && !it.img && RELAY_RE.test(it.text || '')) {
      flush(it.at);
      if (rgroup && rgroup.end === i - 1) { rgroup.list.push(it); const g = relayGroup(rgroup.list); rgroup.el.replaceWith(g); rgroup.el = g; }
      else { const el = relayEl(it); log.appendChild(el); rgroup = { list: [it], el }; }
      rgroup.end = i; if (it.at) prevAt = it.at; return;
    }
    if (it.kind === 'tool' && /^(Write|Edit|MultiEdit)$/.test(it.name || '')) pgScan(it.input?.file_path || '');
    if (it.kind === 'assistant') { pgScan(it.text || ''); for (const f of mediaIn(it.text)) turnMedia.add(f); }
    if (it.kind === 'tool' && it.name === 'Skill' && it.input?.skill) { flush(it.at); const k = document.createElement('div'); k.className = 'skillcard'; k.innerHTML = `<span class="ski"><svg viewBox="0 0 24 24"><path d="M12 3l2.4 5.6L20 9.3l-4.3 3.9 1.2 5.8L12 16.1 7.1 19l1.2-5.8L4 9.3l5.6-.7z"/></svg></span><div><em>Used a skill</em><b>${esc(String(it.input.skill).replace(/^[\w-]+:/, '').replace(/[-_]/g, ' '))}</b></div>${it.input.args ? `<span class="ska">${esc(short(it.input.args, 60))}</span>` : ''}`; log.appendChild(k); return; }
    if (it.kind === 'tool' && it.name !== 'AskUserQuestion') { run.push(it); return; }
    if (it.kind === 'auto') { run.push(it); return; }
    if (tucked.has(it)) { run.push(it); return; }
    if (it.kind === 'tool') { // a question's own step: its card says it all
      const ks = (it.input?.questions || []).map(q => qnorm(q.question)), qk = qs => (qs || []).map(q => qnorm(q.question)).join('|');
      // same question by its words: the card's copy can carry extra fields (multiSelect: false), so whole-JSON compare missed it and the card showed twice (the owner 12-21)
      if (it.result == null || shown.some(x => x.kind === 'ask' && qk(x.input?.questions) === ks.join('|'))) return;
      if (shown.slice(i + 1).some(x => x.kind === 'user' && ANSMSG.test(x.text || '') && answeredParts(x.text).some(y => ks.some(k => k && (qnorm(y.q).startsWith(k) || k.startsWith(qnorm(y.q))))))) return; // answered further down
      flush(it.at); log.appendChild(askedEl(askedFrom(it, shown.slice(i + 1)))); return;
    }
    flush(it.at);
    const el = (it.kind === 'user' && !it.img && ANSMSG.test(it.text || '') && answeredEl(it, shown.slice(0, i))) || itemEl(it); if (!el) return;
    // 1. the last reply of a turn gets the Claude mark, a copy button and the time
    if (it.kind === 'assistant') {
      const next = shown.slice(i + 1).find(x => !(x.kind === 'tool' && x.name !== 'AskUserQuestion') && x.kind !== 'thinking' && x.kind !== 'system');
      if (next ? ['user', 'memory'].includes(next.kind) : !busy) { if (turnMedia.size) el.appendChild(mediaCards([...turnMedia])); turnMedia.clear(); const tg = tagRow(turnTags(turnSteps)); if (tg) el.appendChild(tg); turnSteps = []; if (turnPg.size) el.appendChild(pageCards([...turnPg.values()])); turnPg.clear(); el.appendChild(footEl(it)); }
    }
    // a reply another chat set off, not you: say so above it
    if (it.kind === 'assistant' && updFrom) { const u = document.createElement('div'); u.className = 'updfrom'; u.innerHTML = `An update from <b>${esc(short(updFrom, 40).toUpperCase())}</b>`; log.appendChild(u); updFrom = null; }
    log.appendChild(el);
    if (it.kind === 'user' && !it.img && el.classList.contains('msg') && !RELAY_RE.test(it.text || '')) { const fl = splitFiles(it.text).files; if (fl.length) log.appendChild(filesEl(fl)); log.appendChild(userFoot(it)); }
    if (it.at && it.kind !== 'memory') prevAt = it.at;
  });
  Reply.latest(log);
  // only the newest reply wears the blue star, like LOYA
  { const mf = log.querySelectorAll('.mfoot'); mf.forEach((f, i) => f.classList.toggle('last', i === mf.length - 1)); }
  const working = busy && S.status !== 'waiting' && view === 'chats', hadRun = run.length;
  flush(working ? (S.live ? Date.now() : NOW) : 0);
  if (S.loading && view === 'chats' && !shown.length) log.innerHTML = '<div class="cshim"><i style="width:38%;margin-left:auto"></i><i style="width:82%"></i><i style="width:64%"></i><i style="width:71%"></i><i style="width:30%;margin-left:auto"></i><i style="width:76%"></i></div>';
  // what it is doing right now, as the last line of the chat
  if (working && !S.live && !hadRun) { const w = document.createElement('div'); w.className = 'nowline'; w.innerHTML = `<span class="spark">${CLAUDE_MARK}</span><span class="doing">${{ thinking: 'Thinking', starting: 'Starting', squeezing: 'Squeezing to make room', queued: S.current?.qpos ? `Waiting in line, #${S.current.qpos}` : 'Waiting in line' }[S.status] || 'Working'}</span>${S.status === 'queued' && S.current?.qpos ? `<button class="qnow" data-qnow>Start now</button>` : ''}${turnAt ? ` · <span data-tick="${turnAt}">${secsFmt(Date.now() - turnAt)}</span>` : ''}`; log.appendChild(w); }
  if (view === 'chats' && S.current) for (const k of kidAsks(S.current)) log.appendChild(k);
  if (S.live && view === 'chats' && PR.liveWords !== false) { const l = document.createElement('div'); l.className = 'msg assistant live'; l.innerHTML = md(S.live); Reply.cards(l); log.appendChild(l); }
  $('#empty').hidden = !!S.current || view !== 'chats';
  pinnedPage();
  renderHome();
  menuIcon(); document.documentElement.classList.toggle('sone', !!setOne());
  $('#team').hidden = view !== 'team'; $('#seat').hidden = view !== 'seat';
  $('#network').hidden = view !== 'network';
  $('#pages').hidden = view !== 'pages';
  $('#composer').hidden = view !== 'chats';
  $('#side').hidden = ['pages', 'skills', 'apps', 'tools', 'settings', 'decisions', 'network', 'team', 'seat'].includes(view);
  $('#decisions').hidden = view !== 'decisions';
  $('#skills').hidden = view !== 'skills';
  $('#tools').hidden = view !== 'tools';
  $('#apps').hidden = view !== 'apps';
  $('#settings').hidden = view !== 'settings'; $('#main').classList.toggle('setv', view === 'settings');
  $('#pageside').hidden = view !== 'pages';
  Reply.settle(log);
  const sig = (S.current?.id || '') + ':' + shown.length + ':' + (shown.at(-1)?.key || '');
  if (atBottom && view === 'chats') { sc.scrollTop = sc.scrollHeight; newReply.hidden = true; } // only chats live at the bottom: this used to push Pages and Apps down too
  else if (view === 'chats' && lastSig.startsWith((S.current?.id || '') + ':') && sig !== lastSig && shown.at(-1)?.kind === 'assistant') newReply.hidden = false;
  if (!atBottom && view === 'chats' && wasChat === (S.current?.id || '') && sc.scrollTop !== wasTop) sc.scrollTop = wasTop; // reading further up: a redraw leaves you where you were
  stickTop = sc.scrollTop; lastSig = sig; jumpShow();
  saveTyped();
  if (typing && !typing.isConnected && typing.dataset.draft) typing = [...log.querySelectorAll('[data-draft]')].find(x => x.dataset.draft === typing.dataset.draft); // a yes/no card is drawn fresh each time
  if (typing?.isConnected) { typing.focus({ preventScroll: true }); if (caret != null) try { typing.setSelectionRange(caret, caret); } catch {} }
  showNeedUp(); setTimeout(autoOlder, 300);
}
// nothing open: what needs the owner in this section, up front, and the week report when a new one is in
const homeWhy = c => { const n = liveNeeds().find(x => x.chatId === c.id), a = (S.asks || []).find(x => x.chatId === c.id && x.state === 'waiting'); return short(n?.kind === 'question' ? qWords(n.input?.questions?.[0]?.question) || String(n.text || '').replace(/^Asks: /, '') || 'Has a question for you' : n?.kind === 'permission' ? plainAsk(n).q : n?.text || a?.note || c.why || c.blocked || (c.waiting ? 'Has a question for you' : 'Stopped, and needs your answer'), 110); };
function renderHome() {
  const el = $('#empty'); if (el.hidden) return; const s = secOf(sec); if (!s) return;
  let box = $('#home'); if (!box) { box = document.createElement('div'); box.id = 'home'; el.appendChild(box); }
  const list = S.chats.filter(c => secProjects(s).includes(c.project) && isWaiting(c) && !c.done).sort((a, b) => (isUnread(b) ? 1 : 0) - (isUnread(a) ? 1 : 0) || b.updatedAt - a.updatedAt);
  const wk = S.pages.filter(p => p.id.startsWith('week:') && !p.hidden).sort((a, b) => b.at - a.at)[0], fresh = wk && unseen(wk) && Date.now() - wk.at < 7 * 864e5;
  el.classList.toggle('has', !!list.length);
  const html = (list.length ? `<div class="hmn"><b>${list.length}</b>${list.length === 1 ? 'NEEDS YOU' : 'NEED YOU'}</div><div class="hmg">${list.slice(0, 6).map(c => { const n = S.needs.find(x => x.chatId === c.id && x.key && x.kind === 'permission'), e = chatEmoji(c); return `<div class="hmc" data-id="${c.id}"><div class="hmt">${e ? emoEl(e) : ICONS.folder}<span>${esc(splitE(c.title)[1])}</span>${isUnread(c) ? "<i></i>" : ""}<em>${ago(c.updatedAt)}</em></div><p>${esc(homeWhy(c))}</p><div class="hmb">${n ? '<button class="y">Yes</button><button class="n">No</button>' : ''}<button class="o">Open <svg viewBox="0 0 24 24"><path d="M4 12h15M13 6l6 6-6 6"/></svg></button></div></div>`; }).join('')}</div>${list.length > 6 ? `<p class="hmx">and ${list.length - 6} more in the list on the left</p>` : ''}` : '')
    + (fresh ? `<button class="hmw">${KINDS[0].icon}<span><b>Your week is in</b> · ${esc(wk.title.replace('Your week, ', ''))}</span>${wk.hours || wk.saved ? `<em>${[wk.hours ? wk.hours + ' HOURS' : '', wk.saved ? '$' + wk.saved + ' SAVED' : ''].filter(Boolean).join(' · ')}</em>` : ''}<u>Open →</u></button>` : '');
  if (box._h === html) return; box._h = html; box.innerHTML = html;
  box.querySelectorAll('.hmc').forEach(d => { const id = d.dataset.id, n = S.needs.find(x => x.chatId === id && x.key && x.kind === 'permission'); d.onclick = () => openChat(id);
    const say = allow => async e => { e.stopPropagation(); d.querySelectorAll('button').forEach(b => b.disabled = true); await post('/api/answer', { chatId: id, key: n.key, allow }); loadNeeds(); };
    if (n) { d.querySelector('.y').onclick = say(true); d.querySelector('.n').onclick = say(false); } });
  const w = box.querySelector('.hmw'); if (w) w.onclick = () => { go('#/pages'); setTimeout(() => openPage(wk), 60); };
}
function renderHead() {
  const c = S.current, s = secOf(sec);
  { const ph = isPhone() && view === 'chats' && !!c, tm = $('#tmenu'); document.documentElement.classList.toggle('phchat', ph); // phone chat header like LOYA
    if (ph && tm.parentNode !== $('#top')) $('#top').appendChild(tm); else if (!ph && tm.parentNode === $('#top')) $('#top .tline').appendChild(tm); }
  $('#tmenu').hidden = $('#tfolder').hidden = !(view === 'chats' && S.current);
  $('#fpanel').hidden = !(view === 'chats' && S.current && store.get('hq.files') === '1'); $('#tfolder').classList.toggle('on', !$('#fpanel').hidden);
  if (!$('#fpanel').hidden && fp.chat !== S.current.id) loadFiles(true);
  $('#title').textContent = view === 'decisions' ? 'Decisions' : view === 'skills' ? 'Skills' : view === 'tools' ? 'Tools' : view === 'seat' ? 'Details' : view === 'apps' ? 'Apps' : view === 'settings' ? (isPhone() && setOne() ? PANES.flatMap(p => p[1]).find(p => p[0] === setOne())?.[1] || 'Settings' : 'Settings') : view === 'team' ? 'Team' : view === 'network' ? 'Network' : view === 'pages' ? 'Pages' : c ? clean(c.title) : 'New chat';
  if (isPhone() && view === 'tools') $('#title').textContent = 'System'; toolDrop(); // like LOYA: System, with a Tools ⌄ pill (the owner 12-11)
  const p = c && S.projects.find(x => x.id === c.project);
  $('#sub').textContent = view !== 'chats' ? '' : c ? [p?.name, c.id === ceoChat()?.id ? 'CEO' : c.kind === 'ceo' ? 'Manager' : c.seat ? null : 'HQ chat', c.reportsTo && c.reportsTo !== (S.home?.owner || '') ? `reports to ${c.reportsTo}` : null].filter(Boolean).join(' · ') : `New chat in ${s?.name || ''}`;
  if (view === 'chats' && c) {
    const [em, nm] = splitE(c.title), nd = liveNeeds().find(n => n.chatId === c.id);
    $('#title').innerHTML = `${em || c.kind === 'ceo' ? `<span class="hemo">${c.project === 'ceo' ? '👑' : em || '🧭'}</span>` : ''}${esc(nm)}`;
    $('#sub').textContent = '';
    if (nd || isWaiting(c)) $('#sub').innerHTML = `<b class="ny wtag">Waiting on you</b> ${esc(short(nd?.kind === 'question' ? qWords(nd.input?.questions?.[0]?.question) || 'a question for you' : c.blocked || 'a question for you', 90))}`;
    else { const h = topStatus(c); $('#sub').innerHTML = h; const kb = $('#sub .hkids'); if (kb) kb.onclick = e => { e.stopPropagation(); kidMenu(kb, c); }; }
  }
  input.placeholder = view === 'chats' && c && c.id === ceoChat()?.id ? `Tell your CEO anything` : 'Type a message'; renderCneeds();
  renderTopBits();
  $('#model').value = c?.model || store.get('hq.model') || S.models[0]?.id;
  $('#model').hidden = view !== 'chats';
  const folders = s?.folders || [];
  $('#project').innerHTML = folders.map(f => `<option value="${f.project}">${esc(f.name)}</option>`).join('');
  $('#project').hidden = !!c;
  if (!c) { const last = store.get('hq.project'); $('#project').value = folders.some(f => f.project === last) ? last : folders[0]?.project; }
  const st = S.status, busy = st !== 'idle';
  $('#state').textContent = ''; // what it is doing shows in the chat, never inside the text box
  $('#effort').value = c?.effort || ''; $('#effort').hidden = !c || view !== 'chats';
  $('#pin').hidden = true; // pinning lives in the chat's menu $('#pin').classList.toggle('on', !!c?.pinned); $('#pin').title = c?.pinned ? 'Unpin' : 'Pin (pinned chats stay on top and are never archived)';
  $('#stop').hidden = true; // stop lives in the send button while it works
  $('#composer .box').classList.toggle('working', !!c && view === 'chats' && busy && st !== 'waiting');
  sendHint();
  const app = PR.appName || 'HQ'; document.title = c ? `${clean(c.title)} · ${app}` : app;
  renderLastWord(); renderCbar();
}
function render() { mapTurn(); renderRail(); renderSide(); renderHead(); renderLog(); if (view === 'team') renderTeam(); if (view === 'pages') renderPages(); }

// ---------- routing ----------
// ---------- the way back (the owner 12-20) ----------
// Swiping back must land on exactly what was there: the open page or app and how far down it was, the section, the Pages folder, the Decisions tab,
// the list's scroll. The browser only remembers the address, so every stop gets a number and HQ keeps what that stop looked like (this device, this run).
let TR = {}; try { TR = JSON.parse(sessionStorage.getItem('hq.trail')) || {}; } catch {}
let trN = history.state?.n ?? null, trBorn = 0, trHeld = false, trSkip = null, trHash = null, BACK = trN != null && TR[trN] || null, backTop = null;
const trKeep = () => { const k = Object.keys(TR).map(Number).sort((a, b) => a - b); for (const x of k.slice(0, -80)) delete TR[x]; try { sessionStorage.setItem('hq.trail', JSON.stringify(TR)); } catch {} };
// the open page says where it is and which HQ link you tapped (server: PAGE_LINK); it is sealed off from HQ otherwise
let PGW = { top: 0, at: '', first: '' }, pgBack = null; const pgWent = () => !!PGW.first && PGW.at !== PGW.first, pgTell = m => $('#pageview iframe')?.contentWindow?.postMessage(m, '*');
addEventListener('message', e => {
  const f = $('#pageview iframe'), d = e.data; if (!f || !d || e.source !== f.contentWindow) return;
  if (typeof d.hqAt === 'string') { PGW.at = d.hqAt; PGW.first ||= d.hqAt; PGW.top = 0; pgTell({ hqOn: 1 }); if (pgBack) { pgTell({ hqTo: pgBack }); PGW.top = pgBack; pgBack = null; } }
  if (typeof d.hqTop === 'number' && pageOpen && !$('#pageview').hidden) PGW.top = d.hqTop;
  if (typeof d.hqGo === 'string' && pageOpen) { let u; try { u = new URL(d.hqGo); } catch { return; } const p = pageAt(d.hqGo); if (p) { if (p.id !== pageOpen.id) openPage(p); } else if (/^#\/[\w\/-]+$/.test(u.hash)) go(u.hash); }
});
function trSave() {
  const t = TR[trN]; if (!t) return; const menu = $('#app').classList.contains('menu');
  Object.assign(t, { sec, menu, v: view, low: view === 'chats' && stick, pgIn, d: view === 'decisions' ? [dTab, dArea, dWhen] : null, pg: pageOpen ? { ...pageOpen, thumb: undefined } : null, pgTop: pageOpen ? PGW.top : 0, pgAt: pageOpen && pgWent() && /^\/(hqpage\/)?[\w-]+\/[^\/]+\.html/.test(PGW.at) ? PGW.at : '' });
  if (menu) t.list = $('#list').scrollTop; if (!pageOpen) t.top = $('#scroll').scrollTop;
  t.lb = pageOpen ? pageOpen.title : ($('#title')?.textContent || '').trim(); // the back button names where it goes
  trKeep();
}
function trNew(push) {
  const from = trN; trN = Math.max(0, from || 0, ...Object.keys(TR).map(Number)) + 1; TR[trN] = { from }; trBorn = Date.now(); BACK = null;
  history[push ? 'pushState' : 'replaceState']({ n: trN }, ''); trKeep();
}
const trStep = () => { trArrive(); trSave(); trNew(true); }; // a new stop at the same address: a page opened on top, a Pages folder
function trArrive() { // true: we came back to a stop we know
  const n = history.state?.n; if (n === trN) return false;
  if (!trHeld) trSave(); trHeld = false;
  if (n == null) { trNew(); return false; }
  trN = n; BACK = TR[n] || (TR[n] = {}); return true;
}
// you left a page for a chat (a briefing's Open chat button, say): the chat keeps a button that goes back to that page, right where you were reading,
// also after hopping on to other chats from there (the owner 12-20)
function pgBackTo() {
  if (view !== 'chats' || !S.current || pageOpen || TR[trN]?.nb) return null;
  for (let n = TR[trN]?.from, k = 1; n != null && TR[n] && k < 40; n = TR[n].from, k++) { if (TR[n].nb) return null; if (TR[n].pg) return { n, k, title: TR[n].pg.title }; if (TR[n].v !== 'chats') return null; }
  return null;
}
function renderPgBack() {
  // Mac: it sits at the top beside Back, named like Back; when Back already goes to that page it isn't shown twice. Phone: the pill above the box
  const t = pgBackTo(), top = $('#pgtop');
  if (top) { const on = !!t && !isPhone(); top.hidden = !on || (t.k === 1 && !$('#navback').hidden);
    if (on) { top.querySelector('span').textContent = t.title; top.title = `Back to the page ${t.title}`;
      top.querySelector('.pgtgo').onclick = () => { const b = pgBackTo(); if (b) history.go(-b.k); };
      top.querySelector('.pgtx').onclick = e => { e.stopPropagation(); TR[trN].nb = true; trKeep(); renderPgBack(); }; } }
  const el = $('#pgback'), key = t && isPhone() ? t.n + '|' + t.title : ''; el.hidden = !key; if (el._k === key) return; el._k = key;
  el.innerHTML = key ? `<button class="pbgo"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg><span>Back to ${esc(t.title)}</span></button><button class="pbx" aria-label="Hide this button" title="Hide">✕</button>` : '';
  if (!key) return;
  el.querySelector('.pbgo').onclick = () => { const b = pgBackTo(); if (b) history.go(-b.k); };
  el.querySelector('.pbx').onclick = () => { TR[trN].nb = true; trKeep(); renderPgBack(); };
}
// Mac: a back button at the top left, named for where it goes, like the phone's swipe back (the owner 12-22: a link in one chat opens another, then he forgets which chat he was in)
function renderNavBack() {
  const el = $('#navback'); if (!el) return; const f = TR[TR[trN]?.from], lb = f && (f.pg?.title || f.lb || ({ chats: 'Chats', pages: 'Pages', decisions: 'Decisions' })[f.v] || 'Back');
  el.hidden = isPhone() || !f; if (el.hidden) return;
  el.querySelector('span').textContent = lb; el.title = `Back to ${lb} (⌘[)`;
}
$('#navback').onclick = () => trBack();
document.addEventListener('keydown', e => { if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return; if (e.key === '[') { e.preventDefault(); trBack(); } else if (e.key === ']') { e.preventDefault(); history.forward(); } });
addEventListener('mouseup', e => { if (e.button === 3) { e.preventDefault(); trBack(); } else if (e.button === 4) { e.preventDefault(); history.forward(); } }); // a mouse's side buttons
// back to the stop before this one; false when this is the first
const trBack = () => { if (TR[TR[trN]?.from] == null) return false; history.back(); return true; };
function trBefore(t) {
  $('#needs').hidden = true; $('#pdrawer').hidden = true; $('#pdrawer').classList.remove('show'); if ($('#modal')) closeModal(); if ($('#pick')) closePick();
  if (t.sec && S.sections.some(x => x.id === t.sec)) sec = t.sec;
  if (t.d) [dTab, dArea, dWhen] = t.d; if (t.pgIn != null) pgIn = t.pgIn;
  if (isPhone() && !location.hash) phoneNew = t.menu === false;
  topFor = /^#\/(?!c\/)./.test(location.hash) ? location.hash : '';
  if (view === 'chats' || location.hash.startsWith('#/c/')) backTop = t.low === false && t.top != null ? { hash: location.hash, top: t.top } : null;
}
function trAfter(t) {
  if (isPhone() && t.menu != null) $('#app').classList.toggle('menu', t.menu);
  if (t.pg) { pageOpen = (S.pages || []).concat(S.vids || []).find(x => x.id === t.pg.id) || t.pg; pvMenu = false; renderPageView(t); } else if (pageOpen) { pageOpen = null; renderPageView(); }
  renderRail(); renderTopBits();
  if (t.menu && t.list != null) trPlace($('#list'), t.list);
  if (!t.pg && t.top != null && !(location.hash.startsWith('#/c/') && t.low !== false)) trPlace($('#scroll'), t.top);
}
// lists fill in a moment later: keep aiming for the spot until it is there, or until you touch the screen
function trPlace(el, top) {
  const n = trN, t0 = Date.now(); let off = false; const stop = () => { off = true; };
  for (const e of ['touchstart', 'wheel', 'mousedown', 'keydown']) document.addEventListener(e, stop, { once: true, passive: true, capture: true });
  const aim = () => { if (off || trN !== n) return; if (Math.abs(el.scrollTop - top) > 1) { if (el.id === 'scroll') { pinUntil = 0; stick = false; } el.scrollTop = top; } if (Date.now() - t0 < 1500) setTimeout(aim, 80); }; aim();
}
if (BACK == null) { if (trN == null) trNew(); else TR[trN] = {}; }
addEventListener('popstate', () => {
  const was = trHash; if (!trArrive()) return;
  if (was === location.hash) { const t = BACK; BACK = null; trBefore(t); if (view === 'pages') renderPages(); if (view === 'decisions') renderDecisions(); if (view === 'chats') renderSide(); trAfter(t); return; }
  trSkip = location.hash; route(); // now, not a moment later: the swipe ends on the finished screen
});
addEventListener('pagehide', trSave); document.addEventListener('visibilitychange', () => { if (document.hidden) trSave(); });
const go = h => { if ((location.hash || '') === h) route(); else { trArrive(); trSave(); trHeld = true; location.hash = h; } };
function openChat(id) { setLook(''); go('#/c/' + id); $('#app').classList.remove('menu'); }
let topFor = '';
// again: HQ came back after a restart or a dropped link, you didn't go anywhere. It must not scroll you away or take your cursor (the owner 12-17)
async function open(id, again) {
  if (again && view !== 'chats' && view !== 'decisions' && document.activeElement?.matches?.('#main input, #main textarea')) return;
  again = again && view === 'chats' && !!id && S.current?.id === id;
  // every screen but a chat opens at its top (the owner 12-15: Pages opened halfway down)
  const scr = /^#\/(?!c\/)./.test(location.hash) ? location.hash : '';
  if (scr && scr !== topFor) { pinUntil = 0; const up = () => { if (location.hash === scr) $('#scroll').scrollTop = 0; }; queueMicrotask(up); requestAnimationFrame(up); }
  topFor = scr;
  if (scr) $('#app').classList.remove('menu'); // on the phone the chat list covers every other screen: Phone opens on Decisions or Pages showed black
  if (location.hash !== '#/pages' && pageOpen && !again) { pageOpen = null; renderPageView(); } // again: a dropped link came back, the page you are reading stays
  if (location.hash === '#/team') { view = 'team'; render(); return; }
  if (location.hash === '#/network') { view = 'network'; render(); loadNetwork(); return; }
  if (location.hash === '#/pages') { view = 'pages'; loadPages(); render(); return; }
  if (location.hash === '#/decisions') { const was = view; view = 'decisions'; render(); if (was !== 'decisions') $('#scroll').scrollTop = 0; loadInbox(); return; } // the owner 12-14: it opened at the bottom
  if (location.hash === '#/skills') { view = 'skills'; render(); loadSkills(); return; }
  if (location.hash.startsWith('#/tools')) { view = 'tools'; toolTab = ['keys', 'connections'].includes(location.hash.split('/')[2]) ? location.hash.split('/')[2] : 'tools'; render(); loadTools(); return; }
  if (location.hash.startsWith('#/seat/')) { view = 'seat'; render(); loadSeat(location.hash.split('/')[2]); return; }
  if (location.hash === '#/apps') { view = 'apps'; render(); loadApps(); return; }
  if (location.hash.startsWith('#/settings')) { view = 'settings'; setPane = location.hash.split('/')[2] || setPane; render(); loadSettings(); return; }
  view = 'chats'; syncDraft(id);
  if (!id) { S.current = null; S.items = []; S.live = null; S.status = 'idle'; S.lastWord = null; if (isPhone() && !phoneNew) $('#app').classList.add('menu'); phoneNew = false; render(); if (!isPhone()) $('#input').focus(); return; }
  $('#app').classList.remove('menu');
  if (homeArm && id === ceoChat()?.id) ceoFresh = { id, at: Date.now() }; else if (ceoFresh?.id !== id || !homeArm) ceoFresh = null; homeArm = false;
  // show it right away: what HQ remembers of it, or its name over a soft placeholder, and never the chat you were in before
  const turn = ++openTurn, known = S.chats.find(c => c.id === id), had = chatMem.get(id), quick = known && S.current?.id !== id;
  if (quick) {
    S.current = { ...known }; S.items = had?.items || []; S.live = null; S.status = known.status || 'idle'; S.lastWord = had?.lastWord || null; lwOpen = false; S.loading = !had;
    render(); pinBottom();
  }
  const r = await getChat(id);
  if (turn !== openTurn) return; S.loading = false;
  if (!r?.chat) { if (net.down && known) { render(); toast("This chat isn't saved on your phone yet. You can still write to it.", 4500); return; } location.hash = ''; return; }
  const same = quick && had && $('#log').childElementCount && had.items.length === r.items.length && JSON.stringify(had.items.at(-1)) === JSON.stringify(r.items.at(-1)) && !r.live && S.status === r.status;
  const sc0 = $('#scroll'), low = sc0.scrollHeight - sc0.scrollTop - sc0.clientHeight < 80;
  S.current = { ...r.chat, ...(S.chats.find(c => c.id === id) || {}) }; S.items = r.items; S.live = r.live; S.status = r.status; S.lastWord = r.lastWord; lwOpen = false; heldSoon();
  seen[id] = Date.now(); saveSeen(); post('/api/opened', { chatId: id }).catch(() => {});
  justIn(id);
  const owner = S.current.id === ceoChat()?.id ? null : secOfProject(S.current.project);
  if (lookAt !== id) setLook('');
  if (owner && owner.id !== sec && !lookAt) { sec = owner.id; store.set('hq.sec', sec); }
  if (same) { renderHead(); renderSide(); } else render();
  if (backTop?.hash === location.hash) { const b = backTop; backTop = null; trPlace($('#scroll'), b.top); }
  else if (again ? stick : !quick || !had || low || Date.now() < pinUntil) pinBottom();
  if (!isPhone() && !again) $('#input').focus();
}
// the owner 12-15: a chat opened mid-conversation because pictures, cards and code finished drawing after the jump to the bottom.
// Opening a chat now holds it at the bottom for 3 seconds while it settles; any scroll, wheel, touch or key by you lets go.
let pinUntil = 0;
// at the bottom, the chat stays at the bottom whatever grows or redraws; scrolling up by any amount lets go, coming back down takes hold again (the owner 12-16)
let stick = true, stickTop = 0, moveAt = 0; // moveAt: only your own scroll, touch, click or key lets go, not a taller typing box nudging the chat
for (const ev of ['wheel', 'touchmove', 'touchend', 'pointerdown', 'keydown']) document.addEventListener(ev, e => { if (ev === 'keydown' ? /^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown| )$/.test(e.key) && e.target !== $('#input') : !e.target.closest?.('#composer')) moveAt = Date.now(); }, { passive: true, capture: true });
$('#scroll').addEventListener('scroll', () => { if (view !== 'chats') return; const sc = $('#scroll'), far = sc.scrollHeight - sc.scrollTop - sc.clientHeight; if (far < 4) stick = true; else if (sc.scrollTop < stickTop - 1 && Date.now() - moveAt < 4000) stick = false; else if (stick && sc.scrollTop < stickTop - 1) sc.scrollTop = 1e9; else if (sc.scrollTop > stickTop + 1 && far < 24) stick = true; stickTop = sc.scrollTop; }, { passive: true });
function pinBottom() { const sc = $('#scroll'); stick = true; pinUntil = Date.now() + 3000; sc.scrollTop = 1e9; requestAnimationFrame(() => { if (Date.now() < pinUntil) sc.scrollTop = 1e9; }); }
const stickRO = new ResizeObserver(() => { const sc = $('#scroll'); if (view === 'chats' && (stick || Date.now() < pinUntil)) { sc.scrollTop = 1e9; stickTop = sc.scrollTop; } });
stickRO.observe($('#log')); stickRO.observe($('#scroll'));
// opening something to read it (steps, Show more) holds still instead of following the bottom
$('#log').addEventListener('click', e => { if (!e.target.closest('summary, button, .longb')) return; const was = stick; stick = false; pinUntil = 0; setTimeout(() => { const sc = $('#scroll'); if (was && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 4) stick = true; }, 150); }, true);
['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(e => $('#scroll').addEventListener(e, () => { pinUntil = 0; }, { passive: true }));
// the last chats opened stay ready, and touching a row starts its fetch before the finger lifts
const chatMem = new Map(), getting = new Map(); let openTurn = 0;
function getChat(id) {
  if (getting.has(id)) return getting.get(id);
  const p = fetch('/api/chat/' + id).then(r => r.json()).then(r => { if (r?.chat) { overlay(id, r.items); chatMem.delete(id); chatMem.set(id, { items: r.items, lastWord: r.lastWord }); if (chatMem.size > 10) chatMem.delete(chatMem.keys().next().value); } return r; }).catch(() => null).finally(() => getting.delete(id));
  getting.set(id, p); return p;
}
let warmT = 0; const warm = e => { const id = e.target.closest?.('[data-chat]')?.dataset.chat; clearTimeout(warmT); if (id && id !== S.current?.id) warmT = setTimeout(() => getChat(id), 70); };
document.addEventListener('pointerdown', warm, true); for (const g of ['pointercancel', 'scroll']) document.addEventListener(g, () => clearTimeout(warmT), true);
let phoneNew = false;
const route = again => { // also runs on hashchange, which passes its event
  const t = BACK; BACK = null; trHash = location.hash; if (t) trBefore(t); else if (again !== true) backTop = null;
  const p = open((location.hash.match(/^#\/c\/([\w-]+)/) || [])[1], again === true); if (t) trAfter(t); return p;
};
window.addEventListener('hashchange', () => { trArrive(); if (trSkip === location.hash) { trSkip = null; return; } trSkip = null; route(); });
window.addEventListener('hashchange', () => store.set('hq.last', location.hash));

// ---------- live updates ----------
// messages waiting their turn sit above the box, each with Send now, Edit and Remove
let heldT = 0;
const heldSoon = () => { clearTimeout(heldT); heldT = setTimeout(loadHeld, 250); drawBg(); };
// jobs a chat left running in the background show above the box, like LOYA, so a quiet chat doesn't look finished
function drawBg() {
  const list = (view === 'chats' && S.current && S.chats?.find(c => c.id === S.current.id)?.bg) || [];
  let bar = $('#bgbar'); if (!list.length) return bar?.remove();
  if (!bar) { bar = document.createElement('div'); bar.id = 'bgbar'; }
  const box = $('#composer .box'); if (bar.nextElementSibling !== box) box.before(bar);
  const ago = t => { const m = Math.floor((Date.now() - t) / 6e4); return m < 1 ? '' : m < 60 ? ` · ${m} min` : ` · ${Math.floor(m / 60)} h ${m % 60} min`; };
  bar.innerHTML = list.slice(0, 3).map(t => `<div><i></i><span>Running in the background${t.what ? ': ' + esc(t.what) : ''}${ago(t.since)}</span></div>`).join('') + (list.length > 3 ? `<div class="more">+${list.length - 3} more</div>` : '');
}
setInterval(() => document.hidden || drawBg(), 30000);
async function loadHeld() {
  const id = view === 'chats' && S.current?.id;
  const r = id ? await post('/api/held', { chatId: id }).catch(() => null) : null;
  if (S.current?.id !== id && id) return;
  drawHeld(id, r?.list || []);
}
function drawHeld(id, list) {
  let bar = $('#heldbar'); if (!list.length) return bar?.remove();
  if (!bar) { bar = document.createElement('div'); bar.id = 'heldbar'; $('#composer').prepend(bar); }
  bar.innerHTML = list.map((t, i) => `<div class="hq1" data-i="${i}"${list.length > 1 ? ' draggable="true"' : ''}>${list.length > 1 ? '<i class="hqgrip" title="Drag to reorder">⋮⋮</i>' : ''}<em>${i ? i + 1 : 'Next'}</em><span>${esc(short(splitFiles(t).text || 'Files', 120))}</span><button data-op="now">Send now</button><button data-op="edit">Edit</button><button data-op="remove" title="Remove" aria-label="Remove">×</button></div>`).join('');
  bar.querySelectorAll('button').forEach(b => b.onclick = async () => {
    const i = +b.closest('.hq1').dataset.i, text = list[i], op = b.dataset.op;
    bar.querySelectorAll('button').forEach(x => x.disabled = true);
    const r = await post('/api/held', { chatId: id, op: op === 'now' ? 'now' : 'remove', i, text }).catch(() => null);
    if (!r) { toast("Can't reach your Mac"); return loadHeld(); }
    if (!r.ok) toast('That one already went in', 2500);
    else if (op !== 'now') { const k = S.items.findLastIndex(x => x.kind === 'user' && x.text === text); if (k >= 0) { S.items.splice(k, S.items[k + 1]?.kind === 'system' && S.items[k + 1].quiet ? 2 : 1); renderLog(); } if (op === 'edit') { boxSet(id, boxGet(id).trim() ? boxGet(id) + '\n\n' + text : text); input.focus(); } }
    drawHeld(id, r.list);
  });
  heldDrag(bar, id, list);
}
function heldDrag(bar, id, list) {
  let from = -1;
  bar.ondragstart = e => { const r = e.target.closest?.('.hq1'); if (!r) return; from = +r.dataset.i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); r.classList.add('drag'); };
  bar.ondragend = () => { from = -1; bar.querySelectorAll('.hq1').forEach(x => x.classList.remove('drag', 'over')); };
  bar.ondragover = e => { if (from < 0) return; e.preventDefault(); const r = e.target.closest('.hq1'); bar.querySelectorAll('.hq1').forEach(x => x.classList.toggle('over', x === r && +x.dataset.i !== from)); };
  bar.ondrop = async e => {
    e.preventDefault(); const r = e.target.closest('.hq1'), to = r ? +r.dataset.i : -1, a = from; from = -1;
    if (to < 0 || a < 0 || to === a) return bar.ondragend();
    const nl = list.slice(); nl.splice(to, 0, nl.splice(a, 1)[0]); drawHeld(id, nl);
    const res = await post('/api/held', { chatId: id, op: 'move', i: a, to, text: list[a] }).catch(() => null);
    if (!res) toast("Can't reach your Mac"); loadHeld();
  };
}
// the Mac sends a heartbeat every 15s. None for 40s means the live link died without saying so (a phone back from sleep): open a new one
let beatAt = 0, beats = false, hidAt = 0;
const relink = () => { window.hqStream?.close(); connect(); };
// started with no Mac: show what this phone kept, then carry on trying
let gotLink = false;
async function keptStart() {
  if (gotLink || S.chats?.length || (!net.down && await probe())) return; netSay(true);
  const h = await kept('hello'), c = await kept('chats'); if (gotLink) return;
  if (h) { const d = JSON.parse(h.text); if (c?.at > h.at) d.chats = JSON.parse(c.text); await window.hqHello?.(d, true); }
}
if (OFF) { setTimeout(keptStart, window.hqOffline ? 0 : 2500);
  // the link is checked often while it's down, and whenever it has gone quiet (a Mac that loses power never says goodbye)
  setInterval(async () => { if (document.hidden) return; if (net.down || Date.now() - net.ok > 22000) { const ok = await probe(); if (!ok) netSay(true); else if (net.down) { netSay(false); relink(); } } }, 4000); }
// opened from the phone's own copy: once the Mac is back, switch to its newer screens, but never under your fingers
async function freshCode() {
  if (!window.hqOffline) return; const t = await raw('/api/offline-tag').then(r => r.json(), () => null); if (!t?.tag || t.tag === window.hqOffline) return;
  const go = () => { if (dict || voiceWait || flushing || OUTBOX.some(q => !q._err) || document.activeElement?.matches?.('input,textarea') || $('#modal')) return setTimeout(go, 3000); location.reload(); }; setTimeout(go, 4000);
}
setInterval(() => { if (!document.hidden && beats && Date.now() - beatAt > 40000 && window.hqStream?.readyState === 1) relink(); }, 5000);
function connect() {
  const es = new EventSource('/api/stream');
  window.hqStream = es; beatAt = Date.now();
  es.addEventListener('ping', () => { beatAt = Date.now(); beats = true; alive(); });
  es.addEventListener('needs', () => { clearTimeout(window._nt); window._nt = setTimeout(loadNeeds, 100); });
  // a blip (HQ restarting takes a second) says nothing; 3 seconds without the stream says so
  es.addEventListener('error', () => { clearTimeout(netT); netT = setTimeout(async () => { if (window.hqStream !== es || es.readyState === 1) return; if (OFF && await probe()) { if (es.readyState === 2) connect(); return; } netSay(true); if (OFF) return; if (es.readyState === 2 && await probe()) connect(); else if (es.readyState === 2) es.dispatchEvent(new Event('error')); }, 3000); });
  es.addEventListener('hello', e => {
    clearTimeout(netT); gotLink = true; netSay(false); setTimeout(flushOutbox, 0); setTimeout(() => flushAnswers(), 0); freshCode();
    keep('hello', e.data); setTimeout(() => warmKeep(S.chats || [], S.pages || []), 5000); helloIn(JSON.parse(e.data));
  });
  const helloIn = window.hqHello = async (h, old) => {
    Object.assign(S, { chats: norm(h.chats), projects: h.projects, models: h.models, voice: h.voice, home: h.home || {} });
    if (window.hqSetup && !old) hqSetup.check(h);
    if (h.prefs) { PR = h.prefs; applyLook(); }
    fetch('/api/autopilot').then(r => r.json()).then(apIn).catch(() => {});
    S.sections = await fetch('/api/sections').then(r => r.json());
    if (!S.sections.some(s => s.id === sec)) sec = S.sections[0]?.id;
    if (firstRun) { for (const c of S.chats) seen[c.id] = Date.now(); saveSeen(); }
    $('#model').innerHTML = h.models.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
    $('#auth').hidden = h.signedIn;
    if (!h.signedIn) fetch('/api/signin').then(r => r.json()).then(d => { if (d.busy) { signin.st = 'wait'; signin.url = d.url || ''; } signin.paint(); }).catch(() => {});
    $('#mic').hidden = !h.voice && !native;
    if (!old && !ceoChat() && S.home?.setupDone !== false) await post('/api/ceo', {});
    if (!window._launched) {
      window._launched = true;
      const o = PR.openOnLaunch, last = store.get('hq.last');
      if (!BACK?.sec && !location.hash && isPhone() && PR.phoneOpen && PR.phoneOpen !== 'chats') { if (PR.phoneOpen === 'needs') setTimeout(() => { $('#needs').hidden = false; renderNeeds(); }, 600); else location.hash = '#/' + PR.phoneOpen; }
      if (!location.hash && !isPhone()) { if (o === 'ceo' && ceoChat()) location.hash = '#/c/' + ceoChat().id; else if (o === 'decisions') location.hash = '#/decisions'; else if (o === 'last' && last) location.hash = last; }
    }
    route(true); loadNeeds(); loadPages(); loadAsks(); gsLoad();
  };
  // a page was saved again: refresh the list, and the open page if it is that one
  es.addEventListener('shot', e => { try { gotShot(JSON.parse(e.data)); } catch {} });
  es.addEventListener('pages', async () => {
    const was = pageOpen && !pageOpen.link && pageOpen.id.startsWith('f:') ? pageOpen : null;
    await loadPages(); if (view === 'chats') render();
    const now = was && (S.pages || []).find(x => x.id === was.id);
    if (now && pageOpen?.id === was.id && Math.round(now.at) !== Math.round(was.at)) { pageOpen = now; renderPageView(); toast('Page updated'); }
  });
  es.addEventListener('asks', e => { S.asks = JSON.parse(e.data); renderAsks(); clearTimeout(window._nt); window._nt = setTimeout(loadNeeds, 300); });
  es.addEventListener('session', e => { try { gsIn(JSON.parse(e.data)); } catch {} });
  es.addEventListener('sections', e => { S.sections = JSON.parse(e.data); renderRail(); renderSide(); });
  es.addEventListener('chats', e => {
    const was = Object.fromEntries((S.chats || []).map(c => [c.id, c.l]));
    S.chats = norm(JSON.parse(e.data)); clearTimeout(window._kc); window._kc = setTimeout(() => keep('chats', e.data), 3000);
    for (const c of S.chats) { const w = was[c.id]; if (w !== 'work' || c.l === 'work') continue; hqSound(c.l === 'you' ? 'needs' : c.err || c.error ? 'error' : 'done'); break; }
    if (S.current) { const c = S.chats.find(x => x.id === S.current.id); if (c) { const moved = c.updatedAt > (S.current.updatedAt || 0) || c.l === 'work'; S.current = { ...S.current, ...c }; if (lookingAt(c)) { seen[c.id] = Date.now(); saveSeen(); } if (moved && S.status === 'idle' && view === 'chats') freshen(c.id); } }
    renderRail(); renderSide(); renderHead(); heldSoon(); if (view === 'team') renderTeam(); renderPower(); window._qdraw?.(); recentDraw();
    clearTimeout(window._nt); window._nt = setTimeout(loadNeeds, 300);
    clearTimeout(window._na); window._na = setTimeout(loadArchived, 800);
  });
  es.addEventListener('item', e => {
    const { chatId, item } = JSON.parse(e.data);
    if (chatId !== S.current?.id) return;
    const i = S.items.findIndex(x => x.key === item.key);
    if (i >= 0) S.items[i] = item; else { S.items.push(item); if (item.kind === 'assistant') { speak(item.text); S.lastWord = { text: item.text, at: item.at }; } }
    logSoon(); if (item.kind === 'system') heldSoon();
  });
  // words of a reply as they are written: only its own bubble changes, once a frame (redrawing the whole chat for every word kept a long chat busy all the time)
  let liveRaf = 0;
  const drawLive = () => {
    liveRaf = 0; const l = $('#log > .msg.assistant.live');
    if (!S.live || !l || view !== 'chats' || PR.liveWords === false) { renderLog(); renderLastWord(); return; }
    const sc = $('#scroll'), atBottom = stick;
    l.innerHTML = md(S.live); Reply.cards(l);
    if (atBottom) sc.scrollTop = sc.scrollHeight; jumpShow();
  };
  es.addEventListener('delta', e => { const { chatId, text } = JSON.parse(e.data); if (chatId !== S.current?.id) return; S.live = text;
    if (text == null) { cancelAnimationFrame(liveRaf); liveRaf = 0; renderLog(); renderLastWord(); } else if (!liveRaf) liveRaf = requestAnimationFrame(drawLive); });
  es.addEventListener('status', e => { const { chatId, status } = JSON.parse(e.data); if (chatId !== S.current?.id) return; const was = S.status; S.status = status; renderHead(); heldSoon(); if (was !== status) logSoon(); });
  es.addEventListener('autopilot', e => { try { apIn(JSON.parse(e.data)); } catch {} });
  es.addEventListener('inbox', () => { clearTimeout(window._ib); window._ib = setTimeout(loadInbox, 200); });
  es.addEventListener('power', e => { PWR = JSON.parse(e.data); renderPower(); if (PWR.ask) askPower(); });
  es.addEventListener('auth', e => { const on = JSON.parse(e.data).signedIn; $('#auth').hidden = on; signin.auth(on); hqSetup.onAuth(on); });
  es.addEventListener('signin', e => { const d = JSON.parse(e.data); signin.got(d); if (d.failed) hqSetup.onFail(); else hqSetup.onSignin(d.url); });
  es.addEventListener('prefs', e => { PR = JSON.parse(e.data); if (ST) ST.settings = PR; applyLook(); render(); });
  es.addEventListener('thumb', () => { clearTimeout(window._th); window._th = setTimeout(() => { loadPages(); if (view === 'apps' && !$('#ctx') && document.activeElement?.id !== 'apadd') loadApps(); }, 800); });
  es.addEventListener('rules', async () => { const r = await fetch('/api/rules').then(x => x.json()).catch(() => null); if (!r) return; RULESX = r; if (view === 'decisions' && dTab === 'review' && !typingNote()) renderDecisions(); else { RVW = RVW0 + rulesWaiting(); paintRev(); } if (!ST) return; ST.rules = r; if (view === 'settings' && !document.activeElement?.closest?.('#settings input, #settings textarea')) renderSettings(); });
  es.addEventListener('notice', e => toast(JSON.parse(e.data).text, 6000));
  es.addEventListener('moved', e => movedNote(JSON.parse(e.data)));
  es.addEventListener('usage', e => setRing(JSON.parse(e.data)));
}
setInterval(() => document.hidden || loadAsks(), 15000); // a hidden window skips the check and catches up when it is shown
document.addEventListener('visibilitychange', () => { if (document.hidden) hidAt = Date.now(); else loadAsks(); });
addEventListener('offline', () => netSay(true));
// back from the background: check the Mac is there and the stream is alive (phones drop it quietly)
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !window.hqStream) return;
  if (!await probe()) return netSay(true);
  flushOutbox(); flushAnswers(); if (window.hqStream.readyState === 2 || netDown || (isPhone() && hidAt && Date.now() - hidAt > 20000)) relink();
});
setInterval(() => { if (S.current && view === 'chats' && S.current.l === 'work') freshen(S.current.id); }, 8000);
setInterval(() => view === 'pages' || loadPages(), 120000);

// ---------- composer ----------
const input = $('#input');
// each chat keeps its own unsent words (typed or spoken) until you send or delete them, also over a reload (the owner 12-13)
let draftFor = null, draftT = 0; const DRAFTS = jget('hq.drafts', {});
const saveDrafts = () => { clearTimeout(draftT); draftT = setTimeout(() => store.set('hq.drafts', JSON.stringify(DRAFTS)), 300); };
const boxGet = ch => ch === draftFor ? input.value : (DRAFTS[ch] || '');
function boxSet(ch, v) { if (ch === draftFor) { input.value = v; grow(); input.scrollTop = 1e9; try { sendState(); } catch {} } if (v.trim()) DRAFTS[ch] = v; else delete DRAFTS[ch]; saveDrafts(); }
function syncDraft(id) {
  id = id || ''; if (draftFor === id) return;
  if (draftFor !== null) FILES[draftFor] = attached; $('#heldbar')?.remove(); heldSoon();
  if (draftFor !== null) { if (dict) { if (dict.native) micDown(); else stopTake(); } if (input.value.trim()) DRAFTS[draftFor] = input.value; else delete DRAFTS[draftFor]; saveDrafts(); }
  draftFor = id; input.value = DRAFTS[id] || '';
  attached = (FILES[id] || []).filter(f => !wasSent(f)); try { renderFiles(); } catch {}  // only after draftFor moved: drawing first tied both chats to one list, so a sent photo came back in the other (12-17)
  try { grow(); sendState(); } catch {}
}
input.addEventListener('input', () => { if (draftFor === null) return; if (input.value.trim()) DRAFTS[draftFor] = input.value; else delete DRAFTS[draftFor]; saveDrafts(); });
const grow = () => { if (!input.clientWidth) { input.style.height = ''; return; } input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; if (stick && view === 'chats') { const sc = $('#scroll'); sc.scrollTop = 1e9; stickTop = sc.scrollTop; } };
input.addEventListener('input', grow);
{ let w0 = 0; new ResizeObserver(() => { const w = input.clientWidth; if (w && w !== w0) { w0 = w; const sc = $('#scroll'), t = sc.scrollTop; grow(); if (!stick) sc.scrollTop = t; } }).observe(input); } // box sized while hidden or before the phone row squeezed it kept a too short height and cut the words in half (12-18)
const sendState = () => $('#composer .box').classList.toggle('empty', !input.value.trim() && !$('#files').children.length);
input.addEventListener('input', sendState); new MutationObserver(sendState).observe($('#files'), { childList: true }); setInterval(sendState, 400);
// type "/" for the chat actions and your skills (like LOYA); Up in an empty box pulls a waiting message back to change it
let slashSkills = null, slashSel = 0;
const slashActs = () => [
  ['new', 'Start a new chat', () => go('')],
  ...(S.current ? [['stop', 'Stop the reply', () => post('/api/stop', { chatId: S.current.id })], ['rename', 'Rename this chat', () => $('#title').ondblclick()],
    ['changes', 'Files this chat changed', () => openChanges()], ...(S.current.kind === 'ceo' || S.current.desk ? [] : [['done', S.current.done ? 'Undo done' : 'Mark this chat done', () => post('/api/done', { chatId: S.current.id, done: !S.current.done })]]), ['archive', 'Archive this chat', () => post('/api/archive', { chatId: S.current.id }).then(() => go(''))]] : []),
  ['routines', 'Jobs that run on a clock', () => openRoutines()], ['search', 'Search everything', () => openSearch()],
  // model and effort, the same choices as under the box
  ...[...$('#model').options].map(o => ['model:' + o.text.trim().toLowerCase().replace(/[^\w.]+/g, '-'), `Use ${o.text.trim()}`, () => { $('#model').value = o.value; $('#model').dispatchEvent(new Event('change')); toast(`Model: ${o.text.trim()}`); }]),
  ...(S.current ? [...$('#effort').options].filter(o => o.value).map(o => ['effort:' + o.value, `Think ${o.text.trim().toLowerCase()}`, () => { $('#effort').value = o.value; $('#effort').dispatchEvent(new Event('change')); }]) : []),
].map(([name, note, run]) => ({ name, note, run }));
function slashClose() { $('#slash')?.remove(); }
function slashDraw() {
  const m = input.value.match(/^\/([\w:.-]*)$/); if (!m) return atDraw();
  if (slashSkills === null) { slashSkills = []; fetch('/api/skills').then(r => r.json()).then(d => { slashSkills = (d.skills || []).filter(x => x.on !== false); slashDraw(); }).catch(() => { slashSkills = null; }); }
  const q = m[1].toLowerCase(), skills = (slashSkills || []).slice().sort((a, b) => (b.uses || 0) - (a.uses || 0)).map(x => ({ name: x.name, note: String(x.description || '').slice(0, 90), skill: true }));
  const list = [...slashActs(), ...skills].filter(x => x.name.toLowerCase().includes(q)).sort((a, b) => b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)).slice(0, q ? 12 : 30);
  if (!list.length) return slashClose();
  slashSel = Math.min(slashSel, list.length - 1);
  let box = $('#slash'); if (!box) { box = document.createElement('div'); box.id = 'slash'; $('#composer').prepend(box); }
  box.innerHTML = list.map((x, i) => `<button class="${i === slashSel ? 'on' : ''}" data-i="${i}"><b>/${esc(x.name)}</b><span>${x.skill ? 'Skill · ' : ''}${esc(x.note)}</span></button>`).join('');
  box.pick = i => { const x = list[i]; if (!x) return; slashClose(); input.value = x.skill ? `/${x.name} ` : ''; input.dispatchEvent(new Event('input')); if (x.skill) input.focus(); else x.run(); };
  box.querySelectorAll('button').forEach(b => { b.onmousedown = e => e.preventDefault(); b.onclick = () => box.pick(+b.dataset.i); });
  box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
}
// "@" picks a file from this chat's folder (like LOYA): the path goes into your message
const atDirs = new Map();
async function atDraw() {
  const at = input.selectionStart, m = input.value.slice(0, at).match(/(^|\s)@([^\s@]*)$/);
  if (!m || !S.current || view !== 'chats') return slashClose();
  const id = S.current.id, typed = m[2], cut = typed.lastIndexOf('/') + 1, dir = typed.slice(0, cut), q = typed.slice(cut).toLowerCase(), k = id + ':' + dir;
  if (!atDirs.has(k) || Date.now() - atDirs.get(k).at > 15000) { const r = await fget(`/api/files?chat=${encodeURIComponent(id)}&rel=${encodeURIComponent(dir)}`).catch(() => null); atDirs.set(k, { at: Date.now(), items: r?.items || [] }); }
  if (S.current?.id !== id || input.selectionStart !== at || input.value.slice(0, at).slice(-typed.length - 1) !== '@' + typed) return;
  const list = atDirs.get(k).items.filter(x => x.name.toLowerCase().includes(q) && (q.startsWith('.') || !x.name.startsWith('.'))).sort((a, b) => b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q) || b.at - a.at).slice(0, 12);
  if (!list.length) return slashClose();
  slashSel = Math.min(slashSel, list.length - 1);
  let box = $('#slash'); if (!box) { box = document.createElement('div'); box.id = 'slash'; $('#composer').prepend(box); }
  box.innerHTML = list.map((x, i) => `<button class="${i === slashSel ? 'on' : ''}" data-i="${i}"><b>${esc(x.name)}${x.dir ? '/' : ''}</b><span>${x.dir ? 'Folder' : esc(dir || 'This folder')}</span></button>`).join('');
  box.pick = i => {
    const x = list[i]; if (!x) return; slashClose();
    const start = at - typed.length, put = dir + x.name + (x.dir ? '/' : ' ');
    input.value = input.value.slice(0, start) + put + input.value.slice(at); input.focus(); input.setSelectionRange(start + put.length, start + put.length);
    input.dispatchEvent(new Event('input'));
  };
  box.querySelectorAll('button').forEach(b => { b.onmousedown = e => e.preventDefault(); b.onclick = () => box.pick(+b.dataset.i); });
  box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
}
input.addEventListener('input', () => { slashSel = 0; slashDraw(); });
input.addEventListener('blur', () => setTimeout(slashClose, 200));
input.addEventListener('keydown', e => {
  const box = $('#slash');
  if (box && !e.isComposing) {
    const n = box.children.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); slashSel = (slashSel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; return slashDraw(); }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); e.stopImmediatePropagation(); return box.pick(slashSel); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return slashClose(); }
  }
  if (e.key === 'ArrowUp' && !input.value) { const b = [...$$('#heldbar [data-op="edit"]')].pop(); if (b) { e.preventDefault(); b.click(); } }
});
input.addEventListener('keydown', e => {
  // Esc while a reply is running stops it (like the stop button)
  if (e.key === 'Escape' && !e.isComposing && S.current && !dict && S.status === 'working' && !S.items.some(i => i.kind === 'ask' && !i.answered) && !$('#srch, #modal, #pick, #ctx, .popl')) { e.preventDefault(); post('/api/stop', { chatId: S.current.id }); return; }
  if (e.key !== 'Enter' || e.isComposing) return;
  const now = PR.sendKey !== 'cmd' && (e.metaKey || e.ctrlKey) && $('#composer .box').classList.contains('working');
  const go = PR.sendKey === 'cmd' ? (e.metaKey || e.ctrlKey) : (!e.shiftKey && !e.metaKey && !e.ctrlKey);
  if (now) { e.preventDefault(); sendNow(true); } else if (go) { e.preventDefault(); sendNow(); }
});
// 1, 2, 3 answer the open card (Sidebar & keys)
document.addEventListener('keydown', e => {
  if (!PR.numKeysAnswer || view !== 'chats' || e.metaKey || e.ctrlKey || e.altKey || !/^[1-3]$/.test(e.key)) return;
  const a = document.activeElement; if (a && a !== document.body && !(a === input && !input.value)) return;
  const card = [...$$('#log .card:not(.done)')].pop(); if (!card) return;
  const btn = card.classList.contains('perm') ? [card.querySelector('.yes'), card.querySelector('.al'), card.querySelector('.dn')][+e.key - 1] : card.querySelectorAll('.opt')[+e.key - 1];
  if (btn) { e.preventDefault(); btn.click(); }
});
// ---------- questions: one at a time, numbered answers, Skip and Submit ----------
const SKIPPED = 'Skipped for now';
// a card is known by what it asks, not by HQ's own id for it: a restart puts an open question back under a new id, and that
// wiped a half-typed answer (the owner 12-17)
const askId = (cid, it) => { const t = JSON.stringify([it.tool || 'AskUserQuestion', it.input]); let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return `${cid}:${t.length}-${h.toString(36)}`; };
const qcards = new Map(); // what is picked so far, kept while the chat redraws around it
const QSAVED = jget('hq.picks', {}); // and over a reload
const keepPicks = (k, c) => { if (c.a.some(x => x.picks.length || x.own || x.done)) QSAVED[k] = { i: c.i, a: c.a, at: Date.now() }; else delete QSAVED[k]; for (const [x, v] of Object.entries(QSAVED)) if (Date.now() - v.at > 7 * 864e5) delete QSAVED[x]; store.set('hq.picks', JSON.stringify(QSAVED)); };
function questionEl(it, forChat) {
  const cid = forChat || S.current?.id, k = askId(cid, it); let c = qcards.get(k);
  if (c && c.it.key !== it.key) { if (c.sent) { c = null; delete QSAVED[k]; } else c.it = it; } // the same question under its new id: your words stay, and the answer goes to the right place
  if (!c) {
    c = { it, k, chatId: cid, i: 0, a: (it.input?.questions || []).map(() => ({ picks: [], own: '', other: false, done: false, skip: false })), el: document.createElement('div') };
    if (QSAVED[k]?.a?.length === c.a.length) { c.a = QSAVED[k].a; c.i = QSAVED[k].i; }
    c.el.className = 'askq'; c.el.addEventListener('input', () => setTimeout(() => keepPicks(k, c), 0)); qcards.set(k, c); drawQ(c);
    if (!isPhone() && document.activeElement === input && !input.value) input.blur(); // so the number keys answer it
  }
  return c.el;
}
// the question closed while you were still writing (answered somewhere else, or the chat moved on): your words go to the message box, never away
function saveTyped() {
  const id = S.current?.id; if (!id || view !== 'chats') return;
  for (const [k, c] of qcards) {
    if (c.chatId !== id || c.busy || c.el.isConnected || !S.items.some(x => x.kind === 'ask' && x.answered && askId(id, x) === k) || S.items.some(x => x.kind === 'ask' && !x.answered && askId(id, x) === k)) continue;
    const words = c.sent ? '' : c.a.filter(x => x.other).map(x => x.own.trim()).filter(Boolean).join('\n');
    qcards.delete(k); delete QSAVED[k]; store.set('hq.picks', JSON.stringify(QSAVED));
    if (words) { const v = boxGet(id).trim(); boxSet(id, v ? v + '\n' + words : words); toast('That question closed. What you wrote is in the message box.', 6000); }
  }
}
const qReady = a => !!a.picks.length || (a.other && !!a.own.trim());
// a question can carry visual lines after its text, as LOYA's did ("num: $35 | a day || $245 | a week"): the text stays words, the lines draw as tiles
const QVIZ = /^\s*(vs|num|table|row|chart|check|flow|callout|pic|pair|link|look):\s/;
function qSplit(t) { const L = String(t || '').split('\n'), i = L.findIndex(l => QVIZ.test(l)); return i < 0 ? { text: String(t || ''), viz: '' } : { text: L.slice(0, i).join('\n').trim(), viz: L.slice(i).join('\n') }; }
const qWords = t => qSplit(t).text.split(/ (?=(?:vs|num|chips|bar|list): )/)[0];
function drawQ(c, focusOwn) {
  const qs = c.it.input?.questions || [], q = qs[c.i], a = c.a[c.i], el = c.el; if (!q) return;
  keepPicks(c.k, c);
  const left = c.a.filter(x => !x.done).length, opts = q.options || [], last = c.a.every((x, j) => j === c.i || x.done);
  const { text: qt, viz } = qSplit(q.question), vz = viz && window.Reply?.card?.(viz);
  el.innerHTML = `<button class="aqn"${c.shut ? '' : ' hidden'} title="Open the questions">${left === 1 ? '1 question' : `${left} questions`} waiting on you</button>
    <div class="aqc"${c.shut ? ' hidden' : ''}>
      <div class="aqtop"><span class="aqh">${esc(q.header || (qs.length > 1 ? `Question ${c.i + 1}` : 'Question'))}</span>
        ${qs.length > 1 ? `<span class="aqnav"><button class="aqp" data-step="-1"${c.i ? '' : ' disabled'} title="Back">‹</button><em>${c.i + 1} of ${qs.length}</em><button class="aqp" data-step="1"${c.i < qs.length - 1 ? '' : ' disabled'} title="Next">›</button></span>` : ''}
        <button class="aqx" title="Fold away">✕</button></div>
      <div class="aqq">${esc(qt)}</div><div class="aqviz"></div>${q.multiSelect ? '<div class="aqm">Pick as many as you like.</div>' : ''}
      <div class="aqo">${opts.map((o, j) => `<button class="aqr${a.picks.includes(o.label) ? ' on' : ''}${c.a[c.i].done && a.picks.includes(o.label) ? ' ok' : ''}" data-o="${j}"><i>${j + 1}</i><span><b>${esc(o.label)}</b>${o.description ? `<small>${esc(o.description)}</small>` : ''}</span></button>`).join('')}
        <div class="aqr own${a.other ? ' on' : ''}"><i>${opts.length + 1}</i><span><b>Other</b><textarea rows="1" placeholder="Type something else"></textarea></span><button class="aqclip" title="Add a file"><svg viewBox="0 0 24 24"><path d="M20 11.5l-8.2 8.2a5 5 0 01-7-7L13 4.5a3.3 3.3 0 014.7 4.7l-8.3 8.3a1.7 1.7 0 01-2.4-2.4l7.6-7.6"/></svg></button></div></div>
      <div class="aqf"><span class="aqk"><kbd>↑</kbd><kbd>↓</kbd> move${PR.numKeysAnswer ? ` · <kbd>1</kbd> to <kbd>${opts.length + 1}</kbd> pick` : ''}</span><em class="aqe"></em>${opts.length ? '<button class="aqal" title="Answer with the recommended pick, and never ask this kind of question again">Always allow</button>' : ''}<button class="aqs">Skip</button><button class="aqgo"${qReady(a) ? '' : ' disabled'}>${last ? 'Submit' : 'Next'}</button></div></div>`;
  if (vz) el.querySelector('.aqviz').append(vz); else el.querySelector('.aqviz').remove();
  // the video, picture or page it is asking about plays right on the card (kept across redraws so a playing video doesn't restart)
  if (c.media === undefined) {
    const said = [q.question, ...opts.map(o => o.description || '')].join('\n'), fl = [...new Set([...mediaIn(said), ...(c.it.files || []).filter(f => MEDIA_EXT.test(f))])];
    const pg = [...new Map([...pagesIn(said), ...pagesIn((c.it.files || []).join('\n'))].map(p => [p.id, p])).values()];
    c.media = fl.length || pg.length ? document.createElement('div') : null;
    if (c.media) { c.media.className = 'aqfile'; if (fl.length) c.media.append(mediaCards(fl)); if (pg.length) c.media.append(pageCards(pg)); }
  }
  if (c.media) el.querySelector('.aqq').after(c.media);
  // an option can carry a preview (a mockup or sample): it shows under the choices for the one you point at or picked
  if (opts.some(o => o.preview)) {
    const pv = document.createElement('pre'); pv.className = 'aqpre'; el.querySelector('.aqo').after(pv);
    const show = o => { pv.textContent = o?.preview || ''; pv.hidden = !o?.preview; };
    const picked = () => opts.find(o => a.picks.includes(o.label)) || opts.find(o => o.preview);
    show(picked());
    el.querySelectorAll('[data-o]').forEach(b => { b.onpointerenter = b.onfocus = () => show(opts[+b.dataset.o]); b.onpointerleave = () => show(picked()); });
  }
  el.querySelectorAll('[data-step]').forEach(b => b.onclick = () => { const n = c.i + +b.dataset.step; if (n >= 0 && n < qs.length) { c.i = n; drawQ(c); } });
  const own = el.querySelector('.own textarea'), goB = el.querySelector('.aqgo');
  own.value = a.own;
  const fit = () => { own.style.height = 'auto'; own.style.height = own.scrollHeight + 'px'; };
  const fold = () => { c.shut = !c.shut; drawQ(c); };
  el.querySelector('.aqn').onclick = fold; el.querySelector('.aqx').onclick = fold;
  el.querySelectorAll('[data-o]').forEach(b => b.onclick = () => pickQ(c, +b.dataset.o));
  el.querySelector('.own').onclick = e => { if (e.target !== own) own.focus(); };
  own.onfocus = () => { a.other = true; if (!q.multiSelect) a.picks = []; el.querySelectorAll('.aqr').forEach((r, j) => r.classList.toggle('on', r === own.closest('.aqr') || a.picks.includes(opts[j]?.label))); goB.disabled = !qReady(a); };
  own.oninput = () => { a.own = own.value; goB.disabled = !qReady(a); fit(); };
  // a file for the "Other" answer: saved on the Mac, its path goes in the answer
  el.querySelector('.aqclip').onclick = e => {
    e.stopPropagation(); const pk = document.createElement('input'); pk.type = 'file';
    pk.onchange = async () => { const f = pk.files[0]; if (!f) return; const r = await fetch('/api/upload?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/octet-stream' }, body: f }).then(x => x.json()).catch(() => ({}));
      if (!r.path) return toast(r.error || 'That file did not upload'); a.other = true; a.own = (a.own.trim() ? a.own.trim() + '\n' : '') + 'File: ' + r.path; own.value = a.own; el.querySelector('.own').classList.add('on'); goB.disabled = !qReady(a); fit(); };
    pk.click();
  };
  own.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (qReady(a)) nextQ(c); } else if (e.key === 'Escape') { e.stopPropagation(); own.blur(); } };
  el.querySelector('.aqs').onclick = () => nextQ(c, true);
  // Always allow: every question on the card gets its recommended pick, and HQ keeps it as a standing yes for that kind of question (the owner 12-18)
  const al = el.querySelector('.aqal'); if (al) al.onclick = () => { qs.forEach((x, j) => { const o = x.options || [], r = o.find(y => /recommended/i.test(y.label)) || o[0], b = c.a[j]; if (!r || (b.done && !b.skip)) return; b.picks = [r.label]; b.other = false; b.skip = false; b.done = j !== c.i; }); c.always = true; nextQ(c); };
  goB.onclick = () => nextQ(c);
  if (a.own) requestAnimationFrame(fit);
  if (focusOwn) own.focus();
}
function pickQ(c, j) {
  const q = c.it.input.questions[c.i], a = c.a[c.i], o = (q.options || [])[j];
  if (!o) return drawQ(c, true); // the last row: type something else
  if (q.multiSelect) a.picks = a.picks.includes(o.label) ? a.picks.filter(x => x !== o.label) : [...a.picks, o.label];
  else { a.picks = [o.label]; a.other = false; }
  drawQ(c);
}
async function nextQ(c, skip) {
  const a = c.a[c.i]; if (c.busy || (!skip && !qReady(a))) return;
  a.skip = !!skip; a.done = true;
  const nx = c.a.findIndex((x, j) => j > c.i && !x.done), n2 = nx >= 0 ? nx : c.a.findIndex(x => !x.done);
  if (n2 >= 0) { c.i = n2; return drawQ(c); }
  const qs = c.it.input.questions, answers = {};
  qs.forEach((q, j) => { const x = c.a[j]; answers[q.question] = x.skip ? SKIPPED : [...x.picks, ...(x.other && x.own.trim() ? [x.own.trim()] : [])].join(', '); });
  c.busy = c.sent = true;
  // a few seconds to take it back, like LOYA: your answer shows as sending, with Undo
  const said = qs.map((q, j) => c.a[j].skip ? 'Skipped' : answers[q.question]).filter(Boolean).join(' · ');
  const hold = document.createElement('div'); hold.className = 'aqhold'; hold.innerHTML = `<div class="msg user">${c.always ? 'Always allow · ' : ''}${esc(said)}</div><div class="aqhs"><span><i></i>Sending</span><button>Undo</button></div>`;
  const kids = [...c.el.children]; kids.forEach(x => x.hidden = true); c.el.append(hold);
  const undone = await new Promise(res => { const t = setTimeout(() => res(false), 4000); hold.querySelector('button').onclick = () => { clearTimeout(t); res(true); }; });
  hold.remove(); kids.forEach(x => x.hidden = false);
  if (undone) { c.busy = c.sent = c.always = false; qs.forEach((q, j) => { c.a[j].done = false; c.a[j].skip = false; }); c.i = 0; return drawQ(c); }
  const b = c.el.querySelector('.aqgo'); if (b) { b.disabled = true; b.textContent = 'Sending…'; }
  const r = await post('/api/answer', { chatId: c.chatId, key: c.it.key, ...(c.a.every(x => x.skip) ? { allow: false, note: 'skipped this for now. Carry on without it, and do not ask again unless it blocks you' } : { allow: true, answers, ...(c.always ? { always: true } : {}) }) }).catch(() => null);
  c.busy = false;
  if (r?.ok) return;
  c.sent = false; a.done = false; drawQ(c); c.el.querySelector('.aqe').textContent = /restarted/.test(r?.error || '') ? 'This chat restarted. Type your answer below instead.' : /already/.test(r?.error || '') ? 'Already answered.' : "That didn't send. Try again.";
}
// a question you answered sits on your side like a message; one you never answered stays as a quiet list
function askedEl(it) {
  const qs = it.input?.questions || [], d = document.createElement('div'), no = it.answer === 'expired', typed = !!it.typed, skip = /^no\b/.test(it.answer || '') && !it.answers;
  const said = q => it.answers?.[q.question] ?? (qs.length === 1 ? it.answer : (q.options || []).filter(o => String(it.answer || '').includes(o.label)).map(o => o.label).join(', '));
  if (no || typed || skip) {
    d.className = 'asked';
    d.innerHTML = `<div class="adh"><i>?</i>ASKED ${qs.length === 1 ? 'A QUESTION' : qs.length + ' QUESTIONS'}<em>${no ? 'No answer' : typed ? 'You typed a reply' : 'Skipped'}</em></div>` + qs.map(q => `<div class="adq">${q.header ? `<u>${esc(q.header)}</u>` : ''}<span>${esc(qWords(q.question))}</span>${(q.options || []).length ? `<small class="adold">Closed. It offered: ${(q.options || []).map(o => esc(o.label.replace(/\s*\(recommended\)/i, ''))).join(' · ')}</small>` : ''}</div>`).join(''); // no option chips: they looked like it was still asking (the owner 12-13)
    return d;
  }
  d.className = 'ansd';
  d.innerHTML = `<div class="ansc"><div class="ansh">✓ Answered</div>${qs.map(q => {
    const v = String(said(q) || ''), opts = q.options || [], on = opts.filter(o => v === o.label || (q.multiSelect && v.split(', ').includes(o.label))), off = opts.filter(o => !on.includes(o)), own = on.length ? '' : v;
    const line = (o, yes) => `<div class="ansr${yes ? ' on' : ''}"><i>${yes ? '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : ''}</i><span><b>${esc(o.label)}</b>${o.description ? `<small>${esc(o.description)}</small>` : ''}</span></div>`;
    return `<div class="ansq"><p>${esc(qWords(q.question))}</p>${on.map(o => line(o, true)).join('')}${own ? line({ label: own }, own !== SKIPPED) : ''}${off.length ? `<details><summary>${off.length} other option${off.length === 1 ? '' : 's'} <em>›</em></summary>${off.map(o => line(o)).join('')}</details>` : ''}</div>`; }).join('')}</div>${it.at ? `<div class="anst">${clock(it.at)}</div>` : ''}`;
  return d;
}
// answers that came back as a message ("the owner answered your question card: - question → answer") become the same card
const qnorm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
const ANSMSG = /^\S+ answered your question cards?:\s*\n/;
function answeredParts(t) { return t.replace(ANSMSG, '').split(/\n(?=- )/).map(x => { const c = x.replace(/^- /, ''), i = c.lastIndexOf('→'); return i < 0 ? null : { q: c.slice(0, i).trim(), a: c.slice(i + 1).trim() }; }).filter(Boolean); }
function answeredEl(it, past) {
  const parts = answeredParts(it.text), answers = {}; if (!parts.length) return null;
  const questions = parts.map(x => { const k = qnorm(x.q); let hit;
    for (const t of past) if (t.name === 'AskUserQuestion' || t.kind === 'ask') for (const q of t.input?.questions || []) { const n = qnorm(q.question); if (n && (k.startsWith(n) || n.startsWith(k))) hit = q; }
    const q = hit ? { ...hit, question: x.q.split(/ (?=(?:vs|num|chips|bar|list): )/)[0] } : { question: x.q, options: [] }; answers[q.question] = x.a; return q; });
  return askedEl({ input: { questions }, answers, answer: parts.map(x => x.a).join(', '), at: it.at });
}
// the same thing read back from the chat's saved history
function askedFrom(t, later = []) {
  const qs = t.input?.questions || [], r = String(t.result || ''), answers = {};
  for (const q of qs) { const k = `"${q.question}"="`, i = r.indexOf(k); if (i < 0) continue; const rest = r.slice(i + k.length), m = rest.match(/"(?=[,.]? ?(?:"|You can|selected|notes|user notes|$)|\.)/); answers[q.question] = rest.slice(0, m ? m.index : 200); }
  if (Object.keys(answers).length) return { input: t.input, answers, answer: Object.values(answers).join(', '), at: t.at };
  // not tapped here, but the same choice was made on its Decisions card further down: that answered it
  const ok = s => String(s || '').replace(/\s*\(recommended\)/i, '').trim().toLowerCase();
  if (qs.length === 1) for (const x of later) { const m = x.kind === 'user' && String(x.text || '').match(/^\[From HQ Decisions\] .*? chose "([^"]+)"/); const o = m && (qs[0].options || []).find(o => ok(o.label) === ok(m[1])); if (o) return { input: t.input, answers: { [qs[0].question]: o.label }, answer: o.label, at: x.at }; }
  return { input: t.input, answer: /typed a message instead/.test(r) ? 'typed' : 'expired', typed: /typed a message instead/.test(r) };
}
// arrows, numbers and Enter answer the open question
const openQ = () => { const it = view === 'chats' && S.items.findLast?.(x => x.kind === 'ask' && !x.answered); return it && it.tool === 'AskUserQuestion' ? qcards.get(askId(S.current?.id, it)) : null; };
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || e.defaultPrevented && e.key !== 'Enter' || $('#modal')) return;
  const f = document.activeElement; if (f && f !== document.body && !(f === input && !input.value) && !(f.closest('.askq') && f.tagName === 'BUTTON')) return;
  const c = openQ(); if (!c || c.shut || !c.el.isConnected) return;
  const q = c.it.input.questions[c.i], a = c.a[c.i], n = (q.options || []).length;
  if (/^[1-9]$/.test(e.key) && PR.numKeysAnswer && +e.key <= n + 1) { e.preventDefault(); if (f === input) input.blur(); pickQ(c, +e.key - 1); }
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !q.multiSelect) { const at = q.options.findIndex(o => a.picks.includes(o.label)), to = e.key === 'ArrowDown' ? (at < 0 ? 0 : Math.min(n - 1, at + 1)) : (at < 0 ? n - 1 : Math.max(0, at - 1)); e.preventDefault(); pickQ(c, to); }
  else if (e.key === 'Enter' && f?.tagName !== 'BUTTON' && qReady(a)) { e.preventDefault(); nextQ(c); }
});
// scrolled away from what it needs: a small button takes you back
const needUp = document.createElement('button'); needUp.id = 'needup'; needUp.innerHTML = '<i></i>Needs your input'; needUp.hidden = true; $('#composer').prepend(needUp);
const openCard = () => view === 'chats' ? [...$$('#log .askq, #log .card.perm')].pop() : null;
function showNeedUp() { const el = openCard(), sc = $('#scroll'); if (!el) { needUp.hidden = true; return; } const r = el.getBoundingClientRect(), v = sc.getBoundingClientRect(); needUp.hidden = r.top < v.bottom - 60 && r.bottom > v.top + 60; }
needUp.onclick = () => { stick = false; pinUntil = 0; return openCard()?.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
$('#scroll').addEventListener('scroll', showNeedUp, { passive: true });
// scrolled up: a round arrow takes you down, and a pill says a new reply came in
let lastSig = '';
const jumpDown = document.createElement('button'); jumpDown.id = 'jumpdown'; jumpDown.title = 'Jump to the latest'; jumpDown.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></svg>'; jumpDown.hidden = true; $('#composer').prepend(jumpDown);
const newReply = document.createElement('button'); newReply.id = 'newreply'; newReply.innerHTML = '<i></i>New reply <b>↓</b>'; newReply.hidden = true; $('#composer').prepend(newReply);
const toBottom = () => { const sc = $('#scroll'); sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' }); newReply.hidden = true; };
jumpDown.onclick = newReply.onclick = toBottom;
function jumpShow() { const sc = $('#scroll'), far = sc.scrollHeight - sc.scrollTop - sc.clientHeight; jumpDown.hidden = view !== 'chats' || far < 320 || !newReply.hidden; if (far < 80) newReply.hidden = true; }
$('#scroll').addEventListener('scroll', jumpShow, { passive: true });
// while it works: what Enter does, and the stop button sits where send was
function sendHint() {
  let h = $('#sendhint'); if (!h) { h = document.createElement('span'); h.id = 'sendhint'; $('#cbar').insertBefore(h, $('#cbar .gap')?.nextSibling || null); }
  const on = $('#composer .box').classList.contains('working') && PR.sendKey !== 'cmd';
  h.hidden = !on; if (on) h.innerHTML = PR.msgWhileWorking === 'now' ? '<kbd>↵</kbd> goes in now' : '<kbd>↵</kbd> after this turn · <kbd>⌘↵</kbd> send now';
}
// scrolling up brings the older messages in by itself (the button stays as a backup)
let olderBusy = 0;
function autoOlder() {
  const sc = $('#scroll'), b = view === 'chats' && $('#log .olderm button'); if (!b || b.disabled || sc.scrollTop > Math.max(900, sc.clientHeight) || Date.now() < olderBusy) return;
  olderBusy = Date.now() + 1200; b.click(); setTimeout(autoOlder, 1300);
}
$('#scroll').addEventListener('scroll', autoOlder, { passive: true });
async function sendNow(now) {
  if (dict?.native) { const d = dict; micDown(); for (let i = 0; i < 100 && dict === d; i++) await sleep(50); } else if (dict) stopTake();
  while (voiceWait) await voiceWait; // the last words you said go in before it sends
  let text = input.value.trim(); if (!text && !attached.length) return;
  const late = attached.filter(f => /^(local|voice):/.test(f.path || '')), m = { mid: newMid(), text };
  const sent = attached.filter(f => !/^voice:/.test(f.path || ''));
  if (late.length) { m._f = late.filter(f => f.path[0] === 'l').map(f => f.path.slice(6)); m._v = late.filter(f => f.path[0] === 'v').map(f => f.path.slice(6)); }
  if (sent.length) { const tail = '\n\nFiles I attached:\n' + sent.map(f => '- ' + f.path).join('\n'); if (!text && !m._v?.length) m.text = 'Look at these files.'; if (late.length) m._tail = tail; else m.text += tail; }
  const cid = S.current?.id, wasDone = S.current?.done || S.current?.wasDone;
  hqSound('send'); markSent(attached); attached = []; renderFiles();
  input.value = ''; grow(); store.set('hq.take', ''); delete DRAFTS[draftFor ?? '']; store.set('hq.drafts', JSON.stringify(DRAFTS));
  if (cid) { if (wasDone) post('/api/done', { chatId: cid, done: false }).catch(() => {}); await sendOrKeep({ ...m, chatId: cid, ...(now === true ? { now: true } : {}) }); }
  else {
    const r = await sendOrKeep({ ...m, project: $('#project').value, model: $('#model').value }, '/api/new');
    if (r?.chat) openChat(r.chat.id); else if (r?.error) { input.value = text; grow(); toast(r.error, 4000); } else if (r?.queued) toast('Kept. This chat starts when your Mac is back.', 4000);
  }
}
// ---------- the queue: anything that can't reach the Mac is kept on this device (also over a reload) and goes by itself, in order, once ----------
// _p where it goes, _at when you did it, _f photos and _v recordings still on this phone, _tail the list of files, _err why the Mac said no
let OUTBOX = jget('hq.outbox', []), flushing = false, holdQ = ''; if (!Array.isArray(OUTBOX)) OUTBOX = [];
const newMid = () => crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random();
const saveOutbox = () => { store.set('hq.outbox', JSON.stringify(OUTBOX)); netSay(); drawWait(); };
async function qpost(q) {
  const { _p, _at, _f, _v, _tail, _err, _n, _l, ...b } = q;
  const r = await raw(_p || '/api/send', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(b) }, 25000);
  if (r.status >= 500) { const e = new Error('server'); e.server = true; throw e; } return r.json();
}
async function sendOrKeep(m, path = '/api/send') {
  if (path === '/api/send' || path === '/api/answer') try { window.webkit?.messageHandlers?.hqp?.postMessage({ cmd: 'tap' }); } catch {} // the iPhone app buzzes once
  const q = { ...m, mid: m.mid || newMid(), _at: Date.now(), ...(path === '/api/send' ? {} : { _p: path }) };
  if (!net.down && !flushing && !q._f && !q._v && !OUTBOX.some(x => !x._err)) {
    flushing = true; OUTBOX.push(q); store.set('hq.outbox', JSON.stringify(OUTBOX)); // written down first: closing the app mid-send loses nothing
    const slow = OFF && setTimeout(() => probe(3000).then(ok => ok || netSay(true)), 2500); // a Mac that went silent: find out in seconds, not half a minute
    let r = null; try { r = await qpost(q); } catch { if (!OFF) netSay(true); else if (!net.down) probe().then(ok => ok || netSay(true)); }
    clearTimeout(slow); flushing = false; OUTBOX = OUTBOX.filter(x => x !== q); store.set('hq.outbox', JSON.stringify(OUTBOX)); if (r) { if (OUTBOX.length) flushOutbox(); return r; }
  }
  if (path === '/api/answer') { const it = S.current?.id === q.chatId && S.items.find(x => x.key === q.key); q._l = it ? (it.input?.questions?.[0]?.question || plainAsk(it).q || '') : S.needs?.find(n => n.key === q.key)?.text || ''; }
  if (path === '/api/done' || path === '/api/pin' || path === '/api/mark' || path === '/api/rename') OUTBOX = OUTBOX.filter(x => !(x._p === path && x.chatId === q.chatId)); // only the last word on these counts
  OUTBOX.push(q); saveOutbox();
  if (path === '/api/answer') { if (S.current?.id === q.chatId) { overlay(q.chatId, S.items); renderLog(); } loadNeeds(); }
  const c = S.chats?.find(x => x.id === q.chatId); if (c && path === '/api/done') c.done = q.done; if (c && path === '/api/pin') c.pinned = q.pinned; if (c && path === '/api/rename') c.title = q.title; if (c && path === '/api/mark') c.mark = q.mark;
  if (c && q._p && path !== '/api/answer') { if (S.current?.id === c.id) Object.assign(S.current, c); render(); }
  flushOutbox(); return { ok: true, queued: true };
}
// a question you answered with no link shows as answered, though the Mac doesn't know yet
function overlay(id, items) {
  for (const q of OUTBOX) { if (q._p !== '/api/answer' || q.chatId !== id || q._err) continue; const i = (items || []).findIndex(x => x.key === q.key); if (i >= 0 && !items[i].answered) items[i] = { ...items[i], answered: true, ...(q.answers ? { answers: q.answers } : {}), answer: q.allow ? (q.answers ? Object.values(q.answers).join(', ') : 'allowed') : 'no' + (q.note ? ': ' + q.note : '') }; }
}
// photos go up and recordings turn into words just before their message goes; each step is saved, so a second try never does it twice
async function fillIn(q) {
  for (const id of [...(q._v || [])]) {
    const x = await takeTx('readonly', s => s.get(id)).catch(() => null); let words = '';
    if (x) { const r = await hearTake(x); if (r.error && !r.kept) throw new Error('later'); words = r.text || ''; }
    if (words) { const v = mergeSpoken({ prefix: '', said: '', last: '', shown: '', ...x }, words, q.text || ''); q.text = v ?? ((q.text ? q.text + ' ' : '') + words); }
    q._v = q._v.filter(y => y !== id); saveOutbox(); await dropTake(id);
  }
  for (const id of [...(q._f || [])]) {
    const f = await getFile(id); let path = '(a file that could not be read)';
    if (f) { const r = await raw('/api/upload?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/octet-stream' }, body: f.blob }, 180000).then(x => x.json()); if (r.path) path = r.path; else if (!r.error) throw new Error('later'); }
    q._tail = q._tail.replace('local:' + id, path); q._f = q._f.filter(y => y !== id); saveOutbox(); await dropFile(id);
  }
  if (q._tail && !(q._f || []).length) { q.text = (q.text || 'Look at these files.') + q._tail; delete q._tail; saveOutbox(); }
}
async function flushOutbox() {
  if (flushing || !OUTBOX.some(q => !q._err)) return; flushing = true;
  try {
    if (net.down && !await probe()) return;
    for (let q; (q = OUTBOX.find(x => !x._err)) && q.mid !== holdQ;) {
      const late = Date.now() - q._at > 8000; await fillIn(q); if (!OUTBOX.includes(q) || q.mid === holdQ) continue;
      let r; if (!String(q.text || '').trim() && (!q._p || q._p === '/api/new')) r = { error: 'No words could be heard in this recording. It is in Settings, Phone & voice.' };
      else try { r = await qpost(q); } catch (e) { if (e.server && (q._n = (q._n || 0) + 1) >= 5) r = { error: 'Your Mac had trouble with this one' }; else { saveOutbox(); throw e; } }
      const dup = /already|not waiting/.test(r?.error || '');
      if (r?.error && !dup) { q._err = r.error; saveOutbox(); continue; }
      OUTBOX = OUTBOX.filter(x => x !== q); saveOutbox(); if (late) sentLate(dup ? 'dup' : { '/api/new': 'new', '/api/answer': 'ans' }[q._p] || (q._p ? 'set' : 'msg'));
    }
    if (!OUTBOX.some(x => !x._err) && !net.down) netSay(false);
  } catch {} finally { flushing = false; }
}
// one short summary once everything has gone, not a pop-up for each
let LATE = {}, lateT = 0;
function sentLate(k) {
  LATE[k] = (LATE[k] || 0) + 1; clearTimeout(lateT);
  const say = () => {
    if (OUTBOX.some(q => !q._err) || ANSQ.length) return lateT = setTimeout(say, 1500);
    const n = (k, one, many) => LATE[k] ? [`${LATE[k]} ${LATE[k] > 1 ? many : one}`] : [], l = [...n('msg', 'message', 'messages'), ...n('new', 'new chat', 'new chats'), ...n('ans', 'answer', 'answers'), ...n('set', 'change', 'changes')], d = LATE.dup || 0; LATE = {};
    toast(`Your Mac is back. ${l.length ? 'Sent ' + l.join(', ') + '.' : ''}${d ? ` ${d} ${d > 1 ? 'were' : 'was'} already answered.` : ''}`, 7000); if (S.current) freshen(S.current.id);
  }; lateT = setTimeout(say, 1500);
}
// what waits for the chat you're in sits above the box; the line at the top opens the whole list
const waitWords = q => q._p === '/api/answer' ? 'Your answer: ' + (q.allow ? (q.answers ? Object.values(q.answers).join(', ') : 'Yes') : q.note || 'No') : q._p === '/api/done' ? (q.done ? 'Mark done' : 'Pick back up') : q._p === '/api/pin' ? (q.pinned ? 'Pin' : 'Unpin') : q._p === '/api/rename' ? 'Rename to ' + q.title : q._p === '/api/mark' ? 'Change its mark' : [q.text && short(splitFiles(q.text).text || 'Files', 160), q._v?.length && '🎤 Recording', q._f?.length && `📎 ${q._f.length} file${q._f.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
const isWords = q => !q._p || q._p === '/api/new';
async function dropWait(mid) { const q = OUTBOX.find(x => x.mid === mid); if (!q) return; OUTBOX = OUTBOX.filter(x => x !== q); saveOutbox(); for (const id of q._f || []) dropFile(id); for (const id of q._v || []) dropTake(id); if (q._p === '/api/answer') { chatMem.delete(q.chatId); if (S.current?.id === q.chatId) route(); loadNeeds(); } }
function drawWait() {
  const id = S.current?.id, list = view !== 'chats' ? [] : OUTBOX.filter(q => isWords(q) && (id ? q.chatId === id : q._p === '/api/new')); let bar = $('#waitbar');
  if (!list.length || (!net.down && !list.some(q => q._err || Date.now() - q._at > 5000))) return bar?.remove();
  if (!bar) { bar = document.createElement('div'); bar.id = 'waitbar'; $('#composer').prepend(bar); }
  const h = list.map(q => `<div class="hq1${q._err ? ' bad' : ''}" data-mid="${esc(q.mid)}"><em>${q._err ? 'Not sent' : 'Waiting'}</em><span>${esc(q._err ? q._err + ': ' + waitWords(q) : waitWords(q))}</span><button data-op="edit">Edit</button><button data-op="remove" title="Remove" aria-label="Remove">×</button></div>`).join('');
  if (bar._h === h) return; bar._h = h; bar.innerHTML = h;
  bar.querySelectorAll('button').forEach(b => b.onclick = () => { const mid = b.closest('.hq1').dataset.mid; b.dataset.op === 'edit' ? editWait(mid) : dropWait(mid); });
}
setInterval(drawWait, 1000);
function editWait(mid) {
  const q = OUTBOX.find(x => x.mid === mid); if (!q) return; holdQ = mid; const sp = splitFiles(q.text), tail = sp.files.length ? '\n\nFiles I attached:\n' + sp.files.map(f => '- ' + f).join('\n') : '';
  const card = modal(`<div class="mh"><h3>Edit before it goes</h3><button class="mx" title="Close">×</button></div><textarea class="wtx" rows="6"></textarea><div class="wtb"><button class="sbtn" data-x="no">Cancel</button><button class="sbtn p" data-x="ok">Save</button></div>`, 'wt');
  const ta = card.querySelector('textarea'), end = () => { holdQ = ''; closeModal(); flushOutbox(); }; ta.value = sp.text; ta.focus();
  const gone = setInterval(() => { if (!card.isConnected || $('#modal')?.hidden) { clearInterval(gone); if (holdQ === mid) { holdQ = ''; flushOutbox(); } } }, 500);
  card.querySelector('.mx').onclick = card.querySelector('[data-x=no]').onclick = end;
  card.querySelector('[data-x=ok]').onclick = () => { const v = ta.value.trim(); if (OUTBOX.includes(q) && (v || q._f?.length || q._v?.length || tail)) { q.text = (v || (tail ? 'Look at these files.' : '')) + tail; delete q._err; delete q._n; saveOutbox(); } end(); };
}
function openWaiting() {
  const card = modal('<div class="mh"><h3></h3><button class="mx" title="Close">×</button></div><p class="sub2 wtn"></p><div class="wtl"></div>' + (window.hqOffline && window.webkit?.messageHandlers?.hqp ? '<button class="sbtn wtp">Pair this phone again</button>' : ''), 'wt'); const wp = card.querySelector('.wtp'); if (wp) wp.onclick = () => confirm('Only needed if your Mac is on and HQ still cannot find it. Pair again?') && window.webkit.messageHandlers.hqp.postMessage({ cmd: 'repair' }); card.querySelector('.mx').onclick = closeModal;
  const where = q => q._p === '/api/new' ? 'New chat' : clean(S.chats?.find(c => c.id === q.chatId)?.title || 'A chat');
  const draw = () => {
    const rows = [...OUTBOX.map(q => ({ at: q._at, mid: q.mid, to: where(q) + (q._l ? ' · ' + short(q._l, 60) : ''), t: waitWords(q), bad: q._err, ed: isWords(q) })), ...ANSQ.map(q => ({ at: q.at || 0, qid: q.qid, to: 'Decisions · ' + short(IB.find(x => x.id === q.id)?.title || 'A card', 60), t: 'Your answer: ' + (q.label || q.note || q.choice) }))].sort((a, b) => a.at - b.at);
    card.querySelector('h3').textContent = net.down ? 'Your Mac is offline' : rows.length ? 'Waiting to go' : 'Your Mac is back';
    card.querySelector('.wtn').textContent = net.down ? `Last seen ${sinceWord()}. You can read recent chats, Decisions and Pages, write, talk, add photos and answer. It all goes in this order when your Mac is back. Chats can't reply until then.` : 'Everything sends by itself.';
    card.querySelector('.wtl').innerHTML = rows.map(x => `<div class="hq1${x.bad ? ' bad' : ''}"><span><small>${esc(x.to)}${x.at ? ' · ' + clock(x.at) : ''}</small>${esc(x.t)}${x.bad ? `<small class="wte">Not sent: ${esc(x.bad)}</small>` : ''}</span>${x.ed ? `<button data-e="${esc(x.mid)}">Edit</button>` : ''}<button data-r="${esc(x.mid || x.qid)}" title="Remove" aria-label="Remove">×</button></div>`).join('') || '<p class="sub2">Nothing is waiting.</p>';
    card.querySelectorAll('[data-e]').forEach(b => b.onclick = () => editWait(b.dataset.e));
    card.querySelectorAll('[data-r]').forEach(b => b.onclick = async () => { if (ANSQ.some(q => q.qid === b.dataset.r)) { dropAns(b.dataset.r); loadInbox(); } else await dropWait(b.dataset.r); draw(); });
  }; draw();
  const k = setInterval(() => { if (!card.isConnected) return clearInterval(k); const n = OUTBOX.length + ANSQ.length + '|' + net.down; if (n !== card._n) { card._n = n; draw(); } }, 1000);
}
setInterval(flushOutbox, 4000);
// the bar that says the Mac can't be reached (without it a quiet chat looks like nothing is happening)
let netDown = net.down, netT = 0;
const sinceWord = () => { const t = net.ok; return !t ? 'a while ago' : (new Date(t).toDateString() === new Date().toDateString() ? '' : new Date(t).toLocaleDateString([], { weekday: 'short' }) + ' ') + clock(t); };
function netSay(down) {
  if (down !== undefined) { netDown = down; setDown(down); }
  let el = $('#netbar'); if (!el) { el = document.createElement('button'); el.id = 'netbar'; el.hidden = true; document.body.appendChild(el); el.onclick = openWaiting; }
  const bad = OUTBOX.filter(q => q._err).length, n = OUTBOX.length - bad + ANSQ.length; el.classList.toggle('low', view !== 'chats'); el.hidden = !netDown && !bad && !OUTBOX.some(q => Date.now() - q._at > 4000);
  el.textContent = (netDown ? (OFF ? `Mac offline since ${sinceWord()}` : "Can't reach your Mac. Trying again") + (n ? ` · ${n} waiting` : '') : n ? `Sending ${n} to your Mac` : `${bad} didn't go. Tap to see`) + (netDown && OFF ? ' ›' : '');
}
setInterval(() => netSay(), 5000);
net.change = d => { if (netDown !== d) { netDown = d; netSay(); } drawWait(); };
document.addEventListener('error', e => { if (net.down && e.target?.tagName === 'IMG') e.target.classList.add('noimg'); }, true); // pictures live on the Mac

// ---------- hover names (custom tooltip, shows in the Mac app too) and glass that follows the mouse ----------
const tip = document.createElement('div'); tip.id = 'tip'; document.body.appendChild(tip);
let tipEl = null, tipT = 0;
function tipText(el) { if (el.title) { el.dataset.tip = el.title; el.removeAttribute('title'); } return el.dataset.tip || ''; }
function showTip(el) {
  const t = tipText(el); if (!t || !el.isConnected) return hideTip();
  tip.textContent = t; tip.className = 'show';
  const r = el.getBoundingClientRect(), side = !!el.closest('#rail');
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let x = side ? r.right + 10 : r.left + r.width / 2 - tw / 2, y = side ? r.top + r.height / 2 - th / 2 : r.top - th - 8;
  if (!side && y < 6) y = r.bottom + 8;
  tip.style.left = Math.max(6, Math.min(innerWidth - tw - 6, x)) + 'px'; tip.style.top = Math.max(6, y) + 'px';
  tip.classList.toggle('side', side);
}
function hideTip() { tip.className = ''; tipEl = null; clearTimeout(tipT); }
document.addEventListener('mouseover', e => {
  const el = e.target.closest?.('#rail [title], #rail [data-tip], [data-tip], #top [title], #composer [title]');
  if (el === tipEl) return; hideTip(); if (!el || isPhone()) return;
  tipEl = el; tipText(el); clearTimeout(tipT); tipT = setTimeout(() => tipEl === el && showTip(el), el.closest('#rail') ? 120 : 450);
});
document.addEventListener('mousedown', hideTip, true);
document.addEventListener('scroll', hideTip, true);
// glass glint: every glass surface lights up where the pointer is, not only the selected one
const GLINT = '.row1, .tile, .rb, .me, .card, .dcard, .box, .srow, .sk, .secbox, .pcard, .ni, .lwpill, .lwbox, .sbtn, #side, #pageside, .mcard';
let glintRaf = 0, gx = 0, gy = 0, glinting = [];
document.addEventListener('mousemove', e => {
  gx = e.clientX; gy = e.clientY; if (glintRaf || isPhone()) return;
  glintRaf = requestAnimationFrame(() => {
    glintRaf = 0; if (document.documentElement.dataset.bg !== 'glass') return;
    const t = document.elementFromPoint(gx, gy), els = [];
    let el = t?.closest?.(GLINT); while (el) { els.push(el); el = el.parentElement?.closest(GLINT); }
    for (const x of els) { const r = x.getBoundingClientRect(); x.style.setProperty('--mx', (gx - r.left) + 'px'); x.style.setProperty('--my', (gy - r.top) + 'px'); x.classList.add('glint'); }
    for (const x of glinting) if (!els.includes(x)) x.classList.toggle('glint', false);
    glinting = els;
  });
}, { passive: true });
document.documentElement.addEventListener('mouseleave', () => { for (const x of glinting) x.classList.toggle('glint', false); glinting = []; });

// ---------- pop-up window (archived list, new section) ----------
function modal(html, cls = '') {
  closeModal();
  const m = document.createElement('div'); m.id = 'modal'; m.innerHTML = `<div class="mcard ${cls}">${html}</div>`;
  m.onclick = e => { if (e.target === m) closeModal(); };
  document.body.appendChild(m); requestAnimationFrame(() => m.classList.add('in'));
  return m.firstChild;
}
function closeModal() { $('#modal')?.remove(); }
// HQ's own yes/no and notice cards. The Mac app's window shows no browser pop-ups: confirm() always came back no there
// (Remove key, Uninstall, the reset buttons did nothing) and alert() showed nothing (nightly 12-23)
function sure(text, yes = 'Yes') {
  return new Promise(res => {
    $('#sure')?.remove(); const m = document.createElement('div'); m.id = 'sure';
    m.innerHTML = `<div class="mcard"><p>${esc(text)}</p><div class="surb">${yes ? '<button class="gsghost" data-a="no">Cancel</button>' : ''}<button class="gsgo" data-a="yes">${esc(yes || 'OK')}</button></div></div>`;
    const end = v => { m.remove(); removeEventListener('keydown', key, true); res(v); };
    const key = e => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); end(e.key === 'Enter'); } };
    m.onclick = e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a) end(a === 'yes'); else if (e.target === m) end(false); };
    addEventListener('keydown', key, true); document.body.appendChild(m); requestAnimationFrame(() => m.classList.add('in')); m.querySelector('[data-a=yes]').focus();
  });
}
const say = text => sure(String(text), '');
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#modal')) { e.stopPropagation(); closeModal(); } }, true);

// ---------- archived chats ----------
let ARCH = { count: 0, chats: [] };
async function loadArchived() { try { ARCH = await fetch('/api/archived').then(r => r.json()); } catch {} $('#narch').textContent = ARCH.count; if ($('#modal .arch')) drawArchived(); }
function drawArchived() {
  const card = $('#modal .arch'), q = (card.querySelector('input').value || '').toLowerCase();
  const rows = ARCH.chats.filter(c => !q || clean(c.title).toLowerCase().includes(q));
  card.querySelector('.alist').innerHTML = rows.length ? rows.map(c => `<div class="arow"><div class="l" data-ao="${c.id}"><b>${esc(clean(c.title))}</b><span>${esc(S.projects.find(p => p.id === c.project)?.name || '')} · ${esc(ago(c.at))}${c.auto ? ' · tidied up' : ''}</span></div><button class="sbtn" data-ar="${c.id}">Restore</button></div>`).join('') : '<p class="sub2">Nothing here.</p>';
  card.querySelectorAll('[data-ao]').forEach(b => b.onclick = () => { closeModal(); openChat(b.dataset.ao); });
  card.querySelectorAll('[data-ar]').forEach(b => b.onclick = async () => { b.disabled = true; await post('/api/unarchive', { chatId: b.dataset.ar }); toast('Back in your chats'); loadArchived(); });
}
$('#archbtn').onclick = () => {
  const card = modal(`<div class="mh"><h3>Archived <b>${ARCH.count}</b></h3><button class="mx" title="Close">×</button></div><input class="sinput" type="search" placeholder="Search archived chats"><div class="alist"></div>`, 'arch');
  card.querySelector('.mx').onclick = closeModal; card.querySelector('input').oninput = drawArchived; card.querySelector('input').focus();
  drawArchived(); loadArchived();
};
loadArchived();

// ---------- new section pop-up ----------
Object.assign(ICONS, {
  chart: '<svg viewBox="0 0 24 24"><path d="M5 20V10M10 20V4M15 20v-7M20 20v-11"/></svg>',
  rocket: '<svg viewBox="0 0 24 24"><path d="M12 3c3.5 2 5 6 4 11h-8C7 9 8.5 5 12 3z"/><circle cx="12" cy="9" r="1.6"/><path d="M8 14l-3 4h4M16 14l3 4h-4M10.5 18h3"/></svg>',
  target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/></svg>',
  mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5L12 13l8.5-6.5"/></svg>',
  calendar: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  shop: '<svg viewBox="0 0 24 24"><path d="M5 8h14l-1 12H6z"/><path d="M9 8a3 3 0 0 1 6 0"/></svg>',
  people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9.5" r="2.4"/><path d="M3 19c.6-3.4 3-5 6-5s5.4 1.6 6 5M14.5 14.6c2.8-.4 5.2.9 6 4.4"/></svg>',
  money: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5v.01M17.5 14.5v.01"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/></svg>',
  leaf: '<svg viewBox="0 0 24 24"><path d="M5 19c0-9 5-14 15-14 0 10-5 15-14 15"/><path d="M5 19l7-7"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></svg>',
  plane: '<svg viewBox="0 0 24 24"><path d="M3 13l18-8-6 16-3-6z"/><path d="M12 15l9-10"/></svg>',
  dumbbell: '<svg viewBox="0 0 24 24"><path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/></svg>',
  coffee: '<svg viewBox="0 0 24 24"><path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 10.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M12 3.5v2.5"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  pen: '<svg viewBox="0 0 24 24"><path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 7l3 3"/></svg>',
  brush: '<svg viewBox="0 0 24 24"><path d="M14 4l6 6-8 8-6-6z"/><path d="M6 12c-2 0-3 2-3 4v4h4c2 0 4-1 4-3"/></svg>',
  film: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
  code: '<svg viewBox="0 0 24 24"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/></svg>',
  game: '<svg viewBox="0 0 24 24"><rect x="2.5" y="7" width="19" height="11" rx="5"/><path d="M7 11v3M5.5 12.5h3M16 11.5v.01M18 13.5v.01"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>',
  ball: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17"/></svg>',
  ticket: '<svg viewBox="0 0 24 24"><path d="M3 8a2 2 0 0 0 0 4v4h18v-4a2 2 0 0 1 0-4V4H3z"/><path d="M14 4v12"/></svg>',
  puzzle: '<svg viewBox="0 0 24 24"><path d="M4 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H4v-4a2 2 0 1 0 0-4z"/></svg>',
  car: '<svg viewBox="0 0 24 24"><path d="M4 16v-4l2-5h12l2 5v4z"/><circle cx="7.5" cy="16.5" r="1.8"/><circle cx="16.5" cy="16.5" r="1.8"/><path d="M4 12h16"/></svg>',
  bulb: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.3 1 2.1h5c0-.8.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg>',
});
for (const [k, v] of Object.entries(MORE)) ICONS[k] ||= v;
for (const k of APPS) ICONS['app:' + k] = picIcon(`/logos/${k}.png`);
// the owner's own logos (kept on this Mac in data/logos.json): drawn ones take the rail's color, pictures keep their own
let MYLOGOS = [];
function takeLogos(l) {
  MYLOGOS = Array.isArray(l) ? l : [];
  for (const x of MYLOGOS) ICONS['logo:' + x.id] = x.png ? picIcon(esc(x.png)) : `<svg viewBox="${esc(x.box)}">${(x.paths || []).map(d => `<path d="${esc(d)}" fill="${esc(x.color || 'currentColor')}" stroke="none"/>`).join('')}</svg>`;
}
takeLogos(jget('hq.logos', []));
async function loadLogos() { try { const l = await (await fetch('/api/logos')).json(), was = JSON.stringify(MYLOGOS); if (!Array.isArray(l) || JSON.stringify(l) === was) return; takeLogos(l); store.set('hq.logos', JSON.stringify(l)); renderRail(); } catch {} }
setTimeout(loadLogos, 600);
// the big list: yours, then every group, with a search. pick(key) on a tap
const ICON_WORDS = { water: 'drop droplet', flame: 'drop', fire: 'flame dayjob', bird: 'dayjob eagle', wings: 'dayjob eagle', checkered: 'race flag raceway', f1: 'formula race car raceway', racecar: 'f1 indy raceway', wheel: 'steering race', speed: 'gauge dash', money: 'cash', dollar: 'cash money', box: 'packaging shipping', house2: 'sideshow', castle: 'sideshow', sound: 'audio waves', chatbub: 'message' };
function logoList(box, now, pick) {
  const name = k => k.startsWith('logo:') ? MYLOGOS.find(x => 'logo:' + x.id === k)?.name || '' : k.replace('app:', '').replace(/\d$/, '').replace('chatbub', 'chat');
  box.innerHTML = `<input class="sinput lgq" type="search" placeholder="Search logos" autocomplete="off"><div class="lgscroll"></div><button class="sbtn lgadd">＋ Add your own picture</button><input type="file" accept="image/*" hidden>`;
  const q = box.querySelector('.lgq'), out = box.querySelector('.lgscroll'), file = box.querySelector('input[type=file]');
  const draw = () => {
    const w = q.value.trim().toLowerCase(), groups = [['Yours', MYLOGOS.map(x => 'logo:' + x.id)], ...Object.entries(GROUPS), ['Apps', APPS.map(k => 'app:' + k)]];
    out.innerHTML = groups.map(([g, l]) => [g, l.filter(k => ICONS[k] && (!w || `${name(k)} ${ICON_WORDS[k] || ''} ${g}`.toLowerCase().includes(w)))]).filter(x => x[1].length)
      .map(([g, l]) => `<h6>${g}</h6><div class="nsgrid">${l.map(k => `<button class="${k === now ? 'on' : ''}" data-i="${esc(k)}" title="${esc(name(k))}" aria-label="${esc(name(k))}">${ICONS[k]}</button>`).join('')}</div>`).join('') || '<p class="sub2">Nothing by that name. Try another word, or add your own picture.</p>';
    out.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { now = b.dataset.i; out.querySelectorAll('.on').forEach(x => x.classList.remove('on')); b.classList.add('on'); pick(now); });
  };
  q.oninput = draw; draw(); box.querySelector('.lgadd').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0]; if (!f) return; file.value = '';
    try {
      const im = new Image(); im.src = URL.createObjectURL(f); await im.decode();
      const N = 128, cv = document.createElement('canvas'), k = N / Math.max(im.naturalWidth, im.naturalHeight); cv.width = cv.height = N;
      cv.getContext('2d').drawImage(im, (N - im.naturalWidth * k) / 2, (N - im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k); URL.revokeObjectURL(im.src);
      const x = await post('/api/logo/add', { name: f.name.replace(/\.[^.]*$/, ''), png: cv.toDataURL('image/png') }); if (x.error) return toast(x.error, 4000);
      takeLogos(x.logos); store.set('hq.logos', JSON.stringify(x.logos)); now = 'logo:' + x.id; q.value = ''; draw(); pick(now);
    } catch { toast('That picture could not be read. Try a PNG or JPG.', 4000); }
  };
}
// pick a section, pick its logo; it changes as you tap
function sectionLogos(id) {
  let cur = S.sections.some(s => s.id === id) ? id : S.sections[0]?.id;
  const card = modal(`<div class="mh"><h3>Section logos</h3><button class="mx" title="Close">×</button></div><p class="sub2 lgt">Pick a section, then tap its logo.</p><div class="lgsecs"></div><div class="lgbox"></div>`, 'ns lg');
  card.querySelector('.mx').onclick = closeModal;
  const secs = () => { card.querySelector('.lgsecs').innerHTML = S.sections.map(s => `<button class="${s.id === cur ? 'on' : ''}" data-s="${esc(s.id)}"><span class="tile${s.id === cur ? ' on' : ''}">${ICONS[s.icon] || ICONS.grid}</span><em>${esc(s.name)}</em></button>`).join(''); card.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { cur = b.dataset.s; secs(); list(); }); };
  const list = () => logoList(card.querySelector('.lgbox'), S.sections.find(s => s.id === cur)?.icon, async k => {
    S.sections = S.sections.map(s => s.id === cur ? { ...s, icon: k } : s); if (ST) ST.sections = S.sections; secs(); renderRail(); renderSide(); if (view === 'settings') renderSettings();
    try { await saveSet({ sections: S.sections }, true); } catch { toast("Can't reach your Mac. Try again in a moment.", 3500); }
  });
  secs(); list();
}
function newSection() {
  let icon = 'star';
  const card = modal(`<div class="mh"><h3>New section</h3><button class="mx" title="Close">×</button></div>
    <div class="nsprev"><span class="tile on nsi"></span><input class="sinput nsname" placeholder="Name it, like Clients or Fitness" maxlength="28"></div>
    <div class="lgbox"></div>
    <label class="nsfold">Folder <select class="sel nsf"><option value="">A new folder for this section</option>${S.projects.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
    <p class="sub2 nsnote">Makes a Name folder in your HQ folder with a START.md and memory folder, so its chats remember things.</p>
    <div class="mbtns"><button class="mbtn nscancel">Cancel</button><button class="mbtn p nsadd" disabled>Add section</button></div>`, 'ns');
  const name = card.querySelector('.nsname'), add = card.querySelector('.nsadd'), fold = card.querySelector('.nsf');
  const draw = () => {
    card.querySelector('.nsi').innerHTML = ICONS[icon];
    add.disabled = !name.value.trim();
    const n = name.value.trim().replace(/[^\w &'-]/g, '') || 'Name';
    card.querySelector('.nsnote').innerHTML = fold.value ? 'Chats in this section use that folder.' : `Makes ${esc(homeRoot())}/${esc(n)} with a START.md and memory folder, so its chats remember things.`;
  };
  logoList(card.querySelector('.lgbox'), icon, k => { icon = k; draw(); });
  name.oninput = draw; fold.onchange = draw;
  name.onkeydown = e => { if (e.key === 'Enter' && !add.disabled) add.click(); };
  card.querySelector('.mx').onclick = card.querySelector('.nscancel').onclick = closeModal;
  add.onclick = async () => {
    add.disabled = true; add.textContent = 'Adding…';
    const r = await post('/api/section/add', { name: name.value.trim(), icon, project: fold.value });
    if (r.error) { toast(r.error, 2500); add.disabled = false; add.textContent = 'Add section'; return; }
    S.sections = r.sections; if (r.projects) S.projects = r.projects;
    sec = r.id; store.set('hq.sec', sec); closeModal(); go(r.managerId ? '#/c/' + r.managerId : ''); render(); toast(`${name.value.trim()} added`);
  };
  draw(); name.focus();
}
$('#new').onclick = newSection;

// ---------- first-run setup (a new install): from sign-in to talking with your CEO ----------
// Sign in to Claude from a button: HQ starts Claude's own sign-in, which opens the Claude page in the browser; the bar goes away by itself
const signin = {
  st: 'idle', url: '',
  msg() {
    return this.st === 'wait' ? 'Finish signing in on the Claude page that opened in your browser. This goes away by itself.'
      : this.st === 'fail' ? "The sign-in didn't finish. Try again." : 'Claude is signed out on this Mac. Sign in and your chats pick up again.';
  },
  paint() {
    const m = $('#authmsg'), b = $('#authgo'); if (!m || !b) return;
    m.textContent = this.msg(); b.textContent = this.st === 'wait' ? (this.url ? 'Open the page again' : 'Opening…') : this.st === 'fail' ? 'Try again' : 'Sign in to Claude';
    b.disabled = this.st === 'wait' && !this.url;
    if (view === 'settings' && setPane === 'help') renderSettings();
  },
  async go() {
    if (this.st === 'wait' && this.url) return post('/api/signin', { open: true });
    this.st = 'wait'; this.url = ''; this.paint();
    const r = await post('/api/signin', {}).catch(() => null);
    if (r?.signedIn) return this.auth(true);
    if (!r || r.failed || r.error) { this.st = 'fail'; return this.paint(); }
    if (r.url) this.url = r.url; this.paint();
  },
  got(d) { if (d.failed) this.st = 'fail'; else if (d.url) { this.url = d.url; if (this.st !== 'wait') this.st = 'wait'; } this.paint(); },
  auth(on) { if (on) { this.st = 'idle'; this.url = ''; if (view === 'settings') loadSettings(); } this.paint(); },
};
window.hqSignin = signin;
document.addEventListener('click', e => { if (e.target.closest?.('#authgo, .signgo')) { e.preventDefault(); signin.go(); } });
const SU = { st: null, signedIn: false, url: '', step: '', a: {}, plan: null, busy: false, tour: 0, mirror: 0 };
const SU_STEPS = ['signin', 'intro', 'dump', 'thin', 'level', 'claude', 'asks', 'name', 'plan', 'access', 'phone', 'tour', 'goal', 'done'];
const SU_DOTS = ['intro', 'known', 'dump', 'level', 'claude', 'asks', 'name', 'plan', 'bring', 'access', 'goal'];
const suSave = (answers, step) => post('/api/setup/save', { answers, step }).catch(() => {});
window.hqSetup = {
  onAuth(on) { if (on && SU.step === 'signin' && $('#setup') && !$('#setup').hidden) { SU.signedIn = true; SU.waiting = false; suGo('intro'); } },
  onSignin(url) { SU.url = url; if (SU.step === 'signin' && $('#setup') && !$('#setup').hidden) suShow(); },
  onFail() { if (!SU.waiting) return; SU.waiting = false; SU.failed = true; if (SU.step === 'signin' && $('#setup') && !$('#setup').hidden) suShow(); },
  async check(h) {
    if (h?.home?.setupDone && SU.st?.doneAt) return;
    const r = await fetch('/api/setup').then(x => x.json()).catch(() => null); if (!r) return;
    if (!r.home) return; if (r.home.setupDone && (r.state.doneAt || !r.state.answers || !Object.keys(r.state.answers).length)) return;  // older installs never see setup
    SU.st = r.state; SU.a = r.state.answers || {}; SU.plan = r.state.plan; SU.signedIn = r.signedIn; SU.url = r.signinUrl;
    SU.step = !SU.signedIn ? 'signin' : (r.state.step && r.state.step !== 'signin' ? r.state.step : 'intro');
    if (!r.hasClaude && !SU.signedIn) SU.noClaude = true;
    suShow();
  },
};
function suShow() {
  let el = $('#setup'); if (!el) { el = document.createElement('div'); el.id = 'setup'; document.body.appendChild(el); }
  el.hidden = false; document.documentElement.classList.add('insetup');
  const i = SU.step === 'done' ? SU_DOTS.length : SU.step === 'building' ? SU_DOTS.indexOf('plan') : SU.step === 'known' ? SU_DOTS.indexOf('known') : SU_DOTS.indexOf(SU.step === 'thin' ? 'dump' : ['phone', 'tour'].includes(SU.step) ? 'access' : SU.step);
  el.innerHTML = `<div class="sucard"><div class="sudots">${SU_DOTS.map((d, k) => `<i class="${k < i ? 'd' : k === i ? 'on' : ''}"></i>`).join('')}</div><div class="subody">${suBody()}</div></div>`;
  suWire(el);
}
function suHide() { const el = $('#setup'); if (el) el.hidden = true; document.documentElement.classList.remove('insetup'); clearInterval(SU.mirror); input.value = ''; grow(); }
function suGo(step) { SU.step = step; suSave({}, step); suShow(); const t = $('#setup textarea, #setup input'); t?.focus(); }
const suBtns = (back, next, label = 'Continue', extra = '') => `<div class="subtns">${back ? `<button class="mbtn" data-go="${back}">Back</button>` : ''}<span class="grow"></span>${extra}${next ? `<button class="mbtn p" data-next="${next}">${label}</button>` : ''}</div>`;
const suSeg = (key, opts) => `<div class="suseg" data-key="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${SU.a[key] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
function suMeter(t) {
  const w = (t.match(/\S+/g) || []).length;
  const topics = [['Work', /work|business|job|client|company|brand|sell|start|studio|agency|freelanc|shop|store/i], ['Life', /family|kid|wife|husband|partner|health|gym|home|friends|money|travel|hobby|dog|cat/i], ['Hate doing', /hate|annoy|tedious|boring|waste|never get to|behind on|can't keep|drag/i], ['Tools', /gmail|email|notion|sheets|excel|calendar|slack|instagram|tiktok|shopify|canva|figma|quickbooks|outlook|drive|crm|app/i]];
  const lvl = w < 40 ? ['weak', 'Keep going'] : w < 110 ? ['good', 'Good'] : ['great', 'Great'];
  return { w, html: `<div class="sumeter ${lvl[0]}"><div class="bar"><i style="width:${Math.min(100, w / 1.6)}%"></i></div><b>${lvl[1]}</b><span>${topics.map(([n, re]) => `<em class="${re.test(t) ? 'y' : ''}">${n}</em>`).join('')}</span></div>`, ok: w >= 40 };
}
function suBody() {
  const a = SU.a, s = SU.step;
  if (s === 'signin') return `<div class="suico">${ICONS.crown}</div><h2>One thing first</h2>
    <p>HQ runs on your own Claude plan. Sign in with the same account as your Claude app.</p>
    ${SU.noClaude ? `<p class="suwarn">Claude Code isn't on this Mac yet. Ask Claude to install it (claude.ai/install), then reopen HQ.</p>` : ''}
    <div class="subtns"><span class="grow"></span>${SU.waiting && SU.url ? `<button class="mbtn" id="suopen">Open it again</button>` : ''}<button class="mbtn p" id="sugo">${SU.waiting ? 'Waiting for the sign-in…' : SU.failed ? 'Try again' : 'Sign in to Claude'}</button></div>
    ${SU.waiting ? `<p class="sunote">A Claude page opened in your browser. Log in, click Authorize, then come back here. This moves on by itself.</p>` : SU.failed ? `<p class="suwarn">The sign-in didn't finish. Try again.</p>` : ''}`;
  if (s === 'intro') return `<h2>How HQ works</h2>
    <div class="suhow"><div><span>${ICONS.crown}</span><b>You talk to your CEO</b><p>One chat that knows you and everything you've got going on.</p></div>
    <div><span>${ICONS.rocket}</span><b>The CEO hands jobs to managers</b><p>One manager per folder: a business, a project, a part of life.</p></div>
    <div><span>${ICONS.people}</span><b>Managers start the work</b><p>Each job gets its own chat. Anything that needs you shows up as a tap card.</p></div></div>
    <p class="sunote">Next, a few questions so HQ can set itself up around you. Talk or type; about 5 minutes.</p>${suBtns('', 'known', "Let's go")}`;
  if (s === 'dump') { const m = suMeter(a.dump || ''); return `<h2>Who are you, and what do you do?</h2>
    <input class="sinput suname" placeholder="Your name" value="${esc(a.name || '')}">
    <p>Tell it everything: your work and businesses, the personal stuff, what you hate doing, and the tools you use. Talk if that's easier.</p>
    <div class="suta"><textarea id="sudump" rows="8" placeholder="I run a small design studio called…">${esc(a.dump || '')}</textarea><button class="sumic" id="sumic" data-tip="Talk">${ICONS.mic}</button></div>
    <div id="sumeterw">${m.html}</div>
    ${suBtns('known', m.ok ? 'level' : '', 'Continue', m.ok ? '' : `<button class="mbtn" data-next="thin">Continue anyway</button>`)}`; }
  if (s === 'known') {
    const K = SU.known || (SU.known = { code: false, paste: false, exp: false, text: '', file: null });
    if (!SU.scan) { fetch('/api/setup/known/scan', { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/json' }, body: '{}' }).then(r => r.json()).then(j => { SU.scan = j; if (j.any && !K.touched) K.code = true; if (SU.step === 'known') suShow(); }).catch(() => { SU.scan = { any: false }; }); }
    if (K.busy) return `<div class="suspin"></div><h2>Reading what Claude knows</h2><p class="sunote">Only on this Mac. Under a couple of minutes.</p>`;
    if (K.profile != null) return `<h2>Here's what Claude knows about you</h2><p>Fix anything wrong or private before it's used. It goes into the next step, where you can add more.</p>
      <textarea class="stext" id="suprof" rows="12">${esc(K.profile)}</textarea>
      <div class="subtns"><button class="mbtn" id="suknowagain">Start over</button><span class="grow"></span><button class="mbtn" data-next="dump">Don't use it</button><button class="mbtn p" id="suknowuse">Use this</button></div>`;
    const sc = SU.scan, found = sc ? (sc.any ? `Found ${sc.memory} memory notes and ${sc.chats} past chats` : 'Nothing found on this Mac') : 'Looking…';
    const card = (k, t, d, dis) => `<button class="${K[k] ? 'on' : ''}" data-known="${k}"${dis ? ' disabled' : ''}><i></i><div><b>${t}</b><span>${d}</span></div></button>`;
    return `<h2>Start from what Claude already knows</h2><p>HQ can read what your Claude already knows about you, so you don't have to say it all again. It stays on this Mac, and you see it before it's used.</p>
      <div class="suacc">${card('code', 'My Claude Code chats and notes', found + '.', sc && !sc.any)}
      ${card('paste', 'Paste from the Claude app', 'Ask your Claude app to describe you, then paste its answer here.')}
      ${K.paste ? `<div class="suknow"><button class="mbtn" id="sucopy">${SU.copied ? 'Copied ✓' : 'Copy the question to ask it'}</button><textarea class="stext" id="supaste" rows="5" placeholder="Paste what your Claude app wrote">${esc(K.text)}</textarea></div>` : ''}
      ${card('exp', 'My claude.ai data export', 'In the Claude app: Settings › Privacy › Export data. It arrives by email as a zip.')}
      ${K.exp ? `<div class="suknow"><label class="mbtn">${K.file ? esc(K.file.name) : 'Choose the zip'}<input type="file" id="suexp" accept=".zip,.json" hidden></label></div>` : ''}</div>
      ${K.error ? `<p class="suwarn">${esc(K.error)}</p>` : ''}
      <div class="subtns"><button class="mbtn" data-go="intro">Back</button><span class="grow"></span><button class="mbtn" data-next="dump">Skip</button><button class="mbtn p" id="suknowgo">Read it</button></div>`;
  }
  if (s === 'thin') return `<h2>Two quick ones</h2><p>That's a little thin, so HQ has less to go on. These help.</p>
    <label class="sulab">What kind of work do you do?<input class="sinput" data-a="thin1" value="${esc(a.thin1 || '')}"></label>
    <label class="sulab">What would you hand off first?<input class="sinput" data-a="thin2" value="${esc(a.thin2 || '')}"></label>${suBtns('dump', 'level')}`;
  if (s === 'level') return `<h2>How well do you know Claude?</h2>${suSeg('level', [['quick', 'Quick questions'], ['days', 'Most days'], ['real', 'Real work'], ['build', 'I build with it']])}
    <h3>How long have you used it?</h3>${suSeg('since', [['under a month', 'Under a month'], ['a few months', 'A few months'], ['about a year', 'About a year'], ['over a year', 'More than a year']])}${suBtns('dump', 'claude')}`;
  if (s === 'claude') return `<h2>You and Claude today</h2>
    <label class="sulab">What do you use Claude for now?<textarea class="stext" data-a="useFor" rows="3">${esc(a.useFor || '')}</textarea></label>
    <label class="sulab">What do you wish it just did on its own?<textarea class="stext" data-a="wish" rows="3">${esc(a.wish || '')}</textarea></label>${suBtns('level', 'asks')}`;
  if (s === 'asks') { const on = a.asks || ['money', 'sending', 'posting', 'deleting']; return `<h2>What should always ask you first?</h2><p>Everything else just gets done. Spending money always asks.</p>
    <div class="suasks">${[['money', 'Spending money', 1], ['sending', 'Sending messages as you'], ['posting', 'Posting in public'], ['deleting', 'Deleting things']].map(([k, l, lock]) => `<button class="${on.includes(k) ? 'on' : ''}${lock ? ' lock' : ''}" data-ask="${k}"><i></i>${l}</button>`).join('')}</div>
    <h3>How should it talk to you?</h3>${suSeg('style', [['plain', 'Short and plain'], ['why', 'With a short why'], ['teach', 'Teach me as you go']])}${suBtns('claude', 'name')}`; }
  if (s === 'name') return `<h2>Name your app</h2><p>It shows in the window title. You can change it later in Settings.</p>
    <div class="suprev"><span class="tile on">${ICONS.crown}</span><input class="sinput" data-a="appName" maxlength="24" value="${esc(a.appName || 'HQ')}"></div>${suBtns('asks', 'plan', 'Make my plan')}`;
  if (s === 'plan') {
    if (SU.busy || !SU.plan) return `<div class="suspin"></div><h2>Your CEO is making a plan</h2><p class="sunote">Reading what you said and laying out your sections and folders. Under a minute.</p>`;
    const pl = SU.plan; return `<h2>Your setup</h2><p>${pl.starter ? 'A starter layout (Claude was slow or signed out). Your CEO can rebuild it any time.' : 'Sections are the tiles on the left. Each folder gets a manager.'}</p>
    <div class="suplan">${pl.sections.map(x => `<div class="sps"><div class="spsh"><span class="tile on">${ICONS[x.icon] || ICONS.grid}</span><b>${esc(x.name)}</b></div>${x.folders.map(f => `<div class="spf"><b>${esc(f.name)}</b><span>${esc(f.about || '')}</span><em>manager</em></div>`).join('')}</div>`).join('')}</div>
    <div class="suchange"><input class="sinput" id="suchg" placeholder="Change something, like: split Work into my two businesses"><button class="mbtn" id="suchgb">Change</button></div>
    ${suBtns('name', '', '', `<button class="mbtn p" id="subuild">Build it</button>`)}`;
  }
  if (s === 'bring') {
    if (!SU.bring) { SU.bring = { loading: true }; post('/api/setup/chats/list', {}).then(r => { SU.bring = { items: r.items || [], folders: r.folders || [], on: new Set() }; if (SU.step === 'bring') suShow(); }).catch(() => { SU.bring = { items: [], folders: [], on: new Set() }; suShow(); }); }
    const B = SU.bring;
    if (B.loading) return `<div class="suspin"></div><h2>Looking for your Claude Code chats</h2><p class="sunote">Only reading, on this Mac. Sorting them into your new folders.</p>`;
    if (B.busy) return `<div class="suspin"></div><h2>Bringing them in</h2>`;
    if (!B.items.length) return `<h2>Your Claude Code chats</h2><p>No Claude Code chats found on this Mac, so there's nothing to bring in. Your CEO and managers start fresh.</p>${suBtns('', 'access')}`;
    const opts = B.folders.map(f => `<option value="${esc(f.project)}">${esc(f.section ? f.section + ' › ' + f.name : f.name)}</option>`).join('');
    return `<h2>Bring in your Claude Code chats</h2><p>Tick the ones you want to keep going in HQ. Each lands under that folder's manager and picks up where it left off. Keep using each one in one place, HQ or the Claude app, so it doesn't split.</p>
      <div class="subring-bar"><button class="mbtn" id="sub14">Tick the last 2 weeks</button><button class="mbtn" id="subnone">Clear</button><span class="grow"></span><b>${B.on.size} picked</b></div>
      <div class="subring">${B.items.map((it, i) => `<label class="sbr${B.on.has(i) ? ' on' : ''}"><input type="checkbox" data-bi="${i}"${B.on.has(i) ? ' checked' : ''}><div><b>${esc(it.title)}</b><span>${esc(it.from)} · ${ago(it.at)} ago</span></div><select data-bs="${i}">${opts.replace(`value="${esc(it.project)}"`, `value="${esc(it.project)}" selected`)}</select></label>`).join('')}</div>
      <div class="subtns"><span class="grow"></span><button class="mbtn" data-next="access">Skip</button><button class="mbtn p" id="subring"${B.on.size ? '' : ' disabled'}>Bring in ${B.on.size || ''} chat${B.on.size === 1 ? '' : 's'}</button></div>`;
  }
  if (s === 'building') return `<div class="suspin"></div><h2>Building your HQ</h2><p class="sunote">Making your folders, your CEO and a manager for each folder.</p>`;
  if (s === 'access') { const v = SU.acc || (SU.acc = { full: true, keepAwake: true, chrome: false }); return `<h2>Let it work without asking every time</h2><p>You can change these any time in Settings.</p>
    <div class="suacc">${[['full', 'Full access', 'Chats do their work without stopping to ask (your ask-first list still asks). Recommended.'], ['keepAwake', 'Keep the Mac awake', 'Only while a chat is working, so jobs finish.'], ['chrome', 'Use Chrome', 'Lets chats use the Claude in Chrome extension if you have it.']].map(([k, t, d]) => `<button class="${v[k] ? 'on' : ''}" data-acc="${k}"><i></i><div><b>${t}</b><span>${d}</span></div></button>`).join('')}
    <div class="sunote">The mic asks for permission the first time you talk.</div></div>
    <div class="subtns"><button class="mbtn" id="suaccskip">Skip</button><span class="grow"></span><button class="mbtn" id="suaccrec">Turn on recommended</button><button class="mbtn p" id="suacc">Save</button></div>`; }
  if (s === 'phone') return `<div class="suico">${ICONS.mail}</div><h2>HQ on your phone</h2><p>Your iPhone can use HQ too, privately, over Tailscale (free). It takes about 5 minutes, so it's best done later: Settings › Phone & voice walks you through it.</p>${suBtns('', 'tour', 'Later')}`;
  if (s === 'tour') { const T = [[ICONS.grid, 'Sections', 'The tiles on the far left. Hover one to see its name; the + adds a new one.'], [ICONS.compass, 'Managers and chats', 'Each folder has a manager. Start a chat in any folder, or just tell your CEO.'], [ICONS.q, 'Question cards', 'When a chat needs you, you get a card to tap. Waiting ones collect in Needs you on the right.'], [ICONS.mic, 'Talk', 'Click the mic, talk, click again. Your words show as you speak.'], [ICONS.doc, 'Pages and Decisions', 'Things to read or act on land in Pages; things only you can decide land in Decisions.']], t = T[SU.tour] || T[0];
    return `<div class="suico">${t[0]}</div><h2>${t[1]}</h2><p>${t[2]}</p><div class="sutourdots">${T.map((_, k) => `<i class="${k === SU.tour ? 'on' : ''}"></i>`).join('')}</div>
    <div class="subtns"><button class="mbtn" data-next="goal">Skip the tour</button><span class="grow"></span><button class="mbtn p" id="sutour">${SU.tour < T.length - 1 ? 'Next' : 'Done'}</button></div>`; }
  if (s === 'goal') return `<h2>What's your goal?</h2><p>The one thing you're working toward. Every chat keeps it in mind.</p>
    <input class="sinput" id="sugoal" placeholder="Like: launch the new shop by March" value="${esc(a.goal || '')}">
    <div class="suchips">${['Get 10 new clients this quarter', 'Ship my side project', 'Get two hours a day back'].map(g => `<button data-g="${esc(g)}">${esc(g)}</button>`).join('')}</div>
    <div class="subtns"><button class="mbtn" id="sugoalskip">Skip</button><span class="grow"></span><button class="mbtn p" id="sugoalsave">Save</button></div>`;
  if (s === 'done') return `<div class="suico ok">✓</div><h2>You're set</h2><p>Your CEO has read everything you said and has one first job to offer you.</p><div class="subtns"><span class="grow"></span><button class="mbtn p" id="sudone">Meet your CEO</button></div>`;
  return '';
}
function suWire(el) {
  const q = s => el.querySelector(s), a = SU.a;
  el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => suGo(b.dataset.go));
  el.querySelectorAll('[data-next]').forEach(b => b.onclick = async () => { await suSave(SU.a); if (b.dataset.next === 'plan') { SU.plan = null; SU.busy = true; suGo('plan'); const r = await post('/api/setup/plan', {}); SU.plan = r.plan; SU.busy = false; suShow(); } else suGo(b.dataset.next); });
  el.querySelectorAll('[data-a]').forEach(i => i.oninput = () => { a[i.dataset.a] = i.value; });
  el.querySelectorAll('.suseg').forEach(g => g.querySelectorAll('button').forEach(b => b.onclick = () => { a[g.dataset.key] = b.dataset.v; g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); }));
  if (q('#sugo')) q('#sugo').onclick = async () => { if (SU.waiting) return; SU.waiting = true; SU.failed = false; SU.url = ''; suShow(); const r = await post('/api/setup/signin', {}).catch(() => null); if (r?.signedIn) { SU.signedIn = true; SU.waiting = false; suGo('intro'); } else if (!r || r.failed || r.error) { SU.waiting = false; SU.failed = true; suShow(); } else { if (r.url) SU.url = r.url; suShow(); } };
  if (q('#suopen')) q('#suopen').onclick = () => post('/api/signin', { open: true });
  if (q('.suname')) q('.suname').oninput = e => { a.name = e.target.value; };
  if (q('#sudump')) {
    const ta = q('#sudump'), redraw = () => { const m = suMeter(ta.value); q('#sumeterw').innerHTML = m.html; const nb = el.querySelector('.subtns'); nb.outerHTML = suBtns('known', m.ok ? 'level' : '', 'Continue', m.ok ? '' : `<button class="mbtn" data-next="thin">Continue anyway</button>`); suWireBtns(el); };
    ta.oninput = () => { a.dump = ta.value; redraw(); };
    // the mic writes into the main message box; mirror it into this box while setup is open
    SU.lastIn = input.value;
    q('#sumic').onclick = () => { if (!dict) { input.value = ta.value; SU.lastIn = ta.value; } micDown(); };
    clearInterval(SU.mirror); SU.mirror = setInterval(() => { if (input.value !== SU.lastIn) { SU.lastIn = input.value; ta.value = input.value; a.dump = ta.value; redraw(); } q('#sumic')?.classList.toggle('rec', !!dict); }, 150);
  }
  el.querySelectorAll('[data-ask]').forEach(b => b.onclick = () => { if (b.classList.contains('lock')) return; const on = new Set(a.asks || ['money', 'sending', 'posting', 'deleting']); on.has(b.dataset.ask) ? on.delete(b.dataset.ask) : on.add(b.dataset.ask); a.asks = [...on]; b.classList.toggle('on'); });
  if (q('#suchgb')) q('#suchgb').onclick = async () => { const t = q('#suchg').value.trim(); if (!t) return; SU.busy = true; suShow(); const r = await post('/api/setup/plan', { change: t }); SU.plan = r.plan; SU.busy = false; suShow(); };
  if (q('#subuild')) q('#subuild').onclick = async () => {
    SU.step = 'building'; suShow(); const r = await post('/api/setup/build', {});
    if (r.sections) { S.sections = r.sections; S.projects = r.projects; S.home = r.home; sec = r.sections[0]?.id; store.set('hq.sec', sec); }
    suGo('bring');
  };
  if (SU.bring?.items) {
    const B = SU.bring, keep = () => { const y = q('.subring')?.scrollTop; suShow(); const l = $('#setup .subring'); if (l) l.scrollTop = y || 0; };
    el.querySelectorAll('[data-bi]').forEach(c => c.onchange = () => { const i = +c.dataset.bi; c.checked ? B.on.add(i) : B.on.delete(i); keep(); });
    el.querySelectorAll('[data-bs]').forEach(x => { x.onclick = e => e.stopPropagation(); x.onchange = () => { B.items[+x.dataset.bs].project = x.value; }; });
    if (q('#sub14')) q('#sub14').onclick = () => { const t = Date.now() - 14 * 864e5; B.items.forEach((it, i) => { if (it.at >= t) B.on.add(i); }); keep(); };
    if (q('#subnone')) q('#subnone').onclick = () => { B.on.clear(); keep(); };
    if (q('#subring')) q('#subring').onclick = async () => {
      const items = [...B.on].map(i => ({ sessionId: B.items[i].sessionId, project: B.items[i].project }));
      B.busy = true; suShow(); await post('/api/setup/chats/bring', { items }); B.busy = false; suGo('access');
    };
  }
  el.querySelectorAll('[data-known]').forEach(b => b.onclick = () => { const K = SU.known; K[b.dataset.known] = !K[b.dataset.known]; K.touched = true; K.error = ''; suShow(); });
  if (q('#supaste')) q('#supaste').oninput = e => { SU.known.text = e.target.value; };
  if (q('#sucopy')) q('#sucopy').onclick = async () => { await hqCopy(SU.scan?.copyPrompt || ''); SU.copied = true; suShow(); };
  if (q('#suexp')) q('#suexp').onchange = e => { SU.known.file = e.target.files[0] || null; suShow(); };
  if (q('#suknowgo')) q('#suknowgo').onclick = async () => {
    const K = SU.known, paste = K.paste ? K.text.trim() : '';
    if (!K.code && !paste && !(K.exp && K.file)) { K.error = 'Pick at least one, or Skip.'; return suShow(); }
    K.busy = true; K.error = ''; suShow();
    let exportFile = '';
    if (K.exp && K.file) { const u = await fetch('/api/upload?name=' + encodeURIComponent(K.file.name), { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/octet-stream' }, body: K.file }).then(x => x.json()).catch(() => ({})); if (!u.path) { K.busy = false; K.error = u.error || 'Could not load that file.'; return suShow(); } exportFile = u.path; }
    const r = await post('/api/setup/known', { code: K.code, paste, exportFile }).catch(() => ({ error: 'HQ did not answer.' }));
    K.busy = false; if (r.profile) K.profile = r.profile; else K.error = r.error || 'Something went wrong.'; suShow();
  };
  if (q('#suknowagain')) q('#suknowagain').onclick = () => { SU.known.profile = null; suShow(); };
  if (q('#suknowuse')) q('#suknowuse').onclick = async () => {
    const t = q('#suprof').value.trim(); if (t) { a.known = t; a.dump = a.dump && !a.dump.includes(t.slice(0, 80)) ? t + '\n\n' + a.dump : (a.dump || t); }
    await suSave(a); suGo('dump');
  };
  el.querySelectorAll('[data-acc]').forEach(b => b.onclick = () => { SU.acc[b.dataset.acc] = !SU.acc[b.dataset.acc]; b.classList.toggle('on'); });
  const accSave = async v => { await post('/api/setup/access', { ...v, next: 'phone' }); suGo('phone'); };
  if (q('#suacc')) q('#suacc').onclick = () => accSave(SU.acc);
  if (q('#suaccrec')) q('#suaccrec').onclick = () => { SU.acc = { full: true, keepAwake: true, chrome: true }; accSave(SU.acc); };
  if (q('#suaccskip')) q('#suaccskip').onclick = () => accSave({ full: false, keepAwake: true, chrome: false });
  if (q('#sutour')) q('#sutour').onclick = () => { if (SU.tour < 4) { SU.tour++; suShow(); } else suGo('goal'); };
  el.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { q('#sugoal').value = b.dataset.g; });
  const fin = async goal => { a.goal = goal; SU.step = 'done'; suShow(); SU.fin = post('/api/setup/finish', { goal }); };
  if (q('#sugoalsave')) q('#sugoalsave').onclick = () => fin(q('#sugoal').value.trim());
  if (q('#sugoalskip')) q('#sugoalskip').onclick = () => fin('');
  if (q('#sudone')) q('#sudone').onclick = async () => { const r = await (SU.fin || post('/api/setup/finish', {})); if (SU.st) SU.st.doneAt = Date.now(); suHide(); if (r?.ceoId) openChat(r.ceoId); else render(); };
}
function suWireBtns(el) { el.querySelectorAll('[data-next]').forEach(b => b.onclick = async () => { await suSave(SU.a); suGo(b.dataset.next); }); el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => suGo(b.dataset.go)); }

// ---------- composer: attach files, folder, model, usage ring ----------
let attached = [], USE = null;
// files you added but have not sent stay with their chat, like the typed words, also over a reload
const FILES = {};
// unsent files have their own name: they used to share 'hq.files' with the Files panel switch, which popped the panel open on every chat
try { for (const [k, v] of Object.entries(jget('hq.unsent', null) || jget('hq.files', {}))) FILES[k] = v.map(f => ({ ...f, url: /^image\//.test(f.type) && !/^(local|voice):/.test(f.path) ? mediaUrl(f.path) : '' })); } catch {}
// files that went out with a message: never come back into a box (the owner 12-18: a sent screenshot stayed and rode along with the next message).
// macOS saves the screenshot to the Desktop a few seconds after you drag its thumbnail in, and HQ used to add that copy to the box after you'd sent.
const SENTF = (() => { const o = jget('hq.sentf', {}), now = Date.now(); for (const k in o) if (now - o[k] > 864e5) delete o[k]; return o; })();
const wasSent = f => !!(f.path && SENTF[f.path]); // by path only: pasted pictures are often all called image.png
const markSent = list => { const now = Date.now(); for (const f of list) { if (f.path) SENTF[f.path] = now; if (f.name) SENTF['n:' + f.name] = now; }
  store.set('hq.sentf', JSON.stringify(SENTF)); for (const k in FILES) FILES[k] = FILES[k].filter(f => !wasSent(f)); saveFiles(); };
for (const k in FILES) FILES[k] = FILES[k].filter(f => !wasSent(f));
const saveFiles = () => store.set('hq.unsent', JSON.stringify(Object.fromEntries(Object.entries(FILES).map(([k, v]) => [k, v.filter(f => f.path).map(({ name, type, size, path }) => ({ name, type, size, path }))]).filter(([, v]) => v.length))));
const fpic = f => /^image\//.test(f.type) && f.url;
function renderFiles() {
  if (draftFor !== null) { FILES[draftFor] = attached; saveFiles(); }
  const box = $('#files'); box.hidden = !attached.length;
  box.innerHTML = attached.map((f, i) => `<span class="fchip${f.up ? ' up' : ''}">${fpic(f) ? `<button class="fopen" data-seef="${i}" title="See it big"><img src="${esc(f.url)}" alt=""><b>${esc(f.name)}</b></button>` : `<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/></svg><b>${esc(f.name)}</b>`}${f.size ? `<em class="fsz">${fsize(f.size)}</em>` : ''}<button data-rmf="${i}" title="Remove">×</button></span>`).join('');
  box.querySelectorAll('[data-seef]').forEach(b => b.onclick = () => { const f = attached[+b.dataset.seef]; if (f) PicView.open(f.url, f.name); });
  box.querySelectorAll('[data-rmf]').forEach(b => b.onclick = () => { const [f] = attached.splice(+b.dataset.rmf, 1); if (/^local:/.test(f?.path)) dropFile(f.path.slice(6)); if (/^voice:/.test(f?.path)) dropTake(f.path.slice(6)); renderFiles(); });
}
async function addFiles(list) {
  for (const file of list) {
    const f = { name: file.name, type: file.type, size: file.size, up: true, url: /^image\//.test(file.type) ? URL.createObjectURL(file) : '' };
    const own = draftFor ?? '', drop = () => { if ((draftFor ?? '') === own) attached = attached.filter(x => x !== f); else FILES[own] = (FILES[own] || []).filter(x => x !== f); };
    attached.push(f); renderFiles();
    try {
      const r = await fetch('/api/upload?name=' + encodeURIComponent(file.name), { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/octet-stream' }, body: file }).then(x => x.json());
      if (r.path) { f.path = r.path; f.up = false; } else { drop(); toast(r.error || 'That file did not upload'); }
    } catch { // no Mac: the file waits on this phone and goes with your message
      const id = newMid().slice(0, 13); try { if (!OFF) throw 0; await putFile({ id, name: file.name || 'photo.jpg', type: file.type, blob: file }); f.path = 'local:' + id; f.up = false; } catch { drop(); toast('That file did not upload'); } }
    renderFiles();
  }
}
$('#plus').onclick = () => $('#filepick').click();
$('#filepick').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
// drop a file anywhere on the chat: the chat glows and says where it goes
const dropPill = document.createElement('div'); dropPill.id = 'droppill'; dropPill.hidden = true; document.body.append(dropPill);
let dropT = 0;
const dropOff = () => { $('#main').classList.remove('dropping'); dropPill.hidden = true; };
$('#main').addEventListener('dragover', e => {
  if (view !== 'chats' || !e.dataTransfer?.types?.includes('Files')) return; e.preventDefault(); clearTimeout(dropT); dropT = setTimeout(dropOff, 250);
  if (dropPill.hidden) { const r = $('#main').getBoundingClientRect(); dropPill.innerHTML = `<b>Drop it in</b><span>Let go to add it to ${esc(S.current ? clean(S.current.title) : 'a new chat')}</span>`; dropPill.style.left = r.left + r.width / 2 + 'px'; dropPill.style.top = r.top + 18 + 'px'; dropPill.hidden = false; $('#main').classList.add('dropping'); }
});
$('#main').addEventListener('drop', e => { dropOff(); if (view === 'chats' && e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); input.focus(); } });
// a screenshot you just took on this Mac goes into the open chat's box (you can take it out with its x)
const shotPill = document.createElement('div'); shotPill.id = 'shotpill'; shotPill.hidden = true; document.body.append(shotPill);
function gotShot(d) {
  if (isPhone() || document.visibilityState !== 'visible' || view !== 'chats' || !d?.path || attached.some(f => f.path === d.path || f.name === base(d.path)) || SENTF[d.path] || SENTF['n:' + base(d.path)]) return;
  attached.push({ name: base(d.path), type: 'image/png', path: d.path, url: mediaUrl(d.path) }); renderFiles();
  const r = $('#main').getBoundingClientRect(); shotPill.innerHTML = `<img src="${esc(mediaUrl(d.path))}" alt=""><span><b>Added</b> · 1 photo</span><i>✓</i>`;
  shotPill.style.left = r.left + r.width / 2 + 'px'; shotPill.style.top = r.top + 18 + 'px'; shotPill.hidden = false; shotPill.classList.remove('bye');
  clearTimeout(gotShot.t); gotShot.t = setTimeout(() => { shotPill.classList.add('bye'); setTimeout(() => { shotPill.hidden = true; }, 300); }, 2600);
}
input.addEventListener('paste', e => { const fs2 = [...(e.clipboardData?.files || [])]; if (fs2.length) { e.preventDefault(); addFiles(fs2); } });
function renderCbar() {
  const c = S.current, pid = c ? c.project : $('#project').value, p = S.projects.find(x => x.id === pid);
  const dir = p?.dir || ''; $('#cfolder b').textContent = dir.split('/').filter(Boolean).pop() || p?.name || '';
  $('#cfolder').dataset.tip = dir ? dir.replace(/^\/Users\/[^/]+/, '~') : 'Folder';
  if (!$('#cmodel').options.length) $('#cmodel').innerHTML = $('#model').innerHTML;
  $('#cmodel').value = $('#model').value; $('#ceffort').value = c?.effort || '';
  $('#ceffort').disabled = !c;
  $('#cbar').hidden = view !== 'chats';
  const u = USE || ST?.usage, w = pct(u?.week), h = pct(u?.fiveHour);
  $('#cring').style.setProperty('--p', w); $('#cring').classList.toggle('hot', w >= 80);
  $('#cring').dataset.tip = u ? `This week ${w}% · 5-hour ${h}%` : 'Usage shows after your next message';
  $('#cpct').textContent = u ? w + '%' : '';
  phoneBox();
}
// Phone message box like LOYA (the owner 12-11): one rounded box, words on top, and + / model / effort / usage / mic inside it.
// On a wide screen the model, effort and usage go back under the box.
// the phone box stays one line (+, words, usage %, mic) until you tap in or there is something in it
function boxCompact() { const bx = $('#composer .box'); if (bx) { const was = bx.classList.contains('compact'); bx.classList.toggle('compact', isPhone() && document.activeElement !== input && !input.value && !attached.length); if (was !== bx.classList.contains('compact')) grow(); } }
input.addEventListener('focus', () => boxCompact()); input.addEventListener('blur', () => setTimeout(boxCompact, 150)); input.addEventListener('input', () => boxCompact());
function phoneBox() {
  boxCompact();
  const row = $('#composer .box .row'), bar = $('#cbar'), ph = isPhone(), parts = [$('#cmodel'), $('#ceffort'), $('#cring'), $('#cpct')];
  if (ph && $('#cmodel').parentNode !== row) { const at = $('#plus').nextSibling; parts.forEach(p => row.insertBefore(p, at)); }
  if (!ph && $('#cmodel').parentNode !== bar) parts.forEach(p => bar.appendChild(p));
}
$('#cmodel').onchange = e => { $('#model').value = e.target.value; $('#model').dispatchEvent(new Event('change')); };
$('#ceffort').onchange = e => { $('#effort').value = e.target.value; $('#effort').dispatchEvent(new Event('change')); };
$('#cring').onclick = () => go('#/settings/usage');

// ---------- in-app menus for the model and effort pickers (instead of the Mac's own pop-up) ----------
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
function pickMenu(sel, title) {
  closePick();
  const r = sel.getBoundingClientRect(), m = document.createElement('div');
  m.id = 'pick';
  m.innerHTML = `<div class="pkh">${esc(title)}</div>` + [...sel.options].map(o =>
    `<button class="pki${o.value === sel.value ? ' on' : ''}" data-v="${esc(o.value)}"><span>${esc(o.textContent)}</span>${o.value === sel.value ? CHECK : ''}</button>`).join('');
  document.body.appendChild(m);
  const w = Math.max(220, m.offsetWidth), left = Math.min(Math.max(8, r.right - w), innerWidth - w - 8);
  m.style.left = left + 'px'; m.style.width = w + 'px';
  m.style.bottom = (innerHeight - r.top + 8) + 'px';
  requestAnimationFrame(() => m.classList.add('show'));
  m.onclick = e => { const b = e.target.closest('.pki'); if (!b) return; sel.value = b.dataset.v; sel.dispatchEvent(new Event('change')); closePick(); };
  m.querySelector('.pki.on')?.focus();
  m.onkeydown = e => {
    const items = [...m.querySelectorAll('.pki')], i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
    if (e.key === 'Escape') { closePick(); sel.focus(); }
  };
}
function closePick() { $('#pick')?.remove(); }
document.addEventListener('mousedown', e => { if ($('#pick') && !e.target.closest('#pick')) closePick(); }, true);
window.addEventListener('resize', closePick);
for (const [id, title] of [['#cmodel', 'Model'], ['#ceffort', 'Effort']]) {
  const s = $(id);
  s.addEventListener('mousedown', e => { if (s.disabled) return; e.preventDefault(); $('#pick') ? closePick() : pickMenu(s, title); });
  s.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') && !s.disabled) { e.preventDefault(); pickMenu(s, title); } });
}
$('#project').addEventListener('change', () => renderCbar());
// phone: the folder a new chat goes in sits above the typing bar, not inside it (the owner 12-16: it squeezed the words out)
{ const sel = $('#project'), back = sel.nextElementSibling, row = sel.parentElement, lab = document.createElement('label'), mq = matchMedia('(max-width: 860px)');
  lab.id = 'pfold'; lab.innerHTML = '<span>Folder</span>'; $('#composer .box').before(lab);
  const place = () => mq.matches ? lab.appendChild(sel) : row.insertBefore(sel, back); place(); mq.addEventListener('change', place); }

// ---------- voice in: every bit of sound goes to the Mac as you talk, is kept there, and turns into words sentence by sentence (server/voice.mjs) ----------
let dict = null, recClock = 0, voiceWait = null;
// LOYA-style: a short row of thin bars on the right; quiet moments are dots. Newest on the right.
const NBARS = 22; let levels = [];
function bar(v) {
  const bars = $('#bars'); if (!bars) return;
  if (bars.children.length !== NBARS) bars.innerHTML = '<i></i>'.repeat(NBARS);
  levels.push(Math.max(0, Math.min(1, (v - 2) / 18))); if (levels.length > NBARS) levels.shift();
  const pad = NBARS - levels.length;
  [...bars.children].forEach((el, i) => { const l = i < pad ? 0 : levels[i - pad]; el.style.height = l < 0.08 ? '2px' : (4 + l * 16).toFixed(1) + 'px'; el.classList.toggle('q', l < 0.08); });
}
function recUI(on) {
  $('#rec').hidden = !on; $('#mic').classList.toggle('rec', on);
  $('#composer .box').classList.toggle('recording', on); input.classList.toggle('hearing', on);
  clearInterval(recClock); recClock = 0;
  if (on) { levels = []; bar(0); levels = []; }
}
// the x: stop and leave the box as it was (the recording itself is still kept 14 days in Settings > Phone & voice)
$('#reccancel').onclick = e => { e.preventDefault(); const t = dict; if (!t) return; t.cancel = true; boxSet(t.chat ?? draftFor ?? '', t.start ?? (t.prefix ? t.prefix.trimEnd() : '')); sendState?.(); if (t.native) { t.asked = true; window.webkit.messageHandlers.hq.postMessage({ cmd: 'dictStop' }); } else stopTake(); };
const dictWords = () => [...new Set([S.home?.owner, ...(S.home?.words || []), 'HQ', 'Claude', 'Loya', ...S.projects.map(p => p.name), ...S.sections.map(x => x.name), ...S.chats.filter(c => c.seat).map(c => clean(c.title))])].slice(0, 100);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const vpost = (p, body) => fetch('/api/voice/' + p, { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/octet-stream' }, body, signal: AbortSignal.timeout(120000) }).then(r => r.json());
// words you said while the Mac couldn't be reached stay on this device until the Mac has them (like LOYA)
const takeDB = () => new Promise((ok, no) => { const r = indexedDB.open('hq-takes', 1); r.onupgradeneeded = () => r.result.createObjectStore('takes', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const takeTx = async (mode, fn) => { const db = await takeDB(); try { return await new Promise((ok, no) => { const tx = db.transaction('takes', mode), q = fn(tx.objectStore('takes')); tx.oncomplete = () => ok(q?.result); tx.onerror = tx.onabort = () => no(tx.error); }); } finally { db.close(); } };
const keepTake = t => takeTx('readwrite', s => s.put({ id: t.id, chat: t.chat, prefix: t.prefix, shown: t.shown, said: t.said, last: t.last, blob: t.blob, words: dictWords(), at: Date.now() })).then(() => true, () => false);
const dropTake = id => takeTx('readwrite', s => s.delete(id)).catch(() => {});
let takesBusy = false;
// the whole recording goes to the Mac and comes back as words; throws while the Mac is out of reach
async function hearTake(x) {
  const t = { ...x, have: 0 }; await post('/api/voice/begin', { id: t.id, words: t.words });
  for (let k = 0; k < 4000 && t.have < t.blob.size; k++) if (!await feed(t) || t.misses >= 99) break;
  if (t.have < t.blob.size) return t.misses >= 99 ? { kept: true, error: 'broken' } : { error: 'later' };
  return vpost(`finish?id=${t.id}&len=${t.blob.size}`, '');
}
// a recording made with no Mac sits by the box like a file: it turns into words when the Mac is back, or goes with the message if you send first
function chip(t) { const own = t.chat ?? '', s = Math.round(t.blob.size / 32000), f = { name: `Recording ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, type: 'audio/hq', path: 'voice:' + t.id, url: '' }; if ((draftFor ?? '') === own) attached.push(f); else (FILES[own] ||= []).push(f); renderFiles(); }
function unchip(id) { const no = f => f.path !== 'voice:' + id; attached = attached.filter(no); for (const k in FILES) FILES[k] = FILES[k].filter(no); renderFiles(); }
async function retryTakes() {
  if (takesBusy) return; takesBusy = true;
  try {
    for (const x of (await takeTx('readonly', s => s.getAll())) || []) {
      if (dict?.id === x.id || endingTake === x.id) continue;
      if (Date.now() - x.at > 7 * 864e5) { await dropTake(x.id); continue; }
      if (OUTBOX.some(q => q._v?.includes(x.id))) continue; // goes with its message
      const t = { ...x }, r = await hearTake(x); if (r.error && !r.kept) continue;
      await dropTake(t.id); unchip(t.id); // the Mac has all the sound now
      if (r.error) { toast('Your recording reached the Mac. Get it in Settings > Phone & voice.', 6000); continue; }
      if (!r.text) continue;
      const ch = t.chat ?? draftFor ?? '';
      if (!boxGet(ch).includes(r.text)) showWords(t, r.text);
      toast('Your recording reached the Mac. The words are in the box.', 5000);
    }
  } catch {} finally { takesBusy = false; }
}
let endingTake = '';
setInterval(retryTakes, 8000); setTimeout(retryTakes, 4000);
function newTake(kind) {
  const id = 't' + Date.now().toString(36) + [...crypto.getRandomValues(new Uint8Array(6))].map(x => x.toString(16).padStart(2, '0')).join('');
  const t = { kind, id, chat: draftFor ?? '', prefix: input.value.trim() ? input.value.trimEnd() + ' ' : '', start: input.value.trimEnd(), shown: input.value, said: '', last: '', blob: new Blob([]), have: 0, heard: Date.now() };
  takeNote(t);
  post('/api/voice/begin', { id, words: dictWords() }).catch(() => {});
  t.timer = setInterval(() => { feed(t); if (t.misses && Date.now() - (t.savedAt || 0) > 4000) { t.savedAt = Date.now(); keepTake(t); } if (dict === t && Date.now() - t.heard > 3000) t.kick?.(); }, 350);
  return t;
}
// where this recording stands, kept on this device so a reload can carry on from it
const takeNote = t => store.set('hq.take', JSON.stringify({ id: t.id, chat: t.chat, prefix: t.prefix, shown: t.shown, said: t.said, last: t.last }));
// words into the box, always. If the box was changed while you talk (by you, a bumped key or another recording finishing), that change stays and the next words go in after it (web/words.js)
function showWords(t, text) {
  if (!text || t.cancel) return; const ch = t.chat ?? draftFor ?? '', cur = boxGet(ch), v = mergeSpoken(t, text, cur);
  if (v == null) return; if (v !== cur) boxSet(ch, v); // into the chat you were talking to, even if you've opened another one since
  if (dict === t) takeNote(t);
}
function gotSound(t, c) {
  t.blob = new Blob([t.blob, c]); t.heard = Date.now();
  const v = new Int16Array(c.buffer, c.byteOffset, c.byteLength >> 1), step = 1600;
  if (dict === t) for (let i = 0; i < v.length; i += step) { let p = 0; for (let k = i; k < Math.min(i + step, v.length); k++) p = Math.max(p, Math.abs(v[k])); bar(p / 560); }
  if (Date.now() - (t.fedAt || 0) > 350) feed(t); // the sound itself keeps the words coming, so a window behind others (its timers run slow) doesn't fall behind
}
// the Mac says how much it has; everything past that is sent again until it lands
async function feed(t) {
  if (t.sending || t.have >= t.blob.size) return true; t.sending = true; t.fedAt = Date.now();
  try { const r = await vpost(`chunk?id=${t.id}&at=${t.have}`, t.blob.slice(t.have, t.have + 2e6)); if (typeof r.have === 'number') { t.have = r.have; t.misses = 0; } if (r.error) t.misses = 99; if (dict === t) showWords(t, r.text); return true; }
  catch { t.misses = (t.misses || 0) + 1; return false; } finally { t.sending = false; }
}
async function endTake(t) {
  endingTake = t.id;
  for (let i = 0; i < 400 && !net.down && (t.have < t.blob.size || t.sending); i++) { const ok = await feed(t); if (t.misses >= 99 || t.misses >= 6) break; if (!ok || t.sending) await sleep(ok ? 30 : Math.min(3000, 300 * t.misses)); }
  clearInterval(t.timer);
  let r = null;
  for (let i = 0; i < 5 && !net.down; i++) { try { r = await vpost(`finish?id=${t.id}&len=${t.blob.size}`, ''); if (typeof r.have === 'number') { t.have = r.have; for (let k = 0; k < 20 && t.have < t.blob.size; k++) await feed(t); continue; } if (!r.error) break; } catch { r = null; } await sleep(500 * (i + 1)); }
  if (r?.text) showWords(t, r.text);
  endingTake = '';
  if (t.cancel) dropTake(t.id);
  if (r && !r.error) { store.set('hq.take', ''); dropTake(t.id); }
  // the Mac never answered, or doesn't have all the sound yet: it stays here and goes later
  else if (!t.cancel && t.blob.size && (!r || t.have < t.blob.size) && await keepTake(t)) { store.set('hq.take', ''); if (OFF) chip(t); toast(OFF ? 'Recording kept. Send it now and it turns into words when your Mac is back.' : "Can't reach your Mac. Your recording is kept here and goes when it's back.", 6000); }
  else toast('Your recording is safe on the Mac. Get it back in Settings > Phone & voice.', 7000);
}
async function stopTake(why) {
  const t = dict; if (!t) return; dict = null; recUI(false); if (why) toast(why, 5000); input.focus();
  let done; const me = voiceWait = new Promise(r => done = r);
  try { await t.halt?.(); await endTake(t); } finally { done(); if (voiceWait === me) voiceWait = null; }
}
// HQ closed or reloaded while you were talking: finish that recording and put the words back
setTimeout(async () => {
  const x = jget('hq.take', null); if (!x?.id || dict) return;
  try { const r = await vpost(`finish?id=${x.id}&len=0`, ''); if (r.error && !r.kept) { store.set('hq.take', ''); return; } if (r.text && !dict) { store.set('hq.take', ''); const ch = x.chat ?? draftFor ?? '', cur = boxGet(ch); if (!cur.includes(r.text)) { const v = mergeSpoken({ prefix: '', said: '', last: '', shown: '', ...x }, r.text, cur); if (v != null) boxSet(ch, v); toast('Got your last recording back', 4000); } } else if (!r.error) store.set('hq.take', ''); } catch {}
}, 2500);
function micDown() {
  window.speechSynthesis?.cancel();
  if (dict) { if (dict.native) { dict.asked = true; window.webkit.messageHandlers.hq.postMessage({ cmd: 'dictStop' }); } else stopTake(); return; }
  if (phoneMic || macMic) startPhone(); else startMic();
}
async function startMic() {
  const t = dict = newTake('mic'); recUI(true);
  let stream, ctx;
  const inTime = (p, ms) => Promise.race([p, sleep(ms).then(() => { throw new Error('slow'); })]);
  try {
    ctx = new AudioContext(); ctx.resume().catch(() => {}); // made inside the tap, so it is allowed to run
    const ask = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    ask.then(x => { if (!stream) { stream = x; if (dict !== t) x.getTracks().forEach(k => k.stop()); } }, () => {});
    stream = native ? await inTime(ask, 6000) : await ask;
    await inTime(ctx.audioWorklet.addModule('/mic.js'), 4000); ctx.resume().catch(() => {});
    const node = new AudioWorkletNode(ctx, 'hq-mic'), mute = ctx.createGain(); mute.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(node); node.connect(mute).connect(ctx.destination);
    let ended; const last = new Promise(r => ended = r);
    node.port.onmessage = e => { if (e.data === 'end') ended(); else gotSound(t, e.data); };
    t.halt = async () => { node.port.postMessage('end'); await Promise.race([last, sleep(400)]); stream.getTracks().forEach(x => x.stop()); ctx.close().catch(() => {}); };
    t.kick = () => { ctx.resume().catch(() => {}); if (dict === t && Date.now() - t.heard > 8000) stopTake('The microphone went quiet, so HQ stopped. Everything up to here is kept.'); };
    stream.getTracks()[0].onended = () => { if (dict === t) stopTake('The microphone was cut off. Everything up to here is kept.'); };
    t.heard = Date.now();
    if (dict !== t) t.halt();
  } catch (e) {
    stream?.getTracks().forEach(x => x.stop()); ctx?.close?.().catch(() => {}); clearInterval(t.timer); store.set('hq.take', '');
    if (dict !== t) return;
    if (native) return startNative(t.prefix);
    dict = null; recUI(false); say(micHelp(e));
  }
}
// The iPhone app records with the iPhone's own mic: iOS gives web pages the mic only over https, and HQ reaches the phone over http.
// The app answers by calling window.hqMic with 16 kHz sound as it comes in.
// The Mac app does the same: its web view's own mic sent only silence.
const hqApp = !!window.webkit?.messageHandlers?.hqp, phoneMic = hqApp && !!window.hqPhoneMic, macMic = native && !!window.hqMacMic;
const tellPhone = cmd => (hqApp ? window.webkit.messageHandlers.hqp : window.webkit.messageHandlers.hq).postMessage({ cmd });
let phoneTake = null, phoneEnd = null;
function startPhone() {
  const t = dict = phoneTake = newTake('phone'); let tries = 0;
  // no sound at all for 3 seconds (headphones connected, another app took the mic): open the mic again and carry on in the same recording
  t.kick = () => {
    if (!t.live || t.waking) return; if (t.blob.size !== t.kickAt) tries = 0; t.kickAt = t.blob.size;
    if (++tries > 3) return stopTake('The microphone stopped, so HQ did too. Everything up to here is in the box.');
    t.waking = true; tellPhone('micStop');
    setTimeout(() => { if (dict === t) { t.heard = Date.now(); tellPhone('micStart'); } setTimeout(() => { t.waking = false; }, 1000); }, 300);
  };
  tellPhone('micStart');
}
window.hqMic = {
  started() { const t = phoneTake; if (!t || dict !== t) return; t.heard = Date.now(); if (!t.live) recUI(true); t.live = true; t.halt = () => new Promise(res => { phoneEnd = res; tellPhone('micStop'); setTimeout(res, 2000); }); },
  chunk(b64) { if (phoneTake) gotSound(phoneTake, Uint8Array.from(atob(b64), x => x.charCodeAt(0))); },
  // the app has sent everything: either we asked it to stop, or a call or leaving HQ ended it
  ended() { if (phoneEnd) { phoneEnd(); phoneEnd = null; } else if (dict && dict === phoneTake && !dict.waking) { dict.halt = null; stopTake(); } },
  failed(msg) { const t = phoneTake; phoneTake = null; if (t && t.blob.size) { t.halt = null; if (dict === t) stopTake(); } else if (dict === t) { dict = null; recUI(false); if (t) clearInterval(t.timer); store.set('hq.take', ''); } if (msg) say(msg); },
};
function micHelp(e) {
  if (hqApp) return "Talking needs the newest HQ app on this phone. Until it is on, tap the mic on the iPhone's own keyboard.";
  if (/iPhone|iPad/.test(navigator.userAgent)) return window.isSecureContext ? 'The microphone is off here. Turn it on in the iPhone Settings for this browser.' : "The mic works in the HQ iPhone app, not in the browser. Here, tap the mic on the iPhone's own keyboard.";
  if (e?.name === 'NotFoundError') return 'No microphone found. Plug one in and tap the mic again.';
  if (!window.isSecureContext) return 'The mic does not work on this address. Open HQ on your Mac to talk.';
  return 'HQ needs microphone access. Allow it in System Settings > Privacy & Security > Microphone.';
}
// the Mac app's older way, used only if the window can't open the mic itself. It never throws away words
function startNative(prefix) { dict = { native: true, prefix, chat: draftFor ?? '' }; recUI(true); window.webkit.messageHandlers.hq.postMessage({ cmd: 'dictStart', words: dictWords() }); }
window.hqDict = {
  started() {}, recfile(f) { if (dict?.native) dict.file = f; }, recorded(f) { if (dict?.native) dict.file = f; },
  partial(t) {
    if (!dict?.native || dict.cancel) return; const last = dict.last || '';
    if (last && t.length < last.length * 0.5 && !t.startsWith(last.slice(0, 12))) dict.base = (dict.base || '') + last + ' ';
    dict.last = t; boxSet(dict.chat ?? draftFor ?? '', dict.prefix + (dict.base || '') + t);
  },
  level(v) { if (dict?.native) bar(v * 60); },
  async final(t) {
    const d = dict; if (!d?.native) return; dict = null; recUI(false);
    const ch = d.chat ?? draftFor ?? '';
    if (d.cancel) { boxSet(ch, d.prefix ? d.prefix.trimEnd() : ''); return; }
    const before = d.prefix + (d.base || '') + (t || d.last || ''); boxSet(ch, before);
    if (d.file) try { const r = await post('/api/transcribe-file', { file: d.file, words: dictWords() }); if (r.text && boxGet(ch) === before) boxSet(ch, d.prefix + r.text); } catch {}
    if (!d.asked) toast('The microphone stopped. Everything up to here is kept.', 5000);
  },
  error(msg) { const d = dict; if (!d?.native) return; if (d.file || d.last) return this.final(''); dict = null; recUI(false); if (msg) say(msg); },
};
$('#mic').onclick = micDown;
async function recordings(box) {
  const l = await fetch('/api/voice').then(r => r.json()).catch(() => []); if (!box.isConnected) return;
  box.innerHTML = l.length ? l.slice(0, 12).map(x => `<div class="vrec"><div><b>${new Date(x.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: H12() })} · ${x.secs < 60 ? x.secs + ' sec' : Math.round(x.secs / 60) + ' min'}</b><p>${esc(x.text ? short(x.text, 220) : 'Not written down yet')}</p></div><button class="sbtn" data-vc="${x.id}">Copy</button><button class="sbtn" data-vr="${x.id}">Write it again</button></div>`).join('') : '<p class="sub2">Nothing yet. Each time you talk, the recording and its words are kept here for 14 days.</p>';
  box.querySelectorAll('[data-vc]').forEach(b => b.onclick = async () => { toast((await hqCopy(l.find(x => x.id === b.dataset.vc)?.text || '')) ? 'Copied' : 'Could not copy'); });
  box.querySelectorAll('[data-vr]').forEach(b => b.onclick = async () => { b.disabled = true; b.textContent = 'Writing…'; const r = await post('/api/voice/redo', { id: b.dataset.vr }); toast(r.error || 'Done', 2500); recordings(box); });
}

// ---------- voice out ----------
let speakOn = false;
const setSpeak = (on, quiet) => { speakOn = on; if (!quiet && PR.voiceReplies !== on) post('/api/settings', { voiceReplies: on }).then(r => { if (r.settings) PR = r.settings; }); $('#speak').classList.toggle('on', on); $('#speak').title = on ? 'Voice replies on' : 'Voice replies off'; if (!on) window.speechSynthesis?.cancel(); };
function speak(text) {
  if (!speakOn || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(String(text).replace(/```[\s\S]*?```/g, ' code block ').replace(/[#*_`>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'));
  const v = speechSynthesis.getVoices();
  u.voice = v.find(x => /Ava|Zoe|Evan|Samantha/.test(x.name) && /Premium|Enhanced/.test(x.name)) || v.find(x => /Samantha|Ava/.test(x.name)) || null;
  u.rate = 1.05; u.onstart = () => hush(true); u.onend = u.onerror = () => setTimeout(() => hush(speechSynthesis.speaking), 150); speechSynthesis.speak(u);
}
function hush(on) {
  let b = $('#hush'); if (!b) { b = document.createElement('button'); b.id = 'hush'; b.textContent = '■ Stop reading'; b.onclick = () => { speechSynthesis.cancel(); b.hidden = true; }; document.body.appendChild(b); }
  b.hidden = !on;
}
$('#speak').onclick = () => setSpeak(!speakOn);
setSpeak(speakOn, true);

// ---------- wiring ----------
const newChat = () => { if (PR.newChatSection && PR.newChatSection !== 'current' && S.sections.some(x => x.id === PR.newChatSection)) { sec = PR.newChatSection; store.set('hq.sec', sec); } go(''); $('#app').classList.remove('menu'); };
$('#new2').onclick = newChat;
$('#send').onclick = () => { const b = $('#composer .box'); if (b.classList.contains('working') && b.classList.contains('empty') && S.current) post('/api/stop', { chatId: S.current.id }); else sendNow(); };
$('#stop').onclick = () => S.current && post('/api/stop', { chatId: S.current.id });
$('#menu').onclick = () => $('#app').classList.toggle('menu');
$('#project').onchange = e => store.set('hq.project', e.target.value);
$('#effort').onchange = e => { if (S.current) post('/api/model', { chatId: S.current.id, effort: e.target.value }).then(() => toast('Effort set. It applies from the next message.')); };
$('#pin').onclick = () => S.current && post('/api/pin', { chatId: S.current.id, pinned: !S.current.pinned });
$('#model').onchange = e => { store.set('hq.model', e.target.value); if (S.current) post('/api/model', { chatId: S.current.id, model: e.target.value }); };
$('#search').oninput = e => { search = e.target.value.trim(); renderSide(); };
$('#psearch').oninput = e => { psearch = e.target.value.trim(); renderPages(); };
$('#searchbtn').onclick = () => openSearch();
$('#ceobtn').onclick = () => openCeoHome();
// ---------- the CEO start screen (the owner 12-15) ----------
let ceoFresh = null, homeArm = false;
function openCeoHome() { const c = ceoChat(); if (!c) return; homeArm = true; if (S.current?.id === c.id && view === 'chats') { ceoFresh = { id: c.id, at: Date.now() }; homeArm = false; $('#app').classList.remove('menu'); renderLog(); pinBottom(); } else openChat(c.id); }
function latestWeek() { return S.pages.filter(p => p.id.startsWith('week:') && !p.hidden).sort((a, b) => b.at - a.at)[0]; }
const apHomeBtn = () => APL.on ? '' : `<button class="hmap${APL.on ? ' on' : ''}">${PD_AP}<span><b>${APL.on ? 'Autopilot is on' : 'Autopilot'}</b> · ${APL.on ? esc(apTill()) : 'away for a while? pick what runs on its own'}</span><u>${APL.on ? 'See it' : 'Set up'} →</u></button>`;
function weekBtn() { const wk = latestWeek(); if (!wk) return ''; return `<button class="hmw">${KINDS[0].icon}<span><b>Your week is in</b> · ${esc(wk.title.replace('Your week, ', ''))}</span>${wk.hours || wk.saved ? `<em>${[wk.hours ? wk.hours + ' HOURS' : '', wk.saved ? '$' + wk.saved + ' SAVED' : ''].filter(Boolean).join(' · ')}</em>` : ''}<u>Open →</u></button>`; }
function openWeek() { const wk = latestWeek(); if (!wk) return; $('#app').classList.remove('menu'); go('#/pages'); setTimeout(() => openPage(wk), 60); }
// pull down (touch) or scroll up (wheel) at the top of the folded CEO chat shows the See previous pill
{ const sc = $('#scroll'); let y0 = null;
  const pull = () => { if (!ceoFresh || ceoFresh.all || S.current?.id !== ceoFresh.id) return; ceoFresh.pulled = true; $('#seeprev')?.classList.add('show'); };
  sc.addEventListener('touchstart', e => { y0 = sc.scrollTop <= 2 ? e.touches[0].clientY : null; }, { passive: true });
  sc.addEventListener('touchmove', e => { if (y0 != null && e.touches[0].clientY - y0 > 40) pull(); }, { passive: true });
  sc.addEventListener('wheel', e => { if (sc.scrollTop <= 2 && e.deltaY < -10) pull(); }, { passive: true }); }
$('#readall').onclick = () => { const s = secOf(sec); for (const c of S.chats) if (secProjects(s).includes(c.project) || c === ceoChat()) seen[c.id] = Date.now(); saveSeen(); renderSide(); };
$$('#cseg button').forEach(b => b.onclick = () => { sideTab = b.dataset.t; $$('#cseg button').forEach(x => x.classList.toggle('on', x === b)); if (sideTab === 'routines') loadRoutines(); $('#list').scrollTop = 0; renderSide(); });
$('#new3').onclick = () => $('#new2').click();
loadRoutines(); setInterval(loadRoutines, 5 * 6e4);
// the section name opens the list of sections (the phone has its own drawer)
let secOpen = false;
$('#secname').addEventListener('pointerdown', () => { secOpen = !!$('#pick.secm'); });
$('#secname').onmousedown = e => { if (!e.button) e.preventDefault(); }; // your cursor stays in what you were typing
$('#secname').onclick = e => {
  if (isPhone()) return openDrawer();
  e.stopPropagation(); if (secOpen) { secOpen = false; return closePick(); }
  closePick(); hideTip(); const here = secOf(sec), r = e.currentTarget.getBoundingClientRect(), m = document.createElement('div'); m.id = 'pick'; m.className = 'down secm';
  m.innerHTML = `<div class="smh">Sections</div>` + S.sections.map((x, i) => {
    const n = S.chats.filter(c => secProjects(x).includes(c.project) && isWaiting(c) && !c.done).length;
    return `<button class="pki" data-s="${esc(x.id)}"><i>${ICONS[x.icon] || ICONS.grid}</i><span><b>${esc(x.name)}</b>${i < 9 ? `<small>⌃${i + 1}</small>` : ''}</span>${x.id === sec ? CHECK : n ? `<u>${n}</u>` : ''}</button>`; }).join('')
    + `<div class="smh">${esc(here.name)}</div><button class="pki" data-k="skills"><i>${$('#rail .rb[data-view=skills] svg').outerHTML}</i><span><b>Skills</b><small>Every skill its chats can use</small></span></button><button class="pki" data-k="logos"><i>${ICONS.palette}</i><span><b>Section logos</b><small>Pick a logo for each section</small></span></button>`;
  document.body.appendChild(m); m.style.left = Math.max(8, r.left - 4) + 'px'; m.style.top = (r.bottom + 4) + 'px';
  requestAnimationFrame(() => m.classList.add('show'));
  m.onmousedown = ev => ev.preventDefault();
  m.onclick = ev => { const b = ev.target.closest('.pki'); if (!b) return; closePick(); if (b.dataset.k === 'logos') return sectionLogos(sec); if (b.dataset.k) return go('#/skills'); pickSec(b.dataset.s); };
};
$('#prod').onclick = openProduct;
$('#archall').onclick = () => {
  const s = secOf(sec), done = S.chats.filter(c => s && secProjects(s).includes(c.project) && c.done && c !== ceoChat());
  if (!done.length) return;
  done.sort((a, b) => (a.doneAt || a.updatedAt) - (b.doneAt || b.updatedAt));
  const doneAgo = c => { const d = Math.floor((Date.now() - (c.doneAt || c.updatedAt)) / 864e5); return d < 1 ? 'today' : d === 1 ? '1 day ago' : d + ' days ago'; };
  modal(`<h3>Archive ${done.length} done chat${done.length === 1 ? '' : 's'}?</h3><p class="sub2">They move to Archived at the bottom of the list. You can bring any of them back.</p><div class="archlist">${done.map(c => `<div class="alrow"><span>${esc(chatName(c))}</span><small>Done ${doneAgo(c)}</small></div>`).join('')}</div><div class="mbtns"><button class="mbtn" data-close>Cancel</button><button class="mbtn p" id="archgo">Archive</button></div>`).querySelector('[data-close]').onclick = closeModal;
  $('#archgo').onclick = async () => { closeModal(); for (const c of done) await post('/api/archive', { chatId: c.id }); };
};
$$('#rail .rb[data-view]').forEach(b => b.onclick = () => (pageOpen?.id === 'product' && (pageOpen = null, renderPageView()), b.dataset.view === 'decisions' ? openDecTab() : go(b.dataset.view === 'chats' ? (S.current ? '#/c/' + S.current.id : '') : '#/' + b.dataset.view)));
$('#tmenu').onclick = e => { e.stopPropagation(); if (S.current) chatMenu(e.currentTarget); };
$('#tfolder').onclick = () => S.current && toggleFiles();
// ---------- files panel: the chat's folder, shown inside HQ ----------
function fget(u) { return fetch(u).then(r => r.json()); }
function kb(n) { return n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(1) + ' GB'; } // a 2 GB video read '2355.2 MB'
function toggleFiles(force) {
  const show = force ?? $('#fpanel').hidden;
  $('#fpanel').hidden = !show; $('#tfolder').classList.toggle('on', show); store.set('hq.files', show ? '1' : '');
  if (show) loadFiles(true);
}
async function loadDir(rel) { const r = await fget(`/api/files?chat=${encodeURIComponent(fp.chat)}&rel=${encodeURIComponent(rel)}`); fp.cache[rel] = r; return r; }
async function loadFiles(fresh) {
  if ($('#fpanel').hidden || !S.current) return;
  if (fp.chat !== S.current.id) fp = { chat: S.current.id, open: new Set(), cache: {}, file: null };
  if (fresh) { fp.cache = {}; await Promise.all(['', ...fp.open].map(loadDir)); }
  else if (!fp.cache['']) await loadDir('');
  renderFP();
}
function renderFP() {
  const top = fp.cache[''] || {}, body = $('#fpbody');
  $('#fproot').textContent = (top.shown || top.root || '').replace(/^\/Users\/[^/]+/, '~');
  if (fp.file) {
    const f = fp.file;
    body.innerHTML = `<div class="fpv"><div class="fpvh"><button class="fpback" title="Back">‹</button><b>${esc(f.name || '')}</b><span>${f.size != null ? kb(f.size) : ''}</span>${isPhone() ? '' : '<button class="sbtn fpfind">Show in Finder</button>'}</div>${f.error ? `<p class="fpe">${esc(f.error)}</p>` : f.binary ? '<p class="fpe">This file is not text. Show in Finder opens it.</p>' : `<pre>${esc(f.text)}${f.cut ? '\n\n… (only the first 400 KB shown)' : ''}</pre>`}</div>`;
    body.querySelector('.fpback').onclick = () => { fp.file = null; renderFP(); };
    if (body.querySelector('.fpfind')) body.querySelector('.fpfind').onclick = () => post('/api/reveal', { what: 'file', chatId: fp.chat, rel: f.rel });
    return;
  }
  if (top.error) { body.innerHTML = `<p class="fpe">${esc(top.error)}</p>`; return; }
  const name = (top.shown || top.root || '').split('/').pop();
  const tree = (rel, depth) => {
    const d = fp.cache[rel]; if (!d) return '<div class="fpl" style="--d:' + depth + '">…</div>';
    if (d.error) return `<div class="fpl fpe" style="--d:${depth}">${esc(d.error)}</div>`;
    return d.items.map(it => { const r = rel ? rel + '/' + it.name : it.name, op = fp.open.has(r);
      return `<button class="fpi${it.dir ? ' dir' : ''}${op ? ' op' : ''}" data-r="${esc(r)}" data-d="${it.dir ? 1 : ''}" style="--d:${depth}" title="${esc(it.name)}${it.dir ? '' : ' · ' + kb(it.size)}">${it.dir ? '<i class="car">›</i>' + ICONS.folder : '<i class="car"></i><svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/></svg>'}<span>${esc(it.name)}</span></button>` + (it.dir && op ? tree(r, depth + 1) : ''); }).join('') + (d.more ? `<div class="fpl" style="--d:${depth}">and ${d.more} more</div>` : '') + (!d.items.length ? `<div class="fpl" style="--d:${depth}">Empty</div>` : '');
  };
  body.innerHTML = `<div class="fpsec">${esc((name || '').toUpperCase())}</div>` + tree('', 0);
  body.querySelectorAll('.fpi').forEach(b => b.onclick = async () => {
    const r = b.dataset.r;
    if (b.dataset.d) { if (fp.open.has(r)) fp.open.delete(r); else { fp.open.add(r); if (!fp.cache[r]) { renderFP(); await loadDir(r); } } renderFP(); return; }
    const f = await fget(`/api/file?chat=${encodeURIComponent(fp.chat)}&rel=${encodeURIComponent(r)}`); fp.file = { ...f, rel: r, name: f.name || r.split('/').pop() }; renderFP();
  });
}
$('#fpx').onclick = () => toggleFiles(false);
$('#fpref').onclick = () => loadFiles(true);
function chatMenu(btn) {
  if (isPhone() && S.current) return chatSheet(S.chats.find(x => x.id === S.current.id) || S.current);
  if (S.current) { const r = btn.getBoundingClientRect(); return chatCtx(S.chats.find(x => x.id === S.current.id) || S.current, r.left, r.bottom + 6); }
  closePick(); const c = S.current, r = btn.getBoundingClientRect(), m = document.createElement('div'); m.id = 'pick'; m.className = 'down';
  const items = [['rename', 'Rename'], ['pin', c.pinned ? 'Unpin' : 'Pin to the top'], ...(c.kind === 'ceo' || c.desk ? [] : [['done', c.done ? 'Undo done' : 'Mark done']]), ['folder', 'Open its folder'], ['archive', 'Archive']];
  m.innerHTML = `<div class="pkh">Chat</div>` + items.map(([k, n]) => `<button class="pki" data-k="${k}"><span>${n}</span></button>`).join('');
  document.body.appendChild(m); m.style.left = Math.min(r.left, innerWidth - 240) + 'px'; m.style.top = (r.bottom + 6) + 'px'; m.style.width = '220px';
  requestAnimationFrame(() => m.classList.add('show'));
  m.onclick = e => { const b = e.target.closest('.pki'); if (!b) return; closePick(); const k = b.dataset.k;
    if (k === 'rename') $('#title').ondblclick();
    if (k === 'pin') post('/api/pin', { chatId: c.id, pinned: !c.pinned });
    if (k === 'done') post('/api/done', { chatId: c.id, done: !c.done });
    if (k === 'folder') { if (S.current?.id !== c.id) openChat(c.id); setTimeout(() => toggleFiles(true), 50); }
    if (k === 'archive') archiveChat(c);
  };
}
$('#title').ondblclick = () => { if (!S.current) return; const t = prompt('Rename chat', S.current.title); if (t) post('/api/rename', { chatId: S.current.id, title: t }); };
document.addEventListener('keydown', e => {
  if (e.key === 'm' && (e.metaKey || e.ctrlKey) && e.shiftKey) { e.preventDefault(); $('#mic').click(); }
  if (e.key === 'Escape') $('#needs').hidden = true;
});

// ---------- HQ's own right-click menu (instead of the Mac's Look Up / Translate menu) ----------
const MI = {
  open: '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  info: '<svg viewBox="0 0 24 24"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
  rename: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  move: '<svg viewBox="0 0 24 24"><path d="M3 6h6l2 2h10v11H3z"/><path d="M11 14h6M14 11l3 3-3 3"/></svg>',
  under: '<svg viewBox="0 0 24 24"><path d="M6 4v9h12"/><path d="M14 9l4 4-4 4"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/></svg>',
  done: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  unread: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 6h6l2 2h10v11H3z"/></svg>',
  archive: '<svg viewBox="0 0 24 24"><path d="M3 4h18v4H3zM5 8v12h14V8M10 12h4"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
};
const chatName = c => c.kind === 'ceo' && c.project === 'ceo' ? 'CEO' : clean(c.title);
function ctxClose() { $('#ctx')?.remove(); $('#ctx2')?.remove(); }
function ctxPlace(m, x, y) {
  document.body.appendChild(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
  requestAnimationFrame(() => m.classList.add('show'));
}
// archive (the owner 12-15): a chat goes at once with 5 seconds to undo (top right); a manager or the CEO only after its name is typed
const nameKey = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); // capitals, apostrophes, slashes, emoji don't count
let undoT = 0;
// Undo pop-ups stack in the top right, newest on top (the owner 12-16). Swipe one away (two fingers on the trackpad, a finger on the phone)
// or hover for the ×. Putting one away only hides it: what you chose still goes through.
let popLock = 0; // after a swipe the trackpad keeps coasting: that must not take the next pop-up with it
document.addEventListener('wheel', e => { if (Date.now() < popLock) { popLock = Date.now() + 160; if (e.target.closest?.('#pops')) { e.preventDefault(); e.stopPropagation(); } } }, { passive: false, capture: true });
function popUp(el, away) {
  let box = $('#pops'); if (!box) { box = document.createElement('div'); box.id = 'pops'; document.body.appendChild(box); }
  const w = document.createElement('div'); w.className = 'upop'; w.innerHTML = '<button class="popx" aria-label="Hide" title="Hide">×</button>'; w.prepend(el); box.prepend(w);
  let x = 0, idle = 0, t0 = null, go = 0; const at = v => { x = v; w.style.transition = 'none'; w.style.transform = `translateX(${v}px)`; w.style.opacity = Math.max(.25, 1 - Math.abs(v) / 320); };
  const back = () => { x = 0; w.style.transition = ''; w.style.transform = w.style.opacity = ''; };
  w.drop = (side = 0) => { // 0 fades out, 1 or -1 slides off that way; the ones below close the gap
    if (w.over) return; w.over = true; clearTimeout(idle); w.style.height = w.offsetHeight + 'px'; w.style.transition = ''; w.classList.add('off'); void w.offsetHeight;
    w.style.transform = side ? `translateX(${side * 110}%)` : ''; w.style.opacity = 0; setTimeout(() => { w.style.height = w.style.marginBottom = 0; }, 130); setTimeout(() => w.remove(), 300);
  };
  const bye = side => { w.drop(side); away?.(); };
  w.querySelector('.popx').onclick = () => bye(1);
  w.addEventListener('wheel', e => {
        if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) && !x) return; e.preventDefault(); e.stopPropagation(); if (w.over) return;
    at(Math.max(0, x + (e.webkitDirectionInvertedFromDevice === false ? e.deltaX : -e.deltaX))); clearTimeout(idle);
    if (x > 90) { popLock = Date.now() + 250; return bye(1); } idle = setTimeout(back, 140);
  }, { passive: false });
  w.addEventListener('touchstart', e => { const p = e.touches[0]; t0 = { x: p.clientX, y: p.clientY, at: Date.now() }; go = 0; }, { passive: true });
  w.addEventListener('touchmove', e => { if (!t0 || w.over) return; const dx = e.touches[0].clientX - t0.x, dy = e.touches[0].clientY - t0.y; if (!go && Math.hypot(dx, dy) > 8) go = Math.abs(dx) > Math.abs(dy) ? 1 : dy < 0 ? 2 : -1; if (go > 0) e.preventDefault(); if (go === 1) at(dx); else if (go === 2) w.style.transform = `translateY(${Math.min(0, dy)}px)`, x = dy; }, { passive: false });
  const end = () => { if (!t0 || w.over) return; const v = Math.abs(x) / Math.max(1, Date.now() - t0.at); t0 = null; if (go === 1 && (Math.abs(x) > 80 || (Math.abs(x) > 24 && v > .4))) bye(Math.sign(x)); else if (go === 2 && x < -24) bye(0); else back(); };
  w.addEventListener('touchend', end); w.addEventListener('touchcancel', () => { t0 = null; if (!w.over) back(); });
  requestAnimationFrame(() => w.classList.add('in')); return w;
}
function archiveChat(c) {
  if (c.kind === 'ceo') return confirmByName('Archive this manager?', chatName(c), `Its chats stay where they are. Type <b>${esc(chatName(c))}</b> and press Enter to archive it.`, 'Archive', () => archiveNow(c));
  archiveNow(c);
}
async function archiveNow(c) {
  const r = await post('/api/archive', { chatId: c.id }); if (r?.error) return toast(r.error, 3000);
  if (S.current?.id === c.id) go('');
  undoPop(`Archived ${chatName(c)}`, () => post('/api/unarchive', { chatId: c.id }));
}
function undoPop(text, undo) {
  undoPop.gone?.();
  const el = document.createElement('div'); el.id = 'undopop'; let n = 5;
  el.innerHTML = '<span class="uptx"></span><button class="upbtn">Undo</button><span class="upn">5</span><i class="upbar"></i>'; el.querySelector('.uptx').textContent = text;
  clearInterval(undoT); const w = popUp(el, () => clearInterval(t)), gone = undoPop.gone = () => { clearInterval(t); w.drop(); };
  const t = undoT = setInterval(() => { n--; el.querySelector('.upn').textContent = n; if (n <= 0) gone(); }, 1000);
  el.querySelector('.upbtn').onclick = async () => { gone(); await undo(); toast('Undone'); };
}
function confirmByName(title, name, body, verb, ok) {
  const card = modal(`<h3>${esc(title)}</h3><p class="sub2 cbnp">${body}</p><input class="sinput cbnin" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"><p class="cbnerr" hidden>That isn't the name. Capitals, apostrophes and slashes don't matter.</p><div class="mbtns"><button class="mbtn" data-close>Cancel</button><button class="mbtn danger" disabled>${esc(verb)}</button></div>`);
  const i = card.querySelector('input'), btn = card.querySelector('.danger'), err = card.querySelector('.cbnerr'), match = () => nameKey(i.value) && nameKey(i.value) === nameKey(name);
  i.placeholder = name; card.querySelector('[data-close]').onclick = closeModal;
  i.oninput = () => { btn.disabled = !match(); err.hidden = true; };
  const tryIt = () => { if (!match()) { err.hidden = false; return; } closeModal(); ok(); };
  btn.onclick = tryIt; i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); tryIt(); } if (e.key === 'Escape') closeModal(); };
  setTimeout(() => i.focus(), 30);
}
// touch (a held chat on the phone): no hover flyouts, lists open inside the menu, and the finger lifting never picks a row (the owner 12-15)
function chatCtx(c, x, y, touch) {
  ctxClose(); closePick(); const opened = Date.now();
  const m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctxm';
  const it = (k, icon, label, sub) => `<button class="cxi" data-k="${k}">${MI[icon]}<span>${label}</span>${sub ? '<em>›</em>' : ''}</button>`;
  m.innerHTML = `<div class="cxh"><span class="cxb">${MI.chat}</span><b>${esc(chatName(c).toUpperCase())}</b></div>
    ${it('open', 'open', 'Open')}${it('info', 'info', 'Chat details')}${S.current?.id === c.id ? it('changes', 'folder', 'What changed') : ''}<div class="cxs"></div>
    ${it('rename', 'rename', 'Rename')}${it('move', 'move', 'Move to folder', 1)}${it('under', 'under', 'Put under another chat', 1)}<div class="cxs"></div>
    ${it('pin', 'pin', c.pinned ? 'Unpin' : 'Pin to the top')}${c.kind === 'ceo' || c.desk ? '' : it('done', 'done', c.done ? 'Undo done' : 'Mark done')}${it('unread', 'unread', 'Mark unread')}${it('folder', 'folder', 'Open its folder')}<div class="cxs"></div>
    ${it('archive', 'archive', 'Archive')}`;
  ctxPlace(m, x, y);
  m.addEventListener('mouseover', e => { if (touch) return; const b = e.target.closest('.cxi'); if (!b) return; if (b.dataset.k === 'move' || b.dataset.k === 'under') ctxSub(c, b); else if (!e.target.closest('#ctx2')) $('#ctx2')?.remove(); });
  m.onclick = async e => {
    const b = e.target.closest('.cxi'); if (!b) return; const k = b.dataset.k;
    if (touch && Date.now() - opened < 450) return;
    if (k === 'move' || k === 'under') return ctxSub(c, b, touch ? () => chatCtx(c, x, y, true) : null);
    ctxClose();
    if (k === 'open') openChat(c.id);
    if (k === 'info') chatDetails(c.id);
    if (k === 'changes') openChanges();
    if (k === 'rename') { const t = prompt('Rename chat', clean(c.title)); if (t && t.trim()) post('/api/rename', { chatId: c.id, title: t.trim() }); }
    if (k === 'pin') post('/api/pin', { chatId: c.id, pinned: !c.pinned });
    if (k === 'done') post('/api/done', { chatId: c.id, done: !c.done });
    if (k === 'unread') { seen[c.id] = 0; saveSeen(); if (S.current?.id === c.id) go(''); renderSide(); }
    if (k === 'folder') { if (S.current?.id !== c.id) openChat(c.id); setTimeout(() => toggleFiles(true), 50); }
    if (k === 'archive') archiveChat(c);
  };
}
// ---------- phone: the chat's sheet, like LOYA (the owner 12-11). The name pill and ••• both open it. ----------
function chatSheet(c) {
  closeSheet(); const pr = S.projects.find(x => x.id === c.project), [em, nm] = splitE(c.title), me = S.current?.id === c.id;
  const I = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
  const IC = { exp: I('<path d="M12 15V3M8 7l4-4 4 4"/><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/>'), spark: I('<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>'), send: I('<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>'),
    fb: I('<path d="M4 5h16v11H9l-5 4z"/>'), pen: I('<path d="M4 20h4L19 9l-4-4L4 16z"/>'), folder: I('<path d="M3 7h6l2 2h10v10H3z"/>'), grid: I('<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>'),
    dot: '<i class="csdot"></i>', eye: I('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'), page: I('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>'), link: I('<path d="M10 14l4-4M8 12l-2 2a3 3 0 0 0 4 4l2-2M16 12l2-2a3 3 0 0 0-4-4l-2 2"/>'),
    check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'), stop: I('<circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" rx="1"/>'), arch: I('<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/>'), pin: PINI };
  const row = (k, icon, label, sub = '', cls = '') => `<button class="csr ${cls}" data-k="${k}">${icon}<span>${esc(label)}${sub ? `<em> · ${esc(sub)}</em>` : ''}</span></button>`;
  const allKids = kidsOf(c), kids = allKids.filter(x => kidState(x) !== 'done').slice(0, 8), doneKids = allKids.filter(x => kidState(x) === 'done'), boss = c.reportsTo && S.chats.find(x => x.id !== c.id && namesOf(x).includes(String(c.reportsTo).toLowerCase()));
  const working = ['working', 'thinking', 'starting'].includes(c.status) || (me && ['working', 'thinking', 'starting'].includes(S.status)), waiting = isWaiting(c) || c.blocked;
  const skills = me && $('#tskill') && !$('#tskill').hidden ? (($('#tskill').textContent || '').match(/\d+/) || [''])[0] : '';
  const dir = (pr?.dir || '').replace(/^\/Users\/[^/]+/, '~');
  const lead = c.kind === 'ceo', note = (working ? 'Working right now.' : waiting ? 'Needs you: ' + short(c.blocked || 'a question for you', 90) : c.done ? 'Done.' : 'Ready for work.')
    + (lead ? ' A team lead. It waits for new work and wakes up when a message comes in.' : c.reportsTo ? ` A job chat for ${c.reportsTo}.` : '');
  const mk = c.done ? 'done' : c.mark || ''; // like LOYA: nothing lit until you pick a mark
  const tile = (k, ico, label) => `<button class="csm${mk === k ? ' on' : ''}" data-m="${k}">${ico}<span>${label}</span></button>`;
  const w = document.createElement('div'); w.id = 'csheet';
  w.innerHTML = `<div class="csbg"></div><div class="cspan"><i class="cshandle"></i>
    <div class="csh"><span class="csi">${IC.fb}</span><div class="cst"><b>${em ? emoEl(em) : ''}<u>${esc(nm || chatName(c))}</u></b><span>${esc(dir || pr?.name || 'Chat')}</span></div><button class="csx" aria-label="Close">${I('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div>
    <p class="csnote">${esc(note)}</p>
    <div class="csmarks">${tile('urgent', '<i class="mk u"></i>', 'Urgent')}${tile('normal', '<i class="mk n"></i>', 'Normal')}${tile('low', '<i class="mk l"></i>', 'Low')}${c.kind === 'ceo' || c.desk ? '' : tile('done', I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'), 'Done')}</div>
    <div class="csl">
    <div class="cspgs"></div>
    ${row('export', IC.exp, 'Export chat')}
    ${boss ? row('boss', IC.link, 'Started by: ' + chatName(boss)) : ''}
    ${kids.map((x, i) => row('kid:' + i, IC.link, chatName(x), { wait: 'needs you', work: 'working', queue: 'in line' }[kidState(x)] || '')).join('')}
    ${doneKids.length ? row('donekids', IC.check, `${doneKids.length} done chat${doneKids.length === 1 ? '' : 's'} ›`) : ''}
    ${skills ? row('skills', IC.spark, 'Skills used', skills) : ''}
    ${row('sendhq', IC.send, 'Send this chat to HQ')}${row('feedback', IC.fb, 'Feedback')}
    ${row('rename', IC.pen, 'Rename')}${row('move', IC.folder, 'Move to group')}${row('every', IC.grid, c.everywhere ? 'Remove from every section' : 'Show in every section')}
    ${row('pin', IC.pin, c.pinned ? 'Unpin' : 'Pin to the top')}${row('unread', IC.dot, 'Mark as unread')}${row('info', IC.eye, lead ? 'Seat details' : 'Chat details')}
    ${waiting && c.kind !== 'ceo' ? row('complete', IC.check, 'Mark as completed') : ''}${working ? row('stop', IC.stop, 'Stop') : ''}${row('archive', IC.arch, 'Archive', '', 'danger')}
    </div></div>`;
  document.body.appendChild(w); requestAnimationFrame(() => w.classList.add('in'));
  w.querySelector('.csbg').onclick = w.querySelector('.csx').onclick = closeSheet;
  // what this chat and its folder built, at the top: one tap opens it (the owner 12-13, from the Golf chat on his phone)
  let pages = [];
  const drawPages = () => { const box = w.querySelector('.cspgs'); if (!box) return; pages = sheetPages(c);
    box.innerHTML = pages.length ? `<div class="cslbl">PAGES</div>${pages.map((g, i) => row('page:' + i, g.app ? IC.grid : IC.page, g.title, g.sub)).join('')}<div class="cslbl">CHAT</div>` : ''; };
  drawPages(); if (!AP) fetch('/api/apps').then(r => r.json()).then(x => { AP ||= x; drawPages(); }).catch(() => {});
  w.querySelector('.csmarks').onclick = async e => {
    const b = e.target.closest('.csm'); if (!b) return; const m = b.dataset.m; w.querySelectorAll('.csm').forEach(x => x.classList.toggle('on', x === b));
    if (m === 'done') { if (!c.done) await post('/api/done', { chatId: c.id, done: true }); }
    else { if (c.done) await post('/api/done', { chatId: c.id, done: false }); await post('/api/mark', { chatId: c.id, mark: m === 'normal' ? null : m }); }
    setTimeout(closeSheet, 180);
  };
  const ask = (title, body, btns) => { const box = w.querySelector('.csl'); box.innerHTML = `<div class="cslbl">${esc(title)}</div>${body}`; return box; };
  w.querySelector('.csl').onclick = async e => {
    const b = e.target.closest('.csr'); if (!b) return; const k = b.dataset.k;
    if (k === 'move') { const shown = new Set(); ask('MOVE TO GROUP', S.sections.map(sx => sx.folders.filter(f => !shown.has(f.project) && (shown.add(f.project), true)).map(f => row('to:' + f.project, IC.folder, f.name, c.project === f.project ? '✓' : '')).join('')).join('')); return; }
    if (k === 'sendhq' || k === 'feedback') {
      const box = ask(k === 'sendhq' ? 'SEND THIS CHAT TO HQ' : 'FEEDBACK', `${k === 'sendhq' ? `<div class="csrate">${['Bad', 'Fine', 'Good'].map(r => `<button data-r="${r}">${r}</button>`).join('')}</div>` : ''}<textarea class="csta" rows="4" placeholder="${k === 'sendhq' ? 'What went wrong or right? (optional)' : 'What should work better in HQ?'}"></textarea><div class="csgo"><button class="mbtn p">Send</button></div><span class="csfine">HQ's nightly checkup reads this and works on it.</span>`);
      let rate = ''; box.querySelectorAll('[data-r]').forEach(x => x.onclick = () => { rate = x.dataset.r; box.querySelectorAll('[data-r]').forEach(y => y.classList.toggle('on', y === x)); });
      box.querySelector('.mbtn').onclick = async () => { const t = box.querySelector('.csta').value.trim(); if (!t && !rate) return; await post('/api/nightly/note', { chatId: c.id, rating: rate, text: (k === 'feedback' ? '[Feedback] ' : '') + t }); closeSheet(); toast('Sent. The nightly checkup will look at it.'); };
      return;
    }
    if (k === 'donekids') { ask('DONE CHATS', doneKids.map((x, i) => row('dkid:' + i, IC.link, chatName(x), 'done')).join('')); return; }
    closeSheet();
    if (k.startsWith('to:')) { const pj = k.slice(3); if (pj !== c.project) { const r = await post('/api/move', { chatId: c.id, project: pj }); if (r?.error) say(r.error); } }
    if (k === 'export') { const t = await fetch(`/api/chat/${c.id}/export`).then(r => r.text()).catch(() => ''); if (!t) return toast('Could not export');
      const f = new File([t], (clean(c.title).replace(/[^\w .-]+/g, '').trim().slice(0, 60) || 'chat') + '.md', { type: 'text/markdown' });
      try { if (navigator.canShare?.({ files: [f] })) return await navigator.share({ files: [f], title: f.name }); } catch (er) { if (er?.name === 'AbortError') return; }
      toast((await hqCopy(t)) ? 'Copied the chat as text' : 'Could not export'); }
    if (k.startsWith('page:')) { const g = pages[+k.slice(5)]; if (g) g.app ? launchApp(g.app) : openPage(g.page); }
    if (k.startsWith('dkid:')) openChat(doneKids[+k.slice(5)].id);
    if (k.startsWith('kid:')) openChat(kids[+k.slice(4)].id);
    if (k === 'boss') openChat(boss.id);
    if (k === 'skills') $('#tskill').click();
    if (k === 'rename') { const t = prompt('Rename chat', clean(c.title)); if (t && t.trim()) post('/api/rename', { chatId: c.id, title: t.trim() }); }
    if (k === 'every') { await post('/api/everywhere', { chatId: c.id, on: !c.everywhere }); toast(c.everywhere ? 'Back in its own section' : 'Now in every section'); }
    if (k === 'pin') post('/api/pin', { chatId: c.id, pinned: !c.pinned });
    if (k === 'unread') { seen[c.id] = 0; saveSeen(); go(''); renderSide(); }
    if (k === 'info') chatDetails(c.id);
    if (k === 'complete') post('/api/done', { chatId: c.id, done: true });
    if (k === 'stop') post('/api/stop', { chatId: c.id });
    if (k === 'archive') archiveChat(c);
  };
}
function closeSheet() { const w = $('#csheet'); if (!w) return; w.classList.remove('in'); setTimeout(() => w.remove(), 260); }
$('#top .ttl').addEventListener('click', e => { if (isPhone() && view === 'chats' && S.current && !e.target.closest('.hkids')) chatMenu($('#tmenu')); });
function ctxSub(c, btn, back) {
  $('#ctx2')?.remove();
  const m = back ? $('#ctx') : document.createElement('div'); if (!back) { m.id = 'ctx2'; m.className = 'ctxm sub'; }
  if (btn.dataset.k === 'move') {
    const shown = new Set();
    m.innerHTML = `<div class="cxl">MOVE TO</div>` + S.sections.map(s => {
      const rows = s.folders.filter(f => !shown.has(f.project) && (shown.add(f.project), true)).map(f => `<button class="cxi" data-p="${esc(f.project)}">${ICONS[f.icon || FOLDER_LOOK[f.project]?.[0]] || MI.folder}<span>${esc(f.name)}</span>${c.project === f.project ? '<i>✓</i>' : ''}</button>`).join('');
      return rows ? `<div class="cxl">${esc(s.name.toUpperCase())}</div>${rows}` : '';
    }).join('');
    m.onclick = async e => { const b = e.target.closest('[data-p]'); if (!b) return; ctxClose(); if (b.dataset.p !== c.project) { const r = await post('/api/move', { chatId: c.id, project: b.dataset.p }); if (r?.error) say(r.error); } };
  } else {
    const s = secOf(sec), mine = namesOf(c);
    const pool = S.chats.filter(x => x.id !== c.id && (!s || secProjects(s).includes(x.project)) && !(x.reportsTo && mine.includes(x.reportsTo.toLowerCase())));
    const boss = c.reportsTo?.toLowerCase();
    m.innerHTML = `<div class="cxl">PUT UNDER</div><button class="cxi" data-c="">${MI.under}<span>No one (top of its folder)</span>${!boss ? '<i>✓</i>' : ''}</button><div class="cxs"></div>` +
      pool.slice(0, 40).map(x => `<button class="cxi" data-c="${esc(x.id)}">${MI.chat}<span>${esc(chatName(x))}</span>${boss && namesOf(x).includes(boss) ? '<i>✓</i>' : ''}</button>`).join('');
    m.onclick = async e => { const b = e.target.closest('[data-c]'); if (!b) return; ctxClose(); await post('/api/parent', { chatId: c.id, parentId: b.dataset.c }); };
  }
  if (back) { // in place: a Back row on top, then keep it on screen
    m.insertAdjacentHTML('afterbegin', `<button class="cxi cxback" data-back>‹ <span>Back</span></button><div class="cxs"></div>`);
    const pick = m.onclick; m.onclick = e => { if (e.target.closest('[data-back]')) return back(); pick(e); };
    const w = m.offsetWidth, h = m.offsetHeight, x0 = parseFloat(m.style.left), y0 = parseFloat(m.style.top);
    m.style.left = Math.max(8, Math.min(x0, innerWidth - w - 8)) + 'px'; m.style.top = Math.max(8, Math.min(y0, innerHeight - h - 8)) + 'px'; m.scrollTop = 0; return;
  }
  const r = btn.getBoundingClientRect();
  document.body.appendChild(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  let left = r.right + 4; if (left + w > innerWidth - 8) left = r.left - w - 4;
  m.style.left = Math.max(8, left) + 'px'; m.style.top = Math.max(8, Math.min(r.top - 8, innerHeight - h - 8)) + 'px';
  requestAnimationFrame(() => m.classList.add('show'));
}
document.addEventListener('mousedown', e => { if (!e.target.closest('.ctxm')) ctxClose(); }, true);
addEventListener('blur', ctxClose); addEventListener('resize', ctxClose);
document.addEventListener('keydown', e => { if (e.key === 'Escape') ctxClose(); });
// press and hold a chat or a group for the same menu (a phone never sends right-click)
let holdT = 0, held1 = 0, holdAt = null;
const holdOff = () => { clearTimeout(holdT); holdAt = null; };
document.addEventListener('touchstart', e => {
  holdOff(); const pg = pageCardAt(e.target), ap = !pg && appAt(e.target), r = pg ? e.target : ap || e.target.closest?.('#list [data-chat], #list [data-group]'); if (!r || e.touches.length > 1) return;
  const p = e.touches[0]; holdAt = { x: p.clientX, y: p.clientY };
  holdT = setTimeout(() => { if (pg) { held1 = Date.now(); return pageMenu(pg, holdAt.x, holdAt.y, false, true); } if (ap) { held1 = Date.now(); return appMenu(ap, holdAt.x, holdAt.y, false, true); } if (r.dataset.group) { held1 = Date.now(); return groupMenu(r, r.dataset.group); } const c = S.chats.find(x => x.id === r.dataset.chat); if (c) { held1 = Date.now(); chatCtx(c, holdAt.x, holdAt.y, true); } }, 500);
}, { passive: true });
document.addEventListener('touchmove', e => { const p = e.touches[0]; if (holdAt && Math.hypot(p.clientX - holdAt.x, p.clientY - holdAt.y) > 10) holdOff(); }, { passive: true });
document.addEventListener('touchend', e => { holdOff(); if (Date.now() - held1 < 1500 && !e.target.closest?.('#ctx, #ctx2, #pick')) e.preventDefault(); });
document.addEventListener('touchcancel', holdOff);
document.addEventListener('click', e => { if (Date.now() - held1 < 1500 && !e.target.closest?.('#ctx, #ctx2, .ctxm, #pick')) { e.preventDefault(); e.stopPropagation(); } }, true); // letting go after a hold opened the page under the menu (12-18); a group's menu (#pick) takes its tap right away
// right-click: HQ's menu on a chat; text boxes and selected text keep the Mac's own menu (copy, paste, spelling)
document.addEventListener('contextmenu', e => {
  const t = e.target;
  if (t.closest('input, textarea, [contenteditable=""], [contenteditable="true"]')) return;
  if (String(getSelection() || '').trim()) return;
  e.preventDefault();
  const r = t.closest('[data-chat]'); const c = r && S.chats.find(x => x.id === r.dataset.chat);
  const g = t.closest('[data-group]');
  if (c) chatCtx(c, e.clientX, e.clientY);
  else if (appAt(t)) appMenu(appAt(t), e.clientX, e.clientY);
  else if (pageCardAt(t)) pageMenu(pageCardAt(t), e.clientX, e.clientY);
  else if (g && !isPhone()) groupMenu(g, g.dataset.group);
  else ctxClose();
});
// right-click a group's header (from LOYA): new chat in it, rename it, take it off the sidebar. Its folder and files stay.
const FOLDER_COLORS = [['Gray', ''], ['Red', '#d9443f'], ['Orange', '#e07a2e'], ['Yellow', '#d4a92a'], ['Green', '#2e9a5a'], ['Teal', '#1f9a9a'], ['Blue', '#2869cb'], ['Purple', '#7b52c9'], ['Pink', '#d14e8f']];
function groupMenu(h, project) {
  const s = secOf(sec), f = s?.folders.find(x => x.project === project); if (!f) return;
  ctxClose(); closePick();
  const noMgr = project !== 'ceo' && !S.chats.some(x => x.project === project && x.kind === 'ceo' && !x.archived);
  popList(h, f.name, [['chat', 'New chat here'], ...(noMgr ? [['mgr', 'Give it a manager']] : []), ['rename', 'Rename group'], ['color', 'Change color'], ['new', 'New group'], ['gone', 'Remove group']], k => {
    // a color the owner picks is kept in sections.json with the group, so updates don't reset it (the owner 12-18)
    if (k === 'color') {
      const card = modal(`<h3>Folder color</h3><div class="fcols">${FOLDER_COLORS.map(([n, c]) => `<button class="fcol${(f.color || '') === c ? ' on' : ''}" data-c="${c}" title="${n}" style="--c:${c || '#666'}"><i></i><span>${n}</span></button>`).join('')}</div><div class="mbtns"><button class="mbtn" data-close>Cancel</button></div>`);
      card.querySelector('[data-close]').onclick = closeModal;
      card.querySelectorAll('.fcol').forEach(b => b.onclick = () => { closeModal(); const c = b.dataset.c; if (c === (f.color || '')) return; saveGroups(S.sections.map(x => ({ ...x, folders: x.folders.map(y => { if (y.project !== project) return y; const { color, ...z } = y; return c ? { ...z, color: c } : z; }) })), 'Folder color saved'); });
    }
    if (k === 'chat') { store.set('hq.project', project); phoneNew = true; go(''); render(); setTimeout(() => $('#input').focus(), 80); }
    if (k === 'new') newGroup();
    if (k === 'mgr') post('/api/group/manager', { project }).then(r => r.error ? toast(r.error) : go('#/c/' + r.id), () => toast("Can't reach your Mac. Try again in a moment."));
    if (k === 'rename') {
      const card = modal(`<h3>Rename group</h3><input class="sinput" maxlength="40"><div class="mbtns"><button class="mbtn" data-close>Cancel</button><button class="mbtn p">Save</button></div>`);
      const i = card.querySelector('input'); i.value = f.name; i.focus(); i.select(); card.querySelector('[data-close]').onclick = closeModal;
      const ok = () => { const n = i.value.trim(); if (!n) return; closeModal(); if (n !== f.name) saveGroups(S.sections.map(x => ({ ...x, folders: x.folders.map(y => y.project === project ? { ...y, name: n } : y) })), 'Group renamed'); };
      card.querySelector('.p').onclick = ok; i.onkeydown = e => { if (e.key === 'Enter') ok(); };
    }
    if (k === 'gone') {
      const open = S.chats.filter(x => x.project === project && !x.archived), n = open.length, busy = open.filter(x => x.status !== 'idle').length;
      if (s.folders.length < 2) return toast('A section keeps at least one group', 3200);
      if (open.some(x => x.id === ceoChat()?.id)) return toast('Your CEO lives in this group, so it stays', 3200);
      confirmByName('Remove this group?', f.name, `${n ? `Its ${n} open chat${n === 1 ? ' goes' : 's go'} to Archived, where you can bring ${n === 1 ? 'it' : 'them'} back.${busy ? ` <b>${busy} ${busy === 1 ? 'is' : 'are'} working now and will stop.</b>` : ''} ` : ''}Its folder and files stay on your Mac. Type <b>${esc(f.name)}</b> and press Enter to remove it.`, 'Remove', async () => {
        for (const c of open) { const r = await post('/api/archive', { chatId: c.id }).catch(() => null); if (!r?.ok) return toast(r?.error || "Can't reach your Mac. The group is still here.", 3200); }
        saveGroups(S.sections.map(x => x.id === s.id ? { ...x, folders: x.folders.filter(y => y.project !== project) } : x), `Group removed.${n ? ` ${n} chat${n === 1 ? ' is' : 's are'} in Archived.` : ''} Its folder is still on your Mac.`, 3200); });
    }
  });
}
async function saveGroups(secs, say, ms) {
  const old = S.sections; S.sections = secs; renderSide();
  const r = await post('/api/settings', { sections: secs }).catch(() => null);
  if (!r || r.error) { S.sections = old; renderSide(); return toast(r?.error || "Can't reach your Mac. Nothing changed.", 3000); }
  toast(say, ms);
}

// ---------- chat details (like a seat page) ----------
const fmtK = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n || 0);
const fullDate = t => t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: H12() }) : '';
// a page of its own: #/seat/<chat>
let SEAT = null, seatFrom = '';
function chatDetails(id) { seatFrom = location.hash.startsWith('#/seat/') ? seatFrom : location.hash; $('#app').classList.remove('menu'); go('#/seat/' + id); }
async function loadSeat(id) { if (SEAT?.id !== id) { SEAT = null; renderSeat(); } const d = await post('/api/chatinfo', { chatId: id }); if (view !== 'seat' || location.hash !== '#/seat/' + id) return; SEAT = d && !d.error ? d : { gone: true }; renderSeat(); $('#scroll').scrollTop = 0; }
function renderSeat() {
  const el = $('#seat'), d = SEAT; if (!d) { el.innerHTML = '<p class="sub2">Loading…</p>'; return; }
  if (d.gone) { el.innerHTML = '<p class="sub2">That chat is gone.</p>'; return; }
  const id = d.id, c = S.chats.find(x => x.id === id) || d, isCeo = id === ceoChat()?.id, [em0, nm] = splitE(c.title), em = isCeo ? '👑' : em0 || (c.kind === 'ceo' ? '🧭' : '');
  const tilde = f => esc(String(f).replace(/^\/Users\/[^/]+/, '~'));
  const row2 = (icon, label, sub, right, attrs = '') => `<div class="cdr"${attrs}><span class="cdi">${icon}</span><div class="cdt"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</div><span class="cdv">${right ?? ''}${attrs ? '<u>›</u>' : ''}</span></div>`;
  const now = d.waiting || isWaiting(c) ? 'Waiting on you' : d.status !== 'idle' ? (d.status === 'queued' ? 'Queued' : 'Working') : d.done ? 'Done' : 'Idle';
  const rt = d.rules.reduce((a, r) => a + r.tokens, 0), f = d.first;
  const jobs = (d.jobs || []).filter(x => !S.chats.find(y => y.id === x.id)?.done);
  el.innerHTML = `<div class="cdet"><div class="cdhead"><button class="cdback" title="Back">‹</button><span class="cdav">${em ? emoEl(em) : MI.chat}</span>
      <div><h2>${esc((isCeo ? 'CEO' : nm).toUpperCase())}</h2><p>${isCeo ? 'reports to you' : d.reportsTo ? 'reports to ' + esc(d.reportsTo) : c.kind === 'ceo' ? 'reports to CEO' : 'in ' + esc(d.folderName)}</p></div>
      <button class="sbtn p" data-a="open">Open chat</button></div>
    <p class="cdlast">${esc(d.role || (isCeo ? 'Front door: routes your asks to the right manager' : c.kind === 'ceo' ? `Manages the ${folderWord(d.project)} group: its chats and its jobs` : d.lastWord || ''))}</p>
    <h3>NOW</h3><div class="cdg">${row2('💬', now, d.blocked ? esc(d.blocked) : '', ago(d.updatedAt) === 'now' ? 'just now' : ago(d.updatedAt) + ' ago')}${row2('⚡', 'Open jobs', '', jobs.length || 'None')}${jobs.map(x => row2('↳', esc(clean(x.title)), '', x.status !== 'idle' ? 'Working' : '', ` data-open="${esc(x.id)}"`)).join('')}</div>
    <h3>RULES IT FOLLOWS <em>top to bottom · lower ones win · size in tokens</em></h3><div class="cdg">${d.rules.length ? d.rules.map((r, i) => row2(r.scope === 'Everywhere' ? '🌐' : r.others ? '📁' : '🪑', esc(r.scope), r.scope === 'Everywhere' ? 'Every chat' : r.others ? `${esc(isCeo ? 'CEO' : nm)} + ${r.others} more manager${r.others === 1 ? '' : 's'}` : tilde(r.file), `<b>${fmtK(r.tokens)}</b>`, ` data-rule="${i}" title="Open ${tilde(r.file)}"`)).join('') : '<div class="cdr"><div class="cdt"><span>No instruction files found.</span></div></div>'}</div>
    ${f ? `<h3>BEFORE YOUR FIRST WORD</h3><div class="cdg"><div class="cdr"><span class="cdi">🌑</span><div class="cdt"><b>${fmtK(f.tokens)} tokens</b><span>Its first turn${f.at ? ', ' + new Date(f.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''}</span><div class="cdbar" title="Blue: your rules. Gray: Claude's own instructions, tools and your first message."><i style="width:${Math.min(100, rt / f.tokens * 100).toFixed(1)}%"></i></div><span>About ${fmtK(Math.min(rt, f.tokens))} your rules, the rest Claude's own instructions and tools</span></div></div></div>` : ''}
    <h3>MORE</h3><div class="cdg">${row2('🤖', 'Model', '', esc(S.models?.find(m => m.id === d.model)?.name || (d.model || '').replace(/^claude-/, '')) + (d.effort ? ' · ' + esc(d.effort) : ''))}${row2('🪝', 'Hooks', '', `${d.hooks.own} its own + ${d.hooks.all} every chat`)}${row2('🧰', 'Skills · tools', '', `${d.skills} skills · ${d.tools} tools`, ' data-go="#/tools"')}${d.lastUsage ? row2('📏', 'Size of its last turn', '', fmtK(d.lastUsage.in) + ' tokens') : ''}${row2('📅', 'Started', '', fullDate(d.createdAt))}${row2('📁', 'Folder', '', tilde(d.cwd), onMac ? ' data-a="folder"' : '')}</div></div>`;
  el.querySelector('.cdback').onclick = () => trBack() || go(seatFrom || '#/team');
  el.querySelector('[data-a=open]').onclick = () => openChat(id);
  el.querySelectorAll('[data-a=folder]').forEach(b => b.onclick = () => post('/api/reveal', { what: 'folder', chatId: id }));
  el.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openChat(b.dataset.open));
  el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  el.querySelectorAll('[data-rule]').forEach(b => b.onclick = async () => { const r = await post('/api/chatinfo/open', { chatId: id, i: b.dataset.rule }); if (!r?.ok) toast('Rule files open on the Mac.', 2200); });
}
connect();

// ---------- account menu (the B button) ----------
let ACC = null;
const pct = x => Math.round((x?.utilization || 0) * 100);
const resetWord = t => { if (!t) return ''; const d = new Date(t * 1000); const days = (d - Date.now()) / 864e5; return days > 1 ? d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + d.toLocaleTimeString('en-US', { hour: 'numeric', hour12: H12() }) : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: H12() }); };
async function loadAccount() { ACC = await fetch('/api/account').then(r => r.json()).catch(() => null); return ACC; }
function usageBar(label, w) { return `<div class="ub"><div class="ubl"><span>${label}</span><b>${pct(w)}%</b><span class="ubr">resets ${resetWord(w?.resetsAt)}</span></div><div class="ubt"><i style="width:${Math.max(2, pct(w))}%"></i></div></div>`; }
async function openAcct() {
  const box = $('#acct');
  if (!box.hidden) { box.hidden = true; return; }
  await loadAccount();
  const a = ACC?.account || {}, u = ACC?.usage;
  box.innerHTML = `<div class="al">ACCOUNTS</div>
    <div class="acard on"><span class="aav">1</span><div class="ai"><b>${esc(a.email || 'Not signed in')}</b><div class="am">${esc((a.plan || '').toUpperCase())} · this Mac's login${ACC?.running ? ` · ${ACC.running} chat${ACC.running > 1 ? 's' : ''} running` : ''}</div>
      ${u ? usageBar('This week', u.week) + usageBar('5-hour', u.fiveHour) : '<div class="am">Usage shows after your next message.</div>'}</div><span class="chk">✓</span></div>
    ${UPD?.ready ? `<button class="ami upd" data-upd>⬆︎ Update ready: ${esc(UPD.latest)} <span>Restart</span></button>` : ''}
    <button class="ami" data-go="#/settings/accounts">＋ Add account…</button>
    <button class="ami" data-go="#/settings/usage">◔ Usage details</button>
    <button class="ami" data-go="#/skills">⧉ Skills</button>
    <div class="asep"></div>
    <button class="ami" data-go="#/settings/goal">⚙︎ Settings <span>⌘,</span></button>`;
  box.hidden = false;
  box.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { box.hidden = true; go(b.dataset.go); });
  box.querySelector('[data-upd]')?.addEventListener('click', () => { box.hidden = true; askUpdate(); });
}

// ---------- updates (shared copies only: new versions from the owner's public releases) ----------
let UPD = null;
async function loadUpdate() {
  UPD = await fetch('/api/update').then(r => r.json()).catch(() => null);
  $('#me').classList.toggle('hasupd', !!UPD?.ready);
  let bar = $('#updbar');
  if (!UPD?.ready || store.get('hq.updLater') === UPD.latest) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'updbar'; document.body.appendChild(bar); }
  bar.innerHTML = `<b>HQ ${esc(UPD.latest)} is ready</b><span>Your chats and settings stay as they are.</span><div><button data-a="now">Restart to update</button><button data-a="later">Later</button></div>`;
  bar.querySelector('[data-a=now]').onclick = askUpdate;
  bar.querySelector('[data-a=later]').onclick = () => { store.set('hq.updLater', UPD.latest); bar.remove(); };
}
async function askUpdate() {
  if (!UPD?.ready) return;
  const notes = UPD.notes ? `<pre class="updnotes">${esc(UPD.notes)}</pre>` : '';
  const card = modal(`<h2>Update to HQ ${esc(UPD.latest)}</h2><p>HQ restarts for a few seconds. Your chats, folders and settings stay exactly as they are.</p>${notes}<div class="mrow"><button class="sbtn" data-a="no">Not now</button><button class="sbtn p" data-a="go">Restart to update</button></div><p class="upderr"></p>`);
  card.querySelector('[data-a=no]').onclick = closeModal;
  card.querySelector('[data-a=go]').onclick = async e => {
    e.target.disabled = true; e.target.textContent = 'Updating…';
    const r = await post('/api/update/apply', {});
    if (r?.error) { card.querySelector('.upderr').textContent = r.error; e.target.disabled = false; e.target.textContent = 'Restart to update'; return; }
    const until = Date.now() + 60000;
    const wait = async () => { try { const u = await fetch('/api/update').then(x => x.json()); if (u.current === UPD.latest) return location.reload(); } catch {} if (Date.now() < until) setTimeout(wait, 1000); else location.reload(); };
    setTimeout(wait, 1500);
  };
}
loadUpdate(); setInterval(loadUpdate, 30 * 60000);

// ---------- Feedback: ask how HQ works, change your own HQ, or tell the person who shared it that something's wrong ----------
const FB = { tab: 'ask' };
async function openFeedback(tab) {
  if (tab) FB.tab = tab;
  FB.info = await fetch('/api/feedback').then(r => r.json()).catch(() => ({ items: [], sharedBy: 'the person who shared HQ' }));
  const card = modal('<div id="fbwrap"></div>', 'wide fbk'); fbDraw(card);
}
function fbDraw(card) {
  const w = card.querySelector('#fbwrap'), who = esc(FB.info.sharedBy), t = FB.tab;
  const tabs = [['ask', 'Ask a question'], ['change', 'Change my HQ'], ['wrong', "Something's wrong"]];
  const sent = (FB.info.items || []).slice().reverse().slice(0, 6);
  w.innerHTML = `<h2>Feedback</h2><p class="fbsub">Ask how something works, change your HQ, or tell ${who} something's wrong.</p>
    <div class="seg fbtabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${t === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${t === 'ask' ? `<textarea class="stext" id="fbq" rows="3" placeholder="Like: how do I move a chat to another folder?">${esc(FB.q || '')}</textarea>
      <div class="mrow"><button class="sbtn p" id="fbask"${FB.busy ? ' disabled' : ''}>${FB.busy ? 'Thinking…' : 'Ask'}</button></div>
      ${FB.ans ? `<div class="fbans">${esc(FB.ans.answer)}</div>${FB.ans.known ? '' : `<div class="mrow"><button class="sbtn" id="fbfwd">Send this question to ${who}</button></div>`}` : ''}`
    : t === 'change' ? `<p>Describe what you want different: a color, a size, a new button, a layout tweak. A chat makes the change on your Mac, and it stays when HQ updates. If it needs HQ's own code, the chat sends it to ${who} as a request.</p>
      <textarea class="stext" id="fbc" rows="4" placeholder="Like: make the chat text a bit bigger">${esc(FB.c || '')}</textarea>
      <div class="mrow"><button class="sbtn p" id="fbchange">Make the change</button></div>`
    : `<p>Tell ${who} what broke or what you'd like. It sends HQ's version with it. Never your chats.</p>
      <textarea class="stext" id="fbw" rows="4" placeholder="What happened, and what you expected">${esc(FB.w || '')}</textarea>
      <label class="fbchk"><input type="checkbox" id="fblog" checked> Include HQ's recent error log (no chats, emails removed)</label>
      <div class="mrow"><button class="sbtn p" id="fbsend">Send to ${who}</button></div>`}
    ${FB.note ? `<p class="fbnote">${esc(FB.note)}</p>` : ''}
    ${sent.length ? `<h3>SENT</h3><div class="fblist">${sent.map(x => `<div><b>${esc(x.text.slice(0, 90))}</b><span>${x.status === 'sent' ? 'Sent' : 'Waiting to send'} · ${ago(x.at)} ago</span></div>`).join('')}</div>` : ''}`;
  const q = s => w.querySelector(s), redraw = () => fbDraw(card);
  w.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { FB.tab = b.dataset.t; FB.note = ''; redraw(); });
  q('#fbq')?.addEventListener('input', e => { FB.q = e.target.value; });
  q('#fbc')?.addEventListener('input', e => { FB.c = e.target.value; });
  q('#fbw')?.addEventListener('input', e => { FB.w = e.target.value; });
  const send = async (kind, text, withLog) => {
    const r = await post('/api/feedback/send', { kind, text, withLog });
    if (r.error) { FB.note = r.error; return redraw(); }
    FB.note = r.connected ? `Sent to ${FB.info.sharedBy}.` : `Saved. It goes to ${FB.info.sharedBy} as soon as HQ's feedback line is connected.`;
    FB.info = await fetch('/api/feedback').then(r => r.json()).catch(() => FB.info); redraw();
  };
  if (q('#fbask')) q('#fbask').onclick = async () => { if (!FB.q?.trim()) return; FB.busy = true; FB.ans = null; redraw(); FB.ans = await post('/api/feedback/ask', { q: FB.q }); FB.busy = false; redraw(); };
  if (q('#fbfwd')) q('#fbfwd').onclick = () => { send('question', FB.q, false); FB.ans = null; FB.q = ''; };
  if (q('#fbchange')) q('#fbchange').onclick = async () => { if (!FB.c?.trim()) return; const r = await post('/api/feedback/change', { text: FB.c }); if (r.chatId) { FB.c = ''; closeModal(); openChat(r.chatId); } else { FB.note = r.error || 'Could not start the chat.'; redraw(); } };
  if (q('#fbsend')) q('#fbsend').onclick = () => { if (!FB.w?.trim()) return; const t = FB.w; FB.w = ''; send('broken', t, q('#fblog').checked); };
}
$('#fbk').onclick = () => openFeedback();
$('#me').onclick = e => { e.stopPropagation(); openAcct(); };
document.addEventListener('click', e => { if (!e.target.closest('#acct') && !e.target.closest('#me')) $('#acct').hidden = true; });

// ---------- skills ----------
let SK = null, skTab = 'skills', skQ = '';
async function loadSkills() { SK = await fetch('/api/skills').then(r => r.json()).catch(() => null); renderSkills(); }
function renderSkills() {
  const el = $('#skills'); if (!SK) { el.innerHTML = '<p class="sub2">Loading…</p>'; return; }
  const q = skQ.toLowerCase();
  const list = SK.skills.filter(x => !q || `${x.name} ${x.description}`.toLowerCase().includes(q));
  let body = '';
  if (skTab === 'skills') {
    const top = Math.max(1, ...SK.skills.map(x => x.uses || 0)), groups = [...new Set(list.map(x => x.source))];
    const nice = n => n.replace(/^.*:/, '').replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).replace(/\b(Hq|Ceo|Pdf|Ai|Api)\b/g, w => w.toUpperCase());
    body = groups.map(g => { const l = list.filter(x => x.source === g); return `<div class="skg">${g === 'yours' ? '🛠️' : g === 'claude.ai' ? '✳️' : '🧩'} ${esc(g.toUpperCase())} <b>${l.length}</b></div>` + l.map(x => `<div class="sk${x.on ? '' : ' off'}"><span class="ski ${g === 'claude.ai' ? 'c' : ''}">${g === 'claude.ai' ? '✳' : '🧩'}</span><div class="skm"><div class="skn">${esc(nice(x.name))}</div><code>/${esc(x.name.replace(/^.*:/, ''))}</code><div class="skd">${esc(short(x.description, 220))}</div><div class="skb"><b>${x.uses || 0}</b><i><s style="width:${x.uses ? Math.max(6, x.uses / top * 100) : 0}%"></s></i></div></div><label class="tg"><input type="checkbox" data-skill="${esc(x.name)}" ${x.on ? 'checked' : ''}><i></i></label></div>`).join(''); }).join('') || '<p class="sub2">No skills found.</p>';
  } else if (skTab === 'activity') {
    const used = list.filter(x => x.uses).sort((a, b) => b.uses - a.uses), max = used[0]?.uses || 1;
    body = `<p class="sub2">Every time a chat used a skill in the last 30 days.</p>` + (used.length ? used.map(x => `<div class="sk act"><div class="skm"><div class="skn">${esc(x.name)}</div><div class="abar"><i style="width:${(x.uses / max) * 100}%"></i></div></div><div class="sku">${x.uses} · last ${x.lastUsed ? dayWord(x.lastUsed) : ''}</div></div>`).join('') : '<p class="sub2">No skill use found yet.</p>');
  } else {
    body = `<div class="cgrp"><h3>Plugins <span>${SK.plugins.length}</span></h3>${SK.plugins.map(x => `<div class="sk"><span class="pz">🧩</span><div class="skm"><div class="skn">${esc(x.name)} <span class="src">synced from claude.ai</span></div><div class="skd">${esc(short(x.description, 200))}</div></div><span class="onb">● On</span></div>`).join('') || '<p class="sub2">None.</p>'}</div>
      <div class="cgrp"><h3>Tools on this Mac <span>${SK.mcp.length}</span></h3>${SK.mcp.map(x => `<div class="sk"><span class="pz">🔌</span><div class="skm"><div class="skn">${esc(x.name)}</div><div class="skd">${esc(x.kind)} · ${esc(x.where)}</div></div><span class="onb">● On</span></div>`).join('')}</div>
      <div class="cgrp"><h3>Connectors</h3><p class="sub2">${esc(SK.connectorsNote)} Add or remove them at claude.ai, Settings, Connectors.</p></div>`;
  }
  el.innerHTML = `<div class="skhead"><h2>SKILLS<small>Every skill your chats can use, and how often they do</small></h2><button class="pill" id="skref">Refresh</button></div>
    <div class="tabs3">${['skills', 'activity', 'connections'].map(t => `<button data-t="${t}" class="${t === skTab ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
    ${skTab !== 'connections' ? `<input id="skq" type="search" placeholder="Search skills" value="${esc(skQ)}">` : ''}
    <div class="sklist">${body}</div>`;
  el.querySelectorAll('.tabs3 button').forEach(b => b.onclick = () => { skTab = b.dataset.t; renderSkills(); });
  el.querySelector('#skref').onclick = loadSkills;
  const qi = el.querySelector('#skq'); if (qi) qi.oninput = e => { skQ = e.target.value; const pos = e.target.selectionStart; renderSkills(); const n = $('#skq'); n.focus(); n.setSelectionRange(pos, pos); };
  el.querySelectorAll('[data-skill]').forEach(c => c.onchange = async () => { const r = await post('/api/skill', { name: c.dataset.skill, on: c.checked }); if (r.error) { say(r.error); c.checked = !c.checked; } else { const x = SK.skills.find(x => x.name === c.dataset.skill); if (x) x.on = c.checked; } });
}

// ---------- apps: everything the owner has built, at a glance ----------
let AP = null, apFilter = store.get('hq.apfilter') || 'all', apQ = '';
async function loadApps(fresh) { AP = await fetch('/api/apps' + (fresh ? '?fresh=1' : '')).then(r => r.json()).catch(() => null); renderApps(); }
function renderApps() {
  const el = $('#apps'); if (!AP) { el.innerHTML = '<p class="sub2">Finding your apps…</p>'; return; }
  const secsA = AP.sections || [], secName = id => secsA.find(s => s.id === id)?.name || 'Other';
  const q = apQ.toLowerCase();
  const vis = AP.apps.filter(a => !a.hidden), hid = AP.apps.filter(a => a.hidden);
  const used = [...secsA.map(s => s.id), ''].filter(id => vis.some(a => (a.section || '') === id));
  if (!['all', 'pinned', 'hidden'].includes(apFilter) && !used.includes(apFilter === 'other' ? '' : apFilter)) apFilter = 'all';
  const inF = a => apFilter === 'all' || (apFilter === 'pinned' ? a.pinned : apFilter === 'other' ? !a.section : a.section === apFilter);
  const list = (apFilter === 'hidden' ? hid : vis.filter(inF)).filter(a => !q || `${a.name} ${a.from || ''} ${a.path || ''} ${secName(a.section)}`.toLowerCase().includes(q));
  const chip = (id, name, n) => `<button class="pill apf ${apFilter === id ? 'on' : ''}" data-apf="${esc(id)}">${esc(name)} <span>${n}</span></button>`;
  const hue = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const ini = n => esc(n.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '•');
  const meta = a => a.kind === 'local' ? (a.running ? '<span class="apon">● Running</span>' : '<span class="apoff">○ Not running</span>')
    : a.kind === 'claude' ? `claude.ai${a.at ? ' · ' + dayWord(a.at) : ''}` : a.kind === 'page' ? `Page${a.at ? ' · ' + dayWord(a.at) : ''}` : esc(String(a.url || '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0].replace(/^127\.0\.0\.1.*/, 'HQ tab'));
  const card = a => {
    const th = a.thumb ? `<img src="${esc(a.thumb)}" alt="" loading="lazy">` : `<span class="apini" style="--h:${hue(a.name)}">${ini(a.name)}</span>`;
    return `<div class="pcard apcard" role="button" tabindex="0" data-apid="${esc(a.id)}" style="--k:hsl(${hue(a.section || a.name)} 60% 55%)"><div class="th">${th}</div>
      <div class="bd"><div class="pt">${a.pinned ? '★ ' : ''}${esc(a.name)}</div><div class="pm">${esc(secName(a.section))} · ${meta(a)}</div></div>
      <button class="apmore" aria-label="Options for ${esc(a.name)}"><i>•••</i></button></div>`;
  };
  const sec = (name, l, tip) => l.length ? `<h3 class="aph"><b>${name} <span>${l.length}</span></b>${tip ? `<em>${tip}</em>` : ''}</h3><div class="pgrid">${l.map(card).join('')}</div>` : '';
  const loc = list.filter(a => a.kind === 'local'), cl = list.filter(a => a.kind === 'claude'), web = list.filter(a => a.kind === 'web'), pg = list.filter(a => a.kind === 'page');
  const chipsAt = el.querySelector('.apfs')?.scrollLeft || 0;
  el.innerHTML = `<div class="aphd"><h2>YOUR APPS<small>Everything you've built, in one place</small></h2><div class="aptop"><input id="apq" placeholder="Search apps" value="${esc(apQ)}" autocomplete="off"><button class="pill" id="apref">Refresh</button></div></div>
    <div class="apfs">${chip('all', 'All', vis.length)}${vis.some(a => a.pinned) ? chip('pinned', '★ Pinned', vis.filter(a => a.pinned).length) : ''}${used.map(id => chip(id || 'other', secName(id), vis.filter(a => (a.section || '') === id).length)).join('')}${hid.length ? chip('hidden', 'Hidden', hid.length) : ''}</div>
    ${list.length ? sec('ON THIS MAC', loc, onMac ? 'Click one: HQ starts it if it isn\'t running.' : 'These open on the Mac itself.') + sec('CLAUDE.AI PAGES', cl, 'They open in your browser.') + sec('PAGES ON THIS MAC', pg, onMac ? 'Pages your chats saved. They open in your browser.' : 'Saved by your chats. These open on the Mac itself.') + sec('LINKS', web)
      : `<div class="tempty"><b>${apFilter === 'hidden' ? 'Nothing hidden.' : q ? 'No apps match.' : 'No apps here yet.'}</b><p>HQ finds claude.ai pages your chats made and apps on your Mac with a "Start …" launcher. Add anything else below.</p></div>`}
    <div class="tcard apadd"><h4>+ ADD ONE</h4><div class="trow"><input id="apadd" placeholder="Paste a claude.ai link, any link, a folder or an .html page" autocomplete="off"><button class="sbtn" id="apaddb">Add</button></div>
      <p class="sub2">Pages made in claude.ai chats (not Claude Code) aren't on this Mac, so paste their links here once. Chats add new apps themselves when they build one.</p></div>`;
  const qs = s => el.querySelector(s);
  qs('.apfs').scrollLeft = chipsAt;
  qs('#apq').oninput = e => { apQ = e.target.value; const pos = e.target.selectionStart; renderApps(); const i = $('#apq'); i.focus(); i.setSelectionRange(pos, pos); };
  qs('#apref').onclick = () => { toast('Looking again…', 1500); loadApps(true); };
  el.querySelectorAll('[data-apf]').forEach(b => b.onclick = () => { apFilter = b.dataset.apf; store.set('hq.apfilter', apFilter); renderApps(); });
  const add = async () => { const v = qs('#apadd').value.trim(); if (!v) return; const r = await post('/api/apps', { op: 'add', text: v }); if (r.error) return toast(r.error, 3000); toast(`Added ${r.app.name}`, 2000); loadApps(); };
  qs('#apaddb').onclick = add; qs('#apadd').onkeydown = e => { if (e.key === 'Enter') add(); };
  el.querySelectorAll('.apcard').forEach(b => {
    const a = AP.apps.find(x => x.id === b.dataset.apid); if (!a) return;
    b.onclick = e => { const m = e.target.closest('.apmore'); if (m) { const r = m.getBoundingClientRect(); return appMenu(a, r.right - 236, r.bottom + 4); } launchApp(a); };
    b.onkeydown = e => { if (e.target === b && e.key === 'Enter') launchApp(a); };
  });
  if (native) for (const a of list.filter(x => x.kind === 'claude' && x.needThumb)) askThumbs([a]);
}
// the ••• on an app, a right-click or a press and hold: the same menu a chat has (the owner 12-15)
function appMenu(a, x, y, moving, held) {
  ctxClose(); const m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctxm'; const opened = Date.now();
  const it = (k, icon, label, tail = '') => `<button class="cxi" data-k="${esc(k)}">${icon}<span>${esc(label)}</span>${tail}</button>`;
  m.innerHTML = moving
    ? `<button class="cxi cxback" data-k="back">‹ <span>Back</span></button><div class="cxs"></div><div class="cxl">MOVE TO</div>` + [...(AP.sections || []), { id: '', name: 'Other' }].map(s => it('to:' + s.id, MI.folder, s.name, (a.section || '') === s.id ? '<i>✓</i>' : '')).join('')
    : `<div class="cxh"><b>${esc(a.name)}</b></div>${it('open', MI.open, 'Open')}${it('pin', MI.pin, a.pinned ? 'Unpin' : 'Pin to the top')}${it('rename', MI.rename, 'Rename')}${it('move', MI.move, 'Move to section', '<i>›</i>')}${onMac && (a.kind === 'local' || a.kind === 'page') ? it('folder', MI.folder, 'Open its folder') : ''}<div class="cxs"></div>${a.hidden ? it('unhide', MI.done, 'Bring back') : it('archive', MI.archive, 'Hide')}`;
  ctxPlace(m, x, y);
  m.onclick = async e => {
    const k = e.target.closest('.cxi')?.dataset.k; if (!k || (held && Date.now() - opened < 450)) return;
    if (k === 'move') return appMenu(a, x, y, true);
    if (k === 'back') return appMenu(a, x, y);
    ctxClose(); let o = null;
    if (k === 'open') return launchApp(a);
    if (k === 'pin') o = { op: 'pin', on: !a.pinned };
    if (k === 'rename') { const v = prompt('Name it', a.name); if (v === null) return; o = { op: 'rename', name: v }; }
    if (k === 'folder') o = { op: 'folder' };
    if (k === 'archive') o = { op: 'hide' };
    if (k === 'unhide') o = { op: 'hide', on: false };
    if (k.startsWith('to:')) o = { op: 'section', section: k.slice(3) };
    const r = await post('/api/apps', { ...o, id: a.id }); if (r?.error) return toast(r.error, 3000);
    if (k === 'archive') toast('Hidden. The Hidden filter brings it back.', 2500);
    if (k !== 'folder') loadApps();
  };
}
// right-click a page card (or press and hold on the phone): open it, move it to another folder or section, rename, hide (the owner 12-18)
// addresses in separate boxes (the owner 12-18): street, unit, city, state, ZIP, country; chats still read one line
const ADDRF = [['street', 'Street address', 'address-line1'], ['unit', 'Apt, suite or unit', 'address-line2'], ['city', 'City', 'address-level2'], ['state', 'State', 'address-level1'], ['zip', 'ZIP code', 'postal-code'], ['country', 'Country', 'country-name']];
const addrLine = o => [o.street, o.unit, [o.city, [o.state, o.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), o.country].filter(Boolean).join(', ');
function addrParts(x) {
  if (ADDRF.some(([f]) => f in x)) return x;
  const P = String(x.value || '').split(',').map(t => t.trim()).filter(Boolean), o = {};
  if (P.length > 1 && /^(usa?|united states( of america)?|u\.s\.a?\.?)$/i.test(P.at(-1))) o.country = P.pop();
  const sz = P.length > 1 && P.at(-1).match(/^([A-Za-z .]+?)\s+(\d{5}(?:-\d{4})?)$/), zo = !sz && P.length > 1 && P.at(-1).match(/^\d{5}(?:-\d{4})?$/);
  if (sz) { o.state = sz[1]; o.zip = sz[2]; P.pop(); } else if (zo) o.zip = P.pop();
  if (P.length > 1) o.city = P.pop();
  o.street = P.shift() || ''; if (P.length) o.unit = P.join(', ');
  return o;
}
const pageCardAt = t => { const r = t.closest?.('#pages .pcard[data-id], #pages .pgc[data-id], #pages .pgwk[data-id]'); return r && S.pages?.find(x => x.id === r.dataset.id); };
function pageMenu(p, x, y, moving, held) {
  ctxClose(); const m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctxm'; const opened = Date.now();
  const it = (k, icon, label, tail = '') => `<button class="cxi" data-k="${esc(k)}">${icon}<span>${esc(label)}</span>${tail}</button>`;
  const kind = p.kind, sec = pageSec(p).id, ok = movable(p);
  m.innerHTML = moving === 'kind'
    ? `<button class="cxi cxback" data-k="back">‹ <span>Back</span></button><div class="cxs"></div><div class="cxl">MOVE TO FOLDER</div>` + KINDS.filter(k => k.id !== 'links' || kind === 'links' || p.kindWas === 'links').map(k => it('k:' + k.id, `<span class="cxk">${k.icon}</span>`, k.name, kind === k.id ? '<i>✓</i>' : '')).join('')
    : moving === 'sec'
    ? `<button class="cxi cxback" data-k="back">‹ <span>Back</span></button><div class="cxs"></div><div class="cxl">MOVE TO SECTION</div>` + S.sections.map(s => it('s:' + s.id, MI.folder, s.name, sec === s.id ? '<i>✓</i>' : '')).join('')
    : `<div class="cxh"><b>${esc(p.title)}</b></div>${it('open', MI.open, 'Open')}${it('browser', '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/></svg>', 'Open in the browser')}${it('copy', '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/></svg>', 'Copy link')}${p.chatId ? it('chat', MI.chat, 'Open its chat') : ''}`
      + (ok ? `<div class="cxs"></div>${it('kind', MI.move, 'Move to folder', '<i>›</i>')}${it('sec', MI.move, 'Move to section', '<i>›</i>')}${it('rename', MI.rename, 'Rename')}` : '')
      + `<div class="cxs"></div>${p.hidden ? it('unhide', MI.done, 'Bring back') : it('hide', MI.archive, 'Hide')}`;
  ctxPlace(m, x, y);
  m.onclick = async e => {
    const k = e.target.closest('.cxi')?.dataset.k; if (!k || (held && Date.now() - opened < 450)) return;
    if (k === 'kind' || k === 'sec') return pageMenu(p, x, y, k);
    if (k === 'back') return pageMenu(p, x, y);
    ctxClose();
    if (k === 'open') return openPage(p);
    if (k === 'browser') { if (onMac) await post('/api/openurl', { url: p.url }); else window.open(p.link ? p.url : p.phoneUrl, '_blank', 'noopener'); return; }
    if (k === 'copy') return toast(await hqCopy(p.url) ? 'Link copied' : 'Could not copy');
    if (k === 'chat') return openChat(p.chatId);
    if (k === 'hide') return confirmHide(p);
    if (k === 'unhide') { await post('/api/hidepage', { id: p.id, hide: false }); toast('Back on your Pages'); return loadPages(); }
    if (k === 'rename') { const t = prompt('Rename page', p.title); if (t && t.trim()) { await post('/api/page/rename', { id: p.id, title: t.trim() }); await loadPages(); toast('Renamed'); } return; }
    // the same move the Move pill makes: '' means back to where the page started
    const toK = k.startsWith('k:') ? k.slice(2) : kind, toS = k.startsWith('s:') ? k.slice(2) : sec;
    if (toK === kind && toS === sec) return;
    const r = await post('/api/page/move', { id: p.id, kind: toK === (p.kindWas || p.kind) ? '' : toK, sec: toS === pageSec({ ...p, sec: '' }).id ? '' : toS }).catch(() => null);
    if (!r?.ok) return toast('Could not move it', 2500);
    await loadPages(); toast(`Moved to ${k.startsWith('k:') ? KINDS.find(x => x.id === toK)?.name || toK : S.sections.find(x => x.id === toS)?.name || toS}`);
  };
}
const appAt = t => { const r = t.closest?.('.apcard'); return r && AP?.apps.find(x => x.id === r.dataset.apid); };
// the Mac app keeps claude.ai covers current by itself: a minute after it opens, then every 6 hours
async function coverPass() {
  const r = await fetch('/api/apps').then(r => r.json()).catch(() => null);
  for (const a of (r?.apps || []).filter(x => x.kind === 'claude' && x.needThumb && !x.hidden)) { thumbAsked.delete(a.id + a.at); askThumbs([a]); }
}
if (native) { setTimeout(coverPass, 60e3); setInterval(coverPass, 6 * 3600e3); }
// one tap on an app: a link opens, a Mac app starts (the Apps screen and a chat's ••• sheet both use this)
async function launchApp(a) {
  if (a.kind === 'page') { if (!onMac) return toast('Pages on the Mac open on the Mac itself.', 2500); const r = await post('/api/apps', { op: 'start', id: a.id }); if (r.error) toast(r.error, 3000); return loadApps(); }
  if (a.kind !== 'local') { post('/api/apps', { op: 'used', id: a.id }); if (onMac) await post('/api/openurl', { url: a.url }); else window.open(a.url, '_blank', 'noopener'); return; }
  if (!onMac) return toast('Mac apps open on the Mac itself.', 2500);
  if (!a.running) toast(a.launcher ? `Starting ${a.name}…` : `${a.name} isn't running. Opening its folder.`, 3000);
  const r = await post('/api/apps', { op: 'start', id: a.id });
  if (r.error) return toast(r.error, 3000);
  if (r.url) await post('/api/openurl', { url: r.url });
  if (r.slow) toast('Still starting. Give it a few seconds, then reload the page.', 4000);
  loadApps();
}

// ---------- tools: the apps, sites, folders and files you work in, keys, and connections ----------
const TNI = { tools: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/></svg>', keys: '<svg viewBox="0 0 24 24"><circle cx="15.5" cy="8.5" r="4.5"/><path d="M12 12l-8 8M7 17l2.5 2.5"/></svg>', connections: '<svg viewBox="0 0 24 24"><path d="M9 7V3M15 7V3M6 7h12v4a6 6 0 0 1-12 0zM12 17v4"/></svg>' };
// the usual starts of keys, so a pasted one names itself
const KEYLOOK = [[/^sk-ant-/, 'ANTHROPIC_API_KEY'], [/^sk-(proj-|[A-Za-z0-9])/, 'OPENAI_API_KEY'], [/^(ghp_|gho_|github_pat_)/, 'GITHUB_TOKEN'], [/^(sk|rk)_(live|test)_/, 'STRIPE_SECRET_KEY'], [/^AIza/, 'GOOGLE_API_KEY'], [/^xox[abp]-/, 'SLACK_TOKEN'], [/^shp(at|ss|ca)_/, 'SHOPIFY_TOKEN'], [/^re_/, 'RESEND_API_KEY'], [/^EAA/, 'META_ACCESS_TOKEN'], [/^(secret_|ntn_)/, 'NOTION_TOKEN'], [/^hf_/, 'HF_TOKEN'], [/^r8_/, 'REPLICATE_API_TOKEN']];
const keyNice = k => k.label || k.name.replace(/_(API_KEY|SECRET_KEY|ACCESS_TOKEN|API_TOKEN|TOKEN|KEY|SECRET)$/, '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
var KELSE = []; // keys the chats saved in the Keychain or an app's own settings: shown, never read (the owner 12-19)
function renderKeys(el) {
  const head = `<div class="skhead"><h2>YOUR KEYS<small>Kept in this Mac's Keychain. Only the last 4 ever show.</small></h2><button class="pill" id="kchk">Check all</button></div>`;
  if (!KEYS) { el.innerHTML = head + '<p class="sub2">Loading…</p>'; return; }
  if (KEYS === 'phone') { el.innerHTML = head.replace(/<button.*<\/button>/, '') + '<div class="tempty"><b>Keys stay on the Mac.</b><p>Open HQ there to see or add them.</p></div>'; return; }
  if (!S.sections.some(x => x.id === keySec)) keySec = secOf(sec)?.id || S.sections[0]?.id || '';
  const of = sc => KEYS.filter(k => k.scope === sc), G = of('global'), mine = of(keySec), name = S.sections.find(x => x.id === keySec)?.name || '';
  const word = k => k.works === true ? '<span class="tst ok">● Works</span>' : k.works === false ? `<span class="tst bad">● ${esc(k.note || 'Refused')}</span>` : `<span class="tst">● ${k.checkedAt ? esc(k.note || 'No free check') : 'Not checked'}</span>`;
  const add = sc => `<form class="kadd" data-sc="${esc(sc)}" autocomplete="off"><input class="kv" type="password" autocomplete="new-password" placeholder="Paste a key for ${sc === 'global' ? 'every chat' : esc(name)}"><input class="kn" placeholder="Name, like OPENAI_API_KEY" autocapitalize="characters" spellcheck="false"><button class="sbtn p">Save</button></form>`;
  const tbl = l => l.length ? `<div class="ktbl"><div class="kr kh"><span>KEY</span><span>CHATS CALL IT</span><span>ENDS</span><span>WORKS?</span><span>LAST CHECK</span><span></span></div>${l.map(k => `<div class="kr"><span class="kk"><i class="tini">${esc(keyNice(k).slice(0, 2))}</i>${esc(keyNice(k))}</span><code>${esc(k.name)}</code><span>•••• ${esc(k.last4)}</span>${word(k)}<span class="sub2">${k.checkedAt ? (ago(k.checkedAt) === 'now' ? 'Just now' : ago(k.checkedAt) + ' ago') : 'Tried when a chat uses it'}</span><button class="tx" data-kx="${esc(k.name)}" data-ks="${esc(k.scope)}" title="Remove">×</button></div>`).join('')}</div>` : '';
  const els = sc => KELSE.filter(k => k.scope === sc), cnt = sc => of(sc).length + els(sc).length;
  const other = sc => els(sc).length ? `<div class="kelse"><h5>Also saved on this Mac</h5>${els(sc).map(k => `<div class="ker"><i class="tini">${esc(k.name.slice(0, 2))}</i><div><b>${esc(k.name)}</b><span>${esc(k.use || '')}</span></div><em>${esc(k.where)}${k.at ? ' · ' + new Date(k.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(new Date(k.at).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : ''}</em></div>`).join('')}</div>` : '';
  const none = (sc, t) => els(sc).length ? '' : `<p class="sub2">${t}</p>`;
  if (isPhone()) { const works = KEYS.filter(k => k.works === true).length, ro = !onMac;
    const chip = k => `<div class="kchip"><i class="tini">${esc(keyNice(k).slice(0, 2))}</i><div><b>${esc(keyNice(k))}</b><span>${esc(k.name)} · •••• ${esc(k.last4)}</span></div>${word(k)}${ro ? '' : `<button class="tx" data-kx="${esc(k.name)}" data-ks="${esc(k.scope)}">×</button>`}</div>`;
    el.innerHTML = `<div class="ksum"><span><b>${KEYS.length + KELSE.length}</b> key${KEYS.length + KELSE.length === 1 ? '' : 's'}${KEYS.length ? ` &nbsp;<b>${works}</b> work` : ''}</span>${ro ? '' : '<button class="pill" id="kchk">Check all</button>'}</div>
      <div class="kbox"><h4>🌐 GLOBAL <em>every chat can use these</em></h4><div class="kchips">${G.map(chip).join('') || none('global', 'No global keys yet.')}</div>${other('global')}${ro ? '' : add('global')}</div>
      <div class="ktabs ph">${S.sections.map(x => `<button data-ks2="${esc(x.id)}" class="${x.id === keySec ? 'on' : ''}">${esc(x.name)} <b>${cnt(x.id)}</b></button>`).join('')}</div>
      <div class="kbox"><h4>${esc(name.toUpperCase())} <em>only ${esc(name)} chats get these</em></h4><div class="kchips">${mine.map(chip).join('') || none(keySec, `No ${esc(name)} keys yet.`)}</div>${other(keySec)}${ro ? '<p class="sub2 kro">To add or remove a key, use HQ on the Mac. Keys never travel to the phone.</p>' : add(keySec)}</div>`;
  } else
  el.innerHTML = head + `<div class="kbox"><h4>🌐 GLOBAL <em>every chat can use these</em></h4>${add('global')}${tbl(G) || none('global', 'No global keys yet.')}${other('global')}</div>
    <div class="ktabs">${S.sections.map(x => `<button data-ks2="${esc(x.id)}" class="${x.id === keySec ? 'on' : ''}">${esc(x.name)} <b>${cnt(x.id)}</b></button>`).join('')}</div>
    <div class="kbox"><h4>${esc(name.toUpperCase())} <em>only ${esc(name)} chats get these</em></h4>${add(keySec)}${tbl(mine) || none(keySec, `No ${esc(name)} keys yet.`)}${other(keySec)}</div>`;
  el.querySelectorAll('[data-ks2]').forEach(b => b.onclick = () => { keySec = b.dataset.ks2; renderKeys(el); });
  el.querySelector('#kchk') && (el.querySelector('#kchk').onclick = async e => { e.target.disabled = true; e.target.textContent = 'Checking…'; const r = await post('/api/keys', { op: 'check' }); if (r.keys) KEYS = r.keys; renderKeys(el); });
  el.querySelectorAll('.kadd').forEach(fm => { const v = fm.querySelector('.kv'), n = fm.querySelector('.kn');
    v.oninput = () => { if (!n.value || n.dataset.auto) { const hit = KEYLOOK.find(x => x[0].test(v.value.trim())); n.value = hit ? hit[1] : ''; n.dataset.auto = '1'; } };
    n.oninput = () => { delete n.dataset.auto; };
    fm.onsubmit = async e => { e.preventDefault(); if (!v.value.trim()) return toast('Paste the key first.', 2200); if (!n.value.trim()) { n.focus(); return toast('Give it a name, so chats know what it is.', 2600); }
      const up = n.value.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_'); if (KEYS.some(k => k.name === up && k.scope === fm.dataset.sc) && !await sure(`Replace the ${up} you already have here?`, 'Replace')) return;
      const r = await post('/api/keys', { op: 'add', name: n.value, value: v.value, scope: fm.dataset.sc }); v.value = ''; if (r.error) return toast(r.error, 3200); KEYS = r.keys; toast('Saved to the Keychain. Chats get it the next time they start.', 2600); renderKeys(el); }; });
  el.querySelectorAll('[data-kx]').forEach(b => b.onclick = async () => { if (!await sure(`Remove ${b.dataset.kx} from the Keychain? Chats that use it stop working with it.`, 'Remove')) return; const r = await post('/api/keys', { op: 'remove', name: b.dataset.kx, scope: b.dataset.ks }); if (r.error) return toast(r.error, 3000); KEYS = r.keys; renderKeys(el); });
}
async function loadConn(fresh) { const r = await fetch('/api/connect' + (fresh ? '?fresh=1' : '')).then(x => x.json()).catch(() => ({ error: 'Could not reach Claude. Try Refresh.', connectors: [], plugins: [], servers: [] })); CXN = r; if (view === 'tools' && toolTab === 'connections') renderTools(); if (view === 'settings' && setPane === 'permissions') renderSettings(); }
async function connOp(body, busy, ok) { if (cxBusy) return; cxBusy = busy; renderTools(); const r = await post('/api/connect', body); cxBusy = ''; if (r.error) toast(r.error, 4200); else { CXN = r; if (ok) toast(ok, 2800); } renderTools(); }
function renderConn(el) {
  const head = `<div class="skhead"><h2>CONNECTIONS<small>What your chats can reach: accounts, plugins and your own servers</small></h2><button class="pill" id="cref">${CXN ? 'Refresh' : 'Checking…'}</button></div>`;
  if (!CXN) { el.innerHTML = isPhone() ? '<div class="cxskel"><i></i><b></b><b></b><b></b><b></b></div>' : head + '<p class="sub2">Asking Claude what is connected. This takes a few seconds.</p>'; return; }
  const ph = !onMac, C = CXN.connectors, P = CXN.plugins, M = CXN.servers;
  const SW = { on: '<span class="tst ok">● Connected</span>', signin: '<span class="tst ask need">● Needs sign-in</span>', bad: '<span class="tst bad">● Not answering</span>' };
  const r = (ic, n, sub, right) => `<div class="tool"><span class="tini">${ic}</span><div class="tmain"><div class="tname">${esc(n)}</div><div class="tnote">${sub}</div></div>${right}</div>`;
  const web = `<button class="pill" data-cweb>Open claude.ai</button>`;
  const LG = n => { const h = [...n].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7); return logoImg(n, 'cxlogo', `<span class="cxlogo" style="--h:${h % 360}">${esc(n.replace(/[^A-Za-z0-9]/g, '').slice(0, 1).toUpperCase())}</span>`); };
  const SL = { on: '<span class="cxs ok">Connected</span>', signin: '<span class="cxs ask">Needs sign-in</span>', bad: '<span class="cxs bad">Not answering</span>' };
  const cat = (CXN.catalog || []).map(x => r(LG(x.name), x.name, '<span class="cxs">Not added</span>', cxBusy === x.id ? '<span class="sub2">Adding…</span>' : `<button class="sbtn p cxgo" data-cadd="${esc(x.id)}">Connect</button>`)).join('');
  const body = cxTab === 'connectors' ? (isPhone() ? C.map(x => r(LG(x.name), x.name, SL[x.status] || '', '')).join('') + cat
      : (C.map(x => r('🔗', x.name, 'From your Claude account', SW[x.status] + (x.status === 'on' ? '' : `<button class="pill" data-cweb>Sign in</button>`))).join('') || '<p class="sub2">No connectors found on your Claude account.</p>') + (cat ? `<h3 class="cxsub">MORE YOU CAN CONNECT</h3>${cat}` : ''))
    : cxTab === 'plugins' ? P.map(x => r('🧩', x.name, esc((x.synced ? 'synced from claude.ai' : x.from) + (x.version ? ' · ' + x.version : '')), cxBusy === x.id ? '<span class="sub2">Working…</span>' : `<span class="tst ${x.on ? 'ok' : ''}">● ${x.on ? 'On' : 'Off'}</span>${ph ? '' : `<label class="tg"><input type="checkbox" data-pt="${esc(x.id)}" ${x.on ? 'checked' : ''}><i></i></label>${x.synced ? '' : `<button class="pill" data-pu="${esc(x.id)}">Uninstall</button>`}`}`)).join('') || '<p class="sub2">No plugins yet.</p>'
    : M.map(x => r('🛠', x.name.replace(/^plugin:(.+?):(.+)$/, (_, a, b) => b.replace(/\b\w/g, z => z.toUpperCase())), x.name.startsWith('plugin:') ? `Comes with the ${esc(x.name.split(':')[1].replace(/-/g, ' '))} plugin` : x.where === 'web' ? 'A web server' : 'Runs on this Mac', SW[x.status] + (x.removable && !ph ? `<button class="tx" data-mx="${esc(x.name)}" title="Remove">×</button>` : ''))).join('') || '<p class="sub2">None yet.</p>';
  const side = ph ? '<div class="tcard"><p class="sub2">Change these from HQ on the Mac.</p></div>' : cxTab === 'connectors' ? `<div class="tcard"><h4>+ ADD A CONNECTOR</h4><p class="sub2">Gmail, Drive, Notion and the rest connect to your Claude account, and every chat gets them.</p>${web}</div>`
    : cxTab === 'plugins' ? `<div class="tcard"><h4>🛍 BROWSE PLUGINS</h4><div class="trow"><input id="pq" placeholder="Search plugins" autocomplete="off"></div><p class="sub2" id="pqs">Type what you want it to do, like "figma" or "pdf"</p><div id="pqr"></div></div>`
    : `<div class="tcard"><h4>+ ADD YOUR OWN</h4><div class="trow"><input id="mn" placeholder="Name" autocomplete="off"></div><div class="trow"><input id="mu" placeholder="https:// address" autocomplete="off"><button class="sbtn p" id="madd">Add</button></div><p class="sub2">A tool server (MCP) you run or were given. Only add ones you trust: every chat can use it.</p></div>`;
  el.innerHTML = head + `${CXN.error ? `<p class="sub2 red">${esc(CXN.error)}</p>` : ''}${ph ? '' : `<h3 class="cxsub">SET UP FOR YOUR CHATS</h3><div class="pcxg three">${setupCards()}</div>`}<div class="cxtabs">${[['connectors', '🔗 Connectors', C.length], ['plugins', '🧩 Plugins', P.length], ['own', '🛠 Your own', M.length]].map(([k, n, x]) => `<button data-cx="${k}" class="${cxTab === k ? 'on' : ''}">${n} <b>${x}</b></button>`).join('')}</div><div class="tcols"><div class="tleft">${body}</div><div class="tright">${side}</div></div>`;
  const q = x => el.querySelector(x), qa = x => el.querySelectorAll(x);
  q('#cref').onclick = e => { e.target.textContent = 'Checking…'; loadConn(true); };
  qa('[data-setup]').forEach(b => b.onclick = () => startSetup(b.dataset.setup));
  qa('[data-cx]').forEach(b => b.onclick = () => { cxTab = b.dataset.cx; renderConn(el); });
  qa('[data-cweb]').forEach(b => b.onclick = () => post('/api/openurl', { url: 'https://claude.ai/settings/connectors' }));
  qa('[data-cadd]').forEach(b => b.onclick = () => { const x = CXN.catalog.find(c => c.id === b.dataset.cadd); connOp({ op: 'mcpadd', name: x.id, url: x.url }, x.id, `${x.name} added for every chat. The first chat that uses it asks you to sign in.`); });
  qa('[data-pt]').forEach(b => b.onchange = () => connOp({ op: b.checked ? 'enable' : 'disable', id: b.dataset.pt }, b.dataset.pt, (b.checked ? 'On' : 'Off') + ' for every new chat.'));
  qa('[data-pu]').forEach(b => b.onclick = async () => { if (await sure(`Uninstall ${P.find(x => x.id === b.dataset.pu)?.name}? Chats stop having it.`, 'Uninstall')) connOp({ op: 'uninstall', id: b.dataset.pu }, b.dataset.pu, 'Uninstalled.'); });
  qa('[data-mx]').forEach(b => b.onclick = async () => { if (await sure(`Remove ${b.dataset.mx}? Chats stop being able to reach it.`, 'Remove')) connOp({ op: 'mcpremove', name: b.dataset.mx }, b.dataset.mx, 'Removed.'); });
  q('#madd') && (q('#madd').onclick = () => connOp({ op: 'mcpadd', name: q('#mn').value, url: q('#mu').value }, 'mcp', 'Added. New chats can reach it.'));
  const pq = q('#pq'); if (pq) { let t = 0; pq.oninput = () => { clearTimeout(t); t = setTimeout(async () => { const v = pq.value.trim(); if (v.length < 2) { q('#pqr').innerHTML = ''; return; } q('#pqs').textContent = 'Searching…'; const l = (await fetch('/api/connect/browse?q=' + encodeURIComponent(v)).then(x => x.json()).catch(() => ({}))).list || []; if (pq.value.trim() !== v || !el.contains(pq)) return;
    q('#pqs').textContent = l.length ? 'Plugins are code made by others. Install ones you trust.' : 'Nothing found.'; q('#pqr').innerHTML = l.map(x => `<div class="pqi"><b>${esc(x.name)}</b><p>${esc(x.description)}</p><span>${esc(x.from)} · ${x.installs.toLocaleString()} installs</span>${P.some(y => y.id === x.id) ? '<em>Installed</em>' : `<button class="pill" data-pi="${esc(x.id)}">Install</button>`}</div>`).join('');
    qa('[data-pi]').forEach(b => b.onclick = async () => { if (await sure(`Install ${l.find(x => x.id === b.dataset.pi)?.name}? It's code made by someone else, and every new chat will have it.`, 'Install')) connOp({ op: 'install', id: b.dataset.pi }, b.dataset.pi, 'Installed. New chats have it.'); }); }, 350); }; }
}
let TO = null;
// real company logos (the owner Dec 14): files in web/logos, taken from the company's own app or site. A missing file falls back to the letter tile.
const LOGOS = [[/gmail/i, 'gmail'], [/^texts?$|imessage|messages/i, 'messages'], [/plaid|bank/i, 'plaid'], [/google calendar/i, 'gcalendar'], [/google docs/i, 'gdocs'], [/google drive/i, 'gdrive'], [/google sheets/i, 'gsheets'], [/google slides/i, 'gslides'], [/canva/i, 'canva'], [/figma/i, 'figma'], [/fireflies/i, 'fireflies'], [/higgs/i, 'higgsfield'], [/^make\b/i, 'make'], [/notion/i, 'notion'], [/shopify/i, 'shopify'], [/stripe/i, 'stripe'], [/sentry/i, 'sentry'], [/asana/i, 'asana'], [/jira|confluence|atlassian/i, 'atlassian'], [/slack/i, 'slack'], [/granola/i, 'granola'], [/hugging/i, 'huggingface'], [/context7/i, 'context7'], [/gong/i, 'gong'], [/\bbox\b/i, 'box'], [/linear/i, 'linear'], [/microsoft|outlook/i, 'outlook'], [/teams/i, 'teams'], [/chrome/i, 'chrome'], [/spotify/i, 'spotify'], [/zoom/i, 'zoom'], [/blender/i, 'blender'], [/claude/i, 'claude']];
const logoOf = n => (LOGOS.find(([r]) => r.test(String(n))) || [])[1];
const logoImg = (n, cls, letter) => { const f = logoOf(n); return f ? `<span class="${cls} lgimg"><img src="/logos/${f}.png" alt="" onerror="this.parentNode.outerHTML=this.parentNode.dataset.fb" data-x></span>`.replace('data-x', '').replace(`class="${cls} lgimg"`, `class="${cls} lgimg" data-fb="${esc(letter).replace(/"/g, '&quot;')}"`) : letter; };
const SETUPS = [
  ['gmail', 'Gmail', '✉️', 'Chats read and draft your email', 'Set up Gmail for my HQ chats. First check whether the Gmail connector is already on my Claude account. If it is not, walk me through turning it on at claude.ai/settings/connectors, one step at a time, and wait for me after each step. Then read the subject lines of my 3 newest emails to prove it works. Never send, delete or label anything.'],
  ['texts', 'Texts', '💬', 'Chats read your iMessages on this Mac', 'Set up text reading for my HQ chats, read only, on this Mac. Check whether my Messages history (~/Library/Messages/chat.db) can be read. If it cannot, walk me through giving HQ Full Disk Access in System Settings, one step at a time, and wait for me after each step. Then show me who my 3 latest texts are from to prove it works. Never send a text.'],
  ['plaid', 'Bank accounts', '🏦', 'Balances and spending, read only (Plaid)', 'Set up my bank accounts in HQ with Plaid, read only. Go one step at a time and wait for me after each: 1) I make a free Plaid account and pick the free Trial plan (no card needed); 2) I paste the client id and secret myself in Settings > Tools & connections > Keys, never in this chat; 3) build a small page on this Mac where I connect my banks; 4) a sync that saves balances and transactions to a file on this Mac only. Tell me about any cost before it happens. Never move money.'],
];
const setupCards = () => SETUPS.map(([k, n, ic, d]) => { const on = k === 'gmail' ? CXN?.connectors?.some(x => /gmail/i.test(x.name) && x.status === 'on') : !!CXN?.local?.[k]; return `<div class="pcx">${logoImg(n === 'Texts' ? 'messages' : n, 'pcxi', `<span class="pcxi">${ic}</span>`)}<b>${n}</b><span>${d}</span>${on ? '<em class="cxs ok">Connected</em>' : `<button class="sbtn p" data-setup="${k}">Set it up</button>`}</div>`; }).join('');
// a setup chat starts under the manager who owns that kind of work, so it shows in the chat list (it sat in the CEO's spot, where only the CEO shows; the owner 12-18)
const SETUP_HOME = { plaid: 'money', gmail: 'system', texts: 'system' };
async function startSetup(k) { const x = SETUPS.find(s => s[0] === k); if (!x) return; const r = await post('/api/new', { text: x[4], project: SETUP_HOME[k] }); if (r.chat) { toast(`Started a chat to set up ${x[1]}. It walks you through it.`, 3200); openChat(r.chat.id); } else toast(r.error || 'Could not start the chat', 3000); }
const askChat = t => t.askedBy && S.chats.find(c => clean(c.title) === t.askedBy);
let toolTab = 'tools', KEYS = null, keySec = '', CXN = null, cxTab = 'connectors', cxFound = null, cxBusy = '';
async function loadTools() { if (toolTab === 'keys') { const r = await fetch('/api/keys'); const j = r.ok ? await r.json() : null; KEYS = j ? j.keys : 'phone'; KELSE = j?.elsewhere || []; } if (toolTab === 'connections' && !CXN) loadConn(); TO = await fetch('/api/tools').then(r => r.json()).catch(() => null); renderTools(); }
function toolDrop() {
  const TDN = { tools: 'Tools', keys: 'Keys', connections: 'Connections' }, CHEV = '<svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg>';
  let b = $('#tdrop'); const on = isPhone() && view === 'tools';
  if (!b) { b = document.createElement('button'); b.id = 'tdrop'; $('#top').appendChild(b);
    b.onclick = e => { e.stopPropagation(); const old = $('#tdmenu'); if (old) { old.remove(); b.classList.remove('open'); return; } b.classList.add('open');
      const m = document.createElement('div'); m.id = 'tdmenu'; m.innerHTML = Object.entries(TDN).map(([k, n]) => `<button data-td="${k}">${n}${k === toolTab ? '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : ''}</button>`).join('');
      document.body.appendChild(m); const r = b.getBoundingClientRect(); m.style.top = r.bottom + 6 + 'px'; m.style.right = innerWidth - r.right + 'px';
      const close = () => { m.remove(); b.classList.remove('open'); document.removeEventListener('click', close); };
      m.onclick = ev => { const x = ev.target.closest('[data-td]'); if (x) go(x.dataset.td === 'tools' ? '#/tools' : '#/tools/' + x.dataset.td); };
      setTimeout(() => document.addEventListener('click', close), 0); };
  }
  b.hidden = !on; if (on) b.innerHTML = `${TDN[toolTab] || 'Tools'}${CHEV}`;
}
function renderTools() {
  toolDrop();
  const root = $('#tools'); if (!TO) { root.innerHTML = '<p class="sub2">Loading…</p>'; return; }
  root.innerHTML = `<div class="tshell"><nav class="tnav">${[['tools', 'Tools', TO.tools.length], ['keys', 'Keys', ''], ['connections', 'Connections', '']].map(([k, n, x]) => `<button data-tt="${k}" class="${toolTab === k ? 'on' : ''}">${TNI[k]}<span>${n}</span>${x ? `<b>${x}</b>` : ''}</button>`).join('')}</nav><div class="tbody"></div></div>`;
  root.querySelectorAll('[data-tt]').forEach(b => b.onclick = () => go(b.dataset.tt === 'tools' ? '#/tools' : '#/tools/' + b.dataset.tt));
  const el = root.querySelector('.tbody');
  if (toolTab === 'keys') return renderKeys(el); if (toolTab === 'connections') return renderConn(el);
  const T = TO.tools, ready = T.filter(t => t.status === 'ready'), ask = T.filter(t => t.status === 'ask'), step = ask.filter(t => t.askedAt), fresh = ask.filter(t => !t.askedAt), miss = T.filter(t => t.status === 'missing');
  const ini = n => esc(n.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '•');
  const ico = t => t.kind === 'app' ? '▭' : t.kind === 'folder' ? '📁' : t.kind === 'file' ? '📄' : '🌐';
  const st = t => ({ ready: '<span class="tst ok">● Ready</span>', ask: `<button class="tst ask${t.askedAt ? ' need' : ''}" data-tallow="${esc(t.id)}" title="Let chats use it without asking">${t.askedAt ? '● Needs your OK · Allow' : '○ Not used yet · Allow'}</button>`, missing: '<span class="tst bad">● Not found</span>' })[t.status];
  const KW = t => ({ app: 'An app on this computer', folder: 'A folder on this computer', file: 'A file on this computer' }[t.kind] || 'In your Chrome');
  const row = t => `<div class="tool" data-tid="${esc(t.id)}" data-kw="${esc(KW(t))}"><span class="tini">${ini(t.name)}</span><div class="tmain"><div class="tname">${esc(t.name)}</div><div class="tnote" data-tnote="${esc(t.id)}" data-kw="${esc(KW(t))}" title="Click to edit what it's for">${t.askedAt && t.status === 'ask' ? esc((t.askedBy || 'A chat') + ' asked ' + dayWord(t.askedAt).toLowerCase()) : esc(t.note || (t.addedAt ? (t.auto ? 'Found on this Mac ' : 'Added ') + dayWord(t.addedAt).toLowerCase() : 'Add a note'))}</div></div>
    <div class="thow">${ico(t)} ${esc(t.how)}${t.url ? ` <a href="#" data-turl="${esc(t.url)}">open</a>` : ''}</div>${st(t)}${t.askedAt && t.status === 'ask' && askChat(t) ? `<button class="pill" data-topen="${esc(askChat(t).id)}">Open chat</button>` : ''}<button class="tx" data-trm="${esc(t.id)}" title="Remove">×</button></div>`;
  const grp = (name, l, tip) => l.length ? `<div class="tgrp"><h3>${name} <span>${l.length}</span>${tip ? `<em>${tip}</em>` : ''}</h3>${l.map(row).join('')}</div>` : '';
  const pct = T.length ? Math.round(ready.length / T.length * 100) : 0;
  const ph = isPhone(), groups = T.length ? grp('READY', ready) + grp('NEEDS ONE STEP', step, ph ? '' : 'A chat asked. One tap.') + grp('NOT USED YET', fresh, ph ? '' : 'Each one asks the first time a chat needs it.') + grp('NOT FOUND', miss, ph ? '' : 'Moved or deleted. Remove it or add it again.')
    : '<div class="tempty"><b>No tools yet.</b><p>Add the apps, sites and folders you work in. Every chat sees this list, so it knows to open Final Cut instead of guessing, or to use your Instagram in Chrome.</p></div>';
  if (ph) el.innerHTML = `${T.length ? `<div class="tmeter ph"><b>${ready.length} OF ${T.length}</b> ready<i><u style="width:${pct}%"></u></i></div>` : ''}${groups}
    <div class="tcard tadd"><h4>+ ADD ONE</h4><div class="trow"><input id="tadd" placeholder="A tool, site or app" autocomplete="off"><button class="sbtn" id="taddb">Add</button></div>
      <div class="trow tpick"><button class="pill" id="tfold"><svg viewBox="0 0 24 24"><path d="M3 7h6l2 2h10v10H3z"/></svg>A folder</button><button class="pill" id="tfile"><svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/></svg>A file</button></div></div>`;
  else el.innerHTML = `<div class="skhead"><h2>YOUR TOOLS<small>What you work in, and how your chats reach each one</small></h2><button class="pill" id="tref">Refresh</button></div>
    <div class="tcols"><div class="tleft">
      ${T.length ? grp('READY', ready) + grp('NEEDS ONE STEP', step, 'A chat asked. One tap.') + grp('NOT USED YET', fresh, 'Each one asks the first time a chat needs it.') + grp('NOT FOUND', miss, 'Moved or deleted. Remove it or add it again.')
        : '<div class="tempty"><b>No tools yet.</b><p>Add the apps, sites and folders you work in. Every chat sees this list, so it knows to open Final Cut instead of guessing, or to use your Instagram in Chrome.</p></div>'}
    </div><div class="tright">
      ${T.length ? `<div class="tmeter"><b>${ready.length} OF ${T.length}</b> ready<i><u style="width:${pct}%"></u></i></div>` : ''}
      <div class="tcard"><h4>+ ADD ONE</h4><div class="trow"><input id="tadd" placeholder="A tool, site or app" autocomplete="off"><button class="sbtn" id="taddb">Add</button></div>
        ${isPhone() ? '' : '<div class="trow"><button class="pill" id="tfold">📁 A folder</button><button class="pill" id="tfile">📄 A file</button></div>'}
        ${TO.suggestions.length ? `<p class="sub2">On your Mac:</p><div class="tsug">${TO.suggestions.map(n => `<button class="pill" data-tsug="${esc(n)}">+ ${esc(n)}</button>`).join('')}</div>` : ''}
        ${ask.length && !TO.chrome ? '<p class="sub2 red">Sites need <a href="#/settings/permissions">Use Chrome</a> turned on in Settings.</p>' : ''}</div>
      <div class="tcard"><h4>WHAT EVERY CHAT READS</h4><p class="sub2">Chats use these first, and ask you with a card when one isn't ready.</p>
        <ul class="tread">${T.map(t => `<li><b>${esc(t.name)}</b> · ${esc(t.how[0].toLowerCase() + t.how.slice(1))} · <span class="${t.status === 'ready' ? 'ok' : t.status === 'ask' ? 'ask' : 'bad'}">${t.status === 'ready' ? 'ready' : t.status === 'ask' ? 'ask first' : 'not found'}</span></li>`).join('') || '<li class="sub2">Nothing yet.</li>'}</ul>
        <p class="sub2">Names and places only: never a password or a key. Keys go in <a href="#/tools/keys">Keys</a>. Folders you add here open up to every chat.</p></div>
    </div></div>`;
  const q = s => el.querySelector(s), qa = s => el.querySelectorAll(s);
  const done = (r, msg) => { if (r.error) { toast(r.error, 3000); return false; } if (msg) toast(msg, 2200); loadTools(); return true; };
  const add = async text => { if (!text.trim()) return; const r = await post('/api/tools', { op: 'add', text }); done(r, r.tool && `Added ${r.tool.name}: ${r.tool.how.toLowerCase()}`); };
  q('#tref') && (q('#tref').onclick = loadTools);
  q('#taddb').onclick = () => add(q('#tadd').value);
  q('#tadd').onkeydown = e => { if (e.key === 'Enter') add(e.target.value); };
  qa('[data-tsug]').forEach(b => b.onclick = () => add(b.dataset.tsug));
  [['#tfold', 'folder'], ['#tfile', 'file']].forEach(([id, kind]) => q(id) && (q(id).onclick = async () => { toast(onMac ? 'Pick it in the window that opened…' : 'Pick it on the Mac, in the window that opened there.', 4000); const r = await post('/api/tools', { op: 'pick', kind }); if (r.error === 'Nothing picked.') return; done(r, r.tool && `Added ${r.tool.name}`); }));
  qa('[data-tallow]').forEach(b => b.onclick = async () => done(await post('/api/tools', { op: 'allow', id: b.dataset.tallow }), 'Chats can use it now without asking.'));
  qa('[data-trm]').forEach(b => b.onclick = async () => { const t = T.find(x => x.id === b.dataset.trm); if (!await sure(`Take ${t?.name} off your tools? Chats stop seeing it.`, 'Take it off')) return; done(await post('/api/tools', { op: 'remove', id: b.dataset.trm })); });
  qa('[data-topen]').forEach(b => b.onclick = () => openChat(b.dataset.topen));
  qa('[data-turl]').forEach(a => a.onclick = e => { e.preventDefault(); post('/api/openurl', { url: a.dataset.turl }); });
  qa('[data-tnote]').forEach(n => n.onclick = async () => { const t = T.find(x => x.id === n.dataset.tnote); const v = prompt(`What is ${t.name} for?`, t.note || ''); if (v === null) return; done(await post('/api/tools', { op: 'note', id: t.id, note: v })); });
}

// ---------- settings ----------
// Every control here saves one setting (data-k) and the server or this window acts on it. Nothing is just for show.
const SETI = {goal:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><path d="M12 12h.01"/>',accounts:'<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.4 3-5 6-5s5.4 1.6 6 5M16 5.5a3 3 0 0 1 0 5.6M18 14.6c1.6.6 2.6 2 3 4.4"/>',chats:'<path d="M4 5h16v11H9l-5 4z"/>',models:'<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>',usage:'<path d="M4 17a8.5 8.5 0 1 1 16 0M12 15l4-5"/>',business:'<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 12h18"/>',team:'<path d="M4 8l4 3 4-6 4 6 4-3-2 10H6z"/>',permissions:'<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/>',apikeys:'<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/>',skillsl:'<path d="M10 4h4v3a2 2 0 1 0 4 0V4h2v16h-6v-3a2 2 0 1 0-4 0v3H4V4h6z"/>',rules:'<path d="M6 3h9l4 4v14H6z"/><path d="M9 13l2 2 4-4"/>',info:'<circle cx="12" cy="8" r="3.6"/><path d="M5 20c.8-4 3.4-6 7-6s6.200 2 7 6"/>',notify:'<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 21h4"/>',look:'<path d="M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.500-2-.7-1.500.3-3 2-3H18a3 3 0 0 0 3-3c0-5.500-4-10-9-10z"/><path d="M7.500 11h.01M10 7.500h.01M14.500 7.500h.01"/>',keys:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/>',phone:'<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>',mac:'<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 20h20"/>',help:'<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.3-1 .9-1 1.700M12 17h.01"/>',updates:'<path d="M20 11a8 8 0 1 0-2 6M20 5v6h-6"/>',privacy:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>'};
const seti = id => `<svg viewBox="0 0 24 24">${SETI[id] || ''}</svg>`;
const SETD = {"goal": "What every chat works toward. Change it when your focus moves.", "accounts": "Every Claude plan your chats run on, and which one goes first", "chats": "A chat's whole life, from its first word to the archive", "models": "Which Claude does what, and how hard it thinks", "usage": "What you have used and when HQ slows down", "business": "What every chat knows about your business", "team": "Your managers and what each one owns", "permissions": "What chats may do on their own, and what always asks you first", "apikeys": "Your tools, keys and connections", "skillsl": "New skills wait here for your yes before any chat uses them", "rules": "Changes to your Claude rules, from how you really use it", "info": "What chats use to fill sign-ups and forms for you. Only on this Mac.", "notify": "What buzzes, when it stays quiet, and the sample of each", "look": "Light or dark, the window behind everything, and how replies look", "keys": "Your groups in the chat list, and the keys that work everywhere", "phone": "Your phone, pairing, and talking to it", "mac": "Online, staying awake, and what macOS lets it do", "help": "Your account and where to get help", "updates": "The version you have, and what came in it", "privacy": "What leaves this Mac and what never does"};
// one tap: colors, light or dark, and what's behind it. Every part can still be changed below.
const THEMES = [['HQ', 'dark', 'original', '#3cc5f7', '#000', '#0a3040'], ['Daylight', 'light', 'original', '#0a84c6', '#fff', '#d5e8f5'], ['Rosé', 'dark', 'original', '#ff7ab6', '#0c0508', '#45162b'], ['Blush', 'light', 'original', '#d6337f', '#fdf5f5', '#f8c9dd'], ['Ultraviolet', 'dark', 'midnight', '#8f6bff', '#070413', '#241a5c'], ['Lagoon', 'dark', 'forest', '#7fd8c8', '#030d0c', '#123f3a'], ['Sunset', 'dark', 'studio', '#ff8a73', '#0f0605', '#4a1f18'], ['Champagne', 'dark', 'original', '#f0d9a0', '#050403', '#37301c'], ['Graphite', 'dark', 'mono', '#cfd6e2', '#0c0d0f', '#34373d'], ['Paper', 'light', 'mono', '#1f2a37', '#f4f1ea', '#d8d8d6']];
const KITD = { original: "HQ's own colors and glass", loya: 'Brighter cyan on slate', studio: 'Warm orange on black', midnight: 'Violet over deep navy', forest: 'Jade green on dark pine', mono: 'Gray and white, no color' };
const card = (title, body, hint = '') => `<section class="lcard"><h4>${title}${hint ? ` <span>${hint}</span>` : ''}</h4>${body}</section>`;
let ST = null, setPane = 'goal', setQ = '', SKL = null, SKL_ASK = false, skq = '', ALW = null;
const PANES = [
  ['WORK', [['goal', 'Goal', '◎', '#ff8a3d', 'goal focus target past section'], ['accounts', 'Claude accounts', '👤', '#5b8cff', 'account plan login'], ['chats', 'Chats', '💬', '#3cc5f7', 'archive squeeze compact folder sort queue message'],
    ['models', 'Models', '✦', '#b18cff', 'model opus sonnet haiku fable effort fast fallback helper thinking style language memory git'], ['usage', 'Usage & limits', '◔', '#3ddc84', 'usage limit warn running cap ring'],
    ['business', 'Your business', '▣', '#f5b343', 'business voice hours north star focus bottleneck sections'], ['team', 'Team & seats', '👥', '#ff7ab6', 'team seats org chart owners'],
    ['permissions', 'Permissions', '⛨', '#ff5257', 'permissions access stops money sending posting deleting tools browser pages files folders rules connections skills'], ['apikeys', 'Tools & connections', '🔑', '#ffad5c', 'tools connections api keys keychain plaid bank gmail email texts messages connectors plugins'],
    ['skillsl', 'Skills', '⧉', '#4ade80', 'skills new wait yes'], ['rules', 'Rules check-up', '✓', '#2b7fd8', 'rules claude.md check monthly']]],
  ['YOU', [['info', 'Information', 'ℹ︎', '#5b8cff', 'profile name phone email address business ein'], ['notify', 'Notifications', '🔔', '#ff5257', 'notifications banner quiet hours buzz recap'],
    ['look', 'Look', '◐', '#b18cff', 'look mode light dark glass theme kit color font text icons spacing animations clock replies section'], ['keys', 'Sidebar & keys', '⌘', '#3cc5f7', 'sidebar rail sort launch width send return keys pinned unread counts'],
    ['phone', 'Phone & voice', '📱', '#3ddc84', 'phone voice dictation tabs pair qr']]],
  ['THIS MAC', [['mac', 'This Mac', '🖥', '#8c96a0', 'mac awake login name disk running'], ['help', 'Account & help', '?', '#5b8cff', 'account help'],
    ['updates', 'Updates', '↻', '#3ddc84', 'updates version changes git'], ['privacy', 'Privacy & data', '🔒', '#f5b343', 'privacy export keep chats data']]],
];
const MODEL_INFO = { 'claude-opus-5-5': ['Opus 5.5', 'Smartest. Best for heads and hard work.', 4], 'claude-sonnet-5-5': ['Sonnet 5.5', 'Fast and strong. Good for most jobs.', 3], 'claude-haiku-5-5': ['Haiku 5.5', 'Quickest and lightest. Small jobs.', 1], 'claude-fable-5-2': ['Fable 5.2', 'Newest frontier model. Uses the most.', 5] };
let MWHO = 'head', MMORE = false, ITRIP = false;
const EFFORTS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra'], ['max', 'Max']];
const KITS = [['original', 'Original', ['#000', '#121418', '#3cc5f7']], ['loya', 'LOYA OS', ['#02060a', '#0b1218', '#4fd1ff']], ['studio', 'Studio', ['#000', '#121418', '#ffa36b']], ['midnight', 'Midnight', ['#04061a', '#0d1130', '#8c9cff']], ['forest', 'Forest', ['#020a05', '#0a1610', '#4ade80']], ['mono', 'Mono', ['#000', '#121418', '#e9ecef']]];
const PALETTES = { ocean: ['#3cc5f7', '#2b7fd8', '#4fd1ff', '#1aa3c9', '#5b8cff', '#2dd4bf', '#86ead4', '#6e56cf'], sunset: ['#ff8a3d', '#ff5257', '#f5b343', '#ff7ab6', '#ffad5c', '#ffe629', '#d6409f', '#e54666'], berry: ['#b18cff', '#ff7ab6', '#8c9cff', '#e5484d', '#c084fc', '#d6409f', '#6e56cf', '#e93d82'], forest: ['#3ddc84', '#4ade80', '#22b35f', '#a3e635', '#2dd4bf', '#86ead4', '#ffc53d', '#f76b15'], bluegold: ['#3cc5f7', '#f5b343', '#2b7fd8', '#ffd27a', '#5b8cff', '#7ce2fe', '#ffc53d', '#e5484d'], grays: ['#e9ecef', '#a9b0b8', '#6c737b', '#d9dde2', '#8c96a0', '#5a6168', '#b8bec5', '#7a8088'] };
const H12 = () => PR.clock === '24' ? false : PR.clock === '12' ? true : undefined;
const tm = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: H12() });
const hr = h => new Date(2000, 0, 1, h).toLocaleTimeString('en-US', { hour: 'numeric', hour12: H12() });

async function loadSettings() { ST = await fetch('/api/settings').then(r => r.json()).catch(() => null); if (ST) PR = ST.settings; renderSettings(); }
async function saveSet(patch, quiet) {
  const r = await post('/api/settings', patch);
  if (r.settings) { PR = r.settings; if (ST) ST.settings = r.settings; }
  applyLook(); render();
  if (!quiet) toast(r.changed?.length ? 'Saved' : 'No change');
  return r;
}
// one chat messaged or started another you aren't looking at: a short note with Open (several at once are one note).
// Off unless turned on in Settings, and never on the phone (the owner 12-16: annoying and unneeded)
let moves = [], movesT = 0;
function movedNote(m) {
  if (!PR.moveNotes || isPhone() || document.hidden || (view === 'chats' && (S.current?.id === m.to || S.current?.id === m.from))) return;
  moves.push(m); clearTimeout(movesT);
  movesT = setTimeout(() => {
    const l = moves; moves = []; const last = l[l.length - 1], name = t => splitE(t)[1] || t, from = [...new Set(l.map(x => name(x.fromName)))];
    const who = from.length === 1 ? from[0] : `${from.length} chats`, verb = l.every(x => x.start) ? 'started' : 'messaged';
    toast(`${who} ${verb} ${l.length === 1 ? name(last.toName) : `${l.length} chats`}`, 6000);
    const b = document.createElement('button'); b.textContent = 'Open'; b.onclick = () => { $('#toast').className = ''; openChat(last.to); }; $('#toast').appendChild(b);
  }, 1200);
}
function toast(t, ms = 1400) { let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.onclick = e => { if (!e.target.closest('button')) el.className = ''; }; document.body.appendChild(el); } el.textContent = t; el.className = 'show'; clearTimeout(el._t); el._t = setTimeout(() => el.className = '', ms); }

// apply the Look and the window-wide settings
const sysDark = matchMedia('(prefers-color-scheme: dark)');
function applyLook() {
  const st = PR, h = document.documentElement; if (!st || !st.mode) return;
  const light = st.mode === 'light' || (st.mode === 'system' && !sysDark.matches);
  h.classList.toggle('light', light);
  for (const [k, v] of [['kit', st.kit], ['bg', st.background], ['theme', st.theme], ['font', st.font], ['icons', st.iconWeight], ['space', st.spacing]]) h.dataset[k] = v;
  const reduce = st.reduceMotion === 'on' || (st.reduceMotion === 'device' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  h.dataset.anim = reduce ? 'off' : st.animations;
  if (st.accent && st.accent !== '#3cc5f7') h.style.setProperty('--blue', st.accent); else h.style.removeProperty('--blue');
  h.style.setProperty('--ts', (st.textScale || 100) / 100);
  if (st.pageWidth) h.style.setProperty('--pvw', st.pageWidth + 'px'); else h.style.removeProperty('--pvw');
  h.style.setProperty('--sidew', (st.sideWidth || 470) + 'px');
  h.classList.toggle('nocounts', !st.counts);
  h.classList.toggle('nodots', !st.unreadDots);
  h.classList.toggle('nochips', !st.modelChips);
  h.classList.toggle('uring', !!st.usageRing);
  $('#me')?.setAttribute('data-l', 'B');
  $$('#mnav button').forEach(b => { b.hidden = !(st.phoneTabs || []).includes(b.dataset.m) && !['chats', 'settings'].includes(b.dataset.m); });
  if (speakOn !== !!st.voiceReplies) setSpeak(!!st.voiceReplies, true);
  if (native && st.appName) window.webkit.messageHandlers.hq.postMessage({ cmd: 'title', text: st.appName });
}
sysDark.addEventListener('change', applyLook);
function setRing(u) { if (u?.week) { USE = u; document.documentElement.style.setProperty('--up', Math.round(u.week.utilization * 100)); renderCbar(); } }

// small controls; each carries data-k (the setting) and the value it sets
const tg = k => `<label class="tg"><input type="checkbox" data-k="${k}" ${PR[k] ? 'checked' : ''}><i></i></label>`;
const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-k="${k}" data-v="${esc(v)}" class="${String(PR[k]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const sel = (k, opts) => `<select class="sel" data-k="${k}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(PR[k]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const rng = (k, min, max, step, show) => `<input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${PR[k]}"><b class="rv" data-for="${k}">${show(PR[k])}</b>`;
const r2 = (label, ctl, hint = '') => `<div class="srow"><div><b>${label}</b>${hint ? `<span>${hint}</span>` : ''}</div><div>${ctl}</div></div>`;
const grp = (title, rows) => title ? card(title.toUpperCase(), `<div class="sgroup">${rows.join('')}</div>`) : `<div class="sgroup">${rows.join('')}</div>`;
const locked = list => card('KEPT THIS WAY', lockGrid(list));
const modelOpts = (blank) => (blank ? [['', blank]] : []).concat(ST.models.map(m => [m.id, m.name]));
const kFmt = v => v >= 1e6 ? '1M' : Math.round(v / 1000) + 'K';
const secName = id => S.sections.find(s => s.id === id)?.name || id;

// ---------- settings: rules check-up, sidebar & keys, your business ----------
const EYE = '<svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/></svg>', EYEOFF = '<svg viewBox="0 0 24 24"><path d="M4 4l16 16M9.500 5.900A9 9 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a16 16 0 0 1-3 3.700M6 7.600C3.800 9.300 2.500 12 2.500 12s3.500 6.500 9.500 6.500a9 9 0 0 0 4-.9"/></svg>';
const LOCKI = '<svg viewBox="0 0 24 24"><rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/></svg>', GRIPI = '<i class="grip"></i>';
const rDay = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
let rulesOpen = new Set(), rulesTests = new Set();
let WATCH = [], WATCHED = false;
// what HQ's watch caught: jobs that failed or didn't finish. The CTO chat is told to look and fix; you only see it here.
function watchCard() {
  if (!WATCHED) { WATCHED = true; loadInbox().then(() => { if (view === 'settings' && setPane === 'rules') renderSettings(); }); }
  const L = WATCH.filter(x => Date.now() - (x.createdAt || 0) < 14 * 864e5).sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
  const when = t => new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return card('HQ WATCH', `<p class="sub2">When a job fails or doesn't finish, HQ hands it to the CTO chat to look into and fix. It's listed here so it never lands in Review. Last 14 days.</p>`
    + (L.length ? L.map(x => `<div style="display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 0;border-top:1px solid rgb(var(--fg) / .08)"><div><b>${esc(x.title || '')}</b><span style="display:block;opacity:.6;font-size:13px;margin-top:2px">${esc(when(x.createdAt))}${x.why ? ' · ' + esc(String(x.why).slice(0, 160)) : ''}</span></div>${x.chatId ? `<button class="sbtn" data-wopen="${esc(x.chatId)}">Open chat</button>` : ''}</div>`).join('') : '<p class="sub2">Nothing caught. Every job ran fine.</p>'));
}
document.addEventListener('click', e => { const b = e.target.closest?.('[data-wopen]'); if (b) location.hash = '#/c/' + b.dataset.wopen; });
function rulesPane() {
  const R = ST.rules; if (!R) return card('RULES CHECK-UP', '<p class="sub2">This part turns on the next time HQ restarts.</p>');
  const open = R.changes.filter(c => c.status === 'open'), rest = R.changes.filter(c => c.status !== 'open'), rep = open.filter(c => c.kind === 'repeat').length, clash = open.filter(c => c.kind === 'contradiction').length, cut = open.filter(c => c.kind === 'cut' || c.kind === 'size'), less = cut.reduce((n, c) => n - c.growth, 0);
  const base = open.length ? open : R.changes.filter(c => c.status === 'applied'), brep = base.filter(c => c.kind === 'repeat').length, bclash = base.filter(c => c.kind === 'contradiction').length, bcut = base.filter(c => c.kind === 'cut' || c.kind === 'size'), bless = bcut.reduce((n, c) => n - c.growth, 0);
  const line = base.length ? [brep ? `${brep} from things you kept telling Claude` : '', bclash ? `${bclash} where two rules disagree` : '', bcut.length ? `${bcut.length} cut${bcut.length > 1 ? 's' : ''} that make${bcut.length > 1 ? '' : 's'} your rules ${bless.toLocaleString()} characters shorter` : ''].filter(Boolean).join(', ') + '. ' : '';
  const top = R.busy ? `<div class="rctop"><b class="rcn spin">…</b><div><strong>${esc(R.busy)}</strong><span>This takes a few minutes. You can leave this page.</span></div></div>`
    : `<div class="rctop"><b class="rcn${open.length ? '' : ' ok'}">${open.length}</b><div><strong>${open.length ? `change${open.length > 1 ? 's' : ''} wait${open.length > 1 ? '' : 's'} for your yes` : R.last ? 'All looked at' : 'No check-up yet'}</strong><span>${R.error ? `<em class="warnc">${esc(R.error)}</em> ` : ''}${R.last ? `${line}From ${R.stats.messages} of your messages in ${R.stats.chats} chats, checked ${rDay(R.last)}.` : 'HQ reads what you typed in the last 30 days and finds what you had to repeat.'}</span></div><button class="sbtn" id="rulesnow">${R.last ? 'Check again now' : 'Start the check-up'}</button></div>`;
  return `<section class="lcard">${top}</section>` + [...open, ...rest].map(ruleCard).join('')
    + card('HOW IT WORKS', grp('', [r2('Check my rules every night', tg('rulesNightly'), PR.rulesNightly ? 'On. Runs overnight while nothing else is working, on your own Claude plan. New changes show up in Decisions › Review.' : 'Off. You can still check any time.')])
      + lockGrid(['Nothing changes without your tap', 'Every file is copied first, and Undo puts it back', 'It never touches a rule about safety, money or privacy', 'Your rules win']));
}
function ruleCard(c) {
  const b = c.before.split('\n'), a = c.after.split('\n').filter((x, i, l) => x || l.length > 1), has = (l, x) => l.includes(x), t = c.tests || [], n = v => t.filter(x => x.verdict === v).length, ok = t.filter(x => x.verdict !== 'error').length;
  const off = c.status !== 'open', show = !off && !rulesOpen.has(c.id) || off && rulesOpen.has(c.id);
  const K = { cut: ['−', 'Shorter, same meaning'], size: ['−', 'Chats re-read this every step'], contradiction: ['⇄', 'Two rules disagree'], repeat: ['↻', c.chats > 1 ? `You said it in ${c.chats} chats` : 'You kept saying it'] }[c.kind] || ['↻', 'You kept saying it'];
  const since = c.status === 'applied' && c.since ? `<p class="rcs ${c.since.n ? 'warnc' : 'okc'}">${c.since.n ? `Since you applied it, this came up ${c.since.n} more time${c.since.n > 1 ? 's' : ''}${c.since.last ? `, last: "${esc(short(c.since.last.text, 90))}" (${rDay(c.since.last.at)})` : ''}.` : `Since you applied it, this hasn't come up again (checked ${rDay(c.since.at)}).`}</p>` : '';
  return `<section class="lcard rcard ${c.kind} ${c.status}"><div class="rch"><span class="rci">${K[0]}</span><div><h5>${esc(c.title)}</h5><div class="rcm"><span class="pill">${K[1]}</span><span class="pill ${c.growth < 0 ? 'g' : ''}">${Math.abs(c.growth).toLocaleString()} characters ${c.growth < 0 ? 'shorter' : 'longer'}</span><span class="rcf">${esc(c.label)}</span></div></div></div>
    <p class="rcw">${esc(c.why)}</p>${c.detail ? `<p class="rcx">${esc(c.detail)}</p>` : ''}${since}
    ${show ? `${c.quotes.length || c.fileQuote ? `<div class="rcq">${c.quotes.map(q => `<div><q>${esc(q.text)}</q><em>You, ${rDay(q.at)}</em></div>`).join('')}${c.fileQuote ? `<div><q>${esc(c.fileQuote)}</q><em>Your rules file says</em></div>` : ''}</div>` : ''}
    <div class="rcd"><div><em>NOW</em><pre>${b.map(x => `<span class="${has(a, x) ? '' : 'del'}">${esc(x)}</span>`).join('\n')}</pre></div><div><em>AFTER</em><pre>${a.length && c.after ? a.map(x => `<span class="${has(b, x) ? '' : 'add'}">${esc(x)}</span>`).join('\n') : '<span class="gone">This part is gone.</span>'}</pre></div></div>
    ${c.kind === 'cut' || c.kind === 'size' ? '<p class="rct">Red means text that would be taken out. Nothing is broken.</p>' : ''}
    ${ok ? `<p class="rct">Tested on <b>${ok} of your past asks</b>: ${[['better', n('better') + ' came out better'], ['same', n('same') + ' the same'], ['worse', n('worse') ? n('worse') + ' worse' : 'none worse']].map(x => x[1]).join(', ')}.</p>` : ''}
    ${rulesTests.has(c.id) ? t.filter(x => x.verdict !== 'error').map(x => `<div class="rctest ${x.verdict}"><b>${{ better: 'Better', same: 'Same', worse: 'Worse' }[x.verdict]}</b><p><q>${esc(short(x.ask, 200))}</q> ${esc(short(x.why, 260))}</p></div>`).join('') : ''}` : ''}
    <div class="rcb">${c.status === 'open' ? `<button class="sbtn p" data-rop="apply" data-id="${c.id}">Apply</button><button class="sbtn" data-rop="skip" data-id="${c.id}">Skip</button>` : c.status === 'applied' ? `<b class="okc">✓ Applied, backed up</b><button class="sbtn" data-rop="undo" data-id="${c.id}">Undo</button>` : `<span class="sub2">Skipped</span><button class="sbtn" data-rop="unskip" data-id="${c.id}">Bring it back</button>`}
      <button class="lnk" data-rtog="${c.id}">${show ? 'Hide the change' : 'See the change'}</button>${ok ? `<button class="lnk" data-rtest="${c.id}"${show ? '' : ' data-rhid="1"'}>${show && rulesTests.has(c.id) ? 'Hide the tests' : 'See the tests'}</button>` : ''}</div></section>`;
}
const lockGrid = list => `<div class="lkg">${list.map(x => `<span>${LOCKI}${x}</span>`).join('')}</div>`;

// Look page below Theme and Preview, like LOYA's (the owner's screen recording 12-14)
let LPAINT = null;
const LSW = ['#e5484d', '#e54666', '#e93d82', '#d6409f', '#c84fb8', '#ab4aba', '#8e4ec6', '#6e56cf', '#5b5bd6', '#3e63dd', '#0090ff', '#7ce2fe', '#00a2c7', '#12a594', '#30a46c', '#46a758', '#3e9b4f', '#bdee63', '#86ead4', '#ffe629', '#ffc53d', '#f76b15', '#a18072', '#978365', '#ad7f58', '#8b8d98', '#80838d', '#7c7b8a', '#6f7d74', '#7a7d6f', '#857e72'];
const PALD = { ocean: ['Ocean', 'Blues and teals'], sunset: ['Sunset', 'Oranges, golds and reds'], berry: ['Berry', 'Violets and pinks'], forest: ['Forest', 'Greens with a warm one'], bluegold: ['Blue and gold', 'Two families that pair'], grays: ['Grays', 'Each section on its own gray'] };
const ICOLN = { '#1aa3c9': 'Cyan', '#3349ac': 'Indigo' };
function setIconColor(i) { // the settings icon tiles: how they're colored (Look > Section and icon colors)
  const m = PR.settingsIcons || 'kit', pal = PALETTES[PR.sectionPalette] || PALETTES.ocean;
  if (m === 'kit') return '';
  const c = m === 'one' ? PR.accent : m === 'two' ? (i % 2 ? PR.iconColor2 : PR.iconColor1) : m === 'set' ? pal[i % pal.length] : LSW[(i * 5) % LSW.length];
  return ` style="--ic:${c}"`;
}
function lookRest(st, pal) {
  const ck = on => on ? '<em class="lck">✓</em>' : '', kitN = KITS.find(k => k[0] === st.kit)?.[1] || 'Original';
  const secs = S.sections, sid = LPAINT && secs.find(x => x.id === LPAINT) ? LPAINT : secs[0]?.id, sec = secs.find(x => x.id === sid), own = st.sectionColors[sid];
  const opt = (k, v, name, desc, thumb) => `<button class="lopt ${st[k] === v ? 'on' : ''}" data-k="${k}" data-v="${v}"><i class="lth">${thumb}</i><div><b>${name}${ck(st[k] === v)}</b><span>${desc}</span></div></button>`;
  const tile = (k, v, name, desc, inner, cls = '') => `<button class="ltile ${cls} ${String(st[k]) === String(v) ? 'on' : ''}" data-k="${k}" data-v="${v}"><div class="ltv">${inner}</div><b>${name}${ck(String(st[k]) === String(v))}</b><span>${desc}</span></button>`;
  const mth = (bg, side, bar) => `<u style="background:${bg}"><s style="background:${side}"></s><em style="background:${bar}"></em><em></em><em></em></u>`;
  const bgth = c => `<u class="${c}"><em></em><em></em></u>`;
  const stl = c => `<u class="${c}"><s></s><em></em><em></em><b></b></u>`;
  const ico = `<svg viewBox="0 0 24 24"><path d="M4 12a8 7 0 1 1 3.5 5.8L4 19l1-3.2A7 7 0 0 1 4 12z"/></svg><svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg><svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/></svg>`;
  const spc = g => `<u style="gap:${g}px;padding:${g + 4}px 14px"><em></em><em></em><em></em></u>`;
  const segRow = (t, d, k, opts, pre = '') => `<div class="lrow"><div><b>${t}</b><span>${d}</span></div><div class="lrc">${pre}${seg(k, opts)}</div></div>`;
  const lk = (t, d) => `<div class="lkrow"><span class="lksq">${LOCKI}</span><div><b>${t}</b><span>${d}</span></div><em class="lockp">${LOCKI} LOCKED</em></div>`;
  const im = st.settingsIcons || 'kit', icSet = Object.keys(SETI).slice(0, 8);
  const c1 = im === 'one' ? st.accent : im === 'two' ? st.iconColor1 : im === 'set' ? pal[0] : im === 'own' ? LSW[0] : '#1aa3c9', c2 = im === 'one' ? st.accent : im === 'two' ? st.iconColor2 : im === 'set' ? pal[1] : im === 'own' ? LSW[5] : '#3349ac';
  const IMD = { kit: 'From the kit: two in turn', two: 'Two colors you pick, in turn', one: 'All one color: your accent', set: 'From the section colors, in order', own: 'Each icon its own color' };
  return card('COLORS', `<b class="lk">Theme kit</b><p class="sub2">One tap sets the colors, the panels and what's behind them. Change any part below.</p><div class="kitg2">${KITS.map(([id, n, c]) => `<button class="kt ${st.kit === id ? 'on' : ''}" data-k="kit" data-v="${id}"><div class="kp" style="--a:${c[2]};--b:${c[0]};--c:${c[1]}"><nav><i></i><i></i><i></i><i></i></nav><div><u></u><u></u><u></u><em>Yes</em></div></div><b>${n}${ck(st.kit === id)}</b><span>${KITD[id]}</span></button>`).join('')}</div>
      <p class="lok">✓ ${esc(kitN)}: ${esc(KITD[st.kit] || '')}. Give a section a color of its own below.</p>`, 'Every color has matching steps for dark and light')
    + card('PAINT', `<div class="lchips">${secs.map(x => `<button class="${x.id === sid ? 'on' : ''}" data-lpaint="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
      ${sec ? `<div class="lwear"><b>${esc(sec.name)} wears ${own ? 'its own color' : esc(kitN)}</b><span>${own ? 'Its buttons, tile and dot take this color. "As it was" puts it back.' : 'The old look. Give it a color of its own below, or a kit color to paint every part.'}</span></div>
      <div class="lchips"><button class="${own ? '' : 'on'}" data-scclear="${esc(sid)}">Same as every section · ${esc(kitN)}</button>${KITS.map(([id, n, c]) => `<button class="${own === c[2] ? 'on' : ''}" data-sc="${esc(sid)}" data-v="${c[2]}">${id === 'original' ? '' : `<i style="background:${c[2]}"></i>`}${n}</button>`).join('')}</div>
      <b class="lk">${esc(sec.name)} color</b><p class="sub2">${own ? 'Its own color.' : 'As it was. Pick a color to keep the old look in that color.'}</p>
      <div class="lchips"><button class="${own ? '' : 'on'}" data-scclear="${esc(sid)}">As it was</button></div>
      <div class="lsw">${LSW.map(c => `<button class="${own === c ? 'on' : ''}" data-sc="${esc(sid)}" data-v="${c}" style="background:${c}" title="${c}"></button>`).join('')}<input type="color" data-scpick="${esc(sid)}" value="${own || pal[0]}" title="Any color"></div>` : ''}`, 'Tap any part of the window to color it')
    + card('SECTION AND ICON COLORS', `<b class="lk">Section colors</b><p class="sub2">Colors picked to go together. Each section takes the next one.</p>
      <div class="lpal">${Object.keys(PALETTES).map(p => `<button class="${st.sectionPalette === p ? 'on' : ''}" data-k="sectionPalette" data-v="${p}"><div>${PALETTES[p].map(c => `<i style="background:${c}"></i>`).join('')}</div><b>${PALD[p][0]}${p === 'ocean' ? ' <u>Kit\'s</u>' : ''}</b><span>${PALD[p][1]}</span></button>`).join('')}</div>
      <div class="lsecs">${secs.map((x, i) => `<button data-lpaint="${esc(x.id)}"><span class="lsi" style="color:${st.sectionColors[x.id] || pal[i % pal.length]}">${ICONS[x.icon] || ICONS.folder}</span><b>${esc(x.name)}</b><em>${st.sectionColors[x.id] ? `<i style="background:${st.sectionColors[x.id]}"></i>Own` : esc(kitN)}</em></button>`).join('')}</div>
      <div class="lrow"><div><b>Buttons wear the section's color</b><span>Off: every section's buttons and links stay the accent color</span></div>${tg('buttonsSectionColor')}</div>
      <div class="lrow"><div><b>Settings icons</b><span>Their colors, apart from the sections'</span></div></div>
      ${segRow('How they\'re colored', IMD[im], 'settingsIcons', [['kit', 'From the kit'], ['two', 'Two in turn'], ['one', 'One color'], ['set', 'The set'], ['own', 'Each its own']])}
      <div class="licons">${icSet.map((id, i) => `<span class="si ${i % 2 ? 'b' : 'a'}"${setIconColor(i)}>${seti(id)}</span>`).join('')}</div>
      <div class="lcc"><label><i style="background:${c1}">${im === 'two' ? `<input type="color" data-k="iconColor1" value="${st.iconColor1}">` : ''}</i><div><b>Color 1${ICOLN[c1] ? ' · ' + ICOLN[c1] : ''}</b><span>${im === 'two' ? 'Tap the square to change it' : 'From the set'}</span></div></label><label><i style="background:${c2}">${im === 'two' ? `<input type="color" data-k="iconColor2" value="${st.iconColor2}">` : ''}</i><div><b>Color 2${ICOLN[c2] ? ' · ' + ICOLN[c2] : ''}</b><span>${im === 'two' ? 'Tap the square to change it' : 'From the set'}</span></div></label></div>`, 'Their own colors, apart from the kit\'s main one')
    + `<div class="lgrid2 a">` + card('MODE', `<b class="lk">Light, dark or system</b><div class="lopts">${opt('mode', 'light', 'Light', 'Light all over', mth('#f4f5f7', '#e2e4e8', '#3cc5f7'))}${opt('mode', 'dark', 'Dark', 'Dark all over', mth('#111317', '#1b1e23', '#3cc5f7'))}${opt('mode', 'system', 'System', 'Follows your Mac or iPhone, day and night', mth('linear-gradient(105deg,#f4f5f7 50%,#111317 50%)', '#cfd2d8', '#3cc5f7'))}</div>
      <hr class="lhr"><b class="lk">Background</b><p class="sub2">The window behind everything</p><div class="lopts">${opt('background', 'glass', 'Glass', 'Frosted panels on a lit window', bgth('g'))}${opt('background', 'plain', 'Plain dark', 'Dark gray, the most contrast', bgth('p'))}${opt('background', 'glow', 'Dark glow', 'Dark gray, a faint glow in the corners', bgth('w'))}</div>`)
    + `<div>` + card('STYLE', `<b class="lk">Style</b><p class="sub2">Corners, glass, shadows and speed, picked together</p><div class="ltiles s5">${tile('theme', 'community', 'Community', 'Black, solid cards, a soft glow', stl('c'))}${tile('theme', 'loya', 'LOYA OS', 'Frosted glass, soft corners', stl('l'))}${tile('theme', 'soft', 'Soft', 'Rounder, more glass, slower', stl('s'))}${tile('theme', 'crisp', 'Crisp', 'Tight corners, sharp and quick', stl('k'))}${tile('theme', 'solid', 'Solid', 'No glass, flat window, most contrast', stl('d'))}</div>`)
    + card('REPLIES', `<b class="lk">Replies</b><p class="sub2">How chats answer. One switch for the whole Mac.</p><div class="ltiles s2 tall">${tile('replies', 'cards', 'Cards', 'A line or two, then a visual made for that reply', '<u class="rpc"><hr><div><b>3</b><hr><hr></div><p><i></i><i></i><i></i></p></u>')}${tile('replies', 'words', 'Words', 'Plain words, as before', '<u class="rpw"><hr><hr><hr><hr><hr></u>')}</div>`) + `</div></div>`
    + `<div class="lgrid2 b">` + card('FONT', `<b class="lk">Font</b><p class="sub2">The words everywhere. Big headings stay as they are.</p><div class="ltiles s4">${[['inter', 'Inter', 'Clean and even, made for screens', 'Inter, sans-serif'], ['sf', 'San Francisco', 'The Mac and iPhone\'s own', '-apple-system, system-ui, sans-serif'], ['rounded', 'Rounded', 'Soft ends, friendly', 'ui-rounded, "SF Pro Rounded", sans-serif'], ['serif', 'Serif', 'Like a book or a paper', 'ui-serif, Georgia, serif']].map(([v, n, d, f]) => tile('font', v, n, d, `<b style="font-family:${f}">Aa</b><small style="font-family:${f}">Hello</small>`, 'fnt')).join('')}</div>`)
    + card('TEXT', `<b class="lk">Text size</b><p class="sub2">How big the words are in HQ.</p><div class="ltext wrng" style="--v:${(st.textScale - 85) / 65 * 100}%">${rng('textScale', 85, 150, 5, v => v + '%')}<div class="lmarks">${[85, 100, 115, 130, 150].map(v => `<span style="left:${(v - 85) / 65 * 100}%">${v}%</span>`).join('')}</div></div><div class="lnote"><b>Words wrap, never cut short.</b><span>Menus and pop-ups stay where they are; only the words grow or shrink.</span></div>`) + `</div>`
    + `<div class="lgrid2 c">` + card('ICONS', `<b class="lk">Icon style</b><p class="sub2">How heavy the line icons are</p><div class="ltiles s3">${tile('iconWeight', 'thin', 'Thin', 'Light and airy', `<span class="lic" style="--w:1.2">${ico}</span>`)}${tile('iconWeight', 'line', 'Line', 'HQ\'s own', `<span class="lic" style="--w:1.8">${ico}</span>`)}${tile('iconWeight', 'bold', 'Bold', 'Easiest to see', `<span class="lic" style="--w:2.5">${ico}</span>`)}</div>`)
    + card('SPACING', `<b class="lk">Spacing</b><p class="sub2">Room inside and between things</p><div class="ltiles s3">${tile('spacing', 'compact', 'Compact', 'More on the screen', `<span class="lsp">${spc(2)}</span>`)}${tile('spacing', 'normal', 'Normal', 'HQ\'s own', `<span class="lsp">${spc(4)}</span>`)}${tile('spacing', 'roomy', 'Roomy', 'More air', `<span class="lsp">${spc(7)}</span>`)}</div>`) + `</div>`
    + card('MOTION AND TIME', segRow('Animations', 'Full: every move. Lite: lighter and quicker, easier on the battery. Off: instant.', 'animations', [['full', 'Full'], ['lite', 'Lite'], ['off', 'Off']], `<i class="ldot ${st.animations}"></i>`)
      + segRow('Reduce motion', 'Like my Mac follows your Mac\'s own setting. On keeps things still.', 'reduceMotion', [['device', 'Like my Mac'], ['on', 'On'], ['off', 'Off']])
      + segRow('Clock', 'Every time the app shows', 'clock', [['device', 'Device'], ['12', '12-hour'], ['24', '24-hour']], `<em class="lnow">${tm(Date.now())}</em>`)
      + `<div class="lrow"><div><b>Sounds</b><span>Small sounds for taps, sends and replies. Only on this device.</span></div><div class="lrc"><div class="seg">${[[true, 'On'], [false, 'Off']].map(([v, l]) => `<button data-sndon="${v}" class="${sndCfg().on === v ? 'on' : ''}">${l}</button>`).join('')}</div></div></div>`)
    + soundsCard()
    + card('KEPT THIS WAY', `<div class="lkgrid">${lk('Corner radius, blur, shadows and motion timings as their own knobs', 'Looks come as a set, so a screen never ends up half one look and half another.')}${lk('A look never touches your chats', 'Colors, fonts and spacing change how HQ looks, never what\'s in a chat.')}${lk('Reset Look keeps your section colors', 'It puts the theme, kit, font and spacing back; your sections keep their colors.')}${lk('Words wrap, never cut short', 'Bigger text makes lines wrap; nothing gets cut off.')}</div>`);
}

// app sounds: made right here (no sound files), kept per device
const SNDS = [['taps', 'Taps'], ['send', 'Send'], ['done', 'Done'], ['error', 'Something went wrong'], ['switches', 'Switches'], ['needs', 'A chat needs your yes']];
const SNDL = ['Off', 'Low', 'Half', 'Full', 'Loud'], SNDG = [0, .12, .3, .55, .9];
const sndCfg = () => { let c = {}; try { c = JSON.parse(localStorage.getItem('hq.sounds') || '{}'); } catch {} return { on: !!c.on, vol: Object.fromEntries(SNDS.map(([k]) => [k, c.vol?.[k] ?? 3])) }; };
const sndSave = c => localStorage.setItem('hq.sounds', JSON.stringify(c));
let SNDX;
let PRB_ST = {};
// Problem reports: names and counts only, sent by the server just when the switch is on and the copy has a line.
const PRB = { errors: [], pages: {}, rough: {} };
const prbPage = () => { const h = location.hash.replace(/^#\/?/, '').split('/'); return (h[0] === 'settings' ? h.slice(0, 2).join('/') : h[0]) || 'chats'; };
addEventListener('error', e => { if (PRB.errors.length < 20) PRB.errors.push({ m: String(e.message || 'error'), at: String(e.filename || '').split('/').pop() + ':' + (e.lineno || 0) }); });
addEventListener('unhandledrejection', e => { if (PRB.errors.length < 20) PRB.errors.push({ m: String(e.reason && e.reason.message || e.reason || 'rejected'), at: 'promise' }); });
addEventListener('hashchange', () => { const n = prbPage(); PRB.pages[n] = (PRB.pages[n] || 0) + 1; });
{ let last = performance.now(); setInterval(() => { const now = performance.now(); if (now - last > 2500 && document.visibilityState === 'visible') { const k = prbPage() + ' froze'; PRB.rough[k] = (PRB.rough[k] || 0) + 1; } last = now; }, 1000); }
{ let el = null, n = 0, t0 = 0; document.addEventListener('click', e => { const now = Date.now(); if (e.target === el && now - t0 < 1200) { if (++n === 4) { const k = prbPage() + ' tapped over and over'; PRB.rough[k] = (PRB.rough[k] || 0) + 1; } } else { el = e.target; n = 1; t0 = now; } }, true); }
setInterval(() => {
  if (!PRB.errors.length && !Object.keys(PRB.pages).length && !Object.keys(PRB.rough).length) return;
  let names = []; try { names = [PR && PR.appName || 'HQ', ...((S && S.sections) || []).map(x => x.name || x.title)]; } catch {}
  const body = { errors: PRB.errors.splice(0), pages: PRB.pages, rough: PRB.rough, names }; PRB.pages = {}; PRB.rough = {};
  fetch('/api/feedback/problems', { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
}, 5 * 60000);

function hqSound(kind, force) {
  const c = sndCfg(); if (!force && !c.on) return; const g0 = SNDG[c.vol[kind] ?? 3]; if (!g0) return;
  try { SNDX ||= new (window.AudioContext || window.webkitAudioContext)(); if (SNDX.state === 'suspended') SNDX.resume(); } catch { return; }
  const T = { taps: [[1700, 0, .03]], switches: [[1100, 0, .035], [1500, .045, .035]], send: [[520, 0, .12, 940]], done: [[660, 0, .14], [990, .11, .2]], error: [[330, 0, .16], [247, .14, .24]], needs: [[880, 0, .1], [880, .13, .1], [1175, .26, .18]] }[kind] || [];
  const t0 = SNDX.currentTime + .01;
  for (const [f, at, d, f2] of T) { const o = SNDX.createOscillator(), g = SNDX.createGain(); o.type = kind === 'taps' || kind === 'switches' ? 'triangle' : 'sine';
    o.frequency.setValueAtTime(f, t0 + at); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + at + d);
    g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(g0 * .5, t0 + at + .008); g.gain.exponentialRampToValueAtTime(.0001, t0 + at + d);
    o.connect(g).connect(SNDX.destination); o.start(t0 + at); o.stop(t0 + at + d + .02); }
}
window.hqSound = hqSound;
function soundsCard() {
  const c = sndCfg();
  return `<section class="lcard"><h4>MORE</h4><b class="lk">Which sounds, and how loud</b><p class="sub2">${c.on ? 'Tap the play button to hear one.' : 'Sounds are off on this device. Turn them on above to hear these.'}</p><div class="lsnds">${SNDS.map(([k, n]) => `<div class="lsnd"><b>${n}</b><button class="lplay" data-sndplay="${k}" title="Play"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button><div class="wrng" style="--v:${c.vol[k] * 25}%"><input type="range" min="0" max="4" step="1" value="${c.vol[k]}" data-snd="${k}"><div class="lmarks">${SNDL.map((l, i) => `<span style="left:${i * 25}%">${l}</span>`).join('')}</div></div></div>`).join('')}</div></section>`;
}
// taps and switches anywhere in the app
document.addEventListener('click', e => { const t = e.target.closest?.('input[type=checkbox], button, .tg, a'); if (!t || t.closest('[data-sndplay]')) return; hqSound(t.matches('input[type=checkbox], .tg') || t.querySelector?.(':scope > input[type=checkbox]') ? 'switches' : 'taps'); }, true);

const KEYMAP = () => [['⌘ N', 'New chat', ['cmd', 'n']], ['⌘ K', 'Find any chat or page', ['cmd', 'k']], ['⌘ ,', 'Settings', ['cmd', ',']], ['⌘ [', 'Back to where you were', ['cmd', '[']], [`⌘ 1 to ${Math.min(9, Math.max(1, S.sections.length))}`, 'Switch section', ['cmd', ...S.sections.slice(0, 9).map((_, i) => String(i + 1))]], ['⌘ ⇧ M', 'Talk instead of typing', ['cmd', 'shift', 'm']], ['⌘ ⇧ P', 'Pages', ['cmd', 'shift', 'p']], ['⌘ ⇧ D', 'Decisions', ['cmd', 'shift', 'd']], [PR.sendKey === 'cmd' ? '⌘ return' : 'return', 'Send a message', PR.sendKey === 'cmd' ? ['cmd', 'return'] : ['return']], ['esc', 'Close pop-ups', ['esc']], ['⌘ R', 'Reload HQ', ['cmd', 'r']], ['⌘ Q', 'Quit HQ', ['cmd', 'q']]];
const KB = [[['esc', 'esc', 1.2], ...'1234567890'.split('').map(k => [k, k])], [['tab', 'tab', 1.6], ...'qwertyuiop'.split('').map(k => [k, k.toUpperCase()])], [...'asdfghjkl'.split('').map(k => [k, k.toUpperCase()]), ['return', 'return', 1.8]], [['shift', '⇧', 1.6], ...'zxcvbnm'.split('').map(k => [k, k.toUpperCase()]), [',', ','], ['.', '.'], ['up', '↑']], [['ctrl', '^'], ['opt', '⌥'], ['cmd', '⌘', 1.2], ['space', '', 5], ['cmd', '⌘', 1.2], ['left', '←'], ['down', '↓'], ['right', '→']]];
let moreOpen = false;
const bigSeg = (k, opts) => seg(k, opts).replace('class="seg"', 'class="seg wide"');
const blockRow = (label, hint, ctl) => `<div class="kblk"><b>${label}</b><span>${hint}</span>${ctl}</div>`;
function keysPane() {
  const st = PR, hid = new Set(st.railHidden), off = new Set(st.secHidden || []);
  const RN = { client: 'Client view', stabs: "This section's tabs", gap: 'Space (the rest sits at the bottom)' }, GAPI = '<svg viewBox="0 0 24 24"><path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/></svg>';
  const rail = railOrder().filter(k => k !== 'client' || productPage()).map(k => { const b = $('#rail').querySelector(':scope > ' + RAILX[k][0]); return [k, RN[k] || (b?.querySelector('span')?.textContent || b?.title || k).split(':')[0].replace(/\s*\(.*/, ''), k === 'stabs' ? TABI : k === 'gap' ? GAPI : b?.querySelector('svg')?.outerHTML || '']; });
  const fixed = [['speak', 'Voice replies', $('#speak svg')?.outerHTML || ''], ['settings', 'Settings', $('#rail .rb[data-view=settings] svg')?.outerHTML || '']];
  const LOCK = ['chats', 'settings'], NOEYE = ['stabs', 'gap'], top = PR.chatsTop !== false, cnt = p => S.chats.filter(c => c.project === p && !c.done).length;
  const rrow = ([id, n, svg], move) => `<div class="rlr ${hid.has(id) ? 'off' : ''} ${LOCK.includes(id) ? 'lk' : ''} ${move ? '' : 'pin'}" data-rail="${id}">${move ? GRIPI : '<i class="grip no"></i>'}${svg}<b>${esc(n)}</b>${id === 'chats' ? `<button data-chatstop title="${top ? 'Chats stays at the top. Tap to let it move.' : 'Chats moves like the rest. Tap to keep it at the top.'}">${top ? LOCKI : '<svg viewBox="0 0 24 24"><rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 5.8-1"/></svg>'}</button>` : LOCK.includes(id) ? LOCKI : NOEYE.includes(id) ? '' : `<button data-railt="${id}" title="${hid.has(id) ? 'Show' : 'Hide'}">${hid.has(id) ? EYEOFF : EYE}</button>`}</div>`;
  const groups = S.sections.flatMap(s => s.folders.map(f => ({ ...f, s })));
  const lit = new Set(KEYMAP().flatMap(k => k[2]));
  return card('YOUR SIDEBAR', `<div class="sbe"><div class="sbx"><h6>RAIL <i>${[...rail, ...fixed].filter(r => !hid.has(r[0]) && !NOEYE.includes(r[0])).length} showing · drag to order</i></h6><div id="sbrail">${rail.map(r => rrow(r, !(r[0] === 'chats' && top))).join('')}</div><h6 class="sbfix">ALWAYS AT THE BOTTOM</h6>${fixed.map(r => rrow(r, false)).join('')}</div>
    <div class="sbc"><div class="sbx"><h6>SECTIONS <i>drag to order · tap a name to rename · logo to change it · eye to hide</i></h6><div class="sbg col" id="sbsecs" style="--rows:${Math.ceil(S.sections.length / 2)}">${S.sections.map((s, i) => `<div class="sbi ${off.has(s.id) ? 'off' : ''}" data-sec="${s.id}">${GRIPI}<button class="ic" data-secico="${s.id}" title="Change the logo">${ICONS[s.icon] || ICONS.grid}</button><input value="${esc(s.name)}" data-secname="${s.id}" maxlength="28" aria-label="Section name">${i < 9 ? `<kbd>⌘${i + 1}</kbd>` : ''}<button data-seceye="${s.id}" title="${off.has(s.id) ? 'Show' : 'Hide'}">${off.has(s.id) ? EYEOFF : EYE}</button></div>`).join('')}</div></div>
    <div class="sbx"><h6>GROUPS <i>${groups.length} · drag onto another to move it there</i></h6><div class="sbg col" id="sbgrps" style="--rows:${Math.ceil(groups.length / 2)}">${groups.map(g => { const [e, n] = splitE(g.name); return `<div class="sbi" data-grp="${esc(g.project)}" data-in="${g.s.id}">${GRIPI}<span class="em">${e ? emoEl(e) : ICONS.folder}</span><b>${esc(n)}</b><small>${esc(g.s.name)}</small><em>${cnt(g.project)}</em></div>`; }).join('')}</div></div></div></div>`, 'edit it in place: the eye hides it, the dots drag')
  + `<div class="lcols">` + card('THE LIST', blockRow('Chats at the top', 'Keeps Chats first on the rail. Turn it off to drag Chats anywhere.', tg('chatsTop')) + blockRow('Sort chats', 'What waits on you first, then working, then the newest. Groups stay where you drag them.', bigSeg('sort', [['needs', 'Needs you first'], ['az', 'A to Z']]))
    + `<div class="kblk kl"><div><b>Open on launch</b><span>Where HQ opens on this Mac.</span></div>${sel('openOnLaunch', [['last', 'Last place'], ['ceo', 'CEO'], ['new', 'New chat'], ['decisions', 'Decisions']])}</div>`
    + blockRow('Sidebar width', 'Drag it. The sidebar moves as you go.', `<div class="sld">${rng('sideWidth', 280, 780, 10, v => v + 'px')}</div>`)
    + blockRow('Text size', 'How big the words are, everywhere in HQ.', `<div class="sld"><i class="a1">A</i>${rng('textScale', 85, 150, 5, v => v + '%')}<i class="a2">A</i></div>`)
    + blockRow('Return key', 'The other one adds a new line.', bigSeg('sendKey', [['return', 'Return sends'], ['cmd', '⌘ Return sends']])))
  + card('KEYS', `<div class="kbd">${KB.map(r => `<div>${r.map(([id, l, w]) => `<button class="${lit.has(id) ? 'lit' : ''} ${id === 'cmd' ? 'cmd' : ''}" style="flex:${w || 1}" ${lit.has(id) ? `data-key="${esc(id)}"` : 'tabindex="-1"'}>${l}</button>`).join('')}</div>`).join('')}</div><div class="kml">${KEYMAP().map(([k, d, ids]) => `<div data-keys="${esc(ids.join(' '))}"><span>${k.split(' to ')[0].split(' ').map(x => `<kbd>${esc(x)}</kbd>`).join('')}${k.includes(' to ') ? ` <i>to</i> <kbd>${k.split(' to ')[1]}</kbd>` : ''}</span>${d}</div>`).join('')}</div>`, 'tap a lit key') + '</div>'
  + card('KEPT THIS WAY', lockGrid(['Chats and Settings always show', 'Your CEO stays at the top', 'Hiding a section keeps its chats', 'A chat that needs you always shows its dot']))
  + `<section class="lcard more ${moreOpen ? 'open' : ''}"><button class="moreb" id="moreb"><h4>MORE</h4><span>${moreOpen ? '⌃' : '⌄'}</span></button>${moreOpen ? grp('', [r2('Unread dots', tg('unreadDots'), 'A blue dot on chats with something new.'), r2('Notes when chats message each other', tg('moveNotes'), 'On the Mac only: a short note with Open when one chat messages or starts another.'), r2('Counts on sections and groups', tg('counts')), r2('Groups start', seg('groupsStart', [['open', 'Open'], ['folded', 'Folded']])), r2('Pinned chats at the top', tg('pinnedTop'), 'Pin a chat with the pin next to its title.'),
    r2('Page width beside a chat', `<div class="sld sm">${rng('pageWidth', 0, 960, 40, v => +v ? v + 'px' : 'Auto')}</div>`, 'How wide a page opens next to a chat.'), r2('1, 2, 3 keys answer an ask', tg('numKeysAnswer'), 'With a question open and the box empty.'), r2('Model and effort at the top of a chat', tg('modelChips')), r2('Usage ring on your avatar', tg('usageRing'))]) : ''}</section>`;
}
function businessPane() {
  const b = ST.business || {}, f = (k, l, ph) => `<label class="bzf"><span>${l}</span><textarea data-b="${k}" rows="${k === 'name' ? 1 : 2}" placeholder="${ph}">${esc(b[k] || '')}</textarea></label>`;
  const H = ['', 'Mon to Fri, 9 to 5', 'Mon to Fri, 9 to 6', 'Every day, 9 to 6', 'Afternoons and evenings', 'Nights and weekends', 'Any time']; if (b.hours && !H.includes(b.hours)) H.push(b.hours);
  return `<p class="sub2" style="margin:0 0 14px">${b.what ? 'Filled in from your setup. Check it, fix anything that\'s off, and every new chat follows it.' : 'Every chat reads this, so it writes like you and works toward the right thing.'} It saves as you go.</p>`
    + card('THE BUSINESS', `<div class="bzg">${f('name', 'Business name', 'Your business')}${f('what', 'What you do', 'What you make or sell')}${f('who', 'Who it\'s for', 'Artists, small businesses, fans')}${f('why', 'Why people pick you', 'What you do better than anyone')}${f('voice', 'Brand voice', 'Warm, plain and a little playful. Never salesy.')}<label class="bzf"><span>Working hours</span><select class="sel" data-b="hours">${H.map(h => `<option value="${esc(h)}" ${(b.hours || '') === h ? 'selected' : ''}>${esc(h || 'Not set')}</option>`).join('')}</select></label></div>`)
    + card('GOALS', `<div class="bzg">${f('northStar', 'North star', 'The big one')}${f('dailyFocus', 'Daily focus', 'What moves it every day')}${f('bottleneck', 'Biggest bottleneck', 'What gets in the way')}</div>`, 'what the team works toward')
    + `<p class="sub2">Section names and icons live in <button class="lnk" data-p="keys">Sidebar & keys</button>.</p>`;
}
async function saveSections(secs) { S.sections = ST.sections = secs; renderRail(); renderSettings(); renderSide(); await saveSet({ sections: secs }, true); toast('Saved'); }
function wirePanes(el) {
  const q = s => el.querySelector(s), qa = s => el.querySelectorAll(s);
  // rules
  qa('[data-rop]').forEach(b => b.onclick = async () => { b.disabled = true; const r = await post('/api/rules', { op: b.dataset.rop, id: b.dataset.id }); if (r.error) toast(r.error, 5000); else { ST.rules = r; toast({ apply: 'Applied. Your old file is backed up.', skip: 'Skipped', undo: 'Put back the way it was', unskip: 'Back on the list' }[b.dataset.rop], 2200); } renderSettings(); });
  qa('[data-rtog]').forEach(b => b.onclick = () => { const i = b.dataset.rtog; rulesOpen.has(i) ? rulesOpen.delete(i) : rulesOpen.add(i); renderSettings(); });
  qa('[data-rtest]').forEach(b => b.onclick = () => { const i = b.dataset.rtest; if (b.dataset.rhid) { rulesOpen.has(i) ? rulesOpen.delete(i) : rulesOpen.add(i); rulesTests.add(i); } else rulesTests.has(i) ? rulesTests.delete(i) : rulesTests.add(i); renderSettings(); }); // See the tests on every card that has tests (the owner 12-14); on a folded card it opens the change too
  q('#rulesnow') && (q('#rulesnow').onclick = async () => { const r = await post('/api/rulescheck', {}); if (r.error) return toast(r.error, 4000); ST.rules = r; renderSettings(); });
  // sidebar & keys
  q('#keysreset') && (q('#keysreset').onclick = async () => { if (await sure('Put Sidebar & keys back to the start? Your sections and groups stay where they are.', 'Put it back')) saveSet({ sort: 'needs', openOnLaunch: 'last', sideWidth: 470, textScale: 100, sendKey: 'return', unreadDots: true, counts: true, groupsStart: 'open', pinnedTop: true, numKeysAnswer: true, pageWidth: 0, secHidden: [] }).then(renderSettings); });
  q('#moreb') && (q('#moreb').onclick = () => { moreOpen = !moreOpen; renderSettings(); });
  qa('[data-railt]').forEach(b => b.onclick = () => { const h = new Set(PR.railHidden), i = b.dataset.railt; h.has(i) ? h.delete(i) : h.add(i); saveSet({ railHidden: [...h] }, true).then(renderSettings); });
  qa('[data-seceye]').forEach(b => b.onclick = () => { const h = new Set(PR.secHidden || []), i = b.dataset.seceye; h.has(i) ? h.delete(i) : h.add(i); if (S.sections.every(s => h.has(s.id))) return toast('Keep at least one section showing'); saveSet({ secHidden: [...h] }, true).then(() => { renderRail(); renderSettings(); }); });
  qa('[data-secname]').forEach(i => { i.onkeydown = e => { if (e.key === 'Enter') i.blur(); }; i.onchange = () => { const n = i.value.trim(); if (n) saveSections(S.sections.map(s => s.id === i.dataset.secname ? { ...s, name: n } : s)); }; });
  qa('[data-secico]').forEach(b => b.onclick = () => sectionLogos(b.dataset.secico));
  q('[data-chatstop]') && (q('[data-chatstop]').onclick = () => saveSet({ chatsTop: PR.chatsTop === false }, true).then(() => { renderSettings(); toast(PR.chatsTop === false ? 'Chats can move now. Drag it anywhere.' : 'Chats stays at the top'); }));
  // press and drag (pSort): the rows move as you drag, and the order saves when you let go (the owner 12-22: the old drag was buggy)
  pSort(q('#sbrail'), '.rlr', l => saveSet({ railOrder: l.map(x => x.dataset.rail) }, true).then(renderSettings), { axis: 'y' });
  pSort(q('#sbsecs'), '.sbi', l => { const ids = l.map(x => x.dataset.sec); saveSections(ids.map(id => S.sections.find(s => s.id === id)).filter(Boolean)); }, { axis: 'y' });
  pSort(q('#sbgrps'), '.sbi', (l, it, over) => {
    const to = over?.dataset.in || it.dataset.in, secs = S.sections.map(s => ({ ...s, folders: [] })), all = S.sections.flatMap(s => s.folders);
    for (const x of l) { const f = all.find(y => y.project === x.dataset.grp), sid = x === it ? to : x.dataset.in; if (f) secs.find(s => s.id === sid)?.folders.push(f); }
    if (secs.flatMap(s => s.folders).length !== all.length) return renderSettings(); // never lose a group
    saveSections(secs);
  }, { axis: 'y' });
  qa('.kbd [data-key]').forEach(b => b.onclick = () => { const k = b.dataset.key, was = b.classList.contains('sel'); qa('.kbd .sel, .kml .sel').forEach(x => x.classList.remove('sel')); if (was) return; qa(`.kbd [data-key="${CSS.escape(k)}"]`).forEach(x => x.classList.add('sel')); qa('.kml > div').forEach(d => d.classList.toggle('sel', d.dataset.keys.split(' ').includes(k))); q('.kml .sel')?.scrollIntoView({ block: 'nearest' }); });
  // your business: saves by itself
  qa('[data-b]').forEach(i => { if (i.tagName === 'TEXTAREA') { const fit = () => { i.style.height = 'auto'; i.style.height = Math.min(220, i.scrollHeight + 2) + 'px'; }; i.addEventListener('input', fit); fit(); }
    i.onchange = async () => { const r = await post('/api/business', { [i.dataset.b]: i.value.trim() }); if (r.business) { ST.business = r.business; toast('Saved. New chats follow it.'); } }; });
}

function paneHTML() {
  const st = PR, a = ST.account || {}, u = ST.usage, m = ST.mac || {}, g = ST.goals || {};
  switch (setPane) {
    case 'goal': {
      const past = g.past || [], when = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const set = S.sections.filter(s => g.sections?.[s.id]?.text), unset = S.sections.filter(s => !g.sections?.[s.id]?.text);
      const names = unset.length > 2 ? `${unset.slice(0, 2).map(s => esc(s.name)).join(', ')} and ${unset.length - 2} more` : unset.map(s => esc(s.name)).join(' and ');
      return `<div class="gbox gmain"><div class="glab">MAIN GOAL</div>
          <div class="gtxt">${esc(g.main?.text || 'No goal set yet')}</div>
          ${g.main ? `<div class="gmeta">${g.main.number ? `Target: ${esc(g.main.number)} ${esc(g.main.unit)}` : 'No number tracked yet'} · since ${when(g.main.since)}${g.main.for && g.main.for !== 'all' ? ` · for ${esc(secName(g.main.for))}` : ''}</div>` : ''}
          <div class="gbtns" id="gbtns"><button class="sbtn p" id="gswitch">⇄ ${g.main ? 'Switch focus' : 'Set your goal'}</button>${g.main ? '<button class="sbtn" id="gedit">✎ Edit</button>' : ''}</div>
          <div class="gform" id="gform" hidden>
            <textarea class="stext" id="gtext" placeholder="Your goal, in your own words"></textarea>
            <div class="grow2"><input class="sinput sm" id="gnum" placeholder="Number (optional)"><input class="sinput sm" id="gunit" placeholder="Unit, like $ / month"></div>
            <div class="glab2">For</div><div class="chipsel" id="gfor">${[['all', 'Everything'], ...S.sections.map(s => [s.id, s.name])].map(([v, l]) => `<button data-v="${v}" class="${(g.main?.for || 'all') === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
            <div id="ghowwrap"><div class="glab2">The old goal ended because it was</div><div class="chipsel" id="ghow">${[['switched', 'Switched'], ['hit', 'Hit'], ['dropped', 'Dropped']].map(([v, l], i) => `<button data-v="${v}" class="${i ? '' : 'on'}">${l}</button>`).join('')}</div></div>
            <div class="gbtns"><button class="sbtn p" id="gsave">Save goal</button><button class="sbtn" id="gcancel">Cancel</button></div>
          </div></div>
        <div class="g2"><div class="gbox"><div class="glab">EACH SECTION</div>
            ${set.length ? set.map(s => `<div class="gline"><b>${esc(s.name)}</b><span>${esc(g.sections[s.id].text)}</span></div>`).join('') : '<p class="gnote">No section has its own goal yet. Give one a goal and its chats see it beside the main one.</p>'}
            <div class="gsecs" id="gsecs" hidden>${S.sections.map(s => `<label class="gline"><b>${esc(s.name)}</b><input class="sinput" data-sg="${s.id}" placeholder="This section's goal" value="${esc(g.sections?.[s.id]?.text || '')}"></label>`).join('')}<p class="gnote">Saves when you leave the box.</p></div>
            <button class="gadd" id="gsecadd"><i>+</i>${unset.length ? `Set a goal for ${names}` : 'Change section goals'}</button></div>
          <div class="gbox"><div class="glab">PAST GOALS</div>
            ${past.length ? past.map(x => `<div class="gline"><b>${esc(x.text)}</b><span>${esc(x.how)} · ${when(x.since)} to ${when(x.ended)}</span></div>`).join('') : '<p class="gnote">None yet. When you switch focus or hit a goal, the old one lands here with its dates.</p>'}
            <p class="gfoot">Every goal stays here, never deleted</p></div></div>`;
    }
    case 'accounts': {
      const rw = t => { if (!t) return ''; const d = new Date(t * 1000); return d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + d.toLocaleTimeString('en-US', { hour: 'numeric', hour12: H12() }).replace(':00', ''); };
      return `<div class="gbox"><div class="glab">YOUR ACCOUNTS <span>Add another Claude plan and chats move to it when this one fills</span></div>
        <div class="accts2"><div class="acard on"><div class="ring" style="--p:${pct(u?.week)}"><b>${pct(u?.week)}%</b></div>
            <div><span class="apl"><i>1</i>${esc((a.plan || 'Claude').replace(/^./, c => c.toUpperCase()))} · this Mac's login</span><b>${esc(a.email || 'Not signed in')}</b>
              <span class="astat">${a.signedIn !== false ? `<span class="arun">✓ Running now</span>` : '<span class="arun off">Signed out</span>'}${u?.week?.resetsAt ? `<span class="ares">resets ${rw(u.week.resetsAt)}</span>` : ''}</span></div></div>
          <button class="acard add" id="acctadd"><i>+</i><div><b>Add a Claude account</b><span>Run on a second plan when this one fills</span></div></button></div></div>`;
    }
    case 'chats': {
      const after = { 15: '15 min', 30: '30 min', 120: '2 h', 1440: '1 day' }[st.archiveAfterMin] || st.archiveAfterMin + ' min';
      const where = st.newChatSection === 'current' ? 'The section you\'re in' : secName(st.newChatSection);
      const SV = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
      const IC = { 1: SV('<path d="M12 5v14M5 12h14"/>'), 2: SV('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'), 3: SV('<path d="m5 12.500 4.500 4.500L19 7.500"/>'), 4: SV('<rect x="3" y="4" width="18" height="5" rx="1.500"/><path d="M5 9v10h14V9M10 13h4"/>') };
      const stage = (n, name, line, on, tick) => `<button class="lstage${on ? ' on' : ''}" data-jump="cb${n}"><i>${IC[n]}</i><b><small>${n}</small> ${name}${tick ? ' ✅' : ''}</b><span>${line}</span></button>`;
      const lifeDone = st.autoArchive ? `Archives after ${after}${st.archiveOnlyOpened ? ', once opened' : ''}` : 'Stays until you archive it';
      const lk = (t, d) => `<div class="lkrow"><span class="lksq">${LOCKI}</span><div><b>${t}</b><span>${d}</span></div><em class="lockp">${LOCKI} LOCKED</em></div>`;
      const pos = v => ((v - 250000) / 750000 * 100).toFixed(1);
      const tag = t => `<em class="stag">${t}</em>`;
      return `<div class="gbox"><div class="glab">A CHAT'S LIFE <span>tap a stage to jump to it</span></div>
          <div class="life"><div class="lline"><u></u></div>${stage(1, 'Start', esc(where))}${stage(2, 'Working', `Squeezes at ${kFmt(st.compactAt)}${st.idleCompact ? ', and while idle' : ''}${st.keepMacFast ? ' · gives way to your apps' : ''}`)}${stage(3, 'Done', lifeDone, true, true)}${stage(4, 'Archived', `${ST.archived} archived · one tap brings one back`)}</div>
          <div class="lifeex"><span class="exchip">✅ Fix the sign-up page</span><b>2:40</b> starts · <b>3:10</b> done · <b>${st.autoArchive ? `archived ${after} after${st.archiveOnlyOpened ? ' you open it' : ' it ends'}` : 'stays in the list'}</b></div></div>
        <div class="g2 cgrid">
          <div class="gbox" id="cb1"><div class="glab">1 · START <span>where a new chat begins</span></div><div class="sgroup">
            <div class="srow col"><div><b>New chats start in</b><span>Where a new chat goes when you press +.</span></div><div>${sel('newChatSection', [['current', 'The section you\'re in'], ...S.sections.map(s => [s.id, esc(s.name)])])}</div></div></div></div>
          <div class="gbox" id="cb2"><div class="glab">2 · WORKING <span>while it does the job</span></div><div class="sgroup">
            ${r2('Needs-you first', `<label class="tg"><input type="checkbox" id="sortneeds" ${PR.sort !== 'az' ? 'checked' : ''}><i></i></label>`, 'In the chat list, chats with a question for you rise first, then ones to read, then working. Off sorts A to Z. Nothing moves while your pointer is on the list.')}
            <div class="srow col"><div><b>Squeeze a long chat at</b><span>A long chat sums itself up at <b class="rv" data-for="compactAt">${kFmt(st.compactAt)}</b> and keeps going. Lower keeps chats quick and light on usage, higher keeps more in mind.</span>
              ${st.compactAt !== 400000 ? '<button class="dflt" id="cmpdef">↺ Default: 400K</button>' : '<span class="dflt">↺ Default: 400K</span>'}</div>
              <div class="wrng" style="--v:${pos(st.compactAt)}%">${rng('compactAt', 250000, 1000000, 50000, kFmt).replace(/<b class="rv".*$/, '')}<div class="rlab"><span>250K</span><span style="left:${pos(500000)}%">500K</span><span>1M</span></div></div></div>
            ${r2('Keep my Mac fast', tg('keepMacFast'), 'Chats give way to the apps you\'re using, so your Mac stays smooth. When nothing else is busy, they run at full speed.')}
            ${r2('Chats running at once', `<button class="sbtn op" data-p="usage">Open ›</button>`, `${st.maxRunning} at a time, so the week's usage lasts. Set in Usage & limits.`)}</div></div>
          <div class="gbox" id="cb3"><div class="glab">3 · DONE ✅ <span>once its job is finished</span></div><div class="sgroup">
            ${r2('Finished chats archive themselves', tg('autoArchive'), 'A ✅ chat with nothing waiting on you leaves the list by itself.')}
            ${st.autoArchive ? r2('Archive a finished chat after', seg('archiveAfterMin', [[15, '15 min'], [30, '30 min'], [120, '2 h'], [1440, '1 day']]), 'How long a done chat sits idle first.') : ''}</div></div>
          <div class="gbox" id="cb4"><div class="glab">4 · ARCHIVED <span>what never goes</span></div>
            ${lk('Never archived', 'An archived chat that still needed you is the one mistake you can\'t see, so these always stay.')}
            <div class="lchips">${['Managers', 'Pinned', 'A title you typed', 'Open asks', 'Queued messages', 'Seats from the Claude app', 'Working now'].map(x => `<span>${LOCKI}${x}</span>`).join('')}</div>
            <p class="gfoot2">${ST.archived} archived so far. Search the chat list to bring one back.</p></div>
        </div>
        <div class="gbox"><div class="glab">KEPT THIS WAY <span>how chats behave</span></div><div class="lkgrid">
          ${lk('Long chats squeeze themselves', 'Off would make a long chat stop dead at the context wall mid-job.')}
          ${lk('An idle chat lets go of the Mac after 10 min', 'It picks back up on your next message, so a longer wait buys nothing.')}
          ${lk('A question card never holds the chat', 'Your answer arrives as a new message, so the chat isn\'t stuck waiting on the box.')}
          ${lk('Chats keep going through an HQ restart', 'A restart or update never stops a reply halfway.')}
          ${lk('A chat started by another sits under it', 'You can always see which manager started what.')}
          ${lk('Done chats go green with ✅', 'One look for done everywhere; the archive reads the same mark.')}</div></div>
        <details class="gbox cmore"><summary class="glab">MORE</summary>
          <div class="sgroup">${r2(`${tag('WORKING')} Squeeze a long chat while it sits idle`, tg('idleCompact'), 'A chat that sits idle past 200K squeezes before you come back, so your next message starts fast.')}
          ${r2(`${tag('WORKING')} A message sent while a chat works`, seg('msgWhileWorking', [['now', 'Goes in now'], ['wait', 'Waits its turn']]), 'Waits its turn holds it until the reply ends.')}
          ${st.autoArchive ? r2(`${tag('DONE ✅')} Only archive chats I have opened`, tg('archiveOnlyOpened'), 'Off: a done chat goes even if you never opened it. It\'s one tap away in Archived.') : ''}</div></details>`;
    }
    case 'models': {
      const who = MWHO, mk = who === 'head' ? 'headModel' : 'workerModel', ek = who === 'head' ? 'headEffort' : 'workerEffort', whoName = who === 'head' ? 'Managers' : 'Workers';
      const mn = id => (MODEL_INFO[id] || [id])[0], big = id => id === 'claude-opus-5-5' || id === 'claude-sonnet-5-5';
      const sum = (m, e) => `${mn(st[m])}${big(st[m]) && st.oneM ? ' · 1M' : ''} · ${(EFFORTS.find(x => x[0] === st[e]) || [, st[e]])[1]}`;
      const MC = { 'claude-opus-5-5': '#b18cff', 'claude-sonnet-5-5': '#5fa8ff', 'claude-haiku-5-5': '#3ddc97', 'claude-fable-5-2': '#ffc83d' };
      const DESC = { 'claude-opus-5-5': 'Deepest thinking, for hard builds and big calls', 'claude-sonnet-5-5': 'Fast and strong, for most everyday work', 'claude-haiku-5-5': 'Quickest, and lightest on your plan', 'claude-fable-5-2': 'Newest frontier model, uses the most' };
      const mcard = id => { const [n, , dots] = MODEL_INFO[id], [fam, ver] = n.split(' '), on = st[mk] === id, bars = Math.min(4, dots);
        return `<div class="mcard2${on ? ' on' : ''}" style="--mc:${MC[id] || 'var(--blue)'}" data-mpick="${id}"><div class="mtop"><span class="mfam"><i></i>CLAUDE</span>${on ? `<em>${whoName}</em>` : ''}</div>
          <div class="mname">${esc(fam.toUpperCase())} <small>${esc(ver || '')}</small></div><p>${DESC[id] || ''}</p>
          <div class="muse">Plan use <span>${[1, 2, 3, 4].map(i => `<i class="${i <= bars ? 'on' : ''}"></i>`).join('')}</span></div>
          ${on && big(id) ? `<div class="seg mseg">${[[false, 'Standard'], [true, '1M memory']].map(([v, l]) => `<button data-onem="${v}" class="${!!st.oneM === v ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}</div>`; };
      const EI = EFFORTS.findIndex(x => x[0] === st[ek]), ED = ['Quick answers, light thinking', 'Thinks when it needs to', 'Thinks each step through', 'Thinks long on the hard parts', 'Thinks as long as it takes'];
      const R = 130, cx = 170, cy = 165, pt = i => { const t = Math.PI - i * Math.PI / 4; return [cx + R * Math.cos(t), cy - R * Math.sin(t)]; };
      const arc = i => { const [x, y] = pt(i); return `M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}`; };
      const [nx, ny] = pt(EI), lab = [['Low', -42, 4], ['Medium', -46, -16], ['High', 0, -30], ['Extra', 40, -16], ['Max', 36, 4]];
      const gauge = `<svg class="gauge" viewBox="0 -10 340 210"><path d="M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${cx + R} ${cy}" class="gtrack"/>${EI > 0 ? `<path d="${arc(EI)}" class="gfill"/>` : ''}
        <line x1="${cx}" y1="${cy}" x2="${(cx + (nx - cx) * .72).toFixed(1)}" y2="${(cy + (ny - cy) * .72).toFixed(1)}" class="gneedle"/><circle cx="${cx}" cy="${cy}" r="11" class="gknob"/>
        ${EFFORTS.map(([v, l], i) => { const [x, y] = pt(i); return `<g class="gpt${i <= EI ? ' on' : ''}" data-k="${ek}" data-v="${v}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="16" class="ghit"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" class="gdot"/>${i === EI ? `<g class="gpill"><rect x="${(x - 30).toFixed(1)}" y="${(y - 44).toFixed(1)}" width="60" height="26" rx="7"/><text x="${x.toFixed(1)}" y="${(y - 26).toFixed(1)}">${l}</text></g>` : `<text class="gtx" x="${(x + lab[i][1]).toFixed(1)}" y="${(y + lab[i][2]).toFixed(1)}">${l}</text>`}</g>`; }).join('')}</svg>`;
      return `<div class="gbox"><div class="glab">WHO STARTS ON WHAT</div><div class="accts2">
          ${[['head', 'Managers', 'headModel', 'headEffort', 'Your CEO and the managers that run your team'], ['worker', 'Workers', 'workerModel', 'workerEffort', 'The jobs managers hand out, and new chats you open']].map(([w, n, m, e, d]) => `<button class="whoc${who === w ? ' on' : ''}" data-who="${w}"><b>${n}</b><strong>${sum(m, e)}</strong><span>${d}</span></button>`).join('')}</div>
          <p class="gnote2">Opus 5.5 gives the best results. Keep it on your managers: they plan the work, hand it out and check it. A chat you switch by hand keeps its own pick.</p></div>
        <div class="gbox"><div class="glab">MODEL FOR ${whoName.toUpperCase()} <span>${sum(mk, ek)}</span></div><div class="mgrid">${Object.keys(MODEL_INFO).map(mcard).join('')}</div></div>
        <div class="g2 mlow"><div class="gbox"><div class="glab">EFFORT FOR ${whoName.toUpperCase()}</div><div class="gwrap">${gauge}<div class="gval">${(EFFORTS[EI] || [, st[ek]])[1].toUpperCase()}</div><div class="gdesc">${ED[EI] || ''}. More effort uses more of your plan.</div></div></div>
          <div class="mcol"><div class="gbox"><div class="glab">REPLY LANGUAGE</div><div class="sgroup">${r2('Reply language', sel('replyLanguage', [['match', 'Matches what you write'], ...['English', 'Spanish', 'French', 'Portuguese', 'German', 'Italian', 'Japanese'].map(x => [x, x])]), 'Claude answers in this language, whatever you write in.')}</div></div>
            <div class="gbox"><div class="glab">KEPT THIS WAY</div>
              ${[['Claude models only', 'HQ stays Claude-only: one maker, one plan, nothing extra to wire up.'], ['A chat you switch by hand keeps its pick', 'Changing these only sets what new chats start on.'], ['Changes apply when a chat next starts', 'An idle chat restarts on your next message and picks them up.']].map(([t, d]) => `<div class="lkrow"><span class="lksq">${LOCKI}</span><div><b>${t}</b><span>${d}</span></div><em class="lockp">${LOCKI} LOCKED</em></div>`).join('')}</div></div></div>
        <details class="gbox cmore"${MMORE ? ' open' : ''}><summary class="glab">MORE</summary><div class="sgroup">
          ${r2('Fast mode', tg('fastMode'), 'Quicker answers where the model supports it. Uses more of your plan.')}
          ${r2('Backup model when the main one is busy', sel('fallbackModel', modelOpts('None')), 'When the main model is busy, a chat carries on on this one.')}
          ${r2('Model for helper agents', sel('helperModel', modelOpts('Same as the chat')), 'The small agents a chat sends off for searches and side jobs.')}
          ${r2('Show thinking summaries', tg('thinkingSummaries'), 'A short summary of what Claude thought, above its answer.')}
          ${r2('Answer style', seg('answerStyle', [['plain', 'Plain'], ['why', 'Explains why'], ['teach', 'Teaches you']]), 'How answers are written: plain, explaining why, or teaching as it goes.')}
          ${r2('Chats remember across chats', tg('memoryAcross'), 'Chats keep notes on you and your work, and read them in the next chat.')}
          ${r2('Sign git commits as Claude', seg('gitSign', [['on', 'On'], ['off', 'Off']]), 'The "Co-Authored-By: Claude" line on commits chats make.')}
          ${r2('Model and effort chips on each chat', tg('modelChips'), 'The model and effort pickers at the top of each chat.')}</div></details>`;
    }
    case 'usage': {
      const wk = u?.week, fh = u?.fiveHour, wp = wk ? Math.round(wk.utilization * 100) : null;
      const left = t => { if (!t) return ''; let m = Math.max(0, Math.round((t * 1000 - Date.now()) / 6e4)); const d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); m %= 60; return d ? `${d} d ${h} h` : h ? `${h} h ${m} m` : `${m} m`; };
      const ring = (pc, r, sw, cls) => { const c = 2 * Math.PI * r; return `<circle r="${r}" cx="0" cy="0" class="urtrack" stroke-width="${sw}"/>${pc != null ? `<circle r="${r}" cx="0" cy="0" class="${cls}" stroke-width="${sw}" stroke-dasharray="${(c * Math.min(1, pc / 100)).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90)"/>` : ''}`; };
      const warn = st.warnAt ? (() => { const t = (st.warnAt / 100) * 2 * Math.PI - Math.PI / 2; return `<line x1="${(88 * Math.cos(t)).toFixed(1)}" y1="${(88 * Math.sin(t)).toFixed(1)}" x2="${(118 * Math.cos(t)).toFixed(1)}" y2="${(118 * Math.sin(t)).toFixed(1)}" class="urwarn"/>`; })() : '';
      const small = (w, name) => { const pc = w ? Math.round(w.utilization * 100) : null; return `<div class="usm"><svg viewBox="-70 -70 140 140">${ring(pc, 60, 9, 'urfill')}<text y="${pc != null ? 8 : -2}" class="usn">${pc != null ? pc + '%' : '–'}</text>${pc == null ? '<text y="20" class="usl">NO READING</text>' : ''}</svg><b>${name}</b><span>${w ? 'resets in ' + left(w.resetsAt) : 'shows after a reply'}</span></div>`; };
      return `<div class="gbox"><div class="glab">USAGE <span>${u ? `this Mac's Claude plan · read at ${tm(u.at)}` : 'shows after a reply'}</span></div>
          <div class="urow"><div class="ubig2"><svg viewBox="-125 -125 250 250">${ring(wp, 103, 16, 'urfill big')}${warn}<text y="10" class="ubn">${wp != null ? wp : '–'}<tspan class="ubp">%</tspan></text><text y="42" class="usl">USED</text></svg>
            <div><b>This week</b><span>${wk ? 'resets in ' + left(wk.resetsAt) : 'Send any message and it shows here'}</span></div></div>
            ${small(fh, '5 hours')}</div>
          <div class="sgroup utop">${r2('Warn me at', seg('warnAt', [[0, 'Off'], [50, '50%'], [80, '80%'], [90, '90%']]), 'One notice in HQ the first time the week crosses it. The mark on the ring shows where.')}</div></div>
        <div class="g2"><div class="gbox"><div class="glab">CHATS AT ONCE</div>
            <div class="cnow"><b>${st.maxRunning}</b><div><strong>at once</strong><span>${ST.running} running now${ST.queued ? `, ${ST.queued} waiting in line` : ''}</span></div></div>
            <div class="cgrid2">${Array.from({ length: 12 }, (_, i) => i + 1).map(n => `<button data-k="maxRunning" data-v="${n}" class="${n <= st.maxRunning ? 'on' : ''}">${n}</button>`).join('')}</div>
            <p class="gnote2">Each running chat spends your plan. Extra chats wait in line and start by themselves.</p></div>
          <div class="mcol"><div class="gbox"><div class="glab">WHEN THE PLAN RUNS OUT</div>
              ${[['wait', 'Wait for the reset and carry on', 'Chats pause where they are and pick up by themselves when the plan is back.'], ['stop', 'Stop and tell me', 'Chats stop, and each carries on when you next write to it.']].map(([v, t, d]) => `<button class="ucard${st.onLimit === v ? ' on' : ''}" data-k="onLimit" data-v="${v}"><i></i><div><b>${t}</b><span>${d}</span></div></button>`).join('')}</div>
            <div class="gbox"><div class="glab">KEPT THIS WAY</div>
              ${[['One Claude account, no hopping', 'One person, one account. HQ never switches you onto another.'], ['The week resets when Anthropic\'s does', 'Any other start would make the meter lie.']].map(([t, d]) => `<div class="lkrow"><span class="lksq">${LOCKI}</span><div><b>${t}</b><span>${d}</span></div><em class="lockp">${LOCKI} LOCKED</em></div>`).join('')}</div></div></div>
        ${(sh => sh ? `<div class="gbox"><div class="glab">WHAT USED IT THIS WEEK</div><div id="ushare">${sh}</div></div>` : '')(shareHTML())}
        <details class="gbox cmore"><summary class="glab">MORE</summary><div class="sgroup">
          ${r2('Effort cap for every chat', sel('effortCap', [['', 'No cap'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra']]), 'No chat thinks harder than this, whatever its own effort says.')}
          ${r2('Usage ring on your picture', tg('usageRing'), 'The ring round your picture at the bottom of the left bar fills as the week is used.')}</div></details>`;
    }
    case 'business': return businessPane();
    case 'team': {
      // laid out like the owner's LOYA screen (Dec 14): you, the CEO, then one colored card per manager. Own code.
      const ceo = ceoChat(), heads = S.chats.filter(c => c.kind === 'ceo' && c !== ceo && !c.archived).sort((x, y) => (y.project === 'system') - (x.project === 'system'));
      const TD = { system: 'builds and fixes the tools your work runs on, HQ included', money: 'tracks spending, bills and money to chase', social: 'keeps your people log: who you know, how, and who can help', content: 'plans and makes your posts and videos', br80: 'markets your projects and finds the next customers' };
      const HUE = ['#6cc8f7', '#3ddc97', '#b18cff', '#ffb347', '#5fa8ff', '#ff8aa8', '#7ee0d0'];
      const pname = id => S.projects.find(p => p.id === id)?.name || id;
      const state = c => c.status !== 'idle' && c.status ? ['work', 'Working'] : c.waiting || c.blocked ? ['wait', 'Waiting on you'] : ['ok', 'Ready'];
      const chip = c => `${esc(MODEL_INFO[c.model]?.[0] || (c.seat ? 'Claude app' : 'Opus 5.5'))}${c.effort ? ' · ' + esc((EFFORTS.find(e => e[0] === c.effort) || [, c.effort])[1]) : ''}`;
      const mcard = (c, i) => { const [em, nm] = splitE(c.title), col = FOLDER_LOOK[c.project]?.[1] || HUE[i % HUE.length], [sk, sl] = state(c);
        return `<button class="tmc" style="--tc:${col}" data-open="${c.id}"><div class="tmh"><span class="tmi">${em || '🧭'}</span><div><b>${esc(nm.toUpperCase())}</b>${c.reportsTo && c.reportsTo !== 'the owner' && c.reportsTo !== 'ceo' ? `<em>↑ ${esc(String(c.reportsTo).toUpperCase())}</em>` : ''}</div></div>
          <p>${esc(TD[c.project] || `manages the ${pname(c.project)} section: its chats and its jobs`)}</p><div class="tmf"><span class="tmst ${sk}"><i></i>${sl}</span><span class="tch">${chip(c)}</span></div></button>`; };
      const cst = ceo ? state(ceo) : null;
      return `<div class="gbox"><div class="glab">YOUR TEAM <span>tap a manager to open it</span></div>
          <div class="torg"><div class="tyou"><span>${esc((S.home?.owner || 'B')[0])}</span><b>You</b><em>${heads.length} managers</em></div><i class="tv"></i>
          ${ceo ? `<button class="tceo" data-open="${ceo.id}"><span class="tmi">👑</span><div><b>CEO</b><p>Your front door: every manager takes its asks as yours</p><div class="tmf"><span class="tmst ${cst[0]}"><i></i>${cst[1]}</span><span class="tch">${chip(ceo)}</span></div></div><em class="tsp">Speaks for you</em></button><i class="tv"></i>` : ''}
          <div class="trep"><span>Report to the CEO</span></div></div>
          <div class="tmgrid">${heads.map(mcard).join('')}<button class="tadd" ${ceo ? `data-open="${ceo.id}"` : ''}><b>+</b><strong>Add a manager</strong><span>Ask your CEO: "add a manager for …". It gets its own chat and folder.</span></button></div></div>
        <div class="g2"><div class="gbox"><div class="glab">WHO OWNS WHAT <span>your CEO sends each kind of job to its owner</span></div><div id="owners">${(ST.owners || []).map((o, i) => `<div class="krow"><input class="sinput" data-oj="${i}" value="${esc(o.job)}"><select class="sel" data-oo="${i}">${S.projects.map(p => `<option value="${p.id}" ${p.id === o.owner ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select><button class="sbtn r" data-orm="${i}">Remove</button></div>`).join('')}</div>
        <button class="sbtn" id="oadd">+ Add a job</button> <button class="sbtn p" id="osave">Save owners</button></div>
          <div class="gbox"><div class="glab">KEPT THIS WAY</div>
            ${[['Managers cost nothing extra', 'They all run on your one Claude plan.'], ['The CEO speaks for you', 'Managers treat its asks as yours. Money, sending, posting and deleting still come to you.']].map(([t, d]) => `<div class="lkrow"><span class="lksq">${LOCKI}</span><div><b>${t}</b><span>${d}</span></div><em class="lockp">${LOCKI} LOCKED</em></div>`).join('')}</div></div>`;
    }
    case 'permissions': {
      // laid out like LOYA's Permissions (the owner 12-13): how new chats start, your four stops, then what chats can reach and which skills are on. Own code.
      const wk = Date.now() - 7 * 864e5, stops = ST.stops || [], ago = t => t > Date.now() - 864e5 ? agoOf(t) : dayWord(t);
      const STI = { money: '<path d="M12 3v18M16.5 7.5c-.8-1.3-2.4-2-4.5-2-2.6 0-4 1.3-4 3s1.4 2.5 4 3 4 1.4 4 3.2-1.6 3.3-4.2 3.3c-2.2 0-3.9-.8-4.8-2.3"/>', sending: '<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>', posting: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r=".6"/>', deleting: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>' };
      const sc = (k, n, d, col) => { const w = stops.filter(x => x.kind === k && x.at > wk).length; return `<div class="pstop" style="--c:${col}"><div class="psh"><span class="psi"><svg viewBox="0 0 24 24">${STI[k]}</svg></span>${tg('stop' + k[0].toUpperCase() + k.slice(1))}</div><b>${n}</b><span>${d}</span><em>${w ? `Asked you ${w} time${w === 1 ? '' : 's'} this week` : 'Nothing needed it this week'}</em></div>`; };
      const NM = { money: 'Money', sending: 'Speaking for you', posting: 'Going live', deleting: 'Deleting history or data', passed: 'Let through' };
      const last = stops.find(x => x.kind !== 'passed');
      const acc = (v, n, h, ic, rec) => `<label class="pacc ${v}"><input type="radio" name="acc" data-k="access" value="${v}" ${st.access === v ? 'checked' : ''}><span class="paci">${ic}</span><div><b>${n}${rec ? '<u>RECOMMENDED</u>' : ''}<i class="pchk">✓</i></b><span>${h}</span></div></label>`;
      const LG = n => { const h = [...String(n)].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7); return logoImg(n, 'pcxi', `<span class="pcxi lg" style="--h:${h % 360}">${esc(String(n).replace(/[^A-Za-z0-9]/g, '').slice(0, 1).toUpperCase())}</span>`); };
      const SL = { on: '<em class="cxs ok">Connected</em>', signin: '<em class="cxs ask">Needs sign-in</em>', bad: '<em class="cxs bad">Not answering</em>' };
      const conns = !CXN ? '<p class="sub2">Asking Claude what is connected…</p>' : `<div class="pcxg">${setupCards()}${CXN.connectors.filter(x => !/gmail/i.test(x.name)).map(x => `<div class="pcx">${LG(x.name)}<b>${esc(x.name)}</b><span>From your Claude account</span>${SL[x.status] || ''}${x.status === 'on' ? '' : '<button class="sbtn" data-cweb>Sign in</button>'}</div>`).join('')}${(CXN.catalog || []).map(x => `<div class="pcx">${LG(x.name)}<b>${esc(x.name)}</b><span>Not added yet</span><button class="sbtn p" data-pcadd="${esc(x.id)}">Connect</button></div>`).join('')}</div>`;
      const sk = SKL ? SKL.filter(x => !skq || `${x.name} ${x.description}`.toLowerCase().includes(skq.toLowerCase())) : [];
      const skills = !SKL ? '<p class="sub2">Loading skills…</p>' : `<div class="psk"><div class="pskn"><b>${SKL.filter(x => x.on).length}</b><span>of ${SKL.length} on</span></div><div class="pskq"><input class="sinput" id="pskq" placeholder="Find a skill" value="${esc(skq)}" autocomplete="off"><button class="sbtn" data-go="#/skills">› Open Skills</button></div>
        <div class="pskl">${sk.map(x => `<div class="pski"><div><b>${esc(x.name)}</b><span>${esc(short(x.description || '', 150))}</span></div><label class="tg"><input type="checkbox" data-skon="${esc(x.name)}" ${x.on ? 'checked' : ''}><i></i></label></div>`).join('') || '<p class="sub2">No skill matches.</p>'}</div></div>`;
      return `<h2>PERMISSIONS</h2>
        <section class="pbox"><h5>NEW CHATS START IN</h5><div class="paccg">${acc('auto', 'AUTO', "Claude checks each risky step before it runs, and stops for the ones that need you.", '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>', true)}${acc('full', 'FULL ACCESS', "Chats act without asking first: they can change files, run any command and finish the job.<br><b class=\"pstill\">Your stops below still ask you.</b>", '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>')}</div>
          <label class="pask"><input type="radio" name="acc" data-k="access" value="ask" ${st.access === 'ask' ? 'checked' : ''}><span>Ask me first: every command and file change shows as a Needs your OK card.</span></label>
          <p class="sub2">For every new chat and manager on this Mac.</p></section>
        <section class="pbox"><h5>YOUR STOPS <small>always ask you first, even in Full access</small></h5><div class="pstops">${sc('money', 'MONEY', 'Payments, refunds, prices, checkout and billing', '#3ddc84')}${sc('sending', 'SPEAKING FOR YOU', 'Emails, texts, DMs and messages to people', '#3cc5f7')}${sc('posting', 'GOING LIVE', 'Posts, stories, ads and uploads to your accounts', '#b18cff')}${sc('deleting', 'DELETING HISTORY OR DATA', 'Deleting folders and data, wiping git history', '#ff5257')}</div>
          ${last ? `<p class="plast">Last one: <b>${esc(NM[last.kind] || last.kind)}</b> · ${esc(short(last.what, 90))}${last.chat ? ` · in ${esc(last.chat)}` : ''} · ${esc(ago(last.at))}</p>` : ''}
          ${stops.length ? `<h5 class="pmid">LATELY</h5><div class="plist">${stops.slice(0, 8).map(x => `<div><b>${esc(NM[x.kind] || x.kind)}</b> · ${esc(short(x.what, 110))}${x.chat ? ` · <span>in ${esc(x.chat)}</span>` : ''} · <span>${esc(ago(x.at))}</span></div>`).join('')}</div>` : ''}</section>
        <section class="pbox"><h5>QUESTIONS YOU ALWAYS ALLOW <small>tap Always allow on a question card to add one</small></h5>${!ALW ? '<p class="sub2">Loading…</p>' : ALW.length ? `<div class="plist alw">${ALW.map(x => `<div><span><b>${esc(x.rule)}</b> · ${esc(short(x.a, 60))}${x.chat ? ` · <span>from ${esc(x.chat)}</span>` : ''} · <span>${esc(ago(x.at))}</span></span><button class="sbtn r" data-alwrm="${esc(x.id)}">Remove</button></div>`).join('')}</div>` : '<p class="sub2">None yet. Chats will not ask you these again once you add one.</p>'}</section>
        <div class="pcols"><section class="pbox"><h5>CONNECTIONS <small>what chats can reach</small></h5>${conns}</section><section class="pbox"><h5>SKILLS <small>on means chats can use it</small></h5>${skills}</section></div>
        ${grp('More', [r2('Show each auto yes', tg('showAutoYes'), 'A small line inside the steps for every yes HQ gave for you.'),
          r2('Chats can use the browser', tg('toolBrowser'), 'Claude in Chrome, your real Chrome.'), r2('Chats can make Pages', tg('toolPages')), r2('Chats can hand you files', tg('toolFiles')),
          r2('Extra folders chats may reach', `<textarea class="stext" data-list="extraDirs" placeholder="One folder per line, like ~/Desktop" style="width:300px;min-height:60px">${esc(st.extraDirs.join('\n'))}</textarea>`),
          r2('Always allow', `<textarea class="stext" data-list="allowRules" placeholder="One rule per line, like Bash(git status)" style="width:300px;min-height:60px">${esc(st.allowRules.join('\n'))}</textarea>`),
          r2('Never allow', `<textarea class="stext" data-list="denyRules" placeholder="One rule per line, like Bash(git push:*)" style="width:300px;min-height:60px">${esc(st.denyRules.join('\n'))}</textarea>`, 'Lists save when you leave the box.')])}
        ${locked(['Sending, posting, spending and deleting always need your OK in your own words', 'A question card from a chat always comes to you, unless you tapped Always allow for that kind of question', 'Keys stay in your Mac Keychain and never go to a chat as text'])}`;
    }
    case 'apikeys': {
      const scopes = [['global', 'Every chat'], ...S.sections.map(s => [s.id, s.name])];
      return `<h2>API KEYS</h2><p class="sub2">Keys live in your Mac's Keychain. HQ shows only the last 4 and hands each key to chats as a setting with its name.</p>
        ${grp('', (ST.keys.length ? ST.keys : []).map(k => r2(`${esc(k.name)} ${k.works === false ? '<span class="warnc">missing</span>' : k.works ? '<span class="okc">works</span>' : ''}`, `<span class="sub2">••••${esc(k.last4)}</span><button class="sbtn r" data-krm="${esc(k.name)}" data-ks="${esc(k.scope)}">Remove</button>`, `${esc(scopes.find(s => s[0] === k.scope)?.[1] || k.scope)}${k.label ? ' · ' + esc(k.label) : ''}`)).concat(ST.keys.length ? [] : [r2('No keys yet', '')]))}
        <h3>Add a key</h3><div class="sgroup" style="padding:14px 16px"><div class="krow"><input class="sinput" id="kname" placeholder="Name, like OPENAI_API_KEY"><input class="sinput" id="kval" type="password" placeholder="Paste the key"><select class="sel" id="kscope">${scopes.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div><input class="sinput" id="klabel" placeholder="Label (optional)" style="margin:6px 0"><button class="sbtn p" id="kadd">Save to Keychain</button> <button class="sbtn" id="kcheck">Check all</button></div>`;
    }
    case 'skillsl': {
      // laid out like LOYA's (the owner 12-13): the count, what waits, then your own chats and what went on lately. Own code.
      const W = ST.heldSkills || [], L = ST.skillsLately || [], n = W.length;
      const nice = x => String(x).replace(/^.*:/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      const src = x => x === 'yours' ? 'Made by a chat' : x === 'claude.ai' ? 'From claude.ai' : String(x || '').replace(/^plugin: /, 'Plugin: ');
      const how = x => x.how === 'own' ? 'Your chat, on by itself' : 'You said yes';
      const wait = W.map(x => `<div class="skw"><span class="skwi">💬</span><div class="skwm"><b>${esc(nice(x.name))}</b><code>/${esc(x.name)}</code><p>${esc(x.description || '')}</p>
        <div class="skwt"><span class="skchip">${esc(src(x.source))}</span>${x.at ? `<span class="skday">${esc(dayWord(x.at))}</span>` : ''}</div>
        <div class="skwb"><button class="sbtn p" data-sy="${esc(x.name)}">Yes, turn it on</button><button class="sbtn r" data-sn="${esc(x.name)}">No</button><button class="sklink" data-sread="${esc(x.name)}">Read what it tells chats</button></div></div></div>`).join('');
      return `<h2>SKILLS</h2>
        <div class="skcount"><b>${n}</b><div><h4>${n ? `new skill${n === 1 ? '' : 's'} wait${n === 1 ? 's' : ''} for your yes` : 'Nothing waiting for your yes'}</h4><span>${n ? `${n === 1 ? 'It stays' : 'Each one stays'} off in every chat until you say yes.` : 'New skills show up here before any chat can use them.'}</span></div></div>
        ${n ? `<section class="skcard"><h5>WAITING</h5>${wait}</section>` : ''}
        <div class="skcols"><section class="skcard"><h5>YOUR OWN CHATS</h5>
          <div class="skrow"><div><b>Skills my own chats make go on by themselves</b><span>On: a skill one of your chats makes or installs is on right away. Skills from anywhere else still wait.</span></div>${tg('ownSkillsOn')}</div>
          <div class="skrow"><div><b>Everything else waits for your yes</b><span>A skill that shows up from claude.ai or a plugin stays off until you say yes here.</span></div>${tg('holdNewSkills')}</div>
          <div class="skrow lk"><span class="sklock">${LOCKI}</span><div><b>Community skills always wait for you</b><span>A skill someone else made can't reach your chats without your yes, and a new version of one waits again.</span></div><em class="lkpill">${LOCKI}LOCKED</em></div></section>
          <section class="skcard"><h5>LATELY</h5>${L.length ? L.slice(0, 8).map(x => `<div class="sklate"><i>⚡</i><b>${esc(nice(x.name))}</b><span>${how(x)} · ${esc(x.at > Date.now() - 864e5 ? agoOf(x.at) : dayWord(x.at))}</span></div>`).join('') : '<p class="sub2">Nothing new lately.</p>'}</section></div>
        <button class="sbtn" data-go="#/skills">Open all skills</button>`;
    }
    case 'rules': return rulesPane() + watchCard();
    case 'info': {
      // laid out like the owner's LOYA Information screen (12-14): My card, Travel, Emails, Addresses, Businesses. Saves on its own.
      const pf = ST.profile || {}, F = pf.fields || [], E = pf.emails || [], A = pf.addresses || [], B = pf.businesses || [];
      const today = new Date().toISOString().slice(0, 10), dd = x => x ? new Date(x + 'T12:00').toLocaleString('en-US', { month: 'short', day: 'numeric' }).toUpperCase() : '';
      const T = (pf.trips || []).map((t, i) => ({ ...t, i })).filter(t => (t.to || t.from || today) >= today).sort((x, y) => (x.from || '').localeCompare(y.from || ''));
      const lines = 2 + F.length + E.length + A.length + B.reduce((n, b) => n + Object.keys(b).length, 0) + (pf.trips || []).length;
      const X = (k, i) => `<button class="ifx" data-prm="${k}" data-i="${i}" title="Remove">×</button>`;
      const row = (k, i, x) => `<div class="ifr"><input class="ifl" data-pl="${k}" data-i="${i}" value="${esc(x.label || '')}" placeholder="Label"><input class="ifv${/^phone$/i.test(x.label) ? ' big' : ''}" data-pv="${k}" data-i="${i}" value="${esc(x.value || '')}" placeholder="Type it here">${X(k, i)}</div>`;
      const adr = (k, i, x) => { const v = addrParts(x); return `<div class="iad"><div class="iadh"><input class="ifl" data-pl="${k}" data-i="${i}" value="${esc(x.label || '')}" placeholder="Label, like Home">${X(k, i)}</div><div class="iadg">${ADDRF.map(([f, l, ac]) => `<label class="iaf f-${f}"><em>${l}</em><input data-pa="${k}" data-i="${i}" data-f="${f}" value="${esc(v[f] || '')}" autocomplete="${ac}"${f === 'zip' ? ' inputmode="numeric"' : ''}></label>`).join('')}</div></div>`; };
      const row0 = row; const rowA = (k, i, x) => /^(home|address)$/i.test(x.label || '') ? adr(k, i, x) : row0(k, i, x);
      const empty = l => `<div class="ifr none"><span class="ifl">${l}</span><span class="ifv">Not added</span><button class="ifadd" data-fadd="${l}">Add</button></div>`;
      const has = l => F.some(f => (f.label || '').toLowerCase() === l.toLowerCase());
      const fi = F.map((f, i) => [f, i]), ph = fi.filter(([f]) => /^phone$/i.test(f.label)), rest = fi.filter(([f]) => !/^phone$/i.test(f.label));
      const mine = [...ph.map(([f, i]) => row('fields', i, f)), ...(has('Phone') ? [] : [empty('Phone')]), ...(has('Email') ? [] : [empty('Email')]), ...(has('Home') ? [] : [empty('Home')]), ...rest.map(([f, i]) => rowA('fields', i, f))].join('');
      const home = F.find(f => /^home$/i.test(f.label))?.value, now = (pf.trips || []).filter(t => t.from && t.from <= today && (!t.to || t.to >= today)).sort((x, y) => x.from.localeCompare(y.from)).pop(); // a one-way trip with no return date still counts as where you are until the next one starts
      const plane = '<svg viewBox="0 0 24 24"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></svg>';
      // every trip shows its full note plus the flight details, each one editable, so the times, airline, confirmation and return are right there (the owner via TRAVEL 12-22: "shows no real info")
      const TF = [['airline', 'Airline'], ['flight', 'Flight number'], ['leaves', 'Leaves'], ['lands', 'Lands'], ['conf', 'Confirmation'], ['back', 'Return flight']];
      const plan = t => /^(planning|not booked)/i.test(t.note || '');
      const trip = t => `<div class="itr"><div class="itd"><b>${dd(t.from)}</b>${t.to ? `<span>to ${dd(t.to)}</span>` : ''}</div><div class="itm"><div><strong>${esc(t.place || '')}</strong>${plan(t) ? ` <strong class="itn">(${esc(t.note)})</strong>` : ''}${t.by ? `<span class="itby">Added by ${esc(t.by)}</span>` : ''}</div>${t.note && !plan(t) ? `<p>${/\bfrom\b|flight|airline|southwest|delta|united|american|jetblue|alaska/i.test(t.note) ? plane : ''}<span>${esc(t.note)}</span></p>` : ''}<div class="itf">${TF.map(([f, l]) => `<label><em>${l}</em><input data-tp="${t.i}" data-f="${f}" value="${esc(t[f] || '')}" placeholder="Not saved yet"></label>`).join('')}</div></div>${X('trips', t.i)}</div>`;
      const BL = { email: 'Business email', type: 'Type', role: 'Your role', brand: 'Brand', address: 'Address', phone: 'Business phone', ein: 'EIN', website: 'Website', logo: 'Logo', other: 'Other' };
      const biz = B.map((b, i) => `<div class="ibz"><div class="ibh"><input class="ibn" data-bz="${i}" data-f="name" value="${esc(b.name || '')}" placeholder="Business name"><span class="itby">Business forms only</span></div>
        <div class="ibt">${Object.keys(BL).filter(k => k in b).map(k => `<label class="ibf"><em>${BL[k]}</em><input data-bz="${i}" data-f="${k}" value="${esc(b[k] || '')}" placeholder="Type it here"><button class="ifx" data-bzf="${i}" data-f="${k}" title="Remove">×</button></label>`).join('')}</div>
        <div class="iadds">${Object.keys(BL).filter(k => !(k in b)).map(k => `<button data-bza="${i}" data-f="${k}">+ ${k === 'email' ? 'Business email' : BL[k]}</button>`).join('')}${i === B.length - 1 ? '<button id="bzadd">+ Add a business</button>' : ''}<button class="ibrm" data-bzrm="${i}">Remove this business</button></div></div>`).join('');
      return `<div class="ihead"><span><b>${lines}</b> lines</span><span>${LOCKI}Only on this Mac. Never passwords, cards or SSNs.</span></div>
        <section class="gbox icard"><div class="imh"><i class="iav">${esc((pf.goesBy || pf.name || '?')[0].toUpperCase())}</i><div><input id="pname" class="inm" value="${esc(pf.name || '')}" placeholder="Your name"><label class="igb">goes by <input id="pgoes" value="${esc(pf.goesBy || '')}" placeholder="name"></label></div><span class="ipill">Used first for bookings and sign-ups</span></div>
          ${mine}<div class="iadds"><button data-fadd="Instagram">+ Socials</button><button data-fadd="">+ Other</button></div></section>
        <section class="gbox"><div class="ish"><h4>TRAVEL</h4><b>${T.length}</b><span>every chat knows where you are</span></div>
          <div class="inow"><i></i><div><em>NOW</em><strong>${now ? esc(now.place) : home ? `Home · ${esc(home)}` : 'Home · add your home address on My card'}</strong></div></div>
          ${T.map(trip).join('')}
          ${ITRIP ? `<div class="itadd"><input type="date" id="tfrom"><input type="date" id="tto" title="Back (optional)"><input id="tplace" placeholder="Where"><input id="tnote" placeholder="Flight or note (optional)"><button class="sbtn p" id="tsave">Add</button><button class="sbtn" id="tcancel">Cancel</button></div>` : '<div class="iadds"><button id="tripadd">+ Add a trip</button></div>'}</section>
        <section class="gbox"><div class="ish"><h4>EMAILS</h4><span>chats fill these in on sign-ups · they never send</span></div>
          <div class="ibt">${E.map((x, i) => `<label class="ibf"><em><input data-pl="emails" data-i="${i}" value="${esc(x.label || '')}" placeholder="Label"></em><input data-pv="emails" data-i="${i}" value="${esc(x.value || '')}" placeholder="name@example.com">${X('emails', i)}</label>`).join('')}<button class="ibf iadd1" data-padd="emails"><b>+ Add an email</b><span>Gmail, Workspace, any</span></button></div></section>
        <section class="gbox"><div class="ish"><h4>ADDRESSES</h4><span>for checkouts and forms</span></div>${A.map((x, i) => adr('addresses', i, x)).join('')}
          <div class="iadds">${['Shipping', 'Billing', 'Mailing', 'Business'].map(l => `<button data-padd="addresses" data-lab="${l}">+ ${l}</button>`).join('')}<button data-padd="addresses" data-lab="">+ Another address</button></div></section>
        <section class="gbox"><div class="ish"><h4>BUSINESSES</h4><b>${B.length}</b><span>optional</span></div>${biz || '<div class="iadds"><button id="bzadd">+ Add a business</button></div>'}</section>`;
    }
    case 'notify': {
      // laid out like the owner's LOYA Notifications screen (12-14). HQ buzzes the Mac only; the phone needs the iPhone app.
      const qa2 = st.quietFrom, qb = st.quietTo, inQ = h => qa2 > qb ? (h >= qa2 || h < qb) : (h >= qa2 && h < qb), nowH = new Date().getHours() + new Date().getMinutes() / 60;
      const bz = ST.buzzes || [], cnt = re => bz.filter(x => re.test(x.title)).length, today = n => n ? `${n} today` : 'None today';
      const LOGO = `<i class="nlogo">${esc((st.appName || 'HQ').slice(0, 2).toUpperCase())}</i>`;
      const kind = (k, name, desc, emo, t1, t2, n, on, attr) => `<div class="nkind${on ? '' : ' off'}"><div class="nsamp">${LOGO}<div><div class="nsh"><em>${esc((st.appName || 'HQ').toUpperCase())}</em><u>SAMPLE</u></div><b>${emo} ${t1}</b><span>${t2}</span></div></div>
        <div class="nkh"><b>${name}</b>${attr || tg(k)}</div><p>${desc}</p><small>${today(n)}</small></div>`;
      const hrs = [...Array(24).keys()];
      const lk = (t, d) => `<div class="lkrow"><span class="lksq">${LOCKI}</span><div><b>${t}</b><span>${d}</span></div><em class="lockp">${LOCKI} LOCKED</em></div>`;
      return `<div class="ntop"><button class="sbtn" id="nreset">↺ Reset Notifications</button></div>
        <section class="gbox"><div class="nqh"><div class="ish"><h4>QUIET HOURS</h4><span>${st.quietOn ? `${hr(qa2)} to ${hr(qb)}` : 'off'}</span></div>${tg('quietOn')}</div>
          <div class="nbar">${hrs.map(h => `<i class="${st.quietOn && inQ(h) ? 'q' : ''}" title="${hr(h)}"></i>`).join('')}<s style="left:${(nowH / 24 * 100).toFixed(2)}%"></s></div>
          <div class="nlab"><span>12 AM</span><span style="left:25%">6 AM</span><span style="left:50%">12 PM</span><span class="now" style="left:${(nowH / 24 * 100).toFixed(2)}%">Now</span><span style="left:75%">6 PM</span><span style="left:100%">12 AM</span></div>
          ${st.quietOn ? `<div class="nft"><label>From ${sel('quietFrom', hrs.map(h => [h, hr(h)]))}</label><label>To ${sel('quietTo', hrs.map(h => [h, hr(h)]))}</label></div>` : ''}
          <p class="nsub">${st.quietOn ? `On: no banners from ${hr(qa2)} to ${hr(qb)}. Everything still waits for you inside HQ.` : 'Off: a buzz comes any time. Turn it on to hold buzzes overnight.'}</p></section>
        <section class="gbox" id="pnote"><div class="ish"><h4>ON YOUR PHONE</h4><span>loading…</span></div></section>
        <section class="gbox"><div class="ish"><h4>WHAT BUZZES ON THE MAC</h4><span>each kind on its own; a plan limit always buzzes</span></div>
          <div class="nkinds">${kind('notifyNeeds', 'Needs you', 'A chat stopped to ask you something.', '💬', 'Landing page', 'Can I post the new hero image?', cnt(/needs you/i), st.notifyNeeds)}
          ${kind('notifyDone', 'Done', 'A chat finished with nothing left for you.', '✅', 'Landing page', 'Done. Nothing in it waits on you.', cnt(/^done$/i), st.notifyDone)}
          ${kind('notifyError', 'Stopped with an error', 'A chat hit an error and stopped.', '⚠️', 'Stopped with an error', 'Video export', cnt(/error|plan limit/i), st.notifyError)}
          ${kind('', 'Evening recap', 'One buzz at night: chats worked today and decisions waiting.', '🌙', 'Evening recap', '6 chats worked today. 3 decisions waiting.', cnt(/recap/i), st.eveningRecap, `<label class="tg"><input type="checkbox" id="nrecap" ${st.eveningRecap ? 'checked' : ''}><i></i></label>`)}</div></section>
        <div class="lcols ncols"><section class="gbox"><div class="ish"><h4>WHERE IT BUZZES</h4></div>
          <div class="nwhere"><em>RIGHT NOW</em><span class="nchip dim"><svg viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="2"/></svg>Phone</span><span class="nchip ${st.notify ? 'on' : 'dim'}"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>Mac</span><p>${st.notify ? 'Your Mac: a banner in the corner of the screen.' : 'Nowhere yet. Turn on Mac banners below.'}</p></div>
          <div class="nrow"><div><b>Mac banners</b><span>A banner in the corner of your Mac. Off until you turn it on.</span></div>${tg('notify')}</div>
          <div class="nrow"><div><b>Phone notifications</b><span>On your iPhone through the HQ app. What comes is listed below.</span></div><em class="lockp" id="pnstat">…</em></div></section>
        <div><section class="gbox"><div class="ish"><h4>TRY IT</h4></div>
          <div class="ntry"><button class="sbtn p" id="testbuzz">🔔 Send a test buzz</button><span>Shows one banner on this Mac, even if banners are off or it's quiet hours.</span></div>
          <div class="nrow"><div><b>Evening recap time</b><span>When the night buzz comes.</span></div>${sel('eveningRecap', [[0, 'Off'], ...[17, 18, 19, 20, 21, 22].map(h => [h, hr(h)])])}</div></section>
        <section class="gbox"><div class="ish"><h4>KEPT THIS WAY</h4></div><div class="lkgrid">
          ${lk('Plan-limit buzzes always come', 'A chat that stops on a limit with no buzz looks broken; you can\'t act on what you don\'t hear.')}
          ${lk('Inside HQ you always see everything', 'Banners are extra. Turning them off never hides a chat, a card or a dot.')}</div></section></div></div>`;
    }
    case 'look': {
      const pal = PALETTES[st.sectionPalette] || PALETTES.ocean;
      const cap = x => String(x)[0].toUpperCase() + String(x).slice(1), th = THEMES.find(t => t[1] === st.mode && t[2] === st.kit && t[3] === st.accent);
      const spec = [['Theme', th ? th[0] : 'Your own'], ['Mode', `${cap(st.mode)} · ${cap(st.background)}`], ['Style', st.theme === 'loya' ? 'LOYA OS' : cap(st.theme)], ['Colors', `<i style="background:${st.accent}"></i>${KITS.find(k => k[0] === st.kit)?.[1] || ''}`], ['Font', { inter: 'Inter', sf: 'San Francisco' }[st.font] || cap(st.font)], ['Icons', cap(st.iconWeight)], ['Spacing', cap(st.spacing)], ['Text', st.textScale + '%'], ['Replies', cap(st.replies)], ['Clock', { 12: '12 hour', 24: '24 hour' }[st.clock] || 'Device']];
      const now = tm(Date.now()), bars = [30, 55, 42, 80].map(h => `<i style="height:${h}%"></i>`).join('');
      const job = `<div class="vjob"><b>1</b><div><strong>pick moved</strong><span>${esc(spec[2][1])} · ${esc(KITS.find(k => k[0] === st.kit)?.[1] || '')}</span><div class="vbar">${bars}</div></div></div>`;
      return card('THEME', `<div class="thg">${THEMES.map((t, i) => `<button class="th ${th === t ? 'on' : ''}" data-theme-i="${i}"><i style="background:radial-gradient(90% 120% at 0 0, ${t[5]}, ${t[4]} 65%)"><u style="background:${t[3]}"></u><u style="background:${t[3]};opacity:.55"></u></i><span>${t[0]}${th === t ? '<em>✓</em>' : ''}</span></button>`).join('')}</div>`)
      + card('PREVIEW', `<div class="pvw"><div class="vmac"><div class="vbarx"><s></s><s></s><s></s><em>${now}</em></div><div class="vin"><nav><b>${ICONS.doc.replace(/<path.*/, '')}</b><p class="on">Chats</p><p>Files</p><p>Needs you</p><p>Settings</p></nav><div class="vch"><h5>LOOK</h5><hr><hr><hr style="width:55%"><q>Make it pop</q>${job}<div class="vmsg">Message<i>↑</i></div></div></div></div><div class="vph"><div class="vst"><em>${now}</em><s></s></div><h5>CHATS</h5><div class="vr on"><i></i><u></u></div><div class="vr"><i></i><u></u></div><div class="vr"><i></i><u></u></div>${job}</div><dl>${spec.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>`, 'Redraws as you pick')
      // below the preview: laid out like the owner's LOYA Look screen recording (12-14)
      + lookRest(st, pal);
    }
    case 'keys': return keysPane();
    case 'phone': {
      const tabs = ['chats', 'needs', 'decisions', 'pages', 'settings'].filter(v => (st.phoneTabs || []).includes(v) || ['chats', 'settings'].includes(v));
      const ic = v => document.querySelector(`#mnav button[data-m="${v}"] svg`)?.outerHTML || '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/></svg>';
      const need = (S.chats || []).filter(c => c.l === 'you').length;
      const chip = (v, l) => `<button data-ptab="${v}" class="${tabs.includes(v) ? 'on' : ''}">${l}</button>`;
      const prow = (t, d, ctl) => `<div class="lrow"><div><b>${t}</b><span>${d}</span></div><div class="lrc">${ctl}</div></div>`;
      const ns = '<span class="lockp">NOT SET UP</span>';
      return `<div class="pvtop"><section class="lcard pvprev"><div class="pvph"><div class="pvsb"><b>9:41</b><em>${need ? `● ${need} need${need === 1 ? 's' : ''} you` : '● All clear'}</em><i></i></div><h5>${{ needs: 'NEEDS YOU', decisions: 'DECISIONS', pages: 'PAGES' }[st.phoneOpen] || 'CHATS'}</h5>${[0, 1, 2, 3, 4].map(i => `<div class="pvrow"><span class="${i === 1 ? 'y' : ''}"></span><div><i></i><i></i></div></div>`).join('')}<nav>${tabs.map(ic).join('')}</nav></div><p>${tabs.length} tab${tabs.length === 1 ? '' : 's'} on the bar. The same chats as the Mac, wherever you are.</p></section>
      <div class="pvright">${card('YOUR PHONE', prow('Shown in the menu', 'Chats and Settings always stay.', `<div class="chipsel pvchips">${chip('chats', 'Chats')}${chip('needs', 'Needs you')}${chip('decisions', 'Decisions')}${chip('pages', 'Pages')}${chip('settings', 'Settings')}</div>`)
        + prow('Live card on the lock screen', 'A card on the lock screen and in the island while chats work. Needs the HQ iPhone app.', ns)
        + prow('Phone opens on', 'Each time you open it fresh. Coming back mid-use keeps your place.', sel('phoneOpen', [['chats', 'Chats'], ['needs', 'Needs you'], ['decisions', 'Decisions'], ['pages', 'Pages']]))
        + prow('Open links in', 'Websites in replies open here. Pages from your chats always open in HQ.', seg('phoneLinks', [['safari', 'Safari'], ['chrome', 'Chrome']]))
        + prow('Use my Mac from my phone', 'See your Mac\'s screen on the phone and tap and type on it, for a sign-in or an Allow while you\'re away.', '<label class="tg"><input type="checkbox" id="pvmac"><i></i></label>')
        + prow('Allow phone notifications', 'Buzzes on the phone need the HQ iPhone app. Your Mac still buzzes.', ns))}
      ${card('CONNECT', `<div class="pvadd"><i><svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg></i><div><b>Add another phone</b><span>A code on this Mac, your iPhone's camera, and it's in. No password.</span></div></div><button class="glowbtn" id="showpair">Show a pairing code</button><div id="pairbox" hidden></div><p class="pvst">${m.tailscale === 'on' ? '<span class="okc">●</span> Your phone reaches HQ through Tailscale, which is on.' : '<span class="warnc">●</span> Tailscale is off, so your phone can\'t reach HQ.'}</p>`, 'a code pairs a phone for a year')}</div></div>
      ${card('VOICE', `<div class="pvvoice">${prow('Voice replies', 'Read new replies out loud.', tg('voiceReplies'))}${prow('Show words live', 'Replies appear as they are written, not all at once.', tg('liveWords'))}</div><div class="pvtry"><div class="pvth"><h4>TRY IT</h4><button class="glowbtn" id="voicetry">› Hear a sample</button></div><div class="pvbar"><em>VOICE</em><i id="pvlvl"></i></div><span>Hear how a reply sounds when HQ reads it out loud.</span></div>`, 'hear replies, talk instead of typing')}
      ${card('YOUR RECORDINGS', '<div id="recs"><p class="sub2">Loading…</p></div>', 'kept on this Mac for 14 days')}`;
    }
    case 'mac': {
      const d = ST.disk, pw = PWR || {}, hr = new Date(pw.until || 0).getHours();
      const now = new Date(), times = [18, 19, 20].map(h => { const t = new Date(now); t.setHours(h, 0, 0, 0); return [h, t.getTime()]; }).filter(([, t]) => t - Date.now() > 20 * 6e4);
      const bchip = (on, attrs, l) => `<button class="bchip ${on ? 'on' : ''}" ${attrs}>${l}</button>`;
      const bnow = pw.has ? (pw.onBattery ? `On battery, ${pw.pct}%.` : `On power${pw.pct != null ? `, ${pw.pct}%` : ''}.`) : '';
      const mrow = (t, dd, ctl) => `<div class="lrow"><div><b>${t}</b><span>${dd}</span></div><div class="lrc">${ctl}</div></div>`;
      const an = esc(st.appName || 'HQ');
      return `<section class="lcard mcload" id="mcload">${loadHtml(LOAD)}</section>
      <section class="lcard mcbat"><div class="mch"><i><svg viewBox="0 0 24 24"><rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 11v2"/><rect x="5" y="9" width="${pw.pct != null ? Math.max(1, Math.round(pw.pct / 100 * 12)) : 8}" height="6" rx="1" fill="currentColor" stroke="none"/></svg></i><div><b>Battery saver</b><span>Make the battery last until a time. Your chats keep working; heavy work waits till you're on power. ${bnow}</span></div></div>
        <div class="bchips">${times.map(([h, t]) => bchip(pw.mode === 'until' && hr === h, `data-pwu="${t}"`, `${h - 12} PM`)).join('')}${bchip(pw.mode === 'plug', 'data-pwm="plug"', 'Till I plug in')}${bchip(pw.mode === 'off' || !pw.mode, 'data-pwm="off"', 'Off')}</div></section>
      <section class="lcard mctidy"><i><svg viewBox="0 0 24 24"><path d="M14 4l6 6M4 20l9-9M12 6l6 6-7 7H5v-6z"/></svg></i><div><b>Tidy my Mac</b><span>${d ? `Disk ${d.pct}% full · ${d.free} GB free of ${d.total} GB. ` : ''}Looks first: nothing moves without your tap.</span></div><button class="sbtn op" id="tidymac">Look</button></section>
      <section class="lcard mcmain"><div class="mcprev"><div class="mclap"><div class="mcscr"><div class="mcbar"><b>● ${an}</b><span>File</span><span>Edit</span><em>${tm(Date.now())}</em></div><p class="mclog" id="mclog" hidden>✓ Opens at login</p><div class="mcwin"><div></div><div><i></i><i></i><i></i><i></i></div></div><div class="mcdock"><span></span><span></span><span></span><span class="hq">HQ${(S.chats || []).some(c => c.l === 'you') ? `<b>${(S.chats || []).filter(c => c.l === 'you').length}</b>` : ''}</span></div></div></div><div class="mcbase"></div><p>In the Dock. ${st.keepAwake ? 'The Mac stays awake while chats work.' : 'The Mac can sleep while chats work.'}</p></div>
        <div class="mcrows">${mrow('Keep the Mac awake while chats work', ST.awake ? '<span class="okc">Keeping awake now.</span> Sleeps once they\'re done.' : 'Stays awake while a chat works, lid open. Sleeps once they\'re done.', tg('keepAwake'))}
        ${mrow(`Start ${an} at login`, `${an} starts when you log in, so chats keep working with the window closed.`, '<label class="tg"><input type="checkbox" id="login"><i></i></label>')}
        ${mrow('Count on the Dock icon', 'The red number on the icon: every chat that needs you.', '<span class="okc">Always on</span>')}
        ${mrow('App name', 'What your app is called: the window title, the tab and the Mac banners.', `<input class="sinput sm" data-txt="appName" value="${an}">`)}</div></section>
      <div class="mcgrid"><section class="lcard"><h4>WHAT MACOS LETS IT DO <small id="mcpall"></small></h4><div id="mcperms">${[['scr', 'Your screen', 'Optional: chats see your screen when you ask'], ['ax', 'Click in your apps', 'Optional: chats click and type when you ask'], ['stt', 'Speech-to-text', 'Talk to your chats; runs on this Mac']].map(([k, t, dd]) => `<div class="mcperm" data-perm="${k}"><i></i><div><b>${t}</b><span>${dd}</span></div><em>…</em></div>`).join('')}</div></section>
        <div class="mccol"><section class="lcard"><h4>RIGHT NOW</h4><div class="mctiles"><div><i class="mcd ok"></i><div><b>Online</b><span>127.0.0.1:${ST.port}</span></div></div><div><i class="mcd ${m.signedIn ? 'ok' : 'bad'}"></i><div><b>Claude ${m.signedIn ? 'signed in' : 'signed out'}</b><span>${esc(m.version || 'chats run on your plan')}</span></div></div><div><b class="n">${ST.archived}</b><span>archived chats</span></div><div><b class="n">${ST.running}${ST.queued ? `<small> +${ST.queued}</small>` : ''}</b><span>chats working${ST.queued ? ', some waiting' : ''}</span></div></div></section>
        ${card('KEPT THIS WAY', `<div class="lkgrid mc1">${[[`${an} restarts itself if it stops`, 'Your phone and your chats lose the Mac the moment it stays down.'], ['Battery saver only holds back on battery', 'On power, everything runs at full speed.']].map(([t, dd]) => `<div class="lkrow"><span class="lksq">${LOCKI}</span><div><b>${t}</b><span>${dd}</span></div><span class="lockp">${LOCKI} LOCKED</span></div>`).join('')}</div>`)}</div></div>`;
    }
    case 'help': return `<h2>ACCOUNT & HELP</h2>${grp('', [r2('Claude login', esc(a.email || 'Signed out'), esc((a.plan || '').toUpperCase())), (a.email && a.signedIn !== false ? r2('Signed out?', '<span class="sub2">You\'re signed in.</span>') : r2('Signed out?', `<button class="sbtn signgo">${signin.st === 'wait' ? (signin.url ? 'Open the sign-in page again' : 'Opening…') : 'Sign in to Claude'}</button>`, signin.st === 'wait' ? 'Finish on the Claude page in your browser. This updates by itself.' : signin.st === 'fail' ? "The sign-in didn't finish. Try again." : 'Opens the Claude sign-in page in your browser.')), r2('Something broke?', '<button class="sbtn" data-p="updates">Go back a version</button>', 'Every saved version can be restored.')])}`;
    case 'updates': {
      const v = ST.version || {}, vm = String(v.version || '').match(/^v?([\d.]+)(?:-(\d+)-g(\w+))?/), big = vm ? vm[1] + (vm[2] ? '.' + vm[2] : '') : (v.version || '?'), sm = vm?.[3] || (v.changes || [])[0]?.hash || '';
      const an = esc(st.appName || 'HQ'), held = (ST.heldSkills || []).length, lately = (ST.skillsLately || []).filter(x => Date.now() - x.at < 7 * 864e5).length;
      const day = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const short = t => { t = String(t).replace(/^Settings ?[>›] ?/, ''); return esc(t.length > 92 ? t.slice(0, 90).replace(/\s+\S*$/, '') + '…' : t); };
      const lk = (t, dd) => `<div class="lkrow"><span class="lksq">${LOCKI}</span><div><b>${t}</b><span>${dd}</span></div><span class="lockp">${LOCKI} LOCKED</span></div>`;
      const steps = [['Saved', 'Every change is a version, the moment it is made'], ['Checked', 'Tested on a copy of HQ, never on yours'], ['Waits', 'No chat working, so nothing gets cut off'], ['In', 'HQ restarts in a second, back on the same chat']];
      return `<section class="lcard uphave"><div class="uph1"><small>YOU HAVE</small><div class="upv"><b>${esc(big)}</b>${sm ? `<em>(${esc(sm)})</em>` : ''}</div><span>${an} for Mac</span></div><div class="uph2"><button class="glowbtn" id="upback">Go back a version</button><p>${v.unsaved ? `${v.unsaved} change${v.unsaved === 1 ? ' is' : 's are'} being made right now; they're saved as a version when done.` : 'Everything is saved as a version.'} Server changes go in by themselves at a quiet moment.</p><p class="upbk" id="upbk" hidden>Tell a System chat: <q>roll HQ back to ${esc((v.changes || [])[1]?.hash || 'the last version')}</q>. Every version is kept, so this can be undone too.</p></div></section>
      <section class="lcard upskl"><h4>SKILLS <span>From your Claude account and your own</span></h4><div class="upsk"><div class="upn"><b id="upskn">…</b><small>UP TO DATE</small></div><div class="upn"><b>${held}</b><small>WAITING ON YOU</small></div><div class="upck"><span>Claude engine ${esc(m.version || '')}</span><button class="sbtn op" data-p="skillsl">Open Skills</button></div></div><div class="upline"><span class="uppill">● ${lately ? `${lately} came in this week` : 'Nothing new this week'}</span><span>New skills go in by themselves. Ones held for a look wait in Skills for your yes.</span></div></section>
      <div class="upgrid"><section class="lcard"><h4>HOW UPDATES GO IN</h4><div class="upsteps">${steps.map(([t, dd], i) => `<div><i>${i + 1}</i><b>${t}</b><span>${dd}</span></div>`).join('')}</div><div class="lkgrid mc1 upk">${lk('Updates go in at a quiet moment', 'HQ waits till no chat is working, then restarts by itself. Web changes show on your next reload.')}</div></section>
      <section class="lcard upnew"><h4>WHAT'S NEW</h4>${(v.changes || []).slice(0, 3).map((c, i) => { const vn = vm && vm[2] ? `${vm[1]}.${+vm[2] - i}` : c.hash; const parts = String(c.text).replace(/^Settings ?[>›] ?/, '').replace(/^Settings: /, "").split(/;\s+/).slice(0, 3); return `<div class="upwn ${i ? '' : 'on'}"><i></i><div><b>${an} ${esc(vn)}<em>${i ? '' : 'you have this · '}${esc(day(c.at))}</em></b>${parts.map(t => `<p>${short(t[0].toUpperCase() + t.slice(1))}</p>`).join('')}</div></div>`; }).join('') || '<p class="sub2">No versions yet.</p>'}</section></div>
      ${card('KEPT THIS WAY', `<div class="lkgrid mc1">${lk('Every change is kept as a version', `You can always step back. Now: ${esc(v.version || '')}, ${(v.changes || []).length} recent versions kept.`)}${lk('The Claude engine updates itself', `Claude Code keeps itself current. Now: ${esc(m.version || 'unknown')}.`)}${lk('An update never cuts a working chat', 'A chat mid-job finishes first; the restart waits for it.')}${lk('Friends get an update only when you ship it', 'Their copies change only after you say yes to a release.')}</div>`)}`;
    }
    case 'privacy': {
      const I = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
      const ic = { chat: I('<path d="M4 5h16v11H9l-5 4z"/>'), file: I('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>'), key: I('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>'), mic: I('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'), up: I('<path d="M12 19V5M5 12l7-7 7 7"/>'), phone: I('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>'), web: I('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'), id: I('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M14 10h4M14 14h4M6 16c1-2 5-2 6 0"/>'), box: I('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>'), fold: I('<path d="M3 7h6l2 2h10v10H3z"/>'), arrow: I('<path d="M7 17L17 7M9 7h8v8"/>'), shield: I('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'), bug: I('<rect x="8" y="7" width="8" height="12" rx="4"/><path d="M12 7V4M9 4l1.5 2M15 4l-1.5 2M8 11H4M20 11h-4M8 15H4M20 15h-4"/>'), pulse: I('<path d="M3 12h4l2-6 4 12 2-6h6"/>'), eye: I('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'), tap: I('<path d="M12 3v3M5.6 5.6l2.1 2.1M3 12h3M18.4 5.6l-2.1 2.1M21 12h-3"/><path d="M11 11l9 3-4 1.5-1.5 4z"/>'), kbd: I('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'), inf: I('<path d="M7 8.5c-2 0-3.5 1.6-3.5 3.5S5 15.5 7 15.5c3.5 0 6.5-7 10-7 2 0 3.5 1.6 3.5 3.5S19 15.5 17 15.5c-3.5 0-6.5-7-10-7z"/>') };
      const nrow = (i, t, dd) => `<div class="pvn"><i>${ic[i]}<u>×</u></i><div><b>${t}</b><span>${dd}</span></div></div>`;
      const kd = +st.keepChatsDays, ks = kd >= 3650 ? 2 : kd >= 365 ? 1 : 0, home = homeRoot();
      const place = (i, n, k, pth, dd) => `<div class="pvl"><div class="pvlh"><i>${ic[i]}</i><b>${n}</b><button class="sbtn op" data-reveal="${k}">Show</button></div><code>${esc(String(pth).replace(/^\/Users\/[^/]+/, '~'))}</code><span>${dd}</span></div>`;
      const by = esc(PRB_ST.sharedBy || 'the person who shared HQ'), own = PRB_ST.line === false, on = st.problemReports !== false;
      const prow = (i, t, dd) => `<div class="pvs"><i>${ic[i]}</i><div><b>${t}</b><span>${dd}</span></div><em class="${on && !own ? '' : 'off'}">${own ? 'Not from here' : on ? 'Sent' : 'Off'}</em></div>`;
      return `<section class="lcard pvwrap"><div class="pvsent"><h4>${ic.arrow}SENT <span>${own ? 'from friends\' copies to you, so problems get fixed' : `to ${by}, so problems get fixed`}</span></h4>
        <div class="pvsw"><div><b>Send problem reports</b><span>${own ? 'This is your own copy, so it sends nothing. Friends\' copies send theirs to you; this is what they see.' : on ? 'On. Problems get fixed without you writing in.' : 'Off. Nothing below is sent. Feedback still works when you write in.'}</span></div>${tg('problemReports')}</div>
        ${prow('bug', 'Errors and crashes', 'What broke and where in HQ\'s code. Never what you were writing.')}
        ${prow('pulse', 'Health once a day', 'Online or not, signed in, how full your plan is, disk space.')}
        ${prow('eye', 'Which pages you open', 'Page names only, never what is on them.')}
        ${prow('tap', 'Where the app felt rough', 'A page\'s name and a count when it froze or got tapped over and over. Never what you tapped.')}
        ${prow('fold', 'The names you gave things', 'Your HQ\'s name and the names of its sections. Never what is in them.')}
        <p class="pvfoot">Your choice: an update never turns sending back on.</p></div>
        <div class="pvnever"><h4>${ic.shield}NEVER SENT <span>stays on this Mac, always</span><em class="lockp">${LOCKI} LOCKED</em></h4>
        ${nrow('chat', 'Your chats', 'Not a word of any chat, ever.')}
        ${nrow('file', 'Your files', 'Nothing your seats make or read.')}
        ${nrow('key', 'Keys and sign-ins', 'No key, token or password.')}
        ${nrow('kbd', 'What you type', 'Not a keystroke. Only the names you give things go, under Sent.')}
        <p class="pvfoot">Every line that does leave is scrubbed first: your home folder, emails, addresses, keys and anything quoted are taken out.</p>
        <p class="pvfoot">Your chats do go to Claude (Anthropic) on your own login, so they can be answered. A key you add is checked once with its own service.</p></div></section>
      <div class="pvgrid"><section class="lcard pvkeep"><h4>KEEP CHATS FOR</h4><div class="pvkr"><div class="pvinf"><i>${ks === 2 ? ic.inf : `<b>${ks ? '1' : '90'}</b>`}</i><span>${['Kept 90 days', 'Kept 1 year', 'Kept forever'][ks]}</span></div><div class="wrng pvkrng" style="--v:${ks * 50}%"><input type="range" min="0" max="2" step="1" value="${ks}" id="keepdays"><div class="lmarks"><span style="left:0%">90 days</span><span style="left:50%">1 year</span><span style="left:100%">Forever</span></div></div></div>
        <div class="pvknote"><b>${ks === 2 ? 'Every chat stays on this Mac until you delete it yourself.' : `Chats older than ${ks ? '1 year' : '90 days'} are cleared from this Mac.`}</b><span>Claude Code on its own deletes chats after 30 days. HQ sets it to this, for every account on this Mac.</span></div></section>
        <section class="lcard pvexp"><h4>YOUR CHATS, COPIED</h4><div class="pvex"><i>${ic.box}</i><div><b>Export my chats</b><span>Every chat as a Markdown file, in a new folder under Exports. Nothing leaves this Mac.</span></div></div><div class="pvsaved">${ic.fold}<span>Saved in</span><code>~/HQ-Exports</code></div><button class="glowbtn" id="export">${ic.box} Export my chats</button></section></div>
      <section class="lcard"><h4>WHERE YOUR THINGS LIVE <span>on this Mac</span></h4><div class="pvls">
        ${place('fold', 'Your team\'s folder', 'team', home, 'Every seat\'s folder and every file they make. Yours to move, copy or back up.')}
        ${place('chat', 'Your chats', 'transcripts', '~/.claude/projects', 'Claude Code\'s own record of every chat, kept as long as Keep chats for says.')}
        ${place('box', 'Exports', 'exports', '~/HQ-Exports', 'Where Export my chats puts each copy, one folder per export.')}
        ${place('file', 'Pages', 'pages', m.pages || '~/HQ-Pages', 'Every page your chats made, in the Pages tab.')}
        ${place('id', 'HQ data', 'data', m.data || '~/HQ-App/data', 'Settings, your Information, recordings and logs.')}</div></section>`;
    }
  }
  return '';
}
const navChip = id => {
  const st = PR;
  if (id === 'usage' && ST.usage) return `<em>${pct(ST.usage.week)}%</em>`;
  if (id === 'models') return `<em>${esc(MODEL_INFO[st.headModel]?.[0] || '')}</em>`;
  if (id === 'permissions') return `<em>${{ ask: 'Ask first', auto: 'Auto', full: 'Full access' }[st.access]}</em>`;
  if (id === 'look') return `<em>${st.mode[0].toUpperCase() + st.mode.slice(1)}</em>`;
  if (id === 'skillsl' && ST.heldSkills?.length) return `<em class="red">${ST.heldSkills.length}</em>`;
  if (id === 'rules') { const n = (ST.rules?.changes || []).filter(c => c.status === 'open').length; if (n) return `<em class="red">${n}</em>`; }
  if (id === 'keys') return `<em>${S.sections.length}</em>`;
  if (id === 'apikeys' && ST.keys.length) return `<em>${ST.keys.length}</em>`;
  if (id === 'notify') return `<em>${st.notify ? 'On' : 'Off'}</em>`;
  if (id === 'mac') return '<em>Online</em>';
  if (id === 'updates') { const vm = String(ST.version?.version || '').match(/^v?([\d.]+)(?:-(\d+))?/); return `<em>${vm ? vm[1] + (vm[2] ? '.' + vm[2] : '') : ''}</em>`; }
  return '';
};
// what used the plan this week, by chat and by model (Settings > Usage)
let SHARE = null, shareAsked = 0;
function loadShare() {
  if (Date.now() - shareAsked < 60e3) return; shareAsked = Date.now();
  fetch('/api/usage/share').then(r => r.ok ? r.json() : null).catch(() => null).then(d => { SHARE = d || { error: true }; const el = $('#ushare'); if (el) { el.innerHTML = shareHTML(); wireShare(el); } });
}
function shareHTML() {
  loadShare();
  if (!SHARE) return '<p class="sub2">Adding up what used your week…</p>';
  if (SHARE.error) return '<p class="sub2">The list by chat shows up after HQ next restarts.</p>';
  if (!SHARE.chats.length) return '';
  const bar = (name, p, id) => `<div class="ub"${id ? ` data-chat="${esc(id)}"` : ''}><div class="ubl"><span>${esc(name)}</span><b>${p < 1 ? '<1' : Math.round(p)}%</b></div><div class="ubt"><i style="width:${Math.min(100, p)}%"></i></div></div>`;
  return `<div class="ubig">${SHARE.chats.map(c => bar(c.title, c.pct, c.id)).join('')}</div><h3>By model</h3><div class="ubig">${SHARE.models.map(m => bar(m.name, m.pct)).join('')}</div>
    <p class="sub2">A rough split of everything Claude did on this Mac since the week started, counted the way it is priced. Chats on other devices are not in it.</p>`;
}
function wireShare(el) { el.querySelectorAll('[data-chat]').forEach(b => { b.style.cursor = 'pointer'; b.onclick = () => openChat(b.dataset.chat); }); }
// settings dropdowns: our own menu instead of the Mac's (the owner Dec 14), the real select stays underneath and gets the change
const closeDD = () => document.querySelectorAll('.dd.open').forEach(w => { w.classList.remove('open'); w.querySelector('.ddm')?.remove(); });
document.addEventListener('click', closeDD);
function ddify(root) {
  root.querySelectorAll('select.sel').forEach(s => {
    if (s.closest('.dd')) return;
    const w = document.createElement('div'); w.className = 'dd'; s.after(w); w.appendChild(s);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ddb'; w.appendChild(b);
    const lab = () => { b.innerHTML = `<span>${esc(s.selectedOptions[0]?.textContent || '')}</span><i></i>`; }; lab();
    b.onclick = e => { e.stopPropagation(); const was = w.classList.contains('open'); closeDD(); if (was) return;
      const m = document.createElement('div'); m.className = 'ddm'; m.innerHTML = [...s.options].map((o, i) => `<button type="button" data-i="${i}" class="${o.selected ? 'on' : ''}">${esc(o.textContent)}</button>`).join('');
      w.appendChild(m); w.classList.add('open');
      m.onclick = ev => { ev.stopPropagation(); const x = ev.target.closest('[data-i]'); if (!x) return; s.selectedIndex = +x.dataset.i; lab(); closeDD(); s.dispatchEvent(new Event('change')); }; };
  });
}
function renderSettings() {
  const el = $('#settings'); if (!ST) { el.innerHTML = '<p class="sub2">Loading…</p>'; return; }
  const q = setQ.toLowerCase(), keepAt = el.querySelector(`.spane[data-pane="${setPane}"]`) ? $('#scroll').scrollTop : 0;
  const name = PANES.flatMap(p => p[1]).find(p => p[0] === setPane)?.[1] || '';
  let k = 0;
  el.innerHTML = `<div class="shead">${$('#rail [data-view=settings] svg').outerHTML}<h1>SETTINGS</h1><span>${esc(PR.appName || 'HQ')} on this Mac</span></div><div class="sgrid"><nav class="snav"><label class="ssw"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg><input class="ssearch" type="search" placeholder="Search all settings" value="${esc(setQ)}"></label>${PANES.map(([g, items]) => {
    const vis = items.filter(([id, n, , , w]) => !q || `${n} ${w}`.toLowerCase().includes(q));
    return vis.length ? `<div class="sg">${g}</div><div class="sgl">` + vis.map(([id, n]) => `<button class="${setPane === id ? 'on' : ''}" data-p="${id}"><span class="si ${k % 2 ? 'b' : 'a'}"${setIconColor(k++)}>${seti(id)}</span>${n}${navChip(id)}</button>`).join('') + '</div>' : '';
  }).join('')}</nav><div class="spane" data-pane="${setPane}"><div class="sph"><span class="si b">${seti(setPane)}</span><div><h2>${esc(name.toUpperCase())}</h2><p>${esc(SETD[setPane] || '')}</p></div>${setPane === 'look' ? '<button class="sbtn" id="lookreset">↺ Reset Look</button>' : setPane === 'chats' ? '<button class="sbtn" id="chatsreset">↺ Reset Chats</button>' : setPane === 'keys' ? '<button class="sbtn" id="keysreset">↺ Reset Sidebar & keys</button>' : ''}</div>${paneHTML().replace(/^\s*<h2>.*?<\/h2>/, '')}</div></div>`;
  $('#scroll').scrollTop = keepAt;
  wireSettings(el);
}
function wireSettings(el) {
  const q = s => el.querySelector(s), qa = s => el.querySelectorAll(s);
  if (q('#ushare')) wireShare(q('#ushare'));
  const ss = q('.ssearch'); ss.oninput = e => { setQ = e.target.value; const pos = e.target.selectionStart; renderSettings(); const n = $('.ssearch'); n.focus(); n.setSelectionRange(pos, pos); };
  qa('[data-p]').forEach(b => b.onclick = () => { if (b.dataset.p === 'apikeys') return go('#/tools'); setPane = b.dataset.p; if (isPhone()) return go('#/settings/' + setPane); history.replaceState(history.state, '', '#/settings/' + setPane); renderSettings(); });
  qa('[data-go]').forEach(b => b.onclick = e => { e.preventDefault(); go(b.dataset.go); });
  qa('[data-theme-i]').forEach(b => b.onclick = () => { const t = THEMES[+b.dataset.themeI]; saveSet({ mode: t[1], kit: t[2], accent: t[3], background: 'glass' }).then(renderSettings); });
  q('#lookreset') && (q('#lookreset').onclick = async () => { if (await sure('Put the Look back to HQ\'s own? Your section colors stay.', 'Put it back')) saveSet({ mode: 'dark', kit: 'original', accent: '#3cc5f7', background: 'glass', theme: 'community', font: 'inter', textScale: 100, iconWeight: 'line', spacing: 'normal', animations: 'full', reduceMotion: 'device', clock: 'device', replies: 'cards' }).then(renderSettings); });
  // generic: one control, one setting
  const typed = (k, v) => { const d = ST.schema[k]?.[0]; return typeof d === 'number' ? Number(v) : typeof d === 'boolean' ? !!v : v; };
  qa('[data-k]').forEach(c => {
    const k = c.dataset.k;
    if (c.type === 'checkbox') c.onchange = () => saveSet({ [k]: c.checked }).then(renderSettings);
    else if (c.type === 'range') { c.oninput = () => { const b = el.querySelector(`.rv[data-for="${k}"]`); if (b) b.textContent = k === 'compactAt' ? kFmt(+c.value) : k === 'textScale' ? c.value + '%' : k === 'sideWidth' ? c.value + 'px' : k === 'pageWidth' ? (+c.value ? c.value + 'px' : 'Auto') : c.value; if (k === 'sideWidth') document.documentElement.style.setProperty('--sidew', c.value + 'px'); if (k === 'textScale') document.documentElement.style.setProperty('--ts', c.value / 100); }; c.onchange = () => saveSet({ [k]: typed(k, c.value) }).then(renderSettings); }
    else if (c.type === 'radio') c.onchange = () => saveSet({ [k]: c.value }).then(renderSettings);
    else if (c.type === 'color') c.onchange = () => saveSet({ [k]: c.value }).then(renderSettings);
    else if (c.tagName === 'SELECT') c.onchange = () => saveSet({ [k]: typed(k, c.value) }).then(renderSettings);
    else c.onclick = () => saveSet({ [k]: typed(k, c.dataset.v) }).then(renderSettings);
  });
  qa('[data-list]').forEach(t => t.onchange = () => saveSet({ [t.dataset.list]: t.value.split('\n').map(x => x.trim()).filter(Boolean) }).then(renderSettings));
  qa('[data-txt]').forEach(t => t.onchange = () => saveSet({ [t.dataset.txt]: t.value.trim() || 'HQ' }));
  wirePanes(el);
  qa('[data-onem]').forEach(b => b.onclick = e => { e.stopPropagation(); saveSet({ oneM: b.dataset.onem === 'true' }).then(renderSettings); });
  qa('[data-who]').forEach(b => b.onclick = () => { MWHO = b.dataset.who; renderSettings(); });
  qa('[data-mpick]').forEach(c => c.onclick = e => { if (e.target.closest('[data-onem]')) return; saveSet({ [MWHO === 'head' ? 'headModel' : 'workerModel']: c.dataset.mpick }).then(renderSettings); });
  q('details.cmore') && q('details.cmore').addEventListener('toggle', e => { if (setPane === 'models') MMORE = e.target.open; });
  ddify(el);
  qa('[data-ptab]').forEach(b => b.onclick = () => { if (['chats', 'settings'].includes(b.dataset.ptab)) return; const t = new Set(PR.phoneTabs); t.has(b.dataset.ptab) ? t.delete(b.dataset.ptab) : t.add(b.dataset.ptab); saveSet({ phoneTabs: [...t] }).then(renderSettings); });
  qa('[data-lpaint]').forEach(b => b.onclick = () => { LPAINT = b.dataset.lpaint; renderSettings(); });
  qa('[data-scclear]').forEach(b => b.onclick = () => { const c = { ...PR.sectionColors }; delete c[b.dataset.scclear]; saveSet({ sectionColors: c }).then(renderSettings); });
  qa('[data-scpick]').forEach(b => b.onchange = () => saveSet({ sectionColors: { ...PR.sectionColors, [b.dataset.scpick]: b.value } }).then(renderSettings));
  qa('[data-sc]').forEach(b => b.onclick = () => saveSet({ sectionColors: { ...PR.sectionColors, [b.dataset.sc]: b.dataset.v } }).then(renderSettings));
  // goal
  qa('#gfor button, #ghow button').forEach(b => b.onclick = () => { b.parentElement.querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); });
  q('#chatsreset') && (q('#chatsreset').onclick = async () => { if (await sure('Put the Chats settings back to the start?', 'Put it back')) saveSet({ newChatSection: 'current', sort: 'needs', compactAt: 400000, idleCompact: true, msgWhileWorking: 'wait', keepMacFast: true, autoArchive: true, archiveAfterMin: 30, archiveOnlyOpened: true }).then(renderSettings); });
  q('#sortneeds') && (q('#sortneeds').onchange = e => saveSet({ sort: e.target.checked ? 'needs' : 'az' }).then(renderSettings));
  q('#cmpdef') && (q('#cmpdef').onclick = () => saveSet({ compactAt: 400000 }).then(renderSettings));
  qa('.wrng input[type=range]').forEach(r => r.addEventListener('input', () => r.closest('.wrng').style.setProperty('--v', ((r.value - r.min) / (r.max - r.min) * 100) + '%')));
  qa('[data-sndon]').forEach(b => b.onclick = () => { const c = sndCfg(); c.on = b.dataset.sndon === 'true'; sndSave(c); renderSettings(); if (c.on) hqSound('done'); });
  qa('[data-sndplay]').forEach(b => b.onclick = () => hqSound(b.dataset.sndplay, true));
  qa('input[data-snd]').forEach(r => r.onchange = () => { const c = sndCfg(); c.vol[r.dataset.snd] = +r.value; sndSave(c); hqSound(r.dataset.snd, true); });
  qa('[data-jump]').forEach(b => b.onclick = () => { const t = q('#' + b.dataset.jump); t?.scrollIntoView({ behavior: 'smooth', block: 'center' }); t?.classList.add('flash'); setTimeout(() => t?.classList.remove('flash'), 1200); });
  q('#acctadd') && (q('#acctadd').onclick = () => toast('Coming soon: a second Claude plan needs its own sign-in so both stay logged in.'));
  const gf = q('#gform');
  if (gf) {
    const gm = ST.goals?.main, open = mode => { gf.dataset.mode = mode; gf.hidden = false; q('#gbtns').hidden = true;
      q('#ghowwrap').hidden = mode !== 'switch' || !gm;
      q('#gtext').value = mode === 'edit' ? gm?.text || '' : ''; q('#gnum').value = mode === 'edit' ? gm?.number || '' : ''; q('#gunit').value = mode === 'edit' ? gm?.unit || '' : '';
      q('#gtext').focus(); };
    q('#gswitch').onclick = () => open('switch'); q('#gedit') && (q('#gedit').onclick = () => open('edit'));
    q('#gcancel').onclick = () => renderSettings();
    q('#gsave').onclick = async () => { if (!q('#gtext').value.trim()) return q('#gtext').focus();
      const r = await post('/api/goal', { main: { text: q('#gtext').value, number: q('#gnum').value, unit: q('#gunit').value, for: q('#gfor .on')?.dataset.v || 'all' }, how: q('#ghow .on')?.dataset.v, edit: gf.dataset.mode === 'edit' });
      ST.goals = r.goals; toast('Goal saved'); renderSettings(); };
  }
  q('#gsecadd') && (q('#gsecadd').onclick = () => { q('#gsecs').hidden = false; q('#gsecadd').hidden = true; q('#gsecs input')?.focus(); });
  qa('[data-sg]').forEach(i => i.onchange = async () => { const r = await post('/api/goal', { section: { id: i.dataset.sg, text: i.value } }); ST.goals = r.goals; toast('Saved'); });
  // business
  // team
  qa('[data-open]').forEach(b => b.onclick = () => openChat(b.dataset.open));
  const ownersNow = () => [...qa('[data-oj]')].map(i => ({ job: i.value.trim(), owner: el.querySelector(`[data-oo="${i.dataset.oj}"]`).value }));
  q('#oadd') && (q('#oadd').onclick = () => { ST.owners = [...ownersNow(), { job: '', owner: S.projects[0]?.id }]; renderSettings(); });
  qa('[data-orm]').forEach(b => b.onclick = () => { ST.owners = ownersNow().filter((_, i) => i !== +b.dataset.orm); renderSettings(); });
  q('#osave') && (q('#osave').onclick = async () => { const r = await post('/api/owners', { owners: ownersNow() }); ST.owners = r.owners; toast('Saved. Your CEO uses it from its next message.'); renderSettings(); });
  // keys
  q('#kadd') && (q('#kadd').onclick = async () => { const r = await post('/api/keys', { op: 'add', name: q('#kname').value, value: q('#kval').value, scope: q('#kscope').value, label: q('#klabel').value }); if (r.error) return toast(r.error, 3000); ST.keys = r.keys; toast('Saved to Keychain. Chats get it when they next start.', 2500); renderSettings(); });
  q('#kcheck') && (q('#kcheck').onclick = async () => { const r = await post('/api/keys', { op: 'check' }); ST.keys = r.keys; renderSettings(); });
  qa('[data-krm]').forEach(b => b.onclick = async () => { if (!await sure(`Remove ${b.dataset.krm} from the Keychain?`, 'Remove')) return; const r = await post('/api/keys', { op: 'remove', name: b.dataset.krm, scope: b.dataset.ks }); ST.keys = r.keys; renderSettings(); });
  // skills
  if (setPane === 'permissions') {
    fetch('/api/always').then(r => r.json()).then(r => { if (JSON.stringify(r) !== JSON.stringify(ALW)) { ALW = r; if (view === 'settings' && setPane === 'permissions') renderSettings(); } }).catch(() => {});
    qa('[data-alwrm]').forEach(b => b.onclick = async () => { await post('/api/always/remove', { id: b.dataset.alwrm }); ALW = ALW.filter(x => x.id !== b.dataset.alwrm); toast('Removed. Chats will ask about this again.'); renderSettings(); });
    if (!CXN) loadConn(); if (!SKL && !SKL_ASK) { SKL_ASK = true; fetch('/api/skills').then(r => r.json()).then(r => { SKL = r.skills || []; if (view === 'settings' && setPane === 'permissions') renderSettings(); }).catch(() => { SKL_ASK = false; }); }
    qa('[data-setup]').forEach(b => b.onclick = () => startSetup(b.dataset.setup));
    qa('[data-cweb]').forEach(b => b.onclick = () => post('/api/openurl', { url: 'https://claude.ai/settings/connectors' }));
    qa('[data-pcadd]').forEach(b => b.onclick = async () => { const x = CXN.catalog.find(c => c.id === b.dataset.pcadd); b.textContent = 'Adding…'; b.disabled = true; const r = await post('/api/connect', { op: 'mcpadd', name: x.id, url: x.url }); if (r.error) toast(r.error, 4000); else { CXN = r; toast(`${x.name} added for every chat. The first chat that uses it asks you to sign in.`, 3000); } renderSettings(); });
    qa('[data-skon]').forEach(b => b.onchange = async () => { const r = await post('/api/skill', { name: b.dataset.skon, on: b.checked }); if (r.error) { toast(r.error, 3000); b.checked = !b.checked; return; } const x = SKL.find(y => y.name === b.dataset.skon); if (x) x.on = b.checked; toast(b.checked ? 'On for new chats' : 'Off for new chats'); renderSettings(); });
    const pq = q('#pskq'); if (pq) pq.oninput = () => { skq = pq.value; const pos = pq.selectionStart; renderSettings(); const n = $('#pskq'); n.focus(); n.setSelectionRange(pos, pos); };
  }
  qa('[data-sread]').forEach(b => b.onclick = async () => { const n = b.dataset.sread, r = await fetch('/api/skill/text?name=' + encodeURIComponent(n)).then(x => x.json()).catch(() => ({})); const m = modal(`<div class="mh"><h3>${esc(n)}</h3><button class="mx" title="Close">×</button></div><p class="sub2">What this skill tells a chat when it's used.</p><pre class="skpre">${esc(r.text || 'Could not read it.')}</pre>`, 'wide'); });
  qa('[data-sy], [data-sn]').forEach(b => b.onclick = async () => { await post('/api/skill/decide', { name: b.dataset.sy || b.dataset.sn, yes: !!b.dataset.sy }); if (b.dataset.sy) ST.skillsLately = [{ name: b.dataset.sy, at: Date.now(), how: 'yes' }, ...(ST.skillsLately || [])]; ST.heldSkills = ST.heldSkills.filter(s => s.name !== (b.dataset.sy || b.dataset.sn)); toast(b.dataset.sy ? 'Turned on' : 'Kept off'); renderSettings(); });
  // information
  if (setPane === 'info') {
    const pf = ST.profile ||= {};
    const collect = () => {
      if (q('#pname')) { pf.name = q('#pname').value; pf.goesBy = q('#pgoes').value; }
      for (const k of ['fields', 'emails', 'addresses']) pf[k] = (pf[k] || []).map((x, i) => { const o = { label: el.querySelector(`[data-pl="${k}"][data-i="${i}"]`)?.value ?? x.label ?? '', value: el.querySelector(`[data-pv="${k}"][data-i="${i}"]`)?.value ?? x.value ?? '' }; const pa = el.querySelectorAll(`[data-pa="${k}"][data-i="${i}"]`); if (pa.length) { pa.forEach(n => o[n.dataset.f] = n.value.trim()); o.value = addrLine(o); } return o; });
      pf.businesses = (pf.businesses || []).map((b, i) => ({ ...b, ...Object.fromEntries([...el.querySelectorAll(`[data-bz="${i}"]`)].map(x => [x.dataset.f, x.value])) }));
      pf.trips = (pf.trips || []).map((t, i) => ({ ...t, ...Object.fromEntries([...el.querySelectorAll(`[data-tp="${i}"]`)].map(x => [x.dataset.f, x.value.trim()])) }));
    };
    const save = async (re, quiet) => { const r = await post('/api/profile', pf); if (r.profile) { ST.profile = r.profile; quiet || toast('Saved on this Mac'); } else toast('Only from the Mac'); if (re) renderSettings(); };
    const focusLast = sel => setTimeout(() => { const l = [...el.querySelectorAll(sel)].pop(); l?.focus(); }, 30);
    el.querySelectorAll('input:not([type=date]):not(#tplace):not(#tnote)').forEach(i => i.onchange = () => { collect(); save(false); });
    qa('[data-fadd]').forEach(b => b.onclick = () => { collect(); (pf.fields ||= []).push({ label: b.dataset.fadd, value: '' }); renderSettings(); focusLast(/^home$/i.test(b.dataset.fadd) ? '[data-pa="fields"][data-f="street"]' : b.dataset.fadd ? '[data-pv="fields"]' : '[data-pl="fields"]'); });
    qa('[data-padd]').forEach(b => b.onclick = () => { collect(); (pf[b.dataset.padd] ||= []).push({ label: b.dataset.lab ?? (b.dataset.padd === 'emails' ? 'Sign-ups' : ''), value: '' }); renderSettings(); focusLast(b.dataset.padd === 'addresses' ? '[data-pa="addresses"][data-f="street"]' : `[data-pv="${b.dataset.padd}"]`); });
    qa('[data-prm]').forEach(b => b.onclick = () => { collect(); pf[b.dataset.prm].splice(+b.dataset.i, 1); save(true); });
    q('#bzadd') && (q('#bzadd').onclick = () => { collect(); (pf.businesses ||= []).push({ name: '' }); renderSettings(); focusLast('.ibn'); });
    qa('[data-bzrm]').forEach(b => b.onclick = () => { collect(); pf.businesses.splice(+b.dataset.bzrm, 1); save(true); });
    qa('[data-bza]').forEach(b => b.onclick = () => { collect(); pf.businesses[+b.dataset.bza][b.dataset.f] = ''; renderSettings(); setTimeout(() => el.querySelector(`[data-bz="${b.dataset.bza}"][data-f="${b.dataset.f}"]`)?.focus(), 30); });
    qa('[data-bzf]').forEach(b => b.onclick = e => { e.preventDefault(); collect(); delete pf.businesses[+b.dataset.bzf][b.dataset.f]; save(true); });
    q('#tripadd') && (q('#tripadd').onclick = () => { ITRIP = true; renderSettings(); setTimeout(() => q('#tfrom')?.focus(), 30); });
    q('#tcancel') && (q('#tcancel').onclick = () => { ITRIP = false; renderSettings(); });
    q('#tsave') && (q('#tsave').onclick = () => { const from = q('#tfrom').value, place = q('#tplace').value.trim(); if (!from || !place) return toast('Add a date and a place'); collect(); (pf.trips ||= []).push({ from, to: q('#tto').value, place, note: q('#tnote').value.trim(), by: '' }); ITRIP = false; save(true); });
  }
  q('#nrecap') && (q('#nrecap').onchange = e => saveSet({ eveningRecap: e.target.checked ? 20 : 0 }).then(renderSettings));
  q('#pnote') && fillPhoneNotes();
  q('#nreset') && (q('#nreset').onclick = () => saveSet({ notify: false, notifyNeeds: true, notifyDone: false, notifyError: true, quietOn: false, quietFrom: 22, quietTo: 8, eveningRecap: 0 }).then(() => { toast('Back to the starting setup'); renderSettings(); }));
  q('#testbuzz') && (q('#testbuzz').onclick = () => post('/api/testbuzz', {}).then(() => toast('Sent. Look at the top right of your screen.', 2500)));
  q('#export') && (q('#export').onclick = async () => { toast('Exporting…'); const r = await post('/api/export', {}); toast(r.count != null ? `Exported ${r.count} chats` : (r.error || 'Only from the Mac'), 2500); });
  qa('[data-reveal]').forEach(b => b.onclick = () => post('/api/reveal', { what: b.dataset.reveal }));
  const lg = q('#login');
  if (lg) { post('/api/login-item', {}).then(r => { lg.checked = !!r.on; if (r.on === null) lg.parentElement.title = 'macOS needs to allow HQ under Privacy & Security > Automation'; }); lg.onchange = async () => { const r = await post('/api/login-item', { on: lg.checked }); if (r.error) { toast(r.error, 4000); lg.checked = !lg.checked; } else toast(r.on ? 'HQ starts at login' : 'Removed from login items'); }; }
  if (setPane === 'privacy') { if (!PRB_ST.loaded) fetch('/api/problems').then(r => r.json()).then(x => { PRB_ST = { ...x, loaded: 1 }; if (setPane === 'privacy') renderSettings(); }).catch(() => {});
    const kr = q('#keepdays'); if (kr) kr.onchange = () => saveSet({ keepChatsDays: [90, 365, 3650][+kr.value] }).then(renderSettings);
  }
  if (setPane === 'updates') { const ub = q('#upback'); if (ub) ub.onclick = () => { const p2 = q('#upbk'); p2.hidden = !p2.hidden; }; fetch('/api/skills').then(r => r.json()).then(d => { const n = q('#upskn'); if (n) n.textContent = (d.skills || []).length; }).catch(() => {}); }
  if (setPane === 'mac') {
    if (!PWR) loadPower().then(() => setPane === 'mac' && renderSettings());
    watchLoad();
    qa('[data-pwu]').forEach(b => b.onclick = async () => { PWR = await post('/api/power', { mode: 'until', until: +b.dataset.pwu }); renderSettings(); });
    qa('[data-pwm]').forEach(b => b.onclick = async () => { PWR = await post('/api/power', { mode: b.dataset.pwm }); renderSettings(); });
    const tm2 = q('#tidymac'); if (tm2) tm2.onclick = async () => { const r = await post('/api/new', { project: $('#project').value, model: $('#model').value, text: 'Tidy my Mac: look at what is using disk space and show me a cleanup plan. Move nothing until I say yes.' }).catch(() => null); if (r?.chat) openChat(r.chat.id); };
    const lg2 = q('#login'); if (lg2) lg2.addEventListener('change', () => { q('#mclog') && (q('#mclog').hidden = !lg2.checked); }); setTimeout(() => { if (q('#login') && q('#mclog')) q('#mclog').hidden = !q('#login').checked; }, 800);
    fetch('/api/mac').then(r => r.json()).then(mc => { const set = (k, on, t) => { const r = q(`[data-perm=${k}]`); if (!r) return; r.classList.toggle('on', on); r.querySelector('em').textContent = t || (on ? 'On' : 'Off'); };
      set('scr', !!mc.screen); set('ax', !!mc.ax); set('stt', !!ST.mac?.voice, ST.mac?.voice ? 'Ready' : 'Missing'); const all = mc.screen && mc.ax; q('#mcpall') && (q('#mcpall').textContent = all ? 'all on' : 'some off'); }).catch(() => {});
  }
  if (setPane === 'phone') { recordings(el.querySelector('#recs'));
    const pm = q('#pvmac'); if (pm) { fetch('/api/mac').then(r => r.json()).then(mc => { pm.checked = !!mc.on; }).catch(() => {}); pm.onchange = async () => { pm.disabled = true; const mc = await (await post('/api/mac/set', { on: pm.checked })).json().catch(() => ({})); pm.checked = !!mc.on; pm.disabled = false; }; }
    const sp = el.querySelector('#showpair'); if (sp) sp.onclick = () => { const pb = el.querySelector('#pairbox'); pb.hidden = !pb.hidden; sp.textContent = pb.hidden ? 'Show a pairing code' : 'Hide the code'; if (!pb.hidden) { pb.innerHTML = '<p class="sub2">Checking your phone link…</p>'; phonePanel(el); } };
    const vt = el.querySelector('#voicetry'); if (vt) vt.onclick = () => { const was = speakOn; speakOn = true; speak('This is how HQ reads a reply out loud. Short and clear, then it stops.'); speakOn = was; const lv = q('#pvlvl'); if (lv) { lv.classList.remove('go'); void lv.offsetWidth; lv.classList.add('go'); } }; }
}
fetch('/api/settings').then(r => r.json()).then(d => { ST = d; PR = d.settings; applyLook(); setRing(d.usage); render(); }).catch(() => {});

// ---------- keyboard ----------
document.addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey)) return;
  if (e.key === ',') { e.preventDefault(); go('#/settings'); }
  else if (e.key === 'n' && !e.shiftKey) { e.preventDefault(); go(''); }
  else if (e.key === 'k') { e.preventDefault(); openSearch(); }
  else if ((e.key === 'p' || e.key === 'P') && e.shiftKey) { e.preventDefault(); go('#/pages'); }
  else if ((e.key === 'd' || e.key === 'D') && e.shiftKey) { e.preventDefault(); openDecTab(); }
  else if (/^[1-9]$/.test(e.key) && S.sections[+e.key - 1]) { e.preventDefault(); pickSec(S.sections[+e.key - 1].id); }
});

// ---------- phone ----------
function mnavSync() { $$('#mnav button').forEach(b => b.classList.toggle('on', b.dataset.m === (view === 'chats' ? 'chats' : view))); }
$$('#mnav button').forEach(b => b.onclick = () => {
  const m = b.dataset.m;
  if (m === 'chats') { $('#needs').hidden = true; go(''); $('#app').classList.add('menu'); }
  else if (m === 'needs') { const n = $('#needs'); n.hidden = !n.hidden; if (!n.hidden) renderNeeds(); }
  else if (m === 'decisions') { $('#needs').hidden = true; openDecTab(); }
  else { $('#needs').hidden = true; go('#/' + m); }
  setTimeout(mnavSync, 50);
});
const setOne = () => location.hash.split('/')[1] === 'settings' ? location.hash.split('/')[2] || '' : '';
const PD_MENU = '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>', topPage = () => ['team', 'network', 'skills', 'apps', 'tools', 'decisions'].includes(view);
function menuIcon() { const m = $('#menu'), ham = isPhone() && topPage(), want = ham ? PD_MENU : '‹'; if (m.dataset.k !== String(ham)) { m.dataset.k = String(ham); m.innerHTML = want; } if (typeof paintRev === 'function') paintRev(); }
menuIcon();
// phone: Archived is the last line of the list, so the list itself runs to the bottom edge
(() => { const l = $('#list'), a = $('#archbtn'); if (!l || !a) return; const b = document.createElement('button'); b.id = 'arch2'; b.onclick = () => a.click();
  const put = () => { if (!isPhone()) return b.remove(); if (b._h !== a.innerHTML) { b._h = a.innerHTML; b.innerHTML = a.innerHTML.replace(/ id="[^"]*"/g, ''); } if (l.lastElementChild !== b) l.appendChild(b); };
  new MutationObserver(put).observe(l, { childList: true }); new MutationObserver(put).observe(a, { childList: true, subtree: true, characterData: true }); put(); })();
$('#menu').onclick = () => { if (isPhone()) { if (topPage()) return openDrawer(); if (trBack()) return; if (view === 'settings' && setOne()) return go('#/settings'); if (view === 'pages' && pgIn) { pgIn = ''; psearch = ''; return renderPages(); } } $('#needs').hidden = true; if (view !== 'chats' || (isPhone() && location.hash)) go(''); $('#app').classList.add('menu'); };
$('#new2').addEventListener('click', () => { if (isPhone()) { phoneNew = true; $('#app').classList.remove('menu'); } });
window.addEventListener('hashchange', () => setTimeout(mnavSync, 50));
phoneQ.addEventListener('change', () => render());

// phone menu: sections (with their tabs), then everything else, then the CEO button
const PD_ICON = { team: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9.5" r="2.4"/><path d="M3 19c.6-3.4 3-5 6-5s5.4 1.6 6 5M14.5 14.6c2.8-.4 5.2.9 6 4.4"/></svg>',
  network: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/></svg>',
  pages: '<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></svg>',
  apps: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
  tools: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 12.5h18"/></svg>',
  skills: '<svg viewBox="0 0 24 24"><path d="M10 4h4v3a2 2 0 1 0 4 0V4h2v16h-6v-3a2 2 0 1 0-4 0v3H4V4h6z"/></svg>',
  decisions: '<svg viewBox="0 0 24 24"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11"/></svg>',
  needs: '<svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 1 6 6v4l2 3H4l2-3V9a6 6 0 0 1 6-6zM10 19a2 2 0 0 0 4 0"/></svg>',
  tab: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M6 7h.01M8.5 7h.01"/></svg>',
  chats: '<svg viewBox="0 0 24 24"><path d="M4 5h16v10H9l-5 4z"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-2.9-1.08l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0-1.17-2.8H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.08-2.9l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 2.8-1.17V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 2.8 1.17l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0 1.17 2.8H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>' };
let PD_TABS = null;
function openDrawer() {
  const d = $('#pdrawer'); d.hidden = false; renderDrawer(); requestAnimationFrame(() => d.classList.add('show'));
  if (!PD_TABS) fetch('/api/tabs').then(r => r.json()).then(t => { PD_TABS = (t.tabs || t || []); renderDrawer(); }).catch(() => { PD_TABS = []; });
}
function closeDrawer() { const d = $('#pdrawer'); d.classList.remove('show'); setTimeout(() => { d.hidden = true; }, 180); }
const menuHas = k => !PR.phoneTabs || PR.phoneTabs.includes(k); // Settings > Phone & voice > Phone menu
var PD_AP = '<svg viewBox="0 0 24 24"><path d="M10.5 3.8a1.5 1.5 0 0 1 3 0V9l7 4.3v2L13.5 13v4.3l2.2 1.6V21L12 20l-3.7 1v-2.1l2.2-1.6V13l-7 2.3v-2L10.5 9z"/></svg>';
function renderDrawer() {
  const d = $('#pdrawer'); if (d.hidden) return;
  const need = +($('#mneed')?.textContent || 0), dec = +($('#ndec')?.textContent || 0);
  const it = (k, icon, name, n, cls = '') => `<button class="pdi ${cls}" data-pd="${k}"><span class="pdic">${icon}</span><span class="pdn">${esc(name)}</span>${n ? `<b>${n}</b>` : ''}</button>`;
  const isRv = t => isRevTab({ key: 'tab:' + t.id, name: t.name }), tabs = [...(PD_TABS || [])].sort((a, b) => isRv(b) - isRv(a)).filter(t => { const s = secOf(sec); return isRv(t) || (t.area ? (t.area === sec || (s && secProjects(s).includes(t.area))) : sec === S.sections[0]?.id); });
  d.innerHTML = `<div class="pdin"><div class="pdsecs">${S.sections.map(s => {
      const n = S.chats.filter(c => secProjects(s).includes(c.project) && isWaiting(c) && !c.done).length, on = s.id === sec;
      return `<button class="pds${on ? ' on' : ''}" data-sec="${esc(s.id)}"><span class="pdic">${ICONS[s.icon] || ICONS.folder}</span><span class="pdn">${esc(s.name)}</span>${n ? `<b>${n}</b>` : ''}</button>` +
        (on ? `<div class="pdsub">${it('chats', PD_ICON.chats, 'Chats', '')}${it('goalsession', '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><path d="M12 12h.01"/></svg>', GS?.st?.active ? 'Goal session is on' : 'Goal session', '')}${menuHas('decisions') ? it('decisions', PD_ICON.tab, 'Decisions', '').replace('</button>', REV ? `<b class="rvn">${REV}</b></button>` : '</button>') : ''}${tabs.map(t => it('tab:' + t.id, PD_ICON.tab, t.name).replace('</button>', isRevTab({ key: 'tab:' + t.id, name: t.name }) && RVW ? `<b class="rvn">${revTxt()}</b></button>` : '</button>')).join('')}</div>` : '');
    }).join('')}</div>
    <div class="pdlbl">Everywhere</div>
    ${it('autopilot', PD_AP, APL.on ? 'Autopilot is on' : 'Autopilot', '', APL.on ? 'apon' : '')}${need && menuHas('needs') ? it('needs', PD_ICON.needs, 'Needs you', need, 'hot') : ''}${menuHas('pages') ? it('pages', PD_ICON.pages, 'Pages') : ''}${it('team', PD_ICON.team, 'Team')}${it('tools', PD_ICON.tools, 'Tools')}${it('skills', PD_ICON.skills, 'Skills')}${it('network', PD_ICON.network, 'Network')}${it('apps', PD_ICON.apps, 'Apps')}
    </div><div class="pdfoot"><button class="pdceo" data-pd="ceo">${ICONS.crown}CEO</button><span class="grow"></span><button class="pdr" data-pd="mac" title="Control your Mac"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/></svg></button><button class="pdr" data-pd="search" title="Search">${PD_ICON.search}</button><button class="pdr" data-pd="settings" title="Settings">${PD_ICON.gear}</button></div>`;
  const gsa = typeof GS !== 'undefined' && GS?.st?.active; d.querySelectorAll('[data-sec]').forEach(b => b.classList.toggle('gsdim', !!gsa && b.dataset.sec !== gsa.sec));
  d.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => gsGuard(b.dataset.sec, () => { sec = b.dataset.sec; store.set('hq.sec', sec); render(); renderDrawer(); }));
  d.querySelectorAll('[data-pd]').forEach(b => b.onclick = async () => { const k = b.dataset.pd; $('#needs').hidden = true;
    if (isPhone() && !['needs', 'mac', 'autopilot'].includes(k)) { d.classList.remove('show'); d.hidden = true; await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30))); } else closeDrawer(); // the menu is off the screen before HQ moves on, or the swipe back shows it again
    if (k === 'chats') { go(''); $('#app').classList.add('menu'); }
    else if (k === 'needs') { $('#needs').hidden = false; renderNeeds(); }
    else if (k === 'goalsession') { go(''); $('#app').classList.add('menu'); gsOpen(GS?.st?.active ? 'run' : 'start'); }
    else if (k === 'mac') openMac();
    else if (k === 'ceo') { const c = ceoChat(); if (c) openChat(c.id); }
    else if (k === 'search') { go(''); $('#app').classList.add('menu'); openSearch(); }
    else if (k === 'decisions') openDecTab();
    else if (k === 'autopilot') apOpen();
    else if (k.startsWith('tab:') && isRevTab({ key: k, name: b.textContent })) openRevTab();
    else if (k.startsWith('tab:')) location.href = '/tab/' + encodeURIComponent(k.slice(4)) + '?back=1';
    else { go('#/' + k); $('#app').classList.remove('menu'); } });
}
$('#pmenu').onclick = openDrawer;
$('#pdrawer').addEventListener('click', e => { if (e.target.id === 'pdrawer') closeDrawer(); });
setInterval(() => { const n = +($('#mneed')?.textContent || 0); $('#pmenun').textContent = n || ''; $('#pmenun').hidden = !n; }, 2000);

// pair-your-phone panel (Settings > Phone & voice)
import('/vendor/qrcode.mjs').then(m => { window.qrcode = m.default || m.qrcode; }).catch(() => {});
async function phonePanel(el) {
  const box = el.querySelector('#pairbox'); if (!box) return;
  const r = await fetch('/api/phone').then(x => x.json()).catch(() => null);
  if (!r) { box.innerHTML = ''; return; }
  if (r.tailscale !== 'on' || !r.url) {
    box.innerHTML = `<div class="pair"><b>Turn on Tailscale to use HQ on your phone</b><ol><li>${r.tailscale === 'stopped' ? 'On this Mac, click the Tailscale icon in the menu bar and switch it on (you are already signed in).' : 'On this Mac, open the Tailscale app (menu bar) and sign in.'}</li><li>On your iPhone, install Tailscale from the App Store and sign in with the same account.</li><li>Come back here: a code to scan shows up.</li></ol><button class="pill" id="pairre">Check again</button></div>`;
    box.querySelector('#pairre').onclick = () => phonePanel(el);
    return;
  }
  let svg = '';
  try { const q = window.qrcode(0, 'M'); q.addData(r.url); q.make(); svg = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); } catch {}
  box.innerHTML = `<div class="pair ok"><div class="qr">${svg}</div><div><b>Scan with your iPhone camera</b><ol><li>Point the camera at the code and open the link (Tailscale on).</li><li>In Safari: Share, then Add to Home Screen.</li><li>Open HQ from your home screen. Your chats, Needs you, Pages and the mic all work there.</li></ol><p class="sub2">This code pairs a device for a year. Keep it private.</p></div></div>`;
}

// ---------- LOYA-style progress in replies ----------
// "- [x] done / - [ ] open" task lists become a checklist with an "N/M DONE" bar.
// A ```timeline block ("[x] done", "[>] now", "[ ] next", one per line) becomes connected step circles.
function enhance(el) {
  el.querySelectorAll('ul').forEach(ul => {
    const lis = [...ul.children];
    if (lis.length < 2 || !lis.every(li => li.querySelector(':scope > input[type=checkbox]'))) return;
    const done = lis.filter(li => li.querySelector('input').checked).length;
    const box = document.createElement('div'); box.className = 'prog';
    box.innerHTML = `<div class="ph"><b>${done}/${lis.length}</b><span>DONE</span><div class="pb"><i style="width:${done / lis.length * 100}%"></i>${done < lis.length ? `<em style="left:${done / lis.length * 100}%;width:${100 / lis.length / 2}%"></em>` : ''}</div></div>`;
    for (const li of lis) {
      const ok = li.querySelector('input').checked; li.querySelector('input').remove();
      const r = document.createElement('div'); r.className = 'pi' + (ok ? ' ok' : '');
      r.innerHTML = `<span class="pc">${ok ? '✓' : ''}</span><span>${li.innerHTML}</span>`;
      box.appendChild(r);
    }
    ul.replaceWith(box);
  });
  el.querySelectorAll('pre > code.language-timeline').forEach(code => {
    const steps = code.textContent.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const m = l.match(/^\[(x|X|>| )\]\s*(.*)$/); return m ? { st: m[1] === ' ' ? 'next' : m[1] === '>' ? 'now' : 'done', t: m[2] } : { st: 'next', t: l };
    });
    // own class names: "ts" and "tline" are also the 11px status dots and the chat header, which crushed the steps onto each other (the owner 12-17)
    // side by side only when every step is a few words; longer ones read top to bottom, as on the phone
    const tl = document.createElement('div'); tl.className = 'steps' + (steps.length < 7 && steps.every(x => x.t.length <= 26) ? ' across' : '');
    tl.innerHTML = steps.map((x, i) => {
      const t = x.t.replace(/\*\*|`/g, ''), m = t.match(/^([^:]{2,28}):\s+(.+)$/);
      return `<div class="step ${x.st}"><div class="stc">${x.st === 'done' ? '✓' : i + 1}</div><div class="stt">${m ? `<b>${esc(m[1])}</b><span>${esc(m[2])}</span>` : `<span>${esc(t)}</span>`}</div></div>`;
    }).join('');
    code.parentElement.replaceWith(tl);
  });
}

// ---------- Decisions tab: Decide, Review, To Send, Done ----------
const homeRoot = () => String(S.home?.root || '~/HQ').replace(/^\/Users\/[^/]+/, '~');
const AREA = () => ({ ceo: ['👑', 'CEO'], ...(S.home?.areas || {}) });
const areaOf = a => AREA()[a] || ['•', S.projects.find(p => p.id === a)?.name || a || 'Other'];
// the filter bubbles are one per sidebar section (the owner 12-15: General, Content/Videos and Money are all Life, so one Life bubble)
const SEC_EMOJI = { golf: '⛳', life: '🏃', ventures: '🚀' };
const secKey = a => { const s = secOfProject(a) || (a === 'personal' && S.sections.find(x => x.id === 'life')) || (a === 'sideshow' && secOfProject('raceway')); return s ? s.id : a === 'ceo' ? 'ceo' : 'other'; };
const secLabel = k => k === 'ceo' ? AREA().ceo : k === 'other' ? ['•', 'Other'] : [SEC_EMOJI[k] || '•', S.sections.find(x => x.id === k)?.name || k];
let IBLATER = false, IB = [], IBERR = false, dTab = 'decide', dArea = 'all', dWhen = 'today', openGroups = new Set();
const HOLD = new Map(), HOLD_MS = 8000; // answers waiting out their 8 seconds of Undo
// Red Decisions bubble (the owner 12-11): how many things wait on him (Decide + Review), the only count on the icon. Rail Decisions icon, phone menu button and
// drawer, phone bar; hidden at zero.
var REV = 0; // var: menuIcon() paints before this line runs
// Review tab bubble (the owner 12-12): the Review tab in the rail and the phone drawer gets the red count of open review items only.
var RVW = 0, RVW0 = 0, RULESX = null;
// the nightly rules check-up shows its changes in Decisions › Review too (the owner 12-18): no trip to Settings to find them
const rulesWaiting = () => (RULESX?.changes || []).filter(c => c.status === 'open').length;
fetch('/api/rules').then(r => r.json()).then(r => { RULESX = r; RVW = RVW0 + rulesWaiting(); paintRev(); if (view === 'decisions' && dTab === 'review') renderDecisions(); }).catch(() => {});
// the old Review tab is empty; its rail item and drawer row open Decisions on the Review list instead, matching the bubble
// ---------- Autopilot (the owner 12-19): away from the phone for 8 to 10 hours, the chats take the marked pick on the safe stuff and hold the rest ----------
var APL = { on: false, entries: [] }, apShown = false; // var: the CEO home screen can draw before this line runs
const apAt = t => t ? `until ${new Date(t).toLocaleString('en-US', { weekday: new Date(t).toDateString() === new Date().toDateString() ? undefined : 'short', hour: 'numeric', minute: '2-digit' })}` : 'until you turn it off';
const apTill = () => apAt(APL.until);
// each section has its own switch (the owner 12-24): "Raceway until 6 PM, Music until you turn it off"
const apOnSecs = () => (APL.choices || []).filter(a => a.on), apWho = () => apOnSecs().map(a => `${a.name} ${apAt(a.until)}`).join(', ') || apTill();
const apDid = () => (APL.entries || []).filter(e => e.kind !== 'held'), apDone = () => apDid().filter(e => !e.undone), apHeld = () => (APL.entries || []).filter(e => e.kind === 'held');
function apIn(a) {
  if (!a || typeof a.on !== 'boolean') return; APL = a; apBar(); apRail();
  if (view === 'decisions') renderDecisions();
  if (APL.unseen && !apShown && !document.hidden) { apShown = true; apAway(); }
}
function apBar() {
  const el = $('#apbar'); if (!el) return;
  el.hidden = !APL.on; if (el.hidden) return;
  const d = apDone().length, h = apHeld().length;
  el.innerHTML = `<span class="apt"><b>✈︎ Autopilot</b> ${esc(apWho())}${d || h ? ` · ${d} done${h ? `, ${h} waiting for you` : ''}` : ''}</span><button class="apsee">See what it did</button><button class="apchg">Change</button><button class="apoff">Turn off</button>`;
  el.querySelector('.apsee').onclick = apAway; el.querySelector('.apchg').onclick = apSetup; el.querySelector('.apoff').onclick = apOff;
}
async function apOff() { const r = await post('/api/autopilot', { op: 'off' }); apIn(r); if (apDone().length || apHeld().length) apAway(); else toast('Autopilot is off', 1600); }
// off: nothing on Decisions, it took half the phone (the owner 12-20). On: the slim line at the top, same as everywhere else
// where it lives (the owner 12-19): an icon in the left bar with Chats and Decisions, a row in the phone menu, and a button on the CEO home screen
function apRail() { const h = $('#aphead'); if (h) { h.classList.toggle('apon', !!APL.on); h.title = APL.on ? `Autopilot: ${apWho()}` : "Autopilot: let your chats go ahead while you're away"; } const b = $('#aprail'); if (!b) return; b.classList.toggle('apon', !!APL.on); b.querySelector('.apdot').hidden = !APL.on; b.title = APL.on ? `Autopilot: ${apWho()}` : "Autopilot: let your chats go ahead while you're away"; if (!$('#pdrawer')?.hidden) renderDrawer(); }
const apOpen = () => apSetup(); // on or off it opens the switches, so one section can go on or off without touching the others
$('#aprail').onclick = apOpen; $('#aphead').onclick = apOpen;
// the first step (the owner 12-19): "when I click autopilot, which things are going to be autopilot?" Raceway and Music start ticked; his last picks are kept.
// Under each area, a box for each thing that gets done there steadily: the kinds of work, then its routines with their times, each picked on its own (the owner 12-19)
function apSetup() {
  const hrs = store.get('hq.aphrs') ?? '8';
  const ok = !!APL.oooOk && !!APL.oooText;
  const card = modal(`<div class="mh"><h3>✈︎ Autopilot</h3><button class="mx" title="Close">×</button></div>
    <p class="sub2">Each section has its own switch and its own time. What you tick goes ahead with the pick your chats marked. Sections you leave off still get worked on, but ask you first, same as now.</p>
    <div class="apareas">${(APL.choices || []).map(a => { const its = a.items || [], any = its.some(i => i.on), px = a.id === 'dayjob';
      return `<section class="apsec${any || px ? ' open' : ''}" data-area="${esc(a.id)}"><div class="apsh"><input type="checkbox" class="apall" aria-label="Everything in ${esc(a.name)}"><button class="apsn" aria-expanded="${any || px}"><b>${esc(a.name)}</b><small></small><i>›</i></button></div>
        <div class="apits">${its.map(i => `<label class="apit${i.locked ? ' off' : ''}"><input type="checkbox" value="${esc(i.id)}"${i.on ? ' checked' : ''}${i.locked ? ' disabled' : ''}><span><b>${esc(i.name)}</b>${i.hint ? `<small>${esc(i.hint[0].toUpperCase() + i.hint.slice(1))}</small>` : ''}</span></label>`).join('')}
        <div class="aphrs apfor"><small>For</small>${a.on ? `<button class="on" data-h="keep">${esc(apAt(a.until).replace(/^until/, 'Keep, until'))}</button>` : ''}${[['8', '8 hours'], ['10', '10 hours'], ['0', 'Until I turn it off']].map(([h, l]) => `<button class="${!a.on && h === hrs ? 'on' : ''}" data-h="${h}">${l}</button>`).join('')}</div>
        ${px ? `<label class="apit wide${ok ? '' : ' off'}"><input type="checkbox" id="apooo"${ok && APL.ooo ? ' checked' : ''}${ok ? '' : ' disabled'}><span><b>Out-of-office reply</b><small>${ok ? `Outlook answers with: "${esc(short(APL.oooText.replace(/\{back\}/g, '(the time Autopilot ends)'), 160))}"` : 'Needs your OK on the wording first'}</small></span></label>` : ''}</div></section>`; }).join('')}</div>
    <p class="sub2"><button class="aplink apwhat">What always waits for you</button> · Each section turns itself off when its time ends, and you see everything it did, each with an Undo.${APL.on ? ' <button class="aplink aplast">See what it did</button>' : APL.endedAt ? ' <button class="aplink aplast">See last time</button>' : ''}</p>
    <button class="dbtn p wide apgo">Turn on Autopilot</button>`, 'apm apset');
  card.querySelector('.mx').onclick = closeModal; card.querySelector('.apwhat').onclick = apWhat; card.querySelector('.aplast')?.addEventListener('click', apAway);
  card.querySelectorAll('.apfor').forEach(r => r.querySelectorAll('[data-h]').forEach(b => b.onclick = () => { r.querySelectorAll('[data-h]').forEach(x => x.classList.toggle('on', x === b)); paint(); }));
  const go1 = card.querySelector('.apgo'), secs = [...card.querySelectorAll('.apsec')], boxes = x => [...x.querySelectorAll('.apit input:not(:disabled)')];
  const paint = () => {
    for (const x of secs) { const b = boxes(x), n = b.filter(i => i.checked).length, all = x.querySelector('.apall'), h = x.querySelector('.apfor [data-h].on')?.dataset.h; all.checked = !!n && n === b.length; all.indeterminate = !!n && n < b.length; all.disabled = !b.length; x.classList.toggle('some', !!n); x.querySelector('.apfor').hidden = !n;
      x.querySelector('.apsn small').textContent = !n ? 'Off' : h === 'keep' ? `On ${apAt((APL.choices || []).find(a => a.id === x.dataset.area)?.until)}` : h === '0' ? 'On until you turn it off' : `On for ${h} hours`; }
    const n = secs.filter(x => x.classList.contains('some')).length;
    go1.disabled = !n && !APL.on; go1.textContent = !n ? (APL.on ? 'Turn off Autopilot' : 'Tick at least one') : APL.on ? 'Save' : 'Turn on Autopilot';
  };
  for (const x of secs) {
    const show = v => { x.classList.toggle('open', v); x.querySelector('.apsn').setAttribute('aria-expanded', v); };
    x.querySelector('.apsn').onclick = () => show(!x.classList.contains('open'));
    x.querySelector('.apall').onchange = e => { const v = e.target.checked; boxes(x).forEach(i => i.checked = v); if (v) show(true); paint(); };
    // the away reply goes with the work behind it (the owner 12-19): ticking it ticks Emails too
    x.querySelectorAll('.apit input').forEach(i => i.onchange = () => { if (i.id === 'apooo' && i.checked) { const e = x.querySelector('input[value="emails"]'); if (e) e.checked = true; } paint(); });
  }
  paint();
  go1.onclick = async () => {
    go1.disabled = true;
    const picks = Object.fromEntries(secs.map(x => [x.dataset.area, [...x.querySelectorAll('.apit input[value]:checked:not(#apooo)')].map(i => i.value)])), ooo = !!card.querySelector('#apooo')?.checked;
    const hours = Object.fromEntries(secs.map(x => { const h = x.querySelector('.apfor [data-h].on')?.dataset.h || '8'; return [x.dataset.area, h === 'keep' ? 'keep' : +h]; }));
    const last = secs.map(x => x.querySelector('.apfor [data-h].on')?.dataset.h).find(h => h && h !== 'keep'); if (last) store.set('hq.aphrs', last);
    const r = await post('/api/autopilot', { op: 'on', hours, picks, ooo }); closeModal(); apIn(r); if (view === 'decisions') renderDecisions();
    toast(APL.on ? `Autopilot: ${apWho()}` : 'Autopilot is off', 2600);
  };
}
function apWhat() {
  const card = modal(`<div class="mh"><h3>What Autopilot does</h3><button class="mx" title="Close">×</button></div>
    <div class="apcol"><h4>Goes ahead, in what you ticked (takes the chat's marked pick)</h4><ul><li>Posting or scheduling the kind of thing you've OK'd from that chat before</li><li>Replying to comments and to people who wrote to you first</li><li>Taking down the old version when a new one goes up</li><li>The next step of anything you already said yes to, and fixes to broken things</li><li>Any question where the chat marked a (Recommended) choice</li></ul>
    <h4>Always waits for you</h4><ul><li>Spending money or paid credits</li><li>Deleting anything</li><li>A first message or email to someone new, and emails from Outlook</li><li>Anything Dayjob you didn't tick, and sending any Dayjob email</li><li>Contracts, legal, money or health</li><li>Sign-ins and passwords</li><li>A new kind of post or creative you've never approved</li></ul>
    <p class="sub2">It turns itself off when the time ends. Then you see everything it did, each with an Undo.</p></div>`, 'apm');
  card.querySelector('.mx').onclick = closeModal;
}
window.addEventListener('hashchange', () => setTimeout(apBar, 60));
function apAway() {
  const d = apDid(), h = apHeld(), when = t => new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const row = e => `<div class="aprow${e.undone ? ' und' : ''}"><div class="apw"><small>${esc(when(e.at))}${e.chat ? ' · ' + esc(clean(e.chat)) : ''}</small><b>${esc(e.did || '')}</b><span>${esc(short(e.title || '', 160))}</span>${e.why ? `<em>${esc(e.why)}</em>` : ''}</div>${e.kind === 'held' ? (e.cardId ? `<button class="dbtn o" data-apc="${esc(e.cardId)}">Answer</button>` : e.chatId ? `<button class="dbtn o" data-apl="#/c/${esc(e.chatId)}">Open</button>` : '') : `${e.link ? `<button class="dbtn o" data-apl="${esc(e.link)}">Open</button>` : ''}${e.undone ? '<span class="apu">Undone</span>' : `<button class="dbtn" data-apu="${esc(e.id)}">Undo</button>`}`}</div>`;
  const card = modal(`<div class="mh"><h3>${APL.on ? 'Autopilot so far' : 'While you were away'} <b>${apDone().length} done</b></h3><button class="mx" title="Close">×</button></div>
    <p class="sub2">${APL.on ? `On ${esc(apTill())}.` : APL.startedAt ? `Autopilot ran ${esc(when(APL.startedAt))} to ${esc(when(APL.endedAt || Date.now()))}.` : ''} Undo stops it and tells the chat to take it back down where it can.</p>
    <div class="aplist">${d.length ? d.map(row).join('') : '<div class="dempty">Nothing went ahead.</div>'}</div>
    ${h.length ? `<h4 class="aph">Waited for you (${h.length})</h4><div class="aplist">${h.map(row).join('')}</div>` : ''}
    <button class="dbtn p wide apgot">${APL.on ? 'Close' : 'Got it'}</button>`, 'apm');
  const done = () => { closeModal(); if (!APL.on && APL.unseen) post('/api/autopilot', { op: 'seen' }).then(apIn); };
  card.querySelector('.mx').onclick = done; card.querySelector('.apgot').onclick = done;
  card.querySelectorAll('[data-apu]').forEach(b => b.onclick = async () => { b.disabled = true; const r = await post('/api/autopilot', { op: 'undo', id: b.dataset.apu }); if (r.error) toast(r.error, 3000); else toast(r.told ? 'Undone. The chat is taking it back.' : 'Undone. The card is back in Decisions.', 2600); APL = await fetch('/api/autopilot').then(x => x.json()); apBar(); apAway(); });
  card.querySelectorAll('[data-apl]').forEach(b => b.onclick = () => { const l = b.dataset.apl; done(); if (l.startsWith('#')) go(l); else window.open(l, '_blank'); });
  card.querySelectorAll('[data-apc]').forEach(b => b.onclick = () => { done(); openDecTab(IB.find(x => x.id === b.dataset.apc)?.kind || 'decide'); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && APL.unseen && !apShown) { apShown = true; apAway(); } });
// ---------- Recent (the owner 12-19, CEO chat): "an easy way to see which chats I just prompted / which chats are currently working". The chats you wrote to
// last, newest first, across every section, each with whether it is working, needs you or answered; and anything typed on this device that never went
// (a draft left in a chat's box, or a message still waiting for the Mac), so a long message is never lost in a chat you can't remember.
const rcState = c => c.status === 'queued' || c.qpos ? ['q', 'Waiting its turn'] : c.status !== 'idle' || c.l === 'work' ? ['w', 'Working'] : isWaiting(c) && !c.done ? ['y', 'Needs you'] : c.done ? ['d', 'Done'] : (c.updatedAt || 0) > (c.youAt || 0) + 5000 ? ['a', 'Answered'] : ['i', 'Read it'];
function recentDraw() {
  const card = $('#modal .rcsheet'); if (!card) return;
  const name = id => { const c = S.chats.find(x => x.id === id); return c ? clean(c.title) : 'A chat'; };
  if (draftFor !== null) { if (input.value.trim()) DRAFTS[draftFor] = input.value; else delete DRAFTS[draftFor]; }
  const unsent = [
    ...OUTBOX.filter(isWords).map(q => ({ id: q.chatId || '', text: q.text, at: q._at, what: q._err ? 'Not sent: ' + q._err : 'Waiting for your Mac' })),
    ...Object.entries(DRAFTS).filter(([, v]) => String(v).trim()).map(([id, v]) => ({ id, text: v, what: 'Typed, not sent' })),
    ...RC_LOST.filter(u => !rcGone.has(u.id)).map(u => ({ ...u, id: u.chatId, lost: u.id })),
  ];
  const was = visited(view === 'chats' ? S.current?.id : '', 8);
  const mine = S.chats.filter(c => c.youAt && Date.now() - c.youAt < 3 * 864e5).sort((a, b) => b.youAt - a.youAt).slice(0, 25);
  const working = S.chats.filter(c => rcState(c)[0] === 'w' && !mine.includes(c));
  const row = c => { const [k, t] = rcState(c); return `<button class="rclrow" data-rc="${esc(c.id)}"><i class="rcldot rcl-${k}"></i><span class="rcltxt"><b>${esc(clean(c.title))}</b>${c.youSaid ? `<span>You: ${esc(short(c.youSaid, 120))}</span>` : ''}</span><small>${c.youAt ? esc(agoOf(c.youAt)) : ''}<em class="rcl-${k}">${t}</em></small></button>`; };
  const nWork = S.chats.filter(c => rcState(c)[0] === 'w').length;
  card.querySelector('.rclbody').innerHTML =
    (unsent.length ? `<h4 class="aph">Not sent yet (${unsent.length})</h4>` + unsent.map(u => `<button class="rclrow un" data-rc="${esc(u.id)}" data-new="${u.id ? '' : '1'}"${u.lost ? ` data-lost="${esc(u.lost)}"` : ''}><i class="rcldot rcl-y"></i><span class="rcltxt"><b>${esc(u.id ? name(u.id) : 'New chat')}</b><span>${esc(short(u.text, 160))}</span></span><small>${u.at ? esc(agoOf(u.at)) : ''}<em class="rcl-y">${esc(u.what)}</em>${u.lost ? `<span class="rclx" data-x="${esc(u.lost)}" title="Clear it from this list">Clear</span>` : ''}</small></button>`).join('') : '')
    + (was.length ? `<h4 class="aph">You were just in</h4>` + was.map(v => `<button class="rclrow" data-rc="${esc(v.id)}"><i class="rcldot rcl-${rcState(v.c)[0]}"></i><span class="rcltxt"><b>${esc(clean(v.c.title))}</b></span><small>${esc(agoOf(v.at))}<em class="rcl-${rcState(v.c)[0]}">${rcState(v.c)[1]}</em></small></button>`).join('') : '')
    + `<h4 class="aph">You wrote to${nWork ? ` <span class="rclnum">${nWork} working now</span>` : ''}</h4>` + (mine.length ? mine.map(row).join('') : '<div class="dempty">Nothing you wrote in the last 3 days.</div>')
    + (working.length ? `<h4 class="aph">Also working</h4>` + working.map(row).join('') : '');
  card.querySelectorAll('[data-x]').forEach(x => x.onclick = e => { e.stopPropagation(); rcGone.add(x.dataset.x); store.set('hq.rcgone', JSON.stringify([...rcGone].slice(-100))); recentDraw(); });
  // a lost one goes back in the box of the chat it was for (or a new chat), ready to send again
  card.querySelectorAll('[data-rc]').forEach(b => b.onclick = () => { const l = b.dataset.lost && RC_LOST.find(u => u.id === b.dataset.lost); closeModal(); if (b.dataset.new) newChat(); else openChat(b.dataset.rc); if (l) setTimeout(() => { boxSet(l.chatId || '', l.text); input.focus(); toast('Put back in the box. Tap send.', 2200); }, 400); });
}
let RC_LOST = []; const rcGone = new Set(jget('hq.rcgone', []));
function recentSheet() {
  fetch('/api/unsent', { cache: 'no-store' }).then(r => r.ok ? r.json() : []).then(l => { RC_LOST = Array.isArray(l) ? l : []; recentDraw(); }).catch(() => {});
  const card = modal(`<div class="mh"><h3>Recent</h3><button class="mx" title="Close">×</button></div><p class="sub2">The chats you were just in and the ones you wrote to, newest first, from every section.</p><div class="rclbody"></div>`, 'apm rcsheet');
  card.querySelector('.mx').onclick = closeModal; recentDraw();
}
$('#recentbtn').onclick = recentSheet;
function openDecTab(t = 'decide') { dTab = t; dArea = 'all'; go('#/decisions'); $('#app').classList.remove('menu'); $('#scroll').scrollTop = 0; }
const openRevTab = () => openDecTab('review');
// the rail lights up the one you're on: Review on the Review list, Decisions on the rest (the owner 12-17: Decisions left you on Review)
function railDec() {
  const rv = $('#stabs .stabrv')?.closest('.rb'), dec = $('#rail .rb[data-view=decisions]'); if (!rv || !dec) return;
  const on = view === 'decisions' && dTab === 'review'; rv.classList.toggle('on', on); dec.classList.toggle('on', view === 'decisions' && !on);
}
function isRevTab(x) { return x.key === 'tab:nt-mx3ucn0ge8fe' || /^review$/i.test(String(x.name || '').trim()); }
function revTxt() { return RVW > 99 ? '99+' : String(RVW || 0); }
function paintRev() {
  const t = REV > 99 ? '99+' : String(REV || 0), m = $('#menu');
  if (m && !m.querySelector('.rvn')) { const b = document.createElement('b'); b.className = 'rvn mrv'; m.appendChild(b); }
  for (const b of [$('#nrev'), $('#mrev'), m?.querySelector('.rvn')]) if (b) { b.hidden = !REV || (b.classList.contains('mrv') && m.dataset.k !== 'true'); b.textContent = t; }
  document.querySelectorAll('.stabrv').forEach(b => { b.hidden = !RVW; b.textContent = revTxt(); });
}
// a note you're typing in Decisions is kept per card (it used to vanish when any chat changed the list, the owner 12-13)
const NOTES = jget('hq.notes', {}), keepNotes = () => store.set('hq.notes', JSON.stringify(Object.fromEntries(Object.entries(NOTES).filter(([, v]) => v).slice(-60)))); // and over a reload
// a playing video in Review held the same way (the owner 12-14): a redraw used to rebuild the player mid-play, so it stopped, restarted and jumped
const playingVid = () => !!document.fullscreenElement || [...document.querySelectorAll('#decisions video')].some(v => !v.paused && !v.ended);
const typingNote = () => document.activeElement?.matches?.('#decisions .dnote input') || playingVid();
setInterval(() => { if (IBLATER && !typingNote() && view === 'decisions') renderDecisions(); }, 1500); // the redraw held back while you typed
// answers are kept until the Mac has them, so a dropped link or a locked phone never loses one (the owner 12-16)
let ANSQ = jget('hq.ansq', []); if (!Array.isArray(ANSQ)) ANSQ = [];
const ansId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const saveAnsq = () => store.set('hq.ansq', JSON.stringify(ANSQ)), dropAns = id => { ANSQ = ANSQ.filter(q => q.qid !== id); saveAnsq(); };
const waitingAns = id => ANSQ.some(q => q.id === id && q.choice !== 'undo');
let ansBusy = null;
async function flushAnswers(want) {
  while (ansBusy) await ansBusy;
  let out = null, done; ansBusy = new Promise(ok => done = ok);
  try {
    for (const q of [...ANSQ]) {
      const res = await fetch('/api/inbox/answer', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(q), signal: AbortSignal.timeout(10000) });
      alive(); if (!res.ok && res.status !== 404) break; // 404: the card is gone, nothing left to answer
      const r = await res.json().catch(() => ({})); dropAns(q.qid); if (q.late) sentLate(r.already ? 'dup' : 'ans'); if (q.qid === want) out = r;
    }
  } catch { if (ANSQ.some(q => !q.late)) { for (const q of ANSQ) { q.late = true; q.at ||= Date.now(); } saveAnsq(); } netSay(); }
  ansBusy = null; done(); return out;
}
setInterval(() => { if (ANSQ.length && !document.hidden) flushAnswers().then(() => ANSQ.length || loadInbox()); }, 4000);
let IBTAG = '', IBGOT = null, IBDRAWN = 0;
async function loadInbox(poll) {
  // Decisions on the phone (the owner 12-12): a dropped or slow link used to show an empty "All clear". Now it times out, keeps the last list, says so and tries again.
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), 10000);
  // the 30s check asks "anything new?": an unchanged list comes back empty (304) instead of ~500 KB, and isn't redrawn (that restarted a video playing on a card)
  let same = false;
  const got = await fetch('/api/inbox', { signal: ac.signal, cache: 'no-store', headers: IBTAG && IBGOT ? { 'if-none-match': IBTAG } : {} })
    .then(async r => { if (r.status === 304 && IBGOT) { same = true; return IBGOT; } if (!r.ok) return null; const j = await r.json(); IBTAG = r.headers.get('etag') || ''; IBGOT = j; return j; }).catch(() => null);
  clearTimeout(to);
  const still = same && poll === true && view === 'decisions' && !IBLATER && (Date.now() - IBDRAWN < 3e5 || [...$('#decisions').querySelectorAll('video')].some(v => !v.paused));
  IBERR = !Array.isArray(got); if (IBERR && net.down) { if (view === 'decisions') renderDecisions(); return; }
  if (IBERR) { clearTimeout(window._ibr); window._ibr = setTimeout(loadInbox, 4000); if (view === 'decisions') renderDecisions(); return; }
  WATCHED = true; WATCH = got.filter(x => x.from === 'HQ watch'); IB = got.filter(x => x.from !== 'HQ watch'); // the owner 12-14: Review is for things to look at, not HQ's own hiccups
  decCount();
  if (view === 'decisions' && !still) { if (typingNote()) IBLATER = true; else renderDecisions(); } // never redraw under your fingers
  clearTimeout(window._nt); window._nt = setTimeout(loadNeeds, 100);
}
// posts and sends a chat is holding for your tap, oldest first, above everything else in Decisions (12-19: they only showed in the chat and the Needs you list)
let HELDSIG = '';
const heldNow = () => liveNeeds().filter(n => n.kind === 'permission' && n.key && ['sending', 'posting'].includes(n.stop)).sort((a, b) => a.at - b.at);
// questions a chat asked inside itself: in Decide like any card, unless an open card already asks the same (12-20: two waited all night, only in the Needs you list)
const askedNow = () => liveNeeds().filter(n => n.kind === 'question' && n.key && !n.loya && !(n.card && IB.some(x => x.id === n.card))).map(n => ({ id: 'ask:' + needKey(n), kind: 'decide', status: 'open', area: n.project, createdAt: n.at, title: qWords(n.input?.questions?.[0]?.question), ask: n }));
const heldSig = () => heldNow().map(n => needKey(n) + plainAsk(n).q + plainAsk(n).pick).join('|') + '#' + askedNow().map(x => x.id).join('|');
function decCount() { // the red bubble: Decide and Review cards, and questions asked in chats
  const open = IB.filter(x => x.status === 'open' && !HOLD.has(x.id) && !waitingAns(x.id)), need = open.filter(x => x.kind !== 'send').length + askedNow().length;
  // One bubble only (the owner 12-11): the red one, counting Decide + Review. To Send keeps its own count inside the tab.
  $('#ndec').hidden = true; $('#ndec').textContent = need;
  $('#mdec').hidden = true; $('#mdec').textContent = need;
  REV = need; RVW0 = open.filter(x => x.kind === 'review').length; RVW = RVW0 + rulesWaiting(); paintRev();
}
function askCard(x) {
  const n = x.ask, qs = n.input?.questions || [], os = needOpts(n), d = document.createElement('div'); d.className = 'dcard askc'; d.dataset.id = x.id;
  d.innerHTML = `<div class="dmeta">${esc(areaOf(x.area)[0])} ${esc(areaOf(x.area)[1])} · ${esc(splitE(n.chat)[1])}<span class="dstamp">asked ${esc(ago2(n.at))}</span></div>${qs.map(q => `<div class="dt">${esc(qWords(q.question))}</div>`).join('')}
    ${os.length ? `<div class="pops">${os.map((o, j) => `<button class="pop ${o.rec ? 'rec' : ''}" data-ask="${j}"><b>${esc(o.label)}${o.rec ? '<u>Recommended</u>' : ''}</b>${o.does ? `<small>${esc(o.does)}</small>` : ''}</button>`).join('')}</div>
    <div class="dnote"><input placeholder="Or type your answer"><button class="dbtn">Send</button></div>` : ''}<div class="hds"><button class="hd goc">${os.length ? 'Open the chat' : 'Answer in the chat'}</button></div>`;
  d.querySelector('.goc').onclick = () => openChat(n.chatId);
  const i = d.querySelector('.dnote input'); if (!i) return d;
  i.value = NOTES[x.id] || ''; i.oninput = () => { NOTES[x.id] = i.value; keepNotes(); };
  const say = async body => { d.querySelectorAll('button').forEach(b => b.disabled = true); i.blur();
    const r = await post('/api/answer', { chatId: n.chatId, key: n.key, ...body }).catch(() => null);
    if (r?.ok) { delete NOTES[x.id]; keepNotes(); toast(`Sent to ${splitE(n.chat)[1]}`); } else toast(/restarted/.test(r?.error || '') ? 'That chat restarted, so the question is gone. It will ask again if it needs to.' : r?.error ? 'Already answered' : "That didn't go through. Try again.", 4000);
    HELDSIG = '?'; await loadNeeds(); };
  d.querySelectorAll('[data-ask]').forEach(b => b.onclick = () => say(os[+b.dataset.ask].body));
  const own = () => { const t = i.value.trim(); if (t) say({ allow: true, answers: { [qs[0].question]: t } }); };
  d.querySelector('.dnote button').onclick = own; i.onkeydown = e => { if (e.key === 'Enter') own(); };
  return d;
}
function heldList() {
  HELDSIG = heldSig(); const l = heldNow(); if (!l.length) return null;
  const w = document.createElement('div'); w.className = 'heldbox';
  w.innerHTML = `<div class="heldh"><b>${l.length}</b> held until you tap</div>`;
  for (const n of l) {
    const P = plainAsk(n), os = needOpts(n), d = document.createElement('div'), k = 'held:' + needKey(n); d.className = 'dcard heldc'; d.dataset.id = k;
    d.innerHTML = `<div class="dmeta"><span class="heldk">${n.stop === 'posting' ? 'Posting' : 'Sending'}</span>${esc(splitE(n.chat)[1])}<span class="dstamp">held ${esc(ago2(n.at))}</span></div><div class="dt">${esc(P.q)}</div>${P.note ? `<div class="dw">${esc(P.note)}</div>` : ''}
      ${P.pick && P.pickWhy ? `<div class="mypick"><b>My pick: ${esc(P.pick === 'yes' ? 'Yes' : P.pick === 'instead' && P.instead ? P.instead.label : 'No')}</b><span>${esc(P.pickWhy)}</span></div>` : ''}
      <div class="pops">${os.map((o, j) => `<button class="pop ${o.rec ? 'rec' : ''}" data-held="${j}"><b>${esc(o.label)}${o.rec ? '<u>Recommended</u>' : ''}</b>${o.does ? `<small>${esc(o.does)}</small>` : ''}</button>`).join('')}</div>
      <div class="dnote"><input placeholder="Or tell it what to do"><button class="dbtn">Send</button></div><div class="hds"><button class="hd goc">Open the chat</button></div>`;
    const i = d.querySelector('.dnote input'); i.value = NOTES[k] || ''; i.oninput = () => { NOTES[k] = i.value; keepNotes(); };
    const say = async body => { d.querySelectorAll('button').forEach(b => b.disabled = true); delete NOTES[k]; keepNotes(); i.blur();
      const r = await post('/api/answer', { chatId: n.chatId, key: n.key, ...body }).catch(() => null);
      if (!r?.ok) toast(/restarted/.test(r?.error || '') ? 'That chat restarted, so the question is gone. It will ask again if it needs to.' : r?.error ? 'Already answered' : "That didn't go through. Try again.", 4000);
      HELDSIG = '?'; await loadNeeds(); };
    d.querySelectorAll('[data-held]').forEach(b => b.onclick = () => say(os[+b.dataset.held].body));
    const own = () => { const t = i.value.trim(); if (t) say({ allow: false, note: t }); };
    d.querySelector('.dnote button').onclick = own; i.onkeydown = e => { if (e.key === 'Enter') own(); };
    d.querySelector('.goc').onclick = () => openChat(n.chatId);
    w.append(d);
  }
  return w;
}
const TABS = [['decide', 'Decide'], ['review', 'Review'], ['send', 'To Send'], ['todo', 'To Do'], ['done', 'Done']];
// jobs only you can do (log in, drag a file, make a call) sat in To Send as if they were messages (the owner 12-21)
const tabOf = x => x.kind === 'send' && x.todo ? 'todo' : x.kind;
function renderDecisions() {
  const el = $('#decisions'); IBLATER = false; IBDRAWN = Date.now();
  const ae = document.activeElement, keep = ae?.matches?.('#decisions .dnote input') ? { id: ae.closest('.dcard')?.dataset.id, a: ae.selectionStart, b: ae.selectionEnd } : null;
  queueMicrotask(() => { if (!keep?.id) return; const i = el.querySelector(`.dcard[data-id="${CSS.escape(keep.id)}"] .dnote input`); if (i) { i.focus(); try { i.setSelectionRange(keep.a, keep.b); } catch {} } });
  const open = [...IB.filter(x => x.status === 'open' && !HOLD.has(x.id) && !waitingAns(x.id)), ...askedNow()].sort((a, b) => (b.backAt || b.createdAt) - (a.backAt || a.createdAt));
  const count = t => t === 'done' ? IB.filter(x => x.status !== 'open' && x.status !== 'later').length : open.filter(x => tabOf(x) === t).length + (t === 'review' ? rulesWaiting() : 0);
  // Done splits by when you answered: Today, This week, Older (kept, just out of the way)
  const doneAll = IB.filter(x => x.status !== 'open' && x.status !== 'later'), sod = new Date().setHours(0, 0, 0, 0), wk = Date.now() - 7 * 864e5;
  const whenOf = x => { const t = x.answer?.at || x.createdAt || 0; return t >= sod ? 'today' : t >= wk ? 'week' : 'older'; };
  const WHEN = [['today', 'Today'], ['week', 'This week'], ['older', 'Older']], nWhen = k => doneAll.filter(x => whenOf(x) === k).length;
  const pool = dTab === 'done' ? doneAll.filter(x => whenOf(x) === dWhen) : open.filter(x => tabOf(x) === dTab);
  const areas = [...new Set(pool.map(x => secKey(x.area)))];
  if (dArea !== 'all' && !areas.includes(dArea)) dArea = 'all';
  const list = pool.filter(x => dArea === 'all' || secKey(x.area) === dArea);
  const head = { decide: [count('decide') === 1 ? 'needs you' : 'need you', `${count('decide')} decision${count('decide') === 1 ? '' : 's'}`], review: ['to look at', 'things your chats made for you to check'], send: ['to send', 'messages only you can send'], todo: ['to do', 'things only you can do'], done: ['done', 'what you answered, newest first'] }[dTab];
  railDec();
  const tabsX = el.querySelector('.dtabs')?.scrollLeft || 0; // phone: five tabs make one row you can swipe (To Do came in 12-21); a redraw keeps where it was
  el.innerHTML = `<div class="dtabs">${TABS.map(([k, n]) => `<button data-t="${k}" class="${k === dTab ? 'on' : ''}">${n} ${k === 'review' ? (count(k) ? `<span class="rvb">${count(k)}</span>` : '') : `<span>${count(k)}</span>`}</button>`).join('')}</div>
    <div class="dhead"><b>${dTab === 'done' ? count('done') : pool.length}</b><div><h2>${head[0]}</h2><p>${head[1]}</p></div></div>
    ${dTab === 'done' ? `<div class="dwhen">${WHEN.map(([k, n]) => `<button data-w="${k}" class="${k === dWhen ? 'on' : ''}">${n} <span>${nWhen(k)}</span></button>`).join('')}</div>` : ''}
    ${pool.length ? `<div class="dchips"><button data-a="all" class="${dArea === 'all' ? 'on' : ''}">All ${pool.length}</button>${areas.map(a => `<button data-a="${esc(a)}" class="${dArea === a ? 'on' : ''}">${secLabel(a)[0]} ${esc(secLabel(a)[1])} ${pool.filter(x => secKey(x.area) === a).length}</button>`).join('')}</div>` : ''}
    <div class="dlist"></div>`;
  { const t = el.querySelector('.dtabs'), on = t.querySelector('.on'); t.scrollLeft = tabsX; if (on && t.scrollWidth > t.clientWidth) { const l = on.offsetLeft - t.offsetLeft, r = l + on.offsetWidth; if (r > t.scrollLeft + t.clientWidth - 18) t.scrollLeft = r - t.clientWidth + 18; else if (l < t.scrollLeft + 18) t.scrollLeft = l - 18; } }
  el.querySelectorAll('.dtabs button').forEach(b => b.onclick = () => { dTab = b.dataset.t; renderDecisions(); });
  apBar();
  el.querySelectorAll('.dchips button').forEach(b => b.onclick = () => { dArea = b.dataset.a; renderDecisions(); });
  el.querySelectorAll('.dwhen button').forEach(b => b.onclick = () => { dWhen = b.dataset.w; dArea = 'all'; renderDecisions(); });
  { const h = heldList(); if (h) el.prepend(h); }
  const box = el.querySelector('.dlist');
  const RX = dTab === 'review' ? (RULESX?.changes || []).filter(c => c.status === 'open') : [];
  if (RX.length) {
    const w = document.createElement('div'); w.className = 'rvrules';
    w.innerHTML = `<div class="rvrh"><b>Rules check-up</b><span>${RX.length} change${RX.length > 1 ? 's' : ''} to how your chats work${RULESX.last ? `, found ${rDay(RULESX.last)}` : ''}. Nothing changes until you tap Apply.</span></div>` + RX.map(ruleCard).join('');
    w.querySelectorAll('[data-rop]').forEach(b => b.onclick = async () => { b.disabled = true; const r = await post('/api/rules', { op: b.dataset.rop, id: b.dataset.id }); if (r.error) toast(r.error, 5000); else { RULESX = r; if (ST) ST.rules = r; toast({ apply: 'Applied. Your old file is backed up.', skip: 'Skipped', undo: 'Put back the way it was', unskip: 'Back on the list' }[b.dataset.rop], 2200); } RVW = RVW0 + rulesWaiting(); paintRev(); renderDecisions(); });
    w.querySelectorAll('[data-rtog]').forEach(b => b.onclick = () => { const i = b.dataset.rtog; rulesOpen.has(i) ? rulesOpen.delete(i) : rulesOpen.add(i); renderDecisions(); });
    w.querySelectorAll('[data-rtest]').forEach(b => b.onclick = () => { const i = b.dataset.rtest; if (b.dataset.rhid) { rulesOpen.has(i) ? rulesOpen.delete(i) : rulesOpen.add(i); rulesTests.add(i); } else rulesTests.has(i) ? rulesTests.delete(i) : rulesTests.add(i); renderDecisions(); });
    box.before(w);
  }
  if (IBERR) { const w = document.createElement('div'); w.className = 'dempty'; w.innerHTML = `Can't reach your Mac right now. Trying again… <button class="dretry">Try now</button>`; w.querySelector('button').onclick = loadInbox; box.before(w); if (!IB.length) return; }
  if (!list.length && RX.length) return;
  if (!list.length) { box.innerHTML = `<div class="dempty">${dTab === 'done' ? ({ today: 'Nothing answered today yet.', week: 'Nothing else this week.', older: 'Nothing older.' }[dWhen]) : heldNow().length ? 'Nothing else in this list.' : 'All clear. Nothing here needs you.'}</div>`; if (dTab !== 'done') laterLine(box); return; }
  if (dTab === 'send') {
    const groups = {}; const singles = [];
    for (const x of list) x.group ? (groups[x.group] ||= []).push(x) : singles.push(x);
    for (const x of singles) box.appendChild(dCard(x));
    for (const [g, xs] of Object.entries(groups)) {
      const on = openGroups.has(g);
      const gh = document.createElement('div'); gh.className = 'dgroup';
      gh.innerHTML = `<span class="apill">${areaOf(xs[0].area)[0]} ${esc(areaOf(xs[0].area)[1])}</span><div class="gm"><b>${xs.length} ${esc(g)}</b><span>${xs.length} to send · from ${esc([...new Set(xs.map(x => x.from).filter(Boolean))].join(', '))}</span></div><button class="dbtn p">${on ? 'Hide' : `Show all ${xs.length}`}</button>`;
      gh.querySelector('button').onclick = () => { on ? openGroups.delete(g) : openGroups.add(g); renderDecisions(); };
      box.appendChild(gh);
      if (on) { const w = document.createElement('div'); w.className = 'dgbody'; xs.forEach(x => w.appendChild(dCard(x))); box.appendChild(w); }
    }
    return;
  }
  // every open card stays in the list until it's answered: no folding old ones away (the owner 12-14); the card's own stamp and "You wrote to" line still say it's old
  for (const x of list) box.appendChild(x.ask ? askCard(x) : dCard(x));
  laterLine(box);
}
// cards pushed to tomorrow (the owner 12-15): out of the list, one quiet line at the bottom says how many and can bring them back early
function laterLine(box) {
  const ls = IB.filter(x => x.status === 'later' && tabOf(x) === dTab); if (!ls.length) return;
  const w = document.createElement('div'); w.className = 'dlater';
  w.innerHTML = `<button class="dlh">${ls.length} pushed to tomorrow ${openGroups.has('later') ? '▴' : '▾'}</button>${openGroups.has('later') ? ls.map(x => `<div class="dlr"><span>${esc(short(x.title || '', 90))}</span><button data-id="${esc(x.id)}">Bring back now</button></div>`).join('') : ''}`;
  w.querySelector('.dlh').onclick = () => { openGroups.has('later') ? openGroups.delete('later') : openGroups.add('later'); renderDecisions(); };
  w.querySelectorAll('.dlr button').forEach(b => b.onclick = () => sendAnswer(IB.find(x => x.id === b.dataset.id), 'undo'));
  box.appendChild(w);
}
async function pushLater(x) {
  const r = await post('/api/inbox/later', { id: x.id });
  toast(r.ok ? 'Pushed to tomorrow. Back on top at 8am.' : 'Could not push it');
  loadInbox();
}
// every answer waits 8 seconds in the top right with Undo before the chat hears it, so a mis-tap never starts work
function answer(x, choice, label, note) {
  if (choice === 'undo') return sendAnswer(x, choice, label, note);
  if (HOLD.has(x.id)) return;
  delete NOTES[x.id]; keepNotes();
  const h = { x, choice, label, note, end: Date.now() + HOLD_MS };
  h.t = setTimeout(() => flushHold(x.id), HOLD_MS); HOLD.set(x.id, h);
  drawHold(); if (view === 'decisions') renderDecisions(); try { renderNeeds(); } catch {}
}
function flushHold(id, leaving) {
  const h = HOLD.get(id); if (!h) return; clearTimeout(h.t); HOLD.delete(id); drawHold();
  if (leaving) { // kept first, then sent: if the phone freezes before it gets out, it goes the next time HQ opens
    const q = { qid: ansId(), id: h.x.id, choice: h.choice, label: h.label, note: h.note, ...(h.x._always ? { always: true } : {}) }; ANSQ.push(q); saveAnsq();
    return fetch('/api/inbox/answer', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(q) }).then(r => { if (r.ok || r.status === 404) dropAns(q.qid); }).catch(() => {});
  }
  sendAnswer(h.x, h.choice, h.label, h.note, h.quiet);
}
function undoHold(id) { const h = HOLD.get(id); if (!h) return; delete h.x._always; clearTimeout(h.t); HOLD.delete(id); drawHold(); if (view === 'decisions') renderDecisions(); try { renderNeeds(); } catch {} toast('Undone. Nothing was sent.'); }
const HPOP = new Map(); // answer id -> its pop-up
function drawHold() {
  for (const [id, w] of HPOP) if (!HOLD.has(id)) { w.drop(); HPOP.delete(id); }
  const said = h => h.x.kind === 'send' && h.choice === 'note' ? 'Note sent' : h.x.kind === 'send' ? (h.choice === 'sent' ? (h.x.todo ? 'Marked done' : 'Marked sent') : 'Marked handled') : h.choice === 'handled' ? 'Already handled' : h.choice === 'note' ? 'Note sent' : (h.x._always ? 'Always allow: ' : 'You chose: ') + (h.label || h.choice);
  for (const [id, h] of HOLD) if (!HPOP.has(id)) {
    const el = document.createElement('div'); el.className = 'hb'; el.dataset.id = id;
    el.innerHTML = `<div class="hbt"><b>${esc(said(h))}</b><span>${esc(short(h.x.title || '', 70))}</span></div><em></em><button>Undo</button><i style="animation-duration:${Math.max(0, h.end - Date.now())}ms"></i>`;
    el.querySelector('button').onclick = () => undoHold(id);
    HPOP.set(id, popUp(el, () => { h.quiet = true; }));
  }
  const tick = () => { for (const [id, w] of HPOP) { const h = HOLD.get(id); if (h) w.querySelector('em').textContent = Math.max(1, Math.ceil((h.end - Date.now()) / 1000)) + 's'; } };
  clearInterval(drawHold.i); if (HOLD.size) { tick(); drawHold.i = setInterval(tick, 250); }
}
// leaving or hiding HQ sends what's waiting right away, so nothing is lost
const letGo = () => [...HOLD.keys()].forEach(id => flushHold(id, true));
addEventListener('pagehide', letGo); document.addEventListener('visibilitychange', () => { if (document.hidden && isPhone()) letGo(); }); // locking the phone or switching apps never fires pagehide
async function sendAnswer(x, choice, label, note, quiet) { // quiet: its pop-up was swiped away, so only trouble is worth a word
  const q = { qid: ansId(), id: x.id, choice, label, note, ...(x._always ? { always: true } : {}) };
  ANSQ.push(q); saveAnsq();
  const r = await flushAnswers(q.qid);
  if (!r || r.already || !quiet) toast(!r ? "Can't reach your Mac. Your answer is kept and goes when it's back." : r.already ? 'You already answered that one' : choice === 'undo' ? 'Back on your list' : q.always ? "Always allowed. HQ won't ask this kind of question again" : r.delivered ? `Sent to ${x.from || 'the chat'}` : 'Saved');
  loadInbox();
}
// the chat that asked, so a card can jump back to it for the full story (the owner 12-17)
const cardChat = x => S.chats?.find(c => c.id === x.chatId) || (x.from ? S.chats?.find(c => !c.archived && splitE(c.title)[1].toLowerCase() === splitE(x.from)[1].toLowerCase()) : null);
const chatBtn = x => cardChat(x) ? `<button class="hd goc">💬 Open ${esc(short(splitE(x.from || cardChat(x).title)[1] || 'the chat', 28))} chat</button>` : '';
function dCard(x) {
  const d = document.createElement('div'); d.className = 'dcard k-' + x.kind; d.dataset.id = x.id;
  d.addEventListener('click', e => { if (e.target.closest('.goc')) openChat(cardChat(x).id); });
  // Open in Outlook: a bare mailto link goes to the Mac's default mail app (Apple Mail), so the Mac opens it in Outlook itself (the owner 12-18)
  d.addEventListener('click', e => { const a = e.target.closest('a[href^="mailto:"]'); if (!a || !onMac || (x.via !== 'outlook' && x.auto?.label !== 'Open in Outlook')) return; e.preventDefault(); const u = a.href; post('/api/openurl', { url: u, app: 'outlook' }).then(r => { if (!r?.ok) location.href = u; }, () => { location.href = u; }); });
  const [em, an] = areaOf(x.area);
  const due = x.due ? `<span class="due ${/today|now/i.test(x.due) ? 'today' : 'soon'}">${esc(x.due[0].toUpperCase() + x.due.slice(1))}</span>` : '';
  const link = x.auto ? `<a class="dlink" href="${esc(x.auto.url)}" target="_blank" rel="noopener">↗ ${esc(x.auto.label)}</a>` : '';
  if (x.status !== 'open') {
    const a = x.answer || {};
    d.classList.add('done');
    d.innerHTML = `<div class="dmeta">${em} ${esc(an)}${x.from ? ' · ' + esc(x.from) : ''}<span class="when">${dayWord(a.at || x.createdAt)}</span></div><div class="dt">${esc(x.title)}</div><div class="dans">✓ ${esc(x.kind === 'send' ? (a.choice === 'sent' ? (x.todo ? 'Did it' : 'Sent') : a.choice === 'note' ? 'Note sent' : a.choice === 'postforme' ? 'You asked for it to be posted' : 'Handled') : a.choice === 'handled' ? 'Already handled' : 'You chose: ' + (a.label || a.choice))}${a.note ? ` · “${esc(a.note)}”` : ''}${x.delivered ? ' · chat told' : ''}</div><button class="hd">Undo</button>`;
    d.querySelector('.hd').onclick = () => answer(x, 'undo');
    return d;
  }
  if (x.kind === 'send') {
    d.innerHTML = `<div class="shead"><span class="apill">${em} ${esc(an)}</span><div class="gm"><b>${esc(x.title)}</b><span>${x.from ? 'from ' + esc(x.from) + ' · ' : ''}${esc(stampOf(x.createdAt))} · ${esc(agoOf(x.createdAt))}</span></div>${x.auto && x.via === 'instagram' ? `<a class="dbtn o" href="${esc(x.auto.url)}" target="_blank" rel="noopener">↗ ${esc(x.auto.label)}</a>` : ''}</div>
      <div class="smsg"><button class="cp">Copy</button><div class="st">${esc(x.msg)}</div></div>
      ${x.attach.length ? `<div class="satt">${x.attach.map(f => `<span>📎 ${esc(typeof f === 'string' ? base(f) : (f.name || base(f.path)))}</span>`).join('')}<button class="rn">Put in Right Now</button></div>` : ''}
      ${x.auto && x.via !== 'instagram' ? `<a class="dlink" href="${esc(x.auto.url)}" target="_blank" rel="noopener">↗ ${esc(x.auto.label)}</a>` : ''}
      ${x.via === 'outlook' && x.email && x.subject && !x.attach.length ? `<button class="dbtn wide sfm" ${x.sending ? 'disabled' : ''}>${x.sending ? 'Sending from your Outlook…' : '✉ Send it for me'}</button>${x.sendError ? `<div class="sferr">${esc(x.sendError)}</div>` : ''}` : ''}
      ${x.canPost ? `<button class="dbtn wide sfm pfm">📲 Post it for me</button>` : ''}
      <button class="dbtn p wide sent">✓ ${x.todo ? 'Did it' : 'Sent'}</button>
      <div class="dnote"><input placeholder="Ask or say something else"><button class="dbtn">Send</button></div><div class="hds"><button class="hd">Already handled</button>${chatBtn(x)}</div>`;
    d.querySelector('.cp').onclick = async e => { const tg = e.target; if (!(await hqCopy(x.msg))) { tg.textContent = 'Could not copy'; return; } tg.textContent = 'Copied ✓'; setTimeout(() => tg.textContent = 'Copy', 1400); };
    d.querySelector('.rn')?.addEventListener('click', async () => { const r = await post('/api/inbox/rightnow', { id: x.id }); toast(r.copied?.length ? `${r.copied.length} file${r.copied.length > 1 ? 's' : ''} in Right Now` : 'Could not find the files'); });
    d.querySelector('.sent').onclick = () => answer(x, 'sent');
    // Send it for me: a second tap within 5 seconds sends, so a stray tap can't (the owner 12-18)
    const sfm = d.querySelector('.sfm'); let armed = null;
    if (sfm && !x.sending) sfm.onclick = async () => {
      if (!armed) { sfm.textContent = `Tap again to send to ${x.email}`; sfm.classList.add('arm'); armed = setTimeout(() => { armed = null; sfm.textContent = '✉ Send it for me'; sfm.classList.remove('arm'); }, 5000); return; }
      clearTimeout(armed); sfm.disabled = true; sfm.textContent = 'Sending from your Outlook…';
      const r = await post('/api/inbox/sendforme', { id: x.id }).catch(() => ({}));
      if (!r.ok) { toast(r.error || 'Could not send. Nothing went out.'); sfm.disabled = false; sfm.textContent = '✉ Send it for me'; sfm.classList.remove('arm'); armed = null; }
    };
    // Post it for me: same two taps; the chat that made the card posts it in Chrome and says when it's live (the owner 12-18)
    const pfm = d.querySelector('.pfm'); let parm = null;
    if (pfm) pfm.onclick = async () => {
      if (!parm) { pfm.textContent = `Tap again to have ${x.from || 'the chat'} post it`; pfm.classList.add('arm'); parm = setTimeout(() => { parm = null; pfm.textContent = '📲 Post it for me'; pfm.classList.remove('arm'); }, 5000); return; }
      clearTimeout(parm); pfm.disabled = true; pfm.textContent = 'Telling the chat…';
      const r = await post('/api/inbox/postforme', { id: x.id }).catch(() => ({}));
      if (!r.ok) { toast(r.error || 'Could not reach the chat. Nothing was posted.'); pfm.disabled = false; pfm.textContent = '📲 Post it for me'; pfm.classList.remove('arm'); parm = null; }
      else toast(`${x.from || 'The chat'} is posting it. It will tell you when it's live.`);
    };
    d.querySelector('.hd').onclick = () => answer(x, 'handled');
    // a box for something else (a question, a third option) so the owner doesn't have to go to the chat (the owner 12-21, DAYJOB)
    { const si = d.querySelector('.dnote input'); d.dataset.id = x.id; si.value = NOTES[x.id] || ''; si.addEventListener('input', () => { NOTES[x.id] = si.value; keepNotes(); });
      const go = () => { const t = si.value.trim(); if (t) answer(x, 'note', 'Note', t); };
      d.querySelector('.dnote button').onclick = go; si.addEventListener('keydown', e => { if (e.key === 'Enter') go(); }); }
    return d;
  }
  const all = x.kind === 'decide' && (x.pick || x.does?.some(Boolean) || x.extra || x.opts?.length) ? [...(x.opts?.length ? x.opts : [{ label: x.yes, a: 'yes' }, { label: x.no, a: 'no' }]), ...(x.extra ? [{ ...x.extra, a: 'pick' }] : [])].map((o, n) => ({ ...o, does: o.does || x.does?.[n] || '', who: x.who?.[n] || '' })) : null;
  const age = Date.now() - x.createdAt, fresh = age < 36e5 ? 'new' : age > STALE_MS ? 'old' : '';
  const stamp = `<span class="dstamp ${fresh}" title="${esc(new Date(x.createdAt).toLocaleString())}">${fresh === 'new' ? '<i>New</i>' : ''}${esc(stampOf(x.createdAt))} · ${esc(agoOf(x.createdAt))}</span>`;
  const back = x.backAt && Date.now() - x.backAt < 864e5 ? `<div class="dsince dback">Back from ${esc(dayWord(x.pushedFrom || x.createdAt).toLowerCase())}: you pushed this to today.</div>` : '';
  const since = x.talkedSince ? `<div class="dsince">You wrote to ${esc(x.from || 'this chat')} ${esc(agoOf(x.talkedSince))}, after this came in. Already answered there? <button>Yes, clear it</button></div>` : '';
  d.innerHTML = `<div class="dmeta">${em} ${esc(an)}${x.from ? ' · ' + esc(x.from) : ''}${due}${stamp}</div>${back}${since}<div class="dt">${esc(x.title)}</div>${x.why ? `<div class="dw">${esc(x.why)}</div>` : ''}
    <div class="dmedia"></div>${(x.files || []).map((f, n) => `<button class="dlink of" data-n="${n}">↗ Open ${esc(base(f))}</button>`).join('')}${link}
    ${all ? `${x.pick ? `<div class="mypick"><b>My pick: ${esc(x.pick)}</b>${x.pickWhy ? `<span>${esc(x.pickWhy)}</span>` : ''}</div>` : ''}<div class="pops">${all.map((o, n) => `<button class="pop ${o.label === x.pick ? 'rec' : ''}" data-all="${n}"><b>${esc(o.label)}${o.label === x.pick ? '<u>Recommended</u>' : ''}${o.who ? `<i class="wtag">(${o.who})</i>` : ''}</b>${o.does ? `<small>${esc(o.does)}</small>` : ''}</button>`).join('')}</div>` : x.opts?.length ? `<div class="dopts">${x.opts.map((o, n) => `<button class="dbtn ${o.main || (n === 0 && !x.opts.some(z => z.main)) ? 'p' : ''} op" data-n="${n}"><b>${esc(o.label)}</b>${o.does ? `<small>${esc(o.does)}</small>` : ''}</button>`).join('')}</div>` : `<div class="dyn"><button class="dbtn p y">${esc(x.yes)}</button><button class="dbtn n">${esc(x.no)}</button></div>`}
    <div class="dnote"><input placeholder="Add a note (optional)"><button class="dbtn">Send</button></div><div class="hds"><button class="hd">Already handled</button><button class="hd lat">Push to tomorrow</button>${x.kind === 'decide' && (x.pick || x.yes) ? '<button class="hd alw" title="Answer with my pick, and never ask this kind of question again">Always allow</button>' : ''}${chatBtn(x)}</div>`;
  const ni = d.querySelector('.dnote input'); d.dataset.id = x.id;
  if (ni) { ni.value = NOTES[x.id] || ''; ni.addEventListener('input', () => { NOTES[x.id] = ni.value; keepNotes(); }); ni.addEventListener('blur', () => setTimeout(() => { if (IBLATER && !typingNote() && view === 'decisions') renderDecisions(); }, 250)); }
  const note = () => (ni?.value || '').trim();
  d.querySelectorAll('[data-all]').forEach(b => b.onclick = () => { const o = all[+b.dataset.all]; answer(x, o.a || (o.change ? 'no' : 'pick'), o.label, note()); });
  d.querySelector('.y')?.addEventListener('click', () => answer(x, 'yes', x.yes, note()));
  d.querySelector('.n')?.addEventListener('click', () => answer(x, 'no', x.no, note()));
  d.querySelectorAll('.op').forEach(b => b.onclick = () => { const o = x.opts[+b.dataset.n]; answer(x, o.change ? 'no' : 'pick', o.label, note()); });
  d.querySelector('.dnote button').onclick = () => { if (note()) answer(x, 'note', 'Note', note()); };
  d.querySelector('.hd').onclick = () => answer(x, 'handled');
  d.querySelector('.lat').onclick = () => pushLater(x);
  d.querySelector('.alw')?.addEventListener('click', () => { const o = all?.find(z => z.label === (x.pick || x.yes)); x._always = true; answer(x, o ? o.a || (o.change ? 'no' : 'pick') : 'yes', o?.label || x.yes, note()); });
  d.querySelector('.dsince button')?.addEventListener('click', () => answer(x, 'handled'));
  { const mf = [...new Set([...(x.files || []).filter(f => MEDIA_EXT.test(f)), ...mediaIn(x.title + '\n' + (x.why || ''))])]; if (mf.length) d.querySelector('.dmedia').append(mediaCards(mf)); }
  // on the phone the file opens right here in HQ, not on the Mac (the owner 12-18)
  d.querySelectorAll('.of').forEach(b => b.onclick = async () => {
    if (!onMac) { trStep(); const n = +b.dataset.n, f = String((x.files || [])[n] || x.file || ''), u = `/api/inbox/file?id=${encodeURIComponent(x.id)}&n=${n}`; pageOpen = { id: 'file:' + x.id + ':' + n, kind: 'file', title: f.split('/').pop() || 'File', url: u, phoneUrl: u, at: +x.createdAt || Date.now(), from: x.from || '' }; pvMenu = false; renderPageView();
      // a picture shows fitted to the screen (pinch to zoom), not at full size inside a frame
      if (/\.(png|jpe?g|gif|webp|heic)$/i.test(f)) { const fr = $('#pageview iframe'); if (fr) { const im = document.createElement('img'); im.src = u; im.alt = ''; im.className = 'pvimg'; fr.replaceWith(im); } }
      return; }
    const r = await post('/api/inbox/open', { id: x.id, n: +b.dataset.n }); toast(r.error || 'Opened on your Mac'); });
  return d;
}
loadInbox();
setInterval(() => document.hidden || loadInbox(true), 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadInbox(true); });

// ---------- drag the sidebar edge to resize; width is remembered ----------
(() => {
  for (const id of ['side', 'pageside']) {
    const el = document.getElementById(id); if (!el) continue;
    const g = document.createElement('div'); g.className = 'sgrip'; g.title = 'Drag to resize. Double-click to reset.'; el.appendChild(g);
    g.onmousedown = e => {
      e.preventDefault(); g.classList.add('on'); const x0 = e.clientX, w0 = el.getBoundingClientRect().width;
      let w = w0;
      const mv = ev => { w = Math.round(Math.max(280, Math.min(780, w0 + ev.clientX - x0))); document.documentElement.style.setProperty('--sidew', w + 'px'); };
      const up = () => { g.classList.remove('on'); removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (w !== w0) saveSet({ sideWidth: w }, true); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    };
    g.ondblclick = () => saveSet({ sideWidth: 470 }, true);
  }
})();

// ---------- Mac: drag the window by the empty part of the top bars ----------
if (typeof native !== 'undefined' && native) document.addEventListener('mousedown', e => {
  if (e.button !== 0 || e.detail > 1) return;
  const bar = e.target.closest('#top, .sidehead, .pvhead, #rail');
  if (!bar || e.target.closest('button, select, input, textarea, a, [contenteditable], .tile, .rb, #title')) return;
  window.webkit.messageHandlers.hq.postMessage({ cmd: 'drag' });
});


// ---------- how the Mac is doing: processor, memory, disk and what is using the most (Settings > Mac) ----------
let LOAD = null, loadT = 0;
function loadHtml(l) {
  if (!l) return '<h4>HOW YOUR MAC IS DOING</h4><p class="sub2">Checking…</p>';
  const bars = [], busy = l.load / l.cores;
  bars.push(['Processor', `${Math.round(busy * 100)}%`, busy / 4, busy >= 4 ? 'bad' : busy >= 1.5 ? 'warn' : 'ok']);
  if (l.mem) bars.push(['Memory', `${l.mem.used} of ${l.mem.total} GB`, l.mem.used / l.mem.total, l.swap >= 20 ? 'bad' : l.swap >= 6 || l.mem.used / l.mem.total >= .9 ? 'warn' : 'ok']);
  if (l.disk) bars.push(['Disk', `${l.disk.free} GB free`, 1 - l.disk.free / l.disk.total, l.disk.free < 20 ? 'bad' : l.disk.free < Math.max(60, l.disk.total * .08) ? 'warn' : 'ok']);
  const worst = bars.some(b => b[3] === 'bad') ? 'bad' : bars.some(b => b[3] === 'warn') ? 'warn' : 'ok';
  return `<h4>HOW YOUR MAC IS DOING <small class="ml-${worst}">${{ ok: 'Fine', warn: 'Busy', bad: 'Struggling' }[worst]}</small></h4>
    <div class="mlbars">${bars.map(([k, v, f, lv]) => `<div><p><b>${k}</b><span>${v}</span></p><i class="ml-${lv}"><u style="width:${Math.round(Math.min(1, Math.max(.03, f)) * 100)}%"></u></i></div>`).join('')}</div>
    ${l.swap >= 6 ? `<p class="sub2">${l.swap} GB of memory spilled onto the disk, which slows things down.</p>` : ''}
    ${l.top.length ? `<div class="mltop"><p class="sub2">Using the most right now</p>${l.top.map(t => `<div><span>${esc(t.name)}</span><em>${[t.cpu >= 20 ? `${(t.cpu / 100).toFixed(1)} cores` : '', t.gb >= .5 ? `${t.gb} GB` : ''].filter(Boolean).join(' · ')}</em></div>`).join('')}</div>` : ''}`;
}
// asks every 5s, only while the card is on screen
async function watchLoad() {
  clearTimeout(loadT);
  const card = document.querySelector('#mcload'); if (!card || !card.offsetParent) return;
  if (!document.hidden) {
    const r = await fetch('/api/load').catch(() => null);
    if (r?.ok) { LOAD = await r.json(); card.hidden = false; card.innerHTML = loadHtml(LOAD); } else if (!LOAD) card.hidden = true;
  }
  clearTimeout(loadT); loadT = setTimeout(watchLoad, 5000);
}
// ---------- battery saver: battery bar, "make it last till" menu, pop-up when the Mac goes on battery ----------
let PWR = null;
const pwTime = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const pwHour = t => { const d = new Date(t); return d.getMinutes() ? pwTime(t) : d.toLocaleTimeString('en-US', { hour: 'numeric' }); };
const PLUG = '<svg class="plug" viewBox="0 0 24 24"><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/></svg>';
function pwLabel(s) { return s.mode === 'plug' ? 'Till I plug in' : s.mode === 'until' ? 'Till ' + pwHour(s.until) : 'Saver off'; }
function renderPower() {
  const b = $('#powerbar'), s = PWR;
  if (!b) return;
  if (!s || !s.has || (!s.onBattery && s.mode === 'off')) { b.hidden = true; return; }
  b.hidden = false;
  b.classList.toggle('low', s.onBattery && s.pct <= 20); b.classList.toggle('chg', !s.onBattery);
  b.querySelector('.pbat i').style.width = `calc(${Math.max(4, Math.min(100, s.pct))}% - 3px)`;
  $('#pwpct').textContent = s.pct + '%';
  $('#pwlast').textContent = (s.onBattery ? (s.lastsTo ? '· lasts to ~' + pwTime(s.lastsTo) : '· on battery') : '· on power') + (s.holding ? ` · ${s.holding} waiting` : '');
  const m = $('#pwmode'); m.textContent = pwLabel(s); m.classList.toggle('on', s.mode !== 'off');
  const q = queued(), qb = $('#pwq'); qb.hidden = !q.length; qb.textContent = `${q.length} in line ›`; $('#pwlast').textContent = $('#pwlast').textContent.replace(/ · \d+ waiting$/, '');
}
// the queue battery saver makes: what waits to work, in order; Go next puts one in front, Start now runs it past the limit (the owner 12-13)
const queued = () => (S.chats || []).filter(c => c.qpos && c.status === 'queued').sort((a, b) => a.qpos - b.qpos);
async function queueDo(id, op) { const r = await post('/api/queue/' + op, { chatId: id }); if (r.ok === false) toast(r.error === 'already working' ? 'Already working' : "Couldn't start it", 2200); else toast(op === 'now' ? 'Starting now' : 'Next in line', 1800); }
function queueSheet() {
  const draw = () => { const q = queued(); if (!q.length) return closeModal();
    c.querySelector('.qlist').innerHTML = q.map((x, i) => `<div class="qrow" data-id="${esc(x.id)}"><b>${i + 1}</b><span>${esc(x.title || 'Chat')}${x.mark === 'urgent' ? ' <em class="qurg">urgent</em>' : ''}${x.power ? ' <small>waits for power</small>' : ''}</span>${i ? '<button class="mbtn" data-op="next">Go next</button>' : ''}<button class="mbtn p" data-op="now">Start now</button></div>`).join(''); };
  const c = modal(`<h3>Waiting to work</h3><p class="sub2">Battery saver lets only a few chats work at once. These go in this order. Chats marked Urgent go first.</p><div class="qlist"></div><div class="mbtns"><button class="mbtn" data-close>Close</button></div>`, 'qsheet');
  draw(); c.querySelector('[data-close]').onclick = closeModal;
  c.onclick = async e => { const b = e.target.closest('[data-op]'); if (b) { b.disabled = true; await queueDo(b.closest('.qrow').dataset.id, b.dataset.op); } const o = e.target.closest('.qrow span'); if (o && !b) { closeModal(); openChat(o.closest('.qrow').dataset.id); } };
  window._qdraw = () => c.isConnected ? draw() : (window._qdraw = null);
}
$('#pwq').onclick = e => { e.stopPropagation(); queueSheet(); };
document.addEventListener('click', e => { const b = e.target.closest('[data-qnow]'); if (b && S.current) { b.disabled = true; queueDo(S.current.id, 'now'); } });
async function loadPower() { try { PWR = await fetch('/api/power').then(r => r.json()); } catch { return; } renderPower(); if (PWR.ask) askPower(); }
async function setPower(mode, until) {
  const r = await post('/api/power', { mode, until });
  if (r.error) return toast(r.error, 2500);
  PWR = r; renderPower();
  toast(mode === 'off' ? 'Battery saver off' : 'Battery saver on: big jobs wait for power', 2200);
}
function powerMenu() {
  closePick(); const s = PWR; if (!s) return;
  const ok = CHECK.replace('<svg', '<svg class="ok"');
  const r = $('#pwmode').getBoundingClientRect(), m = document.createElement('div'); m.id = 'pick';
  m.innerHTML = `<div class="pkh">Make it last till</div>`
    + (s.options || []).map(o => `<button class="pki" data-m="until" data-t="${o.at}"><span>${pwHour(o.at)}</span><small>${o.lands == null ? '' : 'lands ~' + o.lands + '%'}</small>${s.mode === 'until' && Math.abs(s.until - o.at) < 6e4 ? ok : ''}</button>`).join('')
    + ((s.options || []).length ? '<div class="pksep"></div>' : '')
    + `<button class="pki" data-m="plug">${PLUG}<span>Till I plug in</span>${s.mode === 'plug' ? ok : ''}</button>`
    + `<button class="pki" data-m="other"><span>Other time</span>${s.mode === 'until' && !(s.options || []).some(o => Math.abs(s.until - o.at) < 6e4) ? `<small>${pwTime(s.until)}</small>${ok}` : ''}</button>`
    + `<div class="pksep"></div><button class="pki" data-m="off"><span>Turn off</span>${s.mode === 'off' ? ok : ''}</button>`;
  document.body.appendChild(m);
  const w = 270, left = Math.min(Math.max(8, r.right - w), innerWidth - w - 8);
  m.style.left = left + 'px'; m.style.width = w + 'px'; m.style.bottom = (innerHeight - r.top + 8) + 'px';
  requestAnimationFrame(() => m.classList.add('show'));
  m.onclick = e => { const b = e.target.closest('.pki'); if (!b) return; closePick(); const k = b.dataset.m;
    if (k === 'until') setPower('until', +b.dataset.t); else if (k === 'other') otherTime(); else setPower(k); };
  setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { closePick(); document.removeEventListener('mousedown', off); } }), 0);
}
function otherTime() {
  const c = modal(`<h3>Make it last till</h3><p class="sub2">HQ holds back so the battery gets there. Big jobs wait for power.</p><input class="pwtime" type="time" value="${new Date(Date.now() + 3 * 36e5).toTimeString().slice(0, 5)}"><div class="mbtns"><button class="mbtn" data-close>Cancel</button><button class="mbtn p" data-go>Set</button></div>`, 'pwask');
  c.querySelector('[data-close]').onclick = closeModal;
  c.querySelector('[data-go]').onclick = () => { const [h, mi] = c.querySelector('input').value.split(':').map(Number); if (isNaN(h)) return;
    const d = new Date(); d.setHours(h, mi || 0, 0, 0); if (d < Date.now()) d.setDate(d.getDate() + 1); closeModal(); setPower('until', d.getTime()); };
}
let pwAsked = false;
function askPower() {
  if (pwAsked || $('#modal')) return; pwAsked = true;
  post('/api/power', { op: 'asked' });
  const s = PWR;
  const c = modal(`<h3>You're on battery</h3><div class="pwbig"><span class="pbat"><i style="width:calc(${Math.max(4, s.pct)}% - 3px)"></i></span><b>${s.pct}%</b><span class="sub2">${s.lastsTo ? 'lasts to ~' + pwTime(s.lastsTo) : ''}</span></div><p class="sub2">Turn on battery saver? Your team keeps working. Big jobs (renders, builds, background runs) wait till you're on power, and fewer chats run at once.</p><div class="mbtns"><button class="mbtn" data-close>Not now</button><button class="mbtn p" data-go>Turn on</button></div>`, 'pwask');
  c.querySelector('[data-close]').onclick = closeModal;
  c.querySelector('[data-go]').onclick = () => { closeModal(); setPower('plug'); };
}
$('#pwmode').onclick = e => { e.stopPropagation(); if ($('#pick')) return closePick(); powerMenu(); };
loadPower(); setInterval(loadPower, 5 * 6e4);

// ---------- your asks: what you asked, still going / waiting on you / done ----------
S.asks = [];
async function loadAsks() { const got = await fetch('/api/asks', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null); if (Array.isArray(got)) S.asks = got; renderAsks(); loadNeeds(); }
// the chats that need an answer, best first: this is what "needs you" jumps to
const needJump = () => { const R = needRows(), seen = new Set(), out = []; for (const x of [...R.asks, ...R.todo]) { const k = x.chatId || x.id; if (!seen.has(k)) { seen.add(k); out.push(x); } } return out; };
function renderAsks() {
  const list = S.asks || [], going = list.filter(a => a.state !== 'done').length, need = needJump().length;
  const bar = $('#asksbar'), box = $('#asks'), extra = needJump().filter(n => !list.some(a => a.id === n.id || (n.chatId && a.chatId === n.chatId)));
  bar.hidden = !list.length && !need;
  if (!list.length && !need) box.hidden = true;
  $('#askgo').innerHTML = going ? `<b>${going}</b> of your asks still going` : list.length ? 'Your asks are done' : 'No asks going';
  $('#askneed').hidden = !need; $('#askneed').innerHTML = `<i></i><b>${need}</b> need${need === 1 ? 's' : ''} you`;
  bar.classList.toggle('open', !box.hidden); bar.classList.toggle('quiet', !going);
  if (box.hidden) return;
  const LBL = { going: 'Still going', waiting: 'Waiting on you', done: 'Done' };
  const rowOf = a => { const chat = S.chats.find(c => c.id === a.chatId), s = chat && S.sections.find(x => secProjects(x).includes(chat.project));
    return `<div class="ak ${a.state}" data-id="${esc(a.id)}" data-chat="${esc(a.chatId || '')}"><button class="ax" data-tip="Hide from this list">×</button>
      <div class="aq">${esc(short(a.text, 90))}</div>
      <div class="ac"><i style="--k:${s ? secColor(s) : 'var(--blue)'}"></i>${esc(short(clean(a.chat || ''), 60))}</div>
      <div class="as"><b>${LBL[a.state]}${a.state === 'done' ? ' ✓' : ''}</b>${a.note ? ' · ' + esc(short(a.note, 90)) : ''} · ${ago(a.doneAt || a.at)}</div></div>`; };
  const need2 = extra.map(n => ({ id: n.id || n.chatId, chatId: n.chatId, state: 'waiting', at: n.at, chat: n.chat, text: n.kind === 'permission' ? plainAsk(n).q : n.kind === 'question' && !n.loya ? n.input?.questions?.[0]?.question || 'A question for you' : n.text || 'Waiting on you', note: '' }));
  const part = (t, l) => l.length ? `<div class="ah">${t} <b>${l.length}</b></div>${l.map(rowOf).join('')}` : '';
  box.innerHTML = part('NEEDS YOU', [...list.filter(a => a.state === 'waiting'), ...need2]) + part('STILL GOING', list.filter(a => a.state === 'going')) + part('DONE', list.filter(a => a.state === 'done'));
  box.style.top = bar.offsetTop + bar.offsetHeight + 6 + 'px';
  box.querySelectorAll('.ak').forEach(d => {
    d.onclick = () => { box.hidden = true; renderAsks(); const a = S.asks.find(x => x.id === d.dataset.id) || needJump().find(x => (x.id || x.chatId) === d.dataset.id); goTo(a || { chatId: d.dataset.chat }); };
    d.querySelector('.ax').onclick = async e => { e.stopPropagation(); d.classList.add('gone'); const nx = !S.asks.some(a => a.id === d.dataset.id) && needJump().find(x => (x.id || x.chatId) === d.dataset.id); if (nx) { if (!nx.loya && nx.kind !== 'todo') { tuckRow(nx); loadNeeds(); return; } saveGot('t:' + nx.id); } S.asks = S.asks.filter(a => a.id !== d.dataset.id); await post('/api/asks/hide', { id: d.dataset.id }); renderAsks(); };
  });
}
// open the chat a row is about; a LOYA chat HQ has no copy of opens its link instead
function goTo(x) { if (x.chatId) return openChat(x.chatId); if (x.link) return openLink(x.link); toast("That chat isn't in HQ yet. It's in LOYA: " + (splitE(x.chat || '')[1] || 'Chat'), 3200); }
$('#asksbar').onclick = () => { $('#asks').hidden = !$('#asks').hidden; renderAsks(); };
document.addEventListener('click', e => { if (!$('#asks').hidden && e.target.isConnected && !e.target.closest('#asks') && !e.target.closest('#asksbar')) { $('#asks').hidden = true; renderAsks(); } });

// ---------- liquid glass: a bubble that glides over the rail icons and magnifies what is under it, then goes home ----------
// the glass holds an enlarged copy of the rail, lined up with the real one, so icons really swell and bend as it passes
const lens = document.createElement('div'); lens.id = 'lens'; lens.setAttribute('aria-hidden', 'true');
lens.innerHTML = '<div class="lin"></div><i class="rim"></i><i class="shine"></i>'; $('#rail').append(lens);
const L = { t: 0, b: 0, vt: 0, vb: 0, to: null, raf: 0, last: 0, shown: false, el: null };
const railItems = () => [...$('#rail').querySelectorAll('.rb')].filter(e => !lens.contains(e) && e.offsetHeight);
function lensCopy() {
  const rail = $('#rail'), r = rail.getBoundingClientRect(), st = rail.scrollTop, lin = lens.querySelector('.lin');
  lin.style.width = r.width + 'px'; lin.style.height = Math.max(r.height, rail.scrollHeight) + 'px';
  lin.replaceChildren(...railItems().map(e => {
    const b = e.getBoundingClientRect(), c = e.cloneNode(true); c.removeAttribute('id'); c.removeAttribute('title'); c.tabIndex = -1; c.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'));
    Object.assign(c.style, { position: 'absolute', margin: 0, left: (b.left - r.left) + 'px', top: (b.top - r.top + st) + 'px', width: b.width + 'px', height: b.height + 'px' }); return c;
  }));
}
function lensDraw() {
  const rw = $('#rail').clientWidth, h = Math.max(20, L.b - L.t), speed = Math.min(1, Math.abs(L.vt + L.vb) / 2600);
  const w = Math.min(rw - 6, 58) * (1 - speed * .14), x = (rw - w) / 2, z = 1.1, cy = L.t + h / 2, cx = rw / 2;
  lens.style.transform = `translate(${x}px,${L.t}px)`; lens.style.width = w + 'px'; lens.style.height = h + 'px';
  lens.querySelector('.lin').style.transform = `translate(${-x - cx * (z - 1)}px,${-L.t - cy * (z - 1)}px) scale(${z})`;
}
function lensStep(now) {
  let dt = Math.min(.032, (now - L.last) / 1000 || .016); L.last = now;
  const down = (L.to.t + L.to.b) > (L.t + L.b), soft = 210, hard = 430;
  for (let n = 0; n < 2; n++) { // the leading edge pulls harder than the trailing one, so the glass stretches
    const d = dt / 2;
    L.vt += ((L.to.t - L.t) * (down ? soft : hard) - L.vt * 23) * d; L.vb += ((L.to.b - L.b) * (down ? hard : soft) - L.vb * 23) * d;
    L.t += L.vt * d; L.b += L.vb * d;
  }
  const still = Math.abs(L.to.t - L.t) + Math.abs(L.to.b - L.b) < .4 && Math.abs(L.vt) + Math.abs(L.vb) < 6;
  if (still) { L.t = L.to.t; L.b = L.to.b; L.vt = L.vb = 0; L.raf = 0; } else L.raf = requestAnimationFrame(lensStep);
  lensDraw();
}
function lensTo(el, home, y) {
  if (!el || isPhone() || !el.offsetHeight) { lens.classList.remove('in'); L.shown = false; return; }
  const rail = $('#rail'), r = rail.getBoundingClientRect(), st = rail.scrollTop, b = el.getBoundingClientRect(), pull = y == null ? 0 : (y - (b.top + b.height / 2)) * .3, pad = home ? 2 : 5;
  L.to = { t: b.top - r.top + st - pad + pull, b: b.bottom - r.top + st + pad + pull }; L.el = el; // the rail scrolls in a short window: place the glass in its scrolled space
  if (!L.raf) lensCopy();
  lens.classList.toggle('home', !!home); lens.classList.add('in');
  if (!L.shown || document.documentElement.dataset.anim === 'off') { L.t = L.to.t; L.b = L.to.b; L.vt = L.vb = 0; L.shown = true; return lensDraw(); }
  if (!L.raf) { L.last = performance.now(); L.raf = requestAnimationFrame(lensStep); }
}
const railHome = () => lensTo(railItems().find(e => e.matches('.rb.on')), true);
const lensHome = () => { if (!$('#rail').matches(':hover')) railHome(); };
$('#rail').addEventListener('mousemove', e => {
  const all = railItems(); if (!all.length || e.clientY < all[0].getBoundingClientRect().top - 4) return railHome(); // the section buttons up top stay plain
  let best = null, far = 1e9; // glide between icons too: follow whichever one is closest to the pointer
  for (const i of all) { const b = i.getBoundingClientRect(), d = Math.abs(e.clientY - (b.top + b.height / 2)); if (d < far) { far = d; best = i; } }
  if (best && far < 60) lensTo(best, false, e.clientY);
});
$('#rail').addEventListener('mouseleave', railHome);
// buttons or counts changed under the glass: copy them again, so the picked one never goes blank
let lensT = 0; const lensFresh = () => { clearTimeout(lensT); lensT = setTimeout(() => { if (isPhone()) return; lensCopy(); lensHome(); }, 60); };
new MutationObserver(l => { if (l.some(m => !lens.contains(m.target) && m.target !== lens)) lensFresh(); }).observe($('#rail'), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden'] });
new ResizeObserver(lensFresh).observe($('#rail')); document.fonts?.ready.then(lensFresh);
addEventListener('resize', lensHome);

// ---------- the three dots: new chat, new group ----------
$('#sidemore').onclick = e => {
  e.stopPropagation(); if ($('#pick')) return closePick();
  const r = e.currentTarget.getBoundingClientRect(), m = document.createElement('div'); m.id = 'pick'; m.className = 'down';
  m.innerHTML = `<button class="pki" data-k="chat"><span>New chat</span></button><button class="pki" data-k="group"><span>New group</span></button>${(PR.railHidden || []).includes('apps') ? '<button class="pki" data-k="apps"><span>Apps</span></button>' : ''}${productPage() && (PR.railHidden || []).includes('client') ? '<button class="pki" data-k="client"><span>Client view</span></button>' : ''}`;
  document.body.appendChild(m); m.style.left = Math.min(r.left, innerWidth - 230) + 'px'; m.style.top = (r.bottom + 6) + 'px'; m.style.width = '210px';
  requestAnimationFrame(() => m.classList.add('show'));
  m.onclick = ev => { const k = ev.target.closest('.pki')?.dataset.k; if (!k) return; closePick(); k === 'apps' ? go('#/apps') : k === 'client' ? openProduct() : k === 'chat' ? (phoneNew = true, go('')) : newGroup(); };
};
function newGroup() {
  const s = secOf(sec), card = modal(`<h3>New group in ${esc(s.name)}</h3><p class="sub2">It gets its own folder and its own manager. Leave the job empty and the manager asks you.</p><input class="sinput" maxlength="28" placeholder="Group name"><input class="sinput ngjob" maxlength="240" placeholder="Its main job or goal (optional)" style="margin-top:8px"><div class="mbtns"><button class="mbtn" data-close>Cancel</button><button class="mbtn p">Make it</button></div>`);
  const i = card.querySelector('input'), j = card.querySelector('.ngjob'), b = card.querySelector('.p'); i.focus(); card.querySelector('[data-close]').onclick = closeModal;
  const ok = async () => {
    if (!i.value.trim() || b.disabled) return; b.disabled = true;  // a second Enter must not make it twice
    const r = await post('/api/group/add', { section: s.id, name: i.value.trim(), job: j.value.trim() }).catch(() => ({ error: "Can't reach your Mac. Try again in a moment." }));
    if (r.error) { b.disabled = false; return toast(r.error); }
    S.sections = r.sections; S.projects = r.projects; closeModal(); renderSide(); toast(j.value.trim() ? 'Group made, with its manager' : 'Group made. Its manager asks you what it is for.', 3200);
    if (r.managerId) go('#/c/' + r.managerId);
  };
  b.onclick = ok; i.onkeydown = j.onkeydown = e => { if (e.key === 'Enter') ok(); };
}

// ---------- header: skills this chat used, and what it made ----------
const usedSkills = () => S.items.filter(i => i.kind === 'tool' && i.name === 'Skill');
// a chat's ••• sheet: pages it made, then its folder's pages and apps (sites like Golf HQ), newest first, each link once
function sheetPages(c) {
  const proj = c.project && c.project !== 'ceo' ? c.project : '', own = p => p.chatId === c.id || p.fromId === c.id;
  const pg = (S.pages || []).filter(p => !p.hidden && !p.id.startsWith('week:') && (own(p) || (proj && p.project === proj)))
    .map(p => ({ page: p, title: p.title || 'Page', sub: p.link ? 'link' : 'page', url: p.url, at: p.at || 0, k: own(p) ? 1 : 0 }));
  const me = String(splitE(c.title)[1] || c.title || '').trim().toLowerCase();
  const ap = (AP?.apps || []).filter(a => !a.hidden && ((proj && a.area === proj) || (a.from && String(a.from).trim().toLowerCase() === me)))
    .map(a => ({ app: a, title: a.name || 'App', sub: a.kind === 'local' ? 'on the Mac' : 'site', url: a.url, at: a.at || 0, k: 0 }));
  const seen = new Set();
  return pg.concat(ap).sort((x, y) => y.k - x.k || y.at - x.at).filter(x => !x.url || (!seen.has(x.url) && seen.add(x.url))).slice(0, 8);
}
// a chat's pages: ones it made (by id, or by its name without the emoji) and the one pinned to it with hq chat page, pinned first.
const bareT = t => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '').trim().toLowerCase();
const pageChat = p => p.chatId || p.fromId || (p.from && S.chats.find(c => !c.archived && bareT(c.title) === bareT(p.from))?.id) || null;
const chatPages = () => {
  const c = S.current; if (!c) return [];
  const ok = (S.pages || []).filter(p => !p.hidden && !p.id.startsWith('week:') && !p.id.startsWith('tab:'));
  const by = (a, b) => (b.id === c.pagePin) - (a.id === c.pagePin) || b.at - a.at;
  const [team, projs] = teamOf(c), own = ok.filter(p => p.id === c.pagePin || team.has(pageChat(p)) || (p.project && projs.has(p.project)));
  return own.sort(by); // only pages made for this chat, never its group's (the owner 12-22: Bizapp and mixes showed in a Golf chat)
};
// a manager also gets every page made in its part of the sidebar (the owner 12-23, DAYJOB): its reports all the way down and its folder's chats;
// the section's lead (DAYJOB in Dayjob, HANDOFF in Bizapp) gets every folder in that section. Life has no lead, so MONEY keeps to its own folder.
const isMgrChat = c => !!c && c.kind === 'ceo' && c.id !== ceoChat()?.id;
function teamOf(c) {
  const ids = new Set([c.id]), projs = new Set(); if (!isMgrChat(c)) return [ids, projs];
  const todo = [c]; while (todo.length) for (const k of kidsOf(todo.pop())) if (!ids.has(k.id)) { ids.add(k.id); todo.push(k); }
  if (c.project && c.project !== 'ceo') {
    projs.add(c.project);
    const sec = secOfProject(c.project), me = bareT(c.name || c.title), sn = bareT(sec?.name);
    if (sec && sn && secProjects(sec)[0] === c.project && (me.includes(sn) || sn.includes(me))) secProjects(sec).forEach(x => projs.add(x));
    S.chats.forEach(x => { if (projs.has(x.project)) ids.add(x.id); });
  }
  return [ids, projs];
}
function renderTopBits() {
  renderNavBack(); renderPgBack();
  const on = view === 'chats' && !!S.current, sk = on ? usedSkills() : [], pg = on ? chatPages() : [];
  $('#tskill').hidden = !sk.length; $('#tskill').innerHTML = `<i></i><b>${sk.length}</b> skill${sk.length === 1 ? '' : 's'}`;
  $('#tpage').hidden = !pg.length; $('#tpage').classList.toggle('on', !!pageOpen && view === 'chats');
  let pc = $('#tpage .pgn'); if (!pc) { pc = document.createElement('b'); pc.className = 'pgn'; $('#tpage').append(pc); } pc.textContent = pg.length > 1 ? pg.length : '';
}
$('#tskill').onclick = e => {
  e.stopPropagation(); if ($('#pick')) return closePick();
  const sk = usedSkills(), r = e.currentTarget.getBoundingClientRect(), m = document.createElement('div'); m.id = 'pick'; m.className = 'down skl';
  m.innerHTML = `<div class="pkh">SKILLS THIS CHAT USED</div>` + sk.map((x, i) => `<button class="pki" data-k="${esc(x.key)}"><b>${i + 1}</b><em>${x.at ? new Date(x.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</em><span>${esc(String(x.input?.skill || 'Skill').split(':').pop().replace(/-/g, ' '))}</span><u>Jump</u></button>`).join('');
  document.body.appendChild(m); m.style.width = '360px'; m.style.left = Math.max(8, Math.min(r.right - 360, innerWidth - 368)) + 'px'; m.style.top = (r.bottom + 8) + 'px';
  requestAnimationFrame(() => m.classList.add('show'));
  m.onclick = ev => { const k = ev.target.closest('.pki')?.dataset.k; if (!k) return; closePick(); const el = document.querySelector(`#log [data-key="${CSS.escape(k)}"]`); for (let p = el; p; p = p.parentElement?.closest('details')) p.open = true; stick = false; pinUntil = 0; el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
};
$('#tpage').onclick = () => { if (pageOpen) return closePage(); const p = chatPages()[0]; if (p) { openPage(p); renderTopBits(); } };

// ---------- search: chats, pages and tools in one pop-up ----------
function openSearch() {
  if ($('#srch')) return closeSearch();
  const w = document.createElement('div'); w.id = 'srch';
  w.innerHTML = `<div class="sbox"><div class="sin"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg><input placeholder="Search chats, pages, tools" spellcheck="false"><kbd>esc</kbd></div><div class="sres"></div></div>`;
  document.body.appendChild(w); requestAnimationFrame(() => w.classList.add('in'));
  if (!TO) fetch('/api/tools').then(r => r.json()).then(d => { TO = d; draw(); }).catch(() => {});
  const inp = w.querySelector('input'), res = w.querySelector('.sres'); let sel = 0, rows = [], deep = { q: '', hits: [] };
  const BUB = '<svg viewBox="0 0 24 24"><path d="M4 5h16v10H9l-5 4z"/></svg>', TOOL = '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 12.5h18"/></svg>';
  const hit = (t, q) => { const i = t.toLowerCase().indexOf(q); return q && i >= 0 ? esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length)) : esc(t); };
  const draw = () => {
    const q = inp.value.trim().toLowerCase(), m = t => !q || String(t || '').toLowerCase().includes(q);
    rows = [
      ...[...S.chats].sort((a, b) => b.updatedAt - a.updatedAt).filter(c => m(c.title)).slice(0, q ? 14 : 8).map(c => ({ icon: BUB, em: splitE(c.title)[0], t: splitE(c.title)[1], at: ago(c.updatedAt), go: () => openChat(c.id) })),
      ...(q ? (S.pages || []).concat(S.vids || []).filter(p => !p.hidden && m(p.title)).slice(0, 10).map(p => ({ icon: ICONS.doc, t: p.title, at: ago(p.at), go: () => { go('#/pages'); setTimeout(() => openPage(p), 60); } })) : []),
      ...(q ? (TO?.tools || []).filter(t => m(t.name)).slice(0, 6).map(t => ({ icon: TOOL, t: t.name, at: 'Tool', go: () => go('#/tools') })) : []),
    ];
    // inside messages, archived chats too (the server reads them)
    if (q && deep.q === q) rows.push(...deep.hits.filter(h => h.snippet || h.archived).map(h => ({ icon: BUB, em: splitE(h.title)[0], t: splitE(h.title)[1], sn: (h.mine ? 'You: ' : '') + h.snippet, at: (h.archived ? 'Archived · ' : '') + ago(h.at), go: () => openChat(h.id) })));
    sel = Math.min(sel, Math.max(0, rows.length - 1));
    res.innerHTML = rows.map((r, i) => `<button class="${i === sel ? 'on' : ''}${r.sn ? ' deep' : ''}" data-i="${i}">${r.icon}${r.em ? emoEl(r.em) : ''}<span>${hit(r.t, q)}${r.sn ? `<small>${hit(r.sn, q)}</small>` : ''}</span><em>${esc(r.at)}</em></button>`).join('') || (q.length >= 3 && deep.q !== q ? '<p>Looking inside messages…</p>' : '<p>Nothing matches.</p>');
    res.querySelectorAll('button').forEach(b => { b.onclick = () => pick(+b.dataset.i); b.onmousemove = () => { if (sel !== +b.dataset.i) { sel = +b.dataset.i; mark(); } }; });
  };
  const mark = () => { res.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === sel)); res.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); };
  const pick = i => { const r = rows[i]; closeSearch(); r?.go(); };
  let deepT = 0;
  inp.oninput = () => {
    sel = 0; draw(); clearTimeout(deepT); const q = inp.value.trim().toLowerCase(); if (q.length < 3) return;
    deepT = setTimeout(async () => { const r = await fetch('/api/search?q=' + encodeURIComponent(q)).then(x => x.json()).catch(() => null); if (inp.isConnected && inp.value.trim().toLowerCase() === q) { deep = { q, hits: r?.hits || [] }; draw(); } }, 220);
  };
  inp.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % (rows.length || 1); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
  };
  w.onmousedown = e => { if (e.target === w) closeSearch(); };
  draw(); inp.focus();
}
function closeSearch() { $('#srch')?.remove(); }

// a claude.ai page is a real window over the app, so tuck it away while a pop-up is open on top of it
if (native) { const mo = new MutationObserver(() => { if (pageOpen) placeNative(); }); mo.observe(document.body, { childList: true }); mo.observe($('#needs'), { attributes: true, attributeFilter: ['hidden'] }); }

// ---------- phone notifications (the owner 12-15): start with a lot, then he teaches HQ with two buttons ----------
async function fillPhoneNotes() {
  const box = $('#pnote'); if (!box) return;
  let st; try { st = await (await fetch('/api/notify/state')).json(); } catch { return; }
  const stat = !st.key ? 'Needs your Apple key' : !st.devices.length ? 'Open HQ on your iPhone' : 'On';
  if ($('#pnstat')) $('#pnstat').textContent = stat.toUpperCase();
  box.innerHTML = `<div class="ish"><h4>ON YOUR PHONE</h4><span>${esc(stat)}${st.devices.length ? ` · ${st.devices.map(d => esc(d.name)).join(', ')}` : ''}</span></div>
    <p class="nsub">HQ starts by notifying you about a lot. Each notification opens HQ with <b>I needed this</b> and <b>Don't notify me for these</b>, so it learns what you want. You can also tell it how one should have looked, and it writes the next ones that way. Turn any kind back on here.</p>
    <div class="pnk">${st.kinds.filter(k => k.k !== 'test').map(k => `<label class="pnrow${k.muted ? ' off' : ''}"><span><b>${esc(k.label)}</b><small>${k.sent ? `${k.sent} sent` : 'none yet'}${k.yes ? ` · 👍 ${k.yes}` : ''}${k.no ? ` · 👎 ${k.no}` : ''}</small></span><input type="checkbox" data-pnk="${esc(k.k)}"${k.muted ? '' : ' checked'}></label>`).join('')}</div>
    <div class="ntry"><button class="sbtn p" id="pntest">📱 Send a test to my phone</button><span>${st.ready ? 'Arrives in a few seconds.' : 'Logged only until the key and phone are set up.'}</span></div>`;
  box.querySelectorAll('[data-pnk]').forEach(i => i.onchange = async () => { await post('/api/notify/mute', { cat: i.dataset.pnk, on: !i.checked }); fillPhoneNotes(); });
  $('#pntest').onclick = async () => { const r = await post('/api/notify/test', {}); toast((r.sent || []).includes('ok') ? 'Sent to your phone' : 'Not sent: ' + (r.sent || []).join(', '), 3000); fillPhoneNotes(); };
}
// your taps and notes on notifications: they count the moment you tap, and are sent again until the Mac has them (the owner 12-16: the first tap did nothing while the phone was still reconnecting)
let NVOTES = jget('hq.nvotes', []), nvBusy = false; if (!Array.isArray(NVOTES)) NVOTES = [];
const saveNv = () => store.set('hq.nvotes', JSON.stringify(NVOTES.slice(-40)));
async function flushNv() {
  if (nvBusy) return; nvBusy = true;
  try { while (NVOTES.length) { const q = NVOTES[0], r = await fetch(q.note ? '/api/notify/note' : '/api/notify/vote', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(q), signal: AbortSignal.timeout(6000) }); if (!r.ok && (q.note || r.status >= 500)) break; NVOTES = NVOTES.filter(x => x !== q); saveNv(); } } catch {} nvBusy = false;
}
const sendNv = q => { NVOTES.push(q); saveNv(); flushNv(); };
setInterval(() => { if (NVOTES.length) flushNv(); }, 3000);
// the phone app calls this when you tap a notification (it also opens #/c/<chat> or #/decisions first)
window.hqFromNotif = async id => {
  id = String(id || '').replace(/[^\w]/g, ''); if (!id) return;
  let r = null; for (let i = 0; i < 8 && !r; i++) { try { r = await (await fetch('/api/notify/item?id=' + id, { signal: AbortSignal.timeout(5000) })).json(); } catch { await sleep(700); } } // the phone's link to the Mac can take a few seconds to wake
  const x = r?.item; if (!x) return;
  $('#nstrip')?.remove();
  const el = document.createElement('div'); el.id = 'nstrip';
  const full = x.full || x.body || '', st = x.state || {};
  el.innerHTML = `<div class="nsw"><small>From a notification</small><b></b><p class="nsfull"></p>${st.done ? `<p class="nsans"></p>` : ''}</div>${st.open ? '<button class="nsgo">Show me the question</button>' : ''}
    <div class="nsb"><button class="nsy">I needed this</button><button class="nsn">Don't notify me for these</button></div>
    <div class="nsnote"><textarea rows="1" placeholder="How should this one have looked?" aria-label="How should this notification have looked?"></textarea><button class="nssave" disabled>Save</button></div><button class="nsx" aria-label="Close">×</button>`;
  el.querySelector('b').textContent = x.title; el.querySelector('.nsfull').textContent = full; if (st.done) el.querySelector('.nsans').textContent = st.done;
  document.body.appendChild(el); requestAnimationFrame(() => el.classList.add('show'));
  try { sessionStorage.setItem('hq.nstrip', JSON.stringify({ id, at: Date.now() })); } catch {} // a reload brings the card back until you answer or close it
  let t = 0; const ta = el.querySelector('textarea'), save = el.querySelector('.nssave');
  const close = () => { clearTimeout(t); try { sessionStorage.removeItem('hq.nstrip'); } catch {} el.classList.remove('show'); setTimeout(() => el.remove(), 250); };
  const later = ms => { clearTimeout(t); t = setTimeout(() => { if (document.activeElement === ta || ta.value.trim()) return later(4000); close(); }, ms); };
  el.querySelector('.nsx').onclick = close;
  const vote = keep => { sendNv({ id, keep }); try { sessionStorage.removeItem('hq.nstrip'); } catch {} el.querySelector('.nsb').innerHTML = `<span class="nsdone">${keep ? "👍 Got it. You'll keep getting these." : `🔕 Muted: ${esc(x.label || 'these')}. Turn it back on in Settings › Notifications.`}</span>`; later(9000); };
  el.querySelector('.nsy').onclick = () => vote(true); el.querySelector('.nsn').onclick = () => vote(false);
  ta.oninput = () => { save.disabled = !ta.value.trim(); ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight) + 'px'; };
  save.onclick = () => { const note = ta.value.trim(); if (!note) return; sendNv({ id, note }); ta.value = ''; el.querySelector('.nsnote').innerHTML = '<span class="nsdone">Saved. HQ follows it when it writes the next ones.</span>'; later(4000); };
  // bring the thing it is about onto the screen
  const find = () => x.ref?.card ? document.querySelector(`#decisions [data-id="${CSS.escape(x.ref.card)}"]`) : x.ref?.key && S.current?.id === x.ref.chatId ? document.querySelector(`#log [data-ask="${CSS.escape(x.ref.key)}"]`) : null;
  const show = async () => {
    if (x.ref?.card) { const c = IB.find(y => y.id === x.ref.card), want = c && c.status !== 'open' ? 'done' : x.ref.tab; if (want && TABS.some(y => y[0] === want)) { dTab = want; if (want === 'done') dWhen = 'today'; } dArea = 'all'; if (location.hash !== '#/decisions') go('#/decisions'); await loadInbox(); if (view === 'decisions') renderDecisions(); }
    else if (x.ref?.chatId && S.current?.id !== x.ref.chatId) go('#/c/' + x.ref.chatId);
    for (let i = 0; i < 20; i++) { const it = find(); if (it) { stick = false; const sc = $('#scroll'), top = it.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop, under = el.isConnected ? el.getBoundingClientRect().bottom : 0; sc.scrollTop = Math.max(0, top - under - 14); it.classList.add('nhit'); setTimeout(() => it.classList.remove('nhit'), 2600); return true; } await sleep(200); }
    return false;
  };
  if (st.open) show();
  const gb = el.querySelector('.nsgo'); if (gb) gb.onclick = async () => { close(); await sleep(260); show(); };
};
{ let n = new URLSearchParams(location.search).get('n'); if (n) { const u = new URL(location.href); u.searchParams.delete('n'); history.replaceState(history.state, '', u); } else try { const k = JSON.parse(sessionStorage.getItem('hq.nstrip') || 'null'); if (k?.id && Date.now() - k.at < 15 * 6e4) n = k.id; } catch {}
  if (n) setTimeout(() => window.hqFromNotif(n), 800); }

// ---------- goal sessions: one section, one goal, a set time; the section's manager leads it (the owner 12-22) ----------
// other sections fade and tuck back but nothing is locked: opening one asks once, softly, if you want back in
var GS = { st: null, looked: new Set(), endSeen: store.get('hq.gsend') || '', pick: null };
const gsMins = m => m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${m} min`;
const gsLeft = a => Math.max(0, a.endsAt - Date.now());
const gsClock = ms => { const s = Math.ceil(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const gsRing = (a, big) => { const pct = Math.min(100, 100 - gsLeft(a) / (a.mins * 6e4) * 100); return `<div class="gsring${big ? ' big' : ''}" style="--p:${100 - pct}%"><span>${gsClock(gsLeft(a))}</span></div>`; };
async function gsLoad() { try { GS.st = await fetch('/api/session').then(r => r.json()); } catch { return; } gsPaint(); }
function gsIn(st) {
  const was = GS.st?.active; GS.st = st; if (!st.active) GS.looked.clear();
  // the session just ended: show the end screen once, on whichever screen is open
  if (was && !st.active && st.last?.id === was.id && GS.endSeen !== st.last.id) gsOpen('end');
  else if ($('#modal .gs:not(.gsnudge)') && GS.view !== 'start') gsOpen(GS.view);
  gsPaint();
}
function gsPaint() {
  const a = GS.st?.active, bar = $('#gsbar'); if (!bar) return;
  $('#gsbtn').hidden = !!a; bar.hidden = !a; document.body.classList.toggle('gson', !!a);
  $$('#secs .tile').forEach(b => b.classList.toggle('gsdim', !!a && b.dataset.s !== a.sec));
  $$('[data-sec]').forEach(b => b.classList.toggle('gsdim', !!a && b.dataset.sec !== a.sec));
  if (!a) return;
  const done = a.steps.filter(s => s.done).length;
  bar.innerHTML = `${gsRing(a)}<span class="gst"><b>${esc(a.goal)}</b><i>${esc(a.secName)} session · ${Math.ceil(gsLeft(a) / 6e4)} min left${a.steps.length ? ` · ${done} of ${a.steps.length} steps` : ''}</i></span>`;
}
setInterval(() => { if (!GS.st?.active) return; const r = $('#gsbar .gsring'); if (r) gsPaint(); const m = $('#modal .gs .gsring'); if (m) m.outerHTML = gsRing(GS.st.active, true); }, 1000);
$('#gsbar').onclick = () => gsOpen('run');
$('#gsbtn').onclick = () => gsOpen('start');

// a tap on another section while a session runs: a soft nudge, once per section
function gsGuard(id, then) {
  const a = GS?.st?.active; if (!a || id === a.sec || GS.looked.has(id)) return then();
  const to = S.sections.find(x => x.id === id)?.name || 'that section';
  const card = modal(`<div class="gs gsnudge"><p>You tapped ${esc(to)}. Quick look, or back to the ${esc(a.secName)} goal?</p><div class="gsrow"><button class="gsghost" data-a="look">Quick look</button><button class="gsgo" data-a="back">Back to ${esc(a.secName)}</button></div></div>`, 'gscard');
  card.querySelector('[data-a=look]').onclick = () => { GS.looked.add(id); closeModal(); then(); };
  card.querySelector('[data-a=back]').onclick = () => { closeModal(); if (sec !== a.sec) pickSec(a.sec); };
}

function gsOpen(view, pastId) {
  const st = GS.st || {}, a = st.active; GS.view = view = a ? (view === 'start' ? 'run' : view) : view === 'run' ? 'start' : view;
  const shown = view === 'end' && pastId ? (st.recent || []).find(x => x.id === pastId) || st.last : st.last;
  const html = view === 'run' ? gsRun(a) : view === 'end' ? gsEnd(shown, shown !== st.last) : gsStart(st);
  const card = $('#modal .gs') ? $('#modal .mcard') : modal('', 'gscard'); card.innerHTML = html;
  if (view === 'start') gsWireStart(card);
  if (view === 'run') {
    card.querySelector('[data-a=early]').onclick = async () => { const r = await post('/api/session', { op: 'end', how: 'early' }); if (r.error) toast(r.error, 2500); };
    card.querySelectorAll('.gsside[data-s]').forEach(b => b.onclick = () => { closeModal(); pickSec(b.dataset.s); });
    card.querySelector('[data-a=hit]').onclick = async () => { const r = await post('/api/session', { op: 'end', how: 'hit' }); if (r.error) toast(r.error, 2500); };
  }
  card.querySelectorAll('[data-past]').forEach(b => b.onclick = () => gsOpen('end', b.dataset.past));
  card.querySelector('[data-a=back]')?.addEventListener('click', () => gsOpen('start'));
  if (view === 'end') {
    const l = st.last; GS.endSeen = l?.id || ''; store.set('hq.gsend', GS.endSeen);
    const nx = l?.recap?.next;
    card.querySelector('[data-a=now]')?.addEventListener('click', async () => { const r = await post('/api/session', { op: 'start', sec: l.sec, goal: nx.goal, mins: nx.mins }); if (r.error) return toast(r.error, 2500); GS.st = { ...GS.st, active: r.active }; if (sec !== l.sec) pickSec(l.sec); gsOpen('run'); });
    card.querySelector('[data-a=change]')?.addEventListener('click', () => { GS.pick = { sec: l.sec, goal: nx.goal, mins: nx.mins }; gsOpen('start'); });
    card.querySelector('[data-a=later]')?.addEventListener('click', () => { closeModal(); toast('Saved. It waits on the start screen.', 2200); });
  }
  card.querySelector('[data-a=close]')?.addEventListener('click', closeModal);
}

function gsStart(st) {
  const p = GS.pick ||= { sec: S.sections.some(x => x.id === sec) ? sec : S.sections[0]?.id, goal: '', mins: 90 };
  const saved = st.saved?.[p.sec], big = st.goals?.[p.sec]?.text, s = S.sections.find(x => x.id === p.sec);
  if (!p.goal && saved && !p.typed) { p.goal = saved.goal; p.mins = saved.mins || p.mins; }
  const times = [30, 60, 90, 120], tl = m => m === 90 ? '90 min' : gsMins(m), custom = !times.includes(+p.mins);
  return `<div class="gs"><div class="gshead"><h3>Start a goal session</h3><button class="gsx" data-a="close" title="Close">✕</button></div>
    <p class="gsmut">Pick one section and say how far you want to get.</p>
    <p class="gslbl">Section</p><div class="gstiles" id="gssec">${S.sections.map(x => `<button class="gstile${x.id === p.sec ? ' on' : ''}" data-s="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
    ${big ? `<p class="gssmall">Big goal: ${esc(big)}</p>` : ''}
    <p class="gslbl">Goal for this session</p><textarea class="gsbox gsin" id="gsgoal" rows="2" maxlength="240" placeholder="${big ? 'One step toward: ' + esc(big) : 'What you want done by the end'}">${esc(p.goal)}</textarea>
    <p class="gssmall">${saved && p.goal === saved.goal ? `The ${esc(s?.name || '')} manager suggested this after your last session${saved.why ? ': ' + esc(saved.why) : '.'} Type your own any time.` : `The ${esc(s?.name || 'section')} manager splits it into steps and leads the session.`}</p>
    <p class="gslbl">How long</p><div class="gstiles" id="gstime">${times.map(m => `<button class="gstile${+p.mins === m ? ' on' : ''}" data-m="${m}">${tl(m)}</button>`).join('')}<button class="gstile${custom ? ' on' : ''}" data-m="custom">${custom ? gsMins(+p.mins) : 'Custom'}</button></div>
    <p class="gssmall gsrule">Ends when the timer runs out or you hit the goal, whichever comes first. Other sections fade back while you work. Nothing gets blocked.</p>
    <button class="gsgo gsfull" data-a="go">Start session</button>${gsPast(st)}</div>`;
}
// past sessions, newest first: tap one to see its goal, every step (done or not) and the recap again
function gsPast(st) {
  const l = st.recent || []; if (!l.length) return '';
  const day = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `<p class="gslbl">Past sessions</p><div class="gspast">${l.map(p => { const d = p.steps.filter(s => s.done).length;
    return `<button class="gspastrow" data-past="${esc(p.id)}"><b>${esc(p.goal)}</b><i>${esc(p.secName)} · ${day(p.startAt)}${p.steps.length ? ` · ${d} of ${p.steps.length} steps` : ''}${p.how === 'hit' ? ' · goal hit' : ''}</i></button>`; }).join('')}</div>`;
}
function gsWireStart(card) {
  const p = GS.pick;
  card.querySelectorAll('#gssec [data-s]').forEach(b => b.onclick = () => { p.goal = p.typed ? p.goal : ''; p.sec = b.dataset.s; gsOpen('start'); });
  card.querySelector('#gsgoal').oninput = e => { p.goal = e.target.value; p.typed = !!p.goal.trim(); };
  card.querySelectorAll('#gstime [data-m]').forEach(b => b.onclick = () => {
    if (b.dataset.m !== 'custom') { p.mins = +b.dataset.m; return gsOpen('start'); }
    const v = prompt2('Minutes', p.mins); if (v) { p.mins = v; gsOpen('start'); }
  });
  card.querySelector('[data-a=go]').onclick = async () => {
    const r = await post('/api/session', { op: 'start', sec: p.sec, goal: p.goal, mins: p.mins }); if (r.error) return toast(r.error, 2500);
    GS.pick = null; GS.st = { ...GS.st, active: r.active }; if (sec !== r.active.sec) pickSec(r.active.sec); gsPaint(); gsOpen('run');
  };
}
// a small number box in place of the browser's prompt (dialogs freeze the window)
function prompt2(label, val) {
  const box = $('#gstime'); if (!box) return null;
  box.innerHTML = `<input class="gsbox gsnum" id="gsnum" type="number" min="5" max="480" step="5" value="${+val || 45}"><span class="gssmall">${esc(label)}</span><button class="gstile on" id="gsnumok">Set</button>`;
  const i = $('#gsnum'); i.focus(); i.select();
  const ok = () => { const v = Math.max(5, Math.min(480, Math.round(+i.value || 0))); if (v) { GS.pick.mins = v; gsOpen('start'); } };
  $('#gsnumok').onclick = ok; i.onkeydown = e => { if (e.key === 'Enter') ok(); };
  return null;
}

function gsRun(a) {
  const others = S.sections.filter(x => x.id !== a.sec).map(x => { const n = S.chats.filter(c => secProjects(x).includes(c.project) && isWaiting(c) && !c.done).length; return `<button class="gsside" data-s="${esc(x.id)}">${esc(x.name)}${n ? `<em>${n} new</em>` : ''}</button>`; });
  const firstOpen = a.steps.findIndex(s => !s.done), note = a.notes[a.notes.length - 1];
  return `<div class="gs"><div class="gshead"><span></span><button class="gsx" data-a="close" title="Close">✕</button></div>
    <div class="gsbarbig">${gsRing(a, true)}<div class="gst"><b>${esc(a.goal)}</b><i>${esc(a.secName)} session · ${gsMins(a.mins)}</i></div></div>
    <div class="gslayout"><div class="gssidecol"><button class="gsside on">${esc(a.secName)}</button>${others.join('')}</div><div>
      <p class="gslbl" style="margin-top:0">${a.mgrName ? esc(a.mgrName) + "'s plan" : 'The plan'}</p>
      ${a.steps.length ? `<ul class="gsplan">${a.steps.map((s, i) => `<li class="${s.done ? 'd' : i === firstOpen ? 'now' : ''}"><span class="ck">${s.done ? '✓' : ''}</span><span>${esc(s.t)}</span></li>`).join('')}</ul>`
        : `<p class="gssmall">${a.mgrId ? `${esc(a.mgrName)} has the goal and is splitting it into steps. They show here as they come in.` : 'This section has no manager to lead it yet, so no steps will come in.'}</p>`}
      ${note ? `<div class="gsmgr"><b>${esc(note.by || a.mgrName || 'Manager')}</b>${esc(note.text)}</div>` : ''}
    </div></div>
    <div class="gsrow"><button class="gsghost" data-a="early">End early</button><button class="gsgo" data-a="hit">Goal hit</button></div></div>`;
}

function gsEnd(l, old) {
  if (!l) return `<div class="gs"><div class="gshead"><h3>No session yet</h3><button class="gsx" data-a="close">✕</button></div></div>`;
  const st = GS.st.stats?.[l.sec] || { sessions: 0, hit: 0, weekMins: 0, dots: [] }, took = Math.max(1, Math.round((l.endedAt - l.startAt) / 6e4)), r = l.recap, nx = r?.next;
  const head = { hit: ['✓', 'Goal hit', 'hit'], timer: ['◷', "Time's up", 'time'], early: ['■', 'Ended early', 'time'] }[l.how] || ['■', 'Ended', 'time'];
  const done = l.steps.filter(s => s.done).map(s => s.t);
  return `<div class="gs"><div class="gshead"><div class="gshit"><div class="big ${head[2]}">${head[0]}</div><div><h3>${head[1]}</h3><p class="gsmut" style="margin:0">${esc(l.secName)} · ${gsMins(took)}</p></div></div><button class="gsx" data-a="close" title="Close">✕</button></div>
    <p class="gssmall">${esc(l.goal)}</p>
    <p class="gslbl">What we got done</p>
    ${r ? `<ul class="gsplan got">${(r.got.length ? r.got : ['Nothing marked done']).map(t => `<li class="d"><span class="ck">✓</span><span>${esc(t)}</span></li>`).join('')}</ul>`
      : done.length ? `<ul class="gsplan got">${done.map(t => `<li class="d"><span class="ck">✓</span><span>${esc(t)}</span></li>`).join('')}</ul><p class="gssmall">${esc(l.mgrName || 'The manager')} is writing the full recap.</p>`
      : `<p class="gssmall">${l.mgrId ? `${esc(l.mgrName)} is writing the recap. It shows here in a minute.` : 'No manager in this section to write a recap.'}</p>`}
    ${l.steps.length ? `<p class="gslbl">${esc(l.mgrName ? l.mgrName + "'s plan" : 'The plan')} · ${done.length} of ${l.steps.length} done</p><ul class="gsplan">${l.steps.map(s => `<li class="${s.done ? 'd' : ''}"><span class="ck">${s.done ? '✓' : ''}</span><span>${esc(s.t)}</span></li>`).join('')}</ul>` : ''}
    ${r?.learned ? `<p class="gslbl">What we learned</p><div class="gsbox">${esc(r.learned)}</div>` : ''}
    <div class="gsstats"><div><b>${st.sessions}</b>${esc(l.secName)} session${st.sessions === 1 ? '' : 's'}</div><div><b>${st.hit}</b>goal${st.hit === 1 ? '' : 's'} hit</div><div><b>${gsMins(st.weekMins).replace(' min', 'm').replace(' hr', 'h')}</b>this week</div></div>
    <div class="gsdots" title="Your last sessions here: green is a goal hit">${st.dots.map(d => `<i class="${d ? '' : 'x'}"></i>`).join('')}</div>
    ${old ? `<button class="gslater" data-a="back">Back to all sessions</button>` : ''}
    ${nx && !old ? `<div class="gsnext"><p class="gslbl" style="margin-top:0">Next session, ${esc(l.mgrName || 'the manager')} suggests</p><div class="gsbox">${esc(nx.goal)}</div>
      <p class="gssmall">${gsMins(nx.mins)}.${nx.why ? ' ' + esc(nx.why) : ''}</p>
      <div class="gsrow"><button class="gsghost" data-a="change">Change it</button><button class="gsgo" data-a="now">Start it now</button></div>
      <button class="gslater" data-a="later">or Save for later</button></div>` : ''}</div>`;
}
gsLoad();
