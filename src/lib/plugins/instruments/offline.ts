import * as Tone from 'tone';
import type { EnvConfig } from '../../../store/dawStore';
import type { InstrumentInstance, ParamValue, PluginContext } from '../types';
import { getOfflineRenderContext, getOfflineSampleBuffer } from '../offlineContext';

// Lightweight native Web Audio instrument graphs for offline rendering.
// Tone's synth wrappers allocate dozens of signal/gain nodes per voice; native
// OfflineAudioContext render time scales with total node count, so the exporter
// builds the same voices with raw oscillators, biquads, gains and scheduled
// AudioParam envelopes instead. Live playback keeps the Tone implementation.

type AnyNode = any;

const ctxApi = () => (getOfflineRenderContext() ?? Tone.getContext()) as unknown as Record<string, (...args: any[]) => any>;
const offlineNow = () => (getOfflineRenderContext() ? 0 : Tone.now());
const create = (method: string, ...args: any[]): AnyNode => ctxApi()[method](...args);
const connect = (source: AnyNode, target: AnyNode) => source.connect(target);

export const clampNumber = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const dbToGain = (db: number) => (db <= -100 || !Number.isFinite(db) ? 0 : Math.pow(10, db / 20));
export const gainToDb = (gain: number) => (gain <= 0 ? -Infinity : 20 * Math.log10(gain));

function makeGain(value = 1): AnyNode {
  const gain = create('createGain');
  gain.gain.value = value;
  return gain;
}

function makeBiquad(type: BiquadFilterType, frequency: number, q: number): AnyNode {
  const filter = create('createBiquadFilter');
  filter.type = type;
  filter.frequency.value = frequency;
  filter.Q.value = q;
  return filter;
}

function makeShaper(curve: Float32Array): AnyNode {
  const shaper = create('createWaveShaper');
  shaper.curve = curve;
  shaper.oversample = 'none';
  return shaper;
}

const distortionCurve = (amount: number): Float32Array => {
  const k = clampNumber(amount, 0, 1) * 100;
  const deg = Math.PI / 180;
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i += 1) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.abs(x) < 0.001 ? 0 : ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
};

const crushCurve = (bits: number): Float32Array => {
  const levels = Math.pow(2, clampNumber(Math.round(bits), 1, 16) - 1);
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i += 1) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.round(x * levels) / levels;
  }
  return curve;
};

const noiseBuffers = new WeakMap<object, AnyNode>();

