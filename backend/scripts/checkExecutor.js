/*
 * npm run check:executor
 *
 * Checks the REAL Piston server that PISTON_URL points at, using the same code path the app uses
 * (services/codeExecutor.js). It runs small programs in every language and tests the limits.
 * If every REQUIRED check passes it prints VERIFIED. Nothing here is mocked.
 */
require('dotenv').config();
process.env.CODE_EXECUTION_ENABLED = 'true'; // this script always tests the executor, regardless of your .env switch
const executor = require('../services/codeExecutor');

const results = [];
const out = (tag, name, detail = '') => console.log(`${tag.padEnd(5)} ${name}${detail ? '  - ' + detail : ''}`);
const record = (ok, name, detail, required = true) => {
  results.push({ ok, name, required });
  out(ok ? 'PASS' : required ? 'FAIL' : 'WARN', name, detail);
};
const info = (name, detail) => out('INFO', name, detail);

// Test programs. The "@@name" comment is ignored by real compilers/interpreters; it is only used by the automated mock tests.
const SUM = {
  python: '# @@sum\na, b = map(int, input().split())\nprint(a + b)\n',
  javascript: "// @@sum\nconst [a, b] = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\nconsole.log(a + b);\n",
  java: '// @@sum\nimport java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner s = new Scanner(System.in);\n    int a = s.nextInt(), b = s.nextInt();\n    System.out.println(a + b);\n  }\n}\n',
  c: '// @@sum\n#include <stdio.h>\nint main() { int a, b; scanf("%d %d", &a, &b); printf("%d\\n", a + b); return 0; }\n',
  cpp: '// @@sum\n#include <iostream>\nint main() { int a, b; std::cin >> a >> b; std::cout << a + b << std::endl; return 0; }\n',
};
const BROKEN = { java: '// @@compile_error\npublic class Main { this is not java }\n', c: '// @@compile_error\nint main( { this is not c }\n', cpp: '// @@compile_error\nint main( { this is not c++ }\n' };

const run = (language, code, extra = {}) => executor.execute({ language, code, stdin: '', timeLimitSeconds: 2, ...extra });

