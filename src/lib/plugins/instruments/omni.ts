import * as Tone from 'tone';
import type { EnvConfig } from '../../../store/dawStore';
import { resolveParams } from '../params';
import type { InstrumentInstance, InstrumentPlugin, ParamSpec, ParamValue, ParamValues, PluginContext } from '../types';
import { buildOfflineOmni } from './offline';

const OSC_OPTIONS = [
  { value: 'sine', label: 'Sine' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'sawtooth', label: 'Saw' },
  { value: 'square', label: 'Square' },
  { value: 'fatsawtooth', label: 'Fat Saw' },
  { value: 'fatsquare', label: 'Fat Square' },
  { value: 'fattriangle', label: 'Fat Triangle' },
  { value: 'pwm', label: 'PWM' },
];

const FILTER_TYPE_OPTIONS = [
  { value: 'lowpass', label: 'Lowpass' },
  { value: 'highpass', label: 'Highpass' },
  { value: 'bandpass', label: 'Bandpass' },
  { value: 'notch', label: 'Notch' },
];

const LFO_TARGET_OPTIONS = [
  { value: 'filter', label: 'Filter' },
  { value: 'amp', label: 'Amp' },
  { value: 'both', label: 'Filter + Amp' },
];

const DEFAULT_ENV: EnvConfig = { attack: 0.01, decay: 0.25, sustain: 0.7, release: 0.35 };

