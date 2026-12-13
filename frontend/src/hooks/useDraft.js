import { useCallback, useEffect, useRef, useState } from 'react';

// Keeps a half-filled form in the browser, so a closed window, a refresh or a crash never loses what the teacher typed.
// key: unique per user + place. enabled=false (editing something that is already saved) does nothing.
export function useDraft(key, initial, enabled = true) {
  const restored = useRef(false);
  const [value, setValue] = useState(() => {
    if (!enabled) return initial;
    try {
      const raw = localStorage.getItem(key);
      if (raw) { restored.current = true; return { ...initial, ...JSON.parse(raw) }; }
    } catch { /* storage blocked: just start empty */ }
    return initial;
  });

  useEffect(() => {
    if (!enabled) return undefined;
    const t = setTimeout(() => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } }, 300);
    return () => clearTimeout(t);
  }, [key, value, enabled]);

  const clear = useCallback(() => { try { localStorage.removeItem(key); } catch { /* ignore */ } }, [key]);
  return [value, setValue, clear, restored.current];
}
