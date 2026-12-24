import { beforeEach, describe, expect, it, vi } from 'vitest';

const rec = vi.hoisted(() => ({
  counter: 0,
  edges: [] as [string, string][],
  nodes: new Map<string, any>(),
  created: [] as string[],
}));

const nativeCtxMock = () => {
  class NParam {
    value = 0;
    setValueAtTime() {}
    linearRampToValueAtTime() {}
    exponentialRampToValueAtTime() {}
    cancelScheduledValues() {}
  }
  class NNode {
    __kind = 'Native';
    __id = `native#${rec.counter++}`;
    connect(target: any) { rec.edges.push([this.__id, target?.__id ?? target?.input?.__id ?? 'destination']); return this; }
    disconnect(target?: any) { rec.edges = rec.edges.filter(([a, b]) => !(a === this.__id && (target === undefined || b === (target?.__id ?? target?.input?.__id ?? 'destination')))); return this; }
  }
  const node = (props: Record<string, any>) => Object.assign(new NNode(), props);
  const created = (kind: string, props: Record<string, any>) => {
    rec.created.push(kind);
    return node(props);
  };
  return {
    createGain: () => created('gain', { gain: new NParam() }),
    createBiquadFilter: () => created('biquad', { type: 'lowpass', frequency: new NParam(), Q: new NParam(), gain: new NParam() }),
    createDynamicsCompressor: () => created('compressor', { threshold: new NParam(), knee: new NParam(), ratio: new NParam(), attack: new NParam(), release: new NParam() }),
    createWaveShaper: () => created('waveshaper', { curve: null, oversample: 'none' }),
    createStereoPanner: () => created('panner', { pan: new NParam() }),
    createDelay: () => created('delay', { delayTime: new NParam() }),
    createConvolver: () => created('convolver', { buffer: null, normalize: true }),
    createOscillator: () => node({ type: 'sine', frequency: new NParam(), detune: new NParam(), start() {}, stop() {} }),
    createBufferSource: () => node({ buffer: null, loop: false, start() {}, stop() {} }),
    createBuffer: (channels: number, length: number, sampleRate: number) => ({
      numberOfChannels: channels, length, sampleRate,
      getChannelData: () => new Float32Array(length),
    }),
  };
};

vi.mock('tone', () => {
  class Rec {
    __id: string;
    __kind: string;
    disposed = false;
    constructor(kind: string, opts?: any) {
      this.__kind = kind;
      this.__id = `${kind}#${rec.counter++}`;
      rec.nodes.set(this.__id, this);
      if (opts?.channelCount !== undefined) (this as any).channelCount = opts.channelCount;
    }
    connect(target: any) { rec.edges.push([this.__id, target.__id ?? 'destination']); return this; }
    disconnect(target?: any) {
      rec.edges = rec.edges.filter(([a, b]) => !(a === this.__id && (target === undefined || b === (target.__id ?? 'destination'))));
      return this;
    }
    chain(...nodes: any[]) { let cur: any = this; for (const n of nodes) { cur.connect(n); cur = n; } return this; }
    toDestination() { return this; }
    dispose() { this.disposed = true; rec.edges = rec.edges.filter(([a, b]) => a !== this.__id && b !== this.__id); }
  }
  const p = () => ({ value: 0 });
  class Channel extends Rec { volume = p(); pan = p(); mute = false; solo = false; constructor(o?: any) { super('Channel', o); } }
  class Gain extends Rec { gain = { value: 1 }; input: any; constructor(o?: any) { super('Gain', o); this.input = { __id: this.__id, connect: (target: any) => this.connect(target), disconnect: (target?: any) => this.disconnect(target) }; } }
  class Meter extends Rec { getValue() { return -100; } constructor() { super('Meter'); } }
  class Compressor extends Rec { threshold = p(); ratio = p(); attack = p(); release = p(); knee = p(); constructor(o?: any) { super('Compressor', o); } }
  class Limiter extends Rec { threshold = p(); constructor(o?: any) { super('Limiter', o); } }
  class Reverb extends Rec { wet = p(); decay = 2; preDelay = 0.01; ready = Promise.resolve(); constructor(o?: any) { super('Reverb', o); } }
  class FeedbackDelay extends Rec { wet = p(); delayTime = { value: '8n' }; feedback = p(); constructor(o?: any) { super('FeedbackDelay', o); } }
  class EQ3 extends Rec { low = p(); mid = p(); high = p(); lowFrequency = p(); highFrequency = p(); constructor(o?: any) { super('EQ3', o); } }
  class BiquadFilter extends Rec { frequency = p(); Q = p(); gain = p(); type = 'peaking'; constructor(o?: any) { super('BiquadFilter', o); } }
  class Distortion extends Rec { distortion = 0; wet = p(); constructor(o?: any) { super('Distortion', o); } }
  class BitCrusher extends Rec { bits = p(); wet = p(); constructor(o?: any) { super('BitCrusher', o); } }
  class Filter extends Rec { frequency = p(); Q = p(); type = 'lowpass'; rolloff = -24; constructor(o?: any) { super('Filter', o); } }
  class Volume extends Rec { volume = p(); constructor(o?: any) { super('Volume', o); } }
  class WaveShaper extends Rec { constructor(c?: any) { super('WaveShaper', c); } }
  return {
    Channel, Gain, Meter, Compressor, Limiter, Reverb, FeedbackDelay, EQ3, BiquadFilter, Distortion, BitCrusher, Filter, Volume, WaveShaper,
    Destination: { __id: 'destination', volume: { value: 0 }, connect: vi.fn() },
    Transport: { bpm: { value: 120 } },
    getContext: () => ({ sampleRate: 44100, ...nativeCtxMock() }),
  };
});

