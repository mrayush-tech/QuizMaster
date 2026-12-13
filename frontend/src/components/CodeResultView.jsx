import { formatUsage } from '../utils/format';

// Shows the result of "Submit Code" (and of the final evaluation). For HIDDEN test cases only a verdict is available.
export const VERDICT_LABEL = {
  passed: 'Passed', wrong_answer: 'Wrong answer', timeout: 'Time limit exceeded', runtime_error: 'Runtime error',
  output_limit: 'Output limit exceeded', compile_error: 'Compilation error', error: 'Error',
};

export function CodeResultView({ result }) {
  if (!result) return null;
  return (
    <div className="code-result">
      <p>
        <span className={`pill ${result.passed === result.total ? 'pill-green' : result.passed > 0 ? 'pill-amber' : 'pill-red'}`}>
          {result.passed} of {result.total} test cases passed
        </span>
      </p>
      {result.status === 'compile_error' && (
        <>
          <h4>Compilation error</h4>
          <pre className="code-view err">{result.compileError || 'Compilation failed'}</pre>
        </>
      )}
      <ul className="case-list">
        {result.cases.map((c) => (
          <li key={c.index} className={c.passed ? 'ok' : 'bad'}>
            <div className="case-head">
              <span>Test case {c.index}{c.hidden ? ' (hidden)' : ''} <span className="muted small">{formatUsage(c.timeMs, c.memoryKb)}</span></span>
              <span className={`pill ${c.passed ? 'pill-green' : 'pill-red'}`}>{VERDICT_LABEL[c.verdict] || c.verdict}</span>
            </div>
            {!c.hidden && result.status !== 'compile_error' && (
              <details>
                <summary>Details</summary>
                <div className="kv-grid">
                  <div><h4>Input</h4><pre className="code-view">{c.input || '(none)'}</pre></div>
                  <div><h4>Expected output</h4><pre className="code-view">{c.expectedOutput}</pre></div>
                </div>
                <h4>Your output</h4>
                <pre className="code-view">{c.actualOutput || '(nothing printed)'}</pre>
                {c.stderr && <><h4>Error output</h4><pre className="code-view err">{c.stderr}</pre></>}
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Output of "Run Code"
export function RunOutput({ run }) {
  if (!run) return null;
  const labels = { ok: 'Finished', compile_error: 'Compilation error', timeout: 'Time limit exceeded', runtime_error: 'Runtime error', output_limit: 'Output limit exceeded', internal_error: 'Runner error' };
  return (
    <div className="run-output">
      <p>
        <span className={`pill ${run.status === 'ok' ? 'pill-green' : 'pill-red'}`}>{labels[run.status] || run.status}</span>
        {formatUsage(run.timeMs, run.memoryKb) && <span className="muted small"> {formatUsage(run.timeMs, run.memoryKb)}</span>}
        {run.message && run.status !== 'ok' && <span className="muted small"> · {run.message}</span>}
      </p>
      {run.compileOutput && <pre className="code-view err">{run.compileOutput}</pre>}
      {run.stdout !== '' && <><h4>Output</h4><pre className="code-view">{run.stdout}</pre></>}
      {run.stderr && <><h4>Error output</h4><pre className="code-view err">{run.stderr}</pre></>}
      {run.status === 'ok' && run.stdout === '' && !run.stderr && <p className="muted small">The program finished without printing anything.</p>}
    </div>
  );
}
