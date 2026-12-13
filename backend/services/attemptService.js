const Test = require('../models/Test');
const Question = require('../models/Question');
const TestAttempt = require('../models/TestAttempt');
const { gradeAnswers, computeTotals, round2 } = require('./grading');
const executor = require('./codeExecutor');
const judge = require('./codeJudge');

const GRADING_STALE_MS = 5 * 60 * 1000; // a background evaluation older than this is considered dead and may be retried
const maxSubmissions = () => (Number(process.env.EXEC_MAX_SUBMISSIONS) > 0 ? Number(process.env.EXEC_MAX_SUBMISSIONS) : 10);

// Answers are still accepted for a few seconds after the deadline to cover network delay.
const graceMs = () => {
  const s = process.env.ATTEMPT_GRACE_SECONDS;
  return (s !== undefined && s !== '' && Number.isFinite(Number(s)) ? Number(s) : 3) * 1000;
};

// Where "now" is inside the teacher's exam window: upcoming | open | closed. Old tests without a window are always open.
const windowPhase = (test, now = Date.now()) => {
  if (!test.startsAt || !test.endsAt) return 'open';
  if (now < new Date(test.startsAt).getTime()) return 'upcoming';
  if (now > new Date(test.endsAt).getTime()) return 'closed';
  return 'open';
};

// True when no more answers may be saved
const isPastDeadline = (attempt, now = Date.now()) => now > new Date(attempt.expiresAt).getTime() + graceMs();

// The exam rules that were copied into the attempt when it started.
// Attempts from before this feature have none, so nothing is enforced for them.
const attemptRules = (attempt) => {
  const p = attempt.proctoring || {};
  return {
    requireFullscreen: p.requireFullscreen === true,
    maxTabSwitches: Number.isInteger(p.maxTabSwitches) ? p.maxTabSwitches : 0,
    maxFullscreenExits: Number.isInteger(p.maxFullscreenExits) ? p.maxFullscreenExits : 0,
  };
};
const violationCounts = (attempt) => ({ tabSwitches: attempt.tabSwitches || 0, fullscreenExits: attempt.fullscreenExits || 0 });

const needsCodeEvaluation = (a) =>
  executor.isEnabled() &&
  a.type === 'coding' &&
  (a.code || '').trim().length > 0 &&
  !(a.codeResult && a.codeResult.codeHash === judge.codeHash(a.language, a.code));

const friendlyError = (err) => (err && err.name === 'ExecutorError' ? err.message : 'unexpected error while evaluating the code');

// Writes the grading of an attempt in ONE atomic update that only matches while graded = false.
// evalMap: { questionId: { result } | { error } } = what the code judge produced for this attempt.
async function writeGrade(attempt, evalMap = {}) {
  const answers = attempt.answers.map((a) => {
    const e = evalMap[a.question.toString()];
    if (!e) return a;
    return e.result
      ? { ...a, codeResult: e.result, codeHistory: [...(a.codeHistory || []), judge.historyEntry(e.result, a.code, 'final_submit')] }
      : { ...a, evalError: e.error };
  });
  const questions = await Question.find({ _id: { $in: answers.map((a) => a.question) } });
  const byId = new Map(questions.map((q) => [q._id.toString(), q]));
  const { answers: graded } = gradeAnswers(answers, byId);
  const t = computeTotals(graded, attempt.totalMarks);

  await TestAttempt.updateOne(
    { _id: attempt._id, status: 'submitted', graded: false },
    {
      $set: {
        answers: graded, autoMarks: t.autoMarks, manualMarks: 0, pendingMarks: t.pendingMarks, graded: true, gradedAt: new Date(),
        status: t.status, finalMarks: t.finalMarks, percentage: t.percentage,
      },
    }
  );
}

