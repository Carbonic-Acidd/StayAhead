import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { PRESETS } from '../../../shared/colors';
import type { Tables } from '../../../shared/database.types';
import type { ClassDraft, ClassSection } from '../../../shared/syllabus';
import { fitDates } from '../../../shared/time';
import { ColorPicker } from '../../components/color-picker';
import { Icon } from '../../components/icon';
import { ReadingPage } from '../../components/reading-page';
import { Squiggle } from '../../components/squiggle';
import { WeekdayPicker } from '../../components/weekday-picker';
import { api } from '../../lib/api';
import { notifyDataChanged } from '../../lib/data-events';
import { allowLeave, canLeave, Link, navigate, useLeaveGuard, useSearchParams } from '../../lib/router';
import { supabase } from '../../lib/supabase';
import { useSavedColors } from '../../lib/use-saved-colors';
import { groupKey, groupsOf, pickedSections, pickMessage, SectionPicker, sectionLine, type Picks } from './section-picker';
import { SyllabusReading } from './syllabus-reading';

// showRoom is UI-only: the office hours' Location field was opened. Meetings use the class's Location (a meeting
// room saved before is kept as it is, just not shown); the teacher's phone likewise. A meeting read from a syllabus
// keeps its own room where it isn't the class's Location (a recitation in another building), so the calendar shows it
// there: room is UI-only, the syllabus's room for that row, and location is set from it (placeRoom). section is UI-only
// too: the group of the picked section a meeting row came from, so picking another section of that group swaps just its rows.
type Pattern = {
  kind: 'meeting' | 'office_hours'; weekdays: number[]; start_time: string; end_time: string; location: string;
  showRoom?: boolean; room?: string; section?: string;
};
type State = {
  semesterId: string; name: string; teacher: string; teacherEmail: string; teacherPhone: string; location: string;
  color: string; startDate: string; endDate: string; patterns: Pattern[];
};

/**
 * A syllabus listing several sections waits for the student's pick. autoLocation: what the draft or the last pick put
 * in Location, which a pick may replace; baseRoom: the draft's own room, for a section with none; file: the PDF's name.
 */
type SectionChoice = { sections: ClassSection[]; picks: Picks; autoLocation: string; baseRoom: string; file: string };

const emptyPattern = (kind: Pattern['kind']): Pattern => ({ kind, weekdays: [], start_time: '10:00', end_time: '11:00', location: '' });
const toPattern = (kind: Pattern['kind'], section?: string) => (p: ClassDraft['meetings'][number]): Pattern => ({
  kind, weekdays: p.weekdays, start_time: p.startTime, end_time: p.endTime, location: p.location ?? '', ...(kind === 'meeting' && { room: p.location ?? '' }), section,
});
const sameRoom = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
// A meeting read from the syllabus shows its own room only where it isn't the class's Location; there it follows the Location.
const placeRoom = (location: string) => (p: Pattern): Pattern => (p.room === undefined ? p : { ...p, location: p.room.trim() && !sameRoom(p.room, location) ? p.room : '' });
// An "Add meeting time" row nobody filled in yet: a pick or "None of these" drops it, so it can't block Save.
const isFresh = (p: Pattern) => p.kind === 'meeting' && p.section === undefined && p.room === undefined && !p.weekdays.length && !p.location.trim() && p.start_time === '10:00' && p.end_time === '11:00';
const filledText = (file: string) => `Filled in from ${file}. Check it, then Save. Its exams and due dates go to your Inbox after you save.`;
// The unanswered-section message sits by the picker (badPattern -1 puts it at the bottom, 0+ by that meeting time).
const AT_PICKER = -2;
// Office hours opened and left as they came are ignored on save, so they never block saving.
const isBlank = (p: Pattern) => p.kind === 'office_hours' && !p.weekdays.length && !p.location.trim() && p.start_time === '10:00' && p.end_time === '11:00';

