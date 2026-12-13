// Your tools: the apps, sites, folders and files the owner works in, and how chats reach each one.
// Kept in data/tools.json. Every chat is told the list (names and places only, never a password or key).
// Apps and folders on this Mac are ready when they exist; sites in Chrome ask first until the owner says OK.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

const HOME = os.homedir();
let FILE = '';
let GONE = '';
export function init(dataDir) { FILE = path.join(dataDir, 'tools.json'); GONE = path.join(dataDir, 'tools-removed.json'); }
const gone = () => { try { return new Set(JSON.parse(fs.readFileSync(GONE, 'utf8'))); } catch { return new Set(); } };
const all = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
const save = l => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(l, null, 1)); fs.renameSync(FILE + '.tmp', FILE); };
const norm = s => String(s || '').toLowerCase().replace(/\.app$/, '').replace(/[^a-z0-9]/g, '');

// ---------- apps on this Mac ----------
let APPS = null, appsAt = 0;
function apps() {
  if (APPS && Date.now() - appsAt < 60000) return APPS;
  const out = new Map();
  for (const d of ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(HOME, 'Applications')]) {
    let names = []; try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) if (n.endsWith('.app') && !out.has(norm(n))) out.set(norm(n), { name: n.slice(0, -4), path: path.join(d, n) });
  }
  APPS = out; appsAt = Date.now(); return out;
}
function findApp(text) {
  const A = apps(), k = norm(text); if (!k) return null;
  if (A.has(k)) return A.get(k);
  // "Final Cut" finds "Final Cut Pro", "Word" finds "Microsoft Word"
  let best = null;
  for (const [key, a] of A) if ((key.startsWith(k) || key.endsWith(k)) && k.length >= 4 && (!best || key.length < norm(best.name).length)) best = a;
  return best;
}

// ---------- sites people say by name ----------
const SITES = {
  chatgpt: ['ChatGPT', 'chatgpt.com', 'AI chat assistant'], instagram: ['Instagram', 'instagram.com', 'social media'], tiktok: ['TikTok', 'tiktok.com', 'short video'],
  youtube: ['YouTube', 'youtube.com', 'video'], facebook: ['Facebook', 'facebook.com', 'social media'], linkedin: ['LinkedIn', 'linkedin.com', 'work network'],
  x: ['X', 'x.com', 'social media'], twitter: ['X', 'x.com', 'social media'], gmail: ['Gmail', 'mail.google.com', 'email'], googledrive: ['Google Drive', 'drive.google.com', 'files'],
  googledocs: ['Google Docs', 'docs.google.com', 'documents'], googlesheets: ['Google Sheets', 'sheets.google.com', 'spreadsheets'], canva: ['Canva', 'canva.com', 'design'],
  figma: ['Figma', 'figma.com', 'design'], notion: ['Notion', 'notion.so', 'notes and docs'], shopify: ['Shopify', 'admin.shopify.com', 'online store'],
  distrokid: ['DistroKid', 'distrokid.com', 'music release'], spotifyforartists: ['Spotify for Artists', 'artists.spotify.com', 'music stats'], soundcloud: ['SoundCloud', 'soundcloud.com', 'music'],
  splice: ['Splice', 'splice.com', 'samples'], higgsfield: ['Higgsfield', 'higgsfield.ai', 'AI video and images'], make: ['Make', 'make.com', 'automations'],
  hubspot: ['HubSpot', 'app.hubspot.com', 'CRM'], stripe: ['Stripe', 'dashboard.stripe.com', 'payments'], github: ['GitHub', 'github.com', 'code'], vercel: ['Vercel', 'vercel.com', 'websites'],
  calendly: ['Calendly', 'calendly.com', 'booking'], squarespace: ['Squarespace', 'squarespace.com', 'website'], wix: ['Wix', 'wix.com', 'website'], airtable: ['Airtable', 'airtable.com', 'databases'],
  outlook: ['Outlook', 'outlook.office.com', 'email'], mailchimp: ['Mailchimp', 'mailchimp.com', 'email list'], metaadsmanager: ['Meta Ads Manager', 'adsmanager.facebook.com', 'ads'],
};
const APP_NOTES = { claude: 'AI work platform', chatgpt: 'AI chat assistant', logicprox: 'music production', spotify: 'music', imovie: 'video editing', finalcutpro: 'video editing', logicpro: 'music production', garageband: 'music production',
  abletonlive: 'music production', blender: '3D and video', xcode: 'app building', microsoftword: 'documents', microsoftexcel: 'spreadsheets', microsoftpowerpoint: 'slides',
  microsoftoutlook: 'email', keynote: 'slides', pages: 'documents', numbers: 'spreadsheets', notes: 'notes', obsidian: 'notes and vault', slack: 'team chat', zoom: 'calls',
  figma: 'design', canva: 'design', capcut: 'video editing', davinciresolve: 'video editing', adobepremierepro: 'video editing', adobephotoshop: 'images', messages: 'texts',
  mail: 'email', calendar: 'calendar', photos: 'photos', googlechrome: 'web browser', notion: 'notes and docs', discord: 'chat', whatsapp: 'chat', telegram: 'chat', splice: 'samples' };
