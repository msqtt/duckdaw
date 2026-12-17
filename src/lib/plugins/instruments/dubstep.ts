import * as Tone from 'tone';
import type { EnvConfig } from '../../../store/dawStore';
import { resolveParams } from '../params';
import type { InstrumentPlugin, ParamSpec, ParamValues, PluginContext } from '../types';
import { buildSynthVoice, PolyInstrument, type SynthVoiceParams } from './core';
import { buildOfflineGrowl } from './offline';

const num = (value: unknown) => Number(value);

const OSC_OPTIONS = [
  { value: 'sawtooth', label: 'Saw' },
  { value: 'fatsawtooth', label: 'Fat Saw' },
  { value: 'square', label: 'Square' },
  { value: 'fatsquare', label: 'Fat Square' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'sine', label: 'Sine' },
];

const LFO_RATES = [
  { value: '2n', label: '1/2' }, { value: '4n', label: '1/4' }, { value: '8n', label: '1/8' },
  { value: '8t', label: '1/8T' }, { value: '16n', label: '1/16' }, { value: '16t', label: '1/16T' },
  { value: '32n', label: '1/32' },
];

// Full dubstep voice parameter surface. Each plugin supplies its own defaults;
// the spec set (and therefore the auto-generated editor) is identical so the
// patches are interchangeable and third-party voices can reuse the contract.
function voiceSpecs(d: SynthVoiceParams): ParamSpec[] {
  return [
    { key: 'osc', label: 'Oscillator', type: 'enum', default: d.osc, options: OSC_OPTIONS, group: 'Osc' },
    { key: 'unison', label: 'Unison', type: 'int', min: 1, max: 9, step: 1, default: d.unison, group: 'Osc' },
    { key: 'spread', label: 'Spread', type: 'float', min: 0, max: 60, step: 1, default: d.spread, unit: 'ct', group: 'Osc' },
    { key: 'glide', label: 'Glide', type: 'float', min: 0, max: 0.3, step: 0.005, default: d.glide, unit: 's', group: 'Osc' },
    { key: 'sub', label: 'Sub Level', type: 'float', min: 0, max: 1, step: 0.01, default: d.sub, group: 'Sub' },
    { key: 'subOct', label: 'Sub Octave', type: 'int', min: 1, max: 3, step: 1, default: d.subOct, group: 'Sub' },
    { key: 'cutoff', label: 'Cutoff', type: 'float', min: 40, max: 12000, default: d.cutoff, unit: 'Hz', taper: 'log', group: 'Filter' },
    { key: 'q', label: 'Resonance', type: 'float', min: 0, max: 18, step: 0.1, default: d.q, group: 'Filter' },
    { key: 'fenv', label: 'Env Amount', type: 'float', min: 0, max: 6, step: 0.1, default: d.fenv, unit: 'oct', group: 'Filter' },
    { key: 'fa', label: 'Filter Attack', type: 'float', min: 0.001, max: 2, step: 0.001, default: d.fa, unit: 's', group: 'Filter' },
    { key: 'fd', label: 'Filter Decay', type: 'float', min: 0.01, max: 2, step: 0.01, default: d.fd, unit: 's', group: 'Filter' },
    { key: 'fs', label: 'Filter Sustain', type: 'float', min: 0, max: 1, step: 0.01, default: d.fs, group: 'Filter' },
    { key: 'fr', label: 'Filter Release', type: 'float', min: 0.01, max: 3, step: 0.01, default: d.fr, unit: 's', group: 'Filter' },
    { key: 'attack', label: 'Attack', type: 'float', min: 0.001, max: 2, step: 0.001, default: d.attack, unit: 's', group: 'Envelope' },
    { key: 'decay', label: 'Decay', type: 'float', min: 0.01, max: 2, step: 0.01, default: d.decay, unit: 's', group: 'Envelope' },
    { key: 'sustain', label: 'Sustain', type: 'float', min: 0, max: 1, step: 0.01, default: d.sustain, group: 'Envelope' },
    { key: 'release', label: 'Release', type: 'float', min: 0.01, max: 3, step: 0.01, default: d.release, unit: 's', group: 'Envelope' },
    { key: 'drive', label: 'Drive', type: 'float', min: 0, max: 1, step: 0.01, default: d.drive, group: 'Drive' },
    { key: 'crush', label: 'Bitcrush', type: 'int', min: 0, max: 16, step: 1, default: d.crush, unit: 'bit', group: 'Drive' },
    { key: 'lfoRate', label: 'LFO Rate', type: 'enum', default: d.lfoRate, options: LFO_RATES, group: 'LFO' },
    { key: 'lfoDepth', label: 'LFO Depth', type: 'float', min: 0, max: 1, step: 0.01, default: d.lfoDepth, group: 'LFO' },
    { key: 'lfoTo', label: 'LFO Target', type: 'enum', default: d.lfoTo, options: [{ value: 'filter', label: 'Filter' }, { value: 'amp', label: 'Amp' }], group: 'LFO' },
    { key: 'level', label: 'Level', type: 'float', min: 0, max: 1, step: 0.01, default: d.level, group: 'Output' },
  ];
}

