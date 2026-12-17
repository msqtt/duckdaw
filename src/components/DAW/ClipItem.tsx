import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useDAWStore, beginGesture, commitGesture, cancelGesture, Clip } from '../../store/dawStore';
import { noteNameToMidi } from '../../lib/noteUtils';
import { startPointerDrag } from '../../lib/pointerDrag';
import { AudioWaveform } from './AudioWaveform';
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
        <div className="px-2 py-1 text-xs font-bold text-black/60 truncate flex justify-between items-center group relative z-10">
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
                <button 
                    aria-label="Delete clip"
                    onClick={(e) => { 
                        e.stopPropagation(); 
                        if (onDeletePrompt) onDeletePrompt('clip', clip.id);
                        else deleteClip(clip.id); 
                    }}
                    className="opacity-0 group-hover:opacity-100 hover:text-white transition-opacity ml-1"
                >
                    <Trash2 size={12} />
                </button>
            )}
        </div>
        {clip.type === 'midi' && clip.notes && (
            <div className="absolute bottom-1 left-2 pl-0 right-2 top-5 flex pointer-events-none">
                {clip.notes.map(note => {
                    const midi = noteNameToMidi(note.note) ?? 60;
                    const yPct = Math.max(0, Math.min(100, ((midi - 36) / 48) * 100));
                    return (
                        <div 
                            key={note.id}
                            className="absolute h-1 bg-black/60 dark:bg-white/60 rounded-full"
                            style={{
                                left: `${(note.start / clip.duration) * 100}%`,
                                width: `${Math.max(2, (note.duration / clip.duration) * 100)}%`,
                                bottom: `${yPct * 0.8}%`
                            }}
                        />
                    );
                })}
            </div>
        )}
        
        {clip.type === 'audio' && (
            <div className="absolute inset-x-0 bottom-2 top-6 flex items-center justify-start opacity-30 pointer-events-none overflow-hidden">
                 <div style={{ width: clip.originalDuration ? `${(clip.originalDuration / clip.duration) * 100}%` : '100%', height: '100%', left: `-${((clip.offset ?? 0) / clip.duration) * 100}%`, position: 'absolute' }}>
                     <AudioWaveform url={clip.bufferUrl} />
                 </div>
            </div>
        )}
        
        {/* Resize Handles */}
        <div
            className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/50 opacity-0 group-hover:opacity-100 transition-opacity z-20 touch-none"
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
            className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/50 opacity-0 group-hover:opacity-100 transition-opacity z-20 touch-none"
            onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button !== 0) return;
                const startDur = clip.duration;
                startPointerDrag({
                    startX: e.clientX,
                    startY: e.clientY,
                    pointerId: e.pointerId,
                    threshold: 0,
                    onStart: () => beginGesture('Resize clip'),
                    onMove: ({ dx, shiftKey }) => {
                        const diffBeats = dx / PIXELS_PER_BEAT;
                        let newDur = shiftKey
                            ? Math.max(0.015625, startDur + diffBeats)
                            : Math.max(SNAP, Math.round((startDur + diffBeats) / SNAP) * SNAP);
                        if (clip.type === 'audio' && clip.originalDuration) {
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