export const omniParams: ParamSpec[] = [
  { key: 'oscA', label: 'Osc A', type: 'enum', default: 'fatsawtooth', options: OSC_OPTIONS, group: 'Oscillator' },
  { key: 'oscB', label: 'Osc B', type: 'enum', default: 'square', options: OSC_OPTIONS, group: 'Oscillator' },
  { key: 'oscC', label: 'Osc C', type: 'enum', default: 'triangle', options: OSC_OPTIONS, group: 'Oscillator' },
  { key: 'oscD', label: 'Osc D', type: 'enum', default: 'sawtooth', options: OSC_OPTIONS, group: 'Oscillator' },
  { key: 'octaveA', label: 'Octave A', type: 'int', min: -2, max: 2, step: 1, default: 0, unit: 'oct', group: 'Oscillator' },
  { key: 'octaveB', label: 'Octave B', type: 'int', min: -2, max: 2, step: 1, default: -1, unit: 'oct', group: 'Oscillator' },
  { key: 'octaveC', label: 'Octave C', type: 'int', min: -2, max: 2, step: 1, default: 0, unit: 'oct', group: 'Oscillator' },
  { key: 'octaveD', label: 'Octave D', type: 'int', min: -2, max: 2, step: 1, default: 0, unit: 'oct', group: 'Oscillator' },
  { key: 'detuneA', label: 'Detune A', type: 'float', min: -50, max: 50, step: 1, default: 0, unit: 'ct', group: 'Oscillator' },
  { key: 'detuneB', label: 'Detune B', type: 'float', min: -50, max: 50, step: 1, default: 8, unit: 'ct', group: 'Oscillator' },
  { key: 'detuneC', label: 'Detune C', type: 'float', min: -50, max: 50, step: 1, default: 0, unit: 'ct', group: 'Oscillator' },
  { key: 'detuneD', label: 'Detune D', type: 'float', min: -50, max: 50, step: 1, default: 0, unit: 'ct', group: 'Oscillator' },
  { key: 'mixA', label: 'Level A', type: 'float', min: 0, max: 1, step: 0.01, default: 0.75, group: 'Mixer' },
  { key: 'mixB', label: 'Level B', type: 'float', min: 0, max: 1, step: 0.01, default: 0.35, group: 'Mixer' },
  { key: 'mixC', label: 'Level C', type: 'float', min: 0, max: 1, step: 0.01, default: 0, group: 'Mixer' },
  { key: 'mixD', label: 'Level D', type: 'float', min: 0, max: 1, step: 0.01, default: 0, group: 'Mixer' },
  { key: 'unison', label: 'Unison', type: 'int', min: 1, max: 9, step: 1, default: 4, group: 'Oscillator' },
  { key: 'spread', label: 'Spread', type: 'float', min: 0, max: 60, step: 1, default: 22, unit: 'ct', group: 'Oscillator' },
  { key: 'glide', label: 'Glide', type: 'float', min: 0, max: 0.5, step: 0.005, default: 0, unit: 's', group: 'Oscillator' },
  { key: 'sub', label: 'Sub Level', type: 'float', min: 0, max: 1, step: 0.01, default: 0.25, group: 'Mixer' },
  { key: 'subOct', label: 'Sub Octave', type: 'int', min: 1, max: 2, step: 1, default: 1, group: 'Mixer' },
  { key: 'noise', label: 'Noise', type: 'float', min: 0, max: 1, step: 0.01, default: 0, group: 'Mixer' },
  { key: 'filterType', label: 'Type', type: 'enum', default: 'lowpass', options: FILTER_TYPE_OPTIONS, group: 'Filter' },
  { key: 'cutoff', label: 'Cutoff', type: 'float', min: 20, max: 18000, default: 1400, unit: 'Hz', taper: 'log', group: 'Filter' },
  { key: 'q', label: 'Resonance', type: 'float', min: 0, max: 20, step: 0.1, default: 2, group: 'Filter' },
  { key: 'fenv', label: 'Env Amount', type: 'float', min: 0, max: 7, step: 0.1, default: 3, unit: 'oct', group: 'Filter Envelope' },
  { key: 'fa', label: 'F. Attack', type: 'float', min: 0.001, max: 2, step: 0.001, default: 0.01, unit: 's', group: 'Filter Envelope' },
  { key: 'fd', label: 'F. Decay', type: 'float', min: 0.01, max: 3, step: 0.01, default: 0.4, unit: 's', group: 'Filter Envelope' },
  { key: 'fs', label: 'F. Sustain', type: 'float', min: 0, max: 1, step: 0.01, default: 0.25, group: 'Filter Envelope' },
  { key: 'fr', label: 'F. Release', type: 'float', min: 0.01, max: 4, step: 0.01, default: 0.4, unit: 's', group: 'Filter Envelope' },
  { key: 'lfoRate', label: 'LFO Rate', type: 'float', min: 0.05, max: 20, default: 2, unit: 'Hz', taper: 'log', group: 'Motion' },
  { key: 'lfoDepth', label: 'LFO Depth', type: 'float', min: 0, max: 1, step: 0.01, default: 0, group: 'Motion' },
  { key: 'lfoTarget', label: 'LFO Target', type: 'enum', default: 'filter', options: LFO_TARGET_OPTIONS, group: 'Motion' },
  { key: 'drive', label: 'Drive', type: 'float', min: 0, max: 1, step: 0.01, default: 0.15, group: 'FX' },
  { key: 'crush', label: 'Bitcrush', type: 'int', min: 0, max: 16, step: 1, default: 0, unit: 'bit', group: 'FX' },
  { key: 'chorus', label: 'Chorus', type: 'float', min: 0, max: 1, step: 0.01, default: 0.12, group: 'FX' },
  { key: 'delayMix', label: 'Delay Mix', type: 'float', min: 0, max: 1, step: 0.01, default: 0, group: 'FX' },
  { key: 'delayTime', label: 'Delay Time', type: 'float', min: 0.02, max: 0.75, step: 0.01, default: 0.25, unit: 's', group: 'FX' },
  { key: 'delayFeedback', label: 'Delay Feedback', type: 'float', min: 0, max: 0.85, step: 0.01, default: 0.3, group: 'FX' },
  { key: 'level', label: 'Level', type: 'float', min: 0, max: 1, step: 0.01, default: 0.7, group: 'Output' },
];

// Parameters that change oscillator topology or note transposition. Editing
// these rebuilds the voice; everything else updates the running graph in place.
const STRUCTURAL = new Set([
  'oscA', 'oscB', 'oscC', 'oscD',
  'octaveA', 'octaveB', 'octaveC', 'octaveD',
  'detuneC', 'detuneD', 'mixC', 'mixD',
  'unison', 'spread',
]);

const num = (value: unknown, fallback = 0) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const gainDb = (value: number) => {
  const linear = clamp(value, 0, 4);
  return linear <= 0 ? -Infinity : 20 * Math.log10(linear);
};

const nowSeconds = () => (Tone as unknown as { now?: () => number }).now?.() ?? 0;