function whiteNoiseBuffer(): AnyNode {
  const context = getOfflineRenderContext() ?? Tone.getContext();
  let buffer = noiseBuffers.get(context as unknown as object);
  if (buffer) return buffer;
  const sampleRate = Math.max(8000, context.sampleRate || 44100);
  const length = Math.max(1, Math.floor(sampleRate * 2));
  buffer = create('createBuffer', 1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  noiseBuffers.set(context as unknown as object, buffer);
  return buffer;
}

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteToMidi(note: string): number {
  const [base, offset] = String(note).split(':');
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec((base ?? '').trim());
  if (!match) return 60;
  const octave = Number(match[3]);
  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  const semis = offset ? Number(offset) || 0 : 0;
  return (octave + 1) * 12 + SEMITONES[match[1].toUpperCase()] + accidental + semis;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function durationSeconds(duration: number | string, bpm: number): number {
  if (typeof duration === 'number') return Math.max(0.001, duration);
  const match = /^(\d+)(n|t)$/.exec(String(duration).trim());
  if (!match) {
    const numeric = Number(duration);
    return Number.isFinite(numeric) ? Math.max(0.001, numeric) : 0.25;
  }
  const beat = 60 / Math.max(1, bpm);
  let seconds = beat * (4 / Math.max(1, Number(match[1])));
  if (match[2] === 't') seconds *= 2 / 3;
  return Math.max(0.001, seconds);
}

export function rateToHz(rate: string | number, bpm: number): number {
  if (typeof rate === 'number') return Math.max(0.01, Number.isFinite(rate) ? rate : 1);
  const seconds = durationSeconds(rate, bpm);
  return Math.max(0.01, 1 / seconds);
}

export interface OfflineEnv extends EnvConfig {}

const safeEnv = (env: Partial<EnvConfig> | undefined): OfflineEnv => ({
  attack: Math.max(0.001, Number(env?.attack) || 0.01),
  decay: Math.max(0.001, Number(env?.decay) || 0.2),
  sustain: clampNumber(Number(env?.sustain ?? 0.7), 0, 1),
  release: Math.max(0.01, Number(env?.release) || 0.2),
});

function scheduleAmpEnvelope(param: AnyNode, start: number, duration: number, peak: number, env: OfflineEnv) {
  const a = env.attack;
  const d = env.decay;
  const s = env.sustain;
  const r = env.release;
  const rel = start + Math.max(0.001, duration);
  const level = Math.max(0, peak);
  try { param.cancelScheduledValues?.(start); } catch { /* noop */ }
  param.setValueAtTime(0, start);
  if (rel <= start + a) {
    const value = level * ((rel - start) / a);
    param.linearRampToValueAtTime(value, rel);
    param.linearRampToValueAtTime(0, rel + r);
    return rel + r + 0.01;
  }
  param.linearRampToValueAtTime(level, start + a);
  const decayEnd = start + a + d;
  if (rel <= decayEnd) {
    const t = (rel - (start + a)) / d;
    const value = level + (level * s - level) * t;
    param.linearRampToValueAtTime(value, rel);
    param.linearRampToValueAtTime(0, rel + r);
    return rel + r + 0.01;
  }
  param.linearRampToValueAtTime(level * s, decayEnd);
  param.setValueAtTime(level * s, rel);
  param.linearRampToValueAtTime(0, rel + r);
  return rel + r + 0.01;
}

function envelopeValueAt(elapsed: number, peak: number, env: OfflineEnv): number {
  const a = env.attack;
  const d = env.decay;
  if (elapsed <= 0) return 0;
  if (elapsed <= a) return peak * (elapsed / a);
  if (elapsed <= a + d) return peak + (peak * env.sustain - peak) * ((elapsed - a) / d);
  return peak * env.sustain;
}

function scheduleFilterEnvelope(param: AnyNode, start: number, duration: number, cutoff: number, octaves: number, env: OfflineEnv) {
  const base = clampNumber(cutoff, 20, 18000);
  if (!Number.isFinite(octaves) || octaves <= 0) {
    try { param.cancelScheduledValues?.(start); } catch { /* noop */ }
    param.setValueAtTime(base, start);
    return;
  }
  const a = env.attack;
  const d = env.decay;
  const s = env.sustain;
  const r = env.release;
  const rel = start + Math.max(0.001, duration);
  const peak = clampNumber(base * Math.pow(2, octaves), 20, 19000);
  const sustain = clampNumber(base * Math.pow(2, octaves * s), 20, 19000);
  const ramp = (value: number, time: number) => {
    const v = Math.max(1, value);
    try { param.exponentialRampToValueAtTime(v, time); }
    catch { try { param.linearRampToValueAtTime(v, time); } catch { param.value = v; } }
  };
  try { param.cancelScheduledValues?.(start); } catch { /* noop */ }
  param.setValueAtTime(base, start);
  if (rel <= start + a) {
    const value = base * Math.pow(2, octaves * ((rel - start) / a));
    ramp(value, rel);
    ramp(base, rel + r);
    return;
  }
  ramp(peak, start + a);
  const decayEnd = start + a + d;
  if (rel <= decayEnd) {
    const t = (rel - (start + a)) / d;
    const oct = octaves * (1 + (s - 1) * t);
    ramp(base * Math.pow(2, oct), rel);
    ramp(base, rel + r);
    return;
  }
  ramp(sustain, decayEnd);
  param.setValueAtTime(sustain, rel);
  ramp(base, rel + r);
}

function scheduleHeldAmp(param: AnyNode, start: number, velocity: number, env: OfflineEnv) {
  try { param.cancelScheduledValues?.(start); } catch { /* noop */ }
  param.setValueAtTime(0, start);
  param.linearRampToValueAtTime(velocity, start + env.attack);
  param.linearRampToValueAtTime(velocity * env.sustain, start + env.attack + env.decay);
}

function scheduleHeldFilter(param: AnyNode, start: number, cutoff: number, octaves: number, env: OfflineEnv) {
  const base = clampNumber(cutoff, 20, 18000);
  try { param.cancelScheduledValues?.(start); } catch { /* noop */ }
  param.setValueAtTime(base, start);
  if (!Number.isFinite(octaves) || octaves <= 0) return;
  const ramp = (value: number, time: number) => {
    try { param.exponentialRampToValueAtTime(Math.max(1, value), time); }
    catch { try { param.linearRampToValueAtTime(Math.max(1, value), time); } catch { /* noop */ } }
  };
  ramp(clampNumber(base * Math.pow(2, octaves), 20, 19000), start + env.attack);
  ramp(clampNumber(base * Math.pow(2, octaves * env.sustain), 20, 19000), start + env.attack + env.decay);
}

export interface OfflineLayerSpec {
  type: string;
  count?: number;
  spread?: number;
  detune?: number;
  octave?: number;
  gain?: number;
  fm?: { harmonicity: number; index: number; modType?: string; modEnv?: OfflineEnv };
}

export interface OfflineFilterSpec {
  type: string;
  stages: number;
  cutoff: number;
  q: number;
  env?: OfflineEnv;
  envOctaves?: number;
}

export interface OfflineVoiceConfig {
  layers: OfflineLayerSpec[];
  filter?: OfflineFilterSpec;
  sub?: { octave: number; gain: number } | null;
  noise?: { gain: number } | null;
  ampEnv: OfflineEnv;
}

interface LayerRuntime {
  spec: OfflineLayerSpec;
  gain: AnyNode | null;
  oscs: { osc: AnyNode; detune: number }[];
  fmGain?: AnyNode;
  modOsc?: AnyNode;
}

export class NativeVoice {
  private layers: LayerRuntime[] = [];
  private filters: AnyNode[] = [];
  private ampGain: AnyNode;
  private subOsc?: AnyNode;
  private subGain?: AnyNode;
  private noiseSource?: AnyNode;
  private noiseGain?: AnyNode;
  private held = false;
  private heldStart = 0;
  private heldVelocity = 0;
  private nodes: AnyNode[] = [];
  private config: OfflineVoiceConfig;
  private destination: AnyNode;

  constructor(config: OfflineVoiceConfig, destination: AnyNode) {
    this.config = config;
    this.destination = destination;
    this.ampGain = makeGain(0);
    this.nodes.push(this.ampGain);
    connect(this.ampGain, destination);

    let filterInput: AnyNode = this.ampGain;
    if (config.filter) {
      const stages = Math.max(1, Math.min(4, Math.round(config.filter.stages)));
      const baseFreq = clampNumber(config.filter.cutoff, 20, 18000);
      const q = Math.max(0.0001, config.filter.q);
      this.filters = Array.from({ length: stages }, () => makeBiquad(config.filter!.type as BiquadFilterType, baseFreq, q));
      for (const filter of this.filters) this.nodes.push(filter);
      for (let i = 0; i < this.filters.length; i += 1) {
        if (i < this.filters.length - 1) connect(this.filters[i], this.filters[i + 1]);
        else connect(this.filters[i], this.ampGain);
      }
      filterInput = this.filters[0];
    }

    for (const spec of config.layers) {
      const layerGain = spec.gain ?? 1;
      if (layerGain <= 1e-6) {
        this.layers.push({ spec, gain: null, oscs: [] });
        continue;
      }
      const gain = Math.abs(layerGain - 1) < 1e-6 ? null : makeGain(layerGain);
      if (gain) {
        this.nodes.push(gain);
        connect(gain, filterInput);
      }
      const isFat = spec.type.startsWith('fat');
      const baseType = isFat ? spec.type.slice(3) : spec.type;
      const nativeType = baseType === 'pwm' ? 'square' : baseType;
      const count = isFat ? Math.max(1, Math.round(spec.count ?? 1)) : 1;
      const oscs: { osc: AnyNode; detune: number }[] = [];
      for (let i = 0; i < count; i += 1) {
        const osc = create('createOscillator');
        try { osc.type = nativeType; } catch { osc.type = 'sine'; }
        osc.frequency.value = 440;
        const spread = spec.spread ?? 0;
        const offset = count > 1 ? (i - (count - 1) / 2) * (spread / Math.max(1, count - 1)) : 0;
        const detune = (spec.detune ?? 0) + offset;
        osc.detune.value = detune;
        connect(osc, gain ?? filterInput);
        osc.start(0);
        oscs.push({ osc, detune: offset });
        this.nodes.push(osc);
      }
      let fmGain: AnyNode | undefined;
      let modOsc: AnyNode | undefined;
      if (spec.fm) {
        const carrier = oscs[0]?.osc;
        if (carrier) {
          modOsc = create('createOscillator');
          try { modOsc.type = spec.fm.modType === 'square' ? 'square' : 'sine'; } catch { modOsc.type = 'sine'; }
          modOsc.frequency.value = 440 * Math.max(0.01, spec.fm.harmonicity);
          fmGain = makeGain(0);
          connect(modOsc, fmGain);
          connect(fmGain, carrier.frequency);
          modOsc.start(0);
          this.nodes.push(modOsc, fmGain);
        }
      }
      this.layers.push({ spec, gain, oscs, fmGain, modOsc });
    }

    if (config.sub && config.sub.gain > 0) {
      this.subOsc = create('createOscillator');
      this.subOsc.type = 'sine';
      this.subOsc.frequency.value = 440;
      this.subGain = makeGain(config.sub.gain);
      connect(this.subOsc, this.subGain);
      connect(this.subGain, this.ampGain);
      this.subOsc.start(0);
      this.nodes.push(this.subOsc, this.subGain);
    }

    if (config.noise && config.noise.gain > 0) {
      this.noiseSource = create('createBufferSource');
      this.noiseSource.buffer = whiteNoiseBuffer();
      this.noiseSource.loop = true;
      this.noiseGain = makeGain(config.noise.gain);
      connect(this.noiseSource, this.noiseGain);
      connect(this.noiseGain, this.ampGain);
      this.noiseSource.start(0);
      this.nodes.push(this.noiseSource, this.noiseGain);
    }
  }

  private scheduleFrequencies(midi: number, start: number) {
    for (const layer of this.layers) {
      const octave = layer.spec.octave ?? 0;
      const frequency = midiToFreq(midi + octave * 12);
      for (const { osc } of layer.oscs) {
        try { osc.frequency.cancelScheduledValues?.(start); } catch { /* noop */ }
        osc.frequency.setValueAtTime(frequency, start);
      }
      if (layer.spec.fm && layer.modOsc) {
        const modFreq = frequency * Math.max(0.01, layer.spec.fm.harmonicity);
        try { layer.modOsc.frequency.cancelScheduledValues?.(start); } catch { /* noop */ }
        layer.modOsc.frequency.setValueAtTime(modFreq, start);
      }
    }
    if (this.subOsc && this.config.sub) {
      const frequency = midiToFreq(midi + this.config.sub.octave * 12);
      try { this.subOsc.frequency.cancelScheduledValues?.(start); } catch { /* noop */ }
      this.subOsc.frequency.setValueAtTime(frequency, start);
    }
  }

  private scheduleModEnvelope(start: number, duration: number, midi: number, velocity: number) {
    for (const layer of this.layers) {
      if (!layer.spec.fm || !layer.fmGain) continue;
      const env = layer.spec.fm.modEnv ?? this.config.ampEnv;
      const frequency = midiToFreq(midi + (layer.spec.octave ?? 0) * 12);
      const index = Math.max(0, layer.spec.fm.index) * 0.25;
      const peak = clampNumber(index * Math.max(40, frequency), 0, 8000) * velocity;
      scheduleAmpEnvelope(layer.fmGain.gain, start, duration, peak, env);
    }
  }

  private fadeOutBefore(start: number) {
    const fade = Math.min(0.005, start);
    if (fade <= 0) return;
    const fadeStart = start - fade;
    const fadeEnd = start - Math.min(0.0001, fade * 0.25);
    try {
      if (typeof this.ampGain.gain.cancelAndHoldAtTime === 'function') {
        this.ampGain.gain.cancelAndHoldAtTime(fadeStart);
      } else {
        this.ampGain.gain.cancelScheduledValues?.(fadeStart);
      }
    } catch { /* noop */ }
    this.ampGain.gain.linearRampToValueAtTime(0, fadeEnd);
  }

  triggerOneShot(midi: number, start: number, duration: number, velocity: number, steal = false): number {
    if (steal) this.fadeOutBefore(start);
    this.held = false;
    this.scheduleFrequencies(midi, start);
    const ampEnv = this.config.ampEnv;
    const end = scheduleAmpEnvelope(this.ampGain.gain, start, duration, clampNumber(velocity, 0, 1.5), ampEnv);
    if (this.config.filter) {
      const env = this.config.filter.env ?? ampEnv;
      const octaves = this.config.filter.envOctaves ?? 0;
      for (const filter of this.filters) {
        scheduleFilterEnvelope(filter.frequency, start, duration, this.config.filter.cutoff, octaves, env);
      }
    }
    this.scheduleModEnvelope(start, duration, midi, velocity);
    return end;
  }

  triggerHeldOn(midi: number, start: number, velocity: number, steal = false) {
    if (steal) this.fadeOutBefore(start);
    this.held = true;
    this.heldStart = start;
    this.heldVelocity = velocity;
    this.scheduleFrequencies(midi, start);
    const ampEnv = this.config.ampEnv;
    scheduleHeldAmp(this.ampGain.gain, start, clampNumber(velocity, 0, 1.5), ampEnv);
    if (this.config.filter) {
      const env = this.config.filter.env ?? ampEnv;
      const octaves = this.config.filter.envOctaves ?? 0;
      for (const filter of this.filters) {
        scheduleHeldFilter(filter.frequency, start, this.config.filter.cutoff, octaves, env);
      }
    }
  }

  triggerHeldOff(time: number): number {
    if (!this.held) return time;
    this.held = false;
    const env = this.config.ampEnv;
    const elapsed = Math.max(0, time - this.heldStart);
    const value = envelopeValueAt(elapsed, clampNumber(this.heldVelocity, 0, 1.5), env);
    try { this.ampGain.gain.cancelScheduledValues?.(time); } catch { /* noop */ }
    this.ampGain.gain.setValueAtTime(value, time);
    this.ampGain.gain.linearRampToValueAtTime(0, time + env.release);
    if (this.config.filter) {
      const base = clampNumber(this.config.filter.cutoff, 20, 18000);
      const octaves = this.config.filter.envOctaves ?? 0;
      const filterEnv = this.config.filter.env ?? env;
      for (const filter of this.filters) {
        try { filter.frequency.cancelScheduledValues?.(time); } catch { /* noop */ }
        const current = base * Math.pow(2, octaves * clampNumber(filterEnv.sustain, 0, 1));
        try { filter.frequency.setValueAtTime(Math.max(1, current), time); } catch { /* noop */ }
        try { filter.frequency.exponentialRampToValueAtTime(base, time + filterEnv.release); } catch { /* noop */ }
      }
    }
    return time + env.release + 0.02;
  }

  updateConfig(config: OfflineVoiceConfig) {
    this.config = config;
    for (let i = 0; i < this.layers.length; i += 1) {
      const runtime = this.layers[i];
      const nextSpec = config.layers[i];
      if (!nextSpec) continue;
      runtime.spec = { ...runtime.spec, gain: nextSpec.gain ?? 1 };
      if (runtime.gain) runtime.gain.gain.value = nextSpec.gain ?? 1;
      for (const { osc, detune } of runtime.oscs) osc.detune.value = (nextSpec.detune ?? 0) + detune;
    }
    if (this.subGain && config.sub) this.subGain.gain.value = config.sub.gain;
    if (this.noiseGain && config.noise) this.noiseGain.gain.value = config.noise.gain;
    if (config.filter) {
      const freq = clampNumber(config.filter.cutoff, 20, 18000);
      for (const filter of this.filters) {
        filter.type = config.filter.type;
        try { filter.frequency.setValueAtTime(freq, offlineNow()); } catch { filter.frequency.value = freq; }
        filter.Q.value = Math.max(0.0001, config.filter.q);
      }
    }
  }

  dispose() {
    try { this.ampGain.disconnect(); } catch { /* noop */ }
    for (const node of this.nodes) {
      try { node.disconnect(); } catch { /* noop */ }
    }
    this.nodes = [];
    this.layers = [];
    this.filters = [];
  }
}

class NativeOutput {
  readonly out: AnyNode;
  readonly volume: any;
  constructor(level: number) {
    this.out = makeGain(Math.max(0, level));
    const self = this;
    this.volume = {
      get value() { return gainToDb(self.out.gain.value); },
      set value(db: number) { self.out.gain.value = db <= -100 || !Number.isFinite(db) ? 0 : Math.pow(10, db / 20); },
    };
  }
  setLevel(level: number) { this.out.gain.value = Math.max(0, level); }
  connect(destination: any, owner: any) {
    this.out.connect(rawInputNode(destination));
    return owner;
  }
  toDestination(owner: any) {
    this.out.connect(rawInputNode(Tone.getDestination() as any));
    return owner;
  }
  dispose() {
    try { this.out.disconnect(); } catch { /* noop */ }
  }
}

export function rawInputNode(node: any): AnyNode {
  let current = node;
  let guard = 0;
  while (current && guard < 24) {
    if (typeof current.connect === 'function' && current.input === undefined) return current;
    if (current.input === undefined) break;
    if (current.input === current) break;
    current = current.input;
    guard += 1;
  }
  return current;
}

interface VoiceState {
  voice: NativeVoice;
  busyUntil: number;
  held: boolean;
  note: string | null;
  serial: number;
  velocity: number;
}

interface BaseOptions {
  ctx: PluginContext;
  level?: number;
  maxVoices?: number;
  bpm?: number;
}

export class BaseOfflineSynth implements InstrumentInstance {
  protected config: OfflineVoiceConfig;
  protected out: NativeOutput;
  protected voiceBus: AnyNode;
  protected states: VoiceState[] = [];
  protected heldStates = new Map<string, VoiceState>();
  protected maxVoices: number;
  protected bpm: number;
  protected serial = 0;
  protected extraNodes: AnyNode[] = [];
  private disposed = false;

  constructor(config: OfflineVoiceConfig, options: BaseOptions) {
    this.config = config;
    this.maxVoices = Math.max(1, options.maxVoices ?? 8);
    this.bpm = options.bpm ?? 120;
    this.out = new NativeOutput(options.level ?? 1);
    this.voiceBus = makeGain(1);
  }

  protected attachPostChain(finalNode: AnyNode) {
    connect(finalNode, this.out.out);
  }

  protected createVoice(): NativeVoice {
    return new NativeVoice(this.config, this.voiceBus);
  }

  protected allocateOneShot(start: number, end: number): { state: VoiceState; steal: boolean } {
    let state = this.states.find(candidate => !candidate.held && candidate.busyUntil <= start);
    if (!state && this.states.length < this.maxVoices) {
      state = { voice: this.createVoice(), busyUntil: 0, held: false, note: null, serial: 0, velocity: 0.8 };
      this.states.push(state);
    }
    if (!state) {
      state = this.states.reduce((oldest, candidate) => candidate.busyUntil < oldest.busyUntil ? candidate : oldest, this.states[0]);
    }
    const steal = state.serial > 0 && state.busyUntil > start + 1e-6;
    state.busyUntil = Math.max(state.busyUntil, end);
    state.serial = ++this.serial;
    return { state, steal };
  }

  protected allocateHeld(note: string, start: number): { state: VoiceState; steal: boolean } {
    const existing = this.heldStates.get(note);
    if (existing) return { state: existing, steal: false };
    let state = this.states.find(candidate => !candidate.held && candidate.busyUntil <= start);
    if (!state && this.states.length < this.maxVoices) {
      state = { voice: this.createVoice(), busyUntil: 0, held: false, note: null, serial: 0, velocity: 0.8 };
      this.states.push(state);
    }
    if (!state) {
      state = this.states.find(candidate => !candidate.held)
        ?? this.states.reduce((oldest, candidate) => candidate.busyUntil < oldest.busyUntil ? candidate : oldest, this.states[0]);
      if (state.note) this.heldStates.delete(state.note);
    }
    const steal = state.serial > 0 && state.busyUntil > start + 1e-6;
    state.held = true;
    state.note = note;
    state.busyUntil = start;
    state.serial = ++this.serial;
    this.heldStates.set(note, state);
    return { state, steal };
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity = 0.8) {
    const start = Math.max(0, time ?? 0);
    const seconds = durationSeconds(duration, this.bpm);
    const endGuess = start + seconds + this.config.ampEnv.release + 0.02;
    const { state, steal } = this.allocateOneShot(start, endGuess);
    state.held = false;
    state.note = null;
    const end = state.voice.triggerOneShot(noteToMidi(note), start, seconds, velocity, steal);
    state.busyUntil = Math.max(state.busyUntil, end);
  }

  triggerAttack(note: string, time?: number, velocity = 0.8) {
    const start = Math.max(0, time ?? 0);
    const { state, steal } = this.allocateHeld(note, start);
    state.velocity = velocity;
    state.voice.triggerHeldOn(noteToMidi(note), start, velocity, steal);
  }

  triggerRelease(note: string, time?: number) {
    const state = this.heldStates.get(note);
    if (!state) return;
    this.heldStates.delete(note);
    state.held = false;
    state.note = null;
    state.busyUntil = state.voice.triggerHeldOff(Math.max(0, time ?? 0));
  }

  releaseAll(time?: number) {
    for (const note of [...this.heldStates.keys()]) this.triggerRelease(note, time);
  }

  get volume() {
    return this.out.volume;
  }

  connect(destination: Tone.InputNode) {
    return this.out.connect(destination, this);
  }

  toDestination() {
    return this.out.toDestination(this);
  }

  setEnvelope(env: EnvConfig) {
    this.config.ampEnv = safeEnv(env);
    this.onConfigChanged();
  }

  protected onConfigChanged() {
    for (const state of this.states) state.voice.updateConfig(this.config);
  }

  supportsLiveParam(key: string): boolean {
    return isEnvelopeField(key) || key === 'level';
  }

  setParam(key: string, value: ParamValue) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return;
    if (key === 'level') {
      this.out.setLevel(numeric);
      return;
    }
    if (isEnvelopeField(key)) {
      const env = { ...this.config.ampEnv, [key]: key === 'sustain' ? clampNumber(numeric, 0, 1) : Math.max(0.001, numeric) };
      this.config.ampEnv = env;
      this.onConfigChanged();
    }
  }

  protected disposeExtra() {}

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.states) state.voice.dispose();
    this.states = [];
    this.heldStates.clear();
    this.disposeExtra();
    for (const node of this.extraNodes) {
      try { node.disconnect(); } catch { /* noop */ }
    }
    this.extraNodes = [];
    try { this.voiceBus.disconnect(); } catch { /* noop */ }
    this.out.dispose();
  }
}

