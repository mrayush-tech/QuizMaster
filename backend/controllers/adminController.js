const User = require('../models/User');
const Result = require('../models/Result');
const Question = require('../models/Question');
const Category = require('../models/Category');
const Test = require('../models/Test');
const TestAttempt = require('../models/TestAttempt');
const asyncHandler = require('../utils/asyncHandler');
const { ACTIVE, markArchived, markRestored } = require('../utils/archive');

// @route GET /api/admin/stats   - numbers for the admin dashboard cards
const getStats = asyncHandler(async (req, res) => {
  const [students, categories, questions, attempts, tests] = await Promise.all([
    User.countDocuments({ role: 'student', ...ACTIVE }),
    Category.countDocuments(ACTIVE),
    Question.countDocuments({ test: null, ...ACTIVE }),
    Result.countDocuments(),
    Test.countDocuments(ACTIVE),
  ]);
  const [teachers, blocked] = await Promise.all([User.countDocuments({ role: 'teacher', ...ACTIVE }), User.countDocuments({ blocked: true, ...ACTIVE })]);
  res.json({ students, teachers, blocked, categories, questions, attempts, tests });
});

// @route GET /api/admin/students   - registered students with quiz summary
const getStudents = asyncHandler(async (req, res) => {
  const students = await User.find({ role: 'student', ...ACTIVE }).sort({ createdAt: -1 }).lean();

  const summary = await Result.aggregate([
    {
      $group: {
        _id: '$student',
        attempts: { $sum: 1 },
        averagePercentage: { $avg: '$percentage' },
      },
    },
  ]);
  const map = {};
  summary.forEach((s) => (map[s._id.toString()] = s));

  res.json(
    students.map((s) => {
      const info = map[s._id.toString()];
      return {
        _id: s._id,
        name: s.name,
        email: s.email,
        registeredOn: s.createdAt,
        attempts: info ? info.attempts : 0,
        averagePercentage: info ? Math.round(info.averagePercentage * 100) / 100 : 0,
      };
    })
  );
});

// @route GET /api/admin/results?student=<id>&category=<id>   - all quiz results
const getAllResults = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.student) filter.student = req.query.student;
  if (req.query.category) filter.category = req.query.category;

  const results = await Result.find(filter)
    .select('-answers')
    .populate('student', 'name email')
    .populate('category', 'name')
    .sort({ createdAt: -1 });
  res.json(results);
});

// @route GET /api/admin/users?role=teacher|student   - accounts to manage (block / unblock / delete)
const listUsers = asyncHandler(async (req, res) => {
  const role = req.query.role;
  if (!['teacher', 'student'].includes(role)) {
    res.status(400);
    throw new Error('role must be teacher or student');
  }
  // ?archived=true lists the archived (soft-deleted) accounts instead
  const users = await User.find({ role, ...(req.query.archived === 'true' ? { archived: true } : ACTIVE) }).sort({ createdAt: -1 }).lean();
  const ids = users.map((u) => u._id);
  let extra = new Map();
  if (role === 'teacher') {
    const rows = await Test.aggregate([{ $match: { createdBy: { $in: ids } } }, { $group: { _id: '$createdBy', tests: { $sum: 1 } } }]);
    extra = new Map(rows.map((r) => [String(r._id), { tests: r.tests }]));
  } else {
    const rows = await TestAttempt.aggregate([{ $match: { student: { $in: ids } } }, { $group: { _id: '$student', examAttempts: { $sum: 1 } } }]);
    extra = new Map(rows.map((r) => [String(r._id), { examAttempts: r.examAttempts }]));
  }
  res.json(users.map((u) => ({
    _id: u._id, name: u.name, email: u.email, role: u.role, blocked: u.blocked === true, archived: u.archived === true, registeredOn: u.createdAt,
    tests: 0, examAttempts: 0, ...(extra.get(String(u._id)) || {}),
  })));
});

// Only students and teachers can be managed: never an admin, and never yourself
const findManageable = async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user || !['teacher', 'student'].includes(user.role)) {
    res.status(404);
    throw new Error('User not found');
  }
  return user;
};

// @route PUT /api/admin/users/:id/block   Body: { blocked: true|false }
const setBlocked = asyncHandler(async (req, res) => {
  const user = await findManageable(req, res);
  user.blocked = req.body.blocked === true;
  await user.save({ validateBeforeSave: false });
  res.json({ _id: user._id, blocked: user.blocked });
});

// @route DELETE /api/admin/users/:id   - SOFT DELETE: the account is archived and can no longer sign in.
// The teacher's tests and every student's attempts, joins and results stay in MongoDB untouched.
const deleteUser = asyncHandler(async (req, res) => {
  const user = await findManageable(req, res);
  markArchived(user, req.user._id);
  await user.save({ validateBeforeSave: false });
  res.json({ message: `${user.role === 'teacher' ? 'Teacher' : 'Student'} archived. All their data is kept and the account can be restored.`, archived: true });
});

// @route POST /api/admin/users/:id/restore
const restoreUser = asyncHandler(async (req, res) => {
  const user = await findManageable(req, res);
  if (user.archived !== true) {
    res.status(409);
    throw new Error('This account is not archived');
  }
  markRestored(user);
  await user.save({ validateBeforeSave: false });
  res.json({ message: 'Account restored', archived: false });
});

// @route PUT /api/admin/users/:id/password   - gives the user a new temporary password (for people who cannot get the reset email)
const resetUserPassword = asyncHandler(async (req, res) => {
  const user = await findManageable(req, res);
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alike characters (0/O, 1/l/I)
  const bytes = require('crypto').randomBytes(10);
  const temporary = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  user.password = temporary; // hashed by the pre-save hook in User.js
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  await user.save({ validateBeforeSave: false });
  res.json({ temporaryPassword: temporary });
});

module.exports = { resetUserPassword, getStats, getStudents, getAllResults, listUsers, setBlocked, deleteUser, restoreUser };
