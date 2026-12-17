import * as Tone from 'tone';
import type { EnvConfig } from '../../../store/dawStore';
import { resolveParams } from '../params';
import type { InstrumentInstance, InstrumentPlugin, ParamSpec, ParamValue, ParamValues, PluginContext } from '../types';
import { getOfflineSampleBuffer } from '../offlineContext';
import { buildOfflineSampler } from './offline';

const DEFAULT_ENV: EnvConfig = { attack: 0.005, decay: 0.2, sustain: 1, release: 0.2 };

export const samplerParams: ParamSpec[] = [
  { key: 'rootMidi', label: 'Root Note (MIDI)', type: 'int', min: 24, max: 96, step: 1, default: 60, group: 'Pitch' },
  { key: 'tune', label: 'Tune', type: 'int', min: -24, max: 24, step: 1, default: 0, unit: 'st', group: 'Pitch' },
  { key: 'pitchTrack', label: 'Key Tracking', type: 'bool', default: true, group: 'Pitch' },
  { key: 'start', label: 'Sample Start', type: 'float', min: 0, max: 0.99, step: 0.01, default: 0, group: 'Region' },
  { key: 'end', label: 'Sample End', type: 'float', min: 0.01, max: 1, step: 0.01, default: 1, group: 'Region' },
  { key: 'loop', label: 'Loop', type: 'bool', default: false, group: 'Region' },
  { key: 'loopStart', label: 'Loop Start', type: 'float', min: 0, max: 0.99, step: 0.01, default: 0, group: 'Region' },
  { key: 'loopEnd', label: 'Loop End', type: 'float', min: 0.01, max: 1, step: 0.01, default: 1, group: 'Region' },
  { key: 'reverse', label: 'Reverse', type: 'bool', default: false, group: 'Region' },
  { key: 'oneShot', label: 'One-Shot', type: 'bool', default: false, group: 'Playback' },
  { key: 'cutoff', label: 'Cutoff', type: 'float', min: 20, max: 18000, default: 18000, unit: 'Hz', taper: 'log', group: 'Filter' },
  { key: 'q', label: 'Resonance', type: 'float', min: 0, max: 20, step: 0.1, default: 0.7, group: 'Filter' },
  { key: 'level', label: 'Level', type: 'float', min: 0, max: 1, step: 0.01, default: 0.8, group: 'Output' },
  { key: 'pan', label: 'Pan', type: 'float', min: -1, max: 1, step: 0.01, default: 0, group: 'Output' },
];

interface SamplerSettings {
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

const num = (value: unknown, fallback = 0) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const bool = (value: unknown) => value === true || value === 'true' || value === 1;
const gainDb = (value: number) => {
  const linear = clamp(value, 0, 4);
  return linear <= 0 ? -Infinity : 20 * Math.log10(linear);
};

function toSettings(resolved: ParamValues, env: EnvConfig): SamplerSettings {
  return {
    rootMidi: Math.round(clamp(num(resolved.rootMidi, 60), 24, 96)),
    tune: Math.round(clamp(num(resolved.tune), -24, 24)),
    pitchTrack: bool(resolved.pitchTrack),
    start: clamp(num(resolved.start), 0, 0.99),
    end: clamp(num(resolved.end, 1), 0.01, 1),
    loop: bool(resolved.loop),
    loopStart: clamp(num(resolved.loopStart), 0, 0.99),
    loopEnd: clamp(num(resolved.loopEnd, 1), 0.01, 1),
    reverse: bool(resolved.reverse),
    oneShot: bool(resolved.oneShot),
    cutoff: clamp(num(resolved.cutoff, 18000), 20, 18000),
    q: Math.max(0, num(resolved.q, 0.7)),
    level: clamp(num(resolved.level, 0.8), 0, 1),
    pan: clamp(num(resolved.pan), -1, 1),
    env: { ...env },
  };
}

function midiOf(note: string): number {
  try {
    return Tone.Frequency(note).toMidi();
  } catch {
    return 60;
  }
}

interface SamplerVoice {
  player: Tone.Player;
  gain: Tone.Gain;
  note: string | null;
  token: number;
  busy: boolean;
}

interface PendingTrigger {
  kind: 'attack' | 'release' | 'oneShot';
  note: string;
  time?: number;
  velocity: number;
  duration?: number | string;
}

export class SamplerInstrument implements InstrumentInstance {
  private settings: SamplerSettings;
  readonly ready: Promise<void>;
  private out: Tone.Volume;
  private panner: Tone.Panner;
  private filter: Tone.Filter;
  private directBuffer: Tone.ToneAudioBuffer | null = null;
  private playBuffer: Tone.ToneAudioBuffer | null = null;
  private voices: SamplerVoice[] = [];
  private held = new Map<string, SamplerVoice>();
  private pending: PendingTrigger[] = [];
  private maxVoices = 8;
  private serial = 0;
  private disposed = false;
  private hasSample = false;

