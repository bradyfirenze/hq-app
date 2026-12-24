// Mac Control on the phone: the Mac's screen in its true shape. Starts with the whole screen showing.
// One finger: tap clicks, drag scrolls, hold then let go right-clicks, hold then drag drags. Two fingers: pinch and move the picture.
(() => {
let M = null;
const I = { apps: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/></svg>', find: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="M20 20l-5-5"/></svg>', dock: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 16.5h.01M10.3 16.5h.01M13.7 16.5h.01M17 16.5h.01" stroke-width="2.8"/></svg>', mc: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="10" height="8" rx="1.5"/><rect x="15" y="5" width="6" height="6" rx="1.5"/><rect x="6" y="15" width="6" height="5" rx="1.5"/><rect x="14" y="13" width="7" height="7" rx="1.5"/></svg>', kb: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/></svg>', ret: '<svg viewBox="0 0 24 24"><path d="M20 6v6H5M9 8l-4 4 4 4"/></svg>', l: '<svg viewBox="0 0 24 24"><path d="M14 6l-6 6 6 6"/></svg>', r: '<svg viewBox="0 0 24 24"><path d="M10 6l6 6-6 6"/></svg>', full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>' };
const WHY = { off: ['Mac Control is off', 'On your Mac, open HQ, then Settings, Phone & voice, and switch on Mac Control.'], missing: ['Not set up yet', 'The Mac Control helper is not on this Mac yet.'], helper: ['The helper did not answer', 'Check that your Mac is awake. Trying again…'], screen: ['One yes left', 'On your Mac: System Settings, Privacy & Security, Screen & System Audio Recording. Switch on HQ Mac Control.'] };
const post = (u, b, ms) => fetch(u, { signal: ms ? AbortSignal.timeout?.(ms) : undefined, method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/json' }, body: JSON.stringify(b) });
const turn = on => { try { window.webkit.messageHandlers.hqp.postMessage({ cmd: 'turn', on }); } catch {} };
window.openMac = function () {
  if (M) return; document.querySelector('#needs').hidden = true;
  const el = document.createElement('div'); el.id = 'macv';
  el.innerHTML = `<div class="ms"><canvas></canvas><canvas class="mshp2"></canvas></div><div class="mmsg"></div><div class="mtop"><button class="mx2" aria-label="Close">✕</button><div class="mst"><i></i><span>Connecting</span></div><button class="mdsp" hidden></button></div>
    <textarea class="mk" wrap="off" style="top:30%;bottom:auto" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="Type on your Mac"></textarea>
    <div class="mbar"><div class="mrow big"><button data-m="apps">${I.apps}<em>Apps</em></button><button data-m="find">${I.find}<em>Spotlight</em></button><button data-m="dock">${I.dock}<em>Dock</em></button><button data-m="mc">${I.mc}<em>Windows</em></button><button data-m="kb">${I.kb}<em>Keyboard</em></button></div>
      <div class="mrow keys"><button data-m="esc">esc</button><button data-m="tab">tab</button><button data-m="ctrl" aria-label="Control">⌃</button><button data-m="alt" aria-label="Option">⌥</button><button data-m="cmd" aria-label="Command">⌘</button><button data-m="up" class="ak" aria-label="Up">↑</button><button data-m="down" class="ak" aria-label="Down">↓</button><button data-m="left" class="ak" aria-label="Left">←</button><button data-m="right" class="ak" aria-label="Right">→</button><button data-m="dl" class="dk" aria-label="Desktop to the left">${I.l}</button><button data-m="dr" class="dk" aria-label="Desktop to the right">${I.r}</button><button data-m="full" class="dk" aria-label="Whole screen">${I.full}</button><button data-m="return" aria-label="Return">${I.ret}</button></div></div>`;
  document.body.appendChild(el);
  const $ = s => el.querySelector(s), cv = $('canvas'), g = cv.getContext('2d', { alpha: false }); // the whole screen, kept under the sharp part
  const sv = $('.mshp2'), sg = sv.getContext('2d', { alpha: false }); sv.width = sv.height = 1; let sr = null; // sharp: exactly the points the Mac sends for the part being looked at
  M = { el, d: 0, on: true, w: 0, h: 0, s: 1, x: 0, y: 0, fit: true, seq: 0, next: 0, ep: 1, ws: null, http: false, mod: new Set(), out: [], ax: true, got: false };
  const m = M, ctl = new Set();
  // ---------- where the picture sits ----------
  const room = () => { const b = $('.mbar').getBoundingClientRect(), r = el.getBoundingClientRect(), land = r.width > r.height; const sa = parseFloat(getComputedStyle($('.mtop')).top) || 0; return { x: land ? 0 : 0, y: land ? 0 : sa + 52, w: r.width, h: (land && !m.kb ? r.height : b.top - r.top - 8) - (land ? 0 : sa + 52) }; };
  const fitS = () => { const r = room(); return Math.min(r.w / m.w, r.h / m.h); };
  function clamp() {
    const r = room(), W = m.w * m.s, H = m.h * m.s;
    m.x = W <= r.w ? r.x + (r.w - W) / 2 : Math.min(r.x, Math.max(r.x + r.w - W, m.x));
    m.y = H <= r.h ? r.y + (r.h - H) / 2 : Math.min(r.y, Math.max(r.y + r.h - H, m.y));
  }
  function place(soon) { if (!m.w) return; if (m.fit) m.s = fitS(); clamp(); cv.style.transform = `translate(${m.x}px,${m.y}px) scale(${m.s})`; if (sr) sv.style.transform = `translate(${m.x + sr[0] * m.w * m.s}px,${m.y + sr[1] * m.h * m.s}px) scale(${m.s})`; if (soon) look(); }
  let lt = 0; const look = () => { clearTimeout(lt); lt = setTimeout(() => { const v = view(), k = JSON.stringify([m.d, v]); if (k === m.asked && !m.http) return; m.asked = k; m.ep++; m.next = 0; m.seq = 0; for (const c of ctl) c.abort(); tell({ t: 'view', ep: m.ep, d: m.d, ...v }); }, 120); };
  // only the part being looked at is sent, so a zoomed-in picture is sharp and quick
  function view() {
    const el2 = el.getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 2);
    if (!m.w || m.s <= fitS() * 1.08) return { r: [0, 0, 1, 1], px: Math.min(1900, Math.round((m.w ? m.w * m.s : el2.width) * dpr)) };
    const W = m.w * m.s, H = m.h * m.s, pad = .04, x0 = Math.max(0, -m.x / W - pad), y0 = Math.max(0, -m.y / H - pad), x1 = Math.min(1, (el2.width - m.x) / W + pad), y1 = Math.min(1, (el2.height - m.y) / H + pad);
    return { r: [x0, y0, x1 - x0, y1 - y0], px: Math.min(1700, Math.round((x1 - x0) * W * dpr)) };
  }
  const stat = (t, on) => { const s = $('.mst'); s.classList.toggle('on', !!on); s.querySelector('span').textContent = t; };
  const msg = (a, b) => { const e = $('.mmsg'); e.innerHTML = ''; if (a) { const t = document.createElement('b'); t.textContent = a; e.append(t, b || ''); } };
  const rest = ms => new Promise(r => setTimeout(r, ms));
  function shape(w, h) { if (w === m.w && h === m.h) return; m.w = w; m.h = h; const k = Math.min(1.5, 2600 / w); cv.width = Math.round(w * k); cv.height = Math.round(h * k); cv.style.width = w + 'px'; cv.style.height = h + 'px'; m.fit = true; place(); }
  function shown(n) { const first = !m.got; m.got = true; msg(); if (first) hint(); stat(m.ax ? 'Live' : 'Live · watching only', true); const ds = $('.mdsp'); ds.hidden = n < 2; ds.textContent = `Screen ${m.d + 1} of ${n}`; m.n = n; }
  // ---------- the live link: one open line, the Mac sends only what changed, taps go up without waiting ----------
  let opened = false, tries = 0, draws = Promise.resolve(), dog = 0, again = 0;
  const up = () => m.ws?.readyState === 1, tell = o => { if (up()) m.ws.send(JSON.stringify(o)); };
  function link() {
    clearTimeout(again); if (!m.on || m.http || m.ws || document.hidden) return;
    const ws = m.ws = new WebSocket(`ws${location.protocol === 'https:' ? 's' : ''}://${location.host}/api/mac/live`); ws.binaryType = 'arraybuffer';
    let heard = performance.now(), why = null, good = false; m.shows = [];
    const drop = wait => { if (m.ws !== ws) return; m.ws = null; clearInterval(dog); ws.onopen = ws.onmessage = ws.onclose = null; try { ws.close(); } catch {} if (!m.on) return; if (T?.mode === 'drag') T.mode = 'lost'; m.out = []; if (!why && !document.hidden) stat('Reconnecting'); again = setTimeout(link, wait); };
    m.drop = drop;
    dog = setInterval(() => { const quiet = performance.now() - heard; if (quiet > (ws.readyState === 1 ? 4500 : 6000)) return drop(100); tell({ t: 'ping', c: Math.round(performance.now()) }); }, 1500);
    ws.onopen = () => { opened = true; tries = 0; heard = performance.now(); const v = view(); m.asked = JSON.stringify([m.d, v]); tell({ t: 'view', ep: ++m.ep, d: m.d, ...v }); };
    ws.onclose = async () => {
      if (why === 'old') { m.ws = null; clearInterval(dog); return plain(); }
      if (!opened && ++tries > 1) { const r = await fetch('/api/mac', { signal: AbortSignal.timeout?.(4000) }).catch(() => null); if (m.ws !== ws) return; if (r?.ok) { m.ws = null; clearInterval(dog); return plain(); } } // HQ answers but the line will not open: the older way still works
      drop(why ? 2000 : 500);
    };
    ws.onmessage = e => {
      heard = performance.now();
      if (typeof e.data !== 'string') { const b = e.data, pics = open(b); draws = draws.then(() => paint(ws, b, pics)).catch(() => {}); return; }
      const o = JSON.parse(e.data);
      if (o.t === 'st') { m.ax = o.ax; m.shows = o.displays; if (good) shown(m.shows.length || 1); good = true; }
      else if (o.t === 'end') { why = o.why; if (why === 'moved') { msg('Open on another screen', 'Tap ✕, then open it here again to take it back.'); stat('Paused'); m.ws = null; clearInterval(dog); return; } const w = WHY[why] || ['Trying again', o.error || '']; if (why !== 'old') { msg(w[0], w[1]); stat('Waiting'); } }
    };
  }
  // one message: which view it belongs to, then one or more small pictures and where each goes
  const open = b => { const d = new DataView(b), out = { ep: d.getUint32(0), n: d.getUint32(4), whole: d.getUint8(8) === 1, w: d.getUint32(10), h: d.getUint32(14), r: [18, 22, 26, 30].map(o => d.getFloat32(o)), p: [] }; let at = 34;
    for (let i = d.getUint8(9); i > 0; i--) { const len = d.getUint32(at + 16); out.p.push({ at: [0, 4, 8, 12].map(o => d.getFloat32(at + o)), bm: out.ep === m.ep ? createImageBitmap(new Blob([new Uint8Array(b, at + 20, len)], { type: 'image/jpeg' })).catch(() => null) : null }); at += 20 + len; } return out; };
  async function paint(ws, b, o) {
    const l = await Promise.all(o.p.map(x => x.bm));
    if (m.on && m.ws === ws && o.ep === m.ep && l.every(Boolean)) {
      if (o.whole) { const s = m.shows[m.d] || m.shows[0] || { w: 16, h: 10 }; if (m.w === s.w && m.h === s.h && sr) keep(); else sr = null; shape(s.w, s.h); sv.width = o.w; sv.height = o.h; sr = o.r; sv.style.width = sr[2] * m.w + 'px'; sv.style.height = sr[3] * m.h + 'px'; place(); }
      if (sr) { sg.imageSmoothingQuality = 'high'; o.p.forEach((x, i) => sg.drawImage(l[i], ...x.at)); if (o.whole) shown(m.shows.length || 1); }
    }
    l.forEach(x => x?.close?.()); if (m.ws === ws) tell({ t: 'ack', n: o.n });
  }
  const keep = () => g.drawImage(sv, sr[0] * cv.width, sr[1] * cv.height, sr[2] * cv.width, sr[3] * cv.height); // so moving the picture never shows a hole
  const eyes = () => { if (document.hidden) { m.drop?.(0); } else link(); };
  const plain = () => { if (m.http || !m.on) return; m.http = true; sr = null; sv.style.display = 'none'; pump(); rest(120).then(pump); };
  // ---------- the older way, one request per picture: only when the live link cannot open ----------
  async function pump() {
    while (m.on) {
      if (document.hidden) { await rest(400); continue; }
      const ep = m.ep, c = new AbortController(), v = view(), after = m.next ? Math.max(m.next, m.seq) : m.seq; m.next = after + 1; ctl.add(c); const late = setTimeout(() => c.abort(new Error('late')), 14000); // a request that hangs never freezes the picture
      try {
        const r = await fetch(`/api/mac/frame?after=${after}&d=${m.d}&r=${v.r.map(x => x.toFixed(4))}&px=${v.px}&q=.5`, { signal: c.signal, cache: 'no-store' });
        if (r.status === 204) { if (ep === m.ep) { m.next = 0; if (m.got) m.seq = Math.max(0, m.seq); } stat('Live', m.got); m.idle = (m.idle || 0) + 1; if (m.idle > 2) { m.seq = 0; m.idle = 0; } continue; }
        if (r.status === 403) { msg('Only on your paired phone', 'Open HQ on your iPhone to use Mac Control.'); stat('Not here'); await rest(5000); continue; }
        if (!r.ok) { const o = await r.json().catch(() => ({})), w = WHY[o.why] || ['Trying again', o.error || '']; msg(w[0], w[1]); stat('Waiting'); m.next = m.seq = 0; await rest(2000); continue; }
        const seq = +r.headers.get('x-seq'), [rx, ry, rw, rh] = r.headers.get('x-rect').split(',').map(Number), [w, h] = r.headers.get('x-size').split(',').map(Number), n = +r.headers.get('x-n'); m.ax = r.headers.get('x-ax') === '1';
        const bm = await createImageBitmap(await r.blob());
        if (!m.on || ep !== m.ep || seq < m.seq) { bm.close?.(); continue; }
        m.idle = 0; m.seq = seq; m.next = Math.max(m.next, seq);
        shape(w, h);
        g.imageSmoothingQuality = 'high'; g.drawImage(bm, rx * cv.width, ry * cv.height, rw * cv.width, rh * cv.height); bm.close?.();
        shown(n);
      } catch (e) { if (e.name !== 'AbortError') { stat('Reconnecting'); await rest(900); } }
      finally { clearTimeout(late); ctl.delete(c); }
    }
  }
  function hint() { let h = null; try { if (localStorage.getItem('hq.machint')) { if (!m.ax) h = 'Watching only for now. To tap and type: on your Mac, System Settings, Privacy & Security, Accessibility, switch on HQ Mac Control.'; } else { h = 'Tap to click · drag to scroll · hold to right-click\nPinch to zoom · two fingers to move around\nTurn your phone sideways for a bigger picture'; localStorage.setItem('hq.machint', '1'); } } catch {} if (!h) return; const d = document.createElement('div'); d.className = 'mhint'; d.style.whiteSpace = 'pre-line'; d.textContent = h; el.appendChild(d); setTimeout(() => { d.style.opacity = 0; setTimeout(() => d.remove(), 500); }, 5000); }
  // ---------- sending taps and keys, in order ----------
  let busy = false;
  const put = e => { if (!m.http) { tell({ t: 'in', d: m.d, e: [e] }); return; } const l = m.out.at(-1); if (e.k === 'scroll' && l?.k === 'scroll') { l.dx += e.dx; l.dy += e.dy; } else if (e.k === 'drag' && l?.k === 'drag') Object.assign(l, e); else m.out.push(e); flush(); };
  async function flush() { if (busy || !m.out.length) return; busy = true; const e = m.out.splice(0, 100); try { await post('/api/mac/input', { d: m.d, e }, 5000); } catch {} busy = false; if (m.out.length) flush(); }
  const mods = () => { const l = [...m.mod]; m.mod.clear(); for (const x of l) $(`[data-m=${x}]`).classList.remove('on'); return l; };
  const at = (cx, cy) => { const b = el.getBoundingClientRect(); return { x: (cx - b.left - m.x) / (m.w * m.s), y: (cy - b.top - m.y) / (m.h * m.s) }; }, inside = p => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
  const ring = (x, y) => { const d = document.createElement('div'); d.className = 'mring'; d.style.left = x + 'px'; d.style.top = y + 'px'; el.appendChild(d); setTimeout(() => d.remove(), 380); };
  // ---------- fingers ----------
  let T = null, lastTap = { t: 0, x: 0, y: 0, n: 0 }, glide = 0;
  const stage = $('.ms');
  const two = e => { const [a, b] = e.touches; return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }; };
  stage.addEventListener('touchstart', e => {
    e.preventDefault(); cancelAnimationFrame(glide);
    if (e.touches.length === 2) { if (T?.mode === 'drag') put({ k: 'up', ...at(T.cx, T.cy) }); clearTimeout(T?.hold); T = { mode: 'pinch', p: two(e) }; return; }
    if (e.touches.length > 2 || !m.w) return;
    const t = e.touches[0], x = t.clientX, y = t.clientY; T = { mode: '', x, y, cx: x, cy: y, lx: x, ly: y };
    T.hold = setTimeout(() => { if (T && !T.mode) { T.mode = 'hold'; ring(x, y); } }, 430);
  }, { passive: false });
  stage.addEventListener('touchmove', e => {
    e.preventDefault(); if (!T) return;
    if (T.mode === 'pinch') { if (e.touches.length < 2 || !m.w) return; const n = two(e), k = Math.min(Math.max(fitS(), m.s * n.d / T.p.d), Math.max(fitS() * 7, 2)) / m.s;
      m.x = n.x - (T.p.x - m.x) * k; m.y = n.y - (T.p.y - m.y) * k; m.s *= k; m.fit = m.s <= fitS() * 1.02; T.p = n; place(true); return; }
    const t = e.touches[0]; T.cx = t.clientX; T.cy = t.clientY;
    const far = Math.hypot(T.cx - T.x, T.cy - T.y) > 8;
    if (!T.mode && far) { clearTimeout(T.hold); T.mode = 'scroll'; T.first = true; T.lx = T.x; T.ly = T.y; }
    if (T.mode === 'hold' && far) { T.mode = 'drag'; put({ k: 'down', ...at(T.x, T.y) }); }
    if (T.mode === 'drag') put({ k: 'drag', ...at(T.cx, T.cy) });
    if (T.mode === 'scroll') { const f = Math.max(1.3, Math.min(3, 1 / m.s)), dx = (T.cx - T.lx) * f, dy = (T.cy - T.ly) * f; T.lx = T.cx; T.ly = T.cy; const now = performance.now(); T.v = { x: dx / Math.max(8, now - (T.lt || now - 16)) * 16, y: dy / Math.max(8, now - (T.lt || now - 16)) * 16 }; T.lt = now; put({ k: 'scroll', ...at(T.x, T.y), dx, dy, first: T.first }); T.first = false; }
  }, { passive: false });
  const end = e => {
    e.preventDefault(); if (!T) return; const o = T;
    if (o.mode === 'pinch') { if (e.touches.length === 0) { T = null; place(true); } return; }
    if (e.touches.length) return; clearTimeout(o.hold); T = null;
    const p = at(o.x, o.y);
    if (e.type === 'touchcancel') { if (o.mode === 'drag') put({ k: 'up', ...at(o.cx, o.cy) }); return; }
    if (o.mode === 'drag') put({ k: 'up', ...at(o.cx, o.cy) });
    else if (o.mode === 'hold') { if (inside(p)) put({ k: 'click', b: 'r', ...p }); }
    else if (!o.mode && inside(p)) { const now = Date.now(), near = now - lastTap.t < 380 && Math.hypot(o.x - lastTap.x, o.y - lastTap.y) < 26; lastTap = { t: now, x: o.x, y: o.y, n: near ? lastTap.n % 3 + 1 : 1 }; ring(o.x, o.y); put({ k: 'click', n: lastTap.n, ...(near ? at(o.x, o.y) : p), m: mods() }); }
    else if (o.mode === 'scroll' && o.v && performance.now() - o.lt < 60 && Math.hypot(o.v.x, o.v.y) > 5) { let { x, y } = o.v, c = 0; const go = () => { x *= .94; y *= .94; if (Math.hypot(x, y) < 1.5 || !m.on) return; if (c++ % 2 === 0) put({ k: 'scroll', ...p, dx: x * 2, dy: y * 2 }); glide = requestAnimationFrame(go); }; go(); }
  };
  stage.addEventListener('touchend', end, { passive: false }); stage.addEventListener('touchcancel', end, { passive: false });
  el.addEventListener('touchmove', e => { if (!e.target.closest('.mshl')) e.preventDefault(); }, { passive: false }); // no pull-to-refresh in here
  // ---------- keyboard: whatever changes in a hidden box becomes typing on the Mac (dictation and autocorrect too) ----------
  const k = $('.mk'), PAD = '· '.repeat(60); let was = PAD; k.value = PAD;
  const key = (c, mm) => put({ k: 'key', c, m: mm || mods() });
  k.addEventListener('input', () => {
    const now = k.value; let i = 0; while (i < was.length && i < now.length && was[i] === now[i]) i++;
    const cut = was.length - i; for (let n = cut; n > 0; n--) key('delete', cut === 1 && now.length === i ? mods() : []);
    const add = now.slice(i).replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/—/g, '--').replace(/…/g, '...'); // the phone's curly quotes and long dashes break commands
    if (add && m.mod.size && add.length === 1) key(add);
    else add.split('\n').forEach((s, n) => { if (n) key('return', []); if (s) put({ k: 'text', s }); });
    was = now; if (now.length < 12 || now.length > 600 || now.includes('\n')) { k.value = was = PAD; k.setSelectionRange(PAD.length, PAD.length); }
  });
  k.addEventListener('focus', () => { $('[data-m=kb]').classList.add('on'); el.classList.add('kbup'); m.kb = true; k.value = was = PAD; }); k.addEventListener('blur', () => { $('[data-m=kb]').classList.remove('on'); el.classList.remove('kbup'); m.kb = false; setTimeout(sit, 60); });
  const sit = () => { if (!m.on) return; const v = window.visualViewport, up = v ? Math.max(0, innerHeight - v.height - v.offsetTop) : 0; $('.mbar').style.bottom = up > 30 ? up + 6 + 'px' : ''; if (scrollY) scrollTo(0, 0); place(true); };
  visualViewport?.addEventListener('resize', sit); new ResizeObserver(() => place()).observe($('.mbar')); visualViewport?.addEventListener('scroll', sit); addEventListener('resize', sit);
  // ---------- buttons ----------
  el.querySelectorAll('.mbar button').forEach(b => { b.addEventListener('touchstart', e => { if (!['kb', 'find'].includes(b.dataset.m)) e.preventDefault(); }, { passive: false }); const tap = () => { const c = b.dataset.m;
    if (c === 'kb') { m.kb ? k.blur() : k.focus({ preventScroll: true }); }
    else if (c === 'cmd' || c === 'ctrl' || c === 'alt') { m.mod.has(c) ? m.mod.delete(c) : m.mod.add(c); b.classList.toggle('on', m.mod.has(c)); }
    else if (c === 'apps') sheet();
    else if (c === 'find') { key('space', ['cmd']); k.focus({ preventScroll: true }); }
    else if (c === 'dock') { m.fit = true; place(true); put({ k: 'dock' }); }
    else if (c === 'mc') key('up', ['ctrl']);
    else if (c === 'dl' || c === 'dr') key(c === 'dl' ? 'left' : 'right', ['ctrl']);
    else if (c === 'full') { m.fit = true; place(true); }
    else key(c); };
    if (['kb', 'find'].includes(b.dataset.m)) b.onclick = tap; else { b.addEventListener('touchend', e => { e.preventDefault(); tap(); }); b.addEventListener('click', tap); } });
  // ---------- apps: your Dock first, then everything ----------
  let APPS = null;
  async function sheet() {
    k.blur(); const o = document.createElement('div'); o.className = 'msh';
    o.innerHTML = '<div class="mshp"><div class="mshh"><input placeholder="Open an app" autocapitalize="off" autocorrect="off" spellcheck="false"><button>Done</button></div><div class="mshl"><p>Loading…</p></div></div>';
    el.appendChild(o); const inp = o.querySelector('input'), box = o.querySelector('.mshl'), shut = () => { inp.blur(); o.remove(); setTimeout(sit, 80); };
    o.querySelector('button').onclick = shut; o.addEventListener('click', e => { if (e.target === o) shut(); });
    const draw = () => {
      if (!APPS) return; const q = inp.value.trim().toLowerCase(), by = new Map(APPS.apps.map(a => [a.id, a])), live = new Set(APPS.live), pick = l => l.map(i => by.get(i)).filter(Boolean); box.replaceChildren();
      const grid = (name, l) => { if (!l.length) return; if (name) { const h = document.createElement('h5'); h.textContent = name; box.append(h); } const g = document.createElement('div'); g.className = 'mshg';
        for (const a of l) { const b = document.createElement('button'), im = document.createElement('img'), s = document.createElement('span'); im.loading = 'lazy'; im.src = '/api/mac/icon?id=' + a.id; im.onerror = () => { im.style.visibility = 'hidden'; }; s.textContent = a.name; b.append(im, s); if (live.has(a.id)) b.append(document.createElement('u')); b.onclick = () => { shut(); post('/api/mac/open', { id: a.id }); m.fit = true; setTimeout(() => place(true), 300); }; g.append(b); } box.append(g); };
      if (q) { const l = APPS.apps.filter(a => a.name.toLowerCase().includes(q)).sort((a, b) => b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)); grid('', l); if (!l.length) box.innerHTML = '<p>No app by that name</p>'; return; }
      grid('Your Dock', pick(APPS.dock)); grid('Open now', pick(APPS.live.filter(i => !APPS.dock.includes(i)))); grid('All apps', APPS.apps);
    };
    inp.oninput = draw; inp.onkeydown = e => { if (e.key === 'Enter') box.querySelector('.mshg button')?.click(); }; draw();
    try { const r = await fetch('/api/mac/apps'); if (!r.ok) throw 0; APPS = await r.json(); draw(); } catch { if (!APPS) box.innerHTML = '<p>Could not reach your Mac</p>'; }
  }
  $('.mdsp').onclick = () => { m.d = (m.d + 1) % (m.n || 1); m.seq = m.next = 0; m.w = 0; m.fit = true; sr = null; look(); };
  document.addEventListener('visibilitychange', eyes);
  $('.mx2').onclick = () => { m.on = false; M = null; clearTimeout(lt); clearTimeout(again); document.removeEventListener('visibilitychange', eyes); m.drop?.(0); k.blur(); turn(false); for (const c of ctl) c.abort(); removeEventListener('resize', sit); visualViewport?.removeEventListener('resize', sit); visualViewport?.removeEventListener('scroll', sit); el.remove(); };
  window._macT = { m, at, view, place }; // for tests
  turn(true); stat('Connecting'); link();
};
// ---------- the switch, in Settings > Phone & voice on the Mac ----------
window.macCard = async function (box) {
  const mac = ['127.0.0.1', 'localhost'].includes(location.hostname);
  let card = box.parentElement.querySelector('.maccard'); if (!card) { card = document.createElement('div'); card.className = 'maccard'; box.before(card); }
  const draw = s => {
    if (!card.isConnected) return;
    const yes = (ok, t) => `<span class="tst ${ok ? 'ok' : ''}">● ${t}</span>`;
    card.innerHTML = `<div class="mr"><div><b>🖥 Mac Control</b><p>${mac ? 'See and use this Mac from your phone. Only your paired phone can, and an icon shows at the top of the Mac while it is looking.' : s.on ? 'On. Tap to see and use your Mac.' : 'Off. Switch it on from HQ on your Mac, here in Settings.'}</p></div>${mac ? `<label class="tg"><input type="checkbox" ${s.on ? 'checked' : ''}><i></i></label>` : s.on ? '<button class="sbtn p">Open</button>' : ''}</div>` + (mac && s.on ? `<div class="ms2">${yes(s.screen, s.screen ? 'Can see the screen' : 'Needs your yes to see the screen')}${yes(s.ax, s.ax ? 'Can tap and type' : 'Needs your yes to tap and type')}${s.screen && s.ax ? '' : '<button class="pill" data-ask>Ask macOS again</button>'}</div>${s.screen && s.ax ? '' : '<p>macOS asks two questions. In each one, choose Open System Settings, then switch on HQ Mac Control.</p>'}` : '');
    const c = card.querySelector('input'); if (c) c.onchange = async () => { c.disabled = true; draw(await (await post('/api/mac/set', { on: c.checked })).json()); };
    const o = card.querySelector('.sbtn'); if (o) o.onclick = () => window.openMac();
    const a = card.querySelector('[data-ask]'); if (a) a.onclick = async () => draw(await (await post('/api/mac/set', { ask: 1 })).json());
    clearTimeout(card._t); if (mac && s.on && !(s.screen && s.ax)) card._t = setTimeout(() => card.isConnected && fetch('/api/mac').then(r => r.json()).then(draw).catch(() => {}), 4000);
  };
  fetch('/api/mac').then(r => r.json()).then(draw).catch(() => {});
};
})();
