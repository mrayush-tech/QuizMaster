// Section-wise question selection (pure functions, no database access, so they are easy to read and test).
//
// A test can have several SECTIONS (Section A, B, C ...). Every section has two GROUPS:
//   mcq          -> MCQ questions                          (default 2 marks each)
//   descriptive  -> Theory AND Coding questions together   (default 5 marks each)
// Each group has its own settings:
//   marks            marks of EVERY question of that group in that section
//   randomSelection  true  -> each student gets `pickCount` random questions out of the group's pool
//                    false -> each student gets ALL questions of the group
//   pickCount        how many questions each student gets (used only when randomSelection is true)
//   attemptCount     INTERNAL CHOICE (optional): the student SEES all available questions of the group but may attempt only
//                    this many ("5 questions, attempt any 3"). Only the attempted questions carry marks, so the total marks of
//                    the group are attemptCount x marks. Empty, or not smaller than the available questions = no choice.
//
// Available to a student = pickCount (random ON) or all questions of the group (random OFF).
//
// Fairness rule: because all questions of a group carry the same marks and every student gets the same
// NUMBER of questions per group, every student gets the same question count per section and the same total marks.
const crypto = require('crypto');

const GROUPS = ['mcq', 'descriptive'];
const GROUP_LABEL = { mcq: 'MCQ', descriptive: 'Theory/Coding' };
const GROUP_TYPES = { mcq: ['mcq'], descriptive: ['theory', 'coding'] };
const DEFAULT_MARKS = { mcq: 2, descriptive: 5 };
const MAX_SECTIONS = 10;
const MAX_PICK = 1000;

const round2 = (n) => Math.round(n * 100) / 100;
const groupOfType = (type) => (type === 'mcq' ? 'mcq' : 'descriptive');
const hasSections = (test) => Boolean(test && Array.isArray(test.sections) && test.sections.length > 0);
const idOf = (v) => (v === undefined || v === null ? '' : String(v));

// A group (MCQ, or Theory/Coding) of a section is ENABLED when its marks per question are more than 0.
// Marks 0 = "this section does not use this question type": the group is ignored by every check and the paper,
// so a section can be MCQ-only, Theory-only or Coding-only.
const isEnabled = (cfg) => Boolean(cfg) && Number.isFinite(cfg.marks) && cfg.marks > 0;

const validMarks = (m) => typeof m === 'number' && Number.isFinite(m) && m > 0 && m <= 1000 && round2(m) === m;

// How many questions a student may attempt in a group that shows `available` questions (internal choice).
// No attemptCount, or one that is not smaller than what is shown, means "attempt everything".
const attemptOf = (cfg, available) => (Number.isInteger(cfg && cfg.attemptCount) && cfg.attemptCount >= 1 && cfg.attemptCount < available ? cfg.attemptCount : available);

