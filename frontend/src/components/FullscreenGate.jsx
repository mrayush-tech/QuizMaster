import Alert from './Alert';
import { formatClock } from '../utils/format';

// Covers the whole test (opaque, so questions are not visible) while the page is not in fullscreen.
//  - left = true : the student was in fullscreen and left it  -> warning
//  - left = false: the page was just opened/refreshed         -> "resume" prompt
// The countdown keeps running behind this screen (it follows the SERVER deadline), so it is shown here too.
export default function FullscreenGate({ left, remaining, exits = 0, maxExits = 0, busy, error, onReenter, onContinueAnyway }) {
  return (
    <div className="fs-gate" role="alertdialog" aria-modal="true" aria-labelledby="fs-gate-title" aria-describedby="fs-gate-desc">
      <div className="fs-gate-card">
        <span className={`pill ${left ? 'pill-red' : 'pill-amber'}`}>{left ? 'Warning: you left full-screen' : 'Full-screen required'}</span>
        <h2 id="fs-gate-title">{left ? 'Please return to full-screen mode' : 'Resume your test in full-screen'}</h2>
        <p id="fs-gate-desc" className="muted">
          {left
            ? `This ${remaining != null ? 'test' : 'quiz'} must be taken in full-screen mode. ${remaining != null ? 'Your timer has not stopped and your answers are saved.' : 'Your answers are kept.'} Return to full-screen to continue.`
            : 'Your answers are saved and the timer kept running while the page was closed or refreshed. Click the button to continue in full-screen.'}
        </p>

        {remaining != null && (
          <div className={`timer fs-gate-timer ${remaining <= 300 ? 'low' : ''}`} role="timer" aria-label="Time remaining">
            <span>Time left</span>
            <strong>{formatClock(remaining)}</strong>
          </div>
        )}
        {left && exits > 0 && (
          <p className={maxExits > 0 && exits >= maxExits - 1 ? 'danger-text' : 'muted'}>
            Times you left full-screen: <strong>{exits}</strong>{maxExits > 0 ? <> of <strong>{maxExits}</strong>. Reaching the limit submits your exam automatically.</> : '.'}
          </p>
        )}

        <Alert>{error}</Alert>
        <div className="fs-gate-actions">
          <button className="btn btn-primary" onClick={onReenter} disabled={busy} autoFocus>
            {busy ? 'Opening…' : left ? 'Return to full-screen' : 'Continue in full-screen'}
          </button>
          {error && <button className="btn btn-ghost" onClick={onContinueAnyway}>Continue without full-screen</button>}
        </div>
      </div>
    </div>
  );
}
