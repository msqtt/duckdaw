import * as Tone from 'tone';
import toast from 'react-hot-toast';
import { engine } from '../lib/audioEngine';
import { beginGesture, commitGesture, useDAWStore } from '../store/dawStore';
import { beatsToTransportPosition } from '../lib/time';
import { TapTempoTracker } from '../lib/navigation';
import { openProject, saveProject } from '../lib/projectStorage';
import { midiToNoteName, noteNameToMidi } from '../lib/noteUtils';
import {
  comboFromEvent, detectPlatform, effectiveBindings, formatKeyCombo, formatKeyList,
  isEditableTarget, isNonTextFormControl, readOverrides, writeOverrides, type Platform,
} from '../lib/keybindings';
import { getArrangeHandlers, getPianoRollHandlers, getUiHandlers } from './viewBridge';

export { findBindingConflict, formatKeyCombo, normalizeKeyCombo } from '../lib/keybindings';

export type CommandCategory = 'Transport' | 'Editing' | 'Tracks' | 'View' | 'Project' | 'Piano roll' | 'General';
export type CommandScope = 'global' | 'arrangement' | 'piano-roll' | 'mixer';

export interface CommandContext {
  state: ReturnType<typeof useDAWStore.getState>;
  shiftKey: boolean;
}

export interface CommandDef {
  id: string;
  title: string;
  description?: string;
  category: CommandCategory;
  defaultKeys: string[];
  scope: CommandScope;
  allowInInput?: boolean;
  allowOnControls?: boolean;
  allowInModal?: boolean;
  allowRepeat?: boolean;
  when?: (ctx: CommandContext) => boolean;
  enabled?: (ctx: CommandContext) => boolean;
  run: (ctx: CommandContext) => void | Promise<void>;
}

type ClipNotes = NonNullable<CommandContext['state']['clips'][number]['notes']>;

const playheadBeat = () => Tone.Transport.ticks / Tone.Transport.PPQ;

const selectedNotes = (state: CommandContext['state']): { clip: CommandContext['state']['clips'][number] | undefined; notes: ClipNotes } => {
  if (state.bottomPanel !== 'piano-roll' || state.selectedNoteIds.length === 0) return { clip: undefined, notes: [] };
  const clip = state.clips.find(candidate => candidate.id === state.selectedClipIds[0]);
  const notes = clip?.notes?.filter(note => state.selectedNoteIds.includes(note.id)) ?? [];
  return { clip, notes };
};

const hasSelection = (state: CommandContext['state']) => {
  if (state.bottomPanel === 'piano-roll') return selectedNotes(state).notes.length > 0;
  return state.selectedClipIds.length > 0;
};

const duplicateSelection = (state: CommandContext['state']) => {
  if (state.bottomPanel === 'piano-roll') {
    const { clip, notes } = selectedNotes(state);
    if (!clip || notes.length === 0) return;
    const minStart = Math.min(...notes.map(note => note.start));
    const maxEnd = Math.max(...notes.map(note => note.start + note.duration));
    const shift = maxEnd - minStart;
    state.addNotes(clip.id, notes.map(note => ({
      ...note,
      id: Math.random().toString(36).slice(2, 10),
      start: Math.max(0, Math.min(note.start + shift, clip.duration - note.duration)),
    })));
    return;
  }
  if (state.selectedClipIds.length > 0) state.duplicateClips(state.selectedClipIds);
};

const copySelection = (state: CommandContext['state']) => {
  if (state.bottomPanel === 'piano-roll') {
    const { notes } = selectedNotes(state);
    if (notes.length > 0) state.setClipboard('notes', notes);
    return;
  }
  if (state.selectedClipIds.length > 0) {
    state.setClipboard('clips', state.clips.filter(clip => state.selectedClipIds.includes(clip.id)));
  }
};

