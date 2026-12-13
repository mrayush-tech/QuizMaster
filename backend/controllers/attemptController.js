const Test = require('../models/Test');
const Question = require('../models/Question');
const TestAttempt = require('../models/TestAttempt');
const TestJoin = require('../models/TestJoin');
const { normalizeTestCode } = require('../utils/testCode');
const asyncHandler = require('../utils/asyncHandler');
const svc = require('../services/attemptService');
const executor = require('../services/codeExecutor');
const judge = require('../services/codeJudge');
const proctoringRules = require('../utils/proctoring');
const { buildPaper } = require('../utils/randomizer');
const sectionRules = require('../utils/sections');
const { ACTIVE } = require('../utils/archive');

// How many questions one student gets
const paperSize = (test, questions) => {
  if (sectionRules.hasSections(test)) return sectionRules.buildPlan(test.sections, questions || []).totalCount;
  const sel = test.randomSelection || {};
  return sel.enabled === true && sel.count > 0 ? Math.min(sel.count, test.questions.length) : test.questions.length;
};

// ALL routes here are STUDENT only and every attempt lookup includes { student: req.user._id },
// so a student can never read or change another student's attempt.

const NOT_AVAILABLE = 'This test is not available';
const NOT_JOINED = 'Enter the test code on your dashboard to join this test first';

// Has this student joined the test with its code (or already attempted it)?
const hasJoined = async (student, testId) =>
  Boolean(await TestJoin.exists({ student, test: testId })) || Boolean(await TestAttempt.exists({ student, test: testId }));

// @route POST /api/attempts/join   Body: { code }
// The student types the code the teacher shared. A right code adds the test to his list and returns its details.
// Wrong, unknown and not-yet-published codes all get the SAME answer, so codes cannot be probed.
const joinTest = asyncHandler(async (req, res) => {
  const code = normalizeTestCode(req.body.code);
  const test = code.length === 8
    ? await Test.findOne({ code, status: 'published', ...ACTIVE }).select('_id')
    : null;
  if (!test) {
    res.status(404);
    throw new Error('Invalid test code. Check the code your teacher gave you.');
  }
  await TestJoin.updateOne({ student: req.user._id, test: test._id }, { $setOnInsert: { student: req.user._id, test: test._id } }, { upsert: true });
  res.json({ testId: test._id });
});

// Brings an attempt up to date: expired attempts are finalized, half-finished gradings are completed.
const ensureCurrent = async (attempt) => {
  if (attempt.status === 'in_progress') return svc.finalizeIfExpired(attempt);
  if (attempt.status === 'submitted' && !attempt.graded) return svc.finalizeAttempt(attempt._id);
  return attempt;
};

const viewOf = (attempt) => (attempt.status === 'in_progress' ? svc.buildRunningView(attempt) : svc.buildResultView(attempt));

// @route GET /api/attempts/available-tests
// Published tests only, each with this student's attempt status (if any)
const getAvailableTests = asyncHandler(async (req, res) => {
  await svc.finalizeExpiredForStudent(req.user._id);

  // only tests the student joined with a code (or already attempted)
  const [joins, mine] = await Promise.all([
    TestJoin.find({ student: req.user._id }).select('test').lean(),
    TestAttempt.find({ student: req.user._id }).select('test').lean(),
  ]);
  const myTestIds = [...new Set([...joins.map((j) => String(j.test)), ...mine.map((a) => String(a.test))])];
  const tests = await Test.find({ _id: { $in: myTestIds }, status: 'published', ...ACTIVE }).populate('category', 'name').sort({ startsAt: -1, publishedAt: -1 }).lean();
  const ids = tests.map((t) => t._id);
  const [counts, attempts] = await Promise.all([
    Question.aggregate([{ $match: { test: { $in: ids }, archived: { $ne: true } } }, { $group: { _id: '$test', count: { $sum: 1 } } }]),
    TestAttempt.find({ student: req.user._id, test: { $in: ids } }).select('test status submittedAt').lean(),
  ]);
  const countMap = new Map(counts.map((c) => [c._id.toString(), c.count]));
  const attemptMap = new Map(attempts.map((a) => [a.test.toString(), a]));

  res.json(
    tests.map((t) => {
      const a = attemptMap.get(t._id.toString());
      return {
        _id: t._id, title: t.title, description: t.description, category: t.category,
        durationMinutes: t.durationMinutes, totalMarks: t.totalMarks,
        startsAt: t.startsAt || null, endsAt: t.endsAt || null, phase: svc.windowPhase(t), resultsPublished: t.resultsPublished === true,
        questionCount: countMap.get(t._id.toString()) || 0,
        attempt: a ? { _id: a._id, status: a.status, submittedAt: a.submittedAt } : null,
      };
    })
  );
});

