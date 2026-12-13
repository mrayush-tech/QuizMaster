import { useState } from 'react';

// The unique code of a test, with a Copy button. The teacher shares this code with the students.
export default function TestCodeBadge({ code, size = 'normal' }) {
  const [copied, setCopied] = useState(false);
  if (!code) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  };
  return (
    <span className="code-badge">
      <code className={size === 'big' ? 'code-big' : ''}>{code}</code>
      <button type="button" className="link-btn" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
    </span>
  );
}
