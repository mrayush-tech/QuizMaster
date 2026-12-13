const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param } = require('express-validator');
const c = require('../controllers/attemptController');
const { protect, authorize } = require('../middleware/authMiddleware');
const validate = require('../middleware/validate');

const router = express.Router();

// Per-student limits (keyed by user id, not IP)
const byUser = (req) => String(req.user._id);
const startLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, keyGenerator: byUser, message: { message: 'Too many requests. Please slow down.' } });
const saveLimiter = rateLimit({ windowMs: 60 * 1000, max: 300, keyGenerator: byUser, message: { message: 'Too many requests. Please slow down.' } });

// Guessing codes is slowed down: 15 tries per 10 minutes per student
const joinLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 15, keyGenerator: byUser, message: { message: 'Too many wrong codes. Please wait a few minutes and try again.' } });

// Code execution is expensive: tighter per-student limits
const runLimiter = rateLimit({ windowMs: 60 * 1000, max: 10, keyGenerator: byUser, message: { message: 'Too many Run Code requests. Please wait a minute.' } });
const submitCodeLimiter = rateLimit({ windowMs: 60 * 1000, max: 6, keyGenerator: byUser, message: { message: 'Too many code submissions. Please wait a minute.' } });

router.use(protect, authorize('student'));

// NOTE: fixed paths must come before '/:id'
router.get('/available-tests', c.getAvailableTests);
router.post('/join', joinLimiter, body('code').trim().notEmpty().withMessage('Enter the test code').isLength({ max: 30 }), validate, c.joinTest);
router.get('/my', c.getMyAttempts);
router.get('/my-results', c.getMyTestResults);
router.get('/code-runner', c.getCodeRunnerStatus);
router.get('/tests/:testId', param('testId').isMongoId().withMessage('Invalid test id'), validate, c.getTestInfo);
router.post('/start', startLimiter, body('testId').isMongoId().withMessage('A valid test is required'), validate, c.startAttempt);

router.get('/:id', param('id').isMongoId().withMessage('Invalid attempt id'), validate, c.getAttempt);
router.put(
  '/:id/answers/:questionId',
  saveLimiter,
  [param('id').isMongoId().withMessage('Invalid attempt id'), param('questionId').isMongoId().withMessage('Invalid question id')],
  validate,
  c.saveAnswer
);
const ids = [param('id').isMongoId().withMessage('Invalid attempt id'), param('questionId').isMongoId().withMessage('Invalid question id')];
router.post('/:id/questions/:questionId/run', runLimiter, ids, validate, c.runCode);
router.post('/:id/questions/:questionId/submit-code', submitCodeLimiter, ids, validate, c.submitCode);
router.post('/:id/violations', saveLimiter, [param('id').isMongoId().withMessage('Invalid attempt id'), body('type').isIn(['tab_switch', 'window_blur', 'fullscreen_exit']).withMessage('Unknown event type')], validate, c.reportViolation);
router.put('/:id/questions/:questionId/flags', saveLimiter, ids, validate, c.setQuestionFlags);
router.post('/:id/submit', startLimiter, param('id').isMongoId().withMessage('Invalid attempt id'), validate, c.submitAttempt);

module.exports = router;
