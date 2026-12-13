// Talking to HQ. Sound arrives in small pieces while you speak and goes straight to disk, so nothing is ever only in memory.
// Each sentence is written down as soon as it ends; when you stop, only the last few seconds are left to do.
// Recordings and their words are kept on this Mac (data/voice) for 14 days.
import fs from 'node:fs';
import path from 'node:path';
let X = null; // { dir, hear(wavBuffer, hint) -> text, ready() }
const S = new Map(), RATE = 16000, BPS = RATE * 2, FR = RATE * 0.03 | 0;
const okId = id => /^[\w-]{8,40}$/.test(String(id || ''));
const pcm = id => path.join(X.dir, id + '.pcm'), txt = id => path.join(X.dir, id + '.txt');
export function init(x) { X = x; fs.mkdirSync(X.dir, { recursive: true, mode: 0o700 }); clean(); setInterval(clean, 6 * 36e5).unref?.(); }
function clean() { for (const f of fs.readdirSync(X.dir)) { const p = path.join(X.dir, f); try { if (/\.(pcm|txt)$/.test(f) && Date.now() - fs.statSync(p).mtimeMs > 14 * 864e5) fs.rmSync(p); } catch {} } }
function wav(b) { const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + b.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(BPS, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(b.length, 40); return Buffer.concat([h, b]); }
function read(id, from, to) { const n = Math.max(0, to - from), b = Buffer.alloc(n); const fd = fs.openSync(pcm(id), 'r'); try { fs.readSync(fd, b, 0, n, from); } finally { fs.closeSync(fd); } return b; }
function get(id, words) {
  let s = S.get(id);
  if (!s) {
    const len = fs.existsSync(pcm(id)) ? fs.statSync(pcm(id)).size & ~1 : 0; // picks up where it was if HQ restarted mid-sentence
    S.set(id, s = { id, len, at: 0, parts: [], tail: '', tailAt: 0, busy: null, words: '', touched: 0, saved: false });
  }
  if (Array.isArray(words)) s.words = words.slice(0, 60).join(', ').slice(0, 400);
  s.touched = Date.now(); return s;
}
// bytes are numbered, so a piece sent twice or out of turn can't garble or drop anything
export function chunk(id, at, buf) {
  if (!okId(id)) return { error: 'bad id' };
  const s = get(id); if (buf.length & 1) buf = buf.subarray(0, buf.length - 1);
  if (at > s.len) return { have: s.len };
  const fresh = buf.subarray(s.len - at); if (s.len + fresh.length > BPS * 7200) return { error: 'That recording is over two hours long.' };
  if (fresh.length) { const fd = fs.openSync(pcm(id), s.len ? 'r+' : 'w', 0o600); try { let o = 0; while (o < fresh.length) o += fs.writeSync(fd, fresh, o, fresh.length - o, s.len + o); } finally { fs.closeSync(fd); } s.len += fresh.length; }
  pump(s); return { have: s.len, text: text(s) };
}
export const begin = (id, words) => { if (!okId(id)) return { error: 'bad id' }; get(id, words); X.ready?.(); return { ok: true }; };
const join = a => a.map(x => x.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
const text = s => join([...s.parts, s.tail]);
// where a sentence ends: the middle of the last real pause, or the quietest spot if nobody has paused for a long time
export function cutAt(b) {
  const v = new Int16Array(b.buffer, b.byteOffset, b.length >> 1), n = Math.floor(v.length / FR), e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let q = 0; for (let k = i * FR; k < (i + 1) * FR; k++) q += v[k] * v[k]; e[i] = Math.sqrt(q / FR); }
  const sorted = Float32Array.from(e).sort(), lo = sorted[n * 0.1 | 0], hi = sorted[n * 0.9 | 0], th = Math.max(60, Math.min(lo * 2.5, lo + (hi - lo) * 0.2)), min = 4000 / 30 | 0;
  let best = -1, run = 0;
  for (let i = 0; i < n; i++) { if (e[i] < th) { run++; if (run >= 15 && i - 7 > min) best = i - (run >> 1); } else run = 0; } // 450 ms of quiet
  if (best > 0) return best * FR * 2;
  if (n * 30 > 24000) { let m = n - 1; for (let i = n - (9000 / 30 | 0); i < n - 10; i++) if (e[i] < e[m]) m = i; return m * FR * 2; }
  return 0;
}
const hint = s => `${s.words ? s.words + '. ' : ''}${s.parts.slice(-2).join(' ').slice(-160)}`;
async function hear(s, from, to) { // silence never becomes words; one retry before giving up
  const b = read(s.id, from, to); if (b.length < BPS * 0.25) return '';
  const pad = b.length < BPS * 1.1 ? Buffer.concat([b, Buffer.alloc(BPS * 1.1 - b.length & ~1)]) : b;
  try { return await X.hear(wav(pad), hint(s)); } catch { await new Promise(r => setTimeout(r, 400)); return X.hear(wav(pad), hint(s)); }
}
function pump(s) { if (!s.busy && !s.ending) s.busy = step(s).catch(() => {}).finally(() => { s.busy = null; }); return s.busy; }
async function step(s) {
  let len = s.len;
  while (len - s.at > BPS * 5) { // whole sentences: written once, for good
    const n = cutAt(read(s.id, s.at, Math.min(len, s.at + BPS * 27))); if (!n) break;
    s.parts.push(await hear(s, s.at, s.at + n)); s.at += n; s.tail = ''; s.tailAt = 0; len = s.len;
    fs.writeFileSync(txt(s.id), join(s.parts), { mode: 0o600 });
  }
  if (!s.ending && s.len - Math.max(s.at, s.tailAt) > BPS * 0.8) { const to = s.len, t = await hear(s, s.at, Math.min(to, s.at + BPS * 27)); s.tail = t; s.tailAt = to; } // live words for the sentence still going
}
export async function finish(id, len) {
  if (!okId(id)) return { error: 'bad id' };
  const s = get(id); if (len > s.len) return { have: s.len };
  if (s.done) return { text: s.done };
  if (s.finishing) return s.finishing;
  s.ending = true;
  return s.finishing = (async () => {
    try {
      await s.busy;
      while (s.at < s.len) {
        const left = s.len - s.at, n = left > BPS * 20 ? cutAt(read(id, s.at, Math.min(s.len, s.at + BPS * 27))) || BPS * 24 : left;
        if (n === left && s.tail && s.tailAt >= s.len - BPS * 0.1) s.parts.push(s.tail); else s.parts.push(await hear(s, s.at, s.at + n));
        s.at += n; s.tail = '';
        fs.writeFileSync(txt(id), join(s.parts), { mode: 0o600 });
      }
      s.done = join(s.parts); fs.writeFileSync(txt(id), s.done, { mode: 0o600 });
      setTimeout(() => S.delete(id), 600000).unref?.();
      return { text: s.done };
    } catch (e) { return { error: 'HQ has your recording but could not write it down yet.', kept: true, text: text(s), why: String(e.message || e).slice(0, 120) }; }
    finally { s.finishing = null; s.ending = false; }
  })();
}
export function list() {
  return fs.readdirSync(X.dir).filter(f => f.endsWith('.pcm')).map(f => { const id = f.slice(0, -4), st = fs.statSync(path.join(X.dir, f)); let t = ''; try { t = fs.readFileSync(txt(id), 'utf8'); } catch {} return { id, at: st.mtimeMs, secs: Math.round(st.size / BPS), text: t }; }).filter(x => x.secs > 1).sort((a, b) => b.at - a.at).slice(0, 30);
}
export async function redo(id) { if (!okId(id) || !fs.existsSync(pcm(id))) return { error: 'That recording is gone.' }; S.delete(id); return finish(id, 0); }
export const sound = id => okId(id) && fs.existsSync(pcm(id)) ? wav(fs.readFileSync(pcm(id))) : null;
