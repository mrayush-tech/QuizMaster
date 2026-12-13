const Test = require('../models/Test');
const Question = require('../models/Question');
const Category = require('../models/Category');
const TestAttempt = require('../models/TestAttempt');
const asyncHandler = require('../utils/asyncHandler');
const { validateTestQuestion } = require('../utils/validateTestQuestion');
const executor = require('../services/codeExecutor');
const attemptService = require('../services/attemptService');
const evaluation = require('../services/evaluationService');
const proctoringRules = require('../utils/proctoring');
const { parseQuestionsFromText } = require('../utils/parseQuestionsFromText');
const { generateTestCode, formatTestCode } = require('../utils/testCode');
const sectionRules = require('../utils/sections');
const { ACTIVE, markArchived, markRestored } = require('../utils/archive');

// ALL routes here are for TEACHERS and ADMINS only (see routes/testRoutes.js), so full question data is safe to return.
// A teacher can only touch his OWN tests; an admin can touch every test.

const round2 = (n) => Math.round(n * 100) / 100;
const MAX_QUESTIONS = 100;

// Gives a test a UNIQUE code. The unique index guarantees that two tests never share one; on the (very rare)
// clash a new code is drawn.
const assignCode = async (test) => {
  for (let i = 0; i < 8; i++) {
    try {
      const r = await Test.updateOne({ _id: test._id, code: { $exists: false } }, { $set: { code: generateTestCode() } });
      if (r.matchedCount === 0) return (await Test.findById(test._id).select('code')).code; // already has one
      return (await Test.findById(test._id).select('code')).code;
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw new Error('Could not create a unique test code, please try again');
};
const withCodeText = (t) => ({ ...t, codeText: formatTestCode(t.code) });

const isAdmin = (user) => user && user.role === 'admin';
const ownsTest = (user, test) => isAdmin(user) || String(test.createdBy) === String(user._id);

const findTest = async (id, res, user) => {
  const test = await Test.findById(id);
  // Same answer for "does not exist" and "belongs to another teacher": nothing is revealed
  if (!test || (user && !ownsTest(user, test))) {
    res.status(404);
    throw new Error('Test not found');
  }
  return test;
};

// Reads the exam window from a request body. Returns { value: { startsAt, endsAt } | null } or { error }.
// Both times must be sent together; the window must be at least as long as the test duration.
const readSchedule = (body, durationMinutes, { allowPast = true } = {}) => {
  const has = (v) => v !== undefined && v !== null && v !== '';
  if (!has(body.startsAt) && !has(body.endsAt)) return { value: null };
  if (!has(body.startsAt) || !has(body.endsAt)) return { error: 'Set both the exam start time and the exam end time' };
  const startsAt = new Date(body.startsAt);
  const endsAt = new Date(body.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return { error: 'Start or end time is not a valid date' };
  if (endsAt <= startsAt) return { error: 'The exam end time must be after the start time' };
  if ((endsAt - startsAt) / 60000 < durationMinutes) return { error: `The exam window is shorter than the test duration (${durationMinutes} min). Make the end time later.` };
  if (!allowPast && endsAt <= new Date()) return { error: 'The exam end time must be in the future' };
  return { value: { startsAt, endsAt } };
};

// A published test is locked so students never see a test change underneath them
const requireDraft = (test, res) => {
  if (test.archived === true) {
    res.status(409);
    throw new Error('This test is archived. Restore it before making changes.');
  }
  if (test.status !== 'draft') {
    res.status(409);
    throw new Error('This test is published. Unpublish it before making changes.');
  }
};

// Questions in the order the admin arranged them
const getOrderedQuestions = async (test) => {
  const found = await Question.find({ _id: { $in: test.questions }, ...ACTIVE });
  const byId = new Map(found.map((q) => [q._id.toString(), q]));
  return test.questions.map((id) => byId.get(id.toString())).filter(Boolean);
};

// Reads the two random switches. Fields that were not sent are left unchanged (value stays undefined).
const readRandom = (body) => {
  const out = {};
  if (body.randomOrder !== undefined) out.randomOrder = body.randomOrder === true || body.randomOrder === 'true';
  const sel = body.randomSelection;
  if (sel !== undefined && sel !== null) {
    const enabled = sel.enabled === true || sel.enabled === 'true';
    const count = Number(sel.count);
    if (enabled && !(Number.isInteger(count) && count >= 1 && count <= 1000)) return { error: 'Random selection: enter how many questions each student should get (whole number, at least 1)' };
    out.randomSelection = enabled ? { enabled: true, count } : { enabled: false, count: Number.isInteger(count) && count >= 1 ? count : undefined };
  }
  return { value: out };
};

// ---------- sections (see utils/sections.js for the rules) ----------

// Reads `sections` from a create/update body and writes them into the test.
// Not sent (undefined) = sections stay as they are. Sent = the list REPLACES the old one.
// A section that still has questions cannot be removed. Changing the marks of a group changes the marks of its questions too
// (so the "every question of a group has the same marks" rule always holds). Returns { error } or { marksChanges }.
const applySections = async (test, body) => {
  if (body.sections === undefined || body.sections === null) return { marksChanges: [] };
  const checked = sectionRules.normalizeSections(body.sections, test.sections);
  if (checked.error) return { error: checked.error };

  const keptIds = new Set(checked.value.filter((s) => s._id).map((s) => String(s._id)));
  for (const old of test.sections) {
    if (keptIds.has(String(old._id))) continue;
    const used = await Question.countDocuments({ test: test._id, section: old._id, ...ACTIVE });
    if (used > 0) return { error: `Section "${old.name}" still has ${used} question${used === 1 ? '' : 's'}. Delete them or move them to another section before removing it.` };
  }

  const marksChanges = []; // [{ sectionId, group, marks }]
  for (const s of checked.value) {
    if (!s._id) continue;
    const old = test.sections.id(s._id);
    for (const g of sectionRules.GROUPS) if (old && s[g].marks === 0 && old[g].marks !== 0) {
      const used = await Question.countDocuments({ test: test._id, section: old._id, type: { $in: sectionRules.GROUP_TYPES[g] }, ...ACTIVE });
      if (used > 0) return { error: `Section "${old.name}": ${used} ${sectionRules.GROUP_LABEL[g]} question${used === 1 ? '' : 's'} already added, so ${sectionRules.GROUP_LABEL[g]} cannot be switched off (marks 0). Remove or move them first.` };
    }
    for (const g of sectionRules.GROUPS) if (old && s[g].marks > 0 && old[g].marks !== s[g].marks) marksChanges.push({ sectionId: old._id, group: g, marks: s[g].marks });
  }
  test.sections = checked.value;
  if (checked.value.length > 0) test.randomSelection = { enabled: false, count: test.randomSelection && test.randomSelection.count }; // sections replace the test-wide selection
  return { marksChanges };
};

const applyMarksChanges = async (test, changes) => {
  for (const c of changes) {
    await Question.updateMany({ test: test._id, ...ACTIVE, section: c.sectionId, type: { $in: sectionRules.GROUP_TYPES[c.group] } }, { $set: { marks: c.marks } });
  }
};

// Sectioned tests: the total marks of ONE student's paper, worked out by the server from the sections.
// In a draft the pools may still be small, so the figure is a plan; it is re-checked and fixed when the test is published.
const syncPlannedTotal = async (test) => {
  if (!sectionRules.hasSections(test)) return;
  const questions = await Question.find({ test: test._id, ...ACTIVE }).select('type marks section');
  const planned = sectionRules.buildPlan(test.sections, questions).totalMarks;
  if (planned > 0) test.totalMarks = planned;
  else if (!(test.totalMarks >= 1)) test.totalMarks = 1;
};

// Same figure, saved straight into the database (used after a question was added / deleted / imported)
const refreshPlannedTotal = async (testId) => {
  const t = await Test.findById(testId);
  if (!t || !sectionRules.hasSections(t)) return t && t.totalMarks;
  await syncPlannedTotal(t);
  await Test.updateOne({ _id: t._id }, { $set: { totalMarks: t.totalMarks } });
  return t.totalMarks;
};

// Checks the section of a question that is being added / edited, and returns the section id to store.
// Sectioned test: a section must be chosen and the marks must equal the marks the section gives that group.
// Test without sections: a section must NOT be sent. Returns { error } or { section }.
const resolveQuestionSection = (test, sectionId, data) => {
  if (!sectionRules.hasSections(test)) {
    if (sectionId) return { error: 'This test has no sections. Add sections in "Edit details" first.' };
    return { section: null };
  }
  if (!sectionId) return { error: 'Choose the section this question belongs to' };
  const section = typeof sectionId === 'string' && /^[0-9a-f]{24}$/i.test(sectionId) ? test.sections.id(sectionId) : null;
  if (!section) return { error: 'That section does not exist in this test' };
  const group = sectionRules.groupOfType(data.type);
  const expected = section[group].marks;
  if (!(expected > 0)) {
    return { error: `Section "${section.name}" has no ${sectionRules.GROUP_LABEL[group]} questions (its marks are 0). Choose another section, or set the ${sectionRules.GROUP_LABEL[group]} marks in "Edit details".` };
  }
  if (round2(data.marks) !== round2(expected)) {
    return { error: `Section "${section.name}": every ${sectionRules.GROUP_LABEL[group]} question carries ${expected} marks (you entered ${data.marks}). Change the marks, or change the section's marks in "Edit details".` };
  }
  return { section: section._id };
};

// Returns an error message if the test cannot be published yet, otherwise ''
const publishProblem = (test, questions) => {
  if (questions.length === 0) return 'Add at least one question before publishing';
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (q.type === 'coding') {
      if (!q.coding || q.coding.testCases.length === 0) return `Question ${i + 1}: add at least one test case`;
      if (q.coding.languages.length === 0) return `Question ${i + 1}: select at least one language`;
    }
  }
  if (sectionRules.hasSections(test)) {
    const checked = sectionRules.publishCheck(test.sections, questions);
    if (checked.problem) return checked.problem;
    test.totalMarks = checked.totalMarks; // total of ONE student's paper, calculated by the server
    if (!test.startsAt || !test.endsAt) return 'Set the exam start and end time (Edit details) before publishing';
    if (new Date(test.endsAt) <= new Date()) return 'The exam end time is already over. Change the schedule before publishing';
    return '';
  }
  const sel = test.randomSelection || {};
  if (sel.enabled === true) {
    if (!(sel.count >= 1) || sel.count > questions.length) return `Random selection: each student gets ${sel.count || 0} questions but the test has only ${questions.length}`;
    if (new Set(questions.map((q) => q.marks)).size > 1) return 'Random selection needs every question to carry the same marks, so all students get a paper of equal total marks';
    test.totalMarks = round2(sel.count * questions[0].marks); // total of ONE student's paper
  }
  const sum = round2(questions.reduce((s, q) => s + q.marks, 0));
  if (sel.enabled !== true && Math.abs(sum - test.totalMarks) > 0.001) {
    return `Total marks (${test.totalMarks}) must equal the sum of question marks (${sum})`;
  }
  if (!test.startsAt || !test.endsAt) return 'Set the exam start and end time (Edit details) before publishing';
  if (new Date(test.endsAt) <= new Date()) return 'The exam end time is already over. Change the schedule before publishing';
  return '';
};

// @route GET /api/tests
const getTests = asyncHandler(async (req, res) => {
  // ?archived=true lists the archived (soft-deleted) tests instead of the active ones
  const archivedView = req.query.archived === 'true';
  const scope = { ...(isAdmin(req.user) ? {} : { createdBy: req.user._id }), ...(archivedView ? { archived: true } : ACTIVE) };
  const tests = await Test.find(scope).populate('category', 'name').populate('createdBy', 'name email').sort({ createdAt: -1 }).lean();
  for (const t of tests) if (!t.code) t.code = await assignCode(t); // tests created before test codes existed
  const [sums, attempts] = await Promise.all([
    Question.aggregate([
      { $match: { test: { $in: tests.map((t) => t._id) }, archived: { $ne: true } } },
      { $group: { _id: '$test', count: { $sum: 1 }, marks: { $sum: '$marks' } } },
    ]),
    TestAttempt.aggregate([{ $match: { test: { $in: tests.map((t) => t._id) } } }, { $group: { _id: '$test', count: { $sum: 1 } } }]),
  ]);
  const sumMap = new Map(sums.map((s) => [s._id.toString(), s]));
  const attemptMap = new Map(attempts.map((a) => [a._id.toString(), a.count]));

  res.json(
    tests.map((t) => {
      const s = sumMap.get(t._id.toString());
      return {
        ...withCodeText(t),
        proctoring: proctoringRules.effective(t.proctoring),
        questionCount: s ? s.count : 0,
        marksSum: s ? round2(s.marks) : 0,
        attemptCount: attemptMap.get(t._id.toString()) || 0,
      };
    })
  );
});

// @route GET /api/tests/:id   - test with its questions IN ORDER
const getTestById = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  if (!test.code) test.code = await assignCode(test);
  await test.populate('category', 'name');
  const questions = await getOrderedQuestions(test);
  const attemptCount = await TestAttempt.countDocuments({ test: test._id });
  res.json({
    ...withCodeText(test.toObject()),
    proctoring: proctoringRules.effective(test.proctoring),
    questions,
    marksSum: round2(questions.reduce((s, q) => s + q.marks, 0)),
    attemptCount,
    plan: sectionRules.hasSections(test) ? sectionRules.buildPlan(test.sections, questions) : null, // what each student will get, per section
  });
});