// What the student is told about the exam rules (including the Terms & Conditions text)
const examRulesOf = (test) => {
  const e = proctoringRules.effective(test.proctoring);
  return { requireFullscreen: e.requireFullscreen, maxTabSwitches: e.maxTabSwitches, maxFullscreenExits: e.maxFullscreenExits, terms: e.terms };
};

// @route GET /api/attempts/tests/:testId   - what the instructions page needs
const getTestInfo = asyncHandler(async (req, res) => {
  await svc.finalizeExpiredForStudent(req.user._id);

  const test = await Test.findOne({ _id: req.params.testId, status: 'published', ...ACTIVE }).populate('category', 'name').lean();
  if (!test) {
    res.status(404);
    throw new Error(NOT_AVAILABLE);
  }
  if (!(await hasJoined(req.user._id, test._id))) {
    res.status(403);
    throw new Error(NOT_JOINED);
  }
  const [breakdown, attempt, poolQuestions] = await Promise.all([
    Question.aggregate([
      { $match: { test: test._id, archived: { $ne: true } } },
      { $group: { _id: '$type', count: { $sum: 1 }, marks: { $sum: '$marks' } } },
    ]),
    TestAttempt.findOne({ student: req.user._id, test: test._id }).select('status submittedAt').lean(),
    sectionRules.hasSections(test) ? Question.find({ test: test._id, ...ACTIVE }).select('type marks section').lean() : Promise.resolve([]),
  ]);

  const byType = { mcq: { count: 0, marks: 0 }, coding: { count: 0, marks: 0 }, theory: { count: 0, marks: 0 } };
  breakdown.forEach((b) => { byType[b._id] = { count: b.count, marks: b.marks }; });

  res.json({
    _id: test._id, title: test.title, description: test.description, category: test.category,
    durationMinutes: test.durationMinutes, totalMarks: test.totalMarks,
    startsAt: test.startsAt || null, endsAt: test.endsAt || null, phase: svc.windowPhase(test), serverNow: new Date(),
    resultsPublished: test.resultsPublished === true,
    questionCount: paperSize(test, poolQuestions), byType,
    // sectioned test: what EVERY student gets in each section (the same for all students; only the questions differ)
    sections: sectionRules.hasSections(test)
      ? sectionRules.buildPlan(test.sections, poolQuestions).sections.map((s) => ({
          name: s.name, count: s.count, marks: s.marks,
          attempt: s.attempt, choice: s.choice, // choice: "attempt any N of the questions shown"
          mcq: { count: s.groups.mcq.count, attempt: s.groups.mcq.attempt, marksEach: s.groups.mcq.marks },
          descriptive: { count: s.groups.descriptive.count, attempt: s.groups.descriptive.attempt, marksEach: s.groups.descriptive.marks },
        }))
      : null, randomSelection: test.randomSelection && test.randomSelection.enabled === true, randomOrder: test.randomOrder === true, codeExecution: executor.isEnabled(),
    proctoring: examRulesOf(test),
    attempt: attempt ? { _id: attempt._id, status: attempt.status, submittedAt: attempt.submittedAt } : null,
  });
});

