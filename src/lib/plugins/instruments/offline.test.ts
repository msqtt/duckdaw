import { describe, expect, it } from 'vitest';
import { buildOfflineCoreVoice, createOfflineDrumKit } from './offline';
import { setOfflineRenderContext } from '../offlineContext';
import { createInstrument } from '../../instruments';
import '../builtins';

interface ParamCall { type: string; value: number; time: number; tc?: number }

function fakeOfflineContext(options?: { approach?: boolean }) {
  const gains: any[] = [];
  const starts: number[] = [];
  const panners: any[] = [];
  const delays: any[] = [];
  const filters: any[] = [];
  const bufferSources: any[] = [];
  const oscillators: any[] = [];
  const constantSources: any[] = [];
  const shapers: any[] = [];
  const splitters: any[] = [];
  const mergers: any[] = [];
  const periodicWaves: any[] = [];
  const edges: { source: any; target: any; args: any[] }[] = [];
  const param = (initial: number) => {
    const calls: ParamCall[] = [];
    const node: any = {
      value: initial,
      calls,
      setValueAtTime(value: number, time: number) { calls.push({ type: 'set', value, time }); this.value = value; },
      linearRampToValueAtTime(value: number, time: number) { calls.push({ type: 'ramp', value, time }); },
      exponentialRampToValueAtTime(value: number, time: number) { calls.push({ type: 'exp', value, time }); },
      cancelScheduledValues() {},
      cancelAndHoldAtTime(time: number) { calls.push({ type: 'hold', value: 0, time }); },
    };
    if (options?.approach) {
      node.setTargetAtTime = (value: number, time: number, tc: number) => {
        calls.push({ type: 'target', value, time, tc });
      };
    }
    return node;
  };
  const connectable = (extra: Record<string, any>) => ({
    connections: [] as { target: any; args: any[] }[],
    connect(target: any, ...args: any[]) {
      const entry = { target, args };
      this.connections.push(entry);
      edges.push({ source: this, target, args });
      return this;
    },
    disconnect() {},
    ...extra,
  });
  return {
    gains,
    starts,
    panners,
    delays,
    filters,
    bufferSources,
    oscillators,
    constantSources,
    shapers,
    splitters,
    mergers,
    periodicWaves,
    edges,
    sampleRate: 48000,
    createGain: () => {
      const node = connectable({ gain: param(1) });
      gains.push(node);
      return node;
    },
    createBiquadFilter: () => {
      const node = connectable({ type: 'lowpass', frequency: param(1000), Q: param(1), gain: param(0) });
      filters.push(node);
      return node;
    },
    createWaveShaper: () => {
      const node = connectable({ curve: null, oversample: 'none' });
      shapers.push(node);
      return node;
    },
    createDelay: () => {
      const node = connectable({ delayTime: param(0) });
      delays.push(node);
      return node;
    },
    createStereoPanner: () => {
      const node = connectable({ pan: param(0) });
      panners.push(node);
      return node;
    },
    createChannelSplitter: () => {
      const node = connectable({});
      splitters.push(node);
      return node;
    },
    createChannelMerger: () => {
      const node = connectable({});
      mergers.push(node);
      return node;
    },
    createPeriodicWave: (real: Float32Array, imag: Float32Array) => {
      const wave = { real, imag };
      periodicWaves.push(wave);
      return wave;
    },
    createBufferSource: () => {
      const node = connectable({
        buffer: null,
        loop: false,
        start: (time = 0) => { starts.push(time); },
        stop() {},
      });
      bufferSources.push(node);
      return node;
    },
    createOscillator: () => {
      const node = connectable({
        type: 'sine',
        periodicWave: null,
        frequency: param(440),
        detune: param(0),
        setPeriodicWave(wave: any) { this.periodicWave = wave; },
        start: (time = 0) => { starts.push(time); },
        stop() {},
      });
      oscillators.push(node);
      return node;
    },
    createConstantSource: () => {
      const node = connectable({
        offset: param(0),
        start: (time = 0) => { starts.push(time); },
        stop() {},
      });
      constantSources.push(node);
      return node;
    },
    createBuffer: (channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (channel: number) => data[channel],
      };
    },
  };
}

