import * as Tone from 'tone';
import type { AutomationTarget, Bus, EffectInstanceData, Track } from '../store/dawStore';
import { MASTER_BUS_ID } from '../store/dawStore';
import { getEffectPlugin } from './plugins/registry';
import { resolveParams } from './plugins/params';
import type { EffectInstance, PluginContext } from './plugins/types';
import { createBusMixSettings, createTrackMixSettings, levelToDb, resolveAudibility, resolveRouting } from './mixSettings';
import { NativeOfflineMixer } from './offlineMixer';
import { RAW_OFFLINE_EFFECT_IDS } from './plugins/effects/offline';
import { getVisualPlugin } from './visualPlugins';

export interface MixerState {
  tracks: Track[];
  buses: Bus[];
  masterInserts: EffectInstanceData[];
}

// Tone's Limiter/Compressor use a soft knee and let dense, hot sums overshoot
// 0 dBFS. A tanh soft-clipper is the final brickwall: WaveShaper clamps its input
// to [-1,1] and tanh(2x) peaks at ~0.964, so the master can never hard-clip.
const SOFT_CLIP_CURVE = (() => {
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(2 * x);
  }
  return curve;
})();

interface InsertChain {
  input: Tone.Gain;
  output: Tone.Gain;
  ready: Promise<void>;
  structureSig: string;
  apply: (fx: EffectInstanceData[]) => void;
  setParamAtTime: (effectId: string, key: string, value: number, time: number, rampSeconds: number) => void;
  dispose: () => void;
}

const structureSignature = (fx: EffectInstanceData[]) =>
  JSON.stringify(
    fx
      .filter(effect => !getVisualPlugin(effect.pluginId))
      .map(effect => [effect.id, effect.pluginId]),
  );

const supportsNativeOfflineMixer = (state: MixerState) => {
  const allEffects = [
    ...state.tracks.flatMap(track => track.insertEffects ?? []),
    ...state.buses.flatMap(bus => bus.insertEffects ?? []),
    ...state.masterInserts,
  ];
  return allEffects.every(effect => effect.bypass
    || !!getVisualPlugin(effect.pluginId)
    || (RAW_OFFLINE_EFFECT_IDS.has(effect.pluginId) && !!getEffectPlugin(effect.pluginId)));
};

// Sync insert rack: input Gain -> effect chain -> output Gain. Unknown plugins are
// dropped here (not at validation) so a missing third-party plugin never throws.
export function buildInsertChain(fx: EffectInstanceData[], ctx: PluginContext): InsertChain {
  const input = new Tone.Gain(1);
  const output = new Tone.Gain(1);
  const instances = new Map<string, EffectInstance>();
  const appliedParams = new Map<string, Record<string, unknown>>();
  const readies: Promise<void>[] = [];
  let cursor: Tone.ToneAudioNode = input;

  for (const effect of fx) {
    const plugin = getEffectPlugin(effect.pluginId);
    if (!plugin) continue;
    const resolved = resolveParams(plugin.params, effect.params);
    const instance = plugin.create(ctx, resolved);
    for (const [key, value] of Object.entries(resolved)) instance.setParam(key, value);
    instance.setBypass(effect.bypass);
    cursor.connect(instance.input as Tone.ToneAudioNode);
    cursor = instance.output as Tone.ToneAudioNode;
    instances.set(effect.id, instance);
    appliedParams.set(effect.id, { ...resolved });
    if (instance.ready) readies.push(instance.ready);
  }
  cursor.connect(output);

  return {
    input,
    output,
    ready: Promise.all(readies).then(() => undefined),
    structureSig: structureSignature(fx),
    setParamAtTime: (effectId, key, value, time, rampSeconds) => {
      instances.get(effectId)?.setParamAtTime?.(key, value, time, rampSeconds);
    },
    apply: (next) => {
      for (const effect of next) {
        const instance = instances.get(effect.id);
        const plugin = getEffectPlugin(effect.pluginId);
        if (!instance || !plugin) continue;
        const resolved = resolveParams(plugin.params, effect.params);
        const previous = appliedParams.get(effect.id);
        for (const [key, value] of Object.entries(resolved)) {
          if (previous && previous[key] === value) continue;
          instance.setParam(key, value);
        }
        appliedParams.set(effect.id, { ...resolved });
        instance.setBypass(effect.bypass);
      }
    },
    dispose: () => {
      for (const instance of instances.values()) instance.dispose();
      input.dispose();
      output.dispose();
    },
  };
}

