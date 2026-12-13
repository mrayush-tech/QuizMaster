const crypto = require('crypto');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const generateToken = require('../utils/generateToken');
const { emailConfigured, sendVerificationOtpEmail, sendPasswordResetEmail, sendPasswordChangedEmail } = require('../utils/sendEmail');

const userResponse = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  token: generateToken(user._id, user.role),
});

// Why a user cannot get in (null = may log in)
const accessProblem = (user) => {
  if (user.blocked) return 'Your account has been blocked by the administrator';
  if (user.archived === true) return 'This account has been archived, so it is blocked from signing in. Contact the administrator.';
  return null;
};

const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

// Optional: ALLOWED_EMAIL_DOMAINS=college.edu.in,other.ac.in  -> only college e-mail addresses can register
const allowedDomains = () => (process.env.ALLOWED_EMAIL_DOMAINS || '').split(',').map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
const emailDomainProblem = (email) => {
  const domains = allowedDomains();
  if (domains.length === 0) return null;
  const host = email.split('@')[1] || '';
  if (domains.some((d) => host === d || host.endsWith(`.${d}`))) return null;
  return `Please use your college email address (${domains.map((d) => `@${d}`).join(' or ')})`;
};

// Creates a fresh code, saves its hash and e-mails it. Without real SMTP the code is printed in the server console
// (development only), so the flow can still be tried.
const issueOtp = async (user) => {
  const otp = user.createEmailOtp(OTP_MINUTES);
  await user.save({ validateBeforeSave: false });
  if (!emailConfigured()) {
    console.warn('\n[email-otp] Email (SMTP) is NOT configured in backend/.env, so no email was sent.');
    console.warn(`[email-otp] Verification code for ${user.email}: ${otp}  (valid ${OTP_MINUTES} min)\n`);
    return { sent: false };
  }
  await sendVerificationOtpEmail(user, otp, OTP_MINUTES);
  return { sent: true };
};

// @route POST /api/auth/register   (public) - creates a STUDENT or a TEACHER (never an admin).
// The account is NOT active yet: a 6-digit code is e-mailed and must be entered at /api/auth/verify-email.
const register = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  // Public sign-up is for students and teachers ONLY. Any other role (admin ...) is refused, never ignored silently.
  if (req.body.role !== undefined && !['student', 'teacher'].includes(req.body.role)) {
    res.status(400);
    throw new Error('Role must be student or teacher');
  }
  const role = req.body.role === 'teacher' ? 'teacher' : 'student';

  // Optional protection: if TEACHER_SIGNUP_CODE is set in .env, only people who know it can register as a teacher
  const requiredCode = (process.env.TEACHER_SIGNUP_CODE || '').trim();
  if (role === 'teacher' && requiredCode && String(req.body.teacherCode || '').trim() !== requiredCode) {
    res.status(403);
    throw new Error('Wrong teacher registration code');
  }

  const domainProblem = emailDomainProblem(email.toLowerCase());
  if (domainProblem) {
    res.status(400);
    throw new Error(domainProblem);
  }

  const exists = await User.findOne({ email: email.toLowerCase() }).select('+password');
  let user;
  if (exists && exists.role === 'admin') {
    res.status(409);
    throw new Error('An account with this email already exists'); // same message as for any other account
  } else if (exists && exists.emailVerified === false) {
    // Registered earlier but never verified (typo, lost mail ...): the same address may register again
    exists.name = name;
    exists.password = password;
    exists.role = role;
    await exists.save();
    user = exists;
  } else if (exists) {
    res.status(409);
    throw new Error('An account with this email already exists');
  } else {
    // 'admin' can never be requested here: only 'student' or 'teacher' are possible
    user = await User.create({ name, email, password, role, emailVerified: false });
  }

  let delivery;
  try {
    delivery = await issueOtp(user);
  } catch (mailError) {
    console.error(`[email-otp] Sending the code to ${user.email} FAILED: ${mailError.message}  (run: npm run check:email)`);
    res.status(502);
    throw new Error('We could not send the verification email. Check the address and try again in a moment.');
  }
  res.status(201).json({
    verificationRequired: true,
    email: user.email,
    expiresInMinutes: OTP_MINUTES,
    emailSent: delivery.sent,
    message: `We sent a 6-digit code to ${user.email}. Enter it to activate your account.`,
  });
});