// ---------------------------------------------------------------------------------------------
// Reads and checks the sections sent by the teacher.
// input    : array from the request body
// existing : the sections already saved in the test (so a section keeps its _id when it is edited)
// Returns { error } or { value: [ { _id?, name, mcq:{marks,randomSelection,pickCount}, descriptive:{...} } ] }
// ---------------------------------------------------------------------------------------------
function normalizeSections(input, existing = []) {
  if (!Array.isArray(input)) return { error: 'Sections must be a list' };
  if (input.length > MAX_SECTIONS) return { error: `A test can have at most ${MAX_SECTIONS} sections` };
  const known = new Set((existing || []).map((s) => idOf(s._id)));
  const seenNames = new Set();
  const seenIds = new Set();
  const value = [];

  for (let i = 0; i < input.length; i++) {
    const raw = input[i];
    const n = i + 1;
    if (!raw || typeof raw !== 'object') return { error: `Section ${n} is invalid` };

    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) return { error: `Section ${n}: enter a name (for example "Section A")` };
    if (name.length > 60) return { error: `Section ${n}: the name must be at most 60 characters` };
    if (seenNames.has(name.toLowerCase())) return { error: `Two sections are called "${name}". Section names must be different.` };
    seenNames.add(name.toLowerCase());

    const section = { name };
    if (raw._id) {
      const id = idOf(raw._id);
      if (!known.has(id)) return { error: `Section "${name}" does not belong to this test` };
      if (seenIds.has(id)) return { error: `Section "${name}" is listed twice` };
      seenIds.add(id);
      section._id = raw._id;
    }

    for (const g of GROUPS) {
      const src = raw[g] && typeof raw[g] === 'object' ? raw[g] : {};
      const label = `Section "${name}" ${GROUP_LABEL[g]}`;
      const marks = src.marks === undefined || src.marks === null || src.marks === '' ? DEFAULT_MARKS[g] : Number(src.marks);
      if (marks === 0) {
        // switched off: nothing else about this group is checked or kept
        section[g] = { marks: 0, randomSelection: false };
        continue;
      }
      if (!validMarks(marks)) return { error: `${label}: marks per question must be between 0.01 and 1000 with at most 2 decimals (use 0 if this section has no ${GROUP_LABEL[g]} questions)` };

      const random = src.randomSelection === true || src.randomSelection === 'true';
      const hasPick = src.pickCount !== undefined && src.pickCount !== null && src.pickCount !== '';
      const pick = hasPick ? Number(src.pickCount) : undefined;
      if (random && !(Number.isInteger(pick) && pick >= 1 && pick <= MAX_PICK)) {
        return { error: `${label}: enter how many questions each student gets (a whole number, at least 1)` };
      }
      if (!random && hasPick && !(Number.isInteger(pick) && pick >= 0 && pick <= MAX_PICK)) {
        return { error: `${label}: the question count must be a whole number` };
      }
      // internal choice: "attempt any N of the questions shown"
      const hasAttempt = src.attemptCount !== undefined && src.attemptCount !== null && src.attemptCount !== '';
      const attempt = hasAttempt ? Number(src.attemptCount) : undefined;
      if (hasAttempt && !(Number.isInteger(attempt) && attempt >= 1 && attempt <= MAX_PICK)) {
        return { error: `${label}: "attempt any" must be a whole number, at least 1` };
      }
      if (hasAttempt && random && attempt > pick) {
        return { error: `${label}: students attempt ${attempt} but only ${pick} questions are shown to them. "Attempt any" cannot be more than the questions shown.` };
      }
      section[g] = { marks, randomSelection: random, ...(Number.isInteger(pick) ? { pickCount: pick } : {}), ...(hasAttempt ? { attemptCount: attempt } : {}) };
    }
    value.push(section);
  }
  return { value };
}

// ---------------------------------------------------------------------------------------------
// What every student will get, calculated from the sections and the questions of the test.
// questions: [{ _id, type, marks, section }]
// plan.sections[i].groups.mcq|descriptive = { pool, marks, randomSelection, pick, count }
//   pool  = how many questions the teacher added to this group
//   count = how many each student gets  (random ON: pick, random OFF: pool)
// ---------------------------------------------------------------------------------------------
function buildPlan(sections, questions) {
  const list = (sections || []).map((s) => {
    const mine = (questions || []).filter((q) => idOf(q.section) === idOf(s._id));
    const groups = {};
    let count = 0;   // questions the student SEES
    let attemptN = 0; // questions the student must/may ATTEMPT (they carry the marks)
    let marks = 0;
    for (const g of GROUPS) {
      const cfg = s[g] || {};
      const pool = mine.filter((q) => groupOfType(q.type) === g).length;
      if (!isEnabled(cfg)) { groups[g] = { pool, marks: 0, enabled: false, randomSelection: false, pick: 0, count: 0, attempt: 0, choice: false }; continue; }
      const random = cfg.randomSelection === true;
      const pick = Number.isInteger(cfg.pickCount) ? cfg.pickCount : 0;
      const perStudent = random ? pick : pool;
      const m = Number.isFinite(cfg.marks) ? cfg.marks : DEFAULT_MARKS[g];
      const attempt = attemptOf(cfg, perStudent);
      groups[g] = { pool, marks: m, enabled: true, randomSelection: random, pick, count: perStudent, attempt, choice: attempt < perStudent };
      count += perStudent;
      attemptN += attempt;
      marks += attempt * m;
    }
    return { _id: s._id, name: s.name, groups, count, attempt: attemptN, choice: attemptN < count, marks: round2(marks), poolTotal: mine.length };
  });
  return {
    sections: list,
    totalCount: list.reduce((a, s) => a + s.count, 0),
    totalAttempt: list.reduce((a, s) => a + s.attempt, 0),
    totalMarks: round2(list.reduce((a, s) => a + s.marks, 0)),
  };
}

