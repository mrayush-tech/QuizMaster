import { useState } from 'react';
import api, { getErrorMessage } from '../api/axios';
import Alert from './Alert';
import Modal from './Modal';
import { toLocalInput, fromLocalInput } from '../utils/format';

// Change the exam start/end time of a test (also works after the test is published, e.g. to extend the end time)
export default function ScheduleModal({ test, onClose, onSaved }) {
  const [startsAt, setStartsAt] = useState(toLocalInput(test.startsAt));
  const [endsAt, setEndsAt] = useState(toLocalInput(test.endsAt));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError('');
    if (!startsAt || !endsAt) return setError('Set both the start time and the end time');
    const s = new Date(startsAt).getTime();
    const e = new Date(endsAt).getTime();
    if (e <= s) return setError('The end time must be after the start time');
    if ((e - s) / 60000 < test.durationMinutes) return setError(`The window is shorter than the test duration (${test.durationMinutes} min)`);
    setSaving(true);
    try {
      await api.put(`/tests/${test._id}/schedule`, { startsAt: fromLocalInput(startsAt), endsAt: fromLocalInput(endsAt) });
      onSaved();
    } catch (err) {
      setError(getErrorMessage(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Exam schedule"
      onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save schedule'}</button></>}
    >
      <Alert>{error}</Alert>
      <div className="form-grid">
        <div className="field"><label htmlFor="sstart">Exam starts at</label><input id="sstart" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></div>
        <div className="field"><label htmlFor="send">Exam ends at</label><input id="send" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></div>
      </div>
      <p className="muted small">Students already writing are always stopped at the end time.</p>
    </Modal>
  );
}
