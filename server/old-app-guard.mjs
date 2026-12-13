// A chat that moved to HQ from another app must not call the old app's commands any more: say what to use instead.
let b = ''; process.stdin.on('data', d => b += d).on('end', () => {
  let c = ''; try { c = String(JSON.parse(b).tool_input?.command || ''); } catch {}
  if (!/LOYA OS["']?\/bin\/|(^|[\s;&|"'(/])(loya-os)(\s+(send|start|mail|archive|routine|ready|move|seats|chats|action|whoami|forward)\b|["']\s+(send|start|mail|archive|routine|ready|move|seats|chats|action|whoami|forward)\b)/.test(c)) return;
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'This chat runs in HQ now, so the old app\'s commands are off. Message a chat: ~/HQ-App/bin/hq tell <name or id> "..." (or the hq_team tool). Other commands: ~/HQ-App/bin/hq help. If this command only needed to look something up, do it another way.' } }));
});
