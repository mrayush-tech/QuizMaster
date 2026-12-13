/*
 * Phase 5 integration test: exam rules (full-screen, tab-switch limit, Terms & Conditions) for tests AND quizzes.
 * REAL: Express server, MongoDB, auth, counting, auto-submit.   No code execution is needed.
 *
 *   npm run test:phase5      (wipes a database whose name must contain "test")
 */
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');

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
const api = async (method, url, token, body) => {
  const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch { /* no body */ }
  return { status: res.status, data };
};
const mcq = (text, correct) => ({ type: 'mcq', marks: 2, questionText: text, options: ['One', 'Two', 'Three', 'Four'], correctAnswer: correct });

let serverProc = null;
async function main() {
  await mongoose.connect(MONGO);
  await mongoose.connection.dropDatabase();
  const seed = spawnSync('node', ['seed/seed.js'], { cwd: root, env: baseEnv, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error('Seeding failed: ' + seed.stderr + seed.stdout);
  const TestAttempt = require('../models/TestAttempt');
  const Result = require('../models/Result');
  await TestAttempt.init();
  serverProc = spawn('node', ['server.js'], { cwd: root, env: baseEnv, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/health')).ok) break; } catch { /* wait */ } await sleep(200); }

  const A = (await api('POST', '/auth/login', null, { email: 'admin@quizmaster.com', password: 'Admin@123' })).data.token;
  const java = (await api('GET', '/categories', A)).data.find((c) => c.name === 'Java');
  let n = 0;
  const newStudent = async () => (await api('POST', '/auth/register', null, { name: `P5 Student ${++n}`, email: `p5s${n}@test.com`, password: 'secret12' })).data;
  // a published 2-question test with the given exam rules
  const makeTest = async (title, proctoring) => {
    const t = await api('POST', '/tests', A, { title, category: java._id, durationMinutes: 30, totalMarks: 4, ...(proctoring ? { proctoring } : {}) });
    if (t.status !== 201) throw new Error('create failed ' + JSON.stringify(t.data));
    const qids = [];
    for (const q of [mcq('First question text?', 1), mcq('Second question text?', 2)]) qids.push((await api('POST', `/tests/${t.data._id}/questions`, A, q)).data._id);
    const pub = await api('POST', `/tests/${t.data._id}/publish`, A);
    if (pub.status !== 200) throw new Error('publish failed ' + JSON.stringify(pub.data));
    return { id: t.data._id, qids };
  };
  const begin = async (s, t) => (await api('POST', '/attempts/start', s.token, { testId: t.id, acceptedTerms: true })).data;
  const viol = (s, a, type) => api('POST', `/attempts/${a._id}/violations`, s.token, { type });
  const get = async (s, a) => (await api('GET', `/attempts/${a._id}`, s.token)).data;

  // ================================================================ A. admin controls
  console.log('\n--- A. admin sets the exam rules ---');
  const plain = await api('POST', '/tests', A, { title: 'Old style test', category: java._id, durationMinutes: 10, totalMarks: 5 });
  const plainView = (await api('GET', `/tests/${plain.data._id}`, A)).data;
  check('a test created the old way (no rules sent) gets the defaults: full-screen on, 3 tab switches, no exit limit',
    plainView.proctoring.requireFullscreen === true && plainView.proctoring.maxTabSwitches === 3 && plainView.proctoring.maxFullscreenExits === 0, JSON.stringify(plainView.proctoring));
  check('the standard Terms & Conditions are used when the admin wrote none', /switch to another tab/i.test(plainView.proctoring.terms));
  const custom = await api('POST', '/tests', A, { title: 'Custom rules test', category: java._id, durationMinutes: 10, totalMarks: 5, proctoring: { requireFullscreen: false, maxTabSwitches: 2, maxFullscreenExits: 4, termsText: '  My own terms.  ' } });
  check('admin can create a test with its own rules', custom.status === 201 && custom.data.proctoring.maxTabSwitches === 2 && custom.data.proctoring.requireFullscreen === false && custom.data.proctoring.maxFullscreenExits === 4);
  check('custom Terms & Conditions are stored (trimmed)', custom.data.proctoring.termsText === 'My own terms.');
  for (const [label, p] of [['negative limit', { maxTabSwitches: -1 }], ['limit above 50', { maxTabSwitches: 51 }], ['decimal limit', { maxTabSwitches: 2.5 }], ['text limit', { maxTabSwitches: 'many' }],
    ['bad exit limit', { maxFullscreenExits: 99 }], ['full-screen flag as text', { requireFullscreen: 'yes' }], ['terms too long', { termsText: 'x'.repeat(5001) }], ['terms not text', { termsText: 5 }]]) {
    check(`rules rejected: ${label}`, (await api('POST', '/tests', A, { title: 'Bad rules', category: java._id, durationMinutes: 10, totalMarks: 5, proctoring: p })).status === 400);
  }
  check('rules sent as a non-object are rejected', (await api('POST', '/tests', A, { title: 'Bad rules', category: java._id, durationMinutes: 10, totalMarks: 5, proctoring: 'strict' })).status === 400);
  const upd = await api('PUT', `/tests/${custom.data._id}`, A, { title: 'Custom rules test', category: java._id, durationMinutes: 10, totalMarks: 5 });
  check('editing a test WITHOUT sending rules (older client) keeps its rules', upd.status === 200 && upd.data.proctoring.maxTabSwitches === 2 && upd.data.proctoring.termsText === 'My own terms.');
  const upd2 = await api('PUT', `/tests/${custom.data._id}`, A, { title: 'Custom rules test', category: java._id, durationMinutes: 10, totalMarks: 5, proctoring: { maxTabSwitches: 5 } });
  check('sending only one rule changes only that rule', upd2.data.proctoring.maxTabSwitches === 5 && upd2.data.proctoring.requireFullscreen === false && upd2.data.proctoring.termsText === 'My own terms.');
  const s0 = await newStudent();
  check('students cannot read the admin defaults endpoint', (await api('GET', '/tests/proctoring-defaults', s0.token)).status === 403);
  const defs = (await api('GET', '/tests/proctoring-defaults', A)).data;
  check('admin gets the standard rules and standard terms for the form', defs.maxTabSwitches === 3 && defs.maxLimit === 50 && defs.standardTerms.length > 100);

  // ================================================================ B. Terms & Conditions
  console.log('\n--- B. Terms & Conditions must be accepted before a test starts ---');
  const T = await makeTest('Rules test (limit 3)', { maxTabSwitches: 3, termsText: 'Do not cheat. Accept to continue.' });
  const info = (await api('GET', `/attempts/tests/${T.id}`, s0.token)).data;
  check('the instructions info contains the admin\'s Terms & Conditions and limits', info.proctoring.terms === 'Do not cheat. Accept to continue.' && info.proctoring.maxTabSwitches === 3 && info.proctoring.requireFullscreen === true);
  const noTerms = await api('POST', '/attempts/start', s0.token, { testId: T.id });
  check('start without accepting the terms -> 400', noTerms.status === 400 && /Terms/i.test(noTerms.data.message));
  check('start with acceptedTerms as the text "true" -> 400', (await api('POST', '/attempts/start', s0.token, { testId: T.id, acceptedTerms: 'true' })).status === 400);
  check('a refused start creates no attempt', (await TestAttempt.countDocuments({ student: s0._id, test: T.id })) === 0);
  const a0 = await begin(s0, T);
  const db0 = await TestAttempt.findById(a0._id).lean();
  check('accepting the terms starts the test and stores WHEN they were accepted', a0.status === 'in_progress' && Boolean(db0.termsAcceptedAt));
  check('the exam rules are copied into the attempt', db0.proctoring.maxTabSwitches === 3 && db0.proctoring.requireFullscreen === true);
  const resume = await api('POST', '/attempts/start', s0.token, { testId: T.id });
  check('resuming a running attempt needs no new acceptance (same attempt, 200)', resume.status === 200 && resume.data._id === a0._id);
  check('the running view carries the rules and counters', a0.proctoring.maxTabSwitches === 3 && a0.violations.tabSwitches === 0 && a0.violations.fullscreenExits === 0);

  // ================================================================ C. counting and auto-submit
  console.log('\n--- C. tab switches are counted on the server; the limit submits the test ---');
  await api('PUT', `/attempts/${a0._id}/answers/${T.qids[0]}`, s0.token, { selectedOption: 0 }); // correct = 1 -> wrong? (correctAnswer 1 is index 1)
  await api('PUT', `/attempts/${a0._id}/answers/${T.qids[1]}`, s0.token, { selectedOption: 2 }); // correct (2 marks)
  const v1 = await viol(s0, a0, 'tab_switch');
  check('1st tab switch is counted, the test goes on', v1.status === 200 && v1.data.tabSwitches === 1 && v1.data.autoSubmitted === false);
  check('a refresh (GET) shows the same count: a refresh cannot reset it', (await get(s0, a0)).violations.tabSwitches === 1);
  const fx = await viol(s0, a0, 'fullscreen_exit');
  check('leaving full-screen is counted separately and does not submit (no exit limit set)', fx.data.fullscreenExits === 1 && fx.data.tabSwitches === 1 && fx.data.autoSubmitted === false);
  const v2 = await viol(s0, a0, 'window_blur');
  check('a window switch (blur) counts as a tab switch', v2.data.tabSwitches === 2 && v2.data.autoSubmitted === false);
  check('before the limit the attempt is still running', (await get(s0, a0)).status === 'in_progress');
  const v3 = await viol(s0, a0, 'tab_switch');
  check('the 3rd tab switch (= the limit) submits the test automatically', v3.status === 200 && v3.data.tabSwitches === 3 && v3.data.autoSubmitted === true);
  const done = await get(s0, a0);
  check('the attempt is finished, marked as automatic, with the reason "tab_switches"', done.status !== 'in_progress' && done.autoSubmitted === true && done.autoSubmitReason === 'tab_switches', JSON.stringify({ s: done.status, r: done.autoSubmitReason }));
  check('answers saved before the limit are kept and graded (MCQ 2 of 4 marks)', done.autoMarks === 2, String(done.autoMarks));
  check('the result shows the counters', done.violations.tabSwitches === 3 && done.violations.fullscreenExits === 1);
  check('after submission another report is refused (409) and nothing changes', (await viol(s0, a0, 'tab_switch')).status === 409 && (await TestAttempt.findById(a0._id).lean()).tabSwitches === 3);
  check('after auto-submit, answers can no longer be saved (409)', (await api('PUT', `/attempts/${a0._id}/answers/${T.qids[0]}`, s0.token, { selectedOption: 1 })).status === 409);

  const s1 = await newStudent();
  const a1 = await begin(s1, T);
  check('another student\'s attempt cannot be reported against (404)', (await viol(s0, { _id: a1._id }, 'tab_switch')).status === 404);
  check('an unknown event type is rejected (400)', (await api('POST', `/attempts/${a1._id}/violations`, s1.token, { type: 'sneeze' })).status === 400);
  check('admins cannot report events (403)', (await api('POST', `/attempts/${a1._id}/violations`, A, { type: 'tab_switch' })).status === 403);
  check('no login -> 401', (await api('POST', `/attempts/${a1._id}/violations`, null, { type: 'tab_switch' })).status === 401);
  const par = await Promise.all(Array.from({ length: 6 }, () => viol(s1, a1, 'tab_switch')));
  const afterPar = await TestAttempt.findById(a1._id).lean();
  check('6 reports at the same moment: every accepted one is counted once, the test is submitted once', afterPar.status !== 'in_progress' && afterPar.tabSwitches >= 3 && afterPar.tabSwitches <= 6 && par.some((r) => r.data.autoSubmitted === true), `count=${afterPar.tabSwitches}`);
  check('...and graded exactly once', afterPar.graded === true);

  console.log('\n--- D. other limits: none, 1, exits, full-screen off, old attempts ---');
  const TN = await makeTest('No limit', { maxTabSwitches: 0 });
  const sN = await newStudent(); const aN = await begin(sN, TN);
  for (let i = 0; i < 8; i++) await viol(sN, aN, 'tab_switch');
  const gN = await get(sN, aN);
  check('limit 0 = only counting: 8 switches never submit the test', gN.status === 'in_progress' && gN.violations.tabSwitches === 8);
  const T1 = await makeTest('Limit one', { maxTabSwitches: 1 });
  const s2 = await newStudent(); const a2 = await begin(s2, T1);
  check('limit 1: the very first switch submits', (await viol(s2, a2, 'tab_switch')).data.autoSubmitted === true);
  const TE = await makeTest('Exit limit', { maxTabSwitches: 0, maxFullscreenExits: 2 });
  const s3 = await newStudent(); const a3 = await begin(s3, TE);
  const e1 = await viol(s3, a3, 'fullscreen_exit'); const e2 = await viol(s3, a3, 'fullscreen_exit');
  check('full-screen exit limit 2: 1st is a warning, 2nd submits', e1.data.autoSubmitted === false && e2.data.autoSubmitted === true);
  check('...with the reason "fullscreen_exits"', (await get(s3, a3)).autoSubmitReason === 'fullscreen_exits');
  const TF = await makeTest('No full-screen', { requireFullscreen: false, maxTabSwitches: 2, maxFullscreenExits: 1 });
  const s4 = await newStudent(); const a4 = await begin(s4, TF);
  const nf = await viol(s4, a4, 'fullscreen_exit');
  check('full-screen not required: leaving it is not counted and cannot submit', nf.status === 200 && nf.data.counted === false && nf.data.fullscreenExits === 0 && nf.data.autoSubmitted === false);
  check('...but tab switches are still counted there', (await viol(s4, a4, 'tab_switch')).data.tabSwitches === 1);
  const TL = await makeTest('Legacy attempt', { maxTabSwitches: 1 });
  const s5 = await newStudent(); const a5 = await begin(s5, TL);
  await TestAttempt.updateOne({ _id: a5._id }, { $unset: { proctoring: 1 } });
  const lg = await viol(s5, a5, 'tab_switch');
  check('an attempt that started before this feature has no rules: counted, never submitted', lg.data.autoSubmitted === false && (await get(s5, a5)).status === 'in_progress');
  check('...and its running view says nothing is enforced', (await get(s5, a5)).proctoring.maxTabSwitches === 0 && (await get(s5, a5)).proctoring.requireFullscreen === false);

  // ================================================================ E. published tests are locked; time-based submit still works
  console.log('\n--- E. locked rules, time-out, admin views ---');
  check('rules of a published test cannot be changed', (await api('PUT', `/tests/${T.id}`, A, { title: 'Rules test (limit 3)', category: java._id, durationMinutes: 30, totalMarks: 4, proctoring: { maxTabSwitches: 50 } })).status === 409);
  const TT = await makeTest('Time out', { maxTabSwitches: 3 });
  const s6 = await newStudent(); const a6 = await begin(s6, TT);
  await TestAttempt.updateOne({ _id: a6._id }, { $set: { expiresAt: new Date(Date.now() - 60000) } });
  const timed = await get(s6, a6);
  check('running out of time is still an automatic submit, with the reason "time"', timed.autoSubmitted === true && timed.autoSubmitReason === 'time');
  const s7 = await newStudent(); const a7 = await begin(s7, TT);
  await api('POST', `/attempts/${a7._id}/submit`, s7.token);
  const manual = await get(s7, a7);
  check('a normal submit is not marked as automatic', manual.autoSubmitted === false && manual.autoSubmitReason === null);
  await TestAttempt.updateOne({ _id: a6._id }, { $unset: { autoSubmitReason: 1 } });
  check('old records (automatic, no reason stored) are reported as "time"', (await get(s6, a6)).autoSubmitReason === 'time');
  const list = (await api('GET', `/tests/${T.id}/attempts`, A)).data.find((r) => r._id === a0._id);
  check('admin attempts list shows the counts and the reason', list.tabSwitches === 3 && list.fullscreenExits === 1 && list.autoSubmitReason === 'tab_switches');
  const av = (await api('GET', `/tests/attempts/${a0._id}`, A)).data;
  check('admin attempt view has the counts, the rules, the accepted-terms time and the event log',
    av.violations.tabSwitches === 3 && av.violations.log.length === 4 && av.violations.log[0].type === 'tab_switch' && av.violations.log[1].type === 'fullscreen_exit' && av.violations.log[2].type === 'window_blur' && Boolean(av.termsAcceptedAt) && av.proctoring.maxTabSwitches === 3, JSON.stringify(av.violations));

  // ================================================================ F. quiz (category) rules
  console.log('\n--- F. quiz: rules per category, terms screen data, browser-reported counts ---');
  const cats = (await api('GET', '/categories', A)).data;
  check('every category lists its quiz rules (old categories get the defaults)', cats.every((c) => c.quizSettings.requireFullscreen === true && c.quizSettings.maxTabSwitches === 3));
  const upC = await api('PUT', `/categories/${java._id}`, A, { name: java.name, description: java.description, quizSettings: { maxTabSwitches: 2, termsText: 'Quiz terms.' } });
  check('admin can set the rules of a quiz (category)', upC.status === 200 && upC.data.quizSettings.maxTabSwitches === 2 && upC.data.quizSettings.termsText === 'Quiz terms.');
  const upC2 = await api('PUT', `/categories/${java._id}`, A, { name: java.name, description: java.description });
  check('editing a category without rules (older client) keeps them', upC2.data.quizSettings.maxTabSwitches === 2);
  check('invalid quiz rules are rejected', (await api('PUT', `/categories/${java._id}`, A, { name: java.name, quizSettings: { maxTabSwitches: -3 } })).status === 400);
  check('a new category can be created with rules', (await api('POST', '/categories', A, { name: 'Strict cat', quizSettings: { maxTabSwitches: 1 } })).data.quizSettings.maxTabSwitches === 1);
  const qi = await api('GET', `/quiz/${java._id}/info`, s0.token);
  check('quiz info (for the terms screen) has the rules, the terms and the question count, and starts nothing',
    qi.status === 200 && qi.data.proctoring.maxTabSwitches === 2 && qi.data.proctoring.terms === 'Quiz terms.' && qi.data.totalQuestions > 0 && !qi.data.questions);
  check('admins cannot use the student quiz info endpoint', (await api('GET', `/quiz/${java._id}/info`, A)).status === 403);
  const empty = (await api('POST', '/categories', A, { name: 'Empty cat' })).data;
  check('quiz info for a category without questions -> 404', (await api('GET', `/quiz/${empty._id}/info`, s0.token)).status === 404);
  const qs = (await api('GET', `/quiz/${java._id}/start`, s0.token)).data;
  check('quiz start carries the rules (so the browser can enforce them) and no correct answers', qs.proctoring.maxTabSwitches === 2 && !JSON.stringify(qs).includes('correctAnswer'));
  const answers = qs.questions.map((q) => ({ questionId: q._id, selectedOption: null }));
  const sub = await api('POST', `/quiz/${java._id}/submit`, s0.token, { answers, proctoring: { tabSwitches: 2, fullscreenExits: 1, autoSubmitted: true, termsAccepted: true } });
  check('quiz submit stores what the browser reported', sub.status === 201);
  const rdb = await Result.findById(sub.data._id).lean();
  check('...tab switches, exits, automatic flag and when the terms were accepted', rdb.proctoring.tabSwitches === 2 && rdb.proctoring.fullscreenExits === 1 && rdb.proctoring.autoSubmitted === true && Boolean(rdb.proctoring.termsAcceptedAt));
  const sub2 = await api('POST', `/quiz/${java._id}/submit`, s0.token, { answers, proctoring: { tabSwitches: -5, fullscreenExits: 'lots', autoSubmitted: 'yes' } });
  const rdb2 = await Result.findById(sub2.data._id).lean();
  check('garbage in the report is cleaned (no negative numbers, no text)', sub2.status === 201 && rdb2.proctoring.tabSwitches === 0 && rdb2.proctoring.fullscreenExits === 0 && rdb2.proctoring.autoSubmitted === false);
  check('a quiz submit WITHOUT any report still works (old clients)', (await api('POST', `/quiz/${java._id}/submit`, s0.token, { answers })).status === 201);
  const adminResults = (await api('GET', '/admin/results', A)).data;
  check('the admin results list includes the reported counts', adminResults.some((r) => r.proctoring && r.proctoring.tabSwitches === 2));

  serverProc.kill(); await sleep(300);
  await mongoose.disconnect();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error('Test run crashed:', e); if (serverProc) serverProc.kill(); process.exit(1); });
