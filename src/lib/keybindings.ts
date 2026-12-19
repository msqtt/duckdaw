export type Platform = 'mac' | 'other';

export interface KeyEventLike {
  code?: string;
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

const MODIFIER_CODES = new Set([
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'MetaLeft', 'MetaRight', 'AltLeft', 'AltRight',
  'OSLeft', 'OSRight', 'CapsLock',
]);

const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space', spacebar: 'Space', esc: 'Escape', return: 'Enter', del: 'Delete',
  arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  '=': 'Equal', '+': 'NumpadAdd', '-': 'Minus', ',': 'Comma', '.': 'Period', '/': 'Slash', '?': 'Slash',
};

export const KEYBINDINGS_STORAGE_KEY = 'duckdaw_keybindings_v1';

export function detectPlatform(): Platform {
  if (typeof navigator === 'undefined') return 'other';
  const source = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
  return /Mac|iPhone|iPad|iPod/i.test(source) ? 'mac' : 'other';
}

function normalizeKeyName(raw: string, hadShift: boolean): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^key[a-z]$/i.test(trimmed)) return `Key${trimmed.slice(3).toUpperCase()}`;
  if (/^digit[0-9]$/i.test(trimmed)) return `Digit${trimmed.slice(5)}`;
  if (/^numpad[a-z0-9]+$/i.test(trimmed)) return `Numpad${trimmed.slice(6).replace(/^[a-z]/, ch => ch.toUpperCase())}`;
  if (/^F([1-9]|1[0-2])$/.test(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  if (KEY_ALIASES[trimmed]) return KEY_ALIASES[trimmed];
  if (trimmed === '?') return hadShift ? 'Slash' : 'Slash';
  if (/^[a-z]$/i.test(trimmed)) return `Key${trimmed.toUpperCase()}`;
  if (/^[0-9]$/.test(trimmed)) return `Digit${trimmed}`;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function normalizeKeyCombo(input: string): string | null {
  const parts = input.split('+').map(part => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  let mod = false; let meta = false; let alt = false; let shift = false;
  let key = '';
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i].toLowerCase();
    const isLast = i === parts.length - 1;
    if (!isLast) {
      if (token === 'mod' || token === 'cmd' || token === 'command' || token === 'cmdorctrl' || token === 'ctrl/cmd') mod = true;
      else if (token === 'ctrl' || token === 'control') mod = true;
      else if (token === 'meta' || token === 'super') meta = true;
      else if (token === 'alt' || token === 'option' || token === 'opt') alt = true;
      else if (token === 'shift') shift = true;
      else return null;
      continue;
    }
    const rawKey = parts[i];
    const lower = rawKey.toLowerCase();
    if (MODIFIER_CODES.has(rawKey) || ['shift', 'ctrl', 'control', 'alt', 'meta', 'cmd', 'command', 'mod', 'option'].includes(lower)) return null;
    const alias = KEY_ALIASES[lower] ?? KEY_ALIASES[rawKey];
    if (rawKey === '?') shift = true;
    key = alias ?? normalizeKeyName(rawKey, shift);
  }
  if (!key) return null;
  const pieces: string[] = [];
  if (mod) pieces.push('Mod');
  if (meta) pieces.push('Meta');
  if (alt) pieces.push('Alt');
  if (shift) pieces.push('Shift');
  pieces.push(key);
  return pieces.join('+');
}

export function comboFromEvent(event: KeyEventLike, platform: Platform): string | null {
  const code = event.code || '';
  if (!code || MODIFIER_CODES.has(code)) return null;
  const mod = platform === 'mac' ? Boolean(event.metaKey) : Boolean(event.ctrlKey);
  const ctrl = platform === 'mac' && Boolean(event.ctrlKey);
  const meta = platform === 'other' && Boolean(event.metaKey);
  const alt = Boolean(event.altKey);
  const shift = Boolean(event.shiftKey);
  const pieces: string[] = [];
  if (mod) pieces.push('Mod');
  if (meta) pieces.push('Meta');
  if (alt) pieces.push('Alt');
  if (shift) pieces.push('Shift');
  pieces.push(code);
  return pieces.join('+');
}

const CODE_LABELS: Record<string, string> = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  Backspace: '⌫', Delete: 'Del', Enter: 'Enter', Escape: 'Esc', Space: 'Space', Tab: 'Tab',
  Comma: ',', Period: '.', Slash: '/', Equal: '=', Minus: '-', NumpadAdd: 'Num +', NumpadSubtract: 'Num -',
  Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
};

