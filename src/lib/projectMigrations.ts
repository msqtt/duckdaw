import { createDefaultBuses, type PersistedProjectState } from '../store/dawStore';

export const LATEST_PROJECT_VERSION = '1.2.0';

interface ProjectMigration {
  from: string;
  to: string;
  migrate: (project: any) => any;
}

function parseVersion(version: unknown): [number, number, number] {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Invalid DuckDAW project version');
  }
  const [major, minor, patch] = version.split('.').map(Number);
  return [major, minor, patch];
}

function compareVersions(a: string, b: string): number {
  const [aMajor, aMinor, aPatch] = parseVersion(a);
  const [bMajor, bMinor, bPatch] = parseVersion(b);
  return (aMajor - bMajor) || (aMinor - bMinor) || (aPatch - bPatch);
}

function upgrade10to11(project: any): any {
  const tracks = Array.isArray(project.tracks)
    ? project.tracks.map((track: any) => ({
        ...track,
        insertEffects: Array.isArray(track.insertEffects) ? track.insertEffects : [],
        sends: Array.isArray(track.sends) ? track.sends : [],
      }))
    : project.tracks;
  return {
    ...project,
    tracks,
    buses: Array.isArray(project.buses) ? project.buses : createDefaultBuses(),
    masterInserts: Array.isArray(project.masterInserts) ? project.masterInserts : [],
  };
}

function upgrade11to12(project: any): any {
  const bpm = Number.isFinite(project.transport?.bpm) ? project.transport.bpm : 120;
  const signature = Array.isArray(project.transport?.timeSignature) ? project.transport.timeSignature : [4, 4];
  const tempoEvents = Array.isArray(project.tempoEvents) && project.tempoEvents.length > 0
    ? project.tempoEvents
    : Array.isArray(project.tempoTrack) && project.tempoTrack.length > 0
      ? project.tempoTrack.map((event: any) => ({ beat: event.beat ?? event.position ?? 0, bpm: event.bpm ?? bpm }))
      : [{ beat: 0, bpm }];
  const timeSignatureEvents = Array.isArray(project.timeSignatureEvents) && project.timeSignatureEvents.length > 0
    ? project.timeSignatureEvents
    : [{ beat: 0, numerator: signature[0] ?? 4, denominator: signature[1] ?? 4 }];
  const arrangements = Array.isArray(project.arrangements) && project.arrangements.length > 0
    ? project.arrangements
    : [{ id: 'main', name: 'Main Arrangement' }];
  const tracks = Array.isArray(project.tracks)
    ? project.tracks.map((track: any) => ({
        ...track,
        reverb: Number.isFinite(track.reverb) ? track.reverb : 0,
        delay: Number.isFinite(track.delay) ? track.delay : 0,
        isMuted: typeof track.isMuted === 'boolean' ? track.isMuted : false,
        isSolo: typeof track.isSolo === 'boolean' ? track.isSolo : false,
        name: typeof track.name === 'string' ? track.name : 'Track',
        color: typeof track.color === 'string' ? track.color : '#64748b',
        insertEffects: Array.isArray(track.insertEffects) ? track.insertEffects : [],
        sends: Array.isArray(track.sends) ? track.sends : [],
      }))
    : project.tracks;
  const meta = project.meta && typeof project.meta === 'object' ? project.meta : {};
  return {
    ...project,
    meta: { ...meta, version: LATEST_PROJECT_VERSION },
    transport: {
      ...project.transport,
      bpm,
      timeSignature: signature,
      swing: project.transport?.swing ?? 0,
    },
    tracks,
    clips: Array.isArray(project.clips) ? project.clips : [],
    markers: Array.isArray(project.markers) ? project.markers : [],
    buses: Array.isArray(project.buses) ? project.buses : createDefaultBuses(),
    masterInserts: Array.isArray(project.masterInserts) ? project.masterInserts : [],
    automationLanes: Array.isArray(project.automationLanes)
      ? project.automationLanes
      : (Array.isArray(project.automation) ? project.automation : []),
    arrangements,
    activeArrangementId: project.activeArrangementId ?? arrangements[0].id,
    tempoEvents,
    timeSignatureEvents,
    swing: project.swing && typeof project.swing === 'object' ? project.swing : { grid: '8th', amount: 0 },
    keySignature: project.keySignature && typeof project.keySignature === 'object' ? project.keySignature : { root: 0, scale: 'minor' },
  };
}

export const PROJECT_MIGRATIONS: ProjectMigration[] = [
  { from: '1.0.0', to: '1.1.0', migrate: upgrade10to11 },
  { from: '1.1.0', to: '1.2.0', migrate: upgrade11to12 },
];

