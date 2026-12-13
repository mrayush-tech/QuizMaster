import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useDraft } from '../hooks/useDraft';
import { getErrorMessage } from '../api/axios';
import Alert from './Alert';
import Modal from './Modal';
import { LANGUAGES, TYPE_LABELS } from '../utils/questionTypes';
import { groupOfType, GROUP_LABEL } from '../utils/sections';

const emptyTestCase = () => ({ input: '', expectedOutput: '', isHidden: true, weight: 1 });

// Starting values for each question type (or the values of the question being edited)
const initialForm = (type, q, sections = [], defaultSection = '') => {
  // Sectioned test: the section decides the marks (MCQ 2, Theory/Coding 5 by default, changeable per section)
  const sectionId = sections.length ? String(q?.section || defaultSection || sections[0]._id) : '';
  const sec = sections.find((x) => String(x._id) === sectionId);
  const common = {
    section: sectionId,
    marks: sec ? sec[groupOfType(type)].marks : q ? q.marks : type === 'coding' ? 10 : type === 'theory' ? 5 : 2,
  };
  if (type === 'mcq') {
    return { ...common, title: q?.title || '', questionText: q?.questionText || '', options: q ? [...q.options] : ['', '', '', ''], correctAnswer: q?.correctAnswer ?? 0 };
  }
  if (type === 'theory') {
    return { ...common, title: q?.title || '', questionText: q?.questionText || '', guidelines: q?.theory?.guidelines || '' };
  }
  const c = q?.coding;
  return {
    ...common,
    title: q?.title || '',
    questionText: q?.questionText || '',
    inputFormat: c?.inputFormat || '',
    outputFormat: c?.outputFormat || '',
    constraints: c?.constraints || '',
    sampleInput: c?.sampleInput || '',
    sampleOutput: c?.sampleOutput || '',
    languages: c ? [...c.languages] : ['python', 'javascript', 'java', 'cpp'],
    scoringMode: c?.scoringMode || 'proportional',
    timeLimitSeconds: c?.timeLimitSeconds ?? 2,
    memoryLimitMb: c?.memoryLimitMb ?? 256,
    testCases: c ? c.testCases.map((t) => ({ ...t })) : [emptyTestCase()],
  };
};

// Same rules as the backend (utils/validateTestQuestion.js). The backend re-checks everything.
const validate = (type, f) => {
  const marks = Number(f.marks);
  if (!Number.isFinite(marks) || marks <= 0 || marks > 1000) return 'Marks must be greater than 0 and at most 1000';
  if (type === 'mcq') {
    if (f.title.length > 150) return 'Title must be at most 150 characters';
    if (f.questionText.trim().length < 5) return 'Question must be at least 5 characters';
    const opts = f.options.map((o) => o.trim());
    if (opts.some((o) => !o)) return 'Fill in all four options';
    if (new Set(opts.map((o) => o.toLowerCase())).size !== 4) return 'The four options must be different';
    return '';
  }
  if (f.title.trim().length < 3) return 'Title must be at least 3 characters';
  if (type === 'theory') return f.questionText.trim().length < 5 ? 'Description must be at least 5 characters' : '';
  if (f.questionText.trim().length < 10) return 'Problem statement must be at least 10 characters';
  if (f.languages.length === 0) return 'Select at least one allowed language';
  const t = Number(f.timeLimitSeconds);
  if (!Number.isFinite(t) || t < 1 || t > 10) return 'Time limit must be between 1 and 10 seconds';
  if (String(f.memoryLimitMb).trim() !== '') {
    const m = Number(f.memoryLimitMb);
    if (!Number.isInteger(m) || m < 16 || m > 2048) return 'Memory limit must be a whole number from 16 to 2048 MB (or leave it empty for the server default)';
  }
  if (f.testCases.length === 0) return 'Add at least one test case';
  for (let i = 0; i < f.testCases.length; i++) {
    const tc = f.testCases[i];
    if (!tc.expectedOutput.trim()) return `Test case ${i + 1}: expected output is required`;
    const w = Number(tc.weight);
    if (!Number.isFinite(w) || w < 0.1 || w > 100) return `Test case ${i + 1}: weight must be between 0.1 and 100`;
  }
  return '';
};

