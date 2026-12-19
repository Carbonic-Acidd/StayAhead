import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { addDays, todayIn, utcToZoned } from '../../../shared/time';
import { Icon } from '../../components/icon';
import { Menu } from '../../components/menu';
import { Squiggle } from '../../components/squiggle';
import { Toast } from '../../components/toast';
import { useCached } from '../../lib/cache';
import { notifyDataChanged, useHiddenItems } from '../../lib/data-events';
import { formatDate, formatTime } from '../../lib/format';
import { isOnline, OFFLINE_EDIT } from '../../lib/online';
import { markRecent } from '../../lib/recent';
import { Link, navigate, useSearchParams } from '../../lib/router';
import { supabase } from '../../lib/supabase';
import { useMediaQuery, WIDE } from '../../lib/use-media-query';
import { updateProfile, useProfile } from '../../lib/use-profile';
import { moveItem, setCompleted } from './actions';
import { buildItems, groupByDate, ITEM_TYPES, type CalendarItem } from './build-items';
import { DueSoon } from './due-soon';
import { HourGrid } from './hour-grid';
import { ItemPopup } from './item-popup';
import { Agenda } from './list-view';
import { MonthView } from './month-view';
import { rangeTitle, step, visibleRange, type View } from './range';
import { useTurn } from './turn';
import { useCalendarData } from './use-calendar-data';

const TYPE_LABELS: Record<string, string> = { class: 'Classes', assignment: 'Assignments', quiz: 'Quizzes', exam: 'Exams', project: 'Projects', event: 'Events' };
/** Days of agenda under the phone month grid, starting at the selected day. */
const AGENDA_DAYS = 7;

/** Classes in any semester: none at all means first run, and the calendar points to the Classes page. */
async function countClasses(): Promise<number> {
  const { count, error } = await supabase.from('classes').select('id', { count: 'exact', head: true });
  if (error) throw error;
  return count ?? 0;
}