const SUGGEST = Object.keys(APP_NOTES).filter(k => !['mail', 'calendar', 'photos', 'messages', 'notes', 'googlechrome', 'pages', 'numbers', 'keynote'].includes(k));

function urlOf(text) {
  const t = String(text).trim();
  if (/^https?:\/\//i.test(t)) { try { return new URL(t); } catch { return null; } }
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t)) { try { return new URL('https://' + t); } catch { return null; } }
  return null;
}

// ---------- status, worked out fresh each time ----------
function withStatus(t) {
  let status = 'ready', how = '';
  if (t.kind === 'app') { how = 'An app on this Mac'; status = t.path && fs.existsSync(t.path) ? 'ready' : 'missing'; }
  else if (t.kind === 'folder' || t.kind === 'file') { how = t.kind === 'folder' ? 'A folder on this Mac' : 'A file on this Mac'; status = fs.existsSync(t.path) ? 'ready' : 'missing'; }
  else { how = 'In your Chrome'; status = t.allowed ? 'ready' : 'ask'; }
  return { ...t, how, status };
}
// apps HQ knows that are on this Mac join the list by themselves, ready (one taken off stays off)
let autoAt = 0;
function autofill() {
  if (Date.now() - autoAt < 600000) return; autoAt = Date.now();
  const l = all(), have = new Set(l.map(t => norm(t.name))), off = gone(), A = apps(); let added = 0;
  for (const k of SUGGEST) { const a = A.get(k); if (!a || have.has(k) || off.has(k)) continue; l.push({ id: crypto.randomBytes(4).toString('hex'), addedAt: Date.now(), kind: 'app', name: a.name, path: a.path, note: APP_NOTES[k] || '', auto: true }); have.add(k); added++; }
  if (added) save(l);
}
export const list = () => { try { autofill(); } catch {} return all().map(withStatus); };
// a chat asked for a site that is not allowed yet: it moves to Needs one step
export function asked(key, by) { const [l, i] = find(key); l[i].askedAt = Date.now(); l[i].askedBy = String(by || '').slice(0, 60); save(l); return withStatus(l[i]); }
export const folders = () => all().filter(t => t.kind === 'folder' && fs.existsSync(t.path)).map(t => t.path);

export function suggestions() {
  const have = new Set(all().map(t => norm(t.name))), A = apps();
  return SUGGEST.filter(k => A.has(k) && !have.has(k)).map(k => A.get(k).name).slice(0, 10);
}

function push(t) {
  const l = all();
  if (l.some(x => norm(x.name) === norm(t.name) && x.kind === t.kind)) throw new Error(`${t.name} is already on your list.`);
  const g = gone(); if (g.delete(norm(t.name))) try { fs.writeFileSync(GONE, JSON.stringify([...g])); } catch {}
  const it = { id: crypto.randomBytes(4).toString('hex'), addedAt: Date.now(), ...t };
  l.push(it); save(l); return withStatus(it);
}

