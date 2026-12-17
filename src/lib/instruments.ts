import './plugins/builtins';
import * as Tone from 'tone';
import { getInstrumentPlugin } from './plugins/registry';
import type { InstrumentInstance, InstrumentTrack, PluginContext } from './plugins/types';
import { getOfflineRenderBpm, getOfflineRenderContext } from './plugins/offlineContext';

// Backward-compatible alias: the playable voice contract now lives in the plugin
// types so third-party instruments and the engine share one definition.
export type Instrument = InstrumentInstance;
export type { InstrumentTrack } from './plugins/types';

function makeContext(): PluginContext {
  const active = getOfflineRenderContext();
  if (active) {
    return {
      sampleRate: active.sampleRate ?? 44100,
      bpm: getOfflineRenderBpm() ?? Tone.Transport?.bpm?.value ?? 120,
      isOffline: true,
    };
  }
  const ctx = typeof Tone.getContext === 'function' ? Tone.getContext() : undefined;
  return {
    sampleRate: ctx?.sampleRate ?? 44100,
    bpm: Tone.Transport?.bpm?.value ?? 120,
    isOffline: ctx?.constructor?.name === 'OfflineContext',
  };
}

// Shared instrument factory for the live engine and the offline export renderer.
// Thin wrapper over the plugin registry; unknown instruments fall back to synth
// (spec §4.3). Everything is built inside the caller's Tone context.
export function createInstrument(track: InstrumentTrack): Instrument {
  const plugin = getInstrumentPlugin(track.instrument ?? 'synth') ?? getInstrumentPlugin('synth');
  if (!plugin) throw new Error('No instrument plugins registered');
  return plugin.create(track, makeContext());
}