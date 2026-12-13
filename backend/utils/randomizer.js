const crypto = require('crypto');

// Unbiased Fisher-Yates shuffle using crypto randomness. Returns a new array.
const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// questions: the teacher's ordered list. test: { randomSelection:{enabled,count}, randomOrder }
// Selection ON  -> a random subset of `count` questions (different for every student)
// Order ON      -> the chosen questions are shuffled; OFF -> they stay in the teacher's order
const buildPaper = (questions, test) => {
  let paper = [...questions];
  const sel = test.randomSelection || {};
  if (sel.enabled === true && Number.isInteger(sel.count) && sel.count > 0 && sel.count < paper.length) {
    const keep = new Set(shuffle(paper.map((_, i) => i)).slice(0, sel.count));
    paper = paper.filter((_, i) => keep.has(i)); // subset keeps the teacher's order until shuffled below
  }
  if (test.randomOrder === true) paper = shuffle(paper);
  return paper;
};

module.exports = { shuffle, buildPaper };
