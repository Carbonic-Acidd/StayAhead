import { describe, expect, it } from 'vitest';
import { zonedToUtc } from '../../../shared/time';
import { dueDayLabel, dueIn, dueWhen, groupDue } from './due-groups';
import { DEFAULT_DUE_VARIANT, pickDueVariant } from './due-soon-variant';

const TZ = 'America/New_York';
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const TODAY = '2026-12-17'; // a Thursday
const NOW = at(TODAY, '14:00');
const item = (id: string, date: string, time: string) => ({ id, due_at: at(date, time).toISOString() });

describe('groupDue', () => {
  it('puts overdue first (today’s earlier work too), then one section per day in order', () => {
    const items = [
      item('old', '2026-12-15', '23:59'),
      item('noon', TODAY, '12:00'),
      item('tonight', TODAY, '23:59'),
      item('fri-a', '2026-12-18', '09:00'),
      item('fri-b', '2026-12-18', '23:59'),
      item('mon', '2026-12-21', '10:30'),
      item('next-thu', '2026-12-24', '23:59'),
    ];
    const groups = groupDue(items, TODAY, TZ, NOW);
    expect(groups.map((g) => [g.label, g.date, g.items.map((i) => i.id)])).toEqual([
      ['Overdue', null, ['old', 'noon']],
      ['Today', 'Dec 17', ['tonight']],
      ['Tomorrow', 'Dec 18', ['fri-a', 'fri-b']],
      ['Monday', 'Dec 21', ['mon']],
      ['Dec 24', 'Dec 24', ['next-thu']],
    ]);
  });
  it('groups by the user’s day, not UTC’s: 11:59pm in New York is the next day in UTC', () => {
    const groups = groupDue([item('late-night', '2026-12-18', '23:59')], TODAY, TZ, NOW);
    expect(groups[0].key).toBe('2026-12-18');
  });
  it('has no Overdue section when nothing is late, and nothing at all for no items', () => {
    expect(groupDue([item('a', '2026-12-18', '09:00')], TODAY, TZ, NOW).map((g) => g.key)).toEqual(['2026-12-18']);
    expect(groupDue([], TODAY, TZ, NOW)).toEqual([]);
  });
});

describe('dueDayLabel', () => {
  it('reads Today, Tomorrow, the weekday within six days, then the date', () => {
    expect(['2026-12-17', '2026-12-18', '2026-12-23', '2026-12-24'].map((d) => dueDayLabel(d, TODAY))).toEqual(['Today', 'Tomorrow', 'Wednesday', 'Dec 24']);
  });
});

describe('dueIn', () => {
  it('counts minutes and hours today, calendar days after, Late before now', () => {
    expect(dueIn(at(TODAY, '14:40'), NOW, TZ)).toBe('40m');
    expect(dueIn(at(TODAY, '14:00:30'), NOW, TZ)).toBe('1m');
    expect(dueIn(at(TODAY, '23:59'), NOW, TZ)).toBe('9h');
    expect(dueIn(at('2026-12-18', '09:00'), NOW, TZ)).toBe('1d'); // 19 hours away, but tomorrow
    expect(dueIn(at('2026-12-21', '10:30'), NOW, TZ)).toBe('4d');
    expect(dueIn(at(TODAY, '13:59'), NOW, TZ)).toBe('Late');
  });
  it('counts days across the daylight-saving change (Nov 1, 2026)', () => {
    expect(dueIn(at('2026-11-02', '09:00'), at('2026-10-31', '22:00'), TZ)).toBe('2d');
  });
});

describe('dueWhen', () => {
  it('shows only the time under a day heading, the day too without one, and the date when overdue', () => {
    expect(dueWhen(at('2026-12-18', '23:59'), TODAY, TZ, NOW, false)).toBe('11:59pm');
    expect(dueWhen(at(TODAY, '23:59'), TODAY, TZ, NOW, true)).toBe('Today, 11:59pm');
    expect(dueWhen(at('2026-12-18', '09:00'), TODAY, TZ, NOW, true)).toBe('Tomorrow, 9am');
    expect(dueWhen(at('2026-12-21', '10:30'), TODAY, TZ, NOW, true)).toBe('Mon, 10:30am');
    expect(dueWhen(at('2026-12-15', '23:59'), TODAY, TZ, NOW, true)).toBe('Dec 15');
    expect(dueWhen(at(TODAY, '09:00'), TODAY, TZ, NOW, false)).toBe('9am'); // missed this morning: the time, not today's date
  });
});

describe('pickDueVariant', () => {
  it('uses ?due= and remembers it, clears it with an empty or unknown value, else the stored or default one', () => {
    expect(pickDueVariant('?view=month&due=ledger', null)).toEqual({ variant: 'ledger', store: 'ledger' });
    expect(pickDueVariant('?due=', 'ledger')).toEqual({ variant: DEFAULT_DUE_VARIANT, store: null });
    expect(pickDueVariant('?due=fancy', 'ledger')).toEqual({ variant: DEFAULT_DUE_VARIANT, store: null });
    expect(pickDueVariant('?view=week', 'countdown')).toEqual({ variant: 'countdown' });
    expect(pickDueVariant('', 'junk')).toEqual({ variant: DEFAULT_DUE_VARIANT });
  });
});