// @route POST /api/attempts/start   Body: { testId }
// The start time and deadline are written by the SERVER. Starting again returns the same running attempt.
const startAttempt = asyncHandler(async (req, res) => {
  const student = req.user._id;
  await svc.finalizeExpiredForStudent(student);

  const test = await Test.findOne({ _id: req.body.testId, status: 'published', ...ACTIVE });
  if (!test) {
    res.status(404);
    throw new Error(NOT_AVAILABLE);
  }
  if (!(await hasJoined(student, test._id))) {
    res.status(403);
    throw new Error(NOT_JOINED);
  }

  // One attempt per student per test: resume it if still running, otherwise refuse
  const existing = await TestAttempt.findOne({ test: test._id, student });
  if (existing) {
    const current = await ensureCurrent(existing);
    if (current.status === 'in_progress') return res.json(await svc.buildRunningView(current));
    return res.status(409).json({ message: 'You have already attempted this test', attemptId: current._id });
  }

  // Only one test can be running at a time
  const running = await TestAttempt.findOne({ student, status: 'in_progress' });
  if (running) {
    // A parallel request of the SAME start may just have created it: resume instead of refusing
    if (running.test.equals(test._id)) return res.json(await svc.buildRunningView(running));
    return res.status(409).json({ message: 'You already have a test in progress. Finish it before starting another.', attemptId: running._id });
  }

  // The exam can only be STARTED inside the teacher's exam window (resuming a running attempt is handled above)
  const phase = svc.windowPhase(test);
  if (phase === 'upcoming') {
    return res.status(403).json({ message: `This exam has not started yet. It opens at ${new Date(test.startsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} (IST).` });
  }
  if (phase === 'closed') {
    return res.status(403).json({ message: 'This exam is over. The exam window has closed, so it can no longer be started.' });
  }

  // The student must accept the Terms & Conditions before a NEW attempt can start (resuming a running one needs nothing)
  if (req.body.acceptedTerms !== true) {
    res.status(400);
    throw new Error('You must accept the Terms & Conditions to start this test');
  }
  const rules = proctoringRules.effective(test.proctoring);

  // One answer slot per question, in the order the admin arranged them
  const found = await Question.find({ _id: { $in: test.questions }, ...ACTIVE }).select('type marks section');
  const byId = new Map(found.map((q) => [q._id.toString(), q]));
  const bank = test.questions.map((id) => byId.get(id.toString())).filter(Boolean);
  // This student's own paper (random subset and/or random order, per the teacher's switches).
  // It is stored in attempt.answers, so a refresh always restores the same questions in the same order.
  let ordered;
  let slots; // [{ question, section? }] in the order the student sees them
  if (sectionRules.hasSections(test)) {
    // Section-wise paper: every student gets the planned number of questions in every section, so counts and total marks are equal.
    slots = sectionRules.buildSectionedPaper(bank, test);
    const unfair = sectionRules.verifyPaper(slots, test);
    if (unfair) {
      console.error(`Could not build a fair paper for test ${test._id}: ${unfair}`);
      res.status(500);
      throw new Error('The question paper could not be prepared. Please tell your teacher.');
    }
    ordered = slots.map((p) => p.question);
  } else {
    ordered = buildPaper(bank, test);
    slots = ordered.map((question) => ({ question }));
  }
  // Sectioned test: only the questions a student has to attempt carry marks (internal choice), so the total is the test's total.
  const paperMarks = sectionRules.hasSections(test) ? test.totalMarks : Math.round(ordered.reduce((s, q) => s + q.marks, 0) * 100) / 100;

  const startedAt = new Date();
  let attempt;
  try {
    attempt = await TestAttempt.create({
      test: test._id, student, startedAt,
      // Full duration, but never later than the end of the exam window
      expiresAt: new Date(Math.min(startedAt.getTime() + test.durationMinutes * 60 * 1000, test.endsAt ? new Date(test.endsAt).getTime() : Infinity)),
      totalMarks: paperMarks, // total of the questions THIS student got, so the percentage is exact
      termsAcceptedAt: new Date(),
      proctoring: { requireFullscreen: rules.requireFullscreen, maxTabSwitches: rules.maxTabSwitches, maxFullscreenExits: rules.maxFullscreenExits },
      lastActivityAt: startedAt,
      answers: slots.map((p) => ({ question: p.question._id, type: p.question.type, maxMarks: p.question.marks, ...(p.section ? { section: p.section._id, sectionName: p.section.name } : {}), ...(p.choice ? { choiceKey: p.choice.key, choiceLimit: p.choice.limit } : {}) })),
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    // Lost a race with another request from the same student: the unique indexes protected us.
    const again = await TestAttempt.findOne({ test: test._id, student });
    if (again && again.status === 'in_progress') return res.json(await svc.buildRunningView(again));
    const other = await TestAttempt.findOne({ student, status: 'in_progress' }).select('_id');
    return res.status(409).json({
      message: again ? 'You have already attempted this test' : 'You already have a test in progress. Finish it before starting another.',
      attemptId: (again || other)?._id,
    });
  }
  res.status(201).json(await svc.buildRunningView(attempt));
});

// @route GET /api/attempts/my   - this student's attempts (history)
const getMyAttempts = asyncHandler(async (req, res) => {
  await svc.finalizeExpiredForStudent(req.user._id);
  const attempts = await TestAttempt.find({ student: req.user._id })
    .select('-answers').populate({ path: 'test', select: 'title category resultsPublished', populate: { path: 'category', select: 'name' } })
    .sort({ createdAt: -1 }).lean();
  res.json(attempts.map((a) => {
    // Marks stay hidden until the teacher publishes the results of this test
    const shown = Boolean(a.test && a.test.resultsPublished === true);
    return {
      _id: a._id, status: a.status, test: a.test ? { _id: a.test._id, title: a.test.title, category: a.test.category } : null,
      startedAt: a.startedAt, submittedAt: a.submittedAt, totalMarks: a.totalMarks, resultsPublished: shown,
      autoMarks: shown && a.status !== 'in_progress' ? a.autoMarks : null,
      pendingMarks: shown && a.status !== 'in_progress' ? a.pendingMarks : null,
      finalMarks: shown && a.status === 'evaluated' ? a.finalMarks : null,
      percentage: shown && a.status === 'evaluated' ? a.percentage : null,
    };
  }));
});

// @route GET /api/attempts/my-results   - marks, percentage and performance history of THIS student's PUBLISHED tests.
// Only attempts of the logged-in student are read (filter { student: req.user._id }), and a test whose results the teacher
// has not published yet contributes nothing, so nobody sees marks early. Archived tests still count: history is permanent.
const WEAK_BELOW = 60;
const STRONG_FROM = 75;
const levelOfPct = (p) => (p < WEAK_BELOW ? 'weak' : p >= STRONG_FROM ? 'strong' : 'average');
const r2 = (n) => Math.round(n * 100) / 100;

const getMyTestResults = asyncHandler(async (req, res) => {
  await svc.finalizeExpiredForStudent(req.user._id);
  const attempts = await TestAttempt.find({ student: req.user._id, status: { $in: ['submitted', 'evaluated'] } })
    .select('-answers')
    .populate({ path: 'test', select: 'title category resultsPublished resultsPublishedAt archived', populate: { path: 'category', select: 'name' } })
    .sort({ submittedAt: -1, createdAt: -1 }).lean();

  const history = attempts
    .filter((a) => a.test && a.test.resultsPublished === true)
    .map((a) => {
      const final = a.status === 'evaluated' && a.graded !== false;
      const scoreSoFar = r2((a.autoMarks || 0) + (a.manualMarks || 0));
      return {
        attemptId: a._id,
        testId: a.test._id,
        title: a.test.title,
        category: a.test.category ? { _id: a.test.category._id, name: a.test.category.name } : null,
        submittedAt: a.submittedAt || a.createdAt,
        resultsPublishedAt: a.test.resultsPublishedAt || null,
        totalMarks: a.totalMarks,
        final,                                          // false: some answers are still waiting for the teacher
        marks: final ? a.finalMarks : scoreSoFar,       // final marks, or the marks given so far
        pendingMarks: final ? 0 : a.pendingMarks || 0,
        percentage: final ? a.percentage : null,
        level: final && a.percentage !== null && a.percentage !== undefined ? levelOfPct(a.percentage) : null,
      };
    });

  const done = history.filter((h) => h.final && typeof h.percentage === 'number');
  const bySubject = new Map();
  done.forEach((h) => {
    const key = h.category ? String(h.category._id) : 'none';
    const row = bySubject.get(key) || { category: h.category ? h.category.name : 'No subject', attempts: 0, sum: 0, best: 0, last: null };
    row.attempts += 1; row.sum += h.percentage; row.best = Math.max(row.best, h.percentage);
    row.last = !row.last || new Date(h.submittedAt) > new Date(row.last) ? h.submittedAt : row.last;
    bySubject.set(key, row);
  });
  const subjects = [...bySubject.values()].map((r) => {
    const avg = r2(r.sum / r.attempts);
    return { category: r.category, attempts: r.attempts, averagePercentage: avg, bestPercentage: r.best, lastAttempt: r.last, level: levelOfPct(avg) };
  }).sort((a, b) => a.averagePercentage - b.averagePercentage);

  res.json({
    summary: {
      published: history.length,
      completed: done.length,
      averagePercentage: done.length ? r2(done.reduce((s, h) => s + h.percentage, 0) / done.length) : null,
      bestPercentage: done.length ? Math.max(...done.map((h) => h.percentage)) : null,
      marksObtained: r2(done.reduce((s, h) => s + (h.marks || 0), 0)),
      marksPossible: r2(done.reduce((s, h) => s + (h.totalMarks || 0), 0)),
    },
    subjects,
    history,
  });
});

// @route GET /api/attempts/:id
// Running attempt -> questions (without secrets) + saved answers + server clock.
// Finished attempt -> result view. An attempt past its deadline is finalized right here.
const getAttempt = asyncHandler(async (req, res) => {
  const found = await TestAttempt.findOne({ _id: req.params.id, student: req.user._id });
  if (!found) {
    res.status(404);
    throw new Error('Attempt not found');
  }
  res.json(await viewOf(await ensureCurrent(found)));
});

// Checks the autosave body for the type of the question
const checkAnswerBody = async (type, body, questionId) => {
  if (type === 'mcq') {
    const v = body.selectedOption;
    if (v === null) return { set: { selectedOption: null }, answered: false };
    if (!Number.isInteger(v) || v < 0 || v > 3) return { error: 'Selected option must be 0 to 3 (or null to clear it)' };
    return { set: { selectedOption: v }, answered: true };
  }
  if (type === 'theory') {
    if (typeof body.theoryText !== 'string') return { error: 'Answer text is required' };
    if (body.theoryText.length > 20000) return { error: 'Answer must be at most 20000 characters' };
    return { set: { theoryText: body.theoryText }, answered: body.theoryText.trim().length > 0 };
  }
  // coding: store the draft code (it is NOT run or graded in this phase)
  if (typeof body.code !== 'string' || typeof body.language !== 'string') return { error: 'Language and code are required' };
  if (body.code.length > 50000) return { error: 'Code must be at most 50000 characters' };
  const q = await Question.findById(questionId).select('coding.languages');
  if (!q || !q.coding || !q.coding.languages.includes(body.language)) return { error: 'That language is not allowed for this question' };
  return { set: { language: body.language, code: body.code }, answered: body.code.trim().length > 0 };
};

// @route PUT /api/attempts/:id/answers/:questionId   (autosave)
const saveAnswer = asyncHandler(async (req, res) => {
  const { id, questionId } = req.params;
  const student = req.user._id;

  const attempt = await TestAttempt.findOne({ _id: id, student }).select('status expiresAt answers.question answers.type answers.status answers.choiceKey answers.choiceLimit answers.sectionName');
  if (!attempt) {
    res.status(404);
    throw new Error('Attempt not found');
  }
  if (attempt.status !== 'in_progress') {
    res.status(409);
    throw new Error('This attempt has already been submitted. Answers can no longer be changed.');
  }
  if (svc.isPastDeadline(attempt)) {
    await svc.finalizeAttempt(attempt._id);
    return res.status(409).json({ message: 'Time is up. Your attempt was submitted automatically.', timedOut: true });
  }

  const entry = attempt.answers.find((a) => a.question.toString() === questionId);
  if (!entry) {
    res.status(404);
    throw new Error('That question is not part of this attempt');
  }

  const checked = await checkAnswerBody(entry.type, req.body || {}, questionId);
  if (checked.error) {
    res.status(400);
    throw new Error(checked.error);
  }
  // Internal choice ("attempt any 3"): a new answer is refused when the limit of its section is already used
  if (checked.answered) {
    const over = sectionRules.choiceExceeded(attempt.answers, questionId);
    if (over) return res.status(422).json({ message: over, choiceLimit: true });
  }

  const $set = { 'answers.$.status': checked.answered ? 'answered' : 'unanswered' };
  Object.entries(checked.set).forEach(([k, v]) => { $set[`answers.$.${k}`] = v; });

  // One atomic update. It only matches if the attempt is STILL running and inside the deadline.
  const result = await TestAttempt.updateOne(
    {
      _id: id, student, status: 'in_progress',
      expiresAt: { $gt: new Date(Date.now() - svc.graceMs()) },
      'answers.question': questionId,
    },
    { $set: { ...$set, lastActivityAt: new Date() }, $inc: { answerSaves: 1 } }
  );
  if (result.matchedCount === 0) {
    await svc.finalizeIfExpired(await TestAttempt.findById(id));
    return res.status(409).json({ message: 'This attempt is no longer accepting answers.', timedOut: true });
  }

  const now = Date.now();
  res.json({
    saved: true, serverNow: new Date(now), expiresAt: attempt.expiresAt,
    remainingSeconds: Math.max(0, Math.ceil((new Date(attempt.expiresAt).getTime() - now) / 1000)),
  });
});

// @route POST /api/attempts/:id/violations   Body: { type: 'tab_switch' | 'window_blur' | 'fullscreen_exit' }
// The browser reports that the student left the exam tab/window or left full-screen. The SERVER counts it
// (atomically, so a refresh or a second tab cannot reset it) and submits the attempt when the admin's limit is reached.
const VIOLATION_TYPES = ['tab_switch', 'window_blur', 'fullscreen_exit'];
const reportViolation = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const student = req.user._id;
  const type = req.body && req.body.type;
  if (!VIOLATION_TYPES.includes(type)) {
    res.status(400);
    throw new Error('Unknown event type');
  }

  const attempt = await TestAttempt.findOne({ _id: id, student }).select('status expiresAt proctoring');
  if (!attempt) {
    res.status(404);
    throw new Error('Attempt not found');
  }
  if (attempt.status !== 'in_progress') return res.status(409).json({ message: 'This attempt has already been submitted.' });
  if (svc.isPastDeadline(attempt)) {
    await svc.finalizeAttempt(attempt._id);
    return res.status(409).json({ message: 'Time is up. Your attempt was submitted automatically.', timedOut: true });
  }

  const rules = svc.attemptRules(attempt);
  const isExit = type === 'fullscreen_exit';
  if (isExit && !rules.requireFullscreen) return res.json({ ...svc.violationCounts(await TestAttempt.findById(id).select('tabSwitches fullscreenExits')), counted: false, autoSubmitted: false, ...clockInfo(attempt) });

  const field = isExit ? 'fullscreenExits' : 'tabSwitches';
  const updated = await TestAttempt.findOneAndUpdate(
    { _id: id, student, status: 'in_progress' },
    { $set: { lastActivityAt: new Date() }, $inc: { [field]: 1 }, $push: { violationLog: { $each: [{ at: new Date(), type }], $slice: -200 } } },
    { new: true }
  ).select('status expiresAt proctoring tabSwitches fullscreenExits');
  if (!updated) return res.status(409).json({ message: 'This attempt has already been submitted.' });

  const limit = isExit ? rules.maxFullscreenExits : rules.maxTabSwitches;
  let autoSubmitted = false;
  if (limit > 0 && updated[field] >= limit) {
    await svc.finalizeAttempt(id, isExit ? 'fullscreen_exits' : 'tab_switches');
    autoSubmitted = true;
  }
  res.json({ ...svc.violationCounts(updated), counted: true, autoSubmitted, ...clockInfo(updated) });
});

