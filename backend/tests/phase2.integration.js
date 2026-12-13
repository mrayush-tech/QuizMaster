/*
 * Phase 2 integration test: student test attempts (needs a running MongoDB).
 * Starts the REAL server, seeds a TEST database, and calls the REAL API.
 *
 *   npm run test:phase2
 *
 * Safety: it WIPES the database it uses, so the database name must contain "test".
 * Default: mongodb://127.0.0.1:27017/quizmaster_test  (override with TEST_MONGO_URI)
 */
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');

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
const env = { ...process.env, MONGO_URI: MONGO, JWT_SECRET: 'test_secret_value', PORT: String(PORT), CLIENT_URL: 'http://localhost:5173', NODE_ENV: 'test', ATTEMPT_GRACE_SECONDS: '1' };

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + detail}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const studentTokens = new Set();
const studentResponses = []; // every response a student received (scanned for leaks at the end)
const api = async (method, url, token, body) => {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  if (token && studentTokens.has(token)) studentResponses.push({ url, data });
  return { status: res.status, data };
};

const mcq = (text, marks, correct) => ({ type: 'mcq', marks, questionText: text, options: ['One', 'Two', 'Three', 'Four'], correctAnswer: correct });
const coding = (title, marks) => ({
  type: 'coding', marks, title, questionText: `Write a program: ${title}. Read input and print the answer.`,
  coding: {
    inputFormat: 'One integer', outputFormat: 'One integer', constraints: '1 <= n <= 100', sampleInput: '2', sampleOutput: '4',
    languages: ['python', 'cpp'], scoringMode: 'proportional', timeLimitSeconds: 2,
    testCases: [
      { input: 'VIS-IN', expectedOutput: 'VISIBLE-OUT', isHidden: false, weight: 1 },
      { input: 'HID-IN-1', expectedOutput: 'HIDDEN-OUT-1', isHidden: true, weight: 2 },
      { input: 'HID-IN-2', expectedOutput: 'HIDDEN-OUT-2', isHidden: true, weight: 3 },
    ],
  },
});
const theory = (title, marks) => ({ type: 'theory', marks, title, questionText: 'Explain this concept in your own words.', theory: { guidelines: 'SECRET-GUIDE mention A, B, C' } });

