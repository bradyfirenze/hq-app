// Spoken words going into a box somebody may also be typing in. Whatever happens to the box, the next words you say still land in it.
const toks = s => [...String(s || '').matchAll(/\S+/g)].map(m => ({ w: m[0].toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || m[0], end: m.index + m[0].length }));
// what comes after `said` in a newer version of the same speech (a sentence still going gets reworded as it is heard better)
export function afterWords(text, said) {
  const a = toks(said), b = toks(text); if (!a.length) return String(text || '').trim();
  let i = 0; while (i < a.length && i < b.length && a[i].w === b[i].w) i++;
  let j = i; const ra = a.slice(i);
  if (ra.length) {
    const rb = b.slice(i, i + Math.ceil(ra.length * 1.6) + 12);
    if (ra.length > 400) j = Math.min(b.length, i + ra.length);
    else { // the stretch of the new words that best matches the old ones
      let row = rb.map((_, k) => k + 1); row.unshift(0);
      for (let x = 1; x <= ra.length; x++) { const nx = [x]; for (let k = 1; k <= rb.length; k++) nx[k] = Math.min(row[k] + 1, nx[k - 1] + 1, row[k - 1] + (ra[x - 1].w === rb[k - 1].w ? 0 : 1)); row = nx; }
      let best = 0; row.forEach((c, k) => { if (c < row[best] || (c === row[best] && Math.abs(k - ra.length) < Math.abs(best - ra.length))) best = k; });
      j = i + best;
    }
  }
  return String(text).slice(j ? b[j - 1].end : 0).trim();
}
const count = s => (String(s || '').match(/\S+/g) || []).length;
const glue = (p, r) => p && r && !/\s$/.test(p) ? p + ' ' + r : p + r;
// t: { prefix: what stands before the live words, said: spoken words already settled in prefix, last: all words heard so far, shown: what we last put in the box }
// cur: the box right now. Gives back the new box, or null when there is nothing to change.
export function mergeSpoken(t, text, cur, final) {
  text = String(text || '').trim(); if (!text) return null;
  const last = t.last || '', n = count(last);
  if (n > 8 && count(text) < n * 0.6) return null; // HQ restarted and is hearing it again from the top: keep what's there until it has caught up
  const shown = t.shown || ''; let extra = '';
  if (cur !== shown) {
    if (last && shown && cur.startsWith(shown)) extra = cur.slice(shown.length); // typed after the words: stays after them
    else {
      let p = 0; while (p < shown.length && p < cur.length && shown[p] === cur[p]) p++;
      let s = 0; while (s < shown.length - p && s < cur.length - p && shown[shown.length - 1 - s] === cur[cur.length - 1 - s]) s++;
      while (s > 0 && /\S/.test(shown[shown.length - s]) && shown.length - s > 0 && /\S/.test(shown[shown.length - s - 1])) s--; // never split a word
      const es = shown.length - s, ec = cur.length - s;
      if (es <= t.prefix.length) t.prefix = cur.slice(0, ec) + t.prefix.slice(es); // changed something from before you started talking
      else { // changed spoken words: your version stays, and everything after it keeps coming
        const rest = t.said ? afterWords(last, t.said) : last, at = shown.length - rest.length;
        t.said = last.slice(0, Math.max(0, last.length - rest.length) + Math.max(0, Math.min(rest.length, es - at))); t.prefix = cur.slice(0, ec);
      }
    }
  }
  const want = glue(t.prefix, t.said ? afterWords(text, t.said) : text);
  t.last = text; t.shown = want;
  return want + extra;
}
