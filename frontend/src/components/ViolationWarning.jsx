import { formatClock } from '../utils/format';

// Shown when the student comes back after leaving the exam tab/window. The student has to click OK.
export default function ViolationWarning({ type, count, limit, remaining, onClose }) {
  const left = limit > 0 ? limit - count : null;
  return (
    <div className="fs-gate violation-warning" role="alertdialog" aria-modal="true" aria-labelledby="vw-title" aria-describedby="vw-desc" style={{ zIndex: 90 }}>
      <div className="fs-gate-card">
        <span className="pill pill-red">Warning</span>
        <h2 id="vw-title">{type === 'window_blur' ? 'You left the exam window' : 'You switched to another tab or window'}</h2>
        <p id="vw-desc">
          This was <strong>switch {count}</strong>{limit > 0 ? <> of <strong>{limit}</strong></> : null}. It has been recorded and your teacher can see it.
        </p>
        {left !== null && (
          <p className={left <= 1 ? 'danger-text' : 'muted'}>
            {left > 0
              ? <>{left === 1 ? 'One more switch' : `${left} more switches`} and your test will be <strong>submitted automatically</strong>.</>
              : <>Limit reached.</>}
          </p>
        )}
        {remaining != null && (
          <div className={`timer fs-gate-timer ${remaining <= 300 ? 'low' : ''}`} role="timer" aria-label="Time remaining">
            <span>Time left</span><strong>{formatClock(remaining)}</strong>
          </div>
        )}
        <div className="fs-gate-actions">
          <button className="btn btn-primary" onClick={onClose} autoFocus>I understand, continue</button>
        </div>
      </div>
    </div>
  );
}