/*
 * Changes the answers of a FINISHED attempt safely when several things can write at the same time
 * (two admins grading, or a code re-evaluation finishing while an admin grades).
 * mutate(doc) returns { answers } (the new answers array) or { error, status }.
 * Totals are recalculated from the answers. The write only succeeds if nobody else wrote in between
 * (the "revision" number is checked); otherwise it re-reads and tries again.
 */
async function saveWithRevision(attemptId, mutate) {
  for (let i = 0; i < 8; i++) {
    const doc = await TestAttempt.findById(attemptId).lean();
    if (!doc) return { error: 'Attempt not found', status: 404 };
    if (!['submitted', 'evaluated'].includes(doc.status) || !doc.graded) {
      return { error: 'This attempt is not ready for marking yet', status: 409 };
    }
    const out = mutate(doc);
    if (out.error) return out;
    const t = computeTotals(out.answers, doc.totalMarks);
    const rev = doc.revision || 0;
    const res = await TestAttempt.updateOne(
      { _id: attemptId, $expr: { $eq: [{ $ifNull: ['$revision', 0] }, rev] } },
      {
        $set: {
          answers: out.answers, autoMarks: t.autoMarks, manualMarks: t.manualMarks, pendingMarks: t.pendingMarks,
          status: t.status, finalMarks: t.finalMarks, percentage: t.percentage,
        },
        $inc: { revision: 1 },
      }
    );
    if (res.modifiedCount === 1) return { attempt: await TestAttempt.findById(attemptId) };
  }
  return { error: 'The attempt is being changed by someone else. Please try again.', status: 409 };
}

/*
 * Evaluates the student's final code in the BACKGROUND (it can take a while, so the submit request does not wait).
 * Only one process can win the claim below, so the code is never evaluated twice for one attempt.
 * If the execution service is down, the coding answers stay "pending" (never graded as 0 by mistake)
 * and an admin can retry later.
 */
async function runBackgroundGrading(attemptId) {
  const cutoff = new Date(Date.now() - GRADING_STALE_MS);
  const claim = await TestAttempt.updateOne(
    { _id: attemptId, status: 'submitted', graded: false, $or: [{ gradingStartedAt: null }, { gradingStartedAt: { $lt: cutoff } }] },
    { $set: { gradingStartedAt: new Date() } }
  );
  if (claim.modifiedCount === 0) return; // someone else is already evaluating it

  try {
    const attempt = await TestAttempt.findById(attemptId).lean();
    const evalMap = {};
    let down = '';
    for (const a of attempt.answers) {
      if (!needsCodeEvaluation(a)) continue;
      if (down) { evalMap[a.question.toString()] = { error: down }; continue; }
      try {
        const question = await Question.findById(a.question);
        evalMap[a.question.toString()] = { result: await judge.evaluateCode({ question, language: a.language, code: a.code, source: 'final_submit' }) };
      } catch (err) {
        evalMap[a.question.toString()] = { error: friendlyError(err) };
        if (err.kind === 'unavailable' || err.kind === 'disabled') down = friendlyError(err);
      }
    }
    await writeGrade(attempt, evalMap);
  } finally {
    await TestAttempt.updateOne({ _id: attemptId }, { $set: { gradingStartedAt: null } });
  }
}

/*
 * Finalizes an attempt: locks it, then grades it. Safe to call many times and from many
 * requests at once (double click, refresh, timeout + manual submit):
 *   1) the lock is ONE atomic update that only matches while status = in_progress
 *   2) grading is ONE atomic update that only matches while graded = false
 * so exactly one submission and one set of marks can ever be written.
 * Attempts with code that still needs evaluating are graded in the background (see above).
 */