// @route POST /api/auth/verify-email   Body: { email, otp }   (public)
// Right code -> the account becomes active and the user is logged in at once.
const verifyEmail = asyncHandler(async (req, res) => {
  const email = req.body.email.trim().toLowerCase();
  const otp = String(req.body.otp || '').trim();
  const bad = () => {
    res.status(400);
    throw new Error('This code is wrong or has expired. Check the code or request a new one.');
  };

  const user = await User.findOne({ email }).select('+emailOtpHash +emailOtpExpires +emailOtpAttempts');
  if (!user || user.role === 'admin') return bad(); // the admin never uses an e-mail code
  if (user.emailVerified !== false) {
    res.status(409);
    throw new Error('This email is already verified. Please log in.');
  }
  if (!user.emailOtpHash || !user.emailOtpExpires || user.emailOtpExpires < new Date()) return bad();
  if ((user.emailOtpAttempts || 0) >= OTP_MAX_ATTEMPTS) {
    res.status(429);
    throw new Error('Too many wrong codes. Request a new code.');
  }

  const given = Buffer.from(User.hashOtp(user._id, otp));
  const saved = Buffer.from(user.emailOtpHash);
  if (given.length !== saved.length || !crypto.timingSafeEqual(given, saved)) {
    await User.updateOne({ _id: user._id }, { $inc: { emailOtpAttempts: 1 } });
    return bad();
  }

  // ONE atomic step, so the same code cannot be used twice
  const done = await User.findOneAndUpdate(
    { _id: user._id, emailVerified: false, emailOtpHash: user.emailOtpHash },
    { $set: { emailVerified: true, emailOtpAttempts: 0 }, $unset: { emailOtpHash: 1, emailOtpExpires: 1, emailOtpSentAt: 1 } },
    { new: true }
  );
  if (!done) return bad();
  const problem = accessProblem(done);
  if (problem) {
    res.status(403);
    throw new Error(problem);
  }
  res.json(userResponse(done));
});

// @route POST /api/auth/resend-otp   Body: { email }   (public, rate limited)
// Same answer whether or not the address exists (no account enumeration). At most one mail per minute.
const resendOtp = asyncHandler(async (req, res) => {
  const email = req.body.email.trim().toLowerCase();
  const user = await User.findOne({ email }).select('+emailOtpSentAt');
  if (user && user.role !== 'admin' && user.emailVerified === false) {
    const recently = user.emailOtpSentAt && Date.now() - user.emailOtpSentAt.getTime() < OTP_RESEND_COOLDOWN_MS;
    if (!recently) {
      try {
        await issueOtp(user);
      } catch (mailError) {
        console.error(`[email-otp] Sending the code to ${user.email} FAILED: ${mailError.message}  (run: npm run check:email)`);
        res.status(502);
        throw new Error('We could not send the verification email. Try again in a moment.');
      }
    }
  }
  res.json({ message: 'If this email is waiting for verification, a new code has been sent. It can take a minute to arrive.' });
});

// Admin brute-force protection: 5 wrong passwords lock the admin login for 15 minutes
const ADMIN_MAX_FAILURES = 5;
const ADMIN_LOCK_MS = 15 * 60 * 1000;

// @route POST /api/auth/login   (public) - everybody uses this one endpoint; the admin logs in with email + password ONLY
const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400);
    throw new Error('Email and password are required');
  }

  const user = await User.findOne({ email: email.toLowerCase() }).select('+password +loginFailures +lockUntil');
  const invalid = () => {
    res.status(401);
    throw new Error('Invalid email or password'); // same message for wrong email / wrong password (does not reveal which one)
  };
  if (!user) return invalid();

  const isAdmin = user.role === 'admin';
  if (isAdmin && user.lockUntil && user.lockUntil > new Date()) {
    res.status(429);
    throw new Error('Too many failed attempts. Try again in a few minutes.');
  }

  if (!(await user.matchPassword(password))) {
    if (isAdmin) {
      const failures = (user.loginFailures || 0) + 1;
      await User.updateOne({ _id: user._id }, failures >= ADMIN_MAX_FAILURES
        ? { $set: { loginFailures: 0, lockUntil: new Date(Date.now() + ADMIN_LOCK_MS) } }
        : { $set: { loginFailures: failures } });
    }
    return invalid();
  }

  // The admin has no e-mail OTP step: only students and teachers must verify their e-mail first
  if (!isAdmin && user.emailVerified === false) {
    // the browser sends the user to the code screen when it sees this code
    return res.status(403).json({ message: 'Your email is not verified yet. Enter the code we sent to your email.', code: 'EMAIL_NOT_VERIFIED', email: user.email });
  }

  const problem = isAdmin ? null : accessProblem(user); // the admin can never be blocked
  if (problem) {
    res.status(403);
    throw new Error(problem);
  }

  if (isAdmin && (user.loginFailures || user.lockUntil)) {
    await User.updateOne({ _id: user._id }, { $set: { loginFailures: 0 }, $unset: { lockUntil: 1 } });
  }
  res.json(userResponse(user));
});

