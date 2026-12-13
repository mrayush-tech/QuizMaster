const User = require('../models/User');

const strongEnough = (p) => typeof p === 'string' && p.length >= 10 && p.length <= 72 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);

// The platform has exactly ONE admin. It is never created through the website: it comes from the server
// environment (ADMIN_EMAIL / ADMIN_PASSWORD in backend/.env) or from `npm run admin:create`.
// - an admin already exists  -> nothing happens (the password in .env is NOT applied; use `npm run admin:reset`)
// - no admin and env is set  -> the admin is created
// Returns { created, reason }.
async function ensureAdmin() {
  if (await User.exists({ role: 'admin' })) return { created: false, reason: 'exists' };

  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || !password) return { created: false, reason: 'not-configured' };
  if (!strongEnough(password)) {
    throw new Error('ADMIN_PASSWORD must be 10-72 characters with a lowercase letter, an uppercase letter and a number');
  }
  if (await User.exists({ email })) {
    throw new Error(`ADMIN_EMAIL (${email}) already belongs to a non-admin account. Use a different email for the admin.`);
  }
  const admin = new User({ name: (process.env.ADMIN_NAME || 'Admin').trim() || 'Admin', email, password, role: 'admin', emailVerified: true });
  admin.$locals.allowAdmin = true; // the only place that may create an admin
  await admin.save();
  return { created: true, reason: 'created', email };
}

module.exports = { ensureAdmin, strongEnough };
