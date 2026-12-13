import { useEffect, useRef } from 'react';
import { isUnloading } from '../utils/unloading';

// Calls onAway(type) ONCE every time the student leaves the exam:
//   'tab_switch'  : the tab became hidden (other tab, minimized, other app on a phone)
//   'window_blur' : the tab is still visible but another window has the focus (for example a window next to it)
// Switching tabs fires both events; they are one "away period", so it is counted once. The next one is counted only
// after the student has come back. A short click on another window (under 1 second) is ignored to avoid false alarms.
export function useAwayDetector(onAway, enabled = true) {
  const callback = useRef(onAway);
  callback.current = onAway; // always the newest function

  useEffect(() => {
    if (!enabled) return undefined;
    let away = false;
    let blurTimer = null;

    const begin = (type) => {
      if (away || isUnloading()) return;
      away = true;
      callback.current(type);
    };
    const back = () => { if (document.visibilityState === 'visible' && document.hasFocus()) away = false; };

    const onVisibility = () => {
      clearTimeout(blurTimer);
      if (document.visibilityState === 'hidden') begin('tab_switch'); else back();
    };
    const onBlur = () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => { if (!document.hasFocus()) begin(document.visibilityState === 'hidden' ? 'tab_switch' : 'window_blur'); }, 1000);
    };
    const onFocus = () => { clearTimeout(blurTimer); back(); };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(blurTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled]);
}
