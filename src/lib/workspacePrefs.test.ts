import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORKSPACE_PREFS,
  PROJECT_VIEW_STATE_KEY,
  WORKSPACE_PREFS_KEY,
  loadProjectView,
  loadWorkspacePrefs,
  prefsFromState,
  sanitizeWorkspacePrefs,
  saveProjectView,
  saveWorkspacePrefs,
} from './workspacePrefs';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (key: string) => data.has(key) ? data.get(key)! : null,
    key: (index: number) => [...data.keys()][index] ?? null,
    removeItem: (key: string) => { data.delete(key); },
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

describe('workspacePrefs', () => {
  it('sanitizes invalid values and clamps ranges', () => {
    const result = sanitizeWorkspacePrefs({
      zoom: 999,
      followPlayhead: 'yes' as never,
      snapMode: 'bogus' as never,
      snapGridSize: 0,
      panelHeight: 10,
      panelFullScreen: true,
      bottomPanel: 'invalid' as never,
      sidebarWidth: 9999,
      sidebarCollapsed: true,
    });
    expect(result.zoom).toBe(160);
    expect(result.followPlayhead).toBe(DEFAULT_WORKSPACE_PREFS.followPlayhead);
    expect(result.snapMode).toBe(DEFAULT_WORKSPACE_PREFS.snapMode);
    expect(result.snapGridSize).toBe(DEFAULT_WORKSPACE_PREFS.snapGridSize);
    expect(result.panelHeight).toBe(150);
    expect(result.panelFullScreen).toBe(true);
    expect(result.bottomPanel).toBeNull();
    expect(result.sidebarWidth).toBe(600);
    expect(result.sidebarCollapsed).toBe(true);
  });

  it('accepts valid values and handles null input', () => {
    expect(sanitizeWorkspacePrefs(null)).toEqual(DEFAULT_WORKSPACE_PREFS);
    const result = sanitizeWorkspacePrefs({
      zoom: 42,
      followPlayhead: false,
      snapToGrid: false,
      snapMode: 'eighth',
      snapGridSize: 0.5,
      panelHeight: 420,
      panelFullScreen: true,
      bottomPanel: 'mixer',
      sidebarWidth: 320,
      sidebarCollapsed: true,
    });
    expect(result).toEqual({
      zoom: 42,
      followPlayhead: false,
      snapToGrid: false,
      snapMode: 'eighth',
      snapGridSize: 0.5,
      panelHeight: 420,
      panelFullScreen: true,
      bottomPanel: 'mixer',
      sidebarWidth: 320,
      sidebarCollapsed: true,
    });
  });

  it('saves and loads global workspace prefs', () => {
    const storage = memoryStorage();
    expect(loadWorkspacePrefs(storage)).toEqual(DEFAULT_WORKSPACE_PREFS);
    const custom = { ...DEFAULT_WORKSPACE_PREFS, zoom: 60, bottomPanel: 'piano-roll' as const, sidebarWidth: 300 };
    saveWorkspacePrefs(custom, storage);
    expect(JSON.parse(storage.getItem(WORKSPACE_PREFS_KEY)!)).toEqual(custom);
    expect(loadWorkspacePrefs(storage)).toEqual(custom);
  });

  it('returns defaults when stored JSON is corrupt', () => {
    const storage = memoryStorage();
    storage.setItem(WORKSPACE_PREFS_KEY, '{not json');
    expect(loadWorkspacePrefs(storage)).toEqual(DEFAULT_WORKSPACE_PREFS);
  });

  it('persists per-project views independently and caps entries', () => {
    const storage = memoryStorage();
    expect(loadProjectView('', storage)).toBeNull();
    expect(loadProjectView('project-a', storage)).toBeNull();
    const viewA = { ...DEFAULT_WORKSPACE_PREFS, zoom: 55, bottomPanel: 'mixer' as const };
    saveProjectView('project-a', viewA, storage);
    saveProjectView('project-b', DEFAULT_WORKSPACE_PREFS, storage);
    expect(loadProjectView('project-a', storage)).toEqual(viewA);
    expect(loadProjectView('project-b', storage)).toEqual(DEFAULT_WORKSPACE_PREFS);

    for (let i = 0; i < 40; i++) {
      saveProjectView(`project-${i}`, DEFAULT_WORKSPACE_PREFS, storage);
    }
    const stored = JSON.parse(storage.getItem(PROJECT_VIEW_STATE_KEY)!);
    expect(Object.keys(stored).length).toBe(30);
    expect(loadProjectView('project-a', storage)).toBeNull();
    expect(loadProjectView('project-39', storage)).toEqual(DEFAULT_WORKSPACE_PREFS);
  });

  it('extracts prefs from store-like state', () => {
    const prefs = prefsFromState({
      zoom: 25,
      followPlayhead: false,
      snapToGrid: true,
      snapMode: 'quarter',
      snapGridSize: 1,
      panelHeight: 350,
      panelFullScreen: false,
      bottomPanel: 'piano-roll',
      sidebarWidth: 240,
      sidebarCollapsed: false,
    });
    expect(prefs.zoom).toBe(25);
    expect(prefs.snapMode).toBe('quarter');
    expect(prefs.bottomPanel).toBe('piano-roll');
    expect(prefs.sidebarWidth).toBe(240);
  });
});
