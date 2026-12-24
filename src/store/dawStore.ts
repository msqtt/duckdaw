import { createStore } from 'zustand/vanilla';
import { resolveSnapBeats, beatsPerBar, type SnapMode } from '../lib/time';
import { splitClipAt, cropClipToRange, glueClipList, quantizeClipStart } from '../lib/clipEdits';
import { DEFAULT_RECORD_SETTINGS, normalizeRecordSettings, quantizeRecordedNotes, applyPunchToNotes, nextTakeName, type RecordSettings } from '../lib/recording';
import {
  DEFAULT_KEY_SIGNATURE, DEFAULT_SWING, normalizeKeySignature, normalizeSwing,
  normalizeTempoEvents, normalizeTimeSignatureEvents,
  type KeySignature, type SwingSettings, type TempoEvent, type TimeSignatureEvent,
} from '../lib/timing';
import { useStore } from 'zustand';
import { temporal } from 'zundo';
import { getVisualPlugin } from '../lib/visualPlugins';
import { cascadeVisualWindowPosition } from '../lib/visualWindowLayout';

export type TrackType = 'midi' | 'audio';
export type InstrumentType = 'piano' | 'synth' | 'bass' | 'drum' | 'supersaw' | 'growl' | 'pluck' | 'pad' | 'reese' | 'wobble' | 'sub' | 'screech' | 'fm' | 'omni' | 'sampler';
export type ThemeMode = 'dark' | 'light' | 'system';
export type BottomPanel = 'piano-roll' | 'mixer' | null;
export type MixerViewMode = 'channels' | 'graph';

export interface Note {
  id: string;
  note: string; // e.g., 'C4'
  start: number; // in beats based on transport
  duration: number; // in beats
  velocity: number; // 0-1
}

export interface Clip {
  id: string;
  name?: string;
  trackId: string;
  arrangementId: string;
  start: number; // in beats (global timeline)
  duration: number; // in beats
  originalDuration?: number; // max duration constraint
  type: TrackType;
  notes: Note[]; // for midi
  bufferUrl?: string; // for audio
  offset?: number; // for audio: playback offset into the buffer, in beats (left trim)
  mimeType?: string; // original audio MIME for package restoration
  color?: string; // override track color
  fadeIn?: number; // beats
  fadeOut?: number; // beats
  gain?: number; // dB
  loop?: boolean; // repeat source region across clip duration
  loopLength?: number; // beats
  reverse?: boolean;
  stretchRatio?: number;
  pitchSemitones?: number;
}

export interface MidiImportTrackPlan {
  name: string;
  instrument?: InstrumentType;
  targetTrackId?: string;
  notes: Note[];
}

export interface MidiImportOptions {
  startBeat?: number;
  bpm?: number;
  timeSignature?: [number, number];
}

export interface EnvConfig {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

export interface EffectInstanceData {
  id: string;
  pluginId: string;
  params: Record<string, number | string | boolean>;
  bypass: boolean;
}

export interface VisualWindowState {
  effectId: string;
  trackId?: string;
  target: EffectTarget;
  open: boolean;
  pinned: boolean;
  x: number;
  y: number;
  order: number;
}

export interface Send {
  id: string;
  busId: string;
  level: number; // 0-1
  preFader: boolean;
}

export interface Bus {
  id: string;
  name: string;
  volume: number; // 0-1
  pan: number; // -1 to 1
  isMuted: boolean;
  isSolo: boolean;
  color: string;
  insertEffects: EffectInstanceData[];
  outputBus: string; // 'master' or another bus id
}

export type AutomationCurve = 'linear' | 'hold' | 'exp';

export interface AutomationPoint {
  id: string;
  beat: number;
  value: number; // normalized 0..1 against the target ParamSpec
  curve: AutomationCurve;
}

export interface AutomationTarget {
  scope: 'track' | 'bus' | 'master' | 'send' | 'insert' | 'instrument';
  trackId?: string;
  busId?: string;
  effectId?: string;
  sendId?: string;
  param: string;
}

export interface AutomationLane {
  id: string;
  target: AutomationTarget;
  points: AutomationPoint[];
  visible: boolean;
  armed: boolean;
  collapsed?: boolean;
}

export type EffectTarget =
  | { kind: 'track'; id: string }
  | { kind: 'bus'; id: string }
  | { kind: 'master' };

export const MASTER_BUS_ID = 'master';

export interface Track {
  id: string;
  name: string;
  type: TrackType;
  volume: number; // 0 to 1
  pan: number; // -1 to 1
  isMuted: boolean;
  isSolo: boolean;
  instrument?: InstrumentType; // for midi
  instrumentParams?: Record<string, string | number | boolean>; // per-instrument plugin params (e.g. growl lfoRate/cutoff/drive)
  color: string;
  // new FX and synth props
  reverb: number; // 0-1 send
  delay: number; // 0-1 send
  env?: EnvConfig;
  insertEffects?: EffectInstanceData[];
  sends?: Send[];
  outputBus?: string; // defaults to 'master'
  armed?: boolean;
  automationCollapsed?: boolean;
}

export interface Marker {
  id: string;
  name: string;
  position: number; // in beats
  color: string;
}

export interface Arrangement {
  id: string;
  name: string;
}

export type MetronomeSound = 'cute' | 'click' | 'woodblock' | 'electronic';

export interface PersistedProjectState {
  projectId: string;
  createdAt: string;
  projectName: string;
  markers: Marker[];
  arrangements: Arrangement[];
  activeArrangementId: string | null;
  bpm: number;
  timeSignature: [number, number];
  isLooping: boolean;
  loopStart: number;
  loopEnd: number;
  metronomeOn: boolean;
  metronomeVolume: number;
  metronomeSound: MetronomeSound;
  metronomeSubdivisions: number;
  masterVolume: number;
  tracks: Track[];
  clips: Clip[];
  buses: Bus[];
  masterInserts: EffectInstanceData[];
  automationLanes: AutomationLane[];
  recordSettings?: RecordSettings;
  tempoEvents?: TempoEvent[];
  timeSignatureEvents?: TimeSignatureEvent[];
  swing?: SwingSettings;
  keySignature?: KeySignature;
  projectAuthor?: string;
  projectDescription?: string;
  projectTags?: string[];
  sampleRate?: number;
  bitDepth?: number;
}

export interface ProjectMetadata {
  projectName: string;
  projectAuthor: string;
  projectDescription: string;
  projectTags: string[];
  sampleRate: number;
  bitDepth: number;
}

export interface DAWState extends PersistedProjectState {
  recordSettings: RecordSettings;
  projectAuthor: string;
  projectDescription: string;
  projectTags: string[];
  sampleRate: number;
  bitDepth: number;
  tempoEvents: TempoEvent[];
  timeSignatureEvents: TimeSignatureEvent[];
  swing: SwingSettings;
  keySignature: KeySignature;
  theme: ThemeMode;
  isPlaying: boolean;
  projectLoadVersion: number;
  snapGridSize: number;
  snapMode: SnapMode;
  snapToGrid: boolean;
  selectedTrackId: string | null;
  selectedClipIds: string[];
  selectedNoteIds: string[];
  clipboardClips: Clip[];
  clipboardNotes: Note[];
  isRecording: boolean;
  isMicRecording: boolean;
  bottomPanel: BottomPanel;
  mixerViewMode: MixerViewMode;
  panelHeight: number;
  panelFullScreen: boolean;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  exportModalOpen: boolean;
  zoom: number; // Pixels per beat
  followPlayhead: boolean;
  lastNoteDuration: number;
  isDirty: boolean; // Unsaved changes
  visualWindows: Record<string, VisualWindowState>;
  visualWindowOrder: number;
  
