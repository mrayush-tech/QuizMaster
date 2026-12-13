const mongoose = require('mongoose');
const noHardDelete = require('../utils/noHardDelete');
const proctoring = require('../utils/proctoring');
const archive = require('../utils/archive');

const categorySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Category name is required'],
      unique: true,
      trim: true,
      maxlength: 50,
    },
    description: { type: String, trim: true, maxlength: 200, default: '' },
    // Rules for the practice QUIZ of this category (same options as a test)
    quizSettings: proctoring.fields,
    ...archive.fields, // soft delete: an archived subject keeps its questions, tests and results
  },
  { timestamps: true }
);

categorySchema.plugin(noHardDelete, { name: 'Category' });

module.exports = mongoose.model('Category', categorySchema);