async function main() {
  const cfg = executor.config();
  console.log(`\nChecking Piston at ${cfg.url}\n`);

  // 1. reachable + runtimes
  const status = await executor.getStatus();
  if (!status.reachable) {
    record(false, 'Piston is reachable', status.problems.join(' '));
    return finish(status);
  }
  record(true, 'Piston is reachable');
  const mockDetected = Object.values(status.languages).some((l) => l.available && /mock/i.test(l.runtime));
  for (const [key, l] of Object.entries(status.languages)) {
    record(l.available, `${executor.LANGUAGES[key].label} runtime installed`, l.available ? l.runtime : 'not installed - run: npm run install:runtimes');
  }
  const installed = Object.keys(status.languages).filter((k) => status.languages[k].available);

  const step = async (name, fn, required = true) => {
    try { const r = await fn(); record(r.ok, name, r.detail, required); }
    catch (err) { record(false, name, `${err.kind || 'error'}: ${err.message}`, required); }
  };

  // 2. every installed language can read stdin, compute, print
  for (const lang of installed) {
    await step(`${executor.LANGUAGES[lang].label}: runs a program with input`, async () => {
      const r = await run(lang, SUM[lang], { stdin: '2 3\n' });
      return { ok: r.status === 'ok' && r.stdout.trim() === '5', detail: r.status === 'ok' ? `printed "${r.stdout.trim()}" in ${r.timeMs ?? '?'} ms` : `${r.status}: ${r.compileOutput || r.stderr || r.message}` };
    });
    if (BROKEN[lang]) {
      await step(`${executor.LANGUAGES[lang].label}: detects a compile error`, async () => {
        const r = await run(lang, BROKEN[lang]);
        return { ok: r.status === 'compile_error', detail: `status ${r.status}` };
      });
    }
  }

  if (installed.includes('python')) {
    await step('Runtime error is detected', async () => {
      const r = await run('python', '# @@crash\nraise Exception("boom")\n');
      return { ok: r.status === 'runtime_error', detail: `status ${r.status}` };
    });
    await step('Infinite loop is stopped by the time limit (1 s)', async () => {
      const t = Date.now();
      const r = await run('python', '# @@timeout\nwhile True:\n    pass\n', { timeLimitSeconds: 1 });
      const took = Date.now() - t;
      return { ok: r.status === 'timeout' && took < 8000, detail: `status ${r.status}, returned after ${took} ms` };
    });
    await step('The largest allowed time limit (10 s) is accepted by Piston', async () => {
      const r = await run('python', '# @@sum\nprint(5)\n', { timeLimitSeconds: 10 });
      return { ok: r.status === 'ok', detail: `status ${r.status}` };
    });
    await step('Several programs can run at the same time', async () => {
      const rs = await Promise.all([1, 2, 3, 4].map((n) => run('python', SUM.python, { stdin: `${n} ${n}\n` })));
      return { ok: rs.every((r, i) => r.status === 'ok' && r.stdout.trim() === String((i + 1) * 2)), detail: '4 parallel runs' };
    });
    await step('Large input (10,000 characters) is passed correctly', async () => {
      const r = await run('python', '# @@len\nimport sys\nprint(len(sys.stdin.read()))\n', { stdin: 'x'.repeat(10000) });
      return { ok: r.status === 'ok' && r.stdout.trim() === '10000', detail: `read ${r.stdout.trim()} characters` };
    });

    // ---- recommended checks (warnings, but please read them) ----
    await step('Memory limit is enforced', async () => {
      const r = await run('python', `# @@mem_hog\nx = bytearray(${cfg.memoryBytes * 4})\nprint("allocated")\n`);
      return { ok: r.status !== 'ok', detail: r.status === 'ok' ? `a program used ${(cfg.memoryBytes * 4) / 1048576} MB although EXEC_MEMORY_LIMIT_MB is ${cfg.memoryBytes / 1048576}` : `blocked (${r.status})` };
    }, false);
    await step('Network is blocked inside the sandbox', async () => {
      const r = await run('python', '# @@net_probe\nimport socket\ntry:\n    socket.create_connection(("1.1.1.1", 53), timeout=2)\n    print("CONNECTED")\nexcept Exception:\n    print("BLOCKED")\n', { timeLimitSeconds: 4 });
      return { ok: r.stdout.trim() === 'BLOCKED', detail: r.stdout.trim() === 'BLOCKED' ? 'outgoing connection failed (good; if this computer has no internet this proves little)' : 'student code CAN open network connections: set PISTON_DISABLE_NETWORKING=true for the container' };
    }, false);
    await step('Long output is handled', async () => {
      const r = await run('python', '# @@print_big:5000\nprint("a" * 5000)\n');
      info('Output size', r.status === 'ok' ? '5000 characters accepted' : `status ${r.status} - Piston caps output at 1024 characters by default; raise PISTON_OUTPUT_MAX_SIZE if your problems print more`);
      return { ok: true, detail: '' };
    }, false);
  }
  return finish(status, mockDetected);
}

function finish(status, mockDetected = false) {
  const requiredFailed = results.filter((r) => r.required && !r.ok);
  const warnings = results.filter((r) => !r.required && !r.ok);
  console.log('');
  if (mockDetected) {
    console.log('NOT REAL PISTON: this server identified itself as a MOCK. Nothing was verified against a real sandbox.');
    process.exit(2);
  }
  if (requiredFailed.length) {
    console.log(`NOT VERIFIED: ${requiredFailed.length} required check(s) failed:`);
    requiredFailed.forEach((r) => console.log(`  - ${r.name}`));
    console.log('Fix the problems above, then run this command again. Keep CODE_EXECUTION_ENABLED=false until it passes.');
    process.exit(1);
  }
  console.log(`VERIFIED: the executor works against ${executor.config().url} (${results.length} checks, ${new Date().toISOString()}).`);
  if (warnings.length) {
    console.log(`${warnings.length} recommended check(s) gave warnings. Please read them above:`);
    warnings.forEach((r) => console.log(`  - ${r.name}`));
  }
  console.log('You can now set CODE_EXECUTION_ENABLED=true in backend/.env and restart the backend.');
  process.exit(0);
}

main().catch((e) => { console.error('Check crashed:', e); process.exit(1); });
