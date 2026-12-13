import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, homePath } from '../context/AuthContext';
import api, { getErrorMessage } from '../api/axios';
import Alert from '../components/Alert';
import AuthShell from '../components/AuthShell';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const notice = useLocation().state?.message; // e.g. shown after a successful password reset
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const onChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!/^\S+@\S+\.\S+$/.test(form.email)) return setError('Enter a valid email address');
    if (!form.password) return setError('Enter your password');

    setLoading(true);
    try {
      const user = await login(form.email.trim(), form.password);
      navigate(homePath(user), { replace: true });
    } catch (err) {
      if (err.response?.data?.code === 'EMAIL_NOT_VERIFIED') {
        // password was right, but the email was never verified: send a fresh code and open the code screen
        const email = err.response.data.email || form.email.trim();
        api.post('/auth/resend-otp', { email }).catch(() => {});
        navigate('/verify-email', { state: { email, emailSent: true, fromLogin: true } });
        return;
      }
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Welcome back" subtitle="Students, teachers and administrators all log in here.">
      <form onSubmit={onSubmit} noValidate>
        <Alert type="success">{notice}</Alert>
        <Alert>{error}</Alert>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="email" value={form.email} onChange={onChange} />
        </div>
        <div className="field">
          <div className="label-row">
            <label htmlFor="password">Password</label>
            <Link to="/forgot-password" className="small">Forgot password?</Link>
          </div>
          <input id="password" name="password" type="password" autoComplete="current-password" value={form.password} onChange={onChange} />
        </div>
        <button className="btn btn-primary btn-block" disabled={loading}>
          {loading ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p className="auth-switch">New here? <Link to="/register">Create a student or teacher account</Link></p>
    </AuthShell>
  );
}
