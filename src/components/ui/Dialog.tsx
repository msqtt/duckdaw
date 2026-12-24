import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export interface DialogProps {
  isOpen: boolean;
  onClose: () => void;
  labelledBy: string;
  ariaDescribedBy?: string;
  className?: string;
  overlayClassName?: string;
  children: React.ReactNode;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  closeOnBackdrop?: boolean;
  panelRef?: React.RefObject<HTMLDivElement | null>;
  align?: 'center' | 'start';
}

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
    return el.offsetParent !== null || el === document.activeElement;
  });
}

let scrollLockCount = 0;
let previousBodyOverflow = '';
const dialogStack: symbol[] = [];

export function Dialog({
  isOpen,
  onClose,
  labelledBy,
  ariaDescribedBy,
  className = '',
  overlayClassName = '',
  children,
  initialFocusRef,
  closeOnBackdrop = true,
  panelRef,
  align = 'center',
}: DialogProps) {
  const internalPanelRef = useRef<HTMLDivElement>(null);
  const panel = panelRef ?? internalPanelRef;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (scrollLockCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    scrollLockCount += 1;
    const dialogToken = Symbol('dialog');
    dialogStack.push(dialogToken);

    const focusTimer = window.setTimeout(() => {
      const panelEl = panel.current;
      if (!panelEl) return;
      const target = initialFocusRef?.current ?? focusableElements(panelEl)[0] ?? panelEl;
      target.focus({ preventScroll: true });
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== dialogToken) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const panelEl = panel.current;
      if (!panelEl) return;
      const items = focusableElements(panelEl);
      if (items.length === 0) {
        event.preventDefault();
        panelEl.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (!active || active === first || !panelEl.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown, true);
      const stackIndex = dialogStack.indexOf(dialogToken);
      if (stackIndex !== -1) dialogStack.splice(stackIndex, 1);
      scrollLockCount = Math.max(0, scrollLockCount - 1);
      if (scrollLockCount === 0) document.body.style.overflow = previousBodyOverflow;
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [isOpen, initialFocusRef, panel]);

  if (!isOpen || typeof document === 'undefined') return null;

  const stopPortalEvent = (event: React.SyntheticEvent) => event.stopPropagation();

  return createPortal(
    <div
      className={`fixed inset-0 bg-black/50 flex justify-center p-4 ${align === 'start' ? 'items-start pt-[12vh]' : 'items-center'} ${overlayClassName}`}
      onPointerDown={event => {
        event.stopPropagation();
        if (closeOnBackdrop && event.target === event.currentTarget) onCloseRef.current();
      }}
      onClick={stopPortalEvent}
      onDoubleClick={stopPortalEvent}
      onMouseDown={stopPortalEvent}
      onContextMenu={stopPortalEvent}
      onWheel={stopPortalEvent}
      onTouchStart={stopPortalEvent}
      onTouchMove={stopPortalEvent}
      onTouchEnd={stopPortalEvent}
      onKeyDown={stopPortalEvent}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={ariaDescribedBy}
        tabIndex={-1}
        className={`outline-none ${className}`}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
