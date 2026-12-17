import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ContextMenuAction {
  type?: 'item';
  id: string;
  label: React.ReactNode;
  shortcut?: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  keepOpen?: boolean;
}

export interface ContextMenuSeparator {
  type: 'separator';
  id: string;
}

export interface ContextMenuCustom {
  type: 'custom';
  id: string;
  content: React.ReactNode;
}

export type ContextMenuEntry = ContextMenuAction | ContextMenuSeparator | ContextMenuCustom;

export interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
  ariaLabel?: string;
}

export function ContextMenu({ x, y, items, onClose, ariaLabel = 'Context menu' }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({ left: x, top: y });
  const [activeIndex, setActiveIndex] = useState(-1);

  const enabledCount = items.filter(item => item.type !== 'separator' && item.type !== 'custom' && !item.disabled).length;

  useLayoutEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const menu = menuRef.current;
    if (!menu) return;
    const margin = 8;
    const rect = menu.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - margin) left = Math.max(margin, x - rect.width);
    if (left + rect.width > window.innerWidth - margin) left = Math.max(margin, window.innerWidth - rect.width - margin);
    if (top + rect.height > window.innerHeight - margin) top = Math.max(margin, y - rect.height);
    if (top + rect.height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - rect.height - margin);
    setPosition({ left, top });
    const first = menu.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])');
    first?.focus({ preventScroll: true });
    return () => {
      const previous = previousFocusRef.current;
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [x, y]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [x, y]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const menu = menuRef.current;
      if (!menu) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        if (enabledCount === 0) return;
        const buttons: HTMLButtonElement[] = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'));
        if (buttons.length === 0) return;
        let nextIndex: number;
        if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = buttons.length - 1;
        else {
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          nextIndex = current < 0 ? 0 : (current + delta + buttons.length) % buttons.length;
        }
        buttons[nextIndex]?.focus();
        setActiveIndex(nextIndex);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [enabledCount, onClose]);

  if (typeof document === 'undefined') return null;

  let itemIndex = -1;
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      className="fixed z-[900] bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded shadow-xl py-1 text-sm text-neutral-800 dark:text-neutral-200 min-w-48 max-h-[75vh] overflow-y-auto"
      style={{ left: position.left, top: position.top }}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
      onPointerDown={event => event.stopPropagation()}
    >
      {items.map(entry => {
        if (entry.type === 'separator') {
          return <div key={entry.id} role="separator" className="my-1 border-t border-neutral-300 dark:border-neutral-700" />;
        }
        if (entry.type === 'custom') {
          return <div key={entry.id} role="presentation" className="px-4 py-1.5">{entry.content}</div>;
        }
        itemIndex += 1;
        const index = itemIndex;
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onMouseEnter={() => setActiveIndex(index)}
            onFocus={() => setActiveIndex(index)}
            onClick={() => {
              if (entry.disabled) return;
              entry.onSelect();
              if (!entry.keepOpen) onClose();
            }}
            className={`w-full flex items-center justify-between gap-4 text-left px-4 py-1.5 outline-none disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
              entry.destructive
                ? `text-red-500 hover:bg-red-500 hover:text-white ${activeIndex === index ? 'bg-red-500 text-white' : ''}`
                : `hover:bg-emerald-500 hover:text-white focus:bg-emerald-500 focus:text-white ${activeIndex === index ? 'bg-emerald-500 text-white' : ''}`
            }`}
          >
            <span>{entry.label}</span>
            {entry.shortcut && <span className="font-mono text-[10px] opacity-60 whitespace-nowrap">{entry.shortcut}</span>}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
