/*
 * Unit tests that need NO database: the delete safety net, the production DB guard,
 * the archive helpers and the student "my results" logic (with the database calls stubbed).
 *
 *   npm run test:archive
 */
const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');

let passed = 0, failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed++; console.log(`PASS  ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}  -> ${e.message}`); }
};
const root = path.join(__dirname, '..');
delete process.env.ALLOW_HARD_DELETE;

(async () => {
  const Test = require('../models/Test');
  const TestAttempt = require('../models/TestAttempt');
  const TestJoin = require('../models/TestJoin');
  const Result = require('../models/Result');
  const Question = require('../models/Question');
  const Category = require('../models/Category');
  const User = require('../models/User');

  // ---------- no hard delete ----------
  const refused = async (p) => { try { await p; } catch (e) { return /never deleted/.test(e.message); } return false; };
  for (const [name, M] of [['Test', Test], ['TestAttempt', TestAttempt], ['TestJoin', TestJoin], ['Result', Result], ['Question', Question], ['Category', Category], ['User', User]]) {
    await check(`${name}: deleteMany / deleteOne / findOneAndDelete / findByIdAndDelete are refused`, async () => {
      assert(await refused(M.deleteMany({})), 'deleteMany');
      assert(await refused(M.deleteOne({})), 'deleteOne');
      assert(await refused(M.findOneAndDelete({})), 'findOneAndDelete');
      assert(await refused(M.findByIdAndDelete('64b64b64b64b64b64b64b64b')), 'findByIdAndDelete');
    });
  }
  await check('document.deleteOne() is refused', async () => {
    assert(await refused(new Test({ title: 'x' }).deleteOne()));
  });

  // ---------- archive helpers ----------
  const archive = require('../utils/archive');
  await check('markArchived / markRestored', () => {
    const d = {};
    archive.markArchived(d, 'u1');
    assert(d.archived === true && d.archivedAt instanceof Date && d.archivedBy === 'u1');
    archive.markRestored(d);
    assert(d.archived === false && d.archivedAt === undefined && d.archivedBy === undefined);
  });
  await check('old records without the archived field count as active (filter { archived: { $ne: true } })', () => {
    const { Query } = require('mongoose');
    assert.deepStrictEqual(archive.ACTIVE, { archived: { $ne: true } });
    assert(Query);
    for (const M of [Test, Question, Category, User]) assert(M.schema.path('archived'), `${M.modelName} has archived`);
  });

  // ---------- production database guard ----------
  const db = require('../config/db');
  await check('local MONGO_URI detection', () => {
    assert(db.isLocalUri('mongodb://127.0.0.1:27017/q') && db.isLocalUri('mongodb://u:p@localhost/q'));
    assert(!db.isLocalUri('mongodb+srv://u:p@cluster0.abc.mongodb.net/q') && !db.isLocalUri('mongodb://mongo.internal:27017/q'));
  });
  await check('production + local MONGO_URI: server refuses to start (exit 1, clear message)', () => {
    const r = spawnSync('node', ['server.js'], { cwd: root, encoding: 'utf8', timeout: 15000, env: { ...process.env, NODE_ENV: 'production', MONGO_URI: 'mongodb://127.0.0.1:27017/quizmaster', JWT_SECRET: 'x', PORT: '5099' } });
    assert.strictEqual(r.status, 1, `exit ${r.status}`);
    assert(/LOST every time/.test(r.stderr), r.stderr);
  });

  // ---------- seed is not destructive ----------
  await check('seed.js contains no delete call', () => {
    const src = require('fs').readFileSync(path.join(root, 'seed/seed.js'), 'utf8');
    assert(!/deleteMany|deleteOne|dropDatabase|\.drop\(|findOneAndDelete/.test(src));
  });
  await check('no controller, service or route performs a hard delete (only the two documented rollbacks)', () => {
    const fs = require('fs');
    const hits = [];
    for (const dir of ['controllers', 'services', 'routes', 'middleware', 'utils']) {
      for (const f of fs.readdirSync(path.join(root, dir))) {
        if (f === 'noHardDelete.js') continue;
        fs.readFileSync(path.join(root, dir, f), 'utf8').split('\n').forEach((l, i) => {
          if (/\.(deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete|remove)\(/.test(l) && !/rollback: true/.test(l) && !/^\s*\/\//.test(l)) hits.push(`${dir}/${f}:${i + 1}`);
        });
      }
    }
    assert.deepStrictEqual(hits, []);
  });

  // ---------- student "my results": stubbed database ----------
  const svc = require('../services/attemptService');
  svc.finalizeExpiredForStudent = async () => {};
  const asked = [];
  const fixtures = [
    // published + fully marked
    { _id: 'a1', status: 'evaluated', graded: true, test: { _id: 't1', title: 'Java Test', resultsPublished: true, category: { _id: 'c1', name: 'Java' } }, submittedAt: new Date('2026-12-01'), totalMarks: 20, autoMarks: 10, manualMarks: 6, pendingMarks: 0, finalMarks: 16, percentage: 80 },
    // published but one answer still waiting
    { _id: 'a2', status: 'submitted', graded: true, test: { _id: 't2', title: 'DBMS Test', resultsPublished: true, category: { _id: 'c2', name: 'DBMS' } }, submittedAt: new Date('2026-12-02'), totalMarks: 10, autoMarks: 4, manualMarks: 0, pendingMarks: 6, finalMarks: null, percentage: null },
    // NOT published: must never be shown
    { _id: 'a3', status: 'evaluated', graded: true, test: { _id: 't3', title: 'Hidden Test', resultsPublished: false, category: { _id: 'c1', name: 'Java' } }, submittedAt: new Date('2026-12-03'), totalMarks: 10, autoMarks: 10, manualMarks: 0, pendingMarks: 0, finalMarks: 10, percentage: 100 },
    // published, archived test: history must stay
    { _id: 'a4', status: 'evaluated', graded: true, test: { _id: 't4', title: 'Old Archived Test', resultsPublished: true, archived: true, category: { _id: 'c1', name: 'Java' } }, submittedAt: new Date('2026-11-01'), totalMarks: 10, autoMarks: 4, manualMarks: 0, pendingMarks: 0, finalMarks: 4, percentage: 40 },
    // test was removed from the database (should not crash)
    { _id: 'a5', status: 'evaluated', graded: true, test: null, totalMarks: 10, finalMarks: 10, percentage: 100 },
  ];
  TestAttempt.find = (filter) => {
    asked.push(filter);
    const chain = { select: () => chain, populate: () => chain, sort: () => chain, lean: async () => fixtures };
    return chain;
  };
  const { getMyTestResults } = require('../controllers/attemptController');
  const call = () => new Promise((resolve, reject) => {
    const req = { user: { _id: 'student-1' } };
    getMyTestResults(req, { json: resolve, status() { return this; } }, reject);
  });
  const out = await call();

  await check('my-results asks the database for THIS student only', () => {
    assert.strictEqual(String(asked[0].student), 'student-1');
  });
  await check('unpublished tests and deleted tests are not returned; archived tests still are', () => {
    assert.deepStrictEqual(out.history.map((h) => h.attemptId), ['a1', 'a2', 'a4']);
  });
  await check('final result shows marks, percentage and level', () => {
    const h = out.history[0];
    assert(h.final === true && h.marks === 16 && h.totalMarks === 20 && h.percentage === 80 && h.level === 'strong');
  });
  await check('partly marked result shows marks so far, no percentage', () => {
    const h = out.history[1];
    assert(h.final === false && h.marks === 4 && h.percentage === null && h.pendingMarks === 6 && h.level === null);
  });
  await check('summary counts only finished results (80% and 40% -> average 60)', () => {
    assert.deepStrictEqual(out.summary, { published: 3, completed: 2, averagePercentage: 60, bestPercentage: 80, marksObtained: 20, marksPossible: 30 });
  });
  await check('subject performance: Java average 60 -> average level', () => {
    assert.strictEqual(out.subjects.length, 1);
    assert(out.subjects[0].category === 'Java' && out.subjects[0].attempts === 2 && out.subjects[0].averagePercentage === 60 && out.subjects[0].level === 'average' && out.subjects[0].bestPercentage === 80);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('crashed', e); process.exit(1); });
