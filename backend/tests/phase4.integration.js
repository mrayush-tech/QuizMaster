/*
 * Phase 4 integration test: attempts list, manual marking of theory answers, submission history,
 * per-question memory limit, final result calculation, security, backward compatibility.
 *
 *   REAL : Express server, MongoDB, authentication, grading, marking, totals
 *   MOCK : the Piston sandbox (tests/mockPiston.js) - it does not run code.
 * Real code execution is verified separately by `npm run check:executor` and `npm run test:e2e:piston`.
 *
 *   npm run test:phase4      (wipes a database whose name must contain "test")
 */
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');
const { startMockPiston } = require('./mockPiston');

const MONGO = process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/quizmaster_test';
require('./_safety')(MONGO); // refuses to run against a database that is not a test database
const dbName = new URL(MONGO).pathname.slice(1);
if (!/test/i.test(dbName)) { console.error(`Refusing to run: database name "${dbName}" must contain "test" because this test wipes it.`); process.exit(1); }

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

const mcq = (text, marks, correct, title) => ({ type: 'mcq', marks, questionText: text, options: ['One', 'Two', 'Three', 'Four'], correctAnswer: correct, ...(title ? { title } : {}) });
const tc = (input, out, hidden) => ({ input: String(input), expectedOutput: String(out), isHidden: hidden, weight: 1 });
const doubled = (inputs) => inputs.map((n, i) => tc(n, n * 2, i > 0));
const coding = (title, marks, mode, inputs, extra = {}) => ({
  type: 'coding', marks, title, questionText: `Double the number (${title}).`,
  coding: { inputFormat: 'n', outputFormat: '2n', constraints: 'n >= 1', sampleInput: '21', sampleOutput: '42', languages: ['python', 'cpp', 'java'], scoringMode: mode, timeLimitSeconds: 2, testCases: doubled(inputs), ...extra },
});
const theory = (title, marks) => ({ type: 'theory', marks, title, questionText: 'Explain the concept in your own words.', theory: { guidelines: 'SECRET-GUIDE-4 mention A, B and C' } });

const Q2_INPUTS = [1, 7771, 8881, 9991, 6661];
const Q5_INPUTS = [2, 4001, 4002, 4003, 4004, 4005, 4006, 4007, 4008, 4009];
const HIDDEN = ['7771', '15542', '8881', '17762', '9991', '19982', '6661', '13322', '4001', '8002', '4009', '8018'];
const OK = '# @@double\nprint(int(input()) * 2)\n';

