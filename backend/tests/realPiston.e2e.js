/*
 * END-TO-END TEST AGAINST YOUR REAL PISTON.   npm run test:e2e:piston
 *
 * Starts the backend with CODE_EXECUTION_ENABLED=true and PISTON_URL (from your environment / backend/.env),
 * uses a TEST database (name must contain "test"; it is wiped), creates a test with coding questions,
 * and plays a student with REAL programs in Python, JavaScript, Java, C and C++:
 *   correct solutions, partial credit (one hidden case fails), compile error, wrong answer,
 *   runtime error, infinite loop (time limit), memory limit (per question), whitespace tolerance,
 *   hidden test cases never reaching the student, and the final submit with server-side grading.
 *
 * Prerequisites: Docker Piston running, `npm run install:runtimes` done, `npm run check:executor` = VERIFIED.
 * It prints "VERIFIED END-TO-END" only if the server is a real Piston (not the test mock) and every check passed.
 * (The "@@name" comments in the programs below are ignored by real compilers; the mock used in automated
 *  self-tests reads them. A real Piston just runs the code.)
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { spawn } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');

const MONGO = process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/quizmaster_test';
require('./_safety')(MONGO); // refuses to run against a database that is not a test database
const dbName = new URL(MONGO).pathname.slice(1);
if (!/test/i.test(dbName)) { console.error(`Refusing to run: database name "${dbName}" must contain "test" because this test wipes it.`); process.exit(1); }
const PISTON_URL = process.env.PISTON_URL || 'http://localhost:2000';

const PORT = 5055;
const BASE = `http://127.0.0.1:${PORT}/api`;
const root = path.join(__dirname, '..');
const env = { ...process.env, MONGO_URI: MONGO, JWT_SECRET: 'e2e_test_secret', PORT: String(PORT), CLIENT_URL: 'http://localhost:5173', NODE_ENV: 'test',
  CODE_EXECUTION_ENABLED: 'true', PISTON_URL, EXEC_MAX_SUBMISSIONS: '10', ATTEMPT_GRACE_SECONDS: '2' };

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { if (ok) passed++; else failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + detail}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitUntil = async (fn, ms = 120000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; };

const responses = [];
const api = async (method, url, token, body) => {
  const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch { /* none */ }
  if (token && token !== api.adminToken) responses.push(data);
  return { status: res.status, data };
};

// ---------- real programs ----------
const DOUBLE = {
  python: '# @@double\nn = int(input())\nprint(n * 2)\n',
  javascript: "// @@double\nconst n = parseInt(require('fs').readFileSync(0, 'utf8').trim());\nconsole.log(n * 2);\n",
  java: '// @@double\nimport java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner s = new Scanner(System.in);\n    long n = s.nextLong();\n    System.out.println(n * 2);\n  }\n}\n',
  c: '// @@double\n#include <stdio.h>\nint main() { long long n; scanf("%lld", &n); printf("%lld\\n", n * 2); return 0; }\n',
  cpp: '// @@double\n#include <iostream>\nint main() { long long n; std::cin >> n; std::cout << n * 2 << std::endl; return 0; }\n',
};
const BUG_ON_98763 = '# @@bug:98763\nn = int(input())\nprint(n * 2 + 1 if n == 98763 else n * 2)\n';
const WRONG = '# @@wrong\nprint("WRONG")\n';
const COMPILE_ERROR = '// @@compile_error\npublic class Main { this does not compile }\n';
const CRASH = '# @@crash\nn = int(input())\nraise Exception("boom")\n';
const LEAK = '# @@leak_stderr\nimport sys\nn = input()\nsys.stderr.write("error while reading " + n)\nsys.exit(1)\n';
const SPACES = '# @@double_crlf\nn = int(input())\nprint(n * 2, end="  \\n\\n")\n';
const LOOP = '# @@timeout\nwhile True:\n    pass\n';
const MEM_HOG = '# @@mem_hog\nx = bytearray(300 * 1024 * 1024)\nprint("allocated")\n';

const cases = (inputs) => inputs.map((n, i) => ({ input: String(n), expectedOutput: String(n * 2), isHidden: i > 0, weight: 1 }));
const codingQ = (title, marks, mode, inputs, extra, languages) => ({
  type: 'coding', marks, title, questionText: `Read an integer and print it doubled (${title}).`,
  coding: { inputFormat: 'n', outputFormat: '2n', constraints: '1 <= n <= 10^9', sampleInput: '21', sampleOutput: '42', languages, scoringMode: mode, timeLimitSeconds: 5, testCases: cases(inputs), ...extra },
});
const HIDDEN = ['98761', '98762', '98763', '98764', '197522', '197524', '197526', '197528', '55501', '55502', '111002', '111004'];

