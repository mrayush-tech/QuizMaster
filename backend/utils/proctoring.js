// Exam rules the ADMIN controls, shared by tests (Test.proctoring) and quizzes (Category.quizSettings).
//   requireFullscreen   : the exam must run in full-screen
//   maxTabSwitches      : the exam is submitted automatically when this many tab/window switches are reached (0 = never, only count)
//   maxFullscreenExits  : same for leaving full-screen (0 = never, only count)
//   termsText           : Terms & Conditions the student must accept before starting (empty = the standard terms below)

const DEFAULT_TERMS = [
  '1. I will attempt this exam on my own, without help from other people, websites, books or AI tools, unless my teacher has allowed it.',
  '2. I will not switch to another tab or window, and I will stay in full-screen mode. I understand that every switch is counted and shown to my teacher.',
  '3. If the tab-switch limit for this exam is reached, my exam is submitted automatically with the answers saved so far.',
  '4. I will not copy, photograph, record or share the questions.',
  '5. My answers, my tab-switch and full-screen counts and my timing are stored and can be seen by my teacher.',
  '6. The timer is controlled by the server. Refreshing or closing the page does not stop it.',
].join('\n');

const DEFAULTS = { requireFullscreen: true, maxTabSwitches: 3, maxFullscreenExits: 0, termsText: '' };
const MAX_LIMIT = 50;
const MAX_TERMS = 5000;

// Mongoose paths (used as a nested object in Test and Category)
const fields = {
  requireFullscreen: { type: Boolean, default: DEFAULTS.requireFullscreen },
  maxTabSwitches: { type: Number, min: 0, max: MAX_LIMIT, default: DEFAULTS.maxTabSwitches },
  maxFullscreenExits: { type: Number, min: 0, max: MAX_LIMIT, default: DEFAULTS.maxFullscreenExits },
  termsText: { type: String, maxlength: MAX_TERMS, default: DEFAULTS.termsText },
};

// Settings of a test/category, with defaults filled in for old records that never had them
const effective = (s) => {
  const o = s || {};
  const termsText = typeof o.termsText === 'string' ? o.termsText : '';
  return {
    requireFullscreen: typeof o.requireFullscreen === 'boolean' ? o.requireFullscreen : DEFAULTS.requireFullscreen,
    maxTabSwitches: Number.isInteger(o.maxTabSwitches) ? o.maxTabSwitches : DEFAULTS.maxTabSwitches,
    maxFullscreenExits: Number.isInteger(o.maxFullscreenExits) ? o.maxFullscreenExits : DEFAULTS.maxFullscreenExits,
    termsText,
    terms: termsText.trim() || DEFAULT_TERMS, // what the student is shown
  };
};

// Checks the admin's input. Returns { value } (undefined when nothing was sent) or { error }.
const validate = (input) => {
  if (input === undefined || input === null) return { value: undefined };
  if (typeof input !== 'object' || Array.isArray(input)) return { error: 'Exam rules must be an object' };
  const out = {};
  if (input.requireFullscreen !== undefined) {
    if (typeof input.requireFullscreen !== 'boolean') return { error: 'Require full-screen must be true or false' };
    out.requireFullscreen = input.requireFullscreen;
  }
  for (const [key, label] of [['maxTabSwitches', 'Tab switch limit'], ['maxFullscreenExits', 'Full-screen exit limit']]) {
    if (input[key] === undefined) continue;
    const v = input[key];
    if (!Number.isInteger(v) || v < 0 || v > MAX_LIMIT) return { error: `${label} must be a whole number from 0 to ${MAX_LIMIT} (0 = no automatic submit)` };
    out[key] = v;
  }
  if (input.termsText !== undefined) {
    if (typeof input.termsText !== 'string') return { error: 'Terms must be text' };
    if (input.termsText.length > MAX_TERMS) return { error: `Terms must be at most ${MAX_TERMS} characters` };
    out.termsText = input.termsText.trim();
  }
  return { value: out };
};

// Applies validated settings to a document without wiping fields that were not sent
const apply = (doc, path, value) => {
  if (!value) return;
  Object.entries(value).forEach(([k, v]) => doc.set(`${path}.${k}`, v));
};

module.exports = { DEFAULT_TERMS, DEFAULTS, MAX_LIMIT, fields, effective, validate, apply };
