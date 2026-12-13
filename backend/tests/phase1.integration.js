/*
 * Phase 1 integration test (needs a running MongoDB).
 * It starts the REAL server, seeds a TEST database and calls the REAL API.
 *
 *   npm run test:phase1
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
const env = { ...process.env, MONGO_URI: MONGO, JWT_SECRET: 'test_secret_value', PORT: String(PORT), CLIENT_URL: 'http://localhost:5173', NODE_ENV: 'test' };

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + detail}`);
};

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

const mcq = (text, marks = 2) => ({ type: 'mcq', marks, questionText: text, options: ['One', 'Two', 'Three', 'Four'], correctAnswer: 1 });
const coding = (title, marks, cases) => ({
  type: 'coding', marks, title, questionText: `Solve the problem: ${title}. Read input and print the answer.`,
  coding: {
    inputFormat: 'Two integers', outputFormat: 'One integer', constraints: '1 <= n <= 100', sampleInput: '2 3', sampleOutput: '5',
    languages: ['python', 'cpp'], scoringMode: 'proportional', timeLimitSeconds: 2,
    testCases: Array.from({ length: cases }, (_, i) => ({ input: `${i} ${i + 1}`, expectedOutput: String(2 * i + 1), isHidden: i > 0, weight: 1 })),
  },
});
const theory = (title, marks) => ({ type: 'theory', marks, title, questionText: 'Explain this concept in your own words.', theory: { guidelines: 'Mention A, B and C.' } });

async function main() {
  await mongoose.connect(MONGO);
  await mongoose.connection.dropDatabase();
  const seed = spawnSync('node', ['seed/seed.js'], { cwd: root, env, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error('Seeding failed: ' + seed.stderr + seed.stdout);

  const server = spawn('node', ['server.js'], { cwd: root, env, stdio: 'ignore' });
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE + '/health')).ok) break; } catch { /* wait */ } await new Promise((r) => setTimeout(r, 250)); }

    const Question = require('../models/Question');
    const TestModel = require('../models/Test');
    const TestAttempt = require('../models/TestAttempt');
    const Category = require('../models/Category');

    // ---------- login ----------
    const admin = (await api('POST', '/auth/login', null, { email: 'admin@quizmaster.com', password: 'Admin@123' })).data;
    const student = (await api('POST', '/auth/login', null, { email: 'student@quizmaster.com', password: 'Student@123' })).data;
    check('admin and student can still log in', !!admin?.token && !!student?.token);
    check('wrong password still rejected', (await api('POST', '/auth/login', null, { email: 'admin@quizmaster.com', password: 'nope' })).status === 401);
    const A = admin.token, S = student.token;

    const cats = (await api('GET', '/categories', S)).data;
    const java = cats.find((c) => c.name === 'Java'), dbms = cats.find((c) => c.name === 'DBMS');
    check('seeded categories each have 10 questions', cats.every((c) => c.questionCount === 10));

    // an OLD record: no type / test / marks fields at all
    const legacy = await mongoose.connection.collection('questions').insertOne({
      category: new mongoose.Types.ObjectId(java._id), questionText: 'Legacy question without a type field?',
      options: ['a', 'b', 'c', 'd'], correctAnswer: 1, createdAt: new Date(), updatedAt: new Date(),
    });

    // ---------- access control ----------
    check('/tests without token -> 401', (await api('GET', '/tests')).status === 401);
    check('/tests as student -> 403', (await api('GET', '/tests', S)).status === 403);
    check('student cannot create a test', (await api('POST', '/tests', S, { title: 'x', category: java._id, durationMinutes: 10, totalMarks: 5 })).status === 403);

    // ---------- create test ----------
    check('invalid duration rejected', (await api('POST', '/tests', A, { title: 'Mixed', category: java._id, durationMinutes: 0, totalMarks: 29 })).status === 400);
    check('missing category rejected', (await api('POST', '/tests', A, { title: 'Mixed', category: new mongoose.Types.ObjectId(), durationMinutes: 30, totalMarks: 29 })).status === 404);
    const created = await api('POST', '/tests', A, { title: 'Mixed Java Test', description: 'MCQ + coding + theory', category: java._id, durationMinutes: 60, totalMarks: 29 });
    check('admin creates a test (draft)', created.status === 201 && created.data.status === 'draft');
    const T = created.data._id;

    // ---------- the example test from the requirements ----------
    const ids = [];
    for (const body of [mcq('Question one MCQ?'), coding('Add numbers', 10, 5), theory('Explain OOP', 5), mcq('Question four MCQ?'), coding('Sum series', 10, 10)]) {
      const r = await api('POST', `/tests/${T}/questions`, A, body);
      check(`add ${body.type} question`, r.status === 201, JSON.stringify(r.data));
      ids.push(r.data?._id);
    }
    let t = (await api('GET', `/tests/${T}`, A)).data;
    check('questions are stored in the order added', JSON.stringify(t.questions.map((q) => q.type)) === JSON.stringify(['mcq', 'coding', 'theory', 'mcq', 'coding']));
    check('coding questions keep 5 and 10 test cases', t.questions[1].coding.testCases.length === 5 && t.questions[4].coding.testCases.length === 10);
    check('marks sum = 29 and no attempts yet', t.marksSum === 29 && t.attemptCount === 0);
    check('test questions carry the test category', t.questions.every((q) => String(q.category) === java._id));

    // ---------- validation ----------
    const bad = async (name, body) => check(`rejects: ${name}`, (await api('POST', `/tests/${T}/questions`, A, body)).status === 400);
    await bad('MCQ with 3 options', { ...mcq('Three options?'), options: ['a', 'b', 'c'] });
    await bad('MCQ with duplicate options', { ...mcq('Duplicates here?'), options: ['a', 'a', 'b', 'c'] });
    await bad('MCQ correct answer 4', { ...mcq('Bad answer index?'), correctAnswer: 4 });
    await bad('marks = 0', mcq('Zero marks question?', 0));
    await bad('unknown type', { type: 'essay', marks: 1, questionText: 'Something here' });
    await bad('coding without test cases', { ...coding('No cases', 5, 1), coding: { ...coding('x', 5, 1).coding, testCases: [] } });
    await bad('coding with unsupported language', { ...coding('Bad lang', 5, 1), coding: { ...coding('x', 5, 1).coding, languages: ['ruby'] } });
    await bad('coding without language', { ...coding('No lang', 5, 1), coding: { ...coding('x', 5, 1).coding, languages: [] } });
    await bad('coding case with empty expected output', { ...coding('Empty out', 5, 1), coding: { ...coding('x', 5, 1).coding, testCases: [{ input: '1', expectedOutput: '  ' }] } });
    await bad('theory without title', { ...theory('', 5), title: '' });

    // ---------- existing features are not polluted by test questions ----------
    const bank = (await api('GET', '/questions', A)).data;
    check('question bank lists only bank questions (31 = 30 + 1 legacy)', bank.length === 31, `got ${bank.length}`);
    check('legacy record (no type field) is returned as type mcq', bank.find((q) => q._id === String(legacy.insertedId))?.type === 'mcq');
    check('category counts ignore test questions (Java = 11)', (await api('GET', '/categories', S)).data.find((c) => c.name === 'Java').questionCount === 11);
    const stats = (await api('GET', '/admin/stats', A)).data;
    check('admin stats: questions = 31, tests = 1', stats.questions === 31 && stats.tests === 1, JSON.stringify(stats));
    check('question bank cannot read a test question', (await api('GET', `/questions/${ids[0]}`, A)).status === 404);
    check('question bank cannot edit a test question', (await api('PUT', `/questions/${ids[0]}`, A, { category: java._id, questionText: 'Hacked question?', options: ['a', 'b', 'c', 'd'], correctAnswer: 0 })).status === 404);
    check('question bank cannot delete a test question', (await api('DELETE', `/questions/${ids[0]}`, A)).status === 404);
    check('student cannot read test data (hidden cases stay private)', (await api('GET', `/tests/${T}`, S)).status === 403);

    // ---------- category quiz (existing feature) still works ----------
    const start = await api('GET', `/quiz/${java._id}/start`, S);
    const served = start.data.questions;
    check('category quiz starts, 10 questions, no correct answers', start.status === 200 && served.length === 10 && served.every((q) => q.correctAnswer === undefined));
    check('category quiz never serves test questions', served.every((q) => !ids.includes(q._id)));
    check('category quiz rejects a test question id on submit', (await api('POST', `/quiz/${java._id}/submit`, S, { answers: [...served.slice(1).map((q) => ({ questionId: q._id, selectedOption: 0 })), { questionId: ids[0], selectedOption: 0 }] })).status === 400);
    const submit = await api('POST', `/quiz/${java._id}/submit`, S, { answers: served.map((q) => ({ questionId: q._id, selectedOption: 1 })) });
    check('category quiz submit saves a result', submit.status === 201 && typeof submit.data.percentage === 'number');
    check('my results lists the result', (await api('GET', '/results/my', S)).data.length === 1);
    const analysis = (await api('GET', '/results/analysis', S)).data;
    check('performance analysis still works', analysis.totalAttempts === 1 && analysis.subjects[0].category === 'Java');

    // ---------- edit, reorder, delete ----------
    const edited = coding('Add numbers', 12, 5);
    edited.coding.testCases[0].expectedOutput = '999';
    const put = await api('PUT', `/tests/${T}/questions/${ids[1]}`, A, edited);
    check('edit coding question (marks + test case)', put.status === 200 && put.data.marks === 12 && put.data.coding.testCases[0].expectedOutput === '999');
    check('question type cannot be changed on edit', (await api('PUT', `/tests/${T}/questions/${ids[1]}`, A, mcq('Now an MCQ?'))).status === 400);
    check('publish blocked when marks do not add up (31 vs 29)', (await api('POST', `/tests/${T}/publish`, A)).status === 400);

    const newOrder = [ids[2], ids[0], ids[1], ids[3], ids[4]];
    check('reorder works', (await api('PUT', `/tests/${T}/reorder`, A, { order: newOrder })).status === 200);
    t = (await api('GET', `/tests/${T}`, A)).data;
    check('new order is persisted', JSON.stringify(t.questions.map((q) => q._id)) === JSON.stringify(newOrder));
    check('reorder rejects a missing question', (await api('PUT', `/tests/${T}/reorder`, A, { order: newOrder.slice(1) })).status === 400);
    check('reorder rejects duplicates', (await api('PUT', `/tests/${T}/reorder`, A, { order: [ids[0], ids[0], ids[1], ids[3], ids[4]] })).status === 400);
    check('reorder rejects a foreign id', (await api('PUT', `/tests/${T}/reorder`, A, { order: [String(new mongoose.Types.ObjectId()), ...newOrder.slice(1)] })).status === 400);

    check('delete a question', (await api('DELETE', `/tests/${T}/questions/${ids[3]}`, A)).status === 200);
    t = (await api('GET', `/tests/${T}`, A)).data;
    check('deleted question left the order list but is ARCHIVED, not erased', t.questions.length === 4 && (await Question.findById(ids[3])).archived === true);
    check('marks sum is 29 again (2 + 12 + 5 + 10)', t.marksSum === 29, t.marksSum);

    // change category: questions follow; counts of the new category stay unchanged
    const move = await api('PUT', `/tests/${T}`, A, { title: 'Mixed Java Test', description: 'x', category: dbms._id, durationMinutes: 60, totalMarks: t.marksSum });
    check('test category can change', move.status === 200);
    check('its questions follow the new category', (await Question.countDocuments({ test: T, category: dbms._id })) === 4);
    check('DBMS bank count is still 10', (await api('GET', '/categories', S)).data.find((c) => c.name === 'DBMS').questionCount === 10);

    // ---------- publish / lock / unpublish ----------
    const pub = await api('POST', `/tests/${T}/publish`, A);
    check('publish succeeds when marks match', pub.status === 200 && pub.data.status === 'published', JSON.stringify(pub.data));
    check('published test: cannot add question', (await api('POST', `/tests/${T}/questions`, A, mcq('Late question?'))).status === 409);
    check('published test: cannot edit question', (await api('PUT', `/tests/${T}/questions/${ids[0]}`, A, mcq('Edited late?'))).status === 409);
    check('published test: cannot delete question', (await api('DELETE', `/tests/${T}/questions/${ids[0]}`, A)).status === 409);
    check('published test: cannot reorder', (await api('PUT', `/tests/${T}/reorder`, A, { order: newOrder.filter((i) => i !== ids[3]) })).status === 409);
    check('published test: cannot edit details', (await api('PUT', `/tests/${T}`, A, { title: 'Renamed', category: dbms._id, durationMinutes: 5, totalMarks: 5 })).status === 409);
    check('cannot publish twice', (await api('POST', `/tests/${T}/publish`, A)).status === 409);
    check('unpublish returns it to draft', (await api('POST', `/tests/${T}/unpublish`, A)).data.status === 'draft');
    await api('POST', `/tests/${T}/publish`, A);

    // ---------- attempts protect the test ----------
    const studentId = new mongoose.Types.ObjectId(student._id);
    await TestAttempt.init();
    await TestAttempt.create({ test: T, student: studentId, expiresAt: new Date(Date.now() + 3600000) });
    let dup = false;
    try { await TestAttempt.create({ test: T, student: studentId, expiresAt: new Date() }); } catch (e) { dup = e.code === 11000; }
    check('database blocks a second attempt for the same student + test', dup);
    check('test with attempts cannot be unpublished', (await api('POST', `/tests/${T}/unpublish`, A)).status === 409);
    const listed = (await api('GET', '/tests', A)).data.find((x) => x._id === T);
    check('test list shows attempt count, question count and marks', listed.attemptCount === 1 && listed.questionCount === 4 && listed.marksSum === t.marksSum);
    // soft delete: "delete" archives the test and keeps its questions and every attempt
    check('"delete" on a test with attempts ARCHIVES it (200)', (await api('DELETE', `/tests/${T}`, A)).status === 200);
    check('archived test keeps its attempt and its questions in MongoDB', (await TestAttempt.countDocuments({ test: T })) === 1 && (await Question.countDocuments({ test: T, archived: { $ne: true } })) === 4 && (await TestModel.findById(T)).archived === true);
    check('archived test is hidden from the normal list', !(await api('GET', '/tests', A)).data.some((x) => x._id === T));
    check('archived test is shown in the archived list', (await api('GET', '/tests?archived=true', A)).data.some((x) => x._id === T));
    check('archived test cannot be edited until restored', (await api('PUT', `/tests/${T}`, A, { title: 'x', category: String(t.category._id || t.category), durationMinutes: 10, totalMarks: 29 })).status === 409);
    check('restore brings the test back', (await api('POST', `/tests/${T}/restore`, A)).status === 200 && (await api('GET', '/tests', A)).data.some((x) => x._id === T));
    let blocked = false;
    try { await TestModel.deleteMany({}); } catch (e) { blocked = /never deleted/.test(e.message); }
    check('the app-level safety net refuses a real delete of tests', blocked);
    await TestAttempt.deleteMany({});
    check('without attempts the test can be archived too', (await api('DELETE', `/tests/${T}`, A)).status === 200);
    check('archiving a test keeps ALL its questions (nothing deleted)', (await Question.countDocuments({ test: T, archived: { $ne: true } })) === 4 && (await Question.countDocuments({ test: null })) === 31);

    // ---------- deleting a category removes its tests ----------
    const tmp = (await api('POST', '/categories', A, { name: 'Temp Subject' })).data;
    const tt = (await api('POST', '/tests', A, { title: 'Temp test', category: tmp._id, durationMinutes: 10, totalMarks: 2 })).data;
    await api('POST', `/tests/${tt._id}/questions`, A, mcq('Temp question?'));
    check('delete category only ARCHIVES it: its tests and questions stay', (await api('DELETE', `/categories/${tmp._id}`, A)).status === 200 && (await Category.findById(tmp._id)).archived === true && Boolean(await TestModel.exists({ category: tmp._id })) && Boolean(await Question.exists({ category: tmp._id })));

    // ---------- question bank CRUD (existing feature) ----------
    const nq = await api('POST', '/questions', A, { category: java._id, questionText: 'Bank question created now?', options: ['a', 'b', 'c', 'd'], correctAnswer: 2 });
    check('bank: create MCQ works (type defaults to mcq, no test, marks 1)', nq.status === 201 && nq.data.type === 'mcq' && nq.data.test == null && nq.data.marks === 1);
    check('bank: update works', (await api('PUT', `/questions/${nq.data._id}`, A, { category: java._id, questionText: 'Bank question edited?', options: ['a', 'b', 'c', 'd'], correctAnswer: 3 })).status === 200);
    check('bank: legacy record can be edited', (await api('PUT', `/questions/${legacy.insertedId}`, A, { category: java._id, questionText: 'Legacy question edited?', options: ['a', 'b', 'c', 'd'], correctAnswer: 0 })).status === 200);
    check('bank: delete works (archives, not erases)', (await api('DELETE', `/questions/${nq.data._id}`, A)).status === 200 && (await Question.findById(nq.data._id)).archived === true);
    const reg = await api('POST', '/auth/register', null, { name: 'New Student', email: 'new@student.com', password: 'secret1' });
    check('registration still works', reg.status === 201 && reg.data.role === 'student');
    check('admin students list and results still work', (await api('GET', '/admin/students', A)).status === 200 && (await api('GET', '/admin/results', A)).data.length === 1);
    check('student cannot reach admin routes', (await api('GET', '/admin/stats', S)).status === 403);
  } finally {
    server.kill();
    await mongoose.disconnect();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('Test run crashed:', e); process.exit(1); });