function isEnvelopeField(key: string): key is keyof EnvConfig {
  return key === 'attack' || key === 'decay' || key === 'sustain' || key === 'release';
}

// ---------------------------------------------------------------------------
// Core dubstep SynthVoice offline implementation
// ---------------------------------------------------------------------------

export interface OfflineCoreParams {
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

class OfflineCoreSynth extends BaseOfflineSynth {
  private p: OfflineCoreParams;
  private shaper: AnyNode;
  private toneFilters: AnyNode[];
  private crushShaper: AnyNode | null = null;
  private tremGain: AnyNode | null = null;
  private lfoOsc: AnyNode | null = null;
  private lfoGain: AnyNode | null = null;
  private lfoDepthGain: AnyNode | null = null;
  private toneCutoff: number;
  private toneQ: number;

  constructor(p: OfflineCoreParams, ctx: PluginContext) {
    const env = safeEnv(p);
    const config: OfflineVoiceConfig = {
      layers: [{ type: p.osc, count: p.unison, spread: p.spread, detune: 0, octave: 0, gain: 1 }],
      filter: {
        type: 'lowpass', stages: 2, cutoff: p.cutoff, q: p.q,
        env: { attack: Math.max(0.001, p.fa), decay: Math.max(0.001, p.fd), sustain: clampNumber(p.fs, 0, 1), release: Math.max(0.01, p.fr) },
        envOctaves: Math.max(0, p.fenv),
      },
      sub: p.sub > 0 ? { octave: -Math.max(1, Math.round(p.subOct)), gain: p.sub } : null,
      noise: null,
      ampEnv: env,
    };
    super(config, { ctx, level: p.level, maxVoices: 8, bpm: ctx.bpm });
    this.p = p;
    this.toneCutoff = Math.max(20, p.cutoff);
    this.toneQ = Math.max(0.0001, p.q);

    const voiceBus = this.voiceBus;
    this.shaper = makeShaper(distortionCurve(Math.max(0, Math.min(1, p.drive))));
    let cursor: AnyNode = voiceBus;
    connect(cursor, this.shaper);
    cursor = this.shaper;
    this.extraNodes.push(this.shaper);

    // Filter envelope lives on each voice; this post-shaper filter mirrors the
    // Tone voice's static tone filter and carries the wobble LFO.
    const lfoFilter = p.lfoDepth > 0 && p.lfoTo === 'filter';
    let filterCenter = this.toneCutoff;
    let filterAmp = 0;
    if (lfoFilter) {
      const sweep = p.lfoDepth * 4000;
      const lo = Math.max(40, this.toneCutoff - sweep / 2);
      const hi = Math.max(lo, this.toneCutoff + sweep / 2);
      filterCenter = (lo + hi) / 2;
      filterAmp = (hi - lo) / 2;
    }
    this.toneFilters = [makeBiquad('lowpass', filterCenter, this.toneQ), makeBiquad('lowpass', filterCenter, this.toneQ)];
    for (const filter of this.toneFilters) {
      connect(cursor, filter);
      cursor = filter;
      this.extraNodes.push(filter);
    }
    if (lfoFilter) {
      this.lfoOsc = create('createOscillator');
      this.lfoOsc.type = 'sine';
      this.lfoOsc.frequency.value = rateToHz(p.lfoRate, ctx.bpm);
      this.lfoGain = makeGain(filterAmp);
      connect(this.lfoOsc, this.lfoGain);
      for (const filter of this.toneFilters) connect(this.lfoGain, filter.frequency);
      this.lfoOsc.start(0);
      this.extraNodes.push(this.lfoOsc, this.lfoGain);
    }

    if (p.crush >= 1) {
      this.crushShaper = makeShaper(crushCurve(Math.max(1, Math.round(p.crush))));
      connect(cursor, this.crushShaper);
      cursor = this.crushShaper;
      this.extraNodes.push(this.crushShaper);
    }

    if (p.lfoDepth > 0 && p.lfoTo === 'amp') {
      const depth = clampNumber(p.lfoDepth, 0, 1);
      this.tremGain = makeGain(1 - depth / 2);
      connect(cursor, this.tremGain);
      cursor = this.tremGain;
      this.lfoOsc = create('createOscillator');
      this.lfoOsc.type = 'sine';
      this.lfoOsc.frequency.value = rateToHz(p.lfoRate, ctx.bpm);
      this.lfoDepthGain = makeGain(depth / 2);
      connect(this.lfoOsc, this.lfoDepthGain);
      connect(this.lfoDepthGain, this.tremGain.gain);
      this.lfoOsc.start(0);
      this.extraNodes.push(this.tremGain, this.lfoOsc, this.lfoDepthGain);
    }

    this.attachPostChain(cursor);
  }

