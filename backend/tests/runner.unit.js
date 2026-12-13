/*
 * Code runner integration tests WITHOUT a database, against the MOCK Piston (tests/mockPiston.js: it speaks Piston's HTTP API
 * but does not run code). Proves OUR side: URL handling, readiness detection, clear errors, scoring, hidden-case secrecy.
 * It cannot prove that your real Docker Piston sandbox works: use `npm run setup:runner` / `npm run check:executor` for that.
 *
 *   npm run test:runner
 */
const assert = require('assert');
const { startMockPiston } = require('./mockPiston');

let passed = 0, failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed++; console.log(`PASS  ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}  -> ${e.message}`); }
};

(async () => {
  const ex = require('../services/codeExecutor');
  const judge = require('../services/codeJudge');
  const q = (cases, extra = {}) => ({ marks: 10, coding: { timeLimitSeconds: 2, scoringMode: 'proportional', testCases: cases, ...extra } });
  const tc = (input, expectedOutput, isHidden, weight = 1) => ({ input, expectedOutput, isHidden, weight });

  await check('"localhost" is turned into 127.0.0.1 (Docker publishes IPv4 only)', () => {
    assert.strictEqual(ex.normalizeUrl('http://localhost:2000/'), 'http://127.0.0.1:2000');
    assert.strictEqual(ex.normalizeUrl('https://localhost'), 'https://127.0.0.1');
    assert.strictEqual(ex.normalizeUrl('http://piston.internal:2000'), 'http://piston.internal:2000');
    assert.strictEqual(ex.normalizeUrl(''), 'http://127.0.0.1:2000');
  });

  await check('switch is read from the environment (true / 1 / yes), anything else is off', () => {
    for (const [v, want] of [['true', true], ['TRUE', true], ['1', true], ['yes', true], ['false', false], ['', false], [undefined, false]]) {
      if (v === undefined) delete process.env.CODE_EXECUTION_ENABLED; else process.env.CODE_EXECUTION_ENABLED = v;
      assert.strictEqual(ex.isEnabled(), want, String(v));
    }
  });

  // ---------- disabled ----------
  process.env.CODE_EXECUTION_ENABLED = 'false';
  await check('disabled: status says exactly how to switch it on, nothing is executed', async () => {
    const s = await ex.getStatus();
    assert(!s.enabled && !s.ready && /CODE_EXECUTION_ENABLED=true/.test(s.problems[0]));
    assert.strictEqual((await ex.getReadiness()).usable, false);
    await assert.rejects(ex.execute({ language: 'python', code: 'x' }), (e) => e.kind === 'disabled');
  });

  // ---------- runner up ----------
  const mock = await startMockPiston();
  process.env.CODE_EXECUTION_ENABLED = 'true';
  process.env.PISTON_URL = mock.url.replace('127.0.0.1', 'localhost'); // as a user would write it
  await check('runner up: status is ready, all languages installed, a real test program ran', async () => {
    const s = await ex.getStatus();
    assert(s.reachable && s.ready && s.usable, JSON.stringify(s.problems));
    assert(s.smoke && s.smoke.ok, JSON.stringify(s.smoke));
    assert.strictEqual(Object.values(s.languages).filter((l) => l.available).length, 5);
    assert(/127\.0\.0\.1/.test(s.url));
  });
  await check('readiness (cached, student-facing) is usable', async () => {
    const r = await ex.getReadiness({ force: true });
    assert(r.enabled && r.usable && r.languages.python === true);
  });

  // ---------- Run Code: stdout, stderr, compile errors ----------
  await check('run: stdout is returned', async () => {
    const r = await ex.execute({ language: 'python', code: '# @@sum', stdin: '2 3' });
    assert(r.status === 'ok' && r.stdout.trim() === '5');
  });
  await check('run: runtime error returns stderr', async () => {
    const r = await ex.execute({ language: 'python', code: '# @@crash', stdin: '7' });
    assert(r.status === 'runtime_error' && /ValueError/.test(r.stderr));
  });
  await check('run: compile error returns the compiler output', async () => {
    const r = await ex.execute({ language: 'java', code: '// @@compile_error' });
    assert(r.status === 'compile_error' && /error/.test(r.compileOutput));
  });
  await check('run: infinite loop is reported as time limit exceeded', async () => {
    const r = await ex.execute({ language: 'python', code: '# @@timeout', timeLimitSeconds: 1 });
    assert.strictEqual(r.status, 'timeout');
  });

  // ---------- Submit Code: all cases, scoring, secrecy ----------
  const cases = [tc('1', '2', false, 1), tc('2', '4', true, 1), tc('3', '6', true, 2)];
  await check('submit: all cases pass -> full marks', async () => {
    const r = await judge.evaluateCode({ question: q(cases), language: 'python', code: '# @@double', source: 'submit_code' });
    assert(r.status === 'evaluated' && r.passed === 3 && r.marks === 10);
  });
  await check('submit: proportional scoring uses the weights (a hidden case with weight 2 failing -> 5/10)', async () => {
    const r = await judge.evaluateCode({ question: q(cases), language: 'python', code: '# @@double\n# @@bug:3', source: 'submit_code' });
    assert(r.passed === 2 && r.marks === 5, `${r.passed} ${r.marks}`);
  });
  await check('submit: all-or-nothing scoring gives 0 when one case fails', async () => {
    const r = await judge.evaluateCode({ question: q(cases, { scoringMode: 'all_or_nothing' }), language: 'python', code: '# @@double\n# @@bug:2', source: 'submit_code' });
    assert(r.passed === 2 && r.marks === 0);
  });
  await check('submit: all-or-nothing gives full marks when all pass', async () => {
    const r = await judge.evaluateCode({ question: q(cases, { scoringMode: 'all_or_nothing' }), language: 'python', code: '# @@double', source: 'submit_code' });
    assert.strictEqual(r.marks, 10);
  });
  await check('submit: compile error -> 0 marks, status compile_error', async () => {
    const r = await judge.evaluateCode({ question: q(cases), language: 'java', code: '// @@compile_error', source: 'submit_code' });
    assert(r.status === 'compile_error' && r.marks === 0 && /error/.test(r.compileError));
  });
  await check('student view: hidden cases only show a verdict, never input / expected / actual output', async () => {
    const r = await judge.evaluateCode({ question: q(cases), language: 'python', code: '# @@double\n# @@bug:2', source: 'submit_code' });
    const view = judge.studentCodeResult(r);
    const hidden = view.cases.filter((c) => c.hidden);
    assert(hidden.length === 2 && hidden.every((c) => c.input === undefined && c.expectedOutput === undefined && c.actualOutput === undefined && c.stderr === undefined));
    const blob = JSON.stringify(view);
    assert(!/"weight"|isHidden/.test(blob), 'weights / flags leaked');
    const visible = view.cases.find((c) => !c.hidden);
    assert(visible.expectedOutput === '2' && visible.input === '1'); // the visible example may be shown
  });

  // ---------- language missing ----------
  await check('language not installed: a clear message, not a silent failure', async () => {
    mock.state.installed.delete('java');
    await assert.rejects(ex.execute({ language: 'java', code: 'x' }), (e) => e.kind === 'unavailable' && /Java is not installed.*setup:runner/.test(e.message));
    const s = await ex.getStatus({ smoke: false });
    assert(!s.ready && s.usable && /Java is not installed/.test(s.problems.join(' ')));
    const r = await ex.getReadiness({ force: true });
    assert(r.usable && r.languages.java === false && r.languages.python === true);
    mock.state.installed.add('java');
  });

  // ---------- runner down ----------
  await mock.close();
  await check('runner down: clear "not reachable" error and readiness turns to not usable', async () => {
    await assert.rejects(ex.execute({ language: 'python', code: 'x' }), (e) => e.kind === 'unavailable' && /not reachable/.test(e.message) && !/127\.0\.0\.1|localhost/.test(e.message));
    const r = await ex.getReadiness({ force: true });
    assert(r.enabled && !r.usable && /Cannot reach Piston/.test(r.problem));
    const s = await ex.getStatus();
    assert(!s.reachable && !s.usable && /docker compose up -d piston/.test(s.problems[0]));
  });
  await check('runner down: submit-code evaluation throws instead of grading 0', async () => {
    await assert.rejects(judge.evaluateCode({ question: q(cases), language: 'python', code: '# @@double', source: 'submit_code' }), (e) => e.name === 'ExecutorError');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('crashed', e); process.exit(1); });
