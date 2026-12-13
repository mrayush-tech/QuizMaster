export const TYPE_LABELS = { mcq: 'MCQ', coding: 'Coding', theory: 'Theory' };
export const TYPE_PILL = { mcq: 'pill-blue', coding: 'pill-green', theory: 'pill-amber' };

export const LANGUAGES = [
  { value: 'python', label: 'Python' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'java', label: 'Java' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
];
export const LANGUAGE_LABEL = Object.fromEntries(LANGUAGES.map((l) => [l.value, l.label]));

// One-line description of a question for lists
export const summaryOf = (q) => {
  if (q.type === 'mcq') return `Correct answer: ${'ABCD'[q.correctAnswer]}. ${q.options[q.correctAnswer]}`;
  if (q.type === 'coding') {
    const n = q.coding?.testCases?.length || 0;
    const hidden = (q.coding?.testCases || []).filter((t) => t.isHidden).length;
    const langs = (q.coding?.languages || []).map((l) => LANGUAGE_LABEL[l]).join(', ');
    return `${n} test case${n === 1 ? '' : 's'} (${hidden} hidden) · ${langs}`;
  }
  return q.theory?.guidelines ? 'Evaluated manually using your guidelines' : 'Evaluated manually';
};
