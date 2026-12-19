import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from './icon';
import { clampProgress, notchValue, progressLabel, progressVariant, stepValue, type ProgressVariant } from './progress-value';

/** How long after the last tap or drag the new value is saved, so a few quick taps make one write. */
export const PROGRESS_SAVE_DELAY = 450;

// Every progress write in flight, app-wide, one after another. The coursework form waits for these before it loads
// a row, so tapping Edit right after a tap never opens (and re-saves) the old value.
let queue: Promise<unknown> = Promise.resolve();

/** Resolves once every progress write started so far has finished (whether it worked or not). */
export function progressSaved(): Promise<void> {
  return queue.then(() => undefined, () => undefined);
}

/**
 * A project's progress (0–100%), set right on its sheet. The bar changes at once; the value is saved a moment after
 * the last change (and at once if the sheet closes first). Writes go one at a time; a failed one puts back the last
 * value the server confirmed. `onError` hears about a failure after the sheet has closed.
 */
export function ProgressControl({ value, color, disabled, onSave, onError, variant: asked }: {
  value: number | null;
  color: string;
  disabled?: boolean;
  onSave: (progress: number) => Promise<void>;
  onError?: (message: string) => void;
  variant?: ProgressVariant;
}) {
  const [variant] = useState(() => asked ?? progressVariant());
  // `confirmed`: what the server has. `sent`: the last value handed to a write (or confirmed, when nothing is queued).
  const confirmed = useRef(clampProgress(value ?? 0));
  const sent = useRef(clampProgress(value ?? 0));
  const inFlight = useRef(0);
  const mounted = useRef(true);
  const [shown, setShown] = useState(() => clampProgress(value ?? 0));
  const [error, setError] = useState('');
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; to: number } | null>(null);
  const callbacks = useRef({ onSave, onError });
  useLayoutEffect(() => {
    callbacks.current = { onSave, onError };
  });

  // A new value from outside (a refetch) is taken unless a change of ours is waiting or still being written.
  useEffect(() => {
    if (pending.current || inFlight.current) return;
    confirmed.current = sent.current = clampProgress(value ?? 0);
    setShown(confirmed.current);
  }, [value]);

  const write = (to: number) => {
    pending.current = null;
    if (to === sent.current) return;
    sent.current = to;
    inFlight.current++;
    queue = queue.then(() => callbacks.current.onSave(to)).then(
      () => {
        confirmed.current = to;
      },
      (e: Error) => {
        console.error(e);
        const message = 'Couldn’t save that. Check your connection and try again.';
        sent.current = confirmed.current;
        if (!mounted.current) return callbacks.current.onError?.(`Couldn’t save the progress. ${e.message ?? ''}`.trim());
        if (pending.current) return; // a newer tap is waiting; it will be written next
        setShown(confirmed.current);
        setError(message);
      },
    ).finally(() => {
      inFlight.current--;
    });
  };

  // Closing the sheet right after a tap still saves it.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pending.current) {
        clearTimeout(pending.current.timer);
        write(pending.current.to);
      }
    };
  }, []);

  const set = (n: number) => {
    const to = clampProgress(n);
    setShown(to);
    setError('');
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { to, timer: setTimeout(() => write(to), PROGRESS_SAVE_DELAY) };
  };

  const titleId = useId();
  const label = progressLabel(shown);
  return (
    <div className={`progress-ctl is-${variant}${shown === 100 ? ' full' : ''}`} style={{ '--c': color, '--p': `${shown}%` } as CSSProperties} data-progress={shown}>
      <div className="pc-head">
        <span className="pc-title" id={titleId}>Progress</span>
        <output className="pc-value" aria-live="polite">{label}</output>
      </div>
      {variant === 'notches' && (
        <div className="pc-notches" role="group" aria-labelledby={titleId}>
          {Array.from({ length: 10 }, (_, i) => (
            <button
              key={i}
              type="button"
              className={`pc-notch${shown >= (i + 1) * 10 ? ' on' : shown > i * 10 ? ' part' : ''}`}
              aria-label={`${(i + 1) * 10}%`}
              aria-pressed={shown >= (i + 1) * 10}
              disabled={disabled}
              onClick={() => set(notchValue(shown, i))}
            />
          ))}
        </div>
      )}
      {variant === 'slider' && (
        <input
          className="pc-slider"
          type="range"
          min={0}
          max={100}
          step={5}
          value={shown}
          aria-labelledby={titleId}
          aria-valuetext={label}
          disabled={disabled}
          onChange={(e) => set(Number(e.target.value))}
        />
      )}
      {variant === 'stepper' && (
        <div className="pc-stepper">
          <button type="button" className="pc-step" aria-label="Less, 10%" disabled={disabled || shown === 0} onClick={() => set(stepValue(shown, -1))}><Icon name="minus" size={18} /></button>
          <div className="pc-track" role="progressbar" aria-labelledby={titleId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown}><span className="pc-fill" /></div>
          <button type="button" className="pc-step" aria-label="More, 10%" disabled={disabled || shown === 100} onClick={() => set(stepValue(shown, 1))}><Icon name="plus" size={18} /></button>
        </div>
      )}
      {error && <p className="error pc-error" role="alert">{error}</p>}
    </div>
  );
}
