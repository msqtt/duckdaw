import React, { lazy, Suspense, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import * as Tone from 'tone';
import { Play, Square, Circle, Settings2, Download, Mic, Music, LayoutGrid, Sliders, Undo2, Redo2, Repeat, Bell, ChevronDown, Crosshair, MoreHorizontal, Check } from 'lucide-react';
import { useDAWStore, useTemporalStore, beginGesture, commitGesture, getUndoLabel, getRedoLabel } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';

const SettingsModal = lazy(() => import('./SettingsModal').then(module => ({ default: module.SettingsModal })));
const RecordSettingsModal = lazy(() => import('./RecordSettingsModal').then(module => ({ default: module.RecordSettingsModal })));
const TimingPanel = lazy(() => import('./TimingPanel').then(module => ({ default: module.TimingPanel })));
const ProjectSettingsModal = lazy(() => import('./ProjectSettingsModal').then(module => ({ default: module.ProjectSettingsModal })));
import { ConfirmModal } from '../ui/ConfirmModal';
import { PromptModal } from '../ui/PromptModal';
import { Dropdown } from '../ui/Dropdown';
import { SNAP_MODES, beatsToTransportPosition, transportPositionToBeats, type SnapMode } from '../../lib/time';
import { TapTempoTracker, parsePositionInput } from '../../lib/navigation';
import { formatMappedBarsBeats, parseMappedPositionInput, PITCH_CLASS_NAMES } from '../../lib/timing';
import { subscribeFrame } from '../../lib/ticker';
import { MasterVisualizer } from './MasterVisualizer';
import { createNewProject, deleteTemplate, saveProject, openProject, getRecentProjects, openRecentProject, RecentProject, saveAsTemplate, getTemplates, openTemplate, ProjectTemplate } from '../../lib/projectStorage';
import toast from 'react-hot-toast';
import { openMidiImportFiles } from '../../lib/midiImportBus';
import { shortcutLabel } from '../../commands/registry';
import { getUiHandlers } from '../../commands/viewBridge';

import { useShallow } from 'zustand/react/shallow';

export function TopBar() {
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [templates, setTemplates] = useState<ProjectTemplate[]>([]);

  useEffect(() => {
    getRecentProjects().then(setRecentProjects).catch(error => toast.error(`Failed to load recent projects: ${error instanceof Error ? error.message : String(error)}`));
    getTemplates().then(setTemplates).catch(error => toast.error(`Failed to load templates: ${error instanceof Error ? error.message : String(error)}`));
  }, []);

  const { projectName, tracks, selectedTrackId, isDirty, isPlaying, isRecording, isMicRecording, toggleMicRecording, togglePlay, stop, toggleRecording, bpm, setBpm, timeSignature, setTimeSignature, timeSignatureEvents, keySignature, swing, snapToGrid, setSnapToGrid, snapGridSize, setSnapGridSize, snapMode, setSnapMode, bottomPanel, setBottomPanel, theme, toggleTheme, setExportModalOpen, isLooping, toggleLoop, followPlayhead, setFollowPlayhead, metronomeOn, toggleMetronome, metronomeSound, setMetronomeSound, metronomeVolume, setMetronomeVolume, metronomeSubdivisions, setMetronomeSubdivisions, arrangements, activeArrangementId, setArrangement, addArrangement, deleteArrangement, undo: undoAction, redo: redoAction } = useDAWStore(useShallow(state => ({
      projectName: state.projectName,
      tracks: state.tracks,
      selectedTrackId: state.selectedTrackId,
      isDirty: state.isDirty,
      isPlaying: state.isPlaying,
      isRecording: state.isRecording,
      isMicRecording: state.isMicRecording,
      toggleMicRecording: state.toggleMicRecording,
      togglePlay: state.togglePlay,
      stop: state.stop,
      toggleRecording: state.toggleRecording,
      bpm: state.bpm,
      setBpm: state.setBpm,
      timeSignature: state.timeSignature,
      setTimeSignature: state.setTimeSignature,
      timeSignatureEvents: state.timeSignatureEvents,
      keySignature: state.keySignature,
      swing: state.swing,
      snapToGrid: state.snapToGrid,
      setSnapToGrid: state.setSnapToGrid,
      snapGridSize: state.snapGridSize,
      setSnapGridSize: state.setSnapGridSize,
      snapMode: state.snapMode,
      setSnapMode: state.setSnapMode,
      bottomPanel: state.bottomPanel,
      setBottomPanel: state.setBottomPanel,
      theme: state.theme,
      toggleTheme: state.toggleTheme,
      setExportModalOpen: state.setExportModalOpen,
      isLooping: state.isLooping,
      toggleLoop: state.toggleLoop,
      followPlayhead: state.followPlayhead,
      setFollowPlayhead: state.setFollowPlayhead,
      metronomeOn: state.metronomeOn,
      toggleMetronome: state.toggleMetronome,
      metronomeSound: state.metronomeSound,
      setMetronomeSound: state.setMetronomeSound,
      metronomeVolume: state.metronomeVolume,
      setMetronomeVolume: state.setMetronomeVolume,
      metronomeSubdivisions: state.metronomeSubdivisions,
      setMetronomeSubdivisions: state.setMetronomeSubdivisions,
      arrangements: state.arrangements,
      activeArrangementId: state.activeArrangementId,
      setArrangement: state.setArrangement,
      addArrangement: state.addArrangement,
      deleteArrangement: state.deleteArrangement,
      undo: state.undo,
      redo: state.redo
  })));

  const selectedTrack = tracks.find(track => track.id === selectedTrackId);
  const canRecordMidi = selectedTrack?.type === 'midi' || tracks.some(track => track.type === 'midi' && track.armed);
  const canRecordMic = selectedTrack?.type === 'audio' || tracks.some(track => track.type === 'audio' && track.armed);
  const { pastStates, futureStates } = useTemporalStore((state) => state);
  const undoLabel = getUndoLabel();
  const redoLabel = getRedoLabel();
  const bpmWheelTimer = React.useRef<number | null>(null);
  
  const [showSettings, setShowSettings] = useState(false);
  const [showRecordSettings, setShowRecordSettings] = useState(false);
  const [showTimingPanel, setShowTimingPanel] = useState(false);
  const [showProjectSettings, setShowProjectSettings] = useState(false);
  const [showMetronomeMenu, setShowMetronomeMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [morePositionInput, setMorePositionInput] = useState('');
  const [confirmDeleteArrangement, setConfirmDeleteArrangement] = useState(false);
  const [namePrompt, setNamePrompt] = useState<null | { kind: 'template' } | { kind: 'arrangement'; duplicate: boolean }>(null);
  const metronomeRef = React.useRef<HTMLDivElement>(null);
  const moreTriggerRef = React.useRef<HTMLButtonElement>(null);
  const moreMenuRef = React.useRef<HTMLDivElement>(null);
  const moreGoToId = React.useId();
  const midiInputRef = React.useRef<HTMLInputElement>(null);
  
  useEffect(() => {
    setBpmInput(bpm.toString());
  }, [bpm]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
        if (metronomeRef.current && !metronomeRef.current.contains(e.target as Node)) {
             setShowMetronomeMenu(false);
        }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!showMoreMenu) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (moreTriggerRef.current?.contains(target) || moreMenuRef.current?.contains(target)) return;
      setShowMoreMenu(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setShowMoreMenu(false);
      moreTriggerRef.current?.focus();
    };
    const closeOnResize = () => setShowMoreMenu(false);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', closeOnResize);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', closeOnResize);
    };
  }, [showMoreMenu]);

  const timeDisplayRef = React.useRef<HTMLSpanElement>(null);
  const [bpmInput, setBpmInput] = useState(bpm.toString());
  const [timeMode, setTimeMode] = useState<'time' | 'bars'>('time');
  const [positionInput, setPositionInput] = useState('');
  const tapTracker = React.useRef(new TapTempoTracker());
  const tapGestureActive = React.useRef(false);
  const tapCommitTimer = React.useRef<number | null>(null);

  const seekToBeat = (beat: number) => {
    const state = useDAWStore.getState();
    const clamped = Math.max(0, Number.isFinite(beat) ? beat : 0);
    Tone.Transport.position = beatsToTransportPosition(clamped, state.timeSignature);
  };

  const jumpToPosition = (raw: string): boolean => {
    const currentState = useDAWStore.getState();
    const trimmed = raw.trim();
    const beat = parseMappedPositionInput(trimmed, currentState.timeSignatureEvents)
      ?? parsePositionInput(trimmed, currentState.timeSignature);
    if (beat === null) {
      toast.error('Enter a bar (33) or bar:beat (17:2)');
      return false;
    }
    seekToBeat(beat);
    return true;
  };

  const closeMoreMenu = (restoreFocus = false) => {
    setShowMoreMenu(false);
    if (restoreFocus) moreTriggerRef.current?.focus();
  };

  const tapTempo = () => {
    const result = tapTracker.current.tap();
    if (!result) return;
    if (!tapGestureActive.current) {
      beginGesture('Tap tempo');
      tapGestureActive.current = true;
    }
    setBpm(result.bpm);
    setBpmInput(result.bpm.toString());
    engine.setBpm(result.bpm);
    if (tapCommitTimer.current) window.clearTimeout(tapCommitTimer.current);
    tapCommitTimer.current = window.setTimeout(() => {
      commitGesture();
      tapGestureActive.current = false;
      tapCommitTimer.current = null;
    }, 1500);
  };



  useEffect(() => {
    let lastText = '';
    const updateTime = () => {
      const running = Tone.context.state === 'running';
      const beats = running
        ? Tone.Transport.ticks / Tone.Transport.PPQ
        : transportPositionToBeats(Tone.Transport.position.toString(), useDAWStore.getState().timeSignature);
      let text: string;
      if (timeMode === 'bars') {
        text = formatMappedBarsBeats(useDAWStore.getState().timeSignatureEvents, beats);
      } else {
        const time = Tone.Transport.seconds;
        const mins = Math.floor(time / 60);
        const secs = Math.floor(time % 60);
        const ms = Math.floor((time % 1) * 1000);
        text = `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
      }
      if (text !== lastText && timeDisplayRef.current) {
        lastText = text;
        timeDisplayRef.current.textContent = text;
      }
    };
    updateTime();
    const unsub = subscribeFrame(updateTime);
    return () => {
      unsub();
      if (tapCommitTimer.current) { window.clearTimeout(tapCommitTimer.current); commitGesture(); tapCommitTimer.current = null; tapGestureActive.current = false; }
    };
  }, [timeMode]);

  const handlePlay = async () => {
    if (Tone.context.state !== 'running') {
      await engine.initialize();
    }
    if (isPlaying) {
      engine.pause();
    } else {
      engine.play();
    }
    togglePlay();
  };

  const handleStop = () => {
    engine.stop();
    stop();
  };

  const handleExport = () => {
     setExportModalOpen(true);
  };

  const handleMicRecord = async () => {
    if (!isMicRecording && Tone.context.state !== 'running') {
      // The recorder taps the shared AudioContext; a suspended context records silence.
      await engine.initialize();
    }
    toggleMicRecording();
  };

  const timeSignatureOptions = [
    { value: '2/4', label: '2/4' },
    { value: '3/4', label: '3/4' },
    { value: '4/4', label: '4/4' },
    { value: '5/4', label: '5/4' },
    { value: '6/8', label: '6/8' },
    { value: '7/8', label: '7/8' },
    { value: '9/8', label: '9/8' },
    { value: '12/8', label: '12/8' }
  ];

  const moreItemClass = "w-full flex items-center justify-between gap-2 px-2 py-1.5 text-sm rounded-md transition-colors text-left text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700/50";

  return (
    <div className="h-14 bg-neutral-100 dark:bg-neutral-900 border-b border-neutral-300 dark:border-neutral-800 flex items-center justify-between gap-2 px-2 text-neutral-700 dark:text-neutral-300 select-none overflow-x-auto overflow-y-hidden">
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <Dropdown
            align="left"
            options={[
              { value: 'home', label: 'Home / Start Screen…' },
              { value: 'project_settings', label: 'Project Settings...' },
              { value: 'new', label: 'New Project (Reset)' },
              { value: 'open', label: `Open... (${shortcutLabel('open-project')})` },
              { value: 'import_midi', label: 'Import MIDI...' },
              { value: 'save', label: `Save (${shortcutLabel('save-project')})` },
              { value: 'save_as', label: `Save As... (${shortcutLabel('save-project-as')})` },
              { value: 'command_palette', label: `Command Palette... (${shortcutLabel('command-palette')})` },
              { value: 'shortcuts', label: `Keyboard Shortcuts (${shortcutLabel('show-shortcuts')})` },
              { value: 'save_template', label: 'Save as Template...' },
              ...(templates.length > 0 ? [{ value: 'divider_tpl', label: '--- Templates ---' }] : []),
              ...templates.map((tpl, i) => ({
                value: `template_${i}`,
                label: `New from: ${tpl.name}`,
              })),
              ...templates.map((tpl, i) => ({
                value: `delete_template_${i}`,
                label: `Delete template: ${tpl.name}`,
              })),
              ...(recentProjects.length > 0 ? [{ value: 'divider_recent', label: '--- Recent Projects ---' }] : []),
              ...recentProjects.map((rp, i) => ({
                value: `recent_${i}`,
                label: `${rp.name}${!rp.handle && rp.hasPackage ? ' (browser copy)' : ''}`,
              }))
            ]}
            onChange={async (val) => {
              if (val === 'divider_recent' || val === 'divider_tpl') return;
              if (typeof val === 'string' && val.startsWith('delete_template_')) {
                const idx = parseInt(val.replace('delete_template_', ''), 10);
                await deleteTemplate(idx);
                setTemplates(await getTemplates());
                toast.success('Template deleted');
                return;
              }
              if (typeof val === 'string' && val.startsWith('template_')) {
                const idx = parseInt(val.replace('template_', ''), 10);
                const tpl = templates[idx];
                if (tpl) {
                  try {
                    await openTemplate(tpl.data);
                    toast.success(`Created project from ${tpl.name}`);
                  } catch (e: any) {
                    toast.error(`Failed to load template: ${e.message}`);
                  }
                }
                return;
              }
              if (val === 'save_template') {
                 setNamePrompt({ kind: 'template' });
                 return;
              }
              if (typeof val === 'string' && val.startsWith('recent_')) {
                const idx = parseInt(val.replace('recent_', ''), 10);
                const rp = recentProjects[idx];
                if (rp) {
                  try {
                    await openRecentProject(rp);
                    toast.success('Recent project loaded');
                  } catch (e: any) {
                    toast.error(`Failed to load: ${e.message}`);
                  }
                }
                return;
              }
              if (val === 'project_settings') {
                setShowProjectSettings(true);
                return;
              }
              if (val === 'home') {
                getUiHandlers().openWelcome();
                return;
              }
              if (val === 'command_palette') {
                getUiHandlers().openPalette();
                return;
              }
              if (val === 'shortcuts') {
                getUiHandlers().openShortcuts();
                return;
              }
              if (val === 'import_midi') {
                midiInputRef.current?.click();
                return;
              }
              if (val === 'save') {
                try {
                  const result = await saveProject(false);
                  if (result === 'saved' || result === 'downloaded') toast.success('Project saved');
                } catch (e: any) {
                  toast.error(e.message);
                }
              } else if (val === 'save_as') {
                try {
                  const result = await saveProject(true);
                  if (result === 'saved' || result === 'downloaded') toast.success('Project saved as new file');
                } catch (e: any) {
                  toast.error(e.message);
                }
              } else if (val === 'open') {
                try {
                  const opened = await openProject();
                  if (opened) toast.success('Project loaded');
                } catch (e: any) {
                  toast.error(e.message);
                }
              } else if (val === 'new') {
                if (await createNewProject()) {
                  toast.success('New project created');
                }
              }
            }}
            trigger={
              <div className="flex items-center gap-1 hover:opacity-80 py-1 transition-opacity shrink-0">
                <h1 className="text-lg font-bold text-neutral-900 dark:text-white tracking-widest m-0 p-0 whitespace-nowrap">
                  <span className="mr-2" aria-hidden="true">🦆</span>Duck<span className="text-emerald-600 dark:text-emerald-500">DAW</span>
                </h1>
                <ChevronDown size={14} className="ml-1 opacity-50" />
              </div>
            }
          />
          <div className="h-4 w-px bg-neutral-300 dark:bg-neutral-700 mx-2" />
          <div className="hidden min-[1510px]:flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowProjectSettings(true)}
              className="text-sm font-medium text-neutral-600 dark:text-neutral-400 hover:text-emerald-500 dark:hover:text-emerald-400 cursor-pointer truncate max-w-36 min-w-0 shrink-0 py-1 transition-colors"
              title={`${projectName} — project settings`}
              aria-label="Open project settings"
            >
              {projectName}
              {isDirty && <span className="text-emerald-500 ml-1 font-bold">*</span>}
            </button>
            <div className="h-4 w-px bg-neutral-300 dark:bg-neutral-700 mx-1" />
          </div>
          <div className="hidden min-[1250px]:block shrink-0">
          <Dropdown
            align="left"
            options={[
              ...arrangements.map(a => ({ value: a.id, label: a.name })),
              { value: 'divider', label: '---' },
              { value: 'new', label: 'New Arrangement (empty)...' },
              { value: 'duplicate', label: 'Duplicate Current Arrangement...' },
              ...(arrangements.length > 1 ? [{ value: 'delete_current', label: 'Delete Current Arrangement' }] : [])
            ]}
            value={activeArrangementId || undefined}
            onChange={(val) => {
              if (val === 'divider') return;
              if (val === 'delete_current') {
                setConfirmDeleteArrangement(true);
                return;
              }
              if (val === 'new' || val === 'duplicate') {
                setNamePrompt({ kind: 'arrangement', duplicate: val === 'duplicate' });
              } else {
                setArrangement(val);
              }
            }}
            trigger={
              <div className="flex items-center gap-1 hover:bg-neutral-200 dark:hover:bg-neutral-800 px-2 py-1 rounded transition-colors text-xs font-semibold cursor-pointer">
                <span className="truncate max-w-24">{arrangements.find(a => a.id === activeArrangementId)?.name || 'Scene'}</span>
                <ChevronDown size={12} className="opacity-70" />
              </div>
            }
          />
          </div>
        </div>
        
        {/* Transport Controls */}
        <div className="flex items-center gap-0.5 bg-neutral-200 dark:bg-neutral-800 rounded-md p-1 shrink-0">
          <button 
            className="p-1.5 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors disabled:opacity-30 disabled:hover:bg-transparent"
            onClick={() => undoAction()}
            disabled={pastStates.length === 0}
            title={undoLabel ? `Undo ${undoLabel} (${shortcutLabel('undo')})` : `Undo (${shortcutLabel('undo')})`}
            aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo'}
          >
            <Undo2 size={18} />
          </button>
          <button 
            className="p-1.5 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors disabled:opacity-30 disabled:hover:bg-transparent"
            onClick={() => redoAction()}
            disabled={futureStates.length === 0}
            title={redoLabel ? `Redo ${redoLabel} (${shortcutLabel('redo')})` : `Redo (${shortcutLabel('redo')})`}
            aria-label={redoLabel ? `Redo ${redoLabel}` : 'Redo'}
          >
            <Redo2 size={18} />
          </button>
          
          <div className="w-px h-6 bg-neutral-400 dark:bg-neutral-700 mx-1" />
          
          <button 
            className="p-1.5 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors"
            aria-label="Stop"
            onClick={handleStop}
            title={`Stop (${shortcutLabel('stop')})`}
          >
            <Square size={20} className="fill-neutral-600 dark:fill-neutral-300" />
          </button>
          <button 
            className={`p-1.5 rounded transition-colors ${isPlaying ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-500' : 'hover:bg-neutral-300 dark:hover:bg-neutral-700'}`}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            onClick={handlePlay}
          >
            <Play size={20} className={isPlaying ? 'fill-emerald-600 dark:fill-emerald-500' : 'fill-neutral-600 dark:fill-neutral-300'} />
          </button>
          <button 
            className={`p-1.5 rounded transition-colors ${isRecording ? 'bg-red-500/20 text-red-600 dark:text-red-500' : 'hover:bg-neutral-300 dark:hover:bg-neutral-700'} disabled:cursor-not-allowed disabled:opacity-40`}
            onClick={toggleRecording}
            disabled={!isRecording && !canRecordMidi}
            title={isRecording ? 'Stop MIDI recording' : canRecordMidi ? 'Record MIDI on selected track' : 'Select a MIDI track to record'}
            aria-label={isRecording ? 'Stop MIDI recording' : 'Start MIDI recording'}
          >
            <Circle size={20} className={isRecording ? 'fill-red-600 dark:fill-red-500' : 'fill-neutral-600 dark:fill-neutral-300'} />
          </button>
          <button 
            className={`p-1.5 rounded transition-colors ${isMicRecording ? 'bg-red-500/20 text-red-600 dark:text-red-500' : 'hover:bg-neutral-300 dark:hover:bg-neutral-700'} disabled:cursor-not-allowed disabled:opacity-40`}
            onClick={handleMicRecord}
            disabled={!isMicRecording && !canRecordMic}
            title={isMicRecording ? 'Stop microphone recording' : canRecordMic ? 'Record microphone on selected track' : 'Select an audio track to record'}
            aria-label={isMicRecording ? 'Stop microphone recording' : 'Start microphone recording'}
          >
            <Mic size={20} className={isMicRecording ? 'stroke-red-600 dark:stroke-red-500 fill-red-600/20 dark:fill-red-500/20' : 'fill-neutral-600 dark:fill-neutral-300'} />
          </button>
          <button
            className="hidden min-[1270px]:inline-flex p-1.5 rounded transition-colors hover:bg-neutral-300 dark:hover:bg-neutral-700"
            onClick={() => setShowRecordSettings(true)}
            title="Recording settings"
            aria-label="Open recording settings"
          >
            <Settings2 size={16} />
          </button>
          
          <div className="w-px h-6 bg-neutral-400 dark:bg-neutral-700 mx-1" />
          
          <button 
            className={`p-1.5 rounded transition-colors ${isLooping ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-500' : 'hover:bg-neutral-300 dark:hover:bg-neutral-700'}`}
            onClick={toggleLoop}
            title={`Cycle Mode (${shortcutLabel('toggle-loop')})`}
            aria-label="Toggle cycle mode"
          >
            <Repeat size={18} />
          </button>
          <button
            className={`hidden min-[1300px]:inline-flex p-1.5 rounded transition-colors ${followPlayhead ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-500' : 'hover:bg-neutral-300 dark:hover:bg-neutral-700'}`}
            onClick={() => setFollowPlayhead(!followPlayhead)}
            title="Follow Playhead"
            aria-label="Toggle follow playhead"
            aria-pressed={followPlayhead}
          >
            <Crosshair size={18} />
          </button>
          <div 
             className="relative"
             ref={metronomeRef}
             onContextMenu={(e) => {
                e.preventDefault();
                setShowMetronomeMenu(!showMetronomeMenu);
             }}
          >
            <button 
              className={`p-1.5 rounded transition-colors ${metronomeOn ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-500' : 'hover:bg-neutral-300 dark:hover:bg-neutral-700'}`}
              onClick={toggleMetronome}
              title="Metronome (Right click for settings)"
              aria-label="Toggle metronome"
            >
              <Bell size={18} />
            </button>
            {showMetronomeMenu && (
                <div
                  className="absolute z-50 top-full mt-2 right-0 w-64 bg-white dark:bg-neutral-800 rounded-lg shadow-xl ring-1 ring-black/5 dark:ring-white/10 p-3 space-y-3 cursor-default"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase text-neutral-500">Sound</span>
                    <Dropdown 
                      options={[
                        { value: 'cute', label: 'Cute (Boop)' },
                        { value: 'click', label: 'Click' },
                        { value: 'woodblock', label: 'Woodblock' },
                        { value: 'electronic', label: 'Electronic' }
                      ]}
                      value={metronomeSound}
                      onChange={(val) => setMetronomeSound(val as any)}
                      triggerClassName="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded px-2 py-1 outline-none text-xs hover:border-emerald-500 transition-colors cursor-pointer"
                      align="right"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase text-neutral-500">Subdivisions</span>
                    <Dropdown 
                      options={[
                        { value: 1, label: 'Quarter (1x)' },
                        { value: 2, label: 'Eighth (2x)' },
                        { value: 4, label: 'Sixteenth (4x)' }
                      ]}
                      value={metronomeSubdivisions}
                      onChange={(val) => setMetronomeSubdivisions(parseInt(val as string))}
                      triggerClassName="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded px-2 py-1 outline-none text-xs hover:border-emerald-500 transition-colors cursor-pointer"
                      align="right"
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold uppercase text-neutral-500">
                       <span>Volume</span>
                       <span>{Math.round(metronomeVolume * 100)}%</span>
                    </div>
                    <input 
                      type="range" 
                      min="0" max="1" step="0.01" 
                      aria-label="Metronome volume"
                      aria-valuetext={`${Math.round(metronomeVolume * 100)}%`}
                      value={metronomeVolume}
                      onChange={(e) => setMetronomeVolume(parseFloat(e.target.value))}
                      className="w-full h-1 bg-neutral-200 dark:bg-neutral-700 rounded-lg appearance-none cursor-pointer accent-emerald-500 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-2.5 [&::-webkit-slider-thumb]:w-2.5 [&::-webkit-slider-thumb]:bg-emerald-500 [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:h-2.5 [&::-moz-range-thumb]:w-2.5 [&::-moz-range-thumb]:bg-emerald-500 [&::-moz-range-thumb]:rounded-full"
                    />
                  </div>
                </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 bg-neutral-200 dark:bg-neutral-800 rounded-md px-2 py-1.5 h-10 flex-shrink-0">
          <div className="flex items-center gap-2">
            <span className="hidden min-[1700px]:inline text-xs uppercase text-neutral-500 font-bold">BPM</span>
            <input 
               className="font-mono text-emerald-600 dark:text-emerald-500 font-bold text-lg bg-transparent w-12 outline-none"
               value={bpmInput}
               onChange={(e) => setBpmInput(e.target.value)}
               onBlur={() => {
                   let parsed = parseInt(bpmInput);
                   if (isNaN(parsed) || parsed < 20) parsed = 20;
                   if (parsed > 300) parsed = 300;
                   setBpm(parsed);
                   setBpmInput(parsed.toString());
                   engine.setBpm(parsed);
               }}
               onKeyDown={(e) => {
                   if (e.key === 'Enter') e.currentTarget.blur();
               }}
               onWheel={(e) => {
                 const newBpm = Math.max(20, Math.min(300, bpm - Math.sign(e.deltaY)));
                 if (bpmWheelTimer.current === null) beginGesture('Change BPM');
                 setBpm(newBpm);
                 setBpmInput(newBpm.toString());
                 engine.setBpm(newBpm);
                 if (bpmWheelTimer.current) window.clearTimeout(bpmWheelTimer.current);
                 bpmWheelTimer.current = window.setTimeout(() => { commitGesture(); bpmWheelTimer.current = null; }, 400);
               }}
            />
            <button
              type="button"
              onClick={tapTempo}
              title={`Tap tempo (${shortcutLabel('tap-tempo')})`}
              aria-label="Tap tempo"
              className="hidden min-[1340px]:inline-flex text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 hover:border-emerald-500 hover:text-emerald-500 transition-colors"
            >Tap</button>
          </div>
          <div className="w-px h-6 bg-neutral-400 dark:bg-neutral-700" />
          <div className="flex items-center gap-2">
             <span className="hidden min-[1700px]:inline text-xs uppercase text-neutral-500 font-bold">Time</span>
             <Dropdown
               options={timeSignatureOptions}
               value={`${timeSignature[0]}/${timeSignature[1]}`}
               onChange={(val) => {
                   const [num, den] = (val as string).split('/').map(Number);
                   setTimeSignature([num, den]);
               }}
               triggerClassName="bg-transparent font-mono text-neutral-900 dark:text-white text-sm cursor-pointer hover:text-emerald-500 transition-colors focus:outline-none flex items-center gap-1"
             />
          </div>
          <button
            type="button"
            onClick={() => setShowTimingPanel(true)}
            title={`Tempo map, meter, swing (${Math.round(swing.amount * 100)}%) and key (${PITCH_CLASS_NAMES[keySignature.root]} ${keySignature.scale})`}
            aria-label="Open tempo, meter, swing and key panel"
            className="hidden min-[1550px]:inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-1 rounded bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 hover:border-emerald-500 hover:text-emerald-500 transition-colors"
          >
            <Music size={12} />
            <span className="hidden min-[1700px]:inline">{PITCH_CLASS_NAMES[keySignature.root]} {keySignature.scale}</span>
            {swing.amount > 0 && <span className="text-emerald-500">S{Math.round(swing.amount * 100)}</span>}
          </button>
          <div className="w-px h-6 bg-neutral-400 dark:bg-neutral-700" />
          <div className="flex items-center gap-1.5">
             <button
                type="button"
                className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded transition-colors ${snapToGrid ? 'text-emerald-500 bg-emerald-500/10' : 'text-neutral-500 bg-neutral-500/10'}`}
                title="Toggle grid snapping"
                aria-label="Toggle grid snapping"
                onClick={() => setSnapToGrid(!snapToGrid)}
             >
                 Grid
             </button>
             <Dropdown
               options={SNAP_MODES}
               value={snapMode}
               onChange={(val) => setSnapMode(val as SnapMode)}
               triggerClassName="bg-transparent font-mono text-neutral-900 dark:text-white text-xs cursor-pointer hover:text-emerald-500 transition-colors focus:outline-none flex items-center gap-1"
             />
          </div>
          <div className="w-px h-6 bg-neutral-400 dark:bg-neutral-700" />
          <button
            type="button"
            onClick={() => setTimeMode(mode => mode === 'time' ? 'bars' : 'time')}
            title="Click to switch clock between min:sec and bars:beats:sixteenths"
            aria-label="Toggle time display format"
            className="font-mono w-20 text-center text-sm font-semibold tracking-wider tabular-nums hover:text-emerald-500 transition-colors"
          >
             <span ref={timeDisplayRef}>{timeMode === 'time' ? '0:00.000' : '1:1:0'}</span>
          </button>
          <input
            aria-label="Go to position"
            title="Go to position: bar (e.g. 33) or bar:beat (17:2), Enter to jump"
            placeholder="Go to…"
            value={positionInput}
            onChange={(e) => setPositionInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (jumpToPosition(positionInput)) {
                  setPositionInput('');
                }
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setPositionInput('');
                e.currentTarget.blur();
              }
            }}
            className="hidden min-[1600px]:block w-16 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-1.5 py-0.5 font-mono text-[11px] outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="flex items-center gap-2 flex-shrink-0">
        {/* Visualizer (only on very wide screens to keep the bar fitting) */}
        <div className="hidden min-[1800px]:block">
          <MasterVisualizer />
        </div>

        {/* Panel Toggles */}
        <div className="hidden min-[1110px]:flex items-center bg-neutral-200 dark:bg-neutral-800 rounded-md p-1 mr-2">
            <button 
                title="Toggle Piano Roll"
                aria-label="Toggle piano roll"
                className={`p-1.5 rounded transition-colors ${bottomPanel === 'piano-roll' ? 'bg-neutral-400 dark:bg-neutral-600 text-neutral-900 dark:text-white' : 'hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-500 dark:text-neutral-400'}`}
                onClick={() => setBottomPanel(bottomPanel === 'piano-roll' ? null : 'piano-roll')}
            >
                <LayoutGrid size={18} />
            </button>
            <button 
                title="Toggle Mixer"
                aria-label="Toggle mixer"
                className={`p-1.5 rounded transition-colors ${bottomPanel === 'mixer' ? 'bg-neutral-400 dark:bg-neutral-600 text-neutral-900 dark:text-white' : 'hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-500 dark:text-neutral-400'}`}
                onClick={() => setBottomPanel(bottomPanel === 'mixer' ? null : 'mixer')}
            >
                <Sliders size={18} />
            </button>
        </div>

        <button 
            className="flex items-center gap-2 px-2 py-1.5 bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded text-sm transition-colors text-neutral-700 dark:text-neutral-300"
            onClick={handleExport}
            aria-label="Export"
        >
          <Download size={16} />
          <span>Export</span>
        </button>
        <button 
          className="p-2 bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors"
          onClick={() => setShowSettings(true)}
          aria-label="Settings"
          title="Settings"
        >
          <Settings2 size={20} />
        </button>
        <button
          ref={moreTriggerRef}
          type="button"
          onClick={() => setShowMoreMenu(open => !open)}
          aria-label="More controls"
          aria-haspopup="menu"
          aria-expanded={showMoreMenu}
          title="More controls"
          className="min-[1600px]:hidden inline-flex items-center justify-center p-1.5 bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors"
        >
          <MoreHorizontal size={18} />
        </button>
      </div>
      {showMoreMenu && createPortal(
        <div
          ref={moreMenuRef}
          role="menu"
          aria-label="More controls"
          style={{ position: 'fixed', top: 60, right: 8, maxHeight: 'calc(100vh - 72px)' }}
          className="z-[1100] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto custom-scrollbar rounded-lg bg-white dark:bg-neutral-800 shadow-xl ring-1 ring-black/5 dark:ring-white/10 p-2 text-neutral-700 dark:text-neutral-200"
        >
          <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-b border-neutral-200 dark:border-neutral-700 mb-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500">More controls</span>
            <button
              type="button"
              role="menuitem"
              onClick={() => { closeMoreMenu(); setShowProjectSettings(true); }}
              className="text-xs font-medium text-neutral-500 hover:text-emerald-500 truncate max-w-40"
              title={`${projectName} — project settings`}
            >
              {projectName}
              {isDirty && <span className="text-emerald-500 ml-0.5 font-bold">*</span>}
            </button>
          </div>

          <form
            className="flex items-center gap-1 px-1 py-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (jumpToPosition(morePositionInput)) {
                setMorePositionInput('');
                closeMoreMenu(true);
              }
            }}
          >
            <label htmlFor={moreGoToId} className="sr-only">Go to position</label>
            <input
              id={moreGoToId}
              aria-label="Go to position"
              placeholder="Go to bar or bar:beat…"
              value={morePositionInput}
              onChange={(e) => setMorePositionInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  closeMoreMenu(true);
                }
              }}
              className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1.5 font-mono text-xs outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1.5 text-xs font-semibold rounded bg-emerald-500 hover:bg-emerald-600 text-white transition-colors"
            >
              Go
            </button>
          </form>

          <button
            type="button"
            role="menuitem"
            onClick={() => { closeMoreMenu(); setShowTimingPanel(true); }}
            title={`${bpm} BPM · ${PITCH_CLASS_NAMES[keySignature.root]} ${keySignature.scale}${swing.amount > 0 ? ` · Swing ${Math.round(swing.amount * 100)}%` : ''}`}
            className={moreItemClass}
          >
            <span className="flex items-center gap-2">
              <Music size={14} className="opacity-70" />
              Tempo, Meter, Swing &amp; Key…
            </span>
            <span className="text-[10px] font-mono text-neutral-500">{bpm} BPM</span>
          </button>

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={followPlayhead}
            onClick={() => setFollowPlayhead(!followPlayhead)}
            className={moreItemClass}
          >
            <span className="flex items-center gap-2">
              <Crosshair size={14} className="opacity-70" />
              Follow Playhead
            </span>
            <span className={`flex items-center gap-1 text-xs ${followPlayhead ? 'text-emerald-500 font-semibold' : 'text-neutral-500'}`}>
              {followPlayhead && <Check size={13} />}
              {followPlayhead ? 'On' : 'Off'}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={tapTempo}
            className={moreItemClass}
          >
            <span>Tap Tempo</span>
            <span className="text-[10px] font-mono text-neutral-500">Tap repeatedly · {bpm} BPM</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => { closeMoreMenu(); setShowRecordSettings(true); }}
            className={moreItemClass}
          >
            <span className="flex items-center gap-2">
              <Mic size={14} className="opacity-70" />
              Recording Settings…
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => { closeMoreMenu(); setShowProjectSettings(true); }}
            className={moreItemClass}
          >
            <span className="flex items-center gap-2">
              <Settings2 size={14} className="opacity-70" />
              Project Settings…
            </span>
          </button>

          <div className="border-t border-neutral-200 dark:border-neutral-700 mt-1 pt-1">
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">Arrangement</div>
            <div className="px-1 pb-1">
              <select
                aria-label="Active arrangement"
                value={activeArrangementId ?? ''}
                onChange={(e) => { setArrangement(e.target.value); closeMoreMenu(); }}
                className="w-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1.5 text-xs outline-none focus:border-emerald-500"
              >
                {arrangements.map(a => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
              <div className="flex flex-wrap gap-1 mt-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { closeMoreMenu(); setNamePrompt({ kind: 'arrangement', duplicate: false }); }}
                  className="flex-1 px-2 py-1 text-[11px] font-medium rounded bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 hover:border-emerald-500 hover:text-emerald-500 transition-colors"
                >
                  New…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { closeMoreMenu(); setNamePrompt({ kind: 'arrangement', duplicate: true }); }}
                  className="flex-1 px-2 py-1 text-[11px] font-medium rounded bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 hover:border-emerald-500 hover:text-emerald-500 transition-colors"
                >
                  Duplicate…
                </button>
                {arrangements.length > 1 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { closeMoreMenu(); setConfirmDeleteArrangement(true); }}
                    className="flex-1 px-2 py-1 text-[11px] font-medium rounded bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 hover:border-red-400 hover:text-red-500 transition-colors"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="border-t border-neutral-200 dark:border-neutral-700 mt-1 pt-1">
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">Panels</div>
            <div className="grid grid-cols-2 gap-1 px-1 pb-1">
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={bottomPanel === 'piano-roll'}
                onClick={() => { setBottomPanel(bottomPanel === 'piano-roll' ? null : 'piano-roll'); closeMoreMenu(); }}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded border transition-colors ${bottomPanel === 'piano-roll' ? 'bg-emerald-500/10 border-emerald-500 text-emerald-600 dark:text-emerald-400' : 'bg-neutral-100 dark:bg-neutral-900 border-neutral-300 dark:border-neutral-700 hover:border-emerald-500'}`}
              >
                <LayoutGrid size={14} />
                Piano Roll
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={bottomPanel === 'mixer'}
                onClick={() => { setBottomPanel(bottomPanel === 'mixer' ? null : 'mixer'); closeMoreMenu(); }}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded border transition-colors ${bottomPanel === 'mixer' ? 'bg-emerald-500/10 border-emerald-500 text-emerald-600 dark:text-emerald-400' : 'bg-neutral-100 dark:bg-neutral-900 border-neutral-300 dark:border-neutral-700 hover:border-emerald-500'}`}
              >
                <Sliders size={14} />
                Mixer
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal onClose={() => setShowSettings(false)} />
        </Suspense>
      )}
      {showRecordSettings && (
        <Suspense fallback={null}>
          <RecordSettingsModal isOpen onClose={() => setShowRecordSettings(false)} />
        </Suspense>
      )}
      {showTimingPanel && (
        <Suspense fallback={null}>
          <TimingPanel isOpen onClose={() => setShowTimingPanel(false)} />
        </Suspense>
      )}
      {showProjectSettings && (
        <Suspense fallback={null}>
          <ProjectSettingsModal isOpen onClose={() => setShowProjectSettings(false)} />
        </Suspense>
      )}
      <ConfirmModal
        isOpen={confirmDeleteArrangement}
        onClose={() => setConfirmDeleteArrangement(false)}
        title="Delete Arrangement"
        message="Delete the current arrangement and all of its clips? You can undo this with Ctrl+Z."
        onConfirm={() => {
          if (activeArrangementId) deleteArrangement(activeArrangementId);
        }}
      />
      <PromptModal
        isOpen={namePrompt !== null}
        onClose={() => setNamePrompt(null)}
        title={namePrompt?.kind === 'template' ? 'Save as Template' : 'Arrangement Name'}
        initialValue={namePrompt?.kind === 'arrangement' ? `Arrangement ${arrangements.length + 1}` : ''}
        placeholder={namePrompt?.kind === 'template' ? 'Template name' : 'Arrangement name'}
        confirmText={namePrompt?.kind === 'template' ? 'Save' : 'Create'}
        onSubmit={async (name) => {
          if (namePrompt?.kind === 'template') {
            try {
              await saveAsTemplate(name, 'User saved template.');
              toast.success('Template saved!');
              getTemplates().then(setTemplates);
            } catch (e: any) {
              toast.error(`Failed to save template: ${e.message}`);
            }
          } else if (namePrompt?.kind === 'arrangement') {
            addArrangement(name, namePrompt.duplicate);
          }
        }}
      />
      <input
        ref={midiInputRef}
        type="file"
        accept=".mid,.midi,audio/midi,audio/x-midi"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []) as File[];
          e.target.value = '';
          if (files.length > 0) openMidiImportFiles(files);
        }}
      />
    </div>
  );
}