async function finalizeAttempt(attemptId, reason) {
  const doc = await TestAttempt.findById(attemptId).select('status expiresAt').lean();
  if (!doc) return null;

  if (doc.status === 'in_progress') {
    const now = Date.now();
    const expires = new Date(doc.expiresAt).getTime();
    // reason = 'tab_switches' | 'fullscreen_exits' when the exam rules ended the attempt; otherwise it is the student's own
    // submit, or the deadline (then it is an automatic submit because of time)
    const timeUp = now >= expires;
    const set = { status: 'submitted', submittedAt: new Date(Math.min(now, expires)), autoSubmitted: Boolean(reason) || timeUp };
    if (reason) set.autoSubmitReason = reason;
    else if (timeUp) set.autoSubmitReason = 'time';
    await TestAttempt.updateOne({ _id: attemptId, status: 'in_progress' }, { $set: set });
  }

  const attempt = await TestAttempt.findById(attemptId).lean();
  if (attempt.status === 'submitted' && !attempt.graded) {
    if (attempt.answers.some(needsCodeEvaluation)) {
      runBackgroundGrading(attemptId).catch((e) => console.error('Background grading failed:', e.message));
    } else {
      await writeGrade(attempt);
    }
  }
  return TestAttempt.findById(attemptId);
}

const codeFeedback = (cr) => (cr.status === 'compile_error' ? 'Compilation error' : `${cr.passed} of ${cr.total} test cases passed`);

/*
 * Admin retry: evaluates coding answers that are still "pending" because the execution service was
 * unavailable. Touches ONLY those answers (marks given to other answers are kept).
 * Returns { started: true } or { started: false, reason }.
 */
async function reevaluatePendingCode(attemptId) {
  if (!executor.isEnabled()) return { started: false, reason: 'Code execution is not enabled on this server' };
  const cutoff = new Date(Date.now() - GRADING_STALE_MS);
  const claim = await TestAttempt.updateOne(
    { _id: attemptId, status: 'submitted', graded: true, $or: [{ gradingStartedAt: null }, { gradingStartedAt: { $lt: cutoff } }] },
    { $set: { gradingStartedAt: new Date() } }
  );
  if (claim.modifiedCount === 0) return { started: false, reason: 'The attempt is not waiting for code evaluation, or an evaluation is already running' };

  (async () => {
    try {
      const attempt = await TestAttempt.findById(attemptId).lean();
      const results = {};
      for (const a of attempt.answers) {
        if (!(a.type === 'coding' && a.status === 'pending' && (a.code || '').trim())) continue;
        try {
          const question = await Question.findById(a.question);
          results[a.question.toString()] = { result: await judge.evaluateCode({ question, language: a.language, code: a.code, source: 'admin_retry' }) };
        } catch (err) {
          results[a.question.toString()] = { error: friendlyError(err) };
          if (err.kind === 'unavailable' || err.kind === 'disabled') break;
        }
      }
      // Apply only to answers that are STILL pending (an admin may have marked one by hand meanwhile)
      await saveWithRevision(attemptId, (doc) => ({
        answers: doc.answers.map((a) => {
          const r = results[a.question.toString()];
          if (!r || a.status !== 'pending') return a;
          if (!r.result) return { ...a, feedback: `Could not be evaluated automatically: ${r.error}` };
          return {
            ...a, codeResult: r.result, status: 'graded', marksAwarded: r.result.marks, gradedBy: 'auto', gradedAt: new Date(),
            feedback: codeFeedback(r.result), codeHistory: [...(a.codeHistory || []), judge.historyEntry(r.result, a.code, 'admin_retry')],
          };
        }),
      }));
    } finally {
      await TestAttempt.updateOne({ _id: attemptId }, { $set: { gradingStartedAt: null } });
    }
  })().catch((e) => console.error('Re-evaluation failed:', e.message));
  return { started: true };
}

// If the deadline has passed, finalize the attempt on the server. Returns the (possibly updated) attempt.
async function finalizeIfExpired(attempt) {
  if (attempt.status === 'in_progress' && isPastDeadline(attempt)) return finalizeAttempt(attempt._id);
  return attempt;
}

