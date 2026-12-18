import { describe, expect, it } from 'vitest';
import { setOfflineRenderContext } from '../offlineContext';
import { createRawOfflineEffect, nativeDbToGain } from './offline';

interface ParamCall { type: string; value: number; time?: number; tc?: number }

function fakeEffectContext(bpm = 120, sampleRate = 48000) {
  const gains: any[] = [];
  const biquads: any[] = [];
  const shapers: any[] = [];
  const compressors: any[] = [];
  const convolvers: any[] = [];
  const delays: any[] = [];
  const buffers: any[] = [];
  const param = (initial: number) => {
    const calls: ParamCall[] = [];
    return {
      value: initial,
      calls,
      setValueAtTime(value: number, time: number) { calls.push({ type: 'set', value, time }); this.value = value; },
      linearRampToValueAtTime(value: number, time: number) { calls.push({ type: 'ramp', value, time }); },
      cancelScheduledValues() {},
    };
  };
  const connectable = (extra: Record<string, any>) => ({
    connect() { return this; },
    disconnect() {},
    ...extra,
  });
  const context = {
    sampleRate,
    gains,
    biquads,
    shapers,
    compressors,
    convolvers,
    delays,
    buffers,
    createGain: () => {
      const node = connectable({ gain: param(1) });
      gains.push(node);
      return node;
    },
    createBiquadFilter: () => {
      const node = connectable({ type: 'lowpass', frequency: param(350), Q: param(1), gain: param(0) });
      biquads.push(node);
      return node;
    },
    createWaveShaper: () => {
      const node = connectable({ curve: null, oversample: 'none' });
      shapers.push(node);
      return node;
    },
    createDynamicsCompressor: () => {
      const node = connectable({
        threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0),
      });
      compressors.push(node);
      return node;
    },
    createConvolver: () => {
      const node = connectable({ normalize: false, buffer: null });
      convolvers.push(node);
      return node;
    },
    createDelay: () => {
      const node = connectable({ delayTime: param(0) });
      delays.push(node);
      return node;
    },
    createBuffer: (channels: number, length: number, rate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const buffer = {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        data,
        getChannelData: (channel: number) => data[channel],
      };
      buffers.push(buffer);
      return buffer;
    },
  };
  return context;
}

function withContext<T>(ctx: ReturnType<typeof fakeEffectContext>, bpm: number, run: () => T): T {
  setOfflineRenderContext(ctx as any, bpm);
  try {
    return run();
  } finally {
    setOfflineRenderContext(null);
  }
}

const pluginContext = (sampleRate = 48000, bpm = 120) => ({ sampleRate, bpm, isOffline: true });

