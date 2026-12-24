// Full-screen photo viewer: pinch or double-tap to zoom, drag to look around, swipe down or ✕ to close.
// The page itself can't zoom (the phone app locks page zoom), so pictures zoom here instead. On the Mac: trackpad pinch, scroll, double-click.
(() => {
  let box = null;
  function close() { if (!box) return; box.classList.remove('in'); const b = box; box = null; setTimeout(() => b.remove(), 160); }
  function open(src, alt = '') {
    close();
    const v = document.createElement('div'); v.id = 'picv';
    v.innerHTML = `<img alt=""><button class="pvx" title="Close (Esc)" aria-label="Close">✕</button>`;
    // save a picture that lives on the Mac (not in an older phone app, which can't)
    if (src.startsWith('/api/media?') && window.hqSaveMedia && (!window.webkit?.messageHandlers?.hqp || window.hqCanSave)) {
      const d = document.createElement('a'); d.className = 'pvx pvs'; d.textContent = '↓'; d.title = 'Save'; d.setAttribute('aria-label', 'Save');
      d.href = src; d.download = new URL(src, location.href).searchParams.get('path')?.split('/').pop() || '';
      d.onclick = e => { e.stopPropagation(); if (window.webkit?.messageHandlers?.hq || window.webkit?.messageHandlers?.hqp) { e.preventDefault(); window.hqSaveMedia(src); } };
      v.append(d);
    }
    const img = v.querySelector('img'); img.src = src; img.alt = alt;
    document.body.append(v); box = v; requestAnimationFrame(() => v.classList.add('in'));
    let s = 1, x = 0, y = 0, drop = 0;
    const pts = new Map(); let pinch = null, pan = null, lastTap = 0, moved = false;
    const draw = (anim) => { img.style.transition = anim ? 'transform .2s ease' : 'none'; img.style.transform = `translate(${x}px, ${y + drop}px) scale(${s})`; v.style.background = `rgb(0 0 0 / ${Math.max(.35, .96 - Math.abs(drop) / 500)})`; };
    // keep the picture from sliding off screen
    const clamp = () => {
      const r = img.getBoundingClientRect(), w = r.width / s, h = r.height / s, mx = Math.max(0, (w * s - innerWidth) / 2), my = Math.max(0, (h * s - innerHeight) / 2);
      x = Math.min(mx, Math.max(-mx, x)); y = Math.min(my, Math.max(-my, y));
    };
    // zoom to scale n, keeping the point (cx, cy) on screen where it is
    const zoomAt = (n, cx, cy) => { n = Math.min(6, Math.max(1, n)); const ox = cx - innerWidth / 2, oy = cy - innerHeight / 2; x = ox - (ox - x) * n / s; y = oy - (oy - y) * n / s; s = n; if (s === 1) { x = 0; y = 0; } else clamp(); };
    v.addEventListener('pointerdown', e => {
      if (e.target.closest('.pvx')) return;
      try { v.setPointerCapture(e.pointerId); } catch {} pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = false;
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; pan = null; }
      else if (pts.size === 1) pan = { x: e.clientX, y: e.clientY, ox: x, oy: y };
    });
    v.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size >= 2) { const [a, b] = [...pts.values()]; moved = true; zoomAt(pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, pinch.cx, pinch.cy); draw(); }
      else if (pan) {
        const dx = e.clientX - pan.x, dy = e.clientY - pan.y; if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
        if (s > 1) { x = pan.ox + dx; y = pan.oy + dy; clamp(); } else drop = dy; // not zoomed: drag down to close
        draw();
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return; pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size === 1) { const p = [...pts.values()][0]; pan = { x: p.x, y: p.y, ox: x, oy: y }; return; }
      pan = null;
      if (Math.abs(drop) > 110) return close();
      if (drop) { drop = 0; draw(true); }
      if (moved || e.type === 'pointercancel') return;
      const now = Date.now();
      if (now - lastTap < 300) { lastTap = 0; zoomAt(s > 1 ? 1 : 2.5, e.clientX, e.clientY); draw(true); return; }
      lastTap = now;
      const r = img.getBoundingClientRect(), off = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      if (off && s === 1) setTimeout(() => { if (lastTap === now) close(); }, 300); // one tap beside the picture closes it
    };
    v.addEventListener('pointerup', up); v.addEventListener('pointercancel', up);
    // Mac: trackpad pinch arrives as ctrl + scroll; plain scroll moves a zoomed picture
    v.addEventListener('wheel', e => {
      e.preventDefault();
      if (e.ctrlKey) zoomAt(s * Math.exp(-e.deltaY / 100), e.clientX, e.clientY);
      else if (s > 1) { x -= e.deltaX; y -= e.deltaY; clamp(); }
      draw();
    }, { passive: false });
    v.querySelector('.pvx').onclick = close;
    img.ondragstart = () => false;
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && box) { e.stopPropagation(); close(); } }, true);
  // any picture in a chat opens here (not icons, buttons or links)
  document.addEventListener('click', e => {
    const im = e.target.closest?.('img'); if (!im || box || im.closest('a, button, #picv')) return;
    if (!im.closest('.msg, .rcard, .piccard, .rpics, .ansd, .asked')) return;
    if (im.naturalWidth && im.naturalWidth < 48) return;
    e.preventDefault(); e.stopPropagation(); open(im.currentSrc || im.src, im.alt);
  }, true);
  window.PicView = { open, close };
})();