  supportsLiveParam(key: string) {
    return new Set([
      'unison', 'spread', 'glide', 'sub', 'subOct', 'cutoff', 'q',
      'fenv', 'fa', 'fd', 'fs', 'fr', 'attack', 'decay', 'sustain', 'release',
      'drive', 'crush', 'lfoRate', 'lfoDepth', 'level',
    ]).has(key) || super.supportsLiveParam(key);
  }

  setParam(key: string, value: ParamValue) {
    const numeric = Number(value);
    switch (key) {
      case 'level':
        if (Number.isFinite(numeric)) this.out.setLevel(numeric);
        return;
      case 'cutoff':
        if (Number.isFinite(numeric)) {
          const cutoff = clampNumber(numeric, 20, 20000);
          this.p.cutoff = cutoff;
          this.toneCutoff = cutoff;
          if (this.config.filter) this.config.filter.cutoff = cutoff;
          for (const filter of this.toneFilters) {
            try { filter.frequency.setValueAtTime(cutoff, offlineNow()); } catch { filter.frequency.value = cutoff; }
          }
          this.onConfigChanged();
        }
        return;
      case 'q':
        if (Number.isFinite(numeric)) {
          this.toneQ = Math.max(0.0001, numeric);
          if (this.config.filter) this.config.filter.q = this.toneQ;
          for (const filter of this.toneFilters) filter.Q.value = this.toneQ;
          this.onConfigChanged();
        }
        return;
      case 'drive':
        if (Number.isFinite(numeric)) {
          this.p.drive = clampNumber(numeric, 0, 1);
          this.shaper.curve = distortionCurve(this.p.drive);
        }
        return;
      case 'sub':
        if (Number.isFinite(numeric)) {
          this.p.sub = clampNumber(numeric, 0, 1);
          if (this.config.sub) this.config.sub.gain = this.p.sub;
          this.onConfigChanged();
        }
        return;
      case 'fenv':
        if (Number.isFinite(numeric) && this.config.filter) { this.config.filter.envOctaves = Math.max(0, numeric); this.onConfigChanged(); }
        return;
      case 'fa':
      case 'fd':
      case 'fs':
      case 'fr':
        if (Number.isFinite(numeric) && this.config.filter?.env) {
          const field = key[1] === 'a' ? 'attack' : key[1] === 'd' ? 'decay' : key[1] === 's' ? 'sustain' : 'release';
          (this.config.filter.env as any)[field] = field === 'sustain' ? clampNumber(numeric, 0, 1) : Math.max(0.001, numeric);
          this.onConfigChanged();
        }
        return;
      case 'lfoRate':
        if (this.lfoOsc) this.lfoOsc.frequency.value = rateToHz(value as string | number, this.bpm);
        return;
      case 'lfoDepth':
        if (Number.isFinite(numeric) && this.tremGain && this.lfoDepthGain) {
          const depth = clampNumber(numeric, 0, 1);
          this.tremGain.gain.value = 1 - depth / 2;
          this.lfoDepthGain.gain.value = depth / 2;
        }
        return;
      default:
        super.setParam(key, value);
    }
  }
}

export function buildOfflineCoreVoice(p: OfflineCoreParams, ctx: PluginContext): InstrumentInstance {
  return new OfflineCoreSynth(p, ctx);
}

// ---------------------------------------------------------------------------
// Omni Pro offline implementation
// ---------------------------------------------------------------------------

export interface OfflineOmniSettings {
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

class OfflineOmniSynth extends BaseOfflineSynth {
  private s: OfflineOmniSettings;
  private driveShaper: AnyNode;
  private crushShaper: AnyNode | null = null;
  private autoFilterDry: AnyNode | null = null;
  private autoFilterWet: AnyNode | null = null;
  private autoFilterNode: AnyNode | null = null;
  private autoFilterLfo: AnyNode | null = null;
  private autoFilterLfoGain: AnyNode | null = null;
  private tremDry: AnyNode | null = null;
  private tremWet: AnyNode | null = null;
  private tremGain: AnyNode | null = null;
  private tremLfo: AnyNode | null = null;
  private tremLfoGain: AnyNode | null = null;
  private chorusDry: AnyNode | null = null;
  private chorusWet: AnyNode | null = null;
  private chorusDelay: AnyNode | null = null;
  private chorusLfo: AnyNode | null = null;
  private chorusLfoGain: AnyNode | null = null;
  private delayDry: AnyNode | null = null;
  private delayWet: AnyNode | null = null;
  private delayNode: AnyNode | null = null;
  private delayFeedbackGain: AnyNode | null = null;

