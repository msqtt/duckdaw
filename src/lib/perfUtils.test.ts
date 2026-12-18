import { afterEach, describe, expect, it, vi } from 'vitest';
import { midiToNoteName, noteNameToMidi } from './noteUtils';
import { frameSubscriberCount, getFrameNumber, subscribeFrame } from './ticker';

describe('note utilities', () => {
  it('parses note names to MIDI without Tone allocations', () => {
    expect(noteNameToMidi('C4')).toBe(60);
    expect(noteNameToMidi('A4')).toBe(69);
    expect(noteNameToMidi('F#3')).toBe(54);
    expect(noteNameToMidi('Bb2')).toBe(46);
    expect(noteNameToMidi('not-a-note')).toBeNull();
  });

  it('round-trips MIDI numbers', () => {
    expect(midiToNoteName(60)).toBe('C4');
    expect(midiToNoteName(61)).toBe('C#4');
    expect(noteNameToMidi(midiToNoteName(42))).toBe(42);
  });
});

describe('shared frame ticker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses a single animation frame callback for all subscribers', () => {
    let scheduled = 0;
    let pending: FrameRequestCallback | null = null;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      scheduled++;
      pending = cb;
      return scheduled;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const a = vi.fn();
    const b = vi.fn();
    const unsubA = subscribeFrame(a);
    const unsubB = subscribeFrame(b);
    expect(scheduled).toBe(1);
    expect(frameSubscriberCount()).toBe(2);

    const frameBefore = getFrameNumber();
    pending?.(0);
    expect(getFrameNumber()).toBe(frameBefore + 1);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(scheduled).toBe(2);

    unsubA();
    unsubB();
    expect(frameSubscriberCount()).toBe(0);
  });
});
