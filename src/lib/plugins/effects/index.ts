import * as Tone from 'tone';
import { registerEffectPlugin } from '../registry';
import type { EffectPlugin, ParamValue } from '../types';
import { wrapEffect } from './core';
import { createOfflineEffect } from './offline';

const num = (value: ParamValue) => Number(value);

const eq3: EffectPlugin = {
  id: 'eq3', name: 'EQ3', category: 'eq', version: 1,
  params: [
    { key: 'low', label: 'Low', type: 'float', min: -24, max: 12, step: 0.1, default: 0, unit: 'dB', group: 'Bands' },
    { key: 'mid', label: 'Mid', type: 'float', min: -24, max: 12, step: 0.1, default: 0, unit: 'dB', group: 'Bands' },
    { key: 'high', label: 'High', type: 'float', min: -24, max: 12, step: 0.1, default: 0, unit: 'dB', group: 'Bands' },
    { key: 'lowFrequency', label: 'Low Xover', type: 'float', min: 40, max: 1000, default: 250, unit: 'Hz', taper: 'log', group: 'Crossover' },
    { key: 'highFrequency', label: 'High Xover', type: 'float', min: 1000, max: 12000, default: 2500, unit: 'Hz', taper: 'log', group: 'Crossover' },
  ],
  create: (ctx, initialParams) => {
    if (ctx.isOffline) { const native = createOfflineEffect('eq3', ctx, initialParams ?? {}); if (native) return native; }
    const node = new Tone.EQ3({ low: 0, mid: 0, high: 0, lowFrequency: 250, highFrequency: 2500 });
    return wrapEffect(node, {
      setParam: (key, value) => {
        if (key === 'low') node.low.value = num(value);
        else if (key === 'mid') node.mid.value = num(value);
        else if (key === 'high') node.high.value = num(value);
        else if (key === 'lowFrequency') node.lowFrequency.value = num(value);
        else if (key === 'highFrequency') node.highFrequency.value = num(value);
      },
    });
  },
};

const compressor: EffectPlugin = {
  id: 'compressor', name: 'Compressor', category: 'dynamics', version: 1,
  params: [
    { key: 'threshold', label: 'Threshold', type: 'float', min: -60, max: 0, step: 0.1, default: -18, unit: 'dB', group: 'Compressor' },
    { key: 'ratio', label: 'Ratio', type: 'float', min: 1, max: 20, step: 0.1, default: 4, group: 'Compressor' },
    { key: 'attack', label: 'Attack', type: 'float', min: 0.001, max: 1, step: 0.001, default: 0.01, unit: 's', group: 'Compressor' },
    { key: 'release', label: 'Release', type: 'float', min: 0.01, max: 1, step: 0.01, default: 0.25, unit: 's', group: 'Compressor' },
    { key: 'knee', label: 'Knee', type: 'float', min: 0, max: 40, step: 0.1, default: 6, unit: 'dB', group: 'Compressor' },
  ],
  create: (ctx, initialParams) => {
    if (ctx.isOffline) { const native = createOfflineEffect('compressor', ctx, initialParams ?? {}); if (native) return native; }
    const node = new Tone.Compressor({ threshold: -18, ratio: 4, attack: 0.01, release: 0.25, knee: 6 });
    return wrapEffect(node, {
      setParam: (key, value) => {
        if (key === 'threshold') node.threshold.value = num(value);
        else if (key === 'ratio') node.ratio.value = num(value);
        else if (key === 'attack') node.attack.value = num(value);
        else if (key === 'release') node.release.value = num(value);
        else if (key === 'knee') node.knee.value = num(value);
      },
    });
  },
};

const distortion: EffectPlugin = {
  id: 'distortion', name: 'Saturator', category: 'distortion', version: 1,
  params: [
    { key: 'drive', label: 'Drive', type: 'float', min: 0, max: 1, step: 0.01, default: 0.3, group: 'Drive' },
    { key: 'wet', label: 'Mix', type: 'float', min: 0, max: 1, step: 0.01, default: 1, group: 'Drive' },
  ],
  create: (ctx, initialParams) => {
    if (ctx.isOffline) { const native = createOfflineEffect('distortion', ctx, initialParams ?? {}); if (native) return native; }
    const node = new Tone.Distortion({ distortion: 0.3, wet: 1 });
    return wrapEffect(node, {
      setParam: (key, value) => {
        if (key === 'drive') node.distortion = num(value);
        else if (key === 'wet') node.wet.value = num(value);
      },
    });
  },
};

const bitcrusher: EffectPlugin = {
  id: 'bitcrusher', name: 'BitCrusher', category: 'distortion', version: 1,
  params: [
    { key: 'bits', label: 'Bits', type: 'int', min: 1, max: 16, step: 1, default: 8, group: 'Crush' },
    { key: 'wet', label: 'Mix', type: 'float', min: 0, max: 1, step: 0.01, default: 1, group: 'Crush' },
  ],
  create: (ctx, initialParams) => {
    if (ctx.isOffline) { const native = createOfflineEffect('bitcrusher', ctx, initialParams ?? {}); if (native) return native; }
    const node = new Tone.BitCrusher(8);
    node.wet.value = 1;
    return wrapEffect(node, {
      setParam: (key, value) => {
        if (key === 'bits') node.bits.value = num(value);
        else if (key === 'wet') node.wet.value = num(value);
      },
    });
  },
};

