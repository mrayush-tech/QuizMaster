import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useDraft } from '../hooks/useDraft';
import api, { getErrorMessage } from '../api/axios';
import Alert from './Alert';
import Modal from './Modal';
import ProctoringFields, { formToRules, rulesToForm } from './ProctoringFields';
import SectionsEditor from './SectionsEditor';
import { sectionsToForm, sectionsToPayload, checkSections } from '../utils/sections';
import { toLocalInput, fromLocalInput } from '../utils/format';

// Create a test (test = null) or edit the details of an existing draft test.
export default function TestFormModal({ test, categories, onClose, onSaved }) {
  const { user } = useAuth();
  const isNew = !test; // a new test is kept as a draft in this browser until it is saved
  const [form, setForm, clearForm, restored] = useDraft(`qm_draft_test_${user._id}`, {
    title: test?.title || '',
    description: test?.description || '',
    category: test?.category?._id || test?.category || categories[0]?._id || '',
    durationMinutes: test?.durationMinutes ?? 30,
    totalMarks: test?.totalMarks ?? 10,
    startsAt: toLocalInput(test?.startsAt),
    endsAt: toLocalInput(test?.endsAt),
    randomSelection: test?.randomSelection?.enabled === true,
    randomCount: test?.randomSelection?.count ?? 10,
    randomOrder: test?.randomOrder === true,
    sections: sectionsToForm(test?.sections),
  }, isNew);
  const [rules, setRules, clearRules] = useDraft(`qm_draft_test_rules_${user._id}`, rulesToForm(test?.proctoring), isNew);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const onSave = async () => {
    setError('');
    const duration = Number(form.durationMinutes);
    const marks = Number(form.totalMarks);
    if (form.title.trim().length < 3) return setError('Title must be at least 3 characters');
    if (!form.category) return setError('Choose a category');
    if (!Number.isInteger(duration) || duration < 1 || duration > 600) return setError('Duration must be a whole number from 1 to 600 minutes');
    const hasSections = form.sections.length > 0;
    if (!hasSections && (!Number.isFinite(marks) || marks < 1 || marks > 10000)) return setError('Total marks must be between 1 and 10000');
    const sectionProblem = checkSections(form.sections);
    if (sectionProblem) return setError(sectionProblem);

    if (!form.startsAt || !form.endsAt) return setError('Set the exam start time and end time');
    const startMs = new Date(form.startsAt).getTime();
    const endMs = new Date(form.endsAt).getTime();
    if (endMs <= startMs) return setError('The exam end time must be after the start time');
    if ((endMs - startMs) / 60000 < duration) return setError(`The exam window is shorter than the duration (${duration} min). Make the end time later.`);

    const rcount = Number(form.randomCount);
    if (!hasSections && form.randomSelection && (!Number.isInteger(rcount) || rcount < 1)) return setError('Random selection: enter how many questions each student gets (whole number, at least 1)');

    const checked = formToRules(rules);
    if (checked.error) return setError(checked.error);

    setSaving(true);
    try {
      const payload = {
        title: form.title.trim(), description: form.description.trim(),
        category: form.category, durationMinutes: duration,
        // with sections the server calculates the total marks (questions per student x marks, summed over all sections)
        ...(hasSections ? { sections: sectionsToPayload(form.sections) } : { totalMarks: marks, sections: [] }),
        proctoring: checked.rules,
        randomSelection: { enabled: !hasSections && form.randomSelection, count: Number.isInteger(rcount) && rcount >= 1 ? rcount : undefined },
        randomOrder: form.randomOrder,
        startsAt: fromLocalInput(form.startsAt), endsAt: fromLocalInput(form.endsAt),
      };
      const { data } = test ? await api.put(`/tests/${test._id}`, payload) : await api.post('/tests', payload);
      clearForm(); clearRules();
      onSaved(data);
    } catch (err) {
      setError(getErrorMessage(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={test ? 'Edit test details' : 'Create test'}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={onSave} disabled={saving}>
            {saving ? 'Saving…' : test ? 'Save details' : 'Create and add questions'}
          </button>
        </>
      }
    >
      {restored && (
        <Alert type="info">
          Your unsaved test from last time was restored.{' '}
          <button className="link-btn" onClick={() => { clearForm(); clearRules(); window.location.reload(); }}>Start a new empty one</button>
        </Alert>
      )}
      <Alert>{error}</Alert>
      <div className="field">
        <label htmlFor="ttitle">Test title</label>
        <input id="ttitle" value={form.title} onChange={set('title')} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="tdesc">Description (optional)</label>
        <textarea id="tdesc" rows="3" value={form.description} onChange={set('description')} />
      </div>
      <div className="field">
        <label htmlFor="tcat">Subject / category</label>
        <select id="tcat" value={form.category} onChange={set('category')}>
          {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select>
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="tdur">Duration (minutes)</label>
          <input id="tdur" type="number" min="1" max="600" value={form.durationMinutes} onChange={set('durationMinutes')} />
        </div>
        {form.sections.length === 0 ? (
          <div className="field">
            <label htmlFor="tmarks">Total marks</label>
            <input id="tmarks" type="number" min="1" step="any" value={form.totalMarks} onChange={set('totalMarks')} />
          </div>
        ) : (
          <div className="field">
            <label>Total marks</label>
            <p className="muted small" style={{ margin: 0 }}>Calculated automatically from the sections below.</p>
          </div>
        )}
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="tstart">Exam starts at</label>
          <input id="tstart" type="datetime-local" value={form.startsAt} onChange={set('startsAt')} />
        </div>
        <div className="field">
          <label htmlFor="tend">Exam ends at</label>
          <input id="tend" type="datetime-local" value={form.endsAt} onChange={set('endsAt')} />
        </div>
      </div>
      <p className="muted small">Students can start the exam only between these two times. Each student gets the full duration, but nobody can write after the end time.</p>
      {form.sections.length === 0 && <p className="muted small">The total marks must equal the sum of all question marks before the test can be published.</p>}

      <SectionsEditor value={form.sections} onChange={(sections) => setForm({ ...form, sections })} />

      <fieldset className="card" style={{ padding: '0.75rem 1rem', margin: '0.75rem 0' }}>
        <legend>Random paper (separate switches)</legend>
        {form.sections.length === 0 ? (
        <label className="check">
          <input type="checkbox" checked={form.randomSelection} onChange={(e) => setForm({ ...form, randomSelection: e.target.checked })} />
          {' '}<strong>Random question selection</strong> – every student gets a different random set from your question bank
        </label>
        ) : (
          <p className="muted small" style={{ margin: 0 }}><strong>Random question selection</strong> is set separately for MCQ and Theory/Coding inside every section above.</p>
        )}
        {form.sections.length === 0 && form.randomSelection && (
          <div className="field" style={{ marginTop: '0.5rem' }}>
            <label htmlFor="trcount">Questions per student</label>
            <input id="trcount" type="number" min="1" step="1" value={form.randomCount} onChange={set('randomCount')} />
            <p className="muted small">Add at least this many questions. All questions must have equal marks; total marks are set automatically on publish (count × marks).</p>
          </div>
        )}
        <label className="check" style={{ display: 'block', marginTop: '0.5rem' }}>
          <input type="checkbox" checked={form.randomOrder} onChange={(e) => setForm({ ...form, randomOrder: e.target.checked })} />
          {' '}<strong>Random question order</strong> – every student sees the questions in a different order{form.sections.length > 0 ? ' (inside each section; sections stay in order)' : ''}
        </label>
        <p className="muted small">The paper is fixed when the student starts, so a refresh shows the same questions in the same order.</p>
      </fieldset>
      <ProctoringFields value={rules} onChange={setRules} noun="test" idPrefix="tf" />
    </Modal>
  );
}
