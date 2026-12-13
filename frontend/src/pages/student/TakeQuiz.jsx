import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import ConfirmModal from '../../components/ConfirmModal';
import TermsBox from '../../components/TermsBox';
import ExamRules from '../../components/ExamRules';
import FullscreenGate from '../../components/FullscreenGate';
import ViolationWarning from '../../components/ViolationWarning';
import { useAwayDetector } from '../../hooks/useAwayDetector';
import { useExitFullscreenOnUnmount, useFullscreen } from '../../hooks/useFullscreen';
import { isUnloading } from '../../utils/unloading';

// /student/quiz/:categoryId
// Step 1: rules + Terms & Conditions (nothing is started yet). Step 2: the quiz itself.
export default function TakeQuiz() {
  const { categoryId } = useParams();
  const [info, setInfo] = useState(null);       // { category, totalQuestions, proctoring: { ...rules, terms } }
  const [quiz, setQuiz] = useState(null);       // { category, totalQuestions, questions, proctoring }
  const [loadError, setLoadError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const fs = useFullscreen();

  useEffect(() => {
    let cancelled = false;
    api.get(`/quiz/${categoryId}/info`)
      .then(({ data }) => !cancelled && setInfo(data))
      .catch((err) => !cancelled && setLoadError(getErrorMessage(err)));
    return () => { cancelled = true; };
  }, [categoryId]);

  const start = async () => {
    setStarting(true);
    setStartError('');
    // Full-screen can only be requested from a click, so it is requested right here
    const fullscreen = info.proctoring.requireFullscreen ? fs.enter() : Promise.resolve(false);
    try {
      // Questions come from the backend WITHOUT correct answers
      const { data } = await api.get(`/quiz/${categoryId}/start`);
      setQuiz(data);
    } catch (err) {
      fullscreen.then((on) => on && fs.exit());
      setStartError(getErrorMessage(err));
      setStarting(false);
    }
  };

  if (loadError) {
    return (
      <>
        <Alert>{loadError}</Alert>
        <Link className="btn btn-ghost" to="/student">Back to dashboard</Link>
      </>
    );
  }
  if (!info) return <Loader text="Preparing your quiz…" />;

  if (!quiz) {
    return (
      <>
        <Link className="back-link" to="/student">← Dashboard</Link>
        <div className="page-head">
          <div>
            <h1>{info.category.name} quiz</h1>
            <p className="muted">{info.totalQuestions} multiple-choice question{info.totalQuestions === 1 ? '' : 's'}, chosen at random.</p>
          </div>
        </div>
        <ExamRules rules={info.proctoring} fullscreenSupported={fs.supported} noun="quiz" />
        <TermsBox terms={info.proctoring.terms} accepted={agreed} onChange={setAgreed} />
        <Alert>{startError}</Alert>
        <div className="card start-box">
          <span className="muted">{agreed ? 'You accepted the Terms & Conditions. You can start now.' : 'Accept the Terms & Conditions above to start.'}</span>
          <button className="btn btn-green" onClick={start} disabled={!agreed || starting}>{starting ? 'Starting…' : 'Start quiz'}</button>
        </div>
      </>
    );
  }

  return <RunningQuiz quiz={quiz} categoryId={categoryId} />;
}

// ---------------------------------------------------------------------------------------------

function RunningQuiz({ quiz, categoryId }) {
  const navigate = useNavigate();
  const rules = quiz.proctoring || { requireFullscreen: false, maxTabSwitches: 0, maxFullscreenExits: 0 };

  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState({});   // { questionId: selectedOptionIndex }
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // ----- full-screen + tab switches. The quiz has no server session, so these are counted here and sent with the submit -----
  const fs = useFullscreen();
  useExitFullscreenOnUnmount();
  const [fsBusy, setFsBusy] = useState(false);
  const [fsError, setFsError] = useState('');
  const [fsSkipped, setFsSkipped] = useState(false);
  const wasFullscreen = useRef(fs.isFullscreen);
  const countsRef = useRef({ tabSwitches: 0, fullscreenExits: 0 });
  const [counts, setCounts] = useState(countsRef.current);
  const [warning, setWarning] = useState(null);
  const submittedRef = useRef(false);

  useEffect(() => {
    if (fs.isFullscreen) { wasFullscreen.current = true; setFsSkipped(false); setFsError(''); }
  }, [fs.isFullscreen]);
  const gateOpen = rules.requireFullscreen && fs.supported && !fs.isFullscreen && !fsSkipped;
  const reenter = async () => {
    setFsBusy(true);
    const ok = await fs.enter();
    setFsBusy(false);
    if (!ok) setFsError('Your browser did not allow full-screen mode. Check the browser permissions and try again.');
  };

  // Counts one event and submits the quiz when the admin's limit is reached
  const bump = (field, type) => {
    if (submittedRef.current || isUnloading()) return;
    countsRef.current = { ...countsRef.current, [field]: countsRef.current[field] + 1 };
    setCounts(countsRef.current);
    const limit = field === 'tabSwitches' ? rules.maxTabSwitches : rules.maxFullscreenExits;
    if (limit > 0 && countsRef.current[field] >= limit) {
      setWarning(null);
      setSubmitError(field === 'tabSwitches' ? 'You switched tabs too many times. Your quiz is being submitted automatically.' : 'You left full-screen too many times. Your quiz is being submitted automatically.');
      submit(true);
    } else if (field === 'tabSwitches') {
      setWarning({ type, count: countsRef.current.tabSwitches });
    }
  };
  useAwayDetector((type) => bump('tabSwitches', type), true);
  const wasIn = useRef(fs.isFullscreen);
  useEffect(() => {
    if (wasIn.current && !fs.isFullscreen && rules.requireFullscreen) bump('fullscreenExits', 'fullscreen_exit');
    wasIn.current = fs.isFullscreen;
  }, [fs.isFullscreen]); // eslint-disable-line

  useEffect(() => {
    document.body.classList.add('exam-mode');
    return () => document.body.classList.remove('exam-mode');
  }, []);

  // Warn before closing the tab if the quiz is half done
  useEffect(() => {
    const warn = (e) => {
      if (Object.keys(answers).length > 0 && !submitting) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [answers, submitting]);

  const { questions } = quiz;
  const q = questions[current];
  const answeredCount = Object.keys(answers).length;
  const unanswered = questions.length - answeredCount;
  const isLast = current === questions.length - 1;

  const submit = async (auto = false) => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    if (!auto) setSubmitError('');
    setConfirming(false);
    try {
      // We only send the choices (and the tab-switch report). The SERVER checks the answers and calculates the score.
      const payload = {
        answers: questions.map((item) => ({
          questionId: item._id,
          selectedOption: answers[item._id] ?? null,
        })),
        proctoring: { ...countsRef.current, autoSubmitted: auto === true, termsAccepted: true },
      };
      const { data } = await api.post(`/quiz/${categoryId}/submit`, payload);
      navigate(`/student/result/${data._id}`, { replace: true });
    } catch (err) {
      setSubmitError(getErrorMessage(err));
      submittedRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <>
      {gateOpen && (
        <FullscreenGate
          left={wasFullscreen.current} exits={counts.fullscreenExits} maxExits={rules.maxFullscreenExits}
          busy={fsBusy} error={fsError} onReenter={reenter} onContinueAnyway={() => setFsSkipped(true)}
        />
      )}
      {warning && !gateOpen && <ViolationWarning type={warning.type} count={warning.count} limit={rules.maxTabSwitches} onClose={() => setWarning(null)} />}
      <div className="quiz-head">
        <div>
          <h1>{quiz.category.name} quiz</h1>
          <p className="muted">
            Question {current + 1} of {questions.length} · {answeredCount} answered ·{' '}
            <span className={`pill ${counts.tabSwitches > 0 ? 'pill-amber' : 'pill-green'}`} title="Times you switched to another tab or window">
              Tab switches: {counts.tabSwitches}{rules.maxTabSwitches > 0 ? ` / ${rules.maxTabSwitches}` : ''}
            </span>
          </p>
        </div>
      </div>
      <div className="progress" aria-hidden="true">
        <div style={{ width: `${(answeredCount / questions.length) * 100}%` }} />
      </div>

      <Alert onClose={() => setSubmitError('')}>{submitError}</Alert>

      <div className="quiz-layout">
        <section className="card quiz-card">
          <h2 className="quiz-question">{q.questionText}</h2>
          <div className="choices" role="radiogroup" aria-label="Answer options">
            {q.options.map((opt, i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={answers[q._id] === i}
                className={`choice ${answers[q._id] === i ? 'selected' : ''}`}
                onClick={() => setAnswers({ ...answers, [q._id]: i })}
              >
                <span className="letter">{'ABCD'[i]}</span>
                <span>{opt}</span>
              </button>
            ))}
          </div>

          <div className="quiz-actions">
            <button className="btn btn-ghost" onClick={() => setCurrent(current - 1)} disabled={current === 0}>Previous</button>
            {answers[q._id] !== undefined && (
              <button
                className="btn btn-link"
                onClick={() => { const { [q._id]: _removed, ...rest } = answers; setAnswers(rest); }}
              >
                Clear answer
              </button>
            )}
            {isLast ? (
              <button className="btn btn-green" onClick={() => setConfirming(true)}>Submit quiz</button>
            ) : (
              <button className="btn btn-primary" onClick={() => setCurrent(current + 1)}>Next</button>
            )}
          </div>
        </section>

        <aside className="card navigator">
          <h3>Questions</h3>
          <div className="nav-grid">
            {questions.map((item, i) => (
              <button
                key={item._id}
                className={`nav-dot ${i === current ? 'current' : ''} ${answers[item._id] !== undefined ? 'done' : ''}`}
                onClick={() => setCurrent(i)}
                aria-label={`Go to question ${i + 1}${answers[item._id] !== undefined ? ' (answered)' : ''}`}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <button className="btn btn-green btn-block" onClick={() => setConfirming(true)}>Submit quiz</button>
        </aside>
      </div>

      {confirming && (
        <ConfirmModal
          title="Submit your quiz?"
          message={
            unanswered > 0
              ? `You have ${unanswered} unanswered question${unanswered > 1 ? 's' : ''}. Unanswered questions score zero. You cannot change your answers after submitting.`
              : 'You answered every question. You cannot change your answers after submitting.'
          }
          confirmText="Submit quiz"
          busy={submitting}
          onConfirm={() => submit(false)}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}
