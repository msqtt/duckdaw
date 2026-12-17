type ConfirmRequest = {
  message: string;
  title: string;
  confirmText: string;
  cancelText: string;
  resolve: (confirmed: boolean) => void;
};

let pending: ConfirmRequest | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeConfirm(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPendingConfirm(): ConfirmRequest | null {
  return pending;
}

export function resolveConfirm(confirmed: boolean): void {
  const current = pending;
  pending = null;
  emit();
  current?.resolve(confirmed);
}

export function confirmDialog(options: {
  message: string;
  title?: string;
  confirmText?: string;
  cancelText?: string;
}): Promise<boolean> {
  if (listeners.size === 0) {
    // Non-UI/test environments fall back to the native prompt.
    return Promise.resolve(typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm(options.message)
      : false);
  }
  if (pending) resolveConfirm(false);
  return new Promise(resolve => {
    pending = {
      message: options.message,
      title: options.title ?? 'Confirm',
      confirmText: options.confirmText ?? 'Confirm',
      cancelText: options.cancelText ?? 'Cancel',
      resolve,
    };
    emit();
  });
}
