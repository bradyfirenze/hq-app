// Chats can end a reply with a ```reply summary block. This draws it as a card, folds the long parts of a reply, and shortens long bubbles.
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const rich = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const cut = s => s.split(/\s*\|\s*/).map(x => x.trim());
  const TICK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const LABEL = { made: 'Made', saved: 'Saved', day: 'Day', state: 'Status', where: 'Where', task: 'Task', to: 'To', subject: 'Subject' };
  function card(text) {
    const c = document.createElement('div'); c.className = 'rcard'; let h = '', rows = null, nums = [];
    const endT = () => { if (!rows) return; const [head, ...body] = rows; h += `<div class="rt">${body.map(r => `<div class="rr"><b>${rich(r[0])}</b>${r.slice(1).map((x, i) => x ? `<span>${head.length > 2 && head[i + 1] ? `<u>${esc(head[i + 1])}</u>` : ''}${rich(x)}</span>` : '').join('')}</div>`).join('')}</div>`; rows = null; };
    const endN = () => { if (!nums.length) return; h += `<div class="rn">${nums.map(p => `<div><b>${esc(p[0])}</b><span>${rich(p[1] || '')}</span>${p[2] ? `<small>${rich(p[2])}</small>` : ''}</div>`).join('')}</div>`; nums = []; };
    for (const raw of text.split('\n')) {
      const m = raw.match(/^\s*([a-z]+):\s*(.*)$/), k = m?.[1], v = m ? m[2].trim() : raw.trim(); if (!v) continue;
      if (k !== 'row') endT(); if (k !== 'num') endN();
      if (k === 'look') continue;
      else if (k === 'table') rows = [cut(v)];
      else if (k === 'row') { rows ||= [[]]; rows.push(cut(v)); }
      else if (k === 'num') for (const x of v.split(/\s*\|\|\s*/)) nums.push(cut(x)); // "$35 | a day || $245 | a week": tiles in one row
      else if (k === 'check') {
        const l = cut(v).map(x => ({ ok: /✓/.test(x), t: x.replace(/\s*[✓○✗]\s*/g, ' ').trim() })), n = l.filter(x => x.ok).length;
        h += `<div class="rk"><div class="rkh"><b>${n === l.length ? 'All done' : `${n} of ${l.length} done`}</b><i><u style="width:${n / l.length * 100}%"></u></i></div>${l.sort((a, b) => a.ok - b.ok).map(x => `<div class="${x.ok ? 'ok' : ''}"><i>${x.ok ? TICK : ''}</i><span>${rich(x.t)}</span></div>`).join('')}</div>`;
      }
      else if (k === 'flow') h += `<div class="rf">${cut(v).map((x, i) => { const ok = /✓/.test(x); return `<div class="${ok ? 'ok' : ''}"><i>${ok ? TICK : i + 1}</i><span>${rich(x.replace(/\s*[✓○]\s*/g, ' ').trim())}</span></div>`; }).join('')}</div>`;
      else if (k === 'callout') h += `<div class="rc">${rich(v)}</div>`;
      else if (k === 'vs') h += `<div class="rv">${v.split(/\s*\|\|\s*/).map(x => { const [t, ...r] = cut(x); return `<div><b>${rich(t)}</b>${r.map(y => `<span>${rich(y)}</span>`).join('')}</div>`; }).join('')}</div>`;
      else if (k === 'link' || k === 'mac') { const p = cut(v), u = p.find(x => /^https:\/\//.test(x) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(x)), t = p.find(x => x !== u); if (u) h += `<a class="rl" href="${esc(u)}" target="_blank" rel="noopener">${esc(t || 'Open')} <em>↗</em></a>`; else h += `<p>${rich(v)}</p>`; }
      else if (k === 'chart') {
        const [t, ...r] = cut(v), d = r.map(x => { const q = x.match(/^(.*?)\s+[$]?([\d,.]+)\s*(.*)$/); return q && { l: q[1], n: +q[2].replace(/,/g, ''), s: x.slice(q[1].length).trim() }; }).filter(x => x && isFinite(x.n)), mx = Math.max(1, ...d.map(x => x.n));
        h += `<div class="rg"><b>${esc(t)}</b>${d.map(x => `<div><span>${esc(x.l)}</span><i><u style="width:${x.n / mx * 100}%"></u></i><em>${esc(x.s)}</em></div>`).join('')}</div>`;
      }
      else if (k === 'pic' || k === 'pair') { const p = cut(v), f = p.filter(x => /^(~|\/Users\/|https:\/\/)\S/.test(x) && /\.(png|jpe?g|gif|webp)$/i.test(x)), cap = p.filter(x => !f.includes(x) && !x.startsWith('/')); if (f.length) h += `<div class="rpics">${f.map(x => `<img src="${esc(/^https:/.test(x) ? x : '/api/media?path=' + encodeURIComponent(x))}" alt="" loading="lazy" onerror="this.remove()">`).join('')}${cap.length ? `<span>${rich(cap.join(', '))}</span>` : ''}</div>`; else if (cap.length) h += `<p class="rp">Picture: ${rich(cap.join(', '))}</p>`; }
      else h += `<p>${k && LABEL[k] ? `<b>${LABEL[k]}:</b> ` : ''}${rich(cut(v).join(' · '))}</p>`;
    }
    endT(); endN(); c.innerHTML = h;
    c.querySelectorAll(':scope > .rk + .rc, :scope > .rc + .rk').forEach(b => { const a = b.previousElementSibling; if (a.parentElement.classList.contains('rside')) return; const w = document.createElement('div'); w.className = 'rside'; a.before(w); w.append(a, b); });
    return h ? c : null;
  }
  // ```made blocks: a note to read off ("What to say now") or an email draft, drawn as a card with a Copy button
  function made(text) {
    const lines = text.replace(/\s+$/, '').split('\n'), first = (lines[0] || '').match(/^\s*made:\s*(\w+)\s*\|?\s*(.*)$/);
    const kind = first ? first[1].toLowerCase() : 'doc', title = first ? first[2].trim() : ''; let rest = first ? lines.slice(1) : lines;
    const c = document.createElement('div'); c.className = 'rcard mcard ' + (kind === 'email' ? 'memail' : 'mdoc'); c.dataset.title = (kind + ':' + title).toLowerCase();
    let head = '', copy = '', saved = '';
    // "saved: Outlook > Drafts" anywhere in the top lines says where it lives
    rest = rest.filter(l => { const m = l.match(/^\s*saved(?: in)?:\s*(.+)$/i); if (m && !saved) { saved = m[1].trim(); return false; } return true; });
    const FOLD = '<svg viewBox="0 0 24 24"><path d="M3 7h6l2 2h10v10H3z"/></svg>', savedEl = saved ? `<div class="msaved">${FOLD}Saved in ${rich(saved.replace(/\s*>\s*/g, ' › '))}</div>` : '';
    if (kind === 'email') {
      const meta = {}; while (rest.length && /^\s*(to|cc|subject):/i.test(rest[0])) { const [, k, v] = rest.shift().match(/^\s*(\w+):\s*(.*)$/); meta[k.toLowerCase()] = v.trim(); }
      head = ['to', 'cc', 'subject'].filter(k => meta[k]).map(k => `<p class="mmeta"><u>${{ to: 'To', cc: 'Cc', subject: 'Subject' }[k]}</u>${esc(meta[k])}</p>`).join('');
      copy = rest.join('\n').trim();
      const ENV = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5l8.5 6.5 8.5-6.5"/></svg>';
      c.innerHTML = `<div class="mh"><span class="mic2">${ENV}</span><b>${esc(title || meta.subject || 'Email')}</b><button class="mcopy">Copy</button></div><div class="mstate"><i></i>Draft · not sent</div>${savedEl}${head}<div class="mbody capped">${esc(copy).replace(/\n/g, '<br>')}</div><button class="mmore">Show all ⌄</button>`;
      const mb = c.querySelector('.mbody'), mm = c.querySelector('.mmore'); requestAnimationFrame(() => { if (mb.scrollHeight <= mb.clientHeight + 4) mm.remove(); });
      mm.onclick = () => { const o = mb.classList.toggle('capped'); mm.textContent = o ? 'Show all ⌄' : 'Show less ⌃'; };
    } else {
      let h = '', list = null; const end = () => { if (list) { h += `</${list}>`; list = null; } };
      for (const raw of rest) {
        const l = raw.trim(); if (!l) { end(); continue; }
        let m;
        if ((m = l.match(/^#{1,4}\s+(.*)$/))) { end(); h += `<h6>${rich(m[1])}</h6>`; }
        else if ((m = l.match(/^[-*•]\s+(.*)$/))) { if (list !== 'ul') { end(); h += '<ul>'; list = 'ul'; } h += `<li>${rich(m[1])}</li>`; }
        else if ((m = l.match(/^\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { end(); h += '<ol>'; list = 'ol'; } h += `<li>${rich(m[1])}</li>`; }
        else { end(); h += `<p>${rich(l)}</p>`; }
      }
      end(); copy = rest.map(x => x.replace(/^#{1,4}\s+/, '').replace(/\*\*/g, '')).join('\n').trim();
      c.innerHTML = `<div class="mh"><b>${esc(title || 'Note')}</b><button class="mcopy">Copy</button></div>${savedEl}<div class="mbody">${h}</div>`;
    }
    c.querySelector('.mcopy').onclick = e => { const btn = e.currentTarget; (window.hqCopy ? window.hqCopy(copy) : Promise.resolve(false)).then(ok => { btn.textContent = ok ? 'Copied' : 'Could not copy'; setTimeout(() => (btn.textContent = 'Copy'), 1500); }); };
    return c;
  }
  const open = new Set(); // what the owner unfolded, kept when the chat redraws
  function fold(key, label, els, cls) {
    const d = document.createElement('details'); d.className = cls; d.innerHTML = `<summary>${label}</summary>`; d.open = open.has(key);
    els[0].before(d); d.append(...els); d.ontoggle = () => d.open ? open.add(key) : open.delete(key);
    return d;
  }
  window.Reply = {
    card, // the same visual lines (num:, vs:, check:, table: ...) inside a question card
    nothing: t => /^\s*no response (requested|needed)\.?\s*$/i.test(t || ''),
    cards(el) { el.querySelectorAll('pre > code.language-made').forEach(x => x.parentElement.replaceWith(made(x.textContent))); el.querySelectorAll('pre > code.language-reply').forEach(x => { const c = card(x.textContent); c ? x.parentElement.replaceWith(c) : x.parentElement.remove(); }); },
    // keep the answer, the cards and whatever it asks; tuck the rest
    tidy(el, key) {
      const RAN = /^(here.s what i (ran|did)|what i ran|commands? (i |that )?(ran|run)|i ran)\b/i, kids = () => [...el.children];
      for (const p of kids()) if (/^(P|H\d)$/.test(p.tagName) && RAN.test(p.textContent.trim())) { const g = [p]; if (/:\s*$/.test(p.textContent) && /^(UL|OL|PRE)$/.test(p.nextElementSibling?.tagName || '')) g.push(p.nextElementSibling); fold(key + ':ran', 'What it ran', g, 'rmore ran'); break; }
      const body = kids().filter(x => !x.matches('.rcard, .rmore')), len = body.reduce((n, x) => n + x.textContent.length, 0);
      if (len < 620) return;
      const ask = body.findIndex(x => /report back:/i.test(x.textContent)), steps = ask >= 0; let kept = 0; const hide = [];
      // the thing it made: a part under its own bold title or heading, and a copy box, always show (the owner 12-16: two drafts titled in bold, the second was tucked away and he saw one)
      const titled = x => /^H\d$/.test(x.tagName) || (x.tagName === 'P' && x.firstChild?.nodeName === 'STRONG'), made = body.map((x, i) => titled(x) || x.tagName === 'PRE' || (i > 0 && titled(body[i - 1]) && body[i - 1].textContent.length < 80));
      body.forEach((x, i) => {
        const keep = i === 0 || made[i] || (kept < 200 && kept + x.textContent.length < 420) || (steps && (i >= ask || x.tagName === 'OL')) || x.matches('.prog, .tline, .card') || (i === body.length - 1 && /\?\s*$/.test(x.textContent.trim()));
        if (keep) kept += x.textContent.length; else hide.push(x);
      });
      if (hide.reduce((n, x) => n + x.textContent.length, 0) > 160) fold(key + ':more', 'Show the rest', hide, 'rmore');
    },
    // a newer note with the same name replaces the older ones: fold those and say so
    latest(log) { // older ones stay in the chat folded to a button like Show the rest, so the earlier steps can be read again (the owner 12-23, DAYJOB)
      const seen = new Set(), all = [...log.querySelectorAll('.mcard.mdoc')], cnt = {};
      all.forEach(c => { const k = c.dataset.title; cnt[k] = (cnt[k] || 0) + 1; c._nth = cnt[k]; });
      for (const c of all.reverse()) {
        const k = c.dataset.title; if (!seen.has(k)) { seen.add(k); continue; }
        if (c.classList.contains('old')) continue;
        const key = 'old:' + k + ':' + c._nth, lab = () => { n.textContent = c.classList.contains('show') ? 'Hide this earlier one' : `${c.querySelector('.mh b')?.textContent || 'Earlier note'} · earlier, ${c._nth} of ${cnt[k]}`; };
        c.classList.add('old'); if (open.has(key)) c.classList.add('show');
        const n = document.createElement('button'); n.className = 'mold'; lab(); c.prepend(n);
        n.onclick = e => { e.stopPropagation(); c.classList.toggle('show') ? open.add(key) : open.delete(key); lab(); };
      }
    },
    settle(log) { for (const d of log.querySelectorAll('.longb')) if (d._more && !d._more.isConnected) d.after(d._more); }, // Show more goes in before the chat scrolls: added after, it left the chat 75px short of the bottom on every redraw (the owner 12-16)
    bubble(d, key) { // the owner's own long message
      if (d.textContent.length < 300) return; d.classList.add('longb'); if (open.has(key + ':b')) d.classList.add('full');
      const m = document.createElement('button'); m.className = 'bmore'; const lab = () => { m.textContent = d.classList.contains('full') ? 'Show less ⌃' : 'Show more ⌄'; }; lab(); d._more = m; queueMicrotask(() => d.parentElement && !m.isConnected && d.after(m));
      const flip = () => { d.classList.toggle('full') ? open.add(key + ':b') : open.delete(key + ':b'); lab(); };
      d.onclick = () => { if (String(getSelection())) return; flip(); }; m.onclick = flip;
    },
  };
})();
