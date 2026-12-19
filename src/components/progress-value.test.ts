import { describe, expect, it } from 'vitest';
import { clampProgress, DEFAULT_PROGRESS_VARIANT, notchValue, progressLabel, progressVariant, stepValue } from './progress-value';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

describe('clampProgress', () => {
  it('keeps whole percentages from 0 to 100', () => {
    expect(clampProgress(42.4)).toBe(42);
    expect(clampProgress(-5)).toBe(0);
    expect(clampProgress(130)).toBe(100);
    expect(clampProgress(Number.NaN)).toBe(0);
  });
});

describe('notchValue', () => {
  it('fills up to the tapped cell', () => {
    expect(notchValue(0, 3)).toBe(40);
    expect(notchValue(40, 9)).toBe(100);
    expect(notchValue(80, 1)).toBe(20);
  });
  it('tapping the cell that ends the bar steps back one, so 10% goes to 0', () => {
    expect(notchValue(40, 3)).toBe(30);
    expect(notchValue(10, 0)).toBe(0);
    expect(notchValue(100, 9)).toBe(90);
  });
  it('a value between tens shows as its cell, and tapping that cell rounds down', () => {
    expect(notchValue(45, 4)).toBe(40);
    expect(notchValue(45, 5)).toBe(60);
  });
});

describe('stepValue', () => {
  it('steps by ten within 0–100', () => {
    expect(stepValue(40, 1)).toBe(50);
    expect(stepValue(40, -1)).toBe(30);
    expect(stepValue(100, 1)).toBe(100);
    expect(stepValue(0, -1)).toBe(0);
  });
  it('snaps an odd value to the next ten in that direction', () => {
    expect(stepValue(45, 1)).toBe(50);
    expect(stepValue(45, -1)).toBe(40);
  });
});

describe('progressLabel', () => {
  it('says it in words at the ends', () => {
    expect(progressLabel(0)).toBe('Not started');
    expect(progressLabel(35)).toBe('35%');
    expect(progressLabel(100)).toBe('Finished');
  });
});

describe('progressVariant', () => {
  it('defaults to the recommended variant', () => {
    expect(progressVariant('', memoryStorage())).toBe(DEFAULT_PROGRESS_VARIANT);
    expect(DEFAULT_PROGRESS_VARIANT).toBe('notches');
  });
  it('takes ?progress= and remembers it on the device', () => {
    const storage = memoryStorage();
    expect(progressVariant('?progress=slider', storage)).toBe('slider');
    expect(progressVariant('', storage)).toBe('slider');
  });
  it('?progress= with nothing (or junk) clears the choice', () => {
    const storage = memoryStorage({ 'penciled:progress-variant': 'stepper' });
    expect(progressVariant('?progress=', storage)).toBe('notches');
    expect(storage.data.size).toBe(0);
    expect(progressVariant('?progress=wobbly', memoryStorage())).toBe('notches');
  });
  it('works without storage', () => {
    expect(progressVariant('?progress=stepper', null)).toBe('stepper');
  });
});
