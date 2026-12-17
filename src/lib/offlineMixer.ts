import * as Tone from 'tone';
import type { AutomationTarget, Bus, EffectInstanceData, Track } from '../store/dawStore';
import { MASTER_BUS_ID } from '../store/dawStore';
import { getEffectPlugin } from './plugins/registry';
import { resolveParams } from './plugins/params';
import type { PluginContext } from './plugins/types';
import { createRawOfflineEffect } from './plugins/effects/offline';
import type { RawOfflineEffect } from './plugins/effects/offline';
import { createBusMixSettings, createTrackMixSettings, levelToDb, resolveAudibility, resolveRouting } from './mixSettings';
import { getOfflineRenderContext } from './plugins/offlineContext';

export interface NativeMixerState {
  tracks: Track[];
  buses: Bus[];
  masterInserts: EffectInstanceData[];
}

const SOFT_CLIP_CURVE = (() => {
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i += 1) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(2 * x);
  }
  return curve;
})();

const rawApi = () => (getOfflineRenderContext() ?? Tone.getContext()) as unknown as Record<string, (...args: any[]) => any>;

const makeGain = (value = 1): any => {
  const node = rawApi().createGain();
  node.gain.value = value;
  return node;
};

const connect = (source: any, target: any) => source.connect(target);

export function rawInputNode(node: any): any {
  let current = node;
  let guard = 0;
  while (current && guard < 24) {
    if (typeof current.connect === 'function' && current.input === undefined) return current;
    if (current.input === undefined || current.input === current) break;
    current = current.input;
    guard += 1;
  }
  return current;
}

const dbToGain = (db: number) => {
  if (!Number.isFinite(db)) return 0;
  return Math.pow(10, db / 20);
};

// Offline renders feed an OfflineAudioContext that is destroyed afterwards, so
// the mixer skips Tone wrappers, meters and inactive stages and wires minimal
// native nodes. Topology and gain staging match the live graph.
export class NativeOfflineMixer {
  private readonly dest: any;
  private readonly ctx: PluginContext;
  private readonly trackStrips = new Map<string, {
    input: any;
    fader: any;
    panner: any;
    effects: Map<string, RawOfflineEffect>;
    sends: Map<string, { gain: { gain: { value: number; setValueAtTime: Function; linearRampToValueAtTime: Function } }; pre: boolean; source: any; target: any }>;
  }>();
  private readonly busStrips = new Map<string, {
    input: any;
    fader: any;
    panner: any;
    effects: Map<string, RawOfflineEffect>;
  }>();
  private master: {
    input: any;
    fader: any;
    metronome: any;
    effects: Map<string, RawOfflineEffect>;
    nodes: any[];
  } | null = null;
  private audibleTracks = new Map<string, boolean>();
  private audibleBuses = new Map<string, boolean>();
  private scheduledValues = new Map<string, number>();
  private scheduledEnds = new Map<string, number>();
  private readies: Promise<void>[] = [];

  constructor(dest: any, ctx: PluginContext) {
    this.dest = dest;
    this.ctx = ctx;
  }

  private buildChain(fx: EffectInstanceData[]): { effects: Map<string, RawOfflineEffect>; apply: (source: any[], target: any) => void } {
    const effects = new Map<string, RawOfflineEffect>();
    const stages: RawOfflineEffect[] = [];
    for (const effect of fx) {
      if (effect.bypass) continue;
      const plugin = getEffectPlugin(effect.pluginId);
      if (!plugin) continue;
      const resolved = resolveParams(plugin.params, effect.params);
      const raw = createRawOfflineEffect(effect.pluginId, resolved, this.ctx, { skipNeutral: true });
      if (!raw) continue;
      effects.set(effect.id, raw);
      stages.push(raw);
      if (raw.ready) this.readies.push(raw.ready);
    }
    return {
      effects,
      apply: (sources, target) => {
        if (!stages.length) {
          for (const source of sources) connect(source, target);
          return;
        }
        let current = sources;
        for (const stage of stages) {
          for (const source of current) {
            for (const inputNode of stage.inputs) connect(source, inputNode);
          }
          current = stage.outputs;
        }
        for (const source of current) connect(source, target);
      },
    };
  }

