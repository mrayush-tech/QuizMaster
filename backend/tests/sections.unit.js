// No database needed: sections may be MCQ-only, Theory-only, Coding-only or mixed.   npm run test:sections
const assert = require('assert');
const S = require('../utils/sections');
let ok = 0, bad = 0;
const t = (n, f) => { try { f(); ok++; console.log('PASS ', n); } catch (e) { bad++; console.log('FAIL ', n, '->', e.message); } };
const sec = (name, mcq, desc, i) => ({ _id: `s${i}`, name, mcq, descriptive: desc });
const q = (id, type, marks, section) => ({ _id: id, type, marks, section });
const off = { marks: 0, randomSelection: false };

t('marks 0 is accepted and the group is switched off (no "marks must be more than 0")', () => {
  const r = S.normalizeSections([{ name: 'Section A', mcq: { marks: 2 }, descriptive: { marks: 0, randomSelection: true, pickCount: '' } }]);
  assert(!r.error, r.error);
  assert.deepStrictEqual(r.value[0].descriptive, { marks: 0, randomSelection: false });
});
t('negative / too many decimals still rejected for an enabled type', () => {
  assert(S.normalizeSections([{ name: 'A', mcq: { marks: -1 }, descriptive: { marks: 0 } }]).error);
  assert(S.normalizeSections([{ name: 'A', mcq: { marks: 1.234 }, descriptive: { marks: 0 } }]).error);
});
t('MCQ-only section publishes', () => {
  const s = [sec('Section A', { marks: 2 }, off, 1)];
  const r = S.publishCheck(s, [q(1, 'mcq', 2, 's1'), q(2, 'mcq', 2, 's1')]);
  assert(!r.problem, r.problem); assert.strictEqual(r.totalMarks, 4);
});
t('Theory-only section publishes', () => {
  const r = S.publishCheck([sec('Section A', off, { marks: 5 }, 1)], [q(1, 'theory', 5, 's1'), q(2, 'theory', 5, 's1')]);
  assert(!r.problem, r.problem); assert.strictEqual(r.totalMarks, 10);
});
t('Coding-only section publishes', () => {
  const r = S.publishCheck([sec('Section A', off, { marks: 10 }, 1)], [q(1, 'coding', 10, 's1')]);
  assert(!r.problem, r.problem); assert.strictEqual(r.totalMarks, 10);
});
t('mixed sections: A = MCQ only, B = Theory only, C = both', () => {
  const s = [sec('A', { marks: 2 }, off, 1), sec('B', off, { marks: 5 }, 2), sec('C', { marks: 1 }, { marks: 4 }, 3)];
  const qs = [q(1, 'mcq', 2, 's1'), q(2, 'theory', 5, 's2'), q(3, 'mcq', 1, 's3'), q(4, 'coding', 4, 's3')];
  const r = S.publishCheck(s, qs); assert(!r.problem, r.problem); assert.strictEqual(r.totalMarks, 12);
  const paper = S.buildSectionedPaper(qs, { sections: s, randomOrder: false });
  assert.strictEqual(paper.length, 4);
  assert.strictEqual(S.verifyPaper(paper, { sections: s, totalMarks: 12 }), '');
});
t('enabled type with 0 questions in a non-random section is simply empty (ignored)', () => {
  const r = S.publishCheck([sec('A', { marks: 2 }, { marks: 5 }, 1)], [q(1, 'mcq', 2, 's1')]);
  assert(!r.problem, r.problem); assert.strictEqual(r.totalMarks, 2);
});
t('enabled random type with too few questions is still an error', () => {
  const s = [sec('A', { marks: 2, randomSelection: true, pickCount: 3 }, off, 1)];
  assert(/only 1/.test(S.publishCheck(s, [q(1, 'mcq', 2, 's1')]).problem));
});
t('questions in a switched-off type block publishing with a clear message', () => {
  const r = S.publishCheck([sec('A', { marks: 2 }, off, 1)], [q(1, 'mcq', 2, 's1'), q(2, 'theory', 5, 's1')]);
  assert(/switched off/.test(r.problem), r.problem);
});
t('a section with every type off, or no questions, still cannot be published', () => {
  assert(/no questions/.test(S.publishCheck([sec('A', off, off, 1)], []).problem));
});
t('plan marks the disabled group and ignores it in counts', () => {
  const p = S.buildPlan([sec('A', { marks: 2 }, off, 1)], [q(1, 'mcq', 2, 's1')]);
  assert.strictEqual(p.sections[0].groups.descriptive.enabled, false);
  assert.strictEqual(p.totalCount, 1); assert.strictEqual(p.totalMarks, 2);
});
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
