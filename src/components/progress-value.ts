/** Pure rules for the project progress control (0–100%) on the item sheets. */

/** Which progress control the sheets show. The default is the recommended one; `?progress=` tries another on one device. */
export type ProgressVariant = 'notches' | 'slider' | 'stepper';
export const PROGRESS_VARIANTS: readonly ProgressVariant[] = ['notches', 'slider', 'stepper'];
export const DEFAULT_PROGRESS_VARIANT: ProgressVariant = 'notches';
const STORAGE_KEY = 'penciled:progress-variant';

/** Reads `?progress=notches|slider|stepper` (remembered on the device; `?progress=` clears it), else the default. */
export function progressVariant(search = globalThis.location?.search ?? '', storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = safeStorage()): ProgressVariant {
  const asked = new URLSearchParams(search).get('progress');
  try {
    if (asked !== null) {
      if (isVariant(asked)) storage?.setItem(STORAGE_KEY, asked);
      else storage?.removeItem(STORAGE_KEY);
    }
    const saved = asked !== null ? asked : storage?.getItem(STORAGE_KEY);
    return isVariant(saved) ? saved : DEFAULT_PROGRESS_VARIANT;
  } catch {
    return isVariant(asked) ? asked : DEFAULT_PROGRESS_VARIANT;
  }
}

function isVariant(v: unknown): v is ProgressVariant {
  return typeof v === 'string' && (PROGRESS_VARIANTS as readonly string[]).includes(v);
}

function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** A whole percentage, 0–100. Anything that isn't a number counts as 0. */
export function clampProgress(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0;
}

/**
 * Notches: ten cells of 10%. Tapping a cell fills the bar up to it; tapping the cell that already ends the bar
 * steps back one, so a single tap can still reach 0 (tap the first cell at 10%).
 */
export function notchValue(current: number, cell: number): number {
  const to = clampProgress((cell + 1) * 10);
  return to === roundUpToTen(current) ? to - 10 : to;
}

/** The notch a value fills up to: 45% shows five cells, so tapping the fifth steps back to 40. */
function roundUpToTen(n: number): number {
  return Math.ceil(clampProgress(n) / 10) * 10;
}

/** Stepper: ± 10, snapping an odd value (45) to the next ten in that direction (50 or 40). */
export function stepValue(current: number, direction: 1 | -1): number {
  const c = clampProgress(current);
  const next = direction > 0 ? Math.floor(c / 10) * 10 + 10 : Math.ceil(c / 10) * 10 - 10;
  return clampProgress(next);
}

/** What the control says: "Not started", "40%" or "Finished". */
export function progressLabel(n: number): string {
  const v = clampProgress(n);
  return v === 0 ? 'Not started' : v === 100 ? 'Finished' : `${v}%`;
}
