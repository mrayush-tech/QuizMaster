import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage } from '../api/axios';
import Alert from '../components/Alert';
import AuthShell from '../components/AuthShell';

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '', role: 'student', teacherCode: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const onChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) return setError('Enter your name');
    if (!/^\S+@\S+\.\S+$/.test(form.email)) return setError('Enter a valid email address');
    if (form.password.length < 6) return setError('Password must be at least 6 characters');
    if (form.password !== form.confirm) return setError('Passwords do not match');

    setLoading(true);
    try {
      const res = await register(form.name.trim(), form.email.trim(), form.password, form.role, form.teacherCode.trim());
      navigate('/verify-email', { replace: true, state: { email: res.email, emailSent: res.emailSent, minutes: res.expiresInMinutes } });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Create your account" subtitle="We will send a 6-digit code to your college email to verify it.">
      <form onSubmit={onSubmit} noValidate>
        <Alert>{error}</Alert>
        <div className="field">
          <label>I am a</label>
          <div className="role-switch" role="radiogroup" aria-label="Account type">
            {[['student', 'Student'], ['teacher', 'Teacher']].map(([value, label]) => (
              <button type="button" key={value} role="radio" aria-checked={form.role === value}
                className={`btn btn-sm ${form.role === value ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setForm({ ...form, role: value })}>{label}</button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="name">Full name</label>
          <input id="name" name="name" autoComplete="name" value={form.name} onChange={onChange} />
        </div>
        <div className="field">
          <label htmlFor="email">College email</label>
          <input id="email" name="email" type="email" autoComplete="email" value={form.email} onChange={onChange} />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="new-password" value={form.password} onChange={onChange} />
          <small className="muted">At least 6 characters</small>
        </div>
        <div className="field">
          <label htmlFor="confirm">Confirm password</label>
          <input id="confirm" name="confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={onChange} />
        </div>
        {form.role === 'teacher' && (
          <div className="field">
            <label htmlFor="teacherCode">Teacher code (only if your institute gave you one)</label>
            <input id="teacherCode" name="teacherCode" autoComplete="off" value={form.teacherCode} onChange={onChange} />
          </div>
        )}
        <button className="btn btn-primary btn-block" disabled={loading}>
          {loading ? 'Sending code…' : 'Create account'}
        </button>
      </form>
      <p className="auth-switch">Already registered? <Link to="/login">Log in</Link></p>
    </AuthShell>
  );
}
