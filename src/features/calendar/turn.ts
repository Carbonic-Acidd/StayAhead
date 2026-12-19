import { useLayoutEffect, useRef, useState } from 'react';
import { visibleRange, type View } from './range';

/**
 * Turning the calendar: when the period changes (←/→, swipe, Today) or the view does (Month/Week/Day), the new grid
 * and title come in from the way you went, so it's clear you moved forward, back, in or out. Only the incoming content
 * moves, on the compositor and for at most ~360ms; nothing waits for it and taps go through at once.
 *
 * Three styles behind one switch (DEFAULT_TURN_VARIANT, or ?turn=slide|ink|page, remembered on the device). Once one
 * is picked, delete the others and the switch.
 */
export const TURN_VARIANTS = ['slide', 'ink', 'page'] as const;
export type TurnVariant = (typeof TURN_VARIANTS)[number];
export const DEFAULT_TURN_VARIANT: TurnVariant = 'slide';
export type TurnDirection = 'next' | 'prev' | 'in' | 'out';

const STORE = 'penciled:turn-variant';
const DEPTH: Record<View, number> = { month: 0, week: 1, day: 2 };

/** What has to change for the calendar to turn: the month shown, or the first day of a week or day view. */
export function turnKey(view: View, anchor: string): string {
  return view === 'month' ? `month|${anchor.slice(0, 7)}` : `${view}|${visibleRange(view, anchor).from}`;
}

/** Which way the calendar went from one key to the next; null when it didn't move (or there was no previous key). */
export function turnDirection(prev: string | null, next: string): TurnDirection | null {
  if (!prev || prev === next) return null;
  const [pv, pd] = prev.split('|') as [View, string];
  const [nv, nd] = next.split('|') as [View, string];
  if (pv !== nv) return DEPTH[nv] > DEPTH[pv] ? 'in' : 'out';
  return nd > pd ? 'next' : 'prev';
}

/** The style in use: ?turn=<variant> picks one and remembers it on this device, ?turn= forgets it. */
export function turnVariant(search: string = typeof location === 'undefined' ? '' : location.search): TurnVariant {
  const asked = new URLSearchParams(search).get('turn');
  try {
    if (asked !== null) {
      if ((TURN_VARIANTS as readonly string[]).includes(asked)) localStorage.setItem(STORE, asked);
      else localStorage.removeItem(STORE);
    }
    const saved = localStorage.getItem(STORE);
    if (saved && (TURN_VARIANTS as readonly string[]).includes(saved)) return saved as TurnVariant;
  } catch {
    // Private mode or blocked storage: the URL still works for this page.
    if (asked && (TURN_VARIANTS as readonly string[]).includes(asked)) return asked as TurnVariant;
  }
  return DEFAULT_TURN_VARIANT;
}

export type TurnMotion = { body: Keyframe[]; title: Keyframe[]; duration: number; titleDuration: number; easing: string };

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'; // --ease
const EASE_DRAW = 'cubic-bezier(0.45, 0, 0.2, 1)'; // --ease-draw

