import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dawStore } from './dawStore';

describe('bugfix regressions', () => {
  beforeEach(() => {
    dawStore.getState().loadProject({
      projectName: 'Regression Project',
      bpm: 120,
      tracks: [],
      clips: [],
    });
    dawStore.temporal.getState().clear();
    dawStore.getState().setDirty(false);
  });

  it('undo and redo mark the project dirty', () => {
    const state = dawStore.getState();
    state.addTrack('midi');
    dawStore.getState().setDirty(false);

    dawStore.getState().undo();
    expect(dawStore.getState().tracks).toHaveLength(0);
    expect(dawStore.getState().isDirty).toBe(true);

    dawStore.getState().setDirty(false);
    dawStore.getState().redo();
    expect(dawStore.getState().tracks).toHaveLength(1);
    expect(dawStore.getState().isDirty).toBe(true);
  });

  it('undo with empty history is a no-op', () => {
    dawStore.getState().undo();
    dawStore.getState().redo();
    expect(dawStore.getState().isDirty).toBe(false);
  });

  it('UI-only state changes do not create undo entries', () => {
    dawStore.getState().addTrack('midi');
    const entries = dawStore.temporal.getState().pastStates.length;
    dawStore.getState().setDirty(false);
    dawStore.getState().togglePlay();
    dawStore.getState().selectClip(null);
    dawStore.getState().selectNote(null);
    expect(dawStore.temporal.getState().pastStates.length).toBe(entries);
  });

  it('deleting an audio clip keeps its blob URL alive so undo can restore it', () => {
    const url = URL.createObjectURL(new Blob(['audio'], { type: 'audio/webm' }));
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');
    try {
      dawStore.getState().addTrack('audio');
      const trackId = dawStore.getState().tracks[0].id;
      dawStore.getState().addClip(trackId, 0, url, 4, 'audio/webm');
      const clipId = dawStore.getState().clips[0].id;

      dawStore.getState().deleteClip(clipId);
      expect(revokeSpy).not.toHaveBeenCalledWith(url);

      dawStore.getState().undo();
      const restored = dawStore.getState().clips.find(c => c.id === clipId);
      expect(restored?.bufferUrl).toBe(url);
    } finally {
      revokeSpy.mockRestore();
      URL.revokeObjectURL(url);
    }
  });

  it('updateClip clamps negative start and tiny duration', () => {
    dawStore.getState().addTrack('midi');
    const trackId = dawStore.getState().tracks[0].id;
    dawStore.getState().addClip(trackId, 4, undefined, 4);
    const clipId = dawStore.getState().clips[0].id;

    dawStore.getState().updateClip(clipId, { start: -3 });
    expect(dawStore.getState().clips[0].start).toBe(0);

    dawStore.getState().updateClip(clipId, { duration: 0 });
    expect(dawStore.getState().clips[0].duration).toBeGreaterThan(0);
  });

  it('reorderTrack treats index as an insertion slot in the original array', () => {
    const state = dawStore.getState();
    state.addTrack('midi');
    state.addTrack('midi');
    state.addTrack('midi');
    const [a, b, c] = dawStore.getState().tracks.map(t => t.id);

    dawStore.getState().reorderTrack(a, 2);
    expect(dawStore.getState().tracks.map(t => t.id)).toEqual([b, a, c]);

    dawStore.getState().reorderTrack(c, 0);
    expect(dawStore.getState().tracks.map(t => t.id)).toEqual([c, b, a]);
  });

  it('addTrack honors the requested instrument and only sets env for synth', () => {
    dawStore.getState().addTrack('midi', 'piano');
    const piano = dawStore.getState().tracks[0];
    expect(piano.instrument).toBe('piano');
    expect(piano.env).toBeUndefined();

    dawStore.getState().addTrack('midi');
    const synth = dawStore.getState().tracks[1];
    expect(synth.instrument).toBe('synth');
    expect(synth.env).toBeDefined();
  });

  it('toggling recording does not preset playback state', () => {
    expect(dawStore.getState().isPlaying).toBe(false);
    dawStore.getState().toggleRecording();
    expect(dawStore.getState().isRecording).toBe(true);
    expect(dawStore.getState().isPlaying).toBe(false);

    dawStore.getState().toggleMicRecording();
    expect(dawStore.getState().isMicRecording).toBe(true);
    expect(dawStore.getState().isPlaying).toBe(false);
  });
});

