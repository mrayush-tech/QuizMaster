import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../../api/axios';
import { useAuth, staffBase } from '../../context/AuthContext';
import Alert from '../../components/Alert';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import ConfirmModal from '../../components/ConfirmModal';
import TestFormModal from '../../components/TestFormModal';
import QuestionEditorModal from '../../components/QuestionEditorModal';
import ScheduleModal from '../../components/ScheduleModal';
import TestCodeBadge from '../../components/TestCodeBadge';
import ImportPdfModal from '../../components/ImportPdfModal';
import { formatDateTime } from '../../utils/format';
import { TYPE_LABELS, TYPE_PILL, summaryOf } from '../../utils/questionTypes';
import { GROUP_LABEL } from '../../utils/sections';

export default function TestBuilder() {
  const { user } = useAuth();
  const base = staffBase(user);
  const { id } = useParams();
  const [test, setTest] = useState(null);
  const [categories, setCategories] = useState([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const [newType, setNewType] = useState('mcq');
  const [newSection, setNewSection] = useState(''); // section the next question is added to (sectioned tests)
  const [editor, setEditor] = useState(null); // { type, question } while the question form is open
  const [editingDetails, setEditingDetails] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [importing, setImporting] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [runner, setRunner] = useState(null); // status of the code execution service

  const load = () =>
    api.get(`/tests/${id}`).then(({ data }) => setTest(data)).catch((err) => setError(getErrorMessage(err)));

  useEffect(() => {
    load();
    api.get('/categories').then(({ data }) => setCategories(data)).catch(() => {});
    api.get('/tests/execution-status').then(({ data }) => setRunner(data)).catch(() => {});
  }, [id]); // eslint-disable-line

  // Runs an API action, then reloads the test
  const run = async (action, okMessage) => {
    setBusy(true);
    setError('');
    try {
      await action();
      if (okMessage) setSuccess(okMessage);
      await load();
      return true;
    } catch (err) {
      setError(getErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!test) return error ? <><Alert>{error}</Alert><Link className="btn btn-ghost" to={`${base}/tests`}>Back to tests</Link></> : <Loader />;

  const canEdit = user.role === 'teacher';           // admins can only look
  const isDraft = test.status === 'draft' && canEdit; // (for an admin a draft shows no edit controls)
  const randomSel = test.randomSelection?.enabled === true;
  const sections = test.sections || [];
  const sectioned = sections.length > 0;
  const plan = test.plan; // what every student gets, per section (calculated by the server)
  const marksMatch = sectioned || randomSel || Math.abs(test.marksSum - test.totalMarks) < 0.001;
  const addSection = sections.find((x) => x._id === newSection) || sections[0];

  // Moves a question up/down among the questions of its own section (or among all questions when there are no sections)
  const move = (q, delta) => {
    const order = test.questions.map((x) => x._id);
    const peers = test.questions.filter((x) => !sectioned || String(x.section) === String(q.section)).map((x) => x._id);
    const target = peers[peers.indexOf(q._id) + delta];
    if (!target) return;
    const a = order.indexOf(q._id);
    const b = order.indexOf(target);
    [order[a], order[b]] = [order[b], order[a]];
    run(() => api.put(`/tests/${id}/reorder`, { order }));
  };

  const renderQuestion = (q, numberInSection, peers) => (
    <li className="card q-item" key={q._id}>
      <div className="q-num">{numberInSection}</div>
      <div className="q-main">
        <div className="q-meta">
          <span className={`pill ${TYPE_PILL[q.type]}`}>{TYPE_LABELS[q.type]}</span>
          <span className="pill pill-blue">{q.marks} mark{q.marks === 1 ? '' : 's'}</span>
        </div>
        <h3>{(q.title || q.questionText).slice(0, 140)}</h3>
        <p className="muted small">{summaryOf(q)}</p>
      </div>
      {isDraft && (
        <div className="q-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => move(q, -1)} disabled={busy || numberInSection === 1} aria-label="Move up">↑</button>
          <button className="btn btn-ghost btn-sm" onClick={() => move(q, 1)} disabled={busy || numberInSection === peers} aria-label="Move down">↓</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setEditor({ type: q.type, question: q })}>Edit</button>
          <button className="btn btn-danger-ghost btn-sm" onClick={() => setToDelete(q)}>Remove</button>
        </div>
      )}
    </li>
  );

  return (
    <>
      <Link className="back-link" to={`${base}/tests`}>← All tests</Link>

      <div className="page-head">
        <div>
          <h1>{test.title}</h1>
          <p className="muted">
            {test.category?.name} · {test.durationMinutes} minutes ·{' '}
            <span className={`pill ${test.status === 'draft' ? 'pill-amber' : 'pill-green'}`}>{test.status === 'draft' ? 'Draft' : 'Published'}</span>
          </p>
          {test.description && <p>{test.description}</p>}
          <p className="small">
            <strong>Test code:</strong> <TestCodeBadge code={test.codeText} size="big" />
            {canEdit && <> <button className="link-btn" onClick={() => run(() => api.post(`/tests/${id}/code/regenerate`), 'New test code created. The old code no longer works.')}>New code</button></>}
            <span className="muted"> Share this code with your students. They enter it on their dashboard to join.</span>
          </p>
          <p className="small">
            <strong>Exam window:</strong>{' '}
            {test.startsAt && test.endsAt ? `${formatDateTime(test.startsAt)} → ${formatDateTime(test.endsAt)}` : <span className="muted">not set (Edit details)</span>}
            {' '}{canEdit && <button className="link-btn" onClick={() => setEditingSchedule(true)}>Change</button>}
          </p>
        </div>
        <div className="actions">
          {test.status === 'published' && <Link className="btn btn-blue" to={`${base}/tests/${id}/live`}>Live monitor</Link>}
          {test.status === 'published' && <Link className="btn btn-ghost" to={`${base}/tests/${id}/attempts`}>Attempts{test.attemptCount > 0 ? ` (${test.attemptCount})` : ''}</Link>}
          {isDraft && <button className="btn btn-ghost" onClick={() => setEditingDetails(true)}>Edit details</button>}
          {isDraft ? (
            <button className="btn btn-green" disabled={busy} onClick={() => run(() => api.post(`/tests/${id}/publish`), 'Test published. Share the test code with your students so they can join.')}>
              Publish test
            </button>
          ) : canEdit && (
            <button className="btn btn-ghost" disabled={busy || test.attemptCount > 0} title={test.attemptCount > 0 ? 'Students have attempted this test' : ''}
              onClick={() => run(() => api.post(`/tests/${id}/unpublish`), 'Test moved back to draft')}>
              Unpublish
            </button>
          )}
        </div>
      </div>

      <Alert onClose={() => setError('')}>{error}</Alert>
      <Alert type="success" onClose={() => setSuccess('')}>{success}</Alert>
      {canEdit && !isDraft && (
        <Alert type="info">
          This test is published, so its questions are locked. Results are {test.resultsPublished ? 'published' : 'hidden from students until you publish them'}.{' '}
          {test.attemptCount > 0 ? `${test.attemptCount} student attempt(s) exist.` : 'Unpublish it to make changes.'}
        </Alert>
      )}

      {runner && !runner.ready && test.questions.some((q) => q.type === 'coding') && (
        <Alert type="info">
          <strong>Code runner not ready.</strong> {runner.problems.join(' ')} Until it is ready, students' coding answers stay pending instead of being marked automatically.
        </Alert>
      )}

      <div className={`marks-bar ${marksMatch ? 'ok' : 'warn'}`}>
        <div><strong>{test.questions.length}</strong> question{test.questions.length === 1 ? '' : 's'}</div>
        <div>Question marks: <strong>{test.marksSum}</strong></div>
        <div>Total marks: <strong>{test.totalMarks}</strong></div>
        {sectioned && plan && <div>Each student sees <strong>{plan.totalCount}</strong> questions{plan.totalAttempt < plan.totalCount ? <>, attempts <strong>{plan.totalAttempt}</strong></> : ''} = <strong>{plan.totalMarks}</strong> marks</div>}
        {(sectioned || randomSel || test.randomOrder) && (
          <div>
            Random paper: {sectioned ? 'selection per section' : randomSel ? `selection ON (${test.randomSelection.count} per student)` : 'selection off'} · {test.randomOrder ? 'order ON' : 'order off'}
          </div>
        )}
        <div>{sectioned ? 'Total marks are calculated from the sections' : randomSel ? 'Total marks are set automatically on publish (count × marks)' : marksMatch ? 'Marks match' : `Difference: ${Math.round((test.totalMarks - test.marksSum) * 100) / 100}`}</div>
      </div>

      {isDraft && (
        <div className="add-question">
          <label htmlFor="newtype">Question type</label>
          <select id="newtype" value={newType} onChange={(e) => setNewType(e.target.value)}>
            <option value="mcq">MCQ</option>
            <option value="coding">Coding Question</option>
            <option value="theory">Theory Question</option>
          </select>
          {sectioned && (
            <>
              <label htmlFor="newsec">Section</label>
              <select id="newsec" value={addSection?._id || ''} onChange={(e) => setNewSection(e.target.value)}>
                {sections.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
              </select>
            </>
          )}
          <button className="btn btn-primary" onClick={() => setEditor({ type: newType, question: null })}>Add question</button>
          <span className="muted">or</span>
          <button className="btn btn-blue" onClick={() => setImporting(true)}>Import from PDF</button>
        </div>
      )}

      {test.questions.length === 0 ? (
        <EmptyState title="No questions yet">Choose a question type above and click “Add question”. You can mix all three types.</EmptyState>
      ) : (
        sectioned ? (
          <>
            {sections.map((sec) => {
              const mine = test.questions.filter((q) => String(q.section) === String(sec._id));
              const p = plan?.sections.find((x) => String(x._id) === String(sec._id));
              return (
                <div key={sec._id}>
                  <div className="sec-title">
                    <h2>{sec.name}</h2>
                    {p && (
                      <span className="muted small">
                        Each student sees {p.count} question{p.count === 1 ? '' : 's'}{p.choice ? ` and attempts any ${p.attempt}` : ''} ({p.marks} marks):{' '}
                        {['mcq', 'descriptive'].filter((g) => p.groups[g].count > 0 || p.groups[g].pool > 0).map((g) => `${p.groups[g].choice ? `any ${p.groups[g].attempt} of ${p.groups[g].count}` : p.groups[g].count} ${GROUP_LABEL[g]} × ${p.groups[g].marks}${p.groups[g].randomSelection ? ` (random, ${p.groups[g].pool} in pool)` : ` (${p.groups[g].pool} added)`}`).join(' · ')}
                      </span>
                    )}
                  </div>
                  {mine.length === 0 ? <p className="muted small">No questions in this section yet.</p> : <ol className="q-list">{mine.map((q, k) => renderQuestion(q, k + 1, mine.length))}</ol>}
                </div>
              );
            })}
            {(() => {
              const ids = new Set(sections.map((x) => String(x._id)));
              const lost = test.questions.filter((q) => !ids.has(String(q.section)));
              return lost.length > 0 && (
                <div>
                  <div className="sec-title"><h2>Not in any section</h2><span className="pill pill-amber">Edit each question and choose a section</span></div>
                  <ol className="q-list">{lost.map((q, k) => renderQuestion(q, k + 1, lost.length))}</ol>
                </div>
              );
            })()}
          </>
        ) : (
        <ol className="q-list">
          {test.questions.map((q, i) => renderQuestion(q, i + 1, test.questions.length))}
        </ol>
        )
      )}

      {editor && (
        <QuestionEditorModal
          type={editor.type}
          question={editor.question}
          sections={sections}
          defaultSection={editor.question ? '' : addSection?._id || ''}
          onClose={() => setEditor(null)}
          onSave={async (payload) => {
            const call = editor.question
              ? () => api.put(`/tests/${id}/questions/${editor.question._id}`, payload)
              : () => api.post(`/tests/${id}/questions`, payload);
            // QuestionEditorModal shows the error itself, so we call the API directly here
            await call();
            setSuccess(editor.question ? 'Question updated' : 'Question added');
            setEditor(null);
            await load();
          }}
        />
      )}

      {importing && (
        <ImportPdfModal
          test={test}
          onClose={() => setImporting(false)}
          onImported={(r) => { setImporting(false); setSuccess(`${r.added} question(s) added from the PDF. Total marks of the test are now ${r.totalMarks}.`); load(); }}
        />
      )}

      {editingSchedule && (
        <ScheduleModal test={test} onClose={() => setEditingSchedule(false)} onSaved={() => { setEditingSchedule(false); setSuccess('Schedule saved'); load(); }} />
      )}

      {editingDetails && (
        <TestFormModal
          test={test}
          categories={categories}
          onClose={() => setEditingDetails(false)}
          onSaved={() => { setEditingDetails(false); setSuccess('Test details saved'); load(); }}
        />
      )}

      {toDelete && (
        <ConfirmModal
          title="Remove this question from the test?"
          message={`${(toDelete.title || toDelete.questionText).slice(0, 200)} — it leaves the test but is archived, not erased.`}
          confirmText="Remove question"
          danger
          busy={busy}
          onConfirm={async () => { await run(() => api.delete(`/tests/${id}/questions/${toDelete._id}`), 'Question removed (archived, not erased)'); setToDelete(null); }}
          onCancel={() => setToDelete(null)}
        />
      )}
    </>
  );
}
