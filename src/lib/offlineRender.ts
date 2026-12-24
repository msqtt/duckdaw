import * as Tone from 'tone';
import type {
  AutomationLane,
  Bus,
  Clip,
  EffectInstanceData,
  Track,
} from '../store/dawStore';
import type { ExportPlan } from './exportPlan';
import { expandClipNotes } from './clipEdits';
import {
  applySwingToNotes,
  beatsToSecondsBetweenMapped,
  bpmAtBeat,
  normalizeSwing,
  normalizeTempoEvents,
  type SwingSettings,
  type TempoEvent,
} from './timing';
import { createInstrument } from './instruments';
import { getEffectPlugin } from './plugins/registry';
import { resolveParams } from './plugins/params';
import { createRawOfflineEffect, RAW_OFFLINE_EFFECT_IDS } from './plugins/effects/offline';
import type { RawOfflineEffect } from './plugins/effects/offline';
import { setOfflineRenderContext, setOfflineSampleBuffers } from './plugins/offlineContext';
import { NativeOfflineMixer } from './offlineMixer';
import { resolveAudibility } from './mixSettings';
import { getVisualPlugin } from './visualPlugins';

export interface ParallelRenderArgs {
  tracks: Track[];
  clips: Clip[];
  buses: Bus[];
  masterInserts: EffectInstanceData[];
  bpm: number;
  masterVolume: number;
  automationLanes?: AutomationLane[];
  plan: ExportPlan;
  tempoEvents?: TempoEvent[];
  swing?: SwingSettings;
}

export interface ParallelRenderOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

// Instruments that build raw native voices when ctx.isOffline is true. Any
// other (e.g. third-party) instrument keeps the full Tone.Offline renderer.
export const NATIVE_OFFLINE_INSTRUMENT_IDS = new Set([
  'piano', 'synth', 'bass', 'supersaw', 'pluck', 'pad', 'omni', 'drum', 'sampler',
  'reese', 'wobble', 'sub', 'screech', 'growl', 'fm',
]);

type OfflineContextCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

function getOfflineContextCtor(): OfflineContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    OfflineAudioContext?: OfflineContextCtor;
    webkitOfflineAudioContext?: OfflineContextCtor;
  };
  return win.OfflineAudioContext ?? win.webkitOfflineAudioContext ?? null;
}

function abortError(): DOMException {
  return new DOMException('Export cancelled', 'AbortError');
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
    || (error instanceof Error && error.name === 'AbortError');
}

function effectsSupported(fx: EffectInstanceData[] | undefined): boolean {
  return (fx ?? []).every(effect => effect.bypass
    || !!getVisualPlugin(effect.pluginId)
    || (RAW_OFFLINE_EFFECT_IDS.has(effect.pluginId) && !!getEffectPlugin(effect.pluginId)));
}

export function canRenderParallel(args: ParallelRenderArgs): boolean {
  if (!getOfflineContextCtor()) return false;
  if (args.clips.some(clip => clip.type === 'audio')) return false;
  if ((args.automationLanes ?? []).some(lane => lane.armed && lane.points.length > 0)) return false;
  if (!effectsSupported(args.masterInserts)) return false;
  for (const bus of args.buses) {
    if (!effectsSupported(bus.insertEffects)) return false;
  }
  const clipTrackIds = new Set(args.clips.filter(clip => clip.type === 'midi').map(clip => clip.trackId));
  for (const track of args.tracks) {
    if (!effectsSupported(track.insertEffects)) return false;
    if (!clipTrackIds.has(track.id)) continue;
    const instrumentId = track.instrument ?? 'synth';
    if (!NATIVE_OFFLINE_INSTRUMENT_IDS.has(instrumentId)) return false;
    if (instrumentId === 'sampler') {
      const data = track.instrumentParams?.sampleData;
      if (typeof data !== 'string' || !data) return false;
    }
  }
  return true;
}

interface StemNote {
  note: string;
  time: number;
  duration: number;
  velocity: number;
}

function collectTrackNotes(
  args: ParallelRenderArgs,
  tempoEvents: TempoEvent[],
  swing: SwingSettings,
): Map<string, StemNote[]> {
  const { clips, plan } = args;
  const byTrack = new Map<string, StemNote[]>();
  for (const clip of clips) {
    if (clip.type !== 'midi' || !clip.notes) continue;
    const target = byTrack.get(clip.trackId) ?? [];
    applySwingToNotes(expandClipNotes(clip), swing).forEach(note => {
      if (note.start >= clip.duration) return;
      const absoluteStart = clip.start + note.start;
      if (absoluteStart < plan.startBeat || absoluteStart >= plan.endBeat) return;
      const absoluteEnd = Math.min(
        absoluteStart + note.duration,
        clip.start + clip.duration,
        plan.endBeat,
      );
      target.push({
        note: note.note,
        time: beatsToSecondsBetweenMapped(tempoEvents, plan.startBeat, absoluteStart),
        duration: Math.max(0.001, beatsToSecondsBetweenMapped(tempoEvents, absoluteStart, absoluteEnd)),
        velocity: note.velocity,
      });
    });
    byTrack.set(clip.trackId, target);
  }
  for (const notes of byTrack.values()) notes.sort((a, b) => a.time - b.time);
  return byTrack;
}