async function main() {
  await mongoose.connect(MONGO);
  await mongoose.connection.dropDatabase();
  const seed = spawnSync('node', ['seed/seed.js'], { cwd: root, env, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error('Seeding failed: ' + seed.stderr + seed.stdout);

  const server = spawn('node', ['server.js'], { cwd: root, env, stdio: 'ignore' });
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE + '/health')).ok) break; } catch { /* wait */ } await sleep(250); }

    const Question = require('../models/Question');
    const TestAttempt = require('../models/TestAttempt');
    await TestAttempt.init();

    // ---------- people ----------
    const adminLogin = (await api('POST', '/auth/login', null, { email: 'admin@quizmaster.com', password: 'Admin@123' })).data;
    const A = adminLogin.token;
    const seeded = (await api('POST', '/auth/login', null, { email: 'student@quizmaster.com', password: 'Student@123' })).data;
    const students = { s1: seeded };
    for (let i = 2; i <= 8; i++) {
      students[`s${i}`] = (await api('POST', '/auth/register', null, { name: `Student ${i}`, email: `s${i}@test.com`, password: 'secret12' })).data;
    }
    Object.values(students).forEach((s) => studentTokens.add(s.token));
    const T = (n) => students[n].token;

    const cats = (await api('GET', '/categories', T('s1'))).data;
    const java = cats.find((c) => c.name === 'Java');

    // ---------- admin prepares tests ----------
    const makeTest = async (title, questions, { publish = true, duration = 30 } = {}) => {
      const total = questions.reduce((s, q) => s + q.marks, 0);
      const t = (await api('POST', '/tests', A, { title, description: `${title} description`, category: java._id, durationMinutes: duration, totalMarks: total })).data;
      const ids = [];
      for (const q of questions) ids.push((await api('POST', `/tests/${t._id}/questions`, A, q)).data._id);
      if (publish) await api('POST', `/tests/${t._id}/publish`, A);
      return { id: t._id, qids: ids, total };
    };
    const M = await makeTest('Mixed Test', [mcq('First MCQ here?', 2, 1), coding('Square a number', 10), theory('Explain OOP', 5), mcq('Last MCQ here?', 2, 0)]);
    const D = await makeTest('Draft Test', [mcq('Draft question?', 2, 1)], { publish: false });
    const X = await makeTest('Deleted Test', [mcq('Doomed question?', 2, 1)]);
    check('admin can delete a published test with no attempts', (await api('DELETE', `/tests/${X.id}`, A)).status === 200);
    const N = await makeTest('MCQ Only Test', [mcq('Obj one here?', 2, 1), mcq('Obj two here?', 3, 2)]);
    const B = await makeTest('Second Test', [mcq('Second test question?', 2, 1)]);
    const [Q1, Q2, Q3, Q4] = M.qids;

    // ---------- authentication and authorization ----------
    check('no token -> 401', (await api('GET', '/attempts/available-tests')).status === 401);
    check('admin cannot use student attempt routes -> 403', (await api('GET', '/attempts/available-tests', A)).status === 403);
    check('admin cannot start an attempt -> 403', (await api('POST', '/attempts/start', A, { acceptedTerms: true, testId: M.id })).status === 403);
    check('unauthenticated start -> 401', (await api('POST', '/attempts/start', null, { acceptedTerms: true, testId: M.id })).status === 401);

    // ---------- published vs unpublished ----------
    const list = (await api('GET', '/attempts/available-tests', T('s1'))).data;
    const titles = list.map((t) => t.title).sort();
    check('students see published tests only (draft and deleted hidden)', JSON.stringify(titles) === JSON.stringify(['MCQ Only Test', 'Mixed Test', 'Second Test']), titles.join(','));
    const mixedListed = list.find((t) => t.title === 'Mixed Test');
    check('list shows title, description, category, duration, marks, question count', mixedListed.description && mixedListed.category.name === 'Java' && mixedListed.durationMinutes === 30 && mixedListed.totalMarks === 19 && mixedListed.questionCount === 4 && mixedListed.attempt === null);
    const info = await api('GET', `/attempts/tests/${M.id}`, T('s1'));
    check('instructions info has per-type breakdown', info.status === 200 && info.data.byType.mcq.count === 2 && info.data.byType.mcq.marks === 4 && info.data.byType.coding.marks === 10 && info.data.byType.theory.count === 1);
    check('draft test info -> 404', (await api('GET', `/attempts/tests/${D.id}`, T('s1'))).status === 404);
    check('deleted test info -> 404', (await api('GET', `/attempts/tests/${X.id}`, T('s1'))).status === 404);
    check('unknown test id -> 404', (await api('GET', `/attempts/tests/${new mongoose.Types.ObjectId()}`, T('s1'))).status === 404);
    check('malformed id -> 400', (await api('GET', '/attempts/tests/abc', T('s1'))).status === 400);
    check('cannot start a draft test', (await api('POST', '/attempts/start', T('s1'), { acceptedTerms: true, testId: D.id })).status === 404);
    check('cannot start a deleted test', (await api('POST', '/attempts/start', T('s1'), { acceptedTerms: true, testId: X.id })).status === 404);
    check('start without testId -> 400', (await api('POST', '/attempts/start', T('s1'), {})).status === 400);

    // ---------- start ----------
    const before = Date.now();
    const start = await api('POST', '/attempts/start', T('s1'), { acceptedTerms: true, testId: M.id, startedAt: '2000-01-01T00:00:00Z', expiresAt: '2999-01-01T00:00:00Z' });
    const A1 = start.data;
    check('start creates the attempt (201)', start.status === 201 && A1.status === 'in_progress');
    check('start time is set by the SERVER (client values ignored)', Math.abs(new Date(A1.startedAt) - before) < 5000 && Math.abs(new Date(A1.expiresAt) - new Date(A1.startedAt) - 30 * 60 * 1000) < 1000);
    check('questions come in the admin order with all three types', JSON.stringify(A1.questions.map((q) => q.type)) === JSON.stringify(['mcq', 'coding', 'theory', 'mcq']));
    check('coding question shows statement, formats, constraints, samples, languages, time limit',
      A1.questions[1].coding.inputFormat && A1.questions[1].coding.outputFormat && A1.questions[1].coding.constraints && A1.questions[1].coding.sampleInput &&
      A1.questions[1].coding.languages.length === 2 && A1.questions[1].coding.timeLimitSeconds === 2);
    check('only the visible example test case is sent', A1.questions[1].coding.examples.length === 1 && A1.questions[1].coding.examples[0].expectedOutput === 'VISIBLE-OUT');
    check('remaining time about 30 minutes', A1.remainingSeconds > 1790 && A1.remainingSeconds <= 1800);
    const saved0 = await TestAttempt.findById(A1._id).lean();
    check('attempt persisted in MongoDB with one answer slot per question', saved0.status === 'in_progress' && saved0.answers.length === 4 && saved0.totalMarks === 19);

    const again = await api('POST', '/attempts/start', T('s1'), { acceptedTerms: true, testId: M.id });
    check('starting again resumes the SAME attempt and deadline', again.status === 200 && again.data._id === A1._id && again.data.expiresAt === A1.expiresAt);
    const second = await api('POST', '/attempts/start', T('s1'), { acceptedTerms: true, testId: N.id });
    check('cannot start a second test while one is running (409 + current attempt id)', second.status === 409 && second.data.attemptId === A1._id);

    // concurrency: same test, 6 parallel starts
    const par = await Promise.all(Array.from({ length: 6 }, () => api('POST', '/attempts/start', T('s2'), { acceptedTerms: true, testId: M.id })));
    check('6 parallel starts -> one attempt, all responses identical id', par.every((r) => [200, 201].includes(r.status) && r.data._id === par[0].data._id) && par.filter((r) => r.status === 201).length === 1, par.map((r) => r.status).join(','));
    check('database has exactly one attempt for student 2', (await TestAttempt.countDocuments({ test: M.id, student: students.s2._id })) === 1);
    // concurrency: two different tests at the same moment
    const two = await Promise.all([api('POST', '/attempts/start', T('s3'), { acceptedTerms: true, testId: M.id }), api('POST', '/attempts/start', T('s3'), { acceptedTerms: true, testId: B.id })]);
    check('two different tests at once -> only one starts', two.filter((r) => [200, 201].includes(r.status)).length === 1 && two.filter((r) => r.status === 409).length === 1, two.map((r) => r.status).join(','));
    check('database has exactly one running attempt for student 3', (await TestAttempt.countDocuments({ student: students.s3._id, status: 'in_progress' })) === 1);
    const idx = await TestAttempt.collection.indexes();
    check('unique (test, student) and partial unique (one running attempt) indexes exist',
      idx.some((i) => i.unique && i.key.test === 1 && i.key.student === 1) && idx.some((i) => i.unique && i.key.student === 1 && !i.key.test && i.partialFilterExpression?.status === 'in_progress'));

    // ---------- server-side timer ----------
    const r0 = (await api('GET', `/attempts/${A1._id}`, T('s1'))).data;
    await sleep(2200);
    const r1 = (await api('GET', `/attempts/${A1._id}`, T('s1'))).data;
    check('refresh keeps the same deadline and time keeps running', r1.expiresAt === r0.expiresAt && r1.startedAt === r0.startedAt && r1.remainingSeconds <= r0.remainingSeconds - 1);

    // ---------- autosave ----------
    const put = (qid, body, who = 's1', attempt = A1._id) => api('PUT', `/attempts/${attempt}/answers/${qid}`, T(who), body);
    const p1 = await put(Q1, { selectedOption: 1 });
    check('autosave MCQ answer (response carries server clock and exact deadline)', p1.status === 200 && p1.data.saved === true && typeof p1.data.remainingSeconds === 'number' && p1.data.expiresAt === A1.expiresAt && !!p1.data.serverNow);
    check('autosave MCQ answer (wrong one)', (await put(Q4, { selectedOption: 2 })).status === 200);
    check('autosave theory answer', (await put(Q3, { theoryText: 'Polymorphism means many forms.' })).status === 200);
    check('autosave coding draft', (await put(Q2, { language: 'python', code: 'print(int(input())**2)' })).status === 200);
    const restored = (await api('GET', `/attempts/${A1._id}`, T('s1'))).data;
    const sv = (qid) => restored.saved.find((s) => s.questionId === qid);
    check('refresh restores MCQ, theory and code', sv(Q1).selectedOption === 1 && sv(Q4).selectedOption === 2 && sv(Q3).theoryText === 'Polymorphism means many forms.' && sv(Q2).code === 'print(int(input())**2)' && sv(Q2).language === 'python');
    check('answered status is stored', sv(Q1).status === 'answered' && sv(Q3).status === 'answered');
    await put(Q4, { selectedOption: null });
    check('clearing an MCQ answer works', (await api('GET', `/attempts/${A1._id}`, T('s1'))).data.saved.find((s) => s.questionId === Q4).status === 'unanswered');
    await put(Q4, { selectedOption: 2 });
    check('rejects MCQ option 4', (await put(Q1, { selectedOption: 4 })).status === 400);
    check('rejects MCQ non-number', (await put(Q1, { selectedOption: 'one' })).status === 400);
    check('rejects over-long theory answer', (await put(Q3, { theoryText: 'x'.repeat(20001) })).status === 400);
    check('rejects theory body sent to an MCQ and MCQ body sent to theory', (await put(Q1, { theoryText: 'hello' })).status === 400 && (await put(Q3, { selectedOption: 1 })).status === 400);
    check('rejects a language that is not allowed', (await put(Q2, { language: 'java', code: 'x' })).status === 400);
    check('rejects an unknown question id', (await put(new mongoose.Types.ObjectId().toString(), { selectedOption: 1 })).status === 404);
    check('rejects a question from another test', (await put(N.qids[0], { selectedOption: 1 })).status === 404);

    // ---------- other students cannot touch my attempt ----------
    check("another student cannot read my attempt", (await api('GET', `/attempts/${A1._id}`, T('s4'))).status === 404);
    check("another student cannot save into my attempt", (await put(Q1, { selectedOption: 0 }, 's4')).status === 404);
    check("another student cannot submit my attempt", (await api('POST', `/attempts/${A1._id}/submit`, T('s4'))).status === 404);
    check("my answers were not changed by those attempts", sv(Q1).selectedOption === 1 && (await TestAttempt.findById(A1._id)).status === 'in_progress');
    check('admin cannot read an attempt through the student route', (await api('GET', `/attempts/${A1._id}`, A)).status === 403);

    // ---------- final submit, grading, duplicates ----------
    const sub = await api('POST', `/attempts/${A1._id}/submit`, T('s1'));
    const R = sub.data;
    check('submit -> 200 and status "submitted" (theory/coding pending)', sub.status === 200 && R.status === 'submitted');
    check('MCQ auto-graded: 2 of 4 MCQ marks', R.autoMarks === 2);
    check('pending marks = theory 5 + coding 10, shown separately', R.pendingMarks === 15 && R.totalMarks === 19);
    check('result is NOT released while marks are pending', R.resultReleased === false && R.finalMarks === null && R.percentage === null);
    const byQ = (qid) => R.answers.find((a) => a.questionId === qid);
    check('MCQ right = full marks, wrong = 0', byQ(Q1).isCorrect === true && byQ(Q1).marksAwarded === 2 && byQ(Q4).isCorrect === false && byQ(Q4).marksAwarded === 0);
    check('theory is pending, with NO marks awarded automatically', byQ(Q3).status === 'pending' && byQ(Q3).marksAwarded === null);
    check('coding is pending (not evaluated in this phase)', byQ(Q2).status === 'pending' && byQ(Q2).marksAwarded === null);
    const gradedAt1 = (await TestAttempt.findById(A1._id)).gradedAt.getTime();

    const dup = await api('POST', `/attempts/${A1._id}/submit`, T('s1'));
    check('duplicate submit returns the same result', dup.status === 200 && JSON.stringify(dup.data) === JSON.stringify(R));
    check('duplicate submit did not grade again', (await TestAttempt.findById(A1._id)).gradedAt.getTime() === gradedAt1 && (await TestAttempt.countDocuments({ test: M.id, student: students.s1._id })) === 1);
    check('answers cannot be changed after submission (409)', (await put(Q1, { selectedOption: 0 })).status === 409 && (await TestAttempt.findById(A1._id)).answers[0].selectedOption === 1);
    const viewAfter = (await api('GET', `/attempts/${A1._id}`, T('s1'))).data;
    check('GET after submit shows the result view', viewAfter.status === 'submitted' && viewAfter.autoMarks === 2 && viewAfter.questions === undefined);
    const restart = await api('POST', '/attempts/start', T('s1'), { acceptedTerms: true, testId: M.id });
    check('cannot attempt the same test twice (409 with attempt id)', restart.status === 409 && restart.data.attemptId === A1._id);

    // concurrent submits from the same student (double click / two tabs)
    const A2 = par[0].data;
    await put(Q1, { selectedOption: 1 }, 's2', A2._id);
    const subs = await Promise.all(Array.from({ length: 6 }, () => api('POST', `/attempts/${A2._id}/submit`, T('s2'))));
    check('6 parallel submits -> all 200 and identical', subs.every((r) => r.status === 200 && JSON.stringify(r.data) === JSON.stringify(subs[0].data)) && subs[0].data.autoMarks === 2);
    const a2doc = await TestAttempt.findById(A2._id);
    check('only one grading was written (blank theory/coding => nothing pending => evaluated, 2 marks)', a2doc.graded === true && a2doc.status === 'evaluated' && a2doc.finalMarks === 2 && subs.every((r) => r.data.submittedAt === subs[0].data.submittedAt) && (await TestAttempt.countDocuments({ test: M.id, student: students.s2._id })) === 1);

    // ---------- expiry ----------
    const expireNow = (id, msAgo) => TestAttempt.updateOne({ _id: id }, { $set: { expiresAt: new Date(Date.now() - msAgo) } });

    // (a) save after the deadline is rejected and the attempt is auto-finalized
    const S4 = (await api('POST', '/attempts/start', T('s4'), { acceptedTerms: true, testId: M.id })).data;
    await put(Q1, { selectedOption: 1 }, 's4', S4._id);
    await put(Q3, { theoryText: 'Answer written in time' }, 's4', S4._id);
    await expireNow(S4._id, 5000);
    const late = await put(Q4, { selectedOption: 0 }, 's4', S4._id);
    check('save after the deadline -> 409 timedOut', late.status === 409 && late.data.timedOut === true);
    const s4doc = await TestAttempt.findById(S4._id);
    check('expired attempt was finalized by the server', s4doc.status === 'submitted' && s4doc.autoSubmitted === true && s4doc.graded === true);
    check('answers saved in time still count; the late one was not saved', s4doc.autoMarks === 2 && s4doc.answers[3].selectedOption === null && s4doc.answers[2].theoryText === 'Answer written in time');
    const s4view = (await api('GET', `/attempts/${S4._id}`, T('s4'))).data;
    check('GET shows result with autoSubmitted flag', s4view.status === 'submitted' && s4view.autoSubmitted === true);

    // (b) grace window for the last autosave
    const S5 = (await api('POST', '/attempts/start', T('s5'), { acceptedTerms: true, testId: M.id })).data;
    await expireNow(S5._id, 300);
    check('save within the short grace window is accepted', (await put(Q1, { selectedOption: 1 }, 's5', S5._id)).status === 200);
    await sleep(1300);
    check('save after the grace window is rejected', (await put(Q4, { selectedOption: 0 }, 's5', S5._id)).status === 409);

    // (c) submit after the deadline still finalizes with what was saved in time
    const S6 = (await api('POST', '/attempts/start', T('s6'), { acceptedTerms: true, testId: M.id })).data;
    await put(Q1, { selectedOption: 1 }, 's6', S6._id);
    await expireNow(S6._id, 60000);
    const lateSub = await api('POST', `/attempts/${S6._id}/submit`, T('s6'));
    const s6doc = await TestAttempt.findById(S6._id);
    check('submit after the deadline -> finalized as auto-submitted, saved answers counted', lateSub.status === 200 && lateSub.data.autoSubmitted === true && lateSub.data.autoMarks === 2);
    check('submission time is capped at the deadline', s6doc.submittedAt.getTime() <= s6doc.expiresAt.getTime());

    // (d) expired attempts are finalized when the student opens the test list, and no longer block a new test
    const S7 = (await api('POST', '/attempts/start', T('s7'), { acceptedTerms: true, testId: M.id })).data;
    await expireNow(S7._id, 60000);
    await api('GET', '/attempts/available-tests', T('s7'));
    check('opening the list finalizes an expired attempt', (await TestAttempt.findById(S7._id)).status !== 'in_progress');
    check('student can start another test afterwards', (await api('POST', '/attempts/start', T('s7'), { acceptedTerms: true, testId: B.id })).status === 201);

    // ---------- results: fully objective test and blank attempt ----------
    const N1 = (await api('POST', '/attempts/start', T('s1'), { acceptedTerms: true, testId: N.id })).data;
    await put(N.qids[0], { selectedOption: 1 }, 's1', N1._id);
    const nRes = (await api('POST', `/attempts/${N1._id}/submit`, T('s1'))).data;
    check('MCQ-only test is evaluated immediately (2 of 5 = 40%)', nRes.status === 'evaluated' && nRes.resultReleased === true && nRes.finalMarks === 2 && nRes.percentage === 40 && nRes.pendingMarks === 0);
    const S8 = (await api('POST', '/attempts/start', T('s8'), { acceptedTerms: true, testId: M.id })).data;
    const blank = (await api('POST', `/attempts/${S8._id}/submit`, T('s8'))).data;
    check('blank attempt: nothing to evaluate -> 0 marks, evaluated', blank.status === 'evaluated' && blank.autoMarks === 0 && blank.pendingMarks === 0 && blank.finalMarks === 0 && blank.percentage === 0);
    const my = (await api('GET', '/attempts/my', T('s1'))).data;
    check('"my attempts" lists history without leaking pending marks', my.length === 2 && my.find((a) => a.test.title === 'Mixed Test').finalMarks === null && my.find((a) => a.test.title === 'MCQ Only Test').percentage === 40);

    // ---------- admin protections still hold ----------
    check('test with attempts cannot be unpublished', (await api('POST', `/tests/${M.id}/unpublish`, A)).status === 409);
    {
      const before = await TestAttempt.countDocuments({ test: M.id });
      const arch = await api('DELETE', `/tests/${M.id}`, A);
      check('archiving a test with attempts never erases the attempts (200 archived, or 409 while someone writes)', [200, 409].includes(arch.status) && (await TestAttempt.countDocuments({ test: M.id })) === before);
      if (arch.status === 200) await api('POST', `/tests/${M.id}/restore`, A);
    }

    // ---------- secrets never reach students ----------
    const blob = JSON.stringify(studentResponses);
    check(`scanned ${studentResponses.length} student responses: no correct answers`, !/"correctAnswer"/.test(blob));
    check('no hidden test cases or weights', !/HIDDEN-OUT|HID-IN|"isHidden"|"weight"|"testCases"/.test(blob));
    check('no evaluation guidelines', !/SECRET-GUIDE|"guidelines"/.test(blob));
    check('the visible example IS sent (so the scan is meaningful)', /VISIBLE-OUT/.test(blob));

    // ---------- regression: category quizzes, results, performance ----------
    const quiz = await api('GET', `/quiz/${java._id}/start`, T('s1'));
    check('category quiz still starts (10 questions, no answers)', quiz.status === 200 && quiz.data.questions.length === 10 && quiz.data.questions.every((q) => q.correctAnswer === undefined));
    check('category quiz never serves test questions', quiz.data.questions.every((q) => !M.qids.includes(q._id)));
    const qs = await api('POST', `/quiz/${java._id}/submit`, T('s1'), { answers: quiz.data.questions.map((q) => ({ questionId: q._id, selectedOption: 1 })) });
    check('category quiz submit still saves a result', qs.status === 201 && typeof qs.data.percentage === 'number');
    check('quiz results list and performance analysis still work', (await api('GET', '/results/my', T('s1'))).data.length === 1 && (await api('GET', '/results/analysis', T('s1'))).data.subjects[0].category === 'Java');
    check('category counts and question bank exclude test questions', (await api('GET', '/categories', T('s1'))).data.find((c) => c.name === 'Java').questionCount === 10 && (await api('GET', '/questions', A)).data.length === 30);
    check('admin stats still correct', (await api('GET', '/admin/stats', A)).data.questions === 30);
    check('login of old accounts still works', (await api('POST', '/auth/login', null, { email: 'student@quizmaster.com', password: 'Student@123' })).status === 200);
  } finally {
    server.kill();
    await mongoose.disconnect();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('Test run crashed:', e); process.exit(1); });
