import { addDays, daysBetween, utcToZoned } from '../../../shared/time';
import { formatDate, formatTime } from '../../lib/format';

/** One Due soon section: everything overdue, or one day's work. */
export type DueGroup<T> = { key: string; label: string; date: string | null; items: T[] };

/**
 * Due soon's sections, in order: "Overdue" (anything due before now, today's earlier work included), then one per day
 * ("Today", "Tomorrow", the weekday within the week ahead, else "Dec 28"). `date` is the day's short date ("Dec 21"),
 * null for Overdue. Items keep their order (the query sorts by due time).
 */
export function groupDue<T extends { due_at: string }>(items: T[], today: string, tz: string, now: Date): DueGroup<T>[] {
  const groups: DueGroup<T>[] = [];
  const late = items.filter((i) => new Date(i.due_at) < now);
  if (late.length) groups.push({ key: 'overdue', label: 'Overdue', date: null, items: late });
  for (const item of items) {
    if (new Date(item.due_at) < now) continue;
    const day = utcToZoned(new Date(item.due_at), tz).date;
    const last = groups[groups.length - 1];
    if (last?.key === day) last.items.push(item);
    else groups.push({ key: day, label: dueDayLabel(day, today), date: formatDate(day, { month: 'short', day: 'numeric' }), items: [item] });
  }
  return groups;
}

/** "Today", "Tomorrow", "Monday" within the week ahead, else "Dec 28". */
export function dueDayLabel(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1 && days < 7) return formatDate(date, { weekday: 'long' });
  return formatDate(date, { month: 'short', day: 'numeric' });
}

/**
 * How long until it's due, as a short badge: "Late", "40m", "5h" inside a day, else calendar days ("1d" is tomorrow,
 * however many hours away). Always at least "1m" for something not yet due.
 */
export function dueIn(due: Date, now: Date, tz: string): string {
  const ms = due.getTime() - now.getTime();
  if (ms < 0) return 'Late';
  const today = utcToZoned(now, tz).date;
  const day = utcToZoned(due, tz).date;
  if (day !== today) return `${daysBetween(today, day)}d`;
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`;
}

/**
 * The when line for a row: the time, with the day too where no day heading sits above it. Overdue rows show just the
 * date they were due ("Dec 15"), or the time if that was earlier today: their section, stamp or badge already says late.
 */
export function dueWhen(due: Date, today: string, tz: string, now: Date, withDay: boolean): string {
  const day = utcToZoned(due, tz).date;
  if (due < now) return day === today ? formatTime(due, tz) : formatDate(day, { month: 'short', day: 'numeric' });
  if (!withDay) return formatTime(due, tz);
  const label = day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : formatDate(day, daysBetween(today, day) < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' });
  return `${label}, ${formatTime(due, tz)}`;
}
