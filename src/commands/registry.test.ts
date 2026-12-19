import { describe, expect, it, vi } from 'vitest';

vi.mock('tone', () => ({
  Transport: { ticks: 0, position: '0:0:0', PPQ: 192, seconds: 0 },
  context: { state: 'running' },
}));
vi.mock('../lib/audioEngine', () => ({
  engine: { initialize: vi.fn(), play: vi.fn(), pause: vi.fn(), stop: vi.fn(), setBpm: vi.fn() },
}));

import {
  COMMANDS, canExecuteCommand, effectiveCommandKeys, findCommandForEvent, findBindingConflict,
  resetKeybindingOverrides, setKeybindingOverride, type CommandContext, type CommandDef,
} from './registry';
import { normalizeKeyCombo } from '../lib/keybindings';

const state = (overrides: Record<string, unknown> = {}) => ({ bottomPanel: null, ...overrides }) as unknown as CommandContext['state'];

describe('command registry guards', () => {
  it('registers unique command ids and non-conflicting default shortcuts', () => {
    const ids = COMMANDS.map(command => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const command of COMMANDS) {
      for (const raw of command.defaultKeys) {
        const combo = normalizeKeyCombo(raw);
        expect(combo).not.toBeNull();
        const conflict = findBindingConflict(COMMANDS, {}, command.id, combo!);
        expect(conflict, `${command.id} conflicts with ${conflict} on ${combo}`).toBeNull();
      }
    }
  });

  it('blocks commands while a modal is open unless allowed', () => {
    const base = COMMANDS.find(command => command.id === 'toggle-loop')!;
    const ctx = { state: state(), shiftKey: false };
    expect(canExecuteCommand(base, ctx, { editable: false, modalOpen: false })).toBe(true);
    expect(canExecuteCommand(base, ctx, { editable: false, modalOpen: true })).toBe(false);
    const modalAllowed: CommandDef = { ...base, allowInModal: true };
    expect(canExecuteCommand(modalAllowed, ctx, { editable: false, modalOpen: true })).toBe(true);
  });

  it('ignores typing targets unless the command opts in', () => {
    const toggle = COMMANDS.find(command => command.id === 'toggle-loop')!;
    const save = COMMANDS.find(command => command.id === 'save-project')!;
    const ctx = { state: state(), shiftKey: false };
    expect(canExecuteCommand(toggle, ctx, { editable: true, modalOpen: false })).toBe(false);
    expect(canExecuteCommand(save, ctx, { editable: true, modalOpen: false })).toBe(true);
  });

  it('respects panel scopes and enabled predicates', () => {
    const nudge = COMMANDS.find(command => command.id === 'nudge-left')!;
    const split = COMMANDS.find(command => command.id === 'split')!;
    const arrangeCtx = { state: state({ bottomPanel: null, selectedClipIds: ['c1'] }), shiftKey: false };
    const pianoCtx = { state: state({ bottomPanel: 'piano-roll', selectedClipIds: ['c1'], selectedNoteIds: ['n1', 'n2'], clips: [{ id: 'c1', notes: [{ id: 'n1' }, { id: 'n2' }] }] }), shiftKey: false };
    expect(canExecuteCommand(nudge, arrangeCtx, { editable: false, modalOpen: false })).toBe(false);
    expect(canExecuteCommand(nudge, pianoCtx, { editable: false, modalOpen: false })).toBe(true);
    expect(canExecuteCommand(split, arrangeCtx, { editable: false, modalOpen: false })).toBe(true);
    expect(canExecuteCommand(split, { ...arrangeCtx, state: state({ bottomPanel: null, selectedClipIds: [] }) }, { editable: false, modalOpen: false })).toBe(false);
    expect(canExecuteCommand(split, pianoCtx, { editable: false, modalOpen: false })).toBe(false);
  });

  it('resolves default and customized bindings through events', () => {
    resetKeybindingOverrides();
    expect(findCommandForEvent({ code: 'Space' }, { platform: 'other', modalOpen: false })?.id).toBe('play-pause');
    expect(findCommandForEvent({ code: 'KeyZ', ctrlKey: true }, { platform: 'other', modalOpen: false })?.id).toBe('undo');
    expect(findCommandForEvent({ code: 'KeyZ', metaKey: true, shiftKey: true }, { platform: 'mac', modalOpen: false })?.id).toBe('redo');
    expect(findCommandForEvent({ code: 'KeyL', target: { tagName: 'INPUT' } }, { platform: 'other', modalOpen: false })).toBeNull();
    expect(findCommandForEvent({ code: 'KeyS', ctrlKey: true, target: { tagName: 'INPUT' } }, { platform: 'other', modalOpen: false })?.id).toBe('save-project');
    expect(findCommandForEvent({ code: 'Space', target: { tagName: 'SELECT' } }, { platform: 'other', modalOpen: false })?.id).toBe('play-pause');
    expect(findCommandForEvent({ code: 'Space', target: { tagName: 'INPUT', type: 'checkbox' } }, { platform: 'other', modalOpen: false })?.id).toBe('play-pause');
    expect(findCommandForEvent({ code: 'Space', target: { tagName: 'BUTTON' } }, { platform: 'other', modalOpen: false })?.id).toBe('play-pause');
    expect(findCommandForEvent({ code: 'Space', target: { tagName: 'BUTTON', role: 'combobox' } }, { platform: 'other', modalOpen: false })?.id).toBe('play-pause');
    expect(findCommandForEvent({ code: 'Space', target: { tagName: 'INPUT', type: 'text' } }, { platform: 'other', modalOpen: false })).toBeNull();
    expect(findCommandForEvent({ code: 'KeyL', target: { tagName: 'INPUT', type: 'checkbox' } }, { platform: 'other', modalOpen: false })).toBeNull();
    expect(findCommandForEvent({ code: 'Space' }, { platform: 'other', modalOpen: true })).toBeNull();
    expect(findCommandForEvent({ code: 'KeyL', repeat: true }, { platform: 'other', modalOpen: false })).toBeNull();
    expect(findCommandForEvent({ code: 'KeyL', repeat: true }, { platform: 'other', modalOpen: false })).toBeNull();
    expect(findCommandForEvent({ code: 'Space', repeat: true }, { platform: 'other', modalOpen: false })?.id).toBe('play-pause');

    setKeybindingOverride('toggle-loop', 'Mod+KeyP');
    expect(effectiveCommandKeys(COMMANDS.find(command => command.id === 'toggle-loop')!)).toEqual(['Mod+KeyP']);
    expect(findCommandForEvent({ code: 'KeyL' }, { platform: 'other', modalOpen: false })).toBeNull();
    expect(findCommandForEvent({ code: 'KeyP', ctrlKey: true }, { platform: 'other', modalOpen: false })?.id).toBe('toggle-loop');
    resetKeybindingOverrides();
    expect(effectiveCommandKeys(COMMANDS.find(command => command.id === 'toggle-loop')!)).toEqual(['KeyL']);
  });
});
