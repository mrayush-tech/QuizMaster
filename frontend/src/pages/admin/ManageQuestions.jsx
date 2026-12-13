import { useEffect, useMemo, useState } from 'react';
import api, { getErrorMessage } from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import Modal from '../../components/Modal';
import ConfirmModal from '../../components/ConfirmModal';
import EmptyState from '../../components/EmptyState';

const emptyForm = { category: '', questionText: '', options: ['', '', '', ''], correctAnswer: 0 };

export default function ManageQuestions() {
  const { user } = useAuth();
  const canEdit = user.role === 'teacher'; // admins can only look
  const [categories, setCategories] = useState([]);
  const [questions, setQuestions] = useState(null);
  const [filterCategory, setFilterCategory] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [editing, setEditing] = useState(null); // null | 'new' | question object
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    api.get('/categories')
      .then(({ data }) => setCategories(data))
      .catch((err) => setError(getErrorMessage(err)));
  }, []);

  const loadQuestions = () =>
    api.get('/questions', { params: { ...(filterCategory ? { category: filterCategory } : {}), ...(showArchived ? { archived: true } : {}) } })
      .then(({ data }) => setQuestions(data))
      .catch((err) => setError(getErrorMessage(err)));

  useEffect(() => { loadQuestions(); }, [filterCategory, showArchived]); // eslint-disable-line

  const visible = useMemo(() => {
    if (!questions) return [];
    const term = search.trim().toLowerCase();
    return term ? questions.filter((q) => q.questionText.toLowerCase().includes(term)) : questions;
  }, [questions, search]);

  const openForm = (question) => {
    setFormError('');
    if (question) {
      setForm({
        category: question.category?._id || '',
        questionText: question.questionText,
        options: [...question.options],
        correctAnswer: question.correctAnswer,
      });
      setEditing(question);
    } else {
      setForm({ ...emptyForm, category: filterCategory || categories[0]?._id || '' });
      setEditing('new');
    }
  };

  const setOption = (i, value) => {
    const options = [...form.options];
    options[i] = value;
    setForm({ ...form, options });
  };

  const validate = () => {
    if (!form.category) return 'Choose a category';
    if (form.questionText.trim().length < 5) return 'Question must be at least 5 characters';
    const opts = form.options.map((o) => o.trim());
    if (opts.some((o) => !o)) return 'Fill in all four options';
    if (new Set(opts.map((o) => o.toLowerCase())).size !== 4) return 'The four options must be different';
    return '';
  };

  const onSave = async () => {
    const problem = validate();
    if (problem) return setFormError(problem);

    setSaving(true);
    setFormError('');
    try {
      const payload = {
        category: form.category,
        questionText: form.questionText.trim(),
        options: form.options.map((o) => o.trim()),
        correctAnswer: Number(form.correctAnswer),
      };
      if (editing === 'new') await api.post('/questions', payload);
      else await api.put(`/questions/${editing._id}`, payload);
      setSuccess(editing === 'new' ? 'Question added' : 'Question updated');
      setEditing(null);
      await loadQuestions();
      api.get('/categories').then(({ data }) => setCategories(data)).catch(() => {});
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/questions/${toDelete._id}`);
      setSuccess('Question archived (kept in the database, can be restored).');
      setToDelete(null);
      await loadQuestions();
    } catch (err) {
      setError(getErrorMessage(err));
      setToDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const onRestore = async (q) => {
    setError(''); setSuccess('');
    try {
      await api.post(`/questions/${q._id}/restore`);
      setSuccess('Question restored.');
      await loadQuestions();
    } catch (err) { setError(getErrorMessage(err)); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{showArchived ? 'Archived questions' : 'Questions'}</h1>
          <p className="muted">{canEdit ? 'Add, edit and archive multiple-choice practice questions.' : 'Practice-quiz questions added by teachers (view only).'}</p>
        </div>
        {canEdit && (
          <button className="btn btn-primary" onClick={() => openForm(null)} disabled={categories.length === 0}>
            Add question
          </button>
        )}
      </div>

      <Alert onClose={() => setError('')}>{error}</Alert>
      <Alert type="success" onClose={() => setSuccess('')}>{success}</Alert>
      {categories.length === 0 && canEdit && <Alert type="info">Create a category first, then add questions to it.</Alert>}

      <div className="toolbar">
        <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select>
        <button className={`btn btn-sm ${showArchived ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setShowArchived((v) => !v)}>{showArchived ? '← Back to active' : 'Show archived'}</button>
        <input type="search" placeholder="Search questions…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search questions" />
      </div>

      {!questions ? <Loader /> : visible.length === 0 ? (
        <EmptyState title="No questions found">Add a question or change the filters.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Question</th><th>Category</th><th>Correct answer</th>{canEdit && <th className="right">Actions</th>}</tr>
              </thead>
              <tbody>
                {visible.map((q) => (
                  <tr key={q._id}>
                    <td className="q-cell">{q.questionText}</td>
                    <td><span className="pill pill-blue">{q.category?.name}</span></td>
                    <td>{'ABCD'[q.correctAnswer]}. {q.options[q.correctAnswer]}</td>
                    {canEdit && (
                      <td className="right actions">
                        {showArchived ? (
                          <button className="btn btn-green btn-sm" onClick={() => onRestore(q)}>Restore</button>
                        ) : (
                          <>
                            <button className="btn btn-ghost btn-sm" onClick={() => openForm(q)}>Edit</button>
                            <button className="btn btn-danger-ghost btn-sm" onClick={() => setToDelete(q)}>Archive</button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="table-foot muted">{visible.length} question(s)</p>
        </div>
      )}

      {editing && (
        <Modal
          title={editing === 'new' ? 'Add question' : 'Edit question'}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save question'}</button>
            </>
          }
        >
          <Alert>{formError}</Alert>
          <div className="field">
            <label htmlFor="qcat">Category</label>
            <select id="qcat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="qtext">Question</label>
            <textarea id="qtext" rows="3" value={form.questionText} onChange={(e) => setForm({ ...form, questionText: e.target.value })} />
          </div>
          <fieldset className="options-fieldset">
            <legend>Options (select the correct one)</legend>
            {form.options.map((opt, i) => (
              <div className="option-row" key={i}>
                <input
                  type="radio" name="correct" checked={Number(form.correctAnswer) === i}
                  onChange={() => setForm({ ...form, correctAnswer: i })}
                  aria-label={`Option ${'ABCD'[i]} is correct`}
                />
                <span className="letter">{'ABCD'[i]}</span>
                <input value={opt} onChange={(e) => setOption(i, e.target.value)} placeholder={`Option ${'ABCD'[i]}`} aria-label={`Option ${'ABCD'[i]}`} />
              </div>
            ))}
          </fieldset>
        </Modal>
      )}

      {toDelete && (
        <ConfirmModal
          title="Archive this question?"
          message={`${toDelete.questionText} — it is hidden from quizzes but kept in the database and can be restored.`}
          confirmText="Archive question"
          danger
          busy={deleting}
          onConfirm={onDelete}
          onCancel={() => setToDelete(null)}
        />
      )}
    </>
  );
}
