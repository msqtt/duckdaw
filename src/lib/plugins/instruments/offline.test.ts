import { describe, expect, it } from 'vitest';
import { createOfflineDrumKit } from './offline';
import { setOfflineRenderContext } from '../offlineContext';
import { createInstrument } from '../../instruments';
import '../builtins';

interface ParamCall { type: string; value: number; time: number }

function fakeOfflineContext() {
  const gains: any[] = [];
  const starts: number[] = [];
  const panners: any[] = [];
  const delays: any[] = [];
  const param = (initial: number) => {
    const calls: ParamCall[] = [];
    return {
      value: initial,
      calls,
      setValueAtTime(value: number, time: number) { calls.push({ type: 'set', value, time }); },
      linearRampToValueAtTime(value: number, time: number) { calls.push({ type: 'ramp', value, time }); },
      exponentialRampToValueAtTime(value: number, time: number) { calls.push({ type: 'exp', value, time }); },
      cancelScheduledValues() {},
    };
  };
  const connectable = (extra: Record<string, any>) => ({
    connect() { return this; },
    disconnect() {},
    ...extra,
  });
  return {
    gains,
    starts,
    panners,
    delays,
    sampleRate: 48000,
    createGain: () => {
      const node = connectable({ gain: param(1) });
      gains.push(node);
      return node;
    },
    createBiquadFilter: () => connectable({ type: 'lowpass', frequency: param(1000), Q: param(1) }),
    createWaveShaper: () => connectable({ curve: null, oversample: 'none' }),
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
    createBufferSource: () => connectable({
      buffer: null,
      loop: false,
      start: (time = 0) => { starts.push(time); },
      stop() {},
    }),
    createOscillator: () => connectable({
      type: 'sine',
      frequency: param(440),
      detune: param(0),
      start: (time = 0) => { starts.push(time); },
      stop() {},
    }),
    createBuffer: (_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    }),
  };
}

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
});

describe('offline Omni stereo chorus', () => {
  it('renders chorus as two decorrelated modulated delays panned hard left and right', () => {
    const ctx = fakeOfflineContext();
    setOfflineRenderContext(ctx as any, 120);
    try {
      const voice = createInstrument({
        instrument: 'omni',
        instrumentParams: { chorus: 0.4, drive: 0, crush: 0, lfoDepth: 0, delayMix: 0 },
      });
      voice.triggerAttackRelease('C4', 1, 0, 0.8);
      expect(ctx.delays.length).toBeGreaterThanOrEqual(2);
      expect(ctx.panners.map(node => node.pan.value).sort((a, b) => a - b)).toEqual([-1, 1]);
      voice.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });
});
