import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import StatCard from '../../components/StatCard';
import EmptyState from '../../components/EmptyState';
import { formatDate } from '../../utils/format';

export default function AdminDashboard() {
  const [stats, setStats] = useState(null);
  const [recent, setRecent] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.get('/admin/stats'), api.get('/admin/results')])
      .then(([s, r]) => {
        setStats(s.data);
        setRecent(r.data.slice(0, 5));
      })
      .catch((err) => setError(getErrorMessage(err)));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!stats) return <Loader />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Admin dashboard</h1>
          <p className="muted">You control the platform: teachers, students and everything they do. Tests and questions are created by teachers.</p>
        </div>
        <Link className="btn btn-primary" to="/admin/teachers">Manage teachers</Link>
      </div>

      <div className="grid grid-4">
        <StatCard label="Teachers" value={stats.teachers ?? 0} tone="blue" />
        <StatCard label="Students" value={stats.students} tone="green" />
        <StatCard label="Tests" value={stats.tests} tone="blue" />
        <StatCard label="Blocked accounts" value={stats.blocked ?? 0} tone={stats.blocked ? 'red' : 'green'} />
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Recent quiz results</h2>
          <Link to="/admin/results">View all</Link>
        </div>
        {recent.length === 0 ? (
          <EmptyState title="No quizzes attempted yet">Results appear here as soon as students submit quizzes.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Student</th><th>Category</th><th>Score</th><th>Date</th></tr>
              </thead>
              <tbody>
                {recent.map((r) => (
                  <tr key={r._id}>
                    <td>{r.student?.name || 'Deleted user'}</td>
                    <td>{r.category?.name}</td>
                    <td>{r.score}/{r.totalQuestions} ({r.percentage}%)</td>
                    <td>{formatDate(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
