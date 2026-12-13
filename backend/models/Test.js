const mongoose = require('mongoose');
const noHardDelete = require('../utils/noHardDelete');
const proctoring = require('../utils/proctoring');
const archive = require('../utils/archive');

// One group of a section (MCQ, or Theory/Coding together). See utils/sections.js for the rules.
const groupSchema = new mongoose.Schema(
  {
    marks: { type: Number, required: true, min: 0, max: 1000 },        // marks of EVERY question of this group; 0 = this question type is not used in the section
    randomSelection: { type: Boolean, default: false },                  // true: each student gets pickCount random questions
    pickCount: { type: Number, min: 0, max: 1000 },                      // how many each student gets (when random is ON)
    attemptCount: { type: Number, min: 1, max: 1000 },                   // internal choice: students attempt ANY this many of the questions shown
  },
  { _id: false }
);
const sectionSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  mcq: { type: groupSchema, required: true },
  descriptive: { type: groupSchema, required: true },
});

// A Test is an ordered list of questions of any type (MCQ, coding, theory).
const testSchema = new mongoose.Schema(
  {
    title: { type: String, required: [true, 'Title is required'], trim: true, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
    durationMinutes: { type: Number, required: [true, 'Duration is required'], min: 1, max: 600 },
    totalMarks: { type: Number, required: [true, 'Total marks are required'], min: 1, max: 10000 },
    status: { type: String, enum: ['draft', 'published'], default: 'draft' },
    // The ORDER of this array is the order students see. Reordering rewrites it.
    questions: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Question' }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    publishedAt: Date,
    // Exam window: students can START only between startsAt and endsAt. A running attempt is always cut off at endsAt.
    // Unique code the teacher shares; students type it on their dashboard to join (see utils/testCode.js)
    code: { type: String, unique: true, sparse: true, uppercase: true, trim: true },
    startsAt: Date,
    endsAt: Date,
    // Results stay hidden from students until the teacher publishes them (missing on old tests = not published)
    resultsPublished: { type: Boolean, default: false },
    resultsPublishedAt: Date,
    // Random paper per student (separate switches). Selection: each student gets `count` random questions of the bank.
    randomSelection: { enabled: { type: Boolean, default: false }, count: { type: Number, min: 1, max: 1000 } },
    randomOrder: { type: Boolean, default: false },
    // Section-wise paper (Section A, B, C ...). When there is at least one section, it replaces the test-wide random selection above;
    // totalMarks is then CALCULATED by the server (sum over sections of questions-per-student x marks). randomOrder still works on top.
    sections: { type: [sectionSchema], default: [] },
    // Exam rules set by the admin: full-screen, tab-switch limit, Terms & Conditions (old tests get the defaults)
    proctoring: proctoring.fields,
    // Soft delete: an archived test is hidden from lists but its questions, attempts and results stay in the database
    ...archive.fields,
  },
  { timestamps: true }
);

testSchema.plugin(noHardDelete, { name: 'Test' });

module.exports = mongoose.model('Test', testSchema);
