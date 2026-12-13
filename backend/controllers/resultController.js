const Result = require('../models/Result');
const asyncHandler = require('../utils/asyncHandler');

const WEAK_BELOW = 60;   // average % below this  => "weak"
const STRONG_FROM = 75;  // average % from this   => "strong"

// @route GET /api/results/my   (student) - list of own previous results
const getMyResults = asyncHandler(async (req, res) => {
  const results = await Result.find({ student: req.user._id })
    .select('-answers')
    .populate('category', 'name')
    .sort({ createdAt: -1 });
  res.json(results);
});

// @route GET /api/results/analysis   (student) - weak/strong subjects
const getAnalysis = asyncHandler(async (req, res) => {
  const rows = await Result.aggregate([
    { $match: { student: req.user._id } },
    {
      $group: {
        _id: '$category',
        attempts: { $sum: 1 },
        averagePercentage: { $avg: '$percentage' },
        bestPercentage: { $max: '$percentage' },
        lastAttempt: { $max: '$createdAt' },
      },
    },
    { $lookup: { from: 'categories', localField: '_id', foreignField: '_id', as: 'category' } },
    { $unwind: '$category' },
    { $sort: { averagePercentage: 1 } }, // weakest first
  ]);

  const subjects = rows.map((r) => {
    const avg = Math.round(r.averagePercentage * 100) / 100;
    return {
      categoryId: r._id,
      category: r.category.name,
      attempts: r.attempts,
      averagePercentage: avg,
      bestPercentage: r.bestPercentage,
      lastAttempt: r.lastAttempt,
      level: avg < WEAK_BELOW ? 'weak' : avg >= STRONG_FROM ? 'strong' : 'average',
    };
  });

  res.json({
    totalAttempts: subjects.reduce((sum, s) => sum + s.attempts, 0),
    weakSubjects: subjects.filter((s) => s.level === 'weak'),
    subjects,
  });
});

// @route GET /api/results/:id   (student: own only, admin: any)
const getResultById = asyncHandler(async (req, res) => {
  const result = await Result.findById(req.params.id)
    .populate('category', 'name')
    .populate('student', 'name email');

  if (!result) {
    res.status(404);
    throw new Error('Result not found');
  }

  const isOwner = result.student._id.toString() === req.user._id.toString();
  if (!isOwner && req.user.role !== 'admin') {
    res.status(403);
    throw new Error('You can only view your own results');
  }

  res.json(result);
});

module.exports = { getMyResults, getAnalysis, getResultById };