  constructor(track: { instrumentParams?: Record<string, string | number | boolean>; env?: EnvConfig }, params: ParamValues, _ctx: PluginContext) {
    this.settings = toSettings(params, track.env ?? DEFAULT_ENV);
    const s = this.settings;
    this.out = new Tone.Volume(gainDb(s.level));
    this.panner = new Tone.Panner(s.pan);
    this.filter = new Tone.Filter({ type: 'lowpass', frequency: s.cutoff, rolloff: -24, Q: s.q });
    this.filter.chain(this.panner, this.out);

    const dataUrl = typeof track.instrumentParams?.sampleData === 'string' ? track.instrumentParams.sampleData : '';
    if (dataUrl) {
      this.ready = this.loadSample(dataUrl);
    } else {
      this.ready = Promise.resolve();
    }
  }

  private async loadSample(dataUrl: string): Promise<void> {
    try {
      const loaded = await Tone.ToneAudioBuffer.fromUrl(dataUrl);
      if (this.disposed) return;
      const audio = loaded.get();
      this.directBuffer = new Tone.ToneAudioBuffer(audio);
      if (this.settings.reverse) {
        const reversed = this.reverseAudioBuffer(audio);
        this.playBuffer = reversed ? new Tone.ToneAudioBuffer(reversed) : this.directBuffer;
      } else {
        this.playBuffer = this.directBuffer;
      }
      this.hasSample = true;
    } catch {
      this.hasSample = false;
    }
    if (this.disposed) return;
    const queued = this.pending;
    this.pending = [];
    for (const item of queued) {
      if (item.kind === 'attack') this.triggerAttack(item.note, item.time, item.velocity);
      else if (item.kind === 'release') this.triggerRelease(item.note, item.time);
      else this.triggerAttackRelease(item.note, item.duration ?? 0.25, item.time, item.velocity);
    }
  }

  private reverseAudioBuffer(source: AudioBuffer): AudioBuffer | null {
    try {
      const reversed = new AudioBuffer({
        numberOfChannels: source.numberOfChannels,
        length: source.length,
        sampleRate: source.sampleRate,
      });
      for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
        const data = source.getChannelData(channel);
        const copy = new Float32Array(data.length);
        for (let i = 0; i < data.length; i += 1) copy[i] = data[data.length - 1 - i];
        reversed.copyToChannel(copy, channel);
      }
      return reversed;
    } catch {
      return null;
    }
  }

  get volume() {
    return this.out.volume;
  }

  private ensureVoice(): SamplerVoice | null {
    if (!this.playBuffer) return null;
    const free = this.voices.find(voice => !voice.busy && voice.token >= 0);
    if (free) return free;
    if (this.voices.length < this.maxVoices) {
      const player = new Tone.Player(this.playBuffer);
      const gain = new Tone.Gain(0);
      player.chain(gain, this.filter);
      const voice: SamplerVoice = { player, gain, note: null, token: 0, busy: false };
      player.onstop = () => {
        if (voice.token === 0) return;
        voice.busy = false;
        if (voice.note && this.held.get(voice.note) === voice) this.held.delete(voice.note);
        voice.note = null;
      };
      this.voices.push(voice);
      return voice;
    }
    const stolen = this.voices.reduce((oldest, candidate) => candidate.token < oldest.token ? candidate : oldest, this.voices[0]);
    try { stolen.player.stop(); } catch { /* already stopped */ }
    if (stolen.note && this.held.get(stolen.note) === stolen) this.held.delete(stolen.note);
    stolen.busy = false;
    stolen.note = null;
    return stolen;
  }

