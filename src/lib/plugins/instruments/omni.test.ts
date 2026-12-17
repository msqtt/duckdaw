import { beforeEach, describe, expect, it, vi } from 'vitest';

const rec = vi.hoisted(() => ({
  nodes: [] as any[],
  freq: [] as { note: string; semis: number; result: string }[],
  scheduled: [] as { cb: () => void; delay: number }[],
}));

vi.mock('tone', () => {
  class chainableBase {
    connect() { return this; }
    chain(..._nodes: any[]) { return this; }
    toDestination() { return this; }
    dispose() {}
  }
  class Param {
    value = 0;
    constructor(v = 0) { this.value = v; }
  }
  class Gain extends chainableBase {
    gain = new Param(1);
    constructor(g?: number) { super(); if (g !== undefined) this.gain.value = g; rec.nodes.push(this); }
  }
  class Volume extends Gain {
    volume = new Param(0);
    constructor(v = 0) { super(); this.volume.value = v; }
  }
  class Distortion {
    wet = new Param(1);
    distortion = 0;
    constructor(d = 0) { this.distortion = d; rec.nodes.push(this); }
    connect() { return this; } chain() { return this; } toDestination() { return this; } dispose() {}
  }
  class BitCrusher {
    wet = new Param(1);
    bits = { value: 16 };
    constructor(b = 16) { this.bits.value = b; rec.nodes.push(this); }
    connect() { return this; } chain() { return this; } toDestination() { return this; } dispose() {}
  }
  class AutoFilter {
    frequency = new Param(1);
    wet = new Param(0);
    started = false;
    constructor(opts: any = {}) { this.frequency.value = opts.frequency ?? 1; this.wet.value = opts.wet ?? 0; rec.nodes.push(this); }
    start() { this.started = true; return this; }
    connect() { return this; } chain() { return this; } toDestination() { return this; } dispose() {}
  }
  class Tremolo extends AutoFilter {}
  class Chorus extends AutoFilter {}
  class FeedbackDelay {
    delayTime = new Param(0.25);
    feedback = new Param(0.3);
    wet = new Param(0);
    constructor(opts: any = {}) { this.delayTime.value = opts.delayTime ?? 0.25; this.feedback.value = opts.feedback ?? 0.3; this.wet.value = opts.wet ?? 0; rec.nodes.push(this); }
    connect() { return this; } chain() { return this; } toDestination() { return this; } dispose() {}
  }
  class VoiceNode {
    setCalls: any[] = [];
    attacks: any[] = [];
    releases: any[] = [];
    releasesAll = 0;
    detune = new Param(0);
    constructor(_opts: any = {}) { rec.nodes.push(this); }
    triggerAttack(note: string, time?: number, velocity?: number) { this.attacks.push({ note, time, velocity }); }
    triggerRelease(time?: number) { this.releases.push({ time }); }
    releaseAll() { this.releasesAll += 1; }
    triggerAttackRelease(note: string, duration: any, time?: number, velocity?: number) { this.attacks.push({ note, duration, time, velocity, oneShot: true }); }
    set(obj: any) { this.setCalls.push(obj); }
    connect() { return this; } chain() { return this; } toDestination() { return this; } dispose() {}
  }
  class MonoSynth extends VoiceNode {}
  class Synth extends VoiceNode {}
  class NoiseSynth extends VoiceNode {
    override triggerAttack(...args: any[]) { const [time, velocity] = args; this.attacks.push({ time, velocity, noise: true }); }
    override triggerRelease(time?: number) { this.releases.push({ time, noise: true }); }
    triggerAttackRelease(duration: any, time?: number, velocity?: number) { this.attacks.push({ duration, time, velocity, oneShot: true, noise: true }); }
  }
  return {
    Gain, Volume, Distortion, BitCrusher, AutoFilter, Tremolo, Chorus, FeedbackDelay,
    MonoSynth, Synth, NoiseSynth,
    Frequency: (note: string) => ({
      transpose: (semitones: number) => ({
        toNote: () => {
          const result = semitones ? `${note}:${semitones}` : note;
          rec.freq.push({ note, semis: semitones, result });
          return result;
        },
      }),
    }),
    Transport: { bpm: { value: 140 } },
    getContext: () => ({
      sampleRate: 44100,
      setTimeout: (cb: () => void, delay: number) => { rec.scheduled.push({ cb, delay }); return 0; },
    }),
  };
});