describe('raw offline effects', () => {
  it('uses a soft-knee limiter matching the live Limiter plugin', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      const effect = createRawOfflineEffect('limiter', { threshold: -1 }, pluginContext());
      expect(effect).not.toBeNull();
      expect(ctx.compressors).toHaveLength(1);
      expect(ctx.compressors[0].threshold.value).toBe(-1);
      expect(ctx.compressors[0].knee.value).toBe(30);
      expect(ctx.compressors[0].ratio.value).toBe(20);
      expect(ctx.compressors[0].attack.value).toBeCloseTo(0.003, 6);
      expect(ctx.compressors[0].release.value).toBeCloseTo(0.01, 6);
      effect?.dispose();
    });
  });

  it('configures the compressor with all live parameters and updates them in place', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      const effect = createRawOfflineEffect('compressor', {
        threshold: -22, ratio: 6, attack: 0.02, release: 0.3, knee: 12,
      }, pluginContext())!;
      const comp = ctx.compressors[0];
      expect(comp.threshold.value).toBe(-22);
      expect(comp.ratio.value).toBe(6);
      expect(comp.attack.value).toBe(0.02);
      expect(comp.release.value).toBe(0.3);
      expect(comp.knee.value).toBe(12);
      effect.setParam('threshold', -8);
      effect.setParam('ratio', 10.5);
      expect(comp.threshold.value).toBe(-8);
      expect(comp.ratio.value).toBe(10.5);
      effect.dispose();
    });
  });

  it('builds the live 7-band parametric EQ as a cascade of biquad filters', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      const effect = createRawOfflineEffect('eq3', {
        low: 3, lowFrequency: 200,
        mid: -2, midFrequency: 1000, midQ: 2.5,
        band3Gain: 5, band3Frequency: 5000, band3Q: 4,
        high: 4, highFrequency: 3000,
      }, pluginContext())!;
      expect(ctx.biquads).toHaveLength(7);
      expect(ctx.biquads.map(node => node.type)).toEqual(['lowshelf', 'peaking', 'peaking', 'peaking', 'peaking', 'peaking', 'highshelf']);
      expect(ctx.biquads.map(node => node.frequency.value)).toEqual([200, 250, 1000, 5000, 6000, 10000, 3000]);
      expect(ctx.biquads.map(node => node.gain.value)).toEqual([3, 0, -2, 5, 0, 0, 4]);
      expect(ctx.biquads[2].Q.value).toBe(2.5);
      expect(ctx.biquads[3].Q.value).toBe(4);
      expect(ctx.biquads[0].Q.value).toBeCloseTo(0.7071, 4);

      effect.setParam('low', 6);
      expect(ctx.biquads[0].gain.value).toBe(6);
      effect.setParam('lowFrequency', 120);
      expect(ctx.biquads[0].frequency.value).toBe(120);
      effect.setParam('midFrequency', 650);
      expect(ctx.biquads[2].frequency.value).toBe(650);
      effect.setParam('band3Q', 1.5);
      expect(ctx.biquads[3].Q.value).toBe(1.5);
      effect.setParamAtTime!('band4Gain', 8, 0.5, 0.25);
      const ramp = ctx.biquads[4].gain.calls.find((call: ParamCall) => call.type === 'ramp');
      expect(ramp).toMatchObject({ value: 8 });
      expect(ramp?.time).toBeCloseTo(0.75, 6);
      effect.dispose();
    });
  });

  it('skips a neutral EQ7 graph in the offline fast path', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      expect(createRawOfflineEffect('eq3', { low: 0, mid: 0, high: 0 }, pluginContext(), { skipNeutral: true })).toBeNull();
      expect(ctx.biquads).toHaveLength(0);
      expect(createRawOfflineEffect('eq3', { low: 0, mid: 1.5, high: 0 }, pluginContext(), { skipNeutral: true })).not.toBeNull();
      expect(ctx.biquads).toHaveLength(7);
    });
  });

  it('crossfades wet effects with equal-power gains and keeps them live-updatable', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      const effect = createRawOfflineEffect('distortion', { drive: 0.5, wet: 0.5 }, pluginContext())!;
      const expected = Math.SQRT1_2;
      const mixGains = ctx.gains.filter(node => Math.abs(node.gain.value - expected) < 1e-6);
      expect(mixGains).toHaveLength(2);
      effect.setParam('wet', 0);
      const dryState = mixGains.map(node => node.gain.value).sort((a, b) => a - b);
      expect(dryState[0]).toBeCloseTo(0, 9);
      expect(dryState[1]).toBeCloseTo(1, 9);
      effect.setParam('wet', 1);
      const wetState = mixGains.map(node => node.gain.value).sort((a, b) => a - b);
      expect(wetState[0]).toBeCloseTo(0, 9);
      expect(wetState[1]).toBeCloseTo(1, 9);
      effect.dispose();
    });
  });

  it('builds cascaded filter stages and schedules cutoff ramps on every stage', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      const effect = createRawOfflineEffect('filter', {
        type: 'lowpass', cutoff: 800, q: 4, rolloff: -24,
      }, pluginContext())!;
      expect(ctx.biquads).toHaveLength(2);
      for (const stage of ctx.biquads) {
        expect(stage.type).toBe('lowpass');
        expect(stage.frequency.value).toBe(800);
        expect(stage.Q.value).toBe(4);
      }
      effect.setParamAtTime!('cutoff', 2000, 0.5, 0.25);
      for (const stage of ctx.biquads) {
        const ramp = stage.frequency.calls.find((call: ParamCall) => call.type === 'ramp');
        expect(ramp).toMatchObject({ value: 2000 });
        expect(ramp?.time).toBeCloseTo(0.75, 6);
      }
      effect.setParam('q', 1.5);
      expect(ctx.biquads.every(stage => stage.Q.value === 1.5)).toBe(true);
      effect.dispose();
    });
  });

  it('clamps feedback delay times and feedback gains to the live plugin range', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      const effect = createRawOfflineEffect('delay', {
        delayTime: '8n', feedback: 0.5, wet: 1,
      }, pluginContext())!;
      expect(ctx.delays).toHaveLength(1);
      expect(ctx.delays[0].delayTime.value).toBeCloseTo(0.25, 6);
      expect(ctx.gains.some(node => Math.abs(node.gain.value - 0.5) < 1e-9)).toBe(true);
      effect.setParam('feedback', 5);
      expect(ctx.gains.some(node => Math.abs(node.gain.value - 0.9) < 1e-9)).toBe(true);
      effect.setParam('delayTime', '4n');
      expect(ctx.delays[0].delayTime.value).toBeCloseTo(0.5, 6);
      effect.setParam('delayTime', 5);
      expect(ctx.delays[0].delayTime.value).toBe(1);
      effect.dispose();
    });
  });

  it('matches Tone distortion and bitcrusher curve shapes and refreshes them on parameter changes', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      const distortion = createRawOfflineEffect('distortion', { drive: 0.3, wet: 1 }, pluginContext())!;
      expect(ctx.shapers).toHaveLength(1);
      expect(ctx.shapers[0].oversample).toBe('none');
      expect(ctx.shapers[0].curve).toHaveLength(4096);
      const firstCurve = ctx.shapers[0].curve;
      distortion.setParam('drive', 0.8);
      expect(ctx.shapers[0].curve).not.toBe(firstCurve);
      expect(ctx.shapers[0].curve).toHaveLength(4096);
      distortion.dispose();

      const crusher = createRawOfflineEffect('bitcrusher', { bits: 8, wet: 1 }, pluginContext())!;
      expect(ctx.shapers[1].curve).toHaveLength(8193);
      const bitsCurve = ctx.shapers[1].curve;
      crusher.setParam('bits', 4);
      expect(ctx.shapers[1].curve).not.toBe(bitsCurve);
      expect(ctx.shapers[1].curve).toHaveLength(8193);
      crusher.dispose();
    });
  });

  it('renders a stereo reverb impulse response with the pre-delay and decay envelope', () => {
    const ctx = fakeEffectContext();
    withContext(ctx, 120, () => {
      const effect = createRawOfflineEffect('reverb', { decay: 1, preDelay: 0.05, wet: 1 }, pluginContext(48000))!;
      expect(ctx.convolvers).toHaveLength(1);
      expect(ctx.convolvers[0].normalize).toBe(true);
      const buffer = ctx.convolvers[0].buffer;
      expect(buffer.numberOfChannels).toBe(2);
      expect(buffer.length).toBe(Math.floor(1.05 * 48000));
      const preDelaySamples = Math.floor(0.05 * 48000);
      for (const channel of buffer.data) {
        for (let i = 0; i < preDelaySamples; i += 1) expect(Math.abs(channel[i])).toBe(0);
        expect(channel.slice(preDelaySamples).some((sample: number) => sample !== 0)).toBe(true);
      }
      effect.dispose();
    });
  });
});
