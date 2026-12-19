import { useEffect, useRef, useState, type FormEvent } from 'react';
import { progressSaved } from '../../components/progress-control';
import { flushSync } from 'react-dom';
import type { Tables } from '../../../shared/database.types';
import { classOccurrences, type Occurrence } from '../../../shared/recurrence';
import { meetingChoices, replacesMeeting, snapToMeeting } from '../../../shared/replace-class';
import { todayIn, utcToZoned, zonedToUtc } from '../../../shared/time';
import { Icon } from '../../components/icon';
import { Squiggle } from '../../components/squiggle';
import { notifyDataChanged } from '../../lib/data-events';
import { formatDate, formatTime } from '../../lib/format';
import { allowLeave, canLeave, navigate, useLeaveGuard, useSearchParams } from '../../lib/router';
import { supabase } from '../../lib/supabase';
import { useProfile } from '../../lib/use-profile';

type Kind = 'assignment' | 'quiz' | 'exam' | 'project';
type State = { classId: string; kind: Kind; title: string; date: string; time: string; duration: string; details: string; progress: string };
const KINDS: [Kind, string][] = [['assignment', 'Assignment'], ['quiz', 'Quiz'], ['exam', 'Exam'], ['project', 'Project']];
type ClassRow = Pick<Tables<'classes'>, 'id' | 'name' | 'start_date' | 'end_date'> & { class_patterns: Pick<Tables<'class_patterns'>, 'id' | 'kind' | 'weekdays' | 'start_time' | 'end_time' | 'location'>[] };
const CLASS_FIELDS = 'id, name, start_date, end_date, class_patterns(id, kind, weekdays, start_time, end_time, location)';
const isTest = (k: Kind) => k === 'exam' || k === 'quiz';
const asClass = (c: ClassRow) => ({ ...c, patterns: c.class_patterns });
const minutesOf = (o: Occurrence) => (o.endsAt.getTime() - o.startsAt.getTime()) / 60_000;