function toVoiceParams(resolved: ParamValues): SynthVoiceParams {
  return {
    osc: String(resolved.osc),
    unison: num(resolved.unison),
    spread: num(resolved.spread),
    sub: num(resolved.sub),
    subOct: num(resolved.subOct),
    cutoff: num(resolved.cutoff),
    q: num(resolved.q),
    fenv: num(resolved.fenv),
    fa: num(resolved.fa),
    fd: num(resolved.fd),
    fs: num(resolved.fs),
    fr: num(resolved.fr),
    attack: num(resolved.attack),
    decay: num(resolved.decay),
    sustain: num(resolved.sustain),
    release: num(resolved.release),
    drive: num(resolved.drive),
    crush: num(resolved.crush),
    lfoRate: String(resolved.lfoRate),
    lfoDepth: num(resolved.lfoDepth),
    lfoTo: resolved.lfoTo === 'amp' ? 'amp' : 'filter',
    glide: num(resolved.glide),
    level: num(resolved.level),
  };
}

function voicePlugin(id: string, name: string, defaults: SynthVoiceParams): InstrumentPlugin {
  const specs = voiceSpecs(defaults);
  return {
    id, name, category: 'bass', version: 1, params: specs,
    create: (track, ctx: PluginContext) => {
      const vp = toVoiceParams(resolveParams(specs, track.instrumentParams));
      if (track.env) {
        vp.attack = track.env.attack; vp.decay = track.env.decay;
        vp.sustain = track.env.sustain; vp.release = track.env.release;
      }
      return buildSynthVoice(vp, ctx);
    },
  };
}

export const reese = voicePlugin('reese', 'Reese Bass', {
  osc: 'fatsawtooth', unison: 5, spread: 40, sub: 0.5, subOct: 1,
  cutoff: 600, q: 2, fenv: 2, fa: 0.05, fd: 0.3, fs: 0.6, fr: 0.3,
  attack: 0.02, decay: 0.2, sustain: 0.8, release: 0.2,
  drive: 0.3, crush: 0, lfoRate: '2n', lfoDepth: 0.15, lfoTo: 'filter', glide: 0.02, level: 0.6,
});

export const wobble = voicePlugin('wobble', 'Wobble Bass', {
  osc: 'fatsawtooth', unison: 3, spread: 20, sub: 0.4, subOct: 1,
  cutoff: 500, q: 6, fenv: 1, fa: 0.01, fd: 0.2, fs: 0.5, fr: 0.2,
  attack: 0.01, decay: 0.2, sustain: 0.9, release: 0.15,
  drive: 0.4, crush: 0, lfoRate: '8n', lfoDepth: 0.7, lfoTo: 'filter', glide: 0, level: 0.6,
});

export const sub = voicePlugin('sub', 'Sub Bass', {
  osc: 'sine', unison: 1, spread: 0, sub: 0, subOct: 1,
  cutoff: 4000, q: 0.5, fenv: 0, fa: 0.01, fd: 0.2, fs: 0.8, fr: 0.2,
  attack: 0.01, decay: 0.3, sustain: 0.9, release: 0.2,
  drive: 0.15, crush: 0, lfoRate: '8n', lfoDepth: 0, lfoTo: 'filter', glide: 0.05, level: 0.8,
});

export const screech = voicePlugin('screech', 'Screech', {
  osc: 'fatsquare', unison: 3, spread: 30, sub: 0.2, subOct: 1,
  cutoff: 1800, q: 12, fenv: 3, fa: 0.01, fd: 0.15, fs: 0.4, fr: 0.15,
  attack: 0.005, decay: 0.2, sustain: 0.7, release: 0.12,
  drive: 0.7, crush: 6, lfoRate: '16n', lfoDepth: 0.4, lfoTo: 'filter', glide: 0, level: 0.5,
});

