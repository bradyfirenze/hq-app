// Connections: the claude.ai connectors, plugins and own tool servers that chats can reach.
// Everything goes through the claude command, so what HQ shows is what chats really get.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
const HOME = process.env.HOME;
let CLAUDE = 'claude', ENV = process.env;
export const setup = (bin, env) => { CLAUDE = bin; ENV = env; };
const run = (args, ms = 60000) => new Promise(ok => execFile(CLAUDE, args, { env: ENV, cwd: HOME, timeout: ms, maxBuffer: 64e6 }, (e, out, err) => ok({ ok: !e, out: String(out || ''), err: String(err || '') })));
const jparse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const nice = s => String(s).split('@')[0].replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const own = () => { try { return Object.keys(JSON.parse(fs.readFileSync(`${ENV.CLAUDE_CONFIG_DIR || HOME}/.claude.json`, 'utf8')).mcpServers || {}); } catch { return []; } };

// Popular apps with a public Claude connection, shown as "Not added" with a Connect button (the owner 12-11, like LOYA).
// Connect adds it for every chat; the first chat that uses it asks you to sign in.
export const CATALOG = [
  ['notion', 'Notion', 'https://mcp.notion.com/mcp'], ['linear', 'Linear', 'https://mcp.linear.app/mcp'], ['figma', 'Figma', 'https://mcp.figma.com/mcp'],
  ['stripe', 'Stripe', 'https://mcp.stripe.com'], ['sentry', 'Sentry', 'https://mcp.sentry.dev/mcp'], ['atlassian', 'Jira & Confluence', 'https://mcp.atlassian.com/v1/mcp'],
  ['huggingface', 'Hugging Face', 'https://huggingface.co/mcp'], ['deepwiki', 'DeepWiki', 'https://mcp.deepwiki.com/mcp'], ['context7', 'Context7', 'https://mcp.context7.com/mcp'],
].map(([id, name, url]) => ({ id, name, url }));
const key = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
let cache = null, at = 0, busy = null;
export function state(force) {
  if (busy) return busy;
  if (cache && !force && Date.now() - at < 600000) return Promise.resolve(cache);
  return busy = (async () => {
    const [m, p] = await Promise.all([run(['mcp', 'list']), run(['plugin', 'list', '--json'])]);
    const mine = own(), connectors = [], servers = [];
    for (const l of m.out.split('\n')) {
      const x = l.match(/^(.+?): (.+) - (\S+) (.+)$/); if (!x) continue;
      const name = x[1].replace(/^claude\.ai /, ''), status = /connected/i.test(x[4]) ? 'on' : /auth/i.test(x[4]) ? 'signin' : 'bad';
      if (x[1].startsWith('claude.ai ')) connectors.push({ name, status });
      else servers.push({ name, status, where: /^https?:/.test(x[2]) ? 'web' : 'mac', removable: mine.includes(name) });
    }
    const plugins = jparse(p.out, []).map(x => ({ id: x.id, name: nice(x.id), on: !!x.enabled, synced: x.scope === 'synced', from: x.scope === 'synced' ? 'claude.ai' : String(x.id).split('@')[1] || '', version: /\d/.test(x.version || '') ? x.version : '' }));
    connectors.sort((a, b) => a.name.localeCompare(b.name));
    const have = [...connectors, ...servers].map(x => key(x.name)), catalog = CATALOG.filter(c => !have.some(h => h.includes(c.id) || h.includes(key(c.name.split(' ')[0]))));
    cache = { connectors, plugins, servers, catalog, at: Date.now(), error: !m.out && !p.out ? 'Claude did not answer. Try Refresh.' : '' }; at = Date.now();
    return cache;
  })().finally(() => { busy = null; });
}

let shop = null, shopAt = 0;
export async function browse(q) {
  q = String(q || '').toLowerCase().trim(); if (q.length < 2) return [];
  if (!shop || Date.now() - shopAt > 36e5) { const r = await run(['plugin', 'list', '--available', '--json']); shop = jparse(r.out, {}).available || []; shopAt = Date.now(); }
  const words = q.split(/\s+/);
  return shop.map(x => { const n = String(x.name || '').toLowerCase(), d = String(x.description || '').toLowerCase(); return { x, s: words.every(w => n.includes(w) || d.includes(w)) ? (words.every(w => n.includes(w)) ? 1e9 : 0) + (x.installCount || 0) + 1 : 0 }; })
    .filter(r => r.s).sort((a, b) => b.s - a.s).slice(0, 12).map(({ x }) => ({ id: x.pluginId, name: nice(x.name), description: String(x.description || '').slice(0, 170), from: x.marketplaceName, installs: x.installCount || 0 }));
}

const ID = /^[\w.-]+@[\w.-]+$/, NAME = /^[\w-]{1,40}$/;
export async function op(b) {
  let args;
  if (['enable', 'disable', 'install', 'uninstall'].includes(b.op)) { if (!ID.test(b.id || '') || b.id.startsWith('-')) throw new Error('That plugin name looks wrong.'); args = ['plugin', b.op, b.id]; }
  else if (b.op === 'mcpadd') {
    const name = String(b.name || '').trim().replace(/\s+/g, '-'); if (!NAME.test(name) || name.startsWith('-')) throw new Error('Give it a short name: letters, numbers and dashes.');
    let u; try { u = new URL(String(b.url || '').trim()); } catch {} if (u?.protocol !== 'https:') throw new Error('The address needs to start with https://');
    args = ['mcp', 'add', '--transport', 'http', '--scope', 'user', name, u.href];
  }
  else if (b.op === 'mcpremove') { if (!own().includes(b.name) || !NAME.test(b.name)) throw new Error('That one is not yours to remove here.'); args = ['mcp', 'remove', '--scope', 'user', b.name]; }
  else throw new Error('op?');
  const r = await run(args, 180000);
  if (!r.ok) throw new Error((r.err || r.out).replace(/[✘✔]\s*/g, '').trim().split('\n')[0].slice(0, 220) || 'That did not work.');
  return state(true);
}
