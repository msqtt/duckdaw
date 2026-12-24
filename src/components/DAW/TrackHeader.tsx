import React, { useMemo, useState } from 'react';
import { useDAWStore, Track, InstrumentType, beginGesture, commitGesture, cancelGesture } from '../../store/dawStore';
import { Volume2, VolumeX, Headphones, Music, Mic, Trash2, SlidersHorizontal } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { getInstrumentPlugin, listInstrumentPlugins } from '../../lib/plugins/registry';
import '../../lib/plugins/builtins';
import { startPointerDrag } from '../../lib/pointerDrag';
import { SynthEditor } from './SynthEditor';
import { AutomationPicker } from './AutomationLanes';
import { useAutomationMenu } from './AutomationMenu';
import { trackAutomationTarget } from '../../lib/automation';
import { formatDb, volumeToDb } from '../../lib/mixerUtils';
import { PluginPickerModal, type PluginPickerItem } from './PluginPickerModal';

function TrackHeaderComponent({ track, index, onDeletePrompt, dragTargetIndex, setDragTargetIndex }: { track: Track, index: number, key?: React.Key, onDeletePrompt?: (type: 'track'|'clip', id: string) => void, dragTargetIndex?: number | null, setDragTargetIndex?: (i: number | null) => void }) {
  const { updateTrack, selectTrack, selectedTrackId, deleteTrack, reorderTrack } = useDAWStore(useShallow(state => ({
      updateTrack: state.updateTrack,
      selectTrack: state.selectTrack,
      selectedTrackId: state.selectedTrackId,
      deleteTrack: state.deleteTrack,
      reorderTrack: state.reorderTrack
  })));
  
  const isSelected = selectedTrackId === track.id;
  const [isEditing, setIsEditing] = useState(false);
  const [nameInput, setNameInput] = useState(track.name);
  const [canDrag, setCanDrag] = useState(true);
  const [synthOpen, setSynthOpen] = useState(false);
  const [instrumentPickerOpen, setInstrumentPickerOpen] = useState(false);
  const missingInstrument = Boolean(track.type === 'midi' && track.instrument && !getInstrumentPlugin(track.instrument));
  const instrumentItems = useMemo<PluginPickerItem[]>(() => [
    ...(missingInstrument && track.instrument
      ? [{
          id: track.instrument,
          name: `${track.instrument} (missing plugin)`,
          description: 'Pick a replacement instrument',
          category: 'missing',
          kindLabel: 'Instrument',
          badge: 'Missing',
          accent: '#f59e0b',
        }]
      : []),
    ...listInstrumentPlugins().map(plugin => ({
      id: plugin.id,
      name: plugin.name,
      description: `${plugin.params.length} parameter${plugin.params.length === 1 ? '' : 's'}`,
      category: plugin.category,
      kindLabel: 'Instrument',
      accent: '#10b981',
      icon: <Music size={15} />,
    })),
  ], [missingInstrument, track.instrument]);
  const { openMenu, menuElement } = useAutomationMenu();
  const volumeTarget = trackAutomationTarget(track.id, 'volume');

  return (
    <div 
      data-track-header={index}
      onPointerDown={(e) => {
          if (isEditing || !canDrag || e.button !== 0) return;
          if ((e.target as HTMLElement).closest('input,button,select,textarea,label')) return;
          const trackId = track.id;
          let dropIndex: number | null = null;
          startPointerDrag({
              startX: e.clientX,
              startY: e.clientY,
              pointerId: e.pointerId,
              threshold: 5,
              onMove: ({ clientY }) => {
                  const headers = Array.from(document.querySelectorAll<HTMLElement>('[data-track-header]'));
                  let slot = headers.length;
                  for (let i = 0; i < headers.length; i++) {
                      const rect = headers[i].getBoundingClientRect();
                      if (clientY < rect.top + rect.height / 2) { slot = i; break; }
                  }
                  dropIndex = slot;
                  setDragTargetIndex?.(slot);
              },
              onEnd: ({ moved }) => {
                  if (moved && dropIndex !== null) reorderTrack(trackId, dropIndex);
                  dropIndex = null;
                  setDragTargetIndex?.(null);
              },
              onCancel: () => {
                  dropIndex = null;
                  setDragTargetIndex?.(null);
              },
          });
      }}
      className={`h-24 border-b border-neutral-300 dark:border-neutral-800 flex flex-col justify-center px-3 relative group transition-colors select-none touch-none ${isSelected ? 'bg-neutral-200 dark:bg-neutral-800' : 'hover:bg-neutral-200 dark:hover:bg-neutral-800/80 bg-neutral-100 dark:bg-neutral-900'}`}
      onClick={() => selectTrack(track.id)}
    >
        {/* DropIndicator */}
        {dragTargetIndex === index && (
            <div className="absolute top-0 left-0 right-0 h-1 bg-emerald-500 z-50 pointer-events-none" />
        )}
        <div className="flex items-center gap-2 mb-2">
            <label
               className="w-3 h-3 rounded-full flex-shrink-0 cursor-pointer ring-1 ring-black/20 dark:ring-white/20 hover:scale-125 transition-transform"
               style={{ backgroundColor: track.color }}
               title="Track color"
               onMouseEnter={() => setCanDrag(false)}
               onMouseLeave={() => setCanDrag(true)}
            >
               <input
                  type="color"
                  aria-label="Track color"
                  value={track.color}
                  onChange={(e) => updateTrack(track.id, { color: e.target.value })}
                  className="opacity-0 w-0 h-0 absolute"
               />
            </label>
            {isEditing ? (
                <input 
                    autoFocus
                    className="flex-1 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white border border-emerald-500 rounded px-1 text-sm outline-none w-24"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    onBlur={() => {
                        setIsEditing(false);
                        updateTrack(track.id, { name: nameInput.trim() || undefined });
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                    }}
                />
            ) : (
                <span 
                    className="text-sm font-semibold truncate flex-1 cursor-text"
                    onDoubleClick={(e) => {
                        e.stopPropagation();
                        setIsEditing(true);
                    }}
                >
                    {track.name || `Track ${index + 1}`}
                </span>
            )}
            {track.type === 'midi' ? (
              <div
                onMouseEnter={() => setCanDrag(false)}
                onMouseLeave={() => setCanDrag(true)}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setInstrumentPickerOpen(true);
                  }}
                  aria-label={`Change instrument for ${track.name}`}
                  aria-haspopup="dialog"
                  data-instrument-picker-trigger
                  title={missingInstrument
                    ? `Plugin "${track.instrument}" is missing — pick a replacement instrument`
                    : 'Change instrument'}
                  className="flex items-center gap-0.5 text-[10px] text-neutral-500 dark:text-neutral-400 hover:text-emerald-500 transition-colors cursor-pointer"
                >
                  <span className={`flex items-center gap-0.5 capitalize ${missingInstrument ? 'text-amber-500' : ''}`}>
                    <Music size={12} />
                    {track.instrument ?? 'synth'}
                    {missingInstrument && <span aria-label="Missing plugin">!</span>}
                  </span>
                </button>
                <PluginPickerModal
                  isOpen={instrumentPickerOpen}
                  onClose={() => setInstrumentPickerOpen(false)}
                  title="Choose instrument"
                  description={`Select one instrument for ${track.name || `Track ${index + 1}`}.`}
                  items={instrumentItems}
                  multiple={false}
                  initialSelectedIds={[track.instrument ?? 'synth']}
                  searchPlaceholder="Search instruments…"
                  confirmLabel="Use instrument"
                  emptyMessage="No instruments available"
                  onConfirm={(ids) => {
                    const next = ids[0];
                    if (!next || next === track.instrument) return;
                    updateTrack(track.id, { instrument: next as InstrumentType, env: undefined });
                  }}
                />
              </div>
            ) : <Mic size={14} className="text-neutral-400" />}
        </div>
        
        <div className="flex items-center gap-2 justify-between">
            <div 
                className="flex items-center gap-1"
                onMouseEnter={() => setCanDrag(false)}
                onMouseLeave={() => setCanDrag(true)}
                onTouchStart={() => setCanDrag(false)}
                onTouchEnd={() => setCanDrag(true)}
            >
                <button
                  className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${track.armed ? 'bg-red-500 text-white hover:bg-red-600' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-400 dark:hover:bg-neutral-600'}`}
                  onClick={(e) => { e.stopPropagation(); updateTrack(track.id, { armed: !track.armed }); }}
                  title={track.armed ? 'Disarm track' : 'Arm track for recording'}
                  aria-label={track.armed ? `Disarm ${track.name}` : `Arm ${track.name}`}
                  aria-pressed={Boolean(track.armed)}
                >
                    <span className={`w-2 h-2 rounded-full ${track.armed ? 'bg-white' : 'bg-red-500/80'}`} />
                </button>
                <button 
                  className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${track.isMuted ? 'bg-red-500/20 text-red-500 hover:bg-red-500/30' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-400 dark:hover:bg-neutral-600'}`}
                  onClick={(e) => { e.stopPropagation(); updateTrack(track.id, { isMuted: !track.isMuted }); }}
                  title="Mute"
                  aria-label={track.isMuted ? `Unmute ${track.name}` : `Mute ${track.name}`}
                  aria-pressed={Boolean(track.isMuted)}
                >
                    {track.isMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                </button>
                <button 
                  className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${track.isSolo ? 'bg-yellow-500/20 text-yellow-500 hover:bg-yellow-500/30' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-400 dark:hover:bg-neutral-600'}`}
                  onClick={(e) => { e.stopPropagation(); updateTrack(track.id, { isSolo: !track.isSolo }); }}
                  title="Solo"
                  aria-label={track.isSolo ? `Unsolo ${track.name}` : `Solo ${track.name}`}
                  aria-pressed={Boolean(track.isSolo)}
                >
                    <Headphones size={12} />
                </button>
            </div>
            
            <div 
                className="flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity hover-only-actions"
                onMouseEnter={() => setCanDrag(false)}
                onMouseLeave={() => setCanDrag(true)}
                onTouchStart={() => setCanDrag(false)}
                onTouchEnd={() => setCanDrag(true)}
            >
                {track.type === 'midi' && (
                  <button
                    className="p-1 text-neutral-500 hover:text-emerald-500 dark:text-neutral-400 dark:hover:text-emerald-400 transition-colors"
                    onClick={(e) => { e.stopPropagation(); setSynthOpen(true); }}
                    title="Synth editor"
                    aria-label={`Open synth editor for ${track.name}`}
                  >
                    <SlidersHorizontal size={12} />
                  </button>
                )}
                <AutomationPicker trackId={track.id} />
                <button 
                    className="p-1 text-neutral-500 hover:text-red-500 transition-colors"
                    onClick={(e) => {
                        e.stopPropagation();
                        if (onDeletePrompt) onDeletePrompt('track', track.id);
                        else deleteTrack(track.id);
                    }}
                    title="Delete Track"
                    aria-label={`Delete ${track.name}`}
                >
                    <Trash2 size={12} />
                </button>
            </div>
        </div>
        
        {/* Volume slider */}
        <div 
           className="mt-2 flex items-center gap-2 group/vol"
           onMouseEnter={() => setCanDrag(false)}
           onMouseLeave={() => setCanDrag(true)}
           onTouchStart={() => setCanDrag(false)}
           onTouchEnd={() => setCanDrag(true)}
        >
            <span className="text-[10px] text-neutral-400 w-3">Vol</span>
            <input 
                type="range" 
                min="0" max="1" step="0.01" 
                aria-label={`${track.name} volume`}
                aria-valuetext={formatDb(volumeToDb(track.volume))}
                title="Track volume — right-click for automation"
                value={track.volume}
                onClick={e => e.stopPropagation()}
                onChange={(e) => updateTrack(track.id, { volume: parseFloat(e.target.value) })}
                onContextMenu={e => openMenu(e, volumeTarget, track.volume)}
                onPointerDown={() => beginGesture('Adjust track volume')}
                onPointerUp={() => commitGesture()}
                onPointerCancel={() => cancelGesture()}
                onBlur={() => commitGesture()}
                className="flex-1 h-1 bg-neutral-200 dark:bg-neutral-700 rounded-full appearance-none cursor-ew-resize accent-emerald-500 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-2.5 [&::-webkit-slider-thumb]:h-2.5 [&::-webkit-slider-thumb]:bg-emerald-500 [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:w-2.5 [&::-moz-range-thumb]:h-2.5 [&::-moz-range-thumb]:bg-emerald-500 [&::-moz-range-thumb]:rounded-full"
            />
            <span data-fader-value className="text-[10px] text-neutral-400 w-14 text-right font-mono tabular-nums">
                {formatDb(volumeToDb(track.volume))}
            </span>
            {menuElement}
        </div>
        {synthOpen && <SynthEditor track={track} onClose={() => setSynthOpen(false)} />}
    </div>
  );
}

export const TrackHeader = React.memo(TrackHeaderComponent);