  private rateFor(note: string): number {
    const s = this.settings;
    const semitones = (s.pitchTrack ? midiOf(note) - s.rootMidi : 0) + s.tune;
    return Math.pow(2, semitones / 12);
  }

  private applyLoop(voice: SamplerVoice, duration: number) {
    const s = this.settings;
    const startSec = clamp(s.start, 0, 0.99) * duration;
    const endSec = Math.max(startSec + 0.01, clamp(s.end, 0.01, 1) * duration);
    let loopStartSec = clamp(s.loopStart, 0, 1) * duration;
    let loopEndSec = clamp(s.loopEnd, 0, 1) * duration;
    loopStartSec = clamp(loopStartSec, startSec, Math.max(startSec, endSec - 0.02));
    loopEndSec = clamp(loopEndSec, loopStartSec + 0.02, endSec);
    if (loopEndSec <= loopStartSec) loopEndSec = Math.min(duration, loopStartSec + 0.05);
    voice.player.loop = s.loop;
    voice.player.loopStart = Math.min(duration, Math.max(0, loopStartSec));
    voice.player.loopEnd = Math.min(duration, Math.max(0.01, loopEndSec));
    return { startSec, endSec };
  }

  private startVoice(voice: SamplerVoice, note: string, time: number | undefined, velocity: number) {
    if (!this.playBuffer) return;
    const s = this.settings;
    const bufferSeconds = this.playBuffer.duration;
    if (!(bufferSeconds > 0)) return;
    const when = time ?? Tone.now();
    const { startSec, endSec } = this.applyLoop(voice, bufferSeconds);
    const rate = this.rateFor(note);

    try { voice.player.stop(when); } catch { /* not started */ }
    try { voice.player.playbackRate = rate; } catch { /* unsupported */ }

    const peak = clamp(velocity, 0.001, 1);
    const env = s.env;
    const attack = Math.max(0.001, env.attack);
    const decay = Math.max(0.001, env.decay);
    const sustain = clamp(env.sustain, 0, 1);
    try {
      voice.gain.gain.cancelScheduledValues(when);
      voice.gain.gain.setValueAtTime(0, when);
      voice.gain.gain.linearRampToValueAtTime(peak, when + attack);
      voice.gain.gain.linearRampToValueAtTime(peak * sustain, when + attack + decay);
    } catch { /* envelope optional */ }

    voice.token = ++this.serial;
    voice.note = note;
    voice.busy = true;

    try {
      if (s.loop) {
        voice.player.start(when, startSec);
      } else {
        voice.player.start(when, startSec, Math.max(0.01, endSec - startSec));
      }
    } catch { /* player start can fail when retriggering quickly */ }

    if (!s.oneShot) this.held.set(note, voice);
  }

  triggerAttack(note: string, time?: number, velocity = 0.8) {
    if (!this.hasSample || !this.playBuffer) {
      this.pending.push({ kind: 'attack', note, time, velocity });
      return;
    }
    const existing = this.held.get(note);
    const voice = existing ?? this.ensureVoice();
    if (!voice) return;
    this.startVoice(voice, note, time, velocity);
  }

  triggerRelease(note: string, time?: number) {
    if (!this.hasSample) {
      this.pending.push({ kind: 'release', note, time, velocity: 0 });
      return;
    }
    const voice = this.held.get(note);
    if (!voice) return;
    this.held.delete(note);
    this.releaseVoice(voice, time);
  }

