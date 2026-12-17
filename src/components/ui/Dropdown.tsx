import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useId } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';

export interface DropdownOption {
  value: string | number;
  label: React.ReactNode;
  icon?: React.ReactNode;
  searchText?: string;
}

export interface DropdownProps {
  options: DropdownOption[];
  value?: string | number;
  onChange?: (value: any) => void;
  trigger?: React.ReactNode;
  disabled?: boolean;
  align?: 'left' | 'right';
  className?: string;
  triggerClassName?: string;
  ariaLabel?: string;
}

export function Dropdown({
  options,
  value,
  onChange,
  trigger,
  disabled = false,
  align = 'left',
  className = '',
  triggerClassName = 'flex items-center gap-1 hover:text-emerald-500 transition-colors',
  ariaLabel
}: DropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const typeaheadRef = useRef({ text: '', time: 0 });
  const baseId = useId();
  const menuId = `${baseId}-menu`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  // Position the menu in viewport coordinates so it escapes any ancestor
  // stacking context (z-indexed sidebar) or overflow:hidden clipping.
  const updatePosition = useCallback(() => {
    const triggerEl = containerRef.current;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(320, openUp ? spaceAbove : spaceBelow));
    const menuWidth = menuRef.current?.offsetWidth ?? 160;
    let left = align === 'right' ? rect.right - menuWidth : rect.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - menuWidth - margin));
    const top = openUp ? rect.top - maxHeight - 4 : rect.bottom + 4;
    setCoords({ top, left, maxHeight });
  }, [align]);

  useLayoutEffect(() => {
    if (isOpen) updatePosition();
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const handleReposition = () => updatePosition();
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, updatePosition]);

  const selectedOption = options.find(o => o.value === value);

  const openMenu = (preferred?: 'first' | 'last') => {
    if (disabled || options.length === 0) return;
    const selectedIndex = options.findIndex(o => o.value === value);
    if (preferred === 'first') setActiveIndex(0);
    else if (preferred === 'last') setActiveIndex(options.length - 1);
    else setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setIsOpen(true);
  };

  const closeMenu = (restoreFocus = false) => {
    setIsOpen(false);
    setActiveIndex(-1);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange?.(option.value);
    closeMenu(true);
  };

  const optionText = (option: DropdownOption) => {
    if (option.searchText) return option.searchText;
    if (typeof option.label === 'string' || typeof option.label === 'number') return String(option.label);
    return String(option.value);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (disabled) return;
    const { key } = event;
    if (!isOpen) {
      if (key === 'ArrowDown') {
        event.preventDefault();
        openMenu('first');
      } else if (key === 'ArrowUp') {
        event.preventDefault();
        openMenu('last');
      } else if (key === 'Escape' && triggerRef.current === document.activeElement) {
        event.preventDefault();
        closeMenu();
      }
      return;
    }

    if (key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(index => (index + 1) % options.length);
    } else if (key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(index => (index - 1 + options.length) % options.length);
    } else if (key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (key === 'End') {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (activeIndex >= 0) choose(activeIndex);
      else closeMenu(true);
    } else if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (key === 'Tab') {
      closeMenu();
    } else if (key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const now = Date.now();
      const buffer = now - typeaheadRef.current.time < 700 ? typeaheadRef.current.text + key.toLowerCase() : key.toLowerCase();
      typeaheadRef.current = { text: buffer, time: now };
      const bufferMatch = options.findIndex(option => optionText(option).toLowerCase().startsWith(buffer));
      const target = bufferMatch >= 0
        ? bufferMatch
        : options.findIndex(option => optionText(option).toLowerCase().startsWith(key.toLowerCase()));
      if (target >= 0) setActiveIndex(target);
    }
  };

  return (
    <div
      className={`relative inline-flex text-left ${className}`}
      ref={containerRef}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-activedescendant={isOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined}
        disabled={disabled}
        onClick={() => {
          if (isOpen) closeMenu();
          else openMenu();
        }}
        className={disabled ? 'opacity-50 cursor-not-allowed select-none' : 'cursor-pointer select-none ' + triggerClassName}
      >
        {trigger ? trigger : (
          <>
             <span>{selectedOption?.label ?? 'Select...'}</span>
             <ChevronDown size={14} className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>

      {createPortal(
        isOpen && coords && (
          <div
            ref={menuRef}
            id={menuId}
            role="listbox"
            aria-label={ariaLabel}
            style={{ position: 'fixed', top: coords.top, left: coords.left, maxHeight: coords.maxHeight }}
            className="z-[1000] w-max min-w-[100px] rounded-lg shadow-lg bg-white dark:bg-neutral-800 ring-1 ring-black/5 dark:ring-white/10"
          >
            <div className="py-1 p-1 flex flex-col gap-0.5 overflow-y-auto custom-scrollbar" style={{ maxHeight: coords.maxHeight }}>
              {options.map((option, index) => {
                const selected = value === option.value;
                const active = activeIndex === index;
                return (
                  <button
                    id={optionId(index)}
                    role="option"
                    type="button"
                    tabIndex={-1}
                    aria-selected={selected}
                    key={option.value.toString()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => choose(index)}
                    className={`w-full text-left flex items-center gap-2 px-3 py-1.5 text-sm rounded-md transition-colors ${
                      selected
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400 font-medium'
                        : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700/50'
                    } ${active ? 'ring-2 ring-inset ring-emerald-500' : ''}`}
                  >
                    {option.icon && <span className="opacity-70 flex-shrink-0">{option.icon}</span>}
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ),
        document.body
      )}
    </div>
  );
}
