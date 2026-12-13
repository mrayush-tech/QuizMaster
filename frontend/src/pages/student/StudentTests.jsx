import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import TestCard from '../../components/TestCard';
import JoinTestCard from '../../components/JoinTestCard';

export default function StudentTests() {
  const [tests, setTests] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/attempts/available-tests').then(({ data }) => setTests(data)).catch((err) => setError(getErrorMessage(err)));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!tests) return <Loader />;

  const running = tests.find((t) => t.attempt?.status === 'in_progress');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Tests</h1>
          <p className="muted">Join a test with the code from your teacher. You can attempt each test once.</p>
        </div>
      </div>

      <JoinTestCard />

      {running && (
        <Alert type="info">
          You have a test in progress: <strong>{running.title}</strong>.{' '}
          <Link to={`/student/attempt/${running.attempt._id}`}>Resume it</Link>
        </Alert>
      )}

      {tests.length === 0 ? (
        <EmptyState title="You have not joined any test yet">Enter the test code above. Tests you join appear here.</EmptyState>
      ) : (
        <div className="grid grid-3">
          {tests.map((t) => <TestCard key={t._id} test={t} />)}
        </div>
      )}
    </>
  );
}