import { MixerGraph } from './mixGraph';
import './plugins/builtins';
import { getEffectPlugin } from './plugins/registry';
import { createDefaultBuses } from '../store/dawStore';
import type { Bus, Track } from '../store/dawStore';
import * as Tone from 'tone';

const ctx = { sampleRate: 44100, bpm: 120, isOffline: false };
const track = (over: Partial<Track> = {}): Track => ({
  id: 't1', name: 'T', type: 'midi', volume: 0.8, pan: 0, isMuted: false, isSolo: false,
  color: '#fff', reverb: 0, delay: 0, ...over,
});

const kindEdges = () => rec.edges.map(([a, b]) => [rec.nodes.get(a)?.__kind ?? a, rec.nodes.get(b)?.__kind ?? b].join('->')).sort();
const channelOf = (graph: MixerGraph, id: string) => {
  const meter = graph.getMeter(id)!;
  const edge = rec.edges.find(([, b]) => b === (meter as any).__id);
  return rec.nodes.get(edge![0]);
};

beforeEach(() => {
  rec.counter = 0;
  rec.edges = [];
  rec.nodes.clear();
  rec.created = [];
});

describe('MixerGraph topology', () => {
  it('builds stereo channels that opt out of the Tone solo domain and never write mute', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    graph.sync({ tracks: [track({ isMuted: true })], buses: [], masterInserts: [] });
    const channel = channelOf(graph, 't1');
    expect(channel.channelCount).toBe(2);
    expect(channel.solo).toBe(true);
    expect(channel.mute).toBe(false);
    expect(channel.volume.value).toBe(-Infinity);
  });

  it('routes master through a compressor, limiter and soft-clipper', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    graph.sync({ tracks: [track()], buses: [], masterInserts: [] });
    const edges = kindEdges();
    expect(edges).toContain('Compressor->Limiter');
    expect(edges).toContain('Gain->WaveShaper');
    expect(edges).toContain('WaveShaper->destination');
  });

  it('keeps the track input node stable across insert changes (no instrument reconnect)', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    graph.sync({ tracks: [track()], buses: [], masterInserts: [] });
    const inputBefore = graph.getTrackInput('t1');
    graph.sync({ tracks: [track({ insertEffects: [{ id: 'fx', pluginId: 'distortion', params: { drive: 0.5 }, bypass: false }] })], buses: [], masterInserts: [] });
    expect(graph.getTrackInput('t1')).toBe(inputBefore);
    expect(kindEdges()).toContain('Gain->Distortion');
  });

  it('applies centralized solo: a soloed track silences its sibling', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    graph.sync({ tracks: [track({ id: 'a', isSolo: true }), track({ id: 'b' })], buses: [], masterInserts: [] });
    expect(channelOf(graph, 'a').volume.value).toBeCloseTo(-1.938, 2);
    expect(channelOf(graph, 'b').volume.value).toBe(-Infinity);
  });

  it('materializes legacy reverb as a post-fader send to the aux bus', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    graph.sync({ tracks: [track({ reverb: 0.5 })], buses: createDefaultBuses(), masterInserts: [] });
    // post-fader tap leaves the channel (not the input) toward a send gain
    expect(kindEdges()).toContain('Channel->Gain');
    expect(graph.getBusMeter('bus-reverb')).toBeDefined();
  });
});

