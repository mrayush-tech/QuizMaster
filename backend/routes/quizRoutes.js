const express = require('express');
const { body } = require('express-validator');
const { getQuizInfo, startQuiz, submitQuiz } = require('../controllers/quizController');
const { protect, authorize } = require('../middleware/authMiddleware');
const validate = require('../middleware/validate');

const router = express.Router();

router.use(protect, authorize('student'));

router.get('/:categoryId/info', getQuizInfo);
router.get('/:categoryId/start', startQuiz);

router.post(
  '/:categoryId/submit',
  [
    body('answers').isArray({ min: 1 }).withMessage('Answers are required'),
    body('answers.*.questionId').isMongoId().withMessage('Invalid question id'),
    body('proctoring').optional({ nullable: true }).isObject().withMessage('Invalid exam report'),
    body('answers.*.selectedOption')
      .optional({ nullable: true })
      .isInt({ min: 0, max: 3 }).withMessage('Selected option must be 0 to 3'),
  ],
  validate,
  submitQuiz
);

module.exports = router;
