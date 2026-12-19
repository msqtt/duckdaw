import React, { useEffect, useRef, useState } from 'react';
import { useDAWStore, Track, Bus, MASTER_BUS_ID, beginGesture, commitGesture, cancelGesture, type AutomationTarget } from '../../store/dawStore';
import { Plus, Trash2, X } from 'lucide-react';
import { engine } from '../../lib/audioEngine';
import { useShallow } from 'zustand/react/shallow';
import { Dropdown } from '../ui/Dropdown';
import { EffectRack } from './EffectRack';
import { VisualizerRack } from './VisualizerRack';
import { MixerGraph } from './MixerGraph';
import { useAutomationMenu } from './AutomationMenu';
import {
  busAutomationTarget,
  masterAutomationTarget,
  sendAutomationTarget,
  trackAutomationTarget,
} from '../../lib/automation';
import { subscribeFrame } from '../../lib/ticker';
import {
  faderPositionToVolume,
  formatDb,
  formatPan,
  snapPan,
  volumeToDb,
  volumeToFaderPosition,
} from '../../lib/mixerUtils';

const sliderThumb = '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-2 [&::-webkit-slider-thumb]:w-2 [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:h-2 [&::-moz-range-thumb]:w-2 [&::-moz-range-thumb]:border-none [&::-moz-range-thumb]:rounded-full';

const meterPercent = (db: number) => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));

