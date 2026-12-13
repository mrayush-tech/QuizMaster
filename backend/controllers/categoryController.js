const Category = require('../models/Category');
const Question = require('../models/Question');
const asyncHandler = require('../utils/asyncHandler');
const proctoringRules = require('../utils/proctoring');
const { ACTIVE, markArchived, markRestored } = require('../utils/archive');

// @route GET /api/categories   (any logged-in user)
// Returns every category with the number of questions it has
const getCategories = asyncHandler(async (req, res) => {
  // ?archived=true (teachers and admins only) lists the archived subjects instead
  const archivedView = req.query.archived === 'true' && ['admin', 'teacher'].includes(req.user.role);
  const categories = await Category.find(archivedView ? { archived: true } : ACTIVE).sort({ name: 1 }).lean();
  const counts = await Question.aggregate([
    { $match: { test: null, archived: { $ne: true } } }, // only question-bank questions, not questions inside tests
    { $group: { _id: '$category', count: { $sum: 1 } } },
  ]);

  const countMap = {};
  counts.forEach((c) => (countMap[c._id.toString()] = c.count));

  res.json(categories.map((c) => ({ ...c, quizSettings: proctoringRules.effective(c.quizSettings), questionCount: countMap[c._id.toString()] || 0 })));
});

// @route POST /api/categories   (admin)
const createCategory = asyncHandler(async (req, res) => {
  const { name, description } = req.body;
  const rules = proctoringRules.validate(req.body.quizSettings);
  if (rules.error) {
    res.status(400);
    throw new Error(rules.error);
  }
  const sameName = await Category.findOne({ name: String(name).trim() }).select('archived');
  if (sameName && sameName.archived === true) {
    res.status(409);
    throw new Error('A subject with this name is archived. Ask the administrator to restore it instead of creating it again.');
  }
  const category = await Category.create({ name, description, ...(rules.value ? { quizSettings: rules.value } : {}) });
  res.status(201).json(category);
});

// @route PUT /api/categories/:id   (admin)
const updateCategory = asyncHandler(async (req, res) => {
  const category = await Category.findById(req.params.id);
  if (!category) {
    res.status(404);
    throw new Error('Category not found');
  }
  const rules = proctoringRules.validate(req.body.quizSettings);
  if (rules.error) {
    res.status(400);
    throw new Error(rules.error);
  }
  category.name = req.body.name;
  category.description = req.body.description ?? category.description;
  proctoringRules.apply(category, 'quizSettings', rules.value); // only the rules that were sent are changed
  await category.save();
  res.json(category);
});

// @route DELETE /api/categories/:id   (admin)  - SOFT DELETE: the subject is archived, never removed.
// Its questions, tests, attempts and student results all stay in MongoDB (old results keep showing the subject name).
const deleteCategory = asyncHandler(async (req, res) => {
  const category = await Category.findById(req.params.id);
  if (!category) {
    res.status(404);
    throw new Error('Category not found');
  }
  markArchived(category, req.user._id);
  await category.save({ validateBeforeSave: false });
  res.json({ message: 'Category archived. Its questions, tests and results are kept and it can be restored.', archived: true });
});

// @route POST /api/categories/:id/restore   (admin)
const restoreCategory = asyncHandler(async (req, res) => {
  const category = await Category.findById(req.params.id);
  if (!category || category.archived !== true) {
    res.status(404);
    throw new Error('Archived category not found');
  }
  markRestored(category);
  await category.save({ validateBeforeSave: false });
  res.json({ message: 'Category restored', archived: false });
});

module.exports = { getCategories, createCategory, updateCategory, deleteCategory, restoreCategory };