  constructor(s: OfflineOmniSettings, ctx: PluginContext) {
    const env = safeEnv(s.env);
    const config: OfflineVoiceConfig = {
      layers: [
        { type: s.oscA, count: s.unison, spread: s.spread, detune: s.detuneA, octave: s.octaveA, gain: s.mixA },
        { type: s.oscB, count: s.unison, spread: s.spread, detune: s.detuneB, octave: s.octaveB, gain: s.mixB },
        { type: s.oscC, count: s.unison, spread: s.spread, detune: s.detuneC, octave: s.octaveC, gain: s.mixC },
        { type: s.oscD, count: s.unison, spread: s.spread, detune: s.detuneD, octave: s.octaveD, gain: s.mixD },
      ],
      filter: {
        type: s.filterType, stages: 2, cutoff: s.cutoff, q: s.q,
        env: { attack: Math.max(0.001, s.fa), decay: Math.max(0.001, s.fd), sustain: clampNumber(s.fs, 0, 1), release: Math.max(0.01, s.fr) },
        envOctaves: Math.max(0, s.fenv),
      },
      sub: s.sub > 0 ? { octave: -Math.max(1, Math.round(s.subOct)), gain: s.sub } : null,
      noise: s.noise > 0 ? { gain: s.noise } : null,
      ampEnv: env,
    };
    super(config, { ctx, level: s.level, maxVoices: 8, bpm: ctx.bpm });
    this.s = { ...s, env };

    const voiceBus = this.voiceBus;
    this.driveShaper = makeShaper(distortionCurve(clampNumber(s.drive, 0, 1)));
    connect(voiceBus, this.driveShaper);
    this.extraNodes.push(this.driveShaper);
    let cursor: AnyNode = this.driveShaper;

    if (s.crush > 0) {
      this.crushShaper = makeShaper(crushCurve(clampNumber(Math.round(s.crush), 1, 16)));
      connect(cursor, this.crushShaper);
      cursor = this.crushShaper;
      this.extraNodes.push(this.crushShaper);
    }

    let branches: AnyNode[] = cursor ? [cursor] : [];
    const connectBranches = (sources: AnyNode[], targets: AnyNode[]) => {
      for (const source of sources) for (const target of targets) connect(source, target);
    };

    const filterLfo = s.lfoDepth > 0 && (s.lfoTarget === 'filter' || s.lfoTarget === 'both');
    if (filterLfo) {
      const dry = makeGain(1 - clampNumber(s.lfoDepth, 0, 1));
      const wet = makeGain(clampNumber(s.lfoDepth, 0, 1));
      const filter = makeBiquad('lowpass', 306, 1.5);
      const lfo = create('createOscillator');
      lfo.type = 'sine';
      lfo.frequency.value = clampNumber(s.lfoRate, 0.05, 20);
      const lfoGain = makeGain(230);
      connect(lfo, lfoGain);
      connect(lfoGain, filter.frequency);
      lfo.start(0);
      connect(filter, wet);
      connectBranches(branches, [dry, filter]);
      branches = [dry, wet];
      this.autoFilterDry = dry;
      this.autoFilterWet = wet;
      this.autoFilterNode = filter;
      this.autoFilterLfo = lfo;
      this.autoFilterLfoGain = lfoGain;
      this.extraNodes.push(dry, wet, filter, lfo, lfoGain);
    }

    const ampLfo = s.lfoDepth > 0 && (s.lfoTarget === 'amp' || s.lfoTarget === 'both');
    if (ampLfo) {
      const dry = makeGain(1 - clampNumber(s.lfoDepth, 0, 1));
      const wet = makeGain(clampNumber(s.lfoDepth, 0, 1));
      const depth = 0.85;
      const trem = makeGain(1 - depth / 2);
      const lfo = create('createOscillator');
      lfo.type = 'sine';
      lfo.frequency.value = clampNumber(s.lfoRate, 0.05, 20);
      const lfoGain = makeGain(depth / 2);
      connect(lfo, lfoGain);
      connect(lfoGain, trem.gain);
      lfo.start(0);
      connect(trem, wet);
      connectBranches(branches, [dry, trem]);
      branches = [dry, wet];
      this.tremDry = dry;
      this.tremWet = wet;
      this.tremGain = trem;
      this.tremLfo = lfo;
      this.tremLfoGain = lfoGain;
      this.extraNodes.push(dry, wet, trem, lfo, lfoGain);
    }

    if (s.chorus > 0) {
      const amount = clampNumber(s.chorus, 0, 1);
      const dry = makeGain(1 - amount);
      const wet = makeGain(amount);
      const chorusInput = makeGain(1);
      try {
        chorusInput.channelCount = 1;
        chorusInput.channelCountMode = 'explicit';
        chorusInput.channelInterpretation = 'speakers';
      } catch { /* noop */ }
      connectBranches(branches, [dry, chorusInput]);
      const api = ctxApi();
      if (typeof api.createStereoPanner === 'function') {
        const delayL = create('createDelay', 0.1);
        delayL.delayTime.value = 0.0035;
        const delayR = create('createDelay', 0.1);
        delayR.delayTime.value = 0.0052;
        const lfoL = create('createOscillator');
        lfoL.type = 'sine';
        lfoL.frequency.value = 1.15;
        const lfoR = create('createOscillator');
        lfoR.type = 'sine';
        lfoR.frequency.value = 1.25;
        const lfoGainL = makeGain(0.001);
        const lfoGainR = makeGain(0.0012);
        connect(lfoL, lfoGainL);
        connect(lfoGainL, delayL.delayTime);
        lfoL.start(0);
        connect(lfoR, lfoGainR);
        connect(lfoGainR, delayR.delayTime);
        lfoR.start(0);
        connect(chorusInput, delayL);
        connect(chorusInput, delayR);
        const panL = api.createStereoPanner();
        panL.pan.value = -1;
        const panR = api.createStereoPanner();
        panR.pan.value = 1;
        connect(delayL, panL);
        connect(delayR, panR);
        connect(panL, wet);
        connect(panR, wet);
        this.chorusDelay = delayL;
        this.chorusLfo = lfoL;
        this.chorusLfoGain = lfoGainL;
        this.extraNodes.push(dry, wet, chorusInput, delayL, delayR, lfoL, lfoR, lfoGainL, lfoGainR, panL, panR);
      } else {
        const delay = create('createDelay', 0.1);
        delay.delayTime.value = 0.0035;
        const lfo = create('createOscillator');
        lfo.type = 'sine';
        lfo.frequency.value = 1.2;
        const lfoGain = makeGain(0.001);
        connect(lfo, lfoGain);
        connect(lfoGain, delay.delayTime);
        lfo.start(0);
        connect(chorusInput, delay);
        connect(delay, wet);
        this.chorusDelay = delay;
        this.chorusLfo = lfo;
        this.chorusLfoGain = lfoGain;
        this.extraNodes.push(dry, wet, chorusInput, delay, lfo, lfoGain);
      }
      branches = [dry, wet];
      this.chorusDry = dry;
      this.chorusWet = wet;
    }

    if (s.delayMix > 0) {
      const dry = makeGain(1 - clampNumber(s.delayMix, 0, 1));
      const wet = makeGain(clampNumber(s.delayMix, 0, 1));
      const delay = create('createDelay', 2);
      delay.delayTime.value = clampNumber(s.delayTime, 0.02, 1);
      const feedback = makeGain(clampNumber(s.delayFeedback, 0, 0.9));
      connect(delay, wet);
      connect(delay, feedback); connect(feedback, delay);
      connectBranches(branches, [dry, delay]);
      branches = [dry, wet];
      this.delayDry = dry;
      this.delayWet = wet;
      this.delayNode = delay;
      this.delayFeedbackGain = feedback;
      this.extraNodes.push(dry, wet, delay, feedback);
    }

    for (const branch of branches) connect(branch, this.out.out);
  }

  supportsLiveParam(key: string) {
    return !new Set([
      'oscA', 'oscB', 'oscC', 'oscD',
      'octaveA', 'octaveB', 'octaveC', 'octaveD',
      'detuneC', 'detuneD', 'mixC', 'mixD',
      'unison', 'spread',
    ]).has(key);
  }

