/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import * as Tone from 'tone';
import { TopBar } from './components/DAW/TopBar';
import { ArrangeView } from './components/DAW/ArrangeView';
import { PianoRoll } from './components/DAW/PianoRoll';
import { Mixer } from './components/DAW/Mixer';
import { ExportModal } from './components/DAW/ExportModal';
import { MidiImportModal, type MidiImportFileEntry } from './components/DAW/MidiImportModal';
import { ConfirmModal } from './components/ui/ConfirmModal';
import { ConfirmHost } from './components/ui/ConfirmHost';
import { ShortcutOverlay } from './components/ui/ShortcutOverlay';
import { dawStore, useDAWStore, cancelGesture, isGestureActive } from './store/dawStore';
import { useShallow } from 'zustand/react/shallow';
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
  const isRecording = useDAWStore(state => state.isRecording);
  const isMicRecording = useDAWStore(state => state.isMicRecording);
  const [init, setInit] = useState(false);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [midiImportFiles, setMidiImportFiles] = useState<MidiImportFileEntry[]>([]);
  const [midiImportStartBeat, setMidiImportStartBeat] = useState(0);
  const [showShortcuts, setShowShortcuts] = useState(false);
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

  useEffect(() => {
    // Keyboard shortcuts
    const handleKeyDown = async (e: KeyboardEvent) => {
      // Don't trigger if user is typing in an input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || (e.target as HTMLElement | null)?.isContentEditable) return;
      
      const state = useDAWStore.getState();

      if ((e.key === '?' || (e.key === '/' && e.shiftKey)) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        setShowShortcuts(true);
        return;
      }

      if (e.code === 'Escape') {
        // Let open dialogs handle their own Escape first.
        if (document.querySelector('[role="dialog"]')) return;
        if (state.bottomPanel) state.setBottomPanel(null);
        else { state.selectClip(null); state.selectNote(null); }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) state.redo();
        else state.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
        e.preventDefault();
        state.redo();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        
        if (Tone.context.state !== 'running') {
            await engine.initialize();
            setInit(true);
        }
        
        if (state.isPlaying) {
          engine.pause();
        } else {
          engine.play();
        }
        state.togglePlay();
      } else if (((e.code === 'KeyS' && !e.ctrlKey && !e.metaKey && !e.altKey) || ((e.ctrlKey || e.metaKey) && e.code === 'KeyE')) && state.bottomPanel !== 'piano-roll' && state.selectedClipIds.length > 0) {
         e.preventDefault();
         const playheadBeat = Tone.Transport.ticks / Tone.Transport.PPQ;
         state.splitClipsAt(playheadBeat);
      } else if (e.code === 'Enter') {
         engine.stop();
         state.stop();
      } else if (e.code === 'Backspace' || e.code === 'Delete') {
         // Note selection takes precedence: editing notes requires the parent
         // clip to be selected, so deleting clips first would destroy the clip.
         if (state.selectedNoteIds.length > 0 && state.bottomPanel === 'piano-roll') {
             const currentClipId = state.selectedClipIds[0];
             if (currentClipId) {
                 state.deleteNotes(currentClipId, state.selectedNoteIds);
             }
         } else if (state.selectedClipIds.length > 0) {
             state.deleteClips(state.selectedClipIds);
         }
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') {
          e.preventDefault(); // Duplicate
          if (state.selectedClipIds.length > 0 && state.bottomPanel !== 'piano-roll') {
              state.duplicateClips(state.selectedClipIds);
          }
          if (state.selectedNoteIds.length > 0 && state.bottomPanel === 'piano-roll') {
              const currentClip = state.clips.find(c => c.id === state.selectedClipIds[0]);
              const selectedNotes = currentClip?.notes?.filter(n => state.selectedNoteIds.includes(n.id)) ?? [];
              if (currentClip && selectedNotes.length > 0) {
                  // Duplicate the whole selection right after its end, keeping relative offsets.
                  const minStart = Math.min(...selectedNotes.map(n => n.start));
                  const maxEnd = Math.max(...selectedNotes.map(n => n.start + n.duration));
                  const shift = maxEnd - minStart;
                  state.addNotes(currentClip.id, selectedNotes.map(note => ({
                      ...note,
                      start: Math.max(0, Math.min(note.start + shift, currentClip.duration - note.duration)),
                  })));
              }
          }
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') {
          e.preventDefault(); // Copy
          if (state.selectedClipIds.length > 0 && state.bottomPanel !== 'piano-roll') {
              const copiedClips = state.clips.filter(c => state.selectedClipIds.includes(c.id));
              state.setClipboard('clips', copiedClips);
          } else if (state.selectedNoteIds.length > 0 && state.bottomPanel === 'piano-roll') {
              const currentClip = state.clips.find(c => c.id === state.selectedClipIds[0]);
              if (currentClip && currentClip.notes) {
                  const copiedNotes = currentClip.notes.filter(n => state.selectedNoteIds.includes(n.id));
                  state.setClipboard('notes', copiedNotes);
              }
          }
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyX') {
          e.preventDefault(); // Cut
          if (state.selectedClipIds.length > 0 && state.bottomPanel !== 'piano-roll') {
              const copiedClips = state.clips.filter(c => state.selectedClipIds.includes(c.id));
              state.setClipboard('clips', copiedClips);
              state.deleteClips(state.selectedClipIds);
          } else if (state.selectedNoteIds.length > 0 && state.bottomPanel === 'piano-roll') {
              const currentClip = state.clips.find(c => c.id === state.selectedClipIds[0]);
              if (currentClip && currentClip.notes) {
                  const copiedNotes = currentClip.notes.filter(n => state.selectedNoteIds.includes(n.id));
                  state.setClipboard('notes', copiedNotes);
                  state.deleteNotes(currentClip.id, state.selectedNoteIds);
              }
          }
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') {
          e.preventDefault(); // Paste
          if (state.bottomPanel !== 'piano-roll' && state.clipboardClips.length > 0) {
              const playheadBeat = Tone.Transport.ticks / Tone.Transport.PPQ;
              state.pasteClips(playheadBeat);
          } else if (state.bottomPanel === 'piano-roll' && state.clipboardNotes.length > 0) {
              // Paste notes anchored at the playhead, preserving relative offsets.
              const currentClip = state.clips.find(c => c.id === state.selectedClipIds[0]);
              if (currentClip) {
                  const playheadBeat = Tone.Transport.ticks / Tone.Transport.PPQ;
                  const anchor = Math.max(0, playheadBeat - currentClip.start);
                  const minStart = Math.min(...state.clipboardNotes.map(n => n.start));
                  state.pasteNotes(currentClip.id, state.clipboardNotes.map(note => ({
                      ...note,
                      start: Math.max(0, Math.min(anchor + note.start - minStart, currentClip.duration - note.duration)),
                  })));
              }
          }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const handleGlobalShortcuts = async (e: KeyboardEvent) => {
      // Allow Ctrl+S / Ctrl+O even if focused inside inputs
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
        e.preventDefault();
        try {
          const forceDialog = e.shiftKey;
          const result = await saveProject(forceDialog);
          if (result === 'saved' || result === 'downloaded') {
            toast.success(forceDialog ? 'Project saved as new file' : 'Project saved');
          }
        } catch (err: any) {
          toast.error(`Save failed: ${err.message}`);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyO') {
        e.preventDefault();
        try {
          const opened = await openProject();
          if (opened) toast.success('Project loaded');
        } catch (err: any) {
          toast.error(`Load failed: ${err.message}`);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts);
  }, []);

  useEffect(() => {
    let active = true;
    getRecoverySnapshot().then((snapshot) => {
      if (active && snapshot) setRecoveryAvailable(true);
    }).catch((error) => {
      if (active) toast.error(`Recovery check failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    return () => { active = false; };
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
        {bottomPanel === 'piano-roll' && <PianoRoll />}
        {bottomPanel === 'mixer' && <Mixer />}
      </div>
      <ExportModal />
      <MidiImportModal
        isOpen={midiImportFiles.length > 0}
        files={midiImportFiles}
        initialStartBeat={midiImportStartBeat}
        onClose={() => setMidiImportFiles([])}
      />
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
      <ShortcutOverlay isOpen={showShortcuts} onClose={() => setShowShortcuts(false)} />
      <Toaster position="bottom-right" toastOptions={{ className: 'dark:bg-neutral-800 dark:text-neutral-100', style: { borderRadius: '8px', background: '#333', color: '#fff' } }} />
    </div>
  );
}