  private makePanner(): any {
    const api = rawApi();
    if (typeof api.createStereoPanner === 'function') return api.createStereoPanner();
    return makeGain(1);
  }

  private configurePanner(panner: any, pan: number) {
    if (panner?.pan) panner.pan.value = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  }

  private wireInsertChain(source: any, fx: EffectInstanceData[], destination: any): Map<string, RawOfflineEffect> {
    const chain = this.buildChain(fx);
    chain.apply([source], destination);
    return chain.effects;
  }

  sync(state: NativeMixerState) {
    this.clearGraph();
    const { tracks, buses, masterInserts } = state;
    const routing = resolveRouting(tracks, buses);
    const audibility = resolveAudibility(tracks, buses);
    for (const track of tracks) this.audibleTracks.set(track.id, audibility.get(track.id) ?? true);
    for (const bus of buses) this.audibleBuses.set(bus.id, audibility.get(bus.id) ?? true);

    const busById = new Map(buses.map(bus => [bus.id, bus]));
    const usedBuses = new Set<string>();
    const markBus = (id: string | undefined) => {
      if (!id || id === MASTER_BUS_ID || usedBuses.has(id)) return;
      const bus = busById.get(id);
      if (!bus) return;
      usedBuses.add(id);
      markBus(bus.outputBus);
    };
    for (const track of tracks) {
      markBus(track.outputBus ?? MASTER_BUS_ID);
      if ((track.reverb ?? 0) > 0) markBus('bus-reverb');
      if ((track.delay ?? 0) > 0) markBus('bus-delay');
      for (const send of track.sends ?? []) markBus(send.busId);
    }

    const dest = rawInputNode(this.dest);
    const masterInput = makeGain(1);
    const masterFader = makeGain(1);
    const metronome = makeGain(1);
    const masterEffects = this.wireInsertChain(masterInput, masterInserts, masterFader);
    const compressor = rawApi().createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    compressor.knee.value = 30;
    const limiter = rawApi().createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.01;
    limiter.knee.value = 30;
    const headroom = makeGain(0.7);
    const softClip = rawApi().createWaveShaper();
    softClip.curve = SOFT_CLIP_CURVE;
    softClip.oversample = 'none';
    connect(masterFader, compressor);
    connect(metronome, compressor);
    connect(compressor, limiter);
    connect(limiter, headroom);
    connect(headroom, softClip);
    if (dest) connect(softClip, dest);
    this.master = {
      input: masterInput,
      fader: masterFader,
      metronome,
      effects: masterEffects,
      nodes: [masterFader, metronome, compressor, limiter, headroom, softClip],
    };

    const inputOf = (id: string | undefined): any => {
      if (id && id !== MASTER_BUS_ID) {
        const bus = this.busStrips.get(id);
        if (bus) return bus.input;
      }
      return masterInput;
    };

    for (const bus of buses) {
      if (!usedBuses.has(bus.id)) continue;
      const input = makeGain(1);
      const fader = makeGain(1);
      const panner = this.makePanner();
      const effects = this.wireInsertChain(input, bus.insertEffects, fader);
      connect(fader, panner);
      const mix = createBusMixSettings(bus);
      const audible = audibility.get(bus.id) ?? true;
      fader.gain.value = audible && Number.isFinite(mix.volumeDb) ? dbToGain(mix.volumeDb) : 0;
      this.configurePanner(panner, mix.pan);
      this.busStrips.set(bus.id, { input, fader, panner, effects });
    }

    for (const track of tracks) {
      const input = makeGain(1);
      const fader = makeGain(1);
      const panner = this.makePanner();
      const effects = this.wireInsertChain(input, track.insertEffects ?? [], fader);
      connect(fader, panner);
      const mix = createTrackMixSettings(track);
      const audible = audibility.get(track.id) ?? true;
      fader.gain.value = audible && Number.isFinite(mix.volumeDb) ? dbToGain(mix.volumeDb) : 0;
      this.configurePanner(panner, mix.pan);
      const sends = new Map<string, { gain: any; pre: boolean; source: any; target: any }>();
      const legacy: { id: string; busId: string; level: number; preFader: boolean }[] = [];
      if ((track.reverb ?? 0) > 0 && this.busStrips.has('bus-reverb')) legacy.push({ id: '__reverb', busId: 'bus-reverb', level: track.reverb ?? 0, preFader: false });
      if ((track.delay ?? 0) > 0 && this.busStrips.has('bus-delay')) legacy.push({ id: '__delay', busId: 'bus-delay', level: track.delay ?? 0, preFader: false });
      for (const send of [...(track.sends ?? []), ...legacy]) {
        if (!this.busStrips.has(send.busId)) continue;
        const gain = makeGain(send.preFader ? (audible ? send.level : 0) : send.level);
        const source = send.preFader ? input : panner;
        const target = inputOf(send.busId);
        connect(source, gain);
        connect(gain, target);
        sends.set(send.id, { gain, pre: send.preFader, source, target });
      }
      this.trackStrips.set(track.id, { input, fader, panner, effects, sends });
    }

    const wireOutput = (strip: { panner: any }, outputId: string) => {
      connect(strip.panner, inputOf(outputId));
    };
    for (const bus of buses) {
      const strip = this.busStrips.get(bus.id);
      if (strip) wireOutput(strip, routing.get(bus.id) ?? MASTER_BUS_ID);
    }
    for (const track of tracks) {
      const strip = this.trackStrips.get(track.id);
      if (strip) wireOutput(strip, routing.get(track.id) ?? MASTER_BUS_ID);
    }
  }

