import { marked } from '/vendor/marked.esm.js';
import DOMPurify from '/vendor/purify.es.mjs';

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
if (native) document.documentElement.classList.add('mac');

let S = { chats: [], projects: [], models: [], sections: [], pages: [], needs: [], current: null, items: [], live: null, status: 'idle', lastWord: null, voice: false };
let PR = {};
let view = 'chats', search = '', pkind = 'new', psearch = '';
let sec = store.get('hq.sec') || 'ventures';
const seen = jget('hq.seen', null) || {};
const firstRun = !store.get('hq.seen');
const pseen = jget('hq.pseen', {});
const foldedF = new Set(jget('hq.foldedF', []));
const openF = new Set(jget('hq.openF', []));
const saveSeen = () => store.set('hq.seen', JSON.stringify(seen));

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(body) });
  return r.json();
}

// ---------- helpers ----------
const ICONS = {
  briefcase: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 12h18"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.4 1.3-3.6 2.4-4.8C10.5 7 11.6 5.6 12 3z"/></svg>',
  music: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  wrench: '<svg viewBox="0 0 24 24"><path d="M14.5 6.5a4 4 0 0 0 5 5L12 19l-3-3 7.5-7.5zM4 20l4-4"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7h6l2 2h10v10H3z"/></svg>',
  compass: '<svg viewBox="0 0 24 24"><path d="M15.5 8.5l-2 5-5 2 2-5z"/></svg>',
  crown: '<svg viewBox="0 0 24 24"><path d="M4 8l4 3 4-6 4 6 4-3-2 10H6z"/></svg>',
  q: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/></svg>',
  doc: '<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></svg>',
};
const KINDS = [
  { id: 'reports', name: 'Reports', k: '#3cc5f7', icon: '<svg viewBox="0 0 24 24"><path d="M5 20V10M10 20V4M15 20v-7M20 20v-11"/></svg>' },
  { id: 'picks', name: 'Picks', k: '#f5b343', icon: ICONS.crown },
  { id: 'creative', name: 'Creative', k: '#ff7ab6', icon: '<svg viewBox="0 0 24 24"><path d="M7 4l12 8-12 8z"/></svg>' },
  { id: 'plans', name: 'Plans', k: '#3ddc84', icon: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>' },
  { id: 'research', name: 'Research', k: '#b18cff', icon: '<svg viewBox="0 0 24 24"><path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/></svg>' },
  { id: 'status', name: 'Status', k: '#7aa7ff', icon: '<svg viewBox="0 0 24 24"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>' },
  { id: 'links', name: 'Links', k: '#9aa3ad', icon: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>' },
];
const ago = t => {
  if (!t) return '';
  const m = (Date.now() - t) / 6e4;
  return m < 1 ? 'now' : m < 60 ? Math.round(m) + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd';
};
const dayWord = t => { const d = Math.floor((Date.now() - t) / 864e5); return d < 1 ? 'Today' : d < 2 ? 'Yesterday' : d < 7 ? d + ' days ago' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
const clean = t => String(t || '').replace(/^\s*(🟢|🟡|🟠|⏸️?|🔴|🚨|🔥|✅|🔵)\s*/u, '');
const isWaiting = c => !!(c.waiting || c.blocked);
const norm = list => list.map(c => ({ ...c, done: !!(c.done || /^\s*✅/u.test(c.title || '')) }));
const isUnread = c => !firstRun && S.current?.id !== c.id && c.updatedAt > (seen[c.id] || 0);
const ceoChat = () => S.chats.find(c => c.project === 'ceo');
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
  if (name === 'Bash') { const c = String(i.command || ''); return /\brm\b|trash|delete/.test(c) ? 'Wants to delete some files' : `Wants to run: ${short(i.description || c, 60)}`; }
  if (['Edit', 'Write', 'MultiEdit'].includes(name)) return `Wants to change ${base(i.file_path)}`;
  return 'Wants to ' + toolLabel(name, i).replace(/^Used /, 'use ').replace(/^(\w)/, m => m.toLowerCase());
}
const HIDDEN_TOOLS = /^mcp__ccd_(turn|session|view|sidebar)__|^(TodoWrite|ToolSearch|ReadNotifications)$/;
const askTitle = (tool, i) => tool === 'Bash' ? 'Run this command?' : ['Edit', 'Write', 'MultiEdit'].includes(tool) ? `Change ${base(i.file_path)}?` : `${toolLabel(tool, i)}?`;

// ---------- rail ----------
function renderRail() {
  $('#secs').innerHTML = S.sections.map(s => {
    const n = S.chats.filter(c => secProjects(s).includes(c.project) && isWaiting(c) && !c.done).length;
    const col = PR.buttonsSectionColor ? secColor(s) : '';
    return `<button class="tile ${s.id === sec && view === 'chats' ? 'on' : ''}" data-s="${s.id}" title="${esc(s.name)}"${col ? ` style="--blue:${col}"` : ''}>${ICONS[s.icon] || ICONS.grid}${n ? `<b>${n}</b>` : ''}</button>`;
  }).join('');
  $$('#secs .tile').forEach(b => b.onclick = () => { sec = b.dataset.s; store.set('hq.sec', sec); if (view !== 'chats') go(S.current ? '#/c/' + S.current.id : ''); render(); });
  $$('#rail .rb[data-view]').forEach(b => { b.classList.toggle('on', b.dataset.view === view && !(view === 'pages' && pageOpen?.id === 'product')); b.hidden = (PR.railHidden || []).includes(b.dataset.view); });
  const pp = productPage(); $('#prod').hidden = !pp; if (pp) { $('#prod').title = pp.title + ': the client version, with your data'; $('#prod span').textContent = 'Client'; $('#prod').classList.toggle('on', view === 'pages' && pageOpen?.id === 'product'); }
  $('#speak').hidden = (PR.railHidden || []).includes('speak');
}
function secColor(s) { const i = S.sections.indexOf(s), pal = (typeof PALETTES !== 'undefined' && PALETTES[PR.sectionPalette]) || ['#3cc5f7']; return PR.sectionColors?.[s.id] || pal[Math.max(0, i) % pal.length]; }

// ---------- side: CEO, folders, managers, chats ----------
function row(c, cls = '') {
  const b = document.createElement('button');
  const wait = isWaiting(c) && !c.done, un = isUnread(c), work = c.status !== 'idle' && !c.waiting;
  b.className = `row1 ${cls}${S.current?.id === c.id ? ' on' : ''}${wait ? ' wait' : ''}${un ? ' unread' : ''}${c.done ? ' donec' : ''}`;
  const dot = c.done ? 'done' : work ? 'work' : wait ? 'need' : un ? 'unread' : 'none';
  const mark = dot === 'done' ? '<span class="st2 ok">✓</span>' : dot === 'work' ? '<span class="st2 wave"><i></i><i></i><i></i><i></i></span>' : `<span class="dot ${dot}"></span>`;
  if (dot === 'work') b.classList.add('working');
  const lead = cls.includes('ceo') ? `<span class="crowni">${ICONS.crown}</span>` : cls.includes('mgr') ? `<span class="compass"><i></i></span>` : '';
  b.innerHTML = `${mark}${lead}<span class="t">${c.pinned ? '📌 ' : ''}${esc(cls.includes('ceo') ? 'CEO' : clean(c.title))}</span><span class="tm">${ago(c.updatedAt)}</span>`;
  b.title = clean(c.title) + (c.blocked ? `\nWaiting on you: ${c.blocked}` : '');
  b.onclick = () => openChat(c.id);
  b.dataset.chat = c.id;
  return b;
}

// Branch tree: each chat shows the chats that report to it, indented on a line, with Waiting first and Done folded.
const openDone = new Set();
const foldedG = new Set((() => { try { return JSON.parse(store.get('hq.foldedG') || '[]'); } catch { return []; } })());
function branch(parent, pool, keyBase) {
  const keys = namesOf(parent);
  const kids = pool.filter(c => c !== parent && c.reportsTo && keys.includes(c.reportsTo.toLowerCase()));
  return kids;
}
function renderBranch(kids, pool, key, used) {
  const box = document.createElement('div'); box.className = 'branch';
  let waiting = kids.filter(c => isWaiting(c) && !c.done), working = kids.filter(c => !c.done && !isWaiting(c) && c.status !== 'idle'), live = kids.filter(c => !isWaiting(c) && !c.done && c.status === 'idle');
  const done = kids.filter(c => c.done);
  if (PR.sort === 'az') { live = [...working, ...waiting, ...live].sort((a, b) => clean(a.title).localeCompare(clean(b.title))); waiting = []; working = []; }
  if (PR.pinnedTop !== false) live.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  const add = c => {
    used.add(c.id);
    const item = document.createElement('div'); item.className = 'leaf';
    item.appendChild(row(c, 'job'));
    const sub = branch(c, pool).filter(x => !used.has(x.id));
    if (sub.length) item.appendChild(renderBranch(sub, pool, key + '>' + c.id, used));
    box.appendChild(item);
  };
  const group = (list, name, cls, k) => {
    if (!list.length) return;
    const shut = foldedG.has(key + k), l = document.createElement('button'); l.className = `wlabel leaf ${cls}`;
    l.innerHTML = `<i></i>${name} <span>${list.length}</span> <em>${shut ? '›' : '⌄'}</em>`;
    l.onclick = () => { shut ? foldedG.delete(key + k) : foldedG.add(key + k); store.set('hq.foldedG', JSON.stringify([...foldedG])); renderSide(); };
    box.appendChild(l); if (!shut) list.forEach(add);
  };
  group(working, 'WORKING', 'wk', ':w');
  group(waiting, 'WAITING', '', ':q');
  live.forEach(add);
  if (done.length) {
    const on = openDone.has(key);
    const d = document.createElement('button'); d.className = 'dlabel leaf'; d.innerHTML = `<i></i>DONE <span>${done.length}</span> ${on ? '⌄' : '›'}`;
    d.onclick = () => { on ? openDone.delete(key) : openDone.add(key); renderSide(); };
    box.appendChild(d);
    if (on) done.forEach(add);
  }
  return box;
}

function renderSide() {
  const s = secOf(sec); if (!s) return;
  $('#secname').textContent = s.name.toUpperCase();
  const nav = $('#list'); nav.innerHTML = '';
  if (isPhone()) {
    const chips = document.createElement('div'); chips.className = 'secchips';
    chips.innerHTML = S.sections.map(x => { const n = S.chats.filter(c => secProjects(x).includes(c.project) && isWaiting(c) && !c.done).length; return `<button class="${x.id === sec ? 'on' : ''}" data-s="${x.id}">${ICONS[x.icon] || ''}${esc(x.name)}${n ? `<b>${n}</b>` : ''}</button>`; }).join('');
    chips.querySelectorAll('button').forEach(b => b.onclick = () => { sec = b.dataset.s; store.set('hq.sec', sec); renderSide(); renderRail(); });
    nav.appendChild(chips);
  }
  const ceo = ceoChat();
  const q = search.toLowerCase();
  const inSec = S.chats.filter(c => secProjects(s).includes(c.project) && c !== ceo);
  $('#nchats').textContent = inSec.filter(c => !c.done).length;
  const unread = inSec.filter(isUnread);
  $('#nunread').textContent = unread.length;
  $('#readall').hidden = !unread.length;
  const doneN = inSec.filter(c => c.done).length; $('#ndone').textContent = doneN; $('#archall').hidden = !doneN;
  const decN = +($('#ndec')?.textContent || 0); $('#ndec2').textContent = decN || ''; $('#ndec2').hidden = !decN;
  if (ceo && !q) nav.appendChild(row(ceo, 'ceo'));

  if (q) { // search: flat list
    for (const c of S.chats.filter(c => clean(c.title).toLowerCase().includes(q))) nav.appendChild(row(c, 'job'));
    if (!nav.children.length) nav.innerHTML = '<div class="empty1">Nothing matches.</div>';
    return;
  }
  for (const f of s.folders) {
    const list = inSec.filter(c => c.project === f.project);
    const mgr = list.find(c => c.kind === 'ceo');
    const [icon, color] = [f.icon || FOLDER_LOOK[f.project]?.[0] || 'folder', f.color || FOLDER_LOOK[f.project]?.[1] || '#8c96a0'];
    const key = s.id + ':' + f.project, isF = PR.groupsStart === 'folded' ? !openF.has(key) : foldedF.has(key);
    const active = list.some(c => (isWaiting(c) && !c.done) || c.status !== 'idle');
    const fold = document.createElement('div'); fold.className = 'folder'; fold.style.setProperty('--fc', color);
    const h = document.createElement('button'); h.className = 'fhead';
    h.innerHTML = `<span class="fi">${ICONS[icon] || ICONS.folder}</span>${esc(f.name)} <span class="c">${list.filter(c => !c.done).length}</span><span class="car">${isF ? '›' : '⌄'}</span>`;
    h.onclick = () => { if (PR.groupsStart === 'folded') { openF.has(key) ? openF.delete(key) : openF.add(key); store.set('hq.openF', JSON.stringify([...openF])); } else { foldedF.has(key) ? foldedF.delete(key) : foldedF.add(key); store.set('hq.foldedF', JSON.stringify([...foldedF])); } renderSide(); };
    fold.appendChild(h);
    if (!isF) {
      const body = document.createElement('div'); body.className = 'fbody' + (active ? ' hot' : '');
      const used = new Set();
      const others = list.filter(c => c !== mgr);
      // the manager's tree: everyone who reports to it, plus anyone whose boss isn't in this folder
      const names = new Set(list.flatMap(namesOf));
      const orphans = others.filter(c => !c.reportsTo || !names.has(c.reportsTo.toLowerCase()));
      if (mgr) {
        used.add(mgr.id);
        body.appendChild(row(mgr, 'mgr'));
        const kids = [...new Set([...branch(mgr, list), ...orphans])];
        if (kids.length) body.appendChild(renderBranch(kids, list, key, used));
      } else if (others.length) body.appendChild(renderBranch(orphans.length ? orphans : others, list, key, used));
      const left = others.filter(c => !used.has(c.id));
      if (left.length) body.appendChild(renderBranch(left, list, key + ':rest', used));
      if (!list.length) { const e = document.createElement('div'); e.className = 'empty1'; e.textContent = 'No chats yet. Tap + to start one.'; body.appendChild(e); }
      fold.appendChild(body);
    }
    nav.appendChild(fold);
  }
}

// ---------- team ----------
function renderTeam() {
  const t = $('#team');
  t.innerHTML = `<h2>YOUR TEAM</h2><p class="lead2">Your CEO, then every manager and the chats they run, by section.</p><div class="tgrid"></div>`;
  const grid = t.querySelector('.tgrid');
  const ceo = ceoChat();
  if (ceo) { const c = document.createElement('div'); c.className = 'tcard'; c.innerHTML = '<h3>CEO</h3>'; c.appendChild(row(ceo, 'ceo')); grid.appendChild(c); }
  for (const s of S.sections) {
    const card = document.createElement('div'); card.className = 'tcard'; card.innerHTML = `<h3>${esc(s.name.toUpperCase())}</h3>`;
    for (const f of s.folders) {
      const list = S.chats.filter(c => c.project === f.project && c !== ceo && c.kind !== 'fork' && !c.done);
      const mgr = list.find(c => c.kind === 'ceo');
      if (mgr) card.appendChild(row(mgr, 'mgr'));
      for (const c of list.filter(c => c !== mgr && c.seat)) card.appendChild(row(c, 'job'));
    }
    grid.appendChild(card);
  }
}

// ---------- pages ----------
function renderPages() {
  const q = psearch.toLowerCase();
  const match = S.pages.filter(p => !q || `${p.title} ${p.from}`.toLowerCase().includes(q));
  const all = match.filter(p => !p.hidden), hid = match.filter(p => p.hidden);
  const fresh = all.filter(p => !pseen[p.id] && Date.now() - p.at < 7 * 864e5);
  const count = id => all.filter(p => p.kind === id).length;
  $('#kinds').innerHTML =
    `<button class="kd ${pkind === 'new' ? 'on' : ''}" data-k="new" style="--k:#3cc5f7"><span class="ki"><svg viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/></svg></span>New<span class="c ${fresh.length ? 'new' : ''}">${fresh.length}</span></button>` +
    `<button class="kd ${pkind === 'all' ? 'on' : ''}" data-k="all" style="--k:#9aa3ad"><span class="ki">${ICONS.doc}</span>All pages<span class="c">${all.length}</span></button>` +
    `<div class="ksep"></div><div class="klabel">KINDS</div>` +
    KINDS.map(k => `<button class="kd ${pkind === k.id ? 'on' : ''}" data-k="${k.id}" style="--k:${k.k}"><span class="ki">${k.icon}</span>${k.name}<span class="c">${count(k.id)}</span></button>`).join('') +
    `<div class="ksep"></div><button class="kd ${pkind === 'hidden' ? 'on' : ''}" data-k="hidden" style="--k:#7d8590"><span class="ki"><svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-3.1 3.6M6.6 6.7C4.3 8.3 3 12 3 12s4 6 9 6c1.6 0 3-.4 4.3-1.1"/></svg></span>Hidden<span class="c">${hid.length}</span></button>`;
  $$('#kinds .kd').forEach(b => b.onclick = () => { pkind = b.dataset.k; renderPages(); });
  const isHid = pkind === 'hidden';
  const list = isHid ? hid : pkind === 'new' ? fresh : pkind === 'all' ? all : all.filter(p => p.kind === pkind);
  const kname = isHid ? 'Hidden' : pkind === 'new' ? 'New' : pkind === 'all' ? 'All pages' : KINDS.find(k => k.id === pkind)?.name || 'Pages';
  const pg = $('#pages');
  pg.innerHTML = `<h2>${esc(kname.toUpperCase())}<small>${list.length} · ${isHid ? 'still saved, Bring back shows one again' : 'drag to reorder'}</small></h2><div class="pgrid${isHid ? ' hidgrid' : ''}"></div>`;
  const grid = pg.querySelector('.pgrid');
  if (!list.length) grid.innerHTML = `<p style="color:var(--sub)">${isHid ? 'No hidden pages.' : pkind === 'new' ? 'Nothing new this week.' : 'No pages here yet.'}</p>`;
  for (const p of list) {
    const k = KINDS.find(x => x.id === p.kind) || KINDS.at(-1);
    const b = document.createElement('button'); b.className = 'pcard'; b.style.setProperty('--k', k.k);
    const th = p.thumb ? `<img src="${esc(p.thumb)}" alt="" loading="lazy">` : !p.link ? `<iframe class="mini" src="${esc(onMac ? p.url : p.phoneUrl)}" loading="lazy" tabindex="-1" sandbox="allow-scripts"></iframe>` : `<span class="thi">${k.icon}<small>Preview coming</small></span>`;
    b.innerHTML = `<div class="th">${th}</div><div class="bd"><div class="pt">${esc(p.title)}${!pseen[p.id] && !isHid ? '<span class="nw">New</span>' : ''}</div><div class="pm">${esc(p.from || (p.link ? 'claude.ai page' : 'HQ'))} · ${dayWord(p.at)}</div></div>` +
      (isHid ? `<span class="unhide">Bring back</span>` : `<span class="hide" data-tip="Remove from this page">×</span>`);
    b.dataset.id = p.id;
    b.onclick = e => {
      if (e.target.closest('.unhide')) { post('/api/hidepage', { id: p.id, hide: false }).then(() => { toast('Back on your Pages'); loadPages(); }); return; }
      if (e.target.closest('.hide')) { confirmHide(p); return; }
      openPage(p);
    };
    if (!isHid) dragCard(b, grid);
    grid.appendChild(b);
  }
  askThumbs(list);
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
  v.querySelector('.pvx').onclick = () => { pageOpen = null; renderPageView(); renderPages(); renderRail(); };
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
function openPage(p) {
  pseen[p.id] = Date.now(); store.set('hq.pseen', JSON.stringify(pseen));
  pageOpen = p; pvMenu = false; renderPageView();
}
function placeNative() {
  if (!nativeOn() || pvMenu) { if (native) window.webkit.messageHandlers.hq.postMessage({ cmd: 'pageHide' }); return; }
  const f = $('#pageview .pvframe'); if (!f) return;
  const r = f.getBoundingClientRect();
  window.webkit.messageHandlers.hq.postMessage({ cmd: 'pageShow', url: pageOpen.url, x: r.left, y: r.top, w: r.width, h: r.height });
}
addEventListener('resize', () => { if (pageOpen) placeNative(); });
function renderPageView() {
  const v = $('#pageview'), p = pageOpen;
  v.hidden = !p; $('#main').classList.toggle('pv', !!p);
  if (!p) { document.body.classList.remove('prodv'); if (native) window.webkit.messageHandlers.hq.postMessage({ cmd: 'pageHide' }); return; }
  const k = KINDS.find(x => x.id === p.kind) || KINDS.at(-1);
  const same = p.id === 'product' ? [] : S.pages.filter(x => x.kind === p.kind), i = same.findIndex(x => x.id === p.id);
  document.body.classList.toggle('prodv', p.id === 'product');
  if (p.id === 'product') { if (native) window.webkit.messageHandlers.hq.postMessage({ cmd: 'pageHide' }); return renderClientView(v, p); }
  const [, , dw, dh] = DEVS[pvDev];
  const src = onMac ? p.url : p.phoneUrl;
  const inner = p.link && !native ? `<div class="pvoff">${p.thumb ? `<img src="${esc(p.thumb)}" alt="">` : ''}<p>claude.ai pages open in the Mac app or your browser.</p><button class="sbtn p" data-a="browser">Open in the browser</button></div>`
    : p.link ? '' : `<iframe src="${esc(src)}" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals" allow="clipboard-write"></iframe>`;
  v.innerHTML = `<div class="pvhead" style="--k:${k.k}"><span class="ki">${k.icon}</span><div class="pvtt"><div class="pvt">${esc(p.title.toUpperCase())}</div><div class="pvm"><b>${k.name}</b> · ${dayWord(p.at)}${p.from ? ' · ' + esc(p.from) : ''}${same.length > 1 ? ` · <button class="pvn" data-d="-1">‹</button> ${i + 1} of ${same.length} <button class="pvn" data-d="1">›</button>` : ''}</div></div>
    <button class="pvdev" title="View and actions">${pvDev === 'phone' ? '📱' : pvDev === 'tablet' ? '▯' : '🖥'} ⌄</button><button class="pvx" title="Close">✕</button>
    ${pvMenu ? `<div class="pvmenu"><div class="pml">VIEW</div>${Object.entries(DEVS).map(([id, [n, d]]) => `<button data-dev="${id}"><b>${n}</b><span>${d}</span>${pvDev === id ? '<i>✓</i>' : ''}</button>`).join('')}<div class="pmsep"></div>
      <button data-a="browser">↗ Open in the browser</button>${p.chatId ? '<button data-a="chat">💬 Open its chat</button>' : ''}<button data-a="rename">✎ Rename</button></div>` : ''}</div>
    <div class="pvbody"><div class="pvframe" style="${dw ? `width:${dw}px;max-height:${dh}px` : ''}">${inner}</div></div>`;
  v.querySelector('.pvx').onclick = () => { pageOpen = null; renderPageView(); renderPages(); renderRail(); };
  v.querySelector('.pvdev').onclick = e => { e.stopPropagation(); pvMenu = !pvMenu; renderPageView(); };
  v.querySelectorAll('.pvn').forEach(b => b.onclick = () => openPage(same[(i + +b.dataset.d + same.length) % same.length]));
  v.querySelectorAll('[data-dev]').forEach(b => b.onclick = () => { pvDev = b.dataset.dev; store.set('hq.pvdev', pvDev); pvMenu = false; renderPageView(); });
  v.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
    pvMenu = false; const a = b.dataset.a;
    if (a === 'browser') { if (onMac) await post('/api/openurl', { url: p.url }); else window.open(p.link ? p.url : p.phoneUrl, '_blank', 'noopener'); }
    if (a === 'chat') { pageOpen = null; renderPageView(); openChat(p.chatId); return; }
    if (a === 'rename') { const t = prompt('Rename page', p.title); if (t && t.trim()) { await post('/api/page/rename', { id: p.id, title: t.trim() }); p.title = t.trim(); await loadPages(); } }
    renderPageView();
  });
  requestAnimationFrame(placeNative);
}
document.addEventListener('click', e => { if (pvMenu && !e.target.closest('.pvmenu') && !e.target.closest('.pvdev')) { pvMenu = false; renderPageView(); } });
async function loadPages() { S.pages = await fetch('/api/pages').then(r => r.json()).catch(() => []); askThumbs(S.pages.filter(p => !p.hidden)); if (view === 'pages') renderPages(); }

// ---------- needs you pop-out ----------
const tucked = new Set((() => { try { return JSON.parse(localStorage.getItem('hq.tucked') || '[]'); } catch { return []; } })());
const needKey = n => `${n.chatId}:${n.key || n.at}`;
const liveNeeds = () => S.needs.filter(n => !tucked.has(needKey(n)));
async function loadNeeds() {
  S.needs = await fetch('/api/needs').then(r => r.json()).catch(() => []);
  const keep = new Set(S.needs.map(needKey)); for (const k of [...tucked]) if (!keep.has(k)) tucked.delete(k);
  try { localStorage.setItem('hq.tucked', JSON.stringify([...tucked])); } catch {}
  const n = liveNeeds().length;
  $('#needn').textContent = n;
  $('#needtab').hidden = !n || isPhone();
  $('#mneed').hidden = !n; $('#mneed').textContent = n;
  if (!n) $('#needs').hidden = true;
  if (!$('#needs').hidden) renderNeeds();
}
function renderNeeds() {
  const box = $('#needs'), list = liveNeeds();
  box.innerHTML = `<div class="nh"><span class="nhi">${ICONS.q}</span><h3>Needs you</h3><b>${list.length}</b><button id="tuck" data-tip="Tuck away">›</button></div>`;
  for (const n of list) {
    const chat = S.chats.find(c => c.id === n.chatId), s = chat && S.sections.find(x => secProjects(x).includes(chat.project));
    const col = s ? secColor(s) : 'var(--blue)';
    const d = document.createElement('div'); d.className = 'ni'; d.style.setProperty('--k', col);
    const desc = n.kind === 'permission' ? wantsTo(n.tool, n.input) : n.kind === 'question' ? (n.input?.questions?.[0]?.question || 'Has a question for you') : n.text;
    const what = n.kind === 'permission' ? 'Wants to do something' : n.kind === 'question' ? 'Has a question' : 'Waiting on you';
    d.innerHTML = `<button class="nx" data-tip="Hide from this list (the chat still has it)">×</button>
      <div class="m"><span class="ic">${ICONS[s?.icon] || ICONS.grid}</span><div class="mm"><div class="tt"><b>${esc(clean(n.chat))}</b><span>${ago(n.at)} ago</span></div><div class="kk">${what}</div><div class="dd">${esc(desc)}</div></div></div>` +
      (n.kind === 'permission' ? `<div class="ab"><button class="y">Allow</button><button class="al">Always</button><button class="n">Deny</button></div>` : `<div class="ab"><button class="y">${n.kind === 'question' ? 'Answer' : 'Open'}</button></div>`);
    d.querySelector('.m').onclick = () => { openChat(n.chatId); box.hidden = true; };
    d.querySelector('.nx').onclick = e => { e.stopPropagation(); tucked.add(needKey(n)); d.classList.add('gone'); setTimeout(loadNeeds, 180); };
    const act = async (b, body) => { b.closest('.ab').querySelectorAll('button').forEach(x => x.disabled = true); d.classList.add('gone'); await post('/api/answer', { chatId: n.chatId, key: n.key, ...body }); loadNeeds(); };
    if (n.kind === 'permission') {
      d.querySelector('.y').onclick = e => act(e.currentTarget, { allow: true });
      d.querySelector('.al').onclick = e => act(e.currentTarget, { allow: true, always: true });
      d.querySelector('.n').onclick = e => act(e.currentTarget, { allow: false });
    } else d.querySelector('.y').onclick = () => { openChat(n.chatId); box.hidden = true; };
    box.appendChild(d);
  }
  $('#tuck').onclick = () => { box.hidden = true; };
}
$('#needtab').onclick = () => { const b = $('#needs'); b.hidden = !b.hidden; if (!b.hidden) renderNeeds(); };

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
  const quote = lastLine(lw.text);
  const link = (lw.text.match(/https?:\/\/[^\s)\]>"']+/) || [])[0];
  if (!lwOpen) {
    el.innerHTML = `<button class="lwpill"><i></i><span>“${esc(quote)}”</span> ⌄</button>`;
    el.firstChild.onclick = () => { lwOpen = true; renderLastWord(); };
    return;
  }
  const sub = c.done ? 'Marked done. Nudge it to pick it back up.' : c.blocked ? `Waiting on you: ${c.blocked}` : isWaiting(c) ? 'Waiting on your answer above.' : 'Nudge asks where it stands. Mark done files it away.';
  el.innerHTML = `<div class="lwbox"><div class="l"><div class="k">💬 Its last word <b>· ${ago(lw.at) || 'now'} ago</b></div><div class="q" title="Show all">“${esc(quote)}” ⌃</div><div class="s">${esc(sub)}</div></div>
    <div class="a"><button class="lwbtn p" id="nudge">Nudge</button><button class="lwbtn" id="mdone">${c.done ? 'Undo done' : 'Mark done'}</button>${link ? `<a class="lwbtn" id="olink" href="${esc(link)}" target="_blank" rel="noopener">↗ Open link</a>` : ''}</div></div>`;
  el.querySelector('.q').onclick = () => { lwOpen = false; renderLastWord(); };
  $('#nudge').onclick = async () => { if (c.done) await post('/api/done', { chatId: c.id, done: false }); await post('/api/send', { chatId: c.id, text: NUDGE }); };
  $('#mdone').onclick = () => post('/api/done', { chatId: c.id, done: !c.done });
}

// ---------- transcript ----------
const CLAUDE_MARK = '<svg viewBox="0 0 24 24" class="cmark"><path d="M12 2.5v6M12 15.5v6M2.5 12h6M15.5 12h6M5.3 5.3l4.2 4.2M14.5 14.5l4.2 4.2M5.3 18.7l4.2-4.2M14.5 9.5l4.2-4.2"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>';
// messages that came from another chat or from HQ itself, folded to one grey line
const RELAY_RE = /^(Another Claude session sent|\[From |\[HQ |From .{1,80}?\((local_|uds:)|DECISION from |APPROVAL from |📬 )/;
const clock = t => t ? new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
function took(ms) { const s = Math.max(1, Math.round(ms / 1000)); if (s < 60) return s + 's'; const m = Math.round(s / 60); if (m < 60) return m + 'm'; return `${Math.floor(m / 60)}h ${m % 60}m`; }
const dashes = ms => '<span class="dash">' + '<i></i>'.repeat(ms < 30e3 ? 1 : ms < 120e3 ? 2 : ms < 600e3 ? 3 : 4) + '</span>';
function memoryCounts(t) {
  const sec = re => { const m = t.match(re); if (!m) return 0; const body = t.slice(m.index + m[0].length).split(/\n\s*\d+\.\s+[A-Z][^\n]*:\s*\n|\n#+ /)[0]; return (body.match(/^\s*(?:[-*]|\d+\.)\s+\S/gm) || []).length; };
  return { msgs: sec(/All user messages:?/i), todo: sec(/Pending Tasks:?/i) };
}
function relayEl(it) {
  const d = document.createElement('details'); d.className = 'relay';
  const first = it.text.replace(/\s+/g, ' ').replace(/^Another Claude session sent a message:\s*/i, '').replace(/<[^>]+>/g, ' ').trim();
  d.innerHTML = `<summary>Received message from <u>another chat</u> <span>${esc(short(first, 140))}</span><em>›</em></summary><div class="rbody">${esc(it.text)}</div>`;
  return d;
}
function memoryEl(it) {
  const w = document.createElement('div'); w.className = 'memwrap';
  const n = memoryCounts(it.text), bits = [n.msgs && `${n.msgs} of your messages`, n.todo && `${n.todo} thing${n.todo === 1 ? '' : 's'} still to do`].filter(Boolean);
  w.innerHTML = `<div class="memline"><span>The chat got long, so it wrote itself a note and started fresh</span></div>
    <div class="memcard"><span class="mi"><svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></svg></span><div class="mt"><b>What the chat remembers</b><span>${bits.length ? bits.join(' and ') + '.' : 'Its notes on everything so far.'}</span></div><button class="mread">Read it <em>›</em></button></div>`;
  w.querySelector('.mread').onclick = () => modal(`<h3>What the chat remembers</h3><div class="memtext">${md(it.text.replace(/^[\s\S]*?\bSummary:\s*\n/, '').replace(/^This session is being continued[^\n]*\n+/, ''))}</div><div class="mbtns"><button class="mbtn p" data-close>Close</button></div>`, 'wide').querySelector('[data-close]').onclick = closeModal;
  return w;
}
function footEl(it) {
  const f = document.createElement('div'); f.className = 'mfoot';
  f.innerHTML = `${CLAUDE_MARK}<button class="mcopy" title="Copy">${COPY_ICON}</button><span>${clock(it.at)}</span>`;
  f.querySelector('.mcopy').onclick = async e => { try { await navigator.clipboard.writeText(it.text); } catch {} e.currentTarget.classList.add('ok'); setTimeout(() => f.querySelector('.mcopy')?.classList.remove('ok'), 1200); };
  return f;
}
function itemEl(it) {
  const d = document.createElement('div');
  if (it.kind === 'user' && RELAY_RE.test(it.text)) return relayEl(it);
  if (it.kind === 'memory') return memoryEl(it);
  if (it.kind === 'user') { d.className = 'msg user'; d.textContent = it.text; }
  else if (it.kind === 'assistant') { d.className = 'msg assistant'; d.innerHTML = md(it.text); if (PR.replies !== 'words') enhance(d); }
  else if (it.kind === 'auto') { d.className = 'autoy'; d.innerHTML = `<b>✓ Auto yes</b> · ${esc(it.text)}`; }
  else if (it.kind === 'thinking') { const t = document.createElement('details'); t.className = 'think'; t.innerHTML = `<summary>Thinking</summary><div>${esc(it.text)}</div>`; return t; }
  else if (it.kind === 'system') { d.className = 'msg system'; d.textContent = it.text; }
  else if (it.kind === 'tool') {
    if (it.name === 'AskUserQuestion') return null;
    const det = document.createElement('details'); det.className = 'tool' + (it.isError ? ' err' : '');
    det.innerHTML = `<summary>${esc((it.isError ? "✕ Didn't work: " : '') + toolLabel(it.name, it.input))}</summary><pre>${esc(JSON.stringify(it.input, null, 2))}</pre>${it.result != null ? `<pre>${esc(it.result)}</pre>` : ''}`;
    return det;
  }
  else if (it.kind === 'ask') return askEl(it);
  return d;
}
function askEl(it) {
  const d = document.createElement('div');
  if (it.answered) {
    d.className = 'card done';
    const q = it.tool === 'AskUserQuestion' ? (it.input?.questions?.[0]?.question || 'Question') : askTitle(it.tool, it.input);
    d.innerHTML = `<div class="ans">${esc(short(q, 90))} <b>· ${esc(it.answer === 'expired' ? 'expired' : 'You: ' + it.answer)}</b></div>`;
    return d;
  }
  d.className = 'card';
  if (it.tool === 'AskUserQuestion') {
    const qs = it.input?.questions || [], picks = {};
    d.innerHTML = `<div class="who">${esc(S.current ? clean(S.current.title) : 'Claude')} is asking</div>`;
    qs.forEach(q => {
      const wrap = document.createElement('div');
      wrap.innerHTML = `<div class="q">${esc(q.question)}</div><div class="opts"></div>`;
      const opts = wrap.querySelector('.opts');
      (q.options || []).forEach(o => {
        const b = document.createElement('button'); b.className = 'opt';
        b.innerHTML = `${esc(o.label)}${o.description ? `<small>${esc(o.description)}</small>` : ''}`;
        b.onclick = () => {
          if (q.multiSelect) { b.classList.toggle('pick'); picks[q.question] = [...opts.querySelectorAll('.pick')].map(x => x.firstChild.textContent).join(', '); }
          else { opts.querySelectorAll('.opt').forEach(x => x.classList.remove('pick')); b.classList.add('pick'); picks[q.question] = o.label; if (qs.length === 1) submit(); }
        };
        opts.appendChild(b);
      });
      d.appendChild(wrap);
    });
    const btns = document.createElement('div'); btns.className = 'btns';
    btns.innerHTML = `<input placeholder="Or type your own answer"><button class="yes">Send</button>`;
    d.appendChild(btns);
    const own = btns.querySelector('input');
    const submit = () => {
      if (own.value.trim()) for (const q of qs) picks[q.question] = own.value.trim();
      if (!qs.every(q => picks[q.question])) { own.focus(); return; }
      post('/api/answer', { chatId: S.current.id, key: it.key, allow: true, answers: picks });
    };
    btns.querySelector('.yes').onclick = submit;
    own.onkeydown = e => { if (e.key === 'Enter') submit(); };
    return d;
  }
  d.className = 'card perm';
  const detail = it.tool === 'Bash' ? it.input?.command : (it.input?.file_path || JSON.stringify(it.input, null, 2));
  d.innerHTML = `<div class="who">Needs your OK</div>${it.stop ? `<div class="stopw">${esc(it.reason)}</div>` : ''}<div class="q">${esc(askTitle(it.tool, it.input))}</div>${detail ? `<pre>${esc(detail)}</pre>` : ''}
    <div class="btns"><button class="yes">Allow</button><button class="no al">Always</button><input placeholder="No, because…"><button class="no dn">Don't allow</button></div>`;
  d.querySelector('.yes').onclick = () => post('/api/answer', { chatId: S.current.id, key: it.key, allow: true });
  d.querySelector('.al').onclick = () => post('/api/answer', { chatId: S.current.id, key: it.key, allow: true, always: true });
  const note = d.querySelector('input');
  const deny = () => post('/api/answer', { chatId: S.current.id, key: it.key, allow: false, note: note.value.trim() });
  d.querySelector('.dn').onclick = deny;
  note.onkeydown = e => { if (e.key === 'Enter') deny(); };
  return d;
}
function renderLog() {
  const log = $('#log'), sc = $('#scroll');
  const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
  log.innerHTML = '';
  let run = [], prevAt = 0;
  const flush = endAt => {
    if (run.length) {
      const d = document.createElement('details'); d.className = 'tool steps';
      const errs = run.filter(i => i.isError).length;
      const start = prevAt || run[0].at, end = endAt || run.at(-1).at, ms = start && end > start ? end - start : 0;
      d.innerHTML = `<summary>${dashes(ms)}${ms ? `Worked for ${took(ms)}` : 'Worked'}<span class="sn"> · ${run.length} step${run.length === 1 ? '' : 's'}${errs ? ` (${errs} didn't work)` : ''}</span> <em>›</em></summary>`;
      for (const t of run) d.appendChild(itemEl(t));
      log.appendChild(d);
    }
    run = [];
  };
  const shown = view === 'chats' ? S.items.filter(it => !(it.kind === 'tool' && HIDDEN_TOOLS.test(it.name))) : [];
  const busy = S.current && (S.status !== 'idle' || S.live);
  shown.forEach((it, i) => {
    if (it.kind === 'tool' && it.name !== 'AskUserQuestion') { run.push(it); return; }
    flush(it.at);
    const el = itemEl(it); if (!el) return;
    // 1. the last reply of a turn gets the Claude mark, a copy button and the time
    if (it.kind === 'assistant') {
      const next = shown.slice(i + 1).find(x => !(x.kind === 'tool' && x.name !== 'AskUserQuestion') && x.kind !== 'thinking');
      if (next ? ['user', 'memory'].includes(next.kind) : !busy) el.appendChild(footEl(it));
    }
    log.appendChild(el);
    if (it.at && it.kind !== 'memory') prevAt = it.at;
  });
  flush(busy ? Date.now() : 0);
  if (S.live && view === 'chats' && PR.liveWords !== false) { const l = document.createElement('div'); l.className = 'msg assistant live'; l.innerHTML = md(S.live); log.appendChild(l); }
  $('#empty').hidden = !!S.current || view !== 'chats';
  $('#team').hidden = view !== 'team';
  $('#pages').hidden = view !== 'pages';
  $('#composer').hidden = view !== 'chats';
  $('#side').hidden = ['pages', 'skills', 'apps', 'tools', 'settings', 'decisions'].includes(view);
  $('#decisions').hidden = view !== 'decisions';
  $('#skills').hidden = view !== 'skills';
  $('#tools').hidden = view !== 'tools';
  $('#apps').hidden = view !== 'apps';
  $('#settings').hidden = view !== 'settings';
  $('#pageside').hidden = view !== 'pages';
  if (atBottom) sc.scrollTop = sc.scrollHeight;
}
function renderHead() {
  const c = S.current, s = secOf(sec);
  $('#tmenu').hidden = $('#tfolder').hidden = !(view === 'chats' && S.current);
  $('#title').textContent = view === 'decisions' ? 'Decisions' : view === 'skills' ? 'Skills' : view === 'tools' ? 'Tools' : view === 'apps' ? 'Apps' : view === 'settings' ? 'Settings' : view === 'team' ? 'Team' : view === 'pages' ? 'Pages' : c ? clean(c.title) : 'New chat';
  const p = c && S.projects.find(x => x.id === c.project);
  $('#sub').textContent = view !== 'chats' ? '' : c ? [p?.name, c.id === ceoChat()?.id ? 'CEO' : c.kind === 'ceo' ? 'Manager' : c.seat ? null : 'HQ chat', c.reportsTo && c.reportsTo !== (S.home?.owner || '') ? `reports to ${c.reportsTo}` : null].filter(Boolean).join(' · ') : `New chat in ${s?.name || ''}`;
  $('#model').value = c?.model || store.get('hq.model') || S.models[0]?.id;
  $('#model').hidden = view !== 'chats';
  const folders = s?.folders || [];
  $('#project').innerHTML = folders.map(f => `<option value="${f.project}">${esc(f.name)}</option>`).join('');
  $('#project').hidden = !!c;
  if (!c) { const last = store.get('hq.project'); $('#project').value = folders.some(f => f.project === last) ? last : folders[0]?.project; }
  const st = S.status, busy = st !== 'idle';
  $('#state').textContent = { working: 'Working…', thinking: 'Thinking…', starting: 'Starting Claude…', waiting: 'Waiting on you', queued: 'Waiting in line…' }[st] || '';
  $('#effort').value = c?.effort || ''; $('#effort').hidden = !c || view !== 'chats';
  $('#pin').hidden = !c || view !== 'chats'; $('#pin').classList.toggle('on', !!c?.pinned); $('#pin').title = c?.pinned ? 'Unpin' : 'Pin (pinned chats stay on top and are never archived)';
  $('#stop').hidden = !(busy && st !== 'waiting');
  const app = PR.appName || 'HQ'; document.title = c ? `${clean(c.title)} · ${app}` : app;
  renderLastWord(); renderCbar();
}
function render() { renderRail(); renderSide(); renderHead(); renderLog(); if (view === 'team') renderTeam(); if (view === 'pages') renderPages(); }

// ---------- routing ----------
const go = h => { if ((location.hash || '') === h) route(); else location.hash = h; };
function openChat(id) { go('#/c/' + id); $('#app').classList.remove('menu'); }
async function open(id) {
  if (location.hash !== '#/pages' && pageOpen) { pageOpen = null; renderPageView(); }
  if (location.hash === '#/team') { view = 'team'; render(); return; }
  if (location.hash === '#/pages') { view = 'pages'; loadPages(); render(); return; }
  if (location.hash === '#/decisions') { view = 'decisions'; render(); loadInbox(); return; }
  if (location.hash === '#/skills') { view = 'skills'; render(); loadSkills(); return; }
  if (location.hash === '#/tools') { view = 'tools'; render(); loadTools(); return; }
  if (location.hash === '#/apps') { view = 'apps'; render(); loadApps(); return; }
  if (location.hash.startsWith('#/settings')) { view = 'settings'; setPane = location.hash.split('/')[2] || setPane; render(); loadSettings(); return; }
  view = 'chats';
  if (!id) { S.current = null; S.items = []; S.live = null; S.status = 'idle'; S.lastWord = null; if (isPhone() && !phoneNew) $('#app').classList.add('menu'); phoneNew = false; render(); if (!isPhone()) $('#input').focus(); return; }
  $('#app').classList.remove('menu');
  const r = await fetch('/api/chat/' + id).then(r => r.json()).catch(() => null);
  if (!r?.chat) { location.hash = ''; return; }
  S.current = { ...r.chat, ...(S.chats.find(c => c.id === id) || {}) }; S.items = r.items; S.live = r.live; S.status = r.status; S.lastWord = r.lastWord; lwOpen = false;
  seen[id] = Date.now(); saveSeen(); post('/api/opened', { chatId: id });
  const owner = S.current.id === ceoChat()?.id ? null : secOfProject(S.current.project);
  if (owner && owner.id !== sec) { sec = owner.id; store.set('hq.sec', sec); }
  render(); $('#scroll').scrollTop = 1e9; $('#input').focus();
}
let phoneNew = false;
const route = () => open((location.hash.match(/^#\/c\/([\w-]+)/) || [])[1]);
window.addEventListener('hashchange', route);
window.addEventListener('hashchange', () => store.set('hq.last', location.hash));

// ---------- live updates ----------
function connect() {
  const es = new EventSource('/api/stream');
  es.addEventListener('hello', async e => {
    const h = JSON.parse(e.data);
    Object.assign(S, { chats: norm(h.chats), projects: h.projects, models: h.models, voice: h.voice, home: h.home || {} });
    if (window.hqSetup) hqSetup.check(h);
    if (h.prefs) { PR = h.prefs; applyLook(); }
    S.sections = await fetch('/api/sections').then(r => r.json());
    if (!S.sections.some(s => s.id === sec)) sec = S.sections[0]?.id;
    if (firstRun) { for (const c of S.chats) seen[c.id] = Date.now(); saveSeen(); }
    $('#model').innerHTML = h.models.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
    $('#auth').hidden = h.signedIn;
    $('#mic').hidden = !h.voice && !native;
    if (!ceoChat() && S.home?.setupDone !== false) await post('/api/ceo', {});
    if (!window._launched) {
      window._launched = true;
      const o = PR.openOnLaunch, last = store.get('hq.last');
      if (!location.hash) { if (o === 'ceo' && ceoChat()) location.hash = '#/c/' + ceoChat().id; else if (o === 'decisions') location.hash = '#/decisions'; else if (o === 'last' && last) location.hash = last; }
    }
    route(); loadNeeds(); loadPages();
  });
  es.addEventListener('sections', e => { S.sections = JSON.parse(e.data); renderRail(); renderSide(); });
  es.addEventListener('chats', e => {
    S.chats = norm(JSON.parse(e.data));
    if (S.current) { const c = S.chats.find(x => x.id === S.current.id); if (c) { S.current = { ...S.current, ...c }; seen[c.id] = Date.now(); } }
    renderRail(); renderSide(); renderHead(); if (view === 'team') renderTeam();
    clearTimeout(window._nt); window._nt = setTimeout(loadNeeds, 300);
    clearTimeout(window._na); window._na = setTimeout(loadArchived, 800);
  });
  es.addEventListener('item', e => {
    const { chatId, item } = JSON.parse(e.data);
    if (chatId !== S.current?.id) return;
    const i = S.items.findIndex(x => x.key === item.key);
    if (i >= 0) S.items[i] = item; else { S.items.push(item); if (item.kind === 'assistant') { speak(item.text); S.lastWord = { text: item.text, at: item.at }; } }
    renderLog();
  });
  es.addEventListener('delta', e => { const { chatId, text } = JSON.parse(e.data); if (chatId !== S.current?.id) return; S.live = text; renderLog(); renderLastWord(); });
  es.addEventListener('status', e => { const { chatId, status } = JSON.parse(e.data); if (chatId !== S.current?.id) return; S.status = status; renderHead(); });
  es.addEventListener('inbox', () => { clearTimeout(window._ib); window._ib = setTimeout(loadInbox, 200); });
  es.addEventListener('auth', e => { const on = JSON.parse(e.data).signedIn; $('#auth').hidden = on; hqSetup.onAuth(on); });
  es.addEventListener('signin', e => hqSetup.onSignin(JSON.parse(e.data).url));
  es.addEventListener('prefs', e => { PR = JSON.parse(e.data); if (ST) ST.settings = PR; applyLook(); render(); });
  es.addEventListener('thumb', () => { clearTimeout(window._th); window._th = setTimeout(loadPages, 800); });
  es.addEventListener('notice', e => toast(JSON.parse(e.data).text, 6000));
  es.addEventListener('usage', e => setRing(JSON.parse(e.data)));
}
setInterval(loadNeeds, 15000);
setInterval(() => view === 'pages' || loadPages(), 120000);

// ---------- composer ----------
const input = $('#input');
const grow = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; };
input.addEventListener('input', grow);
const sendState = () => $('#composer .box').classList.toggle('empty', !input.value.trim() && !$('#files').children.length);
input.addEventListener('input', sendState); new MutationObserver(sendState).observe($('#files'), { childList: true }); setInterval(sendState, 400);
input.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  const go = PR.sendKey === 'cmd' ? (e.metaKey || e.ctrlKey) : (!e.shiftKey && !e.metaKey && !e.ctrlKey);
  if (go) { e.preventDefault(); sendNow(); }
});
// 1, 2, 3 answer the open card (Sidebar & keys)
document.addEventListener('keydown', e => {
  if (!PR.numKeysAnswer || view !== 'chats' || e.metaKey || e.ctrlKey || e.altKey || !/^[1-3]$/.test(e.key)) return;
  const a = document.activeElement; if (a && a !== document.body && !(a === input && !input.value)) return;
  const card = [...$$('#log .card:not(.done)')].pop(); if (!card) return;
  const btn = card.classList.contains('perm') ? [card.querySelector('.yes'), card.querySelector('.al'), card.querySelector('.dn')][+e.key - 1] : card.querySelectorAll('.opt')[+e.key - 1];
  if (btn) { e.preventDefault(); btn.click(); }
});
async function sendNow() {
  let text = input.value.trim(); if (!text && !attached.length) return;
  if (attached.length) { text = (text || 'Look at these files.') + '\n\nFiles I attached:\n' + attached.map(f => '- ' + f.path).join('\n'); attached = []; renderFiles(); }
  input.value = ''; grow();
  if (S.current) { if (S.current.done) post('/api/done', { chatId: S.current.id, done: false }); await post('/api/send', { chatId: S.current.id, text }); }
  else {
    const r = await post('/api/new', { project: $('#project').value, model: $('#model').value, text });
    if (r.chat) openChat(r.chat.id);
  }
}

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
  gx = e.clientX; gy = e.clientY; if (glintRaf) return;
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
const ICON_SETS = {
  'For you': ['briefcase', 'rocket', 'music', 'heart', 'flame', 'star', 'bulb', 'home', 'money', 'people', 'camera', 'code'],
  Work: ['briefcase', 'chart', 'rocket', 'target', 'mail', 'calendar', 'shop', 'people', 'money', 'doc', 'flame', 'crown'],
  Life: ['heart', 'home', 'leaf', 'sun', 'plane', 'dumbbell', 'coffee', 'book', 'car', 'calendar', 'people', 'money'],
  Make: ['music', 'mic', 'camera', 'film', 'pen', 'brush', 'code', 'wrench', 'bulb', 'doc', 'grid', 'compass'],
  Play: ['game', 'star', 'ball', 'ticket', 'puzzle', 'plane', 'music', 'film', 'coffee', 'sun', 'car', 'heart'],
};
ICON_SETS.All = Object.keys(ICONS).filter(k => k !== 'q');
function newSection() {
  let tab = 'For you', icon = 'star';
  const card = modal(`<div class="mh"><h3>New section</h3><button class="mx" title="Close">×</button></div>
    <div class="nsprev"><span class="tile on nsi"></span><input class="sinput nsname" placeholder="Name it, like Clients or Fitness" maxlength="28"></div>
    <div class="nstabs">${Object.keys(ICON_SETS).map(t => `<button data-t="${t}">${t}</button>`).join('')}</div>
    <div class="nsgrid"></div>
    <label class="nsfold">Folder <select class="sel nsf"><option value="">A new folder for this section</option>${S.projects.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
    <p class="sub2 nsnote">Makes a Name folder in your HQ folder with a START.md and memory folder, so its chats remember things.</p>
    <div class="mbtns"><button class="mbtn nscancel">Cancel</button><button class="mbtn p nsadd" disabled>Add section</button></div>`, 'ns');
  const name = card.querySelector('.nsname'), add = card.querySelector('.nsadd'), fold = card.querySelector('.nsf');
  const draw = () => {
    card.querySelector('.nsi').innerHTML = ICONS[icon];
    card.querySelectorAll('.nstabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
    card.querySelector('.nsgrid').innerHTML = [...new Set(ICON_SETS[tab])].map(k => `<button class="${k === icon ? 'on' : ''}" data-i="${k}" data-tip="${k}">${ICONS[k]}</button>`).join('');
    card.querySelectorAll('.nsgrid button').forEach(b => b.onclick = () => { icon = b.dataset.i; draw(); });
    add.disabled = !name.value.trim();
    const n = name.value.trim().replace(/[^\w &'-]/g, '') || 'Name';
    card.querySelector('.nsnote').innerHTML = fold.value ? 'Chats in this section use that folder.' : `Makes ${esc(homeRoot())}/${esc(n)} with a START.md and memory folder, so its chats remember things.`;
  };
  card.querySelectorAll('.nstabs button').forEach(b => b.onclick = () => { tab = b.dataset.t; draw(); });
  name.oninput = draw; fold.onchange = draw;
  name.onkeydown = e => { if (e.key === 'Enter' && !add.disabled) add.click(); };
  card.querySelector('.mx').onclick = card.querySelector('.nscancel').onclick = closeModal;
  add.onclick = async () => {
    add.disabled = true; add.textContent = 'Adding…';
    const r = await post('/api/section/add', { name: name.value.trim(), icon, project: fold.value });
    if (r.error) { toast(r.error, 2500); add.disabled = false; add.textContent = 'Add section'; return; }
    S.sections = r.sections; if (r.projects) S.projects = r.projects;
    sec = r.id; store.set('hq.sec', sec); closeModal(); go(''); render(); toast(`${name.value.trim()} added`);
  };
  draw(); name.focus();
}
$('#new').onclick = newSection;

// ---------- first-run setup (a new install): from sign-in to talking with your CEO ----------
const SU = { st: null, signedIn: false, url: '', step: '', a: {}, plan: null, busy: false, tour: 0, mirror: 0 };
const SU_STEPS = ['signin', 'intro', 'dump', 'thin', 'level', 'claude', 'asks', 'name', 'plan', 'access', 'phone', 'tour', 'goal', 'done'];
const SU_DOTS = ['intro', 'known', 'dump', 'level', 'claude', 'asks', 'name', 'plan', 'bring', 'access', 'goal'];
const suSave = (answers, step) => post('/api/setup/save', { answers, step }).catch(() => {});
window.hqSetup = {
  onAuth(on) { if (on && SU.step === 'signin' && $('#setup') && !$('#setup').hidden) { SU.signedIn = true; SU.waiting = false; suGo('intro'); } },
  onSignin(url) { SU.url = url; if (SU.step === 'signin' && $('#setup') && !$('#setup').hidden) suShow(); },
  async check(h) {
    if (h?.home?.setupDone && SU.st?.doneAt) return;
    const r = await fetch('/api/setup').then(x => x.json()).catch(() => null); if (!r) return;
    if (r.home.setupDone && (r.state.doneAt || !r.state.answers || !Object.keys(r.state.answers).length)) return;  // older installs never see setup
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
    <div class="subtns"><span class="grow"></span>${SU.url ? `<a class="mbtn" href="${esc(SU.url)}" target="_blank">Open it again</a>` : ''}<button class="mbtn p" id="sugo">${SU.waiting ? 'Waiting for the sign-in…' : 'Sign in with Claude'}</button></div>
    ${SU.waiting ? `<p class="sunote">A Claude page opened in your browser. Log in, click Authorize, then come back here. This moves on by itself.</p>` : ''}`;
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
  if (q('#sugo')) q('#sugo').onclick = async () => { SU.waiting = true; suShow(); const r = await post('/api/setup/signin', {}); if (r.signedIn) { SU.signedIn = true; SU.waiting = false; suGo('intro'); } else { if (r.url) SU.url = r.url; suShow(); } };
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
  if (q('#sucopy')) q('#sucopy').onclick = async () => { try { await navigator.clipboard.writeText(SU.scan?.copyPrompt || ''); } catch { const t = document.createElement('textarea'); t.value = SU.scan?.copyPrompt || ''; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); } SU.copied = true; suShow(); };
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
function renderFiles() {
  const box = $('#files'); box.hidden = !attached.length;
  box.innerHTML = attached.map((f, i) => `<span class="fchip${f.up ? ' up' : ''}">${/^image\//.test(f.type) && f.url ? `<img src="${f.url}">` : '<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/></svg>'}<b>${esc(f.name)}</b><button data-rmf="${i}" title="Remove">×</button></span>`).join('');
  box.querySelectorAll('[data-rmf]').forEach(b => b.onclick = () => { attached.splice(+b.dataset.rmf, 1); renderFiles(); });
}
async function addFiles(list) {
  for (const file of list) {
    const f = { name: file.name, type: file.type, up: true, url: /^image\//.test(file.type) ? URL.createObjectURL(file) : '' };
    attached.push(f); renderFiles();
    try {
      const r = await fetch('/api/upload?name=' + encodeURIComponent(file.name), { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/octet-stream' }, body: file }).then(x => x.json());
      if (r.path) { f.path = r.path; f.up = false; } else { attached = attached.filter(x => x !== f); toast(r.error || 'That file did not upload'); }
    } catch { attached = attached.filter(x => x !== f); toast('That file did not upload'); }
    renderFiles();
  }
}
$('#plus').onclick = () => $('#filepick').click();
$('#filepick').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
$('#composer').addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); $('#composer').classList.add('drop'); } });
$('#composer').addEventListener('dragleave', () => $('#composer').classList.remove('drop'));
$('#composer').addEventListener('drop', e => { $('#composer').classList.remove('drop'); if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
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

// ---------- voice in (live dictation in the Mac app, whisper elsewhere; Haiku tidies take-backs) ----------
let dict = null, recClock = 0;
let lastBar = 3;
function bar(v) { const bars = $('#bars'), i = document.createElement('i'); lastBar = lastBar * .45 + Math.max(3, Math.min(22, v)) * .55; i.style.height = lastBar.toFixed(1) + 'px'; bars.appendChild(i); while (bars.children.length > 90) bars.firstChild.remove(); }
function recUI(on) {
  $('#rec').hidden = !on; $('#mic').classList.toggle('rec', on);
  clearInterval(recClock); recClock = 0;
  if (on) { $('#bars').innerHTML = ''; lastBar = 3; }
}
async function tidy(prefix, raw) {
  if (!raw.trim()) return;
  input.value = prefix + raw; grow();
  if (ST?.settings?.tidyDictation === false) { input.focus(); return; }
  const shown = input.value;
  $('#mic').classList.add('busy'); $('#state').textContent = 'Tidying what you said…';
  try { const r = await post('/api/cleanup', { text: raw }); if (r.text && input.value === shown) { input.value = prefix + r.text; grow(); } }
  finally { $('#mic').classList.remove('busy'); renderHead(); input.focus(); }
}
const dictWords = () => [...new Set([S.home?.owner, ...(S.home?.words || []), 'HQ', 'Claude', ...S.projects.map(p => p.name), ...S.sections.map(x => x.name), ...S.chats.filter(c => c.seat).map(c => clean(c.title))])].slice(0, 100);
window.hqDict = {
  started() {},
  // live words as he speaks; if Apple's engine restarts after a pause, keep what came before
  recfile(f) { if (!dict) return; dict.file = f; clearInterval(recClock); recClock = setInterval(liveWhisper, 900); },
  partial(t) {
    if (!dict) return;
    if (dict.wtext) { dict.last = t; return; }
    const last = dict.last || '';
    if (last && t.length < last.length * 0.5 && !t.startsWith(last.slice(0, 12))) dict.base = (dict.base || '') + last + ' ';
    dict.last = t; input.value = dict.prefix + (dict.base || '') + t; grow(); input.scrollTop = 1e9;
  },
  level(v) { if (dict) bar(v * 60); },
  recorded(file) { if (dict) dict.file = file; },
  // the final text comes from whisper on the saved audio (more accurate); Apple's words are the fallback
  async final(t) {
    const d = dict; dict = null; recUI(false); if (!d) return;
    let text = d.wtext || (d.base || '') + (t || d.last || '');
    input.value = d.prefix + text; grow();
    if (d.file) {
      $('#mic').classList.add('busy'); $('#state').textContent = 'Getting every word…';
      while (d.wbusy) await new Promise(r => setTimeout(r, 50));
      try { const r = await post('/api/transcribe-file', { file: d.file, words: dictWords() }); if (r.text) text = r.text; } catch {}
    }
    $('#mic').classList.remove('busy'); tidy(d.prefix, text);
  },
  error(msg) { const d = dict; dict = null; recUI(false); $('#mic').classList.remove('busy'); if (d) input.value = d.prefix.trimEnd(); if (msg) alert(msg); },
};
async function liveWhisper() {
  const d = dict; if (!d?.native || !d.file || d.wbusy) return;
  d.wbusy = true;
  try {
    const r = await post('/api/transcribe-file', { file: d.file, live: 1, words: dictWords() });
    if (dict === d && r.text) { d.wtext = r.text; input.value = d.prefix + r.text; grow(); input.scrollTop = 1e9; }
  } catch {} finally { d.wbusy = false; }
}
let rec = null;
function micDown() {
  window.speechSynthesis?.cancel();
  if (dict) {
    if (dict.native) { window.webkit.messageHandlers.hq.postMessage({ cmd: 'dictStop' }); $('#mic').classList.add('busy'); } else stopRec();
    return;
  }
  if (native) { dict = { native: true, prefix: input.value.trim() ? input.value.trimEnd() + ' ' : '' }; recUI(true); window.webkit.messageHandlers.hq.postMessage({ cmd: 'dictStart', words: dictWords() }); }
  else startRec();
}
async function startRec() {
  dict = { native: false, prefix: input.value.trim() ? input.value.trimEnd() + ' ' : '' };
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { dict = null; alert('HQ needs microphone access. Allow it in System Settings > Privacy & Security > Microphone.'); return; }
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(m => window.MediaRecorder?.isTypeSupported?.(m)) || '';
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = []; mr.ondataavailable = e => e.data.size && chunks.push(e.data);
  const ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 512;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Uint8Array(an.fftSize);
  rec = { mr, stream, ctx, chunks, raf: 0 };
  recUI(true);
  const tick = () => { an.getByteTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v - 128)); bar(p / 2.2); rec && (rec.raf = requestAnimationFrame(tick)); };
  tick(); mr.start(250);
  // live words: every 2.5s whisper reads what has been said so far (no tidy), shown in the box
  rec.live = setInterval(async () => {
    if (!rec || rec.liveBusy || !rec.chunks.length) return;
    rec.liveBusy = true; const me = rec;
    try {
      const blob = new Blob(me.chunks, { type: me.mr.mimeType || 'audio/webm' });
      const r = await fetch('/api/transcribe?quick=1', { method: 'POST', headers: { 'x-hq': '1', 'content-type': blob.type }, body: blob }).then(x => x.json());
      if (rec === me && dict && r.text) { input.value = dict.prefix + r.text; grow(); input.scrollTop = 1e9; }
    } catch {} finally { me.liveBusy = false; }
  }, 2500);
}
async function stopRec() {
  const r = rec, d = dict; rec = null; dict = null; if (!r) return;
  cancelAnimationFrame(r.raf); clearInterval(r.live);
  await new Promise(res => { r.mr.onstop = res; r.mr.stop(); });
  r.stream.getTracks().forEach(t => t.stop()); r.ctx.close();
  recUI(false); $('#mic').classList.add('busy');
  try {
    const blob = new Blob(r.chunks, { type: r.mr.mimeType || 'audio/webm' });
    const res = await fetch('/api/transcribe', { method: 'POST', headers: { 'x-hq': '1', 'content-type': blob.type }, body: blob }).then(x => x.json());
    if (res.error) { alert(res.error); if (d) input.value = d.prefix.trimEnd(); } else if (res.text) { input.value = (d?.prefix || '') + res.text; grow(); input.focus(); }
  } finally { $('#mic').classList.remove('busy'); }
}
$('#mic').onclick = micDown;

// ---------- voice out ----------
let speakOn = false;
const setSpeak = (on, quiet) => { speakOn = on; if (!quiet && PR.voiceReplies !== on) post('/api/settings', { voiceReplies: on }).then(r => { if (r.settings) PR = r.settings; }); $('#speak').classList.toggle('on', on); $('#speak').title = on ? 'Voice replies on' : 'Voice replies off'; if (!on) window.speechSynthesis?.cancel(); };
function speak(text) {
  if (!speakOn || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(String(text).replace(/```[\s\S]*?```/g, ' code block ').replace(/[#*_`>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'));
  const v = speechSynthesis.getVoices();
  u.voice = v.find(x => /Ava|Zoe|Evan|Samantha/.test(x.name) && /Premium|Enhanced/.test(x.name)) || v.find(x => /Samantha|Ava/.test(x.name)) || null;
  u.rate = 1.05; speechSynthesis.speak(u);
}
$('#speak').onclick = () => setSpeak(!speakOn);
setSpeak(speakOn, true);

// ---------- wiring ----------
const newChat = () => { if (PR.newChatSection && PR.newChatSection !== 'current' && S.sections.some(x => x.id === PR.newChatSection)) { sec = PR.newChatSection; store.set('hq.sec', sec); } go(''); $('#app').classList.remove('menu'); };
$('#new2').onclick = newChat;
$('#send').onclick = sendNow;
$('#stop').onclick = () => S.current && post('/api/stop', { chatId: S.current.id });
$('#menu').onclick = () => $('#app').classList.toggle('menu');
$('#project').onchange = e => store.set('hq.project', e.target.value);
$('#effort').onchange = e => { if (S.current) post('/api/model', { chatId: S.current.id, effort: e.target.value }).then(() => toast('Effort set. It applies from the next message.')); };
$('#pin').onclick = () => S.current && post('/api/pin', { chatId: S.current.id, pinned: !S.current.pinned });
$('#model').onchange = e => { store.set('hq.model', e.target.value); if (S.current) post('/api/model', { chatId: S.current.id, model: e.target.value }); };
$('#search').oninput = e => { search = e.target.value.trim(); renderSide(); };
$('#psearch').oninput = e => { psearch = e.target.value.trim(); renderPages(); };
$('#searchbtn').onclick = () => { const s = $('#search'); s.hidden = !s.hidden; if (!s.hidden) s.focus(); else { s.value = ''; search = ''; renderSide(); } };
$('#ceobtn').onclick = () => { const c = ceoChat(); if (c) openChat(c.id); };
$('#readall').onclick = () => { const s = secOf(sec); for (const c of S.chats) if (secProjects(s).includes(c.project) || c === ceoChat()) seen[c.id] = Date.now(); saveSeen(); renderSide(); };
$('#secname').onclick = () => { const i = S.sections.findIndex(s => s.id === sec); sec = S.sections[(i + 1) % S.sections.length].id; store.set('hq.sec', sec); render(); };
$('#prod').onclick = openProduct;
$('#tdec').onclick = () => go('#/decisions');
$('#archall').onclick = () => {
  const s = secOf(sec), done = S.chats.filter(c => s && secProjects(s).includes(c.project) && c.done && c !== ceoChat());
  if (!done.length) return;
  modal(`<h3>Archive ${done.length} done chat${done.length === 1 ? '' : 's'}?</h3><p class="sub2">They move to Archived at the bottom of the list. You can bring any of them back.</p><div class="mbtns"><button class="mbtn" data-close>Cancel</button><button class="mbtn p" id="archgo">Archive</button></div>`).querySelector('[data-close]').onclick = closeModal;
  $('#archgo').onclick = async () => { closeModal(); for (const c of done) await post('/api/archive', { chatId: c.id }); };
};
$$('#rail .rb[data-view]').forEach(b => b.onclick = () => (pageOpen?.id === 'product' && (pageOpen = null, renderPageView()), go(b.dataset.view === 'chats' ? (S.current ? '#/c/' + S.current.id : '') : '#/' + b.dataset.view)));
$('#tmenu').onclick = e => { e.stopPropagation(); if (S.current) chatMenu(e.currentTarget); };
$('#tfolder').onclick = () => S.current && post('/api/reveal', { what: 'folder', chatId: S.current.id });
function chatMenu(btn) {
  if (S.current) { const r = btn.getBoundingClientRect(); return chatCtx(S.chats.find(x => x.id === S.current.id) || S.current, r.left, r.bottom + 6); }
  closePick(); const c = S.current, r = btn.getBoundingClientRect(), m = document.createElement('div'); m.id = 'pick'; m.className = 'down';
  const items = [['rename', 'Rename'], ['pin', c.pinned ? 'Unpin' : 'Pin to the top'], ['done', c.done ? 'Undo done' : 'Mark done'], ['folder', 'Open its folder'], ['archive', 'Archive']];
  m.innerHTML = `<div class="pkh">Chat</div>` + items.map(([k, n]) => `<button class="pki" data-k="${k}"><span>${n}</span></button>`).join('');
  document.body.appendChild(m); m.style.left = Math.min(r.left, innerWidth - 240) + 'px'; m.style.top = (r.bottom + 6) + 'px'; m.style.width = '220px';
  requestAnimationFrame(() => m.classList.add('show'));
  m.onclick = e => { const b = e.target.closest('.pki'); if (!b) return; closePick(); const k = b.dataset.k;
    if (k === 'rename') $('#title').ondblclick();
    if (k === 'pin') post('/api/pin', { chatId: c.id, pinned: !c.pinned });
    if (k === 'done') post('/api/done', { chatId: c.id, done: !c.done });
    if (k === 'folder') post('/api/reveal', { what: 'folder', chatId: c.id });
    if (k === 'archive') post('/api/archive', { chatId: c.id }).then(() => go(''));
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
function chatCtx(c, x, y) {
  ctxClose(); closePick();
  const m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctxm';
  const it = (k, icon, label, sub) => `<button class="cxi" data-k="${k}">${MI[icon]}<span>${label}</span>${sub ? '<em>›</em>' : ''}</button>`;
  m.innerHTML = `<div class="cxh"><span class="cxb">${MI.chat}</span><b>${esc(chatName(c).toUpperCase())}</b></div>
    ${it('open', 'open', 'Open')}${it('info', 'info', 'Chat details')}<div class="cxs"></div>
    ${it('rename', 'rename', 'Rename')}${it('move', 'move', 'Move to folder', 1)}${it('under', 'under', 'Put under another chat', 1)}<div class="cxs"></div>
    ${it('pin', 'pin', c.pinned ? 'Unpin' : 'Pin to the top')}${it('done', 'done', c.done ? 'Undo done' : 'Mark done')}${it('unread', 'unread', 'Mark unread')}${it('folder', 'folder', 'Open its folder')}<div class="cxs"></div>
    ${it('archive', 'archive', 'Archive')}`;
  ctxPlace(m, x, y);
  m.addEventListener('mouseover', e => { const b = e.target.closest('.cxi'); if (!b) return; if (b.dataset.k === 'move' || b.dataset.k === 'under') ctxSub(c, b); else if (!e.target.closest('#ctx2')) $('#ctx2')?.remove(); });
  m.onclick = async e => {
    const b = e.target.closest('.cxi'); if (!b) return; const k = b.dataset.k;
    if (k === 'move' || k === 'under') return ctxSub(c, b);
    ctxClose();
    if (k === 'open') openChat(c.id);
    if (k === 'info') chatDetails(c.id);
    if (k === 'rename') { const t = prompt('Rename chat', clean(c.title)); if (t && t.trim()) post('/api/rename', { chatId: c.id, title: t.trim() }); }
    if (k === 'pin') post('/api/pin', { chatId: c.id, pinned: !c.pinned });
    if (k === 'done') post('/api/done', { chatId: c.id, done: !c.done });
    if (k === 'unread') { seen[c.id] = 0; saveSeen(); if (S.current?.id === c.id) go(''); renderSide(); }
    if (k === 'folder') post('/api/reveal', { what: 'folder', chatId: c.id });
    if (k === 'archive') { await post('/api/archive', { chatId: c.id }); if (S.current?.id === c.id) go(''); }
  };
}
function ctxSub(c, btn) {
  $('#ctx2')?.remove();
  const m = document.createElement('div'); m.id = 'ctx2'; m.className = 'ctxm sub';
  if (btn.dataset.k === 'move') {
    const shown = new Set();
    m.innerHTML = `<div class="cxl">MOVE TO</div>` + S.sections.map(s => {
      const rows = s.folders.filter(f => !shown.has(f.project) && (shown.add(f.project), true)).map(f => `<button class="cxi" data-p="${esc(f.project)}">${ICONS[f.icon || FOLDER_LOOK[f.project]?.[0]] || MI.folder}<span>${esc(f.name)}</span>${c.project === f.project ? '<i>✓</i>' : ''}</button>`).join('');
      return rows ? `<div class="cxl">${esc(s.name.toUpperCase())}</div>${rows}` : '';
    }).join('');
    m.onclick = async e => { const b = e.target.closest('[data-p]'); if (!b) return; ctxClose(); if (b.dataset.p !== c.project) { const r = await post('/api/move', { chatId: c.id, project: b.dataset.p }); if (r?.error) alert(r.error); } };
  } else {
    const s = secOf(sec), mine = namesOf(c);
    const pool = S.chats.filter(x => x.id !== c.id && (!s || secProjects(s).includes(x.project)) && !(x.reportsTo && mine.includes(x.reportsTo.toLowerCase())));
    const boss = c.reportsTo?.toLowerCase();
    m.innerHTML = `<div class="cxl">PUT UNDER</div><button class="cxi" data-c="">${MI.under}<span>No one (top of its folder)</span>${!boss ? '<i>✓</i>' : ''}</button><div class="cxs"></div>` +
      pool.slice(0, 40).map(x => `<button class="cxi" data-c="${esc(x.id)}">${MI.chat}<span>${esc(chatName(x))}</span>${boss && namesOf(x).includes(boss) ? '<i>✓</i>' : ''}</button>`).join('');
    m.onclick = async e => { const b = e.target.closest('[data-c]'); if (!b) return; ctxClose(); await post('/api/parent', { chatId: c.id, parentId: b.dataset.c }); };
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
// right-click: HQ's menu on a chat; text boxes and selected text keep the Mac's own menu (copy, paste, spelling)
document.addEventListener('contextmenu', e => {
  const t = e.target;
  if (t.closest('input, textarea, [contenteditable=""], [contenteditable="true"]')) return;
  if (String(getSelection() || '').trim()) return;
  e.preventDefault();
  const r = t.closest('[data-chat]'); const c = r && S.chats.find(x => x.id === r.dataset.chat);
  if (c) chatCtx(c, e.clientX, e.clientY);
  else ctxClose();
});

// ---------- chat details (like a seat page) ----------
const fmtK = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n || 0);
const fullDate = t => t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: H12() }) : '';
async function chatDetails(id) {
  const d = await post('/api/chatinfo', { chatId: id }); if (!d || d.error) return;
  const c = S.chats.find(x => x.id === id) || d;
  const look = FOLDER_LOOK[d.project] || [];
  const row2 = (icon, label, sub, right, attrs = '') => `<div class="cdr"${attrs}><span class="cdi">${icon}</span><div class="cdt"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</div><span class="cdv">${right || ''}</span></div>`;
  const now = d.waiting ? 'Waiting on you' : d.status !== 'idle' ? (d.status === 'queued' ? 'Queued' : 'Working') : d.done ? 'Done' : 'Idle';
  const html = `<div class="cdhead"><span class="cdav" style="--fc:${look[1] || '#8c96a0'}">${ICONS[look[0]] || MI.chat}</span>
      <div><h2>${esc(chatName(c).toUpperCase())}</h2><p>${d.reportsTo ? 'reports to ' + esc(d.reportsTo) : 'top of ' + esc(d.folderName)}${d.role ? ' · ' + esc(d.role) : ''}</p></div>
      <button class="sbtn p" data-a="open">Open chat</button></div>
    ${d.lastWord ? `<p class="cdlast">${esc(d.lastWord)}</p>` : ''}
    <h3>NOW</h3><div class="cdg">${row2(MI.chat, now, d.blocked ? esc(d.blocked) : '', ago(d.updatedAt) + ' ago')}${row2(MI.folder, esc(d.folderName), esc(d.cwd.replace(/^\/Users\/[^/]+/, '~')), '›', ' data-a="folder"')}</div>
    ${d.team.length ? `<h3>REPORTS TO IT</h3><div class="cdg">${d.team.map(x => row2(MI.under, esc(clean(x.title)), '', '›', ` data-open="${esc(x.id)}"`)).join('')}</div>` : ''}
    <h3>RULES IT FOLLOWS <em>top to bottom · lower ones win</em></h3><div class="cdg">${d.rules.length ? d.rules.map((r, i) => row2(MI.info, esc(r.scope), esc(r.file.replace(/^\/Users\/[^/]+/, '~')), `${r.lines} lines ›`, ` data-rule="${i}"`)).join('') : '<div class="cdr"><div class="cdt"><span>No instruction files found.</span></div></div>'}</div>
    <h3>MORE</h3><div class="cdg">${row2(MI.open, 'Model', '', esc((d.model || '').replace(/^claude-/, '')) + (d.effort ? ' · ' + esc(d.effort) : ''))}${d.lastUsage ? row2(MI.info, 'Size of its last turn', 'what it reads before your next word', fmtK(d.lastUsage.in) + ' tokens') : ''}${row2(MI.pin, 'Started', '', fullDate(d.createdAt))}${d.sessionId ? row2(MI.info, 'Session', '', `<code>${esc(d.sessionId.slice(0, 8))}</code>`) : ''}</div>`;
  const card = modal(html, 'wide cdet');
  card.querySelector('[data-a=open]').onclick = () => { closeModal(); openChat(id); };
  card.querySelectorAll('[data-a=folder]').forEach(b => b.onclick = () => post('/api/reveal', { what: 'folder', chatId: id }));
  card.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { closeModal(); openChat(b.dataset.open); });
  card.querySelectorAll('[data-rule]').forEach(b => b.onclick = () => post('/api/chatinfo/open', { chatId: id, i: b.dataset.rule }));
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
    body = list.map(x => `<div class="sk"><div class="skm"><div class="skn">${esc(x.name)} <span class="src">${esc(x.source)}</span></div><div class="skd">${esc(short(x.description, 220))}</div></div><div class="sku">${x.uses ? `${x.uses} use${x.uses > 1 ? 's' : ''}` : 'not used yet'}</div><label class="tg"><input type="checkbox" data-skill="${esc(x.name)}" ${x.on ? 'checked' : ''}><i></i></label></div>`).join('');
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
  el.querySelectorAll('[data-skill]').forEach(c => c.onchange = async () => { const r = await post('/api/skill', { name: c.dataset.skill, on: c.checked }); if (r.error) { alert(r.error); c.checked = !c.checked; } else { const x = SK.skills.find(x => x.name === c.dataset.skill); if (x) x.on = c.checked; } });
}

// ---------- apps: everything the owner has built, at a glance ----------
let AP = null, apFilter = store.get('hq.apfilter') || 'all', apQ = '';
async function loadApps(fresh) { AP = await fetch('/api/apps' + (fresh ? '?fresh=1' : '')).then(r => r.json()).catch(() => null); renderApps(); }
function renderApps() {
  const el = $('#apps'); if (!AP) { el.innerHTML = '<p class="sub2">Finding your apps…</p>'; return; }
  const areaName = id => AP.areas.find(a => a.id === id)?.name || 'Other';
  const q = apQ.toLowerCase();
  const vis = AP.apps.filter(a => !a.hidden), hid = AP.apps.filter(a => a.hidden);
  const inF = a => apFilter === 'all' || (apFilter === 'pinned' ? a.pinned : apFilter === 'other' ? !a.area : a.area === apFilter);
  const list = (apFilter === 'hidden' ? hid : vis.filter(inF)).filter(a => !q || `${a.name} ${a.from || ''} ${a.path || ''} ${areaName(a.area)}`.toLowerCase().includes(q));
  const used = [...new Set(vis.map(a => a.area))].sort((x, y) => (x ? 0 : 1) - (y ? 0 : 1) || areaName(x).localeCompare(areaName(y)));
  const chip = (id, name, n) => `<button class="pill apf ${apFilter === id ? 'on' : ''}" data-apf="${esc(id)}">${esc(name)} <span>${n}</span></button>`;
  const hue = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const ini = n => esc(n.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '•');
  const meta = a => a.kind === 'local' ? (a.running ? '<span class="apon">● Running</span>' : a.launcher ? '<span class="apoff">○ Not running · opens it</span>' : '<span class="apoff">○ Not running</span>')
    : a.kind === 'claude' ? `claude.ai${a.at ? ' · ' + dayWord(a.at) : ''}` : esc(String(a.url || '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0]);
  const card = a => {
    const th = a.thumb && (a.kind !== 'local' || a.running) ? `<img src="${esc(a.thumb)}" alt="" loading="lazy">` : `<span class="apini" style="--h:${hue(a.name)}">${ini(a.name)}</span>`;
    return `<button class="pcard apcard" data-apid="${esc(a.id)}" style="--k:hsl(${hue(a.area || a.name)} 60% 55%)"><div class="th">${th}<span class="apkind">${a.kind === 'local' ? 'On this Mac' : a.kind === 'claude' ? 'claude.ai' : 'Link'}</span></div>
      <div class="bd"><div class="pt">${a.pinned ? '★ ' : ''}${esc(a.name)}</div><div class="pm">${esc(areaName(a.area))} · ${meta(a)}</div></div>
      ${apFilter === 'hidden' ? '<span class="unhide" data-apa="unhide">Bring back</span>' : `<span class="apacts"><span data-apa="pin" title="${a.pinned ? 'Unpin' : 'Pin to the top'}">${a.pinned ? '★' : '☆'}</span><span data-apa="rename" title="Rename">✎</span>${a.kind === 'local' ? '<span data-apa="folder" title="Open its folder">📁</span>' : ''}<span data-apa="hide" title="Hide">×</span></span>`}</button>`;
  };
  const sec = (name, l, tip) => l.length ? `<h3 class="aph">${name} <span>${l.length}</span>${tip ? `<em>${tip}</em>` : ''}</h3><div class="pgrid">${l.map(card).join('')}</div>` : '';
  const loc = list.filter(a => a.kind === 'local'), cl = list.filter(a => a.kind === 'claude'), web = list.filter(a => a.kind === 'web');
  el.innerHTML = `<div class="skhead"><h2>YOUR APPS<small>Everything you've built, in one place</small></h2><div class="aptop"><input id="apq" placeholder="Search apps" value="${esc(apQ)}" autocomplete="off"><button class="pill" id="apref">Refresh</button></div></div>
    <div class="apfs">${chip('all', 'All', vis.length)}${vis.some(a => a.pinned) ? chip('pinned', '★ Pinned', vis.filter(a => a.pinned).length) : ''}${used.map(id => chip(id || 'other', areaName(id), vis.filter(a => a.area === id).length)).join('')}${hid.length ? chip('hidden', 'Hidden', hid.length) : ''}</div>
    ${list.length ? sec('ON THIS MAC', loc, 'Apps that run on your Mac. Click one: HQ starts it if it isn\'t running.') + sec('CLAUDE.AI PAGES', cl, 'Artifacts and dashboards. They open in your browser.') + sec('LINKS', web)
      : `<div class="tempty"><b>${apFilter === 'hidden' ? 'Nothing hidden.' : q ? 'No apps match.' : 'No apps here yet.'}</b><p>HQ finds claude.ai pages your chats made and apps on your Mac with a "Start …" launcher. Add anything else below.</p></div>`}
    <div class="tcard apadd"><h4>+ ADD ONE</h4><div class="trow"><input id="apadd" placeholder="Paste a claude.ai link, any link, or a folder path" autocomplete="off"><button class="sbtn" id="apaddb">Add</button></div>
      <p class="sub2">Pages made in claude.ai chats (not Claude Code) aren't on this Mac, so paste their links here once. Chats add new apps themselves when they build one.</p></div>`;
  const qs = s => el.querySelector(s);
  qs('#apq').oninput = e => { apQ = e.target.value; const pos = e.target.selectionStart; renderApps(); const i = $('#apq'); i.focus(); i.setSelectionRange(pos, pos); };
  qs('#apref').onclick = () => { toast('Looking again…', 1500); loadApps(true); };
  el.querySelectorAll('[data-apf]').forEach(b => b.onclick = () => { apFilter = b.dataset.apf; store.set('hq.apfilter', apFilter); renderApps(); });
  const add = async () => { const v = qs('#apadd').value.trim(); if (!v) return; const r = await post('/api/apps', { op: 'add', text: v }); if (r.error) return toast(r.error, 3000); toast(`Added ${r.app.name}`, 2000); loadApps(); };
  qs('#apaddb').onclick = add; qs('#apadd').onkeydown = e => { if (e.key === 'Enter') add(); };
  el.querySelectorAll('.apcard').forEach(b => b.onclick = async e => {
    const a = AP.apps.find(x => x.id === b.dataset.apid); if (!a) return;
    const act = e.target.closest('[data-apa]')?.dataset.apa;
    if (act === 'pin') { await post('/api/apps', { op: 'pin', id: a.id, on: !a.pinned }); return loadApps(); }
    if (act === 'hide') { await post('/api/apps', { op: 'hide', id: a.id }); toast('Hidden. The Hidden filter brings it back.', 2500); return loadApps(); }
    if (act === 'unhide') { await post('/api/apps', { op: 'hide', id: a.id, on: false }); return loadApps(); }
    if (act === 'rename') { const v = prompt('Name it', a.name); if (v === null) return; await post('/api/apps', { op: 'rename', id: a.id, name: v }); return loadApps(); }
    if (act === 'folder') { await post('/api/apps', { op: 'folder', id: a.id }); return; }
    if (a.kind !== 'local') { post('/api/apps', { op: 'used', id: a.id }); if (onMac) await post('/api/openurl', { url: a.url }); else window.open(a.url, '_blank', 'noopener'); return; }
    if (!onMac) return toast('Mac apps open on the Mac itself.', 2500);
    if (!a.running) toast(a.launcher ? `Starting ${a.name}…` : `${a.name} isn't running. Opening its folder.`, 3000);
    const r = await post('/api/apps', { op: 'start', id: a.id });
    if (r.error) return toast(r.error, 3000);
    if (r.url) await post('/api/openurl', { url: r.url });
    if (r.slow) toast('Still starting. Give it a few seconds, then reload the page.', 4000);
    loadApps();
  });
  if (native) for (const a of list.filter(x => x.needThumb && x.url && (x.kind !== 'local' || x.running))) askThumbs([a]);
}

// ---------- tools: the apps, sites, folders and files you work in ----------
let TO = null;
async function loadTools() { TO = await fetch('/api/tools').then(r => r.json()).catch(() => null); renderTools(); }
function renderTools() {
  const el = $('#tools'); if (!TO) { el.innerHTML = '<p class="sub2">Loading…</p>'; return; }
  const T = TO.tools, ready = T.filter(t => t.status === 'ready'), ask = T.filter(t => t.status === 'ask'), miss = T.filter(t => t.status === 'missing');
  const ini = n => esc(n.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '•');
  const ico = t => t.kind === 'app' ? '▭' : t.kind === 'folder' ? '📁' : t.kind === 'file' ? '📄' : '🌐';
  const st = t => ({ ready: '<span class="tst ok">● Ready</span>', ask: `<button class="tst ask" data-tallow="${esc(t.id)}" title="Let chats use it without asking">○ Ask first · Allow</button>`, missing: '<span class="tst bad">● Not found</span>' })[t.status];
  const row = t => `<div class="tool" data-tid="${esc(t.id)}"><span class="tini">${ini(t.name)}</span><div class="tmain"><div class="tname">${esc(t.name)}</div><div class="tnote" data-tnote="${esc(t.id)}" title="Click to edit what it's for">${esc(t.note || (t.addedAt ? 'Added ' + dayWord(t.addedAt).toLowerCase() : 'Add a note'))}</div></div>
    <div class="thow">${ico(t)} ${esc(t.how)}${t.url ? ` <a href="#" data-turl="${esc(t.url)}">open</a>` : ''}</div>${st(t)}<button class="tx" data-trm="${esc(t.id)}" title="Remove">×</button></div>`;
  const grp = (name, l, tip) => l.length ? `<div class="tgrp"><h3>${name} <span>${l.length}</span>${tip ? `<em>${tip}</em>` : ''}</h3>${l.map(row).join('')}</div>` : '';
  const pct = T.length ? Math.round(ready.length / T.length * 100) : 0;
  el.innerHTML = `<div class="skhead"><h2>YOUR TOOLS<small>What you work in, and how your chats reach each one</small></h2><button class="pill" id="tref">Refresh</button></div>
    <div class="tcols"><div class="tleft">
      ${T.length ? grp('READY', ready) + grp('ASK FIRST', ask, 'A chat asks you the first time it needs one.') + grp('NOT FOUND', miss, 'Moved or deleted. Remove it or add it again.')
        : '<div class="tempty"><b>No tools yet.</b><p>Add the apps, sites and folders you work in. Every chat sees this list, so it knows to open Final Cut instead of guessing, or to use your Instagram in Chrome.</p></div>'}
    </div><div class="tright">
      ${T.length ? `<div class="tmeter"><b>${ready.length} OF ${T.length}</b> ready<i><u style="width:${pct}%"></u></i></div>` : ''}
      <div class="tcard"><h4>+ ADD ONE</h4><div class="trow"><input id="tadd" placeholder="A tool, site or app" autocomplete="off"><button class="sbtn" id="taddb">Add</button></div>
        ${isPhone() ? '' : '<div class="trow"><button class="pill" id="tfold">📁 A folder</button><button class="pill" id="tfile">📄 A file</button></div>'}
        ${TO.suggestions.length ? `<p class="sub2">On your Mac:</p><div class="tsug">${TO.suggestions.map(n => `<button class="pill" data-tsug="${esc(n)}">+ ${esc(n)}</button>`).join('')}</div>` : ''}
        ${ask.length && !TO.chrome ? '<p class="sub2 red">Sites need <a href="#/settings/permissions">Use Chrome</a> turned on in Settings.</p>' : ''}</div>
      <div class="tcard"><h4>WHAT EVERY CHAT READS</h4><p class="sub2">Chats use these first, and ask you with a card when one isn't ready.</p>
        <ul class="tread">${T.map(t => `<li><b>${esc(t.name)}</b> · ${esc(t.how[0].toLowerCase() + t.how.slice(1))} · <span class="${t.status === 'ready' ? 'ok' : t.status === 'ask' ? 'ask' : 'bad'}">${t.status === 'ready' ? 'ready' : t.status === 'ask' ? 'ask first' : 'not found'}</span></li>`).join('') || '<li class="sub2">Nothing yet.</li>'}</ul>
        <p class="sub2">Names and places only: never a password or a key. Keys go in <a href="#/settings/apikeys">Settings › API Keys</a>. Folders you add here open up to every chat.</p></div>
    </div></div>`;
  const q = s => el.querySelector(s), qa = s => el.querySelectorAll(s);
  const done = (r, msg) => { if (r.error) { toast(r.error, 3000); return false; } if (msg) toast(msg, 2200); loadTools(); return true; };
  const add = async text => { if (!text.trim()) return; const r = await post('/api/tools', { op: 'add', text }); done(r, r.tool && `Added ${r.tool.name}: ${r.tool.how.toLowerCase()}`); };
  q('#tref').onclick = loadTools;
  q('#taddb').onclick = () => add(q('#tadd').value);
  q('#tadd').onkeydown = e => { if (e.key === 'Enter') add(e.target.value); };
  qa('[data-tsug]').forEach(b => b.onclick = () => add(b.dataset.tsug));
  [['#tfold', 'folder'], ['#tfile', 'file']].forEach(([id, kind]) => q(id) && (q(id).onclick = async () => { toast('Pick it in the window that opened…', 4000); const r = await post('/api/tools', { op: 'pick', kind }); if (r.error === 'Nothing picked.') return; done(r, r.tool && `Added ${r.tool.name}`); }));
  qa('[data-tallow]').forEach(b => b.onclick = async () => done(await post('/api/tools', { op: 'allow', id: b.dataset.tallow }), 'Chats can use it now without asking.'));
  qa('[data-trm]').forEach(b => b.onclick = async () => { const t = T.find(x => x.id === b.dataset.trm); if (!confirm(`Take ${t?.name} off your tools? Chats stop seeing it.`)) return; done(await post('/api/tools', { op: 'remove', id: b.dataset.trm })); });
  qa('[data-turl]').forEach(a => a.onclick = e => { e.preventDefault(); post('/api/openurl', { url: a.dataset.turl }); });
  qa('[data-tnote]').forEach(n => n.onclick = async () => { const t = T.find(x => x.id === n.dataset.tnote); const v = prompt(`What is ${t.name} for?`, t.note || ''); if (v === null) return; done(await post('/api/tools', { op: 'note', id: t.id, note: v })); });
}

// ---------- settings ----------
// Every control here saves one setting (data-k) and the server or this window acts on it. Nothing is just for show.
let ST = null, setPane = 'goal', setQ = '';
const PANES = [
  ['WORK', [['goal', 'Goal', '◎', '#ff8a3d', 'goal focus target past section'], ['accounts', 'Claude accounts', '👤', '#5b8cff', 'account plan login'], ['chats', 'Chats', '💬', '#3cc5f7', 'archive squeeze compact folder sort queue message'],
    ['models', 'Models', '✦', '#b18cff', 'model opus sonnet haiku fable effort fast fallback helper thinking style language memory git'], ['usage', 'Usage & limits', '◔', '#3ddc84', 'usage limit warn running cap ring'],
    ['business', 'Your business', '▣', '#f5b343', 'business voice hours north star focus bottleneck sections'], ['team', 'Team & seats', '👥', '#ff7ab6', 'team seats org chart owners'],
    ['permissions', 'Permissions & tools', '⛨', '#ff5257', 'permissions access stops money sending posting deleting tools browser pages files folders rules'], ['apikeys', 'API Keys', '🔑', '#ffad5c', 'api keys keychain'],
    ['skillsl', 'Skills', '⧉', '#4ade80', 'skills new wait yes'], ['rules', 'Rules check-up', '✓', '#2b7fd8', 'rules claude.md check monthly']]],
  ['YOU', [['info', 'Information', 'ℹ︎', '#5b8cff', 'profile name phone email address business ein'], ['notify', 'Notifications', '🔔', '#ff5257', 'notifications banner quiet hours buzz recap'],
    ['look', 'Look', '◐', '#b18cff', 'look mode light dark glass theme kit color font text icons spacing animations clock replies section'], ['keys', 'Sidebar & keys', '⌘', '#3cc5f7', 'sidebar rail sort launch width send return keys pinned unread counts'],
    ['phone', 'Phone & voice', '📱', '#3ddc84', 'phone voice dictation tabs pair qr']]],
  ['THIS MAC', [['mac', 'This Mac', '🖥', '#8c96a0', 'mac awake login name disk running'], ['help', 'Account & help', '?', '#5b8cff', 'account help'],
    ['updates', 'Updates', '↻', '#3ddc84', 'updates version changes git'], ['privacy', 'Privacy & data', '🔒', '#f5b343', 'privacy export keep chats data']]],
];
const MODEL_INFO = { 'claude-opus-5-5': ['Opus 5.5', 'Smartest. Best for heads and hard work.', 4], 'claude-sonnet-5-5': ['Sonnet 5.5', 'Fast and strong. Good for most jobs.', 3], 'claude-haiku-5-5': ['Haiku 5.5', 'Quickest and lightest. Small jobs.', 1], 'claude-fable-5-2': ['Fable 5.2', 'Newest frontier model. Uses the most.', 5] };
const EFFORTS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra'], ['max', 'Max']];
const KITS = [['original', 'Original', ['#000', '#121418', '#3cc5f7']], ['loya', 'LOYA OS', ['#02060a', '#0b1218', '#4fd1ff']], ['studio', 'Studio', ['#000', '#121418', '#ffa36b']], ['midnight', 'Midnight', ['#04061a', '#0d1130', '#8c9cff']], ['forest', 'Forest', ['#020a05', '#0a1610', '#4ade80']], ['mono', 'Mono', ['#000', '#121418', '#e9ecef']]];
const PALETTES = { ocean: ['#3cc5f7', '#2b7fd8', '#4fd1ff', '#1aa3c9', '#5b8cff'], sunset: ['#ff8a3d', '#ff5257', '#f5b343', '#ff7ab6', '#ffad5c'], berry: ['#b18cff', '#ff7ab6', '#8c9cff', '#e5484d', '#c084fc'], forest: ['#3ddc84', '#4ade80', '#22b35f', '#a3e635', '#2dd4bf'], bluegold: ['#3cc5f7', '#f5b343', '#2b7fd8', '#ffd27a', '#5b8cff'], grays: ['#e9ecef', '#a9b0b8', '#6c737b', '#d9dde2', '#8c96a0'] };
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
function toast(t, ms = 1400) { let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); } el.textContent = t; el.className = 'show'; clearTimeout(el._t); el._t = setTimeout(() => el.className = '', ms); }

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
const grp = (title, rows) => `${title ? `<h3>${title}</h3>` : ''}<div class="sgroup">${rows.join('')}</div>`;
const locked = list => `<h3>Kept this way</h3><ul class="lockl">${list.map(x => `<li>${x}</li>`).join('')}</ul>`;
const modelOpts = (blank) => (blank ? [['', blank]] : []).concat(ST.models.map(m => [m.id, m.name]));
const kFmt = v => v >= 1e6 ? '1M' : Math.round(v / 1000) + 'K';
const secName = id => S.sections.find(s => s.id === id)?.name || id;

function paneHTML() {
  const st = PR, a = ST.account || {}, u = ST.usage, m = ST.mac || {}, g = ST.goals || {};
  switch (setPane) {
    case 'goal': {
      const past = g.past || [];
      return `<h2>GOAL</h2><p class="sub2">What you're working toward. Every chat sees it, and each section can have its own beside it.</p>
        <div class="goalcard"><span class="sub2">MAIN GOAL${g.main ? ` · since ${new Date(g.main.since).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</span><b>${esc(g.main?.text || 'No goal set yet')}</b>${g.main?.number ? `<span class="sub2">Target: ${esc(g.main.number)} ${esc(g.main.unit)}</span>` : ''}</div>
        <h3>Switch focus</h3><div class="sgroup" style="padding:14px 16px">
          <textarea class="stext" id="gtext" placeholder="Your new goal, in your own words">${esc(g.main?.text || '')}</textarea>
          <div style="display:flex;gap:8px;margin:8px 0"><input class="sinput sm" id="gnum" placeholder="Number (optional)" value="${esc(g.main?.number || '')}"><input class="sinput sm" id="gunit" placeholder="Unit, like $ / month" value="${esc(g.main?.unit || '')}"></div>
          <div class="sub2">For</div><div class="chipsel" id="gfor">${[['all', 'Everything'], ...S.sections.map(s => [s.id, s.name])].map(([v, l]) => `<button data-v="${v}" class="${(g.main?.for || 'all') === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
          ${g.main ? `<div class="sub2" style="margin-top:10px">The old goal ended because it was</div><div class="chipsel" id="ghow">${[['switched', 'Switched'], ['hit', 'Hit'], ['dropped', 'Dropped']].map(([v, l], i) => `<button data-v="${v}" class="${i ? '' : 'on'}">${l}</button>`).join('')}</div>` : ''}
          <div style="margin-top:12px"><button class="sbtn p" id="gsave">Save goal</button></div></div>
        <h3>Each section's goal</h3>${grp('', S.sections.map(s => r2(esc(s.name), `<input class="sinput" style="width:320px" data-sg="${s.id}" placeholder="This section's goal" value="${esc(g.sections?.[s.id]?.text || '')}">`)))}
        <p class="sub2">Section goals save when you leave the box. Chats in that section see it beside the main one.</p>
        <h3>Past goals</h3>${past.length ? `<ul class="past">${past.map(x => `<li>${esc(x.text)} · <b>${esc(x.how)}</b> · ${new Date(x.since).toLocaleDateString()} to ${new Date(x.ended).toLocaleDateString()}</li>`).join('')}</ul>` : '<p class="sub2">None yet. Old goals are kept here, never deleted.</p>'}`;
    }
    case 'accounts': return `<h2>CLAUDE ACCOUNTS</h2><p class="sub2">Every Claude plan your chats run on.</p><div class="accts"><div class="bigacct"><div class="ring" style="--p:${pct(u?.week)}"><b>${pct(u?.week)}%</b></div><div><span class="pl">${esc((a.plan || '').toUpperCase())} · this Mac's login</span><b>${esc(a.email || '')}</b><span class="inuse">In use</span> <span class="sub2">resets ${resetWord(u?.week?.resetsAt)}</span></div></div>
      <div class="bigacct add"><b>Add a Claude account</b><span class="sub2">A second plan that takes over when this one fills. Not built yet: it needs its own sign-in folder so both stay logged in.</span></div></div>
      ${locked(['One account at a time per chat, no hopping mid-reply', 'The week resets on Anthropic\'s clock'])}`;
    case 'chats': return `<h2>CHATS</h2><p class="sub2">How chats start, run and tidy up.</p>
      ${grp('Starting', [r2('New chats start in', sel('newChatSection', [['current', 'The section you\'re in'], ...S.sections.map(s => [s.id, esc(s.name)])]), 'Where a new chat goes when you press +.'),
        r2('Sort chats', seg('sort', [['needs', 'Needs you first'], ['az', 'A to Z']]), 'Needs you first puts waiting chats on top. Nothing moves while your pointer is on the list.')])}
      ${grp('While working', [r2('Squeeze long chats at', rng('compactAt', 250000, 1000000, 50000, kFmt), 'Claude summarizes older parts of a chat when it gets this long. Lower is faster and lighter.'),
        r2('Squeeze while idle', tg('idleCompact'), 'When a chat over 200K sits idle, squeeze it so the next reply starts lighter.'),
        r2('A message while a chat works', seg('msgWhileWorking', [['now', 'Goes in now'], ['wait', 'Waits its turn']]), 'Waits its turn holds your message until the reply ends.'),
        r2('Keep my Mac fast', tg('keepMacFast'), 'Chats run at lower priority so your other apps stay smooth.'),
        r2('Chats running at once', `<b>${st.maxRunning}</b> <button class="sbtn" data-p="usage">Change</button>`, 'Extra chats wait in line and start by themselves.')])}
      ${grp('Tidying up', [r2('Finished chats archive themselves', tg('autoArchive'), 'A chat marked done goes to the archive after a while. Its history is kept.'),
        r2('After', seg('archiveAfterMin', [[15, '15 min'], [30, '30 min'], [120, '2 h'], [1440, '1 day']])),
        r2('Only chats I\'ve opened', tg('archiveOnlyOpened'), 'A done chat you haven\'t looked at stays until you open it.'),
        r2('Archived so far', `<b>${ST.archived}</b>`)])}
      ${locked(['Never archived: the CEO, seats from the Claude app, pinned chats, a title you typed, open asks, queued messages, a chat that is working', 'An idle chat lets go of the Mac after 10 minutes and picks back up on your next message', 'A question card never holds a chat open', 'Done shows as a green check'])}`;
    case 'models': {
      const card = (k, id) => { const [n, d, dots] = MODEL_INFO[id] || [id, '', 2]; return `<button class="mcard ${st[k] === id ? 'on' : ''}" data-k="${k}" data-v="${id}"><b>${n}</b><span>${d}</span><div class="dots">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= dots ? 'on' : ''}"></i>`).join('')}</div></button>`; };
      return `<h2>MODELS</h2><p class="sub2">Who starts on what. A chat you switch by hand keeps its own pick.</p>
      <h3>Heads (your CEO)</h3><div class="mcards">${Object.keys(MODEL_INFO).map(id => card('headModel', id)).join('')}</div>${grp('', [r2('Head effort', seg('headEffort', EFFORTS))])}
      <h3>Workers (every other chat)</h3><div class="mcards">${Object.keys(MODEL_INFO).map(id => card('workerModel', id)).join('')}</div>${grp('', [r2('Worker effort', seg('workerEffort', EFFORTS), 'More effort thinks longer and uses more of your plan.')])}
      ${grp('More', [r2('1M memory', tg('oneM'), 'Opus and Sonnet chats hold up to 1M tokens before squeezing. Uses more of your plan.'),
        r2('Fast mode', tg('fastMode'), 'Faster replies where the model supports it.'),
        r2('Backup model when busy', sel('fallbackModel', modelOpts('None'))),
        r2('Helper agents run on', sel('helperModel', modelOpts('Same as the chat')), 'The small agents a chat sends off for searches and side jobs.'),
        r2('Show thinking summaries', tg('thinkingSummaries'), 'A folded "Thinking" line above replies.'),
        r2('Answer style', seg('answerStyle', [['plain', 'Plain'], ['why', 'Explains why'], ['teach', 'Teaches you']])),
        r2('Reply language', sel('replyLanguage', [['match', 'Match mine'], ...['English', 'Spanish', 'French', 'Portuguese', 'German', 'Italian', 'Japanese'].map(x => [x, x])])),
        r2('Chats remember across chats', tg('memoryAcross'), 'Claude\'s own memory folder, shared by every chat.'),
        r2('Sign git commits', seg('gitSign', [['on', 'On'], ['off', 'Off']]), 'Adds the "Co-Authored-By Claude" line to commits.'),
        r2('Model and effort chips', tg('modelChips'), 'Show the model and effort pickers at the top of each chat.')])}
      ${locked(['Claude only', 'Applies to a chat the next time it starts; an idle chat restarts on your next message'])}`;
    }
    case 'usage': return `<h2>USAGE & LIMITS</h2><p class="sub2">From your Claude plan${u ? `, last read at ${tm(u.at)}` : ''}.</p>${u ? `<div class="ubig">${usageBar('This week', u.week)}${usageBar('5-hour window', u.fiveHour)}</div>` : '<p class="sub2">Send any message and the numbers show up here.</p>'}
      ${grp('Limits', [r2('Warn me at', seg('warnAt', [[0, 'Off'], [50, '50%'], [80, '80%'], [90, '90%']]), 'One notice in HQ when the week passes this.'),
        r2('Chats at once', rng('maxRunning', 1, 12, 1, v => v), `${ST.running} working now${ST.queued ? `, ${ST.queued} waiting in line` : ''}.`),
        r2('When the plan runs out', seg('onLimit', [['wait', 'Wait for the reset and carry on'], ['stop', 'Stop and tell me']])),
        r2('Effort cap for every chat', sel('effortCap', [['', 'No cap'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra']]), 'No chat thinks harder than this, whatever it is set to.'),
        r2('Usage ring on your avatar', tg('usageRing'), 'The B button fills as the week is used.')])}
      ${locked(['One account, no hopping', 'The week resets with Anthropic'])}`;
    case 'business': {
      const b = ST.business || {}, f = (k, l, ph, big) => `<div style="margin:10px 0"><div class="sub2">${l}</div>${big ? `<textarea class="stext" data-b="${k}" placeholder="${ph}">${esc(b[k] || '')}</textarea>` : `<input class="sinput" data-b="${k}" placeholder="${ph}" value="${esc(b[k] || '')}">`}</div>`;
      return `<h2>YOUR BUSINESS</h2><p class="sub2">Every chat reads this, so it writes like you and works toward the right thing.</p>
        <div class="sgroup" style="padding:6px 16px 14px">${f('name', 'Business name', 'Your business')}${f('what', 'What you do', 'What you make or sell…', 1)}${f('who', 'Who it\'s for', 'Artists, small businesses…', 1)}${f('why', 'Why people pick you', '', 1)}${f('voice', 'Brand voice', 'Short, warm, direct. No em dashes.', 1)}${f('hours', 'Working hours', 'Mon to Fri, 9 to 6 Pacific')}</div>
        <h3>Goals</h3><div class="sgroup" style="padding:6px 16px 14px">${f('northStar', 'North star', '')}${f('dailyFocus', 'Daily focus', '')}${f('bottleneck', 'Biggest bottleneck', '')}</div>
        <div style="margin-top:12px"><button class="sbtn p" id="bsave">Save</button></div>
        <h3>Sections</h3><p class="sub2">The tiles on the far left and the folders inside them.</p>${ST.sections.map((s, i) => `<div class="secbox"><input class="secn sinput" data-i="${i}" value="${esc(s.name)}"><div class="sub2">${s.folders.map(f => esc(f.name)).join(' · ')}</div></div>`).join('')}<button class="sbtn" id="secsave">Save section names</button>`;
    }
    case 'team': {
      const ceo = ceoChat(), heads = S.chats.filter(c => c.kind === 'ceo' && c !== ceo);
      const card = c => `<button class="oc" data-open="${c.id}"><b>${esc(clean(c.title))}</b>${esc(S.projects.find(p => p.id === c.project)?.name || '')} · ${c.status !== 'idle' ? 'working' : c.waiting ? 'needs you' : 'idle'}<div class="chips2"><span>${esc(MODEL_INFO[c.model]?.[0] || c.model || (c.seat ? 'Claude app' : ''))}</span>${c.effort ? `<span>${esc(c.effort)}</span>` : ''}</div></button>`;
      return `<h2>TEAM & SEATS</h2><p class="sub2">You, then your CEO (speaks for you), then the heads of each folder. Tap one to open it.</p>
        <div class="orgc"><div class="oc"><b>You</b>${esc(S.home?.owner || 'You')}</div></div><div style="height:8px"></div><div class="orgc">${ceo ? card(ceo) : ''}</div><div style="height:8px"></div><div class="orgc">${heads.map(card).join('')}</div>
        <h3>Who owns what</h3><p class="sub2">Your CEO sends each kind of job to its owner.</p><div id="owners">${(ST.owners || []).map((o, i) => `<div class="krow"><input class="sinput" data-oj="${i}" value="${esc(o.job)}"><select class="sel" data-oo="${i}">${S.projects.map(p => `<option value="${p.id}" ${p.id === o.owner ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select><button class="sbtn r" data-orm="${i}">Remove</button></div>`).join('')}</div>
        <button class="sbtn" id="oadd">+ Add a job</button> <button class="sbtn p" id="osave">Save owners</button>
        ${locked(['Seats spend $0: they run on your Claude plan', 'New seats: tell your CEO "add a seat for …" and it sets up the folder and chat'])}`;
    }
    case 'permissions': {
      const wk = Date.now() - 7 * 864e5, stops = ST.stops || [];
      const sc = (k, n, d) => { const l = stops.filter(x => x.kind === k), w = l.filter(x => x.at > wk).length; return `<div class="sc"><b>${n} ${tg('stop' + k[0].toUpperCase() + k.slice(1))}</b><span class="sub2">${d}</span><div class="sub2">${w} this week${l[0] ? ` · last: ${esc(short(l[0].what, 60))}` : ''}</div></div>`; };
      return `<h2>PERMISSIONS & TOOLS</h2><p class="sub2">How much chats can do before asking you. Applies to chats as they start.</p>
        ${[['ask', 'Ask me first', 'Every command and file change shows as a Needs your OK card.'], ['auto', 'Auto', 'Claude decides, and asks only when something looks risky.'], ['full', 'Full access', 'HQ says yes for you, except your stops below.']].map(([v, n, h]) => `<label class="radio"><input type="radio" name="acc" data-k="access" value="${v}" ${st.access === v ? 'checked' : ''}><div><b>${n}</b><span>${h}</span></div></label>`).join('')}
        <h3>Your stops (ask even in Full access)</h3><div class="stopc">${sc('money', 'Money', 'Buying, paying, billing')}${sc('sending', 'Sending as you', 'Email, texts, DMs')}${sc('posting', 'Posting', 'Publishing anything public')}${sc('deleting', 'Deleting', 'rm, trash, delete')}</div>
        ${grp('More', [r2('Show each auto yes', tg('showAutoYes'), 'A small line in the chat for every yes HQ gave for you.'),
          r2('Chats can use the browser', tg('toolBrowser'), 'Claude in Chrome, your real Chrome.'), r2('Chats can make Pages', tg('toolPages')), r2('Chats can hand you files', tg('toolFiles')),
          r2('Extra folders chats may reach', `<textarea class="stext" data-list="extraDirs" placeholder="One folder per line, like ~/Desktop" style="width:300px;min-height:60px">${esc(st.extraDirs.join('\n'))}</textarea>`),
          r2('Always allow', `<textarea class="stext" data-list="allowRules" placeholder="One rule per line, like Bash(git status)" style="width:300px;min-height:60px">${esc(st.allowRules.join('\n'))}</textarea>`),
          r2('Never allow', `<textarea class="stext" data-list="denyRules" placeholder="One rule per line, like Bash(git push:*)" style="width:300px;min-height:60px">${esc(st.denyRules.join('\n'))}</textarea>`, 'Lists save when you leave the box.')])}
        <p class="sub2">Connections (Gmail, Drive, Notion and more) are in <a href="#/skills" data-go="#/skills">Skills › Connections</a>.</p>
        ${locked(['Sending, posting, spending and deleting always need your OK in your own words', 'A question card from a chat always comes to you'])}`;
    }
    case 'apikeys': {
      const scopes = [['global', 'Every chat'], ...S.sections.map(s => [s.id, s.name])];
      return `<h2>API KEYS</h2><p class="sub2">Keys live in your Mac's Keychain. HQ shows only the last 4 and hands each key to chats as a setting with its name.</p>
        ${grp('', (ST.keys.length ? ST.keys : []).map(k => r2(`${esc(k.name)} ${k.works === false ? '<span class="warnc">missing</span>' : k.works ? '<span class="okc">works</span>' : ''}`, `<span class="sub2">••••${esc(k.last4)}</span><button class="sbtn r" data-krm="${esc(k.name)}" data-ks="${esc(k.scope)}">Remove</button>`, `${esc(scopes.find(s => s[0] === k.scope)?.[1] || k.scope)}${k.label ? ' · ' + esc(k.label) : ''}`)).concat(ST.keys.length ? [] : [r2('No keys yet', '')]))}
        <h3>Add a key</h3><div class="sgroup" style="padding:14px 16px"><div class="krow"><input class="sinput" id="kname" placeholder="Name, like OPENAI_API_KEY"><input class="sinput" id="kval" type="password" placeholder="Paste the key"><select class="sel" id="kscope">${scopes.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div><input class="sinput" id="klabel" placeholder="Label (optional)" style="margin:6px 0"><button class="sbtn p" id="kadd">Save to Keychain</button> <button class="sbtn" id="kcheck">Check all</button></div>`;
    }
    case 'skillsl': return `<h2>SKILLS</h2>${grp('', [r2('New skills wait for your yes', tg('holdNewSkills'), 'A skill that shows up on its own stays off until you say yes here.')])}
      <h3>Waiting for you</h3>${(ST.heldSkills || []).length ? ST.heldSkills.map(s => `<div class="sk"><div class="skm"><div class="skn">${esc(s.name)} <span class="src">${esc(s.source)}</span></div><div class="skd">${esc(s.description)}</div></div><button class="sbtn p" data-sy="${esc(s.name)}">Yes, turn it on</button><button class="sbtn" data-sn="${esc(s.name)}">No</button></div>`).join('') : '<p class="sub2">Nothing waiting.</p>'}
      <button class="sbtn" data-go="#/skills">Open all skills</button>`;
    case 'rules': return `<h2>RULES CHECK-UP</h2><p class="sub2">A System chat reads the last 30 days of your chats and your CLAUDE.md, finds where you repeated yourself or a rule is stale, and suggests small exact changes. It asks before applying any and backs files up first.</p>
      ${grp('', [r2('Run it every month', tg('rulesMonthly')), r2('Run one now', '<button class="sbtn p" id="rulesnow">Start check-up</button>', 'Opens the check-up chat.')])}`;
    case 'info': {
      const pf = ST.profile || {}, list = (k, ph, labels) => `<div data-plist="${k}">${(pf[k] || []).map((x, i) => `<div class="krow">${labels ? `<select class="sel" data-pl="${k}" data-i="${i}">${labels.map(l => `<option ${x.label === l ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<input class="sinput" data-pl="${k}" data-i="${i}" placeholder="Label" value="${esc(x.label || '')}">`}<input class="sinput" data-pv="${k}" data-i="${i}" placeholder="${ph}" value="${esc(x.value || '')}"><button class="sbtn r" data-prm="${k}" data-i="${i}">✕</button></div>`).join('')}</div><button class="sbtn" data-padd="${k}">+ Add</button>`;
      const biz = (pf.businesses || []).map((b, i) => `<div class="sgroup" style="padding:10px 14px;margin:8px 0">${['name', 'email', 'type', 'role', 'brand', 'address', 'phone', 'ein', 'website'].map(k => `<input class="sinput" data-bz="${i}" data-f="${k}" placeholder="${k === 'ein' ? 'EIN' : k[0].toUpperCase() + k.slice(1)}" value="${esc(b[k] || '')}" style="margin:3px 0">`).join('')}<button class="sbtn r" data-bzrm="${i}">Remove business</button></div>`).join('');
      return `<h2>INFORMATION</h2><p class="sub2">Used first for bookings and sign-ups. Saved only on this Mac (data/profile.md, readable only by you). Chats read it when a form you asked for needs it and never send or post it.</p>
        <div class="sgroup" style="padding:12px 16px"><div class="krow"><input class="sinput" id="pname" placeholder="Name" value="${esc(pf.name || '')}"><input class="sinput" id="pgoes" placeholder="Goes by" value="${esc(pf.goesBy || '')}"><span></span></div></div>
        <h3>Profile</h3>${list('fields', 'Value', null)}<p class="sub2">Like Phone, Home city, Time zone, Birthday, Artist name, Instagram.</p>
        <h3>Emails chats fill in on sign-ups</h3>${list('emails', 'name@example.com', null)}
        <h3>Addresses</h3>${list('addresses', 'Street, city, state, zip', ['Shipping', 'Billing', 'Mailing', 'Business', 'Other'])}
        <h3>Businesses (business forms only)</h3>${biz}<button class="sbtn" id="bzadd">+ Add business</button>
        <div style="margin-top:16px"><button class="sbtn p" id="psave">Save information</button></div>`;
    }
    case 'notify': {
      const qa = st.quietFrom, qb = st.quietTo, inQ = h => qa > qb ? (h >= qa || h < qb) : (h >= qa && h < qb);
      return `<h2>NOTIFICATIONS</h2><p class="sub2">Mac banners only, and off until you turn them on. Inside HQ you always see everything.</p>
        ${grp('', [r2('Mac banners', tg('notify'), 'A small macOS banner when something needs you.'), r2('Send a test buzz', '<button class="sbtn" id="testbuzz">Test</button>', 'Shows one banner even if banners are off.')])}
        ${grp('What buzzes', [r2('Needs you', tg('notifyNeeds')), r2('Done', tg('notifyDone')), r2('Stopped with an error or plan limit', tg('notifyError'))])}
        ${grp('Quiet hours', [r2('Quiet hours', tg('quietOn'), 'No banners in this window.'), r2('From', sel('quietFrom', [...Array(24).keys()].map(h => [h, hr(h)]))), r2('To', sel('quietTo', [...Array(24).keys()].map(h => [h, hr(h)]))),
          `<div class="srow" style="display:block"><div class="hourbar">${[...Array(24).keys()].map(h => `<i class="${st.quietOn && inQ(h) ? 'q' : ''}" title="${hr(h)}"></i>`).join('')}</div></div>`])}
        ${grp('', [r2('Evening recap', sel('eveningRecap', [[0, 'Off'], ...[17, 18, 19, 20, 21, 22].map(h => [h, hr(h)])]), 'One banner: chats worked today and decisions waiting.')])}
        ${locked(['Phone buzzes need the HQ iPhone app (Apple Developer account, $99 a year). Not set up.'])}`;
    }
    case 'look': {
      const pal = PALETTES[st.sectionPalette] || PALETTES.ocean;
      return `<h2>LOOK</h2><div class="prev"><div class="pm"><i></i><i></i><i></i></div><div class="pp"></div><div class="sub2">${esc([st.mode, KITS.find(k => k[0] === st.kit)?.[1], st.background, st.theme, st.font, st.textScale + '%', st.iconWeight, st.spacing, st.replies, st.clock].join(' · '))}</div></div>
        ${grp('', [r2('Mode', seg('mode', [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']])), r2('Background', seg('background', [['glass', 'Glass'], ['plain', 'Plain'], ['glow', 'Dark glow']]), 'Glass: frosted panels, and in the Mac app your desktop shows through.')])}
        <h3>Theme kits</h3><div class="kitg">${KITS.map(([id, n, c]) => `<button class="kit ${st.kit === id ? 'on' : ''}" data-k="kit" data-v="${id}"><div class="sw3">${c.map(x => `<i style="background:${x}"></i>`).join('')}</div>${n}</button>`).join('')}</div>
        ${grp('', [r2('Theme', seg('theme', [['community', 'Community'], ['loya', 'LOYA OS'], ['soft', 'Soft'], ['crisp', 'Crisp'], ['solid', 'Solid']])),
          r2('Accent color', `<div class="swr">${['#3cc5f7', '#3ddc84', '#ffa36b', '#b18cff', '#ff7ab6', '#f5b343', '#ff5257', '#e9ecef'].map(c => `<button data-k="accent" data-v="${c}" class="${st.accent === c ? 'on' : ''}" style="background:${c}"></button>`).join('')}<input type="color" data-k="accent" value="${st.accent}"></div>`),
          r2('Font', seg('font', [['inter', 'Inter'], ['sf', 'San Francisco'], ['rounded', 'Rounded'], ['serif', 'Serif']])),
          r2('Text size', rng('textScale', 85, 150, 5, v => v + '%')),
          r2('Icons', seg('iconWeight', [['thin', 'Thin'], ['line', 'Line'], ['bold', 'Bold']])), r2('Spacing', seg('spacing', [['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']])),
          r2('Animations', seg('animations', [['full', 'Full'], ['lite', 'Lite'], ['off', 'Off']])), r2('Reduce motion', seg('reduceMotion', [['device', 'Like my Mac'], ['on', 'On'], ['off', 'Off']])),
          r2('Clock', seg('clock', [['device', 'Device'], ['12', '12 h'], ['24', '24 h']])),
          r2('Replies', seg('replies', [['cards', 'Cards'], ['words', 'Words']]), 'Cards turns checklists and timelines into progress cards. Words keeps plain text.')])}
        <h3>Section colors</h3><div class="chipsel">${Object.keys(PALETTES).map(p => `<button data-k="sectionPalette" data-v="${p}" class="${st.sectionPalette === p ? 'on' : ''}">${{ ocean: 'Ocean', sunset: 'Sunset', berry: 'Berry', forest: 'Forest', bluegold: 'Blue and gold', grays: 'Grays' }[p]}</button>`).join('')}</div>
        ${grp('', S.sections.map((s, i) => r2(esc(s.name), `<div class="swr">${[...new Set([pal[i % pal.length], ...pal])].map(c => `<button data-sc="${s.id}" data-v="${c}" class="${(st.sectionColors[s.id] || pal[i % pal.length]) === c ? 'on' : ''}" style="background:${c}"></button>`).join('')}</div>`)).concat([r2('Buttons wear the section color', tg('buttonsSectionColor'), 'The tile and the selected chat take the section\'s color.')]))}
        ${locked(['Pictures keep their true shape', 'Phone inputs stay 16px so iOS does not zoom'])}`;
    }
    case 'keys': {
      const RAIL = [['pages', 'Pages'], ['decisions', 'Decisions'], ['team', 'Team'], ['apps', 'Apps'], ['tools', 'Tools'], ['skills', 'Skills'], ['speak', 'Voice replies button']];
      return `<h2>SIDEBAR & KEYS</h2><h3>Rail</h3>${grp('', [r2('Chats', '<span class="lock">Always shown</span>'), ...RAIL.map(([id, n]) => r2(n, `<label class="tg"><input type="checkbox" data-rail="${id}" ${st.railHidden.includes(id) ? '' : 'checked'}><i></i></label>`)), r2('Settings', '<span class="lock">Always shown</span>')])}
        ${grp('Chats list', [r2('Sort chats', seg('sort', [['needs', 'Needs you first'], ['az', 'A to Z']])), r2('Open on launch', sel('openOnLaunch', [['last', 'Last place'], ['ceo', 'CEO'], ['new', 'New chat'], ['decisions', 'Decisions']])),
          r2('Sidebar width', rng('sideWidth', 280, 780, 10, v => v + 'px'), 'You can also drag the sidebar edge.'), r2('Unread dots', tg('unreadDots')), r2('Counts on folders and sections', tg('counts')),
          r2('Folders start', seg('groupsStart', [['open', 'Open'], ['folded', 'Folded']])), r2('Pinned chats on top', tg('pinnedTop'), 'Pin a chat with the pin next to its title.')])}
        ${grp('Keys', [r2('Send with', seg('sendKey', [['return', 'Return'], ['cmd', '⌘ Return']]), 'The other one adds a new line.'), r2('1, 2, 3 answer an ask', tg('numKeysAnswer'), 'With a card open and the box empty: 1 is the first choice (Allow), 2 the second (Always), 3 the third (Don\'t allow).')])}
        <h3>Key map</h3><div class="keys">${[['⌘ N', 'New chat'], ['⌘ K', 'Search chats'], ['⌘ 1 to 9', 'Switch section'], ['⌘ ⇧ M', 'Talk (mic)'], ['⌘ ,', 'Settings'], ['⌘ ⇧ P', 'Pages'], ['⌘ ⇧ D', 'Decisions'], ['Esc', 'Close pop-ups']].map(([k, d]) => `<div class="kr"><kbd>${k}</kbd><span>${d}</span></div>`).join('')}</div>`;
    }
    case 'phone': return `<h2>PHONE & VOICE</h2>${grp('Voice', [r2('Tidy dictation', tg('tidyDictation'), 'Haiku removes take-backs and filler when you stop talking.'), r2('Voice replies', tg('voiceReplies'), 'Read new replies out loud.'), r2('Show words live', tg('liveWords'), 'Replies appear as they are written, not all at once.')])}
      ${grp('Phone tabs', [r2('Tabs at the bottom', `<div class="chipsel">${[['chats', 'Chats'], ['needs', 'Needs you'], ['decisions', 'Decisions'], ['pages', 'Pages'], ['settings', 'Settings']].map(([v, l]) => `<button data-ptab="${v}" class="${st.phoneTabs.includes(v) || ['chats', 'settings'].includes(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`, 'Chats and Settings always stay.'),
        r2('Phone link', `<span class="${m.tailscale === 'on' ? 'okc' : 'warnc'}">${m.tailscale === 'on' ? 'Tailscale on' : 'Tailscale is off'}</span>`, 'Your phone reaches HQ through Tailscale.')])}
      <div id="pairbox"><p class="sub2">Checking your phone link…</p></div>
      ${locked(['Lock screen and Dynamic Island need the HQ iPhone app (Apple Developer account). Not set up.'])}`;
    case 'mac': { const d = ST.disk; return `<h2>THIS MAC</h2>${grp('', [r2('Keep awake while chats work', tg('keepAwake'), ST.awake ? '<span class="okc">Keeping awake now</span>' : 'Your Mac can sleep: no chat is working.'),
        r2('Start HQ at login', `<label class="tg"><input type="checkbox" id="login"><i></i></label>`, 'Adds HQ to your Mac\'s login items.'),
        r2('App name', `<input class="sinput sm" data-txt="appName" value="${esc(st.appName)}">`, 'The window title and tab name.'),
        r2('Disk', d ? `<b>${d.pct}% used</b>` : '', d ? `${d.free} GB free of ${d.total} GB` : '')])}
      <h3>Right now</h3>${grp('', [r2('HQ server', '<span class="okc">Online</span>', `port ${ST.port}, up ${Math.round((m.uptime || 0) / 60)} min`), r2('Claude', `<span class="${m.signedIn ? 'okc' : 'warnc'}">${m.signedIn ? 'Signed in' : 'Signed out'}</span>`, esc(m.version || '')),
        r2('Chats working', `${ST.running}${ST.queued ? `, ${ST.queued} waiting` : ''}`), r2('Archived chats', String(ST.archived)), r2('Speech-to-text', `<span class="${m.voice ? 'okc' : 'warnc'}">${m.voice ? 'Ready' : 'Missing'}</span>`)])}
      ${locked(['HQ restarts itself if it stops', 'Battery saver, CEO-anywhere hotkey and menu bar icon: not built yet'])}`; }
    case 'help': return `<h2>ACCOUNT & HELP</h2>${grp('', [r2('Claude login', esc(a.email || 'Signed out'), esc((a.plan || '').toUpperCase())), r2('Signed out?', '<span class="sub2">In Terminal: claude auth login</span>'), r2('Something broke?', '<button class="sbtn" data-p="updates">Go back a version</button>', 'Every saved version can be restored.')])}`;
    case 'updates': { const v = ST.version || {}; return `<h2>UPDATES</h2>${grp('', [r2('HQ version', `<b>${esc(v.version)}</b>`, v.unsaved ? `${v.unsaved} changed files not saved as a version yet` : 'Everything is saved'), r2('Claude engine', esc(m.version || ''))])}
      <h3>What changed</h3>${(v.changes || []).map(c => `<div class="srow" style="padding:6px 0"><div><b>${esc(c.text)}</b><span>${new Date(c.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: H12() })} · ${esc(c.hash)}</span></div></div>`).join('')}
      <p class="sub2">To go back to an older version, tell a System chat "roll HQ back to ${esc((v.changes || [])[1]?.hash || 'the last version')}".</p>`; }
    case 'privacy': return `<h2>PRIVACY & DATA</h2>${grp('', [r2('Sent', '<span class="sub2">Your chats, to Claude (Anthropic) on your own login</span>'), r2('Never sent', '<span class="sub2">HQ itself sends nothing anywhere. Speech-to-text runs on this Mac.</span>')])}
      ${grp('', [r2('Keep chats for', seg('keepChatsDays', [[90, '90 days'], [365, '1 year'], [3650, 'Forever']]), 'How long Claude keeps chat history on this Mac.'), r2('Export my chats', '<button class="sbtn" id="export">Export to Markdown</button>', 'Saves every chat to ~/HQ-Exports and opens the folder.')])}
      <h3>Where things live</h3>${grp('', [['data', 'HQ data', m.data], ['transcripts', 'Claude chats', '~/.claude/projects'], ['pages', 'Pages', m.pages], ['exports', 'Exports', '~/HQ-Exports'], ['team', 'Team folders', homeRoot()]].map(([k, n, p]) => r2(n, `<button class="sbtn" data-reveal="${k}">Open</button>`, esc(p))))}`;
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
  if (id === 'apikeys' && ST.keys.length) return `<em>${ST.keys.length}</em>`;
  if (id === 'notify') return `<em>${st.notify ? 'On' : 'Off'}</em>`;
  if (id === 'mac') return '<em>Online</em>';
  if (id === 'updates') return `<em>${esc(ST.version?.version || '')}</em>`;
  return '';
};
function renderSettings() {
  const el = $('#settings'); if (!ST) { el.innerHTML = '<p class="sub2">Loading…</p>'; return; }
  const q = setQ.toLowerCase(), keepScroll = el.querySelector('.spane')?.scrollTop || 0;
  el.innerHTML = `<div class="sgrid"><nav class="snav"><input class="ssearch" type="search" placeholder="Search all settings" value="${esc(setQ)}">${PANES.map(([g, items]) => {
    const vis = items.filter(([id, n, , , w]) => !q || `${n} ${w}`.toLowerCase().includes(q));
    return vis.length ? `<div class="sg">${g}</div>` + vis.map(([id, n, ic, col]) => `<button class="${setPane === id ? 'on' : ''}" data-p="${id}"><span class="si" style="--ic:${col}">${ic}</span>${n}${navChip(id)}</button>`).join('') : '';
  }).join('')}</nav><div class="spane">${paneHTML()}</div></div>`;
  el.querySelector('.spane').scrollTop = keepScroll;
  wireSettings(el);
}
function wireSettings(el) {
  const q = s => el.querySelector(s), qa = s => el.querySelectorAll(s);
  const ss = q('.ssearch'); ss.oninput = e => { setQ = e.target.value; const pos = e.target.selectionStart; renderSettings(); const n = q('.ssearch') || $('.ssearch'); n.focus(); n.setSelectionRange(pos, pos); };
  qa('[data-p]').forEach(b => b.onclick = () => { setPane = b.dataset.p; history.replaceState(null, '', '#/settings/' + setPane); renderSettings(); });
  qa('[data-go]').forEach(b => b.onclick = e => { e.preventDefault(); go(b.dataset.go); });
  // generic: one control, one setting
  const typed = (k, v) => { const d = ST.schema[k]?.[0]; return typeof d === 'number' ? Number(v) : typeof d === 'boolean' ? !!v : v; };
  qa('[data-k]').forEach(c => {
    const k = c.dataset.k;
    if (c.type === 'checkbox') c.onchange = () => saveSet({ [k]: c.checked }).then(renderSettings);
    else if (c.type === 'range') { c.oninput = () => { const b = el.querySelector(`.rv[data-for="${k}"]`); if (b) b.textContent = k === 'compactAt' ? kFmt(+c.value) : k === 'textScale' ? c.value + '%' : k === 'sideWidth' ? c.value + 'px' : c.value; if (k === 'sideWidth') document.documentElement.style.setProperty('--sidew', c.value + 'px'); if (k === 'textScale') document.documentElement.style.setProperty('--ts', c.value / 100); }; c.onchange = () => saveSet({ [k]: typed(k, c.value) }).then(renderSettings); }
    else if (c.type === 'radio') c.onchange = () => saveSet({ [k]: c.value }).then(renderSettings);
    else if (c.type === 'color') c.onchange = () => saveSet({ [k]: c.value }).then(renderSettings);
    else if (c.tagName === 'SELECT') c.onchange = () => saveSet({ [k]: typed(k, c.value) }).then(renderSettings);
    else c.onclick = () => saveSet({ [k]: typed(k, c.dataset.v) }).then(renderSettings);
  });
  qa('[data-list]').forEach(t => t.onchange = () => saveSet({ [t.dataset.list]: t.value.split('\n').map(x => x.trim()).filter(Boolean) }).then(renderSettings));
  qa('[data-txt]').forEach(t => t.onchange = () => saveSet({ [t.dataset.txt]: t.value.trim() || 'HQ' }));
  qa('[data-rail]').forEach(c => c.onchange = () => { const h = new Set(PR.railHidden); c.checked ? h.delete(c.dataset.rail) : h.add(c.dataset.rail); saveSet({ railHidden: [...h] }); });
  qa('[data-ptab]').forEach(b => b.onclick = () => { if (['chats', 'settings'].includes(b.dataset.ptab)) return; const t = new Set(PR.phoneTabs); t.has(b.dataset.ptab) ? t.delete(b.dataset.ptab) : t.add(b.dataset.ptab); saveSet({ phoneTabs: [...t] }).then(renderSettings); });
  qa('[data-sc]').forEach(b => b.onclick = () => saveSet({ sectionColors: { ...PR.sectionColors, [b.dataset.sc]: b.dataset.v } }).then(renderSettings));
  // goal
  qa('#gfor button, #ghow button').forEach(b => b.onclick = () => { b.parentElement.querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); });
  q('#gsave') && (q('#gsave').onclick = async () => { const r = await post('/api/goal', { main: { text: q('#gtext').value, number: q('#gnum').value, unit: q('#gunit').value, for: q('#gfor .on')?.dataset.v || 'all' }, how: q('#ghow .on')?.dataset.v }); ST.goals = r.goals; toast('Goal saved'); renderSettings(); });
  qa('[data-sg]').forEach(i => i.onchange = async () => { const r = await post('/api/goal', { section: { id: i.dataset.sg, text: i.value } }); ST.goals = r.goals; toast('Saved'); });
  // business
  q('#bsave') && (q('#bsave').onclick = async () => { const b = {}; qa('[data-b]').forEach(i => b[i.dataset.b] = i.value); const r = await post('/api/business', b); ST.business = r.business; toast('Saved. Chats read it from their next message.'); });
  q('#secsave') && (q('#secsave').onclick = async () => { const secs = ST.sections.map((s, i) => ({ ...s, name: el.querySelector(`.secn[data-i="${i}"]`).value.trim() || s.name })); await saveSet({ sections: secs }); S.sections = ST.sections = secs; renderRail(); renderSettings(); });
  // team
  qa('[data-open]').forEach(b => b.onclick = () => openChat(b.dataset.open));
  const ownersNow = () => [...qa('[data-oj]')].map(i => ({ job: i.value.trim(), owner: el.querySelector(`[data-oo="${i.dataset.oj}"]`).value }));
  q('#oadd') && (q('#oadd').onclick = () => { ST.owners = [...ownersNow(), { job: '', owner: S.projects[0]?.id }]; renderSettings(); });
  qa('[data-orm]').forEach(b => b.onclick = () => { ST.owners = ownersNow().filter((_, i) => i !== +b.dataset.orm); renderSettings(); });
  q('#osave') && (q('#osave').onclick = async () => { const r = await post('/api/owners', { owners: ownersNow() }); ST.owners = r.owners; toast('Saved. Your CEO uses it from its next message.'); renderSettings(); });
  // keys
  q('#kadd') && (q('#kadd').onclick = async () => { const r = await post('/api/keys', { op: 'add', name: q('#kname').value, value: q('#kval').value, scope: q('#kscope').value, label: q('#klabel').value }); if (r.error) return toast(r.error, 3000); ST.keys = r.keys; toast('Saved to Keychain. Chats get it when they next start.', 2500); renderSettings(); });
  q('#kcheck') && (q('#kcheck').onclick = async () => { const r = await post('/api/keys', { op: 'check' }); ST.keys = r.keys; renderSettings(); });
  qa('[data-krm]').forEach(b => b.onclick = async () => { if (!confirm(`Remove ${b.dataset.krm} from the Keychain?`)) return; const r = await post('/api/keys', { op: 'remove', name: b.dataset.krm, scope: b.dataset.ks }); ST.keys = r.keys; renderSettings(); });
  // skills
  qa('[data-sy], [data-sn]').forEach(b => b.onclick = async () => { await post('/api/skill/decide', { name: b.dataset.sy || b.dataset.sn, yes: !!b.dataset.sy }); ST.heldSkills = ST.heldSkills.filter(s => s.name !== (b.dataset.sy || b.dataset.sn)); toast(b.dataset.sy ? 'Turned on' : 'Kept off'); renderSettings(); });
  q('#rulesnow') && (q('#rulesnow').onclick = async () => { const r = await post('/api/rulescheck', {}); if (r.chat) openChat(r.chat.id); });
  // information
  if (setPane === 'info') {
    const pf = ST.profile;
    const collect = () => {
      pf.name = q('#pname').value; pf.goesBy = q('#pgoes').value;
      for (const k of ['fields', 'emails', 'addresses']) pf[k] = (pf[k] || []).map((_, i) => ({ label: el.querySelector(`[data-pl="${k}"][data-i="${i}"]`)?.value || '', value: el.querySelector(`[data-pv="${k}"][data-i="${i}"]`)?.value || '' }));
      pf.businesses = (pf.businesses || []).map((_, i) => Object.fromEntries([...el.querySelectorAll(`[data-bz="${i}"]`)].map(x => [x.dataset.f, x.value])));
    };
    qa('[data-padd]').forEach(b => b.onclick = () => { collect(); (pf[b.dataset.padd] ||= []).push({ label: b.dataset.padd === 'addresses' ? 'Shipping' : '', value: '' }); renderSettings(); });
    qa('[data-prm]').forEach(b => b.onclick = () => { collect(); pf[b.dataset.prm].splice(+b.dataset.i, 1); renderSettings(); });
    q('#bzadd').onclick = () => { collect(); (pf.businesses ||= []).push({ name: '' }); renderSettings(); };
    qa('[data-bzrm]').forEach(b => b.onclick = () => { collect(); pf.businesses.splice(+b.dataset.bzrm, 1); renderSettings(); });
    q('#psave').onclick = async () => { collect(); const r = await post('/api/profile', pf); if (r.profile) { ST.profile = r.profile; toast('Saved on this Mac'); } else toast('Only from the Mac'); };
  }
  q('#testbuzz') && (q('#testbuzz').onclick = () => post('/api/testbuzz', {}).then(() => toast('Sent. Look at the top right of your screen.', 2500)));
  q('#export') && (q('#export').onclick = async () => { toast('Exporting…'); const r = await post('/api/export', {}); toast(r.count != null ? `Exported ${r.count} chats` : (r.error || 'Only from the Mac'), 2500); });
  qa('[data-reveal]').forEach(b => b.onclick = () => post('/api/reveal', { what: b.dataset.reveal }));
  const lg = q('#login');
  if (lg) { post('/api/login-item', {}).then(r => { lg.checked = !!r.on; if (r.on === null) lg.parentElement.title = 'macOS needs to allow HQ under Privacy & Security > Automation'; }); lg.onchange = async () => { const r = await post('/api/login-item', { on: lg.checked }); if (r.error) { toast(r.error, 4000); lg.checked = !lg.checked; } else toast(r.on ? 'HQ starts at login' : 'Removed from login items'); }; }
  if (setPane === 'phone') phonePanel(el);
}
fetch('/api/settings').then(r => r.json()).then(d => { ST = d; PR = d.settings; applyLook(); setRing(d.usage); render(); }).catch(() => {});

// ---------- keyboard ----------
document.addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey)) return;
  if (e.key === ',') { e.preventDefault(); go('#/settings'); }
  else if (e.key === 'n' && !e.shiftKey) { e.preventDefault(); go(''); }
  else if (e.key === 'k') { e.preventDefault(); go(S.current ? '#/c/' + S.current.id : ''); const s = $('#search'); s.hidden = false; s.focus(); }
  else if (e.key === 'p' && e.shiftKey) { e.preventDefault(); go('#/pages'); }
  else if ((e.key === 'd' || e.key === 'D') && e.shiftKey) { e.preventDefault(); go('#/decisions'); }
  else if (/^[1-9]$/.test(e.key) && S.sections[+e.key - 1]) { e.preventDefault(); sec = S.sections[+e.key - 1].id; store.set('hq.sec', sec); if (view !== 'chats') go(S.current ? '#/c/' + S.current.id : ''); render(); }
});

// ---------- phone ----------
function mnavSync() { $$('#mnav button').forEach(b => b.classList.toggle('on', b.dataset.m === (view === 'chats' ? 'chats' : view))); }
$$('#mnav button').forEach(b => b.onclick = () => {
  const m = b.dataset.m;
  if (m === 'chats') { $('#needs').hidden = true; go(''); $('#app').classList.add('menu'); }
  else if (m === 'needs') { const n = $('#needs'); n.hidden = !n.hidden; if (!n.hidden) renderNeeds(); }
  else { $('#needs').hidden = true; go('#/' + m); }
  setTimeout(mnavSync, 50);
});
$('#menu').textContent = '‹';
$('#menu').onclick = () => { $('#app').classList.add('menu'); };
$('#new2').addEventListener('click', () => { if (isPhone()) { phoneNew = true; $('#app').classList.remove('menu'); } });
window.addEventListener('hashchange', () => setTimeout(mnavSync, 50));
phoneQ.addEventListener('change', () => render());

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
    const tl = document.createElement('div'); tl.className = 'tline';
    tl.innerHTML = steps.map((x, i) => `<div class="ts ${x.st}"><div class="tc">${x.st === 'done' ? '✓' : i + 1}</div><div class="tt">${esc(x.t)}</div></div>`).join('');
    code.parentElement.replaceWith(tl);
  });
}

// ---------- Decisions tab: Decide, Review, To Send, Done ----------
const homeRoot = () => String(S.home?.root || '~/HQ').replace(/^\/Users\/[^/]+/, '~');
const AREA = () => ({ ceo: ['👑', 'CEO'], ...(S.home?.areas || {}) });
const areaOf = a => AREA()[a] || ['•', S.projects.find(p => p.id === a)?.name || a || 'Other'];
let IB = [], dTab = 'decide', dArea = 'all', openGroups = new Set();
async function loadInbox() {
  IB = await fetch('/api/inbox').then(r => r.json()).catch(() => []);
  const open = IB.filter(x => x.status === 'open'), need = open.filter(x => x.kind !== 'send').length;
  $('#ndec').hidden = !open.length; $('#ndec').textContent = open.length;
  $('#mdec').hidden = !need; $('#mdec').textContent = need;
  if (view === 'decisions') renderDecisions();
}
const TABS = [['decide', 'Decide'], ['review', 'Review'], ['send', 'To Send'], ['done', 'Done']];
function renderDecisions() {
  const el = $('#decisions');
  const open = IB.filter(x => x.status === 'open');
  const count = t => t === 'done' ? IB.filter(x => x.status !== 'open').length : open.filter(x => x.kind === t).length;
  const pool = dTab === 'done' ? IB.filter(x => x.status !== 'open') : open.filter(x => x.kind === dTab);
  const areas = [...new Set(pool.map(x => x.area))];
  if (dArea !== 'all' && !areas.includes(dArea)) dArea = 'all';
  const list = pool.filter(x => dArea === 'all' || x.area === dArea);
  const head = { decide: ['need you', `${count('decide')} decision${count('decide') === 1 ? '' : 's'}`], review: ['to look at', 'things your chats made for you to check'], send: ['to send', 'messages only you can send'], done: ['done', 'what you answered, newest first'] }[dTab];
  el.innerHTML = `<div class="dtabs">${TABS.map(([k, n]) => `<button data-t="${k}" class="${k === dTab ? 'on' : ''}">${n} <span>${count(k)}</span></button>`).join('')}</div>
    <div class="dhead"><b>${dTab === 'done' ? count('done') : pool.length}</b><div><h2>${head[0]}</h2><p>${head[1]}</p></div></div>
    <div class="dchips"><button data-a="all" class="${dArea === 'all' ? 'on' : ''}">All ${pool.length}</button>${areas.map(a => `<button data-a="${esc(a)}" class="${dArea === a ? 'on' : ''}">${areaOf(a)[0]} ${esc(areaOf(a)[1])} ${pool.filter(x => x.area === a).length}</button>`).join('')}</div>
    <div class="dlist"></div>`;
  el.querySelectorAll('.dtabs button').forEach(b => b.onclick = () => { dTab = b.dataset.t; renderDecisions(); });
  el.querySelectorAll('.dchips button').forEach(b => b.onclick = () => { dArea = b.dataset.a; renderDecisions(); });
  const box = el.querySelector('.dlist');
  if (!list.length) { box.innerHTML = `<div class="dempty">${dTab === 'done' ? 'Nothing answered yet.' : 'All clear. Nothing here needs you.'}</div>`; return; }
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
  for (const x of list) box.appendChild(dCard(x));
}
async function answer(x, choice, label, note) {
  const r = await post('/api/inbox/answer', { id: x.id, choice, label, note });
  toast(choice === 'undo' ? 'Back on your list' : r.delivered ? `Sent to ${x.from || 'the chat'}` : 'Saved');
  loadInbox();
}
function dCard(x) {
  const d = document.createElement('div'); d.className = 'dcard k-' + x.kind;
  const [em, an] = areaOf(x.area);
  const due = x.due ? `<span class="due ${/today|now/i.test(x.due) ? 'today' : 'soon'}">${esc(x.due[0].toUpperCase() + x.due.slice(1))}</span>` : '';
  const link = x.auto ? `<a class="dlink" href="${esc(x.auto.url)}" target="_blank" rel="noopener">↗ ${esc(x.auto.label)}</a>` : '';
  if (x.status !== 'open') {
    const a = x.answer || {};
    d.classList.add('done');
    d.innerHTML = `<div class="dmeta">${em} ${esc(an)}${x.from ? ' · ' + esc(x.from) : ''}<span class="when">${dayWord(a.at || x.createdAt)}</span></div><div class="dt">${esc(x.title)}</div><div class="dans">✓ ${esc(x.kind === 'send' ? (a.choice === 'sent' ? 'Sent' : 'Handled') : a.choice === 'handled' ? 'Already handled' : 'You chose: ' + (a.label || a.choice))}${a.note ? ` · “${esc(a.note)}”` : ''}${x.delivered ? ' · chat told' : ''}</div><button class="hd">Undo</button>`;
    d.querySelector('.hd').onclick = () => answer(x, 'undo');
    return d;
  }
  if (x.kind === 'send') {
    d.innerHTML = `<div class="shead"><span class="apill">${em} ${esc(an)}</span><div class="gm"><b>${esc(x.title)}</b><span>${x.from ? 'from ' + esc(x.from) : ''}</span></div>${x.auto && x.via === 'instagram' ? `<a class="dbtn o" href="${esc(x.auto.url)}" target="_blank" rel="noopener">↗ ${esc(x.auto.label)}</a>` : ''}</div>
      <div class="smsg"><button class="cp">Copy</button><div class="st">${esc(x.msg)}</div></div>
      ${x.attach.length ? `<div class="satt">${x.attach.map(f => `<span>📎 ${esc(typeof f === 'string' ? base(f) : (f.name || base(f.path)))}</span>`).join('')}<button class="rn">Put in Right Now</button></div>` : ''}
      ${x.auto && x.via !== 'instagram' ? `<a class="dlink" href="${esc(x.auto.url)}" target="_blank" rel="noopener">↗ ${esc(x.auto.label)}</a>` : ''}
      <button class="dbtn p wide sent">✓ Sent</button><button class="hd">Already handled</button>`;
    d.querySelector('.cp').onclick = async e => { try { await navigator.clipboard.writeText(x.msg); } catch { const t = document.createElement('textarea'); t.value = x.msg; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); } e.target.textContent = 'Copied ✓'; setTimeout(() => e.target.textContent = 'Copy', 1400); };
    d.querySelector('.rn')?.addEventListener('click', async () => { const r = await post('/api/inbox/rightnow', { id: x.id }); toast(r.copied?.length ? `${r.copied.length} file${r.copied.length > 1 ? 's' : ''} in Right Now` : 'Could not find the files'); });
    d.querySelector('.sent').onclick = () => answer(x, 'sent');
    d.querySelector('.hd').onclick = () => answer(x, 'handled');
    return d;
  }
  d.innerHTML = `<div class="dmeta">${em} ${esc(an)}${x.from ? ' · ' + esc(x.from) : ''}${due}</div><div class="dt">${esc(x.title)}</div>${x.why ? `<div class="dw">${esc(x.why)}</div>` : ''}
    ${(x.files || []).map((f, n) => `<button class="dlink of" data-n="${n}">↗ Open ${esc(base(f))}</button>`).join('')}${link}
    ${x.opts?.length ? `<div class="dopts">${x.opts.map((o, n) => `<button class="dbtn ${o.main || (n === 0 && !x.opts.some(z => z.main)) ? 'p' : ''} op" data-n="${n}"><b>${esc(o.label)}</b>${o.does ? `<small>${esc(o.does)}</small>` : ''}</button>`).join('')}</div>` : `<div class="dyn"><button class="dbtn p y">${esc(x.yes)}</button><button class="dbtn n">${esc(x.no)}</button></div>`}
    <div class="dnote"><input placeholder="Add a note (optional)"><button class="dbtn">Send</button></div><button class="hd">Already handled</button>`;
  const note = () => d.querySelector('input').value.trim();
  d.querySelector('.y')?.addEventListener('click', () => answer(x, 'yes', x.yes, note()));
  d.querySelector('.n')?.addEventListener('click', () => answer(x, 'no', x.no, note()));
  d.querySelectorAll('.op').forEach(b => b.onclick = () => { const o = x.opts[+b.dataset.n]; answer(x, o.change ? 'no' : 'pick', o.label, note()); });
  d.querySelector('.dnote button').onclick = () => { if (note()) answer(x, 'note', 'Note', note()); };
  d.querySelector('.hd').onclick = () => answer(x, 'handled');
  d.querySelectorAll('.of').forEach(b => b.onclick = async () => { const r = await post('/api/inbox/open', { id: x.id, n: +b.dataset.n }); toast(r.error ? (onMac ? r.error : 'Files open on your Mac') : 'Opened on your Mac'); });
  return d;
}
loadInbox();
setInterval(loadInbox, 30000);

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