/** Keyframes for the incoming grid and title. Each ends on no transform, so the element is left exactly as laid out. */
export function turnMotion(variant: TurnVariant, dir: TurnDirection): TurnMotion {
  const sign = dir === 'next' ? 1 : -1;
  const across = dir === 'next' || dir === 'prev';
  if (variant === 'ink') {
    // The pencil draws the new page in from the side you're heading to (from the middle when zooming).
    const from = dir === 'next' ? 'inset(0 0 0 100%)' : dir === 'prev' ? 'inset(0 100% 0 0)' : dir === 'in' ? 'inset(30% 30% 30% 30% round 16px)' : 'inset(0 0 0 0)';
    return {
      body: across || dir === 'in'
        ? [{ clipPath: from, transform: across ? `translateX(${sign * 10}px)` : 'scale(0.98)' }, { clipPath: 'inset(0 0 0 0)', transform: 'none' }]
        : [{ opacity: 0, transform: 'scale(1.03)' }, { opacity: 1, transform: 'none' }],
      // The title is written left to right going forward or in, and unwritten backwards going back or out.
      title: [{ clipPath: dir === 'prev' || dir === 'out' ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
      duration: 340,
      titleDuration: 280,
      easing: EASE_DRAW,
    };
  }
  if (variant === 'page') {
    // A planner page swinging down onto the pile: hinged on the edge you came from (top edge when zooming).
    return {
      body: across
        ? [{ transformOrigin: dir === 'next' ? 'left center' : 'right center', transform: `perspective(1400px) rotateY(${sign * 22}deg)`, opacity: 0.35 }, { transformOrigin: dir === 'next' ? 'left center' : 'right center', transform: 'perspective(1400px) rotateY(0deg)', opacity: 1 }]
        : [{ transformOrigin: 'center top', transform: `perspective(1400px) rotateX(${dir === 'in' ? -16 : 16}deg)`, opacity: 0.35 }, { transformOrigin: 'center top', transform: 'perspective(1400px) rotateX(0deg)', opacity: 1 }],
      // The title flips over like a desk calendar.
      title: [{ transformOrigin: 'center 60%', transform: `perspective(400px) rotateX(${dir === 'prev' || dir === 'out' ? 70 : -70}deg)`, opacity: 0 }, { transformOrigin: 'center 60%', transform: 'perspective(400px) rotateX(0deg)', opacity: 1 }],
      duration: 360,
      titleDuration: 300,
      easing: EASE,
    };
  }
  // slide: a short glide from the side you're heading to; zooming in grows from a little smaller, out shrinks from bigger.
  return {
    body: across
      ? [{ transform: `translateX(${sign * 28}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }]
      : [{ transform: `scale(${dir === 'in' ? 0.96 : 1.04})`, opacity: 0 }, { transform: 'none', opacity: 1 }],
    title: [{ transform: across ? `translateX(${sign * 14}px)` : `translateY(${dir === 'in' ? 6 : -6}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
    duration: 240,
    titleDuration: 200,
    easing: EASE,
  };
}

const REDUCED = '(prefers-reduced-motion: reduce)';

/** Plays the turn on the given elements, cancelling a turn still running on them (quick repeated presses). */
export function playTurn(body: Element[], title: Element | null, dir: TurnDirection, variant: TurnVariant = turnVariant()): Animation[] {
  if (typeof matchMedia !== 'undefined' && matchMedia(REDUCED).matches) return [];
  const m = turnMotion(variant, dir);
  const run = (el: Element, frames: Keyframe[], duration: number) => {
    if (typeof el.animate !== 'function') return [];
    el.getAnimations().filter((a) => a.id === 'turn').forEach((a) => a.cancel());
    const a = el.animate(frames, { duration, easing: m.easing });
    a.id = 'turn';
    return [a];
  };
  return [...body.flatMap((el) => run(el, m.body, m.duration)), ...(title ? run(title, m.title, m.titleDuration) : [])];
}

/**
 * While a turn runs the page clips sideways (.turning), so a grid sliding in from the right never sticks out past the
 * screen (iOS would let a quick second swipe pan the page; a laptop would flash a scrollbar). Off again once no turn is left.
 */
export function clipWhileTurning(page: Element, turns: Animation[]): void {
  if (!turns.length) return;
  page.classList.add('turning');
  // A quicker second turn cancels these (settling them early), so only the last one left takes the clip off.
  void Promise.allSettled(turns.map((a) => a.finished)).then(() => {
    if (!page.getAnimations({ subtree: true }).some((a) => a.id === 'turn' && a.playState === 'running')) page.classList.remove('turning');
  });
}

/**
 * Turns the calendar page whenever the period or view changes after the first draw. Put pageRef on the page (its
 * direct .month/.hg/.agenda/.week/.day-view children move; Due soon and the header stay still) and titleRef on the title.
 * `ready`: the page is on screen (false while the profile loads).
 */
export function useTurn(view: View, anchor: string, ready: boolean) {
  const pageRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shown = useRef<string | null>(null);
  // Read on the first draw: the calendar's own links drop ?turn=, so it's saved before the first turn.
  const [variant] = useState(() => turnVariant());
  const key = turnKey(view, anchor);
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!ready || !page) return;
    const dir = turnDirection(shown.current, key);
    shown.current = key;
    if (!dir) return;
    const body = [...page.querySelectorAll(':scope > .month, :scope > .hg, :scope > .agenda, :scope > .week, :scope > .day-view')];
    clipWhileTurning(page, playTurn(body, titleRef.current, dir, variant));
  }, [key, ready, variant]);
  return { pageRef, titleRef };
}
