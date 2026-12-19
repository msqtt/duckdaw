import * as Tone from 'tone';
import type { EnvConfig } from '../../../store/dawStore';
import { ENVELOPE_FIELDS, envelopeFieldForParam, isEnvelopeParamKey } from '../envelope';
import type { InstrumentInstance, ParamValue, PluginContext } from '../types';
import { buildOfflineCoreVoice, type OfflineCoreParams } from './offline';

export interface PolyInstrumentLive {
  setParam?: (key: string, value: ParamValue) => void;
  supportsLiveParam?: (key: string) => boolean;
  disposeExtra?: () => void;
}

// Shared voice primitives for instrument plugins. Built from Tone primitives
// inside the caller's context so the same code runs live and under Tone.Offline.
export class PolyInstrument implements InstrumentInstance {
  private nodes: Tone.ToneAudioNode[];
  private out: Tone.Volume;

  constructor(
    private poly: Tone.PolySynth,
    output: Tone.ToneAudioNode = poly,
    disposables: Tone.ToneAudioNode[] = [],
    level = 1,
    private live: PolyInstrumentLive = {},
  ) {
    this.out = new Tone.Volume(level === 1 ? 0 : 20 * Math.log10(level));
    output.connect(this.out);
    this.nodes = [...new Set([poly, output, ...disposables, this.out])];
  }

  get volume() {
    return this.out.volume;
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity?: number) {
    this.poly.triggerAttackRelease(note, duration, time, velocity);
  }

  triggerAttack(note: string, time?: number, velocity?: number) {
    this.poly.triggerAttack(note, time, velocity);
  }

  triggerRelease(note: string, time?: number) {
    this.poly.triggerRelease(note, time);
  }

  releaseAll(time?: number) {
    this.poly.releaseAll(time);
  }

  connect(destination: Tone.InputNode) {
    this.out.connect(destination);
    return this;
  }

  toDestination() {
    this.out.toDestination();
    return this;
  }

  setEnvelope(env: EnvConfig) {
    this.poly.set({ envelope: env });
  }

  supportsLiveParam(key: string) {
    if (isEnvelopeParamKey(key) || key === 'level') return true;
    return this.live.supportsLiveParam?.(key) ?? false;
  }

  setParam(key: string, value: ParamValue) {
    const field = isEnvelopeParamKey(key)
      ? envelopeFieldForParam(key)
      : ENVELOPE_FIELDS.includes(key as keyof EnvConfig) ? key as keyof EnvConfig : null;
    if (field) {
      const numeric = Number(value);
      if (Number.isFinite(numeric)) this.poly.set({ envelope: { [field]: numeric } } as never);
      return;
    }
    if (key === 'level') {
      const next = Number(value);
      this.out.volume.value = next <= 0 ? -Infinity : 20 * Math.log10(next);
      return;
    }
    this.live.setParam?.(key, value);
  }

  dispose() {
    for (const node of this.nodes) node.dispose();
    this.live.disposeExtra?.();
  }
}

interface DrumVoice {
  trigger(duration: number | string, time: number | undefined, velocity: number): void;
  nodes: Tone.ToneAudioNode[];
}

// NoiseSynth/MembraneSynth are monophonic Sources: restarting one at the exact
// same scheduled time throws and aborts the whole transport tick (silencing
// every other instrument). Micro-offset duplicate hits within a cluster, but
// reset the baseline on loop wrap / seek-back so repeated bars stay in time.
export function makeTrigger(fn: (duration: number | string, time: number | undefined, velocity: number) => void) {
  let last = -Infinity;
  return (duration: number | string, time: number | undefined, velocity: number) => {
    let t = time;
    if (t !== undefined) {
      if (t <= last && t > last - 0.05) t = last + 0.0005;
      last = t;
    }
    fn(duration, t, velocity);
  };
}

// GM-ish drum map: the note selects the voice; each voice sounds at its own
// canonical pitch (or no pitch for noise-based voices).
const METAL_HAT_PARTIALS = [205.3, 304.4, 369.6, 522.7, 540, 800];
const METAL_CYMBAL_PARTIALS = [263.6, 400.3, 421.3, 474.1, 587.3, 845.6];

export class DrumKit implements InstrumentInstance {
  private voices = new Map<string, DrumVoice>();
  private fallback: DrumVoice;
  private output = new Tone.Volume(20 * Math.log10(0.9));

