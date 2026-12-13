/*
 * Phase 3 unit tests: pure functions only (no database, no network, no Piston, no mock).
 *   node tests/phase3.unit.js
 */
const assert = require('assert');
const { normalizeOutput, outputsMatch, scoreCoding, codeHash, studentCodeResult } = require('../services/codeJudge');
const { parseExecution } = require('../services/codeExecutor');
const { gradeAnswers, computeTotals } = require('../services/grading');

let passed = 0, failed = 0;
const t = (name, fn) => {
  try { fn(); passed++; console.log(`PASS  ${name}`); }
  catch (e) { failed++; console.log(`FAIL  ${name}  -> ${e.message}`); }
};

// ---------- output comparison ----------
t('trailing spaces and newlines are ignored', () => assert(outputsMatch('5  \n\n', '5')));
t('Windows line endings are ignored', () => assert(outputsMatch('1\r\n2\r\n', '1\n2')));
t('inner spaces matter', () => assert(!outputsMatch('1  2', '1 2')));
t('case matters', () => assert(!outputsMatch('Yes', 'yes')));
t('leading whitespace matters', () => assert(!outputsMatch(' 5', '5')));
t('empty output only equals empty expected', () => assert(outputsMatch('', '') && !outputsMatch('', '0')));
t('undefined output does not crash', () => assert(!outputsMatch(undefined, '5')));
t('blank lines inside are kept', () => assert(!outputsMatch('1\n\n2', '1\n2')));
t('normalizeOutput trims each line end', () => assert.strictEqual(normalizeOutput('a \t\nb  \n'), 'a\nb'));

// ---------- scoring ----------
const cases = (flags, weights = []) => flags.map((p, i) => ({ passed: p, weight: weights[i] ?? 1 }));
t('proportional: 3 of 4 equal cases = 75%', () => assert.strictEqual(scoreCoding({ marks: 10, scoringMode: 'proportional' }, cases([1, 1, 1, 0])).marks, 7.5));
t('proportional uses weights', () => { const r = scoreCoding({ marks: 10, scoringMode: 'proportional' }, cases([1, 0, 1], [1, 2, 3])); assert.strictEqual(r.marks, 6.67); assert.strictEqual(r.passedWeight, 4); assert.strictEqual(r.totalWeight, 6); });
t('proportional: all pass = full marks', () => assert.strictEqual(scoreCoding({ marks: 10, scoringMode: 'proportional' }, cases([1, 1, 1])).marks, 10));
t('proportional: none pass = 0', () => assert.strictEqual(scoreCoding({ marks: 10, scoringMode: 'proportional' }, cases([0, 0])).marks, 0));
t('all_or_nothing: one failure = 0', () => assert.strictEqual(scoreCoding({ marks: 10, scoringMode: 'all_or_nothing' }, cases([1, 1, 0])).marks, 0));
t('all_or_nothing: all pass = full marks', () => assert.strictEqual(scoreCoding({ marks: 10, scoringMode: 'all_or_nothing' }, cases([1, 1, 1])).marks, 10));
t('marks never exceed the maximum', () => assert(scoreCoding({ marks: 10, scoringMode: 'proportional' }, cases([1, 1], [0.1, 100])).marks <= 10));
t('no test cases = 0 marks, no crash', () => assert.strictEqual(scoreCoding({ marks: 10, scoringMode: 'proportional' }, []).marks, 0));

// ---------- Piston response parsing (fields as documented by Piston) ----------
const ok = { run: { stdout: '5\n', stderr: '', output: '5\n', code: 0, signal: null, message: null, status: null, cpu_time: 8, wall_time: 154, memory: 1160000 } };
t('parse: successful run', () => { const r = parseExecution(ok); assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.stdout, '5\n'); assert.strictEqual(r.timeMs, 154); });
t('parse: compile error', () => assert.strictEqual(parseExecution({ compile: { stderr: 'boom', code: 1, signal: null }, run: ok.run }).status, 'compile_error'));
t('parse: successful compile stage then run', () => assert.strictEqual(parseExecution({ compile: { stdout: '', stderr: '', code: 0, signal: null, status: null }, run: ok.run }).status, 'ok'));
t('parse: status TO = timeout', () => assert.strictEqual(parseExecution({ run: { ...ok.run, code: null, signal: 'SIGKILL', status: 'TO' } }).status, 'timeout'));
t('parse: old Piston without status, SIGKILL at the limit = timeout', () => assert.strictEqual(parseExecution({ run: { ...ok.run, code: null, signal: 'SIGKILL', status: null, wall_time: 2990 } }, 3000).status, 'timeout'));
t('parse: SIGKILL early = runtime error (e.g. memory)', () => assert.strictEqual(parseExecution({ run: { ...ok.run, code: null, signal: 'SIGKILL', status: 'SG', wall_time: 200 } }, 3000).status, 'runtime_error'));
t('parse: status OL / EL = output_limit', () => { assert.strictEqual(parseExecution({ run: { ...ok.run, status: 'OL', code: null, signal: 'SIGKILL' } }).status, 'output_limit'); assert.strictEqual(parseExecution({ run: { ...ok.run, status: 'EL', code: null, signal: 'SIGKILL' } }).status, 'output_limit'); });
t('parse: non-zero exit = runtime error', () => assert.strictEqual(parseExecution({ run: { ...ok.run, code: 1, status: 'RE' } }).status, 'runtime_error'));
t('parse: status XX = internal error', () => assert.strictEqual(parseExecution({ run: { ...ok.run, status: 'XX' } }).status, 'internal_error'));
t('parse: garbage does not crash', () => { assert.strictEqual(parseExecution({}).status, 'runtime_error'); assert.strictEqual(parseExecution(null).status, 'runtime_error'); });
t('parse: output is truncated to 10000 characters', () => assert.strictEqual(parseExecution({ run: { ...ok.run, stdout: 'x'.repeat(50000) } }).stdout.length, 10000));

