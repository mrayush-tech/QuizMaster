import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import ConfirmModal from '../../components/ConfirmModal';
import Modal from '../../components/Modal';
import { formatDate } from '../../utils/format';

// Admin: control teachers or students. The admin can block / unblock and delete accounts (never create tests or questions).
export default function ManageUsers({ role }) {
  const label = role === 'teacher' ? 'Teachers' : 'Students';
  const [users, setUsers] = useState(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [toDelete, setToDelete] = useState(null);
  const [temp, setTemp] = useState(null); // { name, password } shown once after a password reset
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const load = () => api.get('/admin/users', { params: { role, ...(showArchived ? { archived: true } : {}) } }).then(({ data }) => setUsers(data)).catch((err) => setError(getErrorMessage(err)));
  useEffect(() => { setUsers(null); setError(''); setSuccess(''); load(); }, [role, showArchived]); // eslint-disable-line

  const visible = useMemo(() => {
    if (!users) return [];
    const t = search.trim().toLowerCase();
    return t ? users.filter((u) => u.name.toLowerCase().includes(t) || u.email.toLowerCase().includes(t)) : users;
  }, [users, search]);

  const toggleBlock = async (u) => {
    setBusy(true); setError(''); setSuccess('');
    try {
      await api.put(`/admin/users/${u._id}/block`, { blocked: !u.blocked });
      setSuccess(`${u.name} ${u.blocked ? 'unblocked' : 'blocked'}.`);
      await load();
    } catch (err) { setError(getErrorMessage(err)); } finally { setBusy(false); }
  };

  const resetPassword = async (u) => {
    if (!window.confirm(`Give ${u.name} a new temporary password? The old password stops working.`)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const { data } = await api.put(`/admin/users/${u._id}/password`);
      setTemp({ name: u.name, email: u.email, password: data.temporaryPassword });
    } catch (err) { setError(getErrorMessage(err)); } finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true); setError(''); setSuccess('');
    try {
      await api.delete(`/admin/users/${toDelete._id}`);
      setSuccess(`${toDelete.name} archived. All their data is kept and the account can be restored.`);
      setToDelete(null);
      await load();
    } catch (err) { setError(getErrorMessage(err)); setToDelete(null); } finally { setBusy(false); }
  };

  const restore = async (u) => {
    setBusy(true); setError(''); setSuccess('');
    try {
      await api.post(`/admin/users/${u._id}/restore`);
      setSuccess(`${u.name} restored.`);
      await load();
    } catch (err) { setError(getErrorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{showArchived ? `Archived ${label.toLowerCase()}` : label}</h1>
          <p className="muted">{role === 'teacher' ? 'Block a teacher to stop their access, or archive the account. Archiving never erases their tests.' : 'Block a student to stop their access, or archive the account. Archiving never erases their attempts and results.'}</p>
        </div>
      </div>

      <Alert onClose={() => setError('')}>{error}</Alert>
      <Alert type="success" onClose={() => setSuccess('')}>{success}</Alert>
      <div className="toolbar">
        <button className={`btn btn-sm ${showArchived ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setShowArchived((v) => !v)}>{showArchived ? '← Back to active' : 'Show archived'}</button>
        <input type="search" placeholder="Search by name or email…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={`Search ${label.toLowerCase()}`} />
      </div>

      {!users ? (error ? null : <Loader />) : visible.length === 0 ? (
        <EmptyState title={`No ${label.toLowerCase()} found`}>They appear here after they register.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Name</th><th>Email</th><th>Registered</th><th>{role === 'teacher' ? 'Tests' : 'Exam attempts'}</th><th>Status</th><th className="right">Actions</th></tr>
              </thead>
              <tbody>
                {visible.map((u) => (
                  <tr key={u._id} className={u.blocked ? 'row-danger' : ''}>
                    <td><strong>{u.name}</strong></td>
                    <td className="muted">{u.email}</td>
                    <td>{formatDate(u.registeredOn)}</td>
                    <td>{role === 'teacher' ? u.tests : u.examAttempts}</td>
                    <td><span className={`pill ${u.blocked ? 'pill-red' : 'pill-green'}`}>{u.blocked ? 'Blocked' : 'Active'}</span></td>
                    <td className="right actions">
                      {role === 'student' && <Link className="btn btn-ghost btn-sm" to={`/admin/results?student=${u._id}`}>Results</Link>}
                      {showArchived ? (
                        <button className="btn btn-green btn-sm" disabled={busy} onClick={() => restore(u)}>Restore</button>
                      ) : (
                        <>
                          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => resetPassword(u)}>Reset password</button>
                          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => toggleBlock(u)}>{u.blocked ? 'Unblock' : 'Block'}</button>
                          <button className="btn btn-danger-ghost btn-sm" disabled={busy} onClick={() => setToDelete(u)}>Archive</button>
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

      {temp && (
        <Modal title="New temporary password" onClose={() => setTemp(null)} footer={<button className="btn btn-primary" onClick={() => setTemp(null)}>Done</button>}>
          <p>Give this password to <strong>{temp.name}</strong> ({temp.email}). It is shown only now. They can log in with it at once.</p>
          <p><code style={{ fontSize: '1.4rem', userSelect: 'all' }}>{temp.password}</code></p>
          <button className="btn btn-ghost btn-sm" onClick={() => { try { navigator.clipboard.writeText(temp.password); } catch { /* ignore */ } }}>Copy</button>
        </Modal>
      )}

      {toDelete && (
        <ConfirmModal
          title={`Archive ${toDelete.name}?`}
          message={role === 'teacher' ? 'The teacher can no longer sign in. Their tests, questions and every student attempt stay in the database, and you can restore the account any time.' : 'The student can no longer sign in. Their exam attempts and quiz results stay in the database, and you can restore the account any time.'}
          confirmText="Archive account"
          danger
          busy={busy}
          onConfirm={remove}
          onCancel={() => setToDelete(null)}
        />
      )}
    </>
  );
}