// A PDF dropped on the Classes page's syllabus tile, waiting for the New class form to read it. The form stays behind
// a large reading screen until it's filled in; once read, the screen holds FINISH_MS for its check, then the form rises in.
let droppedSyllabus: File | null = null;
const FINISH_MS = 800; // .syllabus-reading-screen.done: the check lands, then the screen lifts away by 800ms
const REVEAL_MS = 700;
export function newClassFromSyllabus(file: File, semesterId: string) {
  droppedSyllabus = file;
  navigate(`/classes/new?semester=${semesterId}`);
}

export function ClassFormPage({ id }: { id?: string }) {
  const params = useSearchParams();
  const presetSemester = params.get('semester');
  const { colors, save: saveColor } = useSavedColors();
  const [semesters, setSemesters] = useState<Tables<'semesters'>[]>([]);
  const [state, setState] = useState<State | null>(null);
  const [oldPatternIds, setOldPatternIds] = useState<string[]>([]);
  const [teacherOpen, setTeacherOpen] = useState(false);
  const [error, setError] = useState('');
  const [badPattern, setBadPattern] = useState(-1);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useLeaveGuard(dirty);
  // A new class's syllabus, read into the form and waiting in the drafts folder until Save.
  const [draftPath, setDraftPath] = useState('');
  const [fill, setFill] = useState({ busy: false, text: '' });
  const [choice, setChoice] = useState<SectionChoice | null>(null);
  // The draft fitted that date to the semester and meeting weekdays and it hasn't been edited, so a pick or another semester re-fits it.
  const [fitted, setFitted] = useState<ClassDraft['datesFitted']>({ start: false, end: false });
  const formRef = useRef<HTMLFormElement>(null);
  // The dropped PDF's reading screen, known from the first render so the empty form never flashes before it.
  const [reading, setReading] = useState<{ file: string; done: boolean } | null>(() => (!id && droppedSyllabus ? { file: droppedSyllabus.name, done: false } : null));
  const [revealed, setRevealed] = useState(false);
  // Filled fields waiting to glow: they glow once the form is on screen (after the reading screen, if there was one).
  const [glowAt, setGlowAt] = useState(0);

  // Stable (setters only), so a PDF dropped on the Classes page can start it once the form has loaded. True once filled in.
  const fillFromSyllabus = useCallback(async (file: File | undefined, semesterId: string) => {
    if (!file) return false;
    if (file.type !== 'application/pdf') return (setFill({ busy: false, text: 'Please choose a PDF.' }), false);
    setFill({ busy: true, text: `Reading ${file.name}…` });
    try {
      const { data } = await supabase.auth.getUser();
      const path = `${data.user!.id}/drafts/${crypto.randomUUID()}/${file.name.replace(/[^\w.-]+/g, '_')}`;
      const up = await supabase.storage.from('syllabi').upload(path, file, { contentType: 'application/pdf' });
      if (up.error) throw up.error;
      const d = await api<ClassDraft>('/api/syllabus-draft', { path, semesterId });
      const room = d.location ?? d.meetings.find((m) => m.location)?.location ?? '';
      // With sections to pick from, the rows wait for the pick: only the meetings everyone attends show until then.
      const hasSections = d.sections.length > 0;
      setState((s) => s && {
        ...s, name: d.name ?? s.name, location: room || s.location, color: d.color, teacher: d.teacher ?? s.teacher,
        teacherEmail: d.teacherEmail ?? s.teacherEmail,
        startDate: d.startDate ?? s.startDate, endDate: d.endDate ?? s.endDate,
        patterns: [
          ...(d.meetings.length || hasSections ? d.meetings.map(toPattern('meeting')).map(placeRoom(room || s.location)) : s.patterns.filter((p) => p.kind === 'meeting')),
          ...d.officeHours.map(toPattern('office_hours')),
        ],
      });
      setChoice(hasSections ? { sections: d.sections, picks: {}, autoLocation: room, baseRoom: room, file: file.name } : null);
      setFitted(d.datesFitted);
      setDirty(true);
      setDraftPath(path);
      setGlowAt(Date.now());
      setFill({ busy: false, text: hasSections ? `Filled in from ${file.name}. Pick your section, check the rest, then Save. Its exams and due dates go to your Inbox after you save.` : filledText(file.name) });
      return true;
    } catch (err) {
      console.error(err);
      setFill({ busy: false, text: 'Couldn’t read that PDF. Try another file, or fill the class in yourself.' });
      return false;
    }
  }, []);

  // The filled fields glow one after another, top to bottom, once the form is on screen (as it rises in, a beat later).
  const formShown = !!state && !reading;
  useEffect(() => {
    if (!glowAt || !formShown) return;
    setGlowAt(0);
    const start = revealed ? 180 : 0;
    formRef.current?.querySelectorAll<HTMLElement>('input:not([type=file], [type=radio], [type=checkbox], [type=hidden]), select, textarea, .section-option, .weekdays [aria-pressed=true]').forEach((el, i) => {
      el.style.animationDelay = `${start + i * 60}ms`;
      el.classList.add('glow');
      setTimeout(() => el.classList.remove('glow'), start + 1200 + i * 60);
    });
  }, [glowAt, formShown, revealed]);

  useEffect(() => {
    (async () => {
      const { data: sems } = await supabase.from('semesters').select('*').order('start_date', { ascending: false });
      setSemesters(sems ?? []);
      if (!id) {
        const sem = sems?.find((s) => s.id === presetSemester) ?? sems?.[0];
        // Start each new class on a color the semester's other classes don't use yet.
        const { data: current } = sem ? await supabase.from('classes').select('color').eq('semester_id', sem.id) : { data: [] };
        const used = new Set((current ?? []).map((c) => c.color.toLowerCase()));
        return setState({
          semesterId: sem?.id ?? '', name: '', teacher: '', teacherEmail: '', teacherPhone: '', location: '', color: PRESETS.find((p) => !used.has(p)) ?? PRESETS[0],
          startDate: sem?.start_date ?? '', endDate: sem?.end_date ?? '', patterns: [emptyPattern('meeting')],
        });
      }
      const { data, error } = await supabase.from('classes').select('*, class_patterns(*)').eq('id', id).single();
      if (error || !data) return setError(error?.message ?? 'Not found');
      setOldPatternIds(data.class_patterns.map((p) => p.id));
      setState({
        semesterId: data.semester_id, name: data.name, teacher: data.teacher ?? '', teacherEmail: data.teacher_email ?? '',
        teacherPhone: data.teacher_phone ?? '', location: data.location ?? '', color: data.color, startDate: data.start_date, endDate: data.end_date,
        patterns: data.class_patterns.map((p) => ({
          kind: p.kind as Pattern['kind'], weekdays: p.weekdays, start_time: p.start_time.slice(0, 5), end_time: p.end_time.slice(0, 5), location: p.location ?? '',
        })),
      });
    })();
  }, [id, presetSemester]);

  const readySemester = !id && state ? state.semesterId : '';
  const noSemester = !id && !!state && !state.semesterId;
  useEffect(() => {
    if (noSemester) droppedSyllabus = null; // nowhere to put it: don't keep it for the next New class
  }, [noSemester]);
  useEffect(() => {
    if (!readySemester || !droppedSyllabus) return;
    const file = droppedSyllabus;
    droppedSyllabus = null; // taken once, also under StrictMode's second effect run
    void fillFromSyllabus(file, readySemester).then((filled) => {
      // Not read: straight to the empty form, with the message under the syllabus tile.
      if (!filled) return setReading(null);
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setReading(null);
      setReading({ file: file.name, done: true });
      setTimeout(() => {
        setReading(null);
        setRevealed(true);
        setTimeout(() => setRevealed(false), REVEAL_MS);
      }, FINISH_MS);
    });
  }, [readySemester, fillFromSyllabus]);

  // The form's bar stays put from the reading screen to the filled form; only what's under it changes.
  const formBar = (
    <div className="form-bar">
      {/* While reading, nothing on screen was typed yet (even if the read just filled the form behind it): no "leave?" ask. */}
      <button type="button" className="text-button" onClick={() => (reading ? (allowLeave(), true) : canLeave()) && history.back()}>Cancel</button>
      <h1 className="display">{id ? 'Edit class' : 'New class'}</h1>
      <button type="submit" className="btn primary small" disabled={busy || !!reading}>Save</button>
    </div>
  );
  // While semesters load too, so the screen doesn't restart once they're in.
  if (reading && (!state || semesters.length)) {
    return (
      <form ref={formRef} className="form page reading" onSubmit={(e) => e.preventDefault()}>
        {formBar}
        <SyllabusReading file={reading.file} done={reading.done} />
      </form>
    );
  }
  if (!state) return error ? <div className="page"><p className="error">{error}</p></div> : <Squiggle />;
  if (!semesters.length) {
    return (
      <div className="page">
        <Link to="/classes" className="back-link"><Icon name="left" size={18} />Classes</Link>
        <div className="empty"><strong>No semester yet</strong>Add a semester on the <Link to="/classes">Classes</Link> page first.</div>
      </div>
    );
  }
  const set = (patch: Partial<State>) => (setState({ ...state, ...patch }), setDirty(true));
  const setPattern = (i: number, patch: Partial<Pattern>) => set({ patterns: state.patterns.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const addPattern = (kind: Pattern['kind']) => set({ patterns: [...state.patterns, emptyPattern(kind)] });
  const count = (kind: Pattern['kind']) => state.patterns.filter((p) => p.kind === kind).length;
  const showTeacher = teacherOpen || !!(state.teacher || state.teacherEmail);
  const showOfficeHours = count('office_hours') > 0;

  // Show the error where the eye is (next to the faulty time when there is one): render it, then focus and center it.
  function fail(message: string, pattern = -1) {
    setBusy(false);
    flushSync(() => (setError(message), setBadPattern(pattern)));
    errorRef.current?.focus({ preventScroll: true });
    errorRef.current?.scrollIntoView({ block: 'center' });
  }

  // Location still holds what the draft or the last pick put there (or nothing), so a pick may replace it.
  const autoLocation = (c: SectionChoice) => !state.location.trim() || sameRoom(state.location, c.autoLocation);

  // A picked section fills the meeting rows: the shared ones, then each group's pick (another pick in a group swaps its
  // rows, leaving the rest as edited). Fitted dates and an untouched Location follow the pick; while Location follows,
  // every syllabus row's own room is placed against it again, so a row in another room keeps that room.
  function pick(index: number) {
    if (!state || !choice) return;
    const picked = choice.sections[index];
    const key = groupKey(picked);
    const picks = { ...choice.picks, [key]: index };
    const meetings = state.patterns.filter((p) => p.kind === 'meeting' && !isFresh(p));
    const untouched = autoLocation(choice);
    const room = pickedSections(choice.sections, picks).flatMap((s) => s.meetings).find((m) => m.location)?.location ?? choice.baseRoom;
    const location = untouched ? room : state.location;
    const place = placeRoom(location);
    const rows = [
      ...meetings.filter((p) => p.section === undefined).map((p) => (untouched ? place(p) : p)),
      ...groupsOf(choice.sections).flatMap((g) => (g === key
        ? picked.meetings.map(toPattern('meeting', key)).map(place)
        : meetings.filter((p) => p.section === g).map((p) => (untouched ? place(p) : p)))),
    ];
    set({ patterns: [...rows, ...state.patterns.filter((p) => p.kind !== 'meeting')], location, ...refit(rows, state.semesterId, openSections(choice.sections, picks)) });
    setChoice({ ...choice, picks, autoLocation: untouched ? room : choice.autoLocation });
    if (!pickMessage(choice.sections, picks)) setFill({ busy: false, text: filledText(choice.file) });
    if (badPattern === AT_PICKER) setError('');
  }

  // "None of these": every section becomes meeting rows (as if there were no sections) and the picker goes. An untouched
  // Location takes the draft's room, or else the first room among the sections.
  function pickNone() {
    if (!state || !choice) return;
    const untouched = autoLocation(choice);
    const location = untouched ? choice.baseRoom || (choice.sections.flatMap((s) => s.meetings).find((m) => m.location)?.location ?? '') : state.location;
    const place = placeRoom(location);
    const rows = [
      ...state.patterns.filter((p) => p.kind === 'meeting' && p.section === undefined && !isFresh(p)).map((p) => (untouched ? place(p) : p)),
      ...choice.sections.flatMap((s) => s.meetings.map(toPattern('meeting')).map(place)),
    ];
    set({ patterns: [...rows, ...state.patterns.filter((p) => p.kind !== 'meeting')], location, ...refit(rows, state.semesterId, []) });
    setChoice(null);
    setFill({ busy: false, text: filledText(choice.file) });
    if (badPattern === AT_PICKER) setError('');
  }

  // The sections of the groups not answered yet: any of them may still be the student's, so fitted dates count their weekdays.
  const openSections = (sections: ClassSection[], picks: Picks) => sections.filter((s) => picks[groupKey(s)] === undefined);

  // The fitted first/last meeting, fitted again to the semester and the weekdays still possible: the meeting rows and
  // the open sections (every section before a pick).
  function refit(rows: Pattern[], semesterId: string, open: ClassSection[]): Partial<State> {
    const sem = semesters.find((s) => s.id === semesterId);
    if (!sem || !(fitted.start || fitted.end)) return {};
    const weekdays = [...rows.filter((p) => p.kind === 'meeting').flatMap((p) => p.weekdays), ...open.flatMap((s) => s.meetings.flatMap((m) => m.weekdays))];
    const f = fitDates(sem.start_date, sem.end_date, weekdays);
    return { ...(fitted.start && { startDate: f.startDate }), ...(fitted.end && { endDate: f.endDate }) };
  }

  // Another semester re-fits the dates the draft fitted (and nobody edited) to it.
  const setSemester = (semesterId: string) => set({ semesterId, ...refit(state.patterns, semesterId, choice ? openSections(choice.sections, choice.picks) : []) });

  // An edited date is the student's, so a later pick or semester leaves it alone.
  const setDate = (patch: Partial<State>, which: 'start' | 'end') => {
    set(patch);
    if (fitted[which]) setFitted({ ...fitted, [which]: false });
  };

  // The section line names only the picks whose meeting rows are still there (a removed pick isn't the student's after all).
  const keptPicks = (c: SectionChoice): Picks => Object.fromEntries(Object.entries(c.picks).filter(([g]) => state.patterns.some((p) => p.kind === 'meeting' && p.section === g)));

  // The draft becomes the class's syllabus; its exams and due dates are read into the review list in the background
  // (only the picked section's, where the syllabus gives them per section).
  async function attachSyllabus(classId: string, from: string, section: string) {
    const parts = from.split('/');
    const to = `${parts[0]}/${classId}/${parts[parts.length - 1]}`;
    const moved = await supabase.storage.from('syllabi').move(from, to);
    if (moved.error) return console.error(moved.error);
    await supabase.from('classes').update({ syllabus_path: to }).eq('id', classId);
    void api('/api/syllabus', { classId, path: to, ...(section && { section }) }).then(() => notifyDataChanged(), (err) => console.error(err));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!state) return;
    if (choice && pickMessage(choice.sections, choice.picks)) return fail(pickMessage(choice.sections, choice.picks), AT_PICKER);
    const bad = state.patterns.findIndex((p) => !isBlank(p) && (!p.weekdays.length || p.end_time <= p.start_time));
    if (bad >= 0) return fail(state.patterns[bad].weekdays.length ? 'The end time has to be after the start time.' : 'Pick at least one day.', bad);
    if (state.endDate < state.startDate) return fail('The last meeting can’t be before the first meeting.');
    setBusy(true);
    setError('');
    setBadPattern(-1);
    const row = {
      semester_id: state.semesterId, name: state.name.trim(), teacher: state.teacher.trim() || null, teacher_email: state.teacherEmail.trim() || null,
      teacher_phone: state.teacherPhone.trim() || null, location: state.location.trim() || null, color: state.color,
      start_date: state.startDate, end_date: state.endDate,
    };
    const saved = id
      ? await supabase.from('classes').update(row).eq('id', id).select('id').single()
      : await supabase.from('classes').insert(row).select('id').single();
    if (saved.error) {
      console.error(saved.error);
      return fail('Couldn’t save the class. Check your connection and try again.');
    }
    const classId = saved.data.id;
    // Insert the new patterns before deleting the old ones, so a failure never leaves the class without its schedule.
    const inserted = await supabase.from('class_patterns').insert(
      state.patterns.filter((p) => !isBlank(p)).map((p) => ({ class_id: classId, kind: p.kind, weekdays: p.weekdays, start_time: p.start_time, end_time: p.end_time, location: p.location.trim() || null })),
    );
    if (inserted.error) {
      console.error(inserted.error);
      return fail('Couldn’t save the meeting times. Check your connection and try again.');
    }
    if (oldPatternIds.length) await supabase.from('class_patterns').delete().in('id', oldPatternIds);
    if (draftPath) await attachSyllabus(classId, draftPath, choice ? sectionLine(choice.sections, keptPicks(choice)) : '');
    setBusy(false);
    notifyDataChanged();
    allowLeave();
    navigate(`/classes/${classId}`);
  }

  async function remove() {
    if (!id || !confirm('Delete this class and all its coursework?')) return;
    const { error } = await supabase.from('classes').delete().eq('id', id);
    if (error) return fail('Couldn’t delete the class. Check your connection and try again.');
    notifyDataChanged();
    allowLeave();
    navigate('/classes');
  }

  const errorText = <p ref={errorRef} id="class-form-error" className="error" role="alert" tabIndex={-1}>{error}</p>;

  // Meetings keep at least one time; office hours can all be removed (the group then folds back to its chip).
  const patternRows = (kind: Pattern['kind']) =>
    state.patterns.map((p, i) => {
      if (p.kind !== kind) return null;
      const title = `${kind === 'meeting' ? 'Meeting' : 'Office hours'} ${state.patterns.slice(0, i + 1).filter((q) => q.kind === kind).length}`;
      // The message goes away once this time is fixed.
      const bad = !!error && badPattern === i && (!p.weekdays.length || p.end_time <= p.start_time);
      const badTime = bad && p.end_time <= p.start_time;
      return (
        <div key={i} className={`pattern${bad && !p.weekdays.length ? ' no-days' : ''}`} role="group" aria-label={title} aria-describedby={bad ? 'class-form-error' : undefined}>
          {count(kind) > 1 && <h3 className="pattern-title">{title}</h3>}
          <WeekdayPicker value={p.weekdays} onChange={(weekdays) => setPattern(i, { weekdays })} />
          <div className="two">
            <label>From<input type="time" required value={p.start_time} onChange={(e) => setPattern(i, { start_time: e.target.value })} /></label>
            <label>To<input type="time" required value={p.end_time} aria-invalid={badTime || undefined} aria-describedby={badTime ? 'class-form-error' : undefined} onChange={(e) => setPattern(i, { end_time: e.target.value })} /></label>
          </div>
          {bad && errorText}
          {kind === 'office_hours' && (p.showRoom || p.location) && (
            <label>Location<input autoFocus={p.showRoom && !p.location} value={p.location} onChange={(e) => setPattern(i, { location: e.target.value })} /></label>
          )}
          {(kind === 'office_hours' || count('meeting') > 1) && (
            <div className="add-chips">
              {kind === 'office_hours' && !p.showRoom && !p.location && (
                <button type="button" className="add-chip" onClick={() => setPattern(i, { showRoom: true })}>
                  <Icon name="plus" size={16} /><span className="sr-only">Add </span>Location
                </button>
              )}
              <span className="spacer" />
              <button type="button" className="text-button danger" onClick={() => (set({ patterns: state.patterns.filter((_, j) => j !== i) }), setError(''))}>{p.kind === 'meeting' ? 'Remove this time' : 'Remove these hours'}</button>
            </div>
          )}
        </div>
      );
    });

  return (
    <form ref={formRef} className={`form page${revealed ? ' revealed' : ''}`} onSubmit={submit}>
      {formBar}
      {!id && (
        <>
          <label className="syllabus-drop" aria-busy={fill.busy} onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void fillFromSyllabus(e.dataTransfer.files[0], state.semesterId))}>
            {fill.busy ? <ReadingPage /> : <span className="syllabus-drop-icon"><Icon name="up" size={22} /></span>}
            <span>
              <strong>{fill.busy ? 'Reading the syllabus…' : draftPath ? 'Use a different syllabus' : 'Fill in from the syllabus'}</strong>
              <span className="small muted">Drop the PDF here or choose it: name, times, location, dates, professor, office hours and a color fill in.</span>
            </span>
            <input type="file" className="sr-only" accept="application/pdf" disabled={fill.busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void fillFromSyllabus(f, state.semesterId); }} />
          </label>
          {fill.text && <p role="status" className="small muted syllabus-drop-status">{fill.text}</p>}
        </>
      )}
      <label>Name<input required autoFocus={!id} placeholder="Biology 101" value={state.name} onChange={(e) => set({ name: e.target.value })} /></label>
      <div className="label">
        Color
        <ColorPicker value={state.color} onChange={(color) => set({ color: color ?? '#2563eb' })} saved={colors} onSave={saveColor} />
      </div>
      {semesters.length > 1 && (
        <label>
          Semester
          <select value={state.semesterId} onChange={(e) => setSemester(e.target.value)}>
            {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}
      <div className="two">
        <label>First meeting<input type="date" required value={state.startDate} onChange={(e) => setDate({ startDate: e.target.value }, 'start')} /></label>
        <label>Last meeting<input type="date" required min={state.startDate} value={state.endDate} onChange={(e) => setDate({ endDate: e.target.value }, 'end')} /></label>
      </div>
      <label>Location<input placeholder="Building and room" value={state.location} onChange={(e) => set({ location: e.target.value })} /></label>

      <div className="group">
        <h2 className="group-title">Weekly meetings</h2>
        {choice && <SectionPicker sections={choice.sections} picks={choice.picks} onPick={pick} onNone={pickNone} error={error && badPattern === AT_PICKER ? errorText : undefined} />}
        {patternRows('meeting')}
        <div className="add-chips">
          <button type="button" className="add-chip" onClick={() => addPattern('meeting')}><Icon name="plus" size={16} />Add meeting time</button>
        </div>
      </div>

      {showTeacher && (
        <div className="group">
          <h2 className="group-title">Teacher</h2>
          <label>Name<input aria-label="Teacher’s name" autoFocus={teacherOpen && !state.teacher} value={state.teacher} onChange={(e) => set({ teacher: e.target.value })} /></label>
          <label>Email<input type="email" spellCheck={false} value={state.teacherEmail} onChange={(e) => set({ teacherEmail: e.target.value })} /></label>
        </div>
      )}

      {showOfficeHours && (
        <div className="group">
          <h2 className="group-title">Office hours</h2>
          {patternRows('office_hours')}
          <div className="add-chips">
            <button type="button" className="add-chip" onClick={() => addPattern('office_hours')}><Icon name="plus" size={16} />Add office hours</button>
          </div>
        </div>
      )}

      {(!showTeacher || !showOfficeHours) && (
        <div className="add-chips">
          {!showTeacher && <button type="button" className="add-chip" onClick={() => setTeacherOpen(true)}><Icon name="plus" size={16} /><span className="sr-only">Add </span>Teacher</button>}
          {!showOfficeHours && <button type="button" className="add-chip" onClick={() => addPattern('office_hours')}><Icon name="plus" size={16} /><span className="sr-only">Add </span>Office hours</button>}
        </div>
      )}

      {error && badPattern === -1 && errorText}
      {id && (
        <div className="danger-zone">
          <button type="button" className="text-button danger" onClick={remove}><Icon name="eraser" size={18} />Delete class</button>
        </div>
      )}
    </form>
  );
}
