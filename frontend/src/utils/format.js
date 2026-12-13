export const formatDate = (iso) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export const formatDateTime = (iso) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });

// Same thresholds as the backend (weak < 60, strong >= 75)
export const levelOf = (percentage) =>
  percentage < 60 ? 'weak' : percentage >= 75 ? 'strong' : 'average';

export const levelLabel = { weak: 'Weak', average: 'Average', strong: 'Strong' };
export const levelPill = { weak: 'pill-red', average: 'pill-amber', strong: 'pill-green' };

export const performanceMessage = (percentage) => {
  if (percentage >= 75) return 'Excellent work. You have a strong grip on this subject.';
  if (percentage >= 60) return 'Good effort. A little more practice will make this subject strong.';
  return 'This subject needs more practice. Review the answers below and try again.';
};

// 3725 seconds -> "1:02:05", 125 -> "2:05"
export const formatClock = (totalSeconds) => {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

// 977 -> "977 KB", 9300 -> "9.1 MB"
export const formatMemory = (kb) => (kb === null || kb === undefined ? '' : kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(1)} MB`);
// "12 ms · 977 KB" (only the parts that are known)
export const formatUsage = (timeMs, memoryKb) => [timeMs !== null && timeMs !== undefined ? `${timeMs} ms` : '', formatMemory(memoryKb)].filter(Boolean).join(' · ');

// <input type="datetime-local"> value (local time, "2026-12-11T10:30") <-> ISO string
export const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (value) => (value ? new Date(value).toISOString() : '');

// "5 s ago", "3 min ago"
export const timeAgo = (iso, now = Date.now()) => {
  if (!iso) return '–';
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
};
