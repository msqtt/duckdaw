import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronDown } from 'lucide-react';

export interface DropdownOption {
  value: string | number;
  label: React.ReactNode;
  icon?: React.ReactNode;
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
}

export function Dropdown({
  options,
  value,
  onChange,
  trigger,
  disabled = false,
  align = 'left',
  className = '',
  triggerClassName = 'flex items-center gap-1 hover:text-emerald-500 transition-colors'
}: DropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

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

  return (
    <div className={`relative inline-flex text-left ${className}`} ref={containerRef}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        disabled={disabled}
        onClick={() => setIsOpen(!isOpen)}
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
        <AnimatePresence>
          {isOpen && coords && (
            <motion.div
              ref={menuRef}
              role="listbox"
              initial={{ opacity: 0, y: 5, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 5, scale: 0.95 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
              style={{ position: 'fixed', top: coords.top, left: coords.left, maxHeight: coords.maxHeight }}
              className="z-[1000] w-max min-w-[100px] rounded-lg shadow-lg bg-white dark:bg-neutral-800 ring-1 ring-black/5 dark:ring-white/10"
            >
              <div className="py-1 p-1 flex flex-col gap-0.5 overflow-y-auto custom-scrollbar" style={{ maxHeight: coords.maxHeight }}>
                {options.map((option) => (
                  <button
                    role="option"
                    aria-selected={value === option.value}
                    key={option.value.toString()}
                    onClick={() => {
                      onChange?.(option.value);
                      setIsOpen(false);
                    }}
                    className={`w-full text-left flex items-center gap-2 px-3 py-1.5 text-sm rounded-md transition-colors ${
                      value === option.value
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400 font-medium'
                        : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700/50'
                    }`}
                  >
                    {option.icon && <span className="opacity-70 flex-shrink-0">{option.icon}</span>}
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}