const mongoose = require('mongoose');
const noHardDelete = require('../utils/noHardDelete');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const archive = require('../utils/archive');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true, maxlength: 60 },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: 6,
      select: false, // never returned in queries unless explicitly requested
    },
    // Email OTP at registration. Old accounts and the admin count as verified; every new sign-up starts as false.
    emailVerified: { type: Boolean, default: true },
    emailOtpHash: { type: String, select: false },       // only a hash of the 6-digit code is stored
    emailOtpExpires: { type: Date, select: false },
    emailOtpAttempts: { type: Number, default: 0, select: false },
    emailOtpSentAt: { type: Date, select: false },
    // Admin login protection: failed passwords are counted and the admin account is locked for a while (see authController)
    loginFailures: { type: Number, default: 0, select: false },
    lockUntil: { type: Date, select: false },
    blocked: { type: Boolean, default: false }, // set by the admin: a blocked user cannot log in or use the API
    role: { type: String, enum: ['student', 'teacher', 'admin'], default: 'student' },
    // Soft delete: an archived account cannot sign in, but its tests, attempts and results stay in the database
    ...archive.fields,
    // Password reset: only a SHA-256 HASH of the token is stored, never the token itself.
    passwordResetToken: { type: String, select: false, index: true, sparse: true },
    passwordResetExpires: { type: Date, select: false },
  },
  { timestamps: true }
);

// ---------------- The ADMIN role is locked down ----------------
// 1) At most ONE admin can exist: unique index that only covers role 'admin' (enforced by MongoDB itself).
userSchema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: 'admin' } });

// 2) An admin can only be created by trusted server code (utils/ensureAdmin.js sets $locals.allowAdmin).
//    Nothing that comes from a request can create an admin or change anybody's role to/from admin.
userSchema.pre('validate', function (next) {
  if (this.role === 'admin' && this.isNew && this.$locals.allowAdmin !== true) {
    return next(new Error('The admin account cannot be created this way'));
  }
  if (!this.isNew && this.isModified('role') && (this.role === 'admin' || this.$locals.wasAdmin)) {
    return next(new Error('The admin role cannot be assigned or removed'));
  }
  next();
});
userSchema.post('init', function () { this.$locals.wasAdmin = this.role === 'admin'; });

// Same rule for update queries and bulk inserts: nothing may set role to admin
const touchesAdminRole = (u) => {
  if (!u) return false;
  const set = { ...u, ...(u.$set || {}), ...(u.$setOnInsert || {}) };
  return set.role === 'admin';
};
userSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'], function (next) {
  if (typeof this.getUpdate === 'function' && touchesAdminRole(this.getUpdate())) return next(new Error('The admin role cannot be assigned'));
  next();
});
userSchema.pre('insertMany', function (next, docs) {
  if ((Array.isArray(docs) ? docs : [docs]).some((d) => d && d.role === 'admin')) return next(new Error('The admin account cannot be created this way'));
  next();
});

// Hash the password before saving (only if it was changed)
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// New 6-digit code for the registration e-mail check. Returns the plain code (to e-mail it); only its hash is saved.
userSchema.statics.hashOtp = function (userId, otp) {
  return crypto.createHash('sha256').update(`${userId}:${otp}`).digest('hex');
};
userSchema.methods.createEmailOtp = function (minutes = 10) {
  const otp = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  this.emailOtpHash = this.constructor.hashOtp(this._id, otp);
  this.emailOtpExpires = new Date(Date.now() + minutes * 60 * 1000);
  this.emailOtpAttempts = 0;
  this.emailOtpSentAt = new Date();
  return otp;
};

// Compare a plain password with the stored hash
userSchema.methods.matchPassword = function (enteredPassword) {
  return bcrypt.compare(enteredPassword, this.password);
};

// Creates a single-use reset token.
// Returns the RAW token (to be emailed). Saves only its hash + expiry on the user.
userSchema.methods.createPasswordResetToken = function (minutes = 15) {
  const rawToken = crypto.randomBytes(32).toString('hex'); // 256 bits from the OS CSPRNG
  this.passwordResetToken = crypto.createHash('sha256').update(rawToken).digest('hex');
  this.passwordResetExpires = new Date(Date.now() + minutes * 60 * 1000);
  return rawToken;
};

userSchema.plugin(noHardDelete, { name: 'User' });

module.exports = mongoose.model('User', userSchema);
