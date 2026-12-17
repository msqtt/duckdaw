import * as Tone from 'tone';
import type { EffectInstance, ParamValue, PluginContext } from '../types';
import { getOfflineRenderContext } from '../offlineContext';

const num = (value: ParamValue, fallback = 0) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};

const ctx = () => (getOfflineRenderContext() ?? Tone.getContext()) as unknown as Record<string, (...args: any[]) => any>;
const create = (method: string, ...args: any[]): any => ctx()[method](...args);
const connect = (source: any, target: any) => source.connect(target);

const setParamValue = (param: any, value: number, time?: number) => {
  try {
    if (time !== undefined && typeof param.setValueAtTime === 'function') param.setValueAtTime(value, time);
    else param.value = value;
  } catch {
    param.value = value;
  }
};

const dbToGain = (db: number) => Math.pow(10, db / 20);
const gainToDb = (gain: number) => (gain <= 0 ? -Infinity : 20 * Math.log10(gain));

interface NativeBuild {
  first: any;
  last: any;
  ready?: Promise<void>;
  setParam?: (key: string, value: ParamValue) => void;
  setParamAtTime?: (key: string, value: ParamValue, time: number, rampSeconds: number) => void;
  dispose: () => void;
}

// Native Web Audio effect shell. Tone's effect wrappers instantiate dozens of
// signal/gain nodes per insert; each native node multiplies offline render time,
// so the offline exporter builds the raw processing graph instead while keeping
// the same Tone input/output boundary and bypass semantics.
export function nativeEffect(build: (context: PluginContext) => NativeBuild, context: PluginContext): EffectInstance {
  const input = new Tone.Gain(1);
  const output = new Tone.Gain(1);
  const built = build(context);
  const inputNative = (input as unknown as { input: any }).input;
  const outputNative = (output as unknown as { input: any }).input;
  connect(inputNative, built.first);
  connect(built.last, outputNative);
  let bypassed = false;

  const setBypass = (on: boolean) => {
    if (on === bypassed) return;
    bypassed = on;
    try {
      if (on) {
        inputNative.disconnect(built.first);
        connect(inputNative, outputNative);
      } else {
        inputNative.disconnect(outputNative);
        connect(inputNative, built.first);
      }
    } catch { /* disconnected already */ }
  };

  return {
    input,
    output,
    ready: built.ready,
    setParam: (key, value) => built.setParam?.(key, value),
    setParamAtTime: built.setParamAtTime
      ? (key, value, time, rampSeconds) => built.setParamAtTime!(key, value, time, rampSeconds)
      : undefined,
    setBypass,
    dispose: () => {
      try { inputNative.disconnect(); } catch { /* noop */ }
      try { outputNative.disconnect(); } catch { /* noop */ }
      built.dispose();
      input.dispose();
      output.dispose();
    },
  };
}

function makeGain(value = 1): any {
  const gain = create('createGain');
  gain.gain.value = value;
  return gain;
}

function shapedCurve(bits: number): Float32Array {
  const levels = Math.pow(2, Math.max(1, Math.min(16, Math.round(bits))) - 1);
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i += 1) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.round(x * levels) / levels;
  }
  return curve;
}

function distortionCurve(amount: number): Float32Array {
  const k = Math.max(0, Math.min(1, amount)) * 100;
  const deg = Math.PI / 180;
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i += 1) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.abs(x) < 0.001 ? 0 : ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function delaySeconds(value: string | number, bpm: number): number {
  if (typeof value === 'number') return Math.max(0.001, value);
  const match = /^(\d+)(n|t)$/.exec(String(value));
  if (!match) return 0.3;
  const denominator = Number(match[1]);
  const beat = 60 / Math.max(1, bpm);
  const seconds = beat * (4 / denominator);
  return Math.max(0.001, match[2] === 't' ? seconds * (2 / 3) : seconds);
}

function reverbBuffer(context: PluginContext, decay: number, preDelay: number): any {
  const sampleRate = Math.max(8000, context.sampleRate || 44100);
  const total = Math.max(0.05, decay + preDelay);
  const length = Math.max(1, Math.floor(total * sampleRate));
  const buffer = create('createBuffer', 2, length, sampleRate);
  const preSamples = Math.max(0, Math.floor(preDelay * sampleRate));
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = preSamples; i < length; i += 1) {
      const t = (i - preSamples) / Math.max(1, length - preSamples);
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.4) * 0.6;
    }
  }
  return buffer;
}