// @route POST /api/tests
const createTest = asyncHandler(async (req, res) => {
  const { title, description, category, durationMinutes } = req.body;
  let { totalMarks } = req.body;
  const rules = proctoringRules.validate(req.body.proctoring);
  if (rules.error) {
    res.status(400);
    throw new Error(rules.error);
  }
  if (!(await Category.exists({ _id: category, ...ACTIVE }))) {
    res.status(404);
    throw new Error('Category not found');
  }
  const schedule = readSchedule(req.body, durationMinutes);
  if (schedule.error) {
    res.status(400);
    throw new Error(schedule.error);
  }
  const random = readRandom(req.body);
  if (random.error) {
    res.status(400);
    throw new Error(random.error);
  }
  // Sections (optional). With sections the server calculates the total marks, so the browser does not have to send it.
  let sections = [];
  if (req.body.sections !== undefined && req.body.sections !== null) {
    const checked = sectionRules.normalizeSections(req.body.sections, []);
    if (checked.error) {
      res.status(400);
      throw new Error(checked.error);
    }
    sections = checked.value;
  }
  if (sections.length > 0) {
    totalMarks = sectionRules.buildPlan(sections.map((s, i) => ({ ...s, _id: i })), []).totalMarks || 1;
    random.value.randomSelection = { enabled: false }; // sections replace the test-wide selection
  } else if (!(Number(totalMarks) >= 1)) {
    res.status(400);
    throw new Error('Total marks must be between 1 and 10000');
  }
  let test;
  for (let attempt = 0; attempt < 8 && !test; attempt++) {
    try {
      test = await Test.create({
        title, description, category, durationMinutes, totalMarks, sections, createdBy: req.user._id,
        code: generateTestCode(), // every new test gets its own unique code automatically
        ...(rules.value ? { proctoring: rules.value } : {}),
        ...(schedule.value || {}),
        ...random.value,
      });
    } catch (err) {
      if (!(err.code === 11000 && err.keyPattern && err.keyPattern.code)) throw err; // only a code clash is retried
    }
  }
  if (!test) {
    res.status(500);
    throw new Error('Could not create a unique test code, please try again');
  }
  res.status(201).json(withCodeText(test.toObject()));
});

