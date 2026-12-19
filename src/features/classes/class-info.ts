import { addDays, daysBetween, utcToZoned, weekdayOf } from '../../../shared/time';
import { formatDate, formatWallTime, WEEKDAY_NAMES } from '../../lib/format';

export { splitName } from '../../lib/class-name';

type Meeting = { kind: string; weekdays: number[]; start_time: string; location: string | null };

/**
 * The class's next meeting at or after `now` (date and wall time in the class's timezone), within its first and
 * last meeting dates. Null when it has no weekly meetings or they've all passed.
 */
export function nextMeeting(
  cls: { start_date: string; end_date: string; location: string | null; class_patterns: Meeting[] },
  now: { date: string; time: string },
): { date: string; time: string; location: string | null } | null {
  const meetings = cls.class_patterns.filter((p) => p.kind === 'meeting');
  const from = cls.start_date > now.date ? cls.start_date : now.date;
  for (let i = 0; i < 7; i++) {
    const date = addDays(from, i);
    if (date > cls.end_date) return null;
    const today = date === now.date;
    const next = meetings
      .filter((p) => p.weekdays.includes(weekdayOf(date)) && (!today || p.start_time.slice(0, 5) > now.time))
      .sort((a, b) => a.start_time.localeCompare(b.start_time))[0];
    if (next) return { date, time: next.start_time, location: next.location ?? cls.location };
  }
  return null;
}

/** "Today", "Tomorrow", "Thu" within the week ahead, else "Feb 23". */
export function dayLabel(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1 && days < 7) return WEEKDAY_NAMES[weekdayOf(date)];
  return formatDate(date, { month: 'short', day: 'numeric' });
}

/** "Today 4:35pm", "Thu 11:45am", "Jan 12 8am". */
export const meetingLabel = (m: { date: string; time: string }, today: string) => `${dayLabel(m.date, today)} ${formatWallTime(m.time)}`;

/** A due time's local date and wall time. */
export const localDue = (dueAt: string, tz: string) => utcToZoned(new Date(dueAt), tz);
