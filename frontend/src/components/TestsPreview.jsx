import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import TestCard from './TestCard';

// "Tests" section of the student dashboard. It loads on its own, so if it fails
// the rest of the dashboard still works.
export default function TestsPreview() {
  const [tests, setTests] = useState(null);

  useEffect(() => {
    api.get('/attempts/available-tests').then(({ data }) => setTests(data)).catch(() => setTests([]));
  }, []);

  if (!tests || tests.length === 0) return null;
  // running test first, then new ones
  const sorted = [...tests].sort((a, b) => (b.attempt?.status === 'in_progress') - (a.attempt?.status === 'in_progress'));

  return (
    <>
      <div className="section-head">
        <h2 className="section-title">Tests</h2>
        <Link to="/student/tests">View all tests</Link>
      </div>
      <div className="grid grid-3">
        {sorted.slice(0, 3).map((t) => <TestCard key={t._id} test={t} />)}
      </div>
    </>
  );
}