interface SendTap {
  gain: Tone.Gain;
  source: Tone.ToneAudioNode;
  target: Tone.ToneAudioNode;
  pre: boolean;
  busId: string;
}

export type StripAnalyserKind = 'fft' | 'waveform';

interface StripAnalysers {
  fft?: Tone.Analyser;
  waveform?: Tone.Analyser;
}

interface TrackStrip {
  input: Tone.Gain;
  channel: Tone.Channel;
  meter?: Tone.Meter;
  analysers: StripAnalysers;
  inserts: InsertChain;
  sends: Map<string, SendTap>;
  outputId: string;
  outputNode: Tone.ToneAudioNode | null;
  sendSig: string;
}

interface BusStrip {
  input: Tone.Gain;
  channel: Tone.Channel;
  meter?: Tone.Meter;
  analysers: StripAnalysers;
  inserts: InsertChain;
  outputId: string;
  outputNode: Tone.ToneAudioNode | null;
}

interface MasterStrip {
  input: Tone.Gain;
  inserts: InsertChain;
  fader: Tone.Gain;
  metronome: Tone.Gain;
  compressor: Tone.Compressor;
  limiter: Tone.Limiter;
  headroom: Tone.Gain;
  softClip: Tone.WaveShaper;
  meter?: Tone.Meter;
  analysers: StripAnalysers;
}

// One mixing graph shared by the live engine and the offline renderer so topology
// and parameters are identical (spec §7.2). Builders are synchronous; ready
// aggregates reverb IR generation for the offline renderer to await before start.
export class MixerGraph {
  private tracks = new Map<string, TrackStrip>();
  private buses = new Map<string, BusStrip>();
  private master: MasterStrip | null = null;
  private audibleTracks = new Map<string, boolean>();
  private audibleBuses = new Map<string, boolean>();
  private scheduledValues = new Map<string, number>();
  private scheduledEnds = new Map<string, number>();
  private readonly dest: Tone.ToneAudioNode;
  private readonly ctx: PluginContext;
  private native: NativeOfflineMixer | null = null;

  constructor(dest: Tone.ToneAudioNode, ctx: PluginContext) {
    this.dest = dest;
    this.ctx = ctx;
  }

  // Offline renders only need audio: analyser meters add a node per strip and
  // dominate render time, so they are omitted when metering is not observed.
  private createMeter(): Tone.Meter | undefined {
    return this.ctx.isOffline ? undefined : new Tone.Meter({ channelCount: 2 });
  }

  private outputTap(strip: TrackStrip | BusStrip): Tone.ToneAudioNode {
    return strip.meter ?? strip.channel;
  }

  private attachAnalyser(
    strip: { analysers: StripAnalysers },
    kind: StripAnalyserKind,
    source: Tone.ToneAudioNode,
  ): Tone.Analyser | undefined {
    if (this.ctx.isOffline) return undefined;
    const existing = strip.analysers[kind];
    if (existing && !existing.disposed) return existing;
    const analyser = new Tone.Analyser({
      type: kind,
      size: 2048,
      channels: 2,
      smoothing: kind === 'fft' ? 0.72 : 0.4,
    });
    source.connect(analyser);
    strip.analysers[kind] = analyser;
    return analyser;
  }

  private disposeAnalysers(analysers: StripAnalysers) {
    analysers.fft?.dispose();
    analysers.waveform?.dispose();
    analysers.fft = undefined;
    analysers.waveform = undefined;
  }

  private inputOf(id: string): Tone.ToneAudioNode {
    if (id === MASTER_BUS_ID) return this.master!.input;
    return this.buses.get(id)?.input ?? this.master!.input;
  }

