require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const connectDB = require('./config/db');
const { notFound, errorHandler } = require('./middleware/errorMiddleware');

// Fail early if important secrets are missing
if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
  console.error('Missing MONGO_URI or JWT_SECRET in .env file');
  process.exit(1);
}

connectDB().then(() => require('./utils/ensureAdmin').ensureAdmin()).then((r) => {
  if (r.created) console.log(`Admin account created from the environment: ${r.email}. Remove ADMIN_PASSWORD from .env now.`);
  else if (r.reason === 'not-configured') console.warn('No admin account exists. Set ADMIN_EMAIL and ADMIN_PASSWORD in backend/.env and restart (or run: npm run admin:create).');
}).catch((err) => console.error(`Admin setup failed: ${err.message}`));

const app = express();

app.use(helmet());                                    // secure HTTP headers
app.use(cors({ origin: process.env.CLIENT_URL || 'http://localhost:5173' }));
// PDF import sends the PDF as base64 inside JSON, so this one route may be large (must come BEFORE the general parser)
app.use(/^\/api\/tests\/[^/]+\/import-pdf$/, express.json({ limit: '15mb' }));
app.use(express.json({ limit: '100kb' }));            // parse JSON bodies

app.get('/api/health', (req, res) => res.json({ status: 'ok', app: 'QuizMaster API' }));

app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/categories', require('./routes/categoryRoutes'));
app.use('/api/questions', require('./routes/questionRoutes'));
app.use('/api/quiz', require('./routes/quizRoutes'));
app.use('/api/results', require('./routes/resultRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));
app.use('/api/tests', require('./routes/testRoutes'));
app.use('/api/attempts', require('./routes/attemptRoutes'));

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  // Code execution should only be switched on when Piston is reachable (see: npm run check:executor)
  const executor = require('./services/codeExecutor');
  if (executor.isEnabled()) {
    executor.getStatus()
      .then((s) => (s.ready
        ? console.log(`Code runner ready (${s.url}). Languages: ${Object.keys(s.languages).join(', ')}. Test program ran in ${s.smoke ? s.smoke.ms : '?'} ms`)
        : console.warn(`WARNING: CODE_EXECUTION_ENABLED=true but the code runner is NOT fully ready: ${s.problems.join(' ')}`)))
      .catch(() => {});
    require('./services/runnerWatcher').start(); // keeps checking, and re-evaluates pending code when the runner comes back
  } else {
    console.warn('Code execution is OFF (CODE_EXECUTION_ENABLED is not "true"). Coding questions cannot be run or marked. See README: "Code runner setup".');
  }
});
