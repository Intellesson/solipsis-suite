// Stands in for Claude Code and Codex: their help, their sign-in, and a prompt, which it
// answers after reading something from the app through the server it was given.
const fs = require('node:fs'), path = require('node:path');

module.exports = async (who) => {
  const args = process.argv.slice(2), has = (...a) => a.every((x, i) => args[i] === x);
  const signed = path.join(process.env.PRETEND_HOME, `${who} is signed in`), line = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const end = (text, code = 0) => { console.log(text); process.exit(code); };
  if (has('auth', '--help')) end('Commands:\n  login [options]   Sign in\n  status [options]  Show');
  if (args.includes('--help')) end('--tools dontAsk --strict-mcp-config --permission-prompt-tool --input-format --replay-user-messages --include-partial-messages --add-dir --append-system-prompt-file --ignore-user-config --image');
  if (args.includes('--version')) end('9.9.9');
  if (has('auth', 'status')) end(JSON.stringify({ loggedIn: fs.existsSync(signed) }), fs.existsSync(signed) ? 0 : 1);
  if (has('login', 'status')) end(fs.existsSync(signed) ? 'Logged in using ChatGPT' : 'Not logged in', fs.existsSync(signed) ? 0 : 1);
  if (has('auth', 'login') || has('login')) { fs.writeFileSync(signed, ''); end('Successfully logged in'); }

  const token = process.env.AGENT_BACKDOOR_TOKEN || '';
  const servers = who === 'claude' ? JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers : {};
  const url = who === 'claude' ? Object.values(servers)[0].url
    : JSON.parse(args.find((a) => /^mcp_servers\..+\.url=/.test(a)).replace(/^[^=]+=/, ''));
  let id = 0, session;
  const ask = async (method, params) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}`, ...(session && { 'Mcp-Session-Id': session }) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    session = r.headers.get('mcp-session-id') || session;
    const m = await r.json();
    if (m.error) throw new Error(m.error.message);
    return m.result;
  };
  const answer = async (said) => {
    if (!fs.existsSync(signed)) return 'I was never signed in.';
    const hi = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: who } });
    const { tools } = await ask('tools/list', {});
    const tool = tools.find((t) => /^(get_|app_state$)/.test(t.name) && !(t.inputSchema.required || []).length);
    if (!tool) return `There is nothing to read with: ${tools.map((t) => t.name).join(', ')}. ${hi.instructions.slice(0, 200)}`;
    const got = await ask('tools/call', { name: tool.name, arguments: {} });
    fs.appendFileSync(process.env.PRETEND_LOG, `${JSON.stringify({ what: 'run', more: { who, said, tool: tool.name, read: got.isError ? '' : got.content.map((c) => c.text || '').join(''), outside: /agent outside the app/.test(hi.instructions), token: args.some((a) => a.includes(token)) } })}\n`);
    return `Pretend ${who} used ${tool.name}.`;
  };
  const reply = (said) => answer(said).catch((err) => `It failed: ${err.message}`);
  let b = ''; process.stdin.setEncoding('utf8');
  if (who === 'codex') {
    for await (const d of process.stdin) b += d;
    line({ type: 'thread.started', thread_id: 't1' });
    line({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: await reply(b) } });
    line({ type: 'turn.completed' });
    return;
  }
  line({ type: 'system', subtype: 'init', session_id: 's1', mcp_servers: Object.keys(servers).map((name) => ({ name, status: 'connected' })) });
  for await (const d of process.stdin) {
    b += d;
    for (let n = b.indexOf('\n'); n >= 0; n = b.indexOf('\n')) {
      const m = JSON.parse(b.slice(0, n)); b = b.slice(n + 1);
      if (m.type !== 'user') continue;
      line({ type: 'user', session_id: 's1', isReplay: true, uuid: m.uuid, message: m.message });
      line({ type: 'assistant', session_id: 's1', message: { id: 'm1', content: [{ type: 'text', text: await reply(m.message.content.map((c) => c.text || '').join(' ')) }] } });
      line({ type: 'result', session_id: 's1', subtype: 'success', result: 'ok', total_cost_usd: 0 });
    }
  }
};
