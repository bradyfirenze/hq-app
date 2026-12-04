// HQ preferences: one schema, validated saves, and the helpers that turn each setting into real behavior.
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync, execFile } from 'child_process';

const HOME = os.homedir();
export const DATA = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data');
const F = n => path.join(DATA, n);
const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJ = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));

// Every setting, its default, and (for choices) the allowed values. Saving anything not in here is ignored.
export const SCHEMA = {
  // models
  defaultModel: ['claude-opus-5-5', ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']],
  headModel: ['claude-opus-5-5', ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']],
  headEffort: ['high', ['low', 'medium', 'high', 'xhigh', 'max']],
  workerModel: ['claude-opus-5-5', ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']],
  workerEffort: ['medium', ['low', 'medium', 'high', 'xhigh', 'max']],
  oneM: [false],
  fastMode: [false],
  fallbackModel: ['', ['', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']],
  helperModel: ['claude-haiku-5-5', ['', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']],
  thinkingSummaries: [false],
  answerStyle: ['plain', ['plain', 'why', 'teach']],
  replyLanguage: ['match', ['match', 'English', 'Spanish', 'French', 'Portuguese', 'German', 'Italian', 'Japanese']],
  memoryAcross: [true],
  gitSign: ['on', ['on', 'off']],
  modelChips: [true],
  // chats
  newChatSection: ['current'],
  compactAt: [400000, [250000, 1000000]],
  idleCompact: [true],
  msgWhileWorking: ['wait', ['wait', 'now']],
  keepMacFast: [true],
  autoArchive: [true],
  archiveAfterMin: [30, [15, 30, 120, 1440]],
  archiveOnlyOpened: [true],
  // usage
  warnAt: [0, [0, 50, 80, 90]],
  maxRunning: [4, [1, 12]],
  onLimit: ['wait', ['wait', 'stop']],
  effortCap: ['', ['', 'low', 'medium', 'high', 'xhigh']],
  usageRing: [true],
  // permissions
  access: ['full', ['ask', 'auto', 'full']],
  stopMoney: [true], stopSending: [true], stopPosting: [true], stopDeleting: [true],
  showAutoYes: [true],
  toolBrowser: [true], toolPages: [true], toolFiles: [true],
  extraDirs: [[]], allowRules: [[]], denyRules: [[]],
  // skills and rules
  holdNewSkills: [true],
  rulesMonthly: [false],
  // notifications (Mac banners only; off unless the owner turns them on)
  notify: [false], notifyNeeds: [true], notifyDone: [false], notifyError: [true],
  quietOn: [false], quietFrom: [22, [0, 23]], quietTo: [8, [0, 23]],
  eveningRecap: [0, [0, 23]],
  // look
  mode: ['dark', ['dark', 'light', 'system']],
  kit: ['original', ['original', 'loya', 'studio', 'midnight', 'forest', 'mono']],
  background: ['glow', ['glass', 'plain', 'glow']],
  theme: ['community', ['community', 'loya', 'soft', 'crisp', 'solid']],
  accent: ['#3cc5f7'],
  font: ['sf', ['sf', 'inter', 'rounded', 'serif']],
  textScale: [100, [85, 150]],
  iconWeight: ['line', ['thin', 'line', 'bold']],
  spacing: ['normal', ['compact', 'normal', 'roomy']],
  animations: ['full', ['full', 'lite', 'off']],
  reduceMotion: ['device', ['device', 'on', 'off']],
  clock: ['device', ['device', '12', '24']],
  replies: ['cards', ['cards', 'words']],
  sectionPalette: ['ocean', ['ocean', 'sunset', 'berry', 'forest', 'bluegold', 'grays']],
  sectionColors: [{}],
  buttonsSectionColor: [true],
  // sidebar and keys
  railHidden: [[]],
  sort: ['needs', ['needs', 'az']],
  openOnLaunch: ['last', ['last', 'ceo', 'new', 'decisions']],
  sideWidth: [470, [280, 780]],
  sendKey: ['return', ['return', 'cmd']],
  unreadDots: [true], counts: [true],
  groupsStart: ['open', ['open', 'folded']],
  pinnedTop: [true],
  numKeysAnswer: [true],
  // phone and voice
  tidyDictation: [true], voiceReplies: [false], liveWords: [true],
  speechModel: ['accurate', ['accurate', 'fast']],
  phoneTabs: [['chats', 'decisions', 'needs', 'pages', 'settings']],
  // this mac
  keepAwake: [true],
  appName: ['HQ'],
  keepChatsDays: [3650, [30, 3650]],
};
export const DEFAULTS = Object.fromEntries(Object.entries(SCHEMA).map(([k, [d]]) => [k, d]));

const OLD = { permissionMode: v => ({ access: v === 'auto' ? 'auto' : v === 'acceptEdits' ? 'full' : 'ask' }), textSize: v => ({ textScale: Math.round(v / 15 * 100) }) };
export function load() {
  const raw = readJ(F('settings.json'), {});
  const out = { ...DEFAULTS };
  for (const [k, v] of Object.entries(raw)) {
    if (k in SCHEMA) out[k] = v;
    else if (OLD[k] && !(Object.keys(OLD[k](v))[0] in raw)) Object.assign(out, OLD[k](v));
  }
  return out;
}
function valid(k, v) {
  const [d, rule] = SCHEMA[k];
  if (Array.isArray(d)) return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 50) : undefined;
  if (typeof d === 'object') return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
  if (typeof d === 'boolean') return typeof v === 'boolean' ? v : undefined;
  if (typeof d === 'number') { const n = Number(v); if (!Number.isFinite(n)) return; if (rule && rule.length === 2 && rule[1] > rule[0] + 1 && !rule.includes(n)) return Math.min(rule[1], Math.max(rule[0], n)); if (rule && !rule.includes(n) && !(rule.length === 2)) return; return n; }
  if (typeof d === 'string') { if (typeof v !== 'string') return; if (rule && !rule.includes(v)) return; if (k === 'accent' && !/^#[0-9a-f]{6}$/i.test(v)) return; return v.slice(0, 80); }
}
export function save(patch) {
  const cur = load(), changed = [];
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in SCHEMA)) continue;
    const ok = valid(k, v);
    if (ok === undefined) continue;
    if (JSON.stringify(cur[k]) !== JSON.stringify(ok)) { cur[k] = ok; changed.push(k); }
  }
  writeJ(F('settings.json'), cur);
  return { prefs: cur, changed };
}

// ---------- goals, business, profile, owners ----------
export const goals = () => readJ(F('goals.json'), { main: null, sections: {}, past: [] });
export function setGoal(b, goalFile) {
  const g = goals();
  if (b.main) {
    const text = String(b.main.text || '').trim().slice(0, 300); if (!text) return g;
    if (g.main && g.main.text !== text) g.past.unshift({ ...g.main, ended: Date.now(), how: ['switched', 'hit', 'dropped'].includes(b.how) ? b.how : 'switched' });
    g.main = { text, number: String(b.main.number || '').slice(0, 40), unit: String(b.main.unit || '').slice(0, 40), for: b.main.for || 'all', since: g.main?.text === text ? g.main.since : Date.now() };
  }
  if (b.section) { const t = String(b.section.text || '').trim().slice(0, 300); t ? g.sections[b.section.id] = { text: t, since: Date.now() } : delete g.sections[b.section.id]; }
  writeJ(F('goals.json'), g);
  if (goalFile && g.main) { try { fs.mkdirSync(path.dirname(goalFile), { recursive: true }); fs.writeFileSync(goalFile, `# ${ownerName()}'s goal\n\n${g.main.text}${g.main.number ? `\n\nTarget: ${g.main.number} ${g.main.unit}` : ''}\n\nSince ${new Date(g.main.since).toDateString()}.\n` + Object.entries(g.sections).map(([s, x]) => `\n- ${s}: ${x.text}`).join('')); } catch {} }
  return g;
}
export function migrateGoal(goalFile) {
  if (fs.existsSync(F('goals.json'))) return;
  let t = ''; try { t = fs.readFileSync(goalFile, 'utf8').trim(); } catch {}
  writeJ(F('goals.json'), { main: t ? { text: t.replace(/^#.*\n+/, '').split('\n')[0].trim() || t, number: '', unit: '', for: 'all', since: Date.now() } : null, sections: {}, past: [] });
}
const BUSINESS_KEYS = ['name', 'what', 'who', 'why', 'voice', 'hours', 'northStar', 'dailyFocus', 'bottleneck'];
export const business = () => readJ(F('business.json'), {});
export function setBusiness(b) { const cur = business(); for (const k of BUSINESS_KEYS) if (typeof b[k] === 'string') cur[k] = b[k].slice(0, 2000); writeJ(F('business.json'), cur); return cur; }
export const profile = () => readJ(F('profile.json'), { name: '', goesBy: '', fields: [], emails: [], addresses: [], businesses: [] });
// the name chats use for the owner (from data/home.json, set up on first run)
export const ownerName = () => { const h = readJ(F('home.json'), {}); const p = profile(); return h.owner || p.goesBy || p.name || 'the owner'; };
export function setProfile(p) {
  const clean = a => Array.isArray(a) ? a.slice(0, 40).map(x => Object.fromEntries(Object.entries(x || {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k.slice(0, 40), v.slice(0, 400)]))) : [];
  const out = { name: String(p.name || '').slice(0, 80), goesBy: String(p.goesBy || '').slice(0, 80), fields: clean(p.fields), emails: clean(p.emails), addresses: clean(p.addresses), businesses: clean(p.businesses) };
  writeJ(F('profile.json'), out);
  // the file chats read when a form needs the owner's details (stays on this Mac)
  const lines = [`# ${out.goesBy || out.name || 'Owner'}'s details for forms and sign-ups`, `Use only to fill a form or sign-up they asked for. Never send, post or share these.`, '', `Name: ${out.name}${out.goesBy ? ` (goes by ${out.goesBy})` : ''}`,
    ...out.fields.map(f => `${f.label}: ${f.value}`), ...out.emails.map(e => `Email (${e.label || 'sign-ups'}): ${e.value}`),
    ...out.addresses.map(a => `${a.label || 'Address'}: ${a.value}`), ...out.businesses.flatMap(b => [`\n## Business: ${b.name}`, ...Object.entries(b).filter(([k]) => k !== 'name').map(([k, v]) => `${k}: ${v}`)])];
  fs.writeFileSync(F('profile.md'), lines.join('\n') + '\n', { mode: 0o600 });
  return out;
}
const OWNER_SEED = [['build', 'system'], ['fix', 'system'], ['website', 'system'], ['app', 'system'], ['automation', 'system'], ['social post', 'ceo'], ['carousel', 'ceo'], ['email', 'ceo'], ['ads', 'ceo'], ['content', 'ceo'], ['music promo', 'music'], ['people', 'personal'], ['contacts', 'personal'], ['network', 'personal'], ['introductions', 'personal']];
export const owners = () => readJ(F('owners.json'), OWNER_SEED.map(([job, owner]) => ({ job, owner })));
export function setOwners(list) { const out = (Array.isArray(list) ? list : []).filter(x => x && x.job && x.owner).slice(0, 80).map(x => ({ job: String(x.job).slice(0, 40), owner: String(x.owner).slice(0, 40) })); writeJ(F('owners.json'), out); return out; }

// ---------- what chats are told, from the settings ----------
const STYLE = { plain: 'Answer plainly and briefly.', why: 'Answer plainly, and add one short line on why when you make a choice.', teach: 'Answer plainly, and teach as you go: explain each step in simple words so the owner learns it.' };
export function promptLines(chat, prefs, ctx) {
  const g = goals(), b = business(), L = [], o = ownerName();
  if (g.main) L.push(`${o}'s main goal: ${g.main.text}${g.main.number ? ` (target ${g.main.number} ${g.main.unit})` : ''}.`);
  const sg = ctx.sectionId && g.sections[ctx.sectionId]; if (sg) L.push(`This section's goal: ${sg.text}.`);
  const bl = [['Business', b.name], [`What ${o} does`, b.what], ['Who it is for', b.who], ['Why people pick them', b.why], ['Brand voice', b.voice], ['Working hours', b.hours], ['North star', b.northStar], ['Daily focus', b.dailyFocus], ['Biggest bottleneck', b.bottleneck]].filter(([, v]) => v && v.trim());
  if (bl.length) L.push('About the business: ' + bl.map(([k, v]) => `${k}: ${v.trim()}`).join(' | '));
  L.push(STYLE[prefs.answerStyle] || STYLE.plain);
  if (prefs.replyLanguage !== 'match') L.push(`Always reply in ${prefs.replyLanguage}.`);
  if (fs.existsSync(F('profile.md'))) L.push(`${o}'s contact, address and business details for forms are in ${F('profile.md')}. Read it only when a form or sign-up they asked for needs them; never send or post them.`);
  if (!prefs.toolPages) L.push('Do not make HQ pages in this chat; answer in the chat.');
  if (!prefs.toolFiles) L.push(`Do not hand ${o} files to open; answer in the chat.`);
  if (chat.project === 'ceo') { const o = owners(); if (o.length) L.push('Who owns what (send each kind of job to its owner): ' + o.map(x => `${x.job} → ${x.owner}`).join(', ') + '.'); }
  return L;
}

// ---------- how each chat's Claude starts, from the settings ----------
const EFF = ['low', 'medium', 'high', 'xhigh', 'max'];
export function runnerSetup(chat, prefs) {
  const head = chat.kind === 'ceo' || chat.project === 'ceo';
  let model = chat.modelSet && chat.model ? chat.model : head ? prefs.headModel : prefs.workerModel;
  let effort = chat.effort || (head ? prefs.headEffort : prefs.workerEffort);
  if (prefs.effortCap && EFF.indexOf(effort) > EFF.indexOf(prefs.effortCap)) effort = prefs.effortCap;
  if (prefs.oneM && /opus|sonnet/.test(model)) model += '[1m]';
  const args = ['--model', model, '--effort', effort];
  if (prefs.access === 'auto') args.push('--permission-mode', 'auto');
  if (prefs.fallbackModel && prefs.fallbackModel !== model) args.push('--fallback-model', prefs.fallbackModel);
  { const up = path.join(DATA, 'uploads'); fs.mkdirSync(up, { recursive: true }); args.push('--add-dir', path.resolve(up)); }  // files attached in the composer
  for (const d of prefs.extraDirs) { const p = d.replace(/^~/, HOME); if (fs.existsSync(p)) args.push('--add-dir', p); }
  if (prefs.allowRules.length) args.push('--allowedTools', ...prefs.allowRules);
  if (prefs.denyRules.length) args.push('--disallowedTools', ...prefs.denyRules);
  if (prefs.toolBrowser) args.push('--chrome');
  const s = { autoCompactWindow: prefs.compactAt, autoMemoryEnabled: prefs.memoryAcross, showThinkingSummaries: prefs.thinkingSummaries, fastMode: prefs.fastMode };
  if (prefs.gitSign === 'off') { s.includeCoAuthoredBy = false; s.attribution = { commit: '', pr: '' }; }
  args.push('--settings', JSON.stringify(s));
  const env = {};
  if (prefs.helperModel) env.CLAUDE_CODE_SUBAGENT_MODEL = prefs.helperModel;
  Object.assign(env, keyEnv(chat.project));
  return { args, env, model, effort, nice: prefs.keepMacFast ? 5 : 0 };
}

// ---------- your stops: in Full access these still ask the owner ----------
const STOPS = {
  money: /stripe|checkout|payment|purchase|\bbuy\b|refund|\bcharge\b|billing|invoice|subscribe|gpu_rent|transfer funds/i,
  sending: /send_?(mail|message|imessage|draft|email|chat_message|channel_message)|outlook_send|reply_?(to)?_?(mail|message|thread)?$|\bforward\b|teams_(send|reply)|send_message|mail\s+-s|osascript.*send/i,
  posting: /publish|post_?(to|status|tweet)?|tiktok|instagram|meta_ads_write|upload_?(video|post|story)|share_(project|file)|deploy_website/i,
  deleting: /\brm\s|\brmdir\b|trash|delete|\bunlink\b|git\s+(clean|reset\s+--hard|push\s+--force)|drop\s+table|truncate/i,
};
export function stopFor(tool, input, prefs) {
  const text = tool === 'Bash' ? String(input?.command || '') : tool.startsWith('mcp__') ? tool + ' ' + JSON.stringify(input || {}).slice(0, 2000) : '';
  if (!text) return null;
  for (const [k, re] of Object.entries(STOPS)) {
    if (!prefs['stop' + k[0].toUpperCase() + k.slice(1)]) continue;
    if (tool.startsWith('mcp__') ? re.test(tool) || (k === 'deleting' && /delete|trash/i.test(tool)) : re.test(text)) return k;
  }
  return null;
}
export const stopLog = () => readJ(F('stops.json'), []);
export function logStop(kind, what, chatTitle) { const l = stopLog(); l.unshift({ kind, what: String(what).slice(0, 160), chat: chatTitle, at: Date.now() }); writeJ(F('stops.json'), l.slice(0, 200)); }

// ---------- API keys: values live in the macOS Keychain, only names and the last 4 here ----------
const KC = 'HQ API key';
export const keysMeta = () => readJ(F('keys.json'), []);
export function addKey({ name, value, scope, label }) {
  name = String(name || '').toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 60); value = String(value || '').trim(); scope = String(scope || 'global').slice(0, 40);
  if (!name || !value) throw new Error('A key needs a name and a value.');
  execFileSync('/usr/bin/security', ['add-generic-password', '-U', '-s', KC, '-a', `${scope}:${name}`, '-w', value], { stdio: 'ignore' });
  const m = keysMeta().filter(k => !(k.name === name && k.scope === scope));
  m.push({ name, scope, label: String(label || '').slice(0, 60), last4: value.slice(-4), added: Date.now() });
  writeJ(F('keys.json'), m); return m;
}
export function removeKey({ name, scope }) {
  try { execFileSync('/usr/bin/security', ['delete-generic-password', '-s', KC, '-a', `${scope}:${name}`], { stdio: 'ignore' }); } catch {}
  const m = keysMeta().filter(k => !(k.name === name && k.scope === scope)); writeJ(F('keys.json'), m); return m;
}
function readKey(scope, name) { try { return execFileSync('/usr/bin/security', ['find-generic-password', '-s', KC, '-a', `${scope}:${name}`, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } }
let sectionOfProject = () => null;
export function setSectionLookup(fn) { sectionOfProject = fn; }
export function keyEnv(project) {
  const env = {}, sec = sectionOfProject(project);
  for (const k of keysMeta().filter(k => k.scope === 'global')) { const v = readKey('global', k.name); if (v) env[k.name] = v; }
  if (sec) for (const k of keysMeta().filter(k => k.scope === sec)) { const v = readKey(sec, k.name); if (v) env[k.name] = v; }
  return env;
}
export const checkKeys = () => keysMeta().map(k => ({ ...k, works: !!readKey(k.scope, k.name) }));

// ---------- Claude Code's own settings file (keep chats for) ----------
export function setClaudeSetting(key, value) {
  const f = `${HOME}/.claude/settings.json`, bak = F('claude-settings.backup.json');
  const s = readJ(f, {}); if (!fs.existsSync(bak)) writeJ(bak, s);
  if (s[key] === value) return; s[key] = value; writeJ(f, s);
}

// ---------- Mac helpers ----------
let caff = null;
export function keepAwake(on) {
  if (on && !caff) { caff = execFile('/usr/bin/caffeinate', ['-i']); caff.on('exit', () => { caff = null; }); }
  if (!on && caff) { caff.kill(); caff = null; }
}
export const awake = () => !!caff;
const APP = `${HOME}/Applications/HQ.app`;
export function loginItem(on) {
  const list = () => { try { return execFileSync('/usr/bin/osascript', ['-e', 'tell application "System Events" to get the name of every login item'], { encoding: 'utf8', timeout: 8000 }); } catch { return null; } };
  if (on === undefined) { const l = list(); return l === null ? null : /\bHQ\b/.test(l); }
  try {
    if (on) execFileSync('/usr/bin/osascript', ['-e', `tell application "System Events" to make login item at end with properties {path:"${APP}", hidden:false}`], { timeout: 8000 });
    else execFileSync('/usr/bin/osascript', ['-e', 'tell application "System Events" to delete login item "HQ"'], { timeout: 8000 });
  } catch (e) { throw new Error('macOS did not allow it. Allow HQ under System Settings > Privacy & Security > Automation.'); }
  return loginItem();
}
export function banner(title, text, prefs, force = false) {
  if (!force) {
    if (!prefs.notify) return false;
    if (prefs.quietOn) { const h = new Date().getHours(), { quietFrom: a, quietTo: b } = prefs; if (a > b ? (h >= a || h < b) : (h >= a && h < b)) return false; }
  }
  const q = s => String(s).replace(/["\\]/g, ' ').slice(0, 200);
  execFile('/usr/bin/osascript', ['-e', `display notification "${q(text)}" with title "${q(prefs.appName || 'HQ')}" subtitle "${q(title)}"`]);
  return true;
}
export function disk() { try { const l = execFileSync('/bin/df', ['-k', HOME], { encoding: 'utf8' }).trim().split('\n').pop().split(/\s+/); const total = +l[1], free = +l[3]; return { total: Math.round(total / 1048576), free: Math.round(free / 1048576), pct: Math.round((1 - free / total) * 100) }; } catch { return null; } }
export function version(root) {
  const git = a => { try { return execFileSync('/usr/bin/git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
  const log = git(['log', '-20', '--format=%h|%ct|%s']).split('\n').filter(Boolean).map(l => { const [h, t, ...s] = l.split('|'); return { hash: h, at: +t * 1000, text: s.join('|') }; });
  return { version: git(['describe', '--tags', '--always']) || 'not saved yet', changes: log, unsaved: git(['status', '--porcelain']).split('\n').filter(Boolean).length };
}