  private ensureMaster(masterInserts: EffectInstanceData[]) {
    if (!this.master) {
      const input = new Tone.Gain(1);
      const inserts = buildInsertChain(masterInserts, this.ctx);
      // Master fader sits before the compressor/limiter so dynamics hear the
      // post-fader signal; the metronome bypasses the fader but still enters the
      // master dynamics chain, keeping clicks audible at any master level.
      const fader = new Tone.Gain(1);
      const metronome = new Tone.Gain(1);
      // Glue compressor catches summed-bus peaks the -1dB limiter (3ms attack)
      // would miss; headroom keeps the master from clipping.
      const compressor = new Tone.Compressor({ threshold: -18, ratio: 4, attack: 0.003, release: 0.25 });
      const limiter = new Tone.Limiter(-1);
      const headroom = new Tone.Gain(0.7);
      const softClip = new Tone.WaveShaper(SOFT_CLIP_CURVE);
      const meter = this.createMeter();
      input.connect(inserts.input);
      inserts.output.connect(fader);
      fader.connect(compressor);
      metronome.connect(compressor);
      compressor.connect(limiter);
      limiter.connect(headroom);
      headroom.connect(softClip);
      softClip.connect(this.dest);
      if (meter) softClip.connect(meter);
      this.master = { input, inserts, fader, metronome, compressor, limiter, headroom, softClip, meter, analysers: {} };
    } else if (this.master.inserts.structureSig !== structureSignature(masterInserts)) {
      this.master.inserts.dispose();
      this.master.input.disconnect();
      const inserts = buildInsertChain(masterInserts, this.ctx);
      this.master.input.connect(inserts.input);
      inserts.output.connect(this.master.fader);
      this.master.inserts = inserts;
    } else {
      this.master.inserts.apply(masterInserts);
    }
  }

  private ensureBus(bus: Bus) {
    let strip = this.buses.get(bus.id);
    if (!strip) {
      const input = new Tone.Gain(1);
      const channel = new Tone.Channel({ channelCount: 2 });
      channel.solo = true;
      const meter = this.createMeter();
      const inserts = buildInsertChain(bus.insertEffects, this.ctx);
      input.connect(inserts.input);
      inserts.output.connect(channel);
      if (meter) channel.connect(meter);
      strip = { input, channel, meter, analysers: {}, inserts, outputId: '', outputNode: null };
      this.buses.set(bus.id, strip);
    } else if (strip.inserts.structureSig !== structureSignature(bus.insertEffects)) {
      strip.inserts.dispose();
      strip.input.disconnect();
      strip.inserts = buildInsertChain(bus.insertEffects, this.ctx);
      strip.input.connect(strip.inserts.input);
      strip.inserts.output.connect(strip.channel);
    } else {
      strip.inserts.apply(bus.insertEffects);
    }
    return strip;
  }

  private ensureTrack(track: Track) {
    let strip = this.tracks.get(track.id);
    const fx = track.insertEffects ?? [];
    if (!strip) {
      const input = new Tone.Gain(1);
      const channel = new Tone.Channel({ channelCount: 2 });
      channel.solo = true;
      const meter = this.createMeter();
      const inserts = buildInsertChain(fx, this.ctx);
      input.connect(inserts.input);
      inserts.output.connect(channel);
      if (meter) channel.connect(meter);
      strip = { input, channel, meter, analysers: {}, inserts, sends: new Map(), outputId: '', outputNode: null, sendSig: '' };
      this.tracks.set(track.id, strip);
    } else if (strip.inserts.structureSig !== structureSignature(fx)) {
      strip.inserts.dispose();
      strip.input.disconnect();
      strip.inserts = buildInsertChain(fx, this.ctx);
      strip.input.connect(strip.inserts.input);
      strip.inserts.output.connect(strip.channel);
    } else {
      strip.inserts.apply(fx);
    }
    return strip;
  }

  private wireOutput(strip: TrackStrip | BusStrip, outputId: string) {
    const target = this.inputOf(outputId);
    if (strip.outputId === outputId && strip.outputNode === target && !strip.outputNode.disposed) return;
    const tap = this.outputTap(strip);
    if (strip.outputNode && !strip.outputNode.disposed) {
      try { tap.disconnect(strip.outputNode); } catch { /* already disconnected */ }
    }
    tap.connect(target);
    strip.outputId = outputId;
    strip.outputNode = target;
  }

  private clearSends(strip: TrackStrip) {
    for (const tap of strip.sends.values()) {
      tap.source.disconnect(tap.gain);
      tap.gain.disconnect(tap.target);
      tap.gain.dispose();
    }
    strip.sends.clear();
  }

