import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import StatCard from '../../components/StatCard';
import EmptyState from '../../components/EmptyState';
import { levelLabel, levelPill } from '../../utils/format';
import TestsPreview from '../../components/TestsPreview';
import JoinTestCard from '../../components/JoinTestCard';
import TestResultsTable from '../../components/TestResultsTable';

export default function StudentDashboard() {
  const { user } = useAuth();
  const [categories, setCategories] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [error, setError] = useState('');
  const [testResults, setTestResults] = useState(null);

  useEffect(() => {
    api.get('/attempts/my-results').then(({ data }) => setTestResults(data)).catch(() => setTestResults(null));
    Promise.all([api.get('/categories'), api.get('/results/analysis')])
      .then(([c, a]) => { setCategories(c.data); setAnalysis(a.data); })
      .catch((err) => setError(getErrorMessage(err)));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!categories || !analysis) return <Loader />;

  const byCategory = {};
  analysis.subjects.forEach((s) => (byCategory[s.categoryId] = s));
  const overall = analysis.subjects.length
    ? Math.round(analysis.subjects.reduce((sum, s) => sum + s.averagePercentage, 0) / analysis.subjects.length)
    : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Hello, {user.name.split(' ')[0]}</h1>
          <p className="muted">Pick a subject and start a quiz.</p>
        </div>
      </div>

      <JoinTestCard />

      <div className="grid grid-3">
        <StatCard label="Quizzes taken" value={analysis.totalAttempts} tone="blue" />
        <StatCard label="Overall average" value={overall === null ? '–' : `${overall}%`} tone="green" />
        <StatCard label="Weak subjects" value={analysis.weakSubjects.length} tone={analysis.weakSubjects.length ? 'red' : 'green'} />
      </div>

      {testResults && testResults.history.length > 0 && (
        <>
          <div className="section-head">
            <h2 className="section-title">My test results</h2>
            <Link to="/student/results">View all</Link>
          </div>
          <div className="grid grid-3">
            <StatCard label="Tests with published results" value={testResults.summary.published} tone="blue" />
            <StatCard label="Test average" value={testResults.summary.averagePercentage === null ? '–' : `${testResults.summary.averagePercentage}%`} tone="green" />
            <StatCard label="Best test score" value={testResults.summary.bestPercentage === null ? '–' : `${testResults.summary.bestPercentage}%`} tone="green" />
          </div>
          <TestResultsTable rows={testResults.history.slice(0, 3)} />
        </>
      )}

      {analysis.weakSubjects.length > 0 && (
        <Alert type="info">
          You are scoring below 60% in {analysis.weakSubjects.map((s) => s.category).join(', ')}.{' '}
          <Link to="/student/performance">See your performance</Link>
        </Alert>
      )}

      <h2 className="section-title">Available quizzes</h2>
      {categories.length === 0 ? (
        <EmptyState title="No quizzes available yet">Your administrator has not added any categories.</EmptyState>
      ) : (
        <div className="grid grid-3">
          {categories.map((c) => {
            const s = byCategory[c._id];
            return (
              <article className="card category-card" key={c._id}>
                <div className="category-top">
                  <h3>{c.name}</h3>
                  {s && <span className={`pill ${levelPill[s.level]}`}>{levelLabel[s.level]}</span>}
                </div>
                <p className="muted">{c.description || 'Multiple-choice questions'}</p>
                <p className="small muted">
                  {c.questionCount} questions available
                  {s && <> · Average {s.averagePercentage}% over {s.attempts} attempt{s.attempts > 1 ? 's' : ''}</>}
                </p>
                {c.questionCount > 0 ? (
                  <Link className="btn btn-green btn-block" to={`/student/quiz/${c._id}`}>Start quiz</Link>
                ) : (
                  <button className="btn btn-ghost btn-block" disabled>No questions yet</button>
                )}
              </article>
            );
          })}
        </div>
      )}

      <TestsPreview />
    </>
  );
}
