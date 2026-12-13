import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import { useAuth, staffBase } from '../../context/AuthContext';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import Modal from '../../components/Modal';
import EmptyState from '../../components/EmptyState';
import { AUTO_REASON_SHORT } from '../../utils/proctoring';
import { formatClock, formatDateTime, timeAgo } from '../../utils/format';

const PHASE = {
  upcoming: { label: 'Not started yet', pill: 'pill-amber' },
  open: { label: 'Exam is running', pill: 'pill-green' },
  closed: { label: 'Exam is over', pill: 'pill-blue' },
  unscheduled: { label: 'No schedule', pill: 'pill-amber' },
};

// Live monitor: refreshes by itself every 5 seconds while the page is open
export default function LiveMonitor() {
  const { id } = useParams();
  const { user } = useAuth();
  const base = staffBase(user);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [skew, setSkew] = useState(0); // server clock - browser clock, so countdowns are right even if the PC clock is wrong
  const [tick, setTick] = useState(0);
  const [notice, setNotice] = useState('');
  const canControl = user.role === 'teacher'; // admins only watch
  const [resuming, setResuming] = useState(null);   // the row being resumed
  const [extraAllowance, setExtraAllowance] = useState(3);
  const [extraMinutes, setExtraMinutes] = useState(0);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [resumeError, setResumeError] = useState('');
  const openResume = (s) => { setResuming(s); setExtraAllowance(3); setExtraMinutes(s.autoSubmitReason === 'time' ? 10 : 0); setResumeError(''); };
  const doResume = async () => {
    setResumeBusy(true); setResumeError('');
    try {
      await api.post(`/tests/attempts/${resuming.attemptId}/resume`, { extraAllowance: Number(extraAllowance), extraMinutes: Number(extraMinutes) });
      setNotice(`${resuming.student.name}'s exam is open again. The student must refresh the page to continue.`);
      setResuming(null);
      refresh();
    } catch (err) { setResumeError(getErrorMessage(err)); } finally { setResumeBusy(false); }
  };

  const refresh = () => api.get(`/tests/${id}/live`).then(({ data: d }) => setData(d)).catch(() => {});
  const addTabSwitches = async (s, extra) => {
    setError(''); setNotice('');
    try {
      const next = (s.maxTabSwitches || s.tabSwitches) + extra;
      await api.put(`/tests/attempts/${s.attemptId}/tab-limit`, { maxTabSwitches: next });
      setNotice(`${s.student.name} can now switch tabs up to ${next} times.`);
      refresh();
    } catch (err) { setError(getErrorMessage(err)); }
  };

  useEffect(() => {
    let stop = false;
    const load = () =>
      api.get(`/tests/${id}/live`)
        .then(({ data: d }) => { if (stop) return; setData(d); setSkew(new Date(d.serverNow).getTime() - Date.now()); setError(''); })
        .catch((err) => { if (!stop) setError(getErrorMessage(err)); });
    load();
    const poll = setInterval(load, 5000);
    const clock = setInterval(() => setTick((t) => t + 1), 1000);
    return () => { stop = true; clearInterval(poll); clearInterval(clock); };
  }, [id]);

  if (error && !data) return <><Alert>{error}</Alert><Link className="btn btn-ghost" to={`${base}/tests`}>Back to tests</Link></>;
  if (!data) return <Loader />;

  const now = Date.now() + skew;
  const { test, summary, students } = data;
  const phase = PHASE[test.phase] || PHASE.unscheduled;
  const untilEnd = test.endsAt ? Math.max(0, Math.floor((new Date(test.endsAt).getTime() - now) / 1000)) : 0;
  void tick;

  return (
    <>
      <Link className="back-link" to={`${base}/tests/${id}`}>← Back to the test</Link>
      <div className="page-head">
        <div>
          <h1><span className="live-dot" />Live: {test.title}</h1>
          <p className="muted">
            <span className={`pill ${phase.pill}`}>{phase.label}</span>{' '}
            {test.startsAt && test.endsAt && <>{formatDateTime(test.startsAt)} → {formatDateTime(test.endsAt)}</>}
            {test.phase === 'open' && <> · window closes in <strong>{formatClock(untilEnd)}</strong></>}
          </p>
        </div>
        <div className="actions">
          <Link className="btn btn-ghost" to={`${base}/tests/${id}/attempts`}>Attempts and marking</Link>
        </div>
      </div>

      <Alert>{error}</Alert>
      <Alert type="success" onClose={() => setNotice('')}>{notice}</Alert>
      <p className="muted small">Updates every 5 seconds. Last update: {timeAgo(data.serverNow, now)}.</p>

      <div className="grid grid-4">
        <div className="stat stat-green"><div className="stat-value">{summary.writing}</div><div className="stat-label">Writing now</div></div>
        <div className="stat stat-blue"><div className="stat-value">{summary.submitted}</div><div className="stat-label">Submitted</div></div>
        <div className="stat stat-blue"><div className="stat-value">{summary.started}</div><div className="stat-label">Started</div></div>
        <div className="stat stat-red"><div className="stat-value">{summary.notStarted}</div><div className="stat-label">Not started (of {summary.studentsTotal} students)</div></div>
      </div>

      {students.length === 0 ? (
        <EmptyState title="Nobody has started yet">Students appear here the moment they start the exam.</EmptyState>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Student</th><th>Status</th><th>Questions attempted</th><th>Marked for review / skipped</th><th>Time left</th>
                  <th title="Times the student changed to another tab or window">Tab switches</th><th>Left full-screen</th>
                  <th title="How many times an answer was saved or changed">Answer saves</th><th>Code submits</th><th>Last active</th><th className="right">Answers</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => {
                  const limit = s.maxTabSwitches;
                  const danger = limit > 0 && s.tabSwitches >= limit;
                  const warn = !danger && (s.tabSwitches > 0 || s.fullscreenExits > 0);
                  const pct = s.totalQuestions ? Math.round((s.answered / s.totalQuestions) * 100) : 0;
                  const left = s.state === 'writing' ? Math.max(0, Math.floor((new Date(s.expiresAt).getTime() - now) / 1000)) : 0;
                  return (
                    <tr key={s.attemptId} className={danger ? 'row-danger' : warn ? 'row-warn' : ''}>
                      <td><strong>{s.student.name}</strong><div className="muted small">{s.student.email}</div></td>
                      <td>
                        <span className={`pill ${s.state === 'writing' ? 'pill-green' : 'pill-blue'}`}>{s.state === 'writing' ? 'Writing' : 'Submitted'}</span>
                        {s.autoSubmitted && <div className="muted small">{AUTO_REASON_SHORT[s.autoSubmitReason] || 'time ran out'}</div>}
                      </td>
                      <td>
                        <strong>{s.answered}</strong> / {s.totalQuestions} <span className="muted small">({s.notAnswered} left)</span>
                        <div className="mini-progress"><div style={{ width: `${pct}%` }} /></div>
                      </td>
                      <td>
                        <div className="small"><strong>Review:</strong> {s.reviewNumbers.length === 0 ? <span className="muted">none</span> : <span className="qnums">{s.reviewNumbers.map((n) => <span key={n} className="qnum qnum-review">Q{n}</span>)}</span>}</div>
                        <div className="small"><strong>Seen, not answered:</strong> {s.skippedNumbers.length === 0 ? <span className="muted">none</span> : <span className="qnums">{s.skippedNumbers.map((n) => <span key={n} className="qnum qnum-skip">Q{n}</span>)}</span>}</div>
                      </td>
                      <td>{s.state === 'writing' ? formatClock(left) : '–'}</td>
                      <td>
                        <span className={`pill ${danger ? 'pill-red' : s.tabSwitches > 0 ? 'pill-amber' : 'pill-green'}`}>{s.tabSwitches}{limit > 0 ? ` / ${limit}` : ''}</span>
                        {canControl && s.state === 'writing' && limit > 0 && (
                          <div className="tab-limit">
                            <span className="muted small">allow</span>
                            <button className="btn btn-ghost btn-sm" onClick={() => addTabSwitches(s, 1)}>+1</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => addTabSwitches(s, 3)}>+3</button>
                          </div>
                        )}
                      </td>
                      <td>{s.fullscreenExits}</td>
                      <td>{s.answerSaves}</td>
                      <td>{s.codeSubmissions}</td>
                      <td>{s.state === 'writing' ? timeAgo(s.lastActivityAt, now) : '–'}</td>
                      <td className="right">{s.state === 'submitted' ? (
                        <span className="actions">
                          {canControl && s.autoSubmitted && <button className="btn btn-blue btn-sm" onClick={() => openResume(s)}>Resume exam</button>}
                          <Link className="btn btn-ghost btn-sm" to={`${base}/attempts/${s.attemptId}`}>View</Link>
                        </span>
                      ) : <span className="muted small">running</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {resuming && (
        <Modal
          title={`Resume exam: ${resuming.student.name}`}
          onClose={() => setResuming(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setResuming(null)}>Cancel</button><button className="btn btn-primary" onClick={doResume} disabled={resumeBusy}>{resumeBusy ? 'Resuming…' : 'Resume exam'}</button></>}
        >
          <Alert>{resumeError}</Alert>
          <p>
            This exam was submitted automatically ({AUTO_REASON_SHORT[resuming.autoSubmitReason] || 'time ran out'}). All answers are kept and the student continues from where he stopped.
            Marks given so far are cleared and calculated again when he submits.
          </p>
          <div className="form-grid">
            {resuming.autoSubmitReason !== 'time' && (
              <div className="field">
                <label htmlFor="xa">Extra {resuming.autoSubmitReason === 'fullscreen_exits' ? 'full-screen exits' : 'tab switches'} allowed</label>
                <input id="xa" type="number" min="1" max="50" value={extraAllowance} onChange={(e) => setExtraAllowance(e.target.value)} />
              </div>
            )}
            <div className="field">
              <label htmlFor="xm">Extra minutes (on top of the time he had left)</label>
              <input id="xm" type="number" min="0" max="240" value={extraMinutes} onChange={(e) => setExtraMinutes(e.target.value)} />
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
