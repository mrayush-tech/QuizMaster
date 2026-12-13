const Question = require('../models/Question');
const Category = require('../models/Category');
const asyncHandler = require('../utils/asyncHandler');
const { markArchived, markRestored } = require('../utils/archive');

// All routes here are ADMIN only (see routes/questionRoutes.js),
// so returning correctAnswer is safe.

// @route GET /api/questions?category=<id>
const getQuestions = asyncHandler(async (req, res) => {
  // ?archived=true lists the archived questions instead
  const state = req.query.archived === 'true' ? { archived: true } : { archived: { $ne: true } };
  const filter = req.query.category ? { category: req.query.category, test: null, ...state } : { test: null, ...state };
  const questions = await Question.find(filter)
    .populate('category', 'name')
    .sort({ createdAt: -1 });
  res.json(questions);
});

// @route GET /api/questions/:id
const getQuestionById = asyncHandler(async (req, res) => {
  const question = await Question.findOne({ _id: req.params.id, test: null }).populate('category', 'name');
  if (!question) {
    res.status(404);
    throw new Error('Question not found');
  }
  res.json(question);
});

// @route POST /api/questions
const createQuestion = asyncHandler(async (req, res) => {
  const { category, questionText, options, correctAnswer } = req.body;

  if (!(await Category.exists({ _id: category, archived: { $ne: true } }))) {
    res.status(404);
    throw new Error('Category not found');
  }

  const question = await Question.create({ category, questionText, options, correctAnswer });
  res.status(201).json(question);
});

// @route PUT /api/questions/:id
const updateQuestion = asyncHandler(async (req, res) => {
  const question = await Question.findOne({ _id: req.params.id, test: null, archived: { $ne: true } });
  if (!question) {
    res.status(404);
    throw new Error('Question not found');
  }

  const { category, questionText, options, correctAnswer } = req.body;
  if (!(await Category.exists({ _id: category, archived: { $ne: true } }))) {
    res.status(404);
    throw new Error('Category not found');
  }

  question.category = category;
  question.questionText = questionText;
  question.options = options;
  question.correctAnswer = correctAnswer;
  await question.save();
  res.json(question);
});

// @route DELETE /api/questions/:id   - SOFT DELETE: the question is archived, never removed
const deleteQuestion = asyncHandler(async (req, res) => {
  const question = await Question.findOne({ _id: req.params.id, test: null });
  if (!question) {
    res.status(404);
    throw new Error('Question not found');
  }
  markArchived(question, req.user._id);
  await question.save({ validateBeforeSave: false });
  res.json({ message: 'Question archived. It can be restored.', archived: true });
});

// @route POST /api/questions/:id/restore
const restoreQuestion = asyncHandler(async (req, res) => {
  const question = await Question.findOne({ _id: req.params.id, test: null, archived: true });
  if (!question) {
    res.status(404);
    throw new Error('Archived question not found');
  }
  markRestored(question);
  await question.save({ validateBeforeSave: false });
  res.json({ message: 'Question restored', archived: false });
});

module.exports = { getQuestions, getQuestionById, createQuestion, updateQuestion, deleteQuestion, restoreQuestion };
