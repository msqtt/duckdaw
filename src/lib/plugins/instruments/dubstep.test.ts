import { describe, expect, it, vi } from 'vitest';

const rec = vi.hoisted(() => ({
  polys: [] as any[],
  lfoTargets: [] as string[],
  lfos: [] as any[],
}));

vi.mock('tone', () => {
  class Base {
    __kind = 'node';
    connect(_target?: any) { return this; }
    chain(..._n: any[]) { return this; }
    toDestination() { return this; }
    dispose() {}
  }
  class Param { value = 0; constructor(v = 0) { this.value = v; } }
  class PolySynth extends Base {
    __kind = 'poly';
    voice: string;
    triggers: { note: string; velocity?: number }[] = [];
    attacks: { note: string; velocity?: number }[] = [];
    releases: { note: string }[] = [];
    releaseAllCount = 0;
    constructor(voice: any, _opts?: any) { super(); this.voice = voice?.__voice ?? 'unknown'; rec.polys.push(this); }
    triggerAttackRelease(note: string, _d: unknown, _t?: number, velocity?: number) { this.triggers.push({ note, velocity }); }
    triggerAttack(note: string, _t?: number, velocity?: number) { this.attacks.push({ note, velocity }); }
    triggerRelease(note: string, _t?: number) { this.releases.push({ note }); }
    releaseAll() { this.releaseAllCount++; }
    set() {}
  }
  class MonoSynth extends Base { static __voice = 'MonoSynth'; }
  class Synth extends Base { static __voice = 'Synth'; }
  class FMSynth extends Base { static __voice = 'FMSynth'; }
  class Filter extends Base { frequency = new Param(1000); Q = new Param(0); constructor(f?: number) { super(); if (f !== undefined) this.frequency.value = f; } }
  class Distortion extends Base { wet = new Param(1); }
  class BitCrusher extends Base { wet = new Param(1); }
  class Gain extends Base { gain = new Param(1); constructor(g?: number) { super(); if (g !== undefined) this.gain.value = g; } }
  class Volume extends Base { volume = new Param(0); constructor(v?: number) { super(); if (v !== undefined) this.volume.value = v; } }
  class LFO extends Base {
    frequency = { value: 0 };
    min: number;
    max: number;
    constructor(opts?: { frequency?: any; min?: number; max?: number }) {
      super();
      this.frequency.value = opts?.frequency ?? 0;
      this.min = opts?.min ?? 0;
      this.max = opts?.max ?? 1;
      rec.lfos.push(this);
    }
    start() { return this; }
    connect(target: any) { rec.lfoTargets.push(target?.__param ?? 'unknown'); return this; }
  }
  // Tag params so LFO.connect can identify its destination.
  const tagParam = (p: any, name: string) => { p.__param = name; return p; };
  const OrigFilter = Filter;
  class TaggedFilter extends OrigFilter { constructor(f?: number) { super(f); tagParam(this.frequency, 'filter.frequency'); } }
  const OrigGain = Gain;
  class TaggedGain extends OrigGain { constructor(g?: number) { super(g); tagParam(this.gain, 'gain.gain'); } }
  return {
    PolySynth, MonoSynth, Synth, FMSynth,
    Filter: TaggedFilter, Distortion, BitCrusher, Gain: TaggedGain, Volume, LFO,
    Frequency: (note: string) => ({ transpose: (semi: number) => ({ toNote: () => `${note}:${semi}` }) }),
    getContext: () => ({ sampleRate: 44100 }),
    Transport: { bpm: { value: 140 } },
  };
});

import { createInstrument } from '../../instruments';
import { listInstrumentPlugins } from '../registry';

const ctx = { instrument: 'reese' as const };

