import { useCallback, useEffect, useRef, useState } from 'react';

// Small wrapper around the Fullscreen API (with the old webkit- names for Safari).
// Notes that shape the exam flow:
//  - A browser only allows enter() from a real user click/tap, never automatically.
//  - A page refresh always leaves fullscreen, so after a refresh the student must click once to return.
//  - iPhone Safari has no fullscreen for web pages: supported is false and the exam simply runs in the normal window.

const activeElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const isSupported = () => typeof document !== 'undefined' && Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);

// Chrome/Edge only: while in fullscreen, deliver the Esc key to the page (hold Esc to leave fullscreen).
// This keeps the code editor's "Esc, then Tab" keyboard shortcut working. Everywhere else it does nothing.
const lockEscape = () => { try { navigator.keyboard?.lock?.(['Escape'])?.catch(() => {}); } catch { /* not available */ } };
const unlockKeys = () => { try { navigator.keyboard?.unlock?.(); } catch { /* not available */ } };

export async function enterFullscreen() {
  if (!isSupported()) return false;
  if (activeElement()) return true;
  const el = document.documentElement; // the whole page, so modals and warnings stay visible
  const request = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!request) return false;
  try {
    const result = request.call(el, { navigationUI: 'hide' });
    if (result && typeof result.then === 'function') await result;
    lockEscape();
    return Boolean(activeElement());
  } catch {
    return false; // refused by the browser (no user click, blocked by policy...)
  }
}

export async function exitFullscreen() {
  if (!activeElement()) return;
  unlockKeys();
  try {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    const result = exit && exit.call(document);
    if (result && typeof result.then === 'function') await result;
  } catch { /* already left */ }
}

export function useFullscreen() {
  const [supported] = useState(isSupported);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(activeElement()));

  useEffect(() => {
    const sync = () => {
      const on = Boolean(activeElement());
      setIsFullscreen(on);
      if (on) lockEscape(); else unlockKeys();
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    sync();
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  return { supported, isFullscreen, enter: useCallback(enterFullscreen, []), exit: useCallback(exitFullscreen, []) };
}

// Leave fullscreen when the component is really removed (test submitted, or the student navigated away).
// The timeout makes it ignore the fake unmount/mount that React StrictMode does in development.
export function useExitFullscreenOnUnmount() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      setTimeout(() => { if (!alive.current) exitFullscreen(); }, 0);
    };
  }, []);
}
