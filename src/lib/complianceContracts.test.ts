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

  it('offers first-run welcome flow, starter templates and workspace persistence', () => {
    const app = source('../DAWApp.tsx');
    const welcome = source('../components/DAW/WelcomeScreen.tsx');
    const arrange = source('../components/DAW/ArrangeView.tsx');
    const settings = source('../components/DAW/SettingsModal.tsx');
    expect(app).toContain('loadWorkspacePrefs');
    expect(app).toContain('saveProjectView');
    expect(app).toContain('WELCOME_SEEN_KEY');
    expect(app).toContain('<WelcomeScreen');
    expect(app).toContain('openWelcome');
    expect(welcome).toContain('STARTER_TEMPLATES');
    expect(welcome).toContain('openTemplate');
    expect(welcome).toContain('getRecentProjects');
    expect(welcome).toContain('openMidiImportFiles');
    expect(welcome).toContain('labelledBy={titleId}');
    expect(welcome).toContain('Load demo project');
    expect(arrange).toContain('This project is empty');
    expect(arrange).toContain('Browse Templates');
    expect(arrange).toContain('setSidebarWidth');
    expect(settings).toContain('Default MIDI input');
    expect(settings).toContain('Default microphone');
    expect(settings).toContain('Customize Keyboard Shortcuts');
    expect(settings).toContain('Audio &amp; Devices');
  });

  it('keeps theme switching class-based', () => {
    expect(source('../index.css')).toContain('@custom-variant dark');
  });

  it('keeps narrow-screen TopBar controls reachable from the More menu', () => {
    const topBar = source('../components/DAW/TopBar.tsx');
    expect(topBar).toContain('aria-label="More controls"');
    expect(topBar).toContain('aria-label="Go to position"');
    expect(topBar).toContain('Follow Playhead');
    expect(topBar).toContain('setShowTimingPanel');
  });

  it('keeps ConfirmModal above the welcome screen', () => {
    expect(source('../components/ui/ConfirmModal.tsx')).toContain('overlayClassName="z-[200]"');
  });

  it('tints ghost notes with their source track color', () => {
    const pianoRoll = source('../components/DAW/PianoRoll.tsx');
    expect(pianoRoll).toContain('tracks.find(track => track.id === other.trackId)?.color');
    expect(pianoRoll).toContain('color-mix(in srgb, ${ghost.color} 70%, transparent)');
  });

  it('keeps track headers and clip lanes vertically synchronized', () => {
    const arrange = source('../components/DAW/ArrangeView.tsx');
    expect(arrange).toContain('syncVerticalScroll');
    expect(arrange).toContain('Math.min(Math.max(0, requestedTop), maxTimeline, maxSidebar)');
    expect(arrange).toContain('<div className="h-20 shrink-0" aria-hidden="true" />');
  });

  it('removes redundant per-track mixer send sliders while keeping bus sends', () => {
    const mixer = source('../components/DAW/Mixer.tsx');
    expect(mixer).not.toContain('aria-label="Reverb send"');
    expect(mixer).not.toContain('aria-label="Delay send"');
    expect(mixer).toContain('<TrackSends');
  });

  it('keeps track rename on double-click without a redundant button', () => {
    const trackHeader = source('../components/DAW/TrackHeader.tsx');
    expect(trackHeader).not.toContain('title="Rename"');
    expect(trackHeader).toContain('onDoubleClick={(e) =>');
  });

  it('ignores scrollbar pointerdowns when starting an arrangement marquee', () => {
    const arrange = source('../components/DAW/ArrangeView.tsx');
    expect(arrange).toContain('containerRef.current.clientHeight) return');
    expect(arrange).toContain('lastTimelineScrollTop');
  });

  it('leaves automation lane pointer and double-click gestures to the lane', () => {
    const arrange = source('../components/DAW/ArrangeView.tsx');
    expect(arrange).toContain("closest('[data-automation-lane]')");
  });

  it('keeps timeline overlay controls clickable while starting a marquee', () => {
    const arrange = source('../components/DAW/ArrangeView.tsx');
    expect(arrange).toContain("closest('button, input, select, textarea, a, [role=\"button\"]')");
    expect(arrange).toContain('Keep overlay controls clickable instead of capturing their pointerup');
  });

  it('supports compact collapsible automation lanes and per-track groups', () => {
    const lanes = source('../components/DAW/AutomationLanes.tsx');
    const store = source('../store/dawStore.ts');
    const arrange = source('../components/DAW/ArrangeView.tsx');
    expect(store).toContain('collapsed?: boolean;');
    expect(store).toContain('automationCollapsed?: boolean;');
    expect(lanes).toContain('automationLaneHeight');
    expect(lanes).toContain('data-automation-lane-group');
    expect(lanes).toContain('Collapse all automation lanes on this track');
    expect(lanes).toContain('AutomationCollapsedCanvas');
    expect(arrange).toContain('toggleAllAutomation');
    expect(arrange).toContain("closest('[data-automation-lane-group]')");
  });

  it('keeps useShallow selectors reference-stable to avoid infinite render loops', () => {
    const lanes = source('../components/DAW/AutomationLanes.tsx');
    expect(lanes).not.toContain('lanesCtx: {');
    expect(lanes).toContain('useMemo<AutomationContext>');
    expect(lanes).toContain('masterVolume: state.masterVolume');
  });

  it('isolates modal pointer and keyboard events from components behind the portal', () => {
    const dialog = source('../components/ui/Dialog.tsx');
    expect(dialog).toContain('const stopPortalEvent = (event: React.SyntheticEvent) => event.stopPropagation();');
    expect(dialog).toContain('onClick={stopPortalEvent}');
    expect(dialog).toContain('onKeyDown={stopPortalEvent}');
    expect(dialog).toContain('event.stopPropagation();\n        if (closeOnBackdrop');
  });

  it('renders parameter-reactive visual previews in both plugin editors', () => {
    const synthEditor = source('../components/DAW/SynthEditor.tsx');
    const effectEditor = source('../components/DAW/EffectEditor.tsx');
    expect(synthEditor).toContain('<InstrumentVisual');
    expect(synthEditor).toContain('env={supportsEnv ? currentEnv : undefined}');
    expect(effectEditor).toContain('<EffectVisual');
    expect(effectEditor).toContain('bypassed={effect.bypass}');
    expect(source('../components/DAW/pluginVisuals/VisualShell.tsx')).toContain('shrink-0');
  });

  it('auditions instrument edits from the editor with mouse, demo button and MIDI input', () => {
    const synthEditor = source('../components/DAW/SynthEditor.tsx');
    const audition = source('../components/DAW/InstrumentAudition.tsx');
    expect(synthEditor).toContain('<InstrumentAudition track={track} />');
    expect(audition).toContain('data-instrument-audition');
    expect(audition).toContain('data-audition-key');
    expect(audition).toContain('aria-label="Play a test note"');
    expect(audition).toContain('connectMidiInputs');
    expect(audition).toContain('Tone.start()');
    expect(audition).toContain('engine.synths.get(track.id)');
    expect(audition).toContain('engine.createPreviewSynth(track)');
    expect(audition).toContain('triggerAttack');
    expect(audition).toContain('triggerRelease');
    expect(audition).toContain('releaseAll');
    expect(audition).toContain('setPointerCapture');
    expect(audition).toContain('data-audition-midi');
  });

  it('opens an About window with injected build metadata and author details', () => {
    const settings = source('../components/DAW/SettingsModal.tsx');
    expect(settings).toContain('<AboutModal');
    expect(settings).toContain('setShowAbout(true)');
    expect(settings).toContain('About DuckDAW');
    const about = source('../components/DAW/AboutModal.tsx');
    expect(about).toContain('info.branch');
    expect(about).toContain('info.commit');
    expect(about).toContain('info.tag');
    expect(about).not.toContain('info.version');
    expect(about).not.toContain('>Version<');
    expect(about).toContain('info.authorName');
    expect(about).toContain('info.authorAvatarUrl');
    expect(source('../../vite.config.ts')).toContain('__APP_BUILD_INFO__');
  });

  it('keeps timeline zoom compact and loop controls collapsed by default', () => {
    const arrange = source('../components/DAW/ArrangeView.tsx');
    expect(arrange).toContain('const [loopControlsOpen, setLoopControlsOpen] = useState(false);');
    expect(arrange).toContain('aria-expanded={loopControlsOpen}');
    expect(arrange).not.toContain('Loop start bar beat');
    expect(arrange).not.toContain('Loop end bar beat');
    const minimapIndex = arrange.indexOf('aria-label="Timeline minimap"');
    const zoomIndex = arrange.indexOf('aria-label="Timeline zoom"');
    expect(minimapIndex).toBeGreaterThanOrEqual(0);
    expect(zoomIndex).toBeGreaterThan(minimapIndex);
    expect(arrange).toContain('>From Sel</button>');
    expect(arrange).toContain('>Fit Loop</button>');
    expect(arrange).toContain('>Fit Project</button>');
    expect(arrange).toContain('>Fit Selection</button>');
    expect(arrange).toContain('bottomPanel: state.bottomPanel');
    expect(arrange).toContain('{!bottomPanel && (');
  });

  it('provides a linked graph mixer tab with curved animated signal connections', () => {
    const mixer = source('../components/DAW/Mixer.tsx');
    const graph = source('../components/DAW/MixerGraph.tsx');
    const layout = source('mixerGraph.ts');
    expect(mixer).toContain('role="tablist"');
    expect(mixer).toContain('setMixerViewMode');
    expect(mixer).toContain('<MixerGraph />');
    expect(graph).toContain('buildMixerGraphEdges');
    expect(graph).toContain('<EffectRack');
    expect(graph).toContain('data-graph-input');
    expect(graph).toContain('startConnect');
    expect(graph).toContain('planGraphConnection');
    expect(graph).toContain('mixer-edge-flow');
    expect(graph).toContain('subscribeFrame');
    expect(graph).toContain('setTrackOutput');
    expect(graph).toContain('setBusOutput');
    expect(graph).toContain('addSend');
    expect(graph).toContain('updateSend');
    expect(graph).toContain('removeSend');
    expect(graph).toContain('setMasterVolume');
    expect(layout).toContain('effectiveSends');
    expect(layout).toContain('curvePath');
    expect(layout).toContain('planGraphConnection');
    expect(source('../index.css')).toContain('@keyframes mixer-edge-flow');
  });

  it('renders graph signal flow on one shared canvas without blinking per-edge dash animations', () => {
    const graph = source('../components/DAW/MixerGraph.tsx');
    expect(graph).toContain('useSignalFlow');
    expect(graph).toContain('drawFlowStream');
    expect(graph).not.toContain('trailLength');
    expect(graph).toContain('flowCanvasRef');
    expect(graph).toContain('scaleX(');
    expect(graph).toContain('mixer-edge-flow');
    expect(graph).not.toContain('strokeDasharray="2.5 10"');
    expect(graph).not.toContain("animation: 'mixer-edge-flow 0.7s linear infinite'");
  });

  it('gates clip context-menu actions by clip type', () => {
    const arrange = source('../components/DAW/ArrangeView.tsx');
    expect(arrange).toContain("const allAudioTargets = targetClips.length > 0 && targetClips.every(clip => clip.type === 'audio');");
    expect(arrange).toContain("const allMidiTargets = targetClips.length > 0 && targetClips.every(clip => clip.type === 'midi');");
    const audioGate = arrange.indexOf('if (allAudioTargets)');
    const reverse = arrange.indexOf("id: 'reverse'");
    const crossfade = arrange.indexOf("id: 'crossfade'");
    const midiGate = arrange.indexOf('if (allMidiTargets)');
    const normalize = arrange.indexOf("id: 'normalize'");
    expect(audioGate).toBeGreaterThan(0);
    expect(reverse).toBeGreaterThan(audioGate);
    expect(crossfade).toBeGreaterThan(reverse);
    expect(midiGate).toBeGreaterThan(crossfade);
    expect(normalize).toBeGreaterThan(midiGate);
  });

  it('offers right-click automation menus on every numeric plugin and mixer control', () => {
    const paramControl = source('../components/DAW/ParamControl.tsx');
    const synthEditor = source('../components/DAW/SynthEditor.tsx');
    const effectEditor = source('../components/DAW/EffectEditor.tsx');
    const mixer = source('../components/DAW/Mixer.tsx');
    const graph = source('../components/DAW/MixerGraph.tsx');
    const trackHeader = source('../components/DAW/TrackHeader.tsx');
    const menu = source('../components/DAW/AutomationMenu.tsx');

    expect(paramControl).toContain('useAutomationMenu');
    expect(paramControl).toContain('data-automation-control');
    expect(paramControl).toContain('onContextMenu');
    expect(synthEditor).toContain('instrumentAutomationTarget(track.id, spec.key)');
    expect(synthEditor).toContain('envelopeParamSpecs(currentEnv)');
    expect(effectEditor).toContain('insertAutomationTarget(target, effect.id, spec.key)');

    expect(mixer).toContain('useAutomationMenu');
    expect(mixer).toContain("trackAutomationTarget(track.id, 'volume')");
    expect(mixer).toContain("trackAutomationTarget(track.id, 'pan')");
    expect(mixer).toContain("busAutomationTarget(bus.id, 'volume')");
    expect(mixer).toContain("busAutomationTarget(bus.id, 'pan')");
    expect(mixer).toContain("masterAutomationTarget('volume')");
    expect(mixer).toContain('sendAutomationTarget(track.id, send.id)');

    expect(graph).toContain('useAutomationMenu');
    expect(graph).toContain("trackAutomationTarget(track.id, 'volume')");
    expect(graph).toContain("trackAutomationTarget(track.id, 'pan')");
    expect(graph).toContain("busAutomationTarget(bus.id, 'volume')");
    expect(graph).toContain("busAutomationTarget(bus.id, 'pan')");
    expect(graph).toContain("masterAutomationTarget('volume')");
    expect(graph).toContain('edgeAutomationTarget');
    expect(trackHeader).toContain('useAutomationMenu');
    expect(trackHeader).toContain('trackAutomationTarget');

    for (const label of [
      'Add automation lane',
      'Hide automation lane',
      'Show automation lane',
      'Arm automation lane',
      'Disarm automation lane',
      'Collapse automation lane',
      'Expand automation lane',
      'Remove automation lane',
    ]) {
      expect(menu).toContain(label);
    }
  });

  it('shows explicit quantitative readouts for every mixer fader, pan knob and send', () => {
    const mixer = source('../components/DAW/Mixer.tsx');
    const graph = source('../components/DAW/MixerGraph.tsx');
    const trackHeader = source('../components/DAW/TrackHeader.tsx');
    expect(mixer).toContain('data-fader-value');
    expect(mixer).toContain('data-pan-value');
    expect(mixer).toContain('data-send-value');
    expect(mixer).toContain('formatDb(db)');
    expect(mixer).toContain('volumeToDb(value)');
    expect(mixer).toContain('formatPan(value)');
    expect(mixer).toContain('aria-valuetext={`${Math.round(send.level * 100)}%`}');
    expect(graph).toContain('data-fader-value');
    expect(graph).toContain('data-pan-value');
    expect(graph).toContain('data-send-value');
    expect(graph).toContain('formatDb(volumeToDb(volume))');
    expect(trackHeader).toContain('data-fader-value');
    expect(trackHeader).toContain('formatDb(volumeToDb(track.volume))');
  });
});
