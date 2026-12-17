import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useDAWStore, beginGesture, commitGesture, cancelGesture, Clip } from '../../store/dawStore';
import { noteNameToMidi } from '../../lib/noteUtils';
import { startPointerDrag } from '../../lib/pointerDrag';
import { AudioWaveform } from './AudioWaveform';
import { clipLoopLength, expandClipNotes } from '../../lib/clipEdits';
import { useShallow } from 'zustand/react/shallow';

function ClipItemComponent({ clip, trackColor, onContextMenu, onDeletePrompt, onClipPointerDown }: { clip: Clip, trackColor: string, onContextMenu?: React.MouseEventHandler, key?: React.Key, onDeletePrompt?: (type: 'track'|'clip', id: string) => void, onClipPointerDown?: (e: React.PointerEvent, clip: Clip) => void }) {
  const { selectedClipIds, updateClip, deleteClip, zoom, snapToGrid, snapGridSize } = useDAWStore(useShallow(state => ({
    selectedClipIds: state.selectedClipIds,
    updateClip: state.updateClip,
    deleteClip: state.deleteClip,
    zoom: state.zoom,
    snapToGrid: state.snapToGrid,
    snapGridSize: state.snapGridSize
  })));

  const isSelected = selectedClipIds.includes(clip.id);
  const PIXELS_PER_BEAT = zoom;
  const SNAP = snapToGrid ? snapGridSize : 0.015625;
  const [isEditing, setIsEditing] = useState(false);
  const [nameInput, setNameInput] = useState(clip.name || 'Clip');

  const fadeIn = Math.min(clip.duration, Math.max(0, clip.fadeIn ?? 0));
  const fadeOut = Math.min(clip.duration, Math.max(0, clip.fadeOut ?? 0));
  const loopLength = clipLoopLength(clip);
  const gain = clip.gain ?? 0;
  const previewNotes = clip.type === 'midi' ? expandClipNotes(clip) : [];

  const startFadeDrag = (e: React.PointerEvent, edge: 'in' | 'out') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const startFade = edge === 'in' ? fadeIn : fadeOut;
    startPointerDrag({
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      threshold: 0,
      onStart: () => beginGesture(edge === 'in' ? 'Adjust fade in' : 'Adjust fade out'),
      onMove: ({ dx }) => {
        const delta = (edge === 'in' ? dx : -dx) / PIXELS_PER_BEAT;
        const next = Math.max(0, Math.min(clip.duration, startFade + delta));
        updateClip(clip.id, edge === 'in' ? { fadeIn: next } : { fadeOut: next });
      },
      onEnd: () => commitGesture(),
      onCancel: () => cancelGesture(),
    });
  };

  const handleFadeKeyDown = (e: React.KeyboardEvent, edge: 'in' | 'out') => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    e.stopPropagation();
    const current = edge === 'in' ? fadeIn : fadeOut;
    const step = e.shiftKey ? 1 : 0.125;
    let next = current;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = clip.duration;
    else if (e.key === 'ArrowLeft') next = Math.max(0, current - step);
    else next = Math.min(clip.duration, current + step);
    beginGesture(edge === 'in' ? 'Adjust fade in' : 'Adjust fade out');
    updateClip(clip.id, edge === 'in' ? { fadeIn: next } : { fadeOut: next });
    commitGesture();
  };

  return (
    <div
      data-clip-id={clip.id}
      onPointerDown={(e) => {
          if (isEditing || e.button !== 0) return;
          if ((e.target as HTMLElement).closest('input,button,select,textarea')) return;
          onClipPointerDown?.(e, clip);
      }}
      onContextMenu={onContextMenu}
      onDoubleClick={(e) => {
          e.stopPropagation();
          if (clip.type === 'midi') {
              useDAWStore.getState().setBottomPanel('piano-roll');
          }
      }}
      className={`group absolute h-20 top-2 rounded-md border-2 overflow-hidden cursor-grab active:cursor-grabbing touch-none ${isSelected ? 'border-white z-10 shadow-lg' : 'border-transparent shadow-sm'}`}
      style={{
        left: `${clip.start * PIXELS_PER_BEAT}px`,
        width: `${clip.duration * PIXELS_PER_BEAT}px`,
        backgroundColor: trackColor,
        opacity: isSelected ? 0.9 : 0.7
      }}
      onClick={(e) => e.stopPropagation()}
    >
        <div className="px-2 py-1 text-xs font-bold text-black/60 truncate flex justify-between items-center gap-1 group relative z-10">
            {isEditing ? (
                <input
                    autoFocus
                    className="w-full bg-black/20 text-white outline-none rounded px-1"
                    value={nameInput}
                    onChange={e => setNameInput(e.target.value)}
                    onBlur={() => {
                        setIsEditing(false);
                        updateClip(clip.id, { name: nameInput.trim() || undefined });
                    }}
                    onKeyDown={e => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                    }}
                />
            ) : (
                <span
                    className="flex-1 truncate cursor-text"
                    onDoubleClick={(e) => {
                        e.stopPropagation();
                        setIsEditing(true);
                    }}
                >
                    {clip.name || (clip.type === 'midi' ? 'MIDI Clip' : 'Audio Clip')}
                </span>
            )}
            {!isEditing && (
                <span className="flex items-center gap-1 shrink-0 text-[9px] font-semibold text-black/50">
                    {gain !== 0 && <span title={`Clip gain ${gain.toFixed(1)} dB`}>{gain > 0 ? '+' : ''}{gain.toFixed(1)}dB</span>}
                    {clip.type === 'audio' && clip.reverse && <span title="Reversed">REV</span>}
                    {clip.loop && <span title="Loop repeat">LOOP</span>}
                </span>
            )}
            {!isEditing && (
                <button
                    aria-label="Delete clip"
                    onClick={(e) => {
                        e.stopPropagation();
                        if (onDeletePrompt) onDeletePrompt('clip', clip.id);
                        else deleteClip(clip.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:text-white transition-opacity ml-1 hover-only-actions"
                >
                    <Trash2 size={12} />
                </button>
            )}
        </div>

        {clip.type === 'midi' && clip.notes && (
            <div className="absolute bottom-1 left-2 pl-0 right-2 top-5 flex pointer-events-none">
                {previewNotes.map((note, index) => {
                    const midi = noteNameToMidi(note.note) ?? 60;
                    const yPct = Math.max(0, Math.min(100, ((midi - 36) / 48) * 100));
                    return (
                        <div
                            key={index}
                            className="absolute h-1 bg-black/60 dark:bg-white/60 rounded-full"
                            style={{
                                left: `${(note.start / clip.duration) * 100}%`,
                                width: `${Math.max(2, (note.duration / clip.duration) * 100)}%`,
                                bottom: `${yPct * 0.8}%`,
                                opacity: 0.35 + note.velocity * 0.65,
                            }}
                        />
                    );
                })}
            </div>
        )}

        {clip.type === 'audio' && (
            <div className="absolute inset-x-0 bottom-2 top-6 flex items-center justify-start opacity-30 pointer-events-none overflow-hidden">
                 <div style={{ width: clip.originalDuration ? `${(clip.originalDuration / clip.duration) * 100}%` : '100%', height: '100%', left: `-${((clip.offset ?? 0) / clip.duration) * 100}%`, position: 'absolute', transform: clip.reverse ? 'scaleX(-1)' : undefined }}>
                     <AudioWaveform url={clip.bufferUrl} />
                 </div>
            </div>
        )}

        {/* Loop repeat boundaries */}
        {clip.loop && loopLength > 0 && loopLength < clip.duration && (
            <div className="absolute inset-0 pointer-events-none z-[1]">
                {Array.from({ length: Math.ceil(clip.duration / loopLength) - 1 }).map((_, index) => (
                    <div
                        key={index}
                        className="absolute top-5 bottom-1 w-px bg-black/25 dark:bg-white/25"
                        style={{ left: `${((index + 1) * loopLength / clip.duration) * 100}%` }}
                    />
                ))}
            </div>
        )}

        {/* Fade envelopes */}
        {fadeIn > 0 && (
            <div
                className="absolute left-0 top-0 bottom-0 pointer-events-none z-[2]"
                style={{ width: `${(fadeIn / clip.duration) * 100}%`, background: 'linear-gradient(to right, rgba(0,0,0,0.45), rgba(0,0,0,0))' }}
            >
                <svg className="w-full h-full" preserveAspectRatio="none" viewBox="0 0 100 100">
                    <line x1="0" y1="100" x2="100" y2="0" stroke="rgba(255,255,255,0.8)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
                </svg>
            </div>
        )}
        {fadeOut > 0 && (
            <div
                className="absolute right-0 top-0 bottom-0 pointer-events-none z-[2]"
                style={{ width: `${(fadeOut / clip.duration) * 100}%`, background: 'linear-gradient(to left, rgba(0,0,0,0.45), rgba(0,0,0,0))' }}
            >
                <svg className="w-full h-full" preserveAspectRatio="none" viewBox="0 0 100 100">
                    <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(255,255,255,0.8)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
                </svg>
            </div>
        )}

        {/* Fade handles */}
        <div
            role="slider"
            tabIndex={0}
            aria-label="Fade in"
            aria-valuemin={0}
            aria-valuemax={clip.duration}
            aria-valuenow={fadeIn}
            title="Drag to set fade in (arrow keys adjust)"
            className={`absolute top-0 w-2.5 h-2.5 -translate-x-1/2 rounded-full bg-white border border-black/40 cursor-ew-resize z-30 touch-none transition-opacity ${fadeIn > 0 || isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover-only-actions'}`}
            style={{ left: `${fadeIn * PIXELS_PER_BEAT}px` }}
            onPointerDown={(e) => startFadeDrag(e, 'in')}
            onKeyDown={(e) => handleFadeKeyDown(e, 'in')}
        />
        <div
            role="slider"
            tabIndex={0}
            aria-label="Fade out"
            aria-valuemin={0}
            aria-valuemax={clip.duration}
            aria-valuenow={fadeOut}
            title="Drag to set fade out (arrow keys adjust)"
            className={`absolute top-0 w-2.5 h-2.5 -translate-x-1/2 rounded-full bg-white border border-black/40 cursor-ew-resize z-30 touch-none transition-opacity ${fadeOut > 0 || isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover-only-actions'}`}
            style={{ left: `${(clip.duration - fadeOut) * PIXELS_PER_BEAT}px` }}
            onPointerDown={(e) => startFadeDrag(e, 'out')}
            onKeyDown={(e) => handleFadeKeyDown(e, 'out')}
        />

        {/* Resize Handles */}
        <div
            className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/50 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity z-20 touch-none hover-only-actions"
            onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button !== 0) return;
                const startBeat = clip.start;
                const startDur = clip.duration;
                const startOffset = clip.offset ?? 0;
                startPointerDrag({
                    startX: e.clientX,
                    startY: e.clientY,
                    pointerId: e.pointerId,
                    threshold: 0,
                    onStart: () => beginGesture('Trim clip'),
                    onMove: ({ dx, shiftKey }) => {
                        const diffBeats = dx / PIXELS_PER_BEAT;
                        const snappedDiff = shiftKey ? diffBeats : Math.round(diffBeats / SNAP) * SNAP;
                        const newStart = Math.max(0, startBeat + snappedDiff);
                        let newDur = startBeat + startDur - newStart;
                        const appliedDiff = newStart - startBeat;
                        if (clip.type === 'audio') {
                            const newOffset = Math.max(0, startOffset + appliedDiff);
                            const trimmedDiff = newOffset - startOffset;
                            const adjustedStart = startBeat + trimmedDiff;
                            newDur = startBeat + startDur - adjustedStart;
                            if (newDur > 0) {
                                updateClip(clip.id, { start: adjustedStart, duration: newDur, offset: newOffset });
                            }
                            return;
                        }
                        if (newDur > 0) {
                            updateClip(clip.id, { start: newStart, duration: newDur });
                        }
                    },
                    onEnd: () => commitGesture(),
                    onCancel: () => cancelGesture(),
                });
            }}
        />
        <div
            className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/50 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity z-20 touch-none hover-only-actions"
            title="Drag to resize · Alt+drag to loop repeat"
            onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button !== 0) return;
                const startDur = clip.duration;
                const sourceLength = loopLength;
                startPointerDrag({
                    startX: e.clientX,
                    startY: e.clientY,
                    pointerId: e.pointerId,
                    threshold: 0,
                    onStart: () => beginGesture('Resize clip'),
                    onMove: ({ dx, altKey, shiftKey }) => {
                        const diffBeats = dx / PIXELS_PER_BEAT;
                        let newDur = shiftKey
                            ? Math.max(0.015625, startDur + diffBeats)
                            : Math.max(SNAP, Math.round((startDur + diffBeats) / SNAP) * SNAP);
                        if (altKey) {
                            const shouldLoop = newDur > sourceLength + 0.001;
                            updateClip(clip.id, {
                                duration: newDur,
                                loop: shouldLoop,
                                loopLength: shouldLoop ? sourceLength : undefined,
                            });
                            return;
                        }
                        if (clip.type === 'audio' && clip.originalDuration && !clip.loop) {
                            newDur = Math.min(newDur, clip.originalDuration - (clip.offset ?? 0));
                        }
                        updateClip(clip.id, { duration: newDur });
                    },
                    onEnd: () => commitGesture(),
                    onCancel: () => cancelGesture(),
                });
            }}
        />
    </div>
  );
}

export const ClipItem = React.memo(ClipItemComponent);