  constructor() {
    const membrane = (note: string, opts: ConstructorParameters<typeof Tone.MembraneSynth>[0], level: number): DrumVoice => {
      const synth = new Tone.MembraneSynth(opts);
      const gain = new Tone.Volume(20 * Math.log10(level));
      synth.chain(gain, this.output);
      return {
        nodes: [synth, gain],
        trigger: makeTrigger((duration, time, velocity) => synth.triggerAttackRelease(note, duration, time, velocity)),
      };
    };
    const noise = (
      opts: ConstructorParameters<typeof Tone.NoiseSynth>[0],
      filterType: BiquadFilterType,
      frequency: number,
      Q: number,
      level: number,
      lowpass?: { frequency: number; Q: number },
    ): DrumVoice => {
      const synth = new Tone.NoiseSynth(opts);
      const filter = new Tone.Filter(frequency, filterType, -12);
      filter.Q.value = Q;
      const nodes: Tone.ToneAudioNode[] = [synth, filter];
      const chain: Tone.InputNode[] = [filter];
      if (lowpass) {
        for (let stage = 0; stage < 2; stage += 1) {
          const lp = new Tone.Filter(lowpass.frequency, 'lowpass', -12);
          lp.Q.value = lowpass.Q;
          nodes.push(lp);
          chain.push(lp);
        }
      }
      const gain = new Tone.Volume(20 * Math.log10(level));
      nodes.push(gain);
      synth.chain(...chain, gain, this.output);
      return {
        nodes,
        trigger: makeTrigger((duration, time, velocity) => synth.triggerAttackRelease(duration, time, velocity)),
      };
    };
    const metal = (
      partials: number[],
      envelope: { attack: number; decay: number; sustain: number; release: number },
      filterType: BiquadFilterType,
      frequency: number,
      Q: number,
      level: number,
      lowpass?: { frequency: number; Q: number },
    ): DrumVoice => {
      const env = new Tone.AmplitudeEnvelope(envelope);
      const nodes: Tone.ToneAudioNode[] = [env];
      for (const partial of partials) {
        const osc = new Tone.Oscillator(partial, 'square');
        const partialGain = new Tone.Gain(0.8);
        osc.connect(partialGain);
        partialGain.connect(env);
        osc.start();
        nodes.push(osc, partialGain);
      }
      const filter = new Tone.Filter(frequency, filterType, -12);
      filter.Q.value = Q;
      nodes.push(filter);
      const chain: Tone.InputNode[] = [filter];
      if (lowpass) {
        for (let stage = 0; stage < 2; stage += 1) {
          const lp = new Tone.Filter(lowpass.frequency, 'lowpass', -12);
          lp.Q.value = lowpass.Q;
          nodes.push(lp);
          chain.push(lp);
        }
      }
      const gain = new Tone.Volume(20 * Math.log10(level));
      nodes.push(gain);
      env.chain(...chain, gain, this.output);
      return {
        nodes,
        trigger: makeTrigger((duration, time, velocity) => env.triggerAttackRelease(duration, time, velocity)),
      };
    };

    const kick = membrane('C1', {
      pitchDecay: 0.03,
      octaves: 5,
      envelope: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.08 },
    }, 1.1);
    const snareNoise = noise({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.14, sustain: 0, release: 0.05 } }, 'bandpass', 1800, 0.9, 0.7);
    const snareBody = membrane('G2', { pitchDecay: 0.01, octaves: 1.2, envelope: { attack: 0.001, decay: 0.09, sustain: 0, release: 0.03 } }, 0.5);
    const snare: DrumVoice = {
      nodes: [...snareNoise.nodes, ...snareBody.nodes],
      trigger: (duration, time, velocity) => {
        snareNoise.trigger(duration, time, velocity);
        snareBody.trigger(duration, time, velocity);
      },
    };
    const clap = noise({ noise: { type: 'pink' }, envelope: { attack: 0.002, decay: 0.22, sustain: 0, release: 0.08 } }, 'bandpass', 1300, 1.6, 0.8);
    const hatClosed = metal(METAL_HAT_PARTIALS, { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 }, 'highpass', 7500, 0.7, 0.45, { frequency: 11000, Q: 0.7 });
    const hatOpen = metal(METAL_HAT_PARTIALS, { attack: 0.001, decay: 0.32, sustain: 0, release: 0.1 }, 'highpass', 6800, 0.7, 0.4, { frequency: 10000, Q: 0.7 });
    const rim = membrane('C3', { pitchDecay: 0.004, octaves: 0.6, envelope: { attack: 0.001, decay: 0.035, sustain: 0, release: 0.02 } }, 0.6);
    const tomLow = membrane('F2', { pitchDecay: 0.02, octaves: 1.6, envelope: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.06 } }, 0.8);
    const tomMid = membrane('A2', { pitchDecay: 0.02, octaves: 1.6, envelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.06 } }, 0.8);
    const tomHigh = membrane('C3', { pitchDecay: 0.02, octaves: 1.6, envelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.06 } }, 0.8);
    const crash = metal(METAL_CYMBAL_PARTIALS, { attack: 0.002, decay: 1.1, sustain: 0, release: 0.4 }, 'highpass', 5200, 0.6, 0.35, { frequency: 9500, Q: 0.7 });
    const ride = metal(METAL_CYMBAL_PARTIALS, { attack: 0.001, decay: 0.45, sustain: 0, release: 0.15 }, 'bandpass', 6200, 1.2, 0.35, { frequency: 11000, Q: 0.7 });

    this.voices.set('B1', kick);
    this.voices.set('C2', kick);
    this.voices.set('C#2', rim);
    this.voices.set('D2', snare);
    this.voices.set('D#2', clap);
    this.voices.set('E2', snare);
    this.voices.set('F2', tomLow);
    this.voices.set('F#2', hatClosed);
    this.voices.set('G2', tomLow);
    this.voices.set('G#2', hatClosed);
    this.voices.set('A2', tomMid);
    this.voices.set('A#2', hatOpen);
    this.voices.set('B2', tomMid);
    this.voices.set('C3', tomHigh);
    this.voices.set('C#3', crash);
    this.voices.set('D3', tomHigh);
    this.voices.set('D#3', ride);
    this.fallback = hatClosed;
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity = 0.8) {
    (this.voices.get(note) ?? this.fallback).trigger(duration, time, velocity);
  }

  get volume() {
    return this.output.volume;
  }

  connect(destination: Tone.InputNode) {
    this.output.connect(destination);
    return this;
  }

  toDestination() {
    this.output.toDestination();
    return this;
  }

  dispose() {
    for (const voice of this.voices.values()) voice.nodes.forEach(node => node.dispose());
    this.voices.clear();
    this.output.dispose();
  }
}

