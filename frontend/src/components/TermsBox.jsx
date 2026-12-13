// The Terms & Conditions text (written by the admin) and the box the student must tick before starting.
export default function TermsBox({ terms, accepted, onChange, title = 'Terms & Conditions' }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      <div className="terms-box" tabIndex={0} role="region" aria-label={title}>{terms}</div>
      <label className="check terms-check">
        <input type="checkbox" checked={accepted} onChange={(e) => onChange(e.target.checked)} />
        I have read and I accept the Terms &amp; Conditions.
      </label>
    </section>
  );
}