// Visual plugins used to live in a separate track.visualPlugins list. They are
// normal insert effects now, so fold any legacy entries into insertEffects.
function migrateLegacyVisualPlugins(project: any): any {
  if (!Array.isArray(project.tracks)) return project;
  let changed = false;
  const tracks = project.tracks.map((track: any) => {
    if (track?.visualPlugins == null) return track;
    if (!Array.isArray(track.visualPlugins)) throw new Error('Invalid DuckDAW track visual plugins');
    const insertEffects = Array.isArray(track.insertEffects) ? [...track.insertEffects] : [];
    const effectIds = new Set<string>(
      insertEffects
        .map((effect: any) => effect?.id)
        .filter((id: unknown): id is string => typeof id === 'string'),
    );
    const visualIds = new Set<string>();
    for (const plugin of track.visualPlugins) {
      if (typeof plugin?.id !== 'string' || plugin.id.length === 0 || visualIds.has(plugin.id)
        || typeof plugin.pluginId !== 'string' || plugin.pluginId.length === 0) {
        throw new Error('Invalid DuckDAW visual plugin instance');
      }
      visualIds.add(plugin.id);
      let effectId = plugin.id;
      while (effectIds.has(effectId)) effectId = `${effectId}-visual`;
      effectIds.add(effectId);
      insertEffects.push({ id: effectId, pluginId: plugin.pluginId, params: {}, bypass: false });
    }
    const { visualPlugins: _legacyVisualPlugins, ...rest } = track;
    changed = true;
    return { ...rest, insertEffects };
  });
  return changed ? { ...project, tracks } : project;
}

// Apply each migration whose target is newer than the stored version. Missing
// shape fields are also filled idempotently for legacy files without meta.
export function migrateProjectToLatest(project: any, version?: string): any {
  if (project == null || typeof project !== 'object') return project;
  const storedVersion = version ?? project.meta?.version ?? '1.0.0';
  parseVersion(storedVersion);
  if (compareVersions(storedVersion, LATEST_PROJECT_VERSION) > 0) {
    throw new Error(`Unsupported DuckDAW project version: ${storedVersion}`);
  }
  let current = project;
  let currentVersion = storedVersion;
  for (const migration of PROJECT_MIGRATIONS) {
    if (compareVersions(currentVersion, migration.to) < 0) {
      if (compareVersions(currentVersion, migration.from) !== 0) {
        throw new Error(`No DuckDAW migration path from ${currentVersion}`);
      }
      current = migration.migrate(current);
      currentVersion = migration.to;
    }
  }
  // Legacy snapshots may omit meta entirely; still ensure the latest shape.
  if (compareVersions(currentVersion, LATEST_PROJECT_VERSION) >= 0) {
    if (!Array.isArray(current.buses)) current = upgrade10to11(current);
    if (!Array.isArray(current.clips) || !Array.isArray(current.tempoEvents) || !current.meta?.version) {
      current = upgrade11to12(current);
    }
  }
  return migrateLegacyVisualPlugins(current);
}

export function projectDataToPersisted(project: any): Partial<PersistedProjectState> {
  const transport = project.transport ?? {};
  const metronome = transport.metronome ?? {};
  const meta = project.meta ?? {};
  const arrangements = Array.isArray(project.arrangements) && project.arrangements.length > 0
    ? project.arrangements
    : [{ id: 'main', name: 'Main Arrangement' }];
  const activeArrangementId = arrangements.some((arrangement: { id: string }) => arrangement.id === project.activeArrangementId)
    ? project.activeArrangementId
    : arrangements[0].id;
  return {
    projectId: meta.projectId ?? project.projectId,
    createdAt: meta.createdAt ?? project.createdAt,
    projectName: project.projectName ?? meta.name,
    projectAuthor: meta.author ?? project.projectAuthor,
    projectDescription: meta.description ?? project.projectDescription,
    projectTags: meta.tags ?? project.projectTags,
    sampleRate: meta.sampleRate ?? project.sampleRate,
    bitDepth: meta.bitDepth ?? project.bitDepth,
    bpm: transport.bpm ?? project.bpm,
    timeSignature: transport.timeSignature ?? project.timeSignature,
    tempoEvents: project.tempoEvents,
    timeSignatureEvents: project.timeSignatureEvents,
    swing: project.swing,
    keySignature: project.keySignature,
    isLooping: transport.isLooping ?? project.isLooping,
    loopStart: transport.loopStart ?? project.loopStart,
    loopEnd: transport.loopEnd ?? project.loopEnd,
    metronomeOn: metronome.enabled ?? project.metronomeOn,
    metronomeVolume: metronome.volume ?? project.metronomeVolume,
    metronomeSound: metronome.sound ?? project.metronomeSound,
    metronomeSubdivisions: metronome.subdivisions ?? project.metronomeSubdivisions,
    masterVolume: project.master?.volume ?? project.masterVolume,
    tracks: project.tracks,
    clips: Array.isArray(project.clips)
      ? project.clips.map((clip: any) => ({ ...clip, arrangementId: clip.arrangementId ?? activeArrangementId }))
      : [],
    markers: project.markers,
    arrangements,
    activeArrangementId,
    buses: project.buses,
    masterInserts: project.masterInserts,
    automationLanes: project.automationLanes ?? project.automation,
  };
}
