import { describe, expect, it, vi } from 'vitest';

const noiseCalls = vi.hoisted(() => [] as { time: number | undefined }[]);

vi.mock('tone', () => {
  class Base {
    connect() { return this; }
    chain() { return this; }
    toDestination() { return this; }
    dispose() {}
  }
  class NoiseSynth extends Base {
    triggerAttackRelease(_duration: unknown, time: number | undefined) { noiseCalls.push({ time }); }
  }
  class MembraneSynth extends Base {
    triggerAttackRelease() {}
  }
  class Oscillator extends Base {
    start() { return this; }
    stop() { return this; }
  }
  class AmplitudeEnvelope extends Base {
    triggerAttackRelease() {}
  }
  return {
    NoiseSynth,
    MembraneSynth,
    Oscillator,
    AmplitudeEnvelope,
    Gain: class extends Base {},
    Filter: class extends Base { Q = { value: 0 }; },
    Volume: class extends Base { volume = { value: 0 }; },
    getContext: () => ({ sampleRate: 44100 }),
    Transport: { bpm: { value: 120 } },
  };
});

import { createInstrument } from './instruments';

describe('DrumKit same-time retrigger', () => {
  it('micro-offsets duplicate hits at an identical time instead of throwing', () => {
    const drum = createInstrument({ instrument: 'drum' });
    expect(() => {
      drum.triggerAttackRelease('D2', 0.3, 2, 0.9);
      drum.triggerAttackRelease('D2', 0.3, 2, 0.9);
      drum.triggerAttackRelease('D2', 0.3, 2, 0.9);
    }).not.toThrow();
    const times = noiseCalls.map(c => c.time as number);
    expect(times[0]).toBe(2);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1]);
  });

  it('resets the baseline on loop wrap so repeated bars stay in time', () => {
    const drum = createInstrument({ instrument: 'drum' });
    noiseCalls.length = 0;
    drum.triggerAttackRelease('D2', 0.3, 8, 0.9);
    drum.triggerAttackRelease('D2', 0.3, 2, 0.9); // seek/loop back to an earlier time
    const times = noiseCalls.map(c => c.time as number);
    expect(times[times.length - 1]).toBe(2);
  });
});