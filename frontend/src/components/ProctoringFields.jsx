import { useState } from 'react';
import api, { getErrorMessage } from '../api/axios';

// Admin form fields for the exam rules. Used for tests (create/edit test) and for quizzes (category).
//   value    : { requireFullscreen, maxTabSwitches, maxFullscreenExits, termsText }  (limits are kept as text while typing)
//   noun     : 'test' | 'quiz'
export const rulesToForm = (r) => ({
  requireFullscreen: r?.requireFullscreen ?? true,
  maxTabSwitches: String(r?.maxTabSwitches ?? 3),
  maxFullscreenExits: String(r?.maxFullscreenExits ?? 0),
  termsText: r?.termsText ?? '',
});

// Returns { rules } ready for the API, or { error }
export const formToRules = (f) => {
  const tabs = Number(f.maxTabSwitches);
  const exits = Number(f.maxFullscreenExits);
  if (f.maxTabSwitches === '' || !Number.isInteger(tabs) || tabs < 0 || tabs > 50) return { error: 'Tab switch limit must be a whole number from 0 to 50 (0 = never submit automatically)' };
  if (f.maxFullscreenExits === '' || !Number.isInteger(exits) || exits < 0 || exits > 50) return { error: 'Full-screen exit limit must be a whole number from 0 to 50 (0 = never submit automatically)' };
  if (f.termsText.length > 5000) return { error: 'Terms & Conditions must be at most 5000 characters' };
  return { rules: { requireFullscreen: f.requireFullscreen, maxTabSwitches: tabs, maxFullscreenExits: exits, termsText: f.termsText.trim() } };
};

export default function ProctoringFields({ value, onChange, noun = 'test', idPrefix = 'pf' }) {
  const [loadingTerms, setLoadingTerms] = useState(false);
  const [termsError, setTermsError] = useState('');
  const set = (patch) => onChange({ ...value, ...patch });

  const useStandardTerms = async () => {
    setLoadingTerms(true);
    setTermsError('');
    try {
      const { data } = await api.get('/tests/proctoring-defaults');
      set({ termsText: data.standardTerms });
    } catch (err) {
      setTermsError(getErrorMessage(err));
    } finally {
      setLoadingTerms(false);
    }
  };

  return (
    <fieldset className="proctor-fields">
      <legend>Exam rules</legend>
      <label className="check">
        <input type="checkbox" checked={value.requireFullscreen} onChange={(e) => set({ requireFullscreen: e.target.checked })} />
        Run the {noun} in full-screen mode
      </label>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`${idPrefix}-tabs`}>Submit automatically after this many tab / window switches</label>
          <input id={`${idPrefix}-tabs`} type="number" min="0" max="50" value={value.maxTabSwitches} onChange={(e) => set({ maxTabSwitches: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-exits`}>Submit automatically after leaving full-screen this many times</label>
          <input id={`${idPrefix}-exits`} type="number" min="0" max="50" value={value.maxFullscreenExits} disabled={!value.requireFullscreen} onChange={(e) => set({ maxFullscreenExits: e.target.value })} />
        </div>
      </div>
      <p className="muted small">
        The {noun} is submitted when the count <strong>reaches</strong> the limit (with 3, the third switch submits it). <strong>0 = never submit automatically</strong>, switches are only counted and shown to you.
      </p>
      <div className="field">
        <label htmlFor={`${idPrefix}-terms`}>Terms &amp; Conditions the student must accept before starting</label>
        <textarea id={`${idPrefix}-terms`} rows="6" maxLength={5000} value={value.termsText} onChange={(e) => set({ termsText: e.target.value })} placeholder="Leave empty to show the standard Terms & Conditions." />
        <div className="terms-tools">
          <button type="button" className="btn btn-link" onClick={useStandardTerms} disabled={loadingTerms}>{loadingTerms ? 'Loading…' : 'Fill in the standard terms to edit them'}</button>
          {termsError && <span className="form-problem">{termsError}</span>}
        </div>
      </div>
    </fieldset>
  );
}
