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