export interface SynthVoiceParams {
  osc: string;
  unison: number;
  spread: number;
  sub: number;
  subOct: number;
  cutoff: number;
  q: number;
  fenv: number;
  fa: number;
  fd: number;
  fs: number;
  fr: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  drive: number;
  crush: number;
  lfoRate: string;
  lfoDepth: number;
  lfoTo: 'filter' | 'amp';
  glide: number;
  level: number;
}

interface SubLayer {
  poly: Tone.PolySynth;
  out: Tone.Volume;
  oct: number;
}

// A dubstep-style voice: a fat MonoSynth stack through drive → tone filter →
// bitcrush, with an always-present parallel sine sub layer and a tempo-synced
// LFO that wobbles the filter cutoff or tremolos the amplitude.
export interface SynthVoiceLiveNodes {
  filter?: Tone.Filter;
  drive?: Tone.Distortion;
  crush?: Tone.BitCrusher;
  trem?: Tone.Gain;
  lfo?: Tone.LFO;
  lfoTarget?: 'filter' | 'amp';
  lfoDepth?: number;
  lfoRate?: string | number;
  cutoff?: number;
  subLevel?: number;
  ensureCrush?: (bits: number, active: boolean) => void;
  ensureLfo?: (depth: number) => void;
  disposeExtra?: () => void;
}

const LIVE_SYNTH_PARAMS = new Set([
  'unison', 'spread', 'glide', 'sub', 'subOct', 'cutoff', 'q',
  'fenv', 'fa', 'fd', 'fs', 'fr', 'attack', 'decay', 'sustain', 'release',
  'drive', 'crush', 'lfoRate', 'lfoDepth', 'level',
]);