describe('MixerGraph offline mode', () => {
  it('builds a minimal native graph without meters or Tone wrappers', () => {
    const offline = new MixerGraph(Tone.Destination as any, { sampleRate: 44100, bpm: 120, isOffline: true });
    offline.sync({ tracks: [track({ id: 'a', insertEffects: [{ id: 'fx', pluginId: 'eq3', params: { low: 2 }, bypass: false }] })], buses: createDefaultBuses(), masterInserts: [] });
    expect(rec.nodes.size).toBe(0);
    expect(rec.edges.length).toBeGreaterThan(0);
    expect(rec.edges.every(([a]) => a.startsWith('native#'))).toBe(true);
    expect(rec.edges.some(([, b]) => b === 'destination')).toBe(true);
    expect(offline.getTrackInput('a')).toBeDefined();
    expect(offline.getMeter('a')).toBeUndefined();
    expect(offline.getBusMeter('bus-reverb')).toBeUndefined();
    expect(offline.masterMeter).toBeNull();
    expect(() => offline.dispose()).not.toThrow();
  });

  it('skips visual plugin inserts when choosing the native offline mixer', () => {
    const offline = new MixerGraph(Tone.Destination as any, { sampleRate: 44100, bpm: 120, isOffline: true });
    offline.sync({
      tracks: [track({
        id: 'a',
        insertEffects: [
          { id: 'eq', pluginId: 'eq3', params: { low: 2 }, bypass: false },
          { id: 'vis', pluginId: 'spectrum', params: {}, bypass: false },
        ],
      })],
      buses: [],
      masterInserts: [],
    });
    expect(rec.nodes.size).toBe(0);
    expect((offline as any).native).toBeTruthy();
    expect(() => offline.dispose()).not.toThrow();
  });

  it('skips bypassed, neutral and unused-bus nodes in offline mode', () => {
    const offline = new MixerGraph(Tone.Destination as any, { sampleRate: 44100, bpm: 120, isOffline: true });
    offline.sync({
      tracks: [track({
        id: 'a',
        insertEffects: [
          { id: 'off', pluginId: 'eq3', params: { low: 0, mid: 0, high: 0 }, bypass: false },
          { id: 'byp', pluginId: 'distortion', params: { drive: 0.5 }, bypass: true },
        ],
      })],
      buses: createDefaultBuses(),
      masterInserts: [{ id: 'mfx', pluginId: 'eq3', params: { low: 0, mid: 0, high: 0 }, bypass: false }],
    });
    expect(rec.created.filter(kind => kind === 'convolver')).toHaveLength(0);
    expect(rec.created.filter(kind => kind === 'delay')).toHaveLength(0);
    expect(rec.created.filter(kind => kind === 'biquad')).toHaveLength(0); // neutral EQ7 graphs are skipped
    expect(rec.created.filter(kind => kind === 'waveshaper')).toHaveLength(1);
    expect(rec.created.filter(kind => kind === 'compressor')).toHaveLength(2);
    expect(rec.created.filter(kind => kind === 'panner')).toHaveLength(1);
  });

  it('builds active insert effects and only wired buses in offline mode', () => {
    const offline = new MixerGraph(Tone.Destination as any, { sampleRate: 44100, bpm: 120, isOffline: true });
    offline.sync({
      tracks: [track({
        id: 'a',
        reverb: 0.4,
        insertEffects: [
          { id: 'fx1', pluginId: 'eq3', params: { low: 2 }, bypass: false },
          { id: 'fx2', pluginId: 'distortion', params: { drive: 0.5, wet: 1 }, bypass: false },
        ],
      })],
      buses: createDefaultBuses().map(bus => bus.id === 'bus-reverb'
        ? { ...bus, insertEffects: [{ id: 'rv', pluginId: 'reverb', params: { decay: 1.5, wet: 1 }, bypass: false }] }
        : bus),
      masterInserts: [],
    });
    expect(rec.created.filter(kind => kind === 'biquad')).toHaveLength(7); // EQ7 uses seven band filters

    expect(rec.created.filter(kind => kind === 'waveshaper')).toHaveLength(2);
    expect(rec.created.filter(kind => kind === 'convolver')).toHaveLength(1);
    expect(rec.created.filter(kind => kind === 'panner')).toHaveLength(2);
  });
});

