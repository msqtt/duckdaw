import { beforeEach, describe, expect, it } from 'vitest';
import {
  dawStore,
  type PersistedProjectState,
} from './dawStore';

const fullProject: PersistedProjectState = {
  projectId: 'round-trip-id',
  createdAt: '2026-08-17T00:00:00.000Z',
  projectName: 'Round Trip Project',
  projectAuthor: 'Tester',
  projectDescription: 'Round trip metadata',
  projectTags: ['dubstep', 'test'],
  sampleRate: 48000,
  bitDepth: 24,
  bpm: 96,
  timeSignature: [7, 8],
  tempoEvents: [{ beat: 0, bpm: 96 }, { beat: 16, bpm: 110 }],
  timeSignatureEvents: [{ beat: 0, numerator: 7, denominator: 8 }],
  swing: { grid: '16th', amount: 0.2 },
  keySignature: { root: 2, scale: 'dorian' },
  isLooping: false,
  loopStart: 0,
  loopEnd: 12.5,
  metronomeOn: false,
  metronomeVolume: 0,
  metronomeSound: 'electronic',
  metronomeSubdivisions: 4,
  masterVolume: 0,
  tracks: [{
    id: 'track-a',
    name: 'Lead',
    type: 'midi',
    volume: 0,
    pan: -0.25,
    isMuted: false,
    isSolo: true,
    instrument: 'synth',
    color: '#123456',
    reverb: 0.3,
    delay: 0.2,
    env: { attack: 0.1, decay: 0.2, sustain: 0.4, release: 0.8 },
  }],
  clips: [{
    id: 'clip-a',
    trackId: 'track-a',
    arrangementId: 'alt',
    start: 0,
    duration: 8,
    type: 'midi',
    notes: [{ id: 'note-a', note: 'C4', start: 0, duration: 1, velocity: 0 }],
  }],
  markers: [{ id: 'marker-a', name: 'Intro', position: 0, color: '#654321' }],
  arrangements: [
    { id: 'main', name: 'Main' },
    { id: 'alt', name: 'Alternate' },
  ],
  activeArrangementId: 'alt',
  buses: [{
    id: 'bus-a',
    name: 'Drum Bus',
    volume: 0.7,
    pan: 0.1,
    isMuted: false,
    isSolo: false,
    color: '#abcdef',
    insertEffects: [{ id: 'fx-a', pluginId: 'compressor', params: { threshold: -18, ratio: 4 }, bypass: false }],
    outputBus: 'master',
  }],
  masterInserts: [{ id: 'master-fx', pluginId: 'limiter', params: { threshold: -1 }, bypass: false }],
  recordSettings: {
    countInBars: 0,
    punchEnabled: false,
    punchIn: 0,
    punchOut: 0,
    mode: 'overdub',
    quantizeOnRecord: false,
    quantizeGrid: 0.25,
    latencyMs: 0,
    loopTakes: false,
    autoMetronome: false,
    midiDeviceId: null,
    midiChannel: null,
    micDeviceId: null,
    micGain: 1,
    micMonitor: false,
  },
  automationLanes: [{ id: 'auto-1', target: { scope: 'track', trackId: 'track-a', param: 'volume' }, points: [{ id: 'p1', beat: 0, value: 0.2, curve: 'linear' }, { id: 'p2', beat: 4, value: 1, curve: 'hold' }], visible: true, armed: true }],
};

