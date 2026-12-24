// Phone notifications (the owner 12-15). HQ starts by notifying for a lot, and every notification opens HQ with two buttons:
// "I needed this" and "Don't notify me for these". A "don't" mutes that kind; Settings can turn it back on.
// Sends through Apple's push service with the owner's own APNs key (data/apns.json + the .p8 file it names). The key never
// leaves this Mac and is never shown. With no key yet, notifications are still logged so the owner can see what would have come.
import fs from 'node:fs';
import path from 'node:path';
import http2 from 'node:http2';
import crypto from 'node:crypto';

let DIR, CFGF, log = () => {}, quiet = () => false;
const TOPIC = 'com.brady.hq.phone';
export const KINDS = {
  send: 'Messages waiting for you to send',
  approve: 'A chat needs your OK to do something',
  'stop:money': 'A chat wants to spend money',
  'stop:sending': 'A chat wants to send something as you',
  'stop:posting': 'A chat wants to post',
  'stop:deleting': 'A chat wants to delete something',
  question: 'A chat is asking you a question',
  agent: 'A chat says someone is waiting on you',
  review: 'Something to review',
  decide: 'A decision to make',
  error: 'A chat stopped with an error',
  limit: 'Your Claude plan hit its limit',
  test: 'Test notifications',
};
const F = n => path.join(DIR, n);
const read = (n, d) => { try { return JSON.parse(fs.readFileSync(F(n), 'utf8')); } catch { return d; } };
const write = (n, v) => { fs.writeFileSync(F(n) + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(F(n) + '.tmp', F(n)); };

export function init(dataDir, logger, isQuiet) {
  if (isQuiet) quiet = isQuiet;
  DIR = path.join(dataDir, 'notify'); CFGF = path.join(dataDir, 'apns.json'); log = logger || log;
  fs.mkdirSync(DIR, { recursive: true });
}
const prefs = () => read('prefs.json', { muted: {}, votes: {}, since: Date.now() });
const devices = () => read('devices.json', []);
export const history = () => read('log.json', []);
export const isQuiet = () => !!quiet();

// ---------- Apple push ----------
function cfg() {
  if (process.env.HQ_TEST_COPY === '1') return null;  // a test copy carries the owner's key and phone: it must never buzz the real iPhone
  try {
    const c = JSON.parse(fs.readFileSync(CFGF, 'utf8')), file = path.resolve(path.dirname(CFGF), c.keyFile || '');
    if (!c.keyId || !c.teamId || !fs.existsSync(file)) return null;
    return { ...c, key: fs.readFileSync(file, 'utf8') };
  } catch { return null; }
}
let jwt = null;
function token(c) {
  if (jwt && jwt.kid === c.keyId && Date.now() - jwt.at < 40 * 6e4) return jwt.t;
  const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b({ alg: 'ES256', kid: c.keyId }) + '.' + b({ iss: c.teamId, iat: Math.floor(Date.now() / 1000) });
  const sig = crypto.sign('sha256', Buffer.from(head), { key: c.key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  jwt = { kid: c.keyId, at: Date.now(), t: head + '.' + sig };
  return jwt.t;
}
function apns(c, dev, payload) {
  return new Promise(res => {
    const host = dev.env === 'production' ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
    let s; try { s = http2.connect(host, { autoSelectFamilyAttemptTimeout: 2500 }); } catch (e) { return res({ ok: false, why: String(e.message || e) }); }
    const done = r => { try { s.close(); } catch {} res(r); };
    s.on('error', e => done({ ok: false, why: String(e.message || e) }));
    s.setTimeout(15000, () => done({ ok: false, why: 'timeout' }));
    const q = s.request({ ':method': 'POST', ':path': '/3/device/' + dev.token, authorization: 'bearer ' + token(c), 'apns-topic': TOPIC,
      'apns-push-type': 'alert', 'apns-priority': '10', 'apns-collapse-id': payload.n.slice(0, 60) });
    let code = 0, body = '';
    q.on('response', h => { code = h[':status']; }); q.setEncoding('utf8'); q.on('data', d => body += d);
    q.on('end', () => done({ ok: code === 200, code, why: code === 200 ? '' : body.slice(0, 200) }));
    q.on('error', e => done({ ok: false, why: String(e.message || e) }));
    q.end(JSON.stringify(payload));
  });
}

// ---------- the public bits ----------
export function state() {
  const p = prefs(), h = history(), c = cfg(), d = devices();
  const counts = {}; for (const x of h) counts[x.cat] = (counts[x.cat] || 0) + 1;
  return { ready: !!c && d.length > 0, key: !!c, devices: d.map(x => ({ name: x.name, env: x.env, at: x.at })), muted: p.muted, votes: p.votes,
    kinds: Object.entries(KINDS).map(([k, label]) => ({ k, label, muted: !!p.muted[k], sent: counts[k] || 0, yes: p.votes[k]?.yes || 0, no: p.votes[k]?.no || 0 })),
    trainUntil: (p.since || Date.now()) + 7 * 864e5 };
}
export function register(b) {
  const t = String(b.token || '').replace(/[^0-9a-f]/gi, '');
  if (t.length < 32 || t.length > 200) return { error: 'bad token' };
  const d = devices().filter(x => x.token !== t);
  d.push({ token: t, env: b.env === 'production' ? 'production' : 'development', name: String(b.name || 'iPhone').slice(0, 60), at: Date.now() });
  write('devices.json', d.slice(-4)); log('push: phone registered', b.name || '');
  return { ok: true };
}
export const item = id => history().find(x => x.id === id) || null;
export const label = cat => KINDS[cat] || cat;
// what the owner said about how notifications should look; the writer follows these
export const notes = () => (prefs().notes || []).slice(-15);
export function note(id, text) {
  const h = history(), x = h.find(y => y.id === id); text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500); if (!x || !text) return { error: 'gone' };
  const p = prefs(); p.notes = [...(p.notes || []).filter(n => !(n.id === id && n.text === text)), { id, at: Date.now(), cat: x.cat, was: `${x.title}: ${x.body}`.slice(0, 260), text }].slice(-40); x.note = text;
  write('prefs.json', p); write('log.json', h); log('push note', x.cat, text.slice(0, 120)); return { ok: true };
}
export function vote(id, keep) {
  const h = history(), x = h.find(y => y.id === id); if (!x) return { error: 'gone' };
  const p = prefs(), v = p.votes[x.cat] ||= { yes: 0, no: 0 };
  if (x.vote) v[x.vote === 'yes' ? 'yes' : 'no'] = Math.max(0, v[x.vote === 'yes' ? 'yes' : 'no'] - 1);
  x.vote = keep ? 'yes' : 'no'; v[x.vote]++;
  if (keep) delete p.muted[x.cat]; else p.muted[x.cat] = Date.now();
  write('prefs.json', p); write('log.json', h);
  return { ok: true, cat: x.cat, label: KINDS[x.cat] || x.cat, muted: !keep };
}
export function mute(cat, on) { const p = prefs(); if (on) p.muted[cat] = Date.now(); else delete p.muted[cat]; write('prefs.json', p); return { ok: true }; }

const recent = new Map();
// cat: one of KINDS; hash: where tapping it opens in HQ (#/c/<chat>, #/decisions)
// more.short(): a shorter line to show on the lock screen (null = it was answered meanwhile, don't send); more.ref: the card or question it is about
export async function notify(cat, title, body, hash = '', force = false, more = {}) {
  title = String(title || 'HQ').replace(/\s+/g, ' ').trim().slice(0, 120); const full = String(body || '').trim().slice(0, 2000); body = String(body || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const p = prefs(), sig = cat + '|' + title + '|' + body + (/^stop:(sending|posting)$/.test(cat) && more.ref?.key ? '|' + more.ref.key : ''); // two different held posts with the same label each get their alert
  if (!force && p.muted[cat]) return { skipped: 'muted' };
  if (!force && Date.now() - (recent.get(sig) || 0) < 10 * 6e4) return { skipped: 'same one just went' };
  recent.set(sig, Date.now()); if (recent.size > 300) recent.clear();
  if (!p.since) { p.since = Date.now(); write('prefs.json', p); }
  if (more.short) { const b = await more.short().catch(() => ''); if (b === null) return { skipped: 'already answered' }; if (b) body = String(b).replace(/\s+/g, ' ').trim().slice(0, 180); }
  const id = 'n' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
  const x = { id, at: Date.now(), cat, title, body, hash: String(hash || '').slice(0, 200), ...(full !== body ? { full } : {}), ...(more.ref ? { ref: more.ref } : {}), sent: [] };
  const c = cfg(), d = devices(), hush = !force && quiet();
  if (hush) x.sent.push('quiet hours');
  else if (c) for (const dev of d) {
    const pl = { aps: { alert: { title, body }, sound: 'default', 'thread-id': cat }, n: id, hash: x.hash };
    let r = await apns(c, dev, pl); if (!r.ok && !r.code) r = await apns(c, dev, pl); // a dropped connection gets one more try
    if (/BadDeviceToken/.test(r.why || '')) { // maybe only the wrong Apple server: try the other one before forgetting the phone
      const env = dev.env === 'production' ? 'development' : 'production', r2 = await apns(c, { ...dev, env }, pl);
      if (r2.ok) { r = r2; write('devices.json', devices().map(y => y.token === dev.token ? { ...y, env } : y)); }
    }
    x.sent.push(r.ok ? 'ok' : `${r.code || ''} ${r.why}`.trim());
    if (r.code === 410 || /BadDeviceToken|Unregistered/.test(r.why || '')) write('devices.json', devices().filter(y => y.token !== dev.token));
  }
  if (hush) {} else if (!c) x.sent.push('no key yet'); else if (!d.length) x.sent.push('no phone yet');
  log('push', cat, title, x.sent.join(',') || '-');
  write('log.json', [x, ...history()].slice(0, 300));
  return { id, sent: x.sent };
}
