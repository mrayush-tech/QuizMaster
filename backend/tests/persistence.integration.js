/*
 * Persistence / soft-delete / result-publishing workflow test (needs a running MongoDB).
 * Starts the REAL server against a TEST database and walks the whole flow through the REAL API:
 *   teacher creates + publishes a test -> students join, write, submit -> teacher marks and publishes results ->
 *   students see ONLY their own marks -> server restart + seed re-run + archive/restore: nothing is lost.
 *
 *   npm run test:persistence
 *
 * Safety: it WIPES the database it uses, so the database name must contain "test".
 * Default: mongodb://127.0.0.1:27017/quizmaster_test  (override with TEST_MONGO_URI)
 */
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');

const MONGO = process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/quizmaster_test';
require('./_safety')(MONGO);
delete process.env.ALLOW_HARD_DELETE; // this test must see the app's own refusal to delete

const PORT = 5066;
const BASE = `http://127.0.0.1:${PORT}/api`;
const root = path.join(__dirname, '..');
const ADMIN = { email: 'admin@test.local', password: 'AdminPass123' };
const env = {
  ...process.env, MONGO_URI: MONGO, JWT_SECRET: 'test_secret_value', PORT: String(PORT), CLIENT_URL: 'http://localhost:5173', NODE_ENV: 'test',
  ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, ATTEMPT_GRACE_SECONDS: '1',
};

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + detail}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, url, token, body) => {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  return { status: res.status, data };
};

