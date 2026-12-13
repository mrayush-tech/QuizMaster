import { useEffect, useState } from 'react';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import Modal from '../../components/Modal';
import ConfirmModal from '../../components/ConfirmModal';
import EmptyState from '../../components/EmptyState';
import ProctoringFields, { formToRules, rulesToForm } from '../../components/ProctoringFields';

export default function ManageCategories() {
  const [categories, setCategories] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [editing, setEditing] = useState(null); // null | 'new' | category object
  const [form, setForm] = useState({ name: '', description: '' });
  const [rules, setRules] = useState(() => rulesToForm());
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const load = () =>
    api.get('/categories', { params: showArchived ? { archived: true } : {} })
      .then(({ data }) => setCategories(data))
      .catch((err) => setError(getErrorMessage(err)));

  useEffect(() => { setCategories(null); load(); }, [showArchived]); // eslint-disable-line

  const openForm = (category) => {
    setFormError('');
    setForm(category ? { name: category.name, description: category.description || '' } : { name: '', description: '' });
    setRules(rulesToForm(category?.quizSettings));
    setEditing(category || 'new');
  };

  const onSave = async () => {
    setFormError('');
    if (!form.name.trim()) return setFormError('Category name is required');
    if (form.name.trim().length > 50) return setFormError('Name must be at most 50 characters');
    if (form.description.length > 200) return setFormError('Description must be at most 200 characters');

    const checked = formToRules(rules);
    if (checked.error) return setFormError(checked.error);

    setSaving(true);
    try {
      const payload = { name: form.name.trim(), description: form.description.trim(), quizSettings: checked.rules };
      if (editing === 'new') await api.post('/categories', payload);
      else await api.put(`/categories/${editing._id}`, payload);
      setSuccess(editing === 'new' ? 'Category added' : 'Category updated');
      setEditing(null);
      await load();
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/categories/${toDelete._id}`);
      setSuccess('Category archived. Its questions, tests and results are kept.');
      setToDelete(null);
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
      setToDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const onRestore = async (c) => {
    setError(''); setSuccess('');
    try {
      await api.post(`/categories/${c._id}/restore`);
      setSuccess(`${c.name} restored.`);
      await load();
    } catch (err) { setError(getErrorMessage(err)); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{showArchived ? 'Archived categories' : 'Categories'}</h1>
          <p className="muted">Subjects that students can take quizzes in.</p>
        </div>
        <button className="btn btn-primary" onClick={() => openForm(null)}>Add category</button>
      </div>

      <Alert onClose={() => setError('')}>{error}</Alert>
      <Alert type="success" onClose={() => setSuccess('')}>{success}</Alert>
      <div className="toolbar">
        <button className={`btn btn-sm ${showArchived ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setShowArchived((v) => !v)}>{showArchived ? '← Back to active' : 'Show archived'}</button>
      </div>

      {!categories ? <Loader /> : categories.length === 0 ? (
        <EmptyState title="No categories yet">Add a category such as Java, DBMS or Operating Systems.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Name</th><th>Description</th><th>Questions</th><th>Quiz rules</th><th className="right">Actions</th></tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c._id}>
                    <td><strong>{c.name}</strong></td>
                    <td className="muted">{c.description || '–'}</td>
                    <td>{c.questionCount}</td>
                    <td className="muted small">
                      {c.quizSettings?.requireFullscreen ? 'Full-screen' : 'Normal window'} · {c.quizSettings?.maxTabSwitches > 0 ? `auto-submit at ${c.quizSettings.maxTabSwitches} tab switches` : 'tab switches only counted'}
                    </td>
                    <td className="right actions">
                      {showArchived ? (
                        <button className="btn btn-green btn-sm" onClick={() => onRestore(c)}>Restore</button>
                      ) : (
                        <>
                          <button className="btn btn-ghost btn-sm" onClick={() => openForm(c)}>Edit</button>
                          <button className="btn btn-danger-ghost btn-sm" onClick={() => setToDelete(c)}>Archive</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editing && (
        <Modal
          title={editing === 'new' ? 'Add category' : 'Edit category'}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save category'}</button>
            </>
          }
        >
          <Alert>{formError}</Alert>
          <div className="field">
            <label htmlFor="cname">Name</label>
            <input id="cname" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          </div>
          <div className="field">
            <label htmlFor="cdesc">Description (optional)</label>
            <textarea id="cdesc" rows="3" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <ProctoringFields value={rules} onChange={setRules} noun="quiz" idPrefix="cf" />
        </Modal>
      )}

      {toDelete && (
        <ConfirmModal
          title={`Archive ${toDelete.name}?`}
          message={`The category is hidden from students and test creation. Nothing is deleted: its ${toDelete.questionCount} question(s), its tests and all student results stay safe, and you can restore it any time.`}
          confirmText="Archive category"
          danger
          busy={deleting}
          onConfirm={onDelete}
          onCancel={() => setToDelete(null)}
        />
      )}
    </>
  );
}
