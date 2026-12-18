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
const equalPowerMix = (wet: number) => {
  const clamped = Math.max(0, Math.min(1, wet));
  return { dry: Math.cos((clamped * Math.PI) / 2), wet: Math.sin((clamped * Math.PI) / 2) };
};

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
  const curve = new Float32Array(8193);
  for (let i = 0; i < curve.length; i += 1) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.floor(x * levels + 0.5) / levels;
  }
  return curve;
}

function distortionCurve(amount: number): Float32Array {
  const k = Math.max(0, Math.min(1, amount)) * 100;
  const deg = Math.PI / 180;
  const curve = new Float32Array(4096);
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
  // Tone.Reverb renders a decaying white-noise burst with
  // exponentialApproachValueAtTime(0, preDelay, decay): setTargetAtTime is held
  // at 90% of the decay and linearly ramped to zero at preDelay + decay.
  const timeConstant = Math.log(decay + 1) / Math.log(200);
  const holdValue = Math.exp(-(0.9 * decay) / timeConstant);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) {
      const t = i / sampleRate;
      let envelope = 0;
      if (t >= preDelay) {
        const u = t - preDelay;
        if (u <= 0.9 * decay) envelope = Math.exp(-u / timeConstant);
        else if (u < decay) envelope = holdValue * (1 - (u - 0.9 * decay) / (0.1 * decay));
      }
      data[i] = (Math.random() * 2 - 1) * envelope;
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

interface RawGraph {
  inputs: any[];
  outputs: any[];
  ready?: Promise<void>;
  setParam: (key: string, value: ParamValue) => void;
  setParamAtTime?: (key: string, value: ParamValue, time: number, rampSeconds: number) => void;
  dispose: () => void;
}

function wrapWetGraph(
  effectInput: any,
  effectOutput: any,
  effectNodes: any[],
  initialWet: number,
  disconnectEffect: () => void,
  applyEffectParam: (key: string, value: ParamValue) => void,
): RawGraph {
  const input = makeGain(1);
  const dry = makeGain(0);
  const wet = makeGain(0);
  const sum = makeGain(1);
  connect(input, dry);
  connect(input, effectInput);
  connect(effectOutput, wet);
  connect(dry, sum);
  connect(wet, sum);
  let wetAmount = Math.max(0, Math.min(1, initialWet));
  const applyMix = () => {
    const mix = equalPowerMix(wetAmount);
    dry.gain.value = mix.dry;
    wet.gain.value = mix.wet;
  };
  applyMix();
  return {
    inputs: [input],
    outputs: [sum],
    setParam: (key, value) => {
      if (key === 'wet') {
        wetAmount = Math.max(0, Math.min(1, num(value, 1)));
        applyMix();
        return;
      }
      applyEffectParam(key, value);
    },
    dispose: () => {
      disconnectEffect();
      for (const node of [input, dry, wet, sum, ...effectNodes]) {
        try { node.disconnect(); } catch { /* noop */ }
      }
    },
  };
}

function buildRawGraph(
  effectId: string,
  params: Record<string, ParamValue>,
  context: PluginContext,
  options?: { skipNeutral?: boolean },
): RawGraph | null {
  const initial = (key: string, fallback: number) => {
    const value = params[key];
    return value === undefined ? fallback : num(value, fallback);
  };
  switch (effectId) {
    case 'eq3': {
      const input = makeGain(1);
      const lowBand = makeGain(dbToGain(initial('low', 0)));
      const midBand = makeGain(dbToGain(initial('mid', 0)));
      const highBand = makeGain(dbToGain(initial('high', 0)));
      const sum = makeGain(1);
      let lowFreq = Math.max(20, initial('lowFrequency', 250));
      let highFreq = Math.max(20, initial('highFrequency', 2500));
      const lowPass = create('createBiquadFilter');
      lowPass.type = 'lowpass';
      lowPass.frequency.value = lowFreq;
      lowPass.Q.value = 1;
      const midHighPass = create('createBiquadFilter');
      midHighPass.type = 'highpass';
      midHighPass.frequency.value = lowFreq;
      midHighPass.Q.value = 1;
      const midLowPass = create('createBiquadFilter');
      midLowPass.type = 'lowpass';
      midLowPass.frequency.value = highFreq;
      midLowPass.Q.value = 1;
      const highPass = create('createBiquadFilter');
      highPass.type = 'highpass';
      highPass.frequency.value = highFreq;
      highPass.Q.value = 1;
      connect(input, lowPass);
      connect(input, midHighPass);
      connect(input, highPass);
      connect(lowPass, lowBand);
      connect(midHighPass, midLowPass);
      connect(midLowPass, midBand);
      connect(highPass, highBand);
      connect(lowBand, sum);
      connect(midBand, sum);
      connect(highBand, sum);
      const filters = [lowPass, midHighPass, midLowPass, highPass];
      return {
        inputs: [input],
        outputs: [sum],
        setParam: (key, value) => {
          if (key === 'low') setParamValue(lowBand.gain, dbToGain(num(value)));
          else if (key === 'mid') setParamValue(midBand.gain, dbToGain(num(value)));
          else if (key === 'high') setParamValue(highBand.gain, dbToGain(num(value)));
          else if (key === 'lowFrequency') {
            lowFreq = Math.max(20, num(value, 250));
            setParamValue(lowPass.frequency, lowFreq);
            setParamValue(midHighPass.frequency, lowFreq);
          } else if (key === 'highFrequency') {
            highFreq = Math.max(20, num(value, 2500));
            setParamValue(midLowPass.frequency, highFreq);
            setParamValue(highPass.frequency, highFreq);
          }
        },
        dispose: () => {
          for (const node of [input, sum, lowBand, midBand, highBand, ...filters]) {
            try { node.disconnect(); } catch { /* noop */ }
          }
        },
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
      const apply = (key: string, value: ParamValue) => {
        if (key === 'drive') shaper.curve = distortionCurve(Math.max(0, Math.min(1, num(value, 0.3))));
      };
      if (wet >= 0.999) {
        return {
          inputs: [shaper],
          outputs: [shaper],
          setParam: apply,
          dispose: () => shaper.disconnect(),
        };
      }
      return wrapWetGraph(shaper, shaper, [shaper], wet, () => {}, apply);
    }
    case 'bitcrusher': {
      const wet = Math.max(0, Math.min(1, initial('wet', 1)));
      if (options?.skipNeutral && wet < 1e-4) return null;
      const shaper = create('createWaveShaper');
      const bits = Math.max(1, Math.min(16, Math.round(initial('bits', 8))));
      shaper.curve = shapedCurve(bits);
      shaper.oversample = 'none';
      const apply = (key: string, value: ParamValue) => {
        if (key === 'bits') shaper.curve = shapedCurve(Math.max(1, Math.min(16, Math.round(num(value, 8)))));
      };
      if (wet >= 0.999) {
        return {
          inputs: [shaper],
          outputs: [shaper],
          setParam: apply,
          dispose: () => shaper.disconnect(),
        };
      }
      return wrapWetGraph(shaper, shaper, [shaper], wet, () => {}, apply);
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
      let convolver = wavetableReverb(context, decay, preDelay);
      const apply = (key: string, value: ParamValue) => {
        if (key === 'decay') {
          const next = Math.max(0.05, num(value, 2));
          if (next !== decay) { decay = next; convolver.buffer = reverbBuffer(context, decay, preDelay); }
        } else if (key === 'preDelay') {
          const next = Math.max(0, num(value, 0.01));
          if (next !== preDelay) { preDelay = next; convolver.buffer = reverbBuffer(context, decay, preDelay); }
        }
      };
      if (wet >= 0.999) {
        return {
          inputs: [convolver],
          outputs: [convolver],
          setParam: apply,
          dispose: () => convolver.disconnect(),
        };
      }
      const graph = wrapWetGraph(convolver, convolver, [], wet, () => {
        try { convolver.disconnect(); } catch { /* noop */ }
      }, apply);
      const baseDispose = graph.dispose;
      graph.dispose = () => { baseDispose(); try { convolver.disconnect(); } catch { /* noop */ } };
      return graph;
    }
    case 'delay': {
      const wet = Math.max(0, Math.min(1, initial('wet', 1)));
      if (options?.skipNeutral && wet < 1e-4) return null;
      let time = delaySeconds((params.delayTime as string | number) ?? '8n', context.bpm);
      // Tone.FeedbackDelay uses maxDelay 1s.
      const delay = create('createDelay', 1);
      delay.delayTime.value = Math.min(1, time);
      const feedback = makeGain(Math.max(0, Math.min(0.9, initial('feedback', 0.3))));
      connect(delay, feedback);
      connect(feedback, delay);
      const apply = (key: string, value: ParamValue) => {
        if (key === 'delayTime') {
          time = delaySeconds(value as string | number, context.bpm);
          setParamValue(delay.delayTime, Math.min(1, time));
        } else if (key === 'feedback') {
          setParamValue(feedback.gain, Math.max(0, Math.min(0.9, num(value, 0.3))));
        }
      };
      if (wet >= 0.999) {
        return {
          inputs: [delay],
          outputs: [delay],
          setParam: apply,
          dispose: () => { delay.disconnect(); feedback.disconnect(); },
        };
      }
      return wrapWetGraph(delay, delay, [feedback], wet, () => {
        try { delay.disconnect(); } catch { /* noop */ }
        try { feedback.disconnect(); } catch { /* noop */ }
      }, apply);
    }
    default:
      return null;
  }
}

export function createOfflineEffect(effectId: string, context: PluginContext, params: Record<string, ParamValue> = {}): EffectInstance | null {
  if (!RAW_OFFLINE_EFFECT_IDS.has(effectId)) return null;
  return nativeEffect(() => {
    const graph = buildRawGraph(effectId, params, context);
    if (!graph) throw new Error(`Unsupported offline effect: ${effectId}`);
    return {
      first: graph.inputs[0],
      last: graph.outputs[0],
      ready: graph.ready,
      setParam: graph.setParam,
      setParamAtTime: graph.setParamAtTime,
      dispose: graph.dispose,
    };
  }, context);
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
  return buildRawGraph(effectId, params, context, options);
}

export const RAW_OFFLINE_EFFECT_IDS = new Set(['eq3', 'compressor', 'limiter', 'distortion', 'bitcrusher', 'filter', 'reverb', 'delay']);