// Finalizes every expired, still-running attempt of one student
async function finalizeExpiredForStudent(studentId) {
  const cutoff = new Date(Date.now() - graceMs());
  const stale = await TestAttempt.find({ student: studentId, status: 'in_progress', expiresAt: { $lt: cutoff } }).select('_id');
  for (const s of stale) await finalizeAttempt(s._id);
}

// ---------- what a student is allowed to see ----------
// Built with explicit field lists (never by copying a whole document), so secrets cannot leak by accident:
// no correctAnswer, no hidden test cases, no test case weights, no evaluation guidelines.
function studentQuestion(q) {
  const base = { _id: q._id, type: q.type, marks: q.marks };
  if (q.type === 'mcq') return { ...base, questionText: q.questionText, options: q.options };
  if (q.type === 'theory') return { ...base, title: q.title, questionText: q.questionText };
  const c = q.coding || {};
  return {
    ...base,
    title: q.title,
    questionText: q.questionText,
    coding: {
      inputFormat: c.inputFormat, outputFormat: c.outputFormat, constraints: c.constraints,
      sampleInput: c.sampleInput, sampleOutput: c.sampleOutput,
      languages: c.languages, timeLimitSeconds: c.timeLimitSeconds, scoringMode: c.scoringMode,
      memoryLimitMb: c.memoryLimitMb || executor.defaultMemoryMb(),
      examples: (c.testCases || []).filter((t) => !t.isHidden).map((t) => ({ input: t.input, expectedOutput: t.expectedOutput })),
    },
  };
}

const testSummary = (test) => ({
  _id: test._id, title: test.title, description: test.description,
  category: test.category && test.category.name ? { _id: test.category._id, name: test.category.name } : test.category,
  durationMinutes: test.durationMinutes, totalMarks: test.totalMarks,
});

// View of a RUNNING attempt: questions in order, saved answers, and the server clock
async function buildRunningView(attempt) {
  const test = await Test.findById(attempt.test).populate('category', 'name');
  const questions = await Question.find({ _id: { $in: attempt.answers.map((a) => a.question) } });
  const byId = new Map(questions.map((q) => [q._id.toString(), q]));
  const now = Date.now();
  return {
    _id: attempt._id,
    status: 'in_progress',
    test: testSummary(test),
    startedAt: attempt.startedAt,
    expiresAt: attempt.expiresAt,
    serverNow: new Date(now),
    remainingSeconds: Math.max(0, Math.ceil((new Date(attempt.expiresAt).getTime() - now) / 1000)),
    questions: attempt.answers.map((a) => {
      const q = byId.get(a.question.toString());
      return q ? { ...studentQuestion(q), section: a.sectionName || null, choice: a.choiceKey ? { key: a.choiceKey, limit: a.choiceLimit } : null } : null; // section name of the student's own paper
    }).filter(Boolean),
    capabilities: { codeExecution: executor.isEnabled(), maxCodeSubmissions: maxSubmissions() },
    proctoring: attemptRules(attempt),       // the rules of THIS attempt
    violations: violationCounts(attempt),    // so a refresh shows the same counters
    saved: attempt.answers.map((a) => ({
      questionId: a.question, type: a.type, status: a.status, visited: a.visited === true, markedForReview: a.markedForReview === true,
      selectedOption: a.selectedOption, theoryText: a.theoryText || '', language: a.language || '', code: a.code || '',
      submissionsUsed: a.codeSubmissions || 0, codeResult: judge.studentCodeResult(a.codeResult),
      history: (a.codeHistory || []).map((h, n) => ({ n: n + 1, at: h.at, passed: h.passed, total: h.total, status: h.status })), // no code, no marks
    })),
  };
}

