import type JSZip from 'jszip';
import * as idb from 'idb-keyval';
import {
  dawStore,
  useDAWStore,
  createDefaultBuses,
  resetHistory,
  type Clip,
  type MetronomeSound,
  type PersistedProjectState,
} from '../store/dawStore';
import { migrateProjectToLatest, projectDataToPersisted, LATEST_PROJECT_VERSION } from './projectMigrations';
import { SCALE_INTERVALS } from './timing';
import { listPluginPresets, parsePluginPresets } from './pluginPresets';
import { confirmDialog } from './confirmService';

// A basic structure, matching the spec

export interface Manifest {
  format: 'duckdaw';
  version: string;
  generator: string;
  createdAt: string;
  updatedAt: string;
  projectId: string;
  name: string;
  author?: string;
  bpm: number;
  timeSignature: [number, number];
  sampleRate?: number;
  resources?: {
    samples?: string[];
    presets?: string[];
  };
  description?: string;
  tags?: string[];
  bitDepth?: number;
  schema?: number;
}

export interface ProjectPackage {
  manifest: Manifest;
  project: PersistedProjectState;
  samples: Map<string, ArrayBuffer>;
  presets: Map<string, object>;
}

const METRONOME_SOUNDS: MetronomeSound[] = ['cute', 'click', 'woodblock', 'electronic'];

function getMetronomeSound(value: unknown): MetronomeSound {
  return METRONOME_SOUNDS.includes(value as MetronomeSound)
    ? value as MetronomeSound
    : 'cute';
}

function getMajorVersion(version: unknown): number {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Invalid DuckDAW version');
  }
  return Number(version.split('.')[0]);
}

const MAX_PACKAGE_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 5_000;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_PROJECT_BYTES = 50 * 1024 * 1024;
const MAX_SAMPLE_BYTES = 256 * 1024 * 1024;
const MAX_TOTAL_SAMPLE_BYTES = 1024 * 1024 * 1024;

function getUncompressedSize(entry: JSZip.JSZipObject | null | undefined): number {
  return Number((entry as any)?._data?.uncompressedSize ?? 0);
}

function assertSafeZipEntry(entry: JSZip.JSZipObject): void {
  const originalName = (entry as any).unsafeOriginalName ?? entry.name;
  if (typeof originalName !== 'string' || originalName.includes('\0') || originalName.includes('\\')
    || originalName.startsWith('/') || originalName.split('/').includes('..')) {
    throw new Error('Invalid DuckDAW ZIP entry path');
  }
}

function assertSafeResourceName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || name.length === 0 || name.includes('..') || name.includes('/') || name.includes('\\')) {
    throw new Error('Invalid DuckDAW resource path');
  }
}

export const DUCKDAW_FORMAT_VERSION = '1.2.0';

function extensionForAudioMime(mimeType: unknown): string {
  switch (typeof mimeType === 'string' ? mimeType.split(';')[0].toLowerCase() : '') {
    case 'audio/mpeg': return 'mp3';
    case 'audio/ogg': return 'ogg';
    case 'audio/webm': return 'webm';
    case 'audio/mp4': return 'm4a';
    case 'audio/aac': return 'aac';
    case 'audio/flac': return 'flac';
    case 'audio/wav':
    case 'audio/x-wav':
    case 'audio/wave': return 'wav';
    default: return 'wav';
  }
}

function audioMimeForResource(name: string): string {
  const extension = name.split('.').pop()?.toLowerCase();
  const byExtension: Record<string, string> = {
    mp3: 'audio/mpeg', ogg: 'audio/ogg', webm: 'audio/webm', m4a: 'audio/mp4',
    aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav',
  };
  return byExtension[extension ?? ''] ?? 'audio/wav';
}