function keyCodeLabel(code: string): string {
  if (CODE_LABELS[code]) return CODE_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

export function formatKeyCombo(combo: string, platform: Platform): string {
  const parts = combo.split('+');
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (platform === 'mac') {
    const order = ['Ctrl', 'Alt', 'Shift', 'Mod', 'Meta'];
    const symbols = [...mods]
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))
      .map(mod => ({ Mod: '⌘', Ctrl: '⌃', Meta: '⌘', Alt: '⌥', Shift: '⇧' }[mod] ?? mod));
    return `${symbols.join('')}${keyCodeLabel(key)}`;
  }
  const labels = mods.map(mod => ({ Mod: 'Ctrl', Ctrl: 'Ctrl', Meta: 'Win', Alt: 'Alt', Shift: 'Shift' }[mod] ?? mod));
  return [...labels, keyCodeLabel(key)].join('+');
}

export function formatKeyList(combos: string[], platform: Platform): string {
  return combos.map(combo => formatKeyCombo(combo, platform)).join(' / ');
}

export function readOverrides(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): Record<string, string> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(KEYBINDINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, string> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value !== 'string') continue;
      const normalized = normalizeKeyCombo(value);
      if (normalized) result[id] = normalized;
    }
    return result;
  } catch {
    return {};
  }
}

export function writeOverrides(overrides: Record<string, string>, storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): void {
  if (!storage) return;
  const sanitized: Record<string, string> = {};
  for (const [id, value] of Object.entries(overrides)) {
    if (typeof value !== 'string') continue;
    const normalized = normalizeKeyCombo(value);
    if (normalized) sanitized[id] = normalized;
  }
  try {
    if (Object.keys(sanitized).length === 0) storage.removeItem(KEYBINDINGS_STORAGE_KEY);
    else storage.setItem(KEYBINDINGS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch { /* storage may be unavailable */ }
}

export function effectiveBindings(defaultKeys: string[], overrides: Record<string, string>, commandId: string): string[] {
  const override = overrides[commandId];
  if (override) return [normalizeKeyCombo(override) ?? override];
  return defaultKeys.map(key => normalizeKeyCombo(key) ?? key);
}

export function findBindingConflict(
  commands: { id: string; defaultKeys: string[] }[],
  overrides: Record<string, string>,
  commandId: string,
  combo: string,
): string | null {
  const normalized = normalizeKeyCombo(combo);
  if (!normalized) return null;
  for (const command of commands) {
    if (command.id === commandId) continue;
    if (effectiveBindings(command.defaultKeys, overrides, command.id).includes(normalized)) return command.id;
  }
  return null;
}

export interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  role?: string | null;
  type?: string | null;
  closest?: (selector: string) => unknown;
}

const NON_TEXT_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);

export function isNonTextFormControl(target: EditableTargetLike | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  return NON_TEXT_INPUT_TYPES.has((target.type ?? 'text').toLowerCase());
}

export function isEditableTarget(target: EditableTargetLike | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (tag !== 'BUTTON' && (target.role === 'textbox' || target.role === 'searchbox' || target.role === 'combobox')) return true;
  if (typeof target.closest === 'function' && target.closest('[contenteditable=""],[contenteditable="true"]')) return true;
  return false;
}
