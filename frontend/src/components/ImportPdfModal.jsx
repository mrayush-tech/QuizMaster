import { useState } from 'react';
import api, { getErrorMessage } from '../api/axios';
import Alert from './Alert';
import Modal from './Modal';
import { groupOfType } from '../utils/sections';

const readBase64 = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error('The file could not be read'));
    r.readAsDataURL(file);
  });

// A question is ready when MCQ: 4 different options + a chosen correct answer; theory: text only.
const problemOf = (q) => {
  if (!q.questionText || q.questionText.trim().length < 5) return 'Question text is too short';
  if (!(Number(q.marks) > 0)) return 'Marks must be more than 0';
  if (q.type === 'mcq') {
    if (q.options.some((o) => !o.trim())) return 'All 4 options are needed';
    if (new Set(q.options.map((o) => o.trim().toLowerCase())).size !== 4) return 'The 4 options must be different';
    if (q.correctAnswer === null || q.correctAnswer === undefined) return 'Choose the correct answer';
  }
  return '';
};

// Teacher picks a PDF -> the server finds the questions -> teacher checks / fixes them -> all are added to the test.
export default function ImportPdfModal({ test, onClose, onImported }) {
  const [step, setStep] = useState('pick'); // pick | review
  const [file, setFile] = useState(null);
  const [mcqMarks, setMcqMarks] = useState(1);
  const [theoryMarks, setTheoryMarks] = useState(5);
  const [items, setItems] = useState([]);
  const [notes, setNotes] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const room = 100 - test.questions.length;

  // Sectioned test: imported questions go into ONE chosen section and take that section's marks (the server checks this too)
  const sections = test.sections || [];
  const sectioned = sections.length > 0;
  const [sectionId, setSectionId] = useState(sections[0]?._id || '');
  const section = sections.find((x) => x._id === sectionId);
  const marksOf = (q) => (sectioned && section ? section[groupOfType(q.type)].marks : Number(q.marks));

  const read = async () => {
    if (!file) return setError('Choose a PDF file');
    if (file.size > 10 * 1024 * 1024) return setError('The PDF is larger than 10 MB');
    setBusy(true); setError('');
    try {
      const data = await readBase64(file);
      const { data: res } = await api.post(`/tests/${test._id}/import-pdf`, { data, mcqMarks: sectioned && section ? section.mcq.marks : Number(mcqMarks), theoryMarks: sectioned && section ? section.descriptive.marks : Number(theoryMarks) });
      if (res.questions.length === 0) { setError(res.notes.join(' ')); return; }
      setNotes(res.notes);
      setItems(res.questions.map((q) => ({ ...q, include: true })));
      setStep('review');
    } catch (err) { setError(getErrorMessage(err)); } finally { setBusy(false); }
  };

  const patch = (i, p) => setItems((list) => list.map((q, k) => (k === i ? { ...q, ...p } : q)));
  const chosen = items.filter((q) => q.include);
  const broken = chosen.filter((q) => problemOf(q));

  const doImport = async () => {
    setBusy(true); setError('');
    try {
      const body = chosen.map((q) => (q.type === 'mcq'
        ? { type: 'mcq', marks: marksOf(q), questionText: q.questionText.trim(), options: q.options.map((o) => o.trim()), correctAnswer: q.correctAnswer }
        : { type: 'theory', marks: marksOf(q), title: (q.title || q.questionText).trim().slice(0, 150), questionText: q.questionText.trim(), theory: { guidelines: '' } }));
      const { data } = await api.post(`/tests/${test._id}/questions/bulk`, { questions: body, setTotalMarks: true, ...(sectioned ? { section: sectionId } : {}) });
      onImported(data);
    } catch (err) { setError(getErrorMessage(err)); setBusy(false); }
  };

  return (
    <Modal
      wide
      title="Import questions from a PDF"
      onClose={onClose}
      footer={step === 'pick' ? (
        <><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={read} disabled={busy || !file}>{busy ? 'Reading PDF…' : 'Read questions'}</button></>
      ) : (
        <><button className="btn btn-ghost" onClick={() => setStep('pick')} disabled={busy}>Back</button>
          <button className="btn btn-green" onClick={doImport} disabled={busy || chosen.length === 0 || broken.length > 0 || chosen.length > room}>
            {busy ? 'Adding…' : `Add ${chosen.length} question${chosen.length === 1 ? '' : 's'} to the test`}
          </button></>
      )}
    >
      <Alert>{error}</Alert>

      {step === 'pick' && (
        <>
          <p className="muted">Upload a question paper PDF (with selectable text, not a scanned photo). Numbered questions with A/B/C/D options become multiple-choice questions, numbered questions without options become theory questions.</p>
          <div className="field">
            <label htmlFor="pdf">PDF file</label>
            <input id="pdf" type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
          {sectioned && (
            <div className="field">
              <label htmlFor="isec">Add the questions to section</label>
              <select id="isec" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                {sections.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
              </select>
              <small className="muted">MCQs get {section?.mcq.marks} marks and theory questions {section?.descriptive.marks} marks, as set for this section.</small>
            </div>
          )}
          <div className="form-grid">
            <div className="field"><label htmlFor="mm">Marks per MCQ (if the PDF gives none)</label><input id="mm" type="number" min="0.5" step="0.5" value={mcqMarks} onChange={(e) => setMcqMarks(e.target.value)} disabled={sectioned} /></div>
            <div className="field"><label htmlFor="tm">Marks per theory question (if none)</label><input id="tm" type="number" min="0.5" step="0.5" value={theoryMarks} onChange={(e) => setTheoryMarks(e.target.value)} disabled={sectioned} /></div>
          </div>
          <details className="small muted">
            <summary>How should the PDF look?</summary>
            <pre className="small">{`1. Which keyword is used to inherit a class?
A) this   B) extends   C) implements   D) super
Answer: B                       (or an "Answer Key" list at the end: 1-B 2-C)

2. Explain polymorphism. [5 marks]      <- no options = theory question`}</pre>
          </details>
        </>
      )}

      {step === 'review' && (
        <>
          <Alert type="info">{notes.join(' ')} Check each question below. You can fix the text, options, answer and marks. Untick a question to skip it.</Alert>
          {chosen.length > room && <Alert>This test has room for only {room} more questions. Untick some.</Alert>}
          <div className="import-list">
            {items.map((q, i) => {
              const problem = q.include ? problemOf(q) : '';
              return (
                <div key={i} className={`import-item ${problem ? 'import-bad' : ''}`}>
                  <div className="import-head">
                    <label><input type="checkbox" checked={q.include} onChange={(e) => patch(i, { include: e.target.checked })} /> <strong>#{q.number}</strong> <span className={`pill ${q.type === 'mcq' ? 'pill-blue' : 'pill-amber'}`}>{q.type === 'mcq' ? 'MCQ' : 'Theory'}</span></label>
                    <label className="small">Marks <input className="import-marks" type="number" min="0.5" step="0.5" value={sectioned ? marksOf(q) : q.marks} onChange={(e) => patch(i, { marks: e.target.value })} disabled={sectioned} /></label>
                  </div>
                  {q.include && (
                    <>
                      <textarea rows={2} value={q.questionText} onChange={(e) => patch(i, { questionText: e.target.value, ...(q.type === 'theory' ? { title: e.target.value.slice(0, 100) } : {}) })} />
                      {q.type === 'mcq' && q.options.map((o, k) => (
                        <div key={k} className="import-opt">
                          <input type="radio" name={`c${i}`} checked={q.correctAnswer === k} onChange={() => patch(i, { correctAnswer: k })} aria-label={`Option ${'ABCD'[k]} is correct`} />
                          <span className="letter">{'ABCD'[k]}</span>
                          <input value={o} onChange={(e) => patch(i, { options: q.options.map((x, n) => (n === k ? e.target.value : x)) })} />
                        </div>
                      ))}
                      {(q.warnings.length > 0 || problem) && <p className="small import-warn">{problem || q.warnings.join(' ')}</p>}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {broken.length > 0 && <p className="small import-warn">{broken.length} question(s) need a fix before you can add them (marked in red).</p>}
        </>
      )}
    </Modal>
  );
}