// @route GET /api/auth/me   (private)
const getMe = asyncHandler(async (req, res) => {
  const { _id, name, email, role } = req.user;
  res.json({ _id, name, email, role });
});

// ---------------- Password recovery ----------------
const resetMinutes = () => Number(process.env.RESET_TOKEN_EXPIRY_MINUTES) || 15;
const RESEND_COOLDOWN_MS = 60 * 1000; // at most one reset email per account per minute

// Same answer whether or not the email exists (prevents account enumeration)
const GENERIC_FORGOT_RESPONSE = {
  message: 'If an account with that email exists, a password reset link has been sent.',
};

// @route POST /api/auth/forgot-password   (public, rate limited)
const forgotPassword = asyncHandler(async (req, res) => {
  const email = req.body.email.trim().toLowerCase();

  // Reply immediately, then do the work. This keeps the response time identical
  // for registered and unregistered emails.
  res.json(GENERIC_FORGOT_RESPONSE);

  try {
    const user = await User.findOne({ email }).select('+passwordResetExpires');
    if (!user) return;
    // The admin password is never reset by e-mail (use `npm run admin:reset` on the server)
    if (user.role === 'admin') return;

    // Cooldown: ignore if a reset link was issued in the last minute (stops email flooding)
    if (user.passwordResetExpires) {
      const issuedAt = user.passwordResetExpires.getTime() - resetMinutes() * 60 * 1000;
      if (Date.now() - issuedAt < RESEND_COOLDOWN_MS) return;
    }

    const rawToken = user.createPasswordResetToken(resetMinutes());
    await user.save({ validateBeforeSave: false });

    const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
    const resetUrl = `${clientUrl}/reset-password/${rawToken}`;

    // Email is not set up (no real SMTP in .env): print the link in the SERVER console so it can still be used
    // while developing, and tell the developer how to fix it. Nothing is emailed.
    if (!emailConfigured()) {
      console.warn('\n[forgot-password] Email (SMTP) is NOT configured in backend/.env, so no email was sent.');
      console.warn(`[forgot-password] Reset link for ${user.email} (valid ${resetMinutes()} min):\n${resetUrl}\n`);
      return;
    }

    try {
      await sendPasswordResetEmail(user, resetUrl, resetMinutes());
    } catch (mailError) {
      // Email failed: remove the token so no unusable/unknown token stays valid
      user.passwordResetToken = undefined;
      user.passwordResetExpires = undefined;
      await user.save({ validateBeforeSave: false });
      console.error(`[forgot-password] Sending the email to ${user.email} FAILED: ${mailError.message}`);
      console.error('[forgot-password] Check SMTP_* settings in backend/.env, then run: npm run check:email');
    }
  } catch (err) {
    console.error('Forgot password error:', err.message);
  }
});

// @route POST /api/auth/reset-password   (public, rate limited)
// Body: { token, password, confirmPassword }
const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body;

  // Hash the token from the email link and look for that hash in the database
  const hashedToken = crypto.createHash('sha256').update(token).digest('hex');

  // ONE atomic step: find a non-expired match AND delete the token.
  // If two requests use the same link at the same time, only one can succeed (single use).
  const user = await User.findOneAndUpdate(
    { passwordResetToken: hashedToken, passwordResetExpires: { $gt: new Date() }, role: { $ne: 'admin' } },
    { $unset: { passwordResetToken: 1, passwordResetExpires: 1 } }
  );

  if (!user) {
    res.status(400);
    throw new Error('This reset link is invalid or has expired. Please request a new one.');
  }

  // The existing pre-save hook in User.js hashes this with bcrypt
  user.password = password;
  await user.save();

  // Security notice to the account owner (best effort, does not block the response)
  sendPasswordChangedEmail(user).catch((err) =>
    console.error('Password changed email failed:', err.message)
  );

  res.json({ message: 'Your password has been reset. You can now log in with your new password.' });
});

module.exports = { register, verifyEmail, resendOtp, login, getMe, forgotPassword, resetPassword };
