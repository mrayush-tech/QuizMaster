// Pure grading functions (no database access) so they are easy to read and test.

const { codeHash } = require('./codeJudge');
const { notCounted } = require('../utils/sections');

const round2 = (n) => Math.round(n * 100) / 100;

/*
 * Grades the objective part of an attempt.
 *   answers      : plain objects from attempt.answers
 *   questionById : Map of questionId -> question document (WITH correctAnswer)
 *
 * MCQ    : graded now. Right answer = full marks, wrong or blank = 0.
 * Theory : never given marks automatically. Written answer -> "pending" (admin evaluates later).
 *          A completely blank answer is graded 0 straight away (there is nothing to evaluate).
 * Coding : if the server has already evaluated EXACTLY this code (same hash) the marks come from that
 *          evaluation (graded). Written code without a matching evaluation stays "pending"
 *          (for example when code execution is switched off or was unreachable). Blank -> 0.
 */
function gradeAnswers(answers, questionById) {
  let autoMarks = 0;
  let pendingMarks = 0;
  const ignored = notCounted(answers); // answers beyond "attempt any N" (only possible through a race): never marked

  const graded = answers.map((a) => {
    const q = questionById.get(String(a.question));
    const out = {
      question: a.question, type: a.type, maxMarks: a.maxMarks, section: a.section, sectionName: a.sectionName, choiceKey: a.choiceKey, choiceLimit: a.choiceLimit,
      selectedOption: a.selectedOption ?? null, language: a.language, code: a.code, theoryText: a.theoryText,
      codeSubmissions: a.codeSubmissions || 0, codeResult: a.codeResult, codeHistory: a.codeHistory, gradedBy: 'auto', gradedAt: new Date(),
      status: 'graded', isCorrect: null, marksAwarded: 0, feedback: '',
    };

    if (ignored.has(String(a.question))) {
      out.notCounted = true;
      out.feedback = `Not counted: only ${a.choiceLimit} question${a.choiceLimit === 1 ? '' : 's'} could be attempted here`;
    } else if (a.type === 'mcq') {
      const answered = Number.isInteger(a.selectedOption);
      out.isCorrect = Boolean(answered && q && a.selectedOption === q.correctAnswer);
      out.marksAwarded = out.isCorrect ? a.maxMarks : 0;
      autoMarks += out.marksAwarded;
    } else if (a.type === 'theory') {
      if ((a.theoryText || '').trim()) {
        out.status = 'pending';
        out.feedback = '';
        pendingMarks += a.maxMarks;
      } else {
        out.feedback = 'No answer submitted';
      }
    } else if (a.type === 'coding') {
      const hasCode = (a.code || '').trim().length > 0;
      const cr = a.codeResult;
      if (!hasCode) {
        out.feedback = 'No code submitted';
      } else if (cr && cr.codeHash === codeHash(a.language, a.code)) {
        out.marksAwarded = cr.marks;
        out.feedback = cr.status === 'compile_error' ? 'Compilation error' : `${cr.passed} of ${cr.total} test cases passed`;
        autoMarks += out.marksAwarded;
      } else {
        out.status = 'pending';
        // never silent: say WHY the code has no marks yet
        out.feedback = `Could not be evaluated automatically: ${a.evalError || 'the code runner was not available when the test was submitted'}`;
        pendingMarks += a.maxMarks;
      }
    }
    return out;
  });

  return { answers: graded, autoMarks: round2(autoMarks), pendingMarks: round2(pendingMarks) };
}

/*
 * Totals of an attempt, calculated from its answers (never from numbers sent by a browser):
 *   autoMarks    : graded by the server (MCQ, code evaluation, blank answers)
 *   manualMarks  : given by the admin
 *   pendingMarks : maximum marks of answers still waiting for evaluation
 * The result is "evaluated" (released to the student) only when nothing is pending.
 */
function computeTotals(answers, totalMarks) {
  let auto = 0, manual = 0, pending = 0;
  for (const a of answers) {
    if (a.status === 'graded') {
      if (a.gradedBy === 'admin') manual += a.marksAwarded || 0;
      else auto += a.marksAwarded || 0;
    } else if (a.status === 'pending') {
      pending += a.maxMarks;
    }
  }
  const autoMarks = round2(auto), manualMarks = round2(manual), pendingMarks = round2(pending);
  const complete = pendingMarks === 0;
  const finalMarks = complete ? round2(autoMarks + manualMarks) : null;
  return {
    autoMarks, manualMarks, pendingMarks,
    status: complete ? 'evaluated' : 'submitted',
    finalMarks,
    percentage: complete && totalMarks > 0 ? round2((finalMarks / totalMarks) * 100) : null,
  };
}

module.exports = { gradeAnswers, computeTotals, round2 };
