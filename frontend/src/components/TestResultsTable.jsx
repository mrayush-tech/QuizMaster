import { Link } from 'react-router-dom';
import { formatDateTime, levelLabel, levelPill } from '../utils/format';

// Published test results of the logged-in student (data of GET /attempts/my-results).
// `rows` = history. Only tests whose results the teacher has published are ever sent by the server.
export default function TestResultsTable({ rows }) {
  return (
    <div className="card">
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Test</th><th>Subject</th><th>Marks</th><th>Percentage</th><th>Submitted</th><th className="right">Review</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.attemptId}>
                <td><strong>{r.title}</strong></td>
                <td>{r.category?.name || '–'}</td>
                <td>
                  {r.marks} / {r.totalMarks}
                  {!r.final && <div className="muted small">so far; {r.pendingMarks} marks still being checked</div>}
                </td>
                <td>
                  {r.final && typeof r.percentage === 'number'
                    ? <span className={`pill ${levelPill[r.level]}`}>{r.percentage}% · {levelLabel[r.level]}</span>
                    : <span className="pill pill-blue">Being checked</span>}
                </td>
                <td>{r.submittedAt ? formatDateTime(r.submittedAt) : '–'}</td>
                <td className="right"><Link className="btn btn-ghost btn-sm" to={`/student/attempt/${r.attemptId}`}>View result</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