export function CourseworkFormPage({ id }: { id?: string }) {
  const tz = useProfile()?.timezone;
  const params = useSearchParams();
  const [classes, setClasses] = useState<ClassRow[]>([]);
  // An exam or quiz whose time wasn't set by hand starts with its class that day (like quick add with no time).
  const [timeTouched, setTimeTouched] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useLeaveGuard(dirty);
  const [showDetails, setShowDetails] = useState(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const presetClass = params.get('class');
  const presetDate = params.get('date');
  // From a class meeting's sheet: that meeting's time and "exam".
  const presetTime = params.get('time');
  const presetKind = params.get('kind');

  useEffect(() => {
    if (!tz) return;
    (async () => {
      const { data: current } = await supabase.from('classes').select(CLASS_FIELDS).gte('end_date', todayIn(tz)).order('name');
      let cls = current ?? [];
      setClasses(cls);
      if (!id) {
        // A class that has ended (opened from its meeting on the calendar) isn't in the list: add it, as editing does.
        if (presetClass && !cls.some((c) => c.id === presetClass)) {
          const { data: own } = await supabase.from('classes').select(CLASS_FIELDS).eq('id', presetClass).maybeSingle();
          if (own) setClasses((cls = [...cls, own]));
        }
        const date = presetDate && /^\d{4}-\d{2}-\d{2}$/.test(presetDate) ? presetDate : todayIn(tz);
        const time = presetTime && /^\d{2}:\d{2}$/.test(presetTime) ? presetTime : null;
        const kind = KINDS.find(([k]) => k === presetKind)?.[0] ?? 'assignment';
        setTimeTouched(!!time);
        const fresh: State = { classId: presetClass ?? '', kind, title: '', date, time: time ?? '23:59', duration: '', details: '', progress: '' };
        // A preset meeting time picks that meeting: the exam lasts it.
        const cls1 = cls?.find((c) => c.id === fresh.classId);
        const meeting = time && cls1 ? classOccurrences(asClass(cls1), date, date, tz).find((o) => utcToZoned(o.startsAt, tz).time === time) : undefined;
        return setState(meeting && kind === 'exam' ? { ...fresh, duration: String(minutesOf(meeting)) } : fresh);
      }
      setTimeTouched(true);
      await progressSaved(); // a progress tap on the sheet just before Edit is written first, so the form shows it
      const { data, error } = await supabase.from('coursework').select('*').eq('id', id).single();
      if (error || !data) return setError(error?.message ?? 'Not found');
      if (!cls.some((c) => c.id === data.class_id)) {
        const { data: own } = await supabase.from('classes').select(CLASS_FIELDS).eq('id', data.class_id).single();
        if (own) setClasses([...cls, own]);
      }
      const due = utcToZoned(new Date(data.due_at), tz);
      setState({
        classId: data.class_id, kind: data.kind as Kind, title: data.title, date: due.date, time: due.time,
        duration: data.duration_minutes?.toString() ?? '', details: data.details ?? '', progress: data.progress?.toString() ?? '',
      });
    })();
  }, [id, tz, presetClass, presetDate, presetTime, presetKind]);

  if (!state || !tz) return error ? <div className="page"><p className="error">{error}</p></div> : <Squiggle />;
  const cls = classes.find((c) => c.id === state.classId);
  /** Change fields; an exam or quiz with an untouched time follows that day's first class meeting (11:59pm on other days). */
  const set = (patch: Partial<State>) => {
    const next = { ...state, ...patch };
    const nextCls = classes.find((c) => c.id === next.classId);
    if (!timeTouched && !('time' in patch)) {
      const first = nextCls && isTest(next.kind) && next.date ? classOccurrences(asClass(nextCls), next.date, next.date, tz)[0] : undefined;
      next.time = first ? utcToZoned(first.startsAt, tz).time : '23:59';
    }
    setState(next);
    setDirty(true);
  };
  const exam = state.kind === 'exam';
  // Null while the date or time is cleared or half typed.
  const dueAt = state.date && state.time ? zonedToUtc(state.date, state.time, tz).toISOString() : null;
  const length = exam && state.duration ? Number(state.duration) : null;
  const choices = cls && isTest(state.kind) && state.date ? meetingChoices(asClass(cls), state.date, new Date(), tz) : [];
  function pickMeeting(o: Occurrence) {
    setTimeTouched(true);
    set({ date: o.date, time: utcToZoned(o.startsAt, tz!).time, ...(exam && { duration: String(minutesOf(o)) }) });
  }

  // The message sits at the bottom of the form: focus it and bring it to the middle of the screen.
  function fail(message: string) {
    flushSync(() => setError(message));
    errorRef.current?.focus({ preventScroll: true });
    errorRef.current?.scrollIntoView({ block: 'center' });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!state || !tz) return;
    if (!state.classId) return fail(classes.length ? 'Choose a class.' : 'Add a class first: coursework belongs to a class.');
    // An exam or quiz in a class meeting takes its place: store the meeting's start (and an exam its length), as the
    // calendar draws it. A time outside class (an evening midterm, a final) stays as typed.
    const owner = classes.find((c) => c.id === state.classId);
    if (!dueAt) return fail('Choose a date and time.');
    // An untouched time is only the day's first meeting (or 11:59pm): it stays with the first meeting.
    const slot = owner && snapToMeeting({ kind: state.kind, due_at: dueAt, duration_minutes: length }, asClass(owner), tz, timeTouched);
    const row = {
      class_id: state.classId,
      kind: state.kind,
      title: state.title.trim(),
      due_at: slot ? slot.due_at : dueAt,
      duration_minutes: slot ? slot.duration_minutes : length,
      details: state.details.trim() || null,
      progress: state.kind === 'project' && state.progress !== '' ? Math.max(0, Math.min(100, Number(state.progress))) : null,
    };
    setBusy(true);
    const { error } = id
      ? await supabase.from('coursework').update({ ...row, is_edited: true }).eq('id', id)
      : await supabase.from('coursework').insert(row);
    setBusy(false);
    if (error) {
      console.error(error);
      return fail('Couldn’t save it. Check your connection and try again.');
    }
    notifyDataChanged();
    allowLeave();
    navigate(`/?date=${state.date}`);
  }

  async function remove() {
    if (!id || !confirm('Delete this item?')) return;
    const { error } = await supabase.from('coursework').delete().eq('id', id);
    if (error) return fail('Couldn’t delete it. Check your connection and try again.');
    notifyDataChanged();
    allowLeave();
    navigate('/');
  }

  return (
    <form className="form page" onSubmit={submit}>
      <div className="form-bar">
        <button type="button" className="text-button" onClick={() => canLeave() && history.back()}>Cancel</button>
        <h1 className="display">{id ? 'Edit coursework' : 'New coursework'}</h1>
        <button type="submit" className="btn primary small" disabled={busy}>Save</button>
      </div>
      <label>
        Class
        <select required value={state.classId} onChange={(e) => set({ classId: e.target.value })}>
          {!state.classId && <option value="">{classes.length ? 'Choose a class' : 'No classes yet'}</option>}
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <div className="label">
        Type
        <div className="seg full" role="group" aria-label="Type">
          {KINDS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={state.kind === k} onClick={() => set({ kind: k })}>{label}</button>
          ))}
        </div>
      </div>
      <label>Title<input required autoFocus={!id && !!presetClass} value={state.title} onChange={(e) => set({ title: e.target.value })} /></label>
      <div className="two">
        <label>{exam ? 'Exam date' : 'Due date'}<input type="date" required value={state.date} onChange={(e) => set({ date: e.target.value })} /></label>
        <label>{exam ? 'Start time' : 'Due time'}<input type="time" required value={state.time} onChange={(e) => (setTimeTouched(true), set({ time: e.target.value }))} /></label>
      </div>
      {choices.length > 0 && (
        <div className="label">
          In place of class
          <div className="meeting-chips" role="group" aria-label="In place of class">
            {choices.map((o) => {
              const on = !!dueAt && replacesMeeting({ class_id: cls!.id, kind: state.kind, due_at: dueAt, duration_minutes: length }, cls!.id, o);
              return (
                <button key={o.startsAt.toISOString()} type="button" aria-pressed={on} onClick={() => !on && pickMeeting(o)}>
                  {formatDate(o.date)}, {formatTime(o.startsAt, tz)}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {exam && (
        <label>Length (minutes)<input type="number" min={1} inputMode="numeric" value={state.duration} onChange={(e) => set({ duration: e.target.value })} /></label>
      )}
      {state.kind === 'project' && (
        <label>Progress (%)<input type="number" min={0} max={100} inputMode="numeric" value={state.progress} onChange={(e) => set({ progress: e.target.value })} /></label>
      )}
      {state.details || showDetails ? (
        <label>Details<textarea autoFocus={showDetails} rows={3} value={state.details} onChange={(e) => set({ details: e.target.value })} /></label>
      ) : (
        <div className="add-chips">
          <button type="button" className="add-chip" onClick={() => setShowDetails(true)}><Icon name="plus" size={16} /><span className="sr-only">Add </span>Details</button>
        </div>
      )}
      {error && <p ref={errorRef} className="error" role="alert" tabIndex={-1}>{error}</p>}
      {id && (
        <div className="danger-zone">
          <button type="button" className="text-button danger" onClick={remove}><Icon name="eraser" size={18} />Delete {state.kind}</button>
        </div>
      )}
    </form>
  );
}
