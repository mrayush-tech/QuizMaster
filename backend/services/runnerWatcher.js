/*
 * Watches the code runner. When it becomes usable again (or at start-up), submitted attempts whose coding answers are
 * still "pending" because the runner was down are evaluated automatically, so nothing stays pending silently.
 * It only touches answers that are pending and have code; marks given by a teacher are kept (see reevaluatePendingCode).
 */
const executor = require('./codeExecutor');
const TestAttempt = require('../models/TestAttempt');
const { reevaluatePendingCode } = require('./attemptService');

const CHECK_EVERY_MS = 30000;
const BATCH = 5;

let timer = null;
let wasUsable = false;

async function sweep() {
  const waiting = await TestAttempt.find({
    status: 'submitted', graded: true,
    answers: { $elemMatch: { type: 'coding', status: 'pending', code: { $nin: [null, ''] } } },
  }).select('_id').limit(BATCH).lean();
  let started = 0;
  for (const a of waiting) if ((await reevaluatePendingCode(a._id)).started) started += 1;
  if (started) console.log(`Code runner: re-evaluating ${started} attempt(s) that were waiting for it`);
  return started;
}

async function tick() {
  try {
    const r = await executor.getReadiness({ force: true });
    if (r.usable && !wasUsable) {
      console.log('Code runner is ready.');
      await sweep();
    } else if (!r.usable && wasUsable) {
      console.warn(`Code runner became unavailable: ${r.problem}`);
    }
    wasUsable = r.usable;
  } catch (e) {
    console.error('Code runner check failed:', e.message);
  }
}

function start() {
  if (timer || !executor.isEnabled()) return;
  tick();
  timer = setInterval(tick, CHECK_EVERY_MS);
  timer.unref();
}

module.exports = { start, sweep, tick };