// ---------- hashing and student-safe view ----------
t('code hash depends on language and code', () => { assert.notStrictEqual(codeHash('python', 'a'), codeHash('python', 'b')); assert.notStrictEqual(codeHash('python', 'a'), codeHash('java', 'a')); assert.strictEqual(codeHash('python', 'a'), codeHash('python', 'a')); });
t('student view of a result hides everything about hidden cases', () => {
  const view = studentCodeResult({
    language: 'python', status: 'evaluated', passed: 1, total: 2, marks: 5, passedWeight: 1, totalWeight: 3, codeHash: 'x',
    cases: [
      { index: 1, isHidden: false, passed: true, verdict: 'passed', input: 'VIS', expectedOutput: 'VISOUT', actualOutput: 'VISOUT' },
      { index: 2, isHidden: true, passed: false, verdict: 'wrong_answer', input: 'SECRETIN', expectedOutput: 'SECRETOUT', actualOutput: 'SECRETACT', stderr: 'SECRETERR' },
    ],
  });
  const json = JSON.stringify(view);
  assert(!/SECRET/.test(json) && /VISOUT/.test(json));
  assert(!('marks' in view) && !('passedWeight' in view) && !('codeHash' in view));
});

// ---------- grading with coding results ----------
const q = (id) => ({ _id: id, correctAnswer: 1 });
const byId = new Map([['m1', q('m1')]]);
const codeAnswer = (extra = {}) => ({ question: 'c1', type: 'coding', maxMarks: 10, language: 'python', code: 'print(1)', ...extra });
t('grading: coding with a matching result is graded using its marks', () => {
  const r = gradeAnswers([codeAnswer({ codeResult: { codeHash: codeHash('python', 'print(1)'), marks: 7.5, status: 'evaluated', passed: 3, total: 4 } })], byId);
  assert.strictEqual(r.autoMarks, 7.5); assert.strictEqual(r.pendingMarks, 0); assert.strictEqual(r.answers[0].status, 'graded'); assert.strictEqual(r.answers[0].feedback, '3 of 4 test cases passed');
});
t('grading: a result for DIFFERENT code is ignored (pending)', () => {
  const r = gradeAnswers([codeAnswer({ codeResult: { codeHash: codeHash('python', 'other'), marks: 10, status: 'evaluated', passed: 4, total: 4 } })], byId);
  assert.strictEqual(r.autoMarks, 0); assert.strictEqual(r.pendingMarks, 10); assert.strictEqual(r.answers[0].status, 'pending');
});
t('grading: compile error result = graded 0', () => {
  const r = gradeAnswers([codeAnswer({ codeResult: { codeHash: codeHash('python', 'print(1)'), marks: 0, status: 'compile_error', passed: 0, total: 4 } })], byId);
  assert.strictEqual(r.autoMarks, 0); assert.strictEqual(r.pendingMarks, 0); assert.strictEqual(r.answers[0].feedback, 'Compilation error');
});
t('grading: evaluation error keeps the answer pending with a reason', () => {
  const r = gradeAnswers([codeAnswer({ evalError: 'service down' })], byId);
  assert.strictEqual(r.answers[0].status, 'pending'); assert(/service down/.test(r.answers[0].feedback));
});
t('grading: blank code = graded 0 (nothing to evaluate)', () => assert.strictEqual(gradeAnswers([codeAnswer({ code: '  ' })], byId).pendingMarks, 0));
t('grading: marks sent by a client are never used (only the server result)', () => {
  const r = gradeAnswers([codeAnswer({ marksAwarded: 10 })], byId);
  assert.strictEqual(r.autoMarks, 0);
});

// ---------- totals (Phase 4): auto + manual + pending, released only when nothing is pending ----------
const ga = (status, marks, max, by) => ({ status, marksAwarded: marks, maxMarks: max, gradedBy: by });
t('totals: everything graded -> evaluated, final = auto + manual, percentage rounded to 2 decimals', () => {
  const r = computeTotals([ga('graded', 2, 2), ga('graded', 8, 10), ga('graded', 3.5, 5, 'admin'), ga('graded', 0, 2)], 29);
  assert.deepStrictEqual([r.autoMarks, r.manualMarks, r.pendingMarks, r.status, r.finalMarks, r.percentage], [10, 3.5, 0, 'evaluated', 13.5, 46.55]);
});
t('totals: something pending -> submitted, no final marks, no percentage', () => {
  const r = computeTotals([ga('graded', 2, 2), ga('pending', 0, 5)], 7);
  assert.deepStrictEqual([r.autoMarks, r.pendingMarks, r.status, r.finalMarks, r.percentage], [2, 5, 'submitted', null, null]);
});
t('totals: an old answer without gradedBy counts as automatic', () => assert.strictEqual(computeTotals([{ status: 'graded', marksAwarded: 4, maxMarks: 4 }], 4).autoMarks, 4));
t('totals: unanswered answers add nothing and block nothing', () => assert.strictEqual(computeTotals([ga('unanswered', 0, 3), ga('graded', 1, 1)], 4).status, 'evaluated'));
t('totals: marks of a pending answer are never counted', () => assert.strictEqual(computeTotals([ga('pending', 5, 5)], 5).autoMarks, 0));
t('totals: total marks 0 does not divide by zero', () => assert.strictEqual(computeTotals([ga('graded', 0, 0)], 0).percentage, null));
t('totals: floating point is tidy (0.1 + 0.2)', () => assert.strictEqual(computeTotals([ga('graded', 0.1, 1), ga('graded', 0.2, 1, 'admin')], 2).finalMarks, 0.3));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
