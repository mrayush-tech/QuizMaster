// Admin account from the command line (run on the server, never from the website):
//   npm run admin:create   -> creates THE admin from ADMIN_EMAIL / ADMIN_PASSWORD (only if no admin exists)
//   npm run admin:reset    -> sets a new password for the existing admin from ADMIN_PASSWORD
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');
const { ensureAdmin, strongEnough } = require('../utils/ensureAdmin');

(async () => {
  const reset = process.argv.includes('--reset-password');
  try {
    await mongoose.connect(process.env.MONGO_URI);
    if (reset) {
      const admin = await User.findOne({ role: 'admin' }).select('+password');
      if (!admin) throw new Error('There is no admin yet. Run: npm run admin:create');
      if (!strongEnough(process.env.ADMIN_PASSWORD)) throw new Error('Set ADMIN_PASSWORD in .env first (10-72 characters, lowercase + uppercase + number)');
      admin.password = process.env.ADMIN_PASSWORD;
      admin.loginFailures = 0;
      admin.lockUntil = undefined;
      await admin.save();
      console.log(`Password of the admin (${admin.email}) was changed. Remove ADMIN_PASSWORD from .env now.`);
    } else {
      const r = await ensureAdmin();
      if (r.created) console.log(`Admin created: ${r.email}. Remove ADMIN_PASSWORD from .env now.`);
      else if (r.reason === 'exists') console.log('An admin already exists. There can be only one. (Forgot the password? npm run admin:reset)');
      else console.log('Set ADMIN_EMAIL and ADMIN_PASSWORD in backend/.env, then run this again.');
    }
  } catch (err) {
    console.error(`Failed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
