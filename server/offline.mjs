// HQ's screens as one file with everything inside, for the phone to keep: it has to open with nothing on the other end.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
let WEB = '', CUSTOM = () => "", made = null;
export const setup = (web, custom) => { WEB = web; CUSTOM = custom; };
const MODS = ['offline.js', 'vendor/marked.esm.js', 'vendor/purify.es.mjs', 'vendor/qrcode.mjs', 'plain.js', 'words.js', 'icons.js', 'reply.js', 'picview.js', 'app.js', 'fresh.js'];
const files = () => [...['index.html', 'app.css', 'glass.css', 'mac.js', 'mic.js', 'fonts/bebas-neue.woff2', 'fonts/inter.woff2', 'icons/hq-192.png', ...MODS].map(f => path.join(WEB, f)), path.join(CUSTOM(), 'custom.css'), path.join(CUSTOM(), 'custom.js')];
const stamp = () => files().map(f => { try { const s = fs.statSync(f); return s.size + ':' + Math.round(s.mtimeMs); } catch { return 0; } }).join('|');
export const tag = () => crypto.createHash('sha1').update(stamp()).digest('hex').slice(0, 16);
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const b64 = (type, data) => `data:${type};base64,${Buffer.from(data).toString('base64')}`;
export function page() {
  const t = tag(); if (made?.t === t) return made.html;
  // modules find each other by name, since a page inside the phone has no server to ask for /words.js
  const named = src => src.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])\/([\w./-]+\.m?js)\2/g, (all, a, q, f) => MODS.includes(f) ? `${a}${q}hq/${f}${q}` : all);
  const imports = Object.fromEntries(MODS.map(f => ['hq/' + f, b64('text/javascript', named(read(path.join(WEB, f))))]));
  imports['hq/custom.js'] = b64('text/javascript', named(read(path.join(CUSTOM(), 'custom.js'))));
  const css = s => s.replace(/url\("\/(fonts\/[\w.-]+\.woff2)"\)/g, (_, f) => `url("${b64('font/woff2', fs.readFileSync(path.join(WEB, f)))}")`).replace(/<\/style/gi, '<\\/style');
  const sheet = { '/app.css': read(path.join(WEB, 'app.css')), '/glass.css': read(path.join(WEB, 'glass.css')), '/custom/custom.css': read(path.join(CUSTOM(), 'custom.css')) };
  const js = s => s.replace(/<\/script/gi, '<\\/script');
  let html = read(path.join(WEB, 'index.html'))
    .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, f) => `<style>${css(sheet[f] || '')}</style>`)
    .replace(/<link rel="(manifest|apple-touch-icon|icon)"[^>]*>\n?/g, '')
    .replace('<script src="/mac.js"></script>', () => `<script>${js(read(path.join(WEB, 'mac.js')))}</script>`)
    .replace(/<script type="module" src="\/([^"]+)"><\/script>/g, (_, f) => `<script type="module">import 'hq/${f.replace('custom/', '')}';</script>`)
    .replace('<meta charset="utf-8">', () => `<meta charset="utf-8">\n<script>window.hqOffline = ${JSON.stringify(t)};</script>\n<script type="importmap">${JSON.stringify({ imports })}</script>`);
  made = { t, html }; return html;
}