function validateProjectData(project: any): void {
  if (!Array.isArray(project.tracks) || !Array.isArray(project.clips)) {
    throw new Error('Invalid DuckDAW project collections');
  }

  const arrangements = Array.isArray(project.arrangements) && project.arrangements.length > 0
    ? project.arrangements
    : [{ id: 'main', name: 'Main Arrangement' }];
  const arrangementIds = new Set<string>();
  for (const arrangement of arrangements) {
    if (typeof arrangement?.id !== 'string' || arrangement.id.length === 0 || arrangementIds.has(arrangement.id)) {
      throw new Error('Invalid or duplicate DuckDAW arrangement');
    }
    arrangementIds.add(arrangement.id);
  }
  if (project.activeArrangementId != null && !arrangementIds.has(project.activeArrangementId)) {
    throw new Error('Invalid DuckDAW active arrangement');
  }

  const trackIds = new Set<string>();
  for (const track of project.tracks) {
    if (typeof track?.id !== 'string' || track.id.length === 0 || trackIds.has(track.id)
      || (track.type !== 'midi' && track.type !== 'audio')
      || !Number.isFinite(track.volume) || track.volume < 0 || track.volume > 2
      || !Number.isFinite(track.pan) || track.pan < -1 || track.pan > 1
      || (track.name != null && typeof track.name !== 'string')
      || (track.color != null && typeof track.color !== 'string')
      || (track.instrument != null && (typeof track.instrument !== 'string' || track.instrument.length === 0))
      || (track.armed != null && typeof track.armed !== 'boolean')
      || (track.isMuted != null && typeof track.isMuted !== 'boolean')
      || (track.isSolo != null && typeof track.isSolo !== 'boolean')
      || (track.reverb != null && (!Number.isFinite(track.reverb) || track.reverb < 0 || track.reverb > 1))
      || (track.delay != null && (!Number.isFinite(track.delay) || track.delay < 0 || track.delay > 1))) {
      throw new Error('Invalid or duplicate DuckDAW track');
    }
    if (track.instrumentParams != null) {
      if (typeof track.instrumentParams !== 'object' || Array.isArray(track.instrumentParams)) {
        throw new Error('Invalid DuckDAW instrument parameters');
      }
      for (const value of Object.values(track.instrumentParams)) {
        if (!['string', 'number', 'boolean'].includes(typeof value)
          || (typeof value === 'number' && !Number.isFinite(value))) {
          throw new Error('Invalid DuckDAW instrument parameter value');
        }
      }
    }
    if (track.env != null) {
      if (typeof track.env !== 'object' || Array.isArray(track.env)) {
        throw new Error('Invalid DuckDAW instrument envelope');
      }
      const { attack, decay, sustain, release } = track.env;
      if (![attack, decay, sustain, release].every((value: unknown) => Number.isFinite(value))
        || attack < 0 || attack > 30 || decay < 0 || decay > 30 || release < 0 || release > 30
        || sustain < 0 || sustain > 1) {
        throw new Error('Invalid DuckDAW instrument envelope');
      }
    }
    if (track.visualPlugins != null) {
      if (!Array.isArray(track.visualPlugins)) throw new Error('Invalid DuckDAW track visual plugins');
      const visualIds = new Set<string>();
      for (const plugin of track.visualPlugins) {
        if (typeof plugin?.id !== 'string' || plugin.id.length === 0 || visualIds.has(plugin.id)
          || typeof plugin.pluginId !== 'string' || plugin.pluginId.length === 0) {
          throw new Error('Invalid DuckDAW visual plugin instance');
        }
        visualIds.add(plugin.id);
      }
    }
    trackIds.add(track.id);
  }

  const clipIds = new Set<string>();
  for (const clip of project.clips) {
    const track = project.tracks.find((candidate: any) => candidate.id === clip?.trackId);
    if (typeof clip?.id !== 'string' || clip.id.length === 0 || clipIds.has(clip.id) || !track || track.type !== clip.type
      || (clip.arrangementId != null && !arrangementIds.has(clip.arrangementId))
      || (clip.type === 'audio' && clip.mimeType != null
        && (typeof clip.mimeType !== 'string' || !clip.mimeType.startsWith('audio/')))
      || !Number.isFinite(clip.start) || clip.start < 0
      || !Number.isFinite(clip.duration) || clip.duration <= 0
      || (clip.name != null && typeof clip.name !== 'string')
      || (clip.color != null && typeof clip.color !== 'string')
      || (clip.offset != null && (!Number.isFinite(clip.offset) || clip.offset < 0))
      || (clip.originalDuration != null && (!Number.isFinite(clip.originalDuration) || clip.originalDuration <= 0))
      || (clip.offset != null && clip.originalDuration != null && clip.offset > clip.originalDuration)
      || (clip.type === 'audio' && clip.bufferUrl != null && typeof clip.bufferUrl !== 'string')) {
      throw new Error('Invalid DuckDAW clip or track reference');
    }
    if (clip.type === 'midi') {
      if (!Array.isArray(clip.notes)) throw new Error('Invalid DuckDAW MIDI notes');
      const noteIds = new Set<string>();
      for (const note of clip.notes) {
        if (typeof note?.id !== 'string' || note.id.length === 0 || noteIds.has(note.id)
          || typeof note.note !== 'string'
          || !Number.isFinite(note.start) || note.start < 0
          || !Number.isFinite(note.duration) || note.duration <= 0
          || !Number.isFinite(note.velocity) || note.velocity < 0 || note.velocity > 1) {
          throw new Error('Invalid DuckDAW MIDI note');
        }
        noteIds.add(note.id);
      }
    }
    if ((clip.fadeIn != null && (!Number.isFinite(clip.fadeIn) || clip.fadeIn < 0))
      || (clip.fadeOut != null && (!Number.isFinite(clip.fadeOut) || clip.fadeOut < 0))
      || (clip.gain != null && (!Number.isFinite(clip.gain) || clip.gain < -60 || clip.gain > 24))
      || (clip.loop != null && typeof clip.loop !== 'boolean')
      || (clip.loopLength != null && (!Number.isFinite(clip.loopLength) || clip.loopLength <= 0))
      || (clip.reverse != null && typeof clip.reverse !== 'boolean')
      || (clip.stretchRatio != null && (!Number.isFinite(clip.stretchRatio) || clip.stretchRatio <= 0))
      || (clip.pitchSemitones != null && !Number.isFinite(clip.pitchSemitones))) {
      throw new Error('Invalid DuckDAW clip edit parameters');
    }
    clipIds.add(clip.id);
  }

  const markerIds = new Set<string>();
  for (const marker of Array.isArray(project.markers) ? project.markers : []) {
    if (typeof marker?.id !== 'string' || marker.id.length === 0 || markerIds.has(marker.id)
      || !Number.isFinite(marker.position) || marker.position < 0
      || (marker.name != null && typeof marker.name !== 'string')
      || (marker.color != null && typeof marker.color !== 'string')) {
      throw new Error('Invalid or duplicate DuckDAW marker');
    }
    markerIds.add(marker.id);
  }

  if (project.tempoEvents != null) {
    if (!Array.isArray(project.tempoEvents)) throw new Error('Invalid DuckDAW tempo map');
    let lastBeat = -1;
    for (const event of project.tempoEvents) {
      if (!Number.isFinite(event?.beat) || event.beat < 0 || event.beat <= lastBeat
        || !Number.isFinite(event?.bpm) || event.bpm < 20 || event.bpm > 300) {
        throw new Error('Invalid DuckDAW tempo map');
      }
      lastBeat = event.beat;
    }
  }
  if (project.timeSignatureEvents != null) {
    if (!Array.isArray(project.timeSignatureEvents)) throw new Error('Invalid DuckDAW time signature map');
    let lastBeat = -1;
    for (const event of project.timeSignatureEvents) {
      const numerator = event?.numerator;
      const denominator = event?.denominator;
      if (!Number.isFinite(event?.beat) || event.beat < 0 || event.beat <= lastBeat
        || !Number.isInteger(numerator) || numerator < 1 || numerator > 32
        || !Number.isInteger(denominator) || denominator < 1 || denominator > 32
        || (denominator & (denominator - 1)) !== 0) {
        throw new Error('Invalid DuckDAW time signature map');
      }
      lastBeat = event.beat;
    }
  }
  if (project.swing != null) {
    const { grid, amount } = project.swing;
    if ((grid !== '8th' && grid !== '16th') || !Number.isFinite(amount) || amount < 0 || amount > 1) {
      throw new Error('Invalid DuckDAW swing settings');
    }
  }
  if (project.keySignature != null) {
    const { root, scale } = project.keySignature;
    if (!Number.isInteger(root) || root < 0 || root > 11 || !(scale in SCALE_INTERVALS)) {
      throw new Error('Invalid DuckDAW key signature');
    }
  }
  const meta = project.meta ?? {};
  if ((meta.author != null && typeof meta.author !== 'string')
    || (meta.description != null && typeof meta.description !== 'string')
    || (meta.tags != null && (!Array.isArray(meta.tags) || meta.tags.some((tag: unknown) => typeof tag !== 'string')))
    || (meta.sampleRate != null && ![44100, 48000, 88200, 96000].includes(meta.sampleRate))
    || (meta.bitDepth != null && ![16, 24, 32].includes(meta.bitDepth))) {
    throw new Error('Invalid DuckDAW project metadata');
  }
  validateAutomationLanes(project, trackIds, new Set((project.buses ?? []).map((bus: any) => bus.id)));

  const bpm = project.transport?.bpm;
  if (!Number.isFinite(bpm) || bpm < 20 || bpm > 300) throw new Error('Invalid DuckDAW BPM');
  const signature = project.transport?.timeSignature;
  if (!Array.isArray(signature) || signature.length !== 2 || signature.some((value: unknown) => !Number.isFinite(value) || Number(value) <= 0)) {
    throw new Error('Invalid DuckDAW time signature');
  }
  const loopStart = project.transport?.loopStart;
  const loopEnd = project.transport?.loopEnd;
  if ((loopStart != null && (!Number.isFinite(loopStart) || loopStart < 0))
    || (loopEnd != null && (!Number.isFinite(loopEnd) || loopEnd <= (loopStart ?? 0)))) {
    throw new Error('Invalid DuckDAW loop region');
  }
  const masterVolume = project.master?.volume ?? project.masterVolume;
  if (masterVolume != null && (!Number.isFinite(masterVolume) || masterVolume < 0 || masterVolume > 2)) {
    throw new Error('Invalid DuckDAW master volume');
  }

  validateMixGraph(project);
}

