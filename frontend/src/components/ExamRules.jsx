import Alert from './Alert';

// "What happens if I switch tabs / leave full-screen" in plain words, built from the admin's settings.
export default function ExamRules({ rules, fullscreenSupported, noun = 'test' }) {
  const { requireFullscreen, maxTabSwitches, maxFullscreenExits } = rules;
  return (
    <section className="card">
      <h2>Exam rules for this {noun}</h2>
      <ul className="rules-list">
        {requireFullscreen && fullscreenSupported && (
          <>
            <li>When you click <strong>Start {noun}</strong>, it opens in <strong>full-screen</strong> and stays in full-screen until you submit.</li>
            <li>
              If you leave full-screen (for example with the <kbd>Esc</kbd> key), a <strong>warning</strong> hides the questions until you click <strong>Return to full-screen</strong>.
              {maxFullscreenExits > 0
                ? <> Leaving full-screen <strong>{maxFullscreenExits} time{maxFullscreenExits === 1 ? '' : 's'}</strong> submits your {noun} automatically.</>
                : <> Every time you leave is counted and your teacher can see the count.</>}
            </li>
          </>
        )}
        <li>
          <strong>Do not switch to another tab or window.</strong> Every switch is counted and shown to you.
          {maxTabSwitches > 0
            ? <> When you reach <strong>{maxTabSwitches} switch{maxTabSwitches === 1 ? '' : 'es'}</strong>, your {noun} is <strong>submitted automatically</strong> with the answers saved so far.</>
            : <> Your teacher can see the count.</>}
        </li>
        {noun === 'test' && <li>The timer <strong>never stops</strong> while you are in another tab, out of full-screen, or refreshing. Your saved answers and the remaining time come back after a refresh. The browser needs one click to return to full-screen.</li>}
        {requireFullscreen && fullscreenSupported && <li>In some browsers (Chrome, Edge) the <kbd>Esc</kbd> key has to be held for about a second to leave full-screen.</li>}
      </ul>
      {requireFullscreen && !fullscreenSupported && (
        <Alert type="info">This browser or device does not support full-screen mode for web pages, so the {noun} will run in the normal window. Tab switches are still counted.</Alert>
      )}
    </section>
  );
}
