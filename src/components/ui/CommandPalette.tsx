import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Terminal } from 'lucide-react';
import {
  COMMANDS, effectiveCommandKeys, executeCommandDirect, getKeybindingOverrides, isCommandAvailable,
  type CommandCategory, type CommandDef,
} from '../../commands/registry';
import { detectPlatform, formatKeyList, formatKeyCombo } from '../../lib/keybindings';

const CATEGORY_ORDER: CommandCategory[] = ['Transport', 'Editing', 'Tracks', 'View', 'Piano roll', 'Project', 'General'];

export function CommandPalette({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const platform = detectPlatform();

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matched = COMMANDS.filter(command => {
      if (!needle) return true;
      return `${command.title} ${command.description ?? ''} ${command.id} ${command.category}`.toLowerCase().includes(needle);
    });
    return matched.sort((a, b) => {
      const categoryDelta = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
      return categoryDelta !== 0 ? categoryDelta : 0;
    });
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIndex(0);
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if ((event.ctrlKey || event.metaKey) && event.code === 'KeyK') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (activeIndex >= results.length) setActiveIndex(Math.max(0, results.length - 1));
  }, [results, activeIndex]);

  if (!isOpen) return null;

  const overrides = getKeybindingOverrides();
  const run = async (command: CommandDef) => {
    if (!isCommandAvailable(command.id)) return;
    onClose();
    await executeCommandDirect(command.id, false);
  };

  const renderKey = (command: CommandDef) => {
    const keys = effectiveCommandKeys(command, overrides);
    if (keys.length === 0) return null;
    return <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 whitespace-nowrap">{formatKeyList(keys, platform)}</span>;
  };

  const grouped = CATEGORY_ORDER.map(category => ({ category, commands: results.filter(command => command.category === category) }))
    .filter(group => group.commands.length > 0);

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/50 flex items-start justify-center p-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="command-palette-title"
      onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="bg-white dark:bg-neutral-800 rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-700 w-full max-w-lg overflow-hidden flex flex-col max-h-[70vh]">
        <h2 id="command-palette-title" className="sr-only">Command Palette</h2>
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-neutral-200 dark:border-neutral-700">
          <Search size={16} className="text-neutral-400 shrink-0" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-activedescendant={results[activeIndex] ? `command-${results[activeIndex].id}` : undefined}
            aria-label="Search commands"
            placeholder="Type a command…"
            value={query}
            onChange={event => { setQuery(event.target.value); setActiveIndex(0); }}
            onKeyDown={event => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActiveIndex(index => Math.min(results.length - 1, index + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActiveIndex(index => Math.max(0, index - 1));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                const target = results[activeIndex];
                if (target) void run(target);
              }
            }}
            className="flex-1 bg-transparent outline-none text-sm text-neutral-900 dark:text-neutral-100"
          />
          <span className="font-mono text-[10px] text-neutral-400">{formatKeyCombo('Mod+KeyK', platform)}</span>
        </div>
        <div id="command-palette-list" role="listbox" className="overflow-y-auto p-1.5">
          {grouped.length === 0 && (
            <div className="px-3 py-6 text-center text-xs text-neutral-500">No commands match “{query}”.</div>
          )}
          {grouped.map(group => (
            <section key={group.category}>
              <div className="px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">{group.category}</div>
              {group.commands.map(command => {
                const index = results.indexOf(command);
                const active = index === activeIndex;
                const available = isCommandAvailable(command.id);
                return (
                  <button
                    key={command.id}
                    id={`command-${command.id}`}
                    role="option"
                    aria-selected={active}
                    disabled={!available}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => void run(command)}
                    className={`w-full flex items-center justify-between gap-3 px-2 py-1.5 rounded text-left text-xs transition-colors ${active ? 'bg-emerald-600 text-white' : 'hover:bg-neutral-100 dark:hover:bg-neutral-700'} ${available ? '' : 'opacity-40 cursor-not-allowed'}`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Terminal size={12} className={active ? 'text-white' : 'text-neutral-400'} />
                      <span className="truncate">{command.title}</span>
                    </span>
                    {renderKey(command)}
                  </button>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
