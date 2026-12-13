// Validates the body of a test question (MCQ / coding / theory) and returns clean data.
// Returns { error: 'message' } or { data: {...} }. Plain JavaScript on purpose (easy to read).
const LANGUAGES = ['python', 'javascript', 'java', 'c', 'cpp'];

const isString = (v) => typeof v === 'string';
const norm = (s) => s.replace(/\r\n/g, '\n'); // Windows line endings -> \n
const fail = (error) => ({ error });
const optionalText = (v, max) => (isString(v) ? norm(v).trim().slice(0, max) : '');

function validateTestQuestion(body) {
  if (!body || typeof body !== 'object') return fail('Invalid request');
  const { type } = body;
  if (!['mcq', 'coding', 'theory'].includes(type)) return fail('Choose a valid question type');

  // ----- common: marks -----
  if (typeof body.marks !== 'number' && typeof body.marks !== 'string') return fail('Marks are required');
  const marks = Number(body.marks);
  if (!Number.isFinite(marks) || marks <= 0 || marks > 1000) return fail('Marks must be greater than 0 and at most 1000');
  if (Math.round(marks * 100) / 100 !== marks) return fail('Marks can have at most 2 decimal places');

  // ----- common: question text -----
  if (!isString(body.questionText)) return fail('Question text is required');
  const questionText = norm(body.questionText).trim();

  // ================= MCQ =================
  if (type === 'mcq') {
    if (questionText.length < 5) return fail('Question must be at least 5 characters');
    if (questionText.length > 2000) return fail('Question must be at most 2000 characters');
    if (!Array.isArray(body.options) || body.options.length !== 4) return fail('Exactly 4 options are required');
    if (!body.options.every(isString)) return fail('Options must be text');
    const options = body.options.map((o) => o.trim());
    if (options.some((o) => !o)) return fail('Options cannot be empty');
    if (options.some((o) => o.length > 300)) return fail('Each option must be at most 300 characters');
    if (new Set(options.map((o) => o.toLowerCase())).size !== 4) return fail('The four options must be different');
    const correct = body.correctAnswer;
    if (!Number.isInteger(correct) || correct < 0 || correct > 3) return fail('Correct answer must be a number from 0 to 3');
    // optional short title (the question text above is the description)
    const mcqTitle = isString(body.title) ? body.title.trim() : '';
    if (mcqTitle.length > 150) return fail('Title must be at most 150 characters');
    return { data: { type, marks, questionText, options, correctAnswer: correct, ...(mcqTitle ? { title: mcqTitle } : {}) } };
  }

  // ----- coding and theory both have a title -----
  if (!isString(body.title)) return fail('Title is required');
  const title = body.title.trim();
  if (title.length < 3 || title.length > 150) return fail('Title must be 3 to 150 characters');
  if (questionText.length < 5) return fail('Description must be at least 5 characters');
  if (questionText.length > 10000) return fail('Description must be at most 10000 characters');

  // ================= THEORY =================
  if (type === 'theory') {
    const guidelines = body.theory && isString(body.theory.guidelines) ? norm(body.theory.guidelines).trim() : '';
    if (guidelines.length > 5000) return fail('Evaluation guidelines must be at most 5000 characters');
    return { data: { type, marks, title, questionText, theory: { guidelines } } };
  }

  // ================= CODING =================
  const c = body.coding;
  if (!c || typeof c !== 'object') return fail('Coding details are required');
  if (questionText.length < 10) return fail('Problem statement must be at least 10 characters');

  const languages = Array.isArray(c.languages) ? [...new Set(c.languages)] : [];
  if (languages.length === 0) return fail('Select at least one allowed programming language');
  if (!languages.every((l) => LANGUAGES.includes(l))) return fail('One of the selected languages is not supported');

  const scoringMode = c.scoringMode === 'all_or_nothing' ? 'all_or_nothing' : 'proportional';
  if (c.scoringMode && !['proportional', 'all_or_nothing'].includes(c.scoringMode)) return fail('Invalid scoring mode');

  const timeLimitSeconds = c.timeLimitSeconds === undefined ? 2 : Number(c.timeLimitSeconds);
  if (!Number.isFinite(timeLimitSeconds) || timeLimitSeconds < 1 || timeLimitSeconds > 10) {
    return fail('Time limit must be between 1 and 10 seconds');
  }

  // optional memory limit in MB (the server default is used when it is not given)
  let memoryLimitMb;
  if (c.memoryLimitMb !== undefined && c.memoryLimitMb !== null && c.memoryLimitMb !== '') {
    memoryLimitMb = Number(c.memoryLimitMb);
    if (!Number.isInteger(memoryLimitMb) || memoryLimitMb < 16 || memoryLimitMb > 2048) return fail('Memory limit must be a whole number from 16 to 2048 MB');
  }

  if (!Array.isArray(c.testCases) || c.testCases.length === 0) return fail('Add at least one test case');
  if (c.testCases.length > 50) return fail('A coding question can have at most 50 test cases');

  const testCases = [];
  for (let i = 0; i < c.testCases.length; i++) {
    const t = c.testCases[i];
    const n = i + 1;
    if (!t || typeof t !== 'object') return fail(`Test case ${n} is invalid`);
    const input = isString(t.input) ? norm(t.input) : '';
    const expectedOutput = isString(t.expectedOutput) ? norm(t.expectedOutput) : '';
    if (!expectedOutput.trim()) return fail(`Test case ${n}: expected output is required`);
    if (input.length > 10000 || expectedOutput.length > 10000) return fail(`Test case ${n} is too long (max 10000 characters)`);
    const weight = t.weight === undefined ? 1 : Number(t.weight);
    if (!Number.isFinite(weight) || weight < 0.1 || weight > 100) return fail(`Test case ${n}: weight must be between 0.1 and 100`);
    testCases.push({ input, expectedOutput, isHidden: t.isHidden !== false, weight });
  }

  return {
    data: {
      type, marks, title, questionText,
      coding: {
        inputFormat: optionalText(c.inputFormat, 2000),
        outputFormat: optionalText(c.outputFormat, 2000),
        constraints: optionalText(c.constraints, 2000),
        sampleInput: isString(c.sampleInput) ? norm(c.sampleInput).slice(0, 2000) : '',
        sampleOutput: isString(c.sampleOutput) ? norm(c.sampleOutput).slice(0, 2000) : '',
        languages, scoringMode, timeLimitSeconds, testCases, ...(memoryLimitMb ? { memoryLimitMb } : {}),
      },
    },
  };
}

module.exports = { validateTestQuestion, LANGUAGES };