  private releaseVoice(voice: SamplerVoice, time?: number) {
    const s = this.settings;
    const when = time ?? Tone.now();
    const release = Math.max(0.01, s.env.release);
    try {
      voice.gain.gain.cancelScheduledValues(when);
      voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value || 0.5), when);
      voice.gain.gain.linearRampToValueAtTime(0, when + release);
    } catch { /* envelope optional */ }
    try { voice.player.stop(when + release + 0.02); } catch { /* already stopped */ }
    voice.note = null;
    voice.busy = true;
    // in case onstop never fires (e.g. mocked/offline quirks), free the voice
    try {
      const context = Tone.getContext() as unknown as { setTimeout?: (cb: () => void, delay: number) => unknown };
      context.setTimeout?.(() => {
        if (this.disposed) return;
        if (voice.player.state !== 'started') {
          voice.busy = false;
          voice.token += 1;
        }
      }, release + 0.1);
    } catch { /* noop */ }
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity = 0.8) {
    if (!this.hasSample) {
      this.pending.push({ kind: 'oneShot', note, time, velocity, duration });
      return;
    }
    this.triggerAttack(note, time, velocity);
    if (this.settings.oneShot) return;
    const when = time ?? Tone.now();
    let seconds: number;
    if (typeof duration === 'number') seconds = duration;
    else {
      try { seconds = Tone.Time(duration).toSeconds(); } catch { seconds = 0.25; }
    }
    this.triggerRelease(note, when + Math.max(0.01, seconds));
  }

  releaseAll(time?: number) {
    for (const note of [...this.held.keys()]) this.triggerRelease(note, time);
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
    this.settings.env = { ...env };
  }

  supportsLiveParam(key: string) {
    return key !== 'reverse';
  }

  setParam(key: string, value: ParamValue) {
    const s = this.settings;
    const numeric = num(value, NaN);
    switch (key) {
      case 'rootMidi':
        if (Number.isFinite(numeric)) s.rootMidi = Math.round(clamp(numeric, 24, 96));
        return;
      case 'tune':
        if (Number.isFinite(numeric)) s.tune = Math.round(clamp(numeric, -24, 24));
        return;
      case 'pitchTrack':
        s.pitchTrack = bool(value);
        return;
      case 'start':
        if (Number.isFinite(numeric)) s.start = clamp(numeric, 0, 0.99);
        return;
      case 'end':
        if (Number.isFinite(numeric)) s.end = clamp(numeric, 0.01, 1);
        return;
      case 'loop':
        s.loop = bool(value);
        for (const voice of this.voices) {
          try { voice.player.loop = s.loop; } catch { /* noop */ }
        }
        return;
      case 'loopStart':
        if (Number.isFinite(numeric)) { s.loopStart = clamp(numeric, 0, 0.99); this.refreshLoops(); }
        return;
      case 'loopEnd':
        if (Number.isFinite(numeric)) { s.loopEnd = clamp(numeric, 0.01, 1); this.refreshLoops(); }
        return;
      case 'oneShot':
        s.oneShot = bool(value);
        return;
      case 'cutoff':
        if (Number.isFinite(numeric)) { s.cutoff = clamp(numeric, 20, 18000); this.filter.frequency.value = s.cutoff; }
        return;
      case 'q':
        if (Number.isFinite(numeric)) { s.q = Math.max(0, numeric); this.filter.Q.value = s.q; }
        return;
      case 'level':
        if (Number.isFinite(numeric)) { s.level = clamp(numeric, 0, 1); this.out.volume.value = gainDb(s.level); }
        return;
      case 'pan':
        if (Number.isFinite(numeric)) { s.pan = clamp(numeric, -1, 1); this.panner.pan.value = s.pan; }
        return;
      default:
        return;
    }
  }

  private refreshLoops() {
    if (!this.playBuffer) return;
    const duration = this.playBuffer.duration;
    for (const voice of this.voices) this.applyLoop(voice, duration);
  }

  dispose() {
    this.disposed = true;
    this.pending = [];
    for (const voice of this.voices) {
      try { voice.player.stop(); } catch { /* noop */ }
      try { voice.player.dispose(); } catch { /* noop */ }
      try { voice.gain.dispose(); } catch { /* noop */ }
    }
    this.voices = [];
    this.held.clear();
    for (const node of [this.filter, this.panner, this.out]) {
      try { node.dispose(); } catch { /* already disposed */ }
    }
  }
}

export const sampler: InstrumentPlugin = {
  id: 'sampler',
  name: 'Sampler',
  category: 'sampler',
  version: 1,
  params: samplerParams,
  create: (track, ctx) => {
    const resolved = resolveParams(samplerParams, track.instrumentParams);
    const dataUrl = typeof track.instrumentParams?.sampleData === 'string' ? track.instrumentParams.sampleData : '';
    if (ctx.isOffline && dataUrl && getOfflineSampleBuffer(dataUrl)) {
      const env = track.env ?? DEFAULT_ENV;
      const offline = buildOfflineSampler(toSettings(resolved, env), dataUrl, ctx);
      if (offline) return offline;
    }
    return new SamplerInstrument(track, resolved, ctx);
  },
};