  // Actions
  setProjectName: (name: string) => void;
  setProjectMeta: (updates: Partial<ProjectMetadata>) => void;
  setDirty: (dirty: boolean) => void;
  setBpm: (bpm: number) => void;
  setTimeSignature: (ts: [number, number]) => void;
  setTempoEvents: (events: TempoEvent[]) => void;
  addTempoEvent: (beat: number, bpm: number) => void;
  updateTempoEvent: (index: number, updates: Partial<TempoEvent>) => void;
  removeTempoEvent: (index: number) => void;
  setTimeSignatureEvents: (events: TimeSignatureEvent[]) => void;
  addTimeSignatureEvent: (beat: number, numerator: number, denominator: number) => void;
  updateTimeSignatureEvent: (index: number, updates: Partial<TimeSignatureEvent>) => void;
  removeTimeSignatureEvent: (index: number) => void;
  setSwing: (updates: Partial<SwingSettings>) => void;
  setKeySignature: (updates: Partial<KeySignature>) => void;
  setZoom: (zoom: number) => void;
  setFollowPlayhead: (follow: boolean) => void;
  setSnapGridSize: (size: number) => void;
  setSnapMode: (mode: SnapMode) => void;
  setSnapToGrid: (snap: boolean) => void;
  togglePlay: () => void;
  stop: () => void;
  toggleLoop: () => void;
  setLoopRegion: (start: number, end: number) => void;
  toggleMetronome: () => void;
  setMetronomeVolume: (volume: number) => void;
  setMetronomeSound: (sound: 'cute' | 'click' | 'woodblock' | 'electronic') => void;
  setMetronomeSubdivisions: (subdivisions: number) => void;
  setMasterVolume: (volume: number) => void;
  updateRecordSettings: (updates: Partial<RecordSettings>) => void;
  toggleTheme: (mode?: ThemeMode) => void;
  setBottomPanel: (panel: BottomPanel) => void;
  setMixerViewMode: (mode: MixerViewMode) => void;
  setPanelHeight: (height: number) => void;
  setPanelFullScreen: (fs: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  loadProject: (data: Partial<PersistedProjectState>) => void;
  getProjectData: () => PersistedProjectState;
  addTrack: (type: TrackType, instrument?: InstrumentType) => void;
  deleteTrack: (id: string) => void;
  reorderTrack: (id: string, index: number) => void;
  addClip: (trackId: string, start: number, bufferUrl?: string, duration?: number, mimeType?: string) => void;
  duplicateClip: (clipId: string) => void;
  deleteClip: (clipId: string) => void;
  deleteClips: (clipIds: string[]) => void;
  duplicateClips: (clipIds: string[]) => void;
  selectTrack: (id: string | null) => void;
  selectClip: (id: string | null, multi?: boolean) => void;
  selectNote: (id: string | null, multi?: boolean) => void;
  setClipboard: (type: 'clips' | 'notes', items: any[]) => void;
  pasteClips: (startBeat: number, targetTrackId?: string) => void;
  setLastNoteDuration: (duration: number) => void;
  updateTrack: (id: string, updates: Partial<Track>) => void;
  // Mixing console: buses, insert effects, sends, routing
  addBus: (name?: string) => void;
  updateBus: (id: string, updates: Partial<Bus>) => void;
  deleteBus: (id: string) => void;
  addEffect: (target: EffectTarget, pluginId: string) => void;
  updateEffect: (target: EffectTarget, effectId: string, updates: Partial<EffectInstanceData>) => void;
  removeEffect: (target: EffectTarget, effectId: string) => void;
  reorderEffect: (target: EffectTarget, effectId: string, toIndex: number) => void;
  toggleVisualWindow: (target: EffectTarget, effectId: string) => void;
  closeVisualWindow: (effectId: string) => void;
  minimizeUnpinnedVisualWindows: () => void;
  setVisualWindowPinned: (effectId: string, pinned: boolean) => void;
  setVisualWindowPosition: (effectId: string, x: number, y: number) => void;
  focusVisualWindow: (effectId: string) => void;
  addSend: (trackId: string, busId: string) => void;
  updateSend: (trackId: string, sendId: string, updates: Partial<Send>) => void;
  removeSend: (trackId: string, sendId: string) => void;
  setTrackOutput: (trackId: string, outputBus: string) => void;
  setBusOutput: (busId: string, outputBus: string) => void;
  updateClip: (id: string, updates: Partial<Clip>) => void;
  splitClipsAt: (beat: number, clipIds?: string[]) => void;
  cropClipsToRange: (rangeStart: number, rangeEnd: number, clipIds?: string[]) => void;
  glueClips: (clipIds?: string[]) => void;
  reverseClips: (clipIds?: string[]) => void;
  setClipGain: (gainDb: number, clipIds?: string[]) => void;
  normalizeClips: (clipIds?: string[]) => void;
  quantizeClips: (grid: number, clipIds?: string[]) => void;
  alignClipsToBeat: (beat: number, clipIds?: string[]) => void;
  autoCrossfadeClips: (clipIds?: string[]) => void;
  importMidiTracks: (plans: MidiImportTrackPlan[], options?: MidiImportOptions) => void;
  addNote: (clipId: string, note: Note) => void;
  addNotes: (clipId: string, notes: Note[]) => void;
  pasteNotes: (clipId: string, notes: Note[]) => void;
  updateNote: (clipId: string, noteId: string, updates: Partial<Note>) => void;
  deleteNote: (clipId: string, noteId: string) => void;
  deleteNotes: (clipId: string, noteIds: string[]) => void;
  quantizeSelectedNotes: (clipId: string) => void;
  toggleRecording: () => void;
  commitMidiRecording: (trackId: string, start: number, duration: number, notes: Note[]) => void;
  toggleMicRecording: () => void;
  undo: () => void;
  redo: () => void;
  beginGesture: (label?: string) => void;
  commitGesture: () => void;
  cancelGesture: () => void;

  // Automation
  addAutomationLane: (target: AutomationTarget, initialValue?: number) => string;
  removeAutomationLane: (id: string) => void;
  updateAutomationLane: (id: string, updates: Partial<AutomationLane>) => void;
  addAutomationPoint: (laneId: string, beat: number, value: number, curve?: AutomationCurve) => void;
  updateAutomationPoint: (laneId: string, pointId: string, updates: Partial<AutomationPoint>) => void;
  deleteAutomationPoint: (laneId: string, pointId: string) => void;
  deleteAutomationPoints: (laneId: string, pointIds: string[]) => void;

  // Markers & Arrangements
  addMarker: (position: number, name?: string) => void;
  updateMarker: (id: string, updates: Partial<Marker>) => void;
  deleteMarker: (id: string) => void;
  setArrangement: (id: string) => void;
  addArrangement: (name: string, copyCurrent?: boolean) => void;
  deleteArrangement: (id: string) => void;
}

const getInitialTheme = (): ThemeMode => {
  if (typeof localStorage === 'undefined') return 'dark';
  const stored = localStorage.getItem('duckdaw_theme');
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'dark';
};

const revokeUnusedBlobUrls = (previous: Clip[], retained: Clip[]) => {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  const retainedUrls = new Set(retained.map(clip => clip.bufferUrl).filter(Boolean));
  for (const clip of previous) {
    if (clip.bufferUrl?.startsWith('blob:') && !retainedUrls.has(clip.bufferUrl)) {
      URL.revokeObjectURL(clip.bufferUrl);
    }
  }
};

const generateId = () => Math.random().toString(36).substring(2, 9);
const clampNote = (note: Note): Note => ({
  ...note,
  start: Math.max(0, note.start),
  duration: Math.max(1 / 64, note.duration),
  velocity: Math.min(1, Math.max(0, note.velocity)),
});
const getRandomColor = () => {
    const colors = ['#ef4444', '#f97316', '#f59e0b', '#84cc16', '#22c55e', '#14b8a6', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#f43f5e'];
    return colors[Math.floor(Math.random() * colors.length)];
};

// Two 100%-wet aux buses back the legacy per-track reverb/delay scalars: the mix
// graph turns track.reverb/delay into post-fader sends to these buses.
export const createDefaultBuses = (): Bus[] => [
  { id: 'bus-reverb', name: 'Reverb', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#8b5cf6',
    insertEffects: [{ id: 'fx-reverb', pluginId: 'reverb', params: { decay: 2, wet: 1 }, bypass: false }], outputBus: MASTER_BUS_ID },
  { id: 'bus-delay', name: 'Delay', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#0ea5e9',
    insertEffects: [{ id: 'fx-delay', pluginId: 'delay', params: { delayTime: '8n', feedback: 0.3, wet: 1 }, bypass: false }], outputBus: MASTER_BUS_ID },
];

// Apply a transform to the insert-effect list of whichever target owns it.
function withEffects(state: DAWState, target: EffectTarget, fn: (list: EffectInstanceData[]) => EffectInstanceData[]): Partial<DAWState> {
  if (target.kind === 'master') return { masterInserts: fn(state.masterInserts) };
  if (target.kind === 'bus') return { buses: state.buses.map(bus => bus.id === target.id ? { ...bus, insertEffects: fn(bus.insertEffects) } : bus) };
  return { tracks: state.tracks.map(track => track.id === target.id ? { ...track, insertEffects: fn(track.insertEffects ?? []) } : track) };
}

function effectsForTarget(state: DAWState, target: EffectTarget): EffectInstanceData[] | undefined {
  if (target.kind === 'master') return state.masterInserts;
  if (target.kind === 'bus') return state.buses.find(bus => bus.id === target.id)?.insertEffects;
  const track = state.tracks.find(candidate => candidate.id === target.id);
  return track ? (track.insertEffects ?? []) : undefined;
}

export const HISTORY_LIMIT = 100;
const undoLabels: string[] = [];
const redoLabels: string[] = [];
let pendingHistoryLabel: string | null = null;
let activeGesture: { initial: TrackedSnapshot; label: string } | null = null;

type TrackedSnapshot = Pick<DAWState,
  | 'projectName' | 'bpm' | 'timeSignature' | 'isLooping' | 'loopStart' | 'loopEnd'
  | 'metronomeOn' | 'metronomeVolume' | 'metronomeSound' | 'metronomeSubdivisions' | 'masterVolume'
  | 'tracks' | 'clips' | 'buses' | 'masterInserts' | 'automationLanes' | 'markers' | 'arrangements' | 'activeArrangementId'
  | 'selectedTrackId' | 'selectedClipIds' | 'selectedNoteIds'
  | 'tempoEvents' | 'timeSignatureEvents' | 'swing' | 'keySignature'
  | 'projectAuthor' | 'projectDescription' | 'projectTags' | 'sampleRate' | 'bitDepth'>;

function pickTracked(state: DAWState): TrackedSnapshot {
  const { projectName, bpm, timeSignature, isLooping, loopStart, loopEnd,
    metronomeOn, metronomeVolume, metronomeSound, metronomeSubdivisions, masterVolume,
    tracks, clips, buses, masterInserts, automationLanes, markers, arrangements, activeArrangementId,
    selectedTrackId, selectedClipIds, selectedNoteIds,
    tempoEvents, timeSignatureEvents, swing, keySignature,
    projectAuthor, projectDescription, projectTags, sampleRate, bitDepth } = state;
  return { projectName, bpm, timeSignature, isLooping, loopStart, loopEnd,
    metronomeOn, metronomeVolume, metronomeSound, metronomeSubdivisions, masterVolume,
    tracks, clips, buses, masterInserts, automationLanes, markers, arrangements, activeArrangementId,
    selectedTrackId, selectedClipIds, selectedNoteIds,
    tempoEvents, timeSignatureEvents, swing, keySignature,
    projectAuthor, projectDescription, projectTags, sampleRate, bitDepth };
}

// Wrap a continuous interaction (drag, slider, loop resize) so the whole
// sequence produces one undo entry.
export function beginGesture(label = 'Edit') {
  if (activeGesture) return;
  activeGesture = { initial: pickTracked(dawStore.getState()), label };
  dawStore.temporal.getState().pause();
}

export function commitGesture() {
  if (!activeGesture) return;
  const { initial, label } = activeGesture;
  activeGesture = null;
  const final = pickTracked(dawStore.getState());
  dawStore.setState(initial);
  dawStore.temporal.getState().resume();
  pendingHistoryLabel = label;
  dawStore.setState(final);
  pendingHistoryLabel = null;
  dawStore.setState({ isDirty: true });
}

export function cancelGesture() {
  if (!activeGesture) return;
  const { initial } = activeGesture;
  activeGesture = null;
  dawStore.setState(initial);
  dawStore.temporal.getState().resume();
}

export function isGestureActive() {
  return activeGesture !== null;
}

export function getUndoLabel(): string | null {
  if (dawStore.temporal.getState().pastStates.length === 0) return null;
  return undoLabels[undoLabels.length - 1] ?? null;
}

export function getRedoLabel(): string | null {
  if (dawStore.temporal.getState().futureStates.length === 0) return null;
  return redoLabels[redoLabels.length - 1] ?? null;
}

export function resetHistory() {
  activeGesture = null;
  undoLabels.length = 0;
  redoLabels.length = 0;
  pendingHistoryLabel = null;
  dawStore.temporal.getState().clear();
}

function inferHistoryLabel(past: Partial<TrackedSnapshot>, current: Partial<TrackedSnapshot>): string {
  if (past.projectName !== current.projectName) return 'Rename project';
  if (past.projectAuthor !== current.projectAuthor || past.projectDescription !== current.projectDescription
    || past.projectTags !== current.projectTags || past.sampleRate !== current.sampleRate
    || past.bitDepth !== current.bitDepth) return 'Edit project info';
  if (past.bpm !== current.bpm) return 'Change BPM';
  if (past.tempoEvents !== current.tempoEvents) return 'Change tempo';
  if (past.timeSignature !== current.timeSignature) return 'Change time signature';
  if (past.timeSignatureEvents !== current.timeSignatureEvents) return 'Change meter map';
  if (past.swing !== current.swing) return 'Change swing';
  if (past.keySignature !== current.keySignature) return 'Change key signature';
  if (past.loopStart !== current.loopStart || past.loopEnd !== current.loopEnd) return 'Edit loop region';
  if (past.isLooping !== current.isLooping) return 'Toggle loop';
  if (past.masterVolume !== current.masterVolume) return 'Adjust master volume';
  if (past.masterInserts !== current.masterInserts || past.buses !== current.buses) return 'Edit mixer';
  if (past.tracks !== current.tracks) return 'Edit track';
  if (past.clips !== current.clips) {
    const pastClips = past.clips ?? [];
    const currentClips = current.clips ?? [];
    if (pastClips.length !== currentClips.length) {
      return currentClips.length > pastClips.length ? 'Add clip' : 'Delete clip';
    }
    const changed = currentClips.find(clip => {
      const before = pastClips.find(candidate => candidate.id === clip.id);
      return before && before.notes !== clip.notes;
    });
    if (changed) {
      const before = pastClips.find(candidate => candidate.id === changed.id)!;
      if ((before.notes?.length ?? 0) !== (changed.notes?.length ?? 0)) {
        return (changed.notes?.length ?? 0) > (before.notes?.length ?? 0) ? 'Add notes' : 'Delete notes';
      }
      return 'Edit notes';
    }
    return 'Edit clip';
  }
  if (past.markers !== current.markers) return 'Edit markers';
  if (past.arrangements !== current.arrangements || past.activeArrangementId !== current.activeArrangementId) return 'Change arrangement';
  if (past.metronomeOn !== current.metronomeOn) return 'Toggle metronome';
  if (past.metronomeVolume !== current.metronomeVolume || past.metronomeSound !== current.metronomeSound || past.metronomeSubdivisions !== current.metronomeSubdivisions) return 'Edit metronome';
  return 'Edit';
}

export const dawStore = createStore<DAWState>()(
  temporal(
    (set, get) => ({
      projectId: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      projectName: 'My DuckDAW Project',
      projectAuthor: '',
      projectDescription: '',
      projectTags: [],
      sampleRate: 48000,
      bitDepth: 24,
      markers: [],
      arrangements: [{ id: 'main', name: 'Main Arrangement' }],
      activeArrangementId: 'main',
      bpm: 120,
      timeSignature: [4, 4],
      tempoEvents: [{ beat: 0, bpm: 120 }],
      timeSignatureEvents: [{ beat: 0, numerator: 4, denominator: 4 }],
      swing: { ...DEFAULT_SWING },
      keySignature: { ...DEFAULT_KEY_SIGNATURE },
      zoom: 20,
      followPlayhead: true,
      bottomPanel: null,
      mixerViewMode: 'channels',
      panelHeight: 300,
      panelFullScreen: false,
      sidebarWidth: 256,
      sidebarCollapsed: false,
      exportModalOpen: false,
      isDirty: false,
      lastNoteDuration: 0.5,
      visualWindows: {},
      visualWindowOrder: 0,
      theme: getInitialTheme(),
      isPlaying: false,
      projectLoadVersion: 0,
      isLooping: false,
      snapGridSize: 0.25,
      snapMode: 'sixteenth' as SnapMode,
      snapToGrid: true,
      loopStart: 0,
      loopEnd: 16,
      metronomeOn: false,
      metronomeVolume: 0.8,
      metronomeSound: 'cute',
      metronomeSubdivisions: 1,
      masterVolume: 0.8,
      recordSettings: { ...DEFAULT_RECORD_SETTINGS },
      isRecording: false,
      isMicRecording: false,
      selectedClipIds: ['clip-1'],
      selectedNoteIds: [],
      clipboardClips: [],
      clipboardNotes: [],
      tracks: [
        {
          id: 'track-1',
          name: 'Synth Melody',
          type: 'midi',
          volume: 0.8,
          pan: 0,
          isMuted: false,
          isSolo: false,
          instrument: 'synth',
          color: '#0ea5e9', // sky-500
          reverb: 0.2,
          delay: 0,
          env: { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 }
        },
        {
          id: 'track-2',
          name: 'Bass',
          type: 'midi',
          volume: 0.9,
          pan: 0,
          isMuted: false,
          isSolo: false,
          instrument: 'bass',
          color: '#ef4444', // red-500
          reverb: 0,
          delay: 0,
          env: { attack: 0.05, decay: 0.3, sustain: 0.2, release: 1 }
        },
        {
          id: 'track-3',
          name: 'Drums',
          type: 'midi',
          volume: 1.0,
          pan: 0,
          isMuted: false,
          isSolo: false,
          instrument: 'drum',
          color: '#f59e0b', // amber-500
          reverb: 0.1,
          delay: 0
        }
      ],
      clips: [
        {
          id: 'clip-1',
          trackId: 'track-1',
          arrangementId: 'main',
          start: 0,
          duration: 16,
          type: 'midi',
          color: '#0ea5e9',
          notes: [
            { id: 'n1', note: 'C4', start: 0, duration: 1, velocity: 0.8 },
            { id: 'n2', note: 'E4', start: 1, duration: 1, velocity: 0.8 },
            { id: 'n3', note: 'G4', start: 2, duration: 1, velocity: 0.8 },
            { id: 'n4', note: 'B4', start: 3, duration: 1, velocity: 0.8 },
            { id: 'n5', note: 'A4', start: 4, duration: 1, velocity: 0.8 },
            { id: 'n6', note: 'C5', start: 5, duration: 1, velocity: 0.8 },
            { id: 'n7', note: 'F4', start: 6, duration: 2, velocity: 0.8 },
          ]
        },
        {
          id: 'clip-2',
          trackId: 'track-2',
          arrangementId: 'main',
          start: 0,
          duration: 16,
          type: 'midi',
          color: '#ef4444',
          notes: [
            { id: 'b1', note: 'C2', start: 0, duration: 4, velocity: 1.0 },
            { id: 'b2', note: 'A1', start: 4, duration: 2, velocity: 1.0 },
            { id: 'b3', note: 'F1', start: 6, duration: 2, velocity: 1.0 },
          ]
        },
        {
          id: 'clip-3',
          trackId: 'track-3',
          arrangementId: 'main',
          start: 0,
          duration: 16,
          type: 'midi',
          color: '#f59e0b',
          notes: [
            { id: 'd1', note: 'C2', start: 0, duration: 0.5, velocity: 1 },
            { id: 'd2', note: 'D2', start: 1, duration: 0.5, velocity: 1 },
            { id: 'd3', note: 'C2', start: 2, duration: 0.5, velocity: 1 },
            { id: 'd4', note: 'C2', start: 2.5, duration: 0.5, velocity: 1 },
            { id: 'd5', note: 'D2', start: 3, duration: 0.5, velocity: 1 },
            { id: 'd6', note: 'C2', start: 4, duration: 0.5, velocity: 1 },
            { id: 'd7', note: 'D2', start: 5, duration: 0.5, velocity: 1 },
            { id: 'd8', note: 'C2', start: 6, duration: 0.5, velocity: 1 },
            { id: 'd9', note: 'D2', start: 7, duration: 0.5, velocity: 1 },
          ]
        }
      ],
      buses: createDefaultBuses(),
      masterInserts: [],
      automationLanes: [],
      selectedTrackId: 'track-1',
      
      setProjectName: (name) => set({ projectName: name, isDirty: true }),
      setProjectMeta: (updates) => set(state => ({
        projectName: updates.projectName !== undefined ? (updates.projectName.trim() || state.projectName) : state.projectName,
        projectAuthor: updates.projectAuthor !== undefined ? updates.projectAuthor.slice(0, 120) : state.projectAuthor,
        projectDescription: updates.projectDescription !== undefined ? updates.projectDescription.slice(0, 2000) : state.projectDescription,
        projectTags: updates.projectTags !== undefined
          ? [...new Set(updates.projectTags.map(tag => tag.trim()).filter(Boolean))].slice(0, 20)
          : state.projectTags,
        sampleRate: updates.sampleRate !== undefined && [44100, 48000, 88200, 96000].includes(updates.sampleRate)
          ? updates.sampleRate : state.sampleRate,
        bitDepth: updates.bitDepth !== undefined && [16, 24, 32].includes(updates.bitDepth)
          ? updates.bitDepth : state.bitDepth,
        isDirty: true,
      })),
      setDirty: (dirty) => set({ isDirty: dirty }),

      setBpm: (bpm) => set(state => {
        const clamped = Math.max(20, Math.min(300, Number.isFinite(bpm) ? bpm : state.bpm));
        const base = state.tempoEvents.length > 0
          ? state.tempoEvents.map((event, index) => index === 0 ? { ...event, beat: 0, bpm: clamped } : event)
          : [{ beat: 0, bpm: clamped }];
        const tempoEvents = normalizeTempoEvents(base, clamped);
        return { bpm: tempoEvents[0].bpm, tempoEvents, isDirty: true };
      }),
      setTimeSignature: (ts) => set(state => {
        const base = state.timeSignatureEvents.length > 0
          ? state.timeSignatureEvents.map((event, index) => index === 0 ? { ...event, beat: 0, numerator: ts[0], denominator: ts[1] } : event)
          : [{ beat: 0, numerator: ts[0], denominator: ts[1] }];
        const timeSignatureEvents = normalizeTimeSignatureEvents(base, ts);
        const timeSignature: [number, number] = [timeSignatureEvents[0].numerator, timeSignatureEvents[0].denominator];
        return {
          timeSignature,
          timeSignatureEvents,
          snapGridSize: state.snapMode === 'bar' ? resolveSnapBeats('bar', timeSignature) : state.snapGridSize,
          isDirty: true,
        };
      }),
      setTempoEvents: (events) => set(state => {
        const tempoEvents = normalizeTempoEvents(events, state.bpm);
        return { tempoEvents, bpm: tempoEvents[0].bpm, isDirty: true };
      }),
      addTempoEvent: (beat, bpm) => set(state => {
        const tempoEvents = normalizeTempoEvents([...state.tempoEvents, { beat: Math.max(0, beat), bpm }], state.bpm);
        return { tempoEvents, bpm: tempoEvents[0].bpm, isDirty: true };
      }),
      updateTempoEvent: (index, updates) => set(state => {
        const next = state.tempoEvents.map((event, i) => i === index ? { ...event, ...updates } : event);
        const tempoEvents = normalizeTempoEvents(next, state.bpm);
        return { tempoEvents, bpm: tempoEvents[0].bpm, isDirty: true };
      }),
      removeTempoEvent: (index) => set(state => {
        if (index < 0 || index >= state.tempoEvents.length) return state;
        const remaining = state.tempoEvents.filter((_, i) => i !== index);
        const tempoEvents = normalizeTempoEvents(remaining, state.bpm);
        return { tempoEvents, bpm: tempoEvents[0].bpm, isDirty: true };
      }),
      setTimeSignatureEvents: (events) => set(state => {
        const timeSignatureEvents = normalizeTimeSignatureEvents(events, state.timeSignature);
        const timeSignature: [number, number] = [timeSignatureEvents[0].numerator, timeSignatureEvents[0].denominator];
        return {
          timeSignatureEvents,
          timeSignature,
          snapGridSize: state.snapMode === 'bar' ? resolveSnapBeats('bar', timeSignature) : state.snapGridSize,
          isDirty: true,
        };
      }),
      addTimeSignatureEvent: (beat, numerator, denominator) => set(state => {
        const timeSignatureEvents = normalizeTimeSignatureEvents(
          [...state.timeSignatureEvents, { beat: Math.max(0, beat), numerator, denominator }],
          state.timeSignature,
        );
        return { timeSignatureEvents, isDirty: true };
      }),
      updateTimeSignatureEvent: (index, updates) => set(state => {
        const next = state.timeSignatureEvents.map((event, i) => i === index ? { ...event, ...updates } : event);
        const timeSignatureEvents = normalizeTimeSignatureEvents(next, state.timeSignature);
        const timeSignature: [number, number] = [timeSignatureEvents[0].numerator, timeSignatureEvents[0].denominator];
        return { timeSignatureEvents, timeSignature, isDirty: true };
      }),
      removeTimeSignatureEvent: (index) => set(state => {
        if (index < 0 || index >= state.timeSignatureEvents.length) return state;
        const remaining = state.timeSignatureEvents.filter((_, i) => i !== index);
        const timeSignatureEvents = normalizeTimeSignatureEvents(remaining, state.timeSignature);
        const timeSignature: [number, number] = [timeSignatureEvents[0].numerator, timeSignatureEvents[0].denominator];
        return { timeSignatureEvents, timeSignature, isDirty: true };
      }),
      setSwing: (updates) => set(state => ({ swing: normalizeSwing({ ...state.swing, ...updates }), isDirty: true })),
      setKeySignature: (updates) => set(state => ({ keySignature: normalizeKeySignature({ ...state.keySignature, ...updates }), isDirty: true })),
      setZoom: (zoom) => set({ zoom: Math.max(5, Math.min(160, zoom)) }),
      setFollowPlayhead: (follow) => set({ followPlayhead: follow }),
      setSnapGridSize: (size) => set({ snapGridSize: size }),
      setSnapMode: (mode) => set(state => ({ snapMode: mode, snapGridSize: resolveSnapBeats(mode, state.timeSignature) })),
      setSnapToGrid: (snap) => set({ snapToGrid: snap }),
      setBottomPanel: (panel) => set({ bottomPanel: panel }),
      setMixerViewMode: (mode) => set({ mixerViewMode: mode }),
      setPanelHeight: (height) => set({ panelHeight: height }),
      setPanelFullScreen: (fs) => set({ panelFullScreen: fs }),
      setSidebarWidth: (width) => set({ sidebarWidth: Math.max(160, Math.min(600, width)) }),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      setExportModalOpen: (open) => set({ exportModalOpen: open }),
      setLastNoteDuration: (duration) => set({ lastNoteDuration: duration }),
      toggleLoop: () => set((state) => ({ isLooping: !state.isLooping, isDirty: true })),
      setLoopRegion: (start, end) => set({ loopStart: start, loopEnd: end, isDirty: true }),
      toggleMetronome: () => set((state) => ({ metronomeOn: !state.metronomeOn, isDirty: true })),
      setMetronomeVolume: (volume) => set({ metronomeVolume: volume, isDirty: true }),
      setMetronomeSound: (sound) => set({ metronomeSound: sound, isDirty: true }),
      setMetronomeSubdivisions: (subdivisions) => set({ metronomeSubdivisions: subdivisions, isDirty: true }),
      setMasterVolume: (volume) => set({ masterVolume: volume, isDirty: true }),
      updateRecordSettings: (updates) => set(state => ({ recordSettings: normalizeRecordSettings({ ...state.recordSettings, ...updates }), isDirty: true })),
      toggleTheme: (mode) => set((state) => {
        let newTheme = mode;
        if (!newTheme) {
          if (state.theme === 'system') newTheme = 'dark';
          else if (state.theme === 'dark') newTheme = 'light';
          else newTheme = 'system';
        }
        
        const root = document.documentElement;
        root.classList.remove('dark', 'light');
        if (newTheme === 'system') {
          if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
            root.classList.add('dark');
          }
        } else if (newTheme === 'dark') {
          root.classList.add('dark');
        }
        
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('duckdaw_theme', newTheme!);
        }
        return { theme: newTheme! };
      }),
      loadProject: (data) => set((state) => {
        const arrangements = data.arrangements?.length
          ? data.arrangements
          : [{ id: 'main', name: 'Main Arrangement' }];
        const activeArrangementId = data.activeArrangementId != null
          && arrangements.some(arrangement => arrangement.id === data.activeArrangementId)
          ? data.activeArrangementId
          : arrangements[0].id;
        const clips = (data.clips ?? []).map(clip => ({
          ...clip,
          arrangementId: clip.arrangementId ?? activeArrangementId,
        }));
        revokeUnusedBlobUrls([...state.clips, ...state.clipboardClips], clips);

        const legacyBpm = data.bpm ?? 120;
        const legacySignature = data.timeSignature ?? [4, 4];
        const tempoEvents = normalizeTempoEvents(data.tempoEvents, legacyBpm);
        const timeSignatureEvents = normalizeTimeSignatureEvents(data.timeSignatureEvents, legacySignature);
        const bpm = tempoEvents[0].bpm;
        const timeSignature: [number, number] = [timeSignatureEvents[0].numerator, timeSignatureEvents[0].denominator];

        return {
          projectId: data.projectId ?? crypto.randomUUID(),
          createdAt: data.createdAt ?? new Date().toISOString(),
          projectName: data.projectName ?? 'New Project',
          projectAuthor: data.projectAuthor ?? '',
          projectDescription: data.projectDescription ?? '',
          projectTags: Array.isArray(data.projectTags) ? data.projectTags.filter((tag): tag is string => typeof tag === 'string') : [],
          sampleRate: [44100, 48000, 88200, 96000].includes(data.sampleRate ?? 0) ? data.sampleRate! : 48000,
          bitDepth: [16, 24, 32].includes(data.bitDepth ?? 0) ? data.bitDepth! : 24,
          bpm,
          timeSignature,
          tempoEvents,
          timeSignatureEvents,
          swing: normalizeSwing(data.swing),
          keySignature: normalizeKeySignature(data.keySignature),
          isLooping: data.isLooping ?? false,
          loopStart: data.loopStart ?? 0,
          loopEnd: data.loopEnd ?? 16,
          metronomeOn: data.metronomeOn ?? false,
          metronomeVolume: data.metronomeVolume ?? 0.8,
          metronomeSound: data.metronomeSound ?? 'cute',
          metronomeSubdivisions: data.metronomeSubdivisions ?? 1,
          masterVolume: data.masterVolume ?? 0.8,
          recordSettings: normalizeRecordSettings(data.recordSettings),
          tracks: data.tracks ?? [],
          clips,
          buses: data.buses ?? createDefaultBuses(),
          masterInserts: data.masterInserts ?? [],
          automationLanes: data.automationLanes ?? [],
          markers: data.markers ?? [],
          arrangements,
          activeArrangementId,
          isPlaying: false,
          projectLoadVersion: state.projectLoadVersion + 1,
          isRecording: false,
          isMicRecording: false,
          selectedTrackId: null,
          selectedClipIds: [],
          selectedNoteIds: [],
          clipboardClips: [],
          clipboardNotes: [],
          exportModalOpen: false,
          visualWindows: {},
          visualWindowOrder: 0,
          isDirty: false,
        };
      }),
      getProjectData: () => {
        const state = get();
        return {
          projectId: state.projectId,
          createdAt: state.createdAt,
          projectName: state.projectName,
          projectAuthor: state.projectAuthor,
          projectDescription: state.projectDescription,
          projectTags: state.projectTags,
          sampleRate: state.sampleRate,
          bitDepth: state.bitDepth,
          bpm: state.bpm,
          timeSignature: state.timeSignature,
          tempoEvents: state.tempoEvents,
          timeSignatureEvents: state.timeSignatureEvents,
          swing: state.swing,
          keySignature: state.keySignature,
          isLooping: state.isLooping,
          loopStart: state.loopStart,
          loopEnd: state.loopEnd,
          metronomeOn: state.metronomeOn,
          metronomeVolume: state.metronomeVolume,
          metronomeSound: state.metronomeSound,
          metronomeSubdivisions: state.metronomeSubdivisions,
          masterVolume: state.masterVolume,
          recordSettings: state.recordSettings,
          tracks: state.tracks,
          clips: state.clips,
          buses: state.buses,
          masterInserts: state.masterInserts,
          automationLanes: state.automationLanes,
          markers: state.markers,
          arrangements: state.arrangements,
          activeArrangementId: state.activeArrangementId,
        };
      },
      togglePlay: () => set((state) => ({ isPlaying: !state.isPlaying })),
      stop: () => set({ isPlaying: false, isRecording: false, isMicRecording: false }),
      addTrack: (type, instrument) => set((state) => {
        const resolvedInstrument = type === 'midi' ? (instrument ?? 'synth') : undefined;
        const newTrack: Track = {
          id: generateId(),
          name: `${type === 'midi' ? 'Inst' : 'Audio'} ${state.tracks.length + 1}`,
          type,
          volume: 0.8,
          pan: 0,
          isMuted: false,
          isSolo: false,
          instrument: resolvedInstrument,
          color: getRandomColor(),
          reverb: 0,
          delay: 0,
          env: resolvedInstrument === 'synth' ? { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 } : undefined
        };
        return { tracks: [...state.tracks, newTrack], selectedTrackId: newTrack.id, isDirty: true };
      }),
      deleteTrack: (id) => set((state) => {
          // Blob URLs are NOT revoked here: undo can restore the deleted clips.
          // They are reclaimed on project load/new, which clears undo history.
          const clips = state.clips.filter(clip => clip.trackId !== id);
          const visualWindows = Object.fromEntries(
            Object.entries(state.visualWindows).filter(([, window]) =>
              !(window.target.kind === 'track' && window.target.id === id),
            ),
          );
          return {
            tracks: state.tracks.filter(track => track.id !== id),
            clips,
            visualWindows,
            automationLanes: state.automationLanes.filter(lane => lane.target.trackId !== id),
            selectedTrackId: state.selectedTrackId === id ? null : state.selectedTrackId,
            selectedClipIds: state.selectedClipIds.filter(clipId => state.clips.find(clip => clip.id === clipId)?.trackId !== id),
            isDirty: true
          };
      }),
      reorderTrack: (id, index) => set((state) => {
        const fromIndex = state.tracks.findIndex(t => t.id === id);
        if (fromIndex === -1) return state;
        const track = state.tracks[fromIndex];
        const newTracks = state.tracks.filter(t => t.id !== id);
        // index is an insertion slot in the ORIGINAL array; removing the source
        // shifts every later slot left by one.
        const insertAt = Math.max(0, Math.min(newTracks.length, fromIndex < index ? index - 1 : index));
        newTracks.splice(insertAt, 0, track);
        return { tracks: newTracks, isDirty: true };
      }),
      addClip: (trackId, start, bufferUrl, duration, mimeType) => set((state) => {
        const track = state.tracks.find(t => t.id === trackId);
        if (!track) return state;
        const newDuration = duration || beatsPerBar(state.timeSignature);
        const newClip: Clip = {
          id: generateId(),
          trackId,
          arrangementId: state.activeArrangementId ?? state.arrangements[0]?.id ?? 'main',
          start,
          duration: newDuration,
          originalDuration: duration,
          type: track.type,
          notes: [],
          color: track.color,
          bufferUrl,
          mimeType
        };
        return { clips: [...state.clips, newClip], selectedClipIds: [newClip.id], isDirty: true };
      }),
      duplicateClip: (clipId) => set((state) => {
        const clip = state.clips.find(c => c.id === clipId);
        if (!clip) return state;
        const newClip: Clip = {
          ...clip,
          id: generateId(),
          start: clip.start + clip.duration
        };
        if (clip.notes) {
          newClip.notes = clip.notes.map(n => ({ ...n, id: generateId() }));
        }
        return { clips: [...state.clips, newClip], selectedClipIds: [newClip.id], isDirty: true };
      }),
      deleteClip: (clipId) => set((state) => {
          // Keep Blob URLs alive so undo can restore audio clips (see deleteTrack).
          const clips = state.clips.filter(clip => clip.id !== clipId);
          const removedNoteIds = new Set(state.clips.find(clip => clip.id === clipId)?.notes?.map(n => n.id) ?? []);
          return {
            clips,
            selectedClipIds: state.selectedClipIds.filter(id => id !== clipId),
            selectedNoteIds: state.selectedNoteIds.filter(id => !removedNoteIds.has(id)),
            isDirty: true
          };
      }),
      deleteClips: (clipIds) => set((state) => {
        const ids = new Set(clipIds);
        const removedNoteIds = new Set(state.clips.filter(clip => ids.has(clip.id)).flatMap(clip => clip.notes?.map(n => n.id) ?? []));
        return {
          clips: state.clips.filter(clip => !ids.has(clip.id)),
          selectedClipIds: state.selectedClipIds.filter(id => !ids.has(id)),
          selectedNoteIds: state.selectedNoteIds.filter(id => !removedNoteIds.has(id)),
          isDirty: true,
        };
      }),
      duplicateClips: (clipIds) => set((state) => {
        const ids = new Set(clipIds);
        const sources = state.clips.filter(clip => ids.has(clip.id));
        if (sources.length === 0) return state;
        const copies = sources.map(clip => ({
          ...clip,
          id: generateId(),
          start: clip.start + clip.duration,
          notes: clip.notes ? clip.notes.map(n => ({ ...n, id: generateId() })) : [],
        }));
        return {
          clips: [...state.clips, ...copies],
          selectedClipIds: copies.map(clip => clip.id),
          isDirty: true,
        };
      }),
      selectTrack: (id) => set({ selectedTrackId: id }),
      selectClip: (id, multi = false) => set((state) => {
        if (!id) return { selectedClipIds: [] };
        if (multi) {
          if (state.selectedClipIds.includes(id)) {
            return { selectedClipIds: state.selectedClipIds.filter(c => c !== id) };
          }
          return { selectedClipIds: [...state.selectedClipIds, id] };
        }
        const clip = state.clips.find(c => c.id === id);
        if (clip) {
           return { selectedClipIds: [id], selectedTrackId: clip.trackId };
        }
        return { selectedClipIds: [id] };
      }),
      selectNote: (id, multi = false) => set((state) => {
        if (!id) return { selectedNoteIds: [] };
        if (multi) {
          if (state.selectedNoteIds.includes(id)) {
            return { selectedNoteIds: state.selectedNoteIds.filter(n => n !== id) };
          }
          return { selectedNoteIds: [...state.selectedNoteIds, id] };
        }
        return { selectedNoteIds: [id] };
      }),
      setClipboard: (type, items) => set(() => {
         if (type === 'clips') return { clipboardClips: items.map(item => structuredClone(item)), clipboardNotes: [] };
         return { clipboardNotes: items.map(item => structuredClone(item)), clipboardClips: [] };
      }),
      pasteClips: (startBeat, targetTrackId) => set((state) => {
        if (state.clipboardClips.length === 0) return state;
        const earliestStart = Math.min(...state.clipboardClips.map(clip => clip.start));
        const pasted = state.clipboardClips.flatMap(source => {
          const destinationTrackId = targetTrackId ?? source.trackId;
          const destinationTrack = state.tracks.find(track => track.id === destinationTrackId);
          if (!destinationTrack || destinationTrack.type !== source.type) return [];
          return [{
            ...structuredClone(source),
            id: generateId(),
            trackId: destinationTrackId,
            arrangementId: state.activeArrangementId ?? state.arrangements[0]?.id ?? 'main',
            start: Math.max(0, startBeat + source.start - earliestStart),
            notes: source.notes.map(note => ({ ...note, id: generateId() })),
          }];
        });
        if (pasted.length === 0) return state;
        return {
          clips: [...state.clips, ...pasted],
          selectedClipIds: pasted.map(clip => clip.id),
          isDirty: true,
        };
      }),
      updateTrack: (id, updates) => set((state) => ({
        tracks: state.tracks.map(t => t.id === id ? { ...t, ...updates } : t),
        isDirty: true
      })),
      addBus: (name) => set((state) => ({
        buses: [...state.buses, {
          id: generateId(), name: name ?? `Bus ${state.buses.length + 1}`,
          volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: getRandomColor(),
          insertEffects: [], outputBus: MASTER_BUS_ID,
        }],
        isDirty: true,
      })),
      updateBus: (id, updates) => set((state) => ({
        buses: state.buses.map(bus => bus.id === id ? { ...bus, ...updates } : bus),
        isDirty: true,
      })),
      deleteBus: (id) => set((state) => ({
        buses: state.buses.filter(bus => bus.id !== id).map(bus => bus.outputBus === id ? { ...bus, outputBus: MASTER_BUS_ID } : bus),
        automationLanes: state.automationLanes.filter(lane => lane.target.busId !== id && lane.target.effectId !== id),
        tracks: state.tracks.map(track => ({
          ...track,
          outputBus: track.outputBus === id ? MASTER_BUS_ID : track.outputBus,
          sends: (track.sends ?? []).filter(send => send.busId !== id),
        })),
        visualWindows: Object.fromEntries(
          Object.entries(state.visualWindows).filter(([, window]) =>
            !(window.target.kind === 'bus' && window.target.id === id),
          ),
        ),
        isDirty: true,
      })),
      addEffect: (target, pluginId) => set((state) => {
        const visualPlugin = getVisualPlugin(pluginId);
        if (visualPlugin) {
          if (target.kind === 'track') {
            const track = state.tracks.find(candidate => candidate.id === target.id);
            if (!track || !visualPlugin.trackTypes.includes(track.type)) return state;
          } else if (target.kind === 'bus') {
            const bus = state.buses.find(candidate => candidate.id === target.id);
            if (!bus || !visualPlugin.trackTypes.includes('audio')) return state;
          } else if (!visualPlugin.trackTypes.includes('audio')) {
            return state;
          }
        }
        const effectId = generateId();
        const next: Partial<DAWState> = {
          ...withEffects(state, target, list => [...list, { id: effectId, pluginId, params: {}, bypass: false }]),
          isDirty: true,
        };
        if (!visualPlugin) return next;
        const order = state.visualWindowOrder + 1;
        const openCount = Object.values(state.visualWindows).filter(window => window.open).length;
        const position = cascadeVisualWindowPosition(openCount);
        const windowTarget: EffectTarget = target.kind === 'master'
          ? { kind: 'master' }
          : { kind: target.kind, id: target.id };
        return {
          ...next,
          visualWindows: {
            ...state.visualWindows,
            [effectId]: {
              effectId,
              ...(target.kind === 'track' ? { trackId: target.id } : {}),
              target: windowTarget,
              open: true,
              pinned: false,
              x: position.x,
              y: position.y,
              order,
            },
          },
          visualWindowOrder: order,
        };
      }),
      updateEffect: (target, effectId, updates) => set((state) => ({
        ...withEffects(state, target, list => list.map(effect => effect.id === effectId ? { ...effect, ...updates } : effect)),
        isDirty: true,
      })),
      removeEffect: (target, effectId) => set((state) => {
        const next: Partial<DAWState> = {
          ...withEffects(state, target, list => list.filter(effect => effect.id !== effectId)),
          isDirty: true,
        };
        if (!state.visualWindows[effectId]) return next;
        const { [effectId]: _removed, ...visualWindows } = state.visualWindows;
        return { ...next, visualWindows };
      }),
      reorderEffect: (target, effectId, toIndex) => set((state) => ({
        ...withEffects(state, target, list => {
          const from = list.findIndex(effect => effect.id === effectId);
          if (from === -1) return list;
          const next = list.filter(effect => effect.id !== effectId);
          const insertAt = Math.max(0, Math.min(next.length, from < toIndex ? toIndex - 1 : toIndex));
          next.splice(insertAt, 0, list[from]);
          return next;
        }),
        isDirty: true,
      })),
      toggleVisualWindow: (target, effectId) => set((state) => {
        const existing = state.visualWindows[effectId];
        if (existing?.open) {
          return {
            visualWindows: {
              ...state.visualWindows,
              [effectId]: { ...existing, open: false },
            },
          };
        }
        const effect = effectsForTarget(state, target)?.find(candidate => candidate.id === effectId);
        if (!effect || !getVisualPlugin(effect.pluginId)) return state;
        const order = state.visualWindowOrder + 1;
        const openCount = Object.values(state.visualWindows).filter(window => window.open).length;
        const position = existing
          ? { x: existing.x, y: existing.y }
          : cascadeVisualWindowPosition(openCount);
        const windowTarget: EffectTarget = target.kind === 'master'
          ? { kind: 'master' }
          : { kind: target.kind, id: target.id };
        return {
          visualWindows: {
            ...state.visualWindows,
            [effectId]: existing
              ? { ...existing, target: windowTarget, open: true, order }
              : {
                  effectId,
                  ...(target.kind === 'track' ? { trackId: target.id } : {}),
                  target: windowTarget,
                  open: true,
                  pinned: false,
                  x: position.x,
                  y: position.y,
                  order,
                },
          },
          visualWindowOrder: order,
        };
      }),
      closeVisualWindow: (effectId) => set((state) => {
        const existing = state.visualWindows[effectId];
        if (!existing?.open) return state;
        return {
          visualWindows: {
            ...state.visualWindows,
            [effectId]: { ...existing, open: false },
          },
        };
      }),
      minimizeUnpinnedVisualWindows: () => set((state) => {
        const entries = Object.entries(state.visualWindows);
        if (!entries.some(([, window]) => window.open && !window.pinned)) return state;
        return {
          visualWindows: Object.fromEntries(entries.map(([id, window]) =>
            [id, window.open && !window.pinned ? { ...window, open: false } : window])),
        };
      }),
      setVisualWindowPinned: (effectId, pinned) => set((state) => {
        const existing = state.visualWindows[effectId];
        if (!existing || existing.pinned === pinned) return state;
        const order = state.visualWindowOrder + 1;
        return {
          visualWindows: {
            ...state.visualWindows,
            [effectId]: { ...existing, pinned, order },
          },
          visualWindowOrder: order,
        };
      }),
      setVisualWindowPosition: (effectId, x, y) => set((state) => {
        const existing = state.visualWindows[effectId];
        if (!existing || (existing.x === x && existing.y === y)) return state;
        return {
          visualWindows: {
            ...state.visualWindows,
            [effectId]: { ...existing, x, y },
          },
        };
      }),
      focusVisualWindow: (effectId) => set((state) => {
        const existing = state.visualWindows[effectId];
        if (!existing?.open || existing.order >= state.visualWindowOrder) return state;
        const order = state.visualWindowOrder + 1;
        return {
          visualWindows: {
            ...state.visualWindows,
            [effectId]: { ...existing, order },
          },
          visualWindowOrder: order,
        };
      }),
      addSend: (trackId, busId) => set((state) => ({
        tracks: state.tracks.map(track => track.id === trackId ? { ...track, sends: [...(track.sends ?? []), { id: generateId(), busId, level: 0.5, preFader: false }] } : track),
        isDirty: true,
      })),
      updateSend: (trackId, sendId, updates) => set((state) => ({
        tracks: state.tracks.map(track => track.id === trackId ? { ...track, sends: (track.sends ?? []).map(send => send.id === sendId ? { ...send, ...updates } : send) } : track),
        isDirty: true,
      })),
      removeSend: (trackId, sendId) => set((state) => ({
        tracks: state.tracks.map(track => track.id === trackId ? { ...track, sends: (track.sends ?? []).filter(send => send.id !== sendId) } : track),
        isDirty: true,
      })),
      setTrackOutput: (trackId, outputBus) => set((state) => ({
        tracks: state.tracks.map(track => track.id === trackId ? { ...track, outputBus } : track),
        isDirty: true,
      })),
      setBusOutput: (busId, outputBus) => set((state) => {
        if (outputBus !== MASTER_BUS_ID) {
          const seen = new Set<string>();
          let cursor = outputBus;
          while (cursor !== MASTER_BUS_ID && !seen.has(cursor)) {
            if (cursor === busId) return state;
            seen.add(cursor);
            const next = state.buses.find(bus => bus.id === cursor);
            if (!next) break;
            cursor = next.outputBus;
          }
        }
        return { buses: state.buses.map(bus => bus.id === busId ? { ...bus, outputBus } : bus), isDirty: true };
      }),
      updateClip: (id, updates) => set((state) => {
        const clip = state.clips.find(candidate => candidate.id === id);
        if (!clip) return state;
        if (updates.trackId != null) {
          const targetTrack = state.tracks.find(track => track.id === updates.trackId);
          if (!targetTrack || targetTrack.type !== clip.type) return state;
        }
        const clamped = { ...updates };
        // Negative starts serialize fine but are rejected on reload — clamp at the source.
        if (clamped.start != null) clamped.start = Math.max(0, clamped.start);
        if (clamped.duration != null) clamped.duration = Math.max(0.015625, clamped.duration);
        if (clamped.offset != null) clamped.offset = Math.max(0, clamped.offset);
        if (clamped.fadeIn != null) clamped.fadeIn = Math.max(0, clamped.fadeIn);
        if (clamped.fadeOut != null) clamped.fadeOut = Math.max(0, clamped.fadeOut);
        if (clamped.gain != null) clamped.gain = Math.max(-60, Math.min(24, clamped.gain));
        if (clamped.loopLength != null) clamped.loopLength = Math.max(0.015625, clamped.loopLength);
        if (clamped.stretchRatio != null) clamped.stretchRatio = Math.max(0.25, Math.min(4, clamped.stretchRatio));
        if (clamped.pitchSemitones != null) clamped.pitchSemitones = Math.max(-24, Math.min(24, clamped.pitchSemitones));
        return {
          clips: state.clips.map(candidate => candidate.id === id ? { ...candidate, ...clamped } : candidate),
          isDirty: true
        };
      }),
      splitClipsAt: (beat, clipIds) => set((state) => {
        const targetIds = clipIds ?? state.selectedClipIds;
        if (targetIds.length === 0) return state;
        const idSet = new Set(targetIds);
        const nextClips: Clip[] = [];
        const newSelected: string[] = [];
        let changed = false;
        for (const clip of state.clips) {
          if (!idSet.has(clip.id)) { nextClips.push(clip); continue; }
          const result = splitClipAt(clip, beat, generateId);
          if (!result) { nextClips.push(clip); continue; }
          changed = true;
          nextClips.push(result.left, result.right);
          newSelected.push(result.left.id, result.right.id);
        }
        if (!changed) return state;
        return { clips: nextClips, selectedClipIds: newSelected, isDirty: true };
      }),
      cropClipsToRange: (rangeStart, rangeEnd, clipIds) => set((state) => {
        const targetIds = clipIds ?? state.selectedClipIds;
        if (targetIds.length === 0) return state;
        const idSet = new Set(targetIds);
        let changed = false;
        const nextClips: Clip[] = [];
        for (const clip of state.clips) {
          if (!idSet.has(clip.id)) { nextClips.push(clip); continue; }
          const cropped = cropClipToRange(clip, rangeStart, rangeEnd);
          if (!cropped) { nextClips.push(clip); continue; }
          if (cropped.start !== clip.start || cropped.duration !== clip.duration || cropped.offset !== clip.offset) changed = true;
          nextClips.push(cropped);
        }
        if (!changed) return state;
        return { clips: nextClips, isDirty: true };
      }),
      glueClips: (clipIds) => set((state) => {
        const targetIds = clipIds ?? state.selectedClipIds;
        if (targetIds.length < 2) return state;
        const idSet = new Set(targetIds);
        const selected = state.clips.filter(clip => idSet.has(clip.id));
        const groups = new Map<string, Clip[]>();
        for (const clip of selected) {
          const key = `${clip.arrangementId}:${clip.trackId}:${clip.type}`;
          const list = groups.get(key);
          if (list) list.push(clip); else groups.set(key, [clip]);
        }
        const consumed = new Set<string>();
        const additions: Clip[] = [];
        for (const group of groups.values()) {
          if (group.length < 2) continue;
          const glued = glueClipList(group, generateId);
          if (!glued) continue;
          group.forEach(clip => consumed.add(clip.id));
          additions.push(glued);
        }
        if (additions.length === 0) return state;
        return {
          clips: [...state.clips.filter(clip => !consumed.has(clip.id)), ...additions],
          selectedClipIds: additions.map(clip => clip.id),
          isDirty: true,
        };
      }),
      reverseClips: (clipIds) => set((state) => {
        const targetIds = new Set(clipIds ?? state.selectedClipIds);
        if (targetIds.size === 0) return state;
        let changed = false;
        const clips = state.clips.map(clip => {
          if (!targetIds.has(clip.id) || clip.type !== 'audio') return clip;
          changed = true;
          return { ...clip, reverse: !clip.reverse };
        });
        if (!changed) return state;
        return { clips, isDirty: true };
      }),
      setClipGain: (gainDb, clipIds) => set((state) => {
        const targetIds = new Set(clipIds ?? state.selectedClipIds);
        if (targetIds.size === 0) return state;
        const gain = Math.max(-60, Math.min(24, gainDb));
        return {
          clips: state.clips.map(clip => targetIds.has(clip.id) ? { ...clip, gain } : clip),
          isDirty: true,
        };
      }),
      normalizeClips: (clipIds) => set((state) => {
        const targetIds = new Set(clipIds ?? state.selectedClipIds);
        if (targetIds.size === 0) return state;
        let changed = false;
        const clips = state.clips.map(clip => {
          if (!targetIds.has(clip.id) || clip.type !== 'midi' || !clip.notes?.length) return clip;
          const peak = Math.max(...clip.notes.map(note => note.velocity));
          if (peak <= 0.0001) return clip;
          const scale = 0.9 / peak;
          changed = true;
          return {
            ...clip,
            gain: 0,
            notes: clip.notes.map(note => ({ ...note, velocity: Math.max(0, Math.min(1, note.velocity * scale)) })),
          };
        });
        if (!changed) return state;
        return { clips, isDirty: true };
      }),
      quantizeClips: (grid, clipIds) => set((state) => {
        const targetIds = new Set(clipIds ?? state.selectedClipIds);
        if (targetIds.size === 0 || grid <= 0) return state;
        return {
          clips: state.clips.map(clip => targetIds.has(clip.id)
            ? { ...clip, start: quantizeClipStart(clip.start, grid) }
            : clip),
          isDirty: true,
        };
      }),
      alignClipsToBeat: (beat, clipIds) => set((state) => {
        const targetIds = new Set(clipIds ?? state.selectedClipIds);
        if (targetIds.size === 0) return state;
        const start = Math.max(0, beat);
        return {
          clips: state.clips.map(clip => targetIds.has(clip.id) ? { ...clip, start } : clip),
          isDirty: true,
        };
      }),
      autoCrossfadeClips: (clipIds) => set((state) => {
        const targetIds = new Set(clipIds ?? state.selectedClipIds);
        if (targetIds.size === 0) return state;
        const groups = new Map<string, Clip[]>();
        for (const clip of state.clips) {
          if (!targetIds.has(clip.id) || clip.type !== 'audio') continue;
          const key = `${clip.arrangementId}:${clip.trackId}`;
          const list = groups.get(key);
          if (list) list.push(clip); else groups.set(key, [clip]);
        }
        const fades = new Map<string, { fadeIn?: number; fadeOut?: number }>();
        for (const group of groups.values()) {
          const sorted = [...group].sort((a, b) => a.start - b.start);
          for (let i = 0; i < sorted.length - 1; i++) {
            const prev = sorted[i];
            const next = sorted[i + 1];
            const overlap = prev.start + prev.duration - next.start;
            if (overlap <= 0.015625) continue;
            const prevFade = Math.max(prev.fadeOut ?? 0, Math.min(overlap, prev.duration));
            const nextFade = Math.max(next.fadeIn ?? 0, Math.min(overlap, next.duration));
            fades.set(prev.id, { ...fades.get(prev.id), fadeOut: prevFade });
            fades.set(next.id, { ...fades.get(next.id), fadeIn: nextFade });
          }
        }
        if (fades.size === 0) return state;
        return {
          clips: state.clips.map(clip => {
            const fade = fades.get(clip.id);
            return fade ? { ...clip, ...fade } : clip;
          }),
          isDirty: true,
        };
      }),
      importMidiTracks: (plans, options = {}) => set((state) => {
        const arrangementId = state.activeArrangementId ?? state.arrangements[0]?.id ?? 'main';
        const startBeat = Math.max(0, options.startBeat ?? 0);
        const tracksToAdd: Track[] = [];
        const clipsToAdd: Clip[] = [];
        let lastTrackId: string | null = null;
        for (const plan of plans) {
          if (!plan.notes || plan.notes.length === 0) continue;
          let targetTrack = plan.targetTrackId
            ? state.tracks.find(track => track.id === plan.targetTrackId && track.type === 'midi')
            : undefined;
          if (!targetTrack) {
            const instrument: InstrumentType = plan.instrument ?? 'synth';
            targetTrack = {
              id: generateId(),
              name: plan.name || `MIDI ${state.tracks.length + tracksToAdd.length + 1}`,
              type: 'midi',
              volume: 0.8,
              pan: 0,
              isMuted: false,
              isSolo: false,
              instrument,
              color: getRandomColor(),
              reverb: 0,
              delay: 0,
              env: undefined,
            };
            tracksToAdd.push(targetTrack);
          }
          const notes: Note[] = plan.notes
            .filter(note => Number.isFinite(note.start) && Number.isFinite(note.duration) && note.duration > 0)
            .map(note => ({
              ...note,
              id: generateId(),
              start: Math.max(0, note.start),
              duration: Math.max(0.015625, note.duration),
              velocity: Math.max(0, Math.min(1, note.velocity)),
            }));
          if (notes.length === 0) continue;
          const contentEnd = Math.max(...notes.map(note => note.start + note.duration));
          const duration = Math.max(contentEnd, beatsPerBar(options.timeSignature ?? state.timeSignature));
          const clip: Clip = {
            id: generateId(),
            name: plan.name || 'MIDI Import',
            trackId: targetTrack.id,
            arrangementId,
            start: startBeat,
            duration,
            originalDuration: duration,
            type: 'midi',
            notes,
            color: targetTrack.color,
          };
          clipsToAdd.push(clip);
          lastTrackId = targetTrack.id;
        }
        if (clipsToAdd.length === 0) return state;
        const nextTracks = [...state.tracks, ...tracksToAdd];
        const nextBpm = options.bpm && Number.isFinite(options.bpm) && options.bpm >= 20 && options.bpm <= 400
          ? Math.round(options.bpm * 1000) / 1000
          : state.bpm;
        const nextTimeSignature = options.timeSignature
          && Number.isFinite(options.timeSignature[0]) && options.timeSignature[0] > 0
          && [1, 2, 4, 8, 16, 32].includes(options.timeSignature[1])
          ? options.timeSignature
          : state.timeSignature;
        return {
          tracks: nextTracks,
          clips: [...state.clips, ...clipsToAdd],
          selectedClipIds: clipsToAdd.map(clip => clip.id),
          selectedTrackId: lastTrackId ?? state.selectedTrackId,
          bpm: nextBpm,
          timeSignature: nextTimeSignature,
          isDirty: true,
        };
      }),
      addNote: (clipId, note) => set((state) => ({
        clips: state.clips.map(c => c.id === clipId ? { ...c, notes: [...(c.notes || []), clampNote(note)] } : c),
        isDirty: true
      })),
      addNotes: (clipId, notes) => set((state) => {
        if (notes.length === 0) return state;
        return {
          clips: state.clips.map(c => c.id === clipId ? { ...c, notes: [...(c.notes || []), ...notes.map(clampNote)] } : c),
          isDirty: true,
        };
      }),
      pasteNotes: (clipId, notes) => set((state) => {
        if (notes.length === 0) return state;
        const pasted = notes.map(note => clampNote({ ...note, id: generateId() }));
        return {
          clips: state.clips.map(c => c.id === clipId ? { ...c, notes: [...(c.notes || []), ...pasted] } : c),
          selectedNoteIds: pasted.map(note => note.id),
          isDirty: true,
        };
      }),
      updateNote: (clipId, noteId, updates) => set((state) => ({
        clips: state.clips.map(c => {
          if (c.id === clipId) {
            return {
              ...c,
              notes: c.notes?.map(n => n.id === noteId ? clampNote({ ...n, ...updates }) : n)
            };
          }
          return c;
        }),
        isDirty: true
      })),
      quantizeSelectedNotes: (clipId) => set((state) => {
        const snap = state.snapGridSize;
        if (!Number.isFinite(snap) || snap <= 0 || state.selectedNoteIds.length === 0) return state;

        return {
          clips: state.clips.map(c => {
            if (c.id === clipId && c.notes) {
              return {
                ...c,
                notes: c.notes.map(n => {
                  if (state.selectedNoteIds.includes(n.id)) {
                    const maxStart = Math.max(0, c.duration - n.duration);
                    const closestStart = Math.max(0, Math.min(maxStart, Math.round(n.start / snap) * snap));
                    return { ...n, start: closestStart };
                  }
                  return n;
                })
              };
            }
            return c;
          }),
          isDirty: true
        };
      }),
      deleteNote: (clipId, noteId) => set((state) => ({
        clips: state.clips.map(c => {
          if (c.id === clipId) {
            return { ...c, notes: c.notes?.filter(n => n.id !== noteId) };
          }
          return c;
        }),
        selectedNoteIds: state.selectedNoteIds.filter(id => id !== noteId),
        isDirty: true
      })),
      deleteNotes: (clipId, noteIds) => set((state) => {
        const ids = new Set(noteIds);
        return {
          clips: state.clips.map(c => c.id === clipId ? { ...c, notes: c.notes?.filter(n => !ids.has(n.id)) } : c),
          selectedNoteIds: state.selectedNoteIds.filter(id => !ids.has(id)),
          isDirty: true
        };
      }),
      toggleRecording: () => set((state) => ({ isRecording: !state.isRecording })),
      commitMidiRecording: (trackId, start, duration, notes) => set((state) => {
        const track = state.tracks.find(candidate => candidate.id === trackId);
        if (!track || track.type !== 'midi' || notes.length === 0) return state;
        const settings = normalizeRecordSettings(state.recordSettings);
        let processedNotes = notes;
        if (settings.quantizeOnRecord) {
          processedNotes = quantizeRecordedNotes(processedNotes, settings.quantizeGrid);
        }
        const punched = applyPunchToNotes(processedNotes, Math.max(0, start), {
          enabled: settings.punchEnabled,
          punchIn: settings.punchIn,
          punchOut: settings.punchOut,
        });
        if (punched.notes.length === 0) return state;
        const arrangementId = state.activeArrangementId ?? state.arrangements[0]?.id ?? 'main';
        const clipStart = punched.startBeat;
        const clipEnd = Math.max(
          punched.endBeat,
          clipStart + duration,
          ...punched.notes.map(note => clipStart + note.start + note.duration),
        );
        const clipDuration = Math.max(1 / 4, clipEnd - clipStart);
        const overlapping = state.clips.filter(candidate =>
          candidate.trackId === trackId
          && candidate.type === 'midi'
          && candidate.arrangementId === arrangementId
          && candidate.start < clipStart + clipDuration
          && candidate.start + candidate.duration > clipStart,
        );

        if (!settings.loopTakes && settings.mode === 'overdub' && overlapping.length > 0) {
          const target = overlapping[0];
          const added = punched.notes.map(note => ({
            ...note,
            id: generateId(),
            start: Math.max(0, clipStart + note.start - target.start),
          }));
          const existingNotes = target.notes ?? [];
          const nextDuration = Math.max(
            target.duration,
            ...added.map(note => note.start + note.duration),
          );
          return {
            clips: state.clips.map(candidate => candidate.id === target.id
              ? { ...candidate, notes: [...existingNotes, ...added], duration: nextDuration }
              : candidate),
            selectedClipIds: [target.id],
            isDirty: true,
          };
        }

        const baseClips = !settings.loopTakes && settings.mode === 'replace'
          ? state.clips.filter(candidate => !overlapping.some(overlap => overlap.id === candidate.id))
          : state.clips;
        const sameTrackNames = state.clips
          .filter(candidate => candidate.trackId === trackId && candidate.arrangementId === arrangementId && candidate.name)
          .map(candidate => candidate.name!);
        const clip: Clip = {
          id: generateId(),
          trackId,
          arrangementId,
          start: clipStart,
          duration: clipDuration,
          type: 'midi',
          notes: punched.notes.map(note => ({ ...note, id: generateId() })),
          color: track.color,
          name: settings.loopTakes ? nextTakeName(sameTrackNames) : 'MIDI Recording',
        };
        return {
          clips: [...baseClips, clip],
          selectedClipIds: [clip.id],
          isDirty: true,
        };
      }),
      toggleMicRecording: () => set((state) => ({ isMicRecording: !state.isMicRecording })),
      undo: () => {
        const temporalState = dawStore.temporal.getState();
        if (temporalState.pastStates.length === 0) return;
        const label = undoLabels.pop();
        if (label) redoLabels.push(label);
        temporalState.undo();
        set({ isDirty: true });
      },
      redo: () => {
        const temporalState = dawStore.temporal.getState();
        if (temporalState.futureStates.length === 0) return;
        const label = redoLabels.pop();
        if (label) undoLabels.push(label);
        temporalState.redo();
        set({ isDirty: true });
      },
      beginGesture: (label) => beginGesture(label),
      commitGesture: () => commitGesture(),
      cancelGesture: () => cancelGesture(),
      
      addAutomationLane: (target, initialValue) => {
        const id = generateId();
        set((state) => ({
          automationLanes: [...state.automationLanes, {
            id,
            target,
            points: [{ id: generateId(), beat: 0, value: initialValue ?? 0.75, curve: 'linear' }],
            visible: true,
            armed: true,
            collapsed: false,
          }],
          isDirty: true,
        }));
        return id;
      },
      removeAutomationLane: (id) => set((state) => ({
        automationLanes: state.automationLanes.filter(lane => lane.id !== id),
        isDirty: true,
      })),
      updateAutomationLane: (id, updates) => set((state) => ({
        automationLanes: state.automationLanes.map(lane => lane.id === id ? { ...lane, ...updates } : lane),
        isDirty: true,
      })),
      addAutomationPoint: (laneId, beat, value, curve = 'linear') => set((state) => ({
        automationLanes: state.automationLanes.map(lane => lane.id === laneId
          ? {
              ...lane,
              points: [...lane.points, { id: generateId(), beat: Math.max(0, beat), value: Math.min(1, Math.max(0, value)), curve }]
                .sort((a, b) => a.beat - b.beat),
            }
          : lane),
        isDirty: true,
      })),
      updateAutomationPoint: (laneId, pointId, updates) => set((state) => ({
        automationLanes: state.automationLanes.map(lane => lane.id === laneId
          ? {
              ...lane,
              points: lane.points
                .map(point => point.id === pointId
                  ? {
                      ...point,
                      ...updates,
                      beat: updates.beat !== undefined ? Math.max(0, updates.beat) : point.beat,
                      value: updates.value !== undefined ? Math.min(1, Math.max(0, updates.value)) : point.value,
                    }
                  : point)
                .sort((a, b) => a.beat - b.beat),
            }
          : lane),
        isDirty: true,
      })),
      deleteAutomationPoint: (laneId, pointId) => set((state) => ({
        automationLanes: state.automationLanes.map(lane => lane.id === laneId
          ? { ...lane, points: lane.points.filter(point => point.id !== pointId) }
          : lane),
        isDirty: true,
      })),
      deleteAutomationPoints: (laneId, pointIds) => set((state) => {
        const ids = new Set(pointIds);
        return {
          automationLanes: state.automationLanes.map(lane => lane.id === laneId
            ? { ...lane, points: lane.points.filter(point => !ids.has(point.id)) }
            : lane),
          isDirty: true,
        };
      }),
      addMarker: (position, name = 'Marker') => set((state) => ({
        markers: [...state.markers, { id: generateId(), name, position, color: getRandomColor() }],
        isDirty: true
      })),
      updateMarker: (id, updates) => set((state) => ({
        markers: state.markers.map(m => m.id === id ? { ...m, ...updates } : m),
        isDirty: true
      })),
      deleteMarker: (id) => set((state) => ({
        markers: state.markers.filter(m => m.id !== id),
        isDirty: true
      })),
      addArrangement: (name, copyCurrent = false) => set((state) => {
        const arrangement = { id: generateId(), name };
        const copiedClips = copyCurrent
          ? state.clips
              .filter(clip => clip.arrangementId === state.activeArrangementId)
              .map(clip => ({
                ...structuredClone(clip),
                id: generateId(),
                arrangementId: arrangement.id,
                notes: clip.notes.map(note => ({ ...note, id: generateId() })),
              }))
          : [];
        return {
          arrangements: [...state.arrangements, arrangement],
          clips: [...state.clips, ...copiedClips],
          activeArrangementId: arrangement.id,
          selectedClipIds: [],
          isDirty: true,
        };
      }),
      deleteArrangement: (id) => set((state) => {
        if (state.arrangements.length <= 1) return state;
        const arrangements = state.arrangements.filter(arrangement => arrangement.id !== id);
        if (arrangements.length === state.arrangements.length) return state;
        const activeArrangementId = state.activeArrangementId === id
          ? arrangements[0].id
          : state.activeArrangementId;
        const clips = state.clips.filter(clip => clip.arrangementId !== id);
        return {
          arrangements,
          clips,
          activeArrangementId,
          selectedClipIds: [],
          isDirty: true,
        };
      }),
      setArrangement: (id) => set((state) => state.arrangements.some(arrangement => arrangement.id === id)
        ? { activeArrangementId: id, selectedClipIds: [], isDirty: true }
        : state)
    }),
    {
      partialize: (state) => ({
        projectName: state.projectName,
        projectAuthor: state.projectAuthor,
        projectDescription: state.projectDescription,
        projectTags: state.projectTags,
        sampleRate: state.sampleRate,
        bitDepth: state.bitDepth,
        bpm: state.bpm,
        timeSignature: state.timeSignature,
        tempoEvents: state.tempoEvents,
        timeSignatureEvents: state.timeSignatureEvents,
        swing: state.swing,
        keySignature: state.keySignature,
        isLooping: state.isLooping,
        loopStart: state.loopStart,
        loopEnd: state.loopEnd,
        metronomeOn: state.metronomeOn,
        metronomeVolume: state.metronomeVolume,
        metronomeSound: state.metronomeSound,
        metronomeSubdivisions: state.metronomeSubdivisions,
        masterVolume: state.masterVolume,
        recordSettings: state.recordSettings,
        tracks: state.tracks,
        clips: state.clips,
        buses: state.buses,
        masterInserts: state.masterInserts,
        automationLanes: state.automationLanes,
        markers: state.markers,
        arrangements: state.arrangements,
        activeArrangementId: state.activeArrangementId,
        selectedTrackId: state.selectedTrackId,
        selectedClipIds: state.selectedClipIds,
        selectedNoteIds: state.selectedNoteIds,
        zoom: state.zoom,
        followPlayhead: state.followPlayhead,
      }),
      limit: HISTORY_LIMIT,
      onSave: (pastState, currentState) => {
        const label = pendingHistoryLabel ?? inferHistoryLabel(pastState as Partial<TrackedSnapshot>, currentState as Partial<TrackedSnapshot>);
        pendingHistoryLabel = null;
        if (undoLabels.length >= HISTORY_LIMIT) undoLabels.shift();
        undoLabels.push(label);
        redoLabels.length = 0;
      },
      // Selection rides along with data changes so undo restores what was
      // selected, but selection-only changes must not create undo entries.
      equality: (a, b) => {
        const keys = Object.keys(a).filter(key => key !== 'selectedTrackId' && key !== 'selectedClipIds' && key !== 'selectedNoteIds');
        return keys.length === Object.keys(b).filter(key => key !== 'selectedTrackId' && key !== 'selectedClipIds' && key !== 'selectedNoteIds').length
          && keys.every(key => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key]);
      },
    }
  )
);

export function useDAWStore(): DAWState;
export function useDAWStore<T>(selector: (state: DAWState) => T): T;
export function useDAWStore<T>(selector?: (state: DAWState) => T) {
  return selector ? useStore(dawStore, selector) : useStore(dawStore);
}

// Expose getState for non-React code that imports useDAWStore.getState
useDAWStore.getState = dawStore.getState;
useDAWStore.setState = dawStore.setState;

export function useTemporalStore(): import('zundo').TemporalState<any>;
export function useTemporalStore<T>(selector: (state: import('zundo').TemporalState<any>) => T): T;
export function useTemporalStore<T>(selector?: (state: import('zundo').TemporalState<any>) => T) {
  return selector ? useStore(dawStore.temporal, selector) : useStore(dawStore.temporal);
}