async function decodeSamplerBuffers(
  args: ParallelRenderArgs,
  sampleKeys: Set<string>,
  OfflineCtor: OfflineContextCtor,
): Promise<Map<string, AudioBuffer> | null> {
  const buffers = new Map<string, AudioBuffer>();
  if (sampleKeys.size === 0) return buffers;
  try {
    const decoder = new OfflineCtor(1, 1, args.plan.sampleRate);
    for (const key of sampleKeys) {
      const response = await fetch(key);
      if (!response.ok) return null;
      const data = await response.arrayBuffer();
      const decoded = await decoder.decodeAudioData(data);
      buffers.set(key, decoded);
    }
  } catch {
    return null;
  }
  return buffers;
}

// OfflineAudioContext has no AbortSignal, but render steps honor suspend()
// checkpoints. When aborted we stop resuming so the context stays parked
// (consuming no CPU) and reject the caller immediately.
export function renderOfflineContext(
  context: OfflineAudioContext,
  durationSeconds: number,
  signal: AbortSignal | undefined,
  onCheckpoint?: (seconds: number) => void,
): Promise<AudioBuffer> {
  if (signal?.aborted) return Promise.reject(abortError());
  const checkpoints: number[] = [];
  const interval = 0.5;
  for (let t = interval; t < durationSeconds - 0.05; t += interval) checkpoints.push(t);

  let rejectAbort: (reason: unknown) => void = () => {};
  const abortPromise = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(abortError());
  signal?.addEventListener('abort', onAbort, { once: true });

  const gateLoop = async () => {
    for (const t of checkpoints) {
      if (signal?.aborted) return;
      try {
        await context.suspend(t);
      } catch {
        return;
      }
      if (signal?.aborted) return;
      onCheckpoint?.(t);
      try {
        context.resume();
      } catch {
        return;
      }
    }
  };
  // Calling gateLoop synchronously registers the first suspend before rendering starts.
  const gate = gateLoop();
  void gate.catch(() => {});

  let render: Promise<AudioBuffer>;
  try {
    render = context.startRendering();
  } catch (error) {
    signal?.removeEventListener('abort', onAbort);
    return Promise.reject(error);
  }
  return Promise.race([render, abortPromise])
    .catch(error => {
      if (isAbortError(error)) throw abortError();
      throw error;
    })
    .finally(() => {
      signal?.removeEventListener('abort', onAbort);
    });
}

async function renderStem(
  args: ParallelRenderArgs,
  track: Track,
  notes: StemNote[],
  initialBpm: number,
  OfflineCtor: OfflineContextCtor,
  signal: AbortSignal | undefined,
): Promise<AudioBuffer | null> {
  if (signal?.aborted) throw abortError();
  const { plan } = args;
  const length = Math.max(1, Math.ceil(plan.durationSeconds * plan.sampleRate));
  const rawCtx = new OfflineCtor(2, length, plan.sampleRate);
  const context: import('./plugins/types').PluginContext = {
    sampleRate: plan.sampleRate,
    bpm: initialBpm,
    isOffline: true,
  };
  const readies: Promise<void>[] = [];
  let synth: ReturnType<typeof createInstrument> | null = null;
  const stages: RawOfflineEffect[] = [];

  // Instruments, effects and note scheduling all resolve nodes from the active
  // offline render context, so build the whole graph inside it synchronously.
  setOfflineRenderContext(rawCtx, initialBpm);
  try {
    const trackInput = rawCtx.createGain();
    trackInput.gain.value = 1;
    let sources: any[] = [trackInput];
    for (const effect of track.insertEffects ?? []) {
      if (effect.bypass) continue;
      const plugin = getEffectPlugin(effect.pluginId);
      if (!plugin) continue;
      const resolved = resolveParams(plugin.params, effect.params);
      const stage = createRawOfflineEffect(effect.pluginId, resolved, context, { skipNeutral: true });
      if (!stage) continue;
      stages.push(stage);
      for (const source of sources) {
        for (const input of stage.inputs) source.connect(input);
      }
      sources = stage.outputs;
      if (stage.ready) readies.push(stage.ready);
    }
    for (const source of sources) source.connect(rawCtx.destination);

    synth = createInstrument({
      instrument: track.instrument,
      env: track.env,
      instrumentParams: track.instrumentParams,
    });
    (synth as unknown as { connect: (target: any) => unknown }).connect(trackInput);
    if (synth.ready) readies.push(synth.ready);
    for (const event of notes) {
      synth.triggerAttackRelease(event.note, event.duration, event.time, event.velocity);
    }
  } finally {
    setOfflineRenderContext(null);
  }

  if (readies.length > 0) await Promise.all(readies);
  if (signal?.aborted) {
    try { synth?.dispose(); } catch { /* noop */ }
    for (const stage of stages) { try { stage.dispose(); } catch { /* noop */ } }
    throw abortError();
  }
  const rendered = await renderOfflineContext(rawCtx, plan.durationSeconds, signal);
  try { synth?.dispose(); } catch { /* noop */ }
  for (const stage of stages) { try { stage.dispose(); } catch { /* noop */ } }
  return rendered;
}

