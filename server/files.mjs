// Files panel: lists a chat's folder inside HQ (no Finder window), and shows a text file's contents.
// Read only. Every path stays inside the chat's own folder.
import fs from 'node:fs';
import path from 'node:path';

const HIDE = new Set(['.DS_Store', '.git', 'node_modules', '.Trash']);
const TEXT = /\.(md|txt|json|jsonl|js|mjs|cjs|ts|tsx|jsx|py|sh|zsh|css|html|htm|yml|yaml|toml|csv|log|xml|svg|ini|env\.example|plist)$/i;

// the real path for rel inside root, or null if it would leave root
export function inside(root, rel = '') {
  const base = path.resolve(root);
  const f = path.resolve(base, String(rel || '').replace(/^\/+/, ''));
  if (f !== base && !f.startsWith(base + path.sep)) return null;
  try { const real = fs.realpathSync(f), rb = fs.realpathSync(base); if (real !== rb && !real.startsWith(rb + path.sep)) return null; } catch { return null; }
  return f;
}

// where this folder sits under the owner's top folder (LOYA OS links to folders that live elsewhere)
function shownPath(top, dir) {
  if (!top) return null;
  let real; try { real = fs.realpathSync(dir); } catch { return null; }
  try { const rt = fs.realpathSync(top); if (real === rt || real.startsWith(rt + path.sep)) return path.join(top, path.relative(rt, real)); } catch { return null; }
  const walk = (d, depth) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }
    for (const e of es) { const p = path.join(d, e.name); let r; try { r = fs.realpathSync(p); } catch { continue; }
      if (!fs.statSync(p).isDirectory()) continue;
      if (real === r || real.startsWith(r + path.sep)) return path.join(p, path.relative(r, real));
      if (depth < 1 && !e.isSymbolicLink()) { const got = walk(p, depth + 1); if (got) return got; } }
    return null; };
  return walk(top, 0);
}
export function list(root, rel = '', top = '') {
  const d = inside(root, rel);
  if (!d) return { error: 'Not in this folder.' };
  let names = [];
  try { names = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return { error: e.code === 'ENOENT' ? 'This folder does not exist yet.' : 'Could not read this folder.' }; }
  const items = names.filter(e => !HIDE.has(e.name)).map(e => {
    let st = null; try { st = fs.statSync(path.join(d, e.name)); } catch {}
    return { name: e.name, dir: !!st?.isDirectory(), size: st?.size || 0, at: st?.mtimeMs || 0 };
  }).sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return { root: path.resolve(root), shown: shownPath(top, root), rel: path.relative(path.resolve(root), d), items: items.slice(0, 2000), more: Math.max(0, items.length - 2000) };
}

export function read(root, rel) {
  const f = inside(root, rel);
  if (!f) return { error: 'Not in this folder.' };
  let st; try { st = fs.statSync(f); } catch { return { error: 'File not found.' }; }
  if (st.isDirectory()) return { error: 'That is a folder.' };
  const name = path.basename(f);
  if (!TEXT.test(name) && st.size > 0) {
    // only the first 4 KB: reading the whole file to look at its start held a 600 MB video in memory (and a file over 2 GB failed)
    const head = Buffer.alloc(Math.min(st.size, 4096)), hf = fs.openSync(f, 'r');
    try { fs.readSync(hf, head, 0, head.length, 0); } finally { fs.closeSync(hf); }
    if (head.includes(0)) return { name, size: st.size, at: st.mtimeMs, binary: true };
  }
  const cap = 400 * 1024, buf = Buffer.alloc(Math.min(st.size, cap));
  const fd = fs.openSync(f, 'r'); try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
  return { name, size: st.size, at: st.mtimeMs, text: buf.toString('utf8'), cut: st.size > cap };
}