// "Final Cut", "instagram", "canva.com", "https://…": work out what it is
export function add({ text, note }) {
  text = String(text || '').trim().slice(0, 200); if (!text) throw new Error('Type a tool, site or app first.');
  note = String(note || '').trim().slice(0, 80);
  const u = urlOf(text);
  if (u) { const host = u.hostname.replace(/^www\./, ''); const known = Object.values(SITES).find(s => host === s[1] || host.endsWith('.' + s[1])); return push({ kind: 'site', name: known?.[0] || host, url: u.href, note: note || known?.[2] || '' }); }
  const a = findApp(text);
  if (a) return push({ kind: 'app', name: a.name, path: a.path, note: note || APP_NOTES[norm(a.name)] || '' });
  const s = SITES[norm(text)];
  if (s) return push({ kind: 'site', name: s[0], url: 'https://' + s[1], note: note || s[2] });
  return push({ kind: 'site', name: text, url: '', note: note || '' });
}

export function addPath(kind, p) {
  if (!p || !fs.existsSync(p)) throw new Error('Nothing picked.');
  const isDir = fs.statSync(p).isDirectory();
  return push({ kind: isDir ? 'folder' : 'file', name: path.basename(p), path: p, note: p.replace(HOME, '~') });
}

// the Mac's own Choose Folder / Choose File window (only on the Mac itself, never from the phone)
export function pick(kind) {
  const what = kind === 'file' ? 'choose file with prompt "Pick a file your chats can use"' : 'choose folder with prompt "Pick a folder your chats can use"';
  return new Promise((ok, no) => execFile('/usr/bin/osascript', ['-e', `tell application "System Events" to activate`, '-e', `POSIX path of (${what})`], { timeout: 300000 }, (e, out) => {
    if (e) return no(new Error('Nothing picked.'));
    try { ok(addPath(kind, out.trim().replace(/\/$/, '') || '/')); } catch (x) { no(x); }
  }));
}

const find = key => { const l = all(); const k = norm(key); const i = l.findIndex(t => t.id === key || norm(t.name) === k); if (i < 0) throw new Error(`No tool called ${key}.`); return [l, i]; };
export function remove(key) { const [l, i] = find(key); const g = gone(); g.add(norm(l[i].name)); try { fs.writeFileSync(GONE, JSON.stringify([...g])); } catch {} l.splice(i, 1); save(l); return list(); }
export function allow(key, yes = true) { const [l, i] = find(key); l[i].allowed = !!yes; l[i].allowedAt = Date.now(); save(l); return withStatus(l[i]); }
export function used(key) { const [l, i] = find(key); l[i].usedAt = Date.now(); save(l); return withStatus(l[i]); }
export function setNote(key, note) { const [l, i] = find(key); l[i].note = String(note || '').trim().slice(0, 80); save(l); return withStatus(l[i]); }

// what every chat is told
export function promptLine(owner) {
  const l = list(); if (!l.length) return '';
  const word = t => ({ ready: 'ready', ask: 'ask first', missing: 'not found on this Mac' }[t.status]);
  const where = t => t.kind === 'app' ? `app on this Mac` : t.kind === 'site' ? `in Chrome${t.url ? ' at ' + t.url : ''}` : `${t.kind} at ${t.path}`;
  return `${owner}'s tools (what they work in; use these first, by name): ${l.map(t => `${t.name}${t.note ? ` (${t.note})` : ''}: ${where(t)}, ${word(t)}`).join('; ')}. ` +
    `For one marked ask first, run \`~/HQ-App/bin/hq tool asked "<name>"\`, then ask ${owner} with AskUserQuestion before you use it the first time; on a yes run \`~/HQ-App/bin/hq tool ok "<name>"\`. ` +
    `When a job needs a tool that is not on this list, ask ${owner}, then add it with \`~/HQ-App/bin/hq tool add "<name>"\`. Open Mac apps with \`open -a "<app>"\`. Never type a password or key into any tool.`;
}
