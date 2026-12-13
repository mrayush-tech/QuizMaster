/*
 * Phase 3 integration test WITH A MOCK PISTON (tests/mockPiston.js).
 *
 *   REAL : Express server, MongoDB, authentication, grading, scoring, limits, security rules
 *   MOCK : the Piston sandbox. It does not run code; it returns canned answers chosen by a marker in the source.
 *
 * So this test proves OUR code is correct. It does NOT prove that Docker/Piston sandboxes code.
 * For that, run `npm run check:executor` against your real Piston container.
 *
 *   npm run test:phase3        (needs MongoDB; wipes a database whose name must contain "test")
 */
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');
const { startMockPiston } = require('./mockPiston');

const MONGO = process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/quizmaster_test';
require('./_safety')(MONGO); // refuses to run against a database that is not a test database
const dbName = new URL(MONGO).pathname.slice(1);
if (!/test/i.test(dbName)) {
  console.error(`Refusing to run: database name "${dbName}" must contain "test" because this test wipes it.`);
  process.exit(1);
}

const PORT = 5055;
const BASE = `http://127.0.0.1:${PORT}/api`;
const root = path.join(__dirname, '..');
const baseEnv = { ...process.env, MONGO_URI: MONGO, JWT_SECRET: 'test_secret_value', PORT: String(PORT), CLIENT_URL: 'http://localhost:5173', NODE_ENV: 'test', ATTEMPT_GRACE_SECONDS: '1' };

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { if (ok) passed++; else failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + detail}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitUntil = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; };

const studentTokens = new Set();
const studentResponses = [];
const api = async (method, url, token, body) => {
  const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  if (token && studentTokens.has(token)) studentResponses.push({ url, data });
  return { status: res.status, data };
};