describe('MixerGraph live/offline parity', () => {
  const state = {
    tracks: [track({ id: 'a', volume: 0.7, pan: -0.3, reverb: 0.4, insertEffects: [{ id: 'fx1', pluginId: 'eq3', params: { low: 3 }, bypass: false }] }), track({ id: 'b', volume: 0.5, outputBus: 'bus-reverb' })],
    buses: createDefaultBuses(),
    masterInserts: [{ id: 'mfx', pluginId: 'limiter', params: { threshold: -2 }, bypass: false }],
  };

  const fingerprint = (graph: MixerGraph) => ({
    edges: kindEdges(),
    channels: ['a', 'b'].map(id => {
      const c = channelOf(graph, id);
      return [id, c.volume.value, c.pan.value, c.channelCount, c.solo, c.mute];
    }),
  });

  it('one-shot build equals incremental build for the same final state', () => {
    const oneShot = new MixerGraph(Tone.Destination as any, ctx);
    oneShot.sync(state);
    const oneShotFp = fingerprint(oneShot);

    rec.counter = 0; rec.edges = []; rec.nodes.clear();
    const incremental = new MixerGraph(Tone.Destination as any, ctx);
    incremental.sync({ tracks: [state.tracks[0]], buses: [], masterInserts: [] });
    incremental.sync({ tracks: state.tracks, buses: [], masterInserts: [] });
    incremental.sync({ tracks: state.tracks, buses: state.buses, masterInserts: [] });
    incremental.sync(state);
    const incrementalFp = fingerprint(incremental);

    expect(incrementalFp).toEqual(oneShotFp);
  });
});
describe('MixerGraph master fader and metronome routing', () => {
  it('applies the master volume before master dynamics and routes metronome post-fader', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    graph.sync({ tracks: [track()], buses: [], masterInserts: [] });
    const edges = kindEdges();
    expect(edges).toContain('Gain->Compressor');
    expect(edges).toContain('Compressor->Limiter');
    graph.setMasterVolume(0.5);
    const master = (graph as any).master;
    expect(master.fader.gain.value).toBe(0.5);
    expect((Tone.Destination as any).volume.value).toBe(0);
    const metronomeEdge = rec.edges.find(([a]) => a === (graph.getMetronomeInput() as any).__id);
    expect(rec.nodes.get(metronomeEdge![1])?.__kind).toBe('Compressor');
  });
});

