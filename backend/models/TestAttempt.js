const mongoose = require('mongoose');
const noHardDelete = require('../utils/noHardDelete');

// Result of running a student's code against ALL test cases of a coding question.
// For HIDDEN test cases only a verdict is stored, never their input or expected output.
const caseResultSchema = new mongoose.Schema(
  {
    index: Number,
    isHidden: Boolean,
    passed: Boolean,
    verdict: String, // passed | wrong_answer | timeout | runtime_error | output_limit | compile_error | error
    timeMs: Number,
    memoryKb: Number,
    // only for visible cases:
    input: String, expectedOutput: String, actualOutput: String, stderr: String,
  },
  { _id: false }
);

const codeResultSchema = new mongoose.Schema(
  {
    language: String,
    codeHash: String,                 // hash of language + code: proves WHICH code this result belongs to
    evaluatedAt: Date,
    source: { type: String, enum: ['submit_code', 'final_submit', 'admin_retry'] },
    status: { type: String, enum: ['evaluated', 'compile_error'] },
    passed: Number, total: Number, passedWeight: Number, totalWeight: Number,
    marks: Number,                    // computed on the server from the admin's scoring rule
    compileError: String,
    cases: [caseResultSchema],
  },
  { _id: false }
);

// One entry per "Submit Code" (and per final evaluation): the submission history shown to the admin.
const codeHistorySchema = new mongoose.Schema(
  {
    at: Date,
    source: { type: String, enum: ['submit_code', 'final_submit', 'admin_retry'] },
    language: String,
    code: { type: String, maxlength: 50000 },
    status: String, // evaluated | compile_error
    passed: Number,
    total: Number,
    marks: Number,
  },
  { _id: false }
);

// One answer inside an attempt. Which fields are used depends on the question type.
// One entry per test question is created when the attempt starts, in the test's order.
const attemptAnswerSchema = new mongoose.Schema(
  {
    question: { type: mongoose.Schema.Types.ObjectId, ref: 'Question', required: true },
    type: { type: String, enum: ['mcq', 'coding', 'theory'], required: true },
    maxMarks: { type: Number, required: true },
    section: { type: mongoose.Schema.Types.ObjectId, default: undefined }, // section this question was given from (sectioned tests only)
    sectionName: { type: String, default: undefined },
    choiceKey: { type: String, default: undefined },   // internal choice: questions with the same key share one "attempt any N" limit
    choiceLimit: { type: Number, default: undefined }, // N
    notCounted: { type: Boolean, default: undefined }, // answered beyond the allowed number: not marked                      // copied, so a later rename never changes a finished exam

    visited: { type: Boolean, default: false },               // the student opened this question
    markedForReview: { type: Boolean, default: false },       // the student flagged it "for review"
    selectedOption: { type: Number, default: null },          // mcq
    language: String,                                          // coding
    code: { type: String, maxlength: 50000 },                  // coding
    theoryText: { type: String, maxlength: 20000 },            // theory
    codeSubmissions: { type: Number, default: 0 },             // coding: how many "Submit Code" runs were used
    evaluatingSince: Date,                                     // coding: set while a Submit Code evaluation is running
    codeResult: { type: codeResultSchema, default: undefined }, // coding: last server evaluation

    // unanswered / answered : while the attempt is running
    // graded  : marks are final (MCQ, or a blank answer)
    // pending : waiting for evaluation (theory by admin; coding until code evaluation exists)
    status: { type: String, enum: ['unanswered', 'answered', 'graded', 'pending'], default: 'unanswered' },
    isCorrect: { type: Boolean, default: null },               // mcq only, set when graded
    marksAwarded: { type: Number, default: 0 },
    feedback: { type: String, default: '' },
    gradedBy: { type: String, enum: ['auto', 'admin'] },       // who gave the marks (missing on old records = auto)
    gradedAt: Date,
    gradedById: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // which admin marked it by hand
    codeHistory: { type: [codeHistorySchema], default: undefined }, // coding: every evaluation of this answer
  },
  { _id: false }
);

const testAttemptSchema = new mongoose.Schema(
  {
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', required: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // in_progress -> submitted (waiting for manual evaluation) -> evaluated (nothing pending, result final)
    status: { type: String, enum: ['in_progress', 'submitted', 'evaluated'], default: 'in_progress' },
    startedAt: { type: Date, default: Date.now },   // set by the SERVER
    expiresAt: { type: Date, required: true },      // startedAt + duration, set by the SERVER
    submittedAt: Date,
    autoSubmitted: { type: Boolean, default: false }, // true when the server submitted it (time ran out, or too many tab switches)
    autoSubmitReason: { type: String, enum: ['time', 'tab_switches', 'fullscreen_exits'] }, // missing on old records = time
    termsAcceptedAt: Date,                            // the student accepted the Terms & Conditions before starting
    // The exam rules are COPIED when the attempt starts, so later edits never change a running exam.
    // No defaults on purpose: attempts that started before this feature have no rules (= not enforced).
    proctoring: { requireFullscreen: Boolean, maxTabSwitches: Number, maxFullscreenExits: Number },
    answerSaves: { type: Number, default: 0 },        // how many times the student saved/changed an answer (live monitor)
    lastActivityAt: Date,                             // last autosave / violation / start, shown in the live monitor
    tabSwitches: { type: Number, default: 0 },        // counted by the SERVER, so a refresh cannot reset it
    fullscreenExits: { type: Number, default: 0 },
    violationLog: { type: [{ _id: false, at: Date, type: { type: String, enum: ['tab_switch', 'window_blur', 'fullscreen_exit'] } }], default: [] },
    graded: { type: Boolean, default: false },        // true once the objective grading has been written
    gradedAt: Date,
    gradingStartedAt: Date,                           // set while the server evaluates code in the background
    answers: [attemptAnswerSchema],
    totalMarks: { type: Number, default: 0 },         // copied from the test when the attempt starts
    autoMarks: { type: Number, default: 0 },          // marks from objectively graded questions
    manualMarks: { type: Number, default: 0 },        // marks given by the admin (theory, or code the runner could not mark)
    pendingMarks: { type: Number, default: 0 },       // marks still waiting for evaluation
    revision: { type: Number, default: 0 },           // bumped on every admin grading write (protects against lost updates)
    finalMarks: { type: Number, default: null },      // auto + manual marks, only set when status = evaluated
    percentage: { type: Number, default: null },      // only set when status = evaluated
  },
  { timestamps: true }
);

// One attempt per student per test (blocks duplicate attempts at database level)
testAttemptSchema.index({ test: 1, student: 1 }, { unique: true });
// A student can have only ONE attempt running at any moment (partial unique index)
testAttemptSchema.index({ student: 1 }, { unique: true, partialFilterExpression: { status: 'in_progress' } });
testAttemptSchema.index({ student: 1, createdAt: -1 });

testAttemptSchema.plugin(noHardDelete, { name: 'Test attempt' });

module.exports = mongoose.model('TestAttempt', testAttemptSchema);
