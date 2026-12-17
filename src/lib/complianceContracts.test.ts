import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('cross-component compliance contracts', () => {
  it('exposes grid snapping and complete marker management in the UI', () => {
    const topBar = source('../components/DAW/TopBar.tsx');
    const arrangeView = source('../components/DAW/ArrangeView.tsx');
    expect(topBar).toContain('setSnapToGrid(!snapToGrid)');
    expect(arrangeView).toContain('onContextMenu={(event) =>');
    expect(arrangeView).toContain('updateMarker(markerId');
    expect(arrangeView).toContain('deleteMarker(markerId)');
  });

  it('keeps GitHub credentials session-scoped with visible risk and clear controls', () => {
    const settings = source('../components/DAW/SettingsModal.tsx');
    expect(settings).toContain("sessionStorage.setItem('github_token'");
    expect(settings).not.toContain("localStorage.setItem('github_token'");
    expect(settings).toContain('avoid using it on untrusted pages');
    expect(settings).toContain('Clear GitHub token');
    expect(source('../lib/githubSync.ts')).toContain('GitHubConflictError');
  });

  it('provides theme persistence and dynamic System-theme handling', () => {
    const store = source('../store/dawStore.ts');
    const app = source('../DAWApp.tsx');
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    expect(store).toContain("localStorage.setItem('duckdaw_theme'");
    expect(app).toContain("addEventListener?.('change', handleChange)");
    expect(html).toContain("localStorage.getItem('duckdaw_theme')");
    expect(html).not.toContain("localStorage.getItem('daw-store')");
  });

  it('guards the app with an error boundary and keyboard-operable overlays', () => {
    const main = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');
    expect(main).toContain('<ErrorBoundary>');
    expect(source('../components/ui/ErrorBoundary.tsx')).toContain('restoreRecoverySnapshot');
    const dialog = source('../components/ui/Dialog.tsx');
    expect(dialog).toContain("'Tab'");
    expect(dialog).toContain('previouslyFocused.focus');
    const menu = source('../components/ui/ContextMenu.tsx');
    expect(menu).toContain("event.key === 'Escape'");
    expect(menu).toContain('window.innerWidth');
    const dropdown = source('../components/ui/Dropdown.tsx');
    expect(dropdown).toContain('aria-activedescendant');
    expect(dropdown).toContain("key === 'ArrowDown'");
    expect(source('../index.css')).toContain('prefers-reduced-motion');
  });

  it('uses non-blocking business-error feedback and modal accessibility semantics', () => {
    const files = [
      '../DAWApp.tsx',
      '../components/DAW/SettingsModal.tsx',
      '../components/DAW/ExportModal.tsx',
      '../components/DAW/ArrangeView.tsx',
    ].map(source).join('\n');
    expect(files).not.toMatch(/\balert\s*\(/);
    expect(files).not.toContain('console.error');
    expect(files).toContain('toast.error');

    const dialog = source('../components/ui/Dialog.tsx');
    expect(dialog).toContain('role="dialog"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).toContain('aria-labelledby=');
    for (const path of [
      '../components/ui/ConfirmModal.tsx',
      '../components/DAW/SettingsModal.tsx',
      '../components/DAW/ExportModal.tsx',
      '../components/DAW/ProjectSettingsModal.tsx',
    ]) {
      const modal = source(path);
      expect(modal).toContain('<Dialog');
      expect(modal).toContain('labelledBy=');
    }
  });
});