// @route POST /api/attempts/:id/submit   (idempotent)
// Calling it again, or from two tabs at once, returns the same result and never grades twice.
// After the deadline it still works: the attempt is finalized with the answers that were saved in time.
// @route PUT /api/attempts/:id/questions/:questionId/flags   Body: { visited?: true, markedForReview?: boolean }
// Shown to the teacher in the live monitor (which questions were opened, skipped, or marked for review)
const setQuestionFlags = asyncHandler(async (req, res) => {
  const { id, questionId } = req.params;
  const body = req.body || {};
  const $set = {};
  if (body.visited === true) $set['answers.$.visited'] = true;
  if (typeof body.markedForReview === 'boolean') $set['answers.$.markedForReview'] = body.markedForReview;
  if (Object.keys($set).length === 0) {
    res.status(400);
    throw new Error('Nothing to update');
  }
  $set.lastActivityAt = new Date();
  const r = await TestAttempt.updateOne(
    { _id: id, student: req.user._id, status: 'in_progress', expiresAt: { $gt: new Date(Date.now() - svc.graceMs()) }, 'answers.question': questionId },
    { $set }
  );
  if (r.matchedCount === 0) return res.status(409).json({ message: 'This attempt is no longer running.' });
  res.json({ ok: true });
});

const submitAttempt = asyncHandler(async (req, res) => {
  const attempt = await TestAttempt.findOne({ _id: req.params.id, student: req.user._id }).select('_id');
  if (!attempt) {
    res.status(404);
    throw new Error('Attempt not found');
  }
  const final = await svc.finalizeAttempt(attempt._id);
  res.json(await svc.buildResultView(final));
});

