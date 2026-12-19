import type { Bus, Track } from '../store/dawStore';
import { MASTER_BUS_ID } from '../store/dawStore';

export interface TrackMixSettings {
  volumeDb: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  reverbWet: number;
  delayWet: number;
}

export interface BusMixSettings {
  volumeDb: number;
  pan: number;
  muted: boolean;
  solo: boolean;
}

export function levelToDb(level: number): number {
  return level <= 0 ? -Infinity : 20 * Math.log10(level);
}

export function createTrackMixSettings(track: Track): TrackMixSettings {
  return {
    volumeDb: levelToDb(track.volume),
    pan: track.pan,
    muted: track.isMuted,
    solo: track.isSolo,
    reverbWet: track.reverb ?? 0,
    delayWet: track.delay ?? 0,
  };
}

export function createBusMixSettings(bus: Bus): BusMixSettings {
  return {
    volumeDb: levelToDb(bus.volume),
    pan: bus.pan,
    muted: bus.isMuted,
    solo: bus.isSolo,
  };
}

// Centralized mute/solo so we never touch Tone.Channel.mute (its getter caches an
// unmute volume that resurrects a zeroed fader) and opt out of Tone's global Solo
// domain. anySolo spans tracks and buses; soloing a bus opens its sources, soloing
// a track opens only its own path to master (never unmutes bus siblings).
export function resolveAudibility(tracks: Track[], buses: Bus[]): Map<string, boolean> {
  const result = new Map<string, boolean>();
  const anySolo = tracks.some(track => track.isSolo) || buses.some(bus => bus.isSolo);
  if (!anySolo) {
    for (const track of tracks) result.set(track.id, !track.isMuted);
    for (const bus of buses) result.set(bus.id, !bus.isMuted);
    return result;
  }

  const busIds = new Set(buses.map(bus => bus.id));
  const upstreamBuses = new Set(buses.filter(bus => bus.isSolo).map(bus => bus.id));
  const active = new Set<string>();
  for (const track of tracks) if (track.isSolo) active.add(track.id);
  for (const bus of buses) if (bus.isSolo) active.add(bus.id);

  const feeds = new Map<string, string[]>();
  const fedBy = new Map<string, string[]>();
  const addEdge = (source: string, target: string) => {
    if (target === MASTER_BUS_ID || !busIds.has(target)) return;
    feeds.set(source, [...(feeds.get(source) ?? []), target]);
    fedBy.set(target, [...(fedBy.get(target) ?? []), source]);
  };
  for (const track of tracks) {
    addEdge(track.id, track.outputBus ?? MASTER_BUS_ID);
    for (const send of track.sends ?? []) addEdge(track.id, send.busId);
  }
  for (const bus of buses) addEdge(bus.id, bus.outputBus);

  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...active]) {
      for (const target of feeds.get(id) ?? []) {
        if (!active.has(target)) { active.add(target); changed = true; }
      }
      if (upstreamBuses.has(id)) {
        for (const source of fedBy.get(id) ?? []) {
          if (!active.has(source)) { active.add(source); changed = true; }
          if (busIds.has(source) && !upstreamBuses.has(source)) {
            upstreamBuses.add(source);
            changed = true;
          }
        }
      }
    }
  }

  for (const track of tracks) result.set(track.id, !track.isMuted && active.has(track.id));
  for (const bus of buses) result.set(bus.id, !bus.isMuted && active.has(bus.id));
  return result;
}

// Direct next-hop output per entity, with a DFS cycle guard: a bus whose output
// chain loops back on itself falls back to master so the graph always terminates.
export function resolveRouting(tracks: Track[], buses: Bus[]): Map<string, string> {
  const busById = new Map(buses.map(bus => [bus.id, bus]));
  const routing = new Map<string, string>();

  for (const bus of buses) {
    const seen = new Set<string>([bus.id]);
    let cursor = bus.outputBus;
    let valid = true;
    while (cursor !== MASTER_BUS_ID) {
      if (seen.has(cursor) || !busById.has(cursor)) { valid = false; break; }
      seen.add(cursor);
      cursor = busById.get(cursor)!.outputBus;
    }
    routing.set(bus.id, valid && busById.has(bus.outputBus) ? bus.outputBus : MASTER_BUS_ID);
  }
  for (const track of tracks) {
    const output = track.outputBus ?? MASTER_BUS_ID;
    routing.set(track.id, output !== MASTER_BUS_ID && busById.has(output) ? output : MASTER_BUS_ID);
  }
  return routing;
}