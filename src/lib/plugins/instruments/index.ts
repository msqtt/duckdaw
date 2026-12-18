import * as Tone from 'tone';
import type { EnvConfig } from '../../../store/dawStore';
import { registerInstrumentPlugin } from '../registry';
import type { InstrumentPlugin, InstrumentTrack } from '../types';
import { DrumKit, PolyInstrument } from './core';
import { buildOfflineGrowl, buildOfflinePoly, createOfflineDrumKit } from './offline';
import { dubstepPlugins } from './dubstep';
import { omni } from './omni';
import { sampler } from './sampler';

const env = (track: InstrumentTrack, fallback: EnvConfig) => track.env || fallback;

export { instrumentDefaultEnv } from '../envelope';

const piano: InstrumentPlugin = {
  id: 'piano', name: 'Piano', category: 'keys', version: 1, params: [],
  create: (track, ctx) => {
    const envelope = env(track, { attack: 0.02, decay: 1, sustain: 0.4, release: 1 });
    if (ctx.isOffline) return buildOfflinePoly({ layers: [{ type: 'triangle', count: 1, gain: 1 }], env: envelope }, ctx);
    return new PolyInstrument(new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'triangle' }, envelope }));
  },
};

const synth: InstrumentPlugin = {
  id: 'synth', name: 'Synth', category: 'synth', version: 1, params: [],
  create: (track, ctx) => {
    const envelope = env(track, { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 });
    if (ctx.isOffline) return buildOfflinePoly({ layers: [{ type: 'square', count: 1, gain: 1 }], env: envelope }, ctx);
    return new PolyInstrument(new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'square' }, envelope }));
  },
};

const bass: InstrumentPlugin = {
  id: 'bass', name: 'Bass', category: 'bass', version: 1, params: [],
  create: (track, ctx) => {
    const envelope = env(track, { attack: 0.05, decay: 0.3, sustain: 0.2, release: 1 });
    if (ctx.isOffline) return buildOfflinePoly({ layers: [{ type: 'sawtooth', count: 1, gain: 1 }], env: envelope }, ctx);
    return new PolyInstrument(new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'sawtooth' }, envelope }));
  },
};

const drum: InstrumentPlugin = {
  id: 'drum', name: 'Drum Kit', category: 'drums', version: 1, params: [], supportsEnvelope: false,
  create: (_track, ctx) => ctx.isOffline ? createOfflineDrumKit(ctx) : new DrumKit(),
};

const supersaw: InstrumentPlugin = {
  id: 'supersaw', name: 'Supersaw', category: 'synth', version: 1, params: [],
  create: (track, ctx) => {
    const envelope = env(track, { attack: 0.01, decay: 0.25, sustain: 0.7, release: 0.35 });
    if (ctx.isOffline) return buildOfflinePoly({
      layers: [{ type: 'fatsawtooth', count: 7, spread: 28, gain: 1 }],
      filter: { type: 'lowpass', stages: 2, cutoff: 250, q: 1, envOctaves: 4.5, env: { attack: 0.02, decay: 0.35, sustain: 0.35, release: 0.4 } },
      env: envelope,
      level: 0.5,
    }, ctx);
    const poly = new Tone.PolySynth(Tone.MonoSynth, {
      oscillator: { type: 'fatsawtooth', count: 7, spread: 28 },
      filter: { type: 'lowpass', rolloff: -24, Q: 1 },
      filterEnvelope: { attack: 0.02, decay: 0.35, sustain: 0.35, release: 0.4, baseFrequency: 250, octaves: 4.5 },
      envelope,
    });
    return new PolyInstrument(poly, poly, [], 0.5);
  },
};