  private reconcileSends(track: Track, strip: TrackStrip, audible: boolean) {
    const legacy: { id: string; busId: string; level: number; preFader: boolean }[] = [];
    if ((track.reverb ?? 0) > 0 && this.buses.has('bus-reverb')) legacy.push({ id: '__reverb', busId: 'bus-reverb', level: track.reverb ?? 0, preFader: false });
    if ((track.delay ?? 0) > 0 && this.buses.has('bus-delay')) legacy.push({ id: '__delay', busId: 'bus-delay', level: track.delay ?? 0, preFader: false });
    const sends = [...(track.sends ?? []), ...legacy];
    const topologySig = JSON.stringify(sends.map(send => [send.id, send.busId, send.preFader, this.buses.has(send.busId)]));
    if (strip.sendSig !== topologySig) {
      this.clearSends(strip);
      for (const send of sends) {
        if (!this.buses.has(send.busId)) continue;
        const gain = new Tone.Gain(0);
        const source: Tone.OutputNode = send.preFader ? strip.input : strip.channel;
        const target = this.inputOf(send.busId);
        source.connect(gain);
        gain.connect(target);
        strip.sends.set(send.id, { gain, source, target, pre: send.preFader, busId: send.busId });
      }
      strip.sendSig = topologySig;
    }
    for (const send of sends) {
      const tap = strip.sends.get(send.id);
      if (!tap) continue;
      // Only the send gain changes on level edits; reuse the existing tap so
      // dragging a send fader does not tear down and reconnect audio nodes.
      const nextGain = send.preFader ? (audible ? send.level : 0) : send.level;
      if (tap.gain.gain.value !== nextGain) tap.gain.gain.value = nextGain;
    }
  }

  sync(state: MixerState) {
    if (this.ctx.isOffline) {
      if (this.native) {
        this.native.dispose();
        this.native = null;
      }
      if (supportsNativeOfflineMixer(state)) {
        const native = new NativeOfflineMixer(this.dest as any, this.ctx);
        native.sync(state);
        this.native = native;
        return;
      }
    } else if (this.native) {
      this.native.dispose();
      this.native = null;
    }
    const { tracks, buses, masterInserts } = state;
    const routing = resolveRouting(tracks, buses);
    const audibility = resolveAudibility(tracks, buses);
    this.audibleTracks.clear();
    this.audibleBuses.clear();
    for (const track of tracks) this.audibleTracks.set(track.id, audibility.get(track.id) ?? true);
    for (const bus of buses) this.audibleBuses.set(bus.id, audibility.get(bus.id) ?? true);
    const trackIds = new Set(tracks.map(track => track.id));
    const busIds = new Set(buses.map(bus => bus.id));

    for (const [id, strip] of this.tracks) {
      if (trackIds.has(id)) continue;
      this.clearSends(strip);
      strip.inserts.dispose();
      strip.input.dispose();
      strip.channel.dispose();
      strip.meter?.dispose();
      this.disposeAnalysers(strip.analysers);
      this.tracks.delete(id);
    }
    for (const [id, strip] of this.buses) {
      if (busIds.has(id)) continue;
      strip.inserts.dispose();
      strip.input.dispose();
      strip.channel.dispose();
      strip.meter?.dispose();
      this.disposeAnalysers(strip.analysers);
      this.buses.delete(id);
    }

    this.ensureMaster(masterInserts);
    for (const bus of buses) this.ensureBus(bus);
    for (const track of tracks) this.ensureTrack(track);

    for (const bus of buses) {
      const strip = this.buses.get(bus.id)!;
      const mix = createBusMixSettings(bus);
      const audible = audibility.get(bus.id) ?? true;
      const nextVolume = audible ? mix.volumeDb : -Infinity;
      if (strip.channel.volume.value !== nextVolume) strip.channel.volume.value = nextVolume;
      if (strip.channel.pan.value !== mix.pan) strip.channel.pan.value = mix.pan;
      this.wireOutput(strip, routing.get(bus.id) ?? MASTER_BUS_ID);
    }
    for (const track of tracks) {
      const strip = this.tracks.get(track.id)!;
      const mix = createTrackMixSettings(track);
      const audible = audibility.get(track.id) ?? true;
      const nextVolume = audible ? mix.volumeDb : -Infinity;
      if (strip.channel.volume.value !== nextVolume) strip.channel.volume.value = nextVolume;
      if (strip.channel.pan.value !== mix.pan) strip.channel.pan.value = mix.pan;
      this.wireOutput(strip, routing.get(track.id) ?? MASTER_BUS_ID);
      this.reconcileSends(track, strip, audible);
    }
  }

  getTrackInput(trackId: string): Tone.InputNode | undefined {
    if (this.native) return this.native.getTrackInput(trackId) as unknown as Tone.InputNode | undefined;
    return this.tracks.get(trackId)?.input;
  }

