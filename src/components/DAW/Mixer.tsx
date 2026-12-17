import React, { useEffect, useRef } from 'react';
import { useDAWStore, Track, Bus, MASTER_BUS_ID, beginGesture, commitGesture, cancelGesture } from '../../store/dawStore';
import { Plus, Trash2, X } from 'lucide-react';
import { engine } from '../../lib/audioEngine';
import { useShallow } from 'zustand/react/shallow';
import { Dropdown } from '../ui/Dropdown';
import { EffectRack } from './EffectRack';

const sliderThumb = '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-2 [&::-webkit-slider-thumb]:w-2 [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:h-2 [&::-moz-range-thumb]:w-2 [&::-moz-range-thumb]:border-none [&::-moz-range-thumb]:rounded-full';

function useMeterAnimation(getLevel: () => number, meterRef: React.RefObject<HTMLDivElement | null>, deps: unknown[]) {
  useEffect(() => {
    let animationFrameId: number;
    const updateMeter = () => {
      const level = getLevel();
      let db = Array.isArray(level) ? level[0] : level;
      if (!isFinite(db)) db = -100;
      if (meterRef.current) meterRef.current.style.height = `${Math.max(0, Math.min(100, (db + 60) * (100 / 60)))}%`;
      animationFrameId = requestAnimationFrame(updateMeter);
    };
    updateMeter();
    return () => cancelAnimationFrame(animationFrameId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

const sliderGesture = (label: string) => ({
  onPointerDown: () => beginGesture(label),
  onPointerUp: () => commitGesture(),
  onPointerCancel: () => cancelGesture(),
  onBlur: () => commitGesture(),
});

const ACCENT = {
  emerald: { accent: 'accent-emerald-500', thumb: '[&::-webkit-slider-thumb]:bg-emerald-500 [&::-moz-range-thumb]:bg-emerald-500' },
  red: { accent: 'accent-red-500', thumb: '[&::-webkit-slider-thumb]:bg-red-500 [&::-moz-range-thumb]:bg-red-500' },
} as const;

function FaderMeter({ value, onChange, meterRef, accent }: { value: number; onChange: (v: number) => void; meterRef: React.RefObject<HTMLDivElement | null>; accent: keyof typeof ACCENT }) {
  const theme = ACCENT[accent];
  return (
    <div className="flex justify-center w-full relative h-40 shrink-0">
      <div className="w-1.5 h-full bg-neutral-300 dark:bg-neutral-800 rounded overflow-hidden mr-6 flex flex-col justify-end">
        <div ref={meterRef} className="w-full bg-gradient-to-t from-emerald-500 via-amber-400 to-red-500" style={{ height: '0%' }} />
      </div>
      <input
        type="range" min="0" max="1" step="0.01" value={value}
        aria-label="Channel fader"
        onChange={(e) => onChange(parseFloat(e.target.value))}
        {...sliderGesture('Adjust fader')}
        className={`h-full hover:cursor-ns-resize ${theme.accent} bg-neutral-200 dark:bg-neutral-800 rounded-full appearance-none w-1.5 absolute right-6 top-0 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-3 ${theme.thumb} [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-neutral-400 dark:[&::-webkit-slider-thumb]:border-neutral-600 [&::-webkit-slider-thumb]:rounded-sm [&::-webkit-slider-thumb]:shadow [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-neutral-400 dark:[&::-moz-range-thumb]:border-neutral-600 [&::-moz-range-thumb]:rounded-sm`}
        style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
      />
    </div>
  );
}

function PanKnob({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="flex flex-col items-center w-full px-2 shrink-0">
      <span className="text-[10px] text-neutral-500 font-mono mb-1">PAN</span>
      <input
        type="range" min="-1" max="1" step="0.01" value={value} aria-label="Pan"
        onChange={(e) => onChange(parseFloat(e.target.value))}
        {...sliderGesture('Adjust pan')}
        className={`w-full accent-blue-500 h-1 bg-neutral-200 dark:bg-neutral-700 rounded appearance-none cursor-ew-resize ${sliderThumb} [&::-webkit-slider-thumb]:bg-blue-500 [&::-moz-range-thumb]:bg-blue-500`}
      />
    </div>
  );
}

function OutputSelect({ value, buses, exclude, onChange }: { value: string; buses: Bus[]; exclude?: string; onChange: (v: string) => void }) {
  return (
    <Dropdown
      options={[{ value: MASTER_BUS_ID, label: 'Master' }, ...buses.filter(bus => bus.id !== exclude).map(bus => ({ value: bus.id, label: bus.name }))]}
      value={value}
      onChange={onChange}
      align="right"
      triggerClassName="w-full flex items-center justify-between bg-neutral-300/50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-1 h-5 text-[9px] text-neutral-600 dark:text-neutral-300 hover:border-emerald-500 transition-colors cursor-pointer"
    />
  );
}

function TrackSends({ track, buses }: { track: Track; buses: Bus[] }) {
  const { addSend, updateSend, removeSend } = useDAWStore(useShallow(state => ({
    addSend: state.addSend, updateSend: state.updateSend, removeSend: state.removeSend,
  })));
  const sends = track.sends ?? [];
  return (
    <div className="flex flex-col gap-1 w-full">
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-400">Sends</span>
        <Dropdown
          options={buses.map(bus => ({ value: bus.id, label: bus.name }))}
          value=""
          onChange={value => addSend(track.id, value as string)}
          align="right"
          triggerClassName="flex items-center justify-center w-4 h-4 rounded text-neutral-400 hover:text-emerald-500 hover:bg-neutral-300 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
          trigger={<Plus size={11} />}
        />
      </div>
      {sends.map(send => {
        const bus = buses.find(candidate => candidate.id === send.busId);
        return (
          <div key={send.id} className="flex flex-col gap-0.5 bg-neutral-300/40 dark:bg-neutral-800/60 rounded px-1 py-0.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[9px] truncate text-neutral-600 dark:text-neutral-300">{bus?.name ?? 'Bus'}</span>
              <div className="flex items-center gap-0.5">
                <button
                  onClick={() => updateSend(track.id, send.id, { preFader: !send.preFader })}
                  className={`text-[8px] font-bold px-1 rounded ${send.preFader ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400' : 'bg-neutral-400/20 text-neutral-500'}`}
                  title={send.preFader ? 'Pre-fader' : 'Post-fader'}
                >
                  {send.preFader ? 'PRE' : 'POST'}
                </button>
                <button aria-label="Remove send" onClick={() => removeSend(track.id, send.id)} className="text-neutral-400 hover:text-red-500">
                  <X size={9} />
                </button>
              </div>
            </div>
            <input
              type="range" min="0" max="1" step="0.01" value={send.level} aria-label={`Send to ${bus?.name ?? 'bus'}`}
              onChange={(e) => updateSend(track.id, send.id, { level: parseFloat(e.target.value) })}
              {...sliderGesture('Adjust send level')}
              className={`w-full h-1 accent-emerald-500 bg-neutral-200 dark:bg-neutral-700 rounded appearance-none cursor-ew-resize ${sliderThumb} [&::-webkit-slider-thumb]:bg-emerald-500 [&::-moz-range-thumb]:bg-emerald-500`}
            />
          </div>
        );
      })}
    </div>
  );
}

function MixerChannel({ track, buses }: { track: Track; buses: Bus[]; key?: React.Key }) {
  const { updateTrack, setTrackOutput } = useDAWStore(useShallow(state => ({ updateTrack: state.updateTrack, setTrackOutput: state.setTrackOutput })));
  const meterRef = useRef<HTMLDivElement>(null);
  useMeterAnimation(() => {
    const level = engine.getMeter(track.id)?.getValue() ?? -100;
    return Array.isArray(level) ? level[0] : level;
  }, meterRef, [track.id]);

  return (
    <div className="w-36 shrink-0 bg-neutral-200 dark:bg-neutral-900 border-r border-neutral-300 dark:border-neutral-800 flex flex-col items-center py-2 h-full overflow-y-auto custom-scrollbar gap-2">
      <div className="text-xs font-bold truncate w-full px-2 text-center text-neutral-600 dark:text-neutral-300 pointer-events-none">
        {track.name}
      </div>
      <div className="flex gap-1">
        <button
          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold ${track.isMuted ? 'bg-orange-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
          onClick={() => updateTrack(track.id, { isMuted: !track.isMuted })}
        >M</button>
        <button
          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold ${track.isSolo ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
          onClick={() => updateTrack(track.id, { isSolo: !track.isSolo })}
        >S</button>
      </div>

      <div className="w-full px-2 flex flex-col gap-2">
        <OutputSelect value={track.outputBus ?? MASTER_BUS_ID} buses={buses} onChange={value => setTrackOutput(track.id, value)} />
        <EffectRack target={{ kind: 'track', id: track.id }} effects={track.insertEffects ?? []} />
        <TrackSends track={track} buses={buses} />
        <div className="flex flex-col gap-1">
          <div className="flex justify-between items-center text-[9px] text-emerald-600">
            <span>REV</span>
            <input type="range" min="0" max="1" step="0.05" value={track.reverb || 0} aria-label="Reverb send" onChange={(e) => updateTrack(track.id, { reverb: parseFloat(e.target.value) })}
               {...sliderGesture('Adjust reverb send')}
               className={`w-16 h-1 accent-emerald-500 bg-neutral-200 dark:bg-neutral-700 rounded appearance-none cursor-ew-resize ${sliderThumb} [&::-webkit-slider-thumb]:bg-emerald-500 [&::-moz-range-thumb]:bg-emerald-500`} />
          </div>
          <div className="flex justify-between items-center text-[9px] text-blue-500">
            <span>DLY</span>
            <input type="range" min="0" max="1" step="0.05" value={track.delay || 0} aria-label="Delay send" onChange={(e) => updateTrack(track.id, { delay: parseFloat(e.target.value) })}
               {...sliderGesture('Adjust delay send')}
               className={`w-16 h-1 accent-blue-500 bg-neutral-200 dark:bg-neutral-700 rounded appearance-none cursor-ew-resize ${sliderThumb} [&::-webkit-slider-thumb]:bg-blue-500 [&::-moz-range-thumb]:bg-blue-500`} />
          </div>
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-end w-full px-2 gap-2 min-h-[120px]">
        <FaderMeter value={track.volume} onChange={v => updateTrack(track.id, { volume: v })} meterRef={meterRef} accent="emerald" />
      </div>
      <PanKnob value={track.pan} onChange={v => updateTrack(track.id, { pan: v })} />
    </div>
  );
}

function BusChannel({ bus, buses }: { bus: Bus; buses: Bus[]; key?: React.Key }) {
  const { updateBus, deleteBus, setBusOutput } = useDAWStore(useShallow(state => ({ updateBus: state.updateBus, deleteBus: state.deleteBus, setBusOutput: state.setBusOutput })));
  const meterRef = useRef<HTMLDivElement>(null);
  useMeterAnimation(() => {
    const level = engine.mixer.getBusMeter(bus.id)?.getValue() ?? -100;
    return Array.isArray(level) ? level[0] : level;
  }, meterRef, [bus.id]);

  return (
    <div className="w-36 shrink-0 bg-neutral-200/70 dark:bg-neutral-900/70 border-r border-neutral-300 dark:border-neutral-800 flex flex-col items-center py-2 h-full overflow-y-auto custom-scrollbar gap-2">
      <div className="flex items-center gap-1 w-full px-2">
        <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: bus.color }} />
        <span className="text-xs font-bold truncate flex-1 text-center text-neutral-600 dark:text-neutral-300">{bus.name}</span>
        <button aria-label="Delete bus" onClick={() => deleteBus(bus.id)} className="text-neutral-400 hover:text-red-500 flex-shrink-0">
          <Trash2 size={11} />
        </button>
      </div>
      <div className="flex gap-1">
        <button
          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold ${bus.isMuted ? 'bg-orange-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
          onClick={() => updateBus(bus.id, { isMuted: !bus.isMuted })}
        >M</button>
        <button
          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold ${bus.isSolo ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
          onClick={() => updateBus(bus.id, { isSolo: !bus.isSolo })}
        >S</button>
      </div>
      <div className="w-full px-2 flex flex-col gap-2">
        <OutputSelect value={bus.outputBus} buses={buses} exclude={bus.id} onChange={value => setBusOutput(bus.id, value)} />
        <EffectRack target={{ kind: 'bus', id: bus.id }} effects={bus.insertEffects} />
      </div>
      <div className="flex-1 flex flex-col items-center justify-end w-full px-2 gap-2 min-h-[120px]">
        <FaderMeter value={bus.volume} onChange={v => updateBus(bus.id, { volume: v })} meterRef={meterRef} accent="emerald" />
      </div>
      <PanKnob value={bus.pan} onChange={v => updateBus(bus.id, { pan: v })} />
    </div>
  );
}

function MasterChannel() {
  const { masterVolume, setMasterVolume, masterInserts } = useDAWStore(useShallow(state => ({ masterVolume: state.masterVolume, setMasterVolume: state.setMasterVolume, masterInserts: state.masterInserts })));
  const meterRef = useRef<HTMLDivElement>(null);
  useMeterAnimation(() => {
    const val = engine.masterMeter?.getValue() ?? -100;
    return typeof val === 'number' ? val : -100;
  }, meterRef, []);

  return (
    <div className="w-36 shrink-0 bg-neutral-200 dark:bg-neutral-900 border-l border-neutral-300 dark:border-neutral-800 flex flex-col items-center py-2 h-full overflow-y-auto custom-scrollbar gap-2 shadow-[-4px_0_10px_rgba(0,0,0,0.1)] z-10 sticky right-0">
      <div className="text-xs font-bold truncate w-full px-2 text-center text-red-600 dark:text-red-500 pointer-events-none">MASTER</div>
      <div className="w-full px-2">
        <EffectRack target={{ kind: 'master' }} effects={masterInserts} />
      </div>
      <div className="flex-1 flex flex-col items-center justify-end w-full px-2 gap-2 min-h-[120px]">
        <FaderMeter value={masterVolume} onChange={setMasterVolume} meterRef={meterRef} accent="red" />
      </div>
      <div className="mt-4 flex flex-col items-center w-full px-2 opacity-0 pointer-events-none">
        <span className="text-[10px] text-neutral-500 font-mono mb-1">PAN</span>
        <input type="range" className="w-full h-1" />
      </div>
    </div>
  );
}

export function Mixer() {
  const { tracks, buses, addBus, bottomPanel, setBottomPanel, panelHeight, panelFullScreen, setPanelHeight, setPanelFullScreen } = useDAWStore(useShallow(state => ({
    tracks: state.tracks,
    buses: state.buses,
    addBus: state.addBus,
    bottomPanel: state.bottomPanel,
    setBottomPanel: state.setBottomPanel,
    panelHeight: state.panelHeight,
    panelFullScreen: state.panelFullScreen,
    setPanelHeight: state.setPanelHeight,
    setPanelFullScreen: state.setPanelFullScreen,
  })));

  return (
    <div
      className={`${panelFullScreen ? 'absolute inset-x-0 bottom-0 top-[3.5rem] z-50' : 'relative'} bg-neutral-100 dark:bg-neutral-900 border-t border-neutral-300 dark:border-neutral-800 flex flex-col select-none`}
      style={!panelFullScreen ? { height: panelHeight } : undefined}
    >
      {!panelFullScreen && (
        <div
          className="absolute top-0 left-0 right-0 h-1 cursor-ns-resize hover:bg-emerald-500/50 z-20"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const startY = e.clientY;
            const startHeight = panelHeight;
            const onMove = (m: PointerEvent) => setPanelHeight(Math.max(150, Math.min(800, startHeight + (startY - m.clientY))));
            const onUp = () => {
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
          }}
        />
      )}
      <div className="h-8 bg-neutral-200/80 dark:bg-neutral-800/80 border-b border-neutral-300 dark:border-neutral-800 flex items-center px-4 justify-between shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-xs font-bold text-neutral-600 dark:text-neutral-300">MIXER</span>
          <button onClick={() => addBus()} className="flex items-center gap-1 text-[10px] font-bold text-neutral-500 hover:text-emerald-500 transition-colors">
            <Plus size={12} /> BUS
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setPanelFullScreen(!panelFullScreen)} className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white">
            {panelFullScreen ? '↙' : '↗'}
          </button>
          <button onClick={() => setBottomPanel(null)} className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white mb-1 leading-none text-lg font-mono font-bold ml-2">
            &times;
          </button>
        </div>
      </div>
      <div className="flex flex-1 overflow-x-auto custom-scrollbar bg-neutral-50 dark:bg-neutral-950 pr-4">
        {tracks.map(track => <MixerChannel key={track.id} track={track} buses={buses} />)}
        {buses.map(bus => <BusChannel key={bus.id} bus={bus} buses={buses} />)}
        <MasterChannel />
      </div>
    </div>
  );
}