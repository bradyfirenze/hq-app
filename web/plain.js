// Approval cards in plain words. Shared by the window and the server.
// readOnly() is strict on purpose: anything it can't prove harmless comes back false and the card says nothing about safety.
const SAFE = new Set(['cat', 'head', 'tail', 'ls', 'grep', 'egrep', 'fgrep', 'wc', 'echo', 'pwd', 'cd', 'date', 'stat', 'file', 'du', 'df', 'which', 'basename', 'dirname', 'true', 'cut', 'uniq', 'tr', 'nl', 'diff', 'cmp', 'md5', 'shasum']);
export function readOnly(cmd) {
  const c = String(cmd || ''); if (!c.trim() || c.length > 6000) return false;
  let s = '', q = '';                         // blank out quoted text; inside double quotes $( and ` still run, so they fail it
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (q === "'") { if (ch === "'") q = ''; continue; }
    if (ch === '\\') { i++; if (!q) s += 'x'; continue; }
    if (ch === '`' || (ch === '$' && c[i + 1] === '(')) return false;
    if (q === '"') { if (ch === '"') q = ''; continue; }
    if (ch === "'" || ch === '"') { q = ch; s += 'x'; continue; }
    s += ch;
  }
  if (q) return false;
  s = s.replace(/\s*2>\s*\/dev\/null|\s2>&1/g, ' ');
  if (/[<>(){}]/.test(s) || /(^|[^&])&([^&]|$)/.test(s)) return false;
  return s.split(/\n|;|&&|\|\||\|/).map(x => x.trim()).filter(Boolean).every(x => {
    const [w, ...a] = x.split(/\s+/);
    if (w === 'sed') return a[0] === '-n' && /^\d+(,\d+)?p$/.test(a[1] || '') && !a.slice(2).some(y => y.startsWith('-'));
    if (w === 'date') return a.every(y => y.startsWith('+'));
    if (w === 'uniq') return a.every(y => y.startsWith('-'));
    return SAFE.has(w);
  });
}
const CAUSE = { money: 'money', sending: 'sending a message as you', posting: 'posting something', deleting: 'deleting something' };
const up = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim().replace(/[.?]+$/, ''); return s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + '…' : s; };
// n = { tool, input, stop, plain } -> { q: the question, note: what a yes means, why: why it asked }
export function plainAsk(n = {}) {
  const i = n.input || {}, f = String(i.file_path || '').split('/').pop(), ro = n.tool === 'Bash' && readOnly(i.command), p = n.plain || {};
  let q, note = '';
  if (n.tool === 'Bash') {
    q = ro ? 'OK to look through some files?' : p.q || (i.description ? `OK to ${clip(i.description, 110).replace(/^([A-Z])(?=[a-z])/, m => m.toLowerCase())}?` : 'OK to run a step on your Mac?');
    note = ro ? 'It only reads. Nothing gets changed, sent, posted or deleted.' : p.note || (i.description ? '' : 'The chat didn\'t say what this step does. If you\'re not sure, tap No and ask it to explain.');
  } else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(n.tool)) { q = p.q || `OK to change the file ${f || 'on your Mac'}?`; note = p.note || ''; }
  else {
    const name = String(n.tool || '').startsWith('mcp__') ? n.tool.slice(n.tool.lastIndexOf('__') + 2) : String(n.tool || 'a tool');
    q = p.q || `OK to use ${name.replace(/[_-]+/g, ' ')}?`; note = p.note || '';
  }
  const why = n.stop && CAUSE[n.stop] ? (ro ? `HQ asked because a word in it looked like ${CAUSE[n.stop]}.` : `HQ stopped it because it may involve ${CAUSE[n.stop]}.`) : '';
  const pick = ro ? 'yes' : p.pick || '', pickWhy = ro ? 'There\'s no downside. It\'s only looking.' : p.why || '';
  return { q: up(q), note, why, ro, pick, pickWhy, yes: ro ? 'The chat keeps going.' : p.yes || '', no: ro ? 'The chat has to find another way.' : p.no || '', instead: p.instead || null, thinking: !ro && n.plain == null };
}
