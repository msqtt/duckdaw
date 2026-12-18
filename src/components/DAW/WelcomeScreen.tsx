import React, { useCallback, useEffect, useState } from 'react';
import { FolderOpen, FileUp, Music, Sparkles, X, Clock, Trash2, AudioLines, PlayCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { Dialog } from '../ui/Dialog';
import { useDAWStore, resetHistory } from '../../store/dawStore';
import {
  clearRecoverySnapshot,
  clearSavedFileHandle,
  confirmDiscardChanges,
  createNewProject,
  deleteTemplate,
  getRecentProjects,
  getTemplates,
  openProject,
  openRecentProject,
  openTemplate,
  type ProjectTemplate,
  type RecentProject,
} from '../../lib/projectStorage';
import { openMidiImportFiles } from '../../lib/midiImportBus';
import { decodeAudioFile, primeWaveformFromBuffer } from '../../lib/waveformCache';
import {
  STARTER_TEMPLATES,
  buildStarterProject,
  type StarterTemplateId,
} from '../../lib/starterTemplates';
import { WELCOME_SEEN_KEY } from '../../lib/welcomeFlag';

export { WELCOME_SEEN_KEY };

export function WelcomeScreen({ onClose }: { onClose: () => void }) {
  const titleId = React.useId();
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [templates, setTemplates] = useState<ProjectTemplate[]>([]);
  const [busy, setBusy] = useState(false);
  const midiInputRef = React.useRef<HTMLInputElement>(null);
  const audioInputRef = React.useRef<HTMLInputElement>(null);

  const refreshLists = useCallback(() => {
    getRecentProjects().then(setRecentProjects).catch(() => setRecentProjects([]));
    getTemplates().then(setTemplates).catch(() => setTemplates([]));
  }, []);

  useEffect(() => {
    refreshLists();
  }, [refreshLists]);

  const prepareNewProject = async () => {
    if (!(await confirmDiscardChanges())) return false;
    await clearSavedFileHandle();
    await clearRecoverySnapshot();
    return true;
  };

  const applyStarter = async (id: StarterTemplateId, successMessage: string) => {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await prepareNewProject())) return;
      const project = buildStarterProject(id);
      useDAWStore.getState().loadProject(project);
      useDAWStore.getState().setDirty(true);
      resetHistory();
      toast.success(successMessage);
      onClose();
    } catch (error) {
      toast.error(`Could not load project: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleNewEmpty = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await createNewProject()) {
        toast.success('New empty project created');
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOpenProject = async () => {
    try {
      const opened = await openProject();
      if (opened) {
        toast.success('Project loaded');
        onClose();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handleRecent = async (recent: RecentProject) => {
    try {
      await openRecentProject(recent);
      toast.success(`Opened ${recent.name}`);
      onClose();
    } catch (error) {
      toast.error(`Failed to load: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleTemplate = async (template: ProjectTemplate) => {
    try {
      await openTemplate(template.data);
      toast.success(`Created project from ${template.name}`);
      onClose();
    } catch (error) {
      toast.error(`Failed to load template: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleRemoveTemplate = async (index: number, template: ProjectTemplate) => {
    try {
      await deleteTemplate(index);
      refreshLists();
      toast.success(`Removed template: ${template.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handleImportAudio = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []).filter((file): file is File => file instanceof File && file.type.startsWith('audio/'));
    input.value = '';
    if (files.length === 0) return;
    if (!(await prepareNewProject())) return;
    const base = buildStarterProject('empty');
    useDAWStore.getState().loadProject({
      ...base,
      projectName: files[0].name.replace(/\.[^.]+$/, '') || 'Audio Project',
    });
    resetHistory();
    let added = 0;
    for (const file of files) {
      const store = useDAWStore.getState();
      store.addTrack('audio');
      const track = useDAWStore.getState().tracks.at(-1);
      if (!track) continue;
      useDAWStore.getState().updateTrack(track.id, { name: file.name.replace(/\.[^.]+$/, '') || track.name });
      const bufferUrl = URL.createObjectURL(file);
      try {
        const audioBuffer = await decodeAudioFile(file);
        primeWaveformFromBuffer(bufferUrl, audioBuffer);
        const durationBeats = (audioBuffer.duration / 60) * useDAWStore.getState().bpm;
        useDAWStore.getState().addClip(track.id, 0, bufferUrl, durationBeats, file.type);
        const state = useDAWStore.getState();
        const clipId = state.selectedClipIds[state.selectedClipIds.length - 1];
        if (clipId) state.updateClip(clipId, { name: file.name });
        added += 1;
      } catch (error) {
        URL.revokeObjectURL(bufferUrl);
        toast.error(`Audio decode failed (${file.name}): ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (added > 0) {
      useDAWStore.getState().setDirty(true);
      toast.success(`${added} audio file${added === 1 ? '' : 's'} imported`);
      onClose();
    }
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      labelledBy={titleId}
      overlayClassName="z-[120] bg-black/60 backdrop-blur-sm"
      className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col"
    >
      <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 bg-gradient-to-r from-emerald-500/10 to-transparent">
        <div>
          <h2 id={titleId} className="text-base font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <span aria-hidden="true">🦆</span> Welcome to DuckDAW
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">Start a new project, pick a starter template, or open recent work.</p>
        </div>
        <button
          aria-label="Close welcome screen"
          onClick={onClose}
          className="text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-100 transition-colors p-1"
        >
          <X size={18} />
        </button>
      </div>

      <div className="p-6 overflow-y-auto custom-scrollbar flex flex-col gap-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleNewEmpty()}
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            <Sparkles size={16} aria-hidden="true" /> New Project
          </button>
          <button
            type="button"
            onClick={() => void handleOpenProject()}
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-sm font-medium transition-colors"
          >
            <FolderOpen size={16} aria-hidden="true" /> Open Project…
          </button>
          <button
            type="button"
            onClick={() => midiInputRef.current?.click()}
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-sm font-medium transition-colors"
          >
            <FileUp size={16} aria-hidden="true" /> Import MIDI…
          </button>
          <button
            type="button"
            onClick={() => audioInputRef.current?.click()}
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-sm font-medium transition-colors"
          >
            <AudioLines size={16} aria-hidden="true" /> Import Audio…
          </button>
        </div>
        <input
          ref={midiInputRef}
          type="file"
          accept=".mid,.midi,audio/midi,audio/x-midi"
          multiple
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={event => {
            const input = event.target as HTMLInputElement;
            const files = Array.from(input.files ?? []) as File[];
            input.value = '';
            if (files.length > 0) {
              openMidiImportFiles(files);
              onClose();
            }
          }}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*"
          multiple
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={handleImportAudio}
        />

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">Starter Templates</h3>
            <button
              type="button"
              disabled={busy}
              onClick={() => void applyStarter('beat-sketch', 'Demo project loaded')}
              className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 hover:underline disabled:opacity-50"
            >
              <PlayCircle size={13} aria-hidden="true" /> Load demo project
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {STARTER_TEMPLATES.map(template => (
              <div
                key={template.id}
                className="flex flex-col gap-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/50 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{template.title}</h4>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{template.description}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {template.tags.map(tag => (
                    <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300">
                      {tag}
                    </span>
                  ))}
                </div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400 flex items-center gap-2">
                  <span>{template.bpm} BPM</span>
                  <span>{template.meter[0]}/{template.meter[1]}</span>
                  <span>{template.lengthBeats / (template.meter[0] * (4 / template.meter[1]))} bars</span>
                </div>
                <div className="flex items-center justify-between gap-2 mt-auto pt-1">
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">{template.trackSummary}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void applyStarter(template.id, template.id === 'empty' ? 'Empty project created' : `${template.title} loaded`)}
                    className="px-2.5 py-1 rounded-md bg-neutral-200 dark:bg-neutral-700 hover:bg-emerald-500 hover:text-white dark:hover:bg-emerald-600 text-xs font-medium transition-colors disabled:opacity-50 flex-shrink-0"
                  >
                    Use template
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {templates.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">My Templates</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {templates.map((template, index) => (
                <div key={`${template.name}-${index}`} className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{template.name}</div>
                    {template.description && <div className="text-xs text-neutral-500 truncate">{template.description}</div>}
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTemplate(template)}
                      className="px-2 py-1 rounded bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-medium"
                    >
                      New from template
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete template ${template.name}`}
                      onClick={() => void handleRemoveTemplate(index, template)}
                      className="p-1 rounded text-neutral-500 hover:text-red-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-2">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">Recent Projects</h3>
          {recentProjects.length === 0 ? (
            <p className="text-xs text-neutral-500 dark:text-neutral-400 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 px-3 py-4 text-center">
              No recent projects yet. Save a project and it will appear here.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {recentProjects.slice(0, 6).map(recent => (
                <button
                  key={recent.id}
                  type="button"
                  onClick={() => void handleRecent(recent)}
                  className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-emerald-500/60 hover:bg-emerald-500/5 px-3 py-2 text-left transition-colors"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Music size={14} className="text-emerald-500 flex-shrink-0" aria-hidden="true" />
                    <span className="text-sm truncate">{recent.name}</span>
                    {!recent.handle && recent.hasPackage && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-700 text-neutral-500 flex-shrink-0">browser copy</span>
                    )}
                  </span>
                  <span className="flex items-center gap-1 text-[11px] text-neutral-400 flex-shrink-0">
                    <Clock size={11} aria-hidden="true" />
                    {recent.lastOpened ? new Date(recent.lastOpened).toLocaleDateString() : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </Dialog>
  );
}