function validateEffectInstances(effects: unknown, label: string): void {
  if (effects == null) return;
  if (!Array.isArray(effects)) throw new Error(`Invalid DuckDAW ${label} inserts`);
  const ids = new Set<string>();
  for (const effect of effects) {
    if (typeof effect?.id !== 'string' || effect.id.length === 0 || ids.has(effect.id)
      || typeof effect.pluginId !== 'string' || effect.pluginId.length === 0
      || typeof effect.bypass !== 'boolean'
      || effect.params == null || typeof effect.params !== 'object' || Array.isArray(effect.params)) {
      throw new Error(`Invalid DuckDAW ${label} effect instance`);
    }
    ids.add(effect.id);
  }
}

function validateAutomationLanes(project: any, trackIds: Set<string>, busIds: Set<string>): void {
  const lanes = project.automationLanes ?? project.automation;
  if (lanes == null) return;
  if (!Array.isArray(lanes)) throw new Error('Invalid DuckDAW automation lanes');
  const SCOPES = ['track', 'bus', 'master', 'send', 'insert', 'instrument'];
  const laneIds = new Set<string>();
  for (const lane of lanes) {
    if (typeof lane?.id !== 'string' || lane.id.length === 0 || laneIds.has(lane.id)
      || typeof lane.visible !== 'boolean' || typeof lane.armed !== 'boolean'
      || lane.target == null || typeof lane.target !== 'object'
      || !SCOPES.includes(lane.target.scope) || typeof lane.target.param !== 'string' || lane.target.param.length === 0
      || !Array.isArray(lane.points)) {
      throw new Error('Invalid DuckDAW automation lane');
    }
    if (lane.target.trackId != null && !trackIds.has(lane.target.trackId)) {
      throw new Error('Invalid DuckDAW automation track reference');
    }
    if (lane.target.busId != null && !busIds.has(lane.target.busId)) {
      throw new Error('Invalid DuckDAW automation bus reference');
    }
    const pointIds = new Set<string>();
    for (const point of lane.points) {
      if (typeof point?.id !== 'string' || point.id.length === 0 || pointIds.has(point.id)
        || !Number.isFinite(point.beat) || point.beat < 0
        || !Number.isFinite(point.value) || point.value < 0 || point.value > 1
        || !['linear', 'hold', 'exp'].includes(point.curve)) {
        throw new Error('Invalid DuckDAW automation point');
      }
      pointIds.add(point.id);
    }
    laneIds.add(lane.id);
  }
}

function validateMixGraph(project: any): void {
  const buses = Array.isArray(project.buses) ? project.buses : [];
  const busIds = new Set<string>();
  for (const bus of buses) {
    if (typeof bus?.id !== 'string' || bus.id.length === 0 || busIds.has(bus.id) || bus.id === 'master'
      || !Number.isFinite(bus.volume) || bus.volume < 0 || bus.volume > 2
      || !Number.isFinite(bus.pan) || bus.pan < -1 || bus.pan > 1
      || typeof bus.outputBus !== 'string') {
      throw new Error('Invalid or duplicate DuckDAW bus');
    }
    busIds.add(bus.id);
    validateEffectInstances(bus.insertEffects, 'bus');
  }
  for (const bus of buses) {
    if (bus.outputBus !== 'master' && !busIds.has(bus.outputBus)) {
      throw new Error('Invalid DuckDAW bus output reference');
    }
  }
  validateEffectInstances(project.masterInserts, 'master');

  for (const track of project.tracks) {
    validateEffectInstances(track.insertEffects, 'track');
    if (track.outputBus != null && track.outputBus !== 'master' && !busIds.has(track.outputBus)) {
      throw new Error('Invalid DuckDAW track output reference');
    }
    if (track.sends == null) continue;
    if (!Array.isArray(track.sends)) throw new Error('Invalid DuckDAW track sends');
    const sendIds = new Set<string>();
    for (const send of track.sends) {
      if (typeof send?.id !== 'string' || send.id.length === 0 || sendIds.has(send.id)
        || !busIds.has(send.busId)
        || !Number.isFinite(send.level) || send.level < 0 || send.level > 1
        || typeof send.preFader !== 'boolean') {
        throw new Error('Invalid DuckDAW send or bus reference');
      }
      sendIds.add(send.id);
    }
  }
}

// Upgrade older persisted projects (1.0 -> 1.1 -> 1.2) through the migration
// registry so legacy files gain buses, insert/send chains and timing maps.
export function migrateProject(project: any, version?: string): any {
  if (project == null || typeof project !== 'object') return project;
  return migrateProjectToLatest(project, version);
}

export function validatePersistedProjectState(project: Partial<PersistedProjectState>): void {
  const migrated = migrateProject(project);
  const legacy = project as any;
  const hasPackageShape = legacy.transport != null || legacy.meta != null;
  const source = hasPackageShape ? projectDataToPersisted(migrated) : migrated;
  validateProjectData({
    tracks: source.tracks,
    clips: source.clips,
    markers: source.markers ?? [],
    arrangements: source.arrangements,
    activeArrangementId: source.activeArrangementId,
    tempoEvents: source.tempoEvents,
    timeSignatureEvents: source.timeSignatureEvents,
    swing: source.swing,
    keySignature: source.keySignature,
    automationLanes: source.automationLanes,
    buses: source.buses,
    masterInserts: source.masterInserts,
    meta: {
      author: migrated.meta?.author ?? source.projectAuthor,
      description: migrated.meta?.description ?? source.projectDescription,
      tags: migrated.meta?.tags ?? source.projectTags,
      sampleRate: migrated.meta?.sampleRate ?? source.sampleRate,
      bitDepth: migrated.meta?.bitDepth ?? source.bitDepth,
    },
    transport: {
      bpm: source.bpm ?? 120,
      timeSignature: source.timeSignature ?? [4, 4],
      loopStart: source.loopStart,
      loopEnd: source.loopEnd,
    },
    master: { volume: source.masterVolume ?? 0.8 },
  });
}