interface OmniSettings {
  oscA: string;
  oscB: string;
  oscC: string;
  oscD: string;
  octaveA: number;
  octaveB: number;
  octaveC: number;
  octaveD: number;
  detuneA: number;
  detuneB: number;
  detuneC: number;
  detuneD: number;
  mixA: number;
  mixB: number;
  mixC: number;
  mixD: number;
  unison: number;
  spread: number;
  glide: number;
  sub: number;
  subOct: number;
  noise: number;
  filterType: string;
  cutoff: number;
  q: number;
  fenv: number;
  fa: number;
  fd: number;
  fs: number;
  fr: number;
  lfoRate: number;
  lfoDepth: number;
  lfoTarget: 'filter' | 'amp' | 'both';
  drive: number;
  crush: number;
  chorus: number;
  delayMix: number;
  delayTime: number;
  delayFeedback: number;
  level: number;
  env: EnvConfig;
}

function toSettings(resolved: ParamValues, env: EnvConfig): OmniSettings {
  return {
    oscA: String(resolved.oscA),
    oscB: String(resolved.oscB),
    oscC: String(resolved.oscC ?? 'triangle'),
    oscD: String(resolved.oscD ?? 'sawtooth'),
    octaveA: Math.round(num(resolved.octaveA)),
    octaveB: Math.round(num(resolved.octaveB)),
    octaveC: Math.round(num(resolved.octaveC)),
    octaveD: Math.round(num(resolved.octaveD)),
    detuneA: num(resolved.detuneA),
    detuneB: num(resolved.detuneB),
    detuneC: num(resolved.detuneC),
    detuneD: num(resolved.detuneD),
    mixA: clamp(num(resolved.mixA, 0.75), 0, 1),
    mixB: clamp(num(resolved.mixB, 0.35), 0, 1),
    mixC: clamp(num(resolved.mixC, 0), 0, 1),
    mixD: clamp(num(resolved.mixD, 0), 0, 1),
    unison: Math.max(1, Math.round(num(resolved.unison, 4))),
    spread: num(resolved.spread, 22),
    glide: Math.max(0, num(resolved.glide)),
    sub: clamp(num(resolved.sub, 0.25), 0, 1),
    subOct: Math.max(1, Math.min(2, Math.round(num(resolved.subOct, 1)))),
    noise: clamp(num(resolved.noise), 0, 1),
    filterType: String(resolved.filterType ?? 'lowpass'),
    cutoff: clamp(num(resolved.cutoff, 1400), 20, 18000),
    q: Math.max(0, num(resolved.q, 2)),
    fenv: Math.max(0, num(resolved.fenv, 3)),
    fa: Math.max(0.001, num(resolved.fa, 0.01)),
    fd: Math.max(0.01, num(resolved.fd, 0.4)),
    fs: clamp(num(resolved.fs, 0.25), 0, 1),
    fr: Math.max(0.01, num(resolved.fr, 0.4)),
    lfoRate: clamp(num(resolved.lfoRate, 2), 0.05, 20),
    lfoDepth: clamp(num(resolved.lfoDepth), 0, 1),
    lfoTarget: resolved.lfoTarget === 'amp' || resolved.lfoTarget === 'both' ? resolved.lfoTarget : 'filter',
    drive: clamp(num(resolved.drive, 0.15), 0, 1),
    crush: Math.round(clamp(num(resolved.crush), 0, 16)),
    chorus: clamp(num(resolved.chorus, 0.12), 0, 1),
    delayMix: clamp(num(resolved.delayMix), 0, 1),
    delayTime: clamp(num(resolved.delayTime, 0.25), 0.02, 0.75),
    delayFeedback: clamp(num(resolved.delayFeedback, 0.3), 0, 0.85),
    level: clamp(num(resolved.level, 0.7), 0, 1),
    env,
  };
}

function oscillatorOptions(type: string, unison: number, spread: number) {
  return type.startsWith('fat')
    ? { type, count: Math.max(1, Math.round(unison)), spread } as never
    : { type } as never;
}

function filterOptions(settings: OmniSettings) {
  return {
    type: settings.filterType,
    rolloff: -24,
    Q: settings.q,
  } as never;
}

function filterEnvelopeOptions(settings: OmniSettings) {
  return {
    attack: settings.fa,
    decay: settings.fd,
    sustain: settings.fs,
    release: settings.fr,
    baseFrequency: settings.cutoff,
    octaves: settings.fenv,
  } as never;
}

interface OmniVoice {
  layerA: Tone.MonoSynth;
  layerB: Tone.MonoSynth;
  layerC: Tone.MonoSynth | null;
  layerD: Tone.MonoSynth | null;
  sub: Tone.Synth;
  noise: Tone.NoiseSynth;
  gainA: Tone.Gain;
  gainB: Tone.Gain;
  gainC: Tone.Gain | null;
  gainD: Tone.Gain | null;
  subGain: Tone.Gain;
  noiseGain: Tone.Gain;
  note: string | null;
  held: boolean;
  serial: number;
  busyUntil: number;
  nodes: Tone.ToneAudioNode[];
}

