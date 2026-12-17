import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, RotateCcw, X } from 'lucide-react';
import {
  COMMANDS, effectiveCommandKeys, findBindingConflict, getCommand, getKeybindingOverrides,
  resetKeybindingOverrides, setKeybindingOverride, type CommandCategory, type CommandDef,
} from '../../commands/registry';
import { comboFromEvent, detectPlatform, formatKeyCombo, formatKeyList, normalizeKeyCombo } from '../../lib/keybindings';

const CATEGORY_ORDER: CommandCategory[] = ['Transport', 'Editing', 'Tracks', 'View', 'Piano roll', 'Project', 'General'];

export function ShortcutOverlay({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [customizing, setCustomizing] = useState(false);
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [overrideTick, setOverrideTick] = useState(0);
  const platform = detectPlatform();

  useEffect(() => {
    if (!isOpen) {
      setCustomizing(false);
      setRecordingId(null);
      setMessage(null);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (recordingId) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          setRecordingId(null);
          setMessage(null);
          return;
        }
        const combo = comboFromEvent(event, platform);
        if (!combo) return;
        const overrides = getKeybindingOverrides();
        const conflictId = findBindingConflict(COMMANDS, overrides, recordingId, combo);
        if (conflictId) {
          const other = getCommand(conflictId);
          setMessage(`"${formatKeyCombo(combo, platform)}" is already assigned to ${other?.title ?? conflictId}.`);
          return;
        }
        setKeybindingOverride(recordingId, combo);
        setOverrideTick(tick => tick + 1);
        setMessage(`Assigned "${formatKeyCombo(combo, platform)}" to ${getCommand(recordingId)?.title ?? recordingId}.`);
        setRecordingId(null);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    closeRef.current?.focus();
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose, recordingId, platform]);

  useEffect(() => { if (recordingId) setMessage(null); }, [recordingId]);

  const grouped = useMemo(() => {
    const overrides = getKeybindingOverrides();
    return CATEGORY_ORDER.map(category => ({
      category,
      commands: COMMANDS.filter(command => command.category === category).map(command => ({
        command,
        keys: effectiveCommandKeys(command, overrides),
        customized: Boolean(overrides[command.id]),
      })),
    })).filter(group => group.commands.length > 0);
  }, [overrideTick, isOpen]);

  if (!isOpen) return null;

  const keysLabel = (command: CommandDef, keys: string[]) => {
    if (recordingId === command.id) return 'Press keys… (Esc cancels)';
    if (keys.length === 0) return 'Unassigned';
    return formatKeyList(keys, platform);
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcut-overlay-title"
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-white dark:bg-neutral-800 rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-700 max-w-3xl w-full max-h-[85vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-neutral-200 dark:border-neutral-700">
          <h2 id="shortcut-overlay-title" className="text-base font-bold text-neutral-900 dark:text-white">Keyboard Shortcuts</h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => { setCustomizing(value => !value); setRecordingId(null); setMessage(null); }}
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors ${customizing ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-neutral-100 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-700 hover:border-emerald-500'}`}
            >
              <Pencil size={12} /> {customizing ? 'Done' : 'Customize'}
            </button>
            {customizing && (
              <button
                type="button"
                onClick={() => {
                  resetKeybindingOverrides();
                  setOverrideTick(tick => tick + 1);
                  setRecordingId(null);
                  setMessage('All shortcuts reset to defaults.');
                }}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 hover:border-emerald-500"
              >
                <RotateCcw size={12} /> Reset all
              </button>
            )}
            <button
              ref={closeRef}
              onClick={onClose}
              aria-label="Close shortcuts"
              className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-500 dark:text-neutral-400"
            >
              <X size={18} />
            </button>
          </div>
        </div>
        {message && (
          <div className="px-5 py-2 text-[11px] border-b border-neutral-200 dark:border-neutral-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300" role="status">
            {message}
          </div>
        )}
        {customizing && !message && (
          <div className="px-5 py-2 text-[11px] border-b border-neutral-200 dark:border-neutral-700 text-neutral-500 dark:text-neutral-400">
            Click Record on a command, then press the new shortcut. Changes are saved in this browser.
          </div>
        )}
        <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
          {grouped.map(group => (
            <section key={group.category}>
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-2">{group.category}</h3>
              <dl className="space-y-1.5">
                {group.commands.map(({ command, keys, customized }) => (
                  <div key={command.id} className="flex items-center justify-between gap-2 text-xs">
                    <dt className="text-neutral-600 dark:text-neutral-300 min-w-0 truncate" title={command.description}>{command.title}</dt>
                    <dd className="flex items-center gap-1 shrink-0">
                      {customizing ? (
                        <>
                          <button
                            type="button"
                            onClick={() => { setRecordingId(command.id); setMessage(null); }}
                            className={`font-mono text-[10px] border rounded px-1.5 py-0.5 whitespace-nowrap transition-colors ${recordingId === command.id ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400 animate-pulse' : 'border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-900 hover:border-emerald-500'}`}
                            title={recordingId === command.id ? 'Press a key combination' : 'Click to record a new shortcut'}
                          >
                            {keysLabel(command, keys)}
                          </button>
                          {customized && (
                            <button
                              type="button"
                              aria-label={`Reset ${command.title} shortcut`}
                              title="Reset to default"
                              onClick={() => {
                                setKeybindingOverride(command.id, null);
                                setOverrideTick(tick => tick + 1);
                                setRecordingId(null);
                                setMessage(`Reset ${command.title} to default.`);
                              }}
                              className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-500"
                            >
                              <RotateCcw size={11} />
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="font-mono text-[10px] bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded px-1.5 py-0.5 whitespace-nowrap text-neutral-700 dark:text-neutral-200">{keysLabel(command, keys)}</span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