let server;
const startServer = async () => {
  server = spawn('node', ['server.js'], { cwd: root, env, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/health')).ok) return; } catch { /* wait */ } await sleep(250); }
  throw new Error('server did not start');
};
const stopServer = async () => { server.kill(); await sleep(500); };
const runSeed = () => {
  const r = spawnSync('node', ['seed/seed.js'], { cwd: root, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('Seeding failed: ' + r.stderr + r.stdout);
  return r.stdout;
};

async function main() {
  await mongoose.connect(MONGO);
  await mongoose.connection.dropDatabase();
  runSeed();
  await startServer();

  const User = require('../models/User');
  const Test = require('../models/Test');
  const Question = require('../models/Question');
  const TestAttempt = require('../models/TestAttempt');
  const TestJoin = require('../models/TestJoin');
  const Category = require('../models/Category');
  await TestAttempt.init();

  try {
    // ---------- people ----------
    const login = async (email, password) => (await api('POST', '/auth/login', null, { email, password })).data;
    for (const [name, email] of [['Stu One', 's1@test.local'], ['Stu Two', 's2@test.local'], ['Other Teacher', 't2@test.local']]) {
      await User.create({ name, email, password: 'Secret123', role: name.startsWith('Other') ? 'teacher' : 'student', emailVerified: true });
    }
    const teacher = await login('teacher@quizmaster.com', 'Teacher@123');
    const teacher2 = await login('t2@test.local', 'Secret123');
    const s1 = await login('s1@test.local', 'Secret123');
    const s2 = await login('s2@test.local', 'Secret123');
    const admin = await login(ADMIN.email, ADMIN.password);
    check('teacher, 2 students, other teacher and admin can log in', [teacher, teacher2, s1, s2, admin].every((u) => u && u.token));
    const TT = teacher.token;

    // ---------- 1. teacher creates and publishes a test ----------
    const cat = (await api('POST', '/categories', TT, { name: 'Persistence Subject' })).data;
    const now = Date.now();
    const created = await api('POST', '/tests', TT, {
      title: 'Persistence Test', description: 'workflow', category: cat._id, durationMinutes: 30, totalMarks: 9,
      startsAt: new Date(now - 3600e3).toISOString(), endsAt: new Date(now + 3 * 3600e3).toISOString(),
    });
    check('teacher creates a test', created.status === 201, JSON.stringify(created.data));
    const TEST = created.data._id;
    const add = async (q) => (await api('POST', `/tests/${TEST}/questions`, TT, q)).data._id;
    const q1 = await add({ type: 'mcq', marks: 2, questionText: 'Persist question one?', options: ['a', 'b', 'c', 'd'], correctAnswer: 1 });
    const q2 = await add({ type: 'mcq', marks: 2, questionText: 'Persist question two?', options: ['a', 'b', 'c', 'd'], correctAnswer: 2 });
    const q3 = await add({ type: 'theory', marks: 5, title: 'Explain persistence', questionText: 'Explain why data must persist.', theory: { guidelines: 'any sensible answer' } });
    const pub = await api('POST', `/tests/${TEST}/publish`, TT);
    check('teacher publishes the test', pub.status === 200 && pub.data.status === 'published', JSON.stringify(pub.data));
    const code = (await api('GET', `/tests/${TEST}`, TT)).data.code;

    // ---------- 2. students join, write and submit ----------
    for (const s of [s1, s2]) check(`${s.name} joins with the test code`, (await api('POST', '/attempts/join', s.token, { code })).status === 200);
    const writeExam = async (s, answers, essay) => {
      const started = await api('POST', '/attempts/start', s.token, { testId: TEST, acceptedTerms: true });
      const id = started.data._id;
      for (const [qid, opt] of answers) await api('PUT', `/attempts/${id}/answers/${qid}`, s.token, { selectedOption: opt });
      await api('PUT', `/attempts/${id}/answers/${q3}`, s.token, { theoryText: essay });
      const sub = await api('POST', `/attempts/${id}/submit`, s.token);
      return { id, sub };
    };
    const A1 = await writeExam(s1, [[q1, 1], [q2, 2]], 'Data must survive restarts because users rely on it.');
    const A2 = await writeExam(s2, [[q1, 0], [q2, 2]], 'Because it is important.');
    check('both students submitted', A1.sub.status === 200 && A2.sub.status === 200, JSON.stringify([A1.sub.data, A2.sub.data]));

    // ---------- 3. results stay hidden until the teacher publishes ----------
    const before = (await api('GET', '/attempts/my-results', s1.token)).data;
    check('before publishing: student sees NO results', before.history.length === 0 && before.summary.published === 0);
    const hiddenView = (await api('GET', `/attempts/${A1.id}`, s1.token)).data;
    check('before publishing: attempt view has no marks', hiddenView.resultsPublished === false && hiddenView.finalMarks === undefined && hiddenView.autoMarks === undefined);
    const mineHidden = (await api('GET', '/attempts/my', s1.token)).data[0];
    check('before publishing: attempt history hides marks', mineHidden.finalMarks === null && mineHidden.percentage === null && mineHidden.resultsPublished === false);

    // ---------- 4. teacher checks the results and marks theory ----------
    const rows = (await api('GET', `/tests/${TEST}/attempts`, TT)).data;
    check('teacher sees both attempts of HER test', rows.length === 2 && rows.every((r) => r.student && r.student.email));
    check('the other teacher cannot see this test or its attempts', (await api('GET', `/tests/${TEST}/attempts`, teacher2.token)).status === 404 && (await api('GET', `/tests/${TEST}`, teacher2.token)).status === 404);
    check('other teacher cannot publish results of this test', (await api('POST', `/tests/${TEST}/results/publish`, teacher2.token)).status === 404);
    check('a student cannot use teacher endpoints', (await api('GET', `/tests/${TEST}/attempts`, s1.token)).status === 403 && (await api('POST', `/tests/${TEST}/results/publish`, s1.token)).status === 403);
    check('admin can only LOOK, not publish results', (await api('GET', `/tests/${TEST}/attempts`, admin.token)).status === 200 && (await api('POST', `/tests/${TEST}/results/publish`, admin.token)).status === 403);
    const g1 = await api('PUT', `/tests/attempts/${A1.id}/answers/${q3}/grade`, TT, { marks: 5, feedback: 'Great' });
    const g2 = await api('PUT', `/tests/attempts/${A2.id}/answers/${q3}/grade`, TT, { marks: 1, feedback: 'Too short' });
    check('teacher marks both theory answers', g1.status === 200 && g2.status === 200, JSON.stringify([g1.data, g2.data]));

    // ---------- 5. Publish Results ----------
    const published = await api('POST', `/tests/${TEST}/results/publish`, TT);
    check('teacher clicks "Publish results"', published.status === 200 && published.data.resultsPublished === true && published.data.notFullyMarked === 0, JSON.stringify(published.data));

    // ---------- 6. students see marks, percentage, history -- only their own ----------
    const r1 = (await api('GET', '/attempts/my-results', s1.token)).data;
    const r2 = (await api('GET', '/attempts/my-results', s2.token)).data;
    check('student 1: 9/9 = 100%', r1.history.length === 1 && r1.history[0].marks === 9 && r1.history[0].totalMarks === 9 && r1.history[0].percentage === 100 && r1.history[0].final === true, JSON.stringify(r1.history));
    check('student 2: 3/9 = 33.33%', r2.history.length === 1 && r2.history[0].marks === 3 && Math.round(r2.history[0].percentage) === 33 && r2.history[0].level === 'weak', JSON.stringify(r2.history));
    check('performance summary is computed per student', r1.summary.averagePercentage === 100 && r1.subjects[0].category === 'Persistence Subject' && r2.summary.bestPercentage === r2.history[0].percentage);
    const own = (await api('GET', `/attempts/${A1.id}`, s1.token)).data;
    check('student 1 opens his result with feedback', own.resultsPublished === true && own.finalMarks === 9 && own.answers.some((a) => a.feedback === 'Great'));
    check('student 2 can NOT open student 1\'s attempt', (await api('GET', `/attempts/${A1.id}`, s2.token)).status === 404);
    check('student 1 history never contains student 2 data', !JSON.stringify(r1).includes(A2.id));
    const mine = (await api('GET', '/attempts/my', s2.token)).data;
    check('"my attempts" shows marks after publishing, own only', mine.length === 1 && mine[0].finalMarks === 3);

    // ---------- 7. hide / publish again ----------
    await api('POST', `/tests/${TEST}/results/unpublish`, TT);
    check('teacher can hide results again', (await api('GET', '/attempts/my-results', s1.token)).data.history.length === 0);
    await api('POST', `/tests/${TEST}/results/publish`, TT);
    check('...and publish them again', (await api('GET', '/attempts/my-results', s1.token)).data.history.length === 1);

    // ---------- 8. PERSISTENCE: restart the server and re-run the seed ----------
    const counts = async () => ({
      tests: await Test.countDocuments(), questions: await Question.countDocuments(), attempts: await TestAttempt.countDocuments(),
      joins: await TestJoin.countDocuments(), categories: await Category.countDocuments(), users: await User.countDocuments(),
    });
    const c0 = await counts();
    await stopServer();
    const seedOut = runSeed();       // the seed used to wipe tests/attempts/results; it must only ADD missing data now
    await startServer();
    const c1 = await counts();
    check('restart + seed re-run: nothing was deleted', JSON.stringify(c0) === JSON.stringify(c1), `${JSON.stringify(c0)} vs ${JSON.stringify(c1)}`);
    check('seed output says questions were already there', /already there/.test(seedOut));
    const s1again = await login('s1@test.local', 'Secret123');
    const after = (await api('GET', '/attempts/my-results', s1again.token)).data;
    check('after restart: student still sees his published result', after.history.length === 1 && after.history[0].marks === 9);
    check('after restart: teacher still lists her test and the attempts', (await api('GET', '/tests', TT)).data.some((t) => t._id === TEST && t.attemptCount === 2 && t.resultsPublished === true));

    // ---------- 9. archive (soft delete) a test ----------
    const arch = await api('DELETE', `/tests/${TEST}`, TT);
    check('DELETE on a test archives it', arch.status === 200 && arch.data.archived === true, JSON.stringify(arch.data));
    check('archived test is still in MongoDB with all questions, attempts and joins', (await counts()).tests === c0.tests && (await counts()).attempts === 2 && (await counts()).questions === c0.questions && (await counts()).joins === 2 && (await Test.findById(TEST)).archived === true);
    check('archived test leaves the teacher\'s normal list but shows under ?archived=true', !(await api('GET', '/tests', TT)).data.some((t) => t._id === TEST) && (await api('GET', '/tests?archived=true', TT)).data.some((t) => t._id === TEST));
    check('students no longer see the archived test to start it', !(await api('GET', '/attempts/available-tests', s1.token)).data.some((t) => t._id === TEST));
    check('...but their published result and history survive the archive', (await api('GET', '/attempts/my-results', s1.token)).data.history.length === 1 && (await api('GET', `/attempts/${A1.id}`, s1.token)).status === 200);
    check('a new student cannot join an archived test by code', (await api('POST', '/attempts/join', s2.token, { code })).status === 200 ? false : true);
    check('archived test cannot be edited', (await api('POST', `/tests/${TEST}/questions`, TT, { type: 'mcq', marks: 1, questionText: 'Late question?', options: ['a', 'b', 'c', 'd'], correctAnswer: 0 })).status === 409);
    const rest = await api('POST', `/tests/${TEST}/restore`, TT);
    check('restore brings the test back', rest.status === 200 && (await api('GET', '/tests', TT)).data.some((t) => t._id === TEST));

    // ---------- 10. archive a question inside the test (draft only) ----------
    const draft = (await api('POST', '/tests', TT, { title: 'Draft for question archive', category: cat._id, durationMinutes: 10, totalMarks: 2 })).data._id;
    const dq = (await api('POST', `/tests/${draft}/questions`, TT, { type: 'mcq', marks: 2, questionText: 'Will be archived?', options: ['a', 'b', 'c', 'd'], correctAnswer: 0 })).data._id;
    check('removing a question from a draft test archives it', (await api('DELETE', `/tests/${draft}/questions/${dq}`, TT)).status === 200 && (await Question.findById(dq)).archived === true && (await api('GET', `/tests/${draft}`, TT)).data.questions.length === 0);

    // ---------- 11. archive a student / category ----------
    const stu2 = await User.findOne({ email: 's2@test.local' });
    const au = await api('DELETE', `/admin/users/${stu2._id}`, admin.token);
    check('admin "delete" of a student archives the account', au.status === 200 && (await User.findById(stu2._id)).archived === true);
    check('archived student can no longer log in or use an old token', (await api('POST', '/auth/login', null, { email: 's2@test.local', password: 'Secret123' })).status === 403 && (await api('GET', '/attempts/my', s2.token)).status === 403);
    check('...but his attempt and result are still in MongoDB', Boolean(await TestAttempt.exists({ _id: A2.id })));
    check('archived student is hidden from the list, shown in the archived list', !(await api('GET', '/admin/users?role=student', admin.token)).data.some((u) => u.email === 's2@test.local') && (await api('GET', '/admin/users?role=student&archived=true', admin.token)).data.some((u) => u.email === 's2@test.local'));
    const teacherDoc = await User.findOne({ email: 't2@test.local' });
    check('admin can restore the student', (await api('POST', `/admin/users/${stu2._id}/restore`, admin.token)).status === 200 && (await login('s2@test.local', 'Secret123')).token !== undefined);
    check('archiving a teacher keeps her tests', (await api('DELETE', `/admin/users/${teacherDoc._id}`, admin.token)).status === 200 && (await Test.countDocuments()) === c0.tests + 1);
    await api('POST', `/admin/users/${teacherDoc._id}/restore`, admin.token);
    const delCat = await api('DELETE', `/categories/${cat._id}`, admin.token);
    check('admin "delete" of a category archives it and keeps its tests', delCat.status === 200 && (await Category.findById(cat._id)).archived === true && (await Test.countDocuments({ category: cat._id })) >= 1);
    check('archived category is hidden for students', !(await api('GET', '/categories', s1.token)).data.some((c) => c._id === cat._id));
    check('category can be restored', (await api('POST', `/categories/${cat._id}/restore`, admin.token)).status === 200);

    // ---------- 12. nothing can hard-delete any more ----------
    const refused = async (fn) => { try { await fn(); return false; } catch (e) { return /never deleted/.test(e.message); } };
    check('Test.deleteMany refused', await refused(() => Test.deleteMany({})));
    check('TestAttempt.deleteMany refused', await refused(() => TestAttempt.deleteMany({})));
    check('Question.findByIdAndDelete refused', await refused(() => Question.findByIdAndDelete(q1)));
    check('document.deleteOne() refused', await refused(async () => (await Test.findById(TEST)).deleteOne()));
    check('after all of that, every record is still there', (await TestAttempt.countDocuments()) === 2 && (await Test.countDocuments()) >= c0.tests);

    // ---------- 13. production must not run on a throw-away local database ----------
    const prod = spawnSync('node', ['server.js'], { cwd: root, env: { ...env, NODE_ENV: 'production', MONGO_URI: 'mongodb://127.0.0.1:27017/x', PORT: '5067' }, encoding: 'utf8', timeout: 15000 });
    check('production + local MONGO_URI refuses to start', prod.status === 1 && /LOST every time/.test(prod.stderr), `${prod.status} ${prod.stderr}`);
  } finally {
    server.kill();
    await mongoose.disconnect();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('Test run crashed:', e); process.exit(1); });