const cutSelection = (state: CommandContext['state']) => {
  if (state.bottomPanel === 'piano-roll') {
    const { clip, notes } = selectedNotes(state);
    if (clip && notes.length > 0) {
      state.setClipboard('notes', notes);
      state.deleteNotes(clip.id, state.selectedNoteIds);
    }
    return;
  }
  if (state.selectedClipIds.length > 0) {
    state.setClipboard('clips', state.clips.filter(clip => state.selectedClipIds.includes(clip.id)));
    state.deleteClips(state.selectedClipIds);
  }
};

const pasteSelection = (state: CommandContext['state']) => {
  if (state.bottomPanel === 'piano-roll') {
    if (state.clipboardNotes.length === 0) return;
    const currentClip = state.clips.find(candidate => candidate.id === state.selectedClipIds[0]);
    if (!currentClip) return;
    const anchor = Math.max(0, playheadBeat() - currentClip.start);
    const minStart = Math.min(...state.clipboardNotes.map(note => note.start));
    state.pasteNotes(currentClip.id, state.clipboardNotes.map(note => ({
      ...note,
      id: Math.random().toString(36).slice(2, 10),
      start: Math.max(0, Math.min(anchor + note.start - minStart, currentClip.duration - note.duration)),
    })));
    return;
  }
  if (state.clipboardClips.length > 0) state.pasteClips(playheadBeat());
};

const deleteSelection = (state: CommandContext['state']) => {
  if (state.bottomPanel === 'piano-roll' && state.selectedNoteIds.length > 0) {
    const clipId = state.selectedClipIds[0];
    if (clipId) state.deleteNotes(clipId, state.selectedNoteIds);
    return;
  }
  if (state.selectedClipIds.length > 0) state.deleteClips(state.selectedClipIds);
};

const saveWith = async (force: boolean) => {
  try {
    const result = await saveProject(force);
    if (result === 'saved' || result === 'downloaded') toast.success(force ? 'Project saved as new file' : 'Project saved');
  } catch (error: any) {
    toast.error(`Save failed: ${error instanceof Error ? error.message : String(error)}`);
  }
};

const openWithToast = async () => {
  try {
    const opened = await openProject();
    if (opened) toast.success('Project loaded');
  } catch (error: any) {
    toast.error(`Load failed: ${error instanceof Error ? error.message : String(error)}`);
  }
};

let tapTracker: TapTempoTracker | null = null;
let tapGestureActive = false;
let tapCommitTimer: number | null = null;

const tapTempo = (state: CommandContext['state']) => {
  tapTracker ??= new TapTempoTracker();
  const result = tapTracker.tap();
  if (!result) return;
  if (!tapGestureActive) {
    beginGesture('Tap tempo');
    tapGestureActive = true;
  }
  state.setBpm(result.bpm);
  engine.setBpm(result.bpm);
  if (tapCommitTimer !== null) window.clearTimeout(tapCommitTimer);
  tapCommitTimer = window.setTimeout(() => {
    commitGesture();
    tapGestureActive = false;
    tapCommitTimer = null;
  }, 1500);
};

const seekToBeat = (beat: number) => {
  const state = useDAWStore.getState();
  Tone.Transport.position = beatsToTransportPosition(Math.max(0, beat), state.timeSignature);
};

const nudgeNotes = (state: CommandContext['state'], direction: 'left' | 'right' | 'up' | 'down', large: boolean) => {
  const handlers = getPianoRollHandlers();
  if (handlers) { handlers.nudge(direction, large); return; }
  const { clip, notes } = selectedNotes(state);
  if (!clip || notes.length === 0) return;
  const timeStep = large ? Math.max(1, state.timeSignature[0]) : state.snapToGrid ? state.snapGridSize : 0.015625;
  const pitchStep = large ? 12 : 1;
  beginGesture('Nudge notes');
  for (const note of notes) {
    if (direction === 'left' || direction === 'right') {
      const delta = (direction === 'right' ? 1 : -1) * timeStep;
      state.updateNote(clip.id, note.id, {
        start: Math.max(0, Math.min(note.start + delta, Math.max(0, clip.duration - note.duration))),
      });
    } else {
      const midi = noteNameToMidi(note.note) ?? 60;
      const delta = direction === 'up' ? pitchStep : -pitchStep;
      state.updateNote(clip.id, note.id, { note: midiToNoteName(Math.max(0, Math.min(127, midi + delta))) });
    }
  }
  commitGesture();
};

