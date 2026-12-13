const mongoose = require('mongoose');
const noHardDelete = require('../utils/noHardDelete');

// Each answer stores a snapshot of the question so old results
// remain readable even if the admin later edits/deletes the question.
const answerSchema = new mongoose.Schema(
  {
    question: { type: mongoose.Schema.Types.ObjectId, ref: 'Question' },
    questionText: String,
    options: [String],
    selectedOption: { type: Number, default: null }, // null = not answered
    correctAnswer: Number,
    isCorrect: Boolean,
  },
  { _id: false }
);

const resultSchema = new mongoose.Schema(
  {
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
    totalQuestions: { type: Number, required: true },
    score: { type: Number, required: true },
    percentage: { type: Number, required: true },
    answers: [answerSchema],
    // Reported by the student's browser (the quiz has no server-side session, so this is not tamper-proof)
    proctoring: {
      tabSwitches: { type: Number, default: 0 },
      fullscreenExits: { type: Number, default: 0 },
      autoSubmitted: { type: Boolean, default: false },
      termsAcceptedAt: Date,
    },
  },
  { timestamps: true }
);

resultSchema.plugin(noHardDelete, { name: 'Result' });

module.exports = mongoose.model('Result', resultSchema);