describe('MixerGraph automation scheduling', () => {
  it('clamps overlapping automation ramps to the previous scheduled end time', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    graph.sync({ tracks: [track()], buses: [], masterInserts: [] });
    const channel = channelOf(graph, 't1');
    const events: { kind: string; time: number }[] = [];
    let lastTime = -Infinity;
    const record = (kind: string) => (_value: number, time: number) => {
      if (time < lastTime - 1e-9) throw new Error(`backwards schedule ${time} < ${lastTime}`);
      lastTime = time;
      events.push({ kind, time });
    };
    channel.volume.setValueAtTime = record('set');
    channel.volume.linearRampToValueAtTime = record('ramp');
    const target = { scope: 'track', trackId: 't1', param: 'volume' } as any;

    graph.applyAutomationTarget(target, 0.5, 0, 0.005);
    graph.applyAutomationTarget(target, 0.6, 0.005, 0.1);
    expect(() => graph.applyAutomationTarget(target, 0.7, 0.1, 0.1)).not.toThrow();

    expect(events.map(event => Number(event.time.toFixed(3)))).toEqual([0, 0.005, 0.005, 0.105, 0.105, 0.205]);
  });
});

describe('MixerGraph runtime performance', () => {
  it('toggles insert bypass without rebuilding the effect node', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    const fx = (bypass: boolean) => [{ id: 'fx', pluginId: 'distortion', params: { drive: 0.5 }, bypass }];
    graph.sync({ tracks: [track({ insertEffects: fx(false) })], buses: [], masterInserts: [] });
    const instancesBefore = [...rec.nodes.values()].filter(node => node.__kind === 'Distortion').length;
    graph.sync({ tracks: [track({ insertEffects: fx(true) })], buses: [], masterInserts: [] });
    graph.sync({ tracks: [track({ insertEffects: fx(false) })], buses: [], masterInserts: [] });
    expect([...rec.nodes.values()].filter(node => node.__kind === 'Distortion')).toHaveLength(instancesBefore);
  });

  it('skips unchanged effect parameters when syncing the same state', () => {
    const plugin = getEffectPlugin('eq3')!;
    const originalCreate = plugin.create;
    const initialSetParam = vi.fn();
    let calls = 0;
    const spy = vi.spyOn(plugin, 'create').mockImplementation((pluginCtx, initialParams) => {
      const instance = originalCreate(pluginCtx, initialParams);
      const originalSetParam = instance.setParam;
      instance.setParam = (key, value) => {
        if (calls > 0) initialSetParam(key, value);
        originalSetParam(key, value);
      };
      calls++;
      return instance;
    });
    try {
      const graph = new MixerGraph(Tone.Destination as any, ctx);
      const fx = [{ id: 'fx', pluginId: 'eq3', params: { low: 2, mid: 0, high: 0, lowFrequency: 250, highFrequency: 2500 }, bypass: false }];
      graph.sync({ tracks: [track({ insertEffects: fx })], buses: [], masterInserts: [] });
      initialSetParam.mockClear();
      graph.sync({ tracks: [track({ insertEffects: fx })], buses: [], masterInserts: [] });
      expect(initialSetParam).not.toHaveBeenCalled();
      graph.sync({ tracks: [track({ insertEffects: [{ ...fx[0], params: { ...fx[0].params, low: 4 } }] })], buses: [], masterInserts: [] });
      expect(initialSetParam).toHaveBeenCalledTimes(1);
      expect(initialSetParam).toHaveBeenCalledWith('low', 4);
    } finally {
      spy.mockRestore();
    }
  });

  it('reuses the send gain tap when only the send level changes', () => {
    const graph = new MixerGraph(Tone.Destination as any, ctx);
    const buses = createDefaultBuses();
    const sends = (level: number) => [{ id: 'send-1', busId: 'bus-reverb', level, preFader: false }];
    graph.sync({ tracks: [track({ sends: sends(0.2) } as any)], buses, masterInserts: [] });
    const strip = (graph as any).tracks.get('t1');
    const tapBefore = strip.sends.get('send-1');
    const gainCount = [...rec.nodes.values()].filter(node => node.__kind === 'Gain').length;
    graph.sync({ tracks: [track({ sends: sends(0.8) } as any)], buses, masterInserts: [] });
    expect(strip.sends.get('send-1')).toBe(tapBefore);
    expect(tapBefore.gain.gain.value).toBe(0.8);
    expect([...rec.nodes.values()].filter(node => node.__kind === 'Gain')).toHaveLength(gainCount);
  });
});
