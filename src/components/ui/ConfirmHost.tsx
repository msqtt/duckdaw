import React, { useSyncExternalStore } from 'react';
import { ConfirmModal } from './ConfirmModal';
import { getPendingConfirm, resolveConfirm, subscribeConfirm } from '../../lib/confirmService';

export function ConfirmHost() {
  const pending = useSyncExternalStore(subscribeConfirm, getPendingConfirm, getPendingConfirm);
  return (
    <ConfirmModal
      isOpen={pending !== null}
      title={pending?.title ?? 'Confirm'}
      message={pending?.message ?? ''}
      confirmText={pending?.confirmText}
      cancelText={pending?.cancelText}
      onClose={() => resolveConfirm(false)}
      onConfirm={() => resolveConfirm(true)}
    />
  );
}