const growl: InstrumentPlugin = {
  id: 'growl', name: 'Growl', category: 'bass', version: 1,
  params: [
    { key: 'drive', label: 'Drive', type: 'float', min: 0, max: 1, step: 0.01, default: 0.35, group: 'Drive' },
    { key: 'cutoff', label: 'Cutoff', type: 'float', min: 20, max: 8000, default: 700, unit: 'Hz', taper: 'log', group: 'Filter' },
    { key: 'lfoRate', label: 'LFO Rate', type: 'enum', default: '8n', group: 'LFO', options: [
      { value: '4n', label: '1/4' }, { value: '8n', label: '1/8' }, { value: '8t', label: '1/8T' },
      { value: '16n', label: '1/16' }, { value: '16t', label: '1/16T' },
    ] },
  ],
  create: (track, ctx) => {
    const params = track.instrumentParams ?? {};
    const cutoff = typeof params.cutoff === 'number' ? params.cutoff : 700;
    if (ctx.isOffline) {
      return buildOfflineGrowl({
        env: env(track, { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.15 }),
        drive: typeof params.drive === 'number' ? params.drive : 0.35,
        cutoff,
        harmonicity: 0.5,
        modIndex: 10,
        oscType: 'sawtooth',
        modType: 'square',
        modEnv: { attack: 0.01, decay: 0.15, sustain: 0.6, release: 0.1 },
        lfoRate: typeof params.lfoRate === 'string' ? params.lfoRate : '8n',
        lfoMin: 120,
        lfoMax: typeof params.cutoff === 'number' ? cutoff : 1400,
        filterQ: 6,
      }, ctx);
    }
    const poly = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 0.5,
      modulationIndex: 10,
      oscillator: { type: 'sawtooth' },
      envelope: env(track, { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.15 }),
      modulation: { type: 'square' },
      modulationEnvelope: { attack: 0.01, decay: 0.15, sustain: 0.6, release: 0.1 },
    });
    const drive = new Tone.Distortion(typeof params.drive === 'number' ? params.drive : 0.35);
    const filter = new Tone.Filter(cutoff, 'lowpass', -24);
    filter.Q.value = 6;
    const lfo = new Tone.LFO({
      frequency: typeof params.lfoRate === 'string' ? params.lfoRate : '8n',
      min: 120,
      max: typeof params.cutoff === 'number' ? cutoff : 1400,
    }).start();
    lfo.connect(filter.frequency);
    poly.chain(drive, filter);
    return new PolyInstrument(poly, filter, [drive, lfo], 0.6, {
      supportsLiveParam: key => key === 'drive' || key === 'cutoff',
      setParam: (key, value) => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return;
        if (key === 'drive') {
          drive.distortion = Math.max(0, Math.min(1, numeric));
        } else if (key === 'cutoff') {
          const nextCutoff = Math.max(20, numeric);
          filter.frequency.value = nextCutoff;
          lfo.max = Math.max(121, nextCutoff);
        }
      },
    });
  },
};

const pluck: InstrumentPlugin = {
  id: 'pluck', name: 'Pluck', category: 'synth', version: 1, params: [],
  create: (track, ctx) => {
    const envelope = env(track, { attack: 0.002, decay: 0.25, sustain: 0.1, release: 0.2 });
    if (ctx.isOffline) return buildOfflinePoly({
      layers: [{ type: 'sawtooth', count: 1, gain: 1 }],
      filter: { type: 'lowpass', stages: 2, cutoff: 400, q: 2, envOctaves: 4, env: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.1 } },
      env: envelope,
      level: 0.7,
    }, ctx);
    const poly = new Tone.PolySynth(Tone.MonoSynth, {
      oscillator: { type: 'sawtooth' },
      filter: { type: 'lowpass', rolloff: -24, Q: 2 },
      filterEnvelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.1, baseFrequency: 400, octaves: 4 },
      envelope,
    });
    return new PolyInstrument(poly, poly, [], 0.7);
  },
};

const pad: InstrumentPlugin = {
  id: 'pad', name: 'Pad', category: 'synth', version: 1, params: [],
  create: (track, ctx) => {
    const envelope = env(track, { attack: 0.5, decay: 0.5, sustain: 0.7, release: 1.8 });
    if (ctx.isOffline) return buildOfflinePoly({
      layers: [{ type: 'fatsawtooth', count: 3, spread: 12, gain: 1 }],
      filter: { type: 'lowpass', stages: 1, cutoff: 300, q: 0.5, envOctaves: 2.5, env: { attack: 0.6, decay: 0.5, sustain: 0.6, release: 1.5 } },
      env: envelope,
      level: 0.5,
    }, ctx);
    const poly = new Tone.PolySynth(Tone.MonoSynth, {
      oscillator: { type: 'fatsawtooth', count: 3, spread: 12 },
      filter: { type: 'lowpass', rolloff: -12, Q: 0.5 },
      filterEnvelope: { attack: 0.6, decay: 0.5, sustain: 0.6, release: 1.5, baseFrequency: 300, octaves: 2.5 },
      envelope,
    });
    return new PolyInstrument(poly, poly, [], 0.5);
  },
};

for (const plugin of [piano, synth, bass, drum, supersaw, growl, pluck, pad, ...dubstepPlugins, omni, sampler]) {
  registerInstrumentPlugin(plugin);
}