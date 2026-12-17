import React, { useState, useEffect, useRef } from 'react';
import { useDAWStore, resetHistory } from '../../store/dawStore';
import { useShallow } from 'zustand/react/shallow';
import * as Tone from 'tone';
import { Github, FileDown, FileUp, X, RefreshCw, LogOut, CloudUpload, CloudDownload, Keyboard, Info } from 'lucide-react';
import { listMidiInputs, type MidiInputInfo } from '../../lib/midiInput';
import { listAudioInputDevices, type AudioInputDevice } from '../../lib/recorder';
import { getUiHandlers } from '../../commands/viewBridge';
import { createDuckDawPackage, loadDuckDawPackage, saveProject, clearSavedFileHandle, confirmDiscardChanges, validatePersistedProjectState, listRecoverySnapshots, restoreRecoverySnapshot, deleteRecoverySnapshot, clearRecoverySnapshot, clearRecentProjects, getTemplates, deleteTemplate, type RecoverySnapshotSummary } from '../../lib/projectStorage';
import {
  GitHubConflictError, downloadGitHubPackage, getRemoteFileInfo, uploadGitHubPackage, validateGitHubToken,
  type GitHubStrategy, type RemoteFileInfo,
} from '../../lib/githubSync';
import toast from 'react-hot-toast';
import { Dialog } from '../ui/Dialog';
import { AboutModal } from './AboutModal';

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const titleId = React.useId();
  const { theme, toggleTheme, getProjectData, loadProject, projectName, tracks, clips, recordSettings, updateRecordSettings } = useDAWStore(useShallow(state => ({
    theme: state.theme,
    toggleTheme: state.toggleTheme,
    getProjectData: state.getProjectData,
    loadProject: state.loadProject,
    projectName: state.projectName,
    tracks: state.tracks,
    clips: state.clips,
    recordSettings: state.recordSettings,
    updateRecordSettings: state.updateRecordSettings,
  })));
  const [githubToken, setGithubToken] = useState(sessionStorage.getItem('github_token') || '');
  const [githubRepo, setGithubRepo] = useState(localStorage.getItem('github_repo') || '');
  const [githubPath, setGithubPath] = useState(localStorage.getItem('github_path') || 'webdaw_project.duckdaw');
  const [githubBranch, setGithubBranch] = useState(localStorage.getItem('github_branch') || 'main');
  const [githubStrategy, setGithubStrategy] = useState<GitHubStrategy>((localStorage.getItem('github_strategy') as GitHubStrategy) || 'auto');
  const [githubLogin, setGithubLogin] = useState<string | null>(sessionStorage.getItem('github_login'));
  const [remoteInfo, setRemoteInfo] = useState<RemoteFileInfo | null>(null);
  const [syncStatus, setSyncStatus] = useState<{ label: string; loaded: number; total: number } | null>(null);
  const [conflict, setConflict] = useState<{ message: string; remote?: RemoteFileInfo } | null>(null);
  const [newPath, setNewPath] = useState('');
  const [showAbout, setShowAbout] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const [snapshots, setSnapshots] = useState<RecoverySnapshotSummary[]>([]);
  const [templateCount, setTemplateCount] = useState(0);
  const [storageUsage, setStorageUsage] = useState<{ usage: number; quota: number } | null>(null);
  const [midiInputs, setMidiInputs] = useState<MidiInputInfo[]>([]);
  const [audioInputs, setAudioInputs] = useState<AudioInputDevice[]>([]);
  const [audioInfo, setAudioInfo] = useState<{ state: string; sampleRate: number | null; baseLatency: number | null; outputLatency: number | null }>({
    state: 'unknown', sampleRate: null, baseLatency: null, outputLatency: null,
  });

  const refreshAudioInfo = React.useCallback(() => {
    try {
      const context = Tone.getContext();
      const raw = context.rawContext as unknown as AudioContext;
      setAudioInfo({
        state: context.state ?? raw?.state ?? 'unknown',
        sampleRate: raw?.sampleRate ?? context.sampleRate ?? null,
        baseLatency: typeof raw?.baseLatency === 'number' ? raw.baseLatency : null,
        outputLatency: typeof (raw as { outputLatency?: number })?.outputLatency === 'number'
          ? (raw as unknown as { outputLatency: number }).outputLatency
          : null,
      });
    } catch {
      setAudioInfo({ state: 'unavailable', sampleRate: null, baseLatency: null, outputLatency: null });
    }
    listMidiInputs().then(setMidiInputs).catch(() => setMidiInputs([]));
    listAudioInputDevices().then(setAudioInputs).catch(() => setAudioInputs([]));
  }, []);

  const refreshStorageInfo = React.useCallback(() => {
    listRecoverySnapshots().then(setSnapshots).catch(() => setSnapshots([]));
    getTemplates().then(list => setTemplateCount(list.length)).catch(() => setTemplateCount(0));
    if (navigator.storage?.estimate) {
      navigator.storage.estimate().then(estimate => {
        setStorageUsage({ usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 });
      }).catch(() => setStorageUsage(null));
    }
  }, []);

  useEffect(() => {
    refreshStorageInfo();
    refreshAudioInfo();
  }, [refreshStorageInfo, refreshAudioInfo]);

  const handleExportLocal = async () => {
    try {
      const result = await saveProject(false);
      if (result === 'saved') toast.success('Project saved');
      else if (result === 'downloaded') toast.success('Project downloaded');
    } catch(error) {
      toast.error(`Failed to export project: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleImportLocal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !(await confirmDiscardChanges())) return;
    try {
      if (file.name.endsWith('.duckdaw') || file.name.endsWith('.zip')) {
        const pkg = await loadDuckDawPackage(file);
        loadProject(pkg.project); 
      } else {
        const text = await file.text();
        const json = JSON.parse(text);
        validatePersistedProjectState(json);
        loadProject(json);
        useDAWStore.getState().setDirty(true);
      }
      resetHistory();
      await clearSavedFileHandle();
      toast.success('Project loaded successfully');
      onClose();
    } catch(error) {
      toast.error(`Failed to load project: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const saveGithubSettings = (overrides?: Partial<{ path: string }>) => {
    const nextPath = overrides?.path ?? githubPath;
    sessionStorage.setItem('github_token', githubToken);
    sessionStorage.setItem('github_login', githubLogin || '');
    localStorage.setItem('github_repo', githubRepo);
    localStorage.setItem('github_path', nextPath);
    localStorage.setItem('github_branch', githubBranch || 'main');
    localStorage.setItem('github_strategy', githubStrategy);
    if (overrides?.path) setGithubPath(overrides.path);
  };

  const githubConfig = (overrides?: Partial<{ path: string }>) => ({
    token: githubToken,
    repo: githubRepo,
    path: overrides?.path ?? githubPath,
    branch: githubBranch || 'main',
    strategy: githubStrategy,
  });

  const validateConfig = () => {
    if (!githubToken || !githubRepo || !githubPath) {
      toast.error('Please fill in token, repo (owner/repo), and path');
      return false;
    }
    return true;
  };

  const handleValidateToken = async () => {
    if (!githubToken.trim()) {
      toast.error('Enter a personal access token first');
      return;
    }
    try {
      const user = await validateGitHubToken(githubToken);
      setGithubLogin(user.login);
      sessionStorage.setItem('github_login', user.login);
      toast.success(`Signed in to GitHub as ${user.login}`);
    } catch (error) {
      setGithubLogin(null);
      sessionStorage.removeItem('github_login');
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handleSignOut = () => {
    abortRef.current?.abort();
    sessionStorage.removeItem('github_token');
    sessionStorage.removeItem('github_login');
    setGithubToken('');
    setGithubLogin(null);
    setRemoteInfo(null);
    setConflict(null);
    setSyncStatus(null);
    toast.success('Signed out of GitHub');
  };

  const refreshRemote = async (overrides?: Partial<{ path: string }>) => {
    if (!validateConfig()) return;
    saveGithubSettings(overrides);
    try {
      const info = await getRemoteFileInfo(githubConfig(overrides));
      setRemoteInfo(info);
      toast.success(info.exists ? 'Remote project info loaded' : 'No remote project at this path yet');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const performSave = async (options: { force?: boolean; expectedSha?: string; pathOverride?: string } = {}) => {
    const activePath = options.pathOverride ?? githubPath;
    if (!validateConfig()) return;
    saveGithubSettings(options.pathOverride ? { path: activePath } : undefined);
    const controller = new AbortController();
    abortRef.current = controller;
    setConflict(null);
    setSyncStatus({ label: 'Packaging project…', loaded: 0, total: 1 });
    try {
      const blob = await createDuckDawPackage();
      const result = await uploadGitHubPackage(blob, githubConfig({ path: activePath }), {
        signal: controller.signal,
        force: options.force,
        expectedSha: options.expectedSha,
        onProgress: info => setSyncStatus({ label: info.phase, loaded: info.loaded, total: info.total }),
      });
      const skipped = result.skippedUnchanged ? ` (${result.skippedUnchanged} unchanged samples reused)` : '';
      toast.success(
        <span>
          Saved to GitHub{skipped}{' '}
          {result.commitUrl && <a className="underline" href={result.commitUrl} target="_blank" rel="noreferrer">view commit</a>}
        </span>,
      );
      await refreshRemote({ path: activePath });
    } catch (error: any) {
      if (error?.name === 'AbortError') {
        toast.error('GitHub upload cancelled');
      } else if (error instanceof GitHubConflictError) {
        setConflict({ message: error.message, remote: error.remote });
      } else {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSyncStatus(null);
    }
  };

  const handleGithubSave = () => performSave();

  const loadRemoteIntoProject = async (overrides?: Partial<{ path: string }>) => {
    if (!validateConfig()) return;
    if (!(await confirmDiscardChanges())) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setConflict(null);
    setSyncStatus({ label: 'Downloading remote project…', loaded: 0, total: 1 });
    try {
      const blob = await downloadGitHubPackage(githubConfig(overrides), {
        signal: controller.signal,
        onProgress: info => setSyncStatus({ label: info.phase, loaded: info.loaded, total: Math.max(1, info.total) }),
      });
      const pkg = await loadDuckDawPackage(blob);
      useDAWStore.getState().loadProject(pkg.project);
      useDAWStore.getState().setProjectName(pkg.manifest.name || useDAWStore.getState().projectName);
      resetHistory();
      await clearSavedFileHandle();
      saveGithubSettings(overrides);
      toast.success('Project loaded from GitHub');
      onClose();
    } catch (error: any) {
      if (error?.name === 'AbortError') toast.error('GitHub download cancelled');
      else toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSyncStatus(null);
    }
  };

  const handleGithubLoad = () => loadRemoteIntoProject();

  const cancelSync = () => {
    abortRef.current?.abort();
  };

  const progressPercent = syncStatus && syncStatus.total > 0
    ? Math.min(100, Math.round((syncStatus.loaded / syncStatus.total) * 100))
    : 0;

  if (showAbout) return <AboutModal onClose={() => setShowAbout(false)} />;

  return (
    <Dialog isOpen onClose={onClose} labelledBy={titleId} overlayClassName="bg-black/60 z-50" className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-800 rounded-lg shadow-xl w-full max-w-md max-h-[88vh] flex flex-col overflow-hidden text-neutral-800 dark:text-neutral-200">
        <div className="flex items-center justify-between p-4 border-b border-neutral-300 dark:border-neutral-800">
          <h2 id={titleId} className="text-lg font-bold">Settings</h2>
          <button aria-label="Close settings" onClick={onClose} className="p-1 hover:bg-neutral-200 dark:hover:bg-neutral-800 rounded">
            <X size={20} />
          </button>
        </div>

        <div className="p-4 space-y-6 overflow-y-auto">
          {/* Appearance Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold uppercase text-neutral-500">Appearance</h3>
            <div className="flex items-center justify-between bg-neutral-200 dark:bg-neutral-800 p-3 rounded-lg">
              <span>Theme</span>
              <div className="flex items-center gap-1">
                 <button 
                    title="System Theme"
                    aria-label="System theme"
                    aria-pressed={theme === 'system'}
                    className={`w-8 h-8 rounded flex flex-col items-center justify-center transition-colors ${theme === 'system' ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-500 hover:bg-neutral-400 dark:hover:bg-neutral-600'}`}
                    onClick={() => toggleTheme('system')}
                 >
                    <div className="text-[12px] font-bold leading-none select-none">A</div>
                 </button>
                 <button 
                    title="Light Theme"
                    aria-label="Light theme"
                    aria-pressed={theme === 'light'}
                    className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${theme === 'light' ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-500 hover:bg-neutral-400 dark:hover:bg-neutral-600'}`}
                    onClick={() => toggleTheme('light')}
                 >
                    <div className="w-4 h-4 rounded-full border-[3px] border-current bg-white" />
                 </button>
                 <button 
                    title="Dark Theme"
                    aria-label="Dark theme"
                    aria-pressed={theme === 'dark'}
                    className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${theme === 'dark' ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-500 hover:bg-neutral-400 dark:hover:bg-neutral-600'}`}
                    onClick={() => toggleTheme('dark')}
                 >
                    <div className="w-4 h-4 rounded-full border-[3px] border-current bg-black" />
                 </button>
              </div>
            </div>
          </div>



          {/* Local Project Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold uppercase text-neutral-500">Local Project</h3>
            <div className="flex gap-2">
              <button 
                onClick={handleExportLocal}
                className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors"
              >
                <FileDown size={16} /> Save File
              </button>
              <label className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors cursor-pointer">
                <FileUp size={16} /> Load File
                <input type="file" accept=".json,.duckdaw,.zip" className="hidden" onChange={handleImportLocal} />
              </label>
            </div>
          </div>

          {/* Audio & Devices Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold uppercase text-neutral-500">Audio &amp; Devices</h3>
              <button
                type="button"
                onClick={refreshAudioInfo}
                className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-emerald-500 transition-colors"
              >
                <RefreshCw size={12} /> Refresh
              </button>
            </div>
            <div className="bg-neutral-200 dark:bg-neutral-800 rounded-lg p-3 space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                <span className="text-neutral-500">Engine state</span>
                <span className={audioInfo.state === 'running' ? 'text-emerald-500 font-semibold' : 'text-amber-500 font-semibold'}>{audioInfo.state}</span>
                <span className="text-neutral-500">Sample rate</span>
                <span>{audioInfo.sampleRate ? `${audioInfo.sampleRate} Hz` : '—'}</span>
                <span className="text-neutral-500">Base latency</span>
                <span>{audioInfo.baseLatency !== null ? `${(audioInfo.baseLatency * 1000).toFixed(1)} ms` : '—'}</span>
                <span className="text-neutral-500">Output latency</span>
                <span>{audioInfo.outputLatency !== null ? `${(audioInfo.outputLatency * 1000).toFixed(1)} ms` : '—'}</span>
              </div>
              <div className="space-y-1.5 pt-1">
                <label className="flex items-center justify-between gap-2">
                  <span className="text-neutral-500 whitespace-nowrap">Default MIDI input</span>
                  <select
                    aria-label="Default MIDI input device"
                    value={recordSettings.midiDeviceId ?? ''}
                    onChange={e => updateRecordSettings({ midiDeviceId: e.target.value || null })}
                    className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 outline-none focus:border-emerald-500"
                  >
                    <option value="">First available device</option>
                    {midiInputs.map(input => (
                      <option key={input.id} value={input.id}>{input.name}{input.manufacturer ? ` (${input.manufacturer})` : ''}</option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center justify-between gap-2">
                  <span className="text-neutral-500 whitespace-nowrap">Default microphone</span>
                  <select
                    aria-label="Default microphone"
                    value={recordSettings.micDeviceId ?? ''}
                    onChange={e => updateRecordSettings({ micDeviceId: e.target.value || null })}
                    className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 outline-none focus:border-emerald-500"
                  >
                    <option value="">System default microphone</option>
                    {audioInputs.map(device => (
                      <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                    ))}
                  </select>
                </label>
                {midiInputs.length === 0 && (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">No MIDI inputs detected. Connect a device and refresh, then allow MIDI access when recording.</p>
                )}
                {audioInputs.length === 0 && (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">No microphone detected yet. Microphone labels appear after granting browser access.</p>
                )}
              </div>
            </div>
          </div>

          {/* Shortcuts Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold uppercase text-neutral-500">Keyboard</h3>
            <button
              type="button"
              onClick={() => {
                onClose();
                getUiHandlers().openShortcuts();
              }}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors"
            >
              <Keyboard size={16} /> Customize Keyboard Shortcuts…
            </button>
          </div>

          {/* Storage & Recovery Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold uppercase text-neutral-500">Storage & Recovery</h3>
            <div className="bg-neutral-200 dark:bg-neutral-800 rounded-lg p-3 space-y-2 text-xs">
              {storageUsage && (
                <div className="flex items-center justify-between">
                  <span>Browser storage</span>
                  <span className={storageUsage.quota > 0 && storageUsage.usage / storageUsage.quota > 0.8 ? 'text-amber-500 font-semibold' : ''}>
                    {(storageUsage.usage / 1048576).toFixed(1)} MB / {(storageUsage.quota / 1048576).toFixed(0)} MB
                  </span>
                </div>
              )}
              <div className="max-h-32 overflow-y-auto space-y-1">
                {snapshots.length === 0 && <p className="text-neutral-500">No autosave snapshots stored.</p>}
                {snapshots.map(snapshot => (
                  <div key={snapshot.id} className="flex items-center justify-between gap-2 bg-neutral-100 dark:bg-neutral-900 rounded px-2 py-1">
                    <span className="truncate" title={snapshot.name}>
                      {snapshot.name} · {new Date(snapshot.updatedAt).toLocaleString()}
                    </span>
                    <span className="flex items-center gap-1 flex-shrink-0">
                      <button
                        onClick={async () => {
                          if (!(await confirmDiscardChanges())) return;
                          try {
                            await restoreRecoverySnapshot(snapshot.id);
                            toast.success('Snapshot restored');
                            onClose();
                          } catch (error) {
                            toast.error(`Restore failed: ${error instanceof Error ? error.message : String(error)}`);
                          }
                        }}
                        className="px-1.5 py-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-500"
                      >
                        Restore
                      </button>
                      <button
                        onClick={async () => {
                          await deleteRecoverySnapshot(snapshot.id);
                          refreshStorageInfo();
                        }}
                        className="px-1.5 py-0.5 rounded bg-neutral-300 dark:bg-neutral-700 hover:bg-red-500 hover:text-white"
                      >
                        Delete
                      </button>
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={async () => {
                    await clearRecoverySnapshot();
                    refreshStorageInfo();
                    toast.success('Recovery snapshots cleared');
                  }}
                  className="px-2 py-1 rounded bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-600"
                >
                  Clear snapshots
                </button>
                <button
                  onClick={async () => {
                    await clearRecentProjects();
                    refreshStorageInfo();
                    toast.success('Recent projects cleared');
                  }}
                  className="px-2 py-1 rounded bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-600"
                >
                  Clear recent projects
                </button>
                <button
                  disabled={templateCount === 0}
                  onClick={async () => {
                    for (let i = templateCount - 1; i >= 0; i--) await deleteTemplate(i);
                    refreshStorageInfo();
                    toast.success('Templates cleared');
                  }}
                  className="px-2 py-1 rounded bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-600 disabled:opacity-40"
                >
                  Clear templates ({templateCount})
                </button>
              </div>
            </div>
          </div>

          {/* GitHub Sync Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold uppercase text-neutral-500">GitHub Sync</h3>
              {githubLogin && (
                <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                  Signed in as {githubLogin}
                  <button type="button" onClick={handleSignOut} className="ml-1 inline-flex items-center gap-0.5 text-red-500 hover:underline" title="Clear GitHub token" aria-label="Clear GitHub token">
                    <LogOut size={11} /> Clear GitHub token
                  </button>
                </span>
              )}
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex gap-2">
                <input
                  type="password"
                  aria-label="GitHub personal access token"
                  placeholder="Personal Access Token"
                  value={githubToken}
                  onChange={(e) => setGithubToken(e.target.value)}
                  className="flex-1 min-w-0 bg-neutral-200 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-3 py-2 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={handleValidateToken}
                  className="px-3 py-2 rounded bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 whitespace-nowrap"
                >
                  Validate
                </button>
              </div>
              <input
                type="text"
                aria-label="GitHub repository"
                placeholder="Repository (e.g. user/repo)"
                value={githubRepo}
                onChange={(e) => setGithubRepo(e.target.value)}
                className="w-full bg-neutral-200 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-3 py-2 outline-none focus:border-emerald-500"
              />
              <div className="grid grid-cols-[1fr_110px] gap-2">
                <input
                  type="text"
                  aria-label="GitHub project file path"
                  placeholder="Path (project.duckdaw or folder/)"
                  value={githubPath}
                  onChange={(e) => setGithubPath(e.target.value)}
                  className="w-full bg-neutral-200 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-3 py-2 outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  aria-label="GitHub branch"
                  placeholder="main"
                  value={githubBranch}
                  onChange={(e) => setGithubBranch(e.target.value)}
                  className="w-full bg-neutral-200 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-3 py-2 outline-none focus:border-emerald-500"
                />
              </div>
              <label className="flex items-center gap-2">
                <span className="text-neutral-500 whitespace-nowrap">Storage layout</span>
                <select
                  aria-label="GitHub storage layout"
                  value={githubStrategy}
                  onChange={(e) => setGithubStrategy(e.target.value as GitHubStrategy)}
                  className="flex-1 bg-neutral-200 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1.5 outline-none focus:border-emerald-500"
                >
                  <option value="auto">Auto (folder for audio/large projects)</option>
                  <option value="single">Single .duckdaw file</option>
                  <option value="folder">Folder via Git Data API (dedupes samples)</option>
                </select>
              </label>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Folder layout stores manifest/project JSON plus content-addressed sample blobs, so unchanged audio is not re-uploaded.
                The token stays only in this browser session and is cleared when the tab closes or you clear it; avoid using it on untrusted pages.
              </p>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={Boolean(syncStatus)}
                  onClick={handleGithubSave}
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-neutral-800 text-white dark:bg-neutral-200 dark:text-black hover:bg-neutral-700 dark:hover:bg-neutral-300 rounded transition-colors disabled:opacity-50"
                >
                  <CloudUpload size={16} /> Save to GitHub
                </button>
                <button
                  type="button"
                  disabled={Boolean(syncStatus)}
                  onClick={handleGithubLoad}
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2 border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-200 dark:hover:bg-neutral-800 rounded transition-colors disabled:opacity-50"
                >
                  <CloudDownload size={16} /> Load from GitHub
                </button>
                <button
                  type="button"
                  disabled={Boolean(syncStatus)}
                  onClick={() => refreshRemote()}
                  title="Check remote status"
                  aria-label="Check remote status"
                  className="px-2.5 py-2 border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-200 dark:hover:bg-neutral-800 rounded transition-colors disabled:opacity-50"
                >
                  <RefreshCw size={16} />
                </button>
              </div>

              <div className="bg-neutral-200 dark:bg-neutral-800 rounded-lg p-2.5 space-y-1">
                <div>
                  <span className="font-semibold">Local:</span> {projectName} · {tracks.length} tracks · {clips.length} clips
                </div>
                {remoteInfo ? (
                  <div className="space-y-0.5">
                    {remoteInfo.exists ? (
                      <>
                        <div>
                          <span className="font-semibold">Remote:</span> {remoteInfo.path}@{remoteInfo.branch} ({remoteInfo.layout})
                          {remoteInfo.sha && <> · sha {remoteInfo.sha.slice(0, 8)}</>}
                          {typeof remoteInfo.size === 'number' && <> · {(remoteInfo.size / 1024).toFixed(1)} KB</>}
                        </div>
                        {(remoteInfo.updatedAt || remoteInfo.commitMessage) && (
                          <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                            {remoteInfo.updatedAt && new Date(remoteInfo.updatedAt).toLocaleString()}
                            {remoteInfo.commitAuthor && <> · {remoteInfo.commitAuthor}</>}
                            {remoteInfo.commitMessage && <> · {remoteInfo.commitMessage.split('\n')[0]}</>}
                            {remoteInfo.commitUrl && (
                              <> · <a className="text-emerald-500 hover:underline" href={remoteInfo.commitUrl} target="_blank" rel="noreferrer">commit</a></>
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <div><span className="font-semibold">Remote:</span> no project at this path yet</div>
                    )}
                  </div>
                ) : (
                  <div className="text-neutral-500">Remote status not checked. Use the refresh button before overwriting.</div>
                )}
              </div>

              {syncStatus && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="capitalize">{syncStatus.label}… {progressPercent}%</span>
                    <button type="button" onClick={cancelSync} className="text-red-500 hover:underline">Cancel</button>
                  </div>
                  <div className="h-1.5 bg-neutral-300 dark:bg-neutral-700 rounded-full overflow-hidden">
                    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${progressPercent}%` }} />
                  </div>
                </div>
              )}

              {conflict && (
                <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-2.5 space-y-2">
                  <div className="font-semibold text-amber-700 dark:text-amber-300">Sync conflict</div>
                  <div>{conflict.message}</div>
                  {conflict.remote?.exists && (
                    <div className="text-[11px]">
                      Remote: sha {conflict.remote.sha?.slice(0, 8) ?? 'folder'}, {typeof conflict.remote.size === 'number' ? `${(conflict.remote.size / 1024).toFixed(1)} KB` : 'folder layout'}
                      {conflict.remote.updatedAt && <>, updated {new Date(conflict.remote.updatedAt).toLocaleString()}</>}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => performSave({ force: true, expectedSha: conflict.remote?.sha })}
                      className="px-2 py-1 rounded bg-amber-600 text-white hover:bg-amber-500"
                    >
                      Keep local (overwrite remote)
                    </button>
                    <button
                      type="button"
                      onClick={() => loadRemoteIntoProject()}
                      className="px-2 py-1 rounded bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-600"
                    >
                      Load remote (discard local)
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      aria-label="New GitHub path for local copy"
                      placeholder="New path (e.g. project-copy.duckdaw)"
                      value={newPath}
                      onChange={e => setNewPath(e.target.value)}
                      className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                    />
                    <button
                      type="button"
                      disabled={!newPath.trim()}
                      onClick={() => performSave({ pathOverride: newPath.trim() })}
                      className="px-2 py-1 rounded bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-600 disabled:opacity-40"
                    >
                      Save as new path
                    </button>
                  </div>
                </div>
              )}

              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Use a <a href="https://github.com/settings/tokens" target="_blank" rel="noreferrer" className="text-emerald-500 hover:underline">Classic PAT</a> or fine-grained token with Contents read/write permission. Errors 401/403/404/409/422/429 are reported with recovery hints.
              </p>
            </div>
          </div>

          {/* About Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold uppercase text-neutral-500">About</h3>
            <button
              type="button"
              onClick={() => setShowAbout(true)}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 rounded transition-colors"
            >
              <Info size={16} /> About DuckDAW
            </button>
          </div>
        </div>
    </Dialog>
  );
}
