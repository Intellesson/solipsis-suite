// The Agent Backdoor in every app beside this folder, in one go: each is started from source,
// on the second monitor and without the focus, in a pretend home with pretend agents (backdoors/agent.cjs), a
// pretend API and no internet, and is used as a person would use it. Nobody's own settings,
// sign-ins or keys are read or changed.
//   npm run backdoors            every app
//   npm run backdoors -- clip    only those with "clip" in their name or folder
// An app is any folder beside this one that has electron/other-agents.js.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), beside = path.join(here, '..', '..'), WIN = process.platform === 'win32';
const only = process.argv.slice(2).map((a) => a.toLowerCase()), listed = JSON.parse(fs.readFileSync(path.join(here, '..', 'apps.json'), 'utf8'));
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const sleep = (ms) => new Promise((go) => setTimeout(go, ms));
const freePort = () => new Promise((go) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => go(port)); }); });

// Most of the suite shares one panel; an app without app/brand.json has its own.
const SHARED = {
  page: /^app:/, open: 'if (!document.body.classList.contains("claude-open")) (await import("/js/claude.js")).toggleBackdoor(true);',
  panel: '#claude', picks: '#claude-agent button', input: '#claude-input', send: '#claude-send', log: '#claude-log', programs: '#claude-programs',
};
const OWN = {
  page: /^http:\/\/localhost:/, open: 'if (!document.body.classList.contains("with-agent-panel")) (await import("/studio/ext/registry.js")).commands.get("window.agent-backdoor").run();',
  panel: '.agent-panel', picks: '.bd-seg button', input: '.agent-panel textarea', send: '.agent-panel [data-do=send]', log: '.bd-log', programs: '.bd-programs',
};
const apps = fs.readdirSync(beside, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(beside, d.name, 'electron', 'other-agents.js'))).map((d) => {
  const dir = path.join(beside, d.name), brand = read(path.join(dir, 'app', 'brand.json'));
  return { dir, ui: brand ? SHARED : OWN, name: brand?.name || listed.find((a) => path.resolve(here, '..', a.folder) === path.resolve(dir))?.name || d.name };
});

