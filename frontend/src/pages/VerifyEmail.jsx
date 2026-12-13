import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, homePath } from '../context/AuthContext';
import { getErrorMessage } from '../api/axios';
import Alert from '../components/Alert';
import AuthShell from '../components/AuthShell';

// Step 2 of registration: the 6-digit code from the e-mail. The right code activates the account and logs in.
export default function VerifyEmail() {
  const { verifyEmail, resendOtp } = useAuth();
  const navigate = useNavigate();
  const state = useLocation().state || {};
  const email = state.email;
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState(
    state.fromLogin ? 'Your email is not verified yet. We sent you a new code.'
      : state.emailSent === false ? 'Email sending is not set up on this server. Ask the administrator for the code (it is printed in the server console).' : ''
  );
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(60);
  const input = useRef(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (!email) return <Navigate to="/register" replace />;

  const onSubmit = async (e) => {
    e.preventDefault();
    setError(''); setInfo('');
    if (!/^\d{6}$/.test(otp)) return setError('Enter the 6-digit code');
    setLoading(true);
    try {
      const user = await verifyEmail(email, otp);
      navigate(homePath(user), { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError(''); setInfo('');
    try {
      const r = await resendOtp(email);
      setInfo(r.message);
      setCooldown(60);
    } catch (err) { setError(getErrorMessage(err)); }
  };

  return (
    <AuthShell title="Verify your email" subtitle={`Enter the 6-digit code we sent to ${email}.`}>
      <form onSubmit={onSubmit} noValidate>
        <Alert type="info">{info}</Alert>
        <Alert>{error}</Alert>
        <div className="field">
          <label htmlFor="otp">Verification code</label>
          <input
            id="otp" ref={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="------"
            style={{ fontSize: '1.6rem', letterSpacing: '0.5rem', textAlign: 'center' }}
            value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          <small className="muted">The code is valid for {state.minutes || 10} minutes. Look in the spam folder too.</small>
        </div>
        <button className="btn btn-primary btn-block" disabled={loading}>{loading ? 'Verifying…' : 'Verify and continue'}</button>
      </form>
      <button className="btn btn-ghost btn-block" onClick={resend} disabled={cooldown > 0}>
        {cooldown > 0 ? `Send a new code in ${cooldown}s` : 'Send a new code'}
      </button>
      <p className="auth-switch">Wrong email? <Link to="/register">Register again</Link></p>
    </AuthShell>
  );
}