const fmEnv = (track: { env?: EnvConfig }, fallback: EnvConfig) => track.env || fallback;

export const fm: InstrumentPlugin = {
  id: 'fm', name: 'FM Bass', category: 'bass', version: 1,
  params: [
    { key: 'harmonicity', label: 'Harmonicity', type: 'float', min: 0.25, max: 8, step: 0.05, default: 2, group: 'FM' },
    { key: 'modIndex', label: 'Mod Index', type: 'float', min: 0, max: 30, step: 0.1, default: 8, group: 'FM' },
    { key: 'modAttack', label: 'Mod Attack', type: 'float', min: 0.001, max: 1, step: 0.001, default: 0.01, unit: 's', group: 'FM' },
    { key: 'modDecay', label: 'Mod Decay', type: 'float', min: 0.01, max: 1.5, step: 0.01, default: 0.2, unit: 's', group: 'FM' },
    { key: 'modSustain', label: 'Mod Sustain', type: 'float', min: 0, max: 1, step: 0.01, default: 0.4, group: 'FM' },
    { key: 'modRelease', label: 'Mod Release', type: 'float', min: 0.01, max: 2, step: 0.01, default: 0.2, unit: 's', group: 'FM' },
    { key: 'cutoff', label: 'Cutoff', type: 'float', min: 40, max: 12000, default: 2500, unit: 'Hz', taper: 'log', group: 'Filter' },
    { key: 'drive', label: 'Drive', type: 'float', min: 0, max: 1, step: 0.01, default: 0.25, group: 'Drive' },
    { key: 'level', label: 'Level', type: 'float', min: 0, max: 1, step: 0.01, default: 0.6, group: 'Output' },
  ],
  create: (track, ctx) => {
    const p = resolveParams(fm.params, track.instrumentParams);
    if (ctx.isOffline) {
      return buildOfflineGrowl({
        env: fmEnv(track, { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.2 }),
        drive: num(p.drive),
        cutoff: num(p.cutoff),
        harmonicity: num(p.harmonicity),
        modIndex: num(p.modIndex),
        oscType: 'sine',
        modType: 'square',
        modEnv: {
          attack: num(p.modAttack), decay: num(p.modDecay),
          sustain: num(p.modSustain), release: num(p.modRelease),
        },
        level: num(p.level),
      }, ctx);
    }
    const poly = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: num(p.harmonicity),
      modulationIndex: num(p.modIndex),
      oscillator: { type: 'sine' },
      envelope: fmEnv(track, { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.2 }),
      modulation: { type: 'square' },
      modulationEnvelope: { attack: num(p.modAttack), decay: num(p.modDecay), sustain: num(p.modSustain), release: num(p.modRelease) },
    });
    const drive = new Tone.Distortion(num(p.drive));
    drive.wet.value = 1;
    const filter = new Tone.Filter(num(p.cutoff), 'lowpass', -24);
    poly.chain(drive, filter);
    return new PolyInstrument(poly, filter, [drive], num(p.level), {
      supportsLiveParam: key => ['harmonicity', 'modIndex', 'modAttack', 'modDecay', 'modSustain', 'modRelease', 'cutoff', 'drive'].includes(key),
      setParam: (key, value) => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return;
        switch (key) {
          case 'harmonicity':
            poly.set({ harmonicity: numeric } as never);
            return;
          case 'modIndex':
            poly.set({ modulationIndex: numeric } as never);
            return;
          case 'modAttack':
            poly.set({ modulationEnvelope: { attack: numeric } } as never);
            return;
          case 'modDecay':
            poly.set({ modulationEnvelope: { decay: numeric } } as never);
            return;
          case 'modSustain':
            poly.set({ modulationEnvelope: { sustain: numeric } } as never);
            return;
          case 'modRelease':
            poly.set({ modulationEnvelope: { release: numeric } } as never);
            return;
          case 'cutoff':
            filter.frequency.value = Math.max(20, numeric);
            return;
          case 'drive':
            drive.distortion = Math.max(0, Math.min(1, numeric));
            return;
        }
      },
    });
  },
};

export const dubstepPlugins: InstrumentPlugin[] = [reese, wobble, sub, screech, fm];