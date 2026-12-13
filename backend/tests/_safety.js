/*
 * Safety guard for every integration test. The tests call dropDatabase() and delete records, so they must NEVER
 * run against a real database. This refuses any database whose name does not contain "test".
 * It also allows hard deletes inside the test process only (the app itself refuses them, see utils/noHardDelete.js).
 */
module.exports = function guardTestDatabase(uri) {
  let dbName = '';
  try { dbName = decodeURIComponent((uri.replace(/^mongodb(\+srv)?:\/\//, '').split('?')[0].split('/')[1]) || ''); } catch { /* handled below */ }
  if (!/test/i.test(dbName)) {
    console.error(`Refusing to run: the test database "${dbName || '(none)'}" has no "test" in its name. Tests wipe their database! Use e.g. mongodb://127.0.0.1:27017/quizmaster_test`);
    process.exit(2);
  }
  process.env.ALLOW_HARD_DELETE = 'true';
};