const toggleSelectedTrack = (state: CommandContext['state'], field: 'isMuted' | 'isSolo') => {
  const track = state.tracks.find(candidate => candidate.id === state.selectedTrackId);
  if (!track) return;
  state.updateTrack(track.id, { [field]: !track[field] });
};

export const COMMANDS: CommandDef[] = [
  {
    id: 'play-pause', title: 'Play / Pause', category: 'Transport', defaultKeys: ['Space'], scope: 'global', allowRepeat: true, allowOnControls: true,
    async run({ state }) {
      if (Tone.context.state !== 'running') await engine.initialize();
      if (state.isPlaying) engine.pause(); else engine.play();
      state.togglePlay();
    },
  },
  { id: 'stop', title: 'Stop', description: 'Stop playback and return to start', category: 'Transport', defaultKeys: ['Enter'], scope: 'global', run: () => { engine.stop(); useDAWStore.getState().stop(); } },
  { id: 'toggle-loop', title: 'Toggle Cycle / Loop', category: 'Transport', defaultKeys: ['KeyL'], scope: 'global', run: ({ state }) => state.toggleLoop() },
  { id: 'go-start', title: 'Go to Start', category: 'Transport', defaultKeys: ['Home'], scope: 'global', run: () => {
    const handlers = getArrangeHandlers();
    if (handlers) handlers.goStart(); else seekToBeat(0);
  } },
  { id: 'go-end', title: 'Go to End of Content', category: 'Transport', defaultKeys: ['End'], scope: 'global', run: () => {
    const handlers = getArrangeHandlers();
    if (handlers) handlers.goEnd();
    else {
      const state = useDAWStore.getState();
      const end = state.clips.filter(clip => clip.arrangementId === state.activeArrangementId).reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
      seekToBeat(end);
    }
  } },
  { id: 'prev-marker', title: 'Previous Marker', category: 'Transport', defaultKeys: ['Comma'], scope: 'global', run: () => {
    const state = useDAWStore.getState();
    const current = Tone.Transport.ticks / Tone.Transport.PPQ;
    const sorted = [...state.markers].sort((a, b) => a.position - b.position);
    if (sorted.length === 0) return;
    const target = [...sorted].reverse().find(marker => marker.position < current - 0.01) ?? sorted[sorted.length - 1];
    seekToBeat(target.position);
  } },
  { id: 'next-marker', title: 'Next Marker', category: 'Transport', defaultKeys: ['Period'], scope: 'global', run: () => {
    const state = useDAWStore.getState();
    const current = Tone.Transport.ticks / Tone.Transport.PPQ;
    const sorted = [...state.markers].sort((a, b) => a.position - b.position);
    if (sorted.length === 0) return;
    const target = sorted.find(marker => marker.position > current + 0.01) ?? sorted[0];
    seekToBeat(target.position);
  } },
  { id: 'tap-tempo', title: 'Tap Tempo', category: 'Transport', defaultKeys: ['KeyT'], scope: 'global', run: ({ state }) => tapTempo(state) },

  { id: 'undo', title: 'Undo', category: 'Editing', defaultKeys: ['Mod+KeyZ'], scope: 'global', allowInInput: true, run: ({ state }) => state.undo() },
  { id: 'redo', title: 'Redo', category: 'Editing', defaultKeys: ['Mod+Shift+KeyZ', 'Mod+KeyY'], scope: 'global', allowInInput: true, run: ({ state }) => state.redo() },
  { id: 'copy', title: 'Copy Selection', category: 'Editing', defaultKeys: ['Mod+KeyC'], scope: 'global', enabled: ({ state }) => hasSelection(state), run: ({ state }) => copySelection(state) },
  { id: 'cut', title: 'Cut Selection', category: 'Editing', defaultKeys: ['Mod+KeyX'], scope: 'global', enabled: ({ state }) => hasSelection(state), run: ({ state }) => cutSelection(state) },
  { id: 'paste', title: 'Paste at Playhead', category: 'Editing', defaultKeys: ['Mod+KeyV'], scope: 'global', enabled: ({ state }) => state.bottomPanel === 'piano-roll' ? state.clipboardNotes.length > 0 : state.clipboardClips.length > 0, run: ({ state }) => pasteSelection(state) },
  { id: 'duplicate', title: 'Duplicate Selection', category: 'Editing', defaultKeys: ['Mod+KeyD'], scope: 'global', enabled: ({ state }) => hasSelection(state), run: ({ state }) => duplicateSelection(state) },
  { id: 'delete-selection', title: 'Delete Selection', category: 'Editing', defaultKeys: ['Delete', 'Backspace'], scope: 'global', enabled: ({ state }) => hasSelection(state), run: ({ state }) => deleteSelection(state) },
  { id: 'select-all', title: 'Select All', category: 'Editing', defaultKeys: ['Mod+KeyA'], scope: 'global', run: ({ state }) => {
    if (state.bottomPanel === 'piano-roll') {
      const handlers = getPianoRollHandlers();
      if (handlers) handlers.selectAll();
      else {
        const clip = state.clips.find(candidate => candidate.id === state.selectedClipIds[0]);
        useDAWStore.setState({ selectedNoteIds: (clip?.notes ?? []).map(note => note.id) });
      }
      return;
    }
    const clipIds = state.clips.filter(clip => clip.arrangementId === state.activeArrangementId).map(clip => clip.id);
    useDAWStore.setState({ selectedClipIds: clipIds });
  } },
  { id: 'split', title: 'Split Clips at Playhead', category: 'Editing', defaultKeys: ['KeyS'], scope: 'arrangement', enabled: ({ state }) => state.selectedClipIds.length > 0, run: ({ state }) => state.splitClipsAt(playheadBeat()) },
  { id: 'escape', title: 'Close Panel / Clear Selection', category: 'Editing', defaultKeys: ['Escape'], scope: 'global', run: ({ state }) => {
    if (state.bottomPanel) state.setBottomPanel(null);
    else { state.selectClip(null); state.selectNote(null); }
  } },

  { id: 'track-mute', title: 'Mute Selected Track', category: 'Tracks', defaultKeys: ['KeyM'], scope: 'global', enabled: ({ state }) => state.tracks.some(track => track.id === state.selectedTrackId), run: ({ state }) => toggleSelectedTrack(state, 'isMuted') },
  { id: 'track-solo', title: 'Solo Selected Track', category: 'Tracks', defaultKeys: ['Shift+KeyM'], scope: 'global', enabled: ({ state }) => state.tracks.some(track => track.id === state.selectedTrackId), run: ({ state }) => toggleSelectedTrack(state, 'isSolo') },

  { id: 'zoom-in', title: 'Zoom In', category: 'View', defaultKeys: ['Equal', 'NumpadAdd'], scope: 'global', run: ({ state }) => {
    if (state.bottomPanel === 'piano-roll') { getPianoRollHandlers()?.zoomIn(); return; }
    getArrangeHandlers()?.zoomIn();
  } },
  { id: 'zoom-out', title: 'Zoom Out', category: 'View', defaultKeys: ['Minus', 'NumpadSubtract'], scope: 'global', run: ({ state }) => {
    if (state.bottomPanel === 'piano-roll') { getPianoRollHandlers()?.zoomOut(); return; }
    getArrangeHandlers()?.zoomOut();
  } },
  { id: 'fit-view', title: 'Fit Project in View', category: 'View', defaultKeys: ['KeyF'], scope: 'global', run: ({ state }) => {
    if (state.bottomPanel === 'piano-roll') { getPianoRollHandlers()?.zoomOut(); return; }
    getArrangeHandlers()?.fit();
  } },

  { id: 'save-project', title: 'Save Project', category: 'Project', defaultKeys: ['Mod+KeyS'], scope: 'global', allowInInput: true, run: () => saveWith(false) },
  { id: 'save-project-as', title: 'Save Project As…', category: 'Project', defaultKeys: ['Mod+Shift+KeyS'], scope: 'global', allowInInput: true, run: () => saveWith(true) },
  { id: 'open-project', title: 'Open Project…', category: 'Project', defaultKeys: ['Mod+KeyO'], scope: 'global', allowInInput: true, run: () => openWithToast() },
  { id: 'export-project', title: 'Export Mixdown…', category: 'Project', defaultKeys: ['Mod+Shift+KeyE'], scope: 'global', run: ({ state }) => state.setExportModalOpen(true) },

  { id: 'quantize-notes', title: 'Quantize Selected Notes', category: 'Piano roll', defaultKeys: ['KeyQ'], scope: 'piano-roll', enabled: ({ state }) => selectedNotes(state).notes.length > 0, run: ({ state }) => {
    const handlers = getPianoRollHandlers();
    if (handlers) { handlers.quantize(); return; }
    const clipId = state.selectedClipIds[0];
    if (clipId) state.quantizeSelectedNotes(clipId);
  } },
  { id: 'nudge-left', title: 'Nudge Notes Left', category: 'Piano roll', defaultKeys: ['ArrowLeft', 'Shift+ArrowLeft'], scope: 'piano-roll', enabled: ({ state }) => selectedNotes(state).notes.length > 0, run: ({ state, shiftKey }) => nudgeNotes(state, 'left', shiftKey) },
  { id: 'nudge-right', title: 'Nudge Notes Right', category: 'Piano roll', defaultKeys: ['ArrowRight', 'Shift+ArrowRight'], scope: 'piano-roll', enabled: ({ state }) => selectedNotes(state).notes.length > 0, run: ({ state, shiftKey }) => nudgeNotes(state, 'right', shiftKey) },
  { id: 'nudge-up', title: 'Transpose Notes Up', category: 'Piano roll', defaultKeys: ['ArrowUp', 'Shift+ArrowUp'], scope: 'piano-roll', enabled: ({ state }) => selectedNotes(state).notes.length > 0, run: ({ state, shiftKey }) => nudgeNotes(state, 'up', shiftKey) },
  { id: 'nudge-down', title: 'Transpose Notes Down', category: 'Piano roll', defaultKeys: ['ArrowDown', 'Shift+ArrowDown'], scope: 'piano-roll', enabled: ({ state }) => selectedNotes(state).notes.length > 0, run: ({ state, shiftKey }) => nudgeNotes(state, 'down', shiftKey) },

  { id: 'command-palette', title: 'Open Command Palette', category: 'General', defaultKeys: ['Mod+KeyK'], scope: 'global', allowInInput: true, allowRepeat: true, run: () => getUiHandlers().openPalette() },
  { id: 'show-shortcuts', title: 'Show Keyboard Shortcuts', category: 'General', defaultKeys: ['Shift+Slash'], scope: 'global', run: () => getUiHandlers().openShortcuts() },
  { id: 'show-welcome', title: 'Open Home / Start Screen', category: 'Project', defaultKeys: [], scope: 'global', run: () => getUiHandlers().openWelcome() },
];