export class OmniSynth implements InstrumentInstance {
  private settings: OmniSettings;
  private displayOut: Tone.Volume;
  private sum: Tone.Gain;
  private drive: Tone.Distortion;
  private crush: Tone.BitCrusher | null = null;
  private autoFilter: Tone.AutoFilter | null = null;
  private tremolo: Tone.Tremolo | null = null;
  private chorus: Tone.Chorus | null = null;
  private delay: Tone.FeedbackDelay | null = null;
  private voices: OmniVoice[] = [];
  private heldVoices = new Map<string, OmniVoice>();
  private serial = 0;
  private maxVoices: number;
  private disposed = false;

  constructor(params: ParamValues, env: EnvConfig, _ctx: PluginContext) {
    this.settings = toSettings(params, env);
    const s = this.settings;
    this.maxVoices = 8;

    this.displayOut = new Tone.Volume(gainDb(s.level));
    this.sum = new Tone.Gain(1);
    this.drive = new Tone.Distortion(s.drive);
    this.drive.wet.value = 1;
    this.syncFx();
  }

  get volume() {
    return this.displayOut.volume;
  }

  private applyCrush(bitsSetting: number) {
    if (!this.crush) return;
    const active = bitsSetting > 0;
    const bits = clamp(Math.round(bitsSetting), 1, 16);
    const param = (this.crush as unknown as { bits?: { value: number } | number }).bits;
    if (typeof param === 'number') {
      try { (this.crush as unknown as { bits: number }).bits = bits; } catch { /* param shape differs */ }
    } else if (param && typeof param === 'object') {
      param.value = bits;
    }
    this.crush.wet.value = active ? 1 : 0;
  }

  private syncFx() {
    const s = this.settings;
    if (s.crush > 0) {
      if (!this.crush) {
        this.crush = new Tone.BitCrusher(clamp(Math.round(s.crush), 1, 16));
        this.applyCrush(s.crush);
      }
    }
    const filterLfo = s.lfoDepth > 0 && (s.lfoTarget === 'filter' || s.lfoTarget === 'both');
    if (filterLfo && !this.autoFilter) {
      this.autoFilter = new Tone.AutoFilter({
        frequency: s.lfoRate,
        baseFrequency: 120,
        octaves: 2.7,
        depth: 0.85,
        wet: s.lfoDepth,
      }).start();
    }
    const ampLfo = s.lfoDepth > 0 && (s.lfoTarget === 'amp' || s.lfoTarget === 'both');
    if (ampLfo && !this.tremolo) {
      this.tremolo = new Tone.Tremolo({
        frequency: s.lfoRate,
        depth: 0.85,
        spread: 0,
        wet: s.lfoDepth,
      }).start();
    }
    if (s.chorus > 0 && !this.chorus) {
      this.chorus = new Tone.Chorus({ frequency: 1.2, delayTime: 3.5, depth: 0.55, wet: s.chorus }).start();
    }
    if (s.delayMix > 0 && !this.delay) {
      this.delay = new Tone.FeedbackDelay({ delayTime: s.delayTime, feedback: s.delayFeedback, wet: s.delayMix });
    }
    this.rewireFx();
  }

  private rewireFx() {
    const s = this.settings;
    const nodes: (Tone.ToneAudioNode | null)[] = [this.sum, this.drive, this.crush, this.autoFilter, this.tremolo, this.chorus, this.delay];
    for (const node of nodes) {
      if (!node) continue;
      try { node.disconnect(); } catch { /* not connected yet */ }
    }
    const chain: Tone.ToneAudioNode[] = [this.sum, this.drive];
    if (this.crush && s.crush > 0) chain.push(this.crush);
    if (this.autoFilter && s.lfoDepth > 0 && (s.lfoTarget === 'filter' || s.lfoTarget === 'both')) chain.push(this.autoFilter);
    if (this.tremolo && s.lfoDepth > 0 && (s.lfoTarget === 'amp' || s.lfoTarget === 'both')) chain.push(this.tremolo);
    if (this.chorus && s.chorus > 0) chain.push(this.chorus);
    if (this.delay && s.delayMix > 0) chain.push(this.delay);
    chain.push(this.displayOut);
    for (let i = 0; i < chain.length - 1; i += 1) chain[i].connect(chain[i + 1]);
  }

