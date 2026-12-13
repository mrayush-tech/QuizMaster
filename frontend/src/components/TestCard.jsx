import { Link } from 'react-router-dom';
import { formatDateTime } from '../utils/format';

// Text and action for a test, depending on this student's attempt
const stateOf = (test) => {
  const a = test.attempt;
  if (!a && test.phase === 'upcoming') return { pill: 'pill-amber', label: 'Not started', action: 'View details', to: `/student/tests/${test._id}`, button: 'btn-ghost' };
  if (!a && test.phase === 'closed') return { pill: 'pill-red', label: 'Exam over', action: null };
  if (!a) return { pill: 'pill-green', label: 'Available', action: 'Start test', to: `/student/tests/${test._id}`, button: 'btn-green' };
  if (a.status === 'in_progress') return { pill: 'pill-amber', label: 'In progress', action: 'Resume test', to: `/student/attempt/${a._id}`, button: 'btn-primary' };
  if (a.status === 'submitted') return { pill: 'pill-blue', label: test.resultsPublished ? 'Submitted' : 'Submitted · result awaited', action: test.resultsPublished ? 'View result' : 'View submission', to: `/student/attempt/${a._id}`, button: 'btn-ghost' };
  return { pill: 'pill-blue', label: test.resultsPublished ? 'Completed' : 'Submitted · result awaited', action: test.resultsPublished ? 'View result' : 'View submission', to: `/student/attempt/${a._id}`, button: 'btn-ghost' };
};

export default function TestCard({ test }) {
  const s = stateOf(test);
  return (
    <article className="card category-card">
      <div className="category-top">
        <h3>{test.title}</h3>
        <span className={`pill ${s.pill}`}>{s.label}</span>
      </div>
      <p className="muted small"><span className="pill pill-blue">{test.category?.name}</span></p>
      {test.description && <p className="muted">{test.description}</p>}
      <p className="small muted">
        {test.durationMinutes} minutes · {test.totalMarks} marks · {test.questionCount} questions
      </p>
      {test.startsAt && test.endsAt && (
        <p className="small muted">Exam time: {formatDateTime(test.startsAt)} → {formatDateTime(test.endsAt)}</p>
      )}
      {s.action
        ? <Link className={`btn ${s.button} btn-block`} to={s.to}>{s.action}</Link>
        : <button className="btn btn-ghost btn-block" disabled>You missed this exam</button>}
    </article>
  );
}
