// HQ refreshes itself after an update, so an open window never runs an old version.
// A new commit writes a new stamp to build.js (see .git/hooks/post-commit); friends' copies have no stamp, so this does nothing there.
let mine = null, due = false, touched = Date.now();
for (const ev of ['keydown', 'pointerdown', 'wheel', 'touchstart']) addEventListener(ev, () => { touched = Date.now(); }, { passive: true, capture: true });
const stamp = async () => { try { const r = await fetch('/build.js', { cache: 'no-store' }); const t = r.ok ? (await r.text()).trim() : ''; return /^[0-9a-f]{40}$/.test(t) ? t : null; } catch { return null; } };
const $ = q => document.querySelector(q);
// never while you are typing, talking, answering, reading a page, in a pop-up, or with a notification's I needed this card up (the owner 12-18: it vanished before he could tap)
const busy = () => {
  const a = document.activeElement;
  return !!$('#input')?.value || $('#mic')?.matches('.rec, .busy') || $('#modal, #pick, #srch, #nstrip') || $('#main')?.matches('.pv, .pvside, .setv')
    || (a && a.id !== 'input' && a.matches('input, textarea, select, iframe, [contenteditable]'))
    || [...document.querySelectorAll('#scroll input, #scroll textarea')].some(x => x.offsetHeight && !/^(checkbox|radio|button)$/.test(x.type) && x.value)
    || [...document.querySelectorAll('video, audio')].some(x => !x.paused);
};
async function check() { const now = await stamp(); if (!now) return; mine ??= now; due = now !== mine; }
function go() { if (due && !busy() && Date.now() - touched > 4000) { due = false; location.reload(); } }
check();
setInterval(() => { if (!document.hidden) check(); }, 60000);
setInterval(go, 2000);
addEventListener('focus', check);
document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