export function CalendarPage({ tools }: { tools?: ReactNode }) {
  const profile = useProfile();
  const tz = profile?.timezone ?? 'America/New_York';
  const params = useSearchParams();
  const wide = useMediaQuery(WIDE);
  // Same width where the week agenda used to become 7 columns.
  const hourGrid = useMediaQuery('(min-width: 1000px)');
  const today = todayIn(tz);
  const view = (['month', 'week', 'day'].includes(params.get('view') ?? '') ? params.get('view') : 'month') as View;
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : today;
  const { from, to } = visibleRange(view, anchor);
  const { data, error } = useCalendarData(from, to, profile?.timezone);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => Promise<void> } | null>(null);
  // Done / not done shows on the item itself; screen readers hear it here instead of in a toast.
  const [said, setSaid] = useState('');
  const openParam = params.get('open');
  // Notification and toast links open an item with ?open=<item key>.
  useEffect(() => setSelectedKey(openParam), [openParam]);
  const hidden = useMemo(() => profile?.hidden_types ?? [], [profile?.hidden_types]);
  // First run: no classes at all (any semester), so the calendar points to the Classes page.
  const classCount = useCached('class-count', countClasses, { keep: 1 }).data ?? null;
  const [spinning, setSpinning] = useState(false);

  // First load: the empty grid is sketched in (.sketching), then the items ink in once (.inking). Data already in the
  // cache (coming back to the calendar) is just there.
  const [loaded, setLoaded] = useState(!!data);
  const [inking, setInking] = useState(false);
  if (data && !loaded) {
    setLoaded(true);
    setInking(true);
  }
  useEffect(() => {
    if (!inking) return;
    const timer = setTimeout(() => setInking(false), 600);
    return () => clearTimeout(timer);
  }, [inking]);

  // Turning the calendar: the new grid and title come in from the way you went (turn.ts). Not on the first draw.
  const { pageRef, titleRef } = useTurn(view, anchor, !!profile);

  // An erased quick add leaves at once, before its delete is back from the server.
  const gone = useHiddenItems();
  const items = useMemo(() => (data ? buildItems(data, from, to, tz, hidden).filter((i) => !gone.has(i.itemId)) : []), [data, from, to, tz, hidden, gone]);
  const byDate = useMemo(() => groupByDate(items, from, to, tz), [items, from, to, tz]);
  const selected = items.find((i) => i.key === selectedKey) ?? null;

  const go = (v: View, d: string, replace = false) => navigate(`/?view=${v}&date=${d}`, replace);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => (touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY });
  const onTouchEnd = (e: TouchEvent) => {
    if (!touchStart.current) return;
    const dx = e.changedTouches[0].clientX - touchStart.current.x;
    const dy = e.changedTouches[0].clientY - touchStart.current.y;
    touchStart.current = null;
    // Mostly sideways only: a slightly slanted scroll must not change the month.
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) go(view, step(view, anchor, dx < 0 ? 1 : -1));
  };
  const showTypes = (hidden_types: string[]) => void updateProfile({ hidden_types }).catch((e: Error) => setToast({ text: isOnline() ? `Couldn’t save that. ${e.message}` : OFFLINE_EDIT }));
  const toggle = (type: string) => showTypes(hidden.includes(type) ? hidden.filter((t) => t !== type) : [...hidden, type]);
  const open = (i: CalendarItem) => setSelectedKey(i.key);
  const closeToast = useCallback(() => setToast(null), []);

  // Phone week list: bring today into view once per week shown, not on every reload.
  const scrolledWeek = useRef('');
  useEffect(() => {
    if (view !== 'week' || hourGrid || !data || scrolledWeek.current === from) return;
    scrolledWeek.current = from;
    document.querySelector('.agenda-day.is-today')?.scrollIntoView({ block: 'center' });
  }, [view, hourGrid, data, from]);

  // Laptop shortcuts: ←/→ change period, T today, M/W/D switch view.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // defaultPrevented: the phone month grid already used the arrow to move the day.
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || t.closest('input, textarea, select, [contenteditable], [role=dialog]')) return;
      const k = e.key.toLowerCase();
      const to = k === 'arrowleft' ? [view, step(view, anchor, -1)] : k === 'arrowright' ? [view, step(view, anchor, 1)]
        : k === 't' ? [view, today] : k === 'm' ? ['month', anchor] : k === 'w' ? ['week', anchor] : k === 'd' ? ['day', anchor] : null;
      if (!to) return;
      e.preventDefault();
      navigate(`/?view=${to[0]}&date=${to[1]}`, k === 'm' || k === 'w' || k === 'd');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, anchor, today]);

  function reloadAll() {
    notifyDataChanged();
    setSpinning(true);
    window.setTimeout(() => setSpinning(false), 700);
  }

  async function complete(item: CalendarItem, done: boolean) {
    if (!isOnline()) return setToast({ text: OFFLINE_EDIT });
    try {
      await setCompleted(item, done);
    } catch {
      return setToast({ text: `Couldn’t mark ${item.title} ${done ? 'done' : 'not done'}. Check your connection and try again.` });
    }
    // The pencil strikes it through when it redraws as done.
    if (done) markRecent('struck', item.key);
    // Every list (this calendar, Due soon, class pages) reloads, so a done item leaves Due soon and comes back when undone.
    notifyDataChanged();
    setSaid(`${done ? 'Marked done' : 'Marked not done'}: ${item.title}`);
  }
  async function move(item: CalendarItem, start: Date) {
    if (!isOnline()) return setToast({ text: OFFLINE_EDIT });
    try {
      await moveItem(item, start);
    } catch {
      notifyDataChanged();
      return setToast({ text: `Couldn’t move ${item.title}. Check your connection and try again.` });
    }
    notifyDataChanged();
    const day = formatDate(utcToZoned(start, tz).date, { weekday: 'short' });
    setToast({ text: `Moved to ${day} ${formatTime(start, tz)}`, undo: () => moveItem(item, item.coursework ? new Date(item.coursework.due_at) : item.startsAt, !!(item.event ?? item.coursework)?.is_edited) }); // an exam in a class slot is drawn at the slot, not its stored time
  }
  async function undoToast() {
    if (!toast?.undo) return;
    setToast(null);
    try {
      await toast.undo();
    } catch {
      setToast({ text: `Couldn’t undo. Check your connection and try again.` });
    }
    notifyDataChanged();
  }

  if (!profile) return <Squiggle />;
  const showsToday = today >= from && today <= to && (view !== 'month' || today.slice(0, 7) === anchor.slice(0, 7));
  const monthName = formatDate(`${anchor.slice(0, 7)}-01`, { month: 'long' });
  const title = view === 'month'
    ? <>{monthName} <span className="year">{anchor.slice(0, 4)}</span></>
    : rangeTitle(view, anchor);
  const agendaDays = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(anchor, i)).filter((d) => d <= to);
  const start = classCount === 0 && (
    <section className="card cal-start" aria-labelledby="cal-start-title">
      <h2 id="cal-start-title">Start with your classes</h2>
      <p>Add your semester and its classes once, and every meeting fills in here.</p>
      <Link to="/classes" className="btn primary">Add your semester</Link>
    </section>
  );

  return (
    <div ref={pageRef} className={`page wide${!data && !error ? ' sketching' : inking ? ' inking' : ''}`} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <header className="cal-head">
        <h1 ref={titleRef} className="cal-h1 display" aria-live="polite">{title}</h1>
        <div className="cal-nav">
          <div className="seg" role="group" aria-label="View">
            {(['month', 'week', 'day'] as View[]).map((v) => (
              <button key={v} type="button" aria-pressed={v === view} onClick={() => go(v, anchor, true)}>{v[0].toUpperCase() + v.slice(1)}</button>
            ))}
          </div>
          <span className="spacer" />
          {!showsToday && <button type="button" className="today-pill" onClick={() => go(view, today)}>Today</button>}
          <button type="button" className="icon-button" aria-label="Previous" onClick={() => go(view, step(view, anchor, -1))}><Icon name="left" /></button>
          <button type="button" className="icon-button" aria-label="Next" onClick={() => go(view, step(view, anchor, 1))}><Icon name="right" /></button>
        </div>
        <div className="cal-tools">
          <button type="button" className={`icon-button${spinning ? ' spinning' : ''}`} aria-label="Reload calendar" title="Reload calendar" onClick={reloadAll}><Icon name="sync" /></button>
          <Menu label="Show or hide types" button={<><Icon name="filter" />{hidden.length > 0 && <span className="menu-dot" />}</>}>
            {() => (
              <>
                <div className="menu-title">Show on calendar</div>
                {ITEM_TYPES.map((t) => (
                  <button key={t} type="button" aria-pressed={!hidden.includes(t)} className="check-row" onClick={() => toggle(t)}>
                    <span className="label-text">{TYPE_LABELS[t]}</span>
                    <span className="check-box">{!hidden.includes(t) && <Icon name="check" size={15} />}</span>
                  </button>
                ))}
              </>
            )}
          </Menu>
          {tools}
        </div>
      </header>
      {hidden.length > 0 && (
        <p className="hidden-note">
          Hiding {hidden.map((t) => TYPE_LABELS[t].toLowerCase()).join(', ')}
          <button type="button" className="text-button" onClick={() => showTypes([])}>Show all</button>
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {view === 'month' ? (
        wide ? (
          <>
            <MonthView from={from} to={to} month={anchor.slice(0, 7)} today={today} byDate={byDate} tz={tz} onOpen={open} onDay={(d) => go('day', d)} />
            {start}
          </>
        ) : (
          <>
            <MonthView compact from={from} to={to} month={anchor.slice(0, 7)} today={today} selected={anchor} byDate={byDate} tz={tz} onOpen={open} onDay={(d) => go('month', d, true)} />
            {start}
            <DueSoon variant="home" />
            <Agenda className="agenda" days={agendaDays} today={today} byDate={byDate} tz={tz} onOpen={open} onToggle={complete} onDay={(d) => go('day', d)} />
          </>
        )
      ) : hourGrid ? (
        <HourGrid
          days={view === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(from, i)) : [anchor]}
          today={today}
          byDate={byDate}
          tz={tz}
          onOpen={open}
          onMove={move}
          onDay={view === 'week' ? (d) => go('day', d) : undefined}
        />
      ) : (
        <Agenda
          className={view === 'week' ? 'week' : 'day-view'}
          days={view === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(from, i)) : [anchor]}
          today={today}
          byDate={byDate}
          tz={tz}
          onOpen={open}
          onToggle={complete}
          onDay={view === 'week' ? (d) => go('day', d) : undefined}
          relative={view !== 'week' || !wide}
          headings={view !== 'day'}
        />
      )}
      {selected && (
        <ItemPopup item={selected} tz={tz} onClose={() => setSelectedKey(null)} onChanged={notifyDataChanged} onComplete={(done) => complete(selected, done).then(() => setSelectedKey(null))} onUndoFailed={(text) => setToast({ text })} />
      )}
      <p className="sr-only" role="status">{said}</p>
      {toast && (
        <Toast onClose={closeToast} undo={toast.undo && undoToast}>
          <span>{toast.text}</span>
        </Toast>
      )}
    </div>
  );
}