// @route PUT /api/tests/:id   (draft only)
const updateTest = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  requireDraft(test, res);

  const { title, description, category, durationMinutes, totalMarks } = req.body;
  const rules = proctoringRules.validate(req.body.proctoring);
  if (rules.error) {
    res.status(400);
    throw new Error(rules.error);
  }
  if (!(await Category.exists({ _id: category, ...ACTIVE }))) {
    res.status(404);
    throw new Error('Category not found');
  }

  const schedule = readSchedule(req.body, durationMinutes);
  if (schedule.error) {
    res.status(400);
    throw new Error(schedule.error);
  }

  const random = readRandom(req.body);
  if (random.error) {
    res.status(400);
    throw new Error(random.error);
  }
  const categoryChanged = String(test.category) !== String(category);
  Object.assign(test, { title, description, category, durationMinutes });
  if (req.body.totalMarks !== undefined && req.body.totalMarks !== null) test.totalMarks = req.body.totalMarks;
  if (schedule.value) Object.assign(test, schedule.value);
  Object.assign(test, random.value);
  const sections = await applySections(test, req.body);
  if (sections.error) {
    res.status(400);
    throw new Error(sections.error);
  }
  if (!sectionRules.hasSections(test) && !(Number(test.totalMarks) >= 1)) {
    res.status(400);
    throw new Error('Total marks must be between 1 and 10000');
  }
  proctoringRules.apply(test, 'proctoring', rules.value); // only the exam rules that were sent are changed
  await applyMarksChanges(test, sections.marksChanges);
  await syncPlannedTotal(test);
  await test.save();
  // Test questions always belong to the same category as their test
  if (categoryChanged) await Question.updateMany({ test: test._id }, { category });
  res.json(test);
});