async function check(app) {
  const { ui } = app, lines = [], began = Date.now(); let fails = 0;
  const ok = (name, good, got) => { if (!good) fails++; lines.push(`${good ? 'ok  ' : 'FAIL'} ${process.env.ALL ? `${String(Math.round((Date.now() - began) / 1000)).padStart(3)} s ` : ''}${name}${good ? '' : ` ${JSON.stringify(got ?? null).slice(0, 500)}`}`); return !!good; };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backdoors-')), at = (...p) => path.join(tmp, ...p);
  const home = at('home'), data = at('data'), bin = at('bin'), log = at('log.txt'), cursor = at('home', '.cursor', 'mcp.json');
  const roaming = WIN ? at('home', 'AppData', 'Roaming') : at('home', '.config'), code = path.join(process.platform === 'darwin' ? at('home', 'Library', 'Application Support') : roaming, 'Code', 'User');
  for (const d of [data, bin, code, path.dirname(cursor), at('home', 'AppData', 'Local'), at('home', 'Documents')]) fs.mkdirSync(d, { recursive: true });
  const theirs = '{"mcpServers":{"theirs":{"command":"x"}}}', commented = '{\n  // mine\n  "servers": {}\n}\n';
  fs.writeFileSync(cursor, theirs); fs.writeFileSync(path.join(code, 'mcp.json'), commented); fs.writeFileSync(log, '');
  fs.writeFileSync(path.join(bin, 'package.json'), '{"version":"9.9.9"}');
  const program = (who) => (WIN ? path.join(bin, `${who}.cmd`) : path.join(bin, who));
  for (const who of ['claude', 'codex']) {
    const js = `require(${JSON.stringify(path.join(here, 'backdoors', 'agent.cjs'))})('${who}');\n`;
    if (WIN) { fs.writeFileSync(path.join(bin, `${who}.js`), js); fs.writeFileSync(program(who), `@node "%dp0%\\${who}.js" %*\r\n`); } else fs.writeFileSync(program(who), `#!${process.execPath}\n${js}`, { mode: 0o755 });
  }
  fs.writeFileSync(at('home', 'claude is signed in'), '');
  const notes = (what) => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((n) => n.what === what).map((n) => n.more);

  // A service that speaks as OpenAI's does, and wants its key.
  const KEY = 'pretend-key-4711', asked = [];
  const service = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => {
    if (q.headers.authorization !== `Bearer ${KEY}`) { r.writeHead(401).end('{"error":{"message":"bad key"}}'); return; }
    if (q.url.endsWith('/models')) { r.setHeader('content-type', 'application/json'); r.end('{"data":[{"id":"pretend-model"},{"id":"vendor/second"}]}'); return; }
    const v = JSON.parse(b), done = v.messages.some((m) => m.role === 'tool'); asked.push(v);
    const tell = (delta, why = null) => r.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: why }] })}\n\n`);
    r.setHeader('content-type', 'text/event-stream');
    if (done) tell({ content: 'Pretend service is done.' }, 'stop');
    else tell({ tool_calls: [{ index: 0, id: 'a', function: { name: v.tools.map((t) => t.function).find((t) => /^(get_|app_state$)/.test(t.name) && !(t.parameters.required || []).length).name, arguments: '{}' } }] }, 'tool_calls');
    r.end('data: [DONE]\n\n');
  }); });
  await new Promise((go) => service.listen(0, '127.0.0.1', go));

  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_RUN_AS_NODE|CLAUDE|ANTHROPIC|OPENAI|CODEX|PATH$)/i.test(k)));
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: at('home', 'AppData', 'Local'), XDG_CONFIG_HOME: roaming, PRETEND_HOME: home, PRETEND_LOG: log, PRETEND_USER_DATA: data,
    PATH: [bin, ...(WIN ? [path.join(process.env.SystemRoot, 'System32'), process.env.SystemRoot, path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0')] : ['/usr/bin', '/bin'])].join(path.delimiter),
    NARRATIVE_STUDIO_DATA_DIR: at('books'), STUDIO_PORT: String(await freePort()) });
  const port = await freePort();
  const p = spawn(path.join(app.dir, 'node_modules', 'electron', 'dist', WIN ? 'electron.exe' : 'electron'), ['-r', path.join(here, 'backdoors', 'boot.cjs'), app.dir, `--data-dir=${data}`, `--remote-debugging-port=${port}`, '--mute-audio', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: !WIN, windowsHide: true });
  try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it didn't start */ }   // somebody may be working
  let said = '', gone = false, ws = null, other = null, n = 0; const calls = new Map(), errors = [];
  p.on('exit', () => { gone = true; }); p.on('error', (err) => { said += err; gone = true; });
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said = (said + d).slice(-4000); });
  const end = async () => { if (!gone) { if (WIN) spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true }); else try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } } for (let i = 0; i < 40 && !gone; i++) await sleep(100); };
  const cdp = (method, params = {}) => new Promise((go) => { calls.set(++n, go); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async (body) => {
    const r = await cdp('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => { const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)], seen = (s) => { const e = $(s); return !!e && e.getClientRects().length > 0; }; ${body} })()` });
    if (r.exceptionDetails) throw new Error(`In the page: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result?.value;
  };
  const until = async (body, ms = 12000) => { const by = Date.now() + ms; for (;;) { const v = await js(body); if (v || Date.now() > by) return v; await sleep(120); } };
  const press = (what) => js(`const b = ${what}; if (!b) throw new Error(${JSON.stringify(`There is no ${what}`)}); b.click(); return true;`);
  const row = (name, box = '#claude-auto') => `$$('${box} .claude-found').find((r) => r.querySelector('b').textContent === '${name}')`;
  const state = (name, want, box) => until(`const r = ${row(name, box)}; return !!r && ${want}.test(r.textContent)`);
  const shown = (box) => js(`return $('${box}')?.innerText || ''`);
  const idle = () => until('return !seen(".claude-seg.busy, .bd-seg.busy")', 15000);
  const chat = async (words, want) => {
    await js(`const i = $('${ui.input}'); i.value = ${JSON.stringify(words)}; i.dispatchEvent(new Event('input', { bubbles: true })); $('${ui.send}').click();`);
    const came = await until(`return ${want}.test($('${ui.log}').innerText)`, 20000);
    await idle();
    return came;
  };

  try {
    for (let i = 0; i < 150 && !ws && !gone; i++) {
      await sleep(200);
      try {
        const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page' && ui.page.test(x.url) && !/splash|ward/.test(x.url));
        if (t) { const s = new WebSocket(t.webSocketDebuggerUrl); await new Promise((go, no) => { s.onopen = go; s.onerror = no; }); ws = s; }
      } catch { /* not yet */ }
    }
    if (!ok('it starts', ws, said.slice(-400))) return;
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { calls.get(m.id)?.(m.result || { exceptionDetails: { text: m.error.message } }); calls.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
    ws.onclose = () => { for (const go of calls.values()) go({ exceptionDetails: { text: 'the page went away' } }); };
    await cdp('Runtime.enable');
    const started = await until('return document.readyState === "complete" && !$("#loading.starting")', 25000);
    if (!ok('it finishes starting', started, [await shown('#loading'), await js('return $$("dialog").map((d) => d.innerText.slice(0, 300))'), errors, notes('dialog.showMessageBox'), said.slice(-600)])) return;
    await sleep(500);
    // What is copied stays here, by either way a page has.
    await js('globalThis.copied = []; navigator.clipboard.writeText = async (t) => { copied.push(t); };');
    await js(ui.open);

    // ---------- Auto ----------
    ok('the ways in', await until(`return $$('${ui.picks}').map((b) => b.textContent).join() === 'Auto,Claude Code,Codex,MCP,API'`), await js(`return $$('${ui.picks}').map((b) => b.textContent)`));
    await js('if (!seen("#claude-auto")) $("[data-view=auto]").click();');
    ok('Auto: Claude Code is ready', await state('Claude Code', '/Ready/'), await shown('#claude-auto'));
    ok('Auto: Codex isn\'t signed in, and can be', await state('Codex', '/Not signed in.*Sign In/'), await shown('#claude-auto'));
    ok('Auto: other programs here are listed', await state('Cursor', '/Not connected/') && await state('VS Code (Copilot)', '/Not connected/'), await shown('#claude-auto'));
    ok('Auto: only what is here', !/Windsurf|Gemini CLI|Kiro|Ollama/.test(await shown('#claude-auto')), await shown('#claude-auto'));

    // ---------- MCP ----------
    await press(`${row('Cursor')}.querySelector('button')`);
    ok('MCP: one press connects a program', await state('Cursor', '/Connected/'), await shown('#claude-auto'));
    const token = read(path.join(data, 'backdoor.json'))?.token || 'none', servers = read(cursor)?.mcpServers || {}, mine = servers[Object.keys(servers).find((k) => k !== 'theirs')];
    ok('MCP: what it had is kept, and backed up', servers.theirs?.command === 'x' && fs.readdirSync(path.join(data, 'agent-settings-backups')).some((f) => fs.readFileSync(path.join(data, 'agent-settings-backups', f), 'utf8') === theirs), servers);
    ok('MCP: the token isn\'t in its settings', token.length === 64 && !fs.readFileSync(cursor, 'utf8').includes(token));
    await press(`${row('VS Code (Copilot)')}.querySelector('button')`);
    ok('MCP: settings with comments are left alone, with lines to paste', await until('return /mcp-stdio/.test($("#claude-auto .claude-copy")?.textContent)') && fs.readFileSync(path.join(code, 'mcp.json'), 'utf8') === commented, await shown('#claude-auto'));
    const got = []; let left = '';
    const hear = async (id, ms = 12000) => { for (let i = 0; i < ms / 50; i++) { const m = got.find((x) => x.id === id); if (m) return m.result || m; await sleep(50); } return null; };
    const ask = (id, method, params = {}) => { other.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); return hear(id); };
    let tool = null;
    if (ok('MCP: it knows what to start', mine?.command && mine.args, servers)) {
      other = spawn(mine.command, mine.args, { env: { ...env, ...mine.env }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      other.stdin.on('error', () => {});
      other.stdout.setEncoding('utf8').on('data', (d) => { left += d; const l = left.split('\n'); left = l.pop(); for (const x of l) if (x) got.push(JSON.parse(x)); });
      const hi = await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Cursor' } });
      const reader = async (id) => ((await ask(id, 'tools/list'))?.tools || []).find((t) => /^(get_|app_state$)/.test(t.name) && !(t.inputSchema.required || []).length)?.name;
      tool = await reader(2);
      // Asked while the app was still starting: it says when there are more.
      for (let i = 0; i < 100 && !tool; i++) { await sleep(100); if (got.some((m) => m.method === 'notifications/tools/list_changed')) tool = await reader(20 + i); }
      const r = tool && await ask(3, 'tools/call', { name: tool, arguments: {} });
      ok('MCP: the program reaches the app and reads from it', hi?.instructions && r && !r.isError && r.content[0].text, r);
    }
    await press('$("[data-view=connect]")');
    ok('MCP: lines for any other program', await until(`return /mcp-stdio/.test($('${ui.programs}')?.textContent)`), await shown(ui.programs));

    // ---------- Claude Code and Codex ----------
    const runs = (who) => notes('run').filter((r) => r.who === who);
    await press('$("[data-view=auto]")'); await state('Claude Code', '/Use/');
    await press(`${row('Claude Code')}.querySelector('button')`);
    ok('Claude Code: answers a prompt', await chat('Hello Claude', '/Pretend claude used/'), await shown(ui.log));
    ok('Claude Code: read from the app', /Hello Claude/.test(runs('claude')[0]?.said) && runs('claude')[0]?.read, runs('claude'));
    await press('$("[data-view=auto]")'); await state('Codex', '/Sign In/');
    await press(`${row('Codex')}.querySelector('button')`);
    for (let i = 0; i < 100 && !fs.existsSync(at('home', 'codex is signed in')); i++) await sleep(100);
    ok('Codex: Sign In signs in', fs.existsSync(at('home', 'codex is signed in')));
    await sleep(800);
    ok('Codex: answers a prompt', await chat('Hello Codex', '/Pretend codex used/'), await shown(ui.log));
    ok('Codex: read from the app', runs('codex')[0]?.read, runs('codex'));
    ok('both are told that an agent outside can help', notes('run').length === 2 && notes('run').every((r) => r.outside), notes('run').map((r) => r.outside));
    ok('the token is never on a command line', notes('run').every((r) => !r.token));

    // ---------- API ----------
    const field = (id, v) => `$('#${id}').value = ${JSON.stringify(v)}; $('#${id}').dispatchEvent(new Event('change'));`;
    await press('$("[data-agent=api]")'); await until('return seen("#claude-service") && $("#claude-service").options.length > 1');
    await js(`${field('claude-service', 'other')} ${field('claude-address', 'http://example.com/v1')} const t = $('#claude-api-model-typed'), m = $('#claude-api-model'); t.value = 'x'; m.insertAdjacentHTML('beforeend', '<option>x</option>'); m.value = 'x'; $('#claude-key-save').click();`);
    ok('API: a key never goes unencrypted to the internet', await until('return /https/.test($("#claude-setup-error").textContent)'), await shown('#claude-setup'));
    await js(`${field('claude-address', `127.0.0.1:${service.address().port}/v1`)} ${field('claude-key', KEY)}`);
    ok('API: a service\'s models are listed', await until('return $$("#claude-api-model option").some((o) => o.textContent === "vendor/second")'), await shown('#claude-setup'));
    await js('$("#claude-api-model").value = "vendor/second"; $("#claude-key-save").click();');
    await until(`return seen('${ui.input}') && !seen('#claude-setup')`);
    ok('API: answers a prompt through the tools', await chat('Hello service', '/Pretend service is done/') && asked[1]?.model === 'vendor/second' && asked[1].messages.some((m) => m.role === 'tool' && m.content.length), await shown(ui.log));
    const kept = fs.readdirSync(data, { withFileTypes: true }).filter((f) => f.isFile()).filter((f) => { try { return fs.readFileSync(path.join(data, f.name)).includes(KEY); } catch { return false; } }).map((f) => f.name);
    ok('API: the key is kept encrypted', fs.existsSync(path.join(data, 'api-keys.bin')) && !kept.length, kept);

    // ---------- when it goes wrong ----------
    service.close(); service.closeAllConnections();
    await chat('Hello again', '/outside the app can fix/');
    const copy = `$$('${ui.log} button').filter((b) => b.textContent === 'Copy the Details').pop()`;
    ok('an error offers an agent outside', await until(`return !!${copy}`, 30000), await shown(ui.log));
    await js(`${copy}?.click()`); await sleep(1500);
    const help = [...await js('return copied'), ...notes('copied')].pop() || '';
    ok('Copy the Details says what it needs, and not the token', help.includes(app.dir) && /Claude Code: 9\.9\.9/.test(help) && /mcp-stdio/.test(help) && !help.includes(token), help);
    fs.rmSync(program('claude'));
    await press('$("[data-view=auto]")'); await until('return !!$("#claude-auto [data-act=again]")'); await press('$("#claude-auto [data-act=again]")');
    ok('a program that isn\'t here can be got', await state('Claude Code', '/Not installed.*Get/'), await shown('#claude-auto'));
    await press(`${row('Claude Code')}.querySelector('button')`); await sleep(400);
    ok('from its maker', notes('shell.openExternal').some((u) => /^https:\/\/claude\.(com|ai)\//.test(u)), notes('shell.openExternal'));

    ok('no errors in the page', !errors.length, errors);
    ok('nothing went out to the internet', !notes('network').length, notes('network'));
    ws.onclose = null; await end();
    const shut = other && tool && await ask(9, 'tools/call', { name: tool, arguments: {} });
    ok('MCP: with the app closed, the program is told to open it', shut?.isError && /isn't open/.test(shut.content[0].text), shut);
  } catch (err) { ok('it got to the end', false, String(err.message || err)); } finally {
    other?.kill(); await end(); service.close(); service.closeAllConnections();
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* still held: left in the temp folder */ }
    console.log(`\n${app.name} (${Math.round((Date.now() - began) / 1000)} s)\n${(fails || process.env.ALL ? lines.filter((l) => process.env.ALL || l.startsWith('FAIL')) : [`all ${lines.length} checks passed`]).join('\n')}`);
  }
  return fails;
}

const todo = apps.filter((a) => !only.length || only.some((o) => `${a.name} ${a.dir.slice(path.resolve(beside).length)}`.toLowerCase().includes(o)));
const missing = only.length ? [] : listed.filter((a) => !apps.some((x) => path.resolve(x.dir) === path.resolve(here, '..', a.folder)));
for (const a of missing) console.log(`${a.name}: not beside this folder, or without an Agent Backdoor`);
const count = todo.length, results = [];
// Two at a time, so there is something left for whoever is at the computer.
await Promise.all([0, 1].map(async () => { while (todo.length) results.push(await check(todo.shift()) ?? 1); }));
const bad = results.filter(Boolean).length + missing.length;
console.log(bad || !count ? `\n${bad} of ${count + missing.length} apps failed` : `\nall ${count} apps passed`);
process.exit(bad || !count ? 1 : 0);
