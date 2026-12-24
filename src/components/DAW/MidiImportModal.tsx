import React, { useEffect, useMemo, useState } from 'react';
import { X, Upload, FileMusic, Music, ChevronDown } from 'lucide-react';
import { useDAWStore, type InstrumentType, type MidiImportTrackPlan } from '../../store/dawStore';
import type { ImportedMidiTrack, ParsedMidiFile } from '../../lib/midiImport';
import { guessInstrumentForMidiTrack } from '../../lib/midiImport';
import { listInstrumentPlugins } from '../../lib/plugins/registry';
import '../../lib/plugins/builtins';
import toast from 'react-hot-toast';
import { Dialog } from '../ui/Dialog';
import { PluginPickerModal, type PluginPickerItem } from './PluginPickerModal';

export interface MidiImportFileEntry {
  name: string;
  parsed: ParsedMidiFile;
}

interface TrackMapping {
  mode: 'new' | 'existing' | 'skip';
  instrument: InstrumentType;
  targetTrackId: string;
}

interface MidiImportModalProps {
  isOpen: boolean;
  files: MidiImportFileEntry[];
  initialStartBeat: number;
  onClose: () => void;
}

export function MidiImportModal({ isOpen, files, initialStartBeat, onClose }: MidiImportModalProps) {
  const titleId = React.useId();
  const tracks = useDAWStore(state => state.tracks);
  const midiTracks = useMemo(() => tracks.filter(track => track.type === 'midi'), [tracks]);
  const instrumentItems = useMemo<PluginPickerItem[]>(() => listInstrumentPlugins().map(plugin => ({
    id: plugin.id,
    name: plugin.name,
    description: `${plugin.params.length} parameter${plugin.params.length === 1 ? '' : 's'}`,
    category: plugin.category,
    kindLabel: 'Instrument',
    accent: '#10b981',
    icon: <Music size={15} />,
  })), []);
  const instrumentName = (id: InstrumentType) => instrumentItems.find(item => item.id === id)?.name ?? id;
  const [mappings, setMappings] = useState<Record<string, TrackMapping>>({});
  const [startBeat, setStartBeat] = useState(initialStartBeat);
  const [applyTiming, setApplyTiming] = useState(true);
  const [instrumentPicker, setInstrumentPicker] = useState<{ key: string; trackName: string; value: InstrumentType } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStartBeat(Math.max(0, initialStartBeat));
    setApplyTiming(true);
    setInstrumentPicker(null);
    const next: Record<string, TrackMapping> = {};
    files.forEach((file, fileIndex) => {
      file.parsed.tracks.forEach((track, trackIndex) => {
        const key = `${fileIndex}:${trackIndex}`;
        next[key] = {
          mode: track.noteCount > 0 ? 'new' : 'skip',
          instrument: guessInstrumentForMidiTrack(track) as InstrumentType,
          targetTrackId: midiTracks[0]?.id ?? '',
        };
      });
    });
    setMappings(next);
  }, [isOpen, files, initialStartBeat]);

  if (!isOpen) return null;

  const updateMapping = (key: string, updates: Partial<TrackMapping>) => {
    setMappings(prev => ({ ...prev, [key]: { ...prev[key], ...updates } }));
  };

  const handleImport = () => {
    const plans: MidiImportTrackPlan[] = [];
    files.forEach((file, fileIndex) => {
      file.parsed.tracks.forEach((track: ImportedMidiTrack, trackIndex) => {
        const key = `${fileIndex}:${trackIndex}`;
        const mapping = mappings[key];
        if (!mapping || mapping.mode === 'skip' || track.notes.length === 0) return;
        if (mapping.mode === 'existing' && !midiTracks.some(candidate => candidate.id === mapping.targetTrackId)) return;
        plans.push({
          name: file.parsed.tracks.length > 1 && files.length > 1
            ? `${file.name.replace(/\.(mid|midi)$/i, '')} · ${track.name}`
            : track.name,
          instrument: mapping.instrument,
          targetTrackId: mapping.mode === 'existing' ? mapping.targetTrackId : undefined,
          notes: track.notes.map(note => ({
            id: '',
            note: note.note,
            start: note.start,
            duration: note.duration,
            velocity: note.velocity,
          })),
        });
      });
    });
    if (plans.length === 0) {
      toast.error('No MIDI tracks selected for import');
      return;
    }
    const timingFile = files[0]?.parsed;
    useDAWStore.getState().importMidiTracks(plans, {
      startBeat: Number.isFinite(startBeat) ? Math.max(0, startBeat) : 0,
    });
    if (applyTiming && timingFile) {
      const state = useDAWStore.getState();
      state.setTempoEvents(timingFile.tempoEvents.length > 0
        ? timingFile.tempoEvents
        : [{ beat: 0, bpm: timingFile.bpm }]);
      state.setTimeSignatureEvents(timingFile.timeSignatureEvents.length > 0
        ? timingFile.timeSignatureEvents
        : [{ beat: 0, numerator: timingFile.timeSignature[0], denominator: timingFile.timeSignature[1] }]);
      if (timingFile.keySignatureData) state.setKeySignature(timingFile.keySignatureData);
    }
    toast.success(`Imported ${plans.length} MIDI track${plans.length === 1 ? '' : 's'} from ${files.length} file${files.length === 1 ? '' : 's'}`);
    onClose();
  };

  return (
    <>
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      labelledBy={titleId}
      overlayClassName="z-50 bg-black/60 backdrop-blur-sm"
      className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden text-neutral-800 dark:text-neutral-200"
    >
        <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/50">
          <h2 id={titleId} className="text-sm font-bold flex items-center gap-2">
            <FileMusic size={16} className="text-emerald-500" />
            Import MIDI ({files.length} file{files.length === 1 ? '' : 's'})
          </h2>
          <button aria-label="Close dialog" onClick={onClose} className="text-neutral-500 hover:text-neutral-800 dark:hover:text-white">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-neutral-500 dark:text-neutral-400">Start beat</span>
              <input
                type="number"
                min={0}
                step={0.25}
                value={startBeat}
                onChange={e => setStartBeat(Math.max(0, Number(e.target.value) || 0))}
                className="w-28 bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 text-sm"
              />
            </label>
            <label className="flex items-center gap-2 text-xs pb-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={applyTiming}
                onChange={e => setApplyTiming(e.target.checked)}
                className="accent-emerald-500"
              />
              Apply imported tempo &amp; time signature
              {files[0] && (
                <span className="text-neutral-500 dark:text-neutral-400">
                  ({files[0].parsed.bpm} BPM · {files[0].parsed.timeSignature[0]}/{files[0].parsed.timeSignature[1]})
                </span>
              )}
            </label>
          </div>

          {files.map((file, fileIndex) => (
            <div key={`${file.name}-${fileIndex}`} className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
              <div className="px-3 py-2 bg-neutral-100 dark:bg-neutral-800/60 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-semibold truncate max-w-[45%]" title={file.name}>{file.name}</span>
                <span className="text-neutral-500 dark:text-neutral-400">
                  Format {file.parsed.format} · {file.parsed.ppq} PPQ · {file.parsed.bpm} BPM · {file.parsed.timeSignature[0]}/{file.parsed.timeSignature[1]}
                  {file.parsed.keySignature ? ` · ${file.parsed.keySignature}` : ''}
                </span>
              </div>
              {file.parsed.tracks.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500">No note-bearing tracks found in this file.</div>
              ) : (
                <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {file.parsed.tracks.map((track, trackIndex) => {
                    const key = `${fileIndex}:${trackIndex}`;
                    const mapping = mappings[key] ?? { mode: 'new', instrument: 'synth', targetTrackId: '' };
                    return (
                      <div key={key} className="px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
                        <div className="min-w-40 flex-1">
                          <div className="font-medium truncate">{track.name}</div>
                          <div className="text-neutral-500 dark:text-neutral-400">
                            Ch {track.channel + 1} · {track.noteCount} notes · {track.durationBeats.toFixed(2)} beats
                          </div>
                        </div>
                        <select
                          aria-label={`Mapping for ${track.name}`}
                          value={mapping.mode}
                          onChange={e => updateMapping(key, { mode: e.target.value as TrackMapping['mode'] })}
                          className="bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                        >
                          <option value="new">New MIDI track</option>
                          {midiTracks.length > 0 && <option value="existing">Existing track</option>}
                          <option value="skip">Skip</option>
                        </select>
                        {mapping.mode === 'new' && (
                          <button
                            type="button"
                            aria-label={`Instrument for ${track.name}`}
                            aria-haspopup="dialog"
                            onClick={() => setInstrumentPicker({ key, trackName: track.name, value: mapping.instrument })}
                            className="flex items-center gap-1.5 bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 hover:border-emerald-500 transition-colors"
                          >
                            <Music size={12} className="text-emerald-500" />
                            <span>{instrumentName(mapping.instrument)}</span>
                            <ChevronDown size={12} className="text-neutral-400" />
                          </button>
                        )}
                        {mapping.mode === 'existing' && (
                          <select
                            aria-label={`Target track for ${track.name}`}
                            value={mapping.targetTrackId || midiTracks[0]?.id || ''}
                            onChange={e => updateMapping(key, { targetTrackId: e.target.value })}
                            className="bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 max-w-44"
                          >
                            {midiTracks.map(candidate => (
                              <option key={candidate.id} value={candidate.id}>{candidate.name || candidate.id}</option>
                            ))}
                          </select>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-xs rounded border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            onClick={handleImport}
            className="px-3 py-1.5 text-xs rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1.5"
          >
            <Upload size={13} />
            Import selected
          </button>
        </div>
    </Dialog>
    {instrumentPicker && (
      <PluginPickerModal
        isOpen
        onClose={() => setInstrumentPicker(null)}
        title={`Choose instrument for ${instrumentPicker.trackName}`}
        multiple={false}
        items={instrumentItems}
        initialSelectedIds={[instrumentPicker.value]}
        searchPlaceholder="Search instruments…"
        confirmLabel="Use instrument"
        emptyMessage="No instruments available"
        onConfirm={(ids) => {
          const next = ids[0];
          if (next) updateMapping(instrumentPicker.key, { instrument: next as InstrumentType });
        }}
      />
    )}
    </>
  );
}