function filterLfoRange(cutoff: number, depth: number): { lo: number; hi: number } {
  const sweep = depth * 4000;
  const lo = Math.max(40, cutoff - sweep / 2);
  const hi = Math.max(lo, cutoff + sweep / 2);
  return { lo, hi };
}

function gainFromLinear(value: number): number {
  const numeric = Number.isFinite(value) ? Math.max(0, value) : 0;
  return numeric <= 0 ? -Infinity : 20 * Math.log10(numeric);
}

export class SynthVoice implements InstrumentInstance {
  private nodes: Tone.ToneAudioNode[];
  private out: Tone.Volume;

  constructor(
    private main: Tone.PolySynth,
    mainOut: Tone.ToneAudioNode,
    private sub: SubLayer | null,
    disposables: Tone.ToneAudioNode[],
    level: number,
    private live: SynthVoiceLiveNodes = {},
  ) {
    this.out = new Tone.Volume(level === 1 ? 0 : 20 * Math.log10(level));
    mainOut.connect(this.out);
    if (this.sub) this.sub.out.connect(this.out);
    this.nodes = [...new Set([this.main, mainOut, ...(this.sub ? [this.sub.poly, this.sub.out] : []), ...disposables, this.out])];
  }

  get volume() {
    return this.out.volume;
  }

  private subAudible() {
    return !!this.sub && (this.live.subLevel ?? 1) > 0;
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity?: number) {
    this.main.triggerAttackRelease(note, duration, time, velocity);
    if (this.subAudible()) {
      const subNote = Tone.Frequency(note).transpose(-12 * this.sub!.oct).toNote();
      this.sub!.poly.triggerAttackRelease(subNote, duration, time, velocity);
    }
  }

  triggerAttack(note: string, time?: number, velocity?: number) {
    this.main.triggerAttack(note, time, velocity);
    if (this.subAudible()) {
      const subNote = Tone.Frequency(note).transpose(-12 * this.sub!.oct).toNote();
      this.sub!.poly.triggerAttack(subNote, time, velocity);
    }
  }

  triggerRelease(note: string, time?: number) {
    this.main.triggerRelease(note, time);
    if (this.sub) {
      const subNote = Tone.Frequency(note).transpose(-12 * this.sub.oct).toNote();
      this.sub.poly.triggerRelease(subNote, time);
    }
  }

  releaseAll(time?: number) {
    this.main.releaseAll(time);
    this.sub?.poly.releaseAll(time);
  }

  connect(destination: Tone.InputNode) {
    this.out.connect(destination);
    return this;
  }

  toDestination() {
    this.out.toDestination();
    return this;
  }

  setEnvelope(env: EnvConfig) {
    this.main.set({ envelope: env });
    this.sub?.poly.set({ envelope: env });
  }

  supportsLiveParam(key: string) {
    return isEnvelopeParamKey(key) || LIVE_SYNTH_PARAMS.has(key);
  }