  private applyLfo() {
    const s = this.settings;
    this.syncFx();
    if (this.autoFilter) {
      if (this.autoFilter.frequency) this.autoFilter.frequency.value = s.lfoRate;
      this.autoFilter.wet.value = s.lfoTarget === 'filter' || s.lfoTarget === 'both' ? s.lfoDepth : 0;
    }
    if (this.tremolo) {
      if (this.tremolo.frequency) this.tremolo.frequency.value = s.lfoRate;
      this.tremolo.wet.value = s.lfoTarget === 'amp' || s.lfoTarget === 'both' ? s.lfoDepth : 0;
    }
    this.rewireFx();
  }

  private applyVoiceEnvelope(voice: OmniVoice) {
    const env = this.settings.env;
    voice.layerA.set({ envelope: env } as never);
    voice.layerB.set({ envelope: env } as never);
    voice.layerC?.set({ envelope: env } as never);
    voice.layerD?.set({ envelope: env } as never);
    voice.sub.set({ envelope: env } as never);
    voice.noise.set({ envelope: env } as never);
  }

  private applyVoiceFilter(voice: OmniVoice) {
    const s = this.settings;
    voice.layerA.set({ filter: filterOptions(s), filterEnvelope: filterEnvelopeOptions(s) } as never);
    voice.layerB.set({ filter: filterOptions(s), filterEnvelope: filterEnvelopeOptions(s) } as never);
    voice.layerC?.set({ filter: filterOptions(s), filterEnvelope: filterEnvelopeOptions(s) } as never);
    voice.layerD?.set({ filter: filterOptions(s), filterEnvelope: filterEnvelopeOptions(s) } as never);
  }

  private applyVoiceMix() {
    const s = this.settings;
    for (const voice of this.voices) {
      voice.gainA.gain.value = s.mixA;
      voice.gainB.gain.value = s.mixB;
      if (voice.gainC) voice.gainC.gain.value = s.mixC;
      if (voice.gainD) voice.gainD.gain.value = s.mixD;
      voice.subGain.gain.value = s.sub;
      voice.noiseGain.gain.value = s.noise;
    }
  }