// ---------------------------------------------------------------------------------------------
// Run Code / Submit Code (student code is sent to the Piston container, never run by Node)
// ---------------------------------------------------------------------------------------------

const MAX_CODE_CHARS = 50000;
const maxStdin = () => (Number(process.env.EXEC_MAX_STDIN_CHARS) > 0 ? Number(process.env.EXEC_MAX_STDIN_CHARS) : 10000);

// Turns an ExecutorError into a clear HTTP answer
const sendExecutorError = (res, err) => {
  if (err && err.name === 'ExecutorError') {
    const code = { disabled: 503, unavailable: 503, rejected: 503, busy: 429, budget: 503, bad_language: 400 }[err.kind] || 503;
    const message = err.kind === 'rejected'
      ? 'The code runner could not accept this request (its limits may be configured too low). Please tell your teacher.'
      : err.message;
    return res.status(code).json({ message, executorProblem: err.kind });
  }
  console.error('Code execution error:', err && err.message);
  return res.status(500).json({ message: 'Unexpected error while running the code' });
};

// Same checks as autosave: own attempt, still running, inside the deadline, question belongs to it
const loadActiveAttempt = async (req, res) => {
  const attempt = await TestAttempt.findOne({ _id: req.params.id, student: req.user._id }).select('status expiresAt answers');
  if (!attempt) {
    res.status(404);
    throw new Error('Attempt not found');
  }
  if (attempt.status !== 'in_progress') {
    res.status(409);
    throw new Error('This attempt has already been submitted.');
  }
  if (svc.isPastDeadline(attempt)) {
    await svc.finalizeAttempt(attempt._id);
    return { timedOut: true };
  }
  const entry = attempt.answers.find((a) => a.question.toString() === req.params.questionId);
  if (!entry) {
    res.status(404);
    throw new Error('That question is not part of this attempt');
  }
  if (entry.type !== 'coding') {
    res.status(400);
    throw new Error('This is not a coding question');
  }
  return { attempt, entry };
};

