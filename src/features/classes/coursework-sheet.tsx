import { useState, type CSSProperties } from 'react';
import type { Tables } from '../../../shared/database.types';
import { Field } from '../../components/field';
import { Icon } from '../../components/icon';
import { Modal } from '../../components/modal';
import { ProgressControl } from '../../components/progress-control';
import { notifyDataChanged } from '../../lib/data-events';
import { formatDateTime, formatDuration, formatTime } from '../../lib/format';
import { OFFLINE_EDIT, useOnline } from '../../lib/online';
import { navigate } from '../../lib/router';
import { supabase } from '../../lib/supabase';

const KIND: Record<string, string> = { assignment: 'Assignment', quiz: 'Quiz', exam: 'Exam', project: 'Project' };

/** A coursework item as a sheet, the same as the calendar's: what and when, the filled fields, Mark done and Edit. */
export function CourseworkSheet({ work, color, tz, onClose }: { work: Tables<'coursework'>; color: string; tz: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Offline it still opens (from the saved class page), but nothing on it can change.
  const offline = !useOnline();
  const start = new Date(work.due_at);
  const when = work.duration_minutes
    ? `${formatDateTime(start, tz)} – ${formatTime(new Date(start.getTime() + work.duration_minutes * 60_000), tz)}`
    : `Due ${formatDateTime(start, tz)}`;

  async function toggleDone() {
    setBusy(true);
    setError('');
    const done = !work.is_completed;
    const { error } = await supabase.from('coursework').update({ is_completed: done, completed_at: done ? new Date().toISOString() : null }).eq('id', work.id);
    setBusy(false);
    if (error) return (console.error(error), setError('Couldn’t save that. Check your connection and try again.'));
    notifyDataChanged();
    onClose();
  }

  const head = (
    <div className={`item-head${work.is_completed ? ' done' : ''}`} style={{ '--c': color } as CSSProperties}>
      <span className="edge" />
      <div>
        <div className="item-kind">{KIND[work.kind] ?? work.kind}{work.is_completed && ', done'}</div>
        <h2 className="item-title">{work.title}</h2>
        <div className="item-when">{when}</div>
      </div>
    </div>
  );

  return (
    <Modal title={work.title} head={head} onClose={onClose}>
      <div className={`item-fields${work.is_completed ? ' done' : ''}`}>
        {work.kind === 'exam' && work.duration_minutes != null && <Field label="Length">{formatDuration(work.duration_minutes)}</Field>}
        {work.kind === 'project' && work.is_completed && work.progress != null && <Field label="Progress"><progress max={100} value={work.progress} /> {work.progress}%</Field>}
        <Field label="Details">{work.details}</Field>
      </div>
      {work.kind === 'project' && !work.is_completed && (
        <ProgressControl value={work.progress} color={color} disabled={busy || offline} onSave={async (progress) => {
          const { error } = await supabase.from('coursework').update({ progress }).eq('id', work.id);
          if (error) throw error;
          notifyDataChanged();
        }} />
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {offline && <p className="offline-note" role="status">{OFFLINE_EDIT}</p>}
      <div className="sheet-actions">
        <button type="button" className={`btn block done-btn${work.is_completed ? '' : ' primary'}`} disabled={busy || offline} onClick={toggleDone}>
          <Icon name="check" />{work.is_completed ? 'Mark not done' : 'Mark done'}
        </button>
        <div className="secondary">
          <button type="button" className="btn" disabled={busy || offline} onClick={() => navigate(`/coursework/${work.id}`)}><Icon name="edit" size={18} />Edit</button>
          {work.canvas_url && <a className="btn" href={work.canvas_url} target="_blank" rel="noreferrer"><Icon name="external" size={18} />Canvas</a>}
        </div>
      </div>
    </Modal>
  );
}
