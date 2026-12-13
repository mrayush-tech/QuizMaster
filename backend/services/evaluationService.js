/*
 * Admin side of evaluation: list the attempts of a test, show one attempt in full, and mark answers by hand.
 * Marks are validated here on the server; totals are recalculated from the answers (attemptService.saveWithRevision).
 */
const Test = require('../models/Test');
const Question = require('../models/Question');
const TestAttempt = require('../models/TestAttempt');
const svc = require('./attemptService');
const { round2 } = require('./grading');

// Expired running attempts are finalized and half-finished gradings completed, like on the student side
async function bringUpToDate(attempt) {
  if (attempt.status === 'in_progress') return svc.finalizeIfExpired(attempt);
  if (attempt.status === 'submitted' && !attempt.graded) return svc.finalizeAttempt(attempt._id);
  return attempt;
}

// Summary rows for the admin "attempts" table
async function listAttempts(testId, statusFilter) {
  const running = await TestAttempt.find({ test: testId, status: 'in_progress' }).select('status expiresAt');
  for (const a of running) await svc.finalizeIfExpired(a);

  const rows = await TestAttempt.find({ test: testId })
    .select('student status graded submittedAt autoSubmitted autoSubmitReason tabSwitches fullscreenExits startedAt totalMarks autoMarks manualMarks pendingMarks finalMarks percentage answers.status answers.type')
    .populate('student', 'name email')
    .sort({ submittedAt: -1, startedAt: -1 })
    .lean();

  const list = rows.map((a) => {
    const pendingCount = a.answers.filter((x) => x.status === 'pending').length;
    const evaluating = a.status === 'submitted' && !a.graded;
    return {
      _id: a._id, student: a.student, status: a.status,
      state: a.status === 'in_progress' ? 'in_progress' : evaluating ? 'evaluating' : a.status === 'evaluated' ? 'evaluated' : 'needs_marking',
      startedAt: a.startedAt, submittedAt: a.submittedAt, autoSubmitted: a.autoSubmitted,
      autoSubmitReason: a.autoSubmitted ? a.autoSubmitReason || 'time' : null, tabSwitches: a.tabSwitches || 0, fullscreenExits: a.fullscreenExits || 0,
      totalMarks: a.totalMarks, autoMarks: a.autoMarks, manualMarks: a.manualMarks || 0, pendingMarks: a.pendingMarks,
      finalMarks: a.finalMarks, percentage: a.percentage, pendingCount,
    };
  });
  return statusFilter ? list.filter((r) => r.state === statusFilter) : list;
}

// Everything the admin needs to mark one attempt (admin only: includes correct answers and guidelines)
async function adminAttemptView(attemptId) {
  let attempt = await TestAttempt.findById(attemptId);
  if (!attempt) return null;
  attempt = await bringUpToDate(attempt);

  const [test, student, questions] = await Promise.all([
    Test.findById(attempt.test).populate('category', 'name').lean(),
    require('../models/User').findById(attempt.student).select('name email').lean(),
    Question.find({ _id: { $in: attempt.answers.map((a) => a.question) } }).lean(),
  ]);
  const byId = new Map(questions.map((q) => [q._id.toString(), q]));

  const evaluating = attempt.status === 'submitted' && !attempt.graded;
  return {
    _id: attempt._id,
    status: attempt.status,
    evaluating,
    test: { _id: test._id, title: test.title, category: test.category },
    student,
    startedAt: attempt.startedAt, submittedAt: attempt.submittedAt, autoSubmitted: attempt.autoSubmitted,
    autoSubmitReason: attempt.autoSubmitted ? attempt.autoSubmitReason || 'time' : null,
    termsAcceptedAt: attempt.termsAcceptedAt || null,
    proctoring: svc.attemptRules(attempt),
    violations: { ...svc.violationCounts(attempt), log: (attempt.violationLog || []).map((v) => ({ at: v.at, type: v.type })) },
    totalMarks: attempt.totalMarks, autoMarks: attempt.autoMarks, manualMarks: attempt.manualMarks || 0,
    pendingMarks: attempt.pendingMarks, finalMarks: attempt.finalMarks, percentage: attempt.percentage,
    resultReleased: attempt.status === 'evaluated',
    answers: attempt.answers.map((a, i) => {
      const q = byId.get(a.question.toString()) || {};
      const out = {
        questionId: a.question, number: i + 1, type: a.type, maxMarks: a.maxMarks, section: a.sectionName || null,
        status: a.status, marksAwarded: a.status === 'graded' ? a.marksAwarded : null,
        gradedBy: a.status === 'graded' ? a.gradedBy || 'auto' : null, gradedAt: a.gradedAt, feedback: a.feedback || '',
        question: { title: q.title || '', questionText: q.questionText || '' },
      };
      if (a.type === 'mcq') {
        out.question.options = q.options; out.question.correctAnswer = q.correctAnswer;
        out.selectedOption = a.selectedOption; out.isCorrect = a.isCorrect;
      } else if (a.type === 'theory') {
        out.question.guidelines = q.theory ? q.theory.guidelines : '';
        out.theoryText = a.theoryText || '';
      } else {
        const c = q.coding || {};
        out.question.coding = {
          languages: c.languages, scoringMode: c.scoringMode, timeLimitSeconds: c.timeLimitSeconds,
          memoryLimitMb: c.memoryLimitMb || null, testCaseCount: (c.testCases || []).length,
          hiddenCount: (c.testCases || []).filter((t) => t.isHidden).length,
        };
        out.language = a.language; out.code = a.code || '';
        out.submissionsUsed = a.codeSubmissions || 0;
        out.codeResult = a.codeResult || null; // verdicts per test case (hidden cases only have verdicts)
        out.codeHistory = a.codeHistory || [];
      }
      return out;
    }),
  };
}

