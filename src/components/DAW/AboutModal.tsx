import React, { useState } from 'react';
import { X, Info, GitBranch, Hash, Tag, Github, ExternalLink } from 'lucide-react';
import { Dialog } from '../ui/Dialog';
import { BUILD_INFO, type AppBuildInfo } from '../../lib/buildInfo';

function formatDate(value: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export function AboutModal({ onClose, info = BUILD_INFO }: { onClose: () => void; info?: AppBuildInfo }) {
  const titleId = React.useId();
  const [avatarFailed, setAvatarFailed] = useState(false);
  const initials = info.authorName.trim().slice(0, 2).toUpperCase() || '?';
  const commitUrl = info.repositoryUrl && info.commitFull
    ? `${info.repositoryUrl}/commit/${info.commitFull}`
    : null;
  const branchUrl = info.repositoryUrl && info.branch && info.branch !== 'HEAD' && info.branch !== 'unknown'
    ? `${info.repositoryUrl}/tree/${encodeURIComponent(info.branch)}`
    : null;
  const tagUrl = info.repositoryUrl && info.tag
    ? `${info.repositoryUrl}/tree/${encodeURIComponent(info.tag)}`
    : null;

  return (
    <Dialog
      isOpen
      onClose={onClose}
      labelledBy={titleId}
      overlayClassName="bg-black/60 z-[60]"
      className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-800 rounded-lg shadow-xl w-full max-w-sm max-h-[88vh] flex flex-col overflow-hidden text-neutral-800 dark:text-neutral-200"
    >
      <div className="flex items-center justify-between p-4 border-b border-neutral-300 dark:border-neutral-800">
        <div className="flex items-center gap-2">
          <Info size={18} className="text-emerald-500" />
          <h2 id={titleId} className="text-lg font-bold">About DuckDAW</h2>
        </div>
        <button
          aria-label="Close about"
          onClick={onClose}
          className="p-1 hover:bg-neutral-200 dark:hover:bg-neutral-800 rounded"
        >
          <X size={20} />
        </button>
      </div>

      <div className="p-4 space-y-5 overflow-y-auto text-sm">
        <div className="flex items-center gap-3 bg-neutral-200 dark:bg-neutral-800 p-3 rounded-lg">
          {info.authorAvatarUrl && !avatarFailed ? (
            <img
              src={info.authorAvatarUrl}
              alt={info.authorName}
              onError={() => setAvatarFailed(true)}
              className="w-12 h-12 rounded-full object-cover border border-neutral-300 dark:border-neutral-700 bg-neutral-300 dark:bg-neutral-700"
            />
          ) : (
            <div
              aria-hidden="true"
              className="w-12 h-12 rounded-full border border-neutral-300 dark:border-neutral-700 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold"
            >
              {initials}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs uppercase text-neutral-500">Author</div>
            <div className="font-semibold truncate">{info.authorName}</div>
            {info.authorUrl && (
              <a
                href={info.authorUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-emerald-500 hover:underline"
              >
                <Github size={12} /> {info.authorName}
                <ExternalLink size={10} />
              </a>
            )}
          </div>
        </div>

        <div className="bg-neutral-200 dark:bg-neutral-800 rounded-lg p-3 space-y-2 text-xs">
          <div className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-2 items-start">
            <span className="text-neutral-500">Version</span>
            <span className="font-mono">{info.version}</span>

            <span className="text-neutral-500 flex items-center gap-1"><GitBranch size={12} /> Branch</span>
            <span className="flex flex-wrap items-center gap-1.5 min-w-0">
              {branchUrl ? (
                <a href={branchUrl} target="_blank" rel="noreferrer" className="font-mono text-emerald-500 hover:underline break-all">
                  {info.branch}
                </a>
              ) : (
                <span className="font-mono break-all">{info.branch}</span>
              )}
              {info.dirty && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                  dirty
                </span>
              )}
            </span>

            <span className="text-neutral-500 flex items-center gap-1"><Hash size={12} /> Commit</span>
            <span className="min-w-0">
              {commitUrl ? (
                <a
                  href={commitUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={info.commitFull}
                  className="font-mono text-emerald-500 hover:underline"
                >
                  {info.commit}
                </a>
              ) : (
                <span className="font-mono" title={info.commitFull || undefined}>{info.commit}</span>
              )}
            </span>

            <span className="text-neutral-500 flex items-center gap-1"><Tag size={12} /> Tag</span>
            <span className="min-w-0 break-all">
              {info.tag ? (
                tagUrl ? (
                  <a href={tagUrl} target="_blank" rel="noreferrer" className="font-mono text-emerald-500 hover:underline">
                    {info.tag}
                  </a>
                ) : (
                  <span className="font-mono">{info.tag}</span>
                )
              ) : (
                <span className="text-neutral-500">No tag</span>
              )}
            </span>

            <span className="text-neutral-500">Committed</span>
            <span>{formatDate(info.commitDate)}</span>

            <span className="text-neutral-500">Built</span>
            <span>{formatDate(info.builtAt)}</span>
          </div>

          {info.commitSubject && (
            <div className="pt-2 border-t border-neutral-300 dark:border-neutral-700">
              <div className="text-neutral-500 mb-1">Latest commit message</div>
              <div className="break-words">{info.commitSubject}</div>
            </div>
          )}
        </div>

        {info.repositoryUrl && (
          <a
            href={info.repositoryUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1.5 text-xs text-neutral-500 hover:text-emerald-500 transition-colors"
          >
            <Github size={14} /> {info.repositoryUrl.replace(/^https?:\/\//, '')}
            <ExternalLink size={10} />
          </a>
        )}
      </div>
    </Dialog>
  );
}
