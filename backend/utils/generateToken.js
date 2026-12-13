const jwt = require('jsonwebtoken');

// Creates a signed JWT containing only the user's id (the role is always read from the database, never from the token).
// The admin's token is short-lived (ADMIN_JWT_EXPIRES_IN, default 8h).
const generateToken = (id, role) =>
  jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: role === 'admin' ? process.env.ADMIN_JWT_EXPIRES_IN || '8h' : process.env.JWT_EXPIRES_IN || '7d',
  });

module.exports = generateToken;
