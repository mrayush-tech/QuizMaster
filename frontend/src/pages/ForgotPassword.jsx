import { useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getErrorMessage } from '../api/axios';
import Alert from '../components/Alert';
import AuthShell from '../components/AuthShell';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email address');

    setLoading(true);
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      setSent(true); // same message whether or not the email is registered
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  if (sent) {
    return (
      <AuthShell title="Check your email" subtitle="Reset instructions are on their way.">
        <Alert type="success">
          If an account exists for <strong>{email.trim()}</strong>, we have sent a password reset link to it.
        </Alert>
        <p className="muted small">
          The link works once and expires soon. If nothing arrives in a few minutes, check your spam folder or try again. Still nothing? Ask your administrator to give you a new password.
        </p>
        <button className="btn btn-ghost btn-block" onClick={() => setSent(false)}>Use a different email</button>
        <p className="auth-switch"><Link to="/login">Back to log in</Link></p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Forgot your password?" subtitle="Enter your registered email and we will send you a reset link.">
      <form onSubmit={onSubmit} noValidate>
        <Alert>{error}</Alert>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </div>
        <button className="btn btn-primary btn-block" disabled={loading}>
          {loading ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <p className="auth-switch"><Link to="/login">Back to log in</Link></p>
    </AuthShell>
  );
}
