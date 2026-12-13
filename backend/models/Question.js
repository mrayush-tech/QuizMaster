const mongoose = require('mongoose');
const noHardDelete = require('../utils/noHardDelete');
const archive = require('../utils/archive');

const LANGUAGES = ['python', 'javascript', 'java', 'c', 'cpp'];

// One test case of a coding question
const testCaseSchema = new mongoose.Schema({
  input: { type: String, default: '', maxlength: 10000 },
  expectedOutput: { type: String, required: [true, 'Expected output is required'], maxlength: 10000 },
  isHidden: { type: Boolean, default: true }, // hidden cases are NEVER sent to students
  weight: { type: Number, default: 1, min: 0.1, max: 100 }, // used for partial marks
});

// Extra data that only coding questions have
const codingSchema = new mongoose.Schema(
  {
    inputFormat: { type: String, default: '', maxlength: 2000 },
    outputFormat: { type: String, default: '', maxlength: 2000 },
    constraints: { type: String, default: '', maxlength: 2000 },
    sampleInput: { type: String, default: '', maxlength: 2000 },
    sampleOutput: { type: String, default: '', maxlength: 2000 },
    languages: [{ type: String, enum: LANGUAGES }],
    // proportional = marks x (weight of passed cases / total weight); all_or_nothing = full marks only if all pass
    scoringMode: { type: String, enum: ['proportional', 'all_or_nothing'], default: 'proportional' },
    timeLimitSeconds: { type: Number, default: 2, min: 1, max: 10 },
    memoryLimitMb: { type: Number, min: 16, max: 2048 }, // optional; if missing the server default (EXEC_MEMORY_LIMIT_MB) is used
    testCases: [testCaseSchema],
  },
  { _id: false }
);

// Extra data that only theory questions have
const theorySchema = new mongoose.Schema(
  { guidelines: { type: String, default: '', maxlength: 5000 } }, // expected answer / marking guide (admin only)
  { _id: false }
);

const questionSchema = new mongoose.Schema(
  {
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
    // MCQ: the question. Coding: the problem statement. Theory: the description.
    questionText: { type: String, required: [true, 'Question text is required'], trim: true },

    // ---- NEW (all optional, so old records stay valid) ----
    // Old records have no "type" and are treated as 'mcq' automatically.
    type: { type: String, enum: ['mcq', 'coding', 'theory'], default: 'mcq' },
    // null/missing = normal question-bank question (used by category quizzes).
    // set = this question belongs to one specific Test.
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', default: null, index: true },
    // Section of the test this question belongs to (a section's _id inside Test.sections). Empty for tests without sections.
    section: { type: mongoose.Schema.Types.ObjectId, default: null },
    marks: { type: Number, default: 1, min: 0 },
    title: { type: String, trim: true, maxlength: 150 }, // coding / theory title

    // ---- MCQ data (unchanged rules, but only enforced for MCQs) ----
    options: {
      type: [String],
      validate: {
        validator: function (arr) {
          if (this.type !== 'mcq') return true;
          return arr.length === 4 && arr.every((o) => o && o.trim().length > 0);
        },
        message: 'A question must have exactly 4 non-empty options',
      },
    },
    // Index (0-3) of the correct option. Never sent to students before submission.
    correctAnswer: {
      type: Number,
      min: 0,
      max: 3,
      required: [function () { return this.type === 'mcq'; }, 'Correct answer is required'],
    },

    // ---- type specific data ----
    coding: { type: codingSchema, default: undefined },
    theory: { type: theorySchema, default: undefined },

    // Soft delete: an archived question is no longer offered, but old attempts and results still read it
    ...archive.fields,
  },
  { timestamps: true }
);

questionSchema.plugin(noHardDelete, { name: 'Question' });

module.exports = mongoose.model('Question', questionSchema);
module.exports.LANGUAGES = LANGUAGES;