function wavetableReverb(context: PluginContext, decay: number, preDelay: number): any {
  const buffer = reverbBuffer(context, decay, preDelay);
  const convolver = create('createConvolver');
  convolver.normalize = true;
  convolver.buffer = buffer;
  return convolver;
}

export function createOfflineEffect(effectId: string, context: PluginContext): EffectInstance | null {
  switch (effectId) {
    case 'eq3':
      return nativeEffect(() => {
        const low = create('createBiquadFilter');
        low.type = 'lowshelf';
        const mid = create('createBiquadFilter');
        mid.type = 'peaking';
        mid.Q.value = 1;
        const high = create('createBiquadFilter');
        high.type = 'highshelf';
        let lowFreq = 250;
        let highFreq = 2500;
        low.frequency.value = lowFreq;
        high.frequency.value = highFreq;
        mid.frequency.value = Math.sqrt(lowFreq * highFreq);
        connect(low, mid);
        connect(mid, high);
        return {
          first: low,
          last: high,
          setParam: (key, value) => {
            if (key === 'low') setParamValue(low.gain, num(value));
            else if (key === 'mid') setParamValue(mid.gain, num(value));
            else if (key === 'high') setParamValue(high.gain, num(value));
            else if (key === 'lowFrequency') { lowFreq = Math.max(20, num(value, 250)); setParamValue(low.frequency, lowFreq); setParamValue(mid.frequency, Math.sqrt(lowFreq * highFreq)); }
            else if (key === 'highFrequency') { highFreq = Math.max(20, num(value, 2500)); setParamValue(high.frequency, highFreq); setParamValue(mid.frequency, Math.sqrt(lowFreq * highFreq)); }
          },
          dispose: () => { low.disconnect(); mid.disconnect(); high.disconnect(); },
        };
      }, context);
    case 'compressor':
      return nativeEffect(() => {
        const comp = create('createDynamicsCompressor');
        comp.threshold.value = -18;
        comp.ratio.value = 4;
        comp.attack.value = 0.01;
        comp.release.value = 0.25;
        comp.knee.value = 6;
        return {
          first: comp,
          last: comp,
          setParam: (key, value) => {
            if (key === 'threshold') setParamValue(comp.threshold, num(value, -18));
            else if (key === 'ratio') setParamValue(comp.ratio, num(value, 4));
            else if (key === 'attack') setParamValue(comp.attack, num(value, 0.01));
            else if (key === 'release') setParamValue(comp.release, num(value, 0.25));
            else if (key === 'knee') setParamValue(comp.knee, num(value, 6));
          },
          dispose: () => comp.disconnect(),
        };
      }, context);
    case 'limiter':
      return nativeEffect(() => {
        const comp = create('createDynamicsCompressor');
        comp.threshold.value = -1;
        comp.knee.value = 0;
        comp.ratio.value = 20;
        comp.attack.value = 0.003;
        comp.release.value = 0.1;
        return {
          first: comp,
          last: comp,
          setParam: (key, value) => {
            if (key === 'threshold') setParamValue(comp.threshold, num(value, -1));
          },
          dispose: () => comp.disconnect(),
        };
      }, context);
    case 'distortion':
      return nativeEffect(() => {
        const input = makeGain(1);
        const dry = makeGain(0);
        const wet = makeGain(1);
        const shaper = create('createWaveShaper');
        shaper.curve = distortionCurve(0.3);
        shaper.oversample = 'none';
        let amount = 0.3;
        let mix = 1;
        const updateMix = () => {
          dry.gain.value = 1 - mix;
          wet.gain.value = mix;
        };
        connect(input, dry);
        connect(input, shaper);
        connect(shaper, wet);
        // Bus them back together with a gain node so there is one output.
        const sum = makeGain(1);
        connect(dry, sum);
        connect(wet, sum);
        updateMix();
        return {
          first: input,
          last: sum,
          setParam: (key, value) => {
            if (key === 'drive') {
              amount = Math.max(0, Math.min(1, num(value, 0.3)));
              shaper.curve = distortionCurve(amount);
            } else if (key === 'wet') {
              mix = Math.max(0, Math.min(1, num(value, 1)));
              updateMix();
            }
          },
          dispose: () => { input.disconnect(); dry.disconnect(); wet.disconnect(); shaper.disconnect(); sum.disconnect(); },
        };
      }, context);
    case 'bitcrusher':
      return nativeEffect(() => {
        const input = makeGain(1);
        const dry = makeGain(0);
        const wet = makeGain(1);
        const shaper = create('createWaveShaper');
        shaper.curve = shapedCurve(8);
        let bits = 8;
        let mix = 1;
        const updateCurve = () => { shaper.curve = shapedCurve(bits); };
        const updateMix = () => { dry.gain.value = 1 - mix; wet.gain.value = mix; };
        connect(input, dry);
        connect(input, shaper);
        connect(shaper, wet);
        const sum = makeGain(1);
        connect(dry, sum);
        connect(wet, sum);
        updateMix();
        return {
          first: input,
          last: sum,
          setParam: (key, value) => {
            if (key === 'bits') {
              const next = Math.max(1, Math.min(16, Math.round(num(value, 8))));
              if (next !== bits) { bits = next; updateCurve(); }
            } else if (key === 'wet') {
              mix = Math.max(0, Math.min(1, num(value, 1)));
              updateMix();
            }
          },
          dispose: () => { input.disconnect(); dry.disconnect(); wet.disconnect(); shaper.disconnect(); sum.disconnect(); },
        };
      }, context);
    case 'filter':
      return nativeEffect(() => {
        const input = makeGain(1);
        const output = makeGain(1);
        const filters: any[] = [];
        const buildFilter = (rolloff: number) => {
          for (const filter of filters) {
            try { filter.disconnect(); } catch { /* noop */ }
          }
          filters.length = 0;
          const stages = Math.max(1, Math.min(4, Math.round(Math.abs(rolloff) / 12)));
          for (let i = 0; i < stages; i += 1) {
            const stage = create('createBiquadFilter');
            stage.type = 'lowpass';
            stage.frequency.value = 1000;
            stage.Q.value = 1;
            filters.push(stage);
          }
          connect(input, filters[0]);
          for (let i = 0; i < filters.length - 1; i += 1) connect(filters[i], filters[i + 1]);
          connect(filters[filters.length - 1], output);
        };
        buildFilter(-24);
        let rolloff = -24;
        let cutoff = 1000;
        let q = 1;
        return {
          first: input,
          last: output,
          setParam: (key, value) => {
            if (key === 'cutoff') {
              cutoff = Math.max(20, num(value, 1000));
              for (const stage of filters) setParamValue(stage.frequency, cutoff);
            } else if (key === 'type') {
              const type = String(value);
              for (const stage of filters) stage.type = type;
            } else if (key === 'rolloff') {
              const next = num(value, -24);
              if (next !== rolloff) {
                rolloff = next;
                const oldType = filters[0]?.type ?? 'lowpass';
                buildFilter(rolloff);
                for (const stage of filters) {
                  stage.type = oldType;
                  stage.frequency.value = cutoff;
                  stage.Q.value = q;
                }
              }
            } else if (key === 'q') {
              q = Math.max(0.0001, num(value, 1));
              for (const stage of filters) setParamValue(stage.Q, q);
            }
          },
          setParamAtTime: (key, value, time, rampSeconds) => {
            const numeric = num(value, 0);
            const end = time + Math.max(0.001, rampSeconds);
            if (key === 'cutoff') {
              cutoff = Math.max(20, numeric);
              for (const stage of filters) {
                const param = stage.frequency;
                try {
                  param.setValueAtTime(param.value, time);
                  param.linearRampToValueAtTime(cutoff, end);
                } catch { param.value = cutoff; }
              }
            } else if (key === 'q') {
              q = Math.max(0.0001, numeric);
              for (const stage of filters) {
                const param = stage.Q;
                try {
                  param.setValueAtTime(param.value, time);
                  param.linearRampToValueAtTime(q, end);
                } catch { param.value = q; }
              }
            }
          },
          dispose: () => {
            input.disconnect();
            output.disconnect();
            for (const stage of filters) stage.disconnect();
          },
        };
      }, context);
    case 'reverb':
      return nativeEffect(() => {
        const input = makeGain(1);
        const output = makeGain(1);
        const dry = makeGain(0);
        const wet = makeGain(1);
        let decay = 2;
        let preDelay = 0.01;
        let mix = 1;
        let convolver = wavetableReverb(context, decay, preDelay);
        const updateMix = () => {
          dry.gain.value = 1 - mix;
          wet.gain.value = mix;
        };
        const rebuild = () => {
          const next = wavetableReverb(context, decay, preDelay);
          try { input.disconnect(convolver); } catch { /* noop */ }
          try { convolver.disconnect(); } catch { /* noop */ }
          convolver = next;
          connect(input, convolver);
          connect(convolver, wet);
        };
        connect(input, dry);
        connect(input, convolver);
        connect(convolver, wet);
        connect(dry, output);
        connect(wet, output);
        updateMix();
        return {
          first: input,
          last: output,
          setParam: (key, value) => {
            if (key === 'decay') {
              const next = Math.max(0.05, num(value, 2));
              if (next !== decay) { decay = next; rebuild(); }
            } else if (key === 'preDelay') {
              const next = Math.max(0, num(value, 0.01));
              if (next !== preDelay) { preDelay = next; rebuild(); }
            } else if (key === 'wet') {
              mix = Math.max(0, Math.min(1, num(value, 1)));
              updateMix();
            }
          },
          dispose: () => { input.disconnect(); output.disconnect(); dry.disconnect(); wet.disconnect(); convolver.disconnect(); },
        };
      }, context);
    case 'delay':
      return nativeEffect(() => {
        const input = makeGain(1);
        const output = makeGain(1);
        const dry = makeGain(0);
        const wet = makeGain(1);
        const delay = create('createDelay', 5);
        const feedback = makeGain(0.3);
        let mix = 1;
        let time = delaySeconds('8n', context.bpm);
        delay.delayTime.value = time;
        const updateMix = () => { dry.gain.value = 1 - mix; wet.gain.value = mix; };
        connect(input, dry);
        connect(input, delay);
        connect(delay, wet);
        connect(delay, feedback);
        connect(feedback, delay);
        connect(dry, output);
        connect(wet, output);
        updateMix();
        return {
          first: input,
          last: output,
          setParam: (key, value) => {
            if (key === 'delayTime') {
              time = delaySeconds(value as string | number, context.bpm);
              setParamValue(delay.delayTime, Math.min(5, time));
            } else if (key === 'feedback') {
              setParamValue(feedback.gain, Math.max(0, Math.min(0.95, num(value, 0.3))));
            } else if (key === 'wet') {
              mix = Math.max(0, Math.min(1, num(value, 1)));
              updateMix();
            }
          },
          dispose: () => { input.disconnect(); output.disconnect(); dry.disconnect(); wet.disconnect(); delay.disconnect(); feedback.disconnect(); },
        };
      }, context);
    default:
      return null;
  }
}

