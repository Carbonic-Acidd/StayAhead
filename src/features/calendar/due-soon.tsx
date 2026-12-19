import { useCallback, useState, type CSSProperties } from 'react';
import type { Tables } from '../../../shared/database.types';
import { addDays, todayIn, utcToZoned, zonedToUtc } from '../../../shared/time';
import { useCached } from '../../lib/cache';
import { useHiddenItems } from '../../lib/data-events';
import { splitName } from '../../lib/class-name';
import { formatDate } from '../../lib/format';
import { navigate } from '../../lib/router';
import { supabase } from '../../lib/supabase';
import { useProfile } from '../../lib/use-profile';
import { DEFAULT_COLOR } from './build-items';
import { dueIn, dueWhen, groupDue } from './due-groups';
import { dueVariant } from './due-soon-variant';

type Due = Tables<'coursework'> & { classes: { name: string; color: string } | null };
const OVERDUE_DAYS = 14;
const AHEAD_DAYS = 7;
const KIND_LABEL: Record<string, string> = { assignment: 'Assignment', quiz: 'Quiz', exam: 'Exam', project: 'Project' };

/**
 * What's due: unfinished coursework from the last two weeks (overdue) through the next seven days.
 * Phone home screen above the agenda; laptop sidebar. Each row: the title, its class code and type, and when; the
 * layout (sections per day, a ledger, or countdown badges) comes from due-soon-variant.ts. Tapping a row opens it, where Mark done is; anything marked
 * done anywhere leaves the list, and comes back if it's marked not done (every change calls notifyDataChanged).
 */
export function DueSoon({ variant }: { variant: 'home' | 'side' }) {
  const [layout] = useState(dueVariant);
  const tz = useProfile()?.timezone;
  const today = tz && todayIn(tz);
  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('coursework')
      .select('*, classes(name, color)')
      .eq('is_completed', false)
      .gte('due_at', zonedToUtc(addDays(today!, -OVERDUE_DAYS), '00:00', tz!).toISOString())
      .lt('due_at', zonedToUtc(addDays(today!, AHEAD_DAYS + 1), '00:00', tz!).toISOString())
      .order('due_at');
    if (error) throw error;
    return data as Due[];
  }, [tz, today]);
  // Shared cache, saved on the device for offline. One key whatever the day, so opening offline the next morning
  // still finds the list; it's narrowed to today's window here (and refetched once the app is back online).
  const loaded = useCached(tz ? `due-soon:${tz}` : null, load, { keep: 1 }).data;
  const gone = useHiddenItems();
  const from = tz && zonedToUtc(addDays(today!, -OVERDUE_DAYS), '00:00', tz).toISOString();
  const until = tz && zonedToUtc(addDays(today!, AHEAD_DAYS + 1), '00:00', tz).toISOString();
  const items = loaded && loaded.filter((i) => !gone.has(i.id) && new Date(i.due_at).toISOString() >= from! && new Date(i.due_at).toISOString() < until!);

  if (!tz || !today || !items) return null;
  const now = new Date();
  const overdue = items.filter((i) => new Date(i.due_at) < now).length;
  // Countdown is one flat list; days and ledger split it into Overdue and one section per day.
  const groups = layout === 'countdown' ? [{ key: 'all', label: '', date: null, items }] : groupDue(items, today, tz, now);

  return (
    <section className={`due due-${variant} due-v-${layout}`} aria-label="Due soon" data-settle>
      <h2 className="due-title">
        Due soon
        {overdue > 0 && <span className="due-overdue">{overdue} overdue</span>}
      </h2>
      {!items.length && <p className="due-empty">Nothing due in the next 7 days.</p>}
      {items.length > 0 && <ul className="due-list">
        {groups.map((g) => (
          <li key={g.key} className={`due-group${g.key === 'overdue' ? ' late' : ''}`}>
            {layout === 'days' && (
              <h3 className="due-day">{g.label}{g.date && g.label !== g.date && <span className="due-date">{g.date}</span>}</h3>
            )}
            {layout === 'ledger' && (
              // The stamp: weekday over the day number, or "Late" for everything overdue.
              <h3 className="due-stamp" aria-label={g.key === 'overdue' ? 'Overdue' : `${g.label}${g.date && g.label !== g.date ? `, ${g.date}` : ''}`}>
                {g.key === 'overdue'
                  ? <span className="due-stamp-day">Late</span>
                  : <><span className="due-stamp-day">{g.label === 'Today' ? 'Today' : formatDate(g.key, { weekday: 'short' })}</span><span className="due-stamp-num">{Number(g.key.slice(8))}</span></>}
              </h3>
            )}
            <ul className="due-rows">
              {g.items.map((i) => {
                const due = new Date(i.due_at);
                const late = due < now;
                const day = utcToZoned(due, tz).date;
                const code = i.classes && (splitName(i.classes.name).code ?? i.classes.name);
                return (
                  <li key={i.id} data-item-id={i.id} style={{ '--c': i.classes?.color ?? DEFAULT_COLOR } as CSSProperties}>
                    <button type="button" className="due-open" onClick={() => openDue(day, i.id)}>
                      {layout === 'countdown' && <span className={`due-in${late ? ' late' : ''}`}>{dueIn(due, now, tz)}</span>}
                      <span className="due-text">
                        <span className="due-name">{i.title}</span>
                        <span className="due-meta">{[code, KIND_LABEL[i.kind]].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className={`due-when${late ? ' late' : ''}`}>
                        {dueWhen(due, today, tz, now, layout === 'countdown')}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>}
    </section>
  );
}

/** Open the item over the view you are in (month from other pages), moved to its date so you keep your place. */
function openDue(date: string, id: string) {
  const view = location.pathname === '/' ? new URLSearchParams(location.search).get('view') ?? 'month' : 'month';
  navigate(`/?view=${view}&date=${date}&open=coursework:${id}`);
}
