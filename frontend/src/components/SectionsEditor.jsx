import { GROUPS, GROUP_LABEL, newSection } from '../utils/sections';

// Teacher builds Section A, B, C ... Each section has two groups (MCQ, Theory/Coding) with their own marks and random-selection switch.
export default function SectionsEditor({ value, onChange, locked = false }) {
  const patch = (i, p) => onChange(value.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const patchGroup = (i, g, p) => patch(i, { [g]: { ...value[i][g], ...p } });

  return (
    <fieldset className="card sections-editor" style={{ padding: '0.75rem 1rem', margin: '0.75rem 0' }}>
      <legend>Sections (optional)</legend>
      <p className="muted small">
        Split the paper into sections. A section can have only MCQs, only Theory/Coding, or both: set the marks of a type you do not use to 0 and it is ignored.
        Every student gets the same number of questions per section and the same total marks, only the questions differ.
        With “Internal choice” students see all questions of a part but attempt only some (for example 5 shown, attempt any 3).
        Total marks are calculated automatically from the attempted questions.
      </p>

      {value.map((s, i) => (
        <div className="sec-box" key={s._id || `new-${i}`}>
          <div className="sec-head">
            <input value={s.name} maxLength={60} onChange={(e) => patch(i, { name: e.target.value })} aria-label={`Name of section ${i + 1}`} disabled={locked} />
            <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => onChange(value.filter((_, k) => k !== i))} disabled={locked}>Remove</button>
          </div>
          <div className="sec-groups">
            {GROUPS.map((g) => {
              const c = s[g];
              const off = !(Number(c.marks) > 0);
              return (
                <div className="sec-group" key={g}>
                  <strong>{GROUP_LABEL[g]}</strong>
                  <label className="small">Marks per question
                    <input type="number" min="0" step="any" value={c.marks} onChange={(e) => patchGroup(i, g, { marks: e.target.value })} disabled={locked} />
                  </label>
                  {off && <span className="muted small">Not used in this section (0 marks). Leave it at 0 if this section has no {GROUP_LABEL[g]} questions.</span>}
                  {!off && (<>
                  <label className="check small">
                    <input type="checkbox" checked={c.randomSelection} onChange={(e) => patchGroup(i, g, { randomSelection: e.target.checked })} disabled={locked} />
                    {' '}Random selection
                  </label>
                  {c.randomSelection ? (
                    <label className="small">Questions per student
                      <input type="number" min="1" step="1" value={c.pickCount} onChange={(e) => patchGroup(i, g, { pickCount: e.target.value })} disabled={locked} />
                    </label>
                  ) : (
                    <span className="muted small">Every student sees all {GROUP_LABEL[g]} questions you add here.</span>
                  )}
                  <label className="check small">
                    <input type="checkbox" checked={String(c.attemptCount) !== ''} disabled={locked}
                      onChange={(e) => patchGroup(i, g, { attemptCount: e.target.checked ? 1 : '' })} />
                    {' '}Internal choice
                  </label>
                  {String(c.attemptCount) !== '' && (
                    <label className="small">Attempt any
                      <input type="number" min="1" step="1" value={c.attemptCount} onChange={(e) => patchGroup(i, g, { attemptCount: e.target.value })} disabled={locked} />
                      <span className="muted">of the questions shown{c.randomSelection && c.pickCount ? ` (${c.pickCount})` : ''}. Only the attempted ones carry marks.</span>
                    </label>
                  )}
                  </>)}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {!locked && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...value, newSection(value.length)])} disabled={value.length >= 10}>
          + Add section
        </button>
      )}
      {value.length === 0 && <p className="muted small">No sections: the test works as before (one list of questions, optional test-wide random selection).</p>}
    </fieldset>
  );
}