  setParam(key: string, value: ParamValue) {
    const numeric = Number(value);
    const s = this.s;
    switch (key) {
      case 'mixA':
        if (Number.isFinite(numeric)) { s.mixA = clampNumber(numeric, 0, 1); this.config.layers[0].gain = s.mixA; this.onConfigChanged(); }
        return;
      case 'mixB':
        if (Number.isFinite(numeric)) { s.mixB = clampNumber(numeric, 0, 1); this.config.layers[1].gain = s.mixB; this.onConfigChanged(); }
        return;
      case 'mixC':
        if (Number.isFinite(numeric)) { s.mixC = clampNumber(numeric, 0, 1); this.config.layers[2].gain = s.mixC; this.onConfigChanged(); }
        return;
      case 'mixD':
        if (Number.isFinite(numeric)) { s.mixD = clampNumber(numeric, 0, 1); this.config.layers[3].gain = s.mixD; this.onConfigChanged(); }
        return;
      case 'sub':
        if (Number.isFinite(numeric)) { s.sub = clampNumber(numeric, 0, 1); if (this.config.sub) this.config.sub.gain = s.sub; this.onConfigChanged(); }
        return;
      case 'noise':
        if (Number.isFinite(numeric)) { s.noise = clampNumber(numeric, 0, 1); if (this.config.noise) this.config.noise.gain = s.noise; this.onConfigChanged(); }
        return;
      case 'detuneA':
        if (Number.isFinite(numeric)) { s.detuneA = numeric; this.config.layers[0].detune = numeric; this.onConfigChanged(); }
        return;
      case 'detuneB':
        if (Number.isFinite(numeric)) { s.detuneB = numeric; this.config.layers[1].detune = numeric; this.onConfigChanged(); }
        return;
      case 'detuneC':
        if (Number.isFinite(numeric)) { s.detuneC = numeric; this.config.layers[2].detune = numeric; this.onConfigChanged(); }
        return;
      case 'detuneD':
        if (Number.isFinite(numeric)) { s.detuneD = numeric; this.config.layers[3].detune = numeric; this.onConfigChanged(); }
        return;
      case 'filterType':
        s.filterType = String(value);
        if (this.config.filter) this.config.filter.type = s.filterType;
        this.onConfigChanged();
        return;
      case 'cutoff':
        if (Number.isFinite(numeric)) { s.cutoff = clampNumber(numeric, 20, 18000); if (this.config.filter) this.config.filter.cutoff = s.cutoff; this.onConfigChanged(); }
        return;
      case 'q':
        if (Number.isFinite(numeric)) { s.q = Math.max(0, numeric); if (this.config.filter) this.config.filter.q = s.q; this.onConfigChanged(); }
        return;
      case 'fenv':
        if (Number.isFinite(numeric)) { s.fenv = Math.max(0, numeric); if (this.config.filter) this.config.filter.envOctaves = s.fenv; this.onConfigChanged(); }
        return;
      case 'fa':
      case 'fd':
      case 'fs':
      case 'fr':
        if (Number.isFinite(numeric) && this.config.filter?.env) {
          const field = key === 'fa' ? 'attack' : key === 'fd' ? 'decay' : key === 'fs' ? 'sustain' : 'release';
          (this.config.filter.env as any)[field] = field === 'sustain' ? clampNumber(numeric, 0, 1) : Math.max(0.001, numeric);
          this.onConfigChanged();
        }
        return;
      case 'lfoRate':
        if (Number.isFinite(numeric)) {
          s.lfoRate = clampNumber(numeric, 0.05, 20);
          if (this.autoFilterLfo) this.autoFilterLfo.frequency.value = s.lfoRate;
          if (this.tremLfo) this.tremLfo.frequency.value = s.lfoRate;
        }
        return;
      case 'lfoDepth':
        if (Number.isFinite(numeric)) {
          const depth = clampNumber(numeric, 0, 1);
          s.lfoDepth = depth;
          if (this.autoFilterDry && this.autoFilterWet) { this.autoFilterDry.gain.value = 1 - depth; this.autoFilterWet.gain.value = depth; }
          if (this.tremDry && this.tremWet) { this.tremDry.gain.value = 1 - depth; this.tremWet.gain.value = depth; }
        }
        return;
      case 'drive':
        if (Number.isFinite(numeric)) {
          s.drive = clampNumber(numeric, 0, 1);
          this.driveShaper.curve = distortionCurve(s.drive);
        }
        return;
      case 'crush':
        if (Number.isFinite(numeric)) {
          s.crush = Math.round(clampNumber(numeric, 0, 16));
          if (this.crushShaper) this.crushShaper.curve = crushCurve(s.crush > 0 ? s.crush : 16);
        }
        return;
      case 'chorus':
        if (Number.isFinite(numeric)) {
          s.chorus = clampNumber(numeric, 0, 1);
          if (this.chorusDry && this.chorusWet) { this.chorusDry.gain.value = 1 - s.chorus; this.chorusWet.gain.value = s.chorus; }
        }
        return;
      case 'delayMix':
        if (Number.isFinite(numeric)) {
          s.delayMix = clampNumber(numeric, 0, 1);
          if (this.delayDry && this.delayWet) { this.delayDry.gain.value = 1 - s.delayMix; this.delayWet.gain.value = s.delayMix; }
        }
        return;
      case 'delayTime':
        if (Number.isFinite(numeric)) { s.delayTime = clampNumber(numeric, 0.02, 1); if (this.delayNode) this.delayNode.delayTime.value = s.delayTime; }
        return;
      case 'delayFeedback':
        if (Number.isFinite(numeric)) { s.delayFeedback = clampNumber(numeric, 0, 0.9); if (this.delayFeedbackGain) this.delayFeedbackGain.gain.value = s.delayFeedback; }
        return;
      case 'level':
        if (Number.isFinite(numeric)) { s.level = clampNumber(numeric, 0, 1); this.out.setLevel(s.level); }
        return;
      default:
        super.setParam(key, value);
    }
  }
}

export function buildOfflineOmni(s: OfflineOmniSettings, ctx: PluginContext): InstrumentInstance {
  return new OfflineOmniSynth(s, ctx);
}

// ---------------------------------------------------------------------------
// Generic offline poly synth (piano/synth/bass/supersaw/pluck/pad/growl/fm)
// ---------------------------------------------------------------------------

export interface OfflinePolySpec {
  layers: OfflineLayerSpec[];
  filter?: OfflineFilterSpec;
  env: EnvConfig;
  level?: number;
  maxVoices?: number;
}

export class OfflinePolySynth extends BaseOfflineSynth {
  constructor(spec: OfflinePolySpec, ctx: PluginContext) {
    const config: OfflineVoiceConfig = {
      layers: spec.layers,
      filter: spec.filter,
      sub: null,
      noise: null,
      ampEnv: safeEnv(spec.env),
    };
    super(config, { ctx, level: spec.level ?? 1, maxVoices: spec.maxVoices ?? 12, bpm: ctx.bpm });
    this.attachPostChain(this.voiceBus);
  }
}

export function buildOfflinePoly(spec: OfflinePolySpec, ctx: PluginContext): InstrumentInstance {
  return new OfflinePolySynth(spec, ctx);
}

// Growl / FM offline approximation with FM layer through drive and resonant filter.
export function buildOfflineGrowl(
  opts: {
    env: EnvConfig;
    drive: number;
    cutoff: number;
    harmonicity: number;
    modIndex: number;
    modEnv?: Partial<EnvConfig>;
    oscType?: string;
    modType?: string;
    lfoRate?: string;
    lfoMin?: number;
    lfoMax?: number;
    level?: number;
  },
  ctx: PluginContext,
): InstrumentInstance {
  const env = safeEnv(opts.env);
  const modEnv = safeEnv({ attack: 0.01, decay: 0.15, sustain: 0.6, release: 0.1, ...opts.modEnv });
  const config: OfflineVoiceConfig = {
    layers: [{
      type: opts.oscType ?? 'sawtooth', count: 1, spread: 0, detune: 0, octave: 0, gain: 1,
      fm: { harmonicity: opts.harmonicity, index: opts.modIndex, modType: opts.modType ?? 'square', modEnv },
    }],
    filter: { type: 'lowpass', stages: 2, cutoff: opts.cutoff, q: 6 },
    sub: null,
    noise: null,
    ampEnv: env,
  };
  class GrowlSynth extends BaseOfflineSynth {
    private shaper: AnyNode;
    private filters: AnyNode[];
    private lfo?: AnyNode;
    private lfoGain?: AnyNode;
    constructor() {
      super(config, { ctx, level: opts.level ?? 0.6, maxVoices: 8, bpm: ctx.bpm });
      this.shaper = makeShaper(distortionCurve(opts.drive));
      connect(this.voiceBus, this.shaper);
      this.filters = [makeBiquad('lowpass', opts.cutoff, 6), makeBiquad('lowpass', opts.cutoff, 6)];
      connect(this.shaper, this.filters[0]);
      connect(this.filters[0], this.filters[1]);
      let cursor: AnyNode = this.filters[1];
      this.extraNodes.push(this.shaper, ...this.filters);
      if (opts.lfoRate) {
        const min = opts.lfoMin ?? 120;
        const max = opts.lfoMax ?? Math.max(1400, opts.cutoff);
        const center = (min + max) / 2;
        const amp = (max - min) / 2;
        for (const filter of this.filters) filter.frequency.value = center;
        this.lfo = create('createOscillator');
        this.lfo.type = 'sine';
        this.lfo.frequency.value = rateToHz(opts.lfoRate, ctx.bpm);
        this.lfoGain = makeGain(amp);
        connect(this.lfo, this.lfoGain);
        for (const filter of this.filters) connect(this.lfoGain, filter.frequency);
        this.lfo.start(0);
        this.extraNodes.push(this.lfo, this.lfoGain);
      }
      this.attachPostChain(cursor);
    }
    supportsLiveParam(key: string) {
      return key === 'drive' || key === 'cutoff' || super.supportsLiveParam(key);
    }
    setParam(key: string, value: ParamValue) {
      const numeric = Number(value);
      if (key === 'drive' && Number.isFinite(numeric)) {
        this.shaper.curve = distortionCurve(clampNumber(numeric, 0, 1));
        return;
      }
      if (key === 'cutoff' && Number.isFinite(numeric)) {
        const cutoff = Math.max(20, numeric);
        if (this.config.filter) this.config.filter.cutoff = cutoff;
        for (const filter of this.filters) if (!this.lfo) filter.frequency.value = cutoff;
        this.onConfigChanged();
        return;
      }
      super.setParam(key, value);
    }
  }
  return new GrowlSynth();
}

// ---------------------------------------------------------------------------
// Offline drum kit
// ---------------------------------------------------------------------------

interface DrumComponentSpec {
  kind: 'membrane' | 'noise';
  midi?: number;
  level: number;
  env: EnvConfig;
  noiseType?: 'white' | 'pink';
  filterType?: BiquadFilterType;
  filterFrequency?: number;
  filterQ?: number;
  pitchDecay?: number;
  octaves?: number;
}

interface DrumNoteSpec {
  components: { spec: DrumComponentSpec; noise?: boolean; membrane?: boolean }[];
}

class DrumComponentPool {
  private static readonly MAX_VOICES = 2;
  private states: { voice: DrumComponentVoice; busyUntil: number }[] = [];
  constructor(private spec: DrumComponentSpec, private destination: AnyNode) {}
  trigger(midi: number, duration: number, start: number, velocity: number): number {
    const release = this.spec.env?.release ?? 0.1;
    const endGuess = start + Math.max(0.02, duration) + release + 0.02;
    let state = this.states.find(candidate => candidate.busyUntil <= start);
    if (!state && this.states.length < DrumComponentPool.MAX_VOICES) {
      state = { voice: new DrumComponentVoice(this.spec, this.destination), busyUntil: 0 };
      this.states.push(state);
    }
    if (!state) {
      state = this.states.reduce((oldest, candidate) => candidate.busyUntil < oldest.busyUntil ? candidate : oldest, this.states[0]);
    }
    state.busyUntil = Math.max(state.busyUntil, endGuess);
    const end = state.voice.trigger(midi, duration, start, velocity);
    state.busyUntil = Math.max(state.busyUntil, end);
    return end;
  }
  dispose() {
    for (const state of this.states) state.voice.dispose();
    this.states = [];
  }
}

class DrumComponentVoice {
  private source: AnyNode;
  private gain: AnyNode;
  private filter?: AnyNode;
  private nodes: AnyNode[] = [];
  constructor(private spec: DrumComponentSpec, destination: AnyNode) {
    this.gain = makeGain(0);
    connect(this.gain, destination);
    if (spec.kind === 'membrane') {
      this.source = create('createOscillator');
      this.source.type = 'sine';
      this.source.frequency.value = midiToFreq(spec.midi ?? 36);
    } else {
      this.source = create('createBufferSource');
      this.source.buffer = whiteNoiseBuffer();
      this.source.loop = true;
    }
    if (spec.kind === 'noise' && spec.filterType && spec.filterFrequency) {
      this.filter = makeBiquad(spec.filterType, spec.filterFrequency, spec.filterQ ?? 1);
      connect(this.source, this.filter);
      connect(this.filter, this.gain);
      this.nodes.push(this.filter);
    } else {
      connect(this.source, this.gain);
    }
    this.source.start(0);
    this.nodes.push(this.source, this.gain);
  }
  trigger(midi: number, duration: number, start: number, velocity: number): number {
    const spec = this.spec;
    const env = safeEnv(spec.env);
    if (spec.kind === 'membrane') {
      const base = midiToFreq(spec.midi ?? midi);
      const startFreq = Math.min(19000, base * Math.pow(2, spec.octaves ?? 0));
      const pitchTime = Math.max(0.004, (spec.pitchDecay ?? 0.02) * 4);
      try { this.source.frequency.cancelScheduledValues?.(start); } catch { /* noop */ }
      this.source.frequency.setValueAtTime(startFreq, start);
      try { this.source.frequency.exponentialRampToValueAtTime(Math.max(1, base), start + pitchTime); }
      catch { this.source.frequency.linearRampToValueAtTime(Math.max(1, base), start + pitchTime); }
    }
    return scheduleAmpEnvelope(this.gain.gain, start, duration, clampNumber(velocity, 0, 1.5) * clampNumber(spec.level, 0, 1.5), env);
  }
  dispose() {
    for (const node of this.nodes) {
      try { node.disconnect(); } catch { /* noop */ }
    }
    this.nodes = [];
  }
}

const DRUM_COMPONENTS: Record<string, DrumComponentSpec> = {
  kick: { kind: 'membrane', midi: 24, level: 1.1, env: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.08 }, pitchDecay: 0.03, octaves: 5 },
  snareNoise: { kind: 'noise', level: 0.7, env: { attack: 0.001, decay: 0.14, sustain: 0, release: 0.05 }, filterType: 'bandpass', filterFrequency: 1800, filterQ: 0.9 },
  snareBody: { kind: 'membrane', midi: 43, level: 0.5, env: { attack: 0.001, decay: 0.09, sustain: 0, release: 0.03 }, pitchDecay: 0.01, octaves: 1.2 },
  clap: { kind: 'noise', level: 0.8, env: { attack: 0.002, decay: 0.22, sustain: 0, release: 0.08 }, filterType: 'bandpass', filterFrequency: 1300, filterQ: 1.6 },
  hatClosed: { kind: 'noise', level: 0.45, env: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 }, filterType: 'highpass', filterFrequency: 7500, filterQ: 0.7 },
  hatOpen: { kind: 'noise', level: 0.4, env: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.1 }, filterType: 'highpass', filterFrequency: 6800, filterQ: 0.7 },
  rim: { kind: 'membrane', midi: 48, level: 0.6, env: { attack: 0.001, decay: 0.035, sustain: 0, release: 0.02 }, pitchDecay: 0.004, octaves: 0.6 },
  tomLow: { kind: 'membrane', midi: 41, level: 0.8, env: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.06 }, pitchDecay: 0.02, octaves: 1.6 },
  tomMid: { kind: 'membrane', midi: 45, level: 0.8, env: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.06 }, pitchDecay: 0.02, octaves: 1.6 },
  tomHigh: { kind: 'membrane', midi: 48, level: 0.8, env: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.06 }, pitchDecay: 0.02, octaves: 1.6 },
  crash: { kind: 'noise', level: 0.35, env: { attack: 0.002, decay: 1.1, sustain: 0, release: 0.4 }, filterType: 'highpass', filterFrequency: 5200, filterQ: 0.6 },
  ride: { kind: 'noise', level: 0.35, env: { attack: 0.001, decay: 0.45, sustain: 0, release: 0.15 }, filterType: 'bandpass', filterFrequency: 6200, filterQ: 1.2 },
};

