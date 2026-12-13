import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import { formatDateTime, levelOf, levelLabel, levelPill } from '../../utils/format';

export default function AllResults() {
  // Filters live in the URL, so "View results" on the Students page can link here
  const [params, setParams] = useSearchParams();
  const student = params.get('student') || '';
  const category = params.get('category') || '';

  const [students, setStudents] = useState([]);
  const [categories, setCategories] = useState([]);
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.get('/admin/students'), api.get('/categories')])
      .then(([s, c]) => { setStudents(s.data); setCategories(c.data); })
      .catch((err) => setError(getErrorMessage(err)));
  }, []);

  useEffect(() => {
    setResults(null);
    api.get('/admin/results', { params: { student: student || undefined, category: category || undefined } })
      .then(({ data }) => setResults(data))
      .catch((err) => setError(getErrorMessage(err)));
  }, [student, category]);

  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Quiz results</h1>
          <p className="muted">All quiz attempts by students.</p>
        </div>
      </div>

      <Alert>{error}</Alert>
      <div className="toolbar">
        <select value={student} onChange={(e) => setFilter('student', e.target.value)} aria-label="Filter by student">
          <option value="">All students</option>
          {students.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
        </select>
        <select value={category} onChange={(e) => setFilter('category', e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select>
      </div>

      {!results ? (error ? null : <Loader />) : results.length === 0 ? (
        <EmptyState title="No results found">Try different filters.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Student</th><th>Category</th><th>Score</th><th>Percentage</th><th>Switches</th><th>Date</th><th className="right">Details</th></tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r._id}>
                    <td>
                      <strong>{r.student?.name || 'Deleted user'}</strong>
                      <div className="muted small">{r.student?.email}</div>
                    </td>
                    <td>{r.category?.name}</td>
                    <td>{r.score}/{r.totalQuestions}</td>
                    <td><span className={`pill ${levelPill[levelOf(r.percentage)]}`}>{r.percentage}% · {levelLabel[levelOf(r.percentage)]}</span></td>
                    <td>
                      <span className={`pill ${r.proctoring?.tabSwitches > 0 ? 'pill-amber' : 'pill-green'}`}>{r.proctoring?.tabSwitches || 0}</span>
                      {r.proctoring?.autoSubmitted && <div className="muted small">auto-submitted</div>}
                    </td>
                    <td>{formatDateTime(r.createdAt)}</td>
                    <td className="right"><Link className="btn btn-ghost btn-sm" to={`/admin/results/${r._id}`}>View</Link></td>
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
