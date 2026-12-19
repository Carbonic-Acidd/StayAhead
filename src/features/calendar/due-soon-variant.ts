/**
 * Which Due soon layout to draw (a design trial; see previews/ on the PR that added it):
 *   days      sections per day (Overdue, Today, Tomorrow, …), each its own card; time on the right
 *   ledger    one card with a date stamp down the left, like a planner page
 *   countdown one flat list led by a "how long left" badge in the class's color
 * Change DEFAULT to switch for everyone; `?due=ledger` (or days / countdown) in the URL tries one on this device
 * until another is picked, `?due=` clears it.
 */
export const DUE_VARIANTS = ['days', 'ledger', 'countdown'] as const;
export type DueVariant = (typeof DUE_VARIANTS)[number];
export const DEFAULT_DUE_VARIANT: DueVariant = 'ledger';
const KEY = 'penciled-due-variant';

const isVariant = (v: string | null): v is DueVariant => DUE_VARIANTS.includes(v as DueVariant);

export function pickDueVariant(search: string, stored: string | null): { variant: DueVariant; store?: string | null } {
  const asked = new URLSearchParams(search).get('due');
  if (asked !== null) return { variant: isVariant(asked) ? asked : DEFAULT_DUE_VARIANT, store: isVariant(asked) ? asked : null };
  return { variant: isVariant(stored) ? stored : DEFAULT_DUE_VARIANT };
}

/** The variant for this page load, remembering a `?due=` choice on the device (storage can be missing or blocked). */
export function dueVariant(): DueVariant {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(KEY);
  } catch { /* private mode: the default */ }
  const { variant, store } = pickDueVariant(location.search, stored);
  if (store !== undefined) {
    try {
      if (store) localStorage.setItem(KEY, store);
      else localStorage.removeItem(KEY);
    } catch { /* not remembered */ }
  }
  return variant;
}