function useStereoMeter(
  getValue: () => number | number[],
  bars: { left: React.RefObject<HTMLDivElement | null>; right: React.RefObject<HTMLDivElement | null> },
  holds: { left: React.RefObject<HTMLDivElement | null>; right: React.RefObject<HTMLDivElement | null> },
  readoutRef: React.RefObject<HTMLSpanElement | null>,
  clipRef: React.RefObject<HTMLDivElement | null>,
  deps: unknown[],
) {
  useEffect(() => {
    let holdL = -100;
    let holdR = -100;
    let holdTimeL = 0;
    let holdTimeR = 0;
    let clipUntil = 0;
    let lastPercentL = -1;
    let lastPercentR = -1;
    let lastHoldL = -1;
    let lastHoldR = -1;
    let lastClipVisible = false;
    let lastReadout = '';
    const update = () => {
      const raw = getValue();
      const values = Array.isArray(raw) ? raw : [raw, raw];
      const now = performance.now();
      const dbs = [values[0] ?? -100, values[1] ?? -100].map(v => (Number.isFinite(v) ? v : -100));
      const percentL = Math.round(meterPercent(dbs[0]) * 10) / 10;
      const percentR = Math.round(meterPercent(dbs[1]) * 10) / 10;
      if (percentL !== lastPercentL) {
        lastPercentL = percentL;
        if (bars.left.current) bars.left.current.style.height = `${percentL}%`;
      }
      if (percentR !== lastPercentR) {
        lastPercentR = percentR;
        if (bars.right.current) bars.right.current.style.height = `${percentR}%`;
      }
      if (dbs[0] >= holdL) { holdL = dbs[0]; holdTimeL = now; }
      else if (now - holdTimeL > 900) { holdL = Math.max(-100, holdL - 0.8); holdTimeL = now; }
      if (dbs[1] >= holdR) { holdR = dbs[1]; holdTimeR = now; }
      else if (now - holdTimeR > 900) { holdR = Math.max(-100, holdR - 0.8); holdTimeR = now; }
      const holdPercentL = Math.round(meterPercent(holdL) * 10) / 10;
      const holdPercentR = Math.round(meterPercent(holdR) * 10) / 10;
      if (holdPercentL !== lastHoldL) {
        lastHoldL = holdPercentL;
        if (holds.left.current) holds.left.current.style.bottom = `${holdPercentL}%`;
      }
      if (holdPercentR !== lastHoldR) {
        lastHoldR = holdPercentR;
        if (holds.right.current) holds.right.current.style.bottom = `${holdPercentR}%`;
      }
      const peak = Math.max(dbs[0], dbs[1]);
      if (peak > -0.3) clipUntil = now + 1500;
      const clipVisible = now < clipUntil;
      if (clipVisible !== lastClipVisible) {
        lastClipVisible = clipVisible;
        if (clipRef.current) clipRef.current.style.opacity = clipVisible ? '1' : '0.25';
      }
      const readout = formatDb(peak);
      if (readout !== lastReadout) {
        lastReadout = readout;
        if (readoutRef.current) readoutRef.current.textContent = readout;
      }
    };
    update();
    return subscribeFrame(update);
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

function FaderMeter({
  value,
  onChange,
  getValue,
  accent,
  label,
  automationTarget,
}: {
  value: number;
  onChange: (v: number) => void;
  getValue: () => number | number[];
  accent: keyof typeof ACCENT;
  label: string;
  automationTarget?: AutomationTarget;
}) {
  const { openMenu, menuElement } = useAutomationMenu();
  const theme = ACCENT[accent];
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const holdLeft = useRef<HTMLDivElement>(null);
  const holdRight = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  const clip = useRef<HTMLDivElement>(null);
  useStereoMeter(getValue, { left, right }, { left: holdLeft, right: holdRight }, readout, clip, [getValue]);
  const position = volumeToFaderPosition(value);
  const db = volumeToDb(value);

  const setPosition = (next: number) => onChange(faderPositionToVolume(next));

  return (
    <div className="flex flex-col items-center gap-1 w-full">
      <div className="flex justify-center items-stretch w-full relative h-40 shrink-0 gap-1">
        <div ref={clip} aria-hidden="true" title="Clip indicator" className="absolute -top-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-red-500 opacity-25 transition-opacity" />
        <div className="flex gap-0.5 h-full">
          {[left, right].map((bar, i) => (
            <div key={i} className="relative w-1.5 h-full bg-neutral-300 dark:bg-neutral-800 rounded overflow-hidden flex flex-col justify-end">
              <div ref={bar} className="w-full bg-gradient-to-t from-emerald-500 via-amber-400 to-red-500" style={{ height: '0%' }} />
              <div ref={i === 0 ? holdLeft : holdRight} className="absolute left-0 right-0 h-px bg-yellow-200/90 pointer-events-none" style={{ bottom: '0%' }} />
            </div>
          ))}
        </div>
        <input
          type="range" min="0" max="1" step="0.001" value={position}
          aria-label={`${label} fader`}
          aria-valuetext={formatDb(db)}
          title="Double-click to reset to 0 dB; scroll to fine-tune; right-click for automation"
          onChange={(e) => setPosition(parseFloat(e.target.value))}
          onDoubleClick={() => onChange(1)}
          onContextMenu={automationTarget ? event => openMenu(event, automationTarget, value) : undefined}
          onWheel={(e) => {
            e.preventDefault();
            const step = e.shiftKey ? 0.004 : 0.015;
            setPosition(Math.max(0, Math.min(1, position + (e.deltaY < 0 ? step : -step))));
          }}
          {...sliderGesture(`Adjust ${label.toLowerCase()} fader`)}
          className={`h-full hover:cursor-ns-resize ${theme.accent} bg-neutral-200 dark:bg-neutral-800 rounded-full appearance-none w-1.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-3 ${theme.thumb} [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-neutral-400 dark:[&::-webkit-slider-thumb]:border-neutral-600 [&::-webkit-slider-thumb]:rounded-sm [&::-webkit-slider-thumb]:shadow [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-neutral-400 dark:[&::-moz-range-thumb]:border-neutral-600 [&::-moz-range-thumb]:rounded-sm`}
          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
        />
      </div>
      <span data-fader-value className="text-[10px] font-mono font-semibold tabular-nums text-neutral-700 dark:text-neutral-200 leading-none min-h-[12px]">
        {formatDb(db)}
      </span>
      <span className="text-[8px] font-mono tabular-nums text-neutral-400 dark:text-neutral-500 leading-none inline-flex items-center gap-1" title="Meter peak">
        <span className="uppercase tracking-wide">PK</span>
        <span ref={readout}>-∞ dB</span>
      </span>
      {menuElement}
    </div>
  );
}

function PanKnob({ value, onChange, label = 'Pan', automationTarget }: { value: number; onChange: (v: number) => void; label?: string; automationTarget?: AutomationTarget }) {
  const { openMenu, menuElement } = useAutomationMenu();
  return (
    <div className="flex flex-col items-center w-full px-2 shrink-0">
      <div className="flex items-center justify-between w-full mb-1">
        <span className="text-[10px] text-neutral-500 font-mono">{label.toUpperCase()}</span>
        <span data-pan-value className="text-[9px] text-neutral-500 font-mono tabular-nums">{formatPan(value)}</span>
      </div>
      <input
        type="range" min="-1" max="1" step="0.01" value={value}
        aria-label={label}
        aria-valuetext={formatPan(value)}
        title="Double-click to center; right-click for automation"
        onChange={(e) => onChange(snapPan(parseFloat(e.target.value)))}
        onDoubleClick={() => onChange(0)}
        onContextMenu={automationTarget ? event => openMenu(event, automationTarget, value) : undefined}
        {...sliderGesture(`Adjust ${label.toLowerCase()}`)}
        className={`w-full accent-blue-500 h-1 bg-neutral-200 dark:bg-neutral-700 rounded appearance-none cursor-ew-resize ${sliderThumb} [&::-webkit-slider-thumb]:bg-blue-500 [&::-moz-range-thumb]:bg-blue-500`}
      />
      {menuElement}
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
  const { openMenu, menuElement } = useAutomationMenu();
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
        const automationTarget = sendAutomationTarget(track.id, send.id);
        return (
          <div key={send.id} data-mixer-send={send.id} className="flex flex-col gap-0.5 bg-neutral-300/40 dark:bg-neutral-800/60 rounded px-1 py-0.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[9px] truncate text-neutral-600 dark:text-neutral-300">{bus?.name ?? 'Bus'}</span>
              <div className="flex items-center gap-0.5">
                <span data-send-value className="text-[9px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400 w-7 text-right">
                  {Math.round(send.level * 100)}%
                </span>
                <button
                  onClick={() => updateSend(track.id, send.id, { preFader: !send.preFader })}
                  className={`text-[8px] font-bold px-1 rounded ${send.preFader ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400' : 'bg-neutral-400/20 text-neutral-500'}`}
                  title={send.preFader ? 'Pre-fader' : 'Post-fader'}
                >
                  {send.preFader ? 'PRE' : 'POST'}
                </button>
                <button aria-label={`Remove send to ${bus?.name ?? 'bus'}`} onClick={() => removeSend(track.id, send.id)} className="text-neutral-400 hover:text-red-500">
                  <X size={9} />
                </button>
              </div>
            </div>
            <input
              type="range" min="0" max="1" step="0.01" value={send.level} aria-label={`Send to ${bus?.name ?? 'bus'}`}
              aria-valuetext={`${Math.round(send.level * 100)}%`}
              title="Send amount — double-click to clear; right-click for automation"
              onChange={(e) => updateSend(track.id, send.id, { level: parseFloat(e.target.value) })}
              onDoubleClick={() => updateSend(track.id, send.id, { level: 0 })}
              onContextMenu={event => openMenu(event, automationTarget, send.level)}
              {...sliderGesture('Adjust send level')}
              className={`w-full h-1 accent-emerald-500 bg-neutral-200 dark:bg-neutral-700 rounded appearance-none cursor-ew-resize ${sliderThumb} [&::-webkit-slider-thumb]:bg-emerald-500 [&::-moz-range-thumb]:bg-emerald-500`}
            />
          </div>
        );
      })}
      {menuElement}
    </div>
  );
}