export const NATIVE_OFFLINE_EFFECTS = new Set(['eq3', 'compressor', 'limiter', 'distortion', 'bitcrusher', 'filter', 'reverb', 'delay']);

// Exported for tests and diagnostics.
export const nativeGainToDb = gainToDb;
export const nativeDbToGain = dbToGain;

// ---------------------------------------------------------------------------
// Minimal raw native effect graphs used by the offline mixer fast path.
// No Tone wrappers or redundant gain stages: each effect exposes the raw
// input/output boundary nodes so the mixer can wire inserts directly.
// ---------------------------------------------------------------------------

export interface RawOfflineEffect {
  inputs: any[];
  outputs: any[];
  setParam: (key: string, value: ParamValue) => void;
  setParamAtTime?: (key: string, value: ParamValue, time: number, rampSeconds: number) => void;
  dispose: () => void;
  ready?: Promise<void>;
}

export function createRawOfflineEffect(
  effectId: string,
  params: Record<string, ParamValue>,
  context: PluginContext,
  options?: { skipNeutral?: boolean },
): RawOfflineEffect | null {
  const initial = (key: string, fallback: number) => {
    const value = params[key];
    return value === undefined ? fallback : num(value, fallback);
  };
  switch (effectId) {
    case 'eq3': {
      const low = initial('low', 0);
      const mid = initial('mid', 0);
      const high = initial('high', 0);
      if (options?.skipNeutral && Math.abs(low) < 1e-4 && Math.abs(mid) < 1e-4 && Math.abs(high) < 1e-4) return null;
      const lowFilter = create('createBiquadFilter');
      lowFilter.type = 'lowshelf';
      const midFilter = create('createBiquadFilter');
      midFilter.type = 'peaking';
      midFilter.Q.value = 1;
      const highFilter = create('createBiquadFilter');
      highFilter.type = 'highshelf';
      let lowFreq = Math.max(20, initial('lowFrequency', 250));
      let highFreq = Math.max(20, initial('highFrequency', 2500));
      lowFilter.frequency.value = lowFreq;
      highFilter.frequency.value = highFreq;
      midFilter.frequency.value = Math.sqrt(lowFreq * highFreq);
      lowFilter.gain.value = low;
      midFilter.gain.value = mid;
      highFilter.gain.value = high;
      connect(lowFilter, midFilter);
      connect(midFilter, highFilter);
      return {
        inputs: [lowFilter],
        outputs: [highFilter],
        setParam: (key, value) => {
          if (key === 'low') setParamValue(lowFilter.gain, num(value));
          else if (key === 'mid') setParamValue(midFilter.gain, num(value));
          else if (key === 'high') setParamValue(highFilter.gain, num(value));
          else if (key === 'lowFrequency') {
            lowFreq = Math.max(20, num(value, 250));
            setParamValue(lowFilter.frequency, lowFreq);
            setParamValue(midFilter.frequency, Math.sqrt(lowFreq * highFreq));
          } else if (key === 'highFrequency') {
            highFreq = Math.max(20, num(value, 2500));
            setParamValue(highFilter.frequency, highFreq);
            setParamValue(midFilter.frequency, Math.sqrt(lowFreq * highFreq));
          }
        },
        dispose: () => { lowFilter.disconnect(); midFilter.disconnect(); highFilter.disconnect(); },
      };
    }
    case 'compressor': {
      const comp = create('createDynamicsCompressor');
      comp.threshold.value = initial('threshold', -18);
      comp.ratio.value = initial('ratio', 4);
      comp.attack.value = initial('attack', 0.01);
      comp.release.value = initial('release', 0.25);
      comp.knee.value = initial('knee', 6);
      return {
        inputs: [comp],
        outputs: [comp],
        setParam: (key, value) => {
          if (key === 'threshold') setParamValue(comp.threshold, num(value, -18));
          else if (key === 'ratio') setParamValue(comp.ratio, num(value, 4));
          else if (key === 'attack') setParamValue(comp.attack, num(value, 0.01));
          else if (key === 'release') setParamValue(comp.release, num(value, 0.25));
          else if (key === 'knee') setParamValue(comp.knee, num(value, 6));
        },
        dispose: () => comp.disconnect(),
      };
    }
    case 'limiter': {
      const comp = create('createDynamicsCompressor');
      comp.threshold.value = initial('threshold', -1);
      comp.knee.value = 30;
      comp.ratio.value = 20;
      comp.attack.value = 0.003;
      comp.release.value = 0.01;
      return {
        inputs: [comp],
        outputs: [comp],
        setParam: (key, value) => {
          if (key === 'threshold') setParamValue(comp.threshold, num(value, -1));
        },
        dispose: () => comp.disconnect(),
      };
    }
    case 'distortion': {
      const wet = Math.max(0, Math.min(1, initial('wet', 1)));
      if (options?.skipNeutral && wet < 1e-4) return null;
      const shaper = create('createWaveShaper');
      shaper.curve = distortionCurve(initial('drive', 0.3));
      shaper.oversample = 'none';
      if (wet >= 0.999) {
        return {
          inputs: [shaper],
          outputs: [shaper],
          setParam: (key, value) => {
            if (key === 'drive') shaper.curve = distortionCurve(Math.max(0, Math.min(1, num(value, 0.3))));
          },
          dispose: () => shaper.disconnect(),
        };
      }
      const dry = makeGain(1 - wet);
      const wetGain = makeGain(wet);
      connect(shaper, wetGain);
      return {
        inputs: [shaper, dry],
        outputs: [wetGain, dry],
        setParam: (key, value) => {
          if (key === 'drive') shaper.curve = distortionCurve(Math.max(0, Math.min(1, num(value, 0.3))));
          else if (key === 'wet') {
            const next = Math.max(0, Math.min(1, num(value, 1)));
            dry.gain.value = 1 - next;
            wetGain.gain.value = next;
          }
        },
        dispose: () => { shaper.disconnect(); dry.disconnect(); wetGain.disconnect(); },
      };
    }
    case 'bitcrusher': {
      const wet = Math.max(0, Math.min(1, initial('wet', 1)));
      if (options?.skipNeutral && wet < 1e-4) return null;
      const bits = Math.max(1, Math.min(16, Math.round(initial('bits', 8))));
      const shaper = create('createWaveShaper');
      shaper.curve = shapedCurve(bits);
      shaper.oversample = 'none';
      if (wet >= 0.999) {
        return {
          inputs: [shaper],
          outputs: [shaper],
          setParam: (key, value) => {
            if (key === 'bits') shaper.curve = shapedCurve(Math.max(1, Math.min(16, Math.round(num(value, 8)))));
          },
          dispose: () => shaper.disconnect(),
        };
      }
      const dry = makeGain(1 - wet);
      const wetGain = makeGain(wet);
      connect(shaper, wetGain);
      return {
        inputs: [shaper, dry],
        outputs: [wetGain, dry],
        setParam: (key, value) => {
          if (key === 'bits') shaper.curve = shapedCurve(Math.max(1, Math.min(16, Math.round(num(value, 8)))));
          else if (key === 'wet') {
            const next = Math.max(0, Math.min(1, num(value, 1)));
            dry.gain.value = 1 - next;
            wetGain.gain.value = next;
          }
        },
        dispose: () => { shaper.disconnect(); dry.disconnect(); wetGain.disconnect(); },
      };
    }
    case 'filter': {
      const initialRolloff = initial('rolloff', -24);
      const initialCutoff = Math.max(20, initial('cutoff', 1000));
      const initialQ = Math.max(0.0001, initial('q', 1));
      const initialType = String(params.type ?? 'lowpass');
      const stages = Math.max(1, Math.min(4, Math.round(Math.abs(initialRolloff) / 12)));
      const filters: any[] = [];
      for (let i = 0; i < stages; i += 1) {
        const stage = create('createBiquadFilter');
        stage.type = initialType;
        stage.frequency.value = initialCutoff;
        stage.Q.value = initialQ;
        filters.push(stage);
        if (i > 0) connect(filters[i - 1], stage);
      }
      let cutoff = initialCutoff;
      let q = initialQ;
      return {
        inputs: [filters[0]],
        outputs: [filters[filters.length - 1]],
        setParam: (key, value) => {
          if (key === 'cutoff') {
            cutoff = Math.max(20, num(value, 1000));
            for (const stage of filters) setParamValue(stage.frequency, cutoff);
          } else if (key === 'type') {
            const type = String(value);
            for (const stage of filters) stage.type = type;
          } else if (key === 'q') {
            q = Math.max(0.0001, num(value, 1));
            for (const stage of filters) setParamValue(stage.Q, q);
          }
        },
        setParamAtTime: (key, value, time, rampSeconds) => {
          const numeric = num(value, 0);
          const end = time + Math.max(0.001, rampSeconds);
          if (key === 'cutoff') {
            cutoff = Math.max(20, numeric);
            for (const stage of filters) {
              const param = stage.frequency;
              try {
                param.setValueAtTime(param.value, time);
                param.linearRampToValueAtTime(cutoff, end);
              } catch { param.value = cutoff; }
            }
          } else if (key === 'q') {
            q = Math.max(0.0001, numeric);
            for (const stage of filters) {
              const param = stage.Q;
              try {
                param.setValueAtTime(param.value, time);
                param.linearRampToValueAtTime(q, end);
              } catch { param.value = q; }
            }
          }
        },
        dispose: () => {
          for (const stage of filters) stage.disconnect();
        },
      };
    }
    case 'reverb': {
      const wet = Math.max(0, Math.min(1, initial('wet', 1)));
      if (options?.skipNeutral && wet < 1e-4) return null;
      let decay = Math.max(0.05, initial('decay', 2));
      let preDelay = Math.max(0, initial('preDelay', 0.01));
      const convolver = wavetableReverb(context, decay, preDelay);
      if (wet >= 0.999) {
        return {
          inputs: [convolver],
          outputs: [convolver],
          setParam: (key, value) => {
            if (key === 'decay') {
              const next = Math.max(0.05, num(value, 2));
              if (next !== decay) { decay = next; convolver.buffer = reverbBuffer(context, decay, preDelay); }
            } else if (key === 'preDelay') {
              const next = Math.max(0, num(value, 0.01));
              if (next !== preDelay) { preDelay = next; convolver.buffer = reverbBuffer(context, decay, preDelay); }
            }
          },
          dispose: () => convolver.disconnect(),
        };
      }
      const dry = makeGain(1 - wet);
      const wetGain = makeGain(wet);
      connect(convolver, wetGain);
      return {
        inputs: [convolver, dry],
        outputs: [wetGain, dry],
        setParam: (key, value) => {
          if (key === 'decay') {
            const next = Math.max(0.05, num(value, 2));
            if (next !== decay) { decay = next; convolver.buffer = reverbBuffer(context, decay, preDelay); }
          } else if (key === 'preDelay') {
            const next = Math.max(0, num(value, 0.01));
            if (next !== preDelay) { preDelay = next; convolver.buffer = reverbBuffer(context, decay, preDelay); }
          } else if (key === 'wet') {
            const next = Math.max(0, Math.min(1, num(value, 1)));
            dry.gain.value = 1 - next;
            wetGain.gain.value = next;
          }
        },
        dispose: () => { convolver.disconnect(); dry.disconnect(); wetGain.disconnect(); },
      };
    }
    case 'delay': {
      const wet = Math.max(0, Math.min(1, initial('wet', 1)));
      if (options?.skipNeutral && wet < 1e-4) return null;
      let time = delaySeconds((params.delayTime as string | number) ?? '8n', context.bpm);
      const delay = create('createDelay', 5);
      delay.delayTime.value = Math.min(5, time);
      const feedback = makeGain(Math.max(0, Math.min(0.95, initial('feedback', 0.3))));
      connect(delay, feedback);
      connect(feedback, delay);
      const applyParams = (key: string, value: ParamValue) => {
        if (key === 'delayTime') {
          time = delaySeconds(value as string | number, context.bpm);
          setParamValue(delay.delayTime, Math.min(5, time));
        } else if (key === 'feedback') {
          setParamValue(feedback.gain, Math.max(0, Math.min(0.95, num(value, 0.3))));
        }
      };
      if (wet >= 0.999) {
        return {
          inputs: [delay],
          outputs: [delay],
          setParam: applyParams,
          dispose: () => { delay.disconnect(); feedback.disconnect(); },
        };
      }
      const dry = makeGain(1 - wet);
      const wetGain = makeGain(wet);
      connect(delay, wetGain);
      return {
        inputs: [delay, dry],
        outputs: [wetGain, dry],
        setParam: (key, value) => {
          if (key === 'wet') {
            const next = Math.max(0, Math.min(1, num(value, 1)));
            dry.gain.value = 1 - next;
            wetGain.gain.value = next;
          } else {
            applyParams(key, value);
          }
        },
        dispose: () => { delay.disconnect(); feedback.disconnect(); dry.disconnect(); wetGain.disconnect(); },
      };
    }
    default:
      return null;
  }
}

export const RAW_OFFLINE_EFFECT_IDS = new Set(['eq3', 'compressor', 'limiter', 'distortion', 'bitcrusher', 'filter', 'reverb', 'delay']);
