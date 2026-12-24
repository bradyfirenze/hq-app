// Videos on the phone. A chat's video can be big, with its index at the very end, and an iPhone's own player fetches it apart from the page.
// So each one gets a still picture and a small copy (720p, index first), kept in data/clips, and a key in its link that opens that one video only.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
let DIR = '', FF = '', SECRET = '', log = () => {};
const DAYS = 14, VID = /\.(mp4|m4v|mov|webm)$/i, busy = new Map(), bad = new Set();
const no = id => { bad.add(id); setTimeout(() => bad.delete(id), 10 * 60000).unref(); }; // try again later, not on every look
let line = Promise.resolve(); // one copy at a time
export const isVideo = f => VID.test(f);
export function init(data, ffmpeg, secret, lg) {
  DIR = path.join(data, 'clips'); FF = ffmpeg || ''; SECRET = secret; log = lg; fs.mkdirSync(DIR, { recursive: true }); fs.chmodSync(DIR, 0o700); // HQ's umask leaves new folders unopenable
  const sweep = () => { for (const n of fs.readdirSync(DIR)) try { const f = path.join(DIR, n); if (Date.now() - fs.statSync(f).atimeMs > DAYS * 864e5 || (/\.part\./.test(n) && !busy.size)) fs.unlinkSync(f); } catch {} };
  sweep(); setInterval(sweep, 12 * 36e5).unref();
}
export const key = p => crypto.createHmac('sha256', SECRET).update('clip\n' + p).digest('hex').slice(0, 40);
export function keyOk(p, k) { const a = Buffer.from(key(String(p || ''))), b = Buffer.from(String(k || '')); return a.length === b.length && crypto.timingSafeEqual(a, b); }
const names = f => { const s = fs.statSync(f), h = crypto.createHash('sha1').update(`${f}\n${s.size}\n${s.mtimeMs}`).digest('hex').slice(0, 24); return { id: h, clip: path.join(DIR, h + '.mp4'), still: path.join(DIR, h + '.jpg') }; };
const run = (args, ms) => new Promise(ok => { const p = spawn(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'ignore' }), t = setTimeout(() => p.kill('SIGKILL'), ms); p.on('error', () => { clearTimeout(t); ok(false); }); p.on('close', c => { clearTimeout(t); ok(c === 0); }); });
const FIT = 'scale=w=1280:h=1280:force_original_aspect_ratio=decrease:force_divisible_by=2';
// the copy and the picture that are ready now (null when not yet)
export function have(f) { const n = names(f); return { clip: fs.existsSync(n.clip) ? n.clip : null, still: fs.existsSync(n.still) ? n.still : null, failed: !FF || bad.has(n.id) }; }
export function make(f) {
  let n; try { n = names(f); } catch { return Promise.resolve(); }
  if (!FF || bad.has(n.id) || (fs.existsSync(n.clip) && fs.existsSync(n.still))) return Promise.resolve();
  if (busy.has(n.id)) return busy.get(n.id);
  const job = line.then(async () => {
    const pic = n.still.replace('.jpg', '.part.jpg'), vid = n.clip.replace('.mp4', '.part.mp4'), t = Date.now();
    if (!fs.existsSync(n.still) && await run(['-i', f, '-vf', 'thumbnail=90,' + FIT, '-frames:v', '1', '-q:v', '4', pic], 30000)) fs.renameSync(pic, n.still);
    if (!fs.existsSync(n.clip)) {
      const ok = await run(['-i', f, '-map', '0:v:0', '-map', '0:a:0?', '-vf', FIT + ',format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-maxrate', '1600k', '-bufsize', '3200k', '-r', '30', '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', vid], 15 * 60000);
      if (ok) { fs.renameSync(vid, n.clip); log('phone copy made', path.basename(f), Math.round(fs.statSync(n.clip).size / 1e5) / 10 + ' MB', Math.round((Date.now() - t) / 1000) + 's'); }
      else { no(n.id); log('phone copy failed', path.basename(f)); }
    }
  }).catch(e => { no(n.id); log('phone copy failed', e.message); }).finally(() => busy.delete(n.id));
  line = job; busy.set(n.id, job); return job;
}
