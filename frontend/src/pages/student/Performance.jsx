import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import { formatDate, levelLabel, levelPill } from '../../utils/format';
import StatCard from '../../components/StatCard';
import TestResultsTable from '../../components/TestResultsTable';

const tips = {
  weak: 'Below 60%. Revise this subject and retake the quiz.',
  average: 'Between 60% and 74%. A little more practice will make this strong.',
  strong: '75% or above. Keep it up.',
};

export default function Performance() {
  const [data, setData] = useState(null);
  const [tests, setTests] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/results/analysis')
      .then(({ data }) => setData(data))
      .catch((err) => setError(getErrorMessage(err)));
    api.get('/attempts/my-results').then(({ data }) => setTests(data)).catch(() => setTests({ history: [], subjects: [], summary: {} }));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Loader />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Performance</h1>
          <p className="muted">Your average score in each subject. Weakest subjects are listed first.</p>
        </div>
      </div>

      {tests && tests.history.length > 0 && (
        <>
          <h2 className="section-title">Test performance</h2>
          <div className="grid grid-4">
            <StatCard label="Results published" value={tests.summary.published} tone="blue" />
            <StatCard label="Average" value={tests.summary.averagePercentage === null ? '–' : `${tests.summary.averagePercentage}%`} tone="green" />
            <StatCard label="Best" value={tests.summary.bestPercentage === null ? '–' : `${tests.summary.bestPercentage}%`} tone="green" />
            <StatCard label="Marks scored" value={`${tests.summary.marksObtained} / ${tests.summary.marksPossible}`} tone="blue" />
          </div>
          {tests.subjects.length > 0 && (
            <div className="grid grid-2">
              {tests.subjects.map((s) => (
                <article className="card" key={s.category}>
                  <div className="category-top">
                    <h3>{s.category}</h3>
                    <span className={`pill ${levelPill[s.level]}`}>{levelLabel[s.level]}</span>
                  </div>
                  <div className="bar-row">
                    <div className={`bar bar-${s.level}`} role="img" aria-label={`Average ${s.averagePercentage} percent`}>
                      <div style={{ width: `${s.averagePercentage}%` }} />
                    </div>
                    <strong>{s.averagePercentage}%</strong>
                  </div>
                  <p className="small muted">{s.attempts} test{s.attempts > 1 ? 's' : ''} · Best {s.bestPercentage}% · Last on {formatDate(s.lastAttempt)}</p>
                </article>
              ))}
            </div>
          )}
          <h3>Test history</h3>
          <TestResultsTable rows={tests.history} />
          <h2 className="section-title">Practice quiz performance</h2>
        </>
      )}

      {data.subjects.length === 0 ? (
        <EmptyState title="No data yet">Take a quiz and your subject-wise performance will appear here.</EmptyState>
      ) : (
        <>
          {data.weakSubjects.length > 0 ? (
            <Alert type="info">
              Focus on: <strong>{data.weakSubjects.map((s) => s.category).join(', ')}</strong>
            </Alert>
          ) : (
            <Alert type="success">No weak subjects. Every subject averages 60% or higher.</Alert>
          )}

          <div className="grid grid-2">
            {data.subjects.map((s) => (
              <article className="card" key={s.categoryId}>
                <div className="category-top">
                  <h3>{s.category}</h3>
                  <span className={`pill ${levelPill[s.level]}`}>{levelLabel[s.level]}</span>
                </div>
                <div className="bar-row">
                  <div className={`bar bar-${s.level}`} role="img" aria-label={`Average ${s.averagePercentage} percent`}>
                    <div style={{ width: `${s.averagePercentage}%` }} />
                  </div>
                  <strong>{s.averagePercentage}%</strong>
                </div>
                <p className="muted small">{tips[s.level]}</p>
                <p className="small muted">
                  {s.attempts} attempt{s.attempts > 1 ? 's' : ''} · Best {s.bestPercentage}% · Last on {formatDate(s.lastAttempt)}
                </p>
                <Link className={`btn btn-sm ${s.level === 'weak' ? 'btn-green' : 'btn-ghost'}`} to={`/student/quiz/${s.categoryId}`}>
                  {s.level === 'weak' ? 'Practice now' : 'Take again'}
                </Link>
              </article>
            ))}
          </div>
        </>
      )}
    </>
  );
}