// @route DELETE /api/tests/:id   - SOFT DELETE: the test is archived, never removed.
// Its questions, every student attempt, the assignments (joins) and published results all stay in MongoDB, so students
// keep seeing their old results. A test that somebody is writing right now cannot be archived.
const archiveTest = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  if (test.archived === true) return res.json({ message: 'Test is already archived', archived: true });
  const running = await TestAttempt.countDocuments({ test: test._id, status: 'in_progress' });
  if (running > 0) {
    res.status(409);
    throw new Error(`${running} student${running > 1 ? 's are' : ' is'} writing this test right now. Archive it after the exam is over.`);
  }
  markArchived(test, req.user._id);
  await test.save({ validateBeforeSave: false });
  res.json({ message: 'Test archived. Its questions, attempts and results are kept and it can be restored.', archived: true });
});

// @route POST /api/tests/:id/restore   - brings an archived test back
const restoreTest = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  if (test.archived !== true) {
    res.status(409);
    throw new Error('This test is not archived');
  }
  markRestored(test);
  await test.save({ validateBeforeSave: false });
  res.json({ message: 'Test restored', archived: false });
});

// @route POST /api/tests/:id/publish
const publishTest = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  requireDraft(test, res);

  const problem = publishProblem(test, await getOrderedQuestions(test));
  if (problem) {
    res.status(400);
    throw new Error(problem);
  }
  // Atomic: only flips if it is still a draft
  const published = await Test.findOneAndUpdate(
    { _id: test._id, status: 'draft' },
    { status: 'published', publishedAt: new Date(), totalMarks: test.totalMarks },
    { new: true }
  );
  if (!published) {
    res.status(409);
    throw new Error('This test was already published');
  }
  res.json(published);
});

