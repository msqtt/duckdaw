import type * as Tone from 'tone';
import type { EnvConfig, Track } from '../../store/dawStore';

export type ParamType = 'float' | 'int' | 'enum' | 'bool';
export type ParamTaper = 'linear' | 'log';
export type ParamValue = number | string | boolean;
export type ParamValues = Record<string, ParamValue>;

export interface ParamOption {
  value: string | number;
  label: string;
}

// Declarative parameter description. The registry-driven UI (ParamControl) and
// the engine both read this, so a third-party plugin gets a parameter editor for
// free just by describing its params.
export interface ParamSpec {
  key: string;
  label: string;
  type: ParamType;
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  options?: ParamOption[];
  unit?: string;
  group?: string;
  taper?: ParamTaper;
  // Numeric specs (float/int with min/max) are automatable by default; set to
  // false only for parameters that make no sense to schedule (e.g. seed values).
  automatable?: boolean;
}

// Passed to every plugin factory so the same code builds identically under the
// live context and Tone.Offline (spec §7.2 parity).
export interface PluginContext {
  sampleRate: number;
  bpm: number;
  isOffline: boolean;
}

export type InstrumentTrack = Pick<Track, 'instrument' | 'env' | 'instrumentParams'>;

// The playable voice contract. Matches the legacy Instrument interface so the
// live engine and offline renderer keep their call sites unchanged.
export interface InstrumentInstance {
  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity?: number): void;
  triggerAttack?(note: string, time?: number, velocity?: number): void;
  triggerRelease?(note: string, time?: number): void;
  releaseAll?(time?: number): void;
  connect(destination: Tone.InputNode): this;
  toDestination(): this;
  readonly volume: Tone.Param<'decibels'>;
  // Optional async initialization (e.g. decoding sampler audio). Offline rendering awaits this before scheduling notes.
  ready?: Promise<void>;
  dispose(): void;
  setEnvelope?(env: EnvConfig): void;
  setParam?(key: string, value: ParamValue): void;
  supportsLiveParam?(key: string): boolean;
}

export interface InstrumentPlugin {
  id: string;
  name: string;
  category: string;
  version: number;
  params: ParamSpec[];
  // Melodic instruments inherit the canonical amp-envelope contract (track.env
  // + env.* automation targets) unless they opt out (e.g. DrumKit).
  supportsEnvelope?: boolean;
  create(track: InstrumentTrack, ctx: PluginContext): InstrumentInstance;
}

// A mixing effect: a node with a stable input/output pair so it can be chained
// in an insert rack. bypass must keep reverb/delay tails ringing (disconnect the
// input, not the output).
export interface EffectInstance {
  input: Tone.InputNode;
  output: Tone.OutputNode;
  setParam(key: string, value: ParamValue): void;
  setParamAtTime?(key: string, value: ParamValue, time: number, rampSeconds: number): void;
  setBypass(on: boolean): void;
  dispose(): void;
  ready?: Promise<void>;
}

export interface EffectPlugin {
  id: string;
  name: string;
  category: string;
  version: number;
  params: ParamSpec[];
  // Initial params are passed so factories can build nodes once with the final
  // values instead of triggering expensive setups with defaults then changing.
  create(ctx: PluginContext, initialParams?: ParamValues): EffectInstance;
}