// Validates { language, code } against the question; returns the question document
const checkCodeBody = async (req, res, questionId) => {
  const { language, code } = req.body || {};
  if (typeof language !== 'string' || typeof code !== 'string') {
    res.status(400);
    throw new Error('Language and code are required');
  }
  if (!code.trim()) {
    res.status(400);
    throw new Error('Write some code first');
  }
  if (code.length > MAX_CODE_CHARS) {
    res.status(400);
    throw new Error(`Code must be at most ${MAX_CODE_CHARS} characters`);
  }
  const q = await Question.findById(questionId);
  if (!q || !q.coding || !q.coding.languages.includes(language)) {
    res.status(400);
    throw new Error('That language is not allowed for this question');
  }
  return q;
};

const clockInfo = (attempt) => {
  const now = Date.now();
  return { serverNow: new Date(now), expiresAt: attempt.expiresAt, remainingSeconds: Math.max(0, Math.ceil((new Date(attempt.expiresAt).getTime() - now) / 1000)) };
};

// @route GET /api/attempts/code-runner   - is the code runner usable right now? (students; no server details are exposed)
const getCodeRunnerStatus = asyncHandler(async (req, res) => {
  const r = await executor.getReadiness();
  res.json({
    enabled: r.enabled,
    usable: r.usable,
    languages: r.languages,
    message: !r.enabled
      ? 'Code execution is not enabled on this server. Your code is saved, but it cannot be run or marked automatically now.'
      : r.usable ? '' : 'The code runner is not available right now. Your code is saved automatically; it will be evaluated when the runner is back, or your teacher will mark it.',
  });
});

