// Helpers for section-wise tests. The backend (utils/sections.js) re-checks everything.
export const GROUPS = ['mcq', 'descriptive'];
export const GROUP_LABEL = { mcq: 'MCQ', descriptive: 'Theory / Coding' };
export const DEFAULT_MARKS = { mcq: 2, descriptive: 5 };
export const groupOfType = (type) => (type === 'mcq' ? 'mcq' : 'descriptive');

const letter = (i) => String.fromCharCode(65 + (i % 26));

export const newSection = (index = 0) => ({
  name: `Section ${letter(index)}`,
  mcq: { marks: DEFAULT_MARKS.mcq, randomSelection: false, pickCount: '', attemptCount: '' },
  descriptive: { marks: DEFAULT_MARKS.descriptive, randomSelection: false, pickCount: '', attemptCount: '' },
});

// server sections -> form rows
export const sectionsToForm = (sections) =>
  (sections || []).map((s) => ({
    _id: s._id,
    name: s.name,
    mcq: { marks: s.mcq.marks, randomSelection: s.mcq.randomSelection === true, pickCount: s.mcq.pickCount ?? '', attemptCount: s.mcq.attemptCount ?? '' },
    descriptive: { marks: s.descriptive.marks, randomSelection: s.descriptive.randomSelection === true, pickCount: s.descriptive.pickCount ?? '', attemptCount: s.descriptive.attemptCount ?? '' },
  }));

// Quick check for a nicer message; the server is the real validator. Returns '' when fine.
export const checkSections = (rows) => {
  const names = new Set();
  for (let i = 0; i < rows.length; i++) {
    const s = rows[i];
    const name = s.name.trim();
    if (!name) return `Section ${i + 1}: enter a name`;
    if (names.has(name.toLowerCase())) return `Two sections are called "${name}"`;
    names.add(name.toLowerCase());
    for (const g of GROUPS) {
      const c = s[g];
      const m = c.marks === '' || c.marks === null || c.marks === undefined ? 0 : Number(c.marks);
      // marks 0 (or empty) = this question type is not used in the section: nothing else is checked for it
      if (!Number.isFinite(m) || m < 0 || m > 1000) return `${name} – ${GROUP_LABEL[g]}: marks must be 0 (not used) or between 0.01 and 1000`;
      if (m === 0) continue;
      if (c.randomSelection) {
        const p = Number(c.pickCount);
        if (!Number.isInteger(p) || p < 1) return `${name} – ${GROUP_LABEL[g]}: enter how many questions each student gets`;
      }
      if (String(c.attemptCount).trim() !== '') {
        const a = Number(c.attemptCount);
        if (!Number.isInteger(a) || a < 1) return `${name} – ${GROUP_LABEL[g]}: "attempt any" must be a whole number, at least 1`;
        if (c.randomSelection && a > Number(c.pickCount)) return `${name} – ${GROUP_LABEL[g]}: "attempt any" cannot be more than the questions shown to a student`;
      }
    }
  }
  return '';
};

export const sectionsToPayload = (rows) =>
  rows.map((s) => ({
    ...(s._id ? { _id: s._id } : {}),
    name: s.name.trim(),
    ...Object.fromEntries(GROUPS.map((g) => [g, {
      marks: s[g].marks === '' || s[g].marks === null || s[g].marks === undefined ? 0 : Number(s[g].marks),
      randomSelection: s[g].randomSelection === true && Number(s[g].marks) > 0,
      ...(Number(s[g].marks) > 0 && String(s[g].pickCount).trim() !== '' ? { pickCount: Number(s[g].pickCount) } : {}),
      ...(Number(s[g].marks) > 0 && String(s[g].attemptCount).trim() !== '' ? { attemptCount: Number(s[g].attemptCount) } : {}),
    }])),
  }));