  setParam(key: string, value: string | number | boolean) {
    const numeric = Number(value);
    switch (key) {
      case 'cutoff': {
        if (!this.live.filter || !Number.isFinite(numeric)) return;
        const cutoff = Math.max(20, Math.min(20000, numeric));
        this.live.cutoff = cutoff;
        const lfo = this.live.lfo;
        if (this.live.lfoTarget === 'filter' && lfo && (this.live.lfoDepth ?? 0) > 0) {
          const { lo, hi } = filterLfoRange(cutoff, this.live.lfoDepth ?? 0);
          lfo.min = lo;
          lfo.max = hi;
        } else {
          this.live.filter.frequency.value = cutoff;
        }
        return;
      }
      case 'q':
        if (this.live.filter && Number.isFinite(numeric)) this.live.filter.Q.value = numeric;
        return;
      case 'drive':
        if (this.live.drive && Number.isFinite(numeric)) this.live.drive.distortion = Math.max(0, Math.min(1, numeric));
        return;
      case 'crush': {
        if (!Number.isFinite(numeric)) return;
        const bits = Math.max(1, Math.round(numeric));
        const active = numeric >= 1;
        if (this.live.ensureCrush) {
          this.live.ensureCrush(bits, active);
        } else {
          const bitsParam = (this.live.crush as unknown as { bits?: { value: number } } | undefined)?.bits;
          if (bitsParam) bitsParam.value = bits;
          if (this.live.crush) this.live.crush.wet.value = active ? 1 : 0;
        }
        return;
      }
      case 'level':
        this.out.volume.value = gainFromLinear(numeric);
        return;
      case 'lfoRate': {
        this.live.lfoRate = value as string | number;
        const frequency = this.live.lfo?.frequency as unknown as { value: string | number } | undefined;
        if (frequency) frequency.value = value as string | number;
        return;
      }
      case 'lfoDepth': {
        if (!Number.isFinite(numeric)) return;
        const depth = Math.max(0, Math.min(1, numeric));
        this.live.lfoDepth = depth;
        if (this.live.ensureLfo) {
          this.live.ensureLfo(depth);
          return;
        }
        const lfo = this.live.lfo;
        if (!lfo) return;
        if (this.live.lfoTarget === 'amp') {
          lfo.min = 0;
          lfo.max = depth;
          if (this.live.trem) this.live.trem.gain.value = 1 - depth;
        } else {
          const { lo, hi } = filterLfoRange(this.live.cutoff ?? 500, depth);
          lfo.min = lo;
          lfo.max = hi;
        }
        return;
      }
      case 'unison':
        if (Number.isFinite(numeric)) this.main.set({ oscillator: { count: Math.max(1, Math.round(numeric)) } } as never);
        return;
      case 'spread':
        if (Number.isFinite(numeric)) this.main.set({ oscillator: { spread: numeric } } as never);
        return;
      case 'glide':
        if (Number.isFinite(numeric)) this.main.set({ portamento: Math.max(0, numeric) } as never);
        return;
      case 'sub':
        if (Number.isFinite(numeric)) {
          this.live.subLevel = numeric;
          if (this.sub) this.sub.out.volume.value = gainFromLinear(numeric);
        }
        return;
      case 'subOct':
        if (this.sub && Number.isFinite(numeric)) this.sub.oct = Math.max(1, Math.min(3, Math.round(numeric)));
        return;
      case 'fenv':
        if (Number.isFinite(numeric)) this.main.set({ filterEnvelope: { octaves: numeric } } as never);
        return;
      case 'fa':
        if (Number.isFinite(numeric)) this.main.set({ filterEnvelope: { attack: numeric } } as never);
        return;
      case 'fd':
        if (Number.isFinite(numeric)) this.main.set({ filterEnvelope: { decay: numeric } } as never);
        return;
      case 'fs':
        if (Number.isFinite(numeric)) this.main.set({ filterEnvelope: { sustain: numeric } } as never);
        return;
      case 'fr':
        if (Number.isFinite(numeric)) this.main.set({ filterEnvelope: { release: numeric } } as never);
        return;
      default: {
        const envField = isEnvelopeParamKey(key)
          ? envelopeFieldForParam(key)
          : ENVELOPE_FIELDS.includes(key as keyof EnvConfig) ? key as keyof EnvConfig : null;
        if (envField && Number.isFinite(numeric)) {
          this.main.set({ envelope: { [envField]: numeric } });
          this.sub?.poly.set({ envelope: { [envField]: numeric } });
        }
        return;
      }
    }
  }

  dispose() {
    for (const node of this.nodes) node.dispose();
  }
}

