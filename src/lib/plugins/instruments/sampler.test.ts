import { beforeEach, describe, expect, it, vi } from 'vitest';

const rec = vi.hoisted(() => ({
  players: [] as any[],
  filters: [] as any[],
  gains: [] as any[],
  buffers: [] as any[],
  scheduled: [] as { cb: () => void; delay: number }[],
  decode: null as null | (() => Promise<any>),
}));

vi.mock('tone', () => {
  class Param {
    value = 0;
    constructor(v = 0) { this.value = v; }
    cancelScheduledValues() {}
    setValueAtTime(v: number) { this.value = v; }
    linearRampToValueAtTime(v: number) { this.value = v; }
  }
  class Base {
    connect() { return this; } chain() { return this; } toDestination() { return this; } dispose() {}
  }
  class Gain extends Base {
    gain = new Param(1);
    constructor(g?: number) { super(); if (g !== undefined) this.gain.value = g; rec.gains.push(this); }
  }
  class Volume extends Base {
    volume = new Param(0);
    constructor(v = 0) { super(); this.volume.value = v; }
  }
  class Panner extends Base {
    pan = new Param(0);
    constructor(p = 0) { super(); this.pan.value = p; }
  }
  class Filter extends Base {
    frequency = new Param(18000);
    Q = new Param(0.7);
    constructor(opts: any = {}) { super(); this.frequency.value = opts.frequency ?? 18000; this.Q.value = opts.Q ?? 0.7; rec.filters.push(this); }
  }
  class Player extends Base {
    loop = false;
    loopStart = 0;
    loopEnd = 1;
    playbackRate = 1;
    state = 'stopped';
    onstop?: () => void;
    starts: any[] = [];
    stops: any[] = [];
    disposed = false;
    buffer: any;
    constructor(buffer: any) { super(); this.buffer = buffer; rec.players.push(this); }
    start(time?: number, offset?: number, duration?: number) {
      this.state = 'started';
      this.starts.push({ time, offset, duration });
    }
    stop(time?: number) {
      this.state = 'stopped';
      this.stops.push(time);
      this.onstop?.();
    }
    dispose() { this.disposed = true; }
  }
  class ToneAudioBuffer {
    duration: number;
    loaded = true;
    raw: any;
    constructor(raw?: any) {
      if (raw && typeof raw === 'object' && 'duration' in raw) {
        this.duration = raw.duration;
        this.raw = raw;
      } else {
        this.duration = raw && typeof raw.duration === 'number' ? raw.duration : 2;
        this.raw = raw;
      }
      rec.buffers.push(this);
    }
    get() { return this.raw ?? { duration: this.duration, numberOfChannels: 1, length: 100, sampleRate: 44100, getChannelData: () => new Float32Array(100) }; }
    static fromUrl() {
      return rec.decode ? rec.decode().then(raw => new ToneAudioBuffer(raw)) : Promise.resolve(new ToneAudioBuffer({ duration: 2 }));
    }
  }
  return {
    Gain, Volume, Panner, Filter, Player, ToneAudioBuffer,
    Transport: { bpm: { value: 120 } },
    Frequency: (note: string) => ({
      toMidi: () => {
        const match = /^([A-G])(#?)(-?\d)$/.exec(note);
        if (!match) return 60;
        const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
        return (parseInt(match[3], 10) + 1) * 12 + base[match[1]] + (match[2] ? 1 : 0);
      },
    }),
    Time: (value: any) => ({ toSeconds: () => (typeof value === 'number' ? value : 0.5) }),
    now: () => 1,
    getContext: () => ({
      sampleRate: 44100,
      setTimeout: (cb: () => void, delay: number) => { rec.scheduled.push({ cb, delay }); return 0; },
    }),
  };
});

class FakeAudioBuffer {
  duration = 2;
  numberOfChannels = 1;
  length = 100;
  sampleRate = 44100;
  getChannelData() { return new Float32Array(100); }
  copyToChannel() {}
}

import { createInstrument } from '../../instruments';
import { getInstrumentPlugin, listInstrumentPlugins } from '../registry';
import { isAutomatableSpec, isNumericSpec } from '../params';
import { supportsInstrumentEnvelope } from '../envelope';
import '../builtins';

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const makeSampler = (instrumentParams: Record<string, string | number | boolean> = {}) => {
  const track = { instrument: 'sampler' as const, instrumentParams };
  return createInstrument(track);
};

describe('Sampler instrument plugin', () => {
  beforeEach(() => {
    rec.players.length = 0;
    rec.filters.length = 0;
    rec.gains.length = 0;
    rec.buffers.length = 0;
    rec.scheduled.length = 0;
    rec.decode = null;
    (globalThis as any).AudioBuffer = FakeAudioBuffer;
  });

  it('registers sample playback controls with valid automatable params', () => {
    const plugin = getInstrumentPlugin('sampler');
    expect(plugin).toBeDefined();
    expect(plugin!.name).toBe('Sampler');
    expect(listInstrumentPlugins().map(p => p.id)).toContain('sampler');
    expect(supportsInstrumentEnvelope(plugin)).toBe(true);
    const keys = plugin!.params.map(spec => spec.key);
    for (const key of ['rootMidi', 'tune', 'pitchTrack', 'start', 'end', 'loop', 'loopStart', 'loopEnd', 'reverse', 'oneShot', 'cutoff', 'q', 'level', 'pan']) {
      expect(keys).toContain(key);
    }
    for (const spec of plugin!.params) {
      if (spec.type === 'float' || spec.type === 'int') {
        expect(isNumericSpec(spec), spec.key).toBe(true);
        expect(isAutomatableSpec(spec), spec.key).toBe(true);
      }
    }
  });

  it('stays silent and queues triggers until the sample finishes loading', async () => {
    let resolveLoad: (value: any) => void = () => {};
    rec.decode = () => new Promise(resolve => { resolveLoad = resolve; });
    const voice = makeSampler({ sampleData: 'data:audio/wav;base64,AAAA' });
    expect(voice.ready).toBeDefined();
    voice.triggerAttackRelease('C4', 0.5, 2, 0.9);
    expect(rec.players).toHaveLength(0);
    resolveLoad({ duration: 2, numberOfChannels: 1, length: 100, sampleRate: 44100, getChannelData: () => new Float32Array(100) });
    await voice.ready;
    await flush();
    expect(rec.players.length).toBeGreaterThan(0);
    const player = rec.players[0];
    expect(player.starts[0].time).toBe(2);
    voice.dispose();
  });

  it('pitch-tracks notes relative to the root note and respects tune', async () => {
    const voice = makeSampler({ sampleData: 'data:audio/wav;base64,AAAA', rootMidi: 60, tune: 2 });
    await voice.ready;
    voice.triggerAttackRelease('C5', 0.25, 0, 0.8);
    const player = rec.players[0];
    expect(player.playbackRate).toBeCloseTo(Math.pow(2, 14 / 12), 5);
    voice.dispose();
  });

  it('applies trim, loop points and reverse playback buffer selection', async () => {
    const plain = makeSampler({ sampleData: 'data:audio/wav;base64,AAAA', start: 0.25, end: 0.75, loop: true, loopStart: 0.3, loopEnd: 0.6 });
    await plain.ready;
    plain.triggerAttackRelease('C4', 0.5, 0, 0.8);
    const player = rec.players[0];
    expect(player.loop).toBe(true);
    expect(player.starts[0].offset).toBeCloseTo(0.5, 5);
    expect(player.loopStart).toBeCloseTo(0.6, 5);
    expect(player.loopEnd).toBeCloseTo(1.2, 5);
    plain.dispose();

    rec.players.length = 0;
    const reversed = makeSampler({ sampleData: 'data:audio/wav;base64,AAAA', reverse: true });
    await reversed.ready;
    reversed.triggerAttackRelease('C4', 0.25, 0, 0.8);
    expect(rec.buffers.length).toBeGreaterThanOrEqual(2);
    reversed.dispose();
  });

  it('updates live controls and treats reverse as structural', async () => {
    const voice = makeSampler({ sampleData: 'data:audio/wav;base64,AAAA' });
    await voice.ready;
    expect(voice.supportsLiveParam?.('cutoff')).toBe(true);
    expect(voice.supportsLiveParam?.('loop')).toBe(true);
    expect(voice.supportsLiveParam?.('rootMidi')).toBe(true);
    expect(voice.supportsLiveParam?.('reverse')).toBe(false);
    expect(() => voice.setParam?.('cutoff', 900)).not.toThrow();
    expect(() => voice.setParam?.('q', 4)).not.toThrow();
    expect(() => voice.setParam?.('level', 0.5)).not.toThrow();
    expect(() => voice.setParam?.('pan', -0.4)).not.toThrow();
    expect(() => voice.setParam?.('loop', true)).not.toThrow();
    expect(() => voice.setParam?.('oneShot', true)).not.toThrow();
    expect(() => voice.setEnvelope?.({ attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.4 })).not.toThrow();
    expect(rec.filters[0].frequency.value).toBe(900);
    expect(rec.filters[0].Q.value).toBe(4);
    voice.dispose();
  });

  it('holds and releases notes with the sampler envelope', async () => {
    const voice = makeSampler({ sampleData: 'data:audio/wav;base64,AAAA' });
    await voice.ready;
    voice.triggerAttack?.('E4', 0, 0.8);
    expect(rec.players[0].state).toBe('started');
    voice.triggerRelease?.('E4', 1);
    expect(rec.players[0].stops.length).toBeGreaterThan(0);
    voice.releaseAll?.();
    expect(() => voice.dispose()).not.toThrow();
  });
});
