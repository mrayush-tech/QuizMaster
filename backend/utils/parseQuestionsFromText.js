// Turns the plain text of a question paper (extracted from a PDF) into question objects.
// Plain JavaScript, no dependencies, so it can be tested without a database.
//
// Understands (and mixes) these layouts:
//   1. What is 2 + 2?            Q1) / Q.1 / Question 1: / 1) are accepted too
//   A) 3   B) 4   C) 5   D) 6    options on separate lines OR all on one line; A. / (A) / a) are accepted too
//   Answer: B                    Ans: B / Correct Answer: (b) / Correct option: B
//   ... or an "Answer Key" list at the end:   1-B  2-C  3. D  or  1) A
//   [2 marks] / (5 marks)        optional marks at the end of a question
// A numbered question WITHOUT options becomes a THEORY question.
//
// Returns { questions, notes }. Every question has `warnings`: things the teacher must check before importing.

const OPT_LETTERS = ['A', 'B', 'C', 'D'];

const clean = (s) => s.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim();

// Starts of numbered questions, in order. Numbers must go 1,2,3… so "2. something" inside a question is not a new question.
function findQuestionStarts(lines) {
  const starts = [];
  const re = /^\s*(?:q(?:uestion)?\s*\.?\s*)?(\d{1,3})\s*[.):\-]\s*(.*)$/i;
  let expected = null;
  lines.forEach((line, i) => {
    const m = line.match(re);
    if (!m) return;
    const n = Number(m[1]);
    if (expected === null ? n <= 3 : n === expected) {
      // a lone "A) ..." style line is never a question; a bare number line like "2024" is excluded by the \d{1,3} above
      starts.push({ line: i, number: n, first: m[2] });
      expected = n + 1;
    }
  });
  return starts;
}

// "1-B 2-C 3. D" -> { 1: 'B', 2: 'C', 3: 'D' }
function parseAnswerKey(text) {
  const key = {};
  const re = /(\d{1,3})\s*[.):\-–=]?\s*\(?([A-Da-d])\)?(?=\s|,|;|$)/g;
  let m;
  while ((m = re.exec(text))) key[Number(m[1])] = m[2].toUpperCase();
  return key;
}

// Splits "question text A) x B) y C) z D) w" into the text and four options (A, B, C, D in this order).
function splitOptions(body) {
  const re = /(?:^|\s)\(?([A-Da-d])[.):]\s+/g;
  const hits = [];
  let m;
  while ((m = re.exec(body))) hits.push({ letter: m[1].toUpperCase(), start: m.index, end: m.index + m[0].length });
  // choose the LAST complete run A,B,C,D (question text itself may contain "A. " earlier)
  let best = null;
  for (let i = 0; i < hits.length; i++) {
    if (hits[i].letter !== 'A') continue;
    const run = [hits[i]];
    for (let j = i + 1; j < hits.length && run.length < 4; j++) {
      if (hits[j].letter === OPT_LETTERS[run.length]) run.push(hits[j]);
    }
    if (run.length >= 2) best = run; // keep the later run when there are several
  }
  if (!best) return { text: body, options: [] };
  const options = best.map((h, i) => body.slice(h.end, i + 1 < best.length ? best[i + 1].start : body.length).trim());
  return { text: body.slice(0, best[0].start).trim(), options };
}

function parseQuestionsFromText(rawText, { mcqMarks = 1, theoryMarks = 5 } = {}) {
  const notes = [];
  let text = String(rawText || '').replace(/\r\n?/g, '\n').replace(/\f/g, '\n');

  // answer key at the end ("Answer Key", "Answers", "Solutions")
  let key = {};
  const keyHead = text.match(/^\s*(?:answer\s*key|answers?|solutions?|ans\.?\s*key)\s*[:\-]?\s*$/im);
  if (keyHead) {
    key = parseAnswerKey(text.slice(keyHead.index + keyHead[0].length));
    text = text.slice(0, keyHead.index);
    notes.push(`Answer key found for ${Object.keys(key).length} question(s).`);
  }

  const lines = text.split('\n');
  const starts = findQuestionStarts(lines);
  if (starts.length === 0) {
    return { questions: [], notes: ['No numbered questions found. Questions must look like "1. ..." or "Q1) ...".'] };
  }

  const questions = starts.map((st, idx) => {
    const endLine = idx + 1 < starts.length ? starts[idx + 1].line : lines.length;
    const blockLines = [st.first, ...lines.slice(st.line + 1, endLine)];
    let block = blockLines.join('\n');
    const warnings = [];

    // "Explanation: ..." is not part of the question
    block = block.replace(/\n?\s*(?:explanation|solution|hint)\s*:[\s\S]*$/i, '');

    // marks: "[2 marks]" / "(5 marks)" anywhere (last one wins), or a bare "[3]" at the very end
    let marks = null;
    const unitRe = /[\[(]\s*(\d+(?:\.\d{1,2})?)\s*(?:marks?|m|pts?|points?)\s*[\])]/gi;
    let um;
    let lastUnit = null;
    while ((um = unitRe.exec(block))) lastUnit = um;
    if (lastUnit) {
      marks = Number(lastUnit[1]);
      block = block.slice(0, lastUnit.index) + block.slice(lastUnit.index + lastUnit[0].length);
    } else {
      const bare = block.match(/[\[(]\s*(\d+(?:\.\d{1,2})?)\s*[\])]\s*$/);
      if (bare) {
        marks = Number(bare[1]);
        block = block.slice(0, bare.index);
      }
    }

    // inline answer ("Answer: B", "Correct option: (c)")
    let answerLetter = null;
    const ans = block.match(/(?:^|\n|\s)(?:correct\s+)?(?:answer|ans|correct\s+option|correct)\s*[:\-=]\s*\(?([A-Da-d])\b\)?[^\n]*/i);
    if (ans) {
      answerLetter = ans[1].toUpperCase();
      block = block.replace(ans[0], ' ');
    }

    const flat = clean(block.replace(/\n/g, ' '));
    const { text: qText, options } = splitOptions(flat);

    if (options.length >= 2) {
      // ---- MCQ ----
      if (options.length !== 4) warnings.push(`Found ${options.length} options. A question needs exactly 4 (A, B, C, D).`);
      while (options.length < 4) options.push('');
      let correct = null;
      const letter = answerLetter || key[st.number] || null;
      if (letter) correct = OPT_LETTERS.indexOf(letter);
      else warnings.push('Correct answer not found. Choose it before importing.');
      if (correct !== null && correct < 0) correct = null;
      if (qText.length < 5) warnings.push('Question text is too short.');
      return { number: st.number, type: 'mcq', questionText: qText, options: options.slice(0, 4), correctAnswer: correct, marks: marks || mcqMarks, warnings };
    }

    // ---- THEORY (no options) ----
    const body = clean(flat);
    if (body.length < 5) warnings.push('Question text is too short.');
    return {
      number: st.number, type: 'theory', questionText: body, title: body.length > 100 ? `${body.slice(0, 97)}...` : body,
      marks: marks || theoryMarks, warnings,
    };
  });

  const mcq = questions.filter((q) => q.type === 'mcq').length;
  notes.unshift(`Found ${questions.length} question(s): ${mcq} multiple-choice, ${questions.length - mcq} theory.`);
  return { questions, notes };
}

module.exports = { parseQuestionsFromText };
