import { beforeEach, describe, expect, it, vi } from 'vitest';

const memory = vi.hoisted(() => new Map<string, unknown>());

vi.mock('idb-keyval', () => ({
  get: vi.fn(async (key: string) => memory.get(key)),
  set: vi.fn(async (key: string, value: unknown) => { memory.set(key, value); }),
  del: vi.fn(async (key: string) => { memory.delete(key); }),
}));

import {
  clearRecoverySnapshot,
  deleteRecoverySnapshot,
  getRecoverySnapshot,
  listRecoverySnapshots,
  restoreRecoverySnapshot,
  saveRecoverySnapshot,
} from './projectStorage';
import { dawStore } from '../store/dawStore';

describe('project recovery snapshots', () => {
  beforeEach(async () => {
    memory.clear();
    dawStore.getState().loadProject({
      projectId: 'recovery-project',
      createdAt: '2026-08-17T00:00:00.000Z',
      projectName: 'Recover Me',
      bpm: 88,
      tracks: [],
      clips: [],
    });
  });

  it('stores a self-contained package independently from a file handle', async () => {
    const snapshot = await saveRecoverySnapshot();
    const stored = await getRecoverySnapshot();

    expect(stored).toEqual(snapshot);
    expect(stored).toMatchObject({ version: 2, projectId: 'recovery-project' });
    expect(stored!.updatedAt).toBeGreaterThan(0);
    expect(stored!.sampleKeys).toEqual([]);
  });

  it('reuses cached sample bytes and avoids rewriting unchanged samples', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4])));
    vi.stubGlobal('fetch', fetchMock);
    dawStore.getState().addTrack('audio');
    const track = dawStore.getState().tracks[0];
    dawStore.getState().addClip(track.id, 0, 'blob:recovery-audio', 4, 'audio/wav');

    const first = await saveRecoverySnapshot();
    expect(first.sampleKeys).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.project.clips[0].bufferUrl).toMatch(/^recovery-sample:/);

    const second = await saveRecoverySnapshot();
    expect(second.sampleKeys).toEqual(first.sampleKeys);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('restores audio clips by materializing blob URLs from stored samples', async () => {
    const bytes = new Uint8Array([9, 8, 7]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes)));
    dawStore.getState().addTrack('audio');
    const track = dawStore.getState().tracks[0];
    dawStore.getState().addClip(track.id, 0, 'blob:recovery-restore', 4, 'audio/wav');
    const created: Blob[] = [];
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob) => { created.push(blob); return 'blob:restored'; });
    const saved = await saveRecoverySnapshot();
    expect(saved.sampleKeys).toHaveLength(1);

    dawStore.getState().loadProject({ projectId: 'other', projectName: 'Other', bpm: 120, tracks: [], clips: [] });
    await expect(restoreRecoverySnapshot()).resolves.toBe(true);
    expect(created).toHaveLength(1);
    expect(dawStore.getState().clips[0].bufferUrl).toBe('blob:restored');
    URL.createObjectURL = originalCreate;
  });

  it('restores the snapshot as a dirty editable project', async () => {
    await saveRecoverySnapshot();
    dawStore.getState().loadProject({
      projectId: 'other-project',
      projectName: 'Other',
      bpm: 120,
      tracks: [],
      clips: [],
    });

    const restored = await restoreRecoverySnapshot();

    expect(restored).toBe(true);
    expect(dawStore.getState()).toMatchObject({
      projectId: 'recovery-project',
      projectName: 'Recover Me',
      bpm: 88,
      isDirty: true,
    });
  });

  it('keeps versioned history snapshots and can restore or delete a specific one', async () => {
    dawStore.getState().setProjectName('Version One');
    const first = await saveRecoverySnapshot();
    dawStore.getState().setProjectName('Version Two');
    const second = await saveRecoverySnapshot();

    const summaries = await listRecoverySnapshots();
    expect(summaries.map(item => item.id)).toEqual([second.id, first.id]);
    expect(summaries[0].name).toBe('Version Two');

    await expect(restoreRecoverySnapshot(first.id)).resolves.toBe(true);
    expect(dawStore.getState().projectName).toBe('Version One');
    expect((await listRecoverySnapshots()).map(item => item.id)).toEqual([second.id]);

    await deleteRecoverySnapshot(second.id);
    expect(await getRecoverySnapshot()).toBeNull();
  });

  it('caps recovery history at five snapshots', async () => {
    for (let i = 0; i < 7; i++) {
      dawStore.getState().setProjectName(`Version ${i}`);
      await saveRecoverySnapshot();
    }
    const summaries = await listRecoverySnapshots();
    expect(summaries).toHaveLength(5);
    expect(summaries[0].name).toBe('Version 6');
    expect(summaries[4].name).toBe('Version 2');
  });

  it('clears a recovery snapshot after explicit discard or save', async () => {
    await saveRecoverySnapshot();
    await clearRecoverySnapshot();

    expect(await getRecoverySnapshot()).toBeNull();
  });
});
