import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api, { getErrorMessage } from '../api/axios';
import Alert from './Alert';

// Student types the code the teacher shared. A right code opens the test details page, where the exam can be started.
export default function JoinTestCard() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const clean = code.replace(/[^a-z0-9]/gi, '');
    if (clean.length !== 8) return setError('The test code has 8 letters and digits, like 7K3F-9PX2');
    setLoading(true);
    try {
      const { data } = await api.post('/attempts/join', { code: clean });
      navigate(`/student/tests/${data.testId}`);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card join-card">
      <h2>Join a test</h2>
      <p className="muted">Enter the test code your teacher gave you.</p>
      <form onSubmit={onSubmit} noValidate className="join-form">
        <input
          aria-label="Test code" placeholder="e.g. 7K3F-9PX2" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12}
          value={code} onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        <button className="btn btn-primary" disabled={loading}>{loading ? 'Checking…' : 'Join test'}</button>
      </form>
      <Alert>{error}</Alert>
    </section>
  );
}
