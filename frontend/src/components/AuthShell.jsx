import Brand from './Brand';

// Shared layout for the login and register pages
export default function AuthShell({ title, subtitle, children }) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <Brand light />
        <div>
          <h1>Practice. Get scored. Find your weak spots.</h1>
          <p>Take MCQ quizzes in Java, DBMS and Operating Systems and see exactly where to improve.</p>
        </div>
        <ul className="auth-subjects">
          <li>Java</li>
          <li>DBMS</li>
          <li>Operating Systems</li>
        </ul>
      </aside>
      <section className="auth-main">
        <div className="auth-card">
          <div className="auth-mobile-brand"><Brand /></div>
          <h2>{title}</h2>
          <p className="muted">{subtitle}</p>
          {children}
        </div>
      </section>
    </div>
  );
}