// ---------------------------------------------------------------------------------------------
// Everything that must be true before a sectioned test can be published. Returns { problem } or { totalMarks }.
// ---------------------------------------------------------------------------------------------
function publishCheck(sections, questions) {
  if (!sections || sections.length === 0) return { problem: 'Add at least one section' };
  const ids = new Set(sections.map((s) => idOf(s._id)));

  const orphan = questions.findIndex((q) => !ids.has(idOf(q.section)));
  if (orphan !== -1) return { problem: `Question ${orphan + 1} is not in any section. Edit it and choose a section.` };

  for (const s of sections) {
    for (const g of GROUPS) {
      const cfg = s[g] || {};
      const pool = questions.filter((q) => idOf(q.section) === idOf(s._id) && groupOfType(q.type) === g);
      if (!isEnabled(cfg)) {
        // not used in this section: fine when empty (ignored); questions here would never be shown
        if (pool.length > 0) return { problem: `Section "${s.name}": ${pool.length} ${GROUP_LABEL[g]} question${pool.length === 1 ? ' is' : 's are'} added but ${GROUP_LABEL[g]} is switched off (marks 0). Set the marks per question in "Edit details", or move/remove the question${pool.length === 1 ? '' : 's'}.` };
        continue;
      }
      const wrong = pool.find((q) => round2(q.marks) !== round2(cfg.marks));
      if (wrong) return { problem: `Section "${s.name}": every ${GROUP_LABEL[g]} question must carry ${cfg.marks} marks (one has ${wrong.marks}). Students get random questions, so marks must be equal.` };
      if (cfg.randomSelection === true) {
        if (!(cfg.pickCount >= 1)) return { problem: `Section "${s.name}" ${GROUP_LABEL[g]}: set how many questions each student gets` };
        if (cfg.pickCount > pool.length) return { problem: `Section "${s.name}" ${GROUP_LABEL[g]}: each student gets ${cfg.pickCount} questions but only ${pool.length} ${pool.length === 1 ? 'is' : 'are'} added` };
      }
      const shown = cfg.randomSelection === true ? cfg.pickCount : pool.length;
      if (cfg.attemptCount > shown) return { problem: `Section "${s.name}" ${GROUP_LABEL[g]}: students must attempt ${cfg.attemptCount} but only ${shown} question${shown === 1 ? ' is' : 's are'} available. Add more questions or lower "attempt any".` };
    }
  }
  const plan = buildPlan(sections, questions);
  const empty = plan.sections.find((s) => s.count === 0);
  if (empty) return { problem: `Section "${empty.name}" would give students no questions. Add questions to it or remove the section.` };
  if (!(plan.totalMarks > 0)) return { problem: 'The test has no marks' };
  return { totalMarks: plan.totalMarks, plan };
}

// ---------------------------------------------------------------------------------------------
// The paper of ONE student.
// Unbiased Fisher-Yates shuffle with crypto randomness.
// ---------------------------------------------------------------------------------------------
const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// `count` random items of `list`; they keep the teacher's order (the order switch is applied separately)
const pickRandom = (list, count) => {
  if (count >= list.length) return [...list];
  const keep = new Set(shuffle(list.map((_, i) => i)).slice(0, count));
  return list.filter((_, i) => keep.has(i));
};

// questions: the teacher's ordered list ([{ _id, type, marks, section }])
// Section selection (per section, per group) is ALWAYS applied. `randomOrder` is a separate switch:
//   ON  -> the questions of each section are shuffled (sections themselves stay in their order: A, B, C)
//   OFF -> MCQs first, then Theory/Coding, each in the teacher's order
// Returns [{ question, section: { _id, name } }] in the order the student sees them.
function buildSectionedPaper(questions, test) {
  const paper = [];
  for (const s of test.sections) {
    const mine = questions.filter((q) => idOf(q.section) === idOf(s._id));
    let entries = [];
    for (const g of GROUPS) {
      const cfg = s[g] || {};
      if (!isEnabled(cfg)) continue;
      const pool = mine.filter((q) => groupOfType(q.type) === g);
      const shown = cfg.randomSelection === true && cfg.pickCount >= 1 ? pickRandom(pool, cfg.pickCount) : pool;
      const limit = attemptOf(cfg, shown.length);
      // internal choice: every shown question of this group carries the limit ("attempt any `limit`")
      const choice = limit < shown.length ? { key: `${idOf(s._id)}:${g}`, limit } : null;
      entries = entries.concat(shown.map((question) => ({ question, section: { _id: s._id, name: s.name }, choice })));
    }
    if (test.randomOrder === true) entries = shuffle(entries);
    paper.push(...entries);
  }
  return paper;
}

