import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import { formatDateTime, levelOf, levelLabel, levelPill } from '../../utils/format';
import TestResultsTable from '../../components/TestResultsTable';

export default function MyResults() {
  const [results, setResults] = useState(null);
  const [testResults, setTestResults] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/results/my')
      .then(({ data }) => setResults(data))
      .catch((err) => setError(getErrorMessage(err)));
    // results of teacher tests: only the ones the teacher has published; failure here must not hide the quiz results
    api.get('/attempts/my-results').then(({ data }) => setTestResults(data)).catch(() => setTestResults({ history: [], summary: {} }));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!results) return <Loader />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>My results</h1>
          <p className="muted">Your test results (once your teacher publishes them) and every practice quiz you have taken.</p>
        </div>
        <Link className="btn btn-green" to="/student">Take a quiz</Link>
      </div>

      <h2 className="section-title">Test results</h2>
      {!testResults ? <Loader /> : testResults.history.length === 0 ? (
        <EmptyState title="No published test results yet">When your teacher publishes the results of a test you wrote, your marks and percentage appear here.</EmptyState>
      ) : (
        <TestResultsTable rows={testResults.history} />
      )}

      <h2 className="section-title">Practice quizzes</h2>
      {results.length === 0 ? (
        <EmptyState title="You have not taken a quiz yet">Choose a category on your dashboard to get started.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Category</th><th>Score</th><th>Percentage</th><th>Date</th><th className="right">Review</th></tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r._id}>
                    <td><strong>{r.category?.name}</strong></td>
                    <td>{r.score}/{r.totalQuestions}</td>
                    <td><span className={`pill ${levelPill[levelOf(r.percentage)]}`}>{r.percentage}% · {levelLabel[levelOf(r.percentage)]}</span></td>
                    <td>{formatDateTime(r.createdAt)}</td>
                    <td className="right"><Link className="btn btn-ghost btn-sm" to={`/student/result/${r._id}`}>View answers</Link></td>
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
