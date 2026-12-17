import React, { useEffect, useState } from 'react';
import { useDAWStore } from '../../store/dawStore';
import { PITCH_CLASS_NAMES, SCALE_LABELS, type ScaleType } from '../../lib/timing';

const SCALE_OPTIONS = Object.keys(SCALE_LABELS) as ScaleType[];
const METER_OPTIONS: [number, number][] = [[4, 4], [3, 4], [5, 4], [6, 8], [7, 8], [9, 8], [12, 8]];

export function ProjectSettingsModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const projectName = useDAWStore(state => state.projectName);
  const projectAuthor = useDAWStore(state => state.projectAuthor);
  const projectDescription = useDAWStore(state => state.projectDescription);
  const projectTags = useDAWStore(state => state.projectTags);
  const sampleRate = useDAWStore(state => state.sampleRate);
  const bitDepth = useDAWStore(state => state.bitDepth);
  const bpm = useDAWStore(state => state.bpm);
  const timeSignature = useDAWStore(state => state.timeSignature);
  const keySignature = useDAWStore(state => state.keySignature);
  const projectId = useDAWStore(state => state.projectId);
  const createdAt = useDAWStore(state => state.createdAt);
  const setProjectMeta = useDAWStore(state => state.setProjectMeta);
  const setBpm = useDAWStore(state => state.setBpm);
  const setTimeSignature = useDAWStore(state => state.setTimeSignature);
  const setKeySignature = useDAWStore(state => state.setKeySignature);

  const [name, setName] = useState(projectName);
  const [author, setAuthor] = useState(projectAuthor);
  const [description, setDescription] = useState(projectDescription);
  const [tags, setTags] = useState(projectTags.join(', '));
  const [rate, setRate] = useState(sampleRate);
  const [depth, setDepth] = useState(bitDepth);
  const [tempo, setTempo] = useState(bpm);
  const [meter, setMeter] = useState(`${timeSignature[0]}/${timeSignature[1]}`);
  const [keyRoot, setKeyRoot] = useState(keySignature.root);
  const [keyScale, setKeyScale] = useState<ScaleType>(keySignature.scale);

  useEffect(() => {
    if (!isOpen) return;
    setName(projectName);
    setAuthor(projectAuthor);
    setDescription(projectDescription);
    setTags(projectTags.join(', '));
    setRate(sampleRate);
    setDepth(bitDepth);
    setTempo(bpm);
    setMeter(`${timeSignature[0]}/${timeSignature[1]}`);
    setKeyRoot(keySignature.root);
    setKeyScale(keySignature.scale);
  }, [isOpen, projectName, projectAuthor, projectDescription, projectTags, sampleRate, bitDepth, bpm, timeSignature, keySignature]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const save = () => {
    setProjectMeta({
      projectName: name,
      projectAuthor: author,
      projectDescription: description,
      projectTags: tags.split(',').map(tag => tag.trim()).filter(Boolean),
      sampleRate: rate,
      bitDepth: depth,
    });
    if (Number.isFinite(tempo) && tempo >= 20 && tempo <= 300 && tempo !== bpm) setBpm(tempo);
    const selectedMeter = METER_OPTIONS.find(([n, d]) => `${n}/${d}` === meter);
    if (selectedMeter && (selectedMeter[0] !== timeSignature[0] || selectedMeter[1] !== timeSignature[1])) {
      setTimeSignature(selectedMeter);
    }
    if (keyRoot !== keySignature.root || keyScale !== keySignature.scale) {
      setKeySignature({ root: keyRoot, scale: keyScale });
    }
    onClose();
  };

  const inputClass = 'w-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1.5 outline-none focus:border-emerald-500';
  const meterChoices = METER_OPTIONS.some(([n, d]) => `${n}/${d}` === `${timeSignature[0]}/${timeSignature[1]}`)
    ? METER_OPTIONS
    : [[timeSignature[0], timeSignature[1]] as [number, number], ...METER_OPTIONS];

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-settings-title"
      onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="bg-white dark:bg-neutral-800 rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-700 w-full max-w-lg max-h-[85vh] overflow-y-auto text-neutral-800 dark:text-neutral-200">
        <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-200 dark:border-neutral-700">
          <h2 id="project-settings-title" className="text-base font-bold">Project Settings</h2>
          <button onClick={onClose} aria-label="Close project settings" className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white px-1 text-lg">&times;</button>
        </div>
        <div className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 col-span-2">
              <span className="text-neutral-500">Project name</span>
              <input className={inputClass} value={name} onChange={e => setName(e.target.value)} maxLength={120} />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">Artist / author</span>
              <input className={inputClass} value={author} onChange={e => setAuthor(e.target.value)} maxLength={120} placeholder="Your name" />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">Tags (comma separated)</span>
              <input className={inputClass} value={tags} onChange={e => setTags(e.target.value)} placeholder="dubstep, remix" />
            </label>
            <label className="space-y-1 col-span-2">
              <span className="text-neutral-500">Description</span>
              <textarea className={`${inputClass} min-h-16 resize-y`} value={description} onChange={e => setDescription(e.target.value)} maxLength={2000} />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-neutral-500">Tempo (BPM)</span>
              <input type="number" min={20} max={300} className={inputClass} value={tempo} onChange={e => setTempo(Number(e.target.value))} />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">Time signature</span>
              <select className={inputClass} value={meter} onChange={e => setMeter(e.target.value)}>
                {meterChoices.map(([n, d]) => <option key={`${n}/${d}`} value={`${n}/${d}`}>{n}/{d}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">Key root</span>
              <select className={inputClass} value={keyRoot} onChange={e => setKeyRoot(Number(e.target.value))}>
                {PITCH_CLASS_NAMES.map((note, index) => <option key={note} value={index}>{note}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">Scale</span>
              <select className={inputClass} value={keyScale} onChange={e => setKeyScale(e.target.value as ScaleType)}>
                {SCALE_OPTIONS.map(scale => <option key={scale} value={scale}>{SCALE_LABELS[scale]}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">Mix sample rate</span>
              <select className={inputClass} value={rate} onChange={e => setRate(Number(e.target.value))}>
                {[44100, 48000, 88200, 96000].map(value => <option key={value} value={value}>{value} Hz</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">Export bit depth</span>
              <select className={inputClass} value={depth} onChange={e => setDepth(Number(e.target.value))}>
                {[16, 24, 32].map(value => <option key={value} value={value}>{value}-bit</option>)}
              </select>
            </label>
          </div>

          <div className="text-[10px] text-neutral-500 dark:text-neutral-400 border-t border-neutral-200 dark:border-neutral-700 pt-3 space-y-0.5">
            <div>Project ID: {projectId}</div>
            <div>Created: {new Date(createdAt).toLocaleString()}</div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button onClick={onClose} className="px-3 py-1.5 rounded bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 dark:hover:bg-neutral-600">Cancel</button>
            <button onClick={save} className="px-3 py-1.5 rounded bg-emerald-600 text-white hover:bg-emerald-500 font-semibold">Save project info</button>
          </div>
        </div>
      </div>
    </div>
  );
}
