export default function Brand({ light = false }) {
  return (
    <span className={`brand ${light ? 'brand-light' : ''}`}>
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill={light ? '#fff' : '#1d5fd6'} />
        <path d="M9 16.5l4.5 4.5L23 11" fill="none" stroke={light ? '#1d5fd6' : '#fff'} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      QuizMaster
    </span>
  );
}
