/*
 * ############################################################################################
 *  MOCK PISTON SERVER - FOR AUTOMATED TESTS ONLY.  IT DOES NOT RUN ANY CODE.
 * ############################################################################################
 * It speaks the same HTTP API as Piston (GET /api/v2/runtimes, GET/POST /api/v2/packages,
 * POST /api/v2/execute, with the documented request and response fields) but it never executes
 * anything. Instead it looks for a marker like "@@double" in the submitted source and returns a
 * canned answer. That lets the tests check OUR code (request building, response parsing, output
 * comparison, scoring, security, limits) without Docker.
 *
 * It proves NOTHING about real sandboxing or real compilers. Real verification = `npm run check:executor`
 * against your own Piston container. Runtime versions here contain "mock" so that check refuses to
 * call this server "verified".
 */
const http = require('http');

const ALL = [
  { language: 'python', version: '0.0.0-mock', aliases: ['py', 'python3'] },
  { language: 'javascript', version: '0.0.0-mock', aliases: ['js', 'node-javascript'] },
  { language: 'java', version: '0.0.0-mock', aliases: [] },
  { language: 'c', version: '0.0.0-mock', aliases: ['gcc'] },
  { language: 'c++', version: '0.0.0-mock', aliases: ['cpp', 'g++'] },
];

function startMockPiston({ port = 0, installed = ALL.map((r) => r.language), maxRunTimeout = 10000, delayMs = 0, networkOpen = false } = {}) {
  const state = { requests: [], active: 0, maxActive: 0, installed: new Set(installed), delayMs, maxRunTimeout, networkOpen, down: false };
  const runtimes = () => ALL.filter((r) => state.installed.has(r.language));
  const find = (name) => runtimes().find((r) => r.language === name || r.aliases.includes(name));

  const reply = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const stage = (o) => ({ stdout: '', stderr: '', output: '', code: 0, signal: null, message: null, status: null, cpu_time: 5, wall_time: 12, memory: 1000000, ...o });

  // The "program": decided by the marker found in the source code
  function behave(src, stdin, body) {
    const m = (name) => src.includes(`@@${name}`);
    const bugAt = (src.match(/@@bug:(\S+)/) || [])[1];
    const big = (src.match(/@@print_big:(\d+)/) || [])[1];
    const n = Number(String(stdin).trim());
    if (m('compile_error')) return { compile: stage({ stderr: 'Main.java:1: error: mock syntax error', output: 'Main.java:1: error: mock syntax error', code: 1, status: 'RE' }) };
    if (m('timeout')) return { run: stage({ code: null, signal: 'SIGKILL', status: 'TO', message: 'Time limit exceeded', wall_time: body.run_timeout }) };
    if (m('flood')) return { run: stage({ stdout: 'x'.repeat(1024), code: null, signal: 'SIGKILL', status: 'OL', message: 'stdout length exceeded' }) };
    if (m('mem_hog')) return { run: stage({ code: null, signal: 'SIGKILL', status: 'SG', message: 'Killed by signal SIGKILL' }) };
    if (m('crash')) return { run: stage({ stderr: `Traceback (most recent call last):\nValueError: bad input ${String(stdin).trim()}\n`, code: 1, status: 'RE' }) };
    if (m('leak_stderr')) return { run: stage({ stdout: '', stderr: `error while reading ${String(stdin).trim()}`, code: 1, status: 'RE' }) };
    if (m('wrong')) return { run: stage({ stdout: 'WRONG\n' }) };
    if (m('echo')) return { run: stage({ stdout: String(stdin) }) };
    if (m('len')) return { run: stage({ stdout: `${String(stdin).length}\n` }) };
    if (m('sum')) { const [a, b] = String(stdin).trim().split(/\s+/).map(Number); return { run: stage({ stdout: `${a + b}\n` }) }; }
    if (m('net_probe')) return { run: stage({ stdout: state.networkOpen ? 'CONNECTED\n' : 'BLOCKED\n' }) };
    if (big) { const k = Number(big); return k > 1024 ? { run: stage({ stdout: 'a'.repeat(1024), code: null, signal: 'SIGKILL', status: 'OL' }) } : { run: stage({ stdout: 'a'.repeat(k) }) }; }
    if (m('double_crlf')) return { run: stage({ stdout: `${n * 2} \r\n\r\n` }) };
    if (bugAt !== undefined) return { run: stage({ stdout: `${String(stdin).trim() === bugAt ? n * 2 + 1 : n * 2}\n` }) };
    if (m('double') || m('slow')) return { run: stage({ stdout: `${n * 2}\n` }) };
    return { run: stage({ stdout: '' }) };
  }

  const server = http.createServer((req, res) => {
    if (state.down) return req.socket.destroy();
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { /* ignore */ }

      if (req.method === 'GET' && req.url === '/api/v2/runtimes') return reply(res, 200, runtimes());
      if (req.method === 'GET' && req.url === '/api/v2/packages') {
        return reply(res, 200, [
          { language: 'python', language_version: '3.12.0', installed: state.installed.has('python') },
          { language: 'node', language_version: '20.0.0', installed: state.installed.has('javascript') },
          { language: 'java', language_version: '21.0.0', installed: state.installed.has('java') },
          { language: 'gcc', language_version: '13.0.0', installed: state.installed.has('c') },
        ]);
      }
      if (req.method === 'POST' && req.url === '/api/v2/packages') {
        const map = { python: ['python'], node: ['javascript'], java: ['java'], gcc: ['c', 'c++'] };
        (map[body.language] || []).forEach((l) => state.installed.add(l));
        return reply(res, 200, { language: body.language, version: body.version });
      }
      if (req.method === 'POST' && req.url === '/api/v2/execute') {
        state.requests.push(body);
        if (!find(body.language)) return reply(res, 400, { message: `${body.language}-${body.version} runtime is unknown` });
        if (body.run_timeout > state.maxRunTimeout) return reply(res, 400, { message: `run_timeout cannot exceed the configured limit of ${state.maxRunTimeout}ms` });
        const src = (body.files && body.files[0] && body.files[0].content) || '';
        state.active += 1; state.maxActive = Math.max(state.maxActive, state.active);
        try {
          if (state.delayMs || src.includes('@@slow')) await new Promise((r) => setTimeout(r, state.delayMs || 300));
          const rt = find(body.language);
          return reply(res, 200, { language: rt.language, version: rt.version, ...behave(src, body.stdin || '', body) });
        } finally { state.active -= 1; }
      }
      return reply(res, 404, { message: 'not found' });
    });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        state,
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
        executeCount: () => state.requests.length,
        reset: () => { state.requests = []; state.maxActive = 0; },
      });
    });
  });
}

module.exports = { startMockPiston };