/*
 * Mark one answer by hand.
 *   theory : any written answer
 *   coding : only an answer that is still pending (the runner could not mark it), or one already marked by hand
 * Returns { attempt } or { error, status }.
 */
async function gradeAnswer(attemptId, questionId, { marks, feedback }, adminId) {
  const out = await svc.saveWithRevision(attemptId, (doc) => {
    const idx = doc.answers.findIndex((a) => a.question.toString() === questionId);
    if (idx === -1) return { error: 'That question is not part of this attempt', status: 404 };
    const a = doc.answers[idx];

    if (a.type === 'mcq') return { error: 'Multiple-choice answers are marked automatically', status: 400 };
    if (a.notCounted) return { error: 'This answer is beyond the number of questions the student was allowed to attempt, so it is not marked', status: 409 };
    if (a.type === 'theory' && !(a.theoryText || '').trim()) return { error: 'The student did not write an answer, so there is nothing to mark', status: 409 };
    if (a.type === 'coding') {
      if (!(a.status === 'pending' || a.gradedBy === 'admin')) return { error: 'This code was already marked automatically. Use "Re-evaluate code" if the runner failed.', status: 409 };
      if (!(a.code || '').trim()) return { error: 'The student wrote no code, so there is nothing to mark', status: 409 };
    }
    if (marks > a.maxMarks) return { error: `Marks cannot be more than the maximum (${a.maxMarks})`, status: 400 };

    const answers = doc.answers.map((x, i) =>
      i === idx
        ? { ...x, status: 'graded', marksAwarded: round2(marks), feedback: feedback || '', gradedBy: 'admin', gradedAt: new Date(), gradedById: adminId }
        : x
    );
    return { answers };
  });
  return out;
}

/*
 * Live monitor of one test: one row per student who has started, with progress and rule-violation counters.
 * Counting is done inside MongoDB so that polling every few seconds does not drag all answers (code, essays) to Node.
 */
