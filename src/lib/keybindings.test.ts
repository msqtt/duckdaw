import { describe, expect, it } from 'vitest';
import {
  comboFromEvent, effectiveBindings, findBindingConflict, formatKeyCombo, formatKeyList, isEditableTarget,
  isNonTextFormControl, normalizeKeyCombo, readOverrides, writeOverrides, KEYBINDINGS_STORAGE_KEY,
} from './keybindings';

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

describe('keybinding normalization and platform modifiers', () => {
  it('normalizes aliases and rejects modifier-only combos', () => {
    expect(normalizeKeyCombo('mod+shift+keyz')).toBe('Mod+Shift+KeyZ');
    expect(normalizeKeyCombo('Ctrl+S')).toBe('Mod+KeyS');
    expect(normalizeKeyCombo('?')).toBe('Shift+Slash');
    expect(normalizeKeyCombo('shift + /')).toBe('Shift+Slash');
    expect(normalizeKeyCombo('Space')).toBe('Space');
    expect(normalizeKeyCombo('Shift')).toBeNull();
    expect(normalizeKeyCombo('Mod+')).toBeNull();
    expect(normalizeKeyCombo('')).toBeNull();
  });

  it('maps Cmd to Mod on macOS and Ctrl to Mod elsewhere', () => {
    expect(comboFromEvent({ code: 'KeyZ', metaKey: true, shiftKey: true }, 'mac')).toBe('Mod+Shift+KeyZ');
    expect(comboFromEvent({ code: 'KeyZ', ctrlKey: true, shiftKey: true }, 'other')).toBe('Mod+Shift+KeyZ');
    expect(comboFromEvent({ code: 'ControlLeft', ctrlKey: true }, 'other')).toBeNull();
    expect(comboFromEvent({ code: 'KeyK', metaKey: true }, 'other')).toBe('Meta+KeyK');
    expect(comboFromEvent({ code: 'KeyT' }, 'mac')).toBe('KeyT');
  });

  it('formats platform-specific glyphs', () => {
    expect(formatKeyCombo('Mod+Shift+KeyZ', 'mac')).toBe('⇧⌘Z');
    expect(formatKeyCombo('Mod+Shift+KeyZ', 'other')).toBe('Ctrl+Shift+Z');
    expect(formatKeyCombo('ArrowLeft', 'other')).toBe('←');
    expect(formatKeyCombo('Shift+Slash', 'other')).toBe('Shift+/');
    expect(formatKeyList(['Mod+KeyZ', 'Mod+KeyY'], 'other')).toBe('Ctrl+Z / Ctrl+Y');
  });
});

describe('binding overrides and conflicts', () => {
  it('persists sanitized overrides and resets', () => {
    const storage = fakeStorage();
    writeOverrides({ loop: 'mod+keyp', broken: 'Shift' as any }, storage);
    expect(JSON.parse(storage.getItem(KEYBINDINGS_STORAGE_KEY) ?? '{}')).toEqual({ loop: 'Mod+KeyP' });
    expect(readOverrides(storage)).toEqual({ loop: 'Mod+KeyP' });
    writeOverrides({}, storage);
    expect(storage.getItem(KEYBINDINGS_STORAGE_KEY)).toBeNull();
    expect(readOverrides(storage)).toEqual({});
  });

  it('returns invalid data as empty and resolves override bindings', () => {
    const storage = fakeStorage();
    storage.setItem(KEYBINDINGS_STORAGE_KEY, 'not json');
    expect(readOverrides(storage)).toEqual({});
    expect(effectiveBindings(['Space', 'Enter'], { play: 'Mod+KeyP' }, 'play')).toEqual(['Mod+KeyP']);
    expect(effectiveBindings(['Space', 'Enter'], {}, 'play')).toEqual(['Space', 'Enter']);
  });

  it('detects conflicts with other commands and ignores self', () => {
    const commands = [
      { id: 'play', defaultKeys: ['Space'] },
      { id: 'loop', defaultKeys: ['KeyL'] },
      { id: 'save', defaultKeys: ['Mod+KeyS'] },
    ];
    expect(findBindingConflict(commands, {}, 'loop', 'Space')).toBe('play');
    expect(findBindingConflict(commands, {}, 'loop', 'mod+keyl')).toBeNull();
    expect(findBindingConflict(commands, {}, 'play', 'Mod+KeyS')).toBe('save');
    expect(findBindingConflict(commands, { loop: 'KeyP' }, 'play', 'KeyP')).toBe('loop');
    expect(findBindingConflict(commands, {}, 'play', 'Shift')).toBeNull();
  });
});

describe('typing guards', () => {
  it('detects editable and contenteditable targets', () => {
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isEditableTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', role: 'textbox' })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', role: 'combobox' })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', closest: selector => selector.includes('contenteditable') ? {} : null })).toBe(true);
    expect(isEditableTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isEditableTarget({ tagName: 'BUTTON', role: 'combobox' })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it('distinguishes non-text form controls from text entry', () => {
    expect(isNonTextFormControl({ tagName: 'SELECT' })).toBe(true);
    expect(isNonTextFormControl({ tagName: 'INPUT', type: 'checkbox' })).toBe(true);
    expect(isNonTextFormControl({ tagName: 'INPUT', type: 'range' })).toBe(true);
    expect(isNonTextFormControl({ tagName: 'INPUT', type: 'color' })).toBe(true);
    expect(isNonTextFormControl({ tagName: 'INPUT', type: 'text' })).toBe(false);
    expect(isNonTextFormControl({ tagName: 'INPUT' })).toBe(false);
    expect(isNonTextFormControl({ tagName: 'TEXTAREA' })).toBe(false);
    expect(isNonTextFormControl({ tagName: 'BUTTON' })).toBe(false);
    expect(isNonTextFormControl(null)).toBe(false);
  });
});