// View of a FINISHED attempt (submitted / evaluated). Never contains correct answers.
async function buildResultView(attempt) {
  const test = await Test.findById(attempt.test).populate('category', 'name');
  const questions = await Question.find({ _id: { $in: attempt.answers.map((a) => a.question) } }).select('title questionText type');
  const byId = new Map(questions.map((q) => [q._id.toString(), q]));
  const released = attempt.status === 'evaluated';
  const evaluating = attempt.status === 'submitted' && !attempt.graded; // code is still being evaluated

  // The teacher decides when students may see marks. Until then the student only learns that the exam was submitted.
  if (test.resultsPublished !== true) {
    return {
      _id: attempt._id,
      status: attempt.status,
      test: testSummary(test),
      startedAt: attempt.startedAt,
      submittedAt: attempt.submittedAt,
      autoSubmitted: attempt.autoSubmitted,
      autoSubmitReason: attempt.autoSubmitted ? attempt.autoSubmitReason || 'time' : null,
      violations: violationCounts(attempt),
      totalMarks: attempt.totalMarks,
      resultsPublished: false,
      answeredCount: attempt.answers.filter((a) => (a.type === 'mcq' ? a.selectedOption !== null && a.selectedOption !== undefined : a.type === 'theory' ? (a.theoryText || '').trim() : (a.code || '').trim())).length,
      questionCount: attempt.answers.length,
    };
  }

  return {
    resultsPublished: true,
    _id: attempt._id,
    status: attempt.status,
    test: testSummary(test),
    startedAt: attempt.startedAt,
    submittedAt: attempt.submittedAt,
    autoSubmitted: attempt.autoSubmitted,
    autoSubmitReason: attempt.autoSubmitted ? attempt.autoSubmitReason || 'time' : null, // old records: time
    violations: violationCounts(attempt),
    totalMarks: attempt.totalMarks,
    autoMarks: attempt.autoMarks,            // marks given by the server (MCQ, evaluated code, blank answers)
    manualMarks: attempt.manualMarks || 0,   // marks given by the teacher so far
    scoreSoFar: round2((attempt.autoMarks || 0) + (attempt.manualMarks || 0)),
    pendingMarks: attempt.pendingMarks,      // marks waiting for evaluation (not part of autoMarks)
    resultReleased: released,                // true only when nothing is pending
    evaluating,                              // true while the server is still evaluating submitted code
    codeExecution: executor.isEnabled(),
    finalMarks: released ? attempt.finalMarks : null,
    percentage: released ? attempt.percentage : null,
    answers: attempt.answers.map((a) => {
      const q = byId.get(a.question.toString());
      const graded = a.status === 'graded' && !evaluating;
      return {
        questionId: a.question, type: a.type, maxMarks: a.maxMarks, section: a.sectionName || null,
        title: q ? q.title || q.questionText.slice(0, 120) : '',
        status: evaluating ? 'evaluating' : a.status,      // graded | pending | evaluating
        marksAwarded: graded ? a.marksAwarded : null,      // hidden while pending
        isCorrect: a.type === 'mcq' ? a.isCorrect : null,
        selectedOption: a.selectedOption,
        theoryText: a.theoryText || '', language: a.language || '', code: a.code || '',
        feedback: graded ? a.feedback : '',
        // coding answer waiting for the runner: tell the student why instead of leaving it silently pending
        pendingReason: !evaluating && a.type === 'coding' && a.status === 'pending' ? (a.feedback || 'The code runner was not available. Your code is saved and will be evaluated automatically when it is back, or your teacher will mark it.') : '',
        markedBy: graded ? (a.gradedBy === 'admin' ? 'teacher' : 'auto') : null,
        codeResult: a.type === 'coding' ? judge.studentCodeResult(a.codeResult) : null,
      };
    }),
  };
}

module.exports = {
  windowPhase, graceMs, isPastDeadline, attemptRules, violationCounts, finalizeAttempt, finalizeIfExpired, finalizeExpiredForStudent, reevaluatePendingCode, maxSubmissions,
  studentQuestion, testSummary, buildRunningView, buildResultView, saveWithRevision, codeFeedback,
};
