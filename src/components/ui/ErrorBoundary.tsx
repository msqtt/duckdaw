import React from 'react';
import { getRecoverySnapshot, restoreRecoverySnapshot, saveRecoverySnapshot } from '../../lib/projectStorage';

interface ErrorBoundaryState {
  error: Error | null;
  busy: boolean;
  message: string;
}

interface BoundaryProps {
  children?: React.ReactNode;
}

interface BoundaryBase {
  props: BoundaryProps;
  state: ErrorBoundaryState;
  setState(state: Partial<ErrorBoundaryState> | ((previous: ErrorBoundaryState) => Partial<ErrorBoundaryState>)): void;
  render(): React.ReactNode;
}

const BoundaryComponent = React.Component as unknown as new (props: BoundaryProps) => BoundaryBase;

export class ErrorBoundary extends BoundaryComponent {
  state: ErrorBoundaryState = { error: null, busy: false, message: '' };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  private reload = () => {
    window.location.reload();
  };

  private restoreSnapshot = async () => {
    this.setState({ busy: true, message: '' });
    try {
      const restored = await restoreRecoverySnapshot();
      if (restored) {
        window.location.reload();
      } else {
        this.setState({ busy: false, message: 'No recovery snapshot is available yet.' });
      }
    } catch (error) {
      this.setState({ busy: false, message: `Could not restore snapshot: ${error instanceof Error ? error.message : String(error)}` });
    }
  };

  private downloadSnapshot = async () => {
    this.setState({ busy: true, message: '' });
    try {
      const snapshot = await getRecoverySnapshot();
      if (!snapshot) {
        this.setState({ busy: false, message: 'No recovery snapshot is available yet.' });
        return;
      }
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'duckdaw-recovery-snapshot.json';
      anchor.click();
      URL.revokeObjectURL(url);
      this.setState({ busy: false, message: 'Recovery snapshot downloaded.' });
    } catch (error) {
      this.setState({ busy: false, message: `Could not export snapshot: ${error instanceof Error ? error.message : String(error)}` });
    }
  };

  private saveSnapshot = async () => {
    this.setState({ busy: true, message: '' });
    try {
      await saveRecoverySnapshot();
      this.setState({ busy: false, message: 'Current project state saved to recovery storage.' });
    } catch (error) {
      this.setState({ busy: false, message: `Could not save snapshot: ${error instanceof Error ? error.message : String(error)}` });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    const { busy, message } = this.state;
    const button = 'px-3 py-1.5 rounded text-sm font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-100 dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200 p-6">
        <div role="alert" className="w-full max-w-lg rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-xl p-6 space-y-4">
          <div>
            <h1 className="text-lg font-bold">DuckDAW hit an unexpected error</h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
              Your latest work may be available in a recovery snapshot. You can reload, restore the snapshot, or download it before reloading.
            </p>
          </div>
          <pre className="text-xs whitespace-pre-wrap break-words rounded-lg bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 p-3 max-h-32 overflow-y-auto">
            {this.state.error.message || String(this.state.error)}
          </pre>
          {message && <div role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{message}</div>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={this.reload} className={`${button} bg-emerald-600 text-white hover:bg-emerald-500`}>Reload app</button>
            <button type="button" disabled={busy} onClick={this.restoreSnapshot} className={`${button} bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 dark:hover:bg-neutral-600`}>Restore recovery snapshot</button>
            <button type="button" disabled={busy} onClick={this.downloadSnapshot} className={`${button} bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 dark:hover:bg-neutral-600`}>Download snapshot</button>
            <button type="button" disabled={busy} onClick={this.saveSnapshot} className={`${button} bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 dark:hover:bg-neutral-600`}>Save current snapshot</button>
          </div>
        </div>
      </div>
    );
  }
}
