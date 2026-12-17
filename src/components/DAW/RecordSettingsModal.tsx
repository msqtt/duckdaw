import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useDAWStore } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';
import { listMidiInputs, type MidiInputInfo } from '../../lib/midiInput';
import { listAudioInputDevices, type AudioInputDevice } from '../../lib/recorder';
import { subscribeFrame } from '../../lib/ticker';

export function RecordSettingsModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const recordSettings = useDAWStore(state => state.recordSettings);
  const updateRecordSettings = useDAWStore(state => state.updateRecordSettings);
  const isMicRecording = useDAWStore(state => state.isMicRecording);
  const [midiInputs, setMidiInputs] = useState<MidiInputInfo[]>([]);
  const [audioInputs, setAudioInputs] = useState<AudioInputDevice[]>([]);
  const [level, setLevel] = useState(0);
  const [scanning, setScanning] = useState<'midi' | 'audio' | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !isMicRecording) { setLevel(0); return; }
    return subscribeFrame(() => setLevel(engine.micRecorder.getLevel()));
  }, [isOpen, isMicRecording]);

  if (!isOpen) return null;

  const scanMidi = async () => {
    setScanning('midi');
    try {
      setMidiInputs(await listMidiInputs());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally { setScanning(null); }
  };
  const scanAudio = async () => {
    setScanning('audio');
    try {
      setAudioInputs(await listAudioInputDevices());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally { setScanning(null); }
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-settings-title"
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-white dark:bg-neutral-800 rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-700 w-full max-w-xl max-h-[85vh] overflow-y-auto text-neutral-800 dark:text-neutral-200">
        <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-200 dark:border-neutral-700">
          <h2 id="record-settings-title" className="text-base font-bold">Recording Settings</h2>
          <button onClick={onClose} aria-label="Close recording settings" className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white px-1 text-lg">&times;</button>
        </div>
        <div className="p-5 space-y-4 text-xs">
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-semibold uppercase text-neutral-500">Count-in</span>
              <select
                value={recordSettings.countInBars}
                onChange={e => updateRecordSettings({ countInBars: Number(e.target.value) as 0 | 1 | 2 })}
                className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
              >
                <option value={0}>Off</option>
                <option value={1}>1 bar</option>
                <option value={2}>2 bars</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-semibold uppercase text-neutral-500">Recording mode</span>
              <select
                value={recordSettings.mode}
                onChange={e => updateRecordSettings({ mode: e.target.value as 'overdub' | 'replace' })}
                className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
              >
                <option value="overdub">Overdub / merge</option>
                <option value="replace">Replace overlapping</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-semibold uppercase text-neutral-500">Input latency offset (ms)</span>
              <input
                type="number"
                min={-1000} max={1000} step={1}
                value={recordSettings.latencyMs}
                onChange={e => updateRecordSettings({ latencyMs: Number(e.target.value) })}
                className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 font-mono"
              />
            </label>
            <label className="flex items-center gap-2 mt-4">
              <input type="checkbox" checked={recordSettings.autoMetronome} onChange={e => updateRecordSettings({ autoMetronome: e.target.checked })} className="accent-emerald-500" />
              Auto-enable metronome while recording
            </label>
          </section>

          <section className="border-t border-neutral-200 dark:border-neutral-700 pt-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={recordSettings.punchEnabled} onChange={e => updateRecordSettings({ punchEnabled: e.target.checked })} className="accent-emerald-500" />
                Punch in/out
              </label>
              <label className="flex items-center gap-1">In
                <input type="number" min={0} step={0.25} value={recordSettings.punchIn} disabled={!recordSettings.punchEnabled}
                  onChange={e => updateRecordSettings({ punchIn: Number(e.target.value) })}
                  className="w-16 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-1 py-0.5 font-mono disabled:opacity-50" />
              </label>
              <label className="flex items-center gap-1">Out
                <input type="number" min={0} step={0.25} value={recordSettings.punchOut} disabled={!recordSettings.punchEnabled}
                  onChange={e => updateRecordSettings({ punchOut: Number(e.target.value) })}
                  className="w-16 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-1 py-0.5 font-mono disabled:opacity-50" />
              </label>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={recordSettings.quantizeOnRecord} onChange={e => updateRecordSettings({ quantizeOnRecord: e.target.checked })} className="accent-emerald-500" />
                Quantize on record
              </label>
              <select
                value={recordSettings.quantizeGrid}
                disabled={!recordSettings.quantizeOnRecord}
                onChange={e => updateRecordSettings({ quantizeGrid: Number(e.target.value) })}
                className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 disabled:opacity-50"
              >
                <option value={1}>1/4</option>
                <option value={0.5}>1/8</option>
                <option value={0.25}>1/16</option>
                <option value={0.125}>1/32</option>
              </select>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={recordSettings.loopTakes} onChange={e => updateRecordSettings({ loopTakes: e.target.checked })} className="accent-emerald-500" />
                Keep loop takes (non-destructive)
              </label>
            </div>
          </section>

          <section className="border-t border-neutral-200 dark:border-neutral-700 pt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold uppercase text-neutral-500">MIDI input</span>
              <button onClick={scanMidi} disabled={scanning === 'midi'} className="px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-600 hover:bg-neutral-200 dark:hover:bg-neutral-700 disabled:opacity-50">
                {scanning === 'midi' ? 'Scanning…' : 'Scan MIDI devices'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span>Device</span>
                <select
                  value={recordSettings.midiDeviceId ?? ''}
                  onChange={e => updateRecordSettings({ midiDeviceId: e.target.value || null })}
                  className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                >
                  <option value="">First available device</option>
                  {midiInputs.map(input => <option key={input.id} value={input.id}>{input.name}{input.manufacturer ? ` (${input.manufacturer})` : ''}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span>Channel filter</span>
                <select
                  value={recordSettings.midiChannel ?? ''}
                  onChange={e => updateRecordSettings({ midiChannel: e.target.value === '' ? null : Number(e.target.value) })}
                  className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                >
                  <option value="">All channels</option>
                  {Array.from({ length: 16 }, (_, index) => <option key={index} value={index}>Channel {index + 1}</option>)}
                </select>
              </label>
            </div>
          </section>

          <section className="border-t border-neutral-200 dark:border-neutral-700 pt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold uppercase text-neutral-500">Microphone input</span>
              <button onClick={scanAudio} disabled={scanning === 'audio'} className="px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-600 hover:bg-neutral-200 dark:hover:bg-neutral-700 disabled:opacity-50">
                {scanning === 'audio' ? 'Scanning…' : 'Scan audio inputs'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span>Device</span>
                <select
                  value={recordSettings.micDeviceId ?? ''}
                  onChange={e => updateRecordSettings({ micDeviceId: e.target.value || null })}
                  className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1"
                >
                  <option value="">System default microphone</option>
                  {audioInputs.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span>Input gain: {Math.round(recordSettings.micGain * 100)}%</span>
                <input
                  type="range" min={0} max={4} step={0.05}
                  value={recordSettings.micGain}
                  onChange={e => updateRecordSettings({ micGain: Number(e.target.value) })}
                  className="accent-emerald-500"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={recordSettings.micMonitor} onChange={e => updateRecordSettings({ micMonitor: e.target.checked })} className="accent-emerald-500" />
              Monitor microphone through speakers/headphones
            </label>
            {recordSettings.micMonitor && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Feedback warning: use headphones when monitoring. Otherwise the microphone can pick up monitored output and create feedback.
              </p>
            )}
            <div className="flex items-center gap-2">
              <span className="w-24">Input level</span>
              <div className="flex-1 h-2 bg-neutral-200 dark:bg-neutral-700 rounded overflow-hidden">
                <div className="h-full bg-emerald-500 transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
              </div>
              <span className="w-10 text-right font-mono">{Math.round(level * 100)}%</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
