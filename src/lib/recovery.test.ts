import { beforeEach, describe, expect, it, vi } from 'vitest';

const memory = vi.hoisted(() => new Map<string, unknown>());

vi.mock('idb-keyval', () => ({
  get: vi.fn(async (key: string) => memory.get(key)),
  set: vi.fn(async (key: string, value: unknown) => { memory.set(key, value); }),
  del: vi.fn(async (key: string) => { memory.delete(key); }),
}));

import {
  clearRecoverySnapshot,
  getRecoverySnapshot,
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

  it('clears a recovery snapshot after explicit discard or save', async () => {
    await saveRecoverySnapshot();
    await clearRecoverySnapshot();

    expect(await getRecoverySnapshot()).toBeNull();
  });
});
