#!/usr/bin/env node
// hq_team: an MCP tool (stdio) that lets a chat in HQ message the owner's other chats.
const BASE = `http://127.0.0.1:${process.env.HQ_PORT || 4800}`, me = process.env.HQ_CHAT_ID || '';
const post = async (p, body) => (await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify({ ...body, from: me }) })).json();
const str = description => ({ type: 'string', description });
const TOOLS = [
  { name: 'tell', description: 'Message another of the owner\'s chats inside HQ. It stays on this Mac and is not email or a text.', inputSchema: { type: 'object', properties: { to: str('A manager\'s short name (like "sales"), a chat id or exact title, or "manager" for the one above you'), message: str('What you need, by when, and where the proof is. Short.'), fyi: { type: 'boolean', description: 'true when it can wait: it wakes nobody and is read with their next message' } }, required: ['to', 'message'] } },
  { name: 'read', description: 'Read another chat\'s latest messages.', inputSchema: { type: 'object', properties: { chat: str('Short name, id or title'), count: { type: 'number' } }, required: ['chat'] } },
  { name: 'list', description: 'Everyone on the team: the managers and the job chats under each.', inputSchema: { type: 'object', properties: {} } },
  { name: 'start', description: 'CEO and managers only: open a new job chat with its whole brief.', inputSchema: { type: 'object', properties: { title: str('Short name'), brief: str('The whole job: what to make, the files, what done looks like'), under: str('The manager it goes under; leave out for yourself') }, required: ['title', 'brief'] } },
];
async function run(n, a) {
  if (n === 'tell') return post('/api/team/tell', { to: a.to, text: a.message, fyi: !!a.fyi });
  if (n === 'read') return post('/api/team/read', { to: a.chat, n: a.count });
  if (n === 'start') return post('/api/team/start', { title: a.title, text: a.brief, under: a.under });
  if (n === 'list') return (await (await fetch(BASE + '/api/team')).json()).team;
  return { error: 'unknown tool' };
}
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
let buf = '';
process.stdin.on('data', async d => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!l) continue;
    let m; try { m = JSON.parse(l); } catch { continue; }
    if (m.id === undefined) continue;
    if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'hq_team', version: '1' } } });
    else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } });
    else if (m.method === 'tools/call') { let r; try { r = await run(m.params.name, m.params.arguments || {}); } catch (e) { r = { error: e.message }; } out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(r, null, 1) }], isError: !!r?.error } }); }
    else if (m.method === 'ping') out({ jsonrpc: '2.0', id: m.id, result: {} });
    else out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
  }
});
process.stdin.on('end', () => process.exit(0));
