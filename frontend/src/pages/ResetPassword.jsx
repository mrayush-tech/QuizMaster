import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../api/axios';
import { useAuth } from '../context/AuthContext';
import Alert from '../components/Alert';
import AuthShell from '../components/AuthShell';

// Same rules as the backend (routes/authRoutes.js)
const rules = [
  { label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { label: 'One lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'One uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'One number', test: (p) => /\d/.test(p) },
];

export default function ResetPassword() {
  const { token } = useParams();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ password: '', confirmPassword: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const onChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  // A real token is 64 hex characters. Anything else cannot be valid.
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return (
      <AuthShell title="Link not valid" subtitle="This password reset link is incomplete or incorrect.">
        <Link className="btn btn-primary btn-block" to="/forgot-password">Request a new link</Link>
      </AuthShell>
    );
  }

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (rules.some((r) => !r.test(form.password))) return setError('Your password does not meet all the requirements');
    if (form.password.length > 72) return setError('Password must be at most 72 characters');
    if (form.password !== form.confirmPassword) return setError('Passwords do not match');

    setLoading(true);
    try {
      const { data } = await api.post('/auth/reset-password', { token, ...form });
      logout(); // end any session that was open in this browser
      navigate('/login', { replace: true, state: { message: data.message } });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const expired = error.includes('invalid or has expired');

  return (
    <AuthShell title="Choose a new password" subtitle="Pick a strong password you have not used before.">
      <form onSubmit={onSubmit} noValidate>
        <Alert>{error}</Alert>
        {expired && <p className="small"><Link to="/forgot-password">Request a new reset link</Link></p>}
        <div className="field">
          <label htmlFor="password">New password</label>
          <input id="password" name="password" type="password" autoComplete="new-password" value={form.password} onChange={onChange} autoFocus />
          <ul className="rules" aria-label="Password requirements">
            {rules.map((r) => (
              <li key={r.label} className={r.test(form.password) ? 'ok' : ''}>{r.label}</li>
            ))}
          </ul>
        </div>
        <div className="field">
          <label htmlFor="confirmPassword">Confirm new password</label>
          <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" value={form.confirmPassword} onChange={onChange} />
        </div>
        <button className="btn btn-primary btn-block" disabled={loading}>
          {loading ? 'Saving…' : 'Reset password'}
        </button>
      </form>
      <p className="auth-switch"><Link to="/login">Back to log in</Link></p>
    </AuthShell>
  );
}