const DRUM_MAP: Record<string, string[]> = {
  B1: ['kick'], C2: ['kick'],
  'C#2': ['rim'],
  D2: ['snareNoise', 'snareBody'], E2: ['snareNoise', 'snareBody'],
  'D#2': ['clap'],
  F2: ['tomLow'], G2: ['tomLow'],
  'F#2': ['hatClosed'], 'G#2': ['hatClosed'],
  A2: ['tomMid'], B2: ['tomMid'],
  'A#2': ['hatOpen'],
  C3: ['tomHigh'], D3: ['tomHigh'],
  'C#3': ['crash'],
  'D#3': ['ride'],
};

export class OfflineDrumKit implements InstrumentInstance {
  private pools = new Map<string, DrumComponentPool>();
  private output: NativeOutput;
  private nodes: AnyNode[] = [];
  private disposed = false;

  constructor(ctx: PluginContext) {
    this.output = new NativeOutput(0.9);
    for (const [name, spec] of Object.entries(DRUM_COMPONENTS)) {
      const pool = new DrumComponentPool(spec, this.output.out);
      this.pools.set(name, pool);
      if (spec.kind === 'membrane') this.nodes.push(spec as any);
    }
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity = 0.8) {
    const start = Math.max(0, time ?? 0);
    const seconds = durationSeconds(duration, 120);
    const names = DRUM_MAP[note] ?? ['hatClosed'];
    let midi = 60;
    try { midi = noteToMidi(note); } catch { /* noop */ }
    for (const name of names) {
      const pool = this.pools.get(name);
      const spec = DRUM_COMPONENTS[name];
      if (!pool || !spec) continue;
      const dur = spec.kind === 'noise' || spec.kind === 'membrane'
        ? Math.max(0.02, pickDrumDuration(name, seconds, spec))
        : seconds;
      pool.trigger(spec.midi ?? midi, dur, start, velocity);
    }
  }

  get volume() {
    return this.output.volume;
  }

  connect(destination: Tone.InputNode) {
    return this.output.connect(destination, this);
  }