  getMeter(trackId: string): Tone.Meter | undefined {
    if (this.native) return undefined;
    return this.tracks.get(trackId)?.meter;
  }

  getTrackAnalyser(trackId: string, kind: StripAnalyserKind): Tone.Analyser | undefined {
    if (this.native || this.ctx.isOffline) return undefined;
    const strip = this.tracks.get(trackId);
    if (!strip) return undefined;
    return this.attachAnalyser(strip, kind, this.outputTap(strip));
  }

  getBusAnalyser(busId: string, kind: StripAnalyserKind): Tone.Analyser | undefined {
    if (this.native || this.ctx.isOffline) return undefined;
    const strip = this.buses.get(busId);
    if (!strip) return undefined;
    return this.attachAnalyser(strip, kind, this.outputTap(strip));
  }

  getMasterAnalyser(kind: StripAnalyserKind): Tone.Analyser | undefined {
    if (this.native || this.ctx.isOffline || !this.master) return undefined;
    return this.attachAnalyser(this.master, kind, this.master.softClip);
  }

  getBusMeter(busId: string): Tone.Meter | undefined {
    if (this.native) return undefined;
    return this.buses.get(busId)?.meter;
  }

  get masterMeter(): Tone.Meter | null {
    if (this.native) return null;
    return this.master?.meter ?? null;
  }

  getMetronomeInput(): Tone.InputNode | undefined {
    if (this.native) return this.native.getMetronomeInput() as unknown as Tone.InputNode | undefined;
    return this.master?.metronome;
  }

  setMasterVolume(volume: number) {
    if (this.native) {
      this.native.setMasterVolume(volume);
      return;
    }
    if (this.master) {
      this.master.fader.gain.value = Math.max(0, volume);
    } else {
      (this.dest as unknown as { volume: { value: number } }).volume.value = levelToDb(volume);
    }
  }

  clearAutomationCache() {
    this.native?.clearAutomationCache();
    this.scheduledValues.clear();
    this.scheduledEnds.clear();
  }

  private scheduleParam(key: string, param: { value: number; setValueAtTime(v: number, t: number): unknown; linearRampToValueAtTime(v: number, t: number): unknown }, value: number, time: number, rampSeconds: number) {
    const safe = Number.isFinite(value) ? value : -100;
    const previous = this.scheduledValues.get(key) ?? (Number.isFinite(param.value) ? param.value : safe);
    const lastEnd = this.scheduledEnds.get(key);
    const start = lastEnd !== undefined ? Math.max(time, lastEnd) : time;
    const end = start + Math.max(0.001, rampSeconds);
    param.setValueAtTime(previous, start);
    param.linearRampToValueAtTime(safe, end);
    this.scheduledValues.set(key, safe);
    this.scheduledEnds.set(key, end);
  }

  private ensureLegacySendTap(trackId: string, sendId: string, busId: string) {
    const strip = this.tracks.get(trackId);
    if (!strip || strip.sends.has(sendId) || !this.buses.has(busId)) return undefined;
    const gain = new Tone.Gain(0);
    const source = strip.channel;
    const target = this.inputOf(busId);
    source.connect(gain);
    gain.connect(target);
    strip.sends.set(sendId, { gain, source, target, pre: false, busId });
    return gain;
  }