  private createVoice(): OmniVoice {
    const s = this.settings;
    const makeLayer = (type: string, detune: number) => new Tone.MonoSynth({
        oscillator: oscillatorOptions(type, s.unison, s.spread),
        filter: filterOptions(s),
        filterEnvelope: filterEnvelopeOptions(s),
        envelope: s.env,
        detune,
        portamento: s.glide,
      } as never);
    const layerA = makeLayer(s.oscA, s.detuneA);
    const layerB = makeLayer(s.oscB, s.detuneB);
    const layerC = s.mixC > 0 ? makeLayer(s.oscC, s.detuneC) : null;
    const layerD = s.mixD > 0 ? makeLayer(s.oscD, s.detuneD) : null;
    const sub = new Tone.Synth({
      oscillator: { type: 'sine' },
      envelope: s.env,
    } as never);
    const noise = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: s.env,
    } as never);

    const gainA = new Tone.Gain(s.mixA);
    const gainB = new Tone.Gain(s.mixB);
    const gainC = layerC ? new Tone.Gain(s.mixC) : null;
    const gainD = layerD ? new Tone.Gain(s.mixD) : null;
    const subGain = new Tone.Gain(s.sub);
    const noiseGain = new Tone.Gain(s.noise);

    layerA.chain(gainA, this.sum);
    layerB.chain(gainB, this.sum);
    if (layerC && gainC) layerC.chain(gainC, this.sum);
    if (layerD && gainD) layerD.chain(gainD, this.sum);
    sub.chain(subGain, this.sum);
    noise.chain(noiseGain, this.sum);

    const nodes: Tone.ToneAudioNode[] = [
      layerA, layerB, sub, noise, gainA, gainB, subGain, noiseGain,
    ];
    if (layerC && gainC) nodes.push(layerC, gainC);
    if (layerD && gainD) nodes.push(layerD, gainD);

    return {
      layerA, layerB, layerC, layerD, sub, noise, gainA, gainB, gainC, gainD, subGain, noiseGain,
      note: null, held: false, serial: 0, busyUntil: 0,
      nodes,
    };
  }

  private releaseVoice(voice: OmniVoice, time?: number) {
    const note = voice.note;
    if (!note) return;
    try { voice.layerA.triggerRelease(time); } catch { /* voice already idle */ }
    try { voice.layerB.triggerRelease(time); } catch { /* voice already idle */ }
    try { voice.layerC?.triggerRelease(time); } catch { /* voice already idle */ }
    try { voice.layerD?.triggerRelease(time); } catch { /* voice already idle */ }
    try { voice.sub.triggerRelease(time); } catch { /* voice already idle */ }
    try { voice.noise.triggerRelease(time); } catch { /* voice already idle */ }
    voice.held = false;
    voice.note = null;
    voice.busyUntil = 0;
  }

  private allocateVoice(nextNote: string, time?: number): OmniVoice {
    const existing = this.heldVoices.get(nextNote);
    if (existing) return existing;
    const at = time ?? nowSeconds();
    let voice = this.voices.find(candidate => !candidate.held && candidate.busyUntil <= at);
    if (!voice) {
      const free = this.voices.find(candidate => !candidate.held);
      if (free) {
        voice = free;
      } else if (this.voices.length < this.maxVoices) {
        voice = this.createVoice();
        this.voices.push(voice);
      } else {
        voice = this.voices.reduce((oldest, candidate) => candidate.serial < oldest.serial ? candidate : oldest, this.voices[0]);
        this.releaseVoice(voice, time);
        if (voice.note) this.heldVoices.delete(voice.note);
      }
    }
    voice.busyUntil = 0;
    voice.note = nextNote;
    voice.held = true;
    voice.serial = ++this.serial;
    this.heldVoices.set(nextNote, voice);
    return voice;
  }

  private triggerVoice(voice: OmniVoice, note: string, time?: number, velocity = 0.8) {
    const s = this.settings;
    const noteA = this.transpose(note, s.octaveA * 12);
    const noteB = this.transpose(note, s.octaveB * 12);
    try { voice.layerA.triggerAttack(noteA, time, velocity); } catch { /* ignore voice error */ }
    try { voice.layerB.triggerAttack(noteB, time, velocity); } catch { /* ignore voice error */ }
    if (voice.layerC) {
      try { voice.layerC.triggerAttack(this.transpose(note, s.octaveC * 12), time, velocity); } catch { /* ignore voice error */ }
    }
    if (voice.layerD) {
      try { voice.layerD.triggerAttack(this.transpose(note, s.octaveD * 12), time, velocity); } catch { /* ignore voice error */ }
    }
    try { voice.sub.triggerAttack(this.transpose(note, -12 * s.subOct), time, velocity); } catch { /* ignore voice error */ }
    if (s.noise > 0) {
      try { voice.noise.triggerAttack(time, velocity); } catch { /* ignore voice error */ }
    }
  }

  private transpose(note: string, semitones: number): string {
    if (!semitones) return note;
    try {
      return Tone.Frequency(note).transpose(semitones).toNote();
    } catch {
      return note;
    }
  }

  // One-shot voices reuse the pool based on scheduled note end times. This
  // keeps offline rendering (where notes are scheduled ahead of the audio
  // clock) from eagerly filling the whole pool for monophonic lines.
  private allocateOneShot(start: number, end: number): OmniVoice {
    let voice = this.voices.find(candidate => !candidate.held && candidate.busyUntil <= start);
    if (!voice) voice = this.voices.find(candidate => !candidate.held);
    if (!voice && this.voices.length < this.maxVoices) {
      voice = this.createVoice();
      this.voices.push(voice);
    }
    if (!voice) {
      voice = this.voices.reduce((oldest, candidate) => candidate.busyUntil < oldest.busyUntil ? candidate : oldest, this.voices[0]);
      this.releaseVoice(voice, start);
      if (voice.note) this.heldVoices.delete(voice.note);
    }
    voice.busyUntil = Math.max(voice.busyUntil, end);
    return voice;
  }

  triggerAttack(note: string, time?: number, velocity = 0.8) {
    const voice = this.allocateVoice(note, time);
    this.triggerVoice(voice, note, time, velocity);
    voice.serial = ++this.serial;
  }

  triggerRelease(note: string, time?: number) {
    const voice = this.heldVoices.get(note);
    if (!voice) return;
    this.heldVoices.delete(note);
    this.releaseVoice(voice, time);
  }

  releaseAll(time?: number) {
    for (const [note, voice] of this.heldVoices) {
      this.releaseVoice(voice, time);
      this.heldVoices.delete(note);
    }
    for (const voice of this.voices) {
      this.releaseVoice(voice, time);
    }
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity = 0.8) {
    const s = this.settings;
    const startTime = time ?? nowSeconds();
    const durationSeconds = typeof duration === 'number'
      ? Math.max(0.001, duration)
      : Math.max(0.001, Tone.Time(duration).toSeconds());
    const endTime = startTime + durationSeconds + s.env.release + 0.02;
    const voice = this.allocateOneShot(startTime, endTime);
    voice.note = note;
    voice.held = false;
    voice.busyUntil = endTime;
    voice.serial = ++this.serial;
    const noteA = this.transpose(note, s.octaveA * 12);
    const noteB = this.transpose(note, s.octaveB * 12);
    try { voice.layerA.triggerAttackRelease(noteA, duration, startTime, velocity); } catch { /* ignore voice error */ }
    try { voice.layerB.triggerAttackRelease(noteB, duration, startTime, velocity); } catch { /* ignore voice error */ }
    if (voice.layerC) {
      try { voice.layerC.triggerAttackRelease(this.transpose(note, s.octaveC * 12), duration, startTime, velocity); } catch { /* ignore voice error */ }
    }
    if (voice.layerD) {
      try { voice.layerD.triggerAttackRelease(this.transpose(note, s.octaveD * 12), duration, startTime, velocity); } catch { /* ignore voice error */ }
    }
    try { voice.sub.triggerAttackRelease(this.transpose(note, -12 * s.subOct), duration, startTime, velocity); } catch { /* ignore voice error */ }
    if (s.noise > 0) {
      try { voice.noise.triggerAttackRelease(duration, startTime, velocity); } catch { /* ignore voice error */ }
    }
  }

  connect(destination: Tone.InputNode) {
    this.displayOut.connect(destination);
    return this;
  }

  toDestination() {
    this.displayOut.toDestination();
    return this;
  }

  setEnvelope(env: EnvConfig) {
    this.settings.env = { ...env };
    for (const voice of this.voices) this.applyVoiceEnvelope(voice);
  }

  supportsLiveParam(key: string) {
    return !STRUCTURAL.has(key);
  }

  setParam(key: string, value: ParamValue) {
    const s = this.settings;
    const numeric = num(value, NaN);
    switch (key) {
      case 'mixA':
        if (Number.isFinite(numeric)) { s.mixA = clamp(numeric, 0, 1); this.applyVoiceMix(); }
        return;
      case 'mixB':
        if (Number.isFinite(numeric)) { s.mixB = clamp(numeric, 0, 1); this.applyVoiceMix(); }
        return;
      case 'mixC':
        if (Number.isFinite(numeric)) { s.mixC = clamp(numeric, 0, 1); this.applyVoiceMix(); }
        return;
      case 'mixD':
        if (Number.isFinite(numeric)) { s.mixD = clamp(numeric, 0, 1); this.applyVoiceMix(); }
        return;
      case 'detuneA':
        if (Number.isFinite(numeric)) { s.detuneA = numeric; for (const v of this.voices) v.layerA.detune.value = numeric; }
        return;
      case 'detuneB':
        if (Number.isFinite(numeric)) { s.detuneB = numeric; for (const v of this.voices) v.layerB.detune.value = numeric; }
        return;
      case 'detuneC':
        if (Number.isFinite(numeric)) { s.detuneC = numeric; for (const v of this.voices) { if (v.layerC) v.layerC.detune.value = numeric; } }
        return;
      case 'detuneD':
        if (Number.isFinite(numeric)) { s.detuneD = numeric; for (const v of this.voices) { if (v.layerD) v.layerD.detune.value = numeric; } }
        return;
      case 'glide':
        if (Number.isFinite(numeric)) {
          s.glide = Math.max(0, numeric);
          for (const v of this.voices) {
            v.layerA.set({ portamento: s.glide } as never);
            v.layerB.set({ portamento: s.glide } as never);
            v.layerC?.set({ portamento: s.glide } as never);
            v.layerD?.set({ portamento: s.glide } as never);
          }
        }
        return;
      case 'sub':
        if (Number.isFinite(numeric)) { s.sub = clamp(numeric, 0, 1); this.applyVoiceMix(); }
        return;
      case 'subOct':
        if (Number.isFinite(numeric)) s.subOct = Math.max(1, Math.min(2, Math.round(numeric)));
        return;
      case 'noise':
        if (Number.isFinite(numeric)) { s.noise = clamp(numeric, 0, 1); this.applyVoiceMix(); }
        return;
      case 'filterType':
        s.filterType = String(value);
        for (const v of this.voices) this.applyVoiceFilter(v);
        return;
      case 'cutoff':
        if (Number.isFinite(numeric)) { s.cutoff = clamp(numeric, 20, 18000); for (const v of this.voices) this.applyVoiceFilter(v); }
        return;
      case 'q':
        if (Number.isFinite(numeric)) { s.q = Math.max(0, numeric); for (const v of this.voices) this.applyVoiceFilter(v); }
        return;
      case 'fenv':
        if (Number.isFinite(numeric)) { s.fenv = Math.max(0, numeric); for (const v of this.voices) this.applyVoiceFilter(v); }
        return;
      case 'fa':
        if (Number.isFinite(numeric)) { s.fa = Math.max(0.001, numeric); for (const v of this.voices) this.applyVoiceFilter(v); }
        return;
      case 'fd':
        if (Number.isFinite(numeric)) { s.fd = Math.max(0.01, numeric); for (const v of this.voices) this.applyVoiceFilter(v); }
        return;
      case 'fs':
        if (Number.isFinite(numeric)) { s.fs = clamp(numeric, 0, 1); for (const v of this.voices) this.applyVoiceFilter(v); }
        return;
      case 'fr':
        if (Number.isFinite(numeric)) { s.fr = Math.max(0.01, numeric); for (const v of this.voices) this.applyVoiceFilter(v); }
        return;
      case 'lfoRate':
        if (Number.isFinite(numeric)) { s.lfoRate = clamp(numeric, 0.05, 20); this.applyLfo(); }
        return;
      case 'lfoDepth':
        if (Number.isFinite(numeric)) { s.lfoDepth = clamp(numeric, 0, 1); this.applyLfo(); }
        return;
      case 'lfoTarget':
        s.lfoTarget = value === 'amp' || value === 'both' ? value : 'filter';
        this.applyLfo();
        return;
      case 'drive':
        if (Number.isFinite(numeric)) { s.drive = clamp(numeric, 0, 1); this.drive.distortion = s.drive; }
        return;
      case 'crush':
        if (Number.isFinite(numeric)) { s.crush = Math.round(clamp(numeric, 0, 16)); this.syncFx(); this.applyCrush(s.crush); }
        return;
      case 'chorus':
        if (Number.isFinite(numeric)) { s.chorus = clamp(numeric, 0, 1); this.syncFx(); if (this.chorus) this.chorus.wet.value = s.chorus; }
        return;
      case 'delayMix':
        if (Number.isFinite(numeric)) { s.delayMix = clamp(numeric, 0, 1); this.syncFx(); if (this.delay) this.delay.wet.value = s.delayMix; }
        return;
      case 'delayTime':
        if (Number.isFinite(numeric)) { s.delayTime = clamp(numeric, 0.02, 0.75); if (this.delay) this.delay.delayTime.value = s.delayTime; }
        return;
      case 'delayFeedback':
        if (Number.isFinite(numeric)) { s.delayFeedback = clamp(numeric, 0, 0.85); if (this.delay) this.delay.feedback.value = s.delayFeedback; }
        return;
      case 'level':
        if (Number.isFinite(numeric)) { s.level = clamp(numeric, 0, 1); this.displayOut.volume.value = gainDb(s.level); }
        return;
      default:
        return;
    }
  }

  dispose() {
    this.disposed = true;
    for (const voice of this.voices) voice.nodes.forEach(node => node.dispose());
    this.voices = [];
    this.heldVoices.clear();
    for (const node of [this.delay, this.chorus, this.tremolo, this.autoFilter, this.crush, this.drive, this.sum, this.displayOut]) {
      if (!node) continue;
      try { node.dispose(); } catch { /* already disposed */ }
    }
  }
}

export const omni: InstrumentPlugin = {
  id: 'omni',
  name: 'Omni Pro',
  category: 'synth',
  version: 1,
  params: omniParams,
  create: (track, ctx) => {
    const resolved = resolveParams(omniParams, track.instrumentParams);
    const env = track.env ?? DEFAULT_ENV;
    if (ctx.isOffline) return buildOfflineOmni(toSettings(resolved, { ...env }), ctx);
    return new OmniSynth(resolved, { ...env }, ctx);
  },
};