// @route POST /api/tests/:id/unpublish   (only while nobody has attempted it)
const unpublishTest = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  if (test.status !== 'published') {
    res.status(409);
    throw new Error('This test is not published');
  }
  if ((await TestAttempt.countDocuments({ test: test._id })) > 0) {
    res.status(409);
    throw new Error('Students have already attempted this test, so it cannot be unpublished');
  }
  test.status = 'draft';
  test.publishedAt = undefined;
  await test.save();
  res.json(test);
});

// @route POST /api/tests/:id/questions
const addQuestion = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  requireDraft(test, res);
  if (test.questions.length >= MAX_QUESTIONS) {
    res.status(400);
    throw new Error(`A test can have at most ${MAX_QUESTIONS} questions`);
  }

  const { data, error } = validateTestQuestion(req.body);
  if (error) {
    res.status(400);
    throw new Error(error);
  }

  const placed = resolveQuestionSection(test, req.body.section, data);
  if (placed.error) {
    res.status(400);
    throw new Error(placed.error);
  }
  const question = await Question.create({ ...data, section: placed.section, category: test.category, test: test._id });

  // Atomic push; if the test got published in the meantime, undo
  const r = await Test.updateOne({ _id: test._id, status: 'draft' }, { $push: { questions: question._id } });
  if (r.modifiedCount === 0) {
    await Question.deleteOne({ _id: question._id }, { rollback: true }); // undo of the question created a moment ago
    res.status(409);
    throw new Error('This test is published. Unpublish it before making changes.');
  }
  if (sectionRules.hasSections(test)) await refreshPlannedTotal(test._id);
  res.status(201).json(question);
});

// @route POST /api/tests/:id/import-pdf   Body: { data: <base64 of the PDF>, mcqMarks?, theoryMarks? }
// Reads the text of the PDF and finds the questions. NOTHING is saved here: the teacher checks the list first
// and then sends it to /questions/bulk.
const parsePdfQuestions = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  requireDraft(test, res);

  const b64 = typeof req.body.data === 'string' ? req.body.data.replace(/^data:[^,]*,/, '') : '';
  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length < 100 || buffer.slice(0, 5).toString() !== '%PDF-') {
    res.status(400);
    throw new Error('This file is not a PDF');
  }
  if (buffer.length > 10 * 1024 * 1024) {
    res.status(400);
    throw new Error('The PDF is larger than 10 MB');
  }

  let pdfParse;
  try {
    pdfParse = require('pdf-parse/lib/pdf-parse.js'); // the library's index.js runs a debug test file, this path does not
  } catch {
    res.status(500);
    throw new Error('PDF reading is not installed on the server. Run "npm install" in the backend folder and restart it.');
  }
  let parsed;
  try {
    parsed = await pdfParse(buffer);
  } catch {
    res.status(400);
    throw new Error('The PDF could not be read. It may be damaged or password protected.');
  }
  const text = (parsed.text || '').trim();
  if (text.length < 20) {
    res.status(422);
    throw new Error('No text found in this PDF. It looks like a scanned image. Please use a PDF with selectable text.');
  }

  const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) <= 1000 ? Number(v) : d);
  const { questions, notes } = parseQuestionsFromText(text, { mcqMarks: num(req.body.mcqMarks, 1), theoryMarks: num(req.body.theoryMarks, 5) });
  res.json({ pages: parsed.numpages, questions: questions.slice(0, MAX_QUESTIONS), notes: questions.length > MAX_QUESTIONS ? [...notes, `Only the first ${MAX_QUESTIONS} questions are shown (the limit of one test).`] : notes });
});

// @route POST /api/tests/:id/questions/bulk   Body: { questions: [...], setTotalMarks?: boolean }
// Adds the questions the teacher approved. All are checked first: if one is wrong, NOTHING is added.
const addQuestionsBulk = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  requireDraft(test, res);
  const list = Array.isArray(req.body.questions) ? req.body.questions : [];
  if (list.length === 0) {
    res.status(400);
    throw new Error('No questions to add');
  }
  if (test.questions.length + list.length > MAX_QUESTIONS) {
    res.status(400);
    throw new Error(`A test can have at most ${MAX_QUESTIONS} questions (it has ${test.questions.length} already)`);
  }
  const clean = [];
  for (let i = 0; i < list.length; i++) {
    const { data, error } = validateTestQuestion(list[i]);
    if (error) {
      res.status(400);
      throw new Error(`Question ${i + 1}: ${error}`);
    }
    // Questions of a sectioned test all go into the chosen section; their marks must equal the section's marks
    const placed = resolveQuestionSection(test, req.body.section, data);
    if (placed.error) {
      res.status(400);
      throw new Error(`Question ${i + 1}: ${placed.error}`);
    }
    clean.push({ ...data, section: placed.section });
  }

  const created = await Question.insertMany(clean.map((d) => ({ ...d, category: test.category, test: test._id })));
  const r = await Test.updateOne({ _id: test._id, status: 'draft' }, { $push: { questions: { $each: created.map((q) => q._id) } } });
  if (r.modifiedCount === 0) {
    await Question.deleteMany({ _id: { $in: created.map((q) => q._id) } }, { rollback: true }); // undo of the batch created a moment ago
    res.status(409);
    throw new Error('This test is published. Unpublish it before making changes.');
  }

  let totalMarks = test.totalMarks;
  if (sectionRules.hasSections(test)) {
    totalMarks = await refreshPlannedTotal(test._id);
  } else if (req.body.setTotalMarks !== false) {
    const all = await Question.find({ test: test._id, ...ACTIVE }).select('marks');
    totalMarks = round2(all.reduce((s, q) => s + q.marks, 0));
    await Test.updateOne({ _id: test._id }, { $set: { totalMarks } });
  }
  res.status(201).json({ added: created.length, totalMarks });
});

