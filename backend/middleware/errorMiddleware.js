// Handles requests to routes that don't exist
const notFound = (req, res, next) => {
  res.status(404);
  next(new Error(`Route not found: ${req.originalUrl}`));
};

// Central error handler: every error ends up here
const errorHandler = (err, req, res, next) => {
  let status = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;
  let message = err.message || 'Server error';

  if (err.name === 'CastError') {            // e.g. invalid MongoDB id
    status = 400;
    message = 'Invalid ID format';
  } else if (err.code === 11000) {           // duplicate unique field
    status = 409;
    const field = Object.keys(err.keyValue || {})[0] || 'value';
    message = `That ${field} already exists`;
  } else if (err.name === 'ValidationError') { // mongoose schema validation
    status = 400;
    message = Object.values(err.errors).map((e) => e.message).join(', ');
  }

  if (status === 500) console.error(err);

  res.status(status).json({
    message,
    stack: process.env.NODE_ENV === 'production' ? undefined : err.stack,
  });
};

module.exports = { notFound, errorHandler };
