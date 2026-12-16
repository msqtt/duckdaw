import React, { useState } from 'react';
import * as Tone from 'tone';
import { Trash2 } from 'lucide-react';
import { dawStore, useDAWStore, Clip } from '../../store/dawStore';
import { AudioWaveform } from './AudioWaveform';
import { useShallow } from 'zustand/react/shallow';

export let currentDragContext: { id: string, duration: number, offsetX: number } | null = null;
export function setDragContext(val: any) { currentDragContext = val; }
export function handleClipDragEnd() { currentDragContext = null; }

function ClipItemComponent({ clip, trackColor, onContextMenu, onDeletePrompt }: { clip: Clip, trackColor: string, onContextMenu?: React.MouseEventHandler, key?: React.Key, onDeletePrompt?: (type: 'track'|'clip', id: string) => void }) {
  const { selectClip, selectedClipIds, updateClip, deleteClip, zoom, snapToGrid, snapGridSize } = useDAWStore(useShallow(state => ({
    selectClip: state.selectClip,
    selectedClipIds: state.selectedClipIds,
    updateClip: state.updateClip,
    deleteClip: state.deleteClip,
    zoom: state.zoom,
    snapToGrid: state.snapToGrid,
    snapGridSize: state.snapGridSize
  })));
  
  const isSelected = selectedClipIds.includes(clip.id);
  const PIXELS_PER_BEAT = zoom;
  const SNAP = snapToGrid ? snapGridSize : 0.015625; // fallback size for no grid
  const [isEditing, setIsEditing] = useState(false);
  const [nameInput, setNameInput] = useState(clip.name || 'Clip');

  // Simple Drag logic
  const handleDragStart = (e: React.DragEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    currentDragContext = { id: clip.id, duration: clip.duration, offsetX };
    e.dataTransfer.setData('text/plain', clip.id);
    e.dataTransfer.setData('offsetX', offsetX.toString());
    e.dataTransfer.setData('clipDuration', clip.duration.toString());
    e.dataTransfer.effectAllowed = 'copyMove';
    if (e.altKey) {
        e.dataTransfer.setData('action', 'copy');
    } else {
        e.dataTransfer.setData('action', 'move');
    }
    
    // Create a transparent drag image so we can draw our own
    const img = new window.Image();
    img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; // 1x1 transparent
    e.dataTransfer.setDragImage(img, 0, 0);
  };
  
  const handleDragEnd = () => {
    handleClipDragEnd();
  };

  return (
    <div
      draggable={!isEditing}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onContextMenu={onContextMenu}
      onDoubleClick={(e) => {
          e.stopPropagation();
          if (clip.type === 'midi') {
              useDAWStore.getState().setBottomPanel('piano-roll');
          }
      }}
      className={`group absolute h-20 top-2 rounded-md border-2 overflow-hidden cursor-grab active:cursor-grabbing ${isSelected ? 'border-white z-10 shadow-lg' : 'border-transparent shadow-sm'}`}
      style={{
        left: `${clip.start * PIXELS_PER_BEAT}px`,
        width: `${clip.duration * PIXELS_PER_BEAT}px`,
        backgroundColor: trackColor,
        opacity: isSelected ? 0.9 : 0.7
      }}
      onClick={(e) => { 
          e.stopPropagation(); 
          if(e.shiftKey) selectClip(clip.id, true);
          else selectClip(clip.id); 
      }}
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
        {/* Draw miniature notes if midi */}
        {clip.type === 'midi' && clip.notes && (
            <div className="absolute bottom-1 left-2 pl-0 right-2 top-5 flex pointer-events-none">
                {clip.notes.map(note => {
                    let midi = 60;
                    try { midi = Tone.Frequency(note.note).toMidi(); } catch(e) {}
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
            draggable
            onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
            className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/50 opacity-0 group-hover:opacity-100 transition-opacity z-20"
            onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                const startX = e.clientX;
                const startBeat = clip.start;
                const startDur = clip.duration;
                const startOffset = clip.offset ?? 0;
                dawStore.temporal.getState().pause();

                const onMove = (moveEvent: PointerEvent) => {
                    const diffPx = moveEvent.clientX - startX;
                    const diffBeats = diffPx / PIXELS_PER_BEAT;
                    const snappedDiff = Math.round(diffBeats / SNAP) * SNAP;

                    // Keep the clip end fixed and never cross beat 0.
                    const newStart = Math.max(0, startBeat + snappedDiff);
                    let newDur = startBeat + startDur - newStart;
                    const appliedDiff = newStart - startBeat;
                    if (clip.type === 'audio') {
                        // Left-trimming audio moves the playback offset into the buffer.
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
                };

                const finish = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', finish);
                    window.removeEventListener('pointercancel', finish);
                    const finalClip = dawStore.getState().clips.find(candidate => candidate.id === clip.id);
                    updateClip(clip.id, { start: startBeat, duration: startDur, offset: startOffset });
                    dawStore.temporal.getState().resume();
                    if (finalClip) updateClip(clip.id, { start: finalClip.start, duration: finalClip.duration, offset: finalClip.offset });
                };

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', finish);
                window.addEventListener('pointercancel', finish);
            }}
        />
        <div 
            draggable
            onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
            className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/50 opacity-0 group-hover:opacity-100 transition-opacity z-20"
            onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                const startX = e.clientX;
                const startDur = clip.duration;
                dawStore.temporal.getState().pause();

                const onMove = (moveEvent: PointerEvent) => {
                    const diffPx = moveEvent.clientX - startX;
                    const diffBeats = diffPx / PIXELS_PER_BEAT;
                    let newDur = Math.max(SNAP, Math.round((startDur + diffBeats) / SNAP) * SNAP);
                    if (clip.type === 'audio' && clip.originalDuration) {
                        newDur = Math.min(newDur, clip.originalDuration - (clip.offset ?? 0));
                    }
                    updateClip(clip.id, { duration: newDur });
                };

                const finish = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', finish);
                    window.removeEventListener('pointercancel', finish);
                    const finalDur = dawStore.getState().clips.find(candidate => candidate.id === clip.id)?.duration ?? startDur;
                    updateClip(clip.id, { duration: startDur });
                    dawStore.temporal.getState().resume();
                    updateClip(clip.id, { duration: finalDur });
                };

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', finish);
                window.addEventListener('pointercancel', finish);
            }}
        />
    </div>
  );
}

export const ClipItem = React.memo(ClipItemComponent);