describe('dawStore project replacement', () => {
  beforeEach(() => {
    dawStore.getState().loadProject({
      projectName: 'New Project',
      bpm: 120,
      tracks: [],
      clips: [],
    });
  });

  it('increments projectLoadVersion on each replacement so playback state can reset', () => {
    const before = dawStore.getState().projectLoadVersion;
    dawStore.getState().loadProject({ projectName: 'Template A', bpm: 140, tracks: [], clips: [] });
    dawStore.getState().loadProject({ projectName: 'Template B', bpm: 128, tracks: [], clips: [] });
    expect(dawStore.getState().projectLoadVersion).toBe(before + 2);
  });

  it('atomically replaces every persisted field and clears session state', () => {
    dawStore.setState({
      isPlaying: true,
      isRecording: true,
      isMicRecording: true,
      selectedTrackId: 'stale-track',
      selectedClipIds: ['stale-clip'],
      selectedNoteIds: ['stale-note'],
      clipboardClips: [fullProject.clips[0]],
      clipboardNotes: [fullProject.clips[0].notes[0]],
      exportModalOpen: true,
      isDirty: true,
    });

    dawStore.getState().loadProject(fullProject);

    expect(dawStore.getState().getProjectData()).toEqual(fullProject);
    expect(dawStore.getState()).toMatchObject({
      isPlaying: false,
      isRecording: false,
      isMicRecording: false,
      selectedTrackId: null,
      selectedClipIds: [],
      selectedNoteIds: [],
      clipboardClips: [],
      clipboardNotes: [],
      exportModalOpen: false,
      isDirty: false,
    });
  });

  it('uses fresh defaults for missing legacy fields and validates the active arrangement', () => {
    dawStore.getState().loadProject({
      projectName: 'Legacy Project',
      bpm: 90,
      tracks: [],
      clips: [],
      arrangements: [{ id: 'legacy-main', name: 'Legacy Main' }],
      activeArrangementId: 'missing',
    });

    expect(dawStore.getState().getProjectData()).toMatchObject({
      projectName: 'Legacy Project',
      bpm: 90,
      timeSignature: [4, 4],
      isLooping: false,
      loopStart: 0,
      loopEnd: 16,
      metronomeOn: false,
      metronomeVolume: 0.8,
      metronomeSound: 'cute',
      metronomeSubdivisions: 1,
      masterVolume: 0.8,
      tracks: [],
      clips: [],
      markers: [],
      arrangements: [{ id: 'legacy-main', name: 'Legacy Main' }],
      activeArrangementId: 'legacy-main',
    });
  });
});

  it('marks the project dirty for every persisted transport and master change', () => {
    const actions: Array<() => void> = [
      () => dawStore.getState().toggleLoop(),
      () => dawStore.getState().setLoopRegion(2, 8),
      () => dawStore.getState().toggleMetronome(),
      () => dawStore.getState().setMetronomeVolume(0.25),
      () => dawStore.getState().setMetronomeSound('click'),
      () => dawStore.getState().setMetronomeSubdivisions(2),
      () => dawStore.getState().setMasterVolume(0.5),
    ];

    for (const action of actions) {
      dawStore.getState().setDirty(false);
      action();
      expect(dawStore.getState().isDirty).toBe(true);
    }
  });

describe('commitMidiRecording workflows', () => {
  const setupMidiTrack = () => {
    dawStore.getState().loadProject({
      projectName: 'Recording',
      bpm: 120,
      tracks: [],
      clips: [],
    });
    dawStore.getState().addTrack('midi');
    return dawStore.getState().tracks[0].id;
  };
  const note = (start: number, id = `n-${start}`) => ({ id, note: 'C4', start, duration: 0.5, velocity: 0.9 });

  it('merges overdub recordings into an overlapping clip', () => {
    const trackId = setupMidiTrack();
    dawStore.getState().commitMidiRecording(trackId, 0, 4, [note(0)]);
    dawStore.getState().commitMidiRecording(trackId, 0, 2, [note(1)]);
    const clips = dawStore.getState().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].notes).toHaveLength(2);
    expect(clips[0].notes?.map(item => item.start).sort()).toEqual([0, 1]);
  });

  it('replaces overlapping clips in replace mode', () => {
    const trackId = setupMidiTrack();
    dawStore.getState().commitMidiRecording(trackId, 0, 4, [note(0)]);
    dawStore.getState().updateRecordSettings({ mode: 'replace' });
    dawStore.getState().commitMidiRecording(trackId, 0, 2, [note(1, 'fresh')]);
    const clips = dawStore.getState().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].notes).toHaveLength(1);
    expect(clips[0].notes?.[0].start).toBe(1);
  });

  it('keeps loop takes as separately named clips', () => {
    const trackId = setupMidiTrack();
    dawStore.getState().updateRecordSettings({ loopTakes: true });
    dawStore.getState().commitMidiRecording(trackId, 0, 4, [note(0)]);
    dawStore.getState().commitMidiRecording(trackId, 0, 4, [note(1)]);
    const clips = dawStore.getState().clips;
    expect(clips).toHaveLength(2);
    expect(clips.map(clip => clip.name)).toEqual(['Take 1', 'Take 2']);
  });

  it('slices and quantizes recorded notes when enabled', () => {
    const trackId = setupMidiTrack();
    dawStore.getState().updateRecordSettings({
      punchEnabled: true,
      punchIn: 4,
      punchOut: 8,
      quantizeOnRecord: true,
      quantizeGrid: 0.5,
    });
    dawStore.getState().commitMidiRecording(trackId, 0, 8, [note(0), note(5.2)]);
    const clip = dawStore.getState().clips[0];
    expect(clip.start).toBe(4);
    expect(clip.notes).toHaveLength(1);
    expect(clip.notes?.[0].start).toBeCloseTo(1);
  });
});


