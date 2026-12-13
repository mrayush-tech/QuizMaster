import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api, { getErrorMessage } from '../api/axios';
import { useAuth } from '../context/AuthContext';
import Alert from '../components/Alert';
import Loader from '../components/Loader';
import { formatDateTime, levelOf, levelLabel, levelPill, performanceMessage } from '../utils/format';

// Used by BOTH roles: students (own result) and admin (any result).
// The backend decides who may see what.
export default function ResultDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [result, setResult] = useState(null);
  const [subject, setSubject] = useState(null); // student's overall stats for this category
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/results/${id}`)
      .then(async ({ data }) => {
        setResult(data);
        if (!isAdmin) {
          try {
            const { data: analysis } = await api.get('/results/analysis');
            setSubject(analysis.subjects.find((s) => s.categoryId === data.category._id) || null);
          } catch { /* analysis is optional here */ }
        }
      })
      .catch((err) => setError(getErrorMessage(err)));
  }, [id, isAdmin]);

  const backTo = isAdmin ? '/admin/results' : '/student/results';

  if (error) return (<><Alert>{error}</Alert><Link className="btn btn-ghost" to={backTo}>Back</Link></>);
  if (!result) return <Loader />;

  const level = levelOf(result.percentage);
  const wrong = result.answers.filter((a) => a.selectedOption !== null && !a.isCorrect).length;
  const skipped = result.answers.filter((a) => a.selectedOption === null).length;

  return (
    <>
      <Link className="back-link" to={backTo}>← Back to results</Link>

      {isAdmin && result.proctoring && (
        <p>
          <span className={`pill ${result.proctoring.tabSwitches > 0 ? 'pill-amber' : 'pill-green'}`}>Tab switches: {result.proctoring.tabSwitches}</span>{' '}
          <span className={`pill ${result.proctoring.fullscreenExits > 0 ? 'pill-amber' : 'pill-green'}`}>Left full-screen: {result.proctoring.fullscreenExits}</span>
          {result.proctoring.autoSubmitted && <> <span className="pill pill-red">Auto-submitted (limit reached)</span></>}
          <span className="muted small"> · reported by the student's browser</span>
        </p>
      )}
      <section className="card summary">
        <div className={`ring ring-${level}`} style={{ '--p': result.percentage }}>
          <div className="ring-inner">
            <strong>{result.percentage}%</strong>
            <span>{result.score}/{result.totalQuestions}</span>
          </div>
        </div>
        <div className="summary-text">
          <h1>{result.category?.name} quiz</h1>
          <p className="muted">
            {isAdmin && <>{result.student?.name} ({result.student?.email}) · </>}
            {formatDateTime(result.createdAt)}
          </p>
          <p>
            <span className={`pill ${levelPill[level]}`}>{levelLabel[level]}</span>{' '}
            {performanceMessage(result.percentage)}
          </p>
          <ul className="breakdown">
            <li><strong>{result.score}</strong> correct</li>
            <li><strong>{wrong}</strong> incorrect</li>
            <li><strong>{skipped}</strong> not answered</li>
          </ul>
          {subject && (
            <p className="small muted">
              Across {subject.attempts} attempt{subject.attempts > 1 ? 's' : ''} your {result.category.name} average is{' '}
              <strong>{subject.averagePercentage}%</strong> ({levelLabel[subject.level].toLowerCase()}).{' '}
              <Link to="/student/performance">See all subjects</Link>
            </p>
          )}
          {!isAdmin && (
            <Link className="btn btn-green btn-sm" to={`/student/quiz/${result.category._id}`}>Try again</Link>
          )}
        </div>
      </section>

      <h2 className="section-title">Answer review</h2>
      <div className="reviews">
        {result.answers.map((a, i) => {
          const status = a.isCorrect ? 'correct' : a.selectedOption === null ? 'skipped' : 'wrong';
          return (
            <article className={`card review review-${status}`} key={i}>
              <div className="review-head">
                <span className={`pill ${status === 'correct' ? 'pill-green' : status === 'skipped' ? 'pill-amber' : 'pill-red'}`}>
                  {status === 'correct' ? 'Correct' : status === 'skipped' ? 'Not answered' : 'Incorrect'}
                </span>
                <h3>{i + 1}. {a.questionText}</h3>
              </div>
              <ul className="review-options">
                {a.options.map((opt, j) => {
                  const cls = j === a.correctAnswer ? 'opt-correct' : j === a.selectedOption ? 'opt-wrong' : '';
                  return (
                    <li key={j} className={cls}>
                      <span className="letter">{'ABCD'[j]}</span>
                      <span className="opt-text">{opt}</span>
                      {j === a.selectedOption && <em>{isAdmin ? 'Student answer' : 'Your answer'}</em>}
                      {j === a.correctAnswer && <em>Correct answer</em>}
                    </li>
                  );
                })}
              </ul>
            </article>
          );
        })}
      </div>
    </>
  );
}