// @route PUT /api/tests/:id/questions/:qid
const updateQuestion = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  requireDraft(test, res);

  const question = await Question.findOne({ _id: req.params.qid, test: test._id, ...ACTIVE });
  if (!question) {
    res.status(404);
    throw new Error('Question not found in this test');
  }
  if (req.body.type !== question.type) {
    res.status(400);
    throw new Error('The question type cannot be changed. Delete it and add a new question instead.');
  }

  const { data, error } = validateTestQuestion(req.body);
  if (error) {
    res.status(400);
    throw new Error(error);
  }
  const placed = resolveQuestionSection(test, req.body.section, data);
  if (placed.error) {
    res.status(400);
    throw new Error(placed.error);
  }
  question.set({ ...data, section: placed.section });
  await question.save();
  if (sectionRules.hasSections(test)) await refreshPlannedTotal(test._id);
  res.json(question);
});

// @route DELETE /api/tests/:id/questions/:qid
const deleteQuestion = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  requireDraft(test, res);

  // Soft delete: the question leaves the test's list but stays in MongoDB (attempts that already used it still read it)
  const question = await Question.findOne({ _id: req.params.qid, test: test._id, ...ACTIVE });
  if (!question) {
    res.status(404);
    throw new Error('Question not found in this test');
  }
  markArchived(question, req.user._id);
  await question.save({ validateBeforeSave: false });
  await Test.updateOne({ _id: test._id }, { $pull: { questions: question._id } });
  if (sectionRules.hasSections(test)) await refreshPlannedTotal(test._id);
  res.json({ message: 'Question removed from the test (archived, not erased)' });
});

// @route PUT /api/tests/:id/reorder   Body: { order: [questionId, ...] }  (must contain every question once)
const reorderQuestions = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  requireDraft(test, res);

  const current = test.questions.map(String);
  const next = req.body.order.map(String);
  const sameSet =
    next.length === current.length &&
    new Set(next).size === next.length &&
    next.every((id) => current.includes(id));
  if (!sameSet) {
    res.status(400);
    throw new Error('The new order must contain every question of the test exactly once');
  }

  await Test.updateOne({ _id: test._id, status: 'draft' }, { questions: next });
  res.json({ message: 'Order saved', order: next });
});

// @route GET /api/tests/execution-status   - is Piston switched on, reachable, and are the languages installed?
const getExecutionStatus = asyncHandler(async (req, res) => {
  res.json(await executor.getStatus());
});

// @route POST /api/tests/attempts/:attemptId/evaluate-code
// Re-evaluates coding answers that stayed "pending" because the execution service was unavailable.
const evaluateAttemptCode = asyncHandler(async (req, res) => {
  await requireAttemptAccess(req.params.attemptId, req, res);
  const out = await attemptService.reevaluatePendingCode(req.params.attemptId);
  if (!out.started) {
    res.status(409);
    throw new Error(out.reason);
  }
  res.status(202).json({ message: 'Evaluation started. Refresh in a few moments to see the marks.' });
});

// @route GET /api/tests/:id/attempts?state=needs_marking|evaluated|in_progress|evaluating
const listTestAttempts = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  res.json(await evaluation.listAttempts(test._id, req.query.state));
});

// @route GET /api/tests/attempts/:attemptId   - one attempt in full (admin only: correct answers, guidelines, code)
const getAttemptForMarking = asyncHandler(async (req, res) => {
  await requireAttemptAccess(req.params.attemptId, req, res);
  const view = await evaluation.adminAttemptView(req.params.attemptId);
  if (!view) {
    res.status(404);
    throw new Error('Attempt not found');
  }
  res.json(view);
});

