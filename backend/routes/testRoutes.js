const express = require('express');
const { body, param } = require('express-validator');
const c = require('../controllers/testController');
const { protect, authorize } = require('../middleware/authMiddleware');
const validate = require('../middleware/validate');

const router = express.Router();

const testRules = [
  body('title').isString().trim().isLength({ min: 3, max: 150 }).withMessage('Title must be 3 to 150 characters'),
  body('description').optional({ nullable: true }).isString().trim().isLength({ max: 1000 })
    .withMessage('Description must be at most 1000 characters'),
  body('category').isMongoId().withMessage('A valid category is required'),
  body('durationMinutes').isInt({ min: 1, max: 600 }).withMessage('Duration must be 1 to 600 minutes').toInt(),
  // optional when the test has sections: then the server calculates the total (checked in the controller)
  body('totalMarks').optional({ nullable: true }).isFloat({ min: 1, max: 10000 }).withMessage('Total marks must be between 1 and 10000').toFloat(),
  // sections (optional; every field is checked in detail in utils/sections.js)
  body('sections').optional({ nullable: true }).isArray({ max: 10 }).withMessage('Sections must be a list of at most 10 sections'),
  // random paper (optional, two separate switches; checked in detail in the controller)
  body('randomOrder').optional({ nullable: true }).isBoolean().withMessage('Random order must be on or off'),
  body('randomSelection').optional({ nullable: true }).isObject().withMessage('Random selection must be an object'),
  // exam rules (optional; checked in detail in utils/proctoring.js)
  body('proctoring').optional({ nullable: true }).isObject().withMessage('Exam rules must be an object'),
  // exam window (both together; checked in detail in the controller)
  body('startsAt').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Exam start time is not valid'),
  body('endsAt').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Exam end time is not valid'),
];

// TEACHERS create and manage tests (own tests only). ADMINS can only LOOK (every test, attempt and live view):
// they never add or change tests, questions, marks or results.
router.use(protect);
const staff = authorize('teacher', 'admin');   // read-only routes
const teacher = authorize('teacher');          // everything that changes something

router.get('/execution-status', staff, c.getExecutionStatus);
router.get('/proctoring-defaults', staff, c.getProctoringDefaults);

// ----- marking attempts (admin only) -----
const markRules = [
  param('attemptId').isMongoId().withMessage('Invalid attempt id'),
  param('questionId').isMongoId().withMessage('Invalid question id'),
  body('marks')
    .custom((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && Math.round(v * 100) / 100 === v)
    .withMessage('Marks must be a number, 0 or more, with at most 2 decimals'),
  body('feedback').optional({ nullable: true }).isString().withMessage('Feedback must be text').isLength({ max: 2000 }).withMessage('Feedback must be at most 2000 characters'),
];
router.put('/attempts/:attemptId/tab-limit', teacher, param('attemptId').isMongoId().withMessage('Invalid attempt id'), body('maxTabSwitches').isInt({ min: 0, max: 50 }).withMessage('Tab-switch limit must be 0 to 50').toInt(), validate, c.setTabLimit);
router.post('/attempts/:attemptId/resume', teacher, param('attemptId').isMongoId().withMessage('Invalid attempt id'), validate, c.resumeAttempt);
router.get('/attempts/:attemptId', staff, param('attemptId').isMongoId().withMessage('Invalid attempt id'), validate, c.getAttemptForMarking);
router.put('/attempts/:attemptId/answers/:questionId/grade', teacher, markRules, validate, c.gradeAttemptAnswer);
router.get('/:id/attempts', staff, param('id').isMongoId().withMessage('Invalid test id'), validate, c.listTestAttempts);
router.post('/attempts/:attemptId/evaluate-code', teacher, c.evaluateAttemptCode);
router.get('/', staff, c.getTests);
router.post('/', teacher, testRules, validate, c.createTest);
router.get('/:id', staff, c.getTestById);
router.put('/:id', teacher, testRules, validate, c.updateTest);
router.delete('/:id', teacher, param('id').isMongoId().withMessage('Invalid test id'), validate, c.archiveTest);   // soft delete (archive)
router.post('/:id/restore', teacher, param('id').isMongoId().withMessage('Invalid test id'), validate, c.restoreTest);

router.put('/:id/schedule', teacher, param('id').isMongoId().withMessage('Invalid test id'), body('startsAt').isISO8601().withMessage('Exam start time is not valid'), body('endsAt').isISO8601().withMessage('Exam end time is not valid'), validate, c.updateSchedule);
router.get('/:id/live', staff, param('id').isMongoId().withMessage('Invalid test id'), validate, c.getLiveMonitor);
router.post('/:id/code/regenerate', teacher, param('id').isMongoId().withMessage('Invalid test id'), validate, c.regenerateCode);
router.post('/:id/results/publish', teacher, param('id').isMongoId().withMessage('Invalid test id'), validate, c.publishResults);
router.post('/:id/results/unpublish', teacher, param('id').isMongoId().withMessage('Invalid test id'), validate, c.unpublishResults);

router.post('/:id/publish', teacher, c.publishTest);
router.post('/:id/unpublish', teacher, c.unpublishTest);

router.put(
  '/:id/reorder',
  teacher,
  [body('order').isArray({ min: 1 }).withMessage('Order is required'), body('order.*').isMongoId().withMessage('Invalid question id')],
  validate,
  c.reorderQuestions
);

// Question body (MCQ / coding / theory) is validated inside utils/validateTestQuestion.js
router.post('/:id/import-pdf', teacher, param('id').isMongoId().withMessage('Invalid test id'), validate, c.parsePdfQuestions);
router.post('/:id/questions/bulk', teacher, param('id').isMongoId().withMessage('Invalid test id'), validate, c.addQuestionsBulk);
router.post('/:id/questions', teacher, c.addQuestion);
router.put('/:id/questions/:qid', teacher, c.updateQuestion);
router.delete('/:id/questions/:qid', teacher, c.deleteQuestion);

module.exports = router;