// Renders each audible track's instrument + insert chain into its own raw
// OfflineAudioContext in parallel, then runs the raw native mixer graph once
// over the stems so fader/pan/send/bus/master processing stays identical to
// the single-context offline mixer. Returns null when the project needs the
// general Tone.Offline fallback.
export async function renderParallelMixedAudio(
  args: ParallelRenderArgs,
  options: ParallelRenderOptions = {},
): Promise<AudioBuffer | null> {
  if (!canRenderParallel(args)) return null;
  const OfflineCtor = getOfflineContextCtor();
  if (!OfflineCtor) return null;

  const { tracks, buses, masterInserts, plan } = args;
  const tempoEvents = normalizeTempoEvents(args.tempoEvents, args.bpm);
  const swing = normalizeSwing(args.swing);
  const initialBpm = bpmAtBeat(tempoEvents, plan.startBeat);
  const notesByTrack = collectTrackNotes(args, tempoEvents, swing);
  const audibility = resolveAudibility(tracks, buses);

  const sampleKeys = new Set<string>();
  for (const track of tracks) {
    if ((track.instrument ?? 'synth') !== 'sampler') continue;
    if (!notesByTrack.get(track.id)?.length) continue;
    const data = track.instrumentParams?.sampleData;
    if (typeof data === 'string' && data) sampleKeys.add(data);
  }
  const sampleBuffers = await decodeSamplerBuffers(args, sampleKeys, OfflineCtor);
  if (!sampleBuffers) return null;

  const externalSignal = options.signal;
  if (externalSignal?.aborted) throw abortError();
  const controller = new AbortController();
  const relayAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', relayAbort, { once: true });
  const { signal } = controller;
  const onProgress = options.onProgress;

  setOfflineSampleBuffers(sampleBuffers);
  try {
    const stems = new Map<string, AudioBuffer>();
    const stemTracks = tracks.filter(track =>
      track.type === 'midi'
      && (audibility.get(track.id) ?? true)
      && (notesByTrack.get(track.id)?.length ?? 0) > 0
    );
    const totalWork = Math.max(1, stemTracks.length + 1);

    let completed = 0;
    const stemResults = await Promise.all(stemTracks.map(async track => {
      try {
        const buffer = await renderStem(
          args,
          track,
          notesByTrack.get(track.id) ?? [],
          initialBpm,
          OfflineCtor,
          signal,
        );
        completed += 1;
        onProgress?.((completed / totalWork) * 0.9);
        return { trackId: track.id, buffer };
      } catch (error) {
        controller.abort();
        throw error;
      }
    }));
    for (const result of stemResults) {
      if (result.buffer) stems.set(result.trackId, result.buffer);
    }
    if (signal.aborted) throw abortError();

    const length = Math.max(1, Math.ceil(plan.durationSeconds * plan.sampleRate));
    const finalCtx = new OfflineCtor(2, length, plan.sampleRate);
    const strippedTracks = tracks.map(track => ({ ...track, insertEffects: [] }));
    let mixer: NativeOfflineMixer | null = null;
    setOfflineRenderContext(finalCtx, initialBpm);
    try {
      mixer = new NativeOfflineMixer(finalCtx.destination, {
        sampleRate: plan.sampleRate,
        bpm: initialBpm,
        isOffline: true,
      });
      mixer.sync({ tracks: strippedTracks, buses, masterInserts });
      mixer.setMasterVolume(args.masterVolume);

      for (const [trackId, buffer] of stems) {
        const input = mixer.getTrackInput(trackId);
        if (!input) continue;
        const source = finalCtx.createBufferSource();
        source.buffer = buffer;
        source.connect(input);
        source.start(0);
      }
    } finally {
      setOfflineRenderContext(null);
    }
    if (mixer) await mixer.ready();
    if (signal.aborted) {
      mixer?.dispose();
      throw abortError();
    }

    const rendered = await renderOfflineContext(finalCtx, plan.durationSeconds, signal, seconds => {
      onProgress?.(0.9 + (seconds / Math.max(0.001, plan.durationSeconds)) * 0.1);
    });
    mixer?.dispose();
    onProgress?.(1);
    return rendered;
  } finally {
    externalSignal?.removeEventListener('abort', relayAbort);
    setOfflineSampleBuffers(new Map());
  }
}

export { isAbortError };