function EditableName({ name, onCommit, className }: { name: string; onCommit: (name: string) => void; className?: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  useEffect(() => { if (!editing) setValue(name); }, [name, editing]);
  if (!editing) {
    return (
      <span className={`${className ?? ''} cursor-text`} onDoubleClick={(e) => { e.stopPropagation(); setEditing(true); }} title="Double-click to rename">
        {name}
      </span>
    );
  }
  return (
    <input
      autoFocus
      value={value}
      aria-label="Channel name"
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => { setEditing(false); const next = value.trim(); if (next && next !== name) onCommit(next); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setValue(name); setEditing(false); }
      }}
      className={`${className ?? ''} bg-white dark:bg-neutral-950 border border-emerald-500 rounded px-1 outline-none`}
    />
  );
}

function MixerChannel({ track, buses }: { track: Track; buses: Bus[]; key?: React.Key }) {
  const { updateTrack, setTrackOutput, selectedTrackId, selectTrack } = useDAWStore(useShallow(state => ({
    updateTrack: state.updateTrack,
    setTrackOutput: state.setTrackOutput,
    selectedTrackId: state.selectedTrackId,
    selectTrack: state.selectTrack,
  })));
  const channelRef = useRef<HTMLDivElement>(null);
  const isSelected = selectedTrackId === track.id;
  useEffect(() => {
    if (isSelected) channelRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [isSelected]);

  return (
    <div
      ref={channelRef}
      data-mixer-channel={track.id}
      onClick={() => selectTrack(track.id)}
      className={`w-36 shrink-0 border-r border-neutral-300 dark:border-neutral-800 flex flex-col items-center py-2 h-full overflow-y-auto custom-scrollbar gap-2 border-t-2 transition-colors ${isSelected ? 'bg-emerald-50 dark:bg-neutral-800/80' : 'bg-neutral-200 dark:bg-neutral-900'}`}
      style={{ borderTopColor: track.color }}
    >
      <div className="text-xs font-bold truncate w-full px-2 text-center text-neutral-600 dark:text-neutral-300">
        <EditableName name={track.name || 'Track'} onCommit={(name) => updateTrack(track.id, { name })} className="inline-block max-w-full truncate align-middle" />
      </div>
      <div className="flex gap-1">
        <button
          aria-label={`Mute ${track.name}`}
          aria-pressed={track.isMuted}
          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold ${track.isMuted ? 'bg-orange-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
          onClick={(e) => { e.stopPropagation(); updateTrack(track.id, { isMuted: !track.isMuted }); }}
        >M</button>
        <button
          aria-label={`Solo ${track.name}`}
          aria-pressed={track.isSolo}
          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold ${track.isSolo ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
          onClick={(e) => { e.stopPropagation(); updateTrack(track.id, { isSolo: !track.isSolo }); }}
        >S</button>
      </div>

      <div className="w-full px-2 flex flex-col gap-2" onClick={(e) => e.stopPropagation()}>
        <OutputSelect value={track.outputBus ?? MASTER_BUS_ID} buses={buses} onChange={value => setTrackOutput(track.id, value)} />
        <EffectRack target={{ kind: 'track', id: track.id }} effects={track.insertEffects ?? []} />
        <VisualizerRack track={track} />
        <TrackSends track={track} buses={buses} />
      </div>

      <div className="flex-1 flex flex-col items-center justify-end w-full px-2 gap-2 min-h-[140px]">
        <FaderMeter
          label={track.name || 'Track'}
          value={track.volume}
          onChange={v => updateTrack(track.id, { volume: v })}
          getValue={() => {
            const level = engine.getMeter(track.id)?.getValue() ?? -100;
            return level as number | number[];
          }}
          accent="emerald"
          automationTarget={trackAutomationTarget(track.id, 'volume')}
        />
      </div>
      <PanKnob
        value={track.pan}
        onChange={v => updateTrack(track.id, { pan: v })}
        label={`${track.name || 'Track'} pan`}
        automationTarget={trackAutomationTarget(track.id, 'pan')}
      />
    </div>
  );
}

function BusChannel({ bus, buses }: { bus: Bus; buses: Bus[]; key?: React.Key }) {
  const { updateBus, deleteBus, setBusOutput } = useDAWStore(useShallow(state => ({ updateBus: state.updateBus, deleteBus: state.deleteBus, setBusOutput: state.setBusOutput })));

  return (
    <div
      className="w-36 shrink-0 bg-neutral-200/70 dark:bg-neutral-900/70 border-r border-neutral-300 dark:border-neutral-800 flex flex-col items-center py-2 h-full overflow-y-auto custom-scrollbar gap-2 border-t-2"
      style={{ borderTopColor: bus.color }}
    >
      <div className="flex items-center gap-1 w-full px-2">
        <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: bus.color }} />
        <EditableName name={bus.name} onCommit={(name) => updateBus(bus.id, { name })} className="text-xs font-bold truncate flex-1 text-center text-neutral-600 dark:text-neutral-300" />
        <button aria-label={`Delete bus ${bus.name}`} onClick={() => deleteBus(bus.id)} className="text-neutral-400 hover:text-red-500 flex-shrink-0">
          <Trash2 size={11} />
        </button>
      </div>
      <div className="flex gap-1">
        <button
          aria-label={`Mute ${bus.name}`}
          aria-pressed={bus.isMuted}
          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold ${bus.isMuted ? 'bg-orange-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
          onClick={() => updateBus(bus.id, { isMuted: !bus.isMuted })}
        >M</button>
        <button
          aria-label={`Solo ${bus.name}`}
          aria-pressed={bus.isSolo}
          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold ${bus.isSolo ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
          onClick={() => updateBus(bus.id, { isSolo: !bus.isSolo })}
        >S</button>
      </div>
      <div className="w-full px-2 flex flex-col gap-2">
        <OutputSelect value={bus.outputBus} buses={buses} exclude={bus.id} onChange={value => setBusOutput(bus.id, value)} />
        <EffectRack target={{ kind: 'bus', id: bus.id }} effects={bus.insertEffects} />
      </div>
      <div className="flex-1 flex flex-col items-center justify-end w-full px-2 gap-2 min-h-[140px]">
        <FaderMeter
          label={bus.name}
          value={bus.volume}
          onChange={v => updateBus(bus.id, { volume: v })}
          getValue={() => (engine.mixer.getBusMeter(bus.id)?.getValue() ?? -100) as number | number[]}
          accent="emerald"
          automationTarget={busAutomationTarget(bus.id, 'volume')}
        />
      </div>
      <PanKnob
        value={bus.pan}
        onChange={v => updateBus(bus.id, { pan: v })}
        label={`${bus.name} pan`}
        automationTarget={busAutomationTarget(bus.id, 'pan')}
      />
    </div>
  );
}

function MasterChannel() {
  const { masterVolume, setMasterVolume, masterInserts } = useDAWStore(useShallow(state => ({ masterVolume: state.masterVolume, setMasterVolume: state.setMasterVolume, masterInserts: state.masterInserts })));

  return (
    <div className="w-36 shrink-0 bg-neutral-200 dark:bg-neutral-900 border-l border-neutral-300 dark:border-neutral-800 flex flex-col items-center py-2 h-full overflow-y-auto custom-scrollbar gap-2 shadow-[-4px_0_10px_rgba(0,0,0,0.1)] z-10 sticky right-0 border-t-2 border-t-red-500">
      <div className="text-xs font-bold truncate w-full px-2 text-center text-red-600 dark:text-red-500 pointer-events-none">MASTER</div>
      <div className="w-full px-2">
        <EffectRack target={{ kind: 'master' }} effects={masterInserts} />
      </div>
      <div className="flex-1 flex flex-col items-center justify-end w-full px-2 gap-2 min-h-[140px]">
        <FaderMeter
          label="Master"
          value={masterVolume}
          onChange={setMasterVolume}
          getValue={() => (engine.masterMeter?.getValue() ?? -100) as number | number[]}
          accent="red"
          automationTarget={masterAutomationTarget('volume')}
        />
      </div>
    </div>
  );
}

export function Mixer() {
  const { tracks, buses, addBus, setBottomPanel, mixerViewMode, setMixerViewMode, panelHeight, panelFullScreen, setPanelHeight, setPanelFullScreen } = useDAWStore(useShallow(state => ({
    tracks: state.tracks,
    buses: state.buses,
    addBus: state.addBus,
    setBottomPanel: state.setBottomPanel,
    mixerViewMode: state.mixerViewMode,
    setMixerViewMode: state.setMixerViewMode,
    panelHeight: state.panelHeight,
    panelFullScreen: state.panelFullScreen,
    setPanelHeight: state.setPanelHeight,
    setPanelFullScreen: state.setPanelFullScreen,
  })));

  const resizerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!panelFullScreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPanelFullScreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panelFullScreen, setPanelFullScreen]);

  return (
    <div
      className={`${panelFullScreen ? 'absolute inset-x-0 bottom-0 top-[3.5rem] z-50' : 'relative'} bg-neutral-100 dark:bg-neutral-900 border-t border-neutral-300 dark:border-neutral-800 flex flex-col select-none`}
      style={!panelFullScreen ? { height: panelHeight } : undefined}
    >
      {!panelFullScreen && (
        <div
          ref={resizerRef}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize mixer panel"
          aria-valuemin={150}
          aria-valuemax={800}
          aria-valuenow={Math.round(panelHeight)}
          tabIndex={0}
          title="Drag to resize; arrow keys adjust"
          className="absolute top-0 left-0 right-0 h-1 cursor-ns-resize hover:bg-emerald-500/50 focus:outline-none focus:bg-emerald-500/70 z-20"
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') { e.preventDefault(); setPanelHeight(Math.max(150, Math.min(800, panelHeight + 20))); }
            if (e.key === 'ArrowDown') { e.preventDefault(); setPanelHeight(Math.max(150, Math.min(800, panelHeight - 20))); }
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const startY = e.clientY;
            const startHeight = panelHeight;
            const onMove = (m: PointerEvent) => setPanelHeight(Math.max(150, Math.min(800, startHeight + (startY - m.clientY))));
            const onUp = () => {
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
              window.removeEventListener('pointercancel', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onUp);
          }}
        />
      )}
      <div className="h-8 bg-neutral-200/80 dark:bg-neutral-800/80 border-b border-neutral-300 dark:border-neutral-800 flex items-center px-4 justify-between shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-xs font-bold text-neutral-600 dark:text-neutral-300">MIXER</span>
          <div role="tablist" aria-label="Mixer view mode" className="flex items-center gap-0.5 rounded-md bg-neutral-300/70 dark:bg-neutral-900 p-0.5">
            {(['channels', 'graph'] as const).map(mode => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={mixerViewMode === mode}
                data-mixer-mode-tab={mode}
                onClick={() => setMixerViewMode(mode)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide transition-colors ${mixerViewMode === mode ? 'bg-white dark:bg-neutral-700 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300'}`}
              >
                {mode === 'channels' ? 'Channels' : 'Graph'}
              </button>
            ))}
          </div>
          <button onClick={() => addBus()} className="flex items-center gap-1 text-[10px] font-bold text-neutral-500 hover:text-emerald-500 transition-colors">
            <Plus size={12} /> BUS
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            aria-label={panelFullScreen ? 'Exit full screen mixer' : 'Full screen mixer'}
            title={panelFullScreen ? 'Exit full screen (Esc)' : 'Full screen mixer'}
            onClick={() => setPanelFullScreen(!panelFullScreen)}
            className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            {panelFullScreen ? '↙' : '↗'}
          </button>
          <button
            aria-label="Close mixer"
            title="Close mixer"
            onClick={() => setBottomPanel(null)}
            className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white mb-1 leading-none text-lg font-mono font-bold ml-2"
          >
            &times;
          </button>
        </div>
      </div>
      {mixerViewMode === 'graph' ? (
        <MixerGraph />
      ) : (
        <div className="flex flex-1 overflow-x-auto custom-scrollbar bg-neutral-50 dark:bg-neutral-950 pr-4">
          {tracks.map(track => <MixerChannel key={track.id} track={track} buses={buses} />)}
          {buses.map(bus => <BusChannel key={bus.id} bus={bus} buses={buses} />)}
          <MasterChannel />
        </div>
      )}
    </div>
  );
}
