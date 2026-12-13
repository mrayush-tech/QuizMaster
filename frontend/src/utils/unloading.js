// True while the page is being refreshed or closed.
// Browsers fire "tab hidden" and "left full-screen" while a page unloads. Those are NOT cheating,
// so the exam rules ignore everything that happens while this is true.
let unloading = false;
let timer = null;

if (typeof window !== 'undefined') {
  // beforeunload also fires when the student clicks "Stay on page" in the browser's prompt, so it only counts for a moment
  window.addEventListener('beforeunload', () => {
    unloading = true;
    clearTimeout(timer);
    timer = setTimeout(() => { unloading = false; }, 1500);
  });
  window.addEventListener('pagehide', () => { unloading = true; });   // really leaving
  window.addEventListener('pageshow', () => { unloading = false; });  // coming back from the back/forward cache
}

export const isUnloading = () => unloading;
