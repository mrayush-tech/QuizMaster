import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import StatCard from '../../components/StatCard';
import EmptyState from '../../components/EmptyState';
import { formatDateTime } from '../../utils/format';

const phaseOf = (t, now) => {
  if (t.status !== 'published') return { label: 'Draft', pill: 'pill-amber' };
  if (!t.startsAt || !t.endsAt) return { label: 'Open', pill: 'pill-green' };
  if (now < new Date(t.startsAt)) return { label: 'Scheduled', pill: 'pill-blue' };
  if (now > new Date(t.endsAt)) return { label: 'Finished', pill: 'pill-blue' };
  return { label: 'Live now', pill: 'pill-green' };
};

export default function TeacherDashboard() {
  const { user } = useAuth();
  const [tests, setTests] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/tests').then(({ data }) => setTests(data)).catch((err) => setError(getErrorMessage(err)));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!tests) return <Loader />;

  const now = new Date();
  const live = tests.filter((t) => phaseOf(t, now).label === 'Live now');
  const hiddenResults = tests.filter((t) => t.status === 'published' && t.attemptCount > 0 && !t.resultsPublished);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Hello, {user.name.split(' ')[0]}</h1>
          <p className="muted">Create tests, set the exam time, watch students live and publish results when you are ready.</p>
        </div>
        <Link className="btn btn-primary" to="/teacher/tests">Create / manage tests</Link>
      </div>

      <div className="grid grid-4">
        <StatCard label="My tests" value={tests.length} tone="blue" />
        <StatCard label="Live now" value={live.length} tone="green" />
        <StatCard label="Total attempts" value={tests.reduce((n, t) => n + t.attemptCount, 0)} tone="blue" />
        <StatCard label="Results not published" value={hiddenResults.length} tone={hiddenResults.length ? 'red' : 'green'} />
      </div>

      {live.map((t) => (
        <Alert key={t._id} type="info"><strong>{t.title}</strong> is live now. <Link to={`/teacher/tests/${t._id}/live`}>Open live monitor</Link></Alert>
      ))}
      {hiddenResults.length > 0 && <Alert type="info">{hiddenResults.length} test(s) have attempts but the results are still hidden from students. Open “Attempts” of the test to mark and publish.</Alert>}

      <section className="card">
        <div className="card-head"><h2>My tests</h2><Link to="/teacher/tests">Manage</Link></div>
        {tests.length === 0 ? (
          <EmptyState title="No tests yet">Add a subject and create your first test.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Test</th><th>Exam window</th><th>Status</th><th>Attempts</th><th className="right">Open</th></tr></thead>
              <tbody>
                {tests.slice(0, 8).map((t) => {
                  const p = phaseOf(t, now);
                  return (
                    <tr key={t._id}>
                      <td><Link to={`/teacher/tests/${t._id}`}><strong>{t.title}</strong></Link></td>
                      <td className="small">{t.startsAt && t.endsAt ? `${formatDateTime(t.startsAt)} → ${formatDateTime(t.endsAt)}` : '–'}</td>
                      <td><span className={`pill ${p.pill}`}>{p.label}</span></td>
                      <td>{t.attemptCount}</td>
                      <td className="right actions">
                        {t.status === 'published' && <Link className="btn btn-blue btn-sm" to={`/teacher/tests/${t._id}/live`}>Live</Link>}
                        {t.attemptCount > 0 && <Link className="btn btn-ghost btn-sm" to={`/teacher/tests/${t._id}/attempts`}>Attempts</Link>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
