const mongoose = require('mongoose');

// SOFT DELETE: nothing in QuizMaster is ever removed from MongoDB by a user action.
// "Delete" only sets archived = true; archived records stay in the database (with all attempts and results)
// and can be restored. Old records have no `archived` field, which counts as "not archived".
const fields = {
  archived: { type: Boolean, default: false, index: true },
  archivedAt: Date,
  archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
};

// Use inside a query filter: { ...ACTIVE, role: 'student' }
const ACTIVE = { archived: { $ne: true } };

// Marks a document as archived / restored. `doc` is a Mongoose document; the caller saves it.
const markArchived = (doc, userId) => {
  doc.archived = true;
  doc.archivedAt = new Date();
  doc.archivedBy = userId;
};
const markRestored = (doc) => {
  doc.archived = false;
  doc.archivedAt = undefined;
  doc.archivedBy = undefined;
};

module.exports = { fields, ACTIVE, markArchived, markRestored };