let serverProc = null;
const startServer = async (extra) => {
  serverProc = spawn('node', ['server.js'], { cwd: root, env: { ...baseEnv, ...extra }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/health')).ok) return; } catch { /* wait */ } await sleep(200); }
  throw new Error('server did not start');
};

async function main() {
  await mongoose.connect(MONGO);
  await mongoose.connection.dropDatabase();
  const seed = spawnSync('node', ['seed/seed.js'], { cwd: root, env: baseEnv, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error('Seeding failed: ' + seed.stderr + seed.stdout);
  const TestAttempt = require('../models/TestAttempt');
  const Question = require('../models/Question');
  await TestAttempt.init();

  const mock = await startMockPiston();
  await startServer({ CODE_EXECUTION_ENABLED: 'true', PISTON_URL: mock.url, EXEC_MAX_SUBMISSIONS: '5', EXEC_MEMORY_LIMIT_MB: '256', EXEC_MAX_CONCURRENT: '4' });

  const A = (await api('POST', '/auth/login', null, { email: 'admin@quizmaster.com', password: 'Admin@123' })).data.token;
  const java = (await api('GET', '/categories', A)).data.find((c) => c.name === 'Java');
  let n = 0;
  const newStudent = async () => { const s = (await api('POST', '/auth/register', null, { name: `P4 Student ${++n}`, email: `p4s${n}@test.com`, password: 'secret12' })).data; studentTokens.add(s.token); return s; };
  const makeTest = async (title, questions) => {
    const total = questions.reduce((s, q) => s + q.marks, 0);
    const t = (await api('POST', '/tests', A, { title, description: title, category: java._id, durationMinutes: 30, totalMarks: total })).data;
    const ids = [];
    for (const q of questions) { const r = await api('POST', `/tests/${t._id}/questions`, A, q); if (r.status !== 201) throw new Error('add question failed: ' + JSON.stringify(r.data)); ids.push(r.data._id); }
    const pub = await api('POST', `/tests/${t._id}/publish`, A);
    if (pub.status !== 200) throw new Error('publish failed ' + JSON.stringify(pub.data));
    return { id: t._id, qids: ids, total };
  };
  const begin = async (s, t) => (await api('POST', '/attempts/start', s.token, { acceptedTerms: true, testId: t.id })).data;
  const put = (s, a, q, body) => api('PUT', `/attempts/${a._id}/answers/${q}`, s.token, body);
  const submitCode = (s, a, q, body) => api('POST', `/attempts/${a._id}/questions/${q}/submit-code`, s.token, body);
  const finish = async (s, a) => { await api('POST', `/attempts/${a._id}/submit`, s.token); await waitUntil(async () => (await api('GET', `/attempts/${a._id}`, s.token)).data.evaluating === false); return (await api('GET', `/attempts/${a._id}`, s.token)).data; };
  const adminView = async (a) => (await api('GET', `/tests/attempts/${a._id}`, A)).data;
  const grade = (a, q, marks, feedback) => api('PUT', `/tests/attempts/${a._id}/answers/${q}/grade`, A, { marks, feedback });

  // ============================================================ question forms: validation of the new fields
  console.log('\n--- A. question forms: MCQ title, coding memory limit ---');
  const probe = (await api('POST', '/tests', A, { title: 'Probe test', category: java._id, durationMinutes: 10, totalMarks: 10 })).data;
  const add = (body) => api('POST', `/tests/${probe._id}/questions`, A, body);
  const mt = await add(mcq('What does JVM stand for in Java?', 2, 1, 'Warm-up question'));
  check('MCQ can have an optional title; it is stored', mt.status === 201 && mt.data.title === 'Warm-up question');
  check('MCQ without a title still works (old behaviour)', (await add(mcq('Another question without any title?', 2, 1))).status === 201);
  check('memory limit below 16 MB is rejected', (await add(coding('Mem low', 5, 'proportional', [1], { memoryLimitMb: 10 }))).status === 400);
  check('memory limit above 2048 MB is rejected', (await add(coding('Mem high', 5, 'proportional', [1], { memoryLimitMb: 3000 }))).status === 400);
  check('memory limit that is not a whole number is rejected', (await add(coding('Mem text', 5, 'proportional', [1], { memoryLimitMb: 'lots' }))).status === 400);
  const mq = await add(coding('Mem ok', 5, 'proportional', [1], { memoryLimitMb: 128 }));
  check('memory limit 128 MB is stored with the question', mq.status === 201 && mq.data.coding.memoryLimitMb === 128);
  const nq = await add(coding('Mem default', 5, 'proportional', [1]));
  check('coding question without memory limit stays valid (server default is used)', nq.status === 201 && nq.data.coding.memoryLimitMb === undefined);
  await api('DELETE', `/tests/${probe._id}`, A);

  // ============================================================ B. the example test: MCQ, Coding(5 cases), Theory, MCQ, Coding(10 cases)
  console.log('\n--- B. example test: MCQ 2 + Coding 10 + Theory 5 + MCQ 2 + Coding 10 = 29 ---');
  const T = await makeTest('Final Exam', [
    mcq('First MCQ question here?', 2, 1, 'Warm-up'), coding('Double A', 10, 'proportional', Q2_INPUTS, { memoryLimitMb: 128 }), theory('Explain OOP', 5),
    mcq('Last MCQ question here?', 2, 0), coding('Double B', 10, 'all_or_nothing', Q5_INPUTS),
  ]);
  const [Q1, Q2, Q3, Q4, Q5] = T.qids;
  check('test totals 29 marks with 5 test cases and 10 test cases in the two coding questions',
    T.total === 29 && (await Question.findById(Q2)).coding.testCases.length === 5 && (await Question.findById(Q5)).coding.testCases.length === 10);

  const s1 = await newStudent();
  const a1 = await begin(s1, T);
  check('student sees the memory limit of each coding question (own limit / server default)', a1.questions[1].coding.memoryLimitMb === 128 && a1.questions[4].coding.memoryLimitMb === 256);
  mock.reset();
  const run = await api('POST', `/attempts/${a1._id}/questions/${Q2}/run`, s1.token, { language: 'python', code: OK, stdin: '21' });
  check('Run Code reports execution time and memory', run.status === 200 && run.data.timeMs === 12 && run.data.memoryKb === 977, JSON.stringify(run.data));
  check("Run Code sends the QUESTION's memory limit (128 MB) to Piston", mock.state.requests[0].run_memory_limit === 128 * 1024 * 1024);
  mock.reset();
  await put(s1, a1, Q1, { selectedOption: 1 });
  await put(s1, a1, Q4, { selectedOption: 3 });
  await put(s1, a1, Q3, { theoryText: 'Polymorphism means one interface, many forms.' });
  const sc1 = await submitCode(s1, a1, Q2, { language: 'python', code: '# @@wrong\n' });
  const sc2 = await submitCode(s1, a1, Q2, { language: 'python', code: '# @@bug:9991\n' });
  check('Submit Code results show time and memory per test case', sc1.data.result.cases.every((c) => c.timeMs === 12 && c.memoryKb === 977));
  check('Submit Code: 0 of 5, then 4 of 5 passed', sc1.data.result.passed === 0 && sc2.data.result.passed === 4);
  check('Submit Code sends the question memory limit to every execution', mock.state.requests.every((r) => r.run_memory_limit === 128 * 1024 * 1024));
  await put(s1, a1, Q5, { language: 'python', code: OK });   // second coding question: only a draft, never submitted
  const inProgress = (await api('GET', `/attempts/${a1._id}`, s1.token)).data;
  const hist = inProgress.saved.find((x) => x.questionId === Q2).history;
  check('student sees a short submission history (counts only, no code)', hist.length === 2 && hist[0].passed === 0 && hist[1].passed === 4 && !('code' in hist[0]) && !('marks' in hist[0]));

  mock.reset();
  const fin1 = await finish(s1, a1);
  check('final result is computed on the server: MCQ 2 + code 8 + code 10 = 20 auto marks', fin1.autoMarks === 20 && fin1.manualMarks === 0, JSON.stringify([fin1.autoMarks, fin1.manualMarks]));
  check('theory (5 marks) is still pending, so the result is not released', fin1.pendingMarks === 5 && fin1.resultReleased === false && fin1.finalMarks === null && fin1.percentage === null && fin1.status === 'submitted');
  check('only the never-submitted draft was executed at final submit (10 cases); the submitted code was reused', mock.executeCount() === 10, `executions: ${mock.executeCount()}`);
  const theoryStudentView = fin1.answers.find((x) => x.questionId === Q3);
  check('student sees the theory answer as pending without marks', theoryStudentView.status === 'pending' && theoryStudentView.marksAwarded === null && theoryStudentView.markedBy === null);
  check('partial marks: 4/5 equal cases = 8 of 10; all-or-nothing 10/10 = 10', fin1.answers.find((x) => x.questionId === Q2).marksAwarded === 8 && fin1.answers.find((x) => x.questionId === Q5).marksAwarded === 10);

  // ---------- admin: attempts list ----------
  console.log('\n--- C. admin: attempts list and attempt view ---');
  check('admin attempts list needs login', (await api('GET', `/tests/${T.id}/attempts`)).status === 401);
  check('students cannot list attempts', (await api('GET', `/tests/${T.id}/attempts`, s1.token)).status === 403);
  const list1 = (await api('GET', `/tests/${T.id}/attempts`, A)).data;
  const row = list1.find((r) => r._id === a1._id);
  check('list shows the attempt as "needs marking" with its marks and pending count', list1.length === 1 && row.state === 'needs_marking' && row.pendingCount === 1 && row.autoMarks === 20 && row.pendingMarks === 5 && row.student.email === 's1@test.com' || row.student.name === 'P4 Student 1');
  check('state filter works', (await api('GET', `/tests/${T.id}/attempts?state=needs_marking`, A)).data.length === 1 && (await api('GET', `/tests/${T.id}/attempts?state=evaluated`, A)).data.length === 0);
  check('invalid test id -> 400', (await api('GET', '/tests/abc/attempts', A)).status === 400);

  check('students cannot open the admin attempt view', (await api('GET', `/tests/attempts/${a1._id}`, s1.token)).status === 403);
  const av = await adminView(a1);
  const avQ = (q) => av.answers.find((x) => x.questionId === q);
  check('admin view: student, test, totals, status', av.student.name === 'P4 Student 1' && av.test.title === 'Final Exam' && av.totalMarks === 29 && av.status === 'submitted' && av.resultReleased === false);
  check('admin view: MCQ shows options, the correct answer and what the student chose', avQ(Q1).question.correctAnswer === 1 && avQ(Q1).selectedOption === 1 && avQ(Q4).selectedOption === 3 && avQ(Q4).isCorrect === false && avQ(Q1).question.title === 'Warm-up');
  check('admin view: theory shows the answer AND the marking guidelines', /Polymorphism/.test(avQ(Q3).theoryText) && /SECRET-GUIDE-4/.test(avQ(Q3).question.guidelines));
  check('admin view: coding shows code, language, limits and test case counts', avQ(Q2).code === '# @@bug:9991\n' && avQ(Q2).language === 'python' && avQ(Q2).question.coding.memoryLimitMb === 128 && avQ(Q2).question.coding.hiddenCount === 4 && avQ(Q5).question.coding.testCaseCount === 10);
  check('admin view: submission history of code 1 has both submissions with their code', avQ(Q2).codeHistory.length === 2 && avQ(Q2).codeHistory[0].code === '# @@wrong\n' && avQ(Q2).codeHistory[1].passed === 4 && avQ(Q2).codeHistory.every((h) => h.source === 'submit_code'));
  check('admin view: final evaluation of the draft is recorded in the history of code 2', avQ(Q5).codeHistory.length === 1 && avQ(Q5).codeHistory[0].source === 'final_submit' && avQ(Q5).codeHistory[0].passed === 10);
  check('admin view: per-test-case verdicts, hidden cases only as verdicts', avQ(Q2).codeResult.cases.length === 5 && avQ(Q2).codeResult.cases.filter((c) => c.isHidden).every((c) => c.input === undefined && c.expectedOutput === undefined));

  // ---------- manual marking: validation ----------
  console.log('\n--- D. manual marking of theory answers ---');
  check('marking needs login', (await api('PUT', `/tests/attempts/${a1._id}/answers/${Q3}/grade`, null, { marks: 3 })).status === 401);
  check('students cannot mark (403)', (await api('PUT', `/tests/attempts/${a1._id}/answers/${Q3}/grade`, s1.token, { marks: 5 })).status === 403);
  check('marks above the maximum are rejected', (await grade(a1, Q3, 6)).status === 400 && /5/.test((await grade(a1, Q3, 6)).data.message));
  check('negative marks are rejected', (await grade(a1, Q3, -1)).status === 400);
  check('marks that are text are rejected', (await api('PUT', `/tests/attempts/${a1._id}/answers/${Q3}/grade`, A, { marks: '4' })).status === 400);
  check('marks with 3 decimals are rejected', (await grade(a1, Q3, 1.234)).status === 400);
  check('missing marks are rejected', (await api('PUT', `/tests/attempts/${a1._id}/answers/${Q3}/grade`, A, {})).status === 400);
  check('feedback over 2000 characters is rejected', (await grade(a1, Q3, 2, 'x'.repeat(2001))).status === 400);
  check('MCQ answers cannot be marked by hand', (await grade(a1, Q1, 1)).status === 400);
  check('auto-marked code cannot be overridden by hand', (await grade(a1, Q2, 10)).status === 409);
  check('unknown question -> 404', (await grade(a1, new mongoose.Types.ObjectId().toString(), 1)).status === 404);
  check('malformed ids -> 400', (await api('PUT', `/tests/attempts/abc/answers/${Q3}/grade`, A, { marks: 1 })).status === 400);
  check('nothing changed by the rejected requests', (await adminView(a1)).pendingMarks === 5);

  const g1 = await grade(a1, Q3, 3.5, 'Good definition, but give an example next time.');
  const gv = g1.data;
  check('admin marks the theory answer 3.5 with feedback', g1.status === 200 && gv.answers.find((x) => x.questionId === Q3).marksAwarded === 3.5 && gv.answers.find((x) => x.questionId === Q3).gradedBy === 'admin');
  check('totals recalculated on the server: auto 20 + manual 3.5 = 23.5 of 29 = 81.03%', gv.autoMarks === 20 && gv.manualMarks === 3.5 && gv.pendingMarks === 0 && gv.finalMarks === 23.5 && gv.percentage === 81.03, JSON.stringify([gv.autoMarks, gv.manualMarks, gv.pendingMarks, gv.finalMarks, gv.percentage]));
  check('the result is released automatically when nothing is pending', gv.status === 'evaluated' && gv.resultReleased === true);
  const stu = (await api('GET', `/attempts/${a1._id}`, s1.token)).data;
  const stuTheory = stu.answers.find((x) => x.questionId === Q3);
  check('student now sees the final result, marks and the teacher feedback', stu.resultReleased === true && stu.finalMarks === 23.5 && stu.percentage === 81.03 && stuTheory.marksAwarded === 3.5 && /example/.test(stuTheory.feedback) && stuTheory.markedBy === 'teacher');
  check('student score breakdown: auto 20, teacher 3.5, pending 0', stu.autoMarks === 20 && stu.manualMarks === 3.5 && stu.pendingMarks === 0 && stu.scoreSoFar === 23.5);
  check('student list shows the final marks', (await api('GET', '/attempts/my', s1.token)).data.find((x) => x._id === a1._id).finalMarks === 23.5);

  const g2 = (await grade(a1, Q3, 4, 'Updated feedback')).data;
  check('admin can change the marks later; totals follow (24 = 82.76%)', g2.finalMarks === 24 && g2.percentage === 82.76 && g2.status === 'evaluated');
  const g3 = (await grade(a1, Q3, 0)).data;
  check('marks can be set to 0 (final 20 = 68.97%)', g3.finalMarks === 20 && g3.percentage === 68.97);
  check('the database holds the admin who marked it', !!(await TestAttempt.findById(a1._id).lean()).answers.find((x) => x.type === 'theory').gradedById);

  // ---------- students cannot touch marks ----------
  console.log('\n--- E. students cannot modify marks ---');
  const s2 = await newStudent(); const a2 = await begin(s2, T);
  const forged = await put(s2, a2, Q3, { theoryText: 'My answer', marksAwarded: 5, status: 'graded', gradedBy: 'admin', feedback: 'Perfect', finalMarks: 29 });
  check('extra fields (marks, status, feedback) in an autosave are ignored', forged.status === 200);
  const raw2 = (await TestAttempt.findById(a2._id).lean()).answers.find((x) => x.type === 'theory');
  check('...nothing but the text was stored', raw2.marksAwarded === 0 && raw2.status === 'answered' && raw2.feedback === '' && raw2.gradedBy === undefined);
  const fin2 = await finish(s2, a2);
  check('student 2 final: theory pending, nothing granted, 0 marks so far', fin2.answers.find((x) => x.questionId === Q3).marksAwarded === null && fin2.autoMarks === 0 && fin2.status === 'submitted');
  check('a student cannot reach the marking endpoint for their own attempt', (await api('PUT', `/tests/attempts/${a2._id}/answers/${Q3}/grade`, s2.token, { marks: 5 })).status === 403);

  // ---------- parallel marking, blank answers, executor outage ----------
  console.log('\n--- F. parallel marking, blank answers, manual marks for code the runner could not mark ---');
  const T2 = await makeTest('Two Theories', [mcq('MCQ before the theory?', 1, 1), theory('Theory one', 3), theory('Theory two', 4), theory('Theory three', 2)]);
  const [P1, P2, P3, P4] = T2.qids;
  let allOk = true; let revOk = true;
  for (let i = 0; i < 4; i++) {
    const s = await newStudent(); const a = await begin(s, T2);
    await put(s, a, P1, { selectedOption: 1 }); await put(s, a, P2, { theoryText: 'answer one' }); await put(s, a, P3, { theoryText: 'answer two' }); // third left blank
    await finish(s, a);
    const before = (await TestAttempt.findById(a._id).lean()).revision || 0;
    const [r1, r2] = await Promise.all([grade(a, P2, 2, 'ok one'), grade(a, P3, 3.5, 'ok two')]);
    const v = await adminView(a);
    const exp = v.autoMarks === 1 && v.manualMarks === 5.5 && v.pendingMarks === 0 && v.finalMarks === 6.5 && v.status === 'evaluated';
    allOk = allOk && r1.status === 200 && r2.status === 200 && exp;
    revOk = revOk && (await TestAttempt.findById(a._id).lean()).revision === before + 2;
  }
  check('two admins marking two answers at the same moment: both marks kept, totals right (4 attempts)', allOk);
  check('...every write was counted (no lost update)', revOk);
  const sB = await newStudent(); const aB = await begin(sB, T2);
  await put(sB, aB, P2, { theoryText: 'only this one' });
  await finish(sB, aB);
  check('a blank theory answer is graded 0 automatically and cannot be marked', (await grade(aB, P4, 1)).status === 409 && (await adminView(aB)).answers.find((x) => x.questionId === P4).marksAwarded === 0);
  check('marking an attempt that is still running is refused', await (async () => { const s = await newStudent(); const a = await begin(s, T2); return (await grade(a, P2, 1)).status === 409; })());

  const T3 = await makeTest('Code Outage', [mcq('MCQ in outage test?', 2, 1), coding('Double C', 10, 'proportional', [1, 5551, 5552, 5553, 5554])]);
  const sC = await newStudent(); const aC = await begin(sC, T3);
  await put(sC, aC, T3.qids[0], { selectedOption: 1 }); await put(sC, aC, T3.qids[1], { language: 'python', code: OK });
  mock.state.down = true;
  const finC = await finish(sC, aC);
  check('runner down: coding answer stays pending, result not released', finC.answers[1].status === 'pending' && finC.pendingMarks === 10 && finC.resultReleased === false);
  mock.state.down = false;
  const gC = await grade(aC, T3.qids[1], 6, 'Marked by hand because the runner was down');
  check('admin can mark pending code by hand: 2 + 6 = 8 of 12, released', gC.status === 200 && gC.data.manualMarks === 6 && gC.data.autoMarks === 2 && gC.data.finalMarks === 8 && gC.data.status === 'evaluated');
  check('...and the student sees it as marked by the teacher', (await api('GET', `/attempts/${aC._id}`, sC.token)).data.answers[1].markedBy === 'teacher');
  check('re-evaluating code now has nothing to do (409)', (await api('POST', `/tests/attempts/${aC._id}/evaluate-code`, A)).status === 409);

  // retry applies results only to answers that are STILL pending
  const sD = await newStudent(); const aD = await begin(sD, T3);
  await put(sD, aD, T3.qids[1], { language: 'python', code: OK });
  mock.state.down = true; await finish(sD, aD); mock.state.down = false;
  check('admin retry of the runner: evaluates and releases', (await api('POST', `/tests/attempts/${aD._id}/evaluate-code`, A)).status === 202 && await waitUntil(async () => (await TestAttempt.findById(aD._id).lean()).status === 'evaluated') && (await adminView(aD)).finalMarks === 10);
  check('...recorded as admin_retry in the history', (await adminView(aD)).answers[1].codeHistory.some((h) => h.source === 'admin_retry'));

  // ---------- attempts of old versions (created before Phase 4) ----------
  console.log('\n--- G. backward compatibility ---');
  const sOld = await newStudent();
  await TestAttempt.collection.insertOne({
    test: new mongoose.Types.ObjectId(T2.id), student: new mongoose.Types.ObjectId(sOld._id), status: 'submitted', graded: true,
    startedAt: new Date(), expiresAt: new Date(Date.now() + 1000), submittedAt: new Date(), autoSubmitted: false, totalMarks: 10, autoMarks: 1, pendingMarks: 3,
    answers: [
      { question: new mongoose.Types.ObjectId(P1), type: 'mcq', maxMarks: 1, selectedOption: 1, status: 'graded', isCorrect: true, marksAwarded: 1, feedback: '' },
      { question: new mongoose.Types.ObjectId(P2), type: 'theory', maxMarks: 3, theoryText: 'old style answer', status: 'pending', marksAwarded: 0, feedback: '' },
    ],
    createdAt: new Date(), updatedAt: new Date(),
  });
  const oldId = (await TestAttempt.findOne({ student: sOld._id }))._id;
  const oldView = await adminView({ _id: oldId });
  check('an old attempt (no revision / gradedBy / history fields) opens in the admin view', oldView.status === 'submitted' && oldView.answers[1].status === 'pending' && oldView.manualMarks === 0);
  const og = await grade({ _id: oldId }, P2, 2, 'old attempt marked');
  check('...can be marked, totals are right (1 + 2 = 3 of 10)', og.status === 200 && og.data.finalMarks === 3 && og.data.percentage === 30 && og.data.status === 'evaluated');
  check('old attempts show correctly to the student too', (await api('GET', `/attempts/${oldId}`, sOld.token)).data.finalMarks === 3);

  // ---------- running and expired attempts in the list ----------
  console.log('\n--- H. list finalizes expired attempts ---');
  const T4 = await makeTest('Timed List', [mcq('A question for the list?', 2, 1)]);
  const sE = await newStudent(); const aE = await begin(sE, T4);
  const sF = await newStudent(); const aF = await begin(sF, T4);
  await put(sE, aE, T4.qids[0], { selectedOption: 1 });
  await TestAttempt.updateOne({ _id: aE._id }, { $set: { expiresAt: new Date(Date.now() - 60000) } });
  const l4 = (await api('GET', `/tests/${T4.id}/attempts`, A)).data;
  check('an expired attempt is finalized when the admin opens the list (graded, evaluated)', l4.find((r) => r._id === aE._id).state === 'evaluated' && l4.find((r) => r._id === aE._id).finalMarks === 2 && l4.find((r) => r._id === aE._id).autoSubmitted === true);
  check('a running attempt is listed as in progress', l4.find((r) => r._id === aF._id).state === 'in_progress');
  check('in-progress filter shows only running attempts', (await api('GET', `/tests/${T4.id}/attempts?state=in_progress`, A)).data.length === 1);

  // ---------- secrets ----------
  console.log('\n--- I. secrets never reach students ---');
  // The student's own source code is echoed back to them; the mock markers in it ("@@bug:9991") are test scaffolding, not a leak
  const blob = JSON.stringify(studentResponses).replace(/@@bug:\d+/g, '@@bug:N');
  check(`scanned ${studentResponses.length} student responses: no hidden test case data`, !HIDDEN.some((h) => blob.includes(h)));
  check('no correct answers, marking guidelines, weights, internal ids or other students\' code', !/"correctAnswer"|SECRET-GUIDE-4|"guidelines"|"weight"|gradedById|codeHash|"codeHistory"/.test(blob));
  check('the teacher feedback and the visible example ARE sent (so the scan is meaningful)', /Updated feedback|Good definition|Marked by hand/.test(blob) && /"expectedOutput":"2"/.test(blob));

  serverProc.kill(); await sleep(300);
  await mock.close();
  await mongoose.disconnect();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('Test run crashed:', e); if (serverProc) serverProc.kill(); process.exit(1); });
