/*
 * Safety net against data loss: a Mongoose plugin that REFUSES every delete on the models it is added to.
 * Users "delete" by archiving (see utils/archive.js), so no normal code path ever needs a real delete.
 * Anyone (or any future code) calling Model.deleteMany(), doc.deleteOne(), findByIdAndDelete() ... gets an error
 * instead of silently wiping tests, attempts or results.
 *
 * Two deliberate ways around it:
 *   - ALLOW_HARD_DELETE=true in the environment (for a maintenance script run by hand; never set it on the server)
 *   - the query option { rollback: true }, used ONLY to undo a record that was created a moment ago in the same request
 *     (for example when adding a question failed half-way).
 */
const allowed = (options) => process.env.ALLOW_HARD_DELETE === 'true' || (options && options.rollback === true);

module.exports = function noHardDelete(schema, { name }) {
  const refuse = () => new Error(`${name} records are never deleted. Archive them instead (soft delete).`);

  schema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndRemove'], { query: true, document: false }, async function guardQuery() {
    if (!allowed(this.getOptions())) throw refuse();
  });
  schema.pre('deleteOne', { query: false, document: true }, async function guardDocument() {
    if (!allowed()) throw refuse();
  });
};