const filter: EffectPlugin = {
  id: 'filter', name: 'Filter', category: 'filter', version: 1,
  params: [
    { key: 'cutoff', label: 'Cutoff', type: 'float', min: 20, max: 18000, default: 1000, unit: 'Hz', taper: 'log', group: 'Filter' },
    { key: 'type', label: 'Type', type: 'enum', default: 'lowpass', group: 'Filter', options: [
      { value: 'lowpass', label: 'Lowpass' }, { value: 'highpass', label: 'Highpass' },
      { value: 'bandpass', label: 'Bandpass' }, { value: 'notch', label: 'Notch' },
    ] },
    { key: 'rolloff', label: 'Slope', type: 'enum', default: -24, group: 'Filter', options: [
      { value: -12, label: '-12 dB' }, { value: -24, label: '-24 dB' }, { value: -48, label: '-48 dB' },
    ] },
    { key: 'q', label: 'Resonance', type: 'float', min: 0.1, max: 20, step: 0.1, default: 1, group: 'Filter' },
  ],
  create: (ctx, initialParams) => {
    if (ctx.isOffline) { const native = createOfflineEffect('filter', ctx, initialParams ?? {}); if (native) return native; }
    const node = new Tone.Filter({ frequency: 1000, type: 'lowpass', rolloff: -24, Q: 1 });
    const base = wrapEffect(node, {
      setParam: (key, value) => {
        if (key === 'cutoff') node.frequency.value = num(value);
        else if (key === 'type') node.type = String(value) as BiquadFilterType;
        else if (key === 'rolloff') node.rolloff = num(value) as Tone.FilterRollOff;
        else if (key === 'q') node.Q.value = num(value);
      },
    });
    return {
      ...base,
      // Cutoff/Q support sample-accurate Web Audio ramps for automation lanes.
      setParamAtTime: (key, value, time, rampSeconds) => {
        const param = key === 'cutoff' ? node.frequency : key === 'q' ? node.Q : null;
        if (!param) return;
        const end = time + Math.max(0.001, rampSeconds);
        param.setValueAtTime(Number(param.value), time);
        param.linearRampToValueAtTime(num(value), end);
      },
    };
  },
};

const reverb: EffectPlugin = {
  id: 'reverb', name: 'Reverb', category: 'reverb', version: 1,
  params: [
    { key: 'decay', label: 'Decay', type: 'float', min: 0.1, max: 10, step: 0.1, default: 2, unit: 's', group: 'Reverb' },
    { key: 'preDelay', label: 'Pre-Delay', type: 'float', min: 0.001, max: 0.1, step: 0.001, default: 0.01, unit: 's', group: 'Reverb' },
    { key: 'wet', label: 'Mix', type: 'float', min: 0, max: 1, step: 0.01, default: 1, group: 'Reverb' },
  ],
  create: (ctx, initialParams) => {
    if (ctx.isOffline) { const native = createOfflineEffect('reverb', ctx, initialParams ?? {}); if (native) return native; }
    const initialDecay = initialParams ? num(initialParams.decay) : 2;
    const initialPreDelay = initialParams ? num(initialParams.preDelay) : 0.01;
    const initialWet = initialParams ? num(initialParams.wet) : 1;
    const node = new Tone.Reverb({ decay: initialDecay, preDelay: initialPreDelay, wet: initialWet });
    let currentDecay = initialDecay;
    let currentPreDelay = initialPreDelay;
    return wrapEffect(node, {
      ready: node.ready,
      setParam: (key, value) => {
        if (key === 'decay') {
          const next = num(value);
          if (next !== currentDecay) { currentDecay = next; node.decay = next; }
        } else if (key === 'preDelay') {
          const next = num(value);
          if (next !== currentPreDelay) { currentPreDelay = next; node.preDelay = next; }
        } else if (key === 'wet') node.wet.value = num(value);
      },
    });
  },
};

const delay: EffectPlugin = {
  id: 'delay', name: 'Delay', category: 'delay', version: 1,
  params: [
    { key: 'delayTime', label: 'Time', type: 'enum', default: '8n', group: 'Delay', options: [
      { value: '4n', label: '1/4' }, { value: '8n', label: '1/8' }, { value: '8t', label: '1/8T' },
      { value: '16n', label: '1/16' }, { value: '16t', label: '1/16T' },
    ] },
    { key: 'feedback', label: 'Feedback', type: 'float', min: 0, max: 0.9, step: 0.01, default: 0.3, group: 'Delay' },
    { key: 'wet', label: 'Mix', type: 'float', min: 0, max: 1, step: 0.01, default: 1, group: 'Delay' },
  ],
  create: (ctx, initialParams) => {
    if (ctx.isOffline) { const native = createOfflineEffect('delay', ctx, initialParams ?? {}); if (native) return native; }
    const node = new Tone.FeedbackDelay({ delayTime: '8n', feedback: 0.3, wet: 1 });
    return wrapEffect(node, {
      setParam: (key, value) => {
        if (key === 'delayTime') node.delayTime.value = String(value);
        else if (key === 'feedback') node.feedback.value = num(value);
        else if (key === 'wet') node.wet.value = num(value);
      },
    });
  },
};

const limiter: EffectPlugin = {
  id: 'limiter', name: 'Limiter', category: 'dynamics', version: 1,
  params: [
    { key: 'threshold', label: 'Threshold', type: 'float', min: -24, max: 0, step: 0.1, default: -1, unit: 'dB', group: 'Limiter' },
  ],
  create: (ctx, initialParams) => {
    if (ctx.isOffline) { const native = createOfflineEffect('limiter', ctx, initialParams ?? {}); if (native) return native; }
    const node = new Tone.Limiter(-1);
    return wrapEffect(node, {
      setParam: (key, value) => {
        if (key === 'threshold') node.threshold.value = num(value);
      },
    });
  },
};

for (const plugin of [eq3, compressor, distortion, bitcrusher, filter, reverb, delay, limiter]) {
  registerEffectPlugin(plugin);
}