// @route PUT /api/tests/attempts/:attemptId/answers/:questionId/grade   Body: { marks, feedback? }
const gradeAttemptAnswer = asyncHandler(async (req, res) => {
  await requireAttemptAccess(req.params.attemptId, req, res);
  const { marks, feedback } = req.body;
  const out = await evaluation.gradeAnswer(req.params.attemptId, req.params.questionId, { marks, feedback: (feedback || '').trim() }, req.user._id);
  if (out.error) {
    res.status(out.status || 400);
    throw new Error(out.error);
  }
  res.json(await evaluation.adminAttemptView(req.params.attemptId));
});

// @route PUT /api/tests/:id/schedule   Body: { startsAt, endsAt }
// Works on published tests too (e.g. to extend the end time). Students already inside keep their own timer,
// but are always cut off at the (new) end time.
const updateSchedule = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  const schedule = readSchedule(req.body, test.durationMinutes, { allowPast: test.status === 'draft' });
  if (schedule.error || !schedule.value) {
    res.status(400);
    throw new Error(schedule.error || 'Set both the exam start time and the exam end time');
  }
  Object.assign(test, schedule.value);
  await test.save();
  // Running attempts must never outlive the (new) end time
  await TestAttempt.updateMany(
    { test: test._id, status: 'in_progress', expiresAt: { $gt: test.endsAt } },
    { $set: { expiresAt: test.endsAt } }
  );
  res.json(test);
});

// @route POST /api/tests/:id/code/regenerate   - new code for this test (use it if the code leaked). The old code stops working;
// students who already joined stay joined.
const regenerateCode = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  for (let i = 0; i < 8; i++) {
    try {
      test.code = generateTestCode();
      await test.save();
      return res.json({ code: test.code, codeText: formatTestCode(test.code) });
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  res.status(500);
  throw new Error('Could not create a unique test code, please try again');
});

// @route POST /api/tests/:id/results/publish   - students can now see their marks
const publishResults = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  if (test.status !== 'published') {
    res.status(409);
    throw new Error('Publish the test first');
  }
  // Running attempts are finalized if their time is over; anything still running blocks the release
  const running = await TestAttempt.find({ test: test._id, status: 'in_progress' }).select('status expiresAt');
  for (const a of running) await attemptService.finalizeIfExpired(a);
  const stillRunning = await TestAttempt.countDocuments({ test: test._id, status: 'in_progress' });
  if (stillRunning > 0) {
    res.status(409);
    throw new Error(`${stillRunning} student${stillRunning > 1 ? 's are' : ' is'} still writing the exam. Publish the results after they finish.`);
  }
  const notMarked = await TestAttempt.countDocuments({ test: test._id, status: { $ne: 'evaluated' } });
  test.resultsPublished = true;
  test.resultsPublishedAt = new Date();
  await test.save();
  res.json({ resultsPublished: true, resultsPublishedAt: test.resultsPublishedAt, notFullyMarked: notMarked });
});

// @route POST /api/tests/:id/results/unpublish   - hide the marks from students again
const unpublishResults = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  test.resultsPublished = false;
  test.resultsPublishedAt = undefined;
  await test.save();
  res.json({ resultsPublished: false });
});

// @route GET /api/tests/:id/live   - live monitor: who is writing the exam right now and how far they are
const getLiveMonitor = asyncHandler(async (req, res) => {
  const test = await findTest(req.params.id, res, req.user);
  res.json(await evaluation.liveMonitor(test));
});

// A teacher may only open / mark / re-evaluate attempts of his own tests
const requireAttemptAccess = async (attemptId, req, res) => {
  const attempt = await TestAttempt.findById(attemptId).select('test');
  const test = attempt && (await Test.findById(attempt.test).select('createdBy'));
  if (!attempt || !test || !ownsTest(req.user, test)) {
    res.status(404);
    throw new Error('Attempt not found');
  }
};

// @route PUT /api/tests/attempts/:attemptId/tab-limit   Body: { maxTabSwitches }
// The teacher gives ONE student more (or fewer) tab switches while the exam is running. 0 = never auto-submit.
const setTabLimit = asyncHandler(async (req, res) => {
  await requireAttemptAccess(req.params.attemptId, req, res);
  const v = req.body.maxTabSwitches;
  if (!Number.isInteger(v) || v < 0 || v > proctoringRules.MAX_LIMIT) {
    res.status(400);
    throw new Error(`Tab-switch limit must be a whole number from 0 to ${proctoringRules.MAX_LIMIT}`);
  }
  const r = await TestAttempt.updateOne({ _id: req.params.attemptId, status: 'in_progress' }, { $set: { 'proctoring.maxTabSwitches': v } });
  if (r.matchedCount === 0) {
    res.status(409);
    throw new Error('This student is not writing the exam any more');
  }
  res.json({ maxTabSwitches: v });
});