const toPayload = (type, f) => {
  const base = { type, marks: Number(f.marks), ...(f.section ? { section: f.section } : {}) };
  if (type === 'mcq') {
    return { ...base, ...(f.title.trim() ? { title: f.title.trim() } : {}), questionText: f.questionText.trim(), options: f.options.map((o) => o.trim()), correctAnswer: Number(f.correctAnswer) };
  }
  if (type === 'theory') {
    return { ...base, title: f.title.trim(), questionText: f.questionText.trim(), theory: { guidelines: f.guidelines.trim() } };
  }
  return {
    ...base,
    title: f.title.trim(),
    questionText: f.questionText.trim(),
    coding: {
      inputFormat: f.inputFormat, outputFormat: f.outputFormat, constraints: f.constraints,
      sampleInput: f.sampleInput, sampleOutput: f.sampleOutput,
      languages: f.languages, scoringMode: f.scoringMode, timeLimitSeconds: Number(f.timeLimitSeconds),
      ...(String(f.memoryLimitMb).trim() !== '' ? { memoryLimitMb: Number(f.memoryLimitMb) } : {}),
      testCases: f.testCases.map((t) => ({ input: t.input, expectedOutput: t.expectedOutput, isHidden: t.isHidden, weight: Number(t.weight) })),
    },
  };
};