import { createInstrument } from '../../instruments';
import { listInstrumentPlugins, getInstrumentPlugin } from '../registry';
import { isAutomatableSpec, isNumericSpec } from '../params';
import { supportsInstrumentEnvelope } from '../envelope';
import type { InstrumentTrack } from '../types';
import '../builtins';

const fresh = () => {
  rec.nodes.length = 0;
  rec.freq.length = 0;
  rec.scheduled.length = 0;
};

const omniInstance = (instrumentParams?: Record<string, string | number | boolean>) => {
  const track: InstrumentTrack = { instrument: 'omni', instrumentParams };
  return { track, voice: createInstrument(track) };
};

describe('Omni Pro synth plugin', () => {
  beforeEach(fresh);

  it('registers with a rich, valid and fully automatable parameter surface', () => {
    const plugin = getInstrumentPlugin('omni');
    expect(plugin).toBeDefined();
    expect(plugin!.name).toBe('Omni Pro');
    expect(listInstrumentPlugins().map(p => p.id)).toContain('omni');
    expect(supportsInstrumentEnvelope(plugin)).toBe(true);
    const keys = plugin!.params.map(spec => spec.key);
    for (const key of ['oscA', 'oscB', 'mixA', 'mixB', 'sub', 'noise', 'filterType', 'cutoff', 'q', 'fenv', 'lfoRate', 'lfoDepth', 'drive', 'crush', 'chorus', 'delayMix', 'level']) {
      expect(keys).toContain(key);
    }
    expect(keys.length).toBeGreaterThanOrEqual(28);
    for (const spec of plugin!.params) {
      if (spec.type === 'float' || spec.type === 'int') {
        expect(isNumericSpec(spec), spec.key).toBe(true);
        expect(isAutomatableSpec(spec), spec.key).toBe(true);
      }
    }
  });

  it('plays both oscillator layers, sub and noise across the note range', () => {
    const { voice } = omniInstance();
    voice.triggerAttackRelease('C3', 0.5, 1, 0.9);
    const mono = rec.nodes.filter(node => node instanceof Object && Array.isArray(node.attacks) && !node.attacks[0]?.noise);
    const noise = rec.nodes.find(node => node.attacks?.[0]?.noise);
    expect(mono.length).toBeGreaterThanOrEqual(2);
    expect(mono[0].attacks[0]).toMatchObject({ note: 'C3', time: 1, velocity: 0.9 });
    expect(mono[1].attacks[0]).toMatchObject({ note: 'C3:-12', time: 1 });
    expect(mono.some(node => node.attacks[0].note === 'C3:-12')).toBe(true);
    expect(noise).toBeUndefined(); // default noise is 0 so no empty trigger
    voice.dispose();
  });

  it('supports held audition notes with attack, matched release and releaseAll', () => {
    const { voice } = omniInstance({ oscA: 'sawtooth', oscB: 'square', octaveA: 1, octaveB: 0, sub: 0.5, noise: 0 });
    voice.triggerAttack?.('A3', 0, 0.7);
    const attacked = rec.nodes.filter(node => node.attacks?.length);
    expect(attacked.length).toBeGreaterThanOrEqual(3);
    expect(attacked[0].attacks[0].note).toBe('A3:12');
    expect(attacked[1].attacks[0].note).toBe('A3');
    voice.triggerRelease?.('A3', 2);
    const released = rec.nodes.filter(node => node.releases?.length);
    expect(released.length).toBeGreaterThanOrEqual(2);
    expect(released[0].releases[0]).toEqual({ time: 2 });
    voice.triggerAttack?.('B3', 0, 0.7);
    const beforeAll = rec.nodes.reduce((total, node) => total + (node.releases?.length ?? 0), 0);
    voice.releaseAll?.();
    const afterAll = rec.nodes.reduce((total, node) => total + (node.releases?.length ?? 0), 0);
    expect(afterAll).toBeGreaterThan(beforeAll);
    voice.dispose();
  });

  it('updates FX, filter, envelope and amp live while rebuilding only on structural params', () => {
    const { voice } = omniInstance();
    voice.triggerAttack?.('C4', 0, 0.8);
    const mono = rec.nodes.filter(node => Array.isArray(node.setCalls) && typeof node.triggerAttack === 'function');
    expect(voice.supportsLiveParam?.('cutoff')).toBe(true);
    expect(voice.supportsLiveParam?.('drive')).toBe(true);
    expect(voice.supportsLiveParam?.('lfoDepth')).toBe(true);
    expect(voice.supportsLiveParam?.('oscA')).toBe(false);
    expect(voice.supportsLiveParam?.('unison')).toBe(false);
    expect(voice.supportsLiveParam?.('octaveB')).toBe(false);

    expect(() => voice.setParam?.('cutoff', 3200)).not.toThrow();
    expect(rec.nodes.some(node => node.setCalls?.some((call: any) => call.filterEnvelope?.baseFrequency === 3200))).toBe(true);
    expect(() => voice.setParam?.('drive', 0.8)).not.toThrow();
    expect(() => voice.setParam?.('crush', 8)).not.toThrow();
    expect(() => voice.setParam?.('filterType', 'highpass')).not.toThrow();
    expect(() => voice.setParam?.('lfoRate', 6)).not.toThrow();
    expect(() => voice.setParam?.('lfoDepth', 0.6)).not.toThrow();
    expect(() => voice.setParam?.('lfoTarget', 'both')).not.toThrow();
    expect(() => voice.setParam?.('delayMix', 0.4)).not.toThrow();
    expect(() => voice.setParam?.('chorus', 0.5)).not.toThrow();
    expect(() => voice.setParam?.('level', 0.3)).not.toThrow();
    expect(() => voice.setEnvelope?.({ attack: 0.2, decay: 0.3, sustain: 0.4, release: 0.9 })).not.toThrow();
    expect(rec.nodes.some(node => node.setCalls?.some((call: any) => call.envelope?.attack === 0.2))).toBe(true);
    voice.dispose();
  });

  it('reuses pooled voices for non-overlapping notes and caps polyphony', () => {
    const { voice } = omniInstance();
    for (let i = 0; i < 10; i += 1) voice.triggerAttackRelease('C2', 0.25, i, 0.8);
    expect((voice as any).voices).toHaveLength(1);
    for (let i = 0; i < 8; i += 1) voice.triggerAttackRelease('C3', 1, 20, 0.8);
    expect((voice as any).voices.length).toBeLessThanOrEqual(8);
    expect(() => voice.triggerAttackRelease('C4', 1, 20, 0.8)).not.toThrow();
    expect((voice as any).voices.length).toBeLessThanOrEqual(8);
    expect(() => voice.dispose()).not.toThrow();
  });

  it('creates FX stages only when active and supports enabling them live', () => {
    const { voice } = omniInstance();
    expect((voice as any).crush).toBeNull();
    expect((voice as any).autoFilter).toBeNull();
    expect((voice as any).tremolo).toBeNull();
    expect((voice as any).delay).toBeNull();
    expect((voice as any).chorus).not.toBeNull();
    voice.setParam?.('crush', 8);
    expect((voice as any).crush).not.toBeNull();
    voice.setParam?.('delayMix', 0.4);
    expect((voice as any).delay).not.toBeNull();
    voice.setParam?.('lfoDepth', 0.5);
    expect((voice as any).autoFilter).not.toBeNull();
    voice.setParam?.('lfoTarget', 'both');
    expect((voice as any).tremolo).not.toBeNull();
    voice.dispose();
  });
});
