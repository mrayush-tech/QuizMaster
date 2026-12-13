import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import ConfirmModal from '../../components/ConfirmModal';
import AttemptResult from '../../components/AttemptResult';
import { formatClock } from '../../utils/format';
import { LANGUAGE_LABEL, TYPE_LABELS, TYPE_PILL } from '../../utils/questionTypes';
import { CodeResultView, RunOutput } from '../../components/CodeResultView';
import FullscreenGate from '../../components/FullscreenGate';
import ViolationWarning from '../../components/ViolationWarning';
import { useAwayDetector } from '../../hooks/useAwayDetector';
import { isUnloading } from '../../utils/unloading';
import { useExitFullscreenOnUnmount, useFullscreen } from '../../hooks/useFullscreen';

// /student/attempt/:id  shows the running test, or the result if the attempt is already finished.
export default function TakeTest() {
  const { id } = useParams();
  const [attempt, setAttempt] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setAttempt(null);
    api.get(`/attempts/${id}`)
      .then(({ data }) => !cancelled && setAttempt(data))
      .catch((err) => !cancelled && setError(getErrorMessage(err)));
    return () => { cancelled = true; };
  }, [id]);

  // After the final submit the server may still be evaluating code: refresh until it is done
  const evaluating = Boolean(attempt && attempt.status !== 'in_progress' && attempt.evaluating);
  useEffect(() => {
    if (!evaluating) return undefined;
    const timer = setInterval(async () => {
      try { const { data } = await api.get(`/attempts/${id}`); setAttempt(data); } catch { /* try again */ }
    }, 2500);
    return () => clearInterval(timer);
  }, [evaluating, id]);

  if (error) return <><Alert>{error}</Alert><Link className="btn btn-ghost" to="/student/tests">Back to tests</Link></>;
  if (!attempt) return <Loader text="Loading your test…" />;
  if (attempt.status !== 'in_progress') return <AttemptResult result={attempt} />;
  return <RunningTest key={attempt._id} initial={attempt} onFinished={setAttempt} />;
}

// ---------------------------------------------------------------------------------------------

const initialAnswers = (initial) => {
  const map = {};
  initial.questions.forEach((q) => {
    const s = initial.saved.find((x) => x.questionId === q._id) || {};
    map[q._id] = {
      selectedOption: s.selectedOption ?? null,
      theoryText: s.theoryText || '',
      language: s.language || q.coding?.languages?.[0] || '',
      code: s.code || '',
    };
  });
  return map;
};

const isAnswered = (q, a) => {
  if (q.type === 'mcq') return a.selectedOption !== null;
  if (q.type === 'theory') return a.theoryText.trim().length > 0;
  return a.code.trim().length > 0;
};

const payloadFor = (q, a) => {
  if (q.type === 'mcq') return { selectedOption: a.selectedOption };
  if (q.type === 'theory') return { theoryText: a.theoryText };
  return { language: a.language, code: a.code };
};

// Internal choice ("attempt any 3 of 5"): how many questions of the same part are already answered
const choiceUsed = (questions, answers, key) => questions.filter((x) => x.choice?.key === key && isAnswered(x, answers[x._id])).length;
const blankAnswer = (q) => ({ selectedOption: null, theoryText: '', language: q.coding?.languages?.[0] || '', code: '' });

