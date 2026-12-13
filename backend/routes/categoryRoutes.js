const express = require('express');
const { body } = require('express-validator');
const {
  getCategories, createCategory, updateCategory, deleteCategory, restoreCategory,
} = require('../controllers/categoryController');
const { protect, authorize } = require('../middleware/authMiddleware');
const validate = require('../middleware/validate');

const router = express.Router();

const categoryRules = [
  body('name').trim().notEmpty().withMessage('Category name is required')
    .isLength({ max: 50 }).withMessage('Category name must be at most 50 characters'),
  body('description').optional().trim().isLength({ max: 200 })
    .withMessage('Description must be at most 200 characters'),
  body('quizSettings').optional({ nullable: true }).isObject().withMessage('Quiz rules must be an object'),
];

router.use(protect); // every route below needs login

router.get('/', getCategories);                                                   // student + admin
router.post('/', authorize('admin', 'teacher'), categoryRules, validate, createCategory);    // admin + teacher (a teacher needs a subject to create a test)
router.put('/:id', authorize('admin'), categoryRules, validate, updateCategory);  // admin
router.delete('/:id', authorize('admin'), deleteCategory);                        // admin: soft delete (archive)
router.post('/:id/restore', authorize('admin'), restoreCategory);                 // admin

module.exports = router;