export async function createDuckDawPackage(
  name?: string,
  description?: string,
  projectState?: PersistedProjectState,
): Promise<Blob> {
  const store = projectState ?? useDAWStore.getState();
  const projectName = name || store.projectName;
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  const projectId = store.projectId;
  const createdAt = store.createdAt;

  // Clone clips so we don't mutate the active store
  const clips = JSON.parse(JSON.stringify(store.clips));
  const samplePaths: string[] = [];
  
  // Pack Audio Clips
  for (const clip of clips) {
    if (clip.type === 'audio' && clip.bufferUrl && clip.bufferUrl.startsWith('blob:')) {
      try {
        const response = await fetch(clip.bufferUrl);
        const arrayBuffer = await response.arrayBuffer();
        
        const filename = `${clip.id}.${extensionForAudioMime(clip.mimeType)}`;
        const path = `samples/${filename}`;
        
        zip.file(path, arrayBuffer);
        
        clip.bufferUrl = path;
        samplePaths.push(filename);
      } catch (error) {
        throw new Error(`Failed to package audio resource for clip ${clip.id}`, { cause: error });
      }
    }
  }

  const presetResources: string[] = [];
  try {
    const presets = await listPluginPresets();
    for (const preset of presets) {
      const filename = `${preset.id}.json`;
      zip.file(`presets/${filename}`, JSON.stringify(preset, null, 2));
      presetResources.push(filename);
    }
  } catch {
    // Preset storage is optional; projects still pack without it.
  }

  const projectAuthor = store.projectAuthor ?? '';
  const projectDescription = description ?? store.projectDescription ?? '';
  const projectTags = Array.isArray(store.projectTags) ? store.projectTags : [];
  const sampleRate = store.sampleRate ?? 48000;
  const bitDepth = store.bitDepth ?? 24;

  const manifest: Manifest = {
    format: 'duckdaw',
    version: DUCKDAW_FORMAT_VERSION,
    generator: 'duckdaw',
    createdAt,
    updatedAt: new Date().toISOString(),
    projectId,
    name: projectName,
    author: projectAuthor || undefined,
    description: projectDescription || undefined,
    tags: projectTags.length > 0 ? projectTags : undefined,
    sampleRate,
    bitDepth,
    bpm: store.bpm,
    timeSignature: store.timeSignature,
    resources: {
      samples: samplePaths,
      presets: presetResources
    }
  };

  const arrangements = store.arrangements.length > 0
    ? store.arrangements
    : [{ id: 'main', name: 'Main Arrangement' }];
  const activeArrangementId = store.activeArrangementId != null
    && arrangements.some(arrangement => arrangement.id === store.activeArrangementId)
    ? store.activeArrangementId
    : arrangements[0].id;

  const projectData = {
    meta: {
      version: DUCKDAW_FORMAT_VERSION,
      projectId: manifest.projectId,
      name: projectName,
      author: projectAuthor,
      description: projectDescription,
      tags: projectTags,
      sampleRate,
      bitDepth,
      createdAt,
    },
    transport: {
      bpm: store.bpm,
      timeSignature: store.timeSignature,
      swing: store.swing?.amount ?? 0,
      isLooping: store.isLooping,
      loopStart: store.loopStart,
      loopEnd: store.loopEnd,
      metronome: {
        enabled: store.metronomeOn,
        sound: store.metronomeSound,
        volume: store.metronomeVolume,
        subdivisions: store.metronomeSubdivisions
      }
    },
    master: {
      volume: store.masterVolume
    },
    tracks: store.tracks.map(t => ({ ...t })),
    clips: clips,
    markers: store.markers,
    buses: store.buses,
    masterInserts: store.masterInserts,
    automation: store.automationLanes,
    tempoTrack: (store.tempoEvents ?? [{ beat: 0, bpm: store.bpm }]).map(event => ({ position: event.beat, beat: event.beat, bpm: event.bpm, curve: 'linear' })),
    tempoEvents: store.tempoEvents ?? [{ beat: 0, bpm: store.bpm }],
    timeSignatureEvents: store.timeSignatureEvents ?? [{ beat: 0, numerator: store.timeSignature[0], denominator: store.timeSignature[1] }],
    swing: store.swing ?? { grid: '8th', amount: 0 },
    keySignature: store.keySignature ?? { root: 0, scale: 'minor' },
    arrangements,
    activeArrangementId
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('project.json', JSON.stringify(projectData, null, 2));

  return await zip.generateAsync({ type: 'blob' });
}

export async function loadDuckDawPackage(file: File | Blob): Promise<ProjectPackage> {
  if (file.size > MAX_PACKAGE_BYTES) throw new Error('DuckDAW package exceeds the size limit');
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const buffer = await file.arrayBuffer();
  const loadedZip = await zip.loadAsync(buffer);
  const entries = Object.values(loadedZip.files);
  if (entries.length > MAX_ZIP_ENTRIES) throw new Error('DuckDAW package contains too many files');
  entries.forEach(assertSafeZipEntry);

  const manifestEntry = loadedZip.file('manifest.json');
  if (getUncompressedSize(manifestEntry) > MAX_MANIFEST_BYTES) throw new Error('DuckDAW manifest exceeds the size limit');
  const manifestStr = await manifestEntry?.async('text');
  if (!manifestStr) throw new Error('Invalid DuckDAW file: missing manifest.json');
  
  const manifest = JSON.parse(manifestStr) as Manifest;
  if (manifest.format !== 'duckdaw') throw new Error('Not a DuckDAW format');
  if (getMajorVersion(manifest.version) > getMajorVersion(DUCKDAW_FORMAT_VERSION)) {
    throw new Error(`Unsupported DuckDAW version: ${manifest.version}`);
  }
  if (!manifest.projectId) throw new Error('Invalid DuckDAW project ID');
  const declaredSamples = manifest.resources?.samples ?? [];
  if (declaredSamples.length > MAX_ZIP_ENTRIES) throw new Error('DuckDAW package declares too many resources');
  for (const resourceName of declaredSamples) {
    assertSafeResourceName(resourceName);
  }
  for (const resourceName of manifest.resources?.presets ?? []) {
    assertSafeResourceName(resourceName);
  }

  const projectEntry = loadedZip.file('project.json');
  if (getUncompressedSize(projectEntry) > MAX_PROJECT_BYTES) throw new Error('DuckDAW project data exceeds the size limit');
  const projectStr = await projectEntry?.async('text');
  if (!projectStr) throw new Error('Invalid DuckDAW file: missing project.json');

  const project = JSON.parse(projectStr);
  if (project.meta?.projectId !== manifest.projectId) {
    throw new Error('DuckDAW project ID mismatch');
  }
  if (getMajorVersion(project.meta?.version) !== getMajorVersion(manifest.version)) {
    throw new Error('DuckDAW project version mismatch');
  }
  if (project.transport?.bpm != null && manifest.bpm != null && project.transport.bpm !== manifest.bpm) {
    throw new Error('DuckDAW BPM metadata mismatch');
  }
  const migrated = migrateProject(project, project.meta?.version);
  Object.assign(project, migrated);
  validateProjectData(project);

  const declaredSampleSet = new Set(declaredSamples);
  if (declaredSampleSet.size !== declaredSamples.length) throw new Error('DuckDAW package declares duplicate audio resources');
  let totalSampleBytes = 0;
  for (const sampleName of declaredSamples) {
    const sampleEntry = loadedZip.file(`samples/${sampleName}`);
    if (!sampleEntry) throw new Error(`DuckDAW audio resource is missing: ${sampleName}`);
    const size = getUncompressedSize(sampleEntry);
    if (size > MAX_SAMPLE_BYTES) throw new Error(`DuckDAW audio resource exceeds the size limit: ${sampleName}`);
    totalSampleBytes += size;
    if (totalSampleBytes > MAX_TOTAL_SAMPLE_BYTES) throw new Error('DuckDAW audio resources exceed the total size limit');
  }
  for (const presetName of manifest.resources?.presets ?? []) {
    const presetEntry = loadedZip.file(`presets/${presetName}`);
    if (!presetEntry) throw new Error(`DuckDAW preset resource is missing: ${presetName}`);
    if (getUncompressedSize(presetEntry) > MAX_MANIFEST_BYTES) throw new Error(`DuckDAW preset exceeds the size limit: ${presetName}`);
  }
  for (const clip of project.clips) {
    if (clip.type === 'audio' && clip.bufferUrl != null
      && (typeof clip.bufferUrl !== 'string' || !clip.bufferUrl.startsWith('samples/'))) {
      throw new Error(`DuckDAW audio clip has an invalid resource URL: ${clip.id}`);
    }
    if (clip.type === 'audio' && typeof clip.bufferUrl === 'string' && clip.bufferUrl.startsWith('samples/')) {
      const sampleName = clip.bufferUrl.slice('samples/'.length);
      assertSafeResourceName(sampleName);
      if (!declaredSampleSet.has(sampleName)) {
        throw new Error(`DuckDAW clip references an undeclared audio resource: ${sampleName}`);
      }
    }
  }

  const samples = new Map<string, ArrayBuffer>();
  const presets = new Map<string, object>();

  // Extract samples
  if (manifest.resources?.samples) {
    for (const samplePath of manifest.resources.samples) {
      const fileData = await loadedZip.file(`samples/${samplePath}`)?.async('arraybuffer');
      if (fileData) samples.set(samplePath, fileData);
    }
  }

  if (manifest.resources?.presets) {
    for (const presetName of manifest.resources.presets) {
      const text = await loadedZip.file(`presets/${presetName}`)?.async('text');
      if (!text) continue;
      try {
        const [parsed] = parsePluginPresets(JSON.stringify({ presets: [JSON.parse(text)] }));
        if (parsed) presets.set(presetName, parsed as unknown as object);
      } catch {
        throw new Error(`Invalid DuckDAW preset resource: ${presetName}`);
      }
    }
  }

  // Restore audio blob URLs in projectData
  if (project.clips) {
    for (const clip of project.clips) {
      if (clip.type === 'audio' && clip.bufferUrl && clip.bufferUrl.startsWith('samples/')) {
        const sampleName = clip.bufferUrl.replace('samples/', '');
        const arrayBuffer = samples.get(sampleName);
        if (arrayBuffer) {
           const mimeType = clip.mimeType || audioMimeForResource(sampleName);
           const blob = new Blob([arrayBuffer], { type: mimeType });
           clip.bufferUrl = URL.createObjectURL(blob);
           clip.mimeType = mimeType;
        }
      }
    }
  }

  const arrangements = Array.isArray(project.arrangements) && project.arrangements.length > 0
    ? project.arrangements
    : [{ id: 'main', name: 'Main Arrangement' }];
  const activeArrangementId = arrangements.some((arrangement: { id: string }) => arrangement.id === project.activeArrangementId)
    ? project.activeArrangementId
    : arrangements[0].id;
  const transport = project.transport ?? {};
  const metronome = transport.metronome ?? {};
  const meta = project.meta ?? {};

  const compatibleProject: PersistedProjectState = {
    projectId: manifest.projectId,
    createdAt: manifest.createdAt ?? new Date().toISOString(),
    projectName: meta.name ?? manifest.name ?? 'New Project',
    projectAuthor: meta.author ?? manifest.author ?? '',
    projectDescription: meta.description ?? manifest.description ?? '',
    projectTags: Array.isArray(meta.tags) ? meta.tags : (Array.isArray(manifest.tags) ? manifest.tags : []),
    sampleRate: meta.sampleRate ?? manifest.sampleRate ?? 48000,
    bitDepth: meta.bitDepth ?? manifest.bitDepth ?? 24,
    bpm: transport.bpm ?? manifest.bpm ?? 120,
    timeSignature: transport.timeSignature ?? manifest.timeSignature ?? [4, 4],
    tempoEvents: Array.isArray(project.tempoEvents)
      ? project.tempoEvents
      : Array.isArray(project.tempoTrack)
        ? project.tempoTrack.map((event: { position?: number; beat?: number; bpm?: number }) => ({ beat: event.beat ?? event.position ?? 0, bpm: event.bpm ?? 120 }))
        : undefined,
    timeSignatureEvents: Array.isArray(project.timeSignatureEvents) ? project.timeSignatureEvents : undefined,
    swing: project.swing && typeof project.swing === 'object' ? project.swing : undefined,
    keySignature: project.keySignature && typeof project.keySignature === 'object' ? project.keySignature : undefined,
    isLooping: transport.isLooping ?? false,
    loopStart: transport.loopStart ?? 0,
    loopEnd: transport.loopEnd ?? 16,
    metronomeOn: metronome.enabled ?? false,
    metronomeVolume: metronome.volume ?? 0.8,
    metronomeSound: getMetronomeSound(metronome.sound),
    metronomeSubdivisions: metronome.subdivisions ?? 1,
    masterVolume: project.master?.volume ?? project.masterVolume ?? 0.8,
    tracks: Array.isArray(project.tracks) ? project.tracks : [],
    clips: Array.isArray(project.clips)
      ? project.clips.map((clip: Clip) => ({ ...clip, arrangementId: clip.arrangementId ?? activeArrangementId }))
      : [],
    markers: Array.isArray(project.markers) ? project.markers : [],
    arrangements,
    activeArrangementId,
    buses: Array.isArray(project.buses) ? project.buses : createDefaultBuses(),
    masterInserts: Array.isArray(project.masterInserts) ? project.masterInserts : [],
    automationLanes: Array.isArray(project.automationLanes)
      ? project.automationLanes
      : (Array.isArray(project.automation) ? project.automation : []),
  };

  return {
    manifest,
    project: compatibleProject,
    samples,
    presets
  };
}

export async function saveToFileSystemAsDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name.endsWith('.duckdaw') ? name : `${name}.duckdaw`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// File System Access API wrappers
const FILE_HANDLE_KEY = 'duckdaw_current_file_handle';
const RECENT_PROJECTS_KEY = 'duckdaw_recent_projects';
const TEMPLATES_KEY = 'duckdaw_templates';
const RECOVERY_SNAPSHOT_KEY = 'duckdaw_recovery_snapshot_v1';
const RECOVERY_HISTORY_KEY = 'duckdaw_recovery_history_v2';
const RECOVERY_SAMPLE_PREFIX = 'duckdaw_recovery_sample_v2:';
const RECOVERY_SAMPLE_URL_PREFIX = 'recovery-sample:';
const MAX_RECOVERY_SNAPSHOTS = 5;

interface LegacyRecoverySnapshot {
  projectId: string;
  updatedAt: number;
  packageData: ArrayBuffer;
}

export interface RecoverySnapshot {
  version: 2;
  id: string;
  projectId: string;
  name: string;
  updatedAt: number;
  project: PersistedProjectState;
  sampleKeys: string[];
}

export interface RecoverySnapshotSummary {
  id: string;
  projectId: string;
  name: string;
  updatedAt: number;
  sampleCount: number;
}

type StoredRecoverySnapshot = RecoverySnapshot | LegacyRecoverySnapshot;

interface CachedRecoverySample {
  key: string;
  bytes: ArrayBuffer;
}

// Blob URLs are immutable for the lifetime of a page, so sample bytes only need
// to be fetched and hashed once per URL; subsequent autosaves reuse this cache.
const recoverySampleCache = new Map<string, CachedRecoverySample>();

function isLegacySnapshot(snapshot: StoredRecoverySnapshot | null | undefined): snapshot is LegacyRecoverySnapshot {
  return Boolean(snapshot) && (!('version' in (snapshot as object)) || (snapshot as any).version !== 2);
}

function normalizeV2Snapshot(raw: any): RecoverySnapshot | null {
  if (!raw || raw.version !== 2 || !raw.project || typeof raw.project !== 'object') return null;
  return {
    version: 2,
    id: typeof raw.id === 'string' && raw.id ? raw.id : `${raw.projectId ?? 'project'}:${raw.updatedAt ?? 0}`,
    projectId: raw.projectId,
    name: typeof raw.name === 'string' ? raw.name : (raw.project.projectName ?? 'Untitled'),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    project: raw.project,
    sampleKeys: Array.isArray(raw.sampleKeys) ? raw.sampleKeys.filter((key: unknown): key is string => typeof key === 'string') : [],
  };
}

async function readRecoveryHistory(): Promise<RecoverySnapshot[]> {
  const stored = await idb.get<unknown>(RECOVERY_HISTORY_KEY);
  if (Array.isArray(stored)) {
    return stored.map(normalizeV2Snapshot).filter((snapshot): snapshot is RecoverySnapshot => snapshot !== null);
  }
  const single = await idb.get<StoredRecoverySnapshot>(RECOVERY_SNAPSHOT_KEY);
  if (single && !isLegacySnapshot(single)) {
    const normalized = normalizeV2Snapshot(single);
    return normalized ? [normalized] : [];
  }
  return [];
}

async function writeRecoveryHistory(history: RecoverySnapshot[]): Promise<void> {
  await idb.set(RECOVERY_HISTORY_KEY, history);
  if (history[0]) await idb.set(RECOVERY_SNAPSHOT_KEY, history[0]);
  else await idb.del(RECOVERY_SNAPSHOT_KEY);
}

function historySampleKeys(history: RecoverySnapshot[]): Set<string> {
  const keys = new Set<string>();
  for (const snapshot of history) {
    for (const key of snapshot.sampleKeys) keys.add(key);
  }
  return keys;
}

async function pruneRecoverySamples(history: RecoverySnapshot[], candidateKeys: Set<string>): Promise<void> {
  const retained = historySampleKeys(history);
  for (const key of candidateKeys) {
    if (!retained.has(key)) await idb.del(`${RECOVERY_SAMPLE_PREFIX}${key}`);
  }
}

async function fingerprintSample(bytes: ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
  }
  const view = new Uint8Array(bytes);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const step = view.length > 1_000_000 ? 64 : 1;
  for (let i = 0; i < view.length; i += step) {
    h1 = Math.imul(h1 ^ view[i], 0x01000193);
    h2 = Math.imul(h2 ^ view[i], 0x85ebca6b);
  }
  return `${view.length.toString(16)}-${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
}

export async function saveRecoverySnapshot(): Promise<RecoverySnapshot> {
  const state = useDAWStore.getState();
  const history = await readRecoveryHistory();
  const knownKeys = historySampleKeys(history);
  const legacySingle = await idb.get<StoredRecoverySnapshot>(RECOVERY_SNAPSHOT_KEY);
  if (legacySingle && !isLegacySnapshot(legacySingle)) {
    for (const key of (legacySingle as RecoverySnapshot).sampleKeys ?? []) knownKeys.add(key);
  }
  const project = JSON.parse(JSON.stringify(state.getProjectData())) as PersistedProjectState;
  const usedKeys = new Set<string>();
  const writtenKeys = new Set<string>();

  for (const clip of project.clips ?? []) {
    if (clip.type !== 'audio' || !clip.bufferUrl || !clip.bufferUrl.startsWith('blob:')) continue;
    let cached = recoverySampleCache.get(clip.bufferUrl);
    if (!cached) {
      const response = await fetch(clip.bufferUrl);
      const bytes = await response.arrayBuffer();
      cached = { key: await fingerprintSample(bytes), bytes };
      recoverySampleCache.set(clip.bufferUrl, cached);
    }
    const sampleKey = cached.key;
    usedKeys.add(sampleKey);
    if (!knownKeys.has(sampleKey) && !writtenKeys.has(sampleKey)) {
      await idb.set(`${RECOVERY_SAMPLE_PREFIX}${sampleKey}`, cached.bytes);
      writtenKeys.add(sampleKey);
    }
    clip.bufferUrl = `${RECOVERY_SAMPLE_URL_PREFIX}${sampleKey}`;
  }

  const now = Date.now();
  const snapshot: RecoverySnapshot = {
    version: 2,
    id: `${state.projectId}:${now}:${Math.random().toString(36).slice(2, 7)}`,
    projectId: state.projectId,
    name: state.projectName || project.projectName || 'Untitled',
    updatedAt: now,
    project,
    sampleKeys: [...usedKeys],
  };
  const nextHistory = [snapshot, ...history].slice(0, MAX_RECOVERY_SNAPSHOTS);
  await writeRecoveryHistory(nextHistory);
  await pruneRecoverySamples(nextHistory, knownKeys);
  return snapshot;
}

export async function getRecoverySnapshot(): Promise<RecoverySnapshot | null> {
  const history = await readRecoveryHistory();
  return history[0] ?? null;
}

export async function listRecoverySnapshots(): Promise<RecoverySnapshotSummary[]> {
  const history = await readRecoveryHistory();
  return history.map(snapshot => ({
    id: snapshot.id,
    projectId: snapshot.projectId,
    name: snapshot.name,
    updatedAt: snapshot.updatedAt,
    sampleCount: snapshot.sampleKeys.length,
  }));
}

export async function deleteRecoverySnapshot(id: string): Promise<void> {
  const history = await readRecoveryHistory();
  const removed = history.find(snapshot => snapshot.id === id);
  if (!removed) return;
  const remaining = history.filter(snapshot => snapshot.id !== id);
  await writeRecoveryHistory(remaining);
  await pruneRecoverySamples(remaining, new Set(removed.sampleKeys));
}

export async function clearRecoverySnapshot(): Promise<void> {
  const history = await readRecoveryHistory();
  const keys = historySampleKeys(history);
  const single = await idb.get<StoredRecoverySnapshot>(RECOVERY_SNAPSHOT_KEY);
  if (single && !isLegacySnapshot(single)) {
    for (const key of single.sampleKeys ?? []) keys.add(key);
  }
  for (const key of keys) await idb.del(`${RECOVERY_SAMPLE_PREFIX}${key}`);
  await idb.del(RECOVERY_HISTORY_KEY);
  await idb.del(RECOVERY_SNAPSHOT_KEY);
}

export async function restoreRecoverySnapshot(snapshotId?: string): Promise<boolean> {
  const history = await readRecoveryHistory();
  const chosenId = snapshotId ?? history[0]?.id;
  const snapshot = chosenId ? history.find(item => item.id === chosenId) : undefined;
  if (!snapshot) {
    if (snapshotId) throw new Error('Recovery snapshot not found');
    const single = await idb.get<StoredRecoverySnapshot>(RECOVERY_SNAPSHOT_KEY);
    if (!single || !isLegacySnapshot(single)) return false;
    const pkg = await loadDuckDawPackage(new Blob([single.packageData], { type: 'application/zip' }));
    useDAWStore.getState().loadProject(pkg.project);
  } else {
    const project = JSON.parse(JSON.stringify(snapshot.project)) as PersistedProjectState;
    for (const clip of project.clips ?? []) {
      if (clip.type !== 'audio' || !clip.bufferUrl || !clip.bufferUrl.startsWith(RECOVERY_SAMPLE_URL_PREFIX)) continue;
      const key = clip.bufferUrl.slice(RECOVERY_SAMPLE_URL_PREFIX.length);
      const bytes = await idb.get<ArrayBuffer>(`${RECOVERY_SAMPLE_PREFIX}${key}`);
      if (!bytes) throw new Error(`Recovery audio resource is missing: ${key}`);
      const mimeType = clip.mimeType || 'audio/wav';
      clip.bufferUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
      clip.mimeType = mimeType;
    }
    useDAWStore.getState().loadProject(project);
    const remaining = history.filter(item => item.id !== snapshot.id);
    await writeRecoveryHistory(remaining);
    await pruneRecoverySamples(remaining, new Set(snapshot.sampleKeys));
  }
  useDAWStore.getState().setDirty(true);
  await idb.del(FILE_HANDLE_KEY);
  return true;
}

export interface RecentProject {
  id: string;
  name: string;
  handle?: any;
  lastOpened: number;
  hasPackage?: boolean;
}

const RECENT_PACKAGE_PREFIX = 'duckdaw_recent_package_v1:';
const MAX_RECENT_PACKAGE_BYTES = 64 * 1024 * 1024;

export interface ProjectTemplate {
  name: string;
  description: string;
  data: any; // the JSON package data or project data
}

export async function saveAsTemplate(name: string, description: string) {
  const state = useDAWStore.getState();
  const templateState: PersistedProjectState = {
    ...state.getProjectData(),
    projectId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    projectName: name,
    clips: [],
    markers: [],
  };
  const pkg = await createDuckDawPackage(name, description, templateState);
  const buffer = await pkg.arrayBuffer();
  
  let templates = await idb.get<ProjectTemplate[]>(TEMPLATES_KEY) || [];
  templates.push({ name, description, data: buffer });
  await idb.set(TEMPLATES_KEY, templates);
}

export async function getTemplates(): Promise<ProjectTemplate[]> {
  return await idb.get<ProjectTemplate[]>(TEMPLATES_KEY) || [];
}

export async function deleteTemplate(index: number): Promise<void> {
  const templates = await getTemplates();
  if (index < 0 || index >= templates.length) return;
  templates.splice(index, 1);
  await idb.set(TEMPLATES_KEY, templates);
}

export async function openTemplate(templateData: ArrayBuffer) {
  const blob = new Blob([templateData], { type: 'application/zip' });
  const file = new File([blob], 'template.duckdaw');
  const pkg = await loadDuckDawPackage(file);
  useDAWStore.getState().loadProject({
    ...pkg.project,
    projectId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    projectName: pkg.manifest.name || 'New Project',
  });
  useDAWStore.getState().setDirty(true);
  resetHistory();
  
  // A template instance is always a new unsaved project.
  await idb.del(FILE_HANDLE_KEY);
  await clearRecoverySnapshot();
}

export async function getRecentProjects(): Promise<RecentProject[]> {
  const recents = await idb.get<any[]>(RECENT_PROJECTS_KEY);
  if (!Array.isArray(recents)) return [];
  return recents.map((entry, index) => ({
    id: typeof entry?.id === 'string' && entry.id ? entry.id : `legacy-${entry?.name ?? 'project'}-${entry?.lastOpened ?? index}`,
    name: typeof entry?.name === 'string' ? entry.name : 'Untitled',
    handle: entry?.handle,
    lastOpened: Number(entry?.lastOpened) || 0,
    hasPackage: Boolean(entry?.hasPackage),
  }));
}

async function addToRecentProjects(name: string, handle: any, packageSource?: Blob | ArrayBuffer | null): Promise<RecentProject> {
  let recents = await getRecentProjects();
  const previous = recents.find(entry => entry.name === name);
  const id = previous?.id && !previous.id.startsWith('legacy-') ? previous.id : crypto.randomUUID();
  let hasPackage = previous?.hasPackage ?? false;
  if (packageSource) {
    try {
      const bytes = packageSource instanceof Blob ? await packageSource.arrayBuffer() : packageSource;
      if (bytes.byteLength <= MAX_RECENT_PACKAGE_BYTES) {
        await idb.set(`${RECENT_PACKAGE_PREFIX}${id}`, bytes);
        hasPackage = true;
      }
    } catch {
      // Fallback caching is best-effort; the file handle remains primary.
    }
  }
  recents = recents.filter(entry => entry.name !== name && entry.id !== id);
  const next: RecentProject = { id, name, handle, lastOpened: Date.now(), hasPackage };
  recents.unshift(next);
  if (recents.length > 10) {
    for (const dropped of recents.slice(10)) {
      if (dropped.hasPackage) await idb.del(`${RECENT_PACKAGE_PREFIX}${dropped.id}`);
    }
    recents = recents.slice(0, 10);
  }
  await idb.set(RECENT_PROJECTS_KEY, recents);
  return next;
}

export async function getRecentProjectPackage(id: string): Promise<ArrayBuffer | null> {
  return (await idb.get<ArrayBuffer>(`${RECENT_PACKAGE_PREFIX}${id}`)) ?? null;
}

export async function deleteRecentProject(id: string): Promise<void> {
  const recents = await getRecentProjects();
  const target = recents.find(entry => entry.id === id);
  if (target) await idb.del(`${RECENT_PACKAGE_PREFIX}${id}`);
  await idb.set(RECENT_PROJECTS_KEY, recents.filter(entry => entry.id !== id));
}

export async function clearRecentProjects(): Promise<void> {
  const recents = await getRecentProjects();
  for (const entry of recents) await idb.del(`${RECENT_PACKAGE_PREFIX}${entry.id}`);
  await idb.del(RECENT_PROJECTS_KEY);
}

export async function clearSavedFileHandle(): Promise<void> {
  await idb.del(FILE_HANDLE_KEY);
}

export type SaveProjectResult = 'saved' | 'downloaded' | 'skipped' | 'cancelled';

export async function saveProject(forceDialog = false, isAutoSave = false): Promise<SaveProjectResult> {
  const store = useDAWStore.getState();
  // Edits made while packaging/writing must not be marked as saved.
  const snapshot = JSON.stringify(store.getProjectData());
  const unchangedSinceSnapshot = () => JSON.stringify(useDAWStore.getState().getProjectData()) === snapshot;
  let handle: FileSystemFileHandle | undefined = await idb.get(FILE_HANDLE_KEY);

  if (forceDialog || !handle) {
    if (isAutoSave) return 'skipped';

    if (!('showSaveFilePicker' in window)) {
       // Fallback to blob download
       const blob = await createDuckDawPackage();
       await saveToFileSystemAsDownload(blob, store.projectName);
       await addToRecentProjects(store.projectName, undefined, blob);
       if (unchangedSinceSnapshot()) {
         store.setDirty(false);
         await clearRecoverySnapshot();
       }
       return 'downloaded';
    }
    
    try {
      handle = await (window as any).showSaveFilePicker({
        suggestedName: `${store.projectName}.duckdaw`,
        types: [{
          description: 'DuckDAW Project',
          accept: { 'application/zip': ['.duckdaw'] }
        }]
      });
      await idb.set(FILE_HANDLE_KEY, handle);
    } catch (e: any) {
      if (e.name === 'AbortError') return 'cancelled';
      throw e;
    }
  }

  if (handle) {
    // Check permission
    if (await (handle as any).queryPermission({ mode: 'readwrite' }) !== 'granted') {
      if (isAutoSave) return 'skipped';
      if (await (handle as any).requestPermission({ mode: 'readwrite' }) !== 'granted') {
         throw new Error('Permission denied to write to file.');
      }
    }
    const blob = await createDuckDawPackage();
    const writable = await (handle as any).createWritable();
    await writable.write(blob);
    await writable.close();
    if (unchangedSinceSnapshot()) {
      store.setDirty(false);
      await clearRecoverySnapshot();
    }
    await addToRecentProjects(store.projectName, handle, blob);
    return 'saved';
  }
  return 'skipped';
}

export async function openProject() {
  if (!(await confirmDiscardChanges())) return false;
  if (!('showOpenFilePicker' in window)) {
     // User has to use the old generic SettingsModal import
     throw new Error('File handling not supported in this browser. Please use Settings dialog.');
  }
  
  let handles;
  try {
    handles = await (window as any).showOpenFilePicker({
      types: [{
        description: 'DuckDAW Project',
        accept: { 'application/zip': ['.duckdaw', '.zip'], 'application/json': ['.json'] }
      }],
      multiple: false
    });
  } catch (e: any) {
    if (e.name === 'AbortError') return false;
    throw e;
  }
  
  if (!handles || handles.length === 0) return false;
  
  const file = await handles[0].getFile();
  const isLegacy = file.name.endsWith('.json');
  let pkg;
  if (isLegacy) {
    const text = await file.text();
    const legacyProject = JSON.parse(text);
    validatePersistedProjectState(legacyProject);
    useDAWStore.getState().loadProject(legacyProject);
    useDAWStore.getState().setProjectName(file.name.replace('.json', ''));
  } else {
    pkg = await loadDuckDawPackage(file);
    useDAWStore.getState().loadProject(pkg.project);
    useDAWStore.getState().setProjectName(pkg.manifest.name || file.name.replace('.duckdaw', ''));
  }
  
  resetHistory();
  if (isLegacy) {
    await idb.del(FILE_HANDLE_KEY);
    useDAWStore.getState().setDirty(true);
  } else {
    await idb.set(FILE_HANDLE_KEY, handles[0]);
    useDAWStore.getState().setDirty(false);
  }
  await addToRecentProjects(useDAWStore.getState().projectName, handles[0], isLegacy ? null : file);
  return true;
}

async function loadRecentPackage(entry: RecentProject): Promise<boolean> {
  const bytes = await getRecentProjectPackage(entry.id);
  if (!bytes) throw new Error('No saved copy available for this recent project. Open the file from disk instead.');
  const pkg = await loadDuckDawPackage(new Blob([bytes], { type: 'application/zip' }));
  useDAWStore.getState().loadProject(pkg.project);
  useDAWStore.getState().setProjectName(pkg.manifest.name || entry.name);
  resetHistory();
  await idb.del(FILE_HANDLE_KEY);
  useDAWStore.getState().setDirty(true);
  return true;
}

export async function openRecentProject(input: RecentProject | any) {
  if (!(await confirmDiscardChanges())) return false;
  const isEntry = input != null && typeof input === 'object' && 'lastOpened' in input && 'id' in input;
  const entry: RecentProject = isEntry
    ? input as RecentProject
    : { id: input?.id ?? '', name: input?.name ?? 'Recent project', handle: input, lastOpened: 0, hasPackage: false };
  const handle = entry.handle;
  if (handle) {
    try {
      if (await handle.queryPermission({ mode: 'read' }) !== 'granted') {
        if (await handle.requestPermission({ mode: 'read' }) !== 'granted') {
          throw new Error('Permission denied to read file.');
        }
      }
      const file = await handle.getFile();
      const isLegacy = file.name.endsWith('.json');
      if (isLegacy) {
        const text = await file.text();
        const legacyProject = migrateProject(JSON.parse(text));
        validatePersistedProjectState(legacyProject);
        useDAWStore.getState().loadProject(legacyProject);
        useDAWStore.getState().setProjectName(file.name.replace('.json', ''));
      } else {
        const pkg = await loadDuckDawPackage(file);
        useDAWStore.getState().loadProject(pkg.project);
        useDAWStore.getState().setProjectName(pkg.manifest.name || file.name.replace('.duckdaw', ''));
      }
      resetHistory();
      if (isLegacy) {
        await idb.del(FILE_HANDLE_KEY);
        useDAWStore.getState().setDirty(true);
      } else {
        await idb.set(FILE_HANDLE_KEY, handle);
        useDAWStore.getState().setDirty(false);
      }
      await addToRecentProjects(useDAWStore.getState().projectName, handle, isLegacy ? null : file);
      return true;
    } catch (error: any) {
      if (error?.name === 'AbortError') return false;
      if (!entry.hasPackage && entry.id) throw error;
      if (entry.hasPackage && entry.id) return loadRecentPackage(entry);
      throw error;
    }
  }
  if (entry.id) return loadRecentPackage(entry);
  throw new Error('Recent project is no longer available.');
}

async function confirmDiscardChanges(): Promise<boolean> {
  const state = useDAWStore.getState();
  if (!state.isDirty) return true;
  return confirmDialog({
    title: 'Unsaved changes',
    message: 'You have unsaved changes. Discard them and continue?',
    confirmText: 'Discard changes',
    cancelText: 'Keep editing',
  });
}

export { confirmDiscardChanges };

export async function createNewProject(): Promise<boolean> {
  if (!(await confirmDiscardChanges())) return false;

  await idb.del(FILE_HANDLE_KEY);
  await clearRecoverySnapshot();
  useDAWStore.getState().loadProject({
    projectId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    projectName: 'New Project',
    bpm: 120,
    timeSignature: [4, 4],
    tracks: [],
    clips: [],
    markers: [],
    arrangements: [{ id: 'main', name: 'Main Arrangement' }],
    activeArrangementId: 'main',
  });
  useDAWStore.getState().setDirty(true);
  resetHistory();
  return true;
}
