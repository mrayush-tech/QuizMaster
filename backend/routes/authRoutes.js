const express = require('express');
const rateLimit = require('express-rate-limit');
const { body } = require('express-validator');
const {
  register, verifyEmail, resendOtp, login, getMe, forgotPassword, resetPassword,
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const validate = require('../middleware/validate');

const router = express.Router();

// Slows down brute-force password guessing
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { message: 'Too many attempts. Please try again after 15 minutes.' },
});

// Code guessing / mail flooding protection (on top of the per-account limit of 5 wrong codes)
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { message: 'Too many attempts. Please try again after 15 minutes.' },
});

router.post(
  '/verify-email',
  otpLimiter,
  [
    body('email').trim().isEmail().withMessage('Enter a valid email address'),
    body('otp').trim().matches(/^\d{6}$/).withMessage('Enter the 6-digit code'),
  ],
  validate,
  verifyEmail
);
router.post('/resend-otp', otpLimiter, [body('email').trim().isEmail().withMessage('Enter a valid email address')], validate, resendOtp);

router.post(
  '/register',
  authLimiter,
  [
    body('name').trim().notEmpty().withMessage('Name is required').isLength({ max: 60 }),
    body('email').trim().isEmail().withMessage('Enter a valid email address'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('role').optional().isIn(['student', 'teacher']).withMessage('Role must be student or teacher'),
  ],
  validate,
  register
);

router.post(
  '/login',
  authLimiter,
  [
    body('email').trim().isEmail().withMessage('Enter a valid email address'),
    body('password').notEmpty().withMessage('Password is required'),
  ],
  validate,
  login
);

// ---------------- Password recovery ----------------
// Strict limits: 5 reset emails and 10 reset attempts per IP every 15 minutes
const forgotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { message: 'Too many reset requests. Please try again after 15 minutes.' },
});
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { message: 'Too many attempts. Please try again after 15 minutes.' },
});

router.post(
  '/forgot-password',
  forgotLimiter,
  [
    body('email')
      .isString().withMessage('Enter a valid email address')
      .trim().isEmail().withMessage('Enter a valid email address')
      .isLength({ max: 254 }).withMessage('Enter a valid email address'),
  ],
  validate,
  forgotPassword
);

// bcrypt only uses the first 72 bytes, so we cap the length at 72
const strongPassword = body('password')
  .isString().withMessage('Password is required')
  .isLength({ min: 8, max: 72 }).withMessage('Password must be 8 to 72 characters')
  .matches(/[a-z]/).withMessage('Password must include a lowercase letter')
  .matches(/[A-Z]/).withMessage('Password must include an uppercase letter')
  .matches(/\d/).withMessage('Password must include a number');

router.post(
  '/reset-password',
  resetLimiter,
  [
    body('token')
      .isString().isHexadecimal().isLength({ min: 64, max: 64 })
      .withMessage('This reset link is invalid or has expired. Please request a new one.'),
    strongPassword,
    body('confirmPassword')
      .custom((value, { req }) => value === req.body.password)
      .withMessage('Passwords do not match'),
  ],
  validate,
  resetPassword
);

router.get('/me', protect, getMe);

module.exports = router;