async function liveMonitor(test) {
  const running = await TestAttempt.find({ test: test._id, status: 'in_progress' }).select('status expiresAt');
  for (const a of running) await svc.finalizeIfExpired(a);

  const User = require('../models/User');
  const text = (path) => ({ $strLenCP: { $trim: { input: { $ifNull: [path, ''] } } } });
  const answeredCond = {
    $or: [
      { $and: [{ $eq: ['$$a.type', 'mcq'] }, { $ne: [{ $ifNull: ['$$a.selectedOption', null] }, null] }] },
      { $and: [{ $eq: ['$$a.type', 'theory'] }, { $gt: [text('$$a.theoryText'), 0] }] },
      { $and: [{ $eq: ['$$a.type', 'coding'] }, { $gt: [text('$$a.code'), 0] }] },
    ],
  };
  // [1, 4, 5] = numbers of the questions whose answer slot matches cond (cond may use $$a)
  const numbersWhere = (cond) => ({
    $filter: {
      input: {
        $map: {
          input: { $range: [0, { $size: '$answers' }] }, as: 'i',
          in: { $let: { vars: { a: { $arrayElemAt: ['$answers', '$$i'] } }, in: { $cond: [cond, { $add: ['$$i', 1] }, null] } } },
        },
      },
      as: 'n', cond: { $ne: ['$$n', null] },
    },
  });
  const rows = await TestAttempt.aggregate([
    { $match: { test: test._id } },
    {
      $project: {
        student: 1, status: 1, graded: 1, startedAt: 1, expiresAt: 1, submittedAt: 1, autoSubmitted: 1, autoSubmitReason: 1,
        tabSwitches: { $ifNull: ['$tabSwitches', 0] }, fullscreenExits: { $ifNull: ['$fullscreenExits', 0] },
        answerSaves: { $ifNull: ['$answerSaves', 0] }, lastActivityAt: { $ifNull: ['$lastActivityAt', '$startedAt'] },
        proctoring: 1, totalMarks: 1, finalMarks: 1,
        totalQuestions: { $size: '$answers' },
        codeSubmissions: { $sum: '$answers.codeSubmissions' },
        // question NUMBERS (1-based): marked for review / opened but left unanswered
        reviewNumbers: numbersWhere({ $eq: ['$$a.markedForReview', true] }),
        skippedNumbers: numbersWhere({ $and: [{ $eq: ['$$a.visited', true] }, { $not: [answeredCond] }] }),
        answered: {
          $size: {
            $filter: {
              input: '$answers', as: 'a',
              cond: {
                $or: [
                  { $and: [{ $eq: ['$$a.type', 'mcq'] }, { $ne: [{ $ifNull: ['$$a.selectedOption', null] }, null] }] },
                  { $and: [{ $eq: ['$$a.type', 'theory'] }, { $gt: [text('$$a.theoryText'), 0] }] },
                  { $and: [{ $eq: ['$$a.type', 'coding'] }, { $gt: [text('$$a.code'), 0] }] },
                ],
              },
            },
          },
        },
      },
    },
    { $lookup: { from: User.collection.name, localField: 'student', foreignField: '_id', as: 'studentDoc' } },
    { $sort: { startedAt: -1 } },
  ]);

  const now = Date.now();
  const students = rows.map((r) => {
    const u = (r.studentDoc && r.studentDoc[0]) || {};
    const p = r.proctoring || {};
    return {
      attemptId: r._id,
      student: { _id: r.student, name: u.name || 'Deleted user', email: u.email || '' },
      state: r.status === 'in_progress' ? 'writing' : 'submitted',
      startedAt: r.startedAt, expiresAt: r.expiresAt, submittedAt: r.submittedAt || null,
      remainingSeconds: r.status === 'in_progress' ? Math.max(0, Math.ceil((new Date(r.expiresAt).getTime() - now) / 1000)) : 0,
      autoSubmitted: Boolean(r.autoSubmitted), autoSubmitReason: r.autoSubmitted ? r.autoSubmitReason || 'time' : null,
      totalQuestions: r.totalQuestions, answered: r.answered, notAnswered: r.totalQuestions - r.answered,
      answerSaves: r.answerSaves, codeSubmissions: r.codeSubmissions,
      reviewNumbers: r.reviewNumbers || [], skippedNumbers: r.skippedNumbers || [],
      tabSwitches: r.tabSwitches, fullscreenExits: r.fullscreenExits,
      maxTabSwitches: Number.isInteger(p.maxTabSwitches) ? p.maxTabSwitches : 0,
      lastActivityAt: r.lastActivityAt,
    };
  });

  const studentsTotal = await User.countDocuments({ role: 'student', archived: { $ne: true } });
  const writing = students.filter((s) => s.state === 'writing').length;
  const phase = test.startsAt && test.endsAt
    ? (now < new Date(test.startsAt).getTime() ? 'upcoming' : now > new Date(test.endsAt).getTime() ? 'closed' : 'open')
    : 'unscheduled';
  return {
    test: {
      _id: test._id, title: test.title, status: test.status, durationMinutes: test.durationMinutes,
      startsAt: test.startsAt || null, endsAt: test.endsAt || null, resultsPublished: test.resultsPublished === true, phase,
    },
    serverNow: new Date(now),
    summary: { studentsTotal, started: students.length, writing, submitted: students.length - writing, notStarted: Math.max(0, studentsTotal - students.length) },
    students,
  };
}

module.exports = { listAttempts, adminAttemptView, gradeAnswer, bringUpToDate, liveMonitor };
