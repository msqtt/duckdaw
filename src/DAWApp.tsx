/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import * as Tone from 'tone';
import { TopBar } from './components/DAW/TopBar';
import { ArrangeView } from './components/DAW/ArrangeView';
import { VisualPluginWindowHost } from './components/DAW/VisualizerRack';
import { ConfirmModal } from './components/ui/ConfirmModal';
import { ConfirmHost } from './components/ui/ConfirmHost';
import { WELCOME_SEEN_KEY } from './lib/welcomeFlag';

const PianoRoll = lazy(() => import('./components/DAW/PianoRoll').then(module => ({ default: module.PianoRoll })));
const Mixer = lazy(() => import('./components/DAW/Mixer').then(module => ({ default: module.Mixer })));
const ExportModal = lazy(() => import('./components/DAW/ExportModal').then(module => ({ default: module.ExportModal })));
const MidiImportModal = lazy(() => import('./components/DAW/MidiImportModal').then(module => ({ default: module.MidiImportModal })));
const ShortcutOverlay = lazy(() => import('./components/ui/ShortcutOverlay').then(module => ({ default: module.ShortcutOverlay })));
const CommandPalette = lazy(() => import('./components/ui/CommandPalette').then(module => ({ default: module.CommandPalette })));
const WelcomeScreen = lazy(() => import('./components/DAW/WelcomeScreen').then(module => ({ default: module.WelcomeScreen })));
import type { MidiImportFileEntry } from './components/DAW/MidiImportModal';
import { loadProjectView, loadWorkspacePrefs, prefsFromState, saveProjectView, saveWorkspacePrefs, type WorkspacePrefs } from './lib/workspacePrefs';
import { installGlobalShortcuts } from './commands/registry';
import { setUiHandlers } from './commands/viewBridge';
import { dawStore, useDAWStore } from './store/dawStore';
import { engine } from './lib/audioEngine';
import { MidiCapture, connectMidiInputs } from './lib/midiInput';
import { beatsPerBar, beatsToTransportPosition, secondsToBeats, transportPositionToBeats, type TimeSignature } from './lib/time';
import { subscribeFrame } from './lib/ticker';
import { countInBeats, normalizeRecordSettings, timestampToBeat } from './lib/recording';
import { parseMidiFileBlob, isMidiFile } from './lib/midiImport';
import { subscribeMidiImportFiles } from './lib/midiImportBus';
import {
  clearRecoverySnapshot,
  getRecoverySnapshot,
  openProject,
  restoreRecoverySnapshot,
  saveProject,
  saveRecoverySnapshot,
} from './lib/projectStorage';
import toast, { Toaster } from 'react-hot-toast';

async function runCountIn(
  countInBars: number,
  originalBeat: number,
  signature: TimeSignature,
  alreadyPlaying: boolean,
): Promise<number | null> {
  if (countInBars <= 0 || alreadyPlaying) return originalBeat;
  const preRollBeats = countInBeats(countInBars, beatsPerBar(signature));
  const preStart = Math.max(0, originalBeat - preRollBeats);
  const targetBeat = preStart + preRollBeats;
  Tone.Transport.position = beatsToTransportPosition(preStart, signature);
  engine.play();
  useDAWStore.getState().togglePlay();
  return new Promise<number | null>((resolve) => {
    const unsubscribe = subscribeFrame(() => {
      if (!useDAWStore.getState().isRecording) {
        unsubscribe();
        resolve(null);
        return;
      }
      const beat = Tone.Transport.ticks / Tone.Transport.PPQ;
      if (beat >= targetBeat - 0.01) {
        unsubscribe();
        resolve(beat);
      }
    });
  });
}

