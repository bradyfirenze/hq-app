// "Send it for me" on To Send email cards (the owner 12-18): a one-off Claude sends the email through the Microsoft 365 connector (his Dayjob Outlook).
// HQ answers the send's permission prompt itself and swaps in the exact to, subject and message from the card, so nothing else can go out.
// Every other tool is turned down. Claude.ai connectors load a few seconds after Claude starts, so the ask goes in after a short wait.
import { spawn } from 'node:child_process';

const SEND = 'mcp__claude_ai_Microsoft_365__outlook_send_mail';
const WAIT = +(process.env.HQ_MAIL_WAIT || 12000);

export function sendMail({ claude, env, cwd, to, subject, msg }) {
  const exact = { to: [to], subject, body: msg, bodyType: 'text' };
  return new Promise(done => {
    const p = spawn(claude, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', 'claude-sonnet-5-5',
      '--tools', 'ToolSearch', '--allowedTools', 'ToolSearch', '--permission-prompt-tool', 'stdio', '--setting-sources', '', '--no-session-persistence'], { cwd, env });
    let buf = '', asked = false, sendId = null, out = null;
    const end = r => { if (out) return; out = r; clearTimeout(t); try { p.stdin.end(); } catch {} setTimeout(() => { try { p.kill(); } catch {} }, 2000); done(r); };
    const t = setTimeout(() => end({ ok: false, error: sendId ? 'Outlook did not answer in time. Check Sent before trying again.' : 'Took too long to reach Outlook. Nothing was sent.' }), 180_000);
    const w = o => { try { p.stdin.write(JSON.stringify(o) + '\n'); } catch {} };
    p.on('error', () => end({ ok: false, error: 'Could not start Claude. Nothing was sent.' }));
    p.on('exit', () => end({ ok: false, error: sendId ? 'Stopped before Outlook answered. Check Sent before trying again.' : 'Could not reach Outlook. Nothing was sent.' }));
    p.stderr.on('data', () => {}); p.stdin.on('error', () => {});
    p.stdout.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
          const ok = m.request.tool_name === SEND && !asked;
          if (ok) asked = true;
          w({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: ok ? { behavior: 'allow', updatedInput: exact } : { behavior: 'deny', message: 'Only the one email send is allowed here.' } } });
        } else if (m.type === 'control_request') w({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'not supported' } });
        if (m.type === 'assistant') for (const c of m.message?.content || []) if (c.type === 'tool_use' && c.name === SEND) sendId = c.id;
        if (m.type === 'user') for (const c of m.message?.content || []) if (c.type === 'tool_result' && sendId && c.tool_use_id === sendId) {
          const txt = (Array.isArray(c.content) ? c.content.map(x => x.text || '').join(' ') : String(c.content || '')).slice(0, 200);
          end(c.is_error ? { ok: false, error: `Outlook said no: ${txt || 'no reason given'}. Nothing was sent.` } : { ok: true });
        }
        if (m.type === 'result') end({ ok: false, error: sendId ? 'No answer from Outlook. Check Sent before trying again.' : 'Could not reach Outlook. Nothing was sent.' });
      }
    });
    setTimeout(() => w({ type: 'user', message: { role: 'user', content: `Send one email with the Microsoft 365 outlook_send_mail tool. Load it first with ToolSearch (query "select:${SEND}"). Call it exactly once with to ${JSON.stringify(exact.to)}, subject ${JSON.stringify(subject)}, bodyType "text" and this body, word for word:\n\n${msg}\n\nDo nothing else, then reply SENT or FAILED.` } }), WAIT);
  });
}
