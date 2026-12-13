const express = require('express');
const { body } = require('express-validator');
const {
  getQuestions, getQuestionById, createQuestion, updateQuestion, deleteQuestion, restoreQuestion,
} = require('../controllers/questionController');
const { protect, authorize } = require('../middleware/authMiddleware');
const validate = require('../middleware/validate');

const router = express.Router();

const questionRules = [
  body('category').isMongoId().withMessage('A valid category is required'),
  body('questionText').trim().isLength({ min: 5 }).withMessage('Question must be at least 5 characters'),
  body('options').isArray({ min: 4, max: 4 }).withMessage('Exactly 4 options are required'),
  body('options.*').trim().notEmpty().withMessage('Options cannot be empty'),
  body('correctAnswer').isInt({ min: 0, max: 3 }).withMessage('Correct answer must be a number from 0 to 3'),
];

// Students must never reach correct answers here. Teachers add and change questions; admins can only look.
router.use(protect, authorize('teacher', 'admin'));

router.get('/', getQuestions);
router.get('/:id', getQuestionById);
router.post('/', authorize('teacher'), questionRules, validate, createQuestion);
router.put('/:id', authorize('teacher'), questionRules, validate, updateQuestion);
router.delete('/:id', authorize('teacher'), deleteQuestion);   // soft delete (archive)
router.post('/:id/restore', authorize('teacher'), restoreQuestion);

module.exports = router;
