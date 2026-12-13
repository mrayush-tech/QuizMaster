import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import { formatDate } from '../../utils/format';

export default function StudentsList() {
  const [students, setStudents] = useState(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/admin/students')
      .then(({ data }) => setStudents(data))
      .catch((err) => setError(getErrorMessage(err)));
  }, []);

  const visible = useMemo(() => {
    if (!students) return [];
    const term = search.trim().toLowerCase();
    return term
      ? students.filter((s) => s.name.toLowerCase().includes(term) || s.email.toLowerCase().includes(term))
      : students;
  }, [students, search]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Students</h1>
          <p className="muted">Everyone who has registered, with a summary of their quiz activity.</p>
        </div>
      </div>

      <Alert>{error}</Alert>
      <div className="toolbar">
        <input type="search" placeholder="Search by name or email…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search students" />
      </div>

      {!students ? (error ? null : <Loader />) : visible.length === 0 ? (
        <EmptyState title="No students found">Students appear here after they register.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Name</th><th>Email</th><th>Registered</th><th>Attempts</th><th>Average</th><th className="right">Results</th></tr>
              </thead>
              <tbody>
                {visible.map((s) => (
                  <tr key={s._id}>
                    <td><strong>{s.name}</strong></td>
                    <td className="muted">{s.email}</td>
                    <td>{formatDate(s.registeredOn)}</td>
                    <td>{s.attempts}</td>
                    <td>{s.attempts ? `${s.averagePercentage}%` : '–'}</td>
                    <td className="right">
                      <Link className="btn btn-ghost btn-sm" to={`/admin/results?student=${s._id}`}>View results</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
