import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import { useAuth, staffBase } from '../../context/AuthContext';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import ConfirmModal from '../../components/ConfirmModal';
import TestFormModal from '../../components/TestFormModal';
import { formatDateTime } from '../../utils/format';
import TestCodeBadge from '../../components/TestCodeBadge';

export default function ManageTests() {
  const { user } = useAuth();
  const base = staffBase(user);
  const navigate = useNavigate();
  const [tests, setTests] = useState(null);
  const [categories, setCategories] = useState([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const [subject, setSubject] = useState('');
  const addSubject = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/categories', { name: subject.trim() });
      setSubject('');
      setSuccess('Subject added');
      const { data } = await api.get('/categories');
      setCategories(data);
    } catch (err) { setError(getErrorMessage(err)); }
  };

  const load = () =>
    api.get('/tests', { params: showArchived ? { archived: true } : {} }).then(({ data }) => setTests(data)).catch((err) => setError(getErrorMessage(err)));

  useEffect(() => { setTests(null); load(); }, [showArchived]); // eslint-disable-line

  useEffect(() => {
    api.get('/categories').then(({ data }) => setCategories(data)).catch((err) => setError(getErrorMessage(err)));
  }, []);

  const onDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/tests/${toDelete._id}`);
      setSuccess('Test archived. Its questions, attempts and results are kept; restore it any time from “Show archived”.');
      setToDelete(null);
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
      setToDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const onRestore = async (t) => {
    setError(''); setSuccess('');
    try {
      await api.post(`/tests/${t._id}/restore`);
      setSuccess(`“${t.title}” restored.`);
      await load();
    } catch (err) { setError(getErrorMessage(err)); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{showArchived ? 'Archived tests' : 'Tests'}</h1>
          <p className="muted">{user.role === 'teacher' ? 'Create tests that mix MCQ, coding and theory questions.' : 'All tests of all teachers. Admins can look at everything, but only teachers create and change tests.'}</p>
        </div>
        {user.role === 'teacher' && (
          <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={categories.length === 0}>
            Create test
          </button>
        )}
      </div>

      <Alert onClose={() => setError('')}>{error}</Alert>
      <Alert type="success" onClose={() => setSuccess('')}>{success}</Alert>
      {categories.length === 0 && user.role === 'teacher' && <Alert type="info">Create a subject first, then you can create tests.</Alert>}
      <div className="toolbar">
        <button className={`btn btn-sm ${showArchived ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? '← Back to active tests' : 'Show archived tests'}
        </button>
      </div>
      {user.role === 'teacher' && (
        <form className="toolbar" onSubmit={addSubject}>
          <input placeholder="New subject name (e.g. Java)" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={50} />
          <button className="btn btn-ghost" disabled={!subject.trim()}>Add subject</button>
        </form>
      )}

      {!tests ? (error ? null : <Loader />) : tests.length === 0 ? (
        showArchived
          ? <EmptyState title="No archived tests">Tests you archive appear here. Nothing is ever erased.</EmptyState>
          : <EmptyState title="No tests yet">Click “Create test” to build your first mixed-question test.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Title</th>{user.role === 'admin' && <th>Teacher</th>}<th>Category</th><th>Test code</th><th>Exam window</th><th>Duration</th><th>Marks</th><th>Questions</th><th>Status</th>
                  <th className="right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {tests.map((t) => (
                  <tr key={t._id}>
                    <td><Link to={`${base}/tests/${t._id}`}><strong>{t.title}</strong></Link></td>
                    {user.role === 'admin' && <td>{t.createdBy?.name || '–'}</td>}
                    <td>{t.category?.name}</td>
                    <td><TestCodeBadge code={t.codeText} /></td>
                    <td className="small">{t.startsAt && t.endsAt ? <>{formatDateTime(t.startsAt)}<br />to {formatDateTime(t.endsAt)}</> : <span className="muted">not set</span>}</td>
                    <td>{t.durationMinutes} min</td>
                    <td>{t.totalMarks}</td>
                    <td>
                      {t.questionCount} ({t.marksSum} marks)
                      {t.marksSum !== t.totalMarks && t.status === 'draft' && <div className="small muted">marks do not add up yet</div>}
                    </td>
                    <td><span className={`pill ${t.status === 'published' ? 'pill-green' : 'pill-amber'}`}>{t.status === 'published' ? 'Published' : 'Draft'}</span>{t.status === 'published' && <div className="small muted">Results: {t.resultsPublished ? 'shown' : 'hidden'}</div>}</td>
                    <td className="right actions">
                      {t.status === 'published' && <Link className="btn btn-blue btn-sm" to={`${base}/tests/${t._id}/live`}>Live</Link>}
                      {t.attemptCount > 0 && <Link className="btn btn-green btn-sm" to={`${base}/tests/${t._id}/attempts`}>Attempts ({t.attemptCount})</Link>}
                      <Link className="btn btn-ghost btn-sm" to={`${base}/tests/${t._id}`}>{t.status === 'draft' && user.role === 'teacher' ? 'Edit' : 'View'}</Link>
                      {user.role === 'teacher' && (showArchived
                        ? <button className="btn btn-green btn-sm" onClick={() => onRestore(t)}>Restore</button>
                        : <button className="btn btn-danger-ghost btn-sm" onClick={() => setToDelete(t)} title="Archive: hides the test, keeps all data">Archive</button>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating && (
        <TestFormModal categories={categories} onClose={() => setCreating(false)} onSaved={(t) => navigate(`${base}/tests/${t._id}`)} />
      )}
      {toDelete && (
        <ConfirmModal
          title={`Archive “${toDelete.title}”?`}
          message="The test is hidden from your list and from students who have not started it. Nothing is deleted: its questions, student attempts and published results stay safe, and you can restore the test any time."
          confirmText="Archive test"
          danger
          busy={deleting}
          onConfirm={onDelete}
          onCancel={() => setToDelete(null)}
        />
      )}
    </>
  );
}