// @route POST /api/tests/attempts/:attemptId/resume   Body: { extraAllowance?, extraMinutes? }
// The teacher re-opens an attempt that the server submitted automatically (too many tab switches / full-screen exits,
// or time up). The answers stay. The student continues with the time that was left (+ extra minutes), and gets
// `extraAllowance` more tab switches (or full-screen exits) on top of what he already used.
const resumeAttempt = asyncHandler(async (req, res) => {
  await requireAttemptAccess(req.params.attemptId, req, res);
  const attempt = await TestAttempt.findById(req.params.attemptId);
  const test = await Test.findById(attempt.test).select('resultsPublished');

  if (!attempt.autoSubmitted || attempt.status === 'in_progress') {
    res.status(409);
    throw new Error('Only an exam that was submitted automatically can be resumed');
  }
  if (test.resultsPublished === true) {
    res.status(409);
    throw new Error('Results of this test are published. Hide the results first, then resume the exam.');
  }
  const intOr = (v, d) => (v === undefined || v === null || v === '' ? d : Number(v));
  const extraAllowance = intOr(req.body.extraAllowance, 3);
  const extraMinutes = intOr(req.body.extraMinutes, 0);
  if (!Number.isInteger(extraAllowance) || extraAllowance < 0 || extraAllowance > 50 || !Number.isInteger(extraMinutes) || extraMinutes < 0 || extraMinutes > 240) {
    res.status(400);
    throw new Error('Extra tab switches must be 0 to 50 and extra minutes 0 to 240 (whole numbers)');
  }

  // time left when the exam was ended + extra minutes (a time-up exam has nothing left, so it needs extra minutes)
  const leftMs = Math.max(0, new Date(attempt.expiresAt).getTime() - new Date(attempt.submittedAt || attempt.expiresAt).getTime());
  const newMs = leftMs + extraMinutes * 60000;
  if (newMs < 60000) {
    res.status(400);
    throw new Error('No time was left for this student. Give at least 1 extra minute.');
  }

  const reason = attempt.autoSubmitReason || 'time';
  const set = {
    status: 'in_progress', expiresAt: new Date(Date.now() + newMs), lastActivityAt: new Date(),
    autoSubmitted: false, graded: false, autoMarks: 0, manualMarks: 0, pendingMarks: 0, finalMarks: null, percentage: null,
    revision: (attempt.revision || 0) + 1,
  };
  const unset = { submittedAt: '', autoSubmitReason: '', gradedAt: '', gradingStartedAt: '' };
  if (reason === 'tab_switches') set['proctoring.maxTabSwitches'] = attempt.tabSwitches + Math.max(1, extraAllowance);
  if (reason === 'fullscreen_exits') set['proctoring.maxFullscreenExits'] = attempt.fullscreenExits + Math.max(1, extraAllowance);

  // marks given at the automatic submit are cleared: everything is graded again when the student submits again
  attempt.answers.forEach((a, i) => {
    const has = a.type === 'mcq' ? a.selectedOption !== null && a.selectedOption !== undefined : a.type === 'theory' ? (a.theoryText || '').trim() : (a.code || '').trim();
    set[`answers.${i}.status`] = has ? 'answered' : 'unanswered';
    set[`answers.${i}.isCorrect`] = null;
    set[`answers.${i}.marksAwarded`] = 0;
    set[`answers.${i}.feedback`] = '';
    unset[`answers.${i}.gradedBy`] = '';
    unset[`answers.${i}.gradedAt`] = '';
    unset[`answers.${i}.gradedById`] = '';
    unset[`answers.${i}.evaluatingSince`] = '';
  });

  try {
    const r = await TestAttempt.updateOne({ _id: attempt._id, status: { $ne: 'in_progress' }, autoSubmitted: true }, { $set: set, $unset: unset });
    if (r.matchedCount === 0) {
      res.status(409);
      throw new Error('This exam was already resumed');
    }
  } catch (err) {
    if (err.code === 11000) {
      res.status(409);
      throw new Error('This student is writing another exam right now. Resume this one after he finishes it.');
    }
    throw err;
  }
  res.json({ resumed: true, expiresAt: set.expiresAt });
});

// @route GET /api/tests/proctoring-defaults   - the standard exam rules and Terms & Conditions (for the admin forms)
const getProctoringDefaults = asyncHandler(async (req, res) => {
  res.json({ ...proctoringRules.DEFAULTS, maxLimit: proctoringRules.MAX_LIMIT, standardTerms: proctoringRules.DEFAULT_TERMS });
});

module.exports = {
  getProctoringDefaults, listTestAttempts, getAttemptForMarking, gradeAttemptAnswer,
  getExecutionStatus, evaluateAttemptCode,
  regenerateCode, resumeAttempt, setTabLimit, updateSchedule, publishResults, unpublishResults, getLiveMonitor,
  getTests, getTestById, createTest, updateTest, archiveTest, restoreTest, publishTest, unpublishTest,
  parsePdfQuestions, addQuestionsBulk, addQuestion, updateQuestion, deleteQuestion, reorderQuestions,
};