  toDestination() {
    return this.output.toDestination(this);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const pool of this.pools.values()) pool.dispose();
    this.pools.clear();
    this.output.dispose();
  }
}

// Drum envelope decay defines the tail; sustain=0 means the note can end
// naturally even if the MIDI note is longer than the decay.
function pickDrumDuration(_name: string, midiDuration: number, spec: DrumComponentSpec): number {
  const env = spec.env;
  const natural = env.attack + env.decay + env.release;
  return Math.min(midiDuration, natural);
}

export function createOfflineDrumKit(ctx: PluginContext): InstrumentInstance {
  return new OfflineDrumKit(ctx);
}

// ---------------------------------------------------------------------------
// Offline native sampler
// ---------------------------------------------------------------------------

export interface OfflineSamplerSettingsInput {
  rootMidi: number;
  tune: number;
  pitchTrack: boolean;
  start: number;
  end: number;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  reverse: boolean;
  oneShot: boolean;
  cutoff: number;
  q: number;
  level: number;
  pan: number;
  env: EnvConfig;
}

class OfflineSampler implements InstrumentInstance {
  readonly ready = Promise.resolve();
  private output: NativeOutput;
  private sum: AnyNode;
  private filters: AnyNode[];
  private panner: AnyNode;
  private buffer: AudioBuffer | null = null;
  private settings: OfflineSamplerSettingsInput;
  private sources: AnyNode[] = [];
  private disposed = false;

  constructor(settings: OfflineSamplerSettingsInput, buffer: AudioBuffer | null) {
    this.settings = { ...settings, env: safeEnv(settings.env) };
    this.output = new NativeOutput(clampNumber(settings.level, 0, 1));
    this.sum = makeGain(1);
    const cutoff = clampNumber(settings.cutoff, 20, 18000);
    const q = Math.max(0, settings.q);
    this.filters = [
      makeBiquad('lowpass', cutoff, q),
      makeBiquad('lowpass', cutoff, q),
    ];
    const api = ctxApi();
    this.panner = typeof api.createStereoPanner === 'function' ? api.createStereoPanner() : makeGain(1);
    if (this.panner?.pan) this.panner.pan.value = clampNumber(settings.pan, -1, 1);
    connect(this.sum, this.filters[0]);
    connect(this.filters[0], this.filters[1]);
    connect(this.filters[1], this.panner);
    connect(this.panner, this.output.out);
    if (buffer) {
      this.buffer = settings.reverse ? this.reverseBuffer(buffer) : buffer;
    }
  }

  private reverseBuffer(source: AudioBuffer): AudioBuffer {
    try {
      const reversed = create('createBuffer', source.numberOfChannels, source.length, source.sampleRate);
      for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
        const data = source.getChannelData(channel);
        const target = reversed.getChannelData(channel);
        for (let i = 0; i < data.length; i += 1) target[i] = data[data.length - 1 - i];
      }
      return reversed;
    } catch {
      return source;
    }
  }

  private rateFor(note: string): number {
    const s = this.settings;
    const semitones = (s.pitchTrack ? noteToMidi(note) - s.rootMidi : 0) + s.tune;
    return Math.pow(2, semitones / 12);
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity = 0.8) {
    if (!this.buffer || this.disposed) return;
    const s = this.settings;
    const when = Math.max(0, time ?? 0);
    const bufferSeconds = this.buffer.duration;
    if (!(bufferSeconds > 0)) return;
    const startSec = clampNumber(s.start, 0, 0.99) * bufferSeconds;
    const endSec = Math.max(startSec + 0.01, clampNumber(s.end, 0.01, 1) * bufferSeconds);
    let loopStart = clampNumber(s.loopStart, 0, 1) * bufferSeconds;
    let loopEnd = clampNumber(s.loopEnd, 0.01, 1) * bufferSeconds;
    loopStart = clampNumber(loopStart, startSec, Math.max(startSec, endSec - 0.02));
    loopEnd = clampNumber(loopEnd, loopStart + 0.02, endSec);
    if (loopEnd <= loopStart) loopEnd = Math.min(bufferSeconds, loopStart + 0.05);

    const source = create('createBufferSource');
    source.buffer = this.buffer;
    source.playbackRate.value = this.rateFor(note);
    if (s.loop) {
      source.loop = true;
      source.loopStart = Math.min(bufferSeconds, Math.max(0, loopStart));
      source.loopEnd = Math.min(bufferSeconds, Math.max(0.01, loopEnd));
    }
    const noteGain = makeGain(0);
    connect(source, noteGain);
    connect(noteGain, this.sum);
    this.sources.push(source);
    this.sources.push(noteGain);

    const peak = clampNumber(velocity, 0.001, 1);
    const env = s.env;
    const attack = Math.max(0.001, env.attack);
    const decay = Math.max(0.001, env.decay);
    const sustain = clampNumber(env.sustain, 0, 1);
    const release = Math.max(0.01, env.release);
    try {
      noteGain.gain.setValueAtTime(0, when);
      noteGain.gain.linearRampToValueAtTime(peak, when + attack);
      noteGain.gain.linearRampToValueAtTime(peak * sustain, when + attack + decay);
    } catch { /* noop */ }

    const stopAt = (at: number) => {
      try { source.stop(at); } catch { /* noop */ }
    };
    try {
      if (s.loop) source.start(when, startSec);
      else source.start(when, startSec, Math.max(0.01, endSec - startSec));
    } catch { /* noop */ }

    if (!s.oneShot) {
      const noteSeconds = Math.max(0.01, durationSeconds(duration, 60));
      const rel = when + noteSeconds;
      const valueAtRel = envelopeValueAt(noteSeconds, peak, env);
      try {
        noteGain.gain.cancelScheduledValues(rel);
        noteGain.gain.setValueAtTime(valueAtRel, rel);
        noteGain.gain.linearRampToValueAtTime(0, rel + release);
      } catch { /* noop */ }
      if (s.loop) stopAt(rel + release + 0.02);
      else {
        try { source.stop(rel + release + 0.02); } catch { /* ignore if already ended */ }
      }
    } else if (s.loop) {
      stopAt(when + Math.max(0.01, durationSeconds(duration, 60)) + release + 0.02);
    }
  }

  triggerAttack(note: string, time?: number, velocity = 0.8) {
    this.triggerAttackRelease(note, 1000, time, velocity);
  }

  triggerRelease(_note: string, _time?: number) {
    /* one-shot offline sampler does not model held release */
  }

  releaseAll(_time?: number) {}

  get volume() {
    return this.output.volume;
  }

  connect(destination: Tone.InputNode) {
    return this.output.connect(destination, this);
  }

  toDestination() {
    return this.output.toDestination(this);
  }

  setEnvelope(env: EnvConfig) {
    this.settings.env = safeEnv(env);
  }

  supportsLiveParam(key: string) {
    return key !== 'reverse';
  }

  setParam(key: string, value: ParamValue) {
    const numeric = Number(value);
    const s = this.settings;
    switch (key) {
      case 'rootMidi': if (Number.isFinite(numeric)) s.rootMidi = Math.round(clampNumber(numeric, 24, 96)); return;
      case 'tune': if (Number.isFinite(numeric)) s.tune = Math.round(clampNumber(numeric, -24, 24)); return;
      case 'pitchTrack': s.pitchTrack = value === true || value === 'true' || value === 1; return;
      case 'start': if (Number.isFinite(numeric)) s.start = clampNumber(numeric, 0, 0.99); return;
      case 'end': if (Number.isFinite(numeric)) s.end = clampNumber(numeric, 0.01, 1); return;
      case 'loop': s.loop = value === true || value === 'true' || value === 1; return;
      case 'loopStart': if (Number.isFinite(numeric)) s.loopStart = clampNumber(numeric, 0, 0.99); return;
      case 'loopEnd': if (Number.isFinite(numeric)) s.loopEnd = clampNumber(numeric, 0.01, 1); return;
      case 'oneShot': s.oneShot = value === true || value === 'true' || value === 1; return;
      case 'cutoff': if (Number.isFinite(numeric)) { s.cutoff = clampNumber(numeric, 20, 18000); for (const filter of this.filters) filter.frequency.value = s.cutoff; } return;
      case 'q': if (Number.isFinite(numeric)) { s.q = Math.max(0, numeric); for (const filter of this.filters) filter.Q.value = s.q; } return;
      case 'level': if (Number.isFinite(numeric)) { s.level = clampNumber(numeric, 0, 1); this.output.setLevel(s.level); } return;
      case 'pan': if (Number.isFinite(numeric)) { s.pan = clampNumber(numeric, -1, 1); if (this.panner?.pan) this.panner.pan.value = s.pan; } return;
      default: return;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const node of [this.sum, ...this.filters, this.panner, ...this.sources]) {
      try { node.disconnect(); } catch { /* noop */ }
    }
    this.sources = [];
    this.output.dispose();
  }
}

export function buildOfflineSampler(settings: OfflineSamplerSettingsInput, sampleKey: string, ctx?: PluginContext): InstrumentInstance | null {
  const buffer = getOfflineSampleBuffer(sampleKey);
  if (!buffer) return null;
  void ctx;
  return new OfflineSampler(settings, buffer);
}
