import React, { useEffect } from 'react';
import * as Tone from 'tone';
import { useDAWStore } from '../../store/dawStore';
import {
  PITCH_CLASS_NAMES, SCALE_LABELS, formatMappedBarsBeats, scalePitchClasses,
  type ScaleType,
} from '../../lib/timing';

const SCALE_OPTIONS = Object.keys(SCALE_LABELS) as ScaleType[];

export function TimingPanel({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const tempoEvents = useDAWStore(state => state.tempoEvents);
  const timeSignatureEvents = useDAWStore(state => state.timeSignatureEvents);
  const swing = useDAWStore(state => state.swing);
  const keySignature = useDAWStore(state => state.keySignature);
  const addTempoEvent = useDAWStore(state => state.addTempoEvent);
  const updateTempoEvent = useDAWStore(state => state.updateTempoEvent);
  const removeTempoEvent = useDAWStore(state => state.removeTempoEvent);
  const addTimeSignatureEvent = useDAWStore(state => state.addTimeSignatureEvent);
  const updateTimeSignatureEvent = useDAWStore(state => state.updateTimeSignatureEvent);
  const removeTimeSignatureEvent = useDAWStore(state => state.removeTimeSignatureEvent);
  const setSwing = useDAWStore(state => state.setSwing);
  const setKeySignature = useDAWStore(state => state.setKeySignature);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const playheadBeat = Math.max(0, Math.round((Tone.Transport.ticks / (Tone.Transport.PPQ || 192)) * 4) / 4);
  const scaleNotes = scalePitchClasses(keySignature).map(pc => PITCH_CLASS_NAMES[pc]).join(' · ');

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="timing-panel-title"
      onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="bg-white dark:bg-neutral-800 rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-700 w-full max-w-2xl max-h-[85vh] overflow-y-auto text-neutral-800 dark:text-neutral-200">
        <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-200 dark:border-neutral-700">
          <h2 id="timing-panel-title" className="text-base font-bold">Tempo, Meter, Swing & Key</h2>
          <button onClick={onClose} aria-label="Close timing panel" className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white px-1 text-lg">&times;</button>
        </div>
        <div className="p-5 space-y-5 text-xs">
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold uppercase text-neutral-500">Tempo map</h3>
              <button
                onClick={() => addTempoEvent(playheadBeat, tempoEvents[tempoEvents.length - 1]?.bpm ?? 120)}
                className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-500"
              >
                Add tempo point at playhead
              </button>
            </div>
            <div className="space-y-1">
              {tempoEvents.map((event, index) => (
                <div key={`tempo-${index}`} className="grid grid-cols-[1fr_1fr_auto_auto] gap-2 items-center">
                  <label className="flex items-center gap-1">
                    <span className="w-8 text-neutral-500">Beat</span>
                    <input
                      type="number" min={0} step={0.25} value={event.beat}
                      disabled={index === 0}
                      onChange={e => updateTempoEvent(index, { beat: Math.max(0, Number(e.target.value)) })}
                      className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 font-mono disabled:opacity-60"
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    <span className="w-8 text-neutral-500">BPM</span>
                    <input
                      type="number" min={20} max={300} step={0.5} value={event.bpm}
                      onChange={e => updateTempoEvent(index, { bpm: Number(e.target.value) })}
                      className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <span className="text-neutral-500 tabular-nums w-16 text-right">{formatMappedBarsBeats(timeSignatureEvents, event.beat)}</span>
                  <button
                    onClick={() => removeTempoEvent(index)}
                    disabled={tempoEvents.length <= 1}
                    className="px-2 py-1 rounded border border-neutral-300 dark:border-neutral-600 hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40"
                    title="Delete tempo point"
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="border-t border-neutral-200 dark:border-neutral-700 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold uppercase text-neutral-500">Time signature map</h3>
              <button
                onClick={() => {
                  const last = timeSignatureEvents[timeSignatureEvents.length - 1];
                  addTimeSignatureEvent(playheadBeat, last?.numerator ?? 4, last?.denominator ?? 4);
                }}
                className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-500"
              >
                Add meter change at playhead
              </button>
            </div>
            <div className="space-y-1">
              {timeSignatureEvents.map((event, index) => (
                <div key={`meter-${index}`} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-center">
                  <label className="flex items-center gap-1">
                    <span className="w-8 text-neutral-500">Beat</span>
                    <input
                      type="number" min={0} step={0.25} value={event.beat}
                      disabled={index === 0}
                      onChange={e => updateTimeSignatureEvent(index, { beat: Math.max(0, Number(e.target.value)) })}
                      className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    <span className="text-neutral-500">Num</span>
                    <select
                      value={event.numerator}
                      onChange={e => updateTimeSignatureEvent(index, { numerator: Number(e.target.value) })}
                      className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                    >
                      {Array.from({ length: 16 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                    </select>
                  </label>
                  <label className="flex items-center gap-1">
                    <span className="text-neutral-500">Den</span>
                    <select
                      value={event.denominator}
                      onChange={e => updateTimeSignatureEvent(index, { denominator: Number(e.target.value) })}
                      className="flex-1 min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                    >
                      {[1, 2, 4, 8, 16, 32].map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </label>
                  <button
                    onClick={() => removeTimeSignatureEvent(index)}
                    disabled={timeSignatureEvents.length <= 1}
                    className="px-2 py-1 rounded border border-neutral-300 dark:border-neutral-600 hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40"
                    title="Delete meter change"
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="border-t border-neutral-200 dark:border-neutral-700 pt-3 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <h3 className="font-semibold uppercase text-neutral-500">Swing / groove</h3>
              <label className="flex items-center gap-2">
                Grid
                <select
                  value={swing.grid}
                  onChange={e => setSwing({ grid: e.target.value as '8th' | '16th' })}
                  className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                >
                  <option value="8th">8th notes</option>
                  <option value="16th">16th notes</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span>Amount: {Math.round(swing.amount * 100)}% ({Math.round(50 + swing.amount * 25)}% swing ratio)</span>
                <input
                  type="range" min={0} max={1} step={0.01} value={swing.amount}
                  onChange={e => setSwing({ amount: Number(e.target.value) })}
                  className="accent-emerald-500"
                />
              </label>
              <p className="text-[11px] text-neutral-500">
                Swing delays off-beat subdivisions consistently in live playback, offline export and MIDI export.
              </p>
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold uppercase text-neutral-500">Key signature</h3>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Project key root"
                  value={keySignature.root}
                  onChange={e => setKeySignature({ root: Number(e.target.value) })}
                  className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                >
                  {PITCH_CLASS_NAMES.map((name, index) => <option key={name} value={index}>{name}</option>)}
                </select>
                <select
                  aria-label="Project scale"
                  value={keySignature.scale}
                  onChange={e => setKeySignature({ scale: e.target.value as ScaleType })}
                  className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                >
                  {SCALE_OPTIONS.map(scale => <option key={scale} value={scale}>{SCALE_LABELS[scale]}</option>)}
                </select>
              </div>
              <p className="font-mono text-emerald-600 dark:text-emerald-400">{scaleNotes}</p>
              <p className="text-[11px] text-neutral-500">Drives piano-roll scale highlighting and exported MIDI key-signature meta.</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
