import type { SnapMode } from './time';

export type WorkspacePanel = 'piano-roll' | 'mixer' | null;

export interface WorkspacePrefs {
  zoom: number;
  followPlayhead: boolean;
  snapToGrid: boolean;
  snapMode: SnapMode;
  snapGridSize: number;
  panelHeight: number;
  panelFullScreen: boolean;
  bottomPanel: WorkspacePanel;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
}

export const WORKSPACE_PREFS_KEY = 'duckdaw_workspace_prefs_v1';
export const PROJECT_VIEW_STATE_KEY = 'duckdaw_workspace_projects_v1';

export const DEFAULT_WORKSPACE_PREFS: WorkspacePrefs = {
  zoom: 20,
  followPlayhead: true,
  snapToGrid: true,
  snapMode: 'sixteenth',
  snapGridSize: 0.25,
  panelHeight: 300,
  panelFullScreen: false,
  bottomPanel: null,
  sidebarWidth: 256,
  sidebarCollapsed: false,
};

const SNAP_MODES: SnapMode[] = [
  'bar', 'half', 'quarter', 'quarterT', 'eighth', 'eighthT',
  'sixteenth', 'sixteenthT', 'thirtySecond', 'thirtySecondT',
];

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function sanitizeWorkspacePrefs(input: Partial<WorkspacePrefs> | null | undefined): WorkspacePrefs {
  const source = input ?? {};
  const panel = source.bottomPanel;
  return {
    zoom: typeof source.zoom === 'number' && Number.isFinite(source.zoom)
      ? clamp(source.zoom, 5, 160)
      : DEFAULT_WORKSPACE_PREFS.zoom,
    followPlayhead: typeof source.followPlayhead === 'boolean' ? source.followPlayhead : DEFAULT_WORKSPACE_PREFS.followPlayhead,
    snapToGrid: typeof source.snapToGrid === 'boolean' ? source.snapToGrid : DEFAULT_WORKSPACE_PREFS.snapToGrid,
    snapMode: SNAP_MODES.includes(source.snapMode as SnapMode) ? source.snapMode as SnapMode : DEFAULT_WORKSPACE_PREFS.snapMode,
    snapGridSize: typeof source.snapGridSize === 'number' && Number.isFinite(source.snapGridSize) && source.snapGridSize > 0
      ? clamp(source.snapGridSize, 1 / 64, 16)
      : DEFAULT_WORKSPACE_PREFS.snapGridSize,
    panelHeight: typeof source.panelHeight === 'number' && Number.isFinite(source.panelHeight)
      ? clamp(source.panelHeight, 150, 800)
      : DEFAULT_WORKSPACE_PREFS.panelHeight,
    panelFullScreen: typeof source.panelFullScreen === 'boolean' ? source.panelFullScreen : DEFAULT_WORKSPACE_PREFS.panelFullScreen,
    bottomPanel: panel === 'piano-roll' || panel === 'mixer' ? panel : null,
    sidebarWidth: typeof source.sidebarWidth === 'number' && Number.isFinite(source.sidebarWidth)
      ? clamp(source.sidebarWidth, 160, 600)
      : DEFAULT_WORKSPACE_PREFS.sidebarWidth,
    sidebarCollapsed: typeof source.sidebarCollapsed === 'boolean' ? source.sidebarCollapsed : DEFAULT_WORKSPACE_PREFS.sidebarCollapsed,
  };
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadWorkspacePrefs(storage: Storage | null = getStorage()): WorkspacePrefs {
  if (!storage) return { ...DEFAULT_WORKSPACE_PREFS };
  try {
    const raw = storage.getItem(WORKSPACE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_WORKSPACE_PREFS };
    return sanitizeWorkspacePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_WORKSPACE_PREFS };
  }
}

export function saveWorkspacePrefs(prefs: WorkspacePrefs, storage: Storage | null = getStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(WORKSPACE_PREFS_KEY, JSON.stringify(sanitizeWorkspacePrefs(prefs)));
  } catch {
    // Storage quota errors should not break editing.
  }
}

function readProjectViews(storage: Storage | null): Record<string, Partial<WorkspacePrefs>> {
  if (!storage) return {};
  try {
    const parsed = JSON.parse(storage.getItem(PROJECT_VIEW_STATE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, Partial<WorkspacePrefs>> : {};
  } catch {
    return {};
  }
}

export function loadProjectView(projectId: string, storage: Storage | null = getStorage()): Partial<WorkspacePrefs> | null {
  if (!projectId) return null;
  const entry = readProjectViews(storage)[projectId];
  return entry && typeof entry === 'object' ? sanitizeWorkspacePrefs(entry) : null;
}

export function saveProjectView(projectId: string, prefs: WorkspacePrefs, storage: Storage | null = getStorage()): void {
  if (!projectId || !storage) return;
  try {
    const views = readProjectViews(storage);
    views[projectId] = sanitizeWorkspacePrefs(prefs);
    const entries = Object.entries(views).slice(-30);
    storage.setItem(PROJECT_VIEW_STATE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage failures.
  }
}

export function prefsFromState(state: Partial<Record<keyof WorkspacePrefs, unknown>>): WorkspacePrefs {
  return sanitizeWorkspacePrefs(state as Partial<WorkspacePrefs>);
}