let serverProc = null;
async function main() {
  console.log(`\nEnd-to-end test against Piston at ${PISTON_URL}\nDatabase: ${dbName} (will be wiped)\n`);
  await mongoose.connect(MONGO);
  await mongoose.connection.dropDatabase();
  const { spawnSync } = require('child_process');
  const seed = spawnSync('node', ['seed/seed.js'], { cwd: root, env, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error('Seeding failed: ' + seed.stderr + seed.stdout);

  serverProc = spawn('node', ['server.js'], { cwd: root, env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/health')).ok) break; } catch { /* wait */ } await sleep(200); }

  const A = (await api('POST', '/auth/login', null, { email: 'admin@quizmaster.com', password: 'Admin@123' })).data.token;
  api.adminToken = A;
  const status = (await api('GET', '/tests/execution-status', A)).data;
  const mockDetected = Object.values(status.languages || {}).some((l) => l.available && /mock/i.test(l.runtime));
  check('Piston is reachable and all five languages are installed', status.reachable && status.ready, (status.problems || []).join(' ') + ' - run npm run install:runtimes / npm run check:executor first');
  if (!status.ready) return finish(mockDetected);

  const java = (await api('GET', '/categories', A)).data.find((c) => c.name === 'Java');
  const ALL = ['python', 'javascript', 'java', 'c', 'cpp'];
  const mk = async (title, questions) => {
    const total = questions.reduce((s, q) => s + q.marks, 0);
    const t = (await api('POST', '/tests', A, { title, category: java._id, durationMinutes: 30, totalMarks: total })).data;
    const ids = [];
    for (const q of questions) { const r = await api('POST', `/tests/${t._id}/questions`, A, q); if (r.status !== 201) throw new Error(JSON.stringify(r.data)); ids.push(r.data._id); }
    const pub = await api('POST', `/tests/${t._id}/publish`, A); if (pub.status !== 200) throw new Error(JSON.stringify(pub.data));
    return { id: t._id, q: ids };
  };
  const T = await mk('Real Piston exam', [
    codingQ('Double A', 10, 'proportional', [1, 98761, 98762, 98763, 98764], { memoryLimitMb: 512 }, ALL),
    codingQ('Double B', 6, 'all_or_nothing', [1, 55501, 55502], { timeLimitSeconds: 2, memoryLimitMb: 256 }, ['python']),
    codingQ('Double C', 4, 'proportional', [1, 111002], { timeLimitSeconds: 3, memoryLimitMb: 64 }, ['python']),
  ]);
  const [QA, QB, QC] = T.q;

  let n = 0;
  const student = async () => { const s = (await api('POST', '/auth/register', null, { name: `E2E ${++n}`, email: `e2e${n}@test.com`, password: 'secret12' })).data; return s; };
  const begin = async (s) => (await api('POST', '/attempts/start', s.token, { acceptedTerms: true, testId: T.id })).data;
  const sub = (s, a, q, language, code) => api('POST', `/attempts/${a._id}/questions/${q}/submit-code`, s.token, { language, code });
  const verdicts = (r) => r.data.result.cases.map((c) => c.verdict);

  // ---- 1. Run Code with real programs ----
  console.log('--- real programs ---');
  const s1 = await student(); const a1 = await begin(s1);
  const run1 = await api('POST', `/attempts/${a1._id}/questions/${QA}/run`, s1.token, { language: 'python', code: DOUBLE.python, stdin: '21' });
  check('Run Code: real Python prints 42', run1.status === 200 && run1.data.status === 'ok' && run1.data.stdout.trim() === '42', JSON.stringify(run1.data).slice(0, 300));
  console.log(`INFO  Piston reported time ${run1.data.timeMs ?? 'n/a'} ms, memory ${run1.data.memoryKb ?? 'n/a'} KB`);
  const runErr = await api('POST', `/attempts/${a1._id}/questions/${QA}/run`, s1.token, { language: 'java', code: COMPILE_ERROR, stdin: '1' });
  check('Run Code: a Java compile error is reported with the compiler message', runErr.data.status === 'compile_error' && runErr.data.compileOutput.length > 0, JSON.stringify(runErr.data).slice(0, 300));

  // ---- 2. every language solves the problem (5 submissions) ----
  for (const lang of ALL) {
    const r = await sub(s1, a1, QA, lang, DOUBLE[lang]);
    check(`${lang}: correct solution passes all 5 test cases (compiled/run by Piston)`, r.status === 200 && r.data.result.passed === 5, JSON.stringify(r.data).slice(0, 400));
  }
  const ans1 = (await mongoose.connection.collection('testattempts').findOne({ _id: new mongoose.Types.ObjectId(a1._id) })).answers[0];
  check('full marks for a correct solution (10 of 10), stored with the code and a history of 5 submissions', ans1.codeResult.marks === 10 && ans1.codeHistory.length === 5);

  // ---- 3. failure modes ----
  const s2 = await student(); const a2 = await begin(s2);
  const part = await sub(s2, a2, QA, 'python', BUG_ON_98763);
  check('partial credit: only the hidden case 98763 fails -> 4 of 5 passed', part.data.result.passed === 4 && verdicts(part)[3] === 'wrong_answer', JSON.stringify(verdicts(part)));
  check('partial credit: 8 of 10 marks (proportional)', (await mongoose.connection.collection('testattempts').findOne({ _id: new mongoose.Types.ObjectId(a2._id) })).answers[0].codeResult.marks === 8);
  const ce = await sub(s2, a2, QA, 'java', COMPILE_ERROR);
  check('compile error: reported, 0 passed, compiler message shown to the student', ce.data.result.status === 'compile_error' && ce.data.result.passed === 0 && ce.data.result.compileError.length > 0);
  check('wrong output is "wrong_answer" on every case', verdicts(await sub(s2, a2, QA, 'python', WRONG)).every((v) => v === 'wrong_answer'));
  const crash = await sub(s2, a2, QA, 'python', CRASH);
  check('runtime error is "runtime_error" on every case', verdicts(crash).every((v) => v === 'runtime_error'), JSON.stringify(verdicts(crash)));
  check('trailing spaces and blank lines in the output are tolerated', (await sub(s2, a2, QA, 'python', SPACES)).data.result.passed === 5);

  const s3 = await student(); const a3 = await begin(s3);
  const leak = await sub(s3, a3, QA, 'python', LEAK);
  const leakJson = JSON.stringify(leak.data);
  check('the program echoes its input to stderr: the visible case shows it, hidden cases never do', /error while reading 1/.test(leakJson) && !HIDDEN.some((h) => leakJson.includes(h)) && leak.data.result.cases.filter((c) => c.hidden).every((c) => c.stderr === undefined && c.actualOutput === undefined));
  const t0 = Date.now();
  const loop = await sub(s3, a3, QB, 'python', LOOP);
  check(`infinite loop is stopped by the 2 s time limit on every case (took ${Math.round((Date.now() - t0) / 1000)} s)`, verdicts(loop).every((v) => v === 'timeout') && Date.now() - t0 < 60000, JSON.stringify(verdicts(loop)));
  const mem = await sub(s3, a3, QC, 'python', MEM_HOG);
  check('memory limit of the QUESTION (64 MB): a program allocating 300 MB is stopped', mem.data.result.passed === 0 && !verdicts(mem).includes('passed'), JSON.stringify(verdicts(mem)));
  check('the same limit does not stop an ordinary program', (await sub(s3, a3, QC, 'python', DOUBLE.python)).data.result.passed === 2);

  // ---- 4. final submit: draft code is evaluated on the server ----
  console.log('--- final submit with server-side grading ---');
  const s4 = await student(); const a4 = await begin(s4);
  await api('PUT', `/attempts/${a4._id}/answers/${QA}`, s4.token, { language: 'cpp', code: DOUBLE.cpp });       // never pressed Submit Code
  await api('PUT', `/attempts/${a4._id}/answers/${QB}`, s4.token, { language: 'python', code: LOOP });
  await api('PUT', `/attempts/${a4._id}/answers/${QC}`, s4.token, { language: 'python', code: MEM_HOG });
  const fin = await api('POST', `/attempts/${a4._id}/submit`, s4.token);
  check('the final submit answers immediately and grades in the background', fin.status === 200);
  const done = await waitUntil(async () => (await api('GET', `/attempts/${a4._id}`, s4.token)).data.evaluating === false);
  const res = (await api('GET', `/attempts/${a4._id}`, s4.token)).data;
  check('grading finished', done);
  check('C++ draft: 10 of 10; infinite loop: 0 of 6; memory hog: 0 of 4  =>  10 of 20 = 50%', res.autoMarks === 10 && res.finalMarks === 10 && res.percentage === 50 && res.resultReleased === true, JSON.stringify([res.autoMarks, res.finalMarks, res.percentage]));

  // ---- 5. secrets ----
  const blob = JSON.stringify(responses).replace(/@@bug:\d+/g, '@@bug:N');
  check(`scanned ${responses.length} student responses: hidden test inputs / expected outputs never sent`, !HIDDEN.some((h) => blob.includes(h)));
  check('no weights, hashes or answer keys', !/"weight"|codeHash|"correctAnswer"|"isHidden"/.test(blob));
  return finish(mockDetected);
}

function finish(mockDetected) {
  console.log('');
  if (serverProc) serverProc.kill();
  mongoose.disconnect().catch(() => {});
  if (mockDetected) { console.log(`NOT REAL PISTON: the server at ${PISTON_URL} is a MOCK. ${passed} checks ran, but nothing was verified against a real sandbox.`); process.exit(2); }
  if (failed) { console.log(`NOT VERIFIED: ${failed} check(s) failed, ${passed} passed. Fix the problems above (start with: npm run check:executor).`); process.exit(1); }
  console.log(`VERIFIED END-TO-END: ${passed} checks passed against the real Piston at ${PISTON_URL} (${new Date().toISOString()}).`);
  process.exit(0);
}

main().catch((e) => { console.error('E2E crashed:', e); if (serverProc) serverProc.kill(); process.exit(1); });
