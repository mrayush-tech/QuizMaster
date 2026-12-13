const jwt = require('jsonwebtoken');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');

// protect: user must send a valid JWT in the "Authorization: Bearer <token>" header
const protect = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401);
    throw new Error('Not authorized, token missing');
  }

  let decoded;
  try {
    decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
  } catch (err) {
    res.status(401);
    throw new Error('Not authorized, token invalid or expired');
  }

  const user = await User.findById(decoded.id);
  if (!user) {
    res.status(401);
    throw new Error('Not authorized, user no longer exists');
  }

  if (user.blocked) {
    res.status(403);
    throw new Error('Your account has been blocked by the administrator');
  }

  if (user.archived === true) {
    res.status(403);
    throw new Error('This account has been archived, so it is blocked from signing in');
  }

  req.user = user;
  next();
});

// authorize('admin'): only allow users having one of the given roles
const authorize = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    res.status(403);
    throw new Error('Access denied: you do not have permission for this action');
  }
  next();
};

module.exports = { protect, authorize };