// @route POST /api/attempts/:id/questions/:questionId/run   Body: { language, code, stdin? }
// Runs the code ONCE with the student's own input. Not graded. Hidden test cases are not involved.
const runCode = asyncHandler(async (req, res) => {
  if (!executor.isEnabled()) return res.status(503).json({ message: 'Code execution is not enabled on this server', executorProblem: 'disabled' });
  const loaded = await loadActiveAttempt(req, res);
  if (loaded.timedOut) return res.status(409).json({ message: 'Time is up. Your attempt was submitted automatically.', timedOut: true });

  const q = await checkCodeBody(req, res, req.params.questionId);
  let stdin = req.body.stdin;
  if (stdin === undefined || stdin === null) stdin = q.coding.sampleInput || '';
  if (typeof stdin !== 'string' || stdin.length > maxStdin()) {
    res.status(400);
    throw new Error(`Input must be text of at most ${maxStdin()} characters`);
  }

  let result;
  try {
    result = await executor.execute({ language: req.body.language, code: req.body.code, stdin, timeLimitSeconds: q.coding.timeLimitSeconds, memoryLimitMb: q.coding.memoryLimitMb });
  } catch (err) {
    return sendExecutorError(res, err);
  }
  res.json({
    status: result.status, stdout: result.stdout, stderr: result.stderr, compileOutput: result.compileOutput,
    exitCode: result.exitCode, timeMs: result.timeMs, memoryKb: result.memoryKb, message: result.message, ...clockInfo(loaded.attempt),
  });
});

