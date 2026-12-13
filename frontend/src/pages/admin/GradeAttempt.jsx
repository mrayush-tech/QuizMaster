import { useEffect, useState } from 'react';
import { AUTO_REASON_SHORT } from '../../utils/proctoring';
import { Link, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import { useAuth, staffBase } from '../../context/AuthContext';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import ConfirmModal from '../../components/ConfirmModal';
import { CodeResultView } from '../../components/CodeResultView';
import { formatDateTime } from '../../utils/format';
import { LANGUAGE_LABEL, TYPE_LABELS, TYPE_PILL } from '../../utils/questionTypes';

// Same shape the student result view uses, so one component can show the verdicts
const asViewResult = (cr) => cr && {
  ...cr,
  cases: cr.cases.map((c) => ({ index: c.index, hidden: c.isHidden, passed: c.passed, verdict: c.verdict, timeMs: c.timeMs, memoryKb: c.memoryKb, input: c.input, expectedOutput: c.expectedOutput, actualOutput: c.actualOutput, stderr: c.stderr })),
};

const VIOLATION_LABEL = { tab_switch: 'Switched to another tab', window_blur: 'Switched to another window', fullscreen_exit: 'Left full-screen' };

export default function GradeAttempt() {
  const { user } = useAuth();
  const base = staffBase(user);
  const { attemptId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = () => api.get(`/tests/attempts/${attemptId}`).then(({ data: d }) => setData(d)).catch((err) => setError(getErrorMessage(err)));
  useEffect(() => { load(); }, [attemptId]); // eslint-disable-line

  // while the server is still evaluating code, refresh by itself
  useEffect(() => {
    if (!data || !data.evaluating) return undefined;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [data && data.evaluating]); // eslint-disable-line

  if (error && !data) return <><Alert>{error}</Alert><Link className="btn btn-ghost" to={`${base}/tests`}>Back to tests</Link></>;
  if (!data) return <Loader />;

  const waiting = data.answers.filter((a) => a.status === 'pending').length;
  const done = data.status === 'evaluated';

  const retry = async () => {
    try { await api.post(`/tests/attempts/${attemptId}/evaluate-code`); setNotice('Code evaluation started. This page refreshes in a few seconds.'); setTimeout(load, 3000); setTimeout(load, 8000); }
    catch (err) { setError(getErrorMessage(err)); }
  };

  return (
    <>
      <Link className="back-link" to={`${base}/tests/${data.test._id}/attempts`}>← All attempts of “{data.test.title}”</Link>
      <div className="page-head">
        <div>
          <h1>{data.student?.name || 'Deleted user'}</h1>
          <p className="muted">
            {data.student?.email} · submitted {data.submittedAt ? formatDateTime(data.submittedAt) : '–'}
            {data.autoSubmitted && ` (${AUTO_REASON_SHORT[data.autoSubmitReason] || 'time ran out'})`}
          </p>
        </div>
        <span className={`pill ${done ? 'pill-green' : 'pill-amber'}`}>{done ? 'Fully marked' : data.evaluating ? 'Evaluating code…' : `${waiting} answer${waiting === 1 ? '' : 's'} waiting`}</span>
      </div>

      <Alert onClose={() => setError('')}>{error}</Alert>
      <Alert type="success" onClose={() => setNotice('')}>{notice}</Alert>

      <div className="grid grid-4">
        <div className="stat stat-blue"><div className="stat-value">{data.autoMarks}</div><div className="stat-label">Marked automatically</div></div>
        <div className="stat stat-green"><div className="stat-value">{data.manualMarks}</div><div className="stat-label">Marked by you</div></div>
        <div className="stat stat-blue"><div className="stat-value">{data.pendingMarks}</div><div className="stat-label">Waiting for marking</div></div>
        <div className="stat stat-green">
          <div className="stat-value">{done ? `${data.finalMarks} / ${data.totalMarks}` : '–'}</div>
          <div className="stat-label">{done ? `Final result (${data.percentage}%)` : 'Final result (when nothing is waiting)'}</div>
        </div>
      </div>

      {data.violations && (
        <section className="card">
          <h2>Exam rules and behaviour</h2>
          <p>
            <span className={`pill ${data.violations.tabSwitches > 0 ? 'pill-amber' : 'pill-green'}`}>Tab / window switches: {data.violations.tabSwitches}{data.proctoring?.maxTabSwitches > 0 ? ` of ${data.proctoring.maxTabSwitches} allowed` : ''}</span>{' '}
            {data.proctoring?.requireFullscreen
              ? <span className={`pill ${data.violations.fullscreenExits > 0 ? 'pill-amber' : 'pill-green'}`}>Left full-screen: {data.violations.fullscreenExits}{data.proctoring.maxFullscreenExits > 0 ? ` of ${data.proctoring.maxFullscreenExits} allowed` : ''}</span>
              : <span className="pill pill-blue">Full-screen was not required</span>}
            {data.autoSubmitted && <> <span className="pill pill-red">Auto-submitted: {AUTO_REASON_SHORT[data.autoSubmitReason] || 'time ran out'}</span></>}
          </p>
          <p className="muted small">{data.termsAcceptedAt ? `Terms & Conditions accepted on ${formatDateTime(data.termsAcceptedAt)}.` : 'No record of accepting Terms & Conditions (this test started before that rule existed).'}</p>
          {data.violations.log.length > 0 && (
            <details>
              <summary>Event log ({data.violations.log.length})</summary>
              <ul className="case-list">
                {data.violations.log.map((v, i) => (
                  <li key={i}><div className="case-head"><span>{VIOLATION_LABEL[v.type] || v.type}</span><span className="muted small">{formatDateTime(v.at)}</span></div></li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {data.answers.map((a) => (
        <AnswerCard key={a.questionId} a={a} attemptId={attemptId} onSaved={(d) => { setData(d); setError(''); }} onError={setError} onRetry={retry} />
      ))}
    </>
  );
}

function AnswerCard({ a, attemptId, onSaved, onError, onRetry }) {
  const q = a.question;
  const statusPill = a.status === 'pending' ? <span className="pill pill-amber">Waiting for marking</span>
    : a.status === 'graded' ? <span className="pill pill-green">{a.marksAwarded} / {a.maxMarks} · {a.gradedBy === 'admin' ? 'marked by you' : 'marked automatically'}</span>
      : <span className="pill pill-red">Not answered</span>;

  return (
    <article className="card answer-card">
      <div className="q-meta">
        <span className="q-num-small">{a.number}</span>
        <span className={`pill ${TYPE_PILL[a.type]}`}>{TYPE_LABELS[a.type]}</span>
        <span className="pill pill-blue">{a.maxMarks} marks</span>
        {statusPill}
      </div>
      <h3>{q.title || q.questionText.slice(0, 160)}</h3>
      {q.title && <p className="statement">{q.questionText}</p>}

      {a.type === 'mcq' && (
        <ul className="review-options">
          {q.options.map((opt, i) => (
            <li key={i} className={i === q.correctAnswer ? 'opt-correct' : i === a.selectedOption ? 'opt-wrong' : ''}>
              <span className="letter">{'ABCD'[i]}</span><span className="opt-text">{opt}</span>
              {i === a.selectedOption && <em>Student’s answer</em>}
              {i === q.correctAnswer && <em>Correct answer</em>}
            </li>
          ))}
          {a.selectedOption === null && <li className="muted">The student did not select an option.</li>}
        </ul>
      )}

      {a.type === 'theory' && (
        <>
          {q.guidelines && <div className="guide-box"><strong>Marking guidelines (only you can see this)</strong><p>{q.guidelines}</p></div>}
          <h4>Student’s answer</h4>
          {a.theoryText ? <p className="answer-text answer-box">{a.theoryText}</p> : <p className="muted">The student did not write an answer. It was marked 0 automatically.</p>}
          {a.theoryText && <MarkForm a={a} attemptId={attemptId} onSaved={onSaved} onError={onError} />}
        </>
      )}

      {a.type === 'coding' && <CodingReview a={a} attemptId={attemptId} onSaved={onSaved} onError={onError} onRetry={onRetry} />}
    </article>
  );
}

// Marks + feedback form (theory answers, and code the runner could not mark)
function MarkForm({ a, attemptId, onSaved, onError, label = 'Marks' }) {
  const { user: me } = useAuth();
  const [marks, setMarks] = useState(a.status === 'graded' ? String(a.marksAwarded) : '');
  const [feedback, setFeedback] = useState(a.feedback || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => { setMarks(a.status === 'graded' ? String(a.marksAwarded) : ''); setFeedback(a.feedback || ''); }, [a.status, a.marksAwarded, a.feedback]);

  const save = async () => {
    setProblem(''); setSaved(false);
    const m = Number(marks);
    if (marks.trim() === '' || !Number.isFinite(m)) return setProblem('Enter the marks');
    if (m < 0) return setProblem('Marks cannot be negative');
    if (m > a.maxMarks) return setProblem(`Marks cannot be more than ${a.maxMarks}`);
    if (Math.round(m * 100) / 100 !== m) return setProblem('Use at most 2 decimals');
    setSaving(true);
    try {
      const { data } = await api.put(`/tests/attempts/${attemptId}/answers/${a.questionId}/grade`, { marks: m, feedback });
      onSaved(data);
      setSaved(true);
    } catch (err) {
      onError(getErrorMessage(err));
    } finally { setSaving(false); }
  };

  if (me.role !== 'teacher') return <p className="muted small">Only the teacher marks answers.</p>; // admins can only look
  return (
    <div className="mark-form">
      <div className="mark-row">
        <div className="field">
          <label htmlFor={`m-${a.questionId}`}>{label} (out of {a.maxMarks})</label>
          <input id={`m-${a.questionId}`} type="number" min="0" max={a.maxMarks} step="0.5" value={marks} onChange={(e) => { setMarks(e.target.value); setSaved(false); }} />
        </div>
        <div className="field grow">
          <label htmlFor={`f-${a.questionId}`}>Feedback for the student (optional)</label>
          <textarea id={`f-${a.questionId}`} rows="2" maxLength={2000} value={feedback} onChange={(e) => { setFeedback(e.target.value); setSaved(false); }} />
        </div>
      </div>
      {problem && <p className="form-problem">{problem}</p>}
      <div className="mark-actions">
        <button className="btn btn-green btn-sm" onClick={save} disabled={saving}>{saving ? 'Saving…' : a.status === 'graded' && a.gradedBy === 'admin' ? 'Update marks' : 'Save marks'}</button>
        {saved && <span className="save-state save-saved">Saved</span>}
      </div>
    </div>
  );
}

function CodingReview({ a, attemptId, onSaved, onError, onRetry }) {
  const { user: me } = useAuth();
  const c = a.question.coding;
  const [confirm, setConfirm] = useState(false);
  const manual = a.status === 'pending' || a.gradedBy === 'admin';
  return (
    <>
      <p className="small muted">
        Languages: {c.languages.map((l) => LANGUAGE_LABEL[l]).join(', ')} · {c.scoringMode === 'all_or_nothing' ? 'all or nothing' : 'partial marks'} · {c.testCaseCount} test cases ({c.hiddenCount} hidden) ·
        {' '}{c.timeLimitSeconds}s per case{c.memoryLimitMb ? ` · ${c.memoryLimitMb} MB` : ''} · submissions used: {a.submissionsUsed}
      </p>
      {a.code ? (
        <>
          <h4>Student’s code ({LANGUAGE_LABEL[a.language] || a.language})</h4>
          <pre className="code-view">{a.code}</pre>
        </>
      ) : <p className="muted">The student wrote no code. It was marked 0 automatically.</p>}

      {a.codeResult && (
        <>
          <h4>Result of the last evaluation ({a.codeResult.source === 'submit_code' ? 'student pressed Submit Code' : a.codeResult.source === 'final_submit' ? 'evaluated when the test was submitted' : 'evaluated again by you'})</h4>
          <CodeResultView result={asViewResult(a.codeResult)} />
        </>
      )}
      {a.feedback && a.status !== 'unanswered' && <p className="small muted">{a.feedback}</p>}

      {a.codeHistory.length > 0 && (
        <details className="history">
          <summary>Submission history ({a.codeHistory.length})</summary>
          <div className="table-wrap">
            <table>
              <thead><tr><th>#</th><th>When</th><th>Source</th><th>Language</th><th>Result</th><th>Marks</th></tr></thead>
              <tbody>
                {a.codeHistory.map((h, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td><td>{formatDateTime(h.at)}</td>
                    <td>{h.source === 'submit_code' ? 'Submit Code' : h.source === 'final_submit' ? 'Test submitted' : 'Re-evaluated'}</td>
                    <td>{LANGUAGE_LABEL[h.language] || h.language}</td>
                    <td>{h.status === 'compile_error' ? 'Compile error' : `${h.passed} of ${h.total} passed`}</td>
                    <td>{h.marks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {a.codeHistory.map((h, i) => (
            <details key={i}><summary>Code of submission {i + 1}</summary><pre className="code-view">{h.code}</pre></details>
          ))}
        </details>
      )}

      {a.status === 'pending' && (
        <>
          <Alert type="info">The code runner could not mark this answer. You can re-evaluate it once the runner works, or mark it by hand below.</Alert>
          {me.role === 'teacher' && <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(true)}>Re-evaluate code</button>}
        </>
      )}
      {manual && a.code && <MarkForm a={a} attemptId={attemptId} onSaved={onSaved} onError={onError} label="Marks (by hand)" />}

      {confirm && (
        <ConfirmModal title="Re-evaluate the code?" message="The code is run again against all test cases on the server. This only changes answers that are still waiting."
          confirmText="Re-evaluate" onConfirm={() => { setConfirm(false); onRetry(); }} onCancel={() => setConfirm(false)} />
      )}
    </>
  );
}
