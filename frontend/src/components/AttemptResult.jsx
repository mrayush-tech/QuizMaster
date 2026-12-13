import { AUTO_REASON_TEXT } from '../utils/proctoring';
import { Link } from 'react-router-dom';
import Alert from './Alert';
import { formatDateTime, levelOf, levelLabel, levelPill } from '../utils/format';
import { LANGUAGE_LABEL, TYPE_LABELS, TYPE_PILL } from '../utils/questionTypes';
import { CodeResultView } from './CodeResultView';

// Status label for one answer. Correct answers are never shown, only whether the student was right.
const answerState = (a) => {
  if (a.status === 'evaluating') return { label: 'Evaluating…', pill: 'pill-blue' };
  if (a.status === 'pending') return { label: 'Pending evaluation', pill: 'pill-amber' };
  if (a.type === 'mcq') {
    if (a.selectedOption === null) return { label: 'Not answered', pill: 'pill-red' };
    return a.isCorrect ? { label: 'Correct', pill: 'pill-green' } : { label: 'Incorrect', pill: 'pill-red' };
  }
  return { label: 'Not answered', pill: 'pill-red' };
};

export default function AttemptResult({ result }) {
  // The teacher has not published the results yet: show only the submission confirmation, no marks at all
  if (result.resultsPublished === false) {
    return (
      <>
        <Link className="back-link" to="/student/tests">← All tests</Link>
        {result.autoSubmitted && <Alert type="info">{(AUTO_REASON_TEXT[result.autoSubmitReason] || AUTO_REASON_TEXT.time).replace('the test was', 'your test was')}</Alert>}
        <section className="card summary">
          <div className="summary-text">
            <h1>{result.test.title}</h1>
            <p className="muted">{result.test.category?.name} · submitted {formatDateTime(result.submittedAt)}</p>
            <p><span className="pill pill-amber">Result not published yet</span> Your exam is submitted. Your teacher will publish the results later, and then you can see your marks here.</p>
            <ul className="breakdown">
              <li>Questions answered: <strong>{result.answeredCount} of {result.questionCount}</strong></li>
            </ul>
          </div>
        </section>
      </>
    );
  }

  const level = result.resultReleased ? levelOf(result.percentage) : null;

  return (
    <>
      <Link className="back-link" to="/student/tests">← All tests</Link>

      {result.evaluating && <Alert type="info">Your code is being evaluated on the server. This page updates automatically.</Alert>}
      {result.autoSubmitted && <Alert type="info">{(AUTO_REASON_TEXT[result.autoSubmitReason] || AUTO_REASON_TEXT.time).replace('the test was', 'your test was')}</Alert>}
      {result.violations && (result.violations.tabSwitches > 0 || result.violations.fullscreenExits > 0) && (
        <p className="muted small">Recorded during the test: {result.violations.tabSwitches} tab switch{result.violations.tabSwitches === 1 ? '' : 'es'}, left full-screen {result.violations.fullscreenExits} time{result.violations.fullscreenExits === 1 ? '' : 's'}.</p>
      )}

      <section className="card summary">
        {result.resultReleased ? (
          <div className={`ring ring-${level}`} style={{ '--p': result.percentage }}>
            <div className="ring-inner"><strong>{result.percentage}%</strong><span>{result.finalMarks}/{result.totalMarks}</span></div>
          </div>
        ) : (
          <div className="ring ring-pending" style={{ '--p': (result.scoreSoFar / result.totalMarks) * 100 }}>
            <div className="ring-inner"><strong>{result.scoreSoFar}</strong><span>of {result.totalMarks} so far</span></div>
          </div>
        )}
        <div className="summary-text">
          <h1>{result.test.title}</h1>
          <p className="muted">{result.test.category?.name} · submitted {formatDateTime(result.submittedAt)}</p>
          {result.resultReleased ? (
            <p><span className={`pill ${levelPill[level]}`}>{levelLabel[level]}</span> Your result is final.</p>
          ) : (
            <p><span className="pill pill-amber">Result pending</span> Your final result will appear after your answers have been evaluated.</p>
          )}
          <ul className="breakdown">
            <li>Marked automatically (MCQ and code): <strong>{result.autoMarks}</strong></li>
            <li>Marked by your teacher: <strong>{result.manualMarks}</strong></li>
            {result.pendingMarks > 0 && <li>Waiting for your teacher: <strong>{result.pendingMarks}</strong> marks</li>}
          </ul>
        </div>
      </section>

      {result.pendingMarks > 0 && (
        <Alert type="info">
          Theory answers are evaluated by your teacher.
          {result.answers.some((a) => a.type === 'coding' && a.status === 'pending') && ' Some coding answers could not be marked automatically (code execution was not available), so their marks stay pending too.'}
          {' '}The waiting marks are <strong>not</strong> included in the score so far.
        </Alert>
      )}

      <h2 className="section-title">Your answers</h2>
      <div className="reviews">
        {result.answers.map((a, i) => {
          const s = answerState(a);
          return (
            <article className="card review" key={a.questionId}>
              <div className="review-head">
                <div className="q-meta">
                  <span className={`pill ${TYPE_PILL[a.type]}`}>{TYPE_LABELS[a.type]}</span>
                  <span className={`pill ${s.pill}`}>{s.label}</span>
                  {a.markedBy === 'teacher' && <span className="pill pill-green">Marked by your teacher</span>}
                  <span className="pill pill-blue">
                    {a.status === 'pending' ? `Pending · ${a.maxMarks} marks` : a.status === 'evaluating' ? `Evaluating · ${a.maxMarks} marks` : `${a.marksAwarded} / ${a.maxMarks} marks`}
                  </span>
                </div>
                <h3>{i + 1}. {a.title}</h3>
              </div>
              {a.type === 'mcq' && <p className="muted small">{a.selectedOption === null ? 'You did not select an option.' : `Your answer: option ${'ABCD'[a.selectedOption]}`}</p>}
              {a.type === 'theory' && a.theoryText && (
                <details><summary>Your answer</summary><p className="answer-text">{a.theoryText}</p></details>
              )}
              {a.type === 'coding' && a.code && (
                <details><summary>Your code ({LANGUAGE_LABEL[a.language] || a.language})</summary><pre className="code-view">{a.code}</pre></details>
              )}
              {a.type === 'coding' && a.codeResult && <CodeResultView result={a.codeResult} />}
              {a.type === 'coding' && a.pendingReason && (
                <div className="alert alert-error" role="alert"><strong>Code not evaluated yet.</strong> {a.pendingReason}</div>
              )}
              {a.feedback && (a.markedBy === 'teacher'
                ? <div className="feedback-box"><strong>Teacher feedback</strong><p>{a.feedback}</p></div>
                : <p className="small muted">{a.feedback}</p>)}
            </article>
          );
        })}
      </div>
    </>
  );
}
