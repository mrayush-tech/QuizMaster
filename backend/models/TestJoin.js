const mongoose = require('mongoose');
const noHardDelete = require('../utils/noHardDelete');

// A student "joined" a test by entering its test code. Only joined tests appear in the student's list,
// and only joined tests can be opened or started.
const testJoinSchema = new mongoose.Schema(
  {
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', required: true },
  },
  { timestamps: true }
);
testJoinSchema.index({ student: 1, test: 1 }, { unique: true });

testJoinSchema.plugin(noHardDelete, { name: 'Test join' });

module.exports = mongoose.model('TestJoin', testJoinSchema);