function RunningTest({ initial, onFinished }) {
  const attemptId = initial._id;
  const { questions, test } = initial;

  const [current, setCurrent] = useState(0);

  // "Mark for review" and "opened this question" are reported to the server so the teacher can follow along live
  const [flags, setFlags] = useState(() => {
    const map = {};
    initial.saved.forEach((s) => { map[s.questionId] = { visited: s.visited === true, review: s.markedForReview === true }; });
    return map;
  });
  const sendFlags = (qid, body) => { api.put(`/attempts/${attemptId}/questions/${qid}/flags`, body).catch(() => {}); };
  useEffect(() => {
    const qid = questions[current]?._id;
    if (!qid) return;
    setFlags((f) => (f[qid]?.visited ? f : { ...f, [qid]: { ...f[qid], visited: true } }));
    if (!flags[qid]?.visited) sendFlags(qid, { visited: true });
  }, [current]); // eslint-disable-line
  const toggleReview = (qid) => {
    const next = !flags[qid]?.review;
    setFlags((f) => ({ ...f, [qid]: { ...f[qid], review: next } }));
    sendFlags(qid, { markedForReview: next });
  };
  const [answers, setAnswers] = useState(() => initialAnswers(initial));
  const answersRef = useRef(answers);
  const [remaining, setRemaining] = useState(initial.remainingSeconds);
  const [saveState, setSaveState] = useState('saved'); // saved | saving | error
  const [message, setMessage] = useState('');
  // Live state of the code runner (asked from the server, not guessed): { enabled, usable, languages, message }
  const hasCoding = initial.questions.some((x) => x.type === 'coding');
  const [runner, setRunner] = useState(hasCoding ? { enabled: initial.capabilities?.codeExecution === true, usable: initial.capabilities?.codeExecution === true, languages: {}, message: '' } : null);
  const refreshRunner = () => api.get('/attempts/code-runner').then(({ data }) => setRunner(data)).catch(() => {});
  useEffect(() => {
    if (!hasCoding) return undefined;
    refreshRunner();
    const timer = setInterval(refreshRunner, 20000);
    return () => clearInterval(timer);
  }, []); // eslint-disable-line
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // ----- Run Code / Submit Code state, per coding question -----
  const [codeUi, setCodeUi] = useState(() => {
    const map = {};
    initial.questions.filter((x) => x.type === 'coding').forEach((x) => {
      const s = initial.saved.find((y) => y.questionId === x._id) || {};
      map[x._id] = { stdin: x.coding.sampleInput || '', run: null, runBusy: false, submit: s.codeResult || null, submitBusy: false, used: s.submissionsUsed || 0, history: s.history || [], submittedCode: null, error: '' };
    });
    return map;
  });
  const patchUi = (qid, patch) => setCodeUi((prev) => ({ ...prev, [qid]: { ...prev[qid], ...patch } }));

  // ----- clock: the SERVER decides the deadline; this only displays it -----
  const expiresRef = useRef(new Date(initial.expiresAt).getTime());
  const offsetRef = useRef(new Date(initial.serverNow).getTime() - Date.now()); // server time - browser time
  // Every answer from the server carries its clock and the exact deadline; the countdown always follows them
  const syncClock = (serverNow, expiresAt) => {
    if (serverNow) offsetRef.current = new Date(serverNow).getTime() - Date.now();
    if (expiresAt) expiresRef.current = new Date(expiresAt).getTime();
  };

  // ----- autosave machinery (all in refs so timers always see current data) -----
  const latest = useRef({});       // questionId -> newest payload
  const pending = useRef(new Set()); // questionIds with unsaved changes
  const timers = useRef({});       // debounce timers
  const retryTimers = useRef({});
  const chains = useRef({});       // per-question promise chain: saves for one question never overlap
  const busy = useRef(0);
  const errorRef = useRef(false);
  const finishedRef = useRef(false);
  const unmounted = useRef(false);
  const submittingRef = useRef(false);
  const autoRef = useRef(false);

  const refreshState = () => {
    if (unmounted.current) return;
    setSaveState(errorRef.current ? 'error' : pending.current.size > 0 || busy.current > 0 ? 'saving' : 'saved');
  };

  // The server says the attempt is over (submitted elsewhere, or time ran out): show the result
  const goToResult = async () => {
    finishedRef.current = true;
    try {
      const { data } = await api.get(`/attempts/${attemptId}`);
      onFinished(data);
    } catch (err) {
      setMessage(getErrorMessage(err));
    }
  };

  const doSend = async (qid) => {
    if (finishedRef.current) return;
    const payload = latest.current[qid];
    if (!pending.current.has(qid) || !payload) return;
    busy.current += 1;
    refreshState();
    try {
      const { data } = await api.put(`/attempts/${attemptId}/answers/${qid}`, payload);
      syncClock(data.serverNow, data.expiresAt);
      errorRef.current = false;
      if (latest.current[qid] === payload) pending.current.delete(qid);
      else send(qid); // the student typed more while this was saving
    } catch (err) {
      const status = err.response?.status;
      if (status === 409 || status === 404) {          // attempt finished / not accepting answers
        pending.current.delete(qid);
        await goToResult();
      } else if (status === 422 && err.response?.data?.choiceLimit) { // "attempt any N" limit: the answer was refused, so undo it here too
        pending.current.delete(qid);
        const q = initial.questions.find((x) => x._id === qid);
        if (q) {
          answersRef.current = { ...answersRef.current, [qid]: blankAnswer(q) };
          setAnswers(answersRef.current);
        }
        setMessage(getErrorMessage(err));
      } else if (status === 400) {                     // invalid: retrying will not help
        pending.current.delete(qid);
        setMessage(getErrorMessage(err));
      } else {                                         // network problem: keep the change and retry
        errorRef.current = true;
        if (!unmounted.current) {
          clearTimeout(retryTimers.current[qid]);
          retryTimers.current[qid] = setTimeout(() => send(qid), 3000);
        }
      }
    } finally {
      busy.current -= 1;
      refreshState();
    }
  };
  const send = (qid) => {
    chains.current[qid] = (chains.current[qid] || Promise.resolve()).then(() => doSend(qid));
    return chains.current[qid];
  };

  const queueSave = (qid, payload) => {
    latest.current[qid] = payload;
    pending.current.add(qid);
    clearTimeout(timers.current[qid]);
    timers.current[qid] = setTimeout(() => send(qid), 800); // debounce: save 0.8s after the last change
    refreshState();
  };

  // Saves everything that is waiting. Returns true when nothing is left unsaved.
  const flushAll = async () => {
    for (let round = 0; round < 3 && pending.current.size > 0; round++) {
      const ids = [...pending.current];
      ids.forEach((q) => { clearTimeout(timers.current[q]); clearTimeout(retryTimers.current[q]); });
      await Promise.all(ids.map(send));
    }
    return pending.current.size === 0;
  };

  const change = (q, patch) => {
    const next = { ...answersRef.current[q._id], ...patch };
    // Internal choice: do not let the student answer more questions than allowed (the server checks this too)
    if (q.choice && isAnswered(q, next) && !isAnswered(q, answersRef.current[q._id])
        && choiceUsed(initial.questions, answersRef.current, q.choice.key) >= q.choice.limit) {
      setMessage(`You can attempt only ${q.choice.limit} question${q.choice.limit === 1 ? '' : 's'} in this part${q.section ? ` of ${q.section}` : ''}. Clear one of your other answers first to answer this question.`);
      return;
    }
    answersRef.current = { ...answersRef.current, [q._id]: next };
    setAnswers(answersRef.current);
    queueSave(q._id, payloadFor(q, next));
  };

  // ----- Run Code: run once with the student's own input (not graded) -----
  const handleCodeError = (err, qid, busyKey) => {
    if (err.response?.status === 409 && err.response.data?.timedOut) { goToResult(); return; }
    // the server says the runner is down/not installed/refusing: show its clear message and re-check the runner state
    if (err.response?.data?.executorProblem) refreshRunner();
    patchUi(qid, { [busyKey]: false, error: getErrorMessage(err) });
  };
  const runCode = async (question) => {
    const a = answersRef.current[question._id];
    patchUi(question._id, { runBusy: true, error: '', run: null });
    try {
      const { data } = await api.post(`/attempts/${attemptId}/questions/${question._id}/run`, { language: a.language, code: a.code, stdin: codeUi[question._id].stdin });
      syncClock(data.serverNow, data.expiresAt);
      patchUi(question._id, { run: data, runBusy: false });
    } catch (err) { handleCodeError(err, question._id, 'runBusy'); }
  };
  // ----- Submit Code: the server tests the code against ALL test cases, hidden ones included -----
  const submitCode = async (question) => {
    const a = answersRef.current[question._id];
    patchUi(question._id, { submitBusy: true, error: '' });
    try {
      const { data } = await api.post(`/attempts/${attemptId}/questions/${question._id}/submit-code`, { language: a.language, code: a.code });
      syncClock(data.serverNow, data.expiresAt);
      setCodeUi((prev) => ({
        ...prev,
        [question._id]: {
          ...prev[question._id], submit: data.result, used: data.submissionsUsed, submittedCode: a.code, submitBusy: false,
          history: [...prev[question._id].history, { n: data.submissionsUsed, passed: data.result.passed, total: data.result.total, status: data.result.status }],
        },
      }));
    } catch (err) { handleCodeError(err, question._id, 'submitBusy'); }
  };

  // ----- final submit (also used when the timer reaches zero) -----
  const doSubmit = async (auto = false) => {
    if (submittingRef.current || finishedRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setConfirming(false);
    setMessage('');
    try {
      const allSaved = await flushAll();
      if (finishedRef.current) return;
      if (!allSaved && !auto) {
        setMessage('Some answers could not be saved yet. Check your internet connection and try again.');
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }
      const { data } = await api.post(`/attempts/${attemptId}/submit`);
      finishedRef.current = true;
      onFinished(data);
    } catch (err) {
      setMessage(getErrorMessage(err));
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // ----- countdown, recalculated from the server deadline every half second -----
  useEffect(() => {
    const tick = () => {
      const rem = Math.max(0, Math.ceil((expiresRef.current - (Date.now() + offsetRef.current)) / 1000));
      setRemaining(rem);
      if (rem === 0 && !autoRef.current) {
        autoRef.current = true;
        setMessage('Time is up. Submitting your test…');
        doSubmit(true);
      }
    };
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, []); // eslint-disable-line

  // When the tab becomes visible again (laptop slept, phone locked...), re-sync with the server
  useEffect(() => {
    const onVisible = async () => {
      if (document.visibilityState !== 'visible' || finishedRef.current) return;
      try {
        const { data } = await api.get(`/attempts/${attemptId}`);
        if (data.status !== 'in_progress') { finishedRef.current = true; onFinished(data); } else syncClock(data.serverNow, data.expiresAt);
      } catch { /* ignore, the next autosave will show the problem */ }
    };
    const onOnline = () => [...pending.current].forEach(send);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onOnline); };
  }, []); // eslint-disable-line

  // Warn before closing the tab while answers are still being saved
  useEffect(() => {
    const warn = (e) => { if (pending.current.size > 0) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // Leaving the page: push out whatever is still waiting
  useEffect(() => () => {
    unmounted.current = true;
    Object.values(timers.current).forEach(clearTimeout);
    Object.values(retryTimers.current).forEach(clearTimeout);
    [...pending.current].forEach(send);
  }, []); // eslint-disable-line

  // ----- refresh / close safety: send unsaved answers even while the page is being unloaded -----
  // `keepalive` lets the browser finish these requests after the page is gone. Saving is idempotent (last write wins).
  useEffect(() => {
    const flushOnLeave = () => {
      const token = sessionStorage.getItem('qm_token');
      if (!token) return;
      [...pending.current].forEach((qid) => {
        const payload = latest.current[qid];
        if (!payload) return;
        try {
          fetch(`${api.defaults.baseURL}/attempts/${attemptId}/answers/${qid}`, {
            method: 'PUT', keepalive: true,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(payload),
          }).catch(() => {});
        } catch { /* body too large for keepalive: the beforeunload warning above is the safety net */ }
      });
    };
    window.addEventListener('pagehide', flushOnLeave);
    return () => window.removeEventListener('pagehide', flushOnLeave);
  }, [attemptId]);

  // ----- Full-screen exam mode -----
  const fs = useFullscreen();
  useExitFullscreenOnUnmount();                 // leave fullscreen when the test ends or the student navigates away
  const [fsBusy, setFsBusy] = useState(false);
  const [fsError, setFsError] = useState('');
  const [fsSkipped, setFsSkipped] = useState(false); // the browser refused fullscreen and the student chose to go on
  const wasFullscreen = useRef(fs.isFullscreen);  // true once fullscreen was active in this page load
  useEffect(() => {
    if (fs.isFullscreen) { wasFullscreen.current = true; setFsSkipped(false); setFsError(''); }
  }, [fs.isFullscreen]);
  const rules = initial.proctoring || { requireFullscreen: false, maxTabSwitches: 0, maxFullscreenExits: 0 }; // the admin's rules, copied into this attempt by the server
  const gateOpen = rules.requireFullscreen && fs.supported && !fs.isFullscreen && !fsSkipped;
  const reenter = async () => {
    setFsBusy(true);
    const ok = await fs.enter(); // runs inside the button click, which the browser requires
    setFsBusy(false);
    if (!ok) setFsError('Your browser did not allow full-screen mode. Check the browser permissions and try again.');
  };

  // ----- tab switches and full-screen exits: the SERVER counts them and applies the admin's limit -----
  const [viol, setViol] = useState(initial.violations || { tabSwitches: 0, fullscreenExits: 0 });
  const [warning, setWarning] = useState(null); // { type, count } shown after a tab switch was counted
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const report = async (type, attempt = 0) => {
    if (finishedRef.current || !alive.current || isUnloading()) return; // a refresh is not cheating
    try {
      const { data } = await api.post(`/attempts/${attemptId}/violations`, { type });
      syncClock(data.serverNow, data.expiresAt);
      setViol({ tabSwitches: data.tabSwitches, fullscreenExits: data.fullscreenExits });
      if (data.autoSubmitted) {
        setWarning(null);
        setMessage(type === 'fullscreen_exit' ? 'You left full-screen too many times. Your test was submitted automatically.' : 'You switched tabs too many times. Your test was submitted automatically.');
        await goToResult();
      } else if (data.counted !== false && type !== 'fullscreen_exit') {
        setWarning({ type, count: data.tabSwitches });
      }
    } catch (err) {
      const status = err.response?.status;
      if (status === 409 || status === 404) { if (!finishedRef.current) await goToResult(); } // already submitted / time is up
      else if (status !== 400 && attempt < 20) setTimeout(() => report(type, attempt + 1), 3000); // no connection: try again, the count must not be lost
    }
  };
  useAwayDetector((type) => report(type), true);
  const wasInFullscreen = useRef(fs.isFullscreen);
  useEffect(() => {
    // Only a real exit counts: not the first page load, and not a refresh
    if (wasInFullscreen.current && !fs.isFullscreen && rules.requireFullscreen) report('fullscreen_exit');
    wasInFullscreen.current = fs.isFullscreen;
  }, [fs.isFullscreen]); // eslint-disable-line

  // Hide the site menus while a test is running (the full-screen exam look)
  useEffect(() => {
    document.body.classList.add('exam-mode');
    return () => document.body.classList.remove('exam-mode');
  }, []);

  const q = questions[current];
  const a = answers[q._id];
  const answeredCount = questions.filter((x) => isAnswered(x, answers[x._id])).length;
  const unanswered = questions.length - answeredCount;

  return (
    <>
      {gateOpen && (
        <FullscreenGate
          left={wasFullscreen.current} remaining={remaining} exits={viol.fullscreenExits} maxExits={rules.maxFullscreenExits}
          busy={fsBusy} error={fsError} onReenter={reenter} onContinueAnyway={() => setFsSkipped(true)}
        />
      )}
      {warning && !gateOpen && (
        <ViolationWarning type={warning.type} count={warning.count} limit={rules.maxTabSwitches} remaining={remaining} onClose={() => setWarning(null)} />
      )}
      {!fs.supported && rules.requireFullscreen && (
        <Alert type="info">Full-screen mode is not available in this browser or device, so the test runs in the normal window. Your timer and answers are not affected.</Alert>
      )}
      <div className="attempt-head">
        <div>
          <h1>{test.title}</h1>
          <p className="muted small">
            {answeredCount} of {questions.length} answered ·{' '}
            <span className={`pill ${viol.tabSwitches > 0 ? 'pill-amber' : 'pill-green'}`} title="Times you switched to another tab or window">
              Tab switches: {viol.tabSwitches}{rules.maxTabSwitches > 0 ? ` / ${rules.maxTabSwitches}` : ''}
            </span>{' '}·{' '}
            <span className={`save-state save-${saveState}`} aria-live="polite">
              {saveState === 'saved' ? 'All changes saved' : saveState === 'saving' ? 'Saving…' : 'Not saved – retrying…'}
            </span>
          </p>
        </div>
        <div className={`timer ${remaining <= 300 ? 'low' : ''}`} role="timer" aria-label="Time remaining">
          <span>Time left</span>
          <strong>{formatClock(remaining)}</strong>
        </div>
      </div>
      <div className="progress" aria-hidden="true"><div style={{ width: `${(answeredCount / questions.length) * 100}%` }} /></div>

      <Alert onClose={() => setMessage('')}>{message}</Alert>

      <div className="quiz-layout">
        <section className="card quiz-card">
          <div className="q-meta">
            <span className={`pill ${TYPE_PILL[q.type]}`}>{TYPE_LABELS[q.type]}</span>
            {q.section && <span className="pill pill-amber">{q.section}</span>}
            <span className="pill pill-blue">{q.marks} mark{q.marks === 1 ? '' : 's'}</span>
            <span className="muted small">Question {current + 1} of {questions.length}</span>
          </div>

          {q.choice && (() => {
            const shown = questions.filter((x) => x.choice?.key === q.choice.key).length;
            const used = choiceUsed(questions, answers, q.choice.key);
            return (
              <p className={`choice-note ${used >= q.choice.limit ? 'full' : ''}`} role="status">
                <strong>Internal choice:</strong> attempt any {q.choice.limit} of these {shown} {q.type === 'mcq' ? 'MCQs' : 'questions'}{q.section ? ` in ${q.section}` : ''}.
                {' '}Attempted {used} of {q.choice.limit}.
                {used >= q.choice.limit && !isAnswered(q, a) ? ' Clear another answer if you want to answer this one instead.' : ''}
              </p>
            );
          })()}

          {q.type === 'mcq' && <McqView q={q} answer={a} onChange={(patch) => change(q, patch)} />}
          {q.type === 'theory' && <TheoryView q={q} answer={a} onChange={(patch) => change(q, patch)} />}
          {q.type === 'coding' && (
            <CodingView
              q={q} answer={a} onChange={(patch) => change(q, patch)}
              caps={initial.capabilities} runner={runner} ui={codeUi[q._id]}
              onStdin={(v) => patchUi(q._id, { stdin: v })} onRun={() => runCode(q)} onSubmitCode={() => submitCode(q)}
            />
          )}

          <div className="quiz-actions">
            <button className="btn btn-ghost" onClick={() => setCurrent(current - 1)} disabled={current === 0}>Previous</button>
            <button className={`btn ${flags[q._id]?.review ? 'btn-amber' : 'btn-ghost'}`} onClick={() => toggleReview(q._id)}>
              {flags[q._id]?.review ? '★ Marked for review' : '☆ Mark for review'}
            </button>
            {current < questions.length - 1 ? (
              <button className="btn btn-primary" onClick={() => setCurrent(current + 1)}>Next</button>
            ) : (
              <button className="btn btn-green" onClick={() => setConfirming(true)} disabled={submitting}>Submit test</button>
            )}
          </div>
        </section>

        <aside className="card navigator">
          <h3>Questions</h3>
          <div className="nav-grid">
            {questions.map((item, i) => {
              const done = isAnswered(item, answers[item._id]);
              const newSection = item.section && item.section !== questions[i - 1]?.section;
              return (
                <Fragment key={item._id}>
                {newSection && <div className="nav-sec" style={{ gridColumn: '1 / -1' }}>{item.section}</div>}
                <button
                  className={`nav-dot ${i === current ? 'current' : ''} ${done ? 'done' : ''} ${flags[item._id]?.review ? 'review' : ''}`}
                  onClick={() => setCurrent(i)}
                  aria-label={`Question ${i + 1}, ${TYPE_LABELS[item.type]}, ${done ? 'answered' : 'not answered'}${flags[item._id]?.review ? ', marked for review' : ''}`}
                  title={`${TYPE_LABELS[item.type]} · ${item.marks} marks`}
                >
                  {i + 1}
                </button>
                </Fragment>
              );
            })}
          </div>
          <p className="small muted legend"><span className="dot done" /> answered <span className="dot" /> not answered <span className="dot review" /> marked for review</p>
          <button className="btn btn-green btn-block" onClick={() => setConfirming(true)} disabled={submitting}>Submit test</button>
        </aside>
      </div>

      {confirming && (
        <ConfirmModal
          title="Submit your test?"
          message={
            (unanswered > 0
              ? `You have ${unanswered} unanswered question${unanswered > 1 ? 's' : ''}. `
              : 'You answered every question. ') +
            'You cannot change your answers after submitting, and you cannot attempt this test again.'
          }
          confirmText="Submit test"
          busy={submitting}
          onConfirm={() => doSubmit(false)}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------

function McqView({ q, answer, onChange }) {
  return (
    <>
      <h2 className="quiz-question">{q.questionText}</h2>
      <div className="choices" role="radiogroup" aria-label="Answer options">
        {q.options.map((opt, i) => (
          <button
            key={i} type="button" role="radio" aria-checked={answer.selectedOption === i}
            className={`choice ${answer.selectedOption === i ? 'selected' : ''}`}
            onClick={() => onChange({ selectedOption: i })}
          >
            <span className="letter">{'ABCD'[i]}</span>
            <span>{opt}</span>
          </button>
        ))}
      </div>
      {answer.selectedOption !== null && (
        <button className="btn btn-link" onClick={() => onChange({ selectedOption: null })}>Clear answer</button>
      )}
    </>
  );
}

function TheoryView({ q, answer, onChange }) {
  return (
    <>
      <h2 className="quiz-question">{q.title}</h2>
      <p className="statement">{q.questionText}</p>
      <label htmlFor="theory-answer" className="visually-label">Your answer</label>
      <textarea
        id="theory-answer" className="theory-input" rows="12" maxLength={20000}
        placeholder="Type your answer here…" value={answer.theoryText}
        onChange={(e) => onChange({ theoryText: e.target.value })}
      />
      <p className="small muted right">{answer.theoryText.length} / 20000 characters</p>
    </>
  );
}

function CodingView({ q, answer, onChange, caps, runner, ui, onStdin, onRun, onSubmitCode }) {
  const c = q.coding;
  const escaped = useRef(false);
  // usable = enabled on the server AND the runner answers AND the chosen language is installed (asked live from the server)
  const languageMissing = Boolean(runner && runner.usable && runner.languages && Object.keys(runner.languages).length > 0 && runner.languages[answer.language] === false);
  const enabled = caps.codeExecution === true && (!runner || runner.usable) && !languageMissing;
  const offReason = !caps.codeExecution || (runner && !runner.enabled)
    ? 'Code execution is not enabled on this server'
    : languageMissing ? `${LANGUAGE_LABEL[answer.language] || answer.language} is not installed on the code runner. Choose another language.`
      : (runner && runner.message) || 'The code runner is not available right now';
  const hasCode = answer.code.trim().length > 0;
  const busy = ui.runBusy || ui.submitBusy;
  const limitReached = ui.used >= caps.maxCodeSubmissions;

  // Tab inserts 4 spaces. Press Esc, then Tab, to move focus out of the editor (keyboard accessibility).
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { escaped.current = true; return; }
    if (e.key === 'Tab' && !e.shiftKey) {
      if (escaped.current) { escaped.current = false; return; }
      e.preventDefault();
      const el = e.target;
      const { selectionStart: s, selectionEnd: end } = el;
      onChange({ code: answer.code.slice(0, s) + '    ' + answer.code.slice(end) });
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + 4; });
    } else {
      escaped.current = false;
    }
  };

  return (
    <>
      <h2 className="quiz-question">{q.title}</h2>
      <p className="statement">{q.questionText}</p>

      <div className="kv-grid">
        {c.inputFormat && <div><h4>Input format</h4><p className="statement">{c.inputFormat}</p></div>}
        {c.outputFormat && <div><h4>Output format</h4><p className="statement">{c.outputFormat}</p></div>}
      </div>
      {c.constraints && <><h4>Constraints</h4><p className="statement">{c.constraints}</p></>}
      {(c.sampleInput || c.sampleOutput) && (
        <div className="kv-grid">
          <div><h4>Sample input</h4><pre className="code-view">{c.sampleInput || '(none)'}</pre></div>
          <div><h4>Sample output</h4><pre className="code-view">{c.sampleOutput}</pre></div>
        </div>
      )}
      {c.examples.map((ex, i) => (
        <div className="kv-grid" key={i}>
          <div><h4>Example {i + 1} input</h4><pre className="code-view">{ex.input || '(none)'}</pre></div>
          <div><h4>Example {i + 1} output</h4><pre className="code-view">{ex.expectedOutput}</pre></div>
        </div>
      ))}
      <p className="small muted">
        Time limit: {c.timeLimitSeconds} second{c.timeLimitSeconds === 1 ? '' : 's'} per test case · Memory limit: {c.memoryLimitMb} MB · Allowed languages: {c.languages.map((l) => LANGUAGE_LABEL[l]).join(', ')}
      </p>

      <div className="editor-bar">
        <label htmlFor="code-language">Language</label>
        <select id="code-language" value={answer.language} onChange={(e) => onChange({ language: e.target.value })}>
          {c.languages.map((l) => <option key={l} value={l}>{LANGUAGE_LABEL[l]}</option>)}
        </select>
        <span className="spacer" />
        <button className="btn btn-ghost btn-sm" onClick={onRun} disabled={!enabled || !hasCode || busy} title={enabled ? 'Run your code once with the custom input below' : offReason}>
          {ui.runBusy ? 'Running…' : 'Run Code'}
        </button>
        <button className="btn btn-green btn-sm" onClick={onSubmitCode} disabled={!enabled || !hasCode || busy || limitReached} title={enabled ? 'Test your code against all test cases, including hidden ones' : offReason}>
          {ui.submitBusy ? 'Evaluating…' : 'Submit Code'}
        </button>
      </div>
      {answer.language === 'java' && <p className="small muted">Java: name your public class <code>Main</code>.</p>}
      <label htmlFor="code-editor" className="visually-label">Code editor</label>
      <textarea
        id="code-editor" className="code-editor mono" rows="16" spellCheck={false} maxLength={50000}
        placeholder="Write your code here…" value={answer.code}
        onChange={(e) => onChange({ code: e.target.value })} onKeyDown={onKeyDown}
      />
      <p className="small muted">Tab inserts spaces. Press Esc, then Tab, to leave the editor.</p>

      {!enabled ? (
        <Alert type="error">
          <strong>Run Code and Submit Code are unavailable.</strong> {offReason}. Your code is saved automatically; it will not be run now.
          If this stays like this until you finish, the marks for this question stay <em>pending</em> until the runner is back or your teacher marks it.
        </Alert>
      ) : (
        <>
          <div className="field">
            <label htmlFor="code-stdin">Custom input for Run Code</label>
            <textarea id="code-stdin" className="mono" rows="3" value={ui.stdin} onChange={(e) => onStdin(e.target.value)} />
          </div>
          <Alert onClose={() => {}}>{ui.error}</Alert>
          {ui.runBusy && <p className="muted small">Running your code…</p>}
          <RunOutput run={ui.run} />

          <h3 className="code-section">Submit Code results</h3>
          <p className="small muted">
            Submit Code tests your solution against all test cases, including hidden ones. Submissions used: {ui.used} of {caps.maxCodeSubmissions}.
            The code that is in the editor when you submit the whole test is the code that gets marked.
          </p>
          {ui.submitBusy && <p className="muted small">Evaluating your solution… this can take a few seconds.</p>}
          {ui.history.length > 1 && (
            <p className="small muted">Your submissions: {ui.history.map((h) => `#${h.n}: ${h.status === 'compile_error' ? 'compile error' : `${h.passed}/${h.total}`}`).join(' · ')}</p>
          )}
          {ui.submit ? <CodeResultView result={ui.submit} /> : !ui.submitBusy && <p className="muted small">You have not submitted code for this question yet.</p>}
          {ui.submittedCode !== null && ui.submittedCode !== answer.code && (
            <Alert type="info">You changed your code after your last submission. Submit Code again to test the new version.</Alert>
          )}
        </>
      )}
    </>
  );
}