const COMMAND_MAP = new Map(COMMANDS.map(command => [command.id, command]));

export function getCommand(id: string): CommandDef | undefined {
  return COMMAND_MAP.get(id);
}

let keybindingOverrides: Record<string, string> = readOverrides();

export function getKeybindingOverrides(): Record<string, string> {
  return keybindingOverrides;
}

export function reloadKeybindingOverrides(): Record<string, string> {
  keybindingOverrides = readOverrides();
  return keybindingOverrides;
}

export function setKeybindingOverride(commandId: string, combo: string | null): void {
  const next = { ...keybindingOverrides };
  if (combo === null) delete next[commandId];
  else next[commandId] = combo;
  keybindingOverrides = next;
  writeOverrides(next);
}

export function resetKeybindingOverrides(): void {
  keybindingOverrides = {};
  writeOverrides({});
}

export function effectiveCommandKeys(command: CommandDef, overrides = keybindingOverrides): string[] {
  return effectiveBindings(command.defaultKeys, overrides, command.id);
}

export function shortcutLabel(commandId: string, platform: Platform = detectPlatform()): string {
  const command = COMMAND_MAP.get(commandId);
  if (!command) return '';
  const keys = effectiveCommandKeys(command);
  return keys.length === 0 ? '' : formatKeyCombo(keys[0], platform);
}

