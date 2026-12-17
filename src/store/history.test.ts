import { beforeEach, describe, expect, it } from 'vitest';
import { dawStore, beginGesture, commitGesture, cancelGesture, getUndoLabel, getRedoLabel, resetHistory } from './dawStore';

function seed() {
  dawStore.getState().loadProject({
    projectName: 'History Project',
    tracks: [{ id: 't1', name: 'Track', type: 'midi', volume: 1, pan: 0, isMuted: false, isSolo: false, color: '#22c55e', reverb: 0, delay: 0 }],
    clips: [{ id: 'c1', trackId: 't1', arrangementId: 'main', start: 0, duration: 8, type: 'midi', notes: [{ id: 'n1', note: 'C4', start: 0, duration: 1, velocity: 0.8 }] }],
  });
  resetHistory();
  dawStore.getState().setDirty(false);
}

describe('gesture transactions and history', () => {
  beforeEach(seed);

  it('collapses a continuous gesture into a single undo entry', () => {
    const start = dawStore.getState().clips[0].start;
    beginGesture('Move clip');
    for (let i = 1; i <= 5; i++) {
      dawStore.getState().updateClip('c1', { start, duration: 8 - i });
    }
    commitGesture();
    expect(dawStore.temporal.getState().pastStates).toHaveLength(1);
    expect(dawStore.getState().clips[0].start).toBe(start);
    expect(dawStore.getState().clips[0].duration).toBe(3);
    expect(getUndoLabel()).toBe('Move clip');

    dawStore.getState().undo();
    expect(dawStore.getState().clips[0].duration).toBe(8);
    expect(getRedoLabel()).toBe('Move clip');
    dawStore.getState().redo();
    expect(dawStore.getState().clips[0].duration).toBe(3);
  });

  it('cancelGesture restores the initial state without creating history', () => {
    beginGesture('Trim clip');
    dawStore.getState().updateClip('c1', { duration: 2 });
    cancelGesture();
    expect(dawStore.getState().clips[0].duration).toBe(8);
    expect(dawStore.temporal.getState().pastStates).toHaveLength(0);
    expect(getUndoLabel()).toBeNull();

    // Tracking resumed after cancel.
    dawStore.getState().updateClip('c1', { duration: 4 });
    expect(dawStore.temporal.getState().pastStates).toHaveLength(1);
  });

  it('batch actions create one undo entry each', () => {
    dawStore.setState({
      clips: [
        ...dawStore.getState().clips,
        { id: 'c2', trackId: 't1', arrangementId: 'main', start: 8, duration: 4, type: 'midi', notes: [] },
      ],
    });
    resetHistory();

    dawStore.getState().deleteClips(['c1', 'c2']);
    expect(dawStore.getState().clips).toHaveLength(0);
    expect(dawStore.temporal.getState().pastStates).toHaveLength(1);
    dawStore.getState().undo();
    expect(dawStore.getState().clips).toHaveLength(2);

    dawStore.getState().duplicateClips(['c1']);
    expect(dawStore.getState().clips).toHaveLength(3);
    expect(dawStore.temporal.getState().pastStates).toHaveLength(1);

    const notes = [{ id: 'x', note: 'D4', start: 0, duration: 0.5, velocity: 1 }, { id: 'y', note: 'E4', start: 0.5, duration: 0.5, velocity: 1 }];
    dawStore.getState().addNotes('c1', notes);
    expect(dawStore.getState().clips.find(c => c.id === 'c1')!.notes).toHaveLength(3);
    expect(dawStore.temporal.getState().pastStates).toHaveLength(2);

    dawStore.getState().pasteNotes('c1', notes);
    const pasted = dawStore.getState().clips.find(c => c.id === 'c1')!.notes!;
    expect(pasted).toHaveLength(5);
    expect(new Set(pasted.map(n => n.id)).size).toBe(5);
    expect(dawStore.temporal.getState().pastStates).toHaveLength(3);
  });

  it('infers descriptive labels for simple actions', () => {
    dawStore.getState().setBpm(140);
    expect(getUndoLabel()).toBe('Change BPM');
    dawStore.getState().addNote('c1', { id: 'n2', note: 'E4', start: 1, duration: 0.5, velocity: 0.8 });
    expect(getUndoLabel()).toBe('Add notes');
  });
});
