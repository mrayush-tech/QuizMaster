import { useEffect, useState } from 'react';
import { AUTO_REASON_SHORT } from '../../utils/proctoring';
import { Link, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import { useAuth, staffBase } from '../../context/AuthContext';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import ConfirmModal from '../../components/ConfirmModal';
import { formatDateTime } from '../../utils/format';

const STATE = {
  needs_marking: { label: 'Needs marking', pill: 'pill-amber' },
  evaluating: { label: 'Evaluating code', pill: 'pill-blue' },
  evaluated: { label: 'Fully marked', pill: 'pill-green' },
  in_progress: { label: 'In progress', pill: 'pill-blue' },
};
const FILTERS = [['', 'All'], ['needs_marking', 'Needs marking'], ['evaluated', 'Fully marked'], ['in_progress', 'In progress']];

// Attempts of one test: who took it, and what still has to be marked
export default function AdminAttempts() {
  const { user } = useAuth();
  const base = staffBase(user);
  const { id } = useParams();
  const [test, setTest] = useState(null);
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(null);

  const reloadTest = () => api.get(`/tests/${id}`).then(({ data }) => setTest(data)).catch((err) => setError(getErrorMessage(err)));

  const setResults = async (publish) => {
    setBusy(true); setError(''); setSuccess('');
    try {
      const { data } = await api.post(`/tests/${id}/results/${publish ? 'publish' : 'unpublish'}`);
      setSuccess(publish ? 'Results published. Students can now see their marks.' : 'Results hidden from students again.');
      setConfirmPublish(null);
      await reloadTest();
    } catch (err) { setError(getErrorMessage(err)); setConfirmPublish(null); } finally { setBusy(false); }
  };

  useEffect(() => {
    api.get(`/tests/${id}`).then(({ data }) => setTest(data)).catch((err) => setError(getErrorMessage(err)));
  }, [id]);

  useEffect(() => {
    setRows(null);
    api.get(`/tests/${id}/attempts`, { params: filter ? { state: filter } : {} })
      .then(({ data }) => setRows(data))
      .catch((err) => setError(getErrorMessage(err)));
  }, [id, filter]);

  const counts = rows && !filter ? rows.reduce((m, r) => ({ ...m, [r.state]: (m[r.state] || 0) + 1 }), {}) : null;

  return (
    <>
      <Link className="back-link" to={`${base}/tests/${id}`}>← Back to the test</Link>
      <div className="page-head">
        <div>
          <h1>Attempts{test ? `: ${test.title}` : ''}</h1>
          <p className="muted">Mark theory answers and review what students submitted.</p>
        </div>
        {test && user.role === 'teacher' && (
          <div className="actions">
            <Link className="btn btn-ghost" to={`${base}/tests/${id}/live`}>Live monitor</Link>
            {test.resultsPublished
              ? <button className="btn btn-ghost" disabled={busy} onClick={() => setResults(false)}>Hide results</button>
              : <button className="btn btn-green" disabled={busy} onClick={() => setConfirmPublish(true)}>Publish results</button>}
          </div>
        )}
      </div>

      <Alert onClose={() => setError('')}>{error}</Alert>
      <Alert type="success" onClose={() => setSuccess('')}>{success}</Alert>
      {test && (
        <Alert type="info">
          {test.resultsPublished
            ? 'Results are PUBLISHED: students can see their marks.'
            : 'Results are HIDDEN: students only see that they submitted. Mark the answers, then click “Publish results”.'}
        </Alert>
      )}
      {confirmPublish && (
        <ConfirmModal
          title="Publish results to students?"
          message={`${counts && counts.needs_marking ? `${counts.needs_marking} attempt(s) still need marking and will show partial marks. ` : ''}Every student of this test will immediately see marks, correct/incorrect and your feedback.`}
          confirmText="Publish results"
          busy={busy}
          onConfirm={() => setResults(true)}
          onCancel={() => setConfirmPublish(null)}
        />
      )}

      {counts && (
        <div className="grid grid-4">
          <div className="stat stat-blue"><div className="stat-value">{rows.length}</div><div className="stat-label">Attempts</div></div>
          <div className="stat stat-green"><div className="stat-value">{counts.needs_marking || 0}</div><div className="stat-label">Need marking</div></div>
          <div className="stat stat-blue"><div className="stat-value">{counts.evaluated || 0}</div><div className="stat-label">Fully marked</div></div>
          <div className="stat stat-green"><div className="stat-value">{counts.in_progress || 0}</div><div className="stat-label">In progress</div></div>
        </div>
      )}

      <div className="toolbar">
        {FILTERS.map(([value, label]) => (
          <button key={value || 'all'} className={`btn btn-sm ${filter === value ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setFilter(value)}>{label}</button>
        ))}
      </div>

      {!rows ? (error ? null : <Loader />) : rows.length === 0 ? (
        <EmptyState title="No attempts here">Attempts appear when students start this test.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Student</th><th>Status</th><th>Submitted</th><th>Switches</th><th>Auto</th><th>Teacher</th><th>Waiting</th><th>Final</th><th className="right">Action</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const s = STATE[r.state];
                  return (
                    <tr key={r._id}>
                      <td><strong>{r.student?.name || 'Deleted user'}</strong><div className="muted small">{r.student?.email}</div></td>
                      <td><span className={`pill ${s.pill}`}>{s.label}</span>{r.pendingCount > 0 && <div className="muted small">{r.pendingCount} answer{r.pendingCount > 1 ? 's' : ''} waiting</div>}</td>
                      <td>{r.submittedAt ? formatDateTime(r.submittedAt) : '–'}{r.autoSubmitted && <div className="muted small">{AUTO_REASON_SHORT[r.autoSubmitReason] || 'time ran out'}</div>}</td>
                      <td>
                        <span className={`pill ${r.tabSwitches > 0 ? 'pill-amber' : 'pill-green'}`} title="Tab / window switches">{r.tabSwitches || 0}</span>
                        {r.fullscreenExits > 0 && <div className="muted small">left full-screen {r.fullscreenExits}×</div>}
                      </td>
                      <td>{r.state === 'in_progress' ? '–' : r.autoMarks}</td>
                      <td>{r.state === 'in_progress' ? '–' : r.manualMarks}</td>
                      <td>{r.pendingMarks || 0}</td>
                      <td>{r.finalMarks !== null && r.finalMarks !== undefined ? `${r.finalMarks} / ${r.totalMarks} (${r.percentage}%)` : '–'}</td>
                      <td className="right">
                        {r.state === 'in_progress'
                          ? <span className="muted small">running</span>
                          : <Link className={`btn btn-sm ${r.state === 'needs_marking' ? 'btn-green' : 'btn-ghost'}`} to={`${base}/attempts/${r._id}`}>{r.state === 'needs_marking' ? 'Mark' : 'View'}</Link>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