  // Applies one automation value (already converted to the target's actual
  // domain) using scheduled ramps so live playback and offline rendering share
  // the same smoothing and loop/seek behavior.
  applyAutomationTarget(target: AutomationTarget, value: number, time: number, rampSeconds: number) {
    if (this.native) {
      this.native.applyAutomationTarget(target, value, time, rampSeconds);
      return;
    }
    const key = [target.scope, target.trackId ?? '', target.busId ?? '', target.effectId ?? '', target.sendId ?? '', target.param].join('|');
    if (target.scope === 'master') {
      if (target.param === 'volume' && this.master) {
        this.scheduleParam(key, this.master.fader.gain as unknown as { value: number; setValueAtTime(v: number, t: number): unknown; linearRampToValueAtTime(v: number, t: number): unknown }, Math.max(0, value), time, rampSeconds);
      }
      return;
    }
    if (target.scope === 'track' && target.trackId) {
      const strip = this.tracks.get(target.trackId);
      if (!strip) return;
      if (target.param === 'volume') {
        const audible = this.audibleTracks.get(target.trackId) ?? true;
        const db = audible ? levelToDb(value) : -100;
        this.scheduleParam(key, strip.channel.volume as unknown as { value: number; setValueAtTime(v: number, t: number): unknown; linearRampToValueAtTime(v: number, t: number): unknown }, db, time, rampSeconds);
      } else if (target.param === 'pan') {
        this.scheduleParam(key, strip.channel.pan as unknown as { value: number; setValueAtTime(v: number, t: number): unknown; linearRampToValueAtTime(v: number, t: number): unknown }, value, time, rampSeconds);
      } else if (target.param === 'reverb' || target.param === 'delay') {
        const sendId = target.param === 'reverb' ? '__reverb' : '__delay';
        const busId = target.param === 'reverb' ? 'bus-reverb' : 'bus-delay';
        const tap = strip.sends.get(sendId);
        const gain = tap?.gain ?? this.ensureLegacySendTap(target.trackId, sendId, busId);
        if (gain) this.scheduleParam(key, gain.gain as unknown as { value: number; setValueAtTime(v: number, t: number): unknown; linearRampToValueAtTime(v: number, t: number): unknown }, Math.max(0, value), time, rampSeconds);
      }
      return;
    }
    if (target.scope === 'bus' && target.busId) {
      const strip = this.buses.get(target.busId);
      if (!strip) return;
      if (target.param === 'volume') {
        const audible = this.audibleBuses.get(target.busId) ?? true;
        const db = audible ? levelToDb(value) : -100;
        this.scheduleParam(key, strip.channel.volume as unknown as { value: number; setValueAtTime(v: number, t: number): unknown; linearRampToValueAtTime(v: number, t: number): unknown }, db, time, rampSeconds);
      } else if (target.param === 'pan') {
        this.scheduleParam(key, strip.channel.pan as unknown as { value: number; setValueAtTime(v: number, t: number): unknown; linearRampToValueAtTime(v: number, t: number): unknown }, value, time, rampSeconds);
      }
      return;
    }
    if (target.scope === 'send' && target.trackId && target.sendId) {
      const strip = this.tracks.get(target.trackId);
      const tap = strip?.sends.get(target.sendId);
      if (tap) {
        const gainValue = tap.pre ? ((this.audibleTracks.get(target.trackId) ?? true) ? value : 0) : value;
        this.scheduleParam(key, tap.gain.gain as unknown as { value: number; setValueAtTime(v: number, t: number): unknown; linearRampToValueAtTime(v: number, t: number): unknown }, gainValue, time, rampSeconds);
      }
      return;
    }
    if (target.scope === 'insert' && target.effectId) {
      if (target.trackId) this.tracks.get(target.trackId)?.inserts.setParamAtTime(target.effectId, target.param, value, time, rampSeconds);
      else if (target.busId) this.buses.get(target.busId)?.inserts.setParamAtTime(target.effectId, target.param, value, time, rampSeconds);
      else this.master?.inserts.setParamAtTime(target.effectId, target.param, value, time, rampSeconds);
    }
  }

  ready(): Promise<void> {
    if (this.native) return this.native.ready();
    const readies: Promise<void>[] = [];
    if (this.master) readies.push(this.master.inserts.ready);
    for (const strip of this.tracks.values()) readies.push(strip.inserts.ready);
    for (const strip of this.buses.values()) readies.push(strip.inserts.ready);
    return Promise.all(readies).then(() => undefined);
  }

  dispose() {
    if (this.native) {
      this.native.dispose();
      this.native = null;
    }
    for (const strip of this.tracks.values()) {
      this.clearSends(strip);
      strip.inserts.dispose();
      strip.input.dispose();
      strip.channel.dispose();
      strip.meter?.dispose();
      this.disposeAnalysers(strip.analysers);
    }
    for (const strip of this.buses.values()) {
      strip.inserts.dispose();
      strip.input.dispose();
      strip.channel.dispose();
      strip.meter?.dispose();
      this.disposeAnalysers(strip.analysers);
    }
    if (this.master) {
      this.master.inserts.dispose();
      this.master.input.dispose();
      this.master.fader.dispose();
      this.master.metronome.dispose();
      this.master.compressor.dispose();
      this.master.limiter.dispose();
      this.master.headroom.dispose();
      this.master.softClip.dispose();
      this.master.meter?.dispose();
      this.disposeAnalysers(this.master.analysers);
    }
    this.tracks.clear();
    this.buses.clear();
    this.master = null;
  }
}