export default function QuestionEditorModal({ type, question, sections = [], defaultSection = '', onSave, onClose }) {
  const { user } = useAuth();
  // a NEW question is kept as a draft in this browser (per teacher, per test, per type) until it is saved
  const [form, setForm, clearDraft, restored] = useDraft(`qm_draft_q_${user._id}_${window.location.pathname}_${type}`, initialForm(type, question, sections, defaultSection), !question);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const sectioned = sections.length > 0;
  const currentSection = sections.find((x) => String(x._id) === String(form.section));
  // choosing another section takes over that section's marks for this kind of question
  const chooseSection = (e) => {
    const next = sections.find((x) => String(x._id) === e.target.value);
    setForm({ ...form, section: e.target.value, ...(next ? { marks: next[groupOfType(type)].marks } : {}) });
  };
  const marksInput = (
    <>
      <input id="q-marks" type="number" min="0.5" step="any" value={form.marks} onChange={set('marks')} disabled={sectioned} />
      {sectioned && <small className="muted">Set by the section. Change it in “Edit details”.</small>}
    </>
  );

  const submit = async () => {
    const problem = validate(type, form);
    if (problem) return setError(problem);
    setSaving(true);
    setError('');
    try {
      await onSave(toPayload(type, form)); // parent closes the modal on success
      clearDraft();
    } catch (err) {
      setError(getErrorMessage(err));
      setSaving(false);
    }
  };

  const setOption = (i, value) => {
    const options = [...form.options];
    options[i] = value;
    setForm({ ...form, options });
  };
  const toggleLanguage = (value) => {
    const has = form.languages.includes(value);
    setForm({ ...form, languages: has ? form.languages.filter((l) => l !== value) : [...form.languages, value] });
  };
  const setCase = (i, patch) => {
    const testCases = form.testCases.map((t, idx) => (idx === i ? { ...t, ...patch } : t));
    setForm({ ...form, testCases });
  };

  return (
    <Modal
      wide
      title={`${question ? 'Edit' : 'Add'} ${TYPE_LABELS[type]} question`}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? 'Saving…' : 'Save question'}</button>
        </>
      }
    >
      {restored && (
        <Alert type="info">
          Your unsaved question from last time was restored.{' '}
          <button className="link-btn" onClick={() => { clearDraft(); window.location.reload(); }}>Start a new empty one</button>
        </Alert>
      )}
      <Alert>{error}</Alert>

      {sectioned && (
        <div className="field">
          <label htmlFor="q-section">Section</label>
          <select id="q-section" value={form.section} onChange={chooseSection}>
            {sections.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
          </select>
          {currentSection && <small className="muted">{GROUP_LABEL[groupOfType(type)]} questions in {currentSection.name} carry {currentSection[groupOfType(type)].marks} marks each.</small>}
        </div>
      )}

      {/* ---------------- MCQ ---------------- */}
      {type === 'mcq' && (
        <>
          <div className="field">
            <label htmlFor="q-title">Question title (optional)</label>
            <input id="q-title" value={form.title} onChange={set('title')} autoFocus />
          </div>
          <div className="field">
            <label htmlFor="q-text">Question</label>
            <textarea id="q-text" rows="3" value={form.questionText} onChange={set('questionText')} />
          </div>
          <fieldset className="options-fieldset">
            <legend>Options (select the correct one)</legend>
            {form.options.map((opt, i) => (
              <div className="option-row" key={i}>
                <input type="radio" name="correct" checked={Number(form.correctAnswer) === i}
                  onChange={() => setForm({ ...form, correctAnswer: i })} aria-label={`Option ${'ABCD'[i]} is correct`} />
                <span className="letter">{'ABCD'[i]}</span>
                <input value={opt} onChange={(e) => setOption(i, e.target.value)} placeholder={`Option ${'ABCD'[i]}`} aria-label={`Option ${'ABCD'[i]}`} />
              </div>
            ))}
          </fieldset>
          <div className="field narrow">
            <label htmlFor="q-marks">Marks</label>
            {marksInput}
          </div>
        </>
      )}

      {/* ---------------- THEORY ---------------- */}
      {type === 'theory' && (
        <>
          <div className="field">
            <label htmlFor="q-title">Question title</label>
            <input id="q-title" value={form.title} onChange={set('title')} autoFocus />
          </div>
          <div className="field">
            <label htmlFor="q-text">Question description</label>
            <textarea id="q-text" rows="4" value={form.questionText} onChange={set('questionText')} />
          </div>
          <div className="field">
            <label htmlFor="q-guide">Expected answer / evaluation guidelines</label>
            <textarea id="q-guide" rows="4" value={form.guidelines} onChange={set('guidelines')} />
            <small className="muted">Only you can see this. Students never receive it.</small>
          </div>
          <div className="field narrow">
            <label htmlFor="q-marks">Maximum marks</label>
            {marksInput}
          </div>
        </>
      )}

      {/* ---------------- CODING ---------------- */}
      {type === 'coding' && (
        <>
          <div className="field">
            <label htmlFor="q-title">Problem title</label>
            <input id="q-title" value={form.title} onChange={set('title')} autoFocus />
          </div>
          <div className="field">
            <label htmlFor="q-text">Problem statement</label>
            <textarea id="q-text" rows="5" value={form.questionText} onChange={set('questionText')} />
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="q-in">Input format</label>
              <textarea id="q-in" rows="2" value={form.inputFormat} onChange={set('inputFormat')} />
            </div>
            <div className="field">
              <label htmlFor="q-out">Output format</label>
              <textarea id="q-out" rows="2" value={form.outputFormat} onChange={set('outputFormat')} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="q-con">Constraints</label>
            <textarea id="q-con" rows="2" value={form.constraints} onChange={set('constraints')} />
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="q-si">Sample input</label>
              <textarea id="q-si" className="mono" rows="3" value={form.sampleInput} onChange={set('sampleInput')} />
            </div>
            <div className="field">
              <label htmlFor="q-so">Sample output</label>
              <textarea id="q-so" className="mono" rows="3" value={form.sampleOutput} onChange={set('sampleOutput')} />
            </div>
          </div>

          <fieldset className="options-fieldset">
            <legend>Allowed programming languages</legend>
            <div className="checks">
              {LANGUAGES.map((l) => (
                <label key={l.value} className="check">
                  <input type="checkbox" checked={form.languages.includes(l.value)} onChange={() => toggleLanguage(l.value)} /> {l.label}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="form-grid form-grid-3">
            <div className="field">
              <label htmlFor="q-marks">Marks</label>
              {marksInput}
            </div>
            <div className="field">
              <label htmlFor="q-mode">Scoring rule</label>
              <select id="q-mode" value={form.scoringMode} onChange={set('scoringMode')}>
                <option value="proportional">Proportional (marks per test case passed)</option>
                <option value="all_or_nothing">All or nothing (every test case must pass)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="q-time">Time limit per test case (s)</label>
              <input id="q-time" type="number" min="1" max="10" value={form.timeLimitSeconds} onChange={set('timeLimitSeconds')} />
            </div>
          </div>
          <div className="field narrow">
            <label htmlFor="q-mem">Memory limit (MB)</label>
            <input id="q-mem" type="number" min="16" max="2048" value={form.memoryLimitMb} onChange={set('memoryLimitMb')} placeholder="server default" />
            <small className="muted">Java usually needs 256 MB or more. Empty = server default.</small>
          </div>

          <div className="tc-head">
            <h3>Test cases ({form.testCases.length})</h3>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setForm({ ...form, testCases: [...form.testCases, emptyTestCase()] })}>
              Add test case
            </button>
          </div>
          <p className="muted small">Hidden test cases are never shown to students. Weight controls how many marks a test case is worth.</p>
          {form.testCases.map((tc, i) => (
            <div className="tc-row" key={i}>
              <div className="tc-num">{i + 1}</div>
              <div className="field">
                <label htmlFor={`tc-in-${i}`}>Input</label>
                <textarea id={`tc-in-${i}`} className="mono" rows="3" value={tc.input} onChange={(e) => setCase(i, { input: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor={`tc-out-${i}`}>Expected output</label>
                <textarea id={`tc-out-${i}`} className="mono" rows="3" value={tc.expectedOutput} onChange={(e) => setCase(i, { expectedOutput: e.target.value })} />
              </div>
              <div className="tc-side">
                <label className="check">
                  <input type="checkbox" checked={tc.isHidden} onChange={(e) => setCase(i, { isHidden: e.target.checked })} /> Hidden
                </label>
                <label className="tc-weight">Weight
                  <input type="number" min="0.1" step="any" value={tc.weight} onChange={(e) => setCase(i, { weight: e.target.value })} />
                </label>
                <button type="button" className="btn btn-danger-ghost btn-sm" disabled={form.testCases.length === 1}
                  onClick={() => setForm({ ...form, testCases: form.testCases.filter((_, idx) => idx !== i) })}>
                  Delete
                </button>
              </div>
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}