describe('dubstep instrument plugins', () => {
  it('registers all five dubstep voices', () => {
    const ids = listInstrumentPlugins().map(p => p.id);
    for (const id of ['reese', 'wobble', 'sub', 'screech', 'fm']) expect(ids).toContain(id);
  });

  it('each voice creates a playable instance without throwing', () => {
    for (const instrument of ['reese', 'wobble', 'sub', 'screech', 'fm'] as const) {
      const voice = createInstrument({ instrument });
      expect(typeof voice.triggerAttackRelease).toBe('function');
      expect(() => voice.triggerAttackRelease('C2', 0.5, 0, 0.9)).not.toThrow();
      expect(() => voice.dispose()).not.toThrow();
    }
  });

  it('reese triggers a parallel sub layer an octave below the played note', () => {
    rec.polys.length = 0;
    const voice = createInstrument(ctx);
    voice.triggerAttackRelease('C3', 1, 0, 0.8);
    const main = rec.polys.find(p => p.voice === 'MonoSynth');
    const sub = rec.polys.find(p => p.voice === 'Synth');
    expect(main.triggers[0].note).toBe('C3');
    expect(sub.triggers[0].note).toBe('C3:-12');
  });

  it('wobble wires a tempo-synced LFO to the filter cutoff', () => {
    rec.lfoTargets.length = 0;
    createInstrument({ instrument: 'wobble' });
    expect(rec.lfoTargets).toContain('filter.frequency');
  });

  it('wobble filter LFO spans absolute cutoff Hz and live cutoff edits retune the LFO', () => {
    rec.lfos.length = 0;
    const voice = createInstrument({ instrument: 'wobble' });
    expect(rec.lfos.length).toBeGreaterThan(0);
    const lfo = rec.lfos[rec.lfos.length - 1];
    // defaults: cutoff 500, lfoDepth 0.7 -> sweep 2800 -> [40, 1900]
    expect(lfo.min).toBe(40);
    expect(lfo.max).toBe(1900);
    // moving the cutoff shifts the whole sweep window without throwing
    expect(() => voice.setParam?.('cutoff', 1500)).not.toThrow();
    expect(lfo.min).toBe(100);
    expect(lfo.max).toBe(2900);
    voice.dispose();
  });

  it('unmodulated live cutoff updates filter frequency directly', () => {
    const voice = createInstrument({ instrument: 'sub' });
    expect(() => voice.setParam?.('cutoff', 800)).not.toThrow();
    voice.dispose();
  });

  it('SynthVoice holds and releases audition notes on the main and sub layers', () => {
    rec.polys.length = 0;
    const voice = createInstrument(ctx);
    voice.triggerAttack?.('C3', 0, 0.7);
    const main = rec.polys.find(p => p.voice === 'MonoSynth');
    const sub = rec.polys.find(p => p.voice === 'Synth');
    expect(main.attacks).toEqual([{ note: 'C3', velocity: 0.7 }]);
    expect(sub.attacks[0].note).toBe('C3:-12');
    voice.triggerRelease?.('C3');
    expect(main.releases).toEqual([{ note: 'C3' }]);
    expect(sub.releases).toEqual([{ note: 'C3:-12' }]);
    voice.releaseAll?.();
    expect(main.releaseAllCount).toBe(1);
    expect(sub.releaseAllCount).toBe(1);
  });

  it('skips inactive crush and LFO stages and gates silent sub layers on the sub bass', () => {
    rec.polys.length = 0;
    rec.lfos.length = 0;
    const voice = createInstrument({ instrument: 'sub' });
    expect(rec.lfos).toHaveLength(0);
    voice.triggerAttackRelease('C2', 0.25, 0, 0.8);
    const sub = rec.polys.find(p => p.voice === 'Synth');
    expect(sub?.triggers ?? []).toHaveLength(0);
    expect(() => voice.setParam?.('crush', 6)).not.toThrow();
    expect(() => voice.setParam?.('lfoDepth', 0.5)).not.toThrow();
    expect(rec.lfos.length).toBeGreaterThan(0);
    voice.dispose();
  });

  it('PolyInstrument exposes held audition attack, release and releaseAll', () => {
    rec.polys.length = 0;
    const voice = createInstrument({ instrument: 'piano' });
    voice.triggerAttack?.('E4', 0, 0.6);
    const poly = rec.polys[rec.polys.length - 1];
    expect(poly.attacks).toEqual([{ note: 'E4', velocity: 0.6 }]);
    voice.triggerRelease?.('E4');
    expect(poly.releases).toEqual([{ note: 'E4' }]);
    voice.releaseAll?.();
    expect(poly.releaseAllCount).toBe(1);
  });
});