import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface ShortcutSection {
  title: string;
  items: { keys: string; description: string }[];
}

export const NAVIGATION_SHORTCUTS: ShortcutSection[] = [
  {
    title: 'Transport & navigation',
    items: [
      { keys: 'Space', description: 'Play / pause' },
      { keys: 'Enter', description: 'Stop and return to start' },
      { keys: 'L', description: 'Toggle cycle / loop' },
      { keys: 'Home / End', description: 'Jump to start / end of content' },
      { keys: ', / .', description: 'Previous / next marker' },
      { keys: 'T', description: 'Tap tempo' },
      { keys: 'F', description: 'Fit project in timeline view' },
      { keys: '+ / −', description: 'Zoom timeline in / out' },
      { keys: 'Ctrl/Cmd + wheel', description: 'Zoom timeline at cursor' },
      { keys: 'Shift + drag ruler', description: 'Create loop region' },
      { keys: 'Drag ruler', description: 'Scrub playhead' },
    ],
  },
  {
    title: 'Editing',
    items: [
      { keys: 'Ctrl/Cmd + Z / Shift+Z', description: 'Undo / redo' },
      { keys: 'Ctrl/Cmd + C / X / V', description: 'Copy / cut / paste' },
      { keys: 'Ctrl/Cmd + D', description: 'Duplicate selection' },
      { keys: 'Delete / Backspace', description: 'Delete selection' },
      { keys: 'S', description: 'Split selected clips at playhead' },
      { keys: 'Ctrl/Cmd + A', description: 'Select all notes in piano roll' },
      { keys: 'Q', description: 'Quantize selected notes' },
      { keys: 'Arrows', description: 'Nudge / transpose selected notes (Shift = bar / octave)' },
      { keys: '?', description: 'Show this shortcut overlay' },
      { keys: 'Escape', description: 'Close panel / deselect' },
    ],
  },
];

export function ShortcutOverlay({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    closeRef.current?.focus();
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcut-overlay-title"
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-white dark:bg-neutral-800 rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-700 max-w-2xl w-full max-h-[80vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-200 dark:border-neutral-700">
          <h2 id="shortcut-overlay-title" className="text-base font-bold text-neutral-900 dark:text-white">Keyboard Shortcuts</h2>
          <button
            ref={closeRef}
            onClick={onClose}
            aria-label="Close shortcuts"
            className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-500 dark:text-neutral-400"
          >
            <X size={18} />
          </button>
        </div>
        <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-6">
          {NAVIGATION_SHORTCUTS.map(section => (
            <section key={section.title}>
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-2">{section.title}</h3>
              <dl className="space-y-1.5">
                {section.items.map(item => (
                  <div key={item.keys} className="flex items-start justify-between gap-3 text-xs">
                    <dt className="text-neutral-600 dark:text-neutral-300">{item.description}</dt>
                    <dd className="font-mono text-[10px] bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded px-1.5 py-0.5 whitespace-nowrap text-neutral-700 dark:text-neutral-200">{item.keys}</dd>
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