// @route POST /api/attempts/:id/questions/:questionId/submit-code   Body: { language, code }
// Saves the code and evaluates it against ALL test cases (hidden ones included) on the server.
// The student only gets verdicts: hidden test cases are never revealed.
const submitCode = asyncHandler(async (req, res) => {
  if (!executor.isEnabled()) return res.status(503).json({ message: 'Code execution is not enabled on this server', executorProblem: 'disabled' });
  const loaded = await loadActiveAttempt(req, res);
  if (loaded.timedOut) return res.status(409).json({ message: 'Time is up. Your attempt was submitted automatically.', timedOut: true });

  const { id, questionId } = req.params;
  const student = req.user._id;
  const q = await checkCodeBody(req, res, questionId);
  const { language, code } = req.body;
  const max = svc.maxSubmissions();
  // Submitting code answers the question, so the "attempt any N" limit applies here too
  const over = sectionRules.choiceExceeded(loaded.attempt.answers, questionId);
  if (over) return res.status(422).json({ message: over, choiceLimit: true });

  // Claim one submission slot ATOMICALLY: limits the number of submissions and allows only one evaluation at a time
  const stale = new Date(Date.now() - 5 * 60 * 1000);
  const claim = await TestAttempt.updateOne(
    {
      _id: id, student, status: 'in_progress',
      answers: {
        $elemMatch: {
          question: questionId,
          $and: [
            { $or: [{ codeSubmissions: { $lt: max } }, { codeSubmissions: { $exists: false } }] },
            { $or: [{ evaluatingSince: null }, { evaluatingSince: { $lt: stale } }] },
          ],
        },
      },
    },
    { $inc: { 'answers.$.codeSubmissions': 1 }, $set: { 'answers.$.evaluatingSince': new Date() } }
  );
  if (claim.matchedCount === 0) {
    const used = loaded.entry.codeSubmissions || 0;
    if (used >= max) return res.status(429).json({ message: `You have used all ${max} submissions for this question.` });
    return res.status(409).json({ message: 'Your previous submission is still being evaluated. Please wait.' });
  }

  const release = (refund) => TestAttempt.updateOne(
    { _id: id, 'answers.question': questionId },
    { $set: { 'answers.$.evaluatingSince': null }, ...(refund ? { $inc: { 'answers.$.codeSubmissions': -1 } } : {}) }
  );

  let result;
  try {
    const budgetMs = (Number(process.env.EXEC_SUBMIT_BUDGET_SECONDS) > 0 ? Number(process.env.EXEC_SUBMIT_BUDGET_SECONDS) : 120) * 1000;
    result = await judge.evaluateCode({ question: q, language, code, source: 'submit_code', deadline: Date.now() + budgetMs });
  } catch (err) {
    await release(true); // the service failed, so this does not count as one of the student's submissions
    return sendExecutorError(res, err);
  }

  // Save code + result. Only matches while the attempt is still running.
  const saved = await TestAttempt.updateOne(
    { _id: id, student, status: 'in_progress', 'answers.question': questionId },
    {
      $set: {
        'answers.$.code': code, 'answers.$.language': language, 'answers.$.status': 'answered',
        'answers.$.codeResult': result, 'answers.$.evaluatingSince': null,
      },
      $push: { 'answers.$.codeHistory': judge.historyEntry(result, code, 'submit_code') }, // submission history for the admin
    }
  );
  if (saved.matchedCount === 0) {
    await release(false);
    return res.status(409).json({ message: 'Time is up. Your attempt was submitted automatically.', timedOut: true });
  }

  res.json({
    result: judge.studentCodeResult(result),
    submissionsUsed: (loaded.entry.codeSubmissions || 0) + 1,
    submissionsAllowed: max,
    ...clockInfo(loaded.attempt),
  });
});

module.exports = {
  joinTest, setQuestionFlags, reportViolation, getAvailableTests, getTestInfo, startAttempt, getMyAttempts, getMyTestResults, getCodeRunnerStatus, getAttempt, saveAnswer, submitAttempt, runCode, submitCode };