describe('editing regressions', () => {
  beforeEach(() => {
    dawStore.getState().loadProject({
      projectName: 'Editing Project',
      bpm: 120,
      tracks: [],
      clips: [],
    });
    dawStore.temporal.getState().clear();
    dawStore.getState().setDirty(false);
  });

  const seedClipWithNotes = () => {
    dawStore.getState().addTrack('midi');
    const trackId = dawStore.getState().tracks[0].id;
    dawStore.getState().addClip(trackId, 0, undefined, 8);
    const clipId = dawStore.getState().clips[0].id;
    dawStore.getState().addNote(clipId, { id: 'n1', note: 'C4', start: 0, duration: 1, velocity: 0.8 });
    dawStore.getState().addNote(clipId, { id: 'n2', note: 'E4', start: 1.13, duration: 1, velocity: 0.8 });
    dawStore.getState().selectClip(clipId);
    dawStore.temporal.getState().clear();
    return { trackId, clipId };
  };

  it('undoing a clip delete restores the clip selection', () => {
    const { clipId } = seedClipWithNotes();
    dawStore.getState().deleteClip(clipId);
    expect(dawStore.getState().selectedClipIds).toEqual([]);

    dawStore.getState().undo();
    expect(dawStore.getState().clips.map(c => c.id)).toContain(clipId);
    expect(dawStore.getState().selectedClipIds).toEqual([clipId]);
  });

  it('selecting clips and notes does not create undo entries', () => {
    const { clipId } = seedClipWithNotes();
    const entries = dawStore.temporal.getState().pastStates.length;
    dawStore.getState().selectClip(clipId);
    dawStore.getState().selectNote('n1');
    dawStore.getState().selectNote('n2', true);
    dawStore.getState().selectTrack(dawStore.getState().tracks[0].id);
    expect(dawStore.temporal.getState().pastStates.length).toBe(entries);
  });

  it('quantize works while snap-to-grid is disabled', () => {
    const { clipId } = seedClipWithNotes();
    dawStore.getState().setSnapToGrid(false);
    dawStore.getState().setSnapGridSize(0.25);
    dawStore.getState().selectNote('n2');

    dawStore.getState().quantizeSelectedNotes(clipId);
    const note = dawStore.getState().clips[0].notes.find(n => n.id === 'n2');
    expect(note?.start).toBe(1.25);
  });

  it('quantize rounds selected notes to absolute grid positions and clamps to clip bounds', () => {
    const { clipId } = seedClipWithNotes();
    dawStore.getState().addNote(clipId, { id: 'n3', note: 'G4', start: 7.9, duration: 0.5, velocity: 0.8 });
    dawStore.getState().setSnapGridSize(1);
    dawStore.getState().selectNote('n2');
    dawStore.getState().selectNote('n3', true);

    dawStore.getState().quantizeSelectedNotes(clipId);
    const notes = dawStore.getState().clips.find(clip => clip.id === clipId)!.notes!;
    expect(notes.find(note => note.id === 'n2')?.start).toBe(1);
    expect(notes.find(note => note.id === 'n3')?.start).toBe(7.5);
    expect(notes.find(note => note.id === 'n1')?.start).toBe(0);
  });

  it('quantize handles triplet grids without floating-point drift', () => {
    const { clipId } = seedClipWithNotes();
    dawStore.getState().updateNote(clipId, 'n2', { start: 0.4 });
    dawStore.getState().setSnapGridSize(1 / 3);
    dawStore.getState().selectNote('n2');

    dawStore.getState().quantizeSelectedNotes(clipId);
    const start = dawStore.getState().clips[0].notes.find(n => n.id === 'n2')!.start;
    expect(start).toBeCloseTo(1 / 3, 9);
  });

  it('addNote and updateNote clamp start, duration and velocity', () => {
    const { clipId } = seedClipWithNotes();
    dawStore.getState().addNote(clipId, { id: 'n3', note: 'G4', start: -2, duration: 0, velocity: 3 });
    const added = dawStore.getState().clips[0].notes.find(n => n.id === 'n3');
    expect(added?.start).toBe(0);
    expect(added?.duration).toBeGreaterThan(0);
    expect(added?.velocity).toBe(1);

    dawStore.getState().updateNote(clipId, 'n3', { start: -5, velocity: -0.2 });
    const updated = dawStore.getState().clips[0].notes.find(n => n.id === 'n3');
    expect(updated?.start).toBe(0);
    expect(updated?.velocity).toBe(0);
  });

  it('deleteNotes removes the batch in one undo entry and prunes note selection', () => {
    const { clipId } = seedClipWithNotes();
    dawStore.getState().selectNote('n1');
    dawStore.getState().selectNote('n2', true);
    const entries = dawStore.temporal.getState().pastStates.length;

    dawStore.getState().deleteNotes(clipId, ['n1', 'n2']);
    expect(dawStore.getState().clips[0].notes).toHaveLength(0);
    expect(dawStore.getState().selectedNoteIds).toEqual([]);
    expect(dawStore.temporal.getState().pastStates.length).toBe(entries + 1);

    dawStore.getState().undo();
    expect(dawStore.getState().clips[0].notes).toHaveLength(2);
    expect(dawStore.getState().selectedNoteIds).toEqual(['n1', 'n2']);
  });

  it('deleteClip prunes note selection belonging to the removed clip', () => {
    const { clipId } = seedClipWithNotes();
    dawStore.getState().selectNote('n1');
    dawStore.getState().deleteClip(clipId);
    expect(dawStore.getState().selectedNoteIds).toEqual([]);
  });

  it('applies reverse, normalize and crossfade only to supported clip types', () => {
    dawStore.getState().addTrack('midi');
    const midiTrackId = dawStore.getState().tracks[0].id;
    dawStore.getState().addClip(midiTrackId, 0, undefined, 8);
    dawStore.getState().addTrack('audio');
    const audioTrackId = dawStore.getState().tracks[1].id;
    dawStore.getState().addClip(audioTrackId, 0, 'blob:audio', 4, 'audio/wav');
    dawStore.getState().addClip(audioTrackId, 3, 'blob:audio', 4, 'audio/wav');

    const initial = dawStore.getState().clips;
    const midiClip = initial.find(clip => clip.type === 'midi')!;
    const audioClips = initial.filter(clip => clip.type === 'audio');
    const [audioA, audioB] = audioClips;
    dawStore.getState().addNote(midiClip.id, { id: 'n1', note: 'C4', start: 0, duration: 1, velocity: 0.4 });
    dawStore.getState().setDirty(false);

    dawStore.getState().reverseClips([midiClip.id]);
    expect(dawStore.getState().clips.find(clip => clip.id === midiClip.id)?.reverse).not.toBe(true);
    expect(dawStore.getState().isDirty).toBe(false);

    dawStore.getState().reverseClips([midiClip.id, audioA.id]);
    const afterReverse = dawStore.getState().clips;
    expect(afterReverse.find(clip => clip.id === midiClip.id)?.reverse).not.toBe(true);
    expect(afterReverse.find(clip => clip.id === audioA.id)?.reverse).toBe(true);

    dawStore.getState().normalizeClips([midiClip.id, audioB.id]);
    const afterNormalize = dawStore.getState().clips;
    expect(afterNormalize.find(clip => clip.id === midiClip.id)?.notes[0].velocity).toBeCloseTo(0.9, 5);
    expect(afterNormalize.find(clip => clip.id === audioB.id)?.gain).toBeUndefined();

    dawStore.getState().autoCrossfadeClips([midiClip.id, audioA.id, audioB.id]);
    const afterCrossfade = dawStore.getState().clips;
    const midiAfter = afterCrossfade.find(clip => clip.id === midiClip.id)!;
    expect(midiAfter.fadeIn).toBeUndefined();
    expect(midiAfter.fadeOut).toBeUndefined();
    expect(afterCrossfade.find(clip => clip.id === audioA.id)?.fadeOut).toBeCloseTo(1, 5);
    expect(afterCrossfade.find(clip => clip.id === audioB.id)?.fadeIn).toBeCloseTo(1, 5);
  });
});