export function buildSynthVoice(p: SynthVoiceParams, ctx: PluginContext): InstrumentInstance {
  if (ctx.isOffline) return buildOfflineCoreVoice(p as OfflineCoreParams, ctx);
  const fat = p.osc.startsWith('fat');
  const oscillator = fat
    ? { type: p.osc, count: Math.max(1, Math.round(p.unison)), spread: p.spread }
    : { type: p.osc };
  const main = new Tone.PolySynth(Tone.MonoSynth, {
    oscillator: oscillator as any,
    filter: { type: 'lowpass', rolloff: -24, Q: p.q },
    filterEnvelope: { attack: p.fa, decay: p.fd, sustain: p.fs, release: p.fr, baseFrequency: p.cutoff, octaves: p.fenv },
    envelope: { attack: p.attack, decay: p.decay, sustain: p.sustain, release: p.release },
    portamento: p.glide,
  });

  const mixIn = new Tone.Gain(1);
  const drive = new Tone.Distortion(Math.max(0, Math.min(1, p.drive)));
  drive.wet.value = 1;
  const filter = new Tone.Filter(p.cutoff, 'lowpass', -24);
  filter.Q.value = p.q;

  const dynamicNodes: Tone.ToneAudioNode[] = [];
  let crushNode: Tone.BitCrusher | undefined;
  let crushActive = false;
  let tremNode: Tone.Gain | undefined;
  let lfo: Tone.LFO | undefined;

  const safeDisconnect = (node: Tone.ToneAudioNode | undefined) => {
    if (!node) return;
    try { node.disconnect(); } catch { /* not connected */ }
  };

  const wireMain = () => {
    safeDisconnect(main);
    safeDisconnect(drive);
    safeDisconnect(filter);
    safeDisconnect(crushNode);
    safeDisconnect(tremNode);
    let tail: Tone.ToneAudioNode = main;
    tail.connect(drive);
    tail = drive;
    tail.connect(filter);
    tail = filter;
    if (crushActive && crushNode) {
      tail.connect(crushNode);
      tail = crushNode;
    }
    if (tremNode) {
      tail.connect(tremNode);
      tail = tremNode;
    }
    tail.connect(mixIn);
  };

  const live: SynthVoiceLiveNodes = {
    filter,
    drive,
    lfoTarget: p.lfoTo,
    lfoDepth: p.lfoDepth,
    lfoRate: p.lfoRate,
    cutoff: p.cutoff,
    subLevel: p.sub,
  };

  const ensureCrush = (bits: number, active: boolean) => {
    if (active) {
      if (!crushNode) {
        crushNode = new Tone.BitCrusher(bits);
        dynamicNodes.push(crushNode);
        live.crush = crushNode;
      }
      const bitsParam = (crushNode as unknown as { bits?: { value: number } | number }).bits;
      if (typeof bitsParam === 'number') {
        try { (crushNode as unknown as { bits: number }).bits = bits; } catch { /* param shape differs */ }
      } else if (bitsParam && typeof bitsParam === 'object') {
        bitsParam.value = bits;
      }
      crushNode.wet.value = 1;
      if (!crushActive) {
        crushActive = true;
        wireMain();
      }
    } else if (crushActive) {
      crushActive = false;
      if (crushNode) crushNode.wet.value = 0;
      wireMain();
    }
  };

  const ensureLfo = (depth: number) => {
    live.lfoDepth = depth;
    const rate = live.lfoRate ?? p.lfoRate;
    if (live.lfoTarget === 'amp') {
      if (!tremNode) {
        tremNode = new Tone.Gain(1 - depth);
        dynamicNodes.push(tremNode);
        live.trem = tremNode;
        wireMain();
      }
      if (!lfo) {
        lfo = new Tone.LFO({ frequency: rate, min: 0, max: depth }).start();
        dynamicNodes.push(lfo);
        live.lfo = lfo;
        lfo.connect(tremNode.gain);
      } else {
        lfo.min = 0;
        lfo.max = depth;
      }
      tremNode.gain.value = 1 - depth;
    } else {
      const { lo, hi } = filterLfoRange(live.cutoff ?? p.cutoff, depth);
      if (!lfo) {
        lfo = new Tone.LFO({ frequency: rate, min: lo, max: hi }).start();
        dynamicNodes.push(lfo);
        live.lfo = lfo;
        lfo.connect(filter.frequency);
      } else {
        lfo.min = lo;
        lfo.max = hi;
      }
    }
  };

  live.ensureCrush = ensureCrush;
  live.ensureLfo = ensureLfo;
  live.disposeExtra = () => {
    for (const node of dynamicNodes) {
      try { node.dispose(); } catch { /* already disposed */ }
    }
  };

  wireMain();
  if (p.crush >= 1) ensureCrush(Math.max(1, Math.round(p.crush)), true);
  if (p.lfoDepth > 0) ensureLfo(p.lfoDepth);

  const subPoly = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'sine' },
    envelope: { attack: p.attack, decay: p.decay, sustain: p.sustain, release: p.release },
  });
  const subOut = new Tone.Volume(gainFromLinear(p.sub));
  subPoly.connect(subOut);
  const sub: SubLayer = { poly: subPoly, out: subOut, oct: Math.max(1, Math.round(p.subOct)) };

  return new SynthVoice(main, mixIn, sub, [drive, filter, subOut], p.level, live);
}