function reaches(start: any, target: any, seen = new Set<any>()): boolean {
  if (start === target) return true;
  if (!start || typeof start !== 'object' || seen.has(start)) return false;
  seen.add(start);
  if (!Array.isArray(start.connections)) return false;
  return start.connections.some((edge: any) => reaches(edge.target, target, seen));
}

const coreParams = {
  osc: 'sawtooth', unison: 1, spread: 0, sub: 0, subOct: 1,
  cutoff: 500, q: 1, fenv: 2, fa: 0.01, fd: 0.2, fs: 0.5, fr: 0.2,
  attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.2,
  drive: 0, crush: 0, lfoRate: '8n', lfoDepth: 0, lfoTo: 'filter' as const,
  glide: 0, level: 0.7,
};

describe('offline drum kit', () => {
  it('keeps voices silent until triggered and applies the component level to the envelope', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const kit = createOfflineDrumKit({ sampleRate: 48000, bpm: 120, isOffline: true } as any);
      expect(ctx.gains).toHaveLength(1); // only the kit output gain before any hit
      kit.triggerAttackRelease('F#2', 0.25, 2, 0.8);
      const scheduled = ctx.gains.filter(gain => gain.gain.calls.length > 0);
      expect(scheduled).toHaveLength(1);
      expect(scheduled[0].gain.value).toBe(0);
      expect(scheduled[0].gain.calls[0]).toMatchObject({ type: 'set', value: 0, time: 2 });
      const attack = scheduled[0].gain.calls.find(call => call.value > 0);
      expect(attack?.value).toBeCloseTo(0.8 * 0.45, 6); // velocity * hatClosed level
      expect(attack?.time).toBeGreaterThan(2);
      kit.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('creates every component voice at zero gain so multi-component hits stay silent before their start', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const kit = createOfflineDrumKit({ sampleRate: 48000, bpm: 120, isOffline: true } as any);
      kit.triggerAttackRelease('D2', 0.25, 1.5, 0.5);
      const voices = ctx.gains.filter(gain => gain.gain.calls.length > 0);
      expect(voices).toHaveLength(2); // snareNoise + snareBody
      for (const voice of voices) {
        expect(voice.gain.value).toBe(0);
        expect(voice.gain.calls[0]).toMatchObject({ type: 'set', value: 0, time: 1.5 });
      }
      const peaks = voices
        .map(voice => voice.gain.calls.find((call: ParamCall) => call.value > 0)?.value)
        .sort((a: number, b: number) => a - b);
      expect(peaks[0]).toBeCloseTo(0.5 * 0.5, 6); // snareBody
      expect(peaks[1]).toBeCloseTo(0.5 * 0.7, 6); // snareNoise
      kit.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('routes snare noise through the amplitude envelope and bandpass tone filter', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const kit = createOfflineDrumKit({ sampleRate: 48000, bpm: 120, isOffline: true } as any);
      kit.triggerAttackRelease('D2', 0.25, 1, 0.8);
      const noise = ctx.bufferSources.find(source => source.loop === true);
      expect(noise).toBeDefined();
      const scheduled = ctx.gains.filter(gain => gain.gain.calls.length > 0);
      expect(scheduled).toHaveLength(2);
      const envelope = noise.connections.map((edge: any) => edge.target).find((target: any) =>
        scheduled.includes(target));
      expect(envelope).toBeDefined();
      const bandpass = ctx.filters.find(node => node.type === 'bandpass' && node.frequency.value === 1800);
      expect(bandpass).toBeDefined();
      expect(bandpass!.Q.value).toBeCloseTo(0.9, 6);
      expect(envelope.connections.some((edge: any) => edge.target === bandpass)).toBe(true);
      kit.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('renders hi-hats as an inharmonic square-wave bank instead of white noise', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const kit = createOfflineDrumKit({ sampleRate: 48000, bpm: 120, isOffline: true } as any);
      kit.triggerAttackRelease('F#2', 0.25, 1, 0.8);
      expect(ctx.bufferSources).toHaveLength(0);
      const partials = [205.3, 304.4, 369.6, 522.7, 540, 800];
      expect(ctx.oscillators.map(osc => osc.type)).toEqual(partials.map(() => 'square'));
      expect(ctx.oscillators.map(osc => osc.frequency.value)).toEqual(partials);
      const highpass = ctx.filters.find(node => node.type === 'highpass' && node.frequency.value === 7500);
      const lowpasses = ctx.filters.filter(node => node.type === 'lowpass' && node.frequency.value === 11000);
      expect(highpass).toBeDefined();
      expect(lowpasses).toHaveLength(2);
      for (const lowpass of lowpasses) expect(lowpass.Q.value).toBeCloseTo(0.7, 6);
      const scheduled = ctx.gains.filter(gain => gain.gain.calls.length > 0);
      expect(scheduled).toHaveLength(1);
      for (const osc of ctx.oscillators) {
        const partialGain = osc.connections.map((edge: any) => edge.target).find((target: any) =>
          Math.abs(target.gain.value - 0.8) < 1e-9);
        expect(partialGain).toBeDefined();
        expect(partialGain.connections.some((edge: any) => edge.target === scheduled[0])).toBe(true);
      }
      expect(scheduled[0].connections.some((edge: any) => edge.target === highpass)).toBe(true);
      expect(highpass.connections.some((edge: any) => edge.target === lowpasses[0])).toBe(true);
      expect(lowpasses[0].connections.some((edge: any) => edge.target === lowpasses[1])).toBe(true);
      kit.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('renders the open hat as filtered white noise while the envelope decays', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const kit = createOfflineDrumKit({ sampleRate: 48000, bpm: 120, isOffline: true } as any);
      kit.triggerAttackRelease('A#2', 0.5, 1, 0.8);
      expect(ctx.oscillators).toHaveLength(0);
      const noise = ctx.bufferSources.find(source => source.loop === true);
      expect(noise).toBeDefined();
      const highpass = ctx.filters.find(node => node.type === 'highpass' && node.frequency.value === 6800);
      expect(highpass).toBeDefined();
      expect(highpass!.Q.value).toBeCloseTo(0.7, 6);
      expect(noise.connections.some((edge: any) => edge.target === highpass)).toBe(false);
      const scheduled = ctx.gains.filter(gain => gain.gain.calls.length > 0);
      expect(scheduled).toHaveLength(1);
      expect(scheduled[0].gain.calls[0]).toMatchObject({ type: 'set', value: 0, time: 1 });
      const attack = scheduled[0].gain.calls.find((call: ParamCall) => call.value > 0);
      expect(attack?.value).toBeCloseTo(0.8 * 0.4, 6);
      expect(scheduled[0].connections.some((edge: any) => edge.target === highpass)).toBe(true);
      kit.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('retriggers one drum voice with a 0.5ms micro-offset for overlapping hits', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const kit = createOfflineDrumKit({ sampleRate: 48000, bpm: 120, isOffline: true } as any);
      kit.triggerAttackRelease('F#2', 0.25, 1, 0.8);
      kit.triggerAttackRelease('F#2', 0.25, 1, 0.8);
      const scheduled = ctx.gains.filter(gain => gain.gain.calls.length > 0);
      expect(scheduled).toHaveLength(1);
      const setTimes = scheduled[0].gain.calls
        .filter((call: ParamCall) => call.type === 'set' && call.value === 0)
        .map((call: ParamCall) => call.time);
      expect(setTimes).toContain(1);
      expect(setTimes.some(time => Math.abs(time - 1.0005) < 1e-6)).toBe(true);
      kit.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('anchors a retriggered drum envelope at its start when the prior hit has finished', () => {
    const ctx = fakeOfflineContext({ approach: true });
    setOfflineRenderContext(ctx as any, 120);
    try {
      const kit = createOfflineDrumKit({ sampleRate: 48000, bpm: 120, isOffline: true } as any);
      kit.triggerAttackRelease('F#2', 0.25, 1, 0.8);
      kit.triggerAttackRelease('F#2', 0.25, 1.5, 0.8);
      const scheduled = ctx.gains.filter(gain => gain.gain.calls.length > 0);
      expect(scheduled).toHaveLength(1);
      const calls: ParamCall[] = scheduled[0].gain.calls;
      const anchorIndex = calls.findIndex(call =>
        call.type === 'set' && call.value === 0 && Math.abs(call.time - 1.5) < 1e-9);
      const attackIndex = calls.findIndex((call, index) =>
        index > anchorIndex && call.type === 'ramp' && call.value > 0 && Math.abs(call.time - 1.501) < 1e-6);
      expect(anchorIndex).toBeGreaterThanOrEqual(0);
      expect(attackIndex).toBeGreaterThan(anchorIndex);
      kit.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('holds a still-ringing drum voice when retriggered without snapping it to zero', () => {
    const ctx = fakeOfflineContext({ approach: true });
    setOfflineRenderContext(ctx as any, 120);
    try {
      const kit = createOfflineDrumKit({ sampleRate: 48000, bpm: 120, isOffline: true } as any);
      kit.triggerAttackRelease('F#2', 0.25, 1, 0.8);
      kit.triggerAttackRelease('F#2', 0.25, 1.02, 0.8);
      const scheduled = ctx.gains.filter(gain => gain.gain.calls.length > 0);
      const calls: ParamCall[] = scheduled[0].gain.calls;
      expect(calls.some(call => call.type === 'hold' && Math.abs(call.time - 1.02) < 1e-9)).toBe(true);
      expect(calls.some(call => call.type === 'set' && call.value === 0 && Math.abs(call.time - 1.02) < 1e-9)).toBe(false);
      kit.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });
});

describe('offline poly synth voice stealing', () => {
  it('fades a stolen voice to zero before retriggering instead of snapping its gain', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const voice = createInstrument({
        instrument: 'piano',
        env: { attack: 0.015, decay: 2.2, sustain: 0.18, release: 2.6 },
      });
      const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      const notes = Array.from({ length: 33 }, (_, index) => `${names[index % 12]}${2 + Math.floor(index / 12)}`);
      for (const note of notes.slice(0, 32)) voice.triggerAttackRelease(note, 1, 0.1, 0.3);
      const simultaneousVoices = ctx.gains.filter((gain: any) =>
        gain.gain.calls.some((call: ParamCall) => call.type === 'set' && Math.abs(call.time - 0.1) < 1e-9));
      expect(simultaneousVoices).toHaveLength(32);
      voice.triggerAttackRelease(notes[32], 1, 0.5, 0.3);
      const stolen = ctx.gains.filter((gain: any) =>
        gain.gain.calls.some((call: ParamCall) => call.type === 'hold' && Math.abs(call.time - 0.495) < 1e-6));
      expect(stolen).toHaveLength(1);
      const calls: ParamCall[] = stolen[0].gain.calls;
      const holdIndex = calls.findIndex(call => call.type === 'hold');
      const fadeIndex = calls.findIndex((call, index) =>
        index > holdIndex && call.type === 'ramp' && call.value === 0 && call.time < 0.5);
      const retriggerIndex = calls.findIndex((call, index) =>
        index > fadeIndex && call.type === 'set' && call.value === 0 && Math.abs(call.time - 0.5) < 1e-9);
      expect(holdIndex).toBeGreaterThanOrEqual(0);
      expect(fadeIndex).toBeGreaterThan(holdIndex);
      expect(retriggerIndex).toBeGreaterThan(fadeIndex);
      expect(calls[fadeIndex].time).toBeGreaterThan(0.495);
      expect(calls[fadeIndex].time).toBeLessThan(0.5);
      voice.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });
});

describe('offline Omni stereo chorus', () => {
  it('renders chorus as two decorrelated modulated delays split into stereo with equal-power wet', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const voice = createInstrument({
        instrument: 'omni',
        instrumentParams: { chorus: 0.4, drive: 0, crush: 0, lfoDepth: 0, delayMix: 0 },
      });
      voice.triggerAttackRelease('C4', 1, 0, 0.8);
      expect(ctx.splitters).toHaveLength(1);
      expect(ctx.mergers).toHaveLength(1);
      expect(ctx.delays).toHaveLength(2);
      for (const delay of ctx.delays) {
        expect(delay.delayTime.value).toBeCloseTo(0.0035, 6);
      }
      const deviation = 0.0035 * 0.55;
      const lfoGains = ctx.gains
        .map(node => node.gain.value)
        .filter(value => Math.abs(Math.abs(value) - deviation) < 1e-9)
        .sort((a, b) => a - b);
      expect(lfoGains).toHaveLength(2);
      expect(lfoGains[0]).toBeCloseTo(-deviation, 9);
      expect(lfoGains[1]).toBeCloseTo(deviation, 9);
      const dry = Math.cos((0.4 * Math.PI) / 2);
      const wet = Math.sin((0.4 * Math.PI) / 2);
      expect(ctx.gains.some(node => Math.abs(node.gain.value - dry) < 1e-9)).toBe(true);
      expect(ctx.gains.some(node => Math.abs(node.gain.value - wet) < 1e-9)).toBe(true);
      expect(ctx.oscillators.some(osc => osc.periodicWave)).toBe(true);
      voice.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });
});

describe('offline Tone DSP parity', () => {
  it('uses exponential approach ramps for amplitude decay and release', () => {
    const ctx = fakeOfflineContext({ approach: true });
    setOfflineRenderContext(ctx as any, 120);
    try {
      const voice = createInstrument({
        instrument: 'piano',
        env: { attack: 0.02, decay: 1, sustain: 0.4, release: 1 },
      });
      voice.triggerAttackRelease('C4', 1, 0.25, 0.8);
      const amp = ctx.gains.find(node =>
        node.gain.calls.some((call: ParamCall) => call.type === 'ramp' && Math.abs(call.value - 0.8) < 1e-9));
      expect(amp).toBeDefined();
      const calls: ParamCall[] = amp!.gain.calls;
      expect(calls[0]).toMatchObject({ type: 'set', value: 0, time: 0.25 });
      const attack = calls.find(call => call.type === 'ramp' && Math.abs(call.value - 0.8) < 1e-9);
      expect(attack?.time).toBeCloseTo(0.27, 6);
      const tc = Math.log(2) / Math.log(200);
      const decayTarget = calls.find(call =>
        call.type === 'target' && Math.abs(call.value - 0.8 * 0.4) < 1e-9);
      expect(decayTarget?.time).toBeCloseTo(0.27, 6);
      expect(decayTarget?.tc).toBeCloseTo(tc, 9);
      const releaseTarget = calls.find(call =>
        call.type === 'target' && call.value === 0 && Math.abs(call.time - 1.25) < 1e-9);
      expect(releaseTarget?.tc).toBeCloseTo(tc, 9);
      voice.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('drives filter envelopes from a normalized constant source range', () => {
    const ctx = fakeOfflineContext({ approach: true });
    setOfflineRenderContext(ctx as any, 120);
    try {
      const voice = createInstrument({ instrument: 'supersaw' });
      voice.triggerAttackRelease('C4', 0.5, 0.1, 0.8);
      expect(ctx.constantSources).toHaveLength(1);
      const source = ctx.constantSources[0];
      expect(source.offset.calls[0]).toMatchObject({ type: 'set', value: 0, time: 0.1 });
      const attack = source.offset.calls.find((call: ParamCall) => call.type === 'ramp' && call.value === 1);
      expect(attack?.time).toBeCloseTo(0.12, 6);
      const decayTarget = source.offset.calls.find((call: ParamCall) =>
        call.type === 'target' && Math.abs(call.value - 0.35) < 1e-9);
      expect(decayTarget?.time).toBeCloseTo(0.12, 6);
      const shaper = ctx.shapers[0];
      expect(shaper.curve).toHaveLength(4097);
      expect(source.connections.some((edge: any) => edge.target === shaper)).toBe(true);
      const rangeValue = 250 * Math.pow(2, 4.5) - 250;
      const range = ctx.gains.find(node => Math.abs(node.gain.value - rangeValue) < 1e-6);
      expect(range).toBeDefined();
      expect(shaper.connections.some((edge: any) => edge.target === range)).toBe(true);
      expect(ctx.filters).toHaveLength(2);
      for (const filter of ctx.filters) {
        expect(range.connections.some((edge: any) => edge.target === filter.frequency)).toBe(true);
      }
      voice.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('keeps Core live cutoff and Q edits on the post chain without rewriting voice filter config', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const voice = buildOfflineCoreVoice({ ...coreParams }, { sampleRate: 48000, bpm: 120, isOffline: true });
      voice.triggerAttackRelease('C2', 1.5, 0, 0.8);
      voice.setParam('cutoff', 3000);
      voice.setParam('q', 8);
      expect(ctx.filters.filter(node => node.frequency.value === 3000 && node.Q.value === 8)).toHaveLength(2);
      voice.triggerAttackRelease('D2', 0.5, 1, 0.8);
      expect(ctx.filters.filter(node => node.frequency.value === 500 && node.Q.value === 1)).toHaveLength(4);
      voice.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('routes the Core sub oscillator around the distortion and filter chain', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const voice = buildOfflineCoreVoice({
        ...coreParams, sub: 0.5, cutoff: 500, lfoDepth: 0, drive: 0.4,
      }, { sampleRate: 48000, bpm: 120, isOffline: true });
      voice.triggerAttackRelease('C2', 0.5, 0, 0.8);
      const scheduled = ctx.gains.filter(node => node.gain.calls.length > 0);
      expect(scheduled).toHaveLength(2); // main envelope + sub envelope
      const reachesShaper = scheduled.map(node => reaches(node, ctx.shapers[0]));
      expect(reachesShaper.filter(Boolean)).toHaveLength(1);
      voice.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });

  it('reuses an omni voice for overlapping one-shots beyond eight voices', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const voice = createInstrument({
        instrument: 'omni',
        instrumentParams: { chorus: 0, drive: 0, crush: 0, lfoDepth: 0, delayMix: 0, sub: 0, noise: 0 },
      });
      const notes = ['C3', 'D3', 'E3', 'F3', 'G3', 'A3', 'B3', 'C4'];
      for (const note of notes) voice.triggerAttackRelease(note, 1, 0.1, 0.8);
      const gainCount = ctx.gains.length;
      const oscillatorCount = ctx.oscillators.length;
      voice.triggerAttackRelease('D4', 1, 0.5, 0.8);
      expect(ctx.gains.length).toBe(gainCount);
      expect(ctx.oscillators.length).toBe(oscillatorCount);
      const reused = ctx.gains.filter(node =>
        node.gain.calls.some((call: ParamCall) => call.type === 'set' && call.value === 0 && Math.abs(call.time - 0.1) < 1e-9) &&
        node.gain.calls.some((call: ParamCall) => call.type === 'set' && call.value === 0 && Math.abs(call.time - 0.5) < 1e-9));
      expect(reused.length).toBeGreaterThanOrEqual(1);
      voice.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });
});
