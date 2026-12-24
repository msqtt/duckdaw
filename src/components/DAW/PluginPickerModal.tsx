import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { Dialog } from '../ui/Dialog';

export interface PluginPickerItem {
  id: string;
  name: string;
  description?: string;
  category?: string;
  kindLabel?: string;
  accent?: string;
  icon?: React.ReactNode;
  badge?: string;
  disabled?: boolean;
}

export interface PluginPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  items: PluginPickerItem[];
  multiple?: boolean;
  initialSelectedIds?: string[];
  searchPlaceholder?: string;
  confirmLabel?: string;
  emptyMessage?: string;
  onConfirm: (ids: string[]) => void;
}

export function PluginPickerModal({
  isOpen,
  onClose,
  title,
  description,
  items,
  multiple = false,
  initialSelectedIds,
  searchPlaceholder = 'Search by name…',
  confirmLabel,
  emptyMessage,
  onConfirm,
}: PluginPickerModalProps) {
  const titleId = React.useId();
  const searchId = React.useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setQuery('');
      const available = new Set(items.filter(item => !item.disabled).map(item => item.id));
      const initial = (initialSelectedIds ?? []).filter(id => available.has(id));
      setSelectedIds(multiple ? initial : initial.slice(0, 1));
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, items, initialSelectedIds, multiple]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return items;
    return items.filter(item => {
      const haystack = [item.name, item.id, item.category, item.kindLabel, item.description, item.badge]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
  }, [items, query]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedCount = selectedIds.filter(id => items.some(item => item.id === id && !item.disabled)).length;

  const toggleItem = (item: PluginPickerItem) => {
    if (item.disabled) return;
    if (!multiple) {
      setSelectedIds([item.id]);
      return;
    }
    setSelectedIds(prev => prev.includes(item.id) ? prev.filter(id => id !== item.id) : [...prev, item.id]);
  };

  const confirmSelection = (ids = selectedIds) => {
    const valid = ids.filter(id => items.some(item => item.id === id && !item.disabled));
    if (valid.length === 0) return;
    onConfirm(multiple ? valid : valid.slice(0, 1));
    onClose();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    confirmSelection();
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      labelledBy={titleId}
      initialFocusRef={searchRef}
      overlayClassName="z-[150] bg-black/60 backdrop-blur-sm"
      className="w-full max-w-xl max-h-[84vh] flex flex-col overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xl text-neutral-800 dark:text-neutral-200"
    >
      <form
        onSubmit={handleSubmit}
        data-plugin-picker
        data-plugin-picker-mode={multiple ? 'multiple' : 'single'}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
          <div className="min-w-0">
            <h2 id={titleId} className="text-sm font-bold truncate">{title}</h2>
            {description && (
              <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">{description}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="shrink-0 text-neutral-500 hover:text-neutral-800 dark:hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-4 pt-3 pb-2">
          <label htmlFor={searchId} className="sr-only">Search plugins</label>
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              ref={searchRef}
              id={searchId}
              type="text"
              data-plugin-picker-search
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 pl-8 pr-8 py-2 text-xs outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-[10px] text-neutral-500 dark:text-neutral-400">
            <span>{filtered.length} of {items.length} available</span>
            <span>{multiple ? 'Select one or more' : 'Choose one'}</span>
          </div>
        </div>

        <div
          role="listbox"
          aria-label={title}
          aria-multiselectable={multiple || undefined}
          className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
        >
          {filtered.length === 0 ? (
            <div data-plugin-picker-empty className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
              {query.trim()
                ? `No matches for "${query.trim()}"`
                : (emptyMessage ?? 'Nothing available')}
            </div>
          ) : filtered.map(item => {
            const selected = selectedSet.has(item.id);
            const accent = item.accent ?? '#10b981';
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={item.disabled}
                data-plugin-picker-option={item.id}
                onClick={() => toggleItem(item)}
                onDoubleClick={() => {
                  if (!multiple && !item.disabled) confirmSelection([item.id]);
                }}
                className={`w-full flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  selected
                    ? 'border-emerald-500/70 bg-emerald-500/10 dark:bg-emerald-500/15'
                    : 'border-transparent hover:border-neutral-300 dark:hover:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800/70'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-xs font-bold"
                  style={{ color: accent, borderColor: `${accent}44`, backgroundColor: `${accent}14` }}
                >
                  {item.icon ?? item.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-xs font-semibold">{item.name}</span>
                    {item.badge && (
                      <span className="shrink-0 rounded px-1 py-0.5 text-[8px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-600 dark:text-amber-400">
                        {item.badge}
                      </span>
                    )}
                  </span>
                  {(item.kindLabel || item.category || item.description) && (
                    <span className="mt-0.5 flex items-center gap-1.5 min-w-0 text-[10px] text-neutral-500 dark:text-neutral-400">
                      {item.kindLabel && <span className="shrink-0 uppercase tracking-wide">{item.kindLabel}</span>}
                      {item.kindLabel && item.category && <span className="text-neutral-300 dark:text-neutral-600">·</span>}
                      {item.category && <span className="shrink-0 capitalize">{item.category}</span>}
                      {item.description && (
                        <>
                          {(item.kindLabel || item.category) && <span className="text-neutral-300 dark:text-neutral-600">·</span>}
                          <span className="truncate">{item.description}</span>
                        </>
                      )}
                    </span>
                  )}
                </span>
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 shrink-0 items-center justify-center border transition-colors ${
                    multiple ? 'rounded' : 'rounded-full'
                  } ${
                    selected
                      ? 'border-emerald-500 bg-emerald-500 text-white'
                      : 'border-neutral-300 dark:border-neutral-600'
                  }`}
                >
                  {selected && <Check size={11} strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40">
          <span className="min-w-0 truncate text-[10px] text-neutral-500 dark:text-neutral-400">
            {selectedCount > 0
              ? `${selectedCount} selected`
              : multiple ? 'No plugins selected' : 'Nothing selected'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs rounded border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={selectedCount === 0}
              data-plugin-picker-confirm
              className="px-3 py-1.5 text-xs rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:cursor-not-allowed disabled:opacity-40"
            >
              {confirmLabel ?? (multiple ? 'Insert' : 'Select')}
              {multiple && selectedCount > 0 ? ` (${selectedCount})` : ''}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
