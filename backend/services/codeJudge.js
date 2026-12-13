/*
 * The judge: runs a student's code against ALL test cases of a coding question (hidden ones too),
 * compares outputs, and calculates marks. Everything here runs on the SERVER.
 * Only verdicts are stored/returned for hidden test cases, never their input or expected output.
 */
const crypto = require('crypto');
const executor = require('./codeExecutor');

const round2 = (n) => Math.round(n * 100) / 100;
const cut = (s, n) => String(s ?? '').slice(0, n);

// Which exact code a result belongs to
const codeHash = (language, code) => crypto.createHash('sha256').update(`${language}\n${code}`).digest('hex');

/*
 * Output comparison rule (documented in the README):
 *   - Windows line endings (\r\n) are treated like \n
 *   - spaces/tabs at the END of each line are ignored
 *   - blank lines at the END of the output are ignored
 *   - everything else must match exactly (case-sensitive, inner spaces matter)
 */
const normalizeOutput = (s) =>
  String(s ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');

const outputsMatch = (actual, expected) => normalizeOutput(actual) === normalizeOutput(expected);

/*
 * Marks for a coding question, using the admin's scoring rule.
 *   proportional   : marks x (weight of passed cases / total weight)
 *   all_or_nothing : full marks only if every case passed
 */
function scoreCoding({ marks, scoringMode }, cases) {
  const total = cases.length;
  const passed = cases.filter((c) => c.passed).length;
  const totalWeight = cases.reduce((s, c) => s + (c.weight || 1), 0);
  const passedWeight = cases.filter((c) => c.passed).reduce((s, c) => s + (c.weight || 1), 0);
  let earned = 0;
  if (total > 0) {
    if (scoringMode === 'all_or_nothing') earned = passed === total ? marks : 0;
    else earned = totalWeight > 0 ? (marks * passedWeight) / totalWeight : 0;
  }
  return { marks: round2(earned), passed, total, passedWeight: round2(passedWeight), totalWeight: round2(totalWeight) };
}

const verdictOf = (run, passed) => {
  if (run.status === 'ok') return passed ? 'passed' : 'wrong_answer';
  if (run.status === 'compile_error') return 'compile_error';
  if (run.status === 'internal_error') return 'error';
  return run.status; // timeout | output_limit | runtime_error
};

/*
 * Evaluates code. Throws ExecutorError if the service cannot be used (nothing is graded in that case).
 *   deadline: optional timestamp; if it passes, evaluation stops with a 'budget' error
 */
async function evaluateCode({ question, language, code, source, deadline }) {
  const c = question.coding;
  const testCases = c.testCases;
  const runCase = async (tc) => {
    if (deadline && Date.now() > deadline) throw new executor.ExecutorError('budget', 'The evaluation took too long. Please try again.');
    return executor.execute({ language, code, stdin: tc.input, timeLimitSeconds: c.timeLimitSeconds, memoryLimitMb: c.memoryLimitMb });
  };

  const runs = new Array(testCases.length);
  // 1) the first case alone: a compile error is the same for every case, so stop right away
  runs[0] = await runCase(testCases[0]);
  let compileError = '';
  if (runs[0].status === 'compile_error') {
    compileError = runs[0].compileOutput;
    for (let i = 1; i < testCases.length; i++) runs[i] = runs[0];
  } else {
    // 2) the remaining cases, a few at a time
    const parallel = Math.max(1, Number(process.env.EXEC_CASE_PARALLELISM) || 2);
    let next = 1;
    const worker = async () => {
      while (next < testCases.length) {
        const i = next++;
        runs[i] = await runCase(testCases[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, testCases.length - 1) }, worker));
  }

  const cases = testCases.map((tc, i) => {
    const run = runs[i];
    const passed = run.status === 'ok' && outputsMatch(run.stdout, tc.expectedOutput);
    const out = { index: i + 1, isHidden: tc.isHidden !== false, passed, verdict: verdictOf(run, passed), timeMs: run.timeMs, memoryKb: run.memoryKb };
    if (!out.isHidden) {
      // visible example: the student may see everything about it
      out.input = cut(tc.input, 2000);
      out.expectedOutput = cut(tc.expectedOutput, 2000);
      out.actualOutput = cut(run.stdout, 2000);
      out.stderr = cut(run.stderr, 2000);
    }
    return out;
  });

  const score = scoreCoding(
    { marks: question.marks, scoringMode: c.scoringMode },
    cases.map((cs, i) => ({ passed: cs.passed, weight: testCases[i].weight }))
  );

  return {
    language, codeHash: codeHash(language, code), evaluatedAt: new Date(), source,
    status: compileError ? 'compile_error' : 'evaluated',
    passed: score.passed, total: score.total, passedWeight: score.passedWeight, totalWeight: score.totalWeight, marks: score.marks,
    compileError: cut(compileError, 3000),
    cases,
  };
}

// One line of the submission history (kept for the admin; contains the submitted code)
const historyEntry = (result, code, source) => ({
  at: result.evaluatedAt, source, language: result.language, code,
  status: result.status, passed: result.passed, total: result.total, marks: result.marks,
});

// What a STUDENT may see of a stored result. Explicit whitelist: hidden cases only get a verdict.
function studentCodeResult(cr) {
  if (!cr) return null;
  return {
    language: cr.language,
    evaluatedAt: cr.evaluatedAt,
    status: cr.status,
    passed: cr.passed,
    total: cr.total,
    compileError: cr.compileError || '',
    cases: (cr.cases || []).map((cs) => {
      const base = { index: cs.index, hidden: cs.isHidden, passed: cs.passed, verdict: cs.verdict, timeMs: cs.timeMs, memoryKb: cs.memoryKb };
      if (cs.isHidden) return base;
      return { ...base, input: cs.input, expectedOutput: cs.expectedOutput, actualOutput: cs.actualOutput, stderr: cs.stderr };
    }),
  };
}

module.exports = { historyEntry, codeHash, normalizeOutput, outputsMatch, scoreCoding, evaluateCode, studentCodeResult };