describe('musical timing maps', () => {
  beforeEach(() => {
    dawStore.getState().loadProject({
      projectName: 'Timing',
      bpm: 90,
      timeSignature: [3, 4],
      tracks: [],
      clips: [],
    });
  });

  it('migrates legacy bpm and time signature into map defaults', () => {
    const state = dawStore.getState();
    expect(state.tempoEvents).toEqual([{ beat: 0, bpm: 90 }]);
    expect(state.timeSignatureEvents).toEqual([{ beat: 0, numerator: 3, denominator: 4 }]);
    expect(state.swing).toEqual({ grid: '8th', amount: 0 });
    expect(state.keySignature).toEqual({ root: 0, scale: 'minor' });
  });

  it('adds, updates and removes tempo and meter points undoably', () => {
    const store = dawStore.getState();
    store.addTempoEvent(8, 140);
    expect(dawStore.getState().tempoEvents).toEqual([{ beat: 0, bpm: 90 }, { beat: 8, bpm: 140 }]);
    store.updateTempoEvent(0, { bpm: 100 });
    expect(dawStore.getState().bpm).toBe(100);
    store.removeTempoEvent(1);
    expect(dawStore.getState().tempoEvents).toEqual([{ beat: 0, bpm: 100 }]);
    store.addTimeSignatureEvent(12, 6, 8);
    expect(dawStore.getState().timeSignatureEvents).toEqual([
      { beat: 0, numerator: 3, denominator: 4 },
      { beat: 12, numerator: 6, denominator: 8 },
    ]);
    store.setSwing({ grid: '16th', amount: 0.5 });
    expect(dawStore.getState().swing).toEqual({ grid: '16th', amount: 0.5 });
    store.setKeySignature({ root: 9, scale: 'minor' });
    expect(dawStore.getState().keySignature).toEqual({ root: 9, scale: 'minor' });
    expect(dawStore.getState().isDirty).toBe(true);
    store.undo();
    expect(dawStore.getState().keySignature).toEqual({ root: 0, scale: 'minor' });
  });
});


describe('project metadata', () => {
  it('updates metadata with validation and undo support', () => {
    dawStore.getState().loadProject({ projectId: 'meta-project', projectName: 'Meta', bpm: 120, tracks: [], clips: [] });
    dawStore.getState().setProjectMeta({
      projectName: 'Dubstep WIP',
      projectAuthor: 'Artist',
      projectDescription: 'Heavy drop',
      projectTags: ['dubstep', 'dubstep', '  bass  ', ''],
      sampleRate: 96000,
      bitDepth: 32,
    });
    expect(dawStore.getState()).toMatchObject({
      projectName: 'Dubstep WIP',
      projectAuthor: 'Artist',
      projectDescription: 'Heavy drop',
      projectTags: ['dubstep', 'bass'],
      sampleRate: 96000,
      bitDepth: 32,
      isDirty: true,
    });
    dawStore.getState().setProjectMeta({ sampleRate: 12345, bitDepth: 64 });
    expect(dawStore.getState().sampleRate).toBe(96000);
    expect(dawStore.getState().bitDepth).toBe(32);
    expect(dawStore.getState().getProjectData()).toMatchObject({
      projectAuthor: 'Artist', projectTags: ['dubstep', 'bass'], sampleRate: 96000, bitDepth: 32,
    });
    dawStore.getState().undo();
    expect(dawStore.getState()).toMatchObject({ projectName: 'Meta', projectAuthor: '', sampleRate: 48000 });
  });
});