export function shortcutLabelList(commandId: string, platform: Platform = detectPlatform()): string {
  const command = COMMAND_MAP.get(commandId);
  if (!command) return '';
  return formatKeyList(effectiveCommandKeys(command), platform);
}

export function isScopeActive(scope: CommandScope, state: CommandContext['state']): boolean {
  if (scope === 'global') return true;
  if (scope === 'piano-roll') return state.bottomPanel === 'piano-roll';
  if (scope === 'mixer') return state.bottomPanel === 'mixer';
  return state.bottomPanel !== 'piano-roll';
}

export function canExecuteCommand(command: CommandDef, ctx: CommandContext, guards: { editable: boolean; modalOpen: boolean; nonTextControl?: boolean }): boolean {
  if (guards.modalOpen && !command.allowInModal) return false;
  if (guards.editable && !command.allowInInput && !(command.allowOnControls && guards.nonTextControl)) return false;
  if (!isScopeActive(command.scope, ctx.state)) return false;
  if (command.when && !command.when(ctx)) return false;
  if (command.enabled && !command.enabled(ctx)) return false;
  return true;
}

export function createCommandContext(shiftKey = false): CommandContext {
  return { state: useDAWStore.getState(), shiftKey };
}

export function findCommandForEvent(
  event: { code?: string; key?: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; target?: unknown; repeat?: boolean; isComposing?: boolean },
  options: { platform?: Platform; overrides?: Record<string, string>; modalOpen?: boolean } = {},
): CommandDef | null {
  if (event.isComposing) return null;
  const platform = options.platform ?? detectPlatform();
  const combo = comboFromEvent(event, platform);
  if (!combo) return null;
  const overrides = options.overrides ?? keybindingOverrides;
  const ctx = createCommandContext(Boolean(event.shiftKey));
  const guards = {
    editable: isEditableTarget(event.target as any),
    nonTextControl: isNonTextFormControl(event.target as any),
    modalOpen: options.modalOpen ?? (typeof document !== 'undefined' && Boolean(document.querySelector('[role="dialog"]'))),
  };
  for (const command of COMMANDS) {
    const keys = effectiveCommandKeys(command, overrides);
    if (!keys.includes(combo)) continue;
    if (event.repeat && !command.allowRepeat) return null;
    if (!canExecuteCommand(command, ctx, guards)) return null;
    return command;
  }
  return null;
}

async function runCommand(command: CommandDef, ctx: CommandContext): Promise<void> {
  try {
    await command.run(ctx);
  } catch (error) {
    toast.error(`${command.title} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function handleGlobalKeyDown(event: KeyboardEvent): boolean {
  const command = findCommandForEvent(event);
  if (!command) return false;
  event.preventDefault();
  const ctx = createCommandContext(event.shiftKey);
  void runCommand(command, ctx);
  return true;
}

export function installGlobalShortcuts(): () => void {
  const listener = (event: KeyboardEvent) => { handleGlobalKeyDown(event); };
  window.addEventListener('keydown', listener);
  return () => window.removeEventListener('keydown', listener);
}

export async function executeCommandDirect(id: string, shiftKey = false): Promise<boolean> {
  const command = COMMAND_MAP.get(id);
  if (!command) return false;
  const ctx = createCommandContext(shiftKey);
  if (!canExecuteCommand(command, ctx, { editable: false, modalOpen: false })) return false;
  await runCommand(command, ctx);
  return true;
}

export function isCommandAvailable(id: string): boolean {
  const command = COMMAND_MAP.get(id);
  if (!command) return false;
  return canExecuteCommand(command, createCommandContext(false), { editable: false, modalOpen: false });
}

