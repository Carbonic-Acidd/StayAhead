import { spring } from './spring';

const REDUCED = '(prefers-reduced-motion: reduce)';
// Lists whose height animates (data-settle: the agenda, Due soon, the Inbox), plus the hour grid and month grid.
const ROOTS = '[data-settle], .hg-cols, .month';
// What moves inside them. A tracked element inside another moves relative to it, so motions never add up twice.
const TRACK = '.agenda-heading, .agenda-item, .agenda-empty, .review-item, .due-title, .due-list, .due-list > li, .due-rows, .due-rows > li, .due-empty, .hg-block, .chip, .bar, .dot, .more-marks';
// Tracked boxes with a visible frame (border, background) whose own height follows the spring too.
const SIZED = '.due-list, .due-rows';
// Absolutely placed: they slide by left/top and resize by width/height, since a neighbour's lane can change.
const PLACED = '.hg-block';

type Snap = { root: HTMLElement; x: number; y: number; w: number; h: number; rx: number; ry: number; visible: boolean };
const running = new WeakMap<Element, Animation[]>();
const track = (el: Element, a: Animation) => {
  running.set(el, [...(running.get(el) ?? []), a]);
  return a;
};
const stop = (el: Element) => {
  running.get(el)?.forEach((a) => a.cancel());
  running.delete(el);
};

function snap(el: HTMLElement, root: HTMLElement): Snap {
  const parent = el.parentElement?.closest<HTMLElement>(TRACK);
  const frame = parent && root.contains(parent) ? parent : root;
  const r = el.getBoundingClientRect();
  const f = frame.getBoundingClientRect();
  const o = root.getBoundingClientRect();
  const placed = el.matches(PLACED);
  return {
    root,
    x: placed ? el.offsetLeft : r.left - f.left,
    y: placed ? el.offsetTop : r.top - f.top,
    w: placed ? el.offsetWidth : r.width,
    h: placed ? el.offsetHeight : r.height,
    rx: r.left - o.left,
    ry: r.top - o.top,
    visible: parseFloat(getComputedStyle(el).opacity) > 0.05,
  };
}

/**
 * Applies `change` (which must update the DOM before it returns, e.g. with flushSync) and animates everything it moved
 * as one motion on one spring, the way iOS animates a table's batch update: rows below slide up into the gap, lists
 * shrink or grow to their new height, what's new fades in, and what's gone (a now-empty Due soon card) fades out where
 * it was. Each thing starts from wherever it is on screen, so a change in the middle of another one just carries on.
 * With reduced motion it only applies the change.
 */
export function settle(change: () => void): void {
  if (matchMedia(REDUCED).matches) return change();
  const { easing, ms } = spring(0.45);

  // First: where everything is now, mid-animation included.
  const roots = [...document.querySelectorAll<HTMLElement>(ROOTS)].filter((r) => r.getClientRects().length > 0);
  const heights = new Map(roots.map((r) => [r, r.getBoundingClientRect().height]));
  const before = new Map<HTMLElement, Snap>();
  for (const root of roots) for (const el of root.querySelectorAll<HTMLElement>(TRACK)) if (!before.has(el)) before.set(el, snap(el, root));
  const quiet = new Set(document.querySelectorAll('.agenda-day.quiet'));
  // Copies of anything that may leave, made now while it's still in place (only what's showing: an erased item
  // has already gone; parts of a copy that were rubbed out stay invisible).
  const copies = new Map<HTMLElement, HTMLElement>();
  for (const [el, s] of before) {
    if (!s.visible || el.parentElement?.closest(TRACK)) continue;
    const ghost = el.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('data-item-id');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    const parts = [...el.querySelectorAll<HTMLElement>(TRACK)];
    ghost.querySelectorAll<HTMLElement>(TRACK).forEach((g, k) => {
      g.removeAttribute('data-item-id');
      if (!before.get(parts[k])?.visible) g.style.visibility = 'hidden';
    });
    Object.assign(ghost.style, { position: 'absolute', left: `${s.rx}px`, top: `${s.ry}px`, width: `${s.w}px`, height: `${s.h}px`, margin: '0', pointerEvents: 'none', transform: 'none' });
    copies.set(el, ghost);
  }

  for (const el of [...roots, ...before.keys()]) stop(el);
  change();

  // Last: where everything is now, and the motion between the two.
  for (const root of roots) {
    if (!root.isConnected || !root.matches('[data-settle]')) continue;
    const from = heights.get(root)!;
    const to = root.getBoundingClientRect().height;
    if (Math.abs(from - to) > 0.5) track(root, root.animate({ height: [`${from}px`, `${to}px`], overflow: ['hidden', 'hidden'] }, { duration: ms, easing }));
  }
  for (const [el, was] of before) {
    if (!el.isConnected) {
      // Gone: its copy fades out where it was.
      const ghost = copies.get(el);
      if (!ghost || !was.root.isConnected) continue;
      if (getComputedStyle(was.root).position === 'static') {
        was.root.style.position = 'relative';
        setTimeout(() => was.root.style.removeProperty('position'), ms);
      }
      was.root.append(ghost);
      ghost.animate({ opacity: [1, 0] }, { duration: 200, easing: 'ease-out', fill: 'forwards' }).finished.finally(() => ghost.remove());
      continue;
    }
    const now = snap(el, was.root);
    if (el.matches(PLACED)) {
      if (was.x !== now.x || was.y !== now.y || was.w !== now.w || was.h !== now.h) {
        track(el, el.animate(
          { left: [`${was.x}px`, `${now.x}px`], top: [`${was.y}px`, `${now.y}px`], width: [`${was.w}px`, `${now.w}px`], height: [`${was.h}px`, `${now.h}px`] },
          { duration: ms, easing },
        ));
      }
      continue;
    }
    const dx = was.x - now.x;
    const dy = was.y - now.y;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) track(el, el.animate({ transform: [`translate(${dx}px, ${dy}px)`, 'none'] }, { duration: ms, easing }));
    if (el.matches(SIZED) && Math.abs(was.h - now.h) > 0.5) track(el, el.animate({ height: [`${was.h}px`, `${now.h}px`] }, { duration: ms, easing }));
  }
  // New: fades in as the space opens for it (cross-fading with anything that left the same spot).
  const appear = { duration: 240, delay: 60, easing: 'ease-out', fill: 'backwards' } as const;
  for (const root of roots) {
    if (!root.isConnected) continue;
    for (const el of root.querySelectorAll<HTMLElement>(TRACK)) {
      if (!before.has(el) && !el.closest('[aria-hidden="true"]')) track(el, el.animate({ opacity: [0, 1] }, appear));
    }
  }
  // An agenda day that just went quiet says "Nothing planned" (its date's ::after): that fades in too.
  for (const day of document.querySelectorAll('.agenda-day.quiet')) {
    if (!quiet.has(day)) day.querySelector('.when')?.animate({ opacity: [0, 1] }, { ...appear, pseudoElement: '::after' });
  }
}
