// Second look for HQ (the owner 12-23: "same build and every feature, completely different skin, photos as the background").
// Only turns on at the /airy link (http://<mac>:4800/airy). The normal HQ link never loads it, so HQ's own look is untouched.
// Photos: web/skins/photos/list.json (run bin/airy-photos after adding pictures). One per day, or the one picked with the Photo button.
(() => {
  if (!/^\/airy\b/.test(location.pathname)) return;
  const h = document.documentElement;
  h.dataset.skin = 'airy';
  // Airy is always bright: keep HQ's light mode on even when the saved Look says dark (only for this link, nothing is saved)
  const keep = () => { if (!h.classList.contains('light')) h.classList.add('light'); };
  keep(); new MutationObserver(keep).observe(h, { attributes: true, attributeFilter: ['class'] });
  const KEY = 'hq.airy.photo';
  let list = [];
  const show = name => {
    if (!name) return;
    h.style.setProperty('--skin-photo', `url("/skins/photos/${encodeURIComponent(name)}")`);
    const b = document.getElementById('airyphoto'); if (b) b.title = `Background photo: ${name.replace(/\.[^.]+$/, '')}. Tap for the next one.`;
  };
  const today = () => { const pin = localStorage.getItem(KEY); if (pin && list.includes(pin)) return pin; const d = new Date(), day = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5); return list[day % list.length]; };
  fetch('/skins/photos/list.json', { cache: 'no-store' }).then(r => r.json()).then(l => { list = (l || []).filter(Boolean); if (list.length) show(today()); }).catch(() => {});
  // the Photo button sits at the bottom of the side bar (and in the phone's bottom bar): tap = next photo, kept until tapped again
  const next = () => { if (!list.length) return; const i = (list.indexOf(today()) + 1) % list.length; localStorage.setItem(KEY, list[i]); show(list[i]); };
  const ICON = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>';
  const add = () => {
    const rail = document.getElementById('rail'), me = document.getElementById('me');
    if (rail && me && !document.getElementById('airyphoto')) { const b = document.createElement('button'); b.className = 'rb ic'; b.id = 'airyphoto'; b.innerHTML = ICON + '<span>Photo</span>'; b.onclick = next; rail.insertBefore(b, me); }
    const nav = document.getElementById('mnav');
    if (nav && !document.getElementById('airyphotom')) { const b = document.createElement('button'); b.id = 'airyphotom'; b.innerHTML = ICON + 'Photo'; b.onclick = next; nav.appendChild(b); }
    // phone: the Photo button goes in the menu's bottom row each time the menu opens
    const dr = document.getElementById('pdrawer');
    if (dr && !dr._airy) { dr._airy = 1; new MutationObserver(() => { const f = dr.querySelector('.pdfoot'); if (f && !f.querySelector('#airyphotod')) { const b = document.createElement('button'); b.className = 'pdr'; b.id = 'airyphotod'; b.title = 'Next background photo'; b.innerHTML = ICON; b.onclick = e => { e.stopPropagation(); next(); }; f.appendChild(b); } }).observe(dr, { childList: true, subtree: true }); }
    if (list.length) show(today());
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', add) : add();
})();