export default function DAWApp() {
  const bottomPanel = useDAWStore(state => state.bottomPanel);
  const exportModalOpen = useDAWStore(state => state.exportModalOpen);
  const isRecording = useDAWStore(state => state.isRecording);
  const isMicRecording = useDAWStore(state => state.isMicRecording);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [midiImportFiles, setMidiImportFiles] = useState<MidiImportFileEntry[]>([]);
  const [midiImportStartBeat, setMidiImportStartBeat] = useState(0);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [showWelcome, setShowWelcome] = useState(false);
  const micRecordingStartBeat = useRef(0);
  const micRecordingTrackId = useRef<string | null>(null);
  const midiCapture = useRef(new MidiCapture());
  const midiDisconnect = useRef<(() => void) | null>(null);
  const midiRecordingTrackIds = useRef<string[]>([]);
  const midiRecordingStartBeat = useRef(0);
  const midiCaptureActive = useRef(false);
  const metronomeAutoEnabled = useRef(false);

  useEffect(() => {
    let active = true;
    const parseFiles = async (files: File[]) => {
      const entries: MidiImportFileEntry[] = [];
      for (const file of files) {
        try {
          entries.push({ name: file.name, parsed: await parseMidiFileBlob(file) });
        } catch (error) {
          toast.error(`MIDI import failed (${file.name}): ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (!active || entries.length === 0) return;
      const playheadBeat = Tone.Transport.ticks / Tone.Transport.PPQ;
      setMidiImportStartBeat(Math.max(0, Math.round(playheadBeat * 4) / 4));
      setMidiImportFiles(entries);
    };
    const unsubscribe = subscribeMidiImportFiles((files) => { void parseFiles(files); });
    const handleWindowDragOver = (e: DragEvent) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (types.includes('Files')) e.preventDefault();
    };
    const handleWindowDrop = (e: DragEvent) => {
      const files = Array.from(e.dataTransfer?.files ?? []).filter(isMidiFile);
      if (files.length === 0) return;
      e.preventDefault();
      void parseFiles(files);
    };
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('drop', handleWindowDrop);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('drop', handleWindowDrop);
    };
  }, []);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (useDAWStore.getState().isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  useEffect(() => installGlobalShortcuts(), []);

  useEffect(() => {
    setUiHandlers({
      openPalette: () => { setShowPalette(true); setShowShortcuts(false); setShowWelcome(false); },
      openShortcuts: () => { setShowShortcuts(true); setShowPalette(false); setShowWelcome(false); },
      openWelcome: () => { setShowWelcome(true); setShowPalette(false); setShowShortcuts(false); },
    });
  }, []);

  useEffect(() => {
    let active = true;
    getRecoverySnapshot().then((snapshot) => {
      if (!active) return;
      if (snapshot) {
        setRecoveryAvailable(true);
        try { localStorage.setItem(WELCOME_SEEN_KEY, '1'); } catch { /* ignore */ }
        return;
      }
      let seen = true;
      try { seen = localStorage.getItem(WELCOME_SEEN_KEY) === '1'; } catch { /* ignore */ }
      if (!seen) setShowWelcome(true);
    }).catch((error) => {
      if (active) toast.error(`Recovery check failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const applyPrefs = (prefs: WorkspacePrefs) => {
      useDAWStore.setState({
        zoom: prefs.zoom,
        followPlayhead: prefs.followPlayhead,
        snapToGrid: prefs.snapToGrid,
        snapMode: prefs.snapMode,
        snapGridSize: prefs.snapGridSize,
        panelHeight: prefs.panelHeight,
        panelFullScreen: prefs.panelFullScreen,
        bottomPanel: prefs.bottomPanel,
        sidebarWidth: prefs.sidebarWidth,
        sidebarCollapsed: prefs.sidebarCollapsed,
      });
    };
    const initial = useDAWStore.getState();
    const globalPrefs = loadWorkspacePrefs();
    const projectView = loadProjectView(initial.projectId);
    applyPrefs(projectView ? { ...globalPrefs, ...projectView } : globalPrefs);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const persist = () => {
      if (timer) { clearTimeout(timer); timer = undefined; }
      const state = useDAWStore.getState();
      const prefs = prefsFromState(state);
      saveWorkspacePrefs(prefs);
      saveProjectView(state.projectId, prefs);
    };
    const unsubscribe = dawStore.subscribe((state, previous) => {
      if (state.projectId !== previous.projectId) {
        saveProjectView(previous.projectId, prefsFromState(previous));
        const view = loadProjectView(state.projectId);
        if (view) applyPrefs({ ...prefsFromState(state), ...view });
      }
      const prefsChanged = state.zoom !== previous.zoom
        || state.followPlayhead !== previous.followPlayhead
        || state.snapToGrid !== previous.snapToGrid
        || state.snapMode !== previous.snapMode
        || state.snapGridSize !== previous.snapGridSize
        || state.panelHeight !== previous.panelHeight
        || state.panelFullScreen !== previous.panelFullScreen
        || state.bottomPanel !== previous.bottomPanel
        || state.sidebarWidth !== previous.sidebarWidth
        || state.sidebarCollapsed !== previous.sidebarCollapsed;
      if (!prefsChanged) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(persist, 250);
    });
    window.addEventListener('beforeunload', persist);
    return () => {
      unsubscribe();
      window.removeEventListener('beforeunload', persist);
      persist();
    };
  }, []);

  // Save an independent recovery snapshot shortly after each persisted edit.
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = dawStore.subscribe((state, previous) => {
      const persistedStateChanged = state.projectName !== previous.projectName
        || state.bpm !== previous.bpm
        || state.timeSignature !== previous.timeSignature
        || state.tempoEvents !== previous.tempoEvents
        || state.timeSignatureEvents !== previous.timeSignatureEvents
        || state.swing !== previous.swing
        || state.keySignature !== previous.keySignature
        || state.isLooping !== previous.isLooping
        || state.loopStart !== previous.loopStart
        || state.loopEnd !== previous.loopEnd
        || state.metronomeOn !== previous.metronomeOn
        || state.metronomeSound !== previous.metronomeSound
        || state.metronomeVolume !== previous.metronomeVolume
        || state.metronomeSubdivisions !== previous.metronomeSubdivisions
        || state.masterVolume !== previous.masterVolume
        || state.tracks !== previous.tracks
        || state.clips !== previous.clips
        || state.buses !== previous.buses
        || state.masterInserts !== previous.masterInserts
        || state.markers !== previous.markers
        || state.arrangements !== previous.arrangements
        || state.activeArrangementId !== previous.activeArrangementId;
      if (!state.isDirty || !persistedStateChanged) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        if (!dawStore.getState().isDirty) return;
        try {
          await saveRecoverySnapshot();
        } catch (error) {
          if (active) toast.error(`Autosave failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }, 2_000);
    });
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    // Incremental, subscription-driven engine sync avoids re-rendering the app
    // shell for every transport/mixer state change.
    const syncGraph = (state: ReturnType<typeof dawStore.getState>) => {
      engine.syncMixer(state.tracks, state.buses, state.masterInserts);
      engine.syncClips(state.clips.filter(clip => clip.arrangementId === state.activeArrangementId));
      engine.syncAutomation(state.automationLanes, {
        tracks: state.tracks,
        buses: state.buses,
        masterInserts: state.masterInserts,
        masterVolume: state.masterVolume,
      });
    };
    const syncTransport = (state: ReturnType<typeof dawStore.getState>) => {
      engine.setTiming(state.tempoEvents, state.timeSignatureEvents, state.swing);
    };
    const initialState = dawStore.getState();
    syncTransport(initialState);
    syncGraph(initialState);
    engine.setMetronome(initialState.metronomeOn, initialState.metronomeSound, initialState.metronomeVolume, initialState.metronomeSubdivisions);
    engine.setMasterVolume(initialState.masterVolume);
    engine.setLoop(initialState.isLooping, initialState.loopStart, initialState.loopEnd);
    return dawStore.subscribe((state, previous) => {
      if (state.projectLoadVersion !== previous.projectLoadVersion) {
        engine.stop();
      }
      if (state.tracks !== previous.tracks || state.clips !== previous.clips
        || state.buses !== previous.buses || state.masterInserts !== previous.masterInserts
        || state.automationLanes !== previous.automationLanes
        || state.masterVolume !== previous.masterVolume
        || state.activeArrangementId !== previous.activeArrangementId) {
        syncGraph(state);
      }
      if (state.bpm !== previous.bpm || state.timeSignature !== previous.timeSignature || state.tempoEvents !== previous.tempoEvents || state.timeSignatureEvents !== previous.timeSignatureEvents || state.swing !== previous.swing) {
        syncTransport(state);
        syncGraph(state);
      }
      if (state.metronomeOn !== previous.metronomeOn || state.metronomeSound !== previous.metronomeSound
        || state.metronomeVolume !== previous.metronomeVolume || state.metronomeSubdivisions !== previous.metronomeSubdivisions) {
        engine.setMetronome(state.metronomeOn, state.metronomeSound, state.metronomeVolume, state.metronomeSubdivisions);
      }
      if (state.masterVolume !== previous.masterVolume) {
        engine.setMasterVolume(state.masterVolume);
      }
      if (state.isLooping !== previous.isLooping || state.loopStart !== previous.loopStart || state.loopEnd !== previous.loopEnd) {
        engine.setLoop(state.isLooping, state.loopStart, state.loopEnd);
      }
    });
  }, []);

  const enableAutoMetronome = () => {
    const state = useDAWStore.getState();
    if (state.recordSettings.autoMetronome && !state.metronomeOn) {
      state.toggleMetronome();
      metronomeAutoEnabled.current = true;
    }
  };
  const restoreAutoMetronome = () => {
    if (!metronomeAutoEnabled.current) return;
    metronomeAutoEnabled.current = false;
    const state = useDAWStore.getState();
    if (state.metronomeOn) state.toggleMetronome();
  };

  useEffect(() => {
    const handleMidiRecording = async () => {
      const state = useDAWStore.getState();
      if (state.isRecording) {
        const armedTargets = state.tracks.filter(track => track.type === 'midi' && track.armed).map(track => track.id);
        const selected = state.tracks.find(track => track.id === state.selectedTrackId);
        const targets = armedTargets.length > 0
          ? armedTargets
          : selected?.type === 'midi' ? [selected.id] : [];
        if (targets.length === 0) {
          toast.error('Arm or select a MIDI track before recording');
          state.toggleRecording();
          return;
        }
        const settings = normalizeRecordSettings(state.recordSettings);
        const originalBeat = transportPositionToBeats(Tone.Transport.position.toString(), state.timeSignature);
        enableAutoMetronome();
        midiCapture.current = new MidiCapture(settings.midiChannel);
        try {
          midiDisconnect.current = await connectMidiInputs((data, timeStampMs) => {
            if (!midiCaptureActive.current) return;
            const current = useDAWStore.getState();
            const nowMs = performance.now();
            const nowBeat = Tone.Transport.ticks / Tone.Transport.PPQ;
            const beat = timestampToBeat({
              eventTimeMs: timeStampMs ?? nowMs,
              nowMs,
              nowBeat,
              bpm: current.bpm,
              latencyMs: normalizeRecordSettings(current.recordSettings).latencyMs,
              isPlaying: current.isPlaying,
            });
            midiCapture.current.handleMessage(data, beat);
          }, { deviceId: settings.midiDeviceId ?? undefined });
        } catch (error) {
          restoreAutoMetronome();
          toast.error(`MIDI recording unavailable: ${error instanceof Error ? error.message : String(error)}`);
          state.toggleRecording();
          return;
        }
        const targetBeat = await runCountIn(settings.countInBars, originalBeat, state.timeSignature, useDAWStore.getState().isPlaying);
        if (targetBeat === null || !useDAWStore.getState().isRecording) {
          midiDisconnect.current?.();
          midiDisconnect.current = null;
          restoreAutoMetronome();
          return;
        }
        midiRecordingTrackIds.current = targets;
        midiRecordingStartBeat.current = targetBeat;
        midiCapture.current.start(targetBeat);
        midiCaptureActive.current = true;
        const latest = useDAWStore.getState();
        if (!latest.isPlaying) {
          engine.play();
          latest.togglePlay();
        }
      } else if (midiDisconnect.current) {
        midiDisconnect.current();
        midiDisconnect.current = null;
        midiCaptureActive.current = false;
        const endBeat = transportPositionToBeats(Tone.Transport.position.toString(), state.timeSignature);
        const notes = midiCapture.current.stop(endBeat);
        const trackIds = midiRecordingTrackIds.current;
        midiRecordingTrackIds.current = [];
        restoreAutoMetronome();
        if (trackIds.length > 0 && notes.length > 0) {
          const duration = Math.max(1 / 4, endBeat - midiRecordingStartBeat.current);
          for (const trackId of trackIds) {
            if (useDAWStore.getState().tracks.some(track => track.id === trackId)) {
              useDAWStore.getState().commitMidiRecording(trackId, midiRecordingStartBeat.current, duration, notes);
            }
          }
        }
      }
    };
    void handleMidiRecording();
    return () => {
      midiCaptureActive.current = false;
      midiDisconnect.current?.();
    };
  }, [isRecording]);

  useEffect(() => {
    const handleMicState = async () => {
      const state = useDAWStore.getState();

      if (state.isMicRecording) {
        const armedTargets = state.tracks.filter(track => track.type === 'audio' && track.armed);
        const selected = state.tracks.find(track => track.id === state.selectedTrackId);
        const targetTrack = selected?.type === 'audio' && selected.armed
          ? selected
          : armedTargets[0] ?? (selected?.type === 'audio' ? selected : undefined);
        if (!targetTrack) {
          toast.error('Arm or select an Audio track before recording');
          state.toggleMicRecording();
          return;
        }
        const settings = normalizeRecordSettings(state.recordSettings);
        const originalBeat = transportPositionToBeats(Tone.Transport.position.toString(), state.timeSignature);
        enableAutoMetronome();
        try {
          await engine.micRecorder.prepare({
            deviceId: settings.micDeviceId ?? undefined,
            gain: settings.micGain,
            monitor: settings.micMonitor,
          });
        } catch (error) {
          restoreAutoMetronome();
          toast.error(`Microphone access failed: ${error instanceof Error ? error.message : String(error)}`);
          state.toggleMicRecording();
          return;
        }
        const targetBeat = await runCountIn(settings.countInBars, originalBeat, state.timeSignature, useDAWStore.getState().isPlaying);
        if (targetBeat === null || !useDAWStore.getState().isMicRecording) {
          await engine.micRecorder.teardown();
          restoreAutoMetronome();
          return;
        }
        micRecordingTrackId.current = targetTrack.id;
        micRecordingStartBeat.current = targetBeat;
        try {
          engine.micRecorder.beginCapture();
        } catch (error) {
          await engine.micRecorder.teardown();
          restoreAutoMetronome();
          micRecordingTrackId.current = null;
          toast.error(`Microphone recording failed: ${error instanceof Error ? error.message : String(error)}`);
          state.toggleMicRecording();
          return;
        }
        const latest = useDAWStore.getState();
        if (!latest.isPlaying) {
          engine.play();
          latest.togglePlay();
        }
      } else if (engine.micRecorder.mediaRecorder?.state !== 'inactive') {
        const recording = await engine.micRecorder.stop();
        restoreAutoMetronome();
        const trackId = micRecordingTrackId.current;
        micRecordingTrackId.current = null;
        const latest = useDAWStore.getState();
        if (recording && trackId) {
          const settings = normalizeRecordSettings(latest.recordSettings);
          const latencyBeats = Math.max(0, settings.latencyMs) / 1000 * (latest.bpm / 60);
          const rawStart = Math.max(0, micRecordingStartBeat.current - latencyBeats);
          const durationBeats = Math.max(1 / 16, secondsToBeats(recording.durationSeconds, latest.bpm) - latencyBeats);
          latest.addClip(trackId, rawStart, recording.url, durationBeats, recording.mimeType);
        }
      }
    };
    void handleMicState();
  }, [isMicRecording]);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return;
    const handleChange = () => {
      const state = useDAWStore.getState();
      if (state.theme === 'system') state.toggleTheme('system');
    };
    media.addEventListener?.('change', handleChange);
    return () => media.removeEventListener?.('change', handleChange);
  }, []);

  useEffect(() => {
    // Remove the initial loader
    const loader = document.getElementById('initial-loader');
    if (loader && loader.parentNode) {
      loader.parentNode.removeChild(loader);
    }
    
    // Initialize system theme
    const state = useDAWStore.getState();
    state.toggleTheme(state.theme);
  }, []);

  return (
    <div className="flex flex-col h-screen bg-neutral-100 dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200 overflow-hidden font-sans">
      <TopBar />
      <div className="flex flex-col flex-1 overflow-hidden relative">
        <ArrangeView />
        {bottomPanel === 'piano-roll' && (
          <Suspense fallback={<div className="flex-1 grid place-items-center text-xs text-neutral-500">Loading piano roll…</div>}>
            <PianoRoll />
          </Suspense>
        )}
        {bottomPanel === 'mixer' && (
          <Suspense fallback={<div className="flex-1 grid place-items-center text-xs text-neutral-500">Loading mixer…</div>}>
            <Mixer />
          </Suspense>
        )}
      </div>
      {exportModalOpen && (
        <Suspense fallback={null}>
          <ExportModal />
        </Suspense>
      )}
      {midiImportFiles.length > 0 && (
        <Suspense fallback={null}>
          <MidiImportModal
            isOpen
            files={midiImportFiles}
            initialStartBeat={midiImportStartBeat}
            onClose={() => setMidiImportFiles([])}
          />
        </Suspense>
      )}
      <ConfirmModal
        isOpen={recoveryAvailable}
        onClose={() => setRecoveryAvailable(false)}
        title="Recovery snapshot available"
        message={
          <div className="space-y-2">
            <p>A newer autosaved project from a previous session was found. Restore it now?</p>
            <button
              className="text-xs text-red-500 hover:underline"
              onClick={async () => {
                await clearRecoverySnapshot();
                setRecoveryAvailable(false);
                toast.success('Recovery snapshot discarded');
              }}
            >
              Discard snapshot instead
            </button>
          </div>
        }
        confirmText="Restore"
        cancelText="Keep for later"
        isDestructive={false}
        onConfirm={async () => {
          try {
            await restoreRecoverySnapshot();
            toast.success('Recovered autosaved project');
          } catch (error) {
            toast.error(`Recovery failed: ${error instanceof Error ? error.message : String(error)}`);
          }
        }}
      />
      <ConfirmHost />
      <VisualPluginWindowHost />
      {showShortcuts && (
        <Suspense fallback={null}>
          <ShortcutOverlay isOpen onClose={() => setShowShortcuts(false)} />
        </Suspense>
      )}
      {showPalette && (
        <Suspense fallback={null}>
          <CommandPalette isOpen onClose={() => setShowPalette(false)} />
        </Suspense>
      )}
      {showWelcome && (
        <Suspense fallback={null}>
          <WelcomeScreen
            onClose={() => {
              try { localStorage.setItem(WELCOME_SEEN_KEY, '1'); } catch { /* ignore */ }
              setShowWelcome(false);
            }}
          />
        </Suspense>
      )}
      <Toaster position="bottom-right" toastOptions={{ className: 'dark:bg-neutral-800 dark:text-neutral-100', style: { borderRadius: '8px', background: '#333', color: '#fff' } }} />
    </div>
  );
}