  getTrackInput(trackId: string): any | undefined {
    return this.trackStrips.get(trackId)?.input;
  }

  getMetronomeInput(): any | undefined {
    return this.master?.metronome;
  }

  setMasterVolume(volume: number) {
    if (this.master) this.master.fader.gain.value = Math.max(0, volume);
  }

  clearAutomationCache() {
    this.scheduledValues.clear();
    this.scheduledEnds.clear();
  }

  private schedule(key: string, param: any, value: number, time: number, rampSeconds: number, exponential = false) {
    if (!param) return;
    const safe = Number.isFinite(value) ? value : 0;
    const previous = this.scheduledValues.get(key) ?? (Number.isFinite(param.value) ? param.value : safe);
    const lastEnd = this.scheduledEnds.get(key);
    const start = lastEnd !== undefined ? Math.max(time, lastEnd) : time;
    const end = start + Math.max(0.001, rampSeconds);
    try {
      param.setValueAtTime(previous, start);
      if (exponential && previous > 0 && safe > 0) param.exponentialRampToValueAtTime(safe, end);
      else param.linearRampToValueAtTime(safe, end);
    } catch {
      param.value = safe;
    }
    this.scheduledValues.set(key, safe);
    this.scheduledEnds.set(key, end);
  }

  private scheduleVolumeDb(key: string, gainParam: any, db: number, time: number, rampSeconds: number) {
    if (!gainParam) return;
    const target = db <= -100 ? 0 : dbToGain(db);
    const previous = this.scheduledValues.get(key) ?? (Number.isFinite(gainParam.value) ? gainParam.value : target);
    const lastEnd = this.scheduledEnds.get(key);
    const start = lastEnd !== undefined ? Math.max(time, lastEnd) : time;
    const end = start + Math.max(0.001, rampSeconds);
    try {
      gainParam.setValueAtTime(previous, start);
      if (previous > 0 && target > 0) gainParam.exponentialRampToValueAtTime(target, end);
      else gainParam.linearRampToValueAtTime(target, end);
    } catch {
      gainParam.value = target;
    }
    this.scheduledValues.set(key, target);
    this.scheduledEnds.set(key, end);
  }

  private ensureLegacySendTap(trackId: string, sendId: string, busId: string) {
    const strip = this.trackStrips.get(trackId);
    const bus = this.busStrips.get(busId);
    if (!strip || !bus || strip.sends.has(sendId)) return undefined;
    const gain = makeGain(0);
    connect(strip.panner, gain);
    connect(gain, bus.input);
    strip.sends.set(sendId, { gain, pre: false, source: strip.panner, target: bus.input });
    return gain;
  }

