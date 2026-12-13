import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import { TYPE_LABELS } from '../../utils/questionTypes';
import { useFullscreen } from '../../hooks/useFullscreen';
import TermsBox from '../../components/TermsBox';
import ExamRules from '../../components/ExamRules';
import { formatDateTime } from '../../utils/format';

// "3 × 2" or "any 3 of 5 × 2" (internal choice)
const partText = (g) => (g.count === 0 ? '–' : g.attempt < g.count ? `any ${g.attempt} of ${g.count} × ${g.marksEach}` : `${g.count} × ${g.marksEach}`);

export default function TestInstructions() {
  const { testId } = useParams();
  const navigate = useNavigate();
  const [test, setTest] = useState(null);
  const [error, setError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [conflict, setConflict] = useState(null); // { message, attemptId } when the server refuses to start
  const fs = useFullscreen();

  useEffect(() => {
    api.get(`/attempts/tests/${testId}`).then(({ data }) => setTest(data)).catch((err) => setError(getErrorMessage(err)));
  }, [testId]);

  const start = async () => {
    setStarting(true);
    setError('');
    setConflict(null);
    // Browsers only allow fullscreen from a real click, so ask for it right now, in this click handler.
    // The server request runs at the same time. Fullscreen stays on while the app moves to the test page.
    const fullscreen = test.proctoring?.requireFullscreen ? fs.enter() : Promise.resolve(false);
    try {
      const { data } = await api.post('/attempts/start', { testId, acceptedTerms: agreed });
      navigate(`/student/attempt/${data._id}`, { replace: true });
    } catch (err) {
      fullscreen.then((on) => on && fs.exit()); // the test did not start: do not leave the student stuck in fullscreen
      if (err.response?.status === 409 && err.response.data?.attemptId) setConflict(err.response.data);
      else setError(getErrorMessage(err));
      setStarting(false);
    }
  };

  if (error && !test) return <><Alert>{error}</Alert><Link className="btn btn-ghost" to="/student/tests">Back to tests</Link></>;
  if (!test) return <Loader />;

  const attempt = test.attempt;
  const hasCoding = test.byType.coding.count > 0;
  // The admin's exam rules (an older server without them means: nothing to enforce, nothing to accept)
  const rules = test.proctoring || { requireFullscreen: false, maxTabSwitches: 0, maxFullscreenExits: 0, terms: '' };
  const hasTerms = Boolean(rules.terms);
  const notOpen = !attempt && test.phase !== 'open'; // before the start time or after the end time

  return (
    <>
      <Link className="back-link" to="/student/tests">← All tests</Link>
      <div className="page-head">
        <div>
          <h1>{test.title}</h1>
          <p className="muted"><span className="pill pill-blue">{test.category?.name}</span></p>
          {test.description && <p>{test.description}</p>}
        </div>
      </div>

      <div className="grid grid-3">
        <div className="stat stat-blue"><div className="stat-value">{test.durationMinutes} min</div><div className="stat-label">Duration</div></div>
        <div className="stat stat-green"><div className="stat-value">{test.totalMarks}</div><div className="stat-label">Total marks</div></div>
        <div className="stat stat-blue"><div className="stat-value">{test.questionCount}</div><div className="stat-label">Questions</div></div>
      </div>

      {test.startsAt && test.endsAt && (
        <Alert type={test.phase === 'open' ? 'success' : 'info'}>
          <strong>Exam time:</strong> {formatDateTime(test.startsAt)} → {formatDateTime(test.endsAt)}.{' '}
          {test.phase === 'upcoming' && 'The exam has not started yet. Come back at the start time and refresh this page.'}
          {test.phase === 'open' && 'The exam is open now. You must finish before the end time.'}
          {test.phase === 'closed' && 'The exam window is over. It can no longer be started.'}
        </Alert>
      )}

      <section className="card">
        <h2>What is in this test</h2>
        {!test.sections && test.randomSelection && <p className="muted small">You will get {test.questionCount} randomly chosen questions from the question bank below ({test.totalMarks} marks in total).</p>}
        {test.randomOrder && <p className="muted small">Questions appear in a random order, different for each student{test.sections ? ' (inside each section)' : ''}.</p>}
        {test.sections ? (
          <>
            <p className="muted small">Every student gets the same number of questions and the same total marks in each section.</p>
            {test.sections.some((s) => s.choice) && (
              <ul className="rules-list">
                {test.sections.filter((s) => s.choice).map((s) => (
                  <li key={s.name}><strong>{s.name} (internal choice):</strong>{' '}
                    {['mcq', 'descriptive'].filter((g) => s[g].attempt < s[g].count).map((g) => `${g === 'mcq' ? 'MCQ' : 'Theory/Coding'}: attempt any ${s[g].attempt} of ${s[g].count} questions (${s[g].marksEach} marks each)`).join('; ')}.
                    {' '}Answer only that many. Extra questions cannot be answered, but you can clear an answer to switch to another question.
                  </li>
                ))}
              </ul>
            )}
            <div className="table-wrap">
              <table>
                <thead><tr><th>Section</th><th>MCQ</th><th>Theory / Coding</th><th>Questions shown</th><th>You attempt</th><th>Marks</th></tr></thead>
                <tbody>
                  {test.sections.map((s) => (
                    <tr key={s.name}>
                      <td>{s.name}</td>
                      <td>{partText(s.mcq)}</td>
                      <td>{partText(s.descriptive)}</td>
                      <td>{s.count}</td>
                      <td>{s.choice ? `${s.attempt} (your choice)` : s.attempt}</td>
                      <td>{s.marks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Type</th><th>Questions</th><th>Marks</th></tr></thead>
            <tbody>
              {['mcq', 'coding', 'theory'].filter((t) => test.byType[t].count > 0).map((t) => (
                <tr key={t}><td>{TYPE_LABELS[t]}</td><td>{test.byType[t].count}</td><td>{test.byType[t].marks}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </section>

      <section className="card">
        <h2>Instructions</h2>
        <ul className="rules-list">
          <li>The timer starts the moment you click <strong>Start test</strong> and keeps running on the server, even if you refresh, close the tab or lose your connection.</li>
          <li>You can attempt this test <strong>only once</strong>, and only one test can run at a time.</li>
          <li>Your answers are <strong>saved automatically</strong>. You can move between questions and change answers until you submit.</li>
          <li>When time is up, the test is submitted automatically with the answers that were saved.</li>
          <li>Your marks are shown only after your teacher publishes the results.</li>
          {hasCoding && test.codeExecution && (
            <li><strong>Coding questions:</strong> <em>Run Code</em> runs your program once with your own input. <em>Submit Code</em> tests it against all test cases, including hidden ones (the number of submissions is limited). The code in the editor when you submit the whole test is the code that gets marked. In Java, name your public class <code>Main</code>.</li>
          )}
          {hasCoding && !test.codeExecution && (
            <li><strong>Coding questions:</strong> running and automatic marking of code is not available on this server. You can write and save your code, but its marks stay pending.</li>
          )}
        </ul>
      </section>

      {test.proctoring && <ExamRules rules={rules} fullscreenSupported={fs.supported} noun="test" />}

      {!attempt && !notOpen && hasTerms && <TermsBox terms={rules.terms} accepted={agreed} onChange={setAgreed} />}

      <Alert>{error}</Alert>
      {conflict && (
        <Alert type="info">{conflict.message} <Link to={`/student/attempt/${conflict.attemptId}`}>Go to that attempt</Link></Alert>
      )}

      {notOpen ? null : !attempt ? (
        <div className="card start-box">
          {hasTerms ? (
            <span className="muted">{agreed ? 'You accepted the Terms & Conditions. You can start now.' : 'Accept the Terms & Conditions above to start.'}</span>
          ) : (
            <label className="check">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I have read the instructions and I am ready to start.
            </label>
          )}
          <button className="btn btn-green" onClick={start} disabled={!agreed || starting}>{starting ? 'Starting…' : 'Start test'}</button>
        </div>
      ) : attempt.status === 'in_progress' ? (
        <Link className="btn btn-primary" to={`/student/attempt/${attempt._id}`} onClick={() => { if (rules.requireFullscreen) fs.enter(); }}>Resume your test</Link>
      ) : (
        <Link className="btn btn-ghost" to={`/student/attempt/${attempt._id}`}>You have already attempted this test. View submission</Link>
      )}
    </>
  );
}