let serverProc = null;
const startServer = async (extra = {}) => {
  serverProc = spawn('node', ['server.js'], { cwd: root, env: { ...baseEnv, ...extra }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/health')).ok) return; } catch { /* wait */ } await sleep(200); }
  throw new Error('server did not start');
};
const stopServer = async () => { if (serverProc) { serverProc.kill(); await sleep(400); serverProc = null; } };

// runs a node script asynchronously (the in-process mock must keep answering meanwhile)
const runScript = (script, env) => new Promise((resolve) => {
  const p = spawn('node', [script], { cwd: root, env: { ...baseEnv, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => resolve({ code, out }));
});

const mcq = (text, marks, correct) => ({ type: 'mcq', marks, questionText: text, options: ['One', 'Two', 'Three', 'Four'], correctAnswer: correct });
const coding = (title, marks, mode, cases, extra = {}) => ({
  type: 'coding', marks, title, questionText: `Double the number: ${title}. Read an integer and print it doubled.`,
  coding: { inputFormat: 'One integer', outputFormat: 'One integer', constraints: 'n >= 1', sampleInput: '21', sampleOutput: '42', languages: ['python', 'cpp', 'java'], scoringMode: mode, timeLimitSeconds: 2, testCases: cases, ...extra },
});
const tc = (input, out, hidden, weight) => ({ input, expectedOutput: out, isHidden: hidden, weight });
const theory = (title, marks) => ({ type: 'theory', marks, title, questionText: 'Explain this concept.', theory: { guidelines: 'SECRET-GUIDE mention A and B' } });

const HIDDEN_STRINGS = ['7771', '15542', '8881', '17762', '9991', '19982', '55551', '111102'];
const OK = '# @@double\nprint(int(input()) * 2)\n';

async function main() {
  await mongoose.connect(MONGO);
  await mongoose.connection.dropDatabase();
  const seed = spawnSync('node', ['seed/seed.js'], { cwd: root, env: baseEnv, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error('Seeding failed: ' + seed.stderr + seed.stdout);
  const TestAttempt = require('../models/TestAttempt');
  await TestAttempt.init();

  let students = 0;
  const newStudent = async () => {
    const n = ++students;
    const s = (await api('POST', '/auth/register', null, { name: `Student ${n}`, email: `p3s${n}@test.com`, password: 'secret12' })).data;
    studentTokens.add(s.token);
    return s;
  };

  // ================================================================ A. execution switched OFF (default install)
  console.log('\n--- A. code execution switched off (default setting) ---');
  await startServer({ CODE_EXECUTION_ENABLED: 'false' });
  const A = (await api('POST', '/auth/login', null, { email: 'admin@quizmaster.com', password: 'Admin@123' })).data.token;
  const java = (await api('GET', '/categories', A)).data.find((c) => c.name === 'Java');

  const makeTest = async (title, questions, duration = 30) => {
    const total = questions.reduce((s, q) => s + q.marks, 0);
    const t = (await api('POST', '/tests', A, { title, description: title, category: java._id, durationMinutes: duration, totalMarks: total })).data;
    const ids = [];
    for (const q of questions) { const r = await api('POST', `/tests/${t._id}/questions`, A, q); if (r.status !== 201) throw new Error('add question failed: ' + JSON.stringify(r.data)); ids.push(r.data._id); }
    const pub = await api('POST', `/tests/${t._id}/publish`, A);
    if (pub.status !== 200) throw new Error('publish failed: ' + JSON.stringify(pub.data));
    return { id: t._id, qids: ids };
  };
  const code1Cases = [tc('3', '6', false, 1), tc('7771', '15542', true, 2), tc('8881', '17762', true, 3), tc('9991', '19982', true, 4)];
  const code2Cases = [tc('2', '4', false, 1), tc('55551', '111102', true, 1)];
  const T = await makeTest('Mixed with code', [mcq('Pick the second option?', 2, 1), coding('Double it one', 10, 'proportional', code1Cases), coding('Double it two', 6, 'all_or_nothing', code2Cases), theory('Explain OOP', 4)]);
  const [QM, QC1, QC2, QT] = T.qids;

  check('admin execution-status says: switched off', await (async () => { const r = await api('GET', '/tests/execution-status', A); return r.status === 200 && r.data.enabled === false && r.data.ready === false && r.data.problems.length > 0; })());
  check('student cannot read execution-status', (await api('GET', '/tests/execution-status', (await newStudent()).token)).status === 403);

  const sA = await newStudent();
  const startA = (await api('POST', '/attempts/start', sA.token, { acceptedTerms: true, testId: T.id })).data;
  check('capabilities.codeExecution = false in the attempt', startA.capabilities.codeExecution === false);
  check('instructions info says code is not runnable', (await api('GET', `/attempts/tests/${T.id}`, sA.token)).data.codeExecution === false);
  check('Run Code -> 503 "not enabled"', (await api('POST', `/attempts/${startA._id}/questions/${QC1}/run`, sA.token, { language: 'python', code: OK })).status === 503);
  check('Submit Code -> 503 "not enabled"', (await api('POST', `/attempts/${startA._id}/questions/${QC1}/submit-code`, sA.token, { language: 'python', code: OK })).status === 503);
  await api('PUT', `/attempts/${startA._id}/answers/${QC1}`, sA.token, { language: 'python', code: OK });
  const subA = await api('POST', `/attempts/${startA._id}/submit`, sA.token);
  check('final submit with execution off: code stays PENDING (as in Phase 2), nothing graded automatically', subA.status === 200 && subA.data.evaluating === false && subA.data.pendingMarks === 10 && subA.data.answers.find((a) => a.questionId === QC1).status === 'pending');
  await stopServer();

  // ================================================================ B. execution ON with the MOCK Piston
  console.log('\n--- B. code execution on, MOCK Piston (no real sandbox) ---');
  const mock = await startMockPiston();
  await startServer({ CODE_EXECUTION_ENABLED: 'true', PISTON_URL: mock.url, EXEC_MAX_SUBMISSIONS: '3', EXEC_MAX_CONCURRENT: '2', EXEC_MEMORY_LIMIT_MB: '256', EXEC_CASE_PARALLELISM: '2' });
  const A2 = (await api('POST', '/auth/login', null, { email: 'admin@quizmaster.com', password: 'Admin@123' })).data.token;

  const st = (await api('GET', '/tests/execution-status', A2)).data;
  check('execution-status: enabled, reachable, all 5 languages found', st.enabled && st.reachable && st.ready && Object.values(st.languages).every((l) => l.available), JSON.stringify(st));
  mock.state.installed.delete('java');
  const st2 = (await api('GET', '/tests/execution-status', A2)).data;
  check('execution-status reports a missing runtime', !st2.ready && st2.languages.java.available === false && st2.problems.some((p) => /Java/.test(p)));
  mock.state.installed.add('java');
  mock.state.down = true;
  const st3 = (await api('GET', '/tests/execution-status', A2)).data;
  check('execution-status reports an unreachable Piston', st3.enabled && !st3.reachable && st3.problems.some((p) => /Cannot reach/.test(p)));
  mock.state.down = false;

  const attemptFor = async (s) => { const a = (await api('POST', '/attempts/start', s.token, { acceptedTerms: true, testId: T.id })).data; return a; };
  const runCode = (s, a, q, body) => api('POST', `/attempts/${a._id}/questions/${q}/run`, s.token, body);
  const submitCode = (s, a, q, body) => api('POST', `/attempts/${a._id}/questions/${q}/submit-code`, s.token, body);
  const dbAnswer = async (a, q) => (await TestAttempt.findById(a._id).lean()).answers.find((x) => x.question.toString() === q);

  // ---------------- Run Code ----------------
  const s1 = await newStudent();
  const a1 = await attemptFor(s1);
  check('capabilities.codeExecution = true', a1.capabilities.codeExecution === true && a1.capabilities.maxCodeSubmissions === 3);
  mock.reset();
  const r1 = await runCode(s1, a1, QC1, { language: 'python', code: OK, stdin: '21' });
  check('Run Code returns the program output', r1.status === 200 && r1.data.status === 'ok' && r1.data.stdout.trim() === '42');
  const req1 = mock.state.requests[0];
  check('request sent to Piston: language, version, file name, stdin', req1.language === 'python' && req1.version === '*' && req1.files[0].name === 'main.py' && req1.stdin === '21' && req1.files.length === 1);
  check('limits sent to Piston: run 2000 ms (wall+cpu), memory 256 MB, compile 10 s', req1.run_timeout === 2000 && req1.run_cpu_time === 2000 && req1.run_memory_limit === 256 * 1024 * 1024 && req1.compile_timeout === 10000);
  check('Run Code executes exactly ONE program (no hidden test cases)', mock.executeCount() === 1);
  check('Run Code does not grade or store a result', (await dbAnswer(a1, QC1)).codeResult === undefined);
  const dflt = await runCode(s1, a1, QC1, { language: 'python', code: OK });
  check('without stdin the sample input is used', mock.state.requests[1].stdin === '21' && dflt.data.stdout.trim() === '42');
  await runCode(s1, a1, QC1, { language: 'cpp', code: OK });
  await runCode(s1, a1, QC1, { language: 'java', code: OK });
  check('C++ -> language "c++" + main.cpp; Java -> Main.java', mock.state.requests[2].language === 'c++' && mock.state.requests[2].files[0].name === 'main.cpp' && mock.state.requests[3].files[0].name === 'Main.java');
  const ce = await runCode(s1, a1, QC1, { language: 'java', code: '// @@compile_error\nbroken', stdin: '1' });
  check('compile error is reported', ce.data.status === 'compile_error' && /error/.test(ce.data.compileOutput));
  check('timeout is reported', (await runCode(s1, a1, QC1, { language: 'python', code: '# @@timeout\n', stdin: '1' })).data.status === 'timeout');
  const re = await runCode(s1, a1, QC1, { language: 'python', code: '# @@crash\n', stdin: '5' });
  check('runtime error is reported with its error text', re.data.status === 'runtime_error' && /ValueError/.test(re.data.stderr));
  check('output flood is reported', (await runCode(s1, a1, QC1, { language: 'python', code: '# @@flood\n', stdin: '1' })).data.status === 'output_limit');
  const sv = await newStudent(); const av = await attemptFor(sv); // own student: the rate limiter counts rejected requests too
  check('Run Code rejects a language that is not allowed', (await runCode(sv, av, QC1, { language: 'javascript', code: OK })).status === 400);
  check('Run Code rejects blank code', (await runCode(sv, av, QC1, { language: 'python', code: '   ' })).status === 400);
  check('Run Code rejects oversized input', (await runCode(sv, av, QC1, { language: 'python', code: OK, stdin: 'x'.repeat(10001) })).status === 400);
  check('Run Code rejects oversized code', (await runCode(sv, av, QC1, { language: 'python', code: 'x'.repeat(50001) })).status === 400);
  check('Run Code rejects non-coding questions', (await runCode(sv, av, QM, { language: 'python', code: OK })).status === 400);
  check('Run Code rejects unknown questions', (await runCode(sv, av, new mongoose.Types.ObjectId().toString(), { language: 'python', code: OK })).status === 404);
  const other = await newStudent();
  check("another student cannot run code in my attempt", (await runCode(other, a1, QC1, { language: 'python', code: OK })).status === 404);
  check('no token -> 401', (await api('POST', `/attempts/${a1._id}/questions/${QC1}/run`, null, { language: 'python', code: OK })).status === 401);
  check('admin cannot use Run Code -> 403', (await api('POST', `/attempts/${a1._id}/questions/${QC1}/run`, A2, { language: 'python', code: OK })).status === 403);
  check('no hidden test case data was sent to Piston by Run Code', !HIDDEN_STRINGS.some((h) => JSON.stringify(mock.state.requests).includes(h)));

  // ---------------- Submit Code ----------------
  mock.reset();
  const sc1 = await submitCode(s1, a1, QC1, { language: 'python', code: OK });
  check('Submit Code: 4 of 4 test cases passed', sc1.status === 200 && sc1.data.result.passed === 4 && sc1.data.result.total === 4 && sc1.data.result.status === 'evaluated');
  check('all 4 test cases (hidden included) were executed on the server', mock.executeCount() === 4);
  check('submission counter 1 of 3', sc1.data.submissionsUsed === 1 && sc1.data.submissionsAllowed === 3);
  const vis = sc1.data.result.cases[0], hid = sc1.data.result.cases[1];
  check('visible case shows input / expected / actual', vis.hidden === false && vis.input === '3' && vis.expectedOutput === '6' && vis.actualOutput.trim() === '6');
  check('hidden case shows ONLY a verdict', hid.hidden === true && hid.verdict === 'passed' && hid.input === undefined && hid.expectedOutput === undefined && hid.actualOutput === undefined && hid.stderr === undefined);
  check('Submit Code response contains no hidden data, weights or marks', !HIDDEN_STRINGS.some((h) => JSON.stringify(sc1.data).includes(h)) && !/weight|"marks"|codeHash/i.test(JSON.stringify(sc1.data)));
  let ans = await dbAnswer(a1, QC1);
  check('result stored in MongoDB: full marks, code and hash saved', ans.codeResult.marks === 10 && ans.code === OK && ans.language === 'python' && ans.status === 'answered' && ans.codeResult.codeHash.length === 64);
  check('hidden cases are stored without their input or output', ans.codeResult.cases.filter((c) => c.isHidden).every((c) => c.input === undefined && c.expectedOutput === undefined && c.actualOutput === undefined));

  mock.reset();
  const sc2 = await submitCode(s1, a1, QC1, { language: 'python', code: '# @@bug:8881\n' });
  check('partial: failing the weight-3 hidden case -> 3 of 4 passed', sc2.data.result.passed === 3 && sc2.data.result.cases[2].verdict === 'wrong_answer' && sc2.data.result.cases[2].input === undefined);
  ans = await dbAnswer(a1, QC1);
  check('proportional marks by weight: (1+2+4)/10 of 10 = 7', ans.codeResult.marks === 7, String(ans.codeResult.marks));
  mock.reset();
  const sc3 = await submitCode(s1, a1, QC1, { language: 'java', code: '// @@compile_error\nbroken' });
  check('compile error: reported, all cases failed, graded 0', sc3.data.result.status === 'compile_error' && sc3.data.result.passed === 0 && /error/.test(sc3.data.result.compileError) && (await dbAnswer(a1, QC1)).codeResult.marks === 0);
  check('compile error stops after the FIRST execution (no wasted runs)', mock.executeCount() === 1);
  mock.reset();
  const sc4 = await submitCode(s1, a1, QC1, { language: 'python', code: OK });
  check('4th submission is refused (limit 3 per question)', sc4.status === 429 && mock.executeCount() === 0);

  // ---------------- verdicts, scoring modes, normalization ----------------
  const s2 = await newStudent(); const a2 = await attemptFor(s2);
  const to = await submitCode(s2, a2, QC1, { language: 'python', code: '# @@timeout\n' });
  check('timeouts give verdict "timeout" on every case', to.data.result.cases.every((c) => c.verdict === 'timeout') && to.data.result.passed === 0);
  const lk = await submitCode(s2, a2, QC1, { language: 'python', code: '# @@leak_stderr\n' });
  const lkJson = JSON.stringify(lk.data);
  check('runtime error text is shown for the VISIBLE case only', /error while reading 3/.test(lkJson) && lk.data.result.cases[0].stderr.includes('3'));
  check('stderr of HIDDEN cases (which echoes their input) is never returned', !HIDDEN_STRINGS.some((h) => lkJson.includes(h)) && lk.data.result.cases[1].verdict === 'runtime_error' && lk.data.result.cases[1].stderr === undefined);
  const s3 = await newStudent(); const a3 = await attemptFor(s3);
  await submitCode(s3, a3, QC2, { language: 'python', code: '# @@bug:55551\n' });
  check('all-or-nothing: 1 of 2 passed = 0 marks', (await dbAnswer(a3, QC2)).codeResult.marks === 0 && (await dbAnswer(a3, QC2)).codeResult.passed === 1);
  await submitCode(s3, a3, QC2, { language: 'python', code: OK });
  check('all-or-nothing: 2 of 2 passed = full 6 marks', (await dbAnswer(a3, QC2)).codeResult.marks === 6);
  const nrm = await submitCode(s3, a3, QC1, { language: 'python', code: '# @@double_crlf\n' });
  check('output with trailing spaces / CRLF / blank lines still passes', nrm.data.result.passed === 4);

  // concurrency on one question: only one evaluation at a time
  const s4 = await newStudent(); const a4 = await attemptFor(s4);
  mock.reset(); mock.state.delayMs = 300;
  const par = await Promise.all([submitCode(s4, a4, QC1, { language: 'python', code: OK }), submitCode(s4, a4, QC1, { language: 'python', code: OK })]);
  mock.state.delayMs = 0;
  check('two parallel Submit Code on one question: one runs, one is refused (409)', par.map((r) => r.status).sort().join() === '200,409', par.map((r) => r.status).join());
  check('...and the code ran only once (4 executions)', mock.executeCount() === 4);
  check('...and only one submission was counted', (await dbAnswer(a4, QC1)).codeSubmissions === 1);

  // ---------------- execution service problems ----------------
  const s5 = await newStudent(); const a5 = await attemptFor(s5);
  mock.state.down = true;
  const rd = await runCode(s5, a5, QC1, { language: 'python', code: OK });
  check('Piston down: Run Code -> 503 with a friendly message', rd.status === 503 && /not reachable/.test(rd.data.message) && rd.data.executorProblem === 'unavailable' && !/127\.0\.0\.1|localhost/.test(JSON.stringify(rd.data)));
  const sd = await submitCode(s5, a5, QC1, { language: 'python', code: OK });
  const dd = await dbAnswer(a5, QC1);
  check('Piston down: Submit Code -> 503, submission NOT counted, nothing stored', sd.status === 503 && (dd.codeSubmissions || 0) === 0 && !dd.evaluatingSince && dd.codeResult === undefined);
  mock.state.down = false;
  mock.state.maxRunTimeout = 1500;
  const rj = await runCode(s5, a5, QC1, { language: 'python', code: OK });
  check('Piston rejects our time limit -> 503, message tells to contact the teacher, no internals', rj.status === 503 && rj.data.executorProblem === 'rejected' && !/run_timeout|1500/.test(JSON.stringify(rj.data)));
  mock.state.maxRunTimeout = 10000;
  check('after recovery Submit Code works again', (await submitCode(s5, a5, QC1, { language: 'python', code: OK })).status === 200);

  // rate limit
  const s6 = await newStudent(); const a6 = await attemptFor(s6);
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await runCode(s6, a6, QC1, { language: 'python', code: OK })).status);
  check('Run Code is rate limited to 10 per minute per student (11th -> 429)', codes.slice(0, 10).every((c) => c === 200) && codes[10] === 429, codes.join());

  // global concurrency cap (EXEC_MAX_CONCURRENT=2)
  const six = []; for (let i = 0; i < 6; i++) { const s = await newStudent(); six.push([s, await attemptFor(s)]); }
  mock.reset(); mock.state.delayMs = 250;
  const rs = await Promise.all(six.map(([s, a]) => runCode(s, a, QC1, { language: 'python', code: OK })));
  mock.state.delayMs = 0;
  check('6 simultaneous runs all succeed', rs.every((r) => r.status === 200));
  check('never more than 2 programs run at the same time (EXEC_MAX_CONCURRENT=2)', mock.state.maxActive <= 2 && mock.state.maxActive >= 1, `max ${mock.state.maxActive}`);

  // after the deadline
  const s7 = await newStudent(); const a7 = await attemptFor(s7);
  await TestAttempt.updateOne({ _id: a7._id }, { $set: { expiresAt: new Date(Date.now() - 60000) } });
  mock.reset();
  const late1 = await runCode(s7, a7, QC1, { language: 'python', code: OK });
  const late2 = await submitCode(s7, a7, QC1, { language: 'python', code: OK });
  check('after the deadline Run Code and Submit Code are refused (409) and nothing runs', late1.status === 409 && late2.status === 409 && mock.executeCount() === 0);

  // ---------------- final submit: server-side grading in the background ----------------
  console.log('\n--- final submit with server-side code evaluation ---');
  const answer = (s, a, q, body) => api('PUT', `/attempts/${a._id}/answers/${q}`, s.token, body);
  const finish = async (a, s) => { const ok = await waitUntil(async () => (await api('GET', `/attempts/${a._id}`, s.token)).data.evaluating === false); return ok ? (await api('GET', `/attempts/${a._id}`, s.token)).data : null; };

  // F1: code only saved as a draft (never pressed Submit Code)
  const f1 = await newStudent(); const fa1 = await attemptFor(f1);
  await answer(f1, fa1, QM, { selectedOption: 1 });
  await answer(f1, fa1, QC1, { language: 'python', code: OK });
  await answer(f1, fa1, QT, { theoryText: 'My theory answer' });
  mock.reset(); mock.state.delayMs = 250;
  const sf1 = await api('POST', `/attempts/${fa1._id}/submit`, f1.token);
  mock.state.delayMs = 0;
  check('final submit answers immediately while the code is evaluated in the background', sf1.status === 200 && sf1.data.evaluating === true && sf1.data.status === 'submitted' && sf1.data.answers.find((x) => x.questionId === QC1).marksAwarded === null);
  const rf1 = await finish(fa1, f1);
  check('background grading finished', !!rf1);
  const c1 = rf1.answers.find((x) => x.questionId === QC1);
  check('draft code was evaluated on the server: full marks for code 1', c1.status === 'graded' && c1.marksAwarded === 10 && c1.codeResult.passed === 4);
  check('autoMarks = MCQ 2 + code 10 = 12; theory 4 pending; result not released', rf1.autoMarks === 12 && rf1.pendingMarks === 4 && rf1.resultReleased === false && rf1.status === 'submitted');
  check('blank second coding question is graded 0 (nothing to evaluate)', rf1.answers.find((x) => x.questionId === QC2).status === 'graded' && rf1.answers.find((x) => x.questionId === QC2).marksAwarded === 0);
  check('only the 4 test cases of the ONE written solution were executed', mock.executeCount() === 4);
  check('result source recorded as final_submit', (await dbAnswer(fa1, QC1)).codeResult.source === 'final_submit');

  // F2: code submitted, then changed without submitting again -> the code in the editor at final submit counts
  const f2 = await newStudent(); const fa2 = await attemptFor(f2);
  await submitCode(f2, fa2, QC1, { language: 'python', code: OK });
  await answer(f2, fa2, QC1, { language: 'python', code: '# @@wrong\n' });
  mock.reset();
  await api('POST', `/attempts/${fa2._id}/submit`, f2.token);
  const rf2 = await finish(fa2, f2);
  check('editor code at final submit is what counts (changed code is re-evaluated: 0 marks)', rf2.answers.find((x) => x.questionId === QC1).marksAwarded === 0 && mock.executeCount() === 4);

  // F3: code submitted and unchanged -> NOT executed again
  const f3 = await newStudent(); const fa3 = await attemptFor(f3);
  await submitCode(f3, fa3, QC1, { language: 'python', code: OK });
  mock.reset();
  const sf3 = await api('POST', `/attempts/${fa3._id}/submit`, f3.token);
  check('unchanged submitted code is graded from its stored result, no new executions', mock.executeCount() === 0 && sf3.data.evaluating === false && sf3.data.answers.find((x) => x.questionId === QC1).marksAwarded === 10);

  // F4: six parallel final submits -> evaluated exactly once
  const f4 = await newStudent(); const fa4 = await attemptFor(f4);
  await answer(f4, fa4, QC1, { language: 'python', code: OK });
  mock.reset(); mock.state.delayMs = 150;
  const many = await Promise.all(Array.from({ length: 6 }, () => api('POST', `/attempts/${fa4._id}/submit`, f4.token)));
  const rf4 = await finish(fa4, f4);
  mock.state.delayMs = 0;
  check('6 parallel final submits: all 200, code evaluated exactly once (4 executions)', many.every((r) => r.status === 200) && mock.executeCount() === 4 && rf4.answers.find((x) => x.questionId === QC1).marksAwarded === 10, `exec ${mock.executeCount()}`);
  check('...and only one attempt document exists', (await TestAttempt.countDocuments({ student: f4._id })) === 1);

  // F5: Piston down during final grading -> pending, never a silent 0; admin retry later
  const f5 = await newStudent(); const fa5 = await attemptFor(f5);
  await answer(f5, fa5, QC1, { language: 'python', code: OK });
  mock.state.down = true;
  await api('POST', `/attempts/${fa5._id}/submit`, f5.token);
  const rf5 = await finish(fa5, f5);
  const c5 = rf5.answers.find((x) => x.questionId === QC1);
  check('Piston down at grading: coding answer stays PENDING (not 0) with a reason, attempt not released', c5.status === 'pending' && c5.marksAwarded === null && rf5.pendingMarks === 10 && rf5.resultReleased === false && rf5.status === 'submitted');
  check('the reason is a clean message without server addresses', /could not be evaluated automatically/i.test((await TestAttempt.findById(fa5._id).lean()).answers.find((x) => x.type === 'coding' && x.code).feedback) && !/127\.0\.0\.1/.test(JSON.stringify(rf5)));
  mock.state.down = false;
  check('a student cannot trigger the admin retry (403)', (await api('POST', `/tests/attempts/${fa5._id}/evaluate-code`, f5.token)).status === 403);
  mock.reset();
  const retry = await api('POST', `/tests/attempts/${fa5._id}/evaluate-code`, A2);
  check('admin retry starts (202)', retry.status === 202);
  const retried = await waitUntil(async () => (await TestAttempt.findById(fa5._id).lean()).status === 'evaluated');
  const d5 = await TestAttempt.findById(fa5._id).lean();
  check('retry graded the code: 10 marks, nothing pending, result now released', retried && d5.autoMarks === 10 && d5.pendingMarks === 0 && d5.finalMarks === 10 && d5.percentage === Math.round((10 / 22) * 10000) / 100 && !d5.gradingStartedAt);
  check('retry on an attempt with nothing pending -> 409', (await api('POST', `/tests/attempts/${fa5._id}/evaluate-code`, A2)).status === 409);

  // F6: ran out of time -> auto-submitted attempt is graded the same way
  const f6 = await newStudent(); const fa6 = await attemptFor(f6);
  await answer(f6, fa6, QC2, { language: 'python', code: OK });
  await TestAttempt.updateOne({ _id: fa6._id }, { $set: { expiresAt: new Date(Date.now() - 60000) } });
  await api('GET', `/attempts/${fa6._id}`, f6.token); // opening it finalizes it
  const rf6 = await finish(fa6, f6);
  check('expired attempt: finalized by the server and its code evaluated (6 marks)', rf6.autoSubmitted === true && rf6.answers.find((x) => x.questionId === QC2).marksAwarded === 6);

  // ---------------- secrets ----------------
  const blob = JSON.stringify(studentResponses);
  check(`scanned ${studentResponses.length} student responses: no hidden test case input/expected output`, !HIDDEN_STRINGS.some((h) => blob.includes(h)));
  check('no correct answers, weights, evaluation guidelines or internal hashes', !/"correctAnswer"|"weight"|SECRET-GUIDE|"guidelines"|codeHash|passedWeight|totalWeight/.test(blob));
  check('the visible example IS sent (so the scan is meaningful)', /"expectedOutput":"6"/.test(blob));

  await stopServer();

  // ================================================================ C. the two scripts, against the MOCK
  console.log('\n--- C. check:executor and install:runtimes against the MOCK (proves the scripts work, not Piston) ---');
  const envFor = (url) => ({ PISTON_URL: url, EXEC_MEMORY_LIMIT_MB: '256' });
  const chk = await runScript('scripts/checkExecutor.js', envFor(mock.url));
  const fails = (chk.out.match(/^FAIL/gm) || []).length;
  check('check:executor runs every check against the mock with no FAIL', fails === 0 && (chk.out.match(/^PASS/gm) || []).length >= 14, chk.out.slice(-900));
  check('check:executor REFUSES to call a mock "verified" (exit code 2)', chk.code === 2 && /NOT REAL PISTON/.test(chk.out) && !/^VERIFIED/m.test(chk.out));
  mock.state.installed.delete('java');
  const chk2 = await runScript('scripts/checkExecutor.js', envFor(mock.url));
  mock.state.installed.add('java');
  check('check:executor reports a missing runtime as FAIL (exit 1, NOT VERIFIED)', chk2.code === 1 && /FAIL\s+Java runtime installed/.test(chk2.out) && /NOT VERIFIED/.test(chk2.out) || /NOT REAL PISTON/.test(chk2.out) && /FAIL\s+Java runtime installed/.test(chk2.out), chk2.out.slice(-500));
  mock.state.networkOpen = true;
  const chk3 = await runScript('scripts/checkExecutor.js', envFor(mock.url));
  mock.state.networkOpen = false;
  check('check:executor warns loudly when the sandbox has network access', /WARN\s+Network is blocked/.test(chk3.out));
  mock.state.maxRunTimeout = 3000;
  const chk4 = await runScript('scripts/checkExecutor.js', envFor(mock.url));
  mock.state.maxRunTimeout = 10000;
  check('check:executor detects Piston limits lower than our 10 s maximum', /FAIL\s+The largest allowed time limit/.test(chk4.out));
  const chk5 = await runScript('scripts/checkExecutor.js', envFor('http://127.0.0.1:9'));
  check('check:executor with nothing listening: clear FAIL, exit 1', chk5.code === 1 && /FAIL\s+Piston is reachable/.test(chk5.out));

  const mock2 = await startMockPiston({ installed: ['python'] });
  const inst = await runScript('scripts/installRuntimes.js', { PISTON_URL: mock2.url });
  check('install:runtimes installs the missing languages through the package API and lists them', inst.code === 0 && /install\s+node/.test(inst.out) && /install\s+java/.test(inst.out) && /install\s+gcc/.test(inst.out) && /All required runtimes are installed/.test(inst.out), inst.out.slice(-600));
  await mock2.close();
  await mock.close();

  await mongoose.disconnect();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => { console.error('Test run crashed:', e); await stopServer(); process.exit(1); });