  applyAutomationTarget(target: AutomationTarget, value: number, time: number, rampSeconds: number) {
    const key = [target.scope, target.trackId ?? '', target.busId ?? '', target.effectId ?? '', target.sendId ?? '', target.param].join('|');
    if (target.scope === 'master') {
      if (target.param === 'volume' && this.master) {
        this.schedule(key, this.master.fader.gain, Math.max(0, value), time, rampSeconds);
      }
      return;
    }
    if (target.scope === 'track' && target.trackId) {
      const strip = this.trackStrips.get(target.trackId);
      if (!strip) return;
      if (target.param === 'volume') {
        const audible = this.audibleTracks.get(target.trackId) ?? true;
        const db = audible ? levelToDb(value) : -100;
        this.scheduleVolumeDb(key, strip.fader.gain, db, time, rampSeconds);
      } else if (target.param === 'pan') {
        this.schedule(key, strip.panner?.pan, Math.max(-1, Math.min(1, value)), time, rampSeconds);
      } else if (target.param === 'reverb' || target.param === 'delay') {
        const sendId = target.param === 'reverb' ? '__reverb' : '__delay';
        const busId = target.param === 'reverb' ? 'bus-reverb' : 'bus-delay';
        const tap = strip.sends.get(sendId) ?? this.ensureLegacySendTap(target.trackId, sendId, busId);
        if (tap) this.schedule(key, tap.gain.gain, Math.max(0, value), time, rampSeconds);
      }
      return;
    }
    if (target.scope === 'bus' && target.busId) {
      const strip = this.busStrips.get(target.busId);
      if (!strip) return;
      if (target.param === 'volume') {
        const audible = this.audibleBuses.get(target.busId) ?? true;
        const db = audible ? levelToDb(value) : -100;
        this.scheduleVolumeDb(key, strip.fader.gain, db, time, rampSeconds);
      } else if (target.param === 'pan') {
        this.schedule(key, strip.panner?.pan, Math.max(-1, Math.min(1, value)), time, rampSeconds);
      }
      return;
    }
    if (target.scope === 'send' && target.trackId && target.sendId) {
      const strip = this.trackStrips.get(target.trackId);
      const tap = strip?.sends.get(target.sendId);
      if (tap) {
        const gainValue = tap.pre ? ((this.audibleTracks.get(target.trackId) ?? true) ? value : 0) : value;
        this.schedule(key, tap.gain.gain, Math.max(0, gainValue), time, rampSeconds);
      }
      return;
    }
    if (target.scope === 'insert' && target.effectId) {
      const targetEffects = target.trackId
        ? this.trackStrips.get(target.trackId)?.effects
        : target.busId
          ? this.busStrips.get(target.busId)?.effects
          : this.master?.effects;
      targetEffects?.get(target.effectId)?.setParamAtTime?.(target.param, value, time, rampSeconds);
    }
  }

  ready(): Promise<void> {
    return Promise.all(this.readies).then(() => undefined);
  }

  private clearGraph() {
    const disconnectNode = (node: any) => {
      try { node?.disconnect?.(); } catch { /* noop */ }
    };
    for (const strip of this.trackStrips.values()) {
      for (const send of strip.sends.values()) {
        disconnectNode(send.source);
        disconnectNode(send.gain);
      }
      for (const effect of strip.effects.values()) effect.dispose();
      disconnectNode(strip.input);
      disconnectNode(strip.fader);
      disconnectNode(strip.panner);
    }
    for (const strip of this.busStrips.values()) {
      for (const effect of strip.effects.values()) effect.dispose();
      disconnectNode(strip.input);
      disconnectNode(strip.fader);
      disconnectNode(strip.panner);
    }
    if (this.master) {
      for (const effect of this.master.effects.values()) effect.dispose();
      disconnectNode(this.master.input);
      for (const node of this.master.nodes) disconnectNode(node);
    }
    this.trackStrips.clear();
    this.busStrips.clear();
    this.master = null;
    this.audibleTracks.clear();
    this.audibleBuses.clear();
    this.scheduledValues.clear();
    this.scheduledEnds.clear();
    this.readies = [];
  }

  dispose() {
    this.clearGraph();
  }
}
