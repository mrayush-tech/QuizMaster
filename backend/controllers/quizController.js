const Category = require('../models/Category');
const Question = require('../models/Question');
const Result = require('../models/Result');
const asyncHandler = require('../utils/asyncHandler');
const proctoringRules = require('../utils/proctoring');

const QUIZ_SIZE = () => Number(process.env.QUIZ_SIZE) || 10;

// Fisher-Yates shuffle
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const rulesOf = (category) => {
  const e = proctoringRules.effective(category.quizSettings);
  return { requireFullscreen: e.requireFullscreen, maxTabSwitches: e.maxTabSwitches, maxFullscreenExits: e.maxFullscreenExits };
};
const clampCount = (v) => (Number.isInteger(v) && v >= 0 ? Math.min(v, 1000) : 0);

// @route GET /api/quiz/:categoryId/info   (student)
// What the "before you start" screen needs: the admin's rules and Terms & Conditions. Does not start anything.
const getQuizInfo = asyncHandler(async (req, res) => {
  const category = await Category.findOne({ _id: req.params.categoryId, archived: { $ne: true } });
  if (!category) {
    res.status(404);
    throw new Error('Category not found');
  }
  const available = await Question.countDocuments({ category: category._id, test: null, archived: { $ne: true } });
  if (available === 0) {
    res.status(404);
    throw new Error('No questions available in this category yet');
  }
  res.json({
    category: { _id: category._id, name: category.name },
    totalQuestions: Math.min(QUIZ_SIZE(), available),
    proctoring: { ...rulesOf(category), terms: proctoringRules.effective(category.quizSettings).terms },
  });
});

// @route GET /api/quiz/:categoryId/start   (student)
// Sends random questions WITHOUT the correctAnswer field.
const startQuiz = asyncHandler(async (req, res) => {
  const category = await Category.findOne({ _id: req.params.categoryId, archived: { $ne: true } });
  if (!category) {
    res.status(404);
    throw new Error('Category not found');
  }

  // '-correctAnswer' removes the answer from the database result itself
  const all = await Question.find({ category: category._id, test: null, archived: { $ne: true } }).select('-correctAnswer -__v');
  if (all.length === 0) {
    res.status(404);
    throw new Error('No questions available in this category yet');
  }

  const questions = shuffle(all).slice(0, QUIZ_SIZE());
  res.json({
    category: { _id: category._id, name: category.name },
    totalQuestions: questions.length,
    proctoring: rulesOf(category),
    questions,
  });
});

// @route POST /api/quiz/:categoryId/submit   (student)
// Body: { answers: [ { questionId, selectedOption } ] }
// The SERVER compares answers and calculates the score. The client never sends a score.
const submitQuiz = asyncHandler(async (req, res) => {
  const category = await Category.findById(req.params.categoryId);
  if (!category) {
    res.status(404);
    throw new Error('Category not found');
  }

  const { answers } = req.body;
  const report = req.body.proctoring && typeof req.body.proctoring === 'object' ? req.body.proctoring : {};

  // Remove duplicate question ids (a student cannot answer the same question twice)
  const submitted = new Map();
  answers.forEach((a) => submitted.set(String(a.questionId), a.selectedOption ?? null));

  // A quiz always has min(QUIZ_SIZE, questions in category) questions.
  // Requiring all of them stops a student from submitting just a few answers.
  const available = await Question.countDocuments({ category: category._id, test: null, archived: { $ne: true } });
  const expected = Math.min(QUIZ_SIZE(), available);
  if (submitted.size !== expected) {
    res.status(400);
    throw new Error(`Invalid submission: expected answers for ${expected} questions`);
  }

  // Load the real questions from the DB (with correct answers) - only from this category
  const questions = await Question.find({
    _id: { $in: [...submitted.keys()] },
    category: category._id,
    test: null,
  });
  if (questions.length !== expected) {
    res.status(400);
    throw new Error('Invalid submission: some questions do not belong to this quiz');
  }

  let score = 0;
  const checked = questions.map((q) => {
    const selected = submitted.get(q._id.toString());
    const isCorrect = selected !== null && selected === q.correctAnswer;
    if (isCorrect) score++;
    return {
      question: q._id,
      questionText: q.questionText,
      options: q.options,
      selectedOption: selected,
      correctAnswer: q.correctAnswer,
      isCorrect,
    };
  });

  const percentage = Math.round((score / expected) * 10000) / 100;

  const result = await Result.create({
    student: req.user._id,
    category: category._id,
    totalQuestions: expected,
    score,
    percentage,
    answers: checked,
    // What the browser reported about tab switches / full-screen (the quiz has no server session, so it is not tamper-proof)
    proctoring: {
      tabSwitches: clampCount(report.tabSwitches),
      fullscreenExits: clampCount(report.fullscreenExits),
      autoSubmitted: report.autoSubmitted === true,
      ...(report.termsAccepted === true ? { termsAcceptedAt: new Date() } : {}),
    },
  });

  // Correct answers are revealed only now, AFTER the result is saved
  res.status(201).json({
    _id: result._id,
    category: { _id: category._id, name: category.name },
    totalQuestions: expected,
    score,
    percentage,
    answers: checked,
  });
});

module.exports = { getQuizInfo, startQuiz, submitQuiz };