// Safety net used when an attempt starts: proves that THIS paper has exactly the planned number of questions in
// every section/group and exactly the test's total marks. Returns '' when fine, otherwise the problem.
function verifyPaper(paper, test) {
  let total = 0;
  for (const s of test.sections) {
    const rows = paper.filter((p) => idOf(p.section._id) === idOf(s._id));
    for (const g of GROUPS) {
      const cfg = s[g] || {};
      if (!isEnabled(cfg)) continue;
      const got = rows.filter((p) => groupOfType(p.question.type) === g);
      if (got.some((p) => round2(p.question.marks) !== round2(cfg.marks))) return `Section "${s.name}": a ${GROUP_LABEL[g]} question has the wrong marks`;
      const limit = attemptOf(cfg, got.length);
      total += limit * cfg.marks; // only the attempted questions carry marks (internal choice)
      if (limit < got.length && got.some((p) => !p.choice || p.choice.limit !== limit)) return `Section "${s.name}": the attempt limit is missing from a ${GROUP_LABEL[g]} question`;
      if (cfg.randomSelection === true && got.length !== cfg.pickCount) return `Section "${s.name}": expected ${cfg.pickCount} ${GROUP_LABEL[g]} questions but built ${got.length}`;
    }
  }
  if (new Set(paper.map((p) => idOf(p.question._id))).size !== paper.length) return 'A question appears twice in the paper';
  if (round2(total) !== round2(test.totalMarks)) return `The paper has ${round2(total)} marks but the test has ${test.totalMarks}`;
  return '';
}

// ---------- internal choice while the student writes / when the attempt is graded ----------
// answers: attempt.answers ({ question, type, status?, selectedOption, theoryText, code, choiceKey, choiceLimit })
const hasAnswer = (a) => (a.type === 'mcq' ? Number.isInteger(a.selectedOption) : a.type === 'theory' ? (a.theoryText || '').trim().length > 0 : (a.code || '').trim().length > 0);

// Would answering `questionId` go over the "attempt any N" limit of its part? Returns an error text, or '' when it is fine.
// Changing an answer that is already counted is always allowed.
function choiceExceeded(answers, questionId) {
  const entry = answers.find((a) => idOf(a.question) === idOf(questionId));
  if (!entry || !entry.choiceKey || !(entry.choiceLimit >= 1)) return '';
  if (entry.status === 'answered') return '';
  const others = answers.filter((a) => a.choiceKey === entry.choiceKey && idOf(a.question) !== idOf(questionId) && a.status === 'answered').length;
  if (others < entry.choiceLimit) return '';
  const where = entry.sectionName ? ` in ${entry.sectionName}` : '';
  return `You can attempt only ${entry.choiceLimit} question${entry.choiceLimit === 1 ? '' : 's'} here${where}. Clear one of your other answers first to answer this question.`;
}

// Final safety net used by the grader: if (through a race) more questions than allowed were answered, the later ones (in the
// order of the paper) are NOT counted. Returns a Set of question ids that must be ignored.
function notCounted(answers) {
  const used = {};
  const ignored = new Set();
  for (const a of answers) {
    if (!a.choiceKey || !(a.choiceLimit >= 1) || !hasAnswer(a)) continue;
    used[a.choiceKey] = (used[a.choiceKey] || 0) + 1;
    if (used[a.choiceKey] > a.choiceLimit) ignored.add(idOf(a.question));
  }
  return ignored;
}

module.exports = {
  attemptOf, hasAnswer, choiceExceeded, notCounted,
  GROUPS, GROUP_LABEL, GROUP_TYPES, DEFAULT_MARKS, MAX_SECTIONS,
  groupOfType, isEnabled, hasSections, normalizeSections, buildPlan, publishCheck, shuffle, pickRandom, buildSectionedPaper, verifyPaper, round2,
};
