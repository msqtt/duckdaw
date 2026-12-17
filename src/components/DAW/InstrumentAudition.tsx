import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Tone from 'tone';
import { Play } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useDAWStore, type Track } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';
import { buildAuditionKeyboard } from '../../lib/auditionKeyboard';
import { midiToNoteName } from '../../lib/noteUtils';
import { connectMidiInputs } from '../../lib/midiInput';
import type { InstrumentInstance } from '../../lib/plugins/types';

const MIN_OCTAVE = 0;
const MAX_OCTAVE = 7;
const NOTE_VELOCITY = 0.85;

interface ActiveSource {
  midi: number;
  note: string;
}

// Compact audition strip for every instrument editor: demo Play button, octave
// selector and a two-octave keyboard that holds notes with mouse/touch or an
// external MIDI keyboard. Notes route through the track's live voice/mixer so
// edits made in the editor are heard immediately without closing the dialog.
export function InstrumentAudition({ track }: { track: Track }) {
  const { midiDeviceId, midiChannel } = useDAWStore(useShallow(state => ({
    midiDeviceId: state.recordSettings.midiDeviceId,
    midiChannel: state.recordSettings.midiChannel,
  })));
  const [baseOctave, setBaseOctave] = useState(() => (track.instrument === 'drum' ? 2 : 4));
  const [activeMidis, setActiveMidis] = useState<Set<number>>(() => new Set());
  const [demoActive, setDemoActive] = useState(false);
  const [midiStatus, setMidiStatus] = useState<'connecting' | 'ready' | 'unavailable'>('connecting');

  const activeSourcesRef = useRef(new Map<string, ActiveSource>());
  const heldCountsRef = useRef(new Map<string, number>());
  const pointerNotesRef = useRef(new Map<number, ActiveSource>());
  const previewRef = useRef<InstrumentInstance | null>(null);
  const previewKeyRef = useRef('');
  const demoTimerRef = useRef<number | null>(null);
  const previousInstrumentRef = useRef(track.instrument);

  const previewSignature = useMemo(() => JSON.stringify({
    id: track.id,
    instrument: track.instrument,
    type: track.type,
    env: track.env,
    params: track.instrumentParams,
  }), [track.id, track.instrument, track.type, track.env, track.instrumentParams]);

  const resolveSynth = (): InstrumentInstance | null => {
    const live = engine.synths.get(track.id);
    if (live) return live;
    if (!previewRef.current || previewKeyRef.current !== previewSignature) {
      previewRef.current?.dispose();
      previewRef.current = null;
      previewKeyRef.current = '';
      try {
        previewRef.current = engine.createPreviewSynth(track);
        previewKeyRef.current = previewSignature;
      } catch {
        previewRef.current = null;
      }
    }
    return previewRef.current;
  };
  const resolveSynthRef = useRef(resolveSynth);
  resolveSynthRef.current = resolveSynth;

  const keyboard = useMemo(() => buildAuditionKeyboard(baseOctave), [baseOctave]);

  const syncActiveMidis = useCallback(() => {
    const next = new Set<number>();
    for (const source of activeSourcesRef.current.values()) next.add(source.midi);
    setActiveMidis(next);
  }, []);

  const releaseSource = useCallback((source: string) => {
    const entry = activeSourcesRef.current.get(source);
    if (!entry) return;
    activeSourcesRef.current.delete(source);
    const remaining = (heldCountsRef.current.get(entry.note) ?? 1) - 1;
    if (remaining <= 0) {
      heldCountsRef.current.delete(entry.note);
      const synth = resolveSynthRef.current();
      try {
        synth?.triggerRelease?.(entry.note);
      } catch { /* preview is best-effort */ }
    } else {
      heldCountsRef.current.set(entry.note, remaining);
    }
    syncActiveMidis();
  }, [syncActiveMidis]);

  const attackSource = useCallback((source: string, midi: number, velocity = NOTE_VELOCITY) => {
    const previous = activeSourcesRef.current.get(source);
    if (previous?.midi === midi) return;
    if (previous) releaseSource(source);

    const note = midiToNoteName(midi);
    activeSourcesRef.current.set(source, { midi, note });
    const count = (heldCountsRef.current.get(note) ?? 0) + 1;
    heldCountsRef.current.set(note, count);
    syncActiveMidis();

    if (count > 1) return;
    const fire = () => {
      if ((heldCountsRef.current.get(note) ?? 0) <= 0) return;
      const synth = resolveSynthRef.current();
      try {
        if (synth?.triggerAttack) synth.triggerAttack(note, undefined, velocity);
        else synth?.triggerAttackRelease(note, 0.35, undefined, velocity);
      } catch { /* preview is best-effort */ }
    };
    if (Tone.getContext().state !== 'running') {
      Tone.start().then(fire).catch(() => {});
    } else {
      fire();
    }
  }, [releaseSource, syncActiveMidis]);

  const releaseAllSources = useCallback(() => {
    const notes = new Set([...activeSourcesRef.current.values()].map(entry => entry.note));
    activeSourcesRef.current.clear();
    heldCountsRef.current.clear();
    pointerNotesRef.current.clear();
    syncActiveMidis();
    const synth = resolveSynthRef.current();
    if (!synth) return;
    try {
      if (synth.releaseAll) synth.releaseAll();
      else for (const note of notes) synth.triggerRelease?.(note);
    } catch { /* preview is best-effort */ }
  }, [syncActiveMidis]);

  useEffect(() => {
    if (previousInstrumentRef.current === track.instrument) return;
    previousInstrumentRef.current = track.instrument;
    releaseAllSources();
    if (track.instrument === 'drum') setBaseOctave(2);
    else if (track.instrument) setBaseOctave(4);
  }, [track.instrument, releaseAllSources]);

  useEffect(() => {
    if (previewRef.current && previewKeyRef.current && previewKeyRef.current !== previewSignature) {
      previewRef.current.dispose();
      previewRef.current = null;
      previewKeyRef.current = '';
    }
  }, [previewSignature]);

  useEffect(() => {
    let active = true;
    let disconnect: (() => void) | null = null;
    setMidiStatus('connecting');
    connectMidiInputs((data) => {
      if (!active) return;
      const [status = 0, data1 = 0, data2 = 0] = data;
      const command = status & 0xf0;
      const channel = status & 0x0f;
      if (midiChannel !== null && channel !== midiChannel) return;
      if (command === 0x90 && data2 > 0) {
        attackSource(`midi:${channel}:${data1}`, data1, Math.max(0.1, data2 / 127));
      } else if (command === 0x80 || (command === 0x90 && data2 === 0)) {
        releaseSource(`midi:${channel}:${data1}`);
      } else if (command === 0xb0 && (data1 === 123 || data1 === 120)) {
        releaseAllSources();
      }
    }, {
      deviceId: midiDeviceId ?? undefined,
      timeoutMs: 5000,
      onStateChange: inputs => { if (active) setMidiStatus(inputs.length > 0 ? 'ready' : 'unavailable'); },
    }).then(cleanup => {
      if (!active) {
        cleanup();
        return;
      }
      disconnect = cleanup;
      setMidiStatus('ready');
    }).catch(() => {
      if (active) setMidiStatus('unavailable');
    });
    return () => {
      active = false;
      disconnect?.();
      for (const source of [...activeSourcesRef.current.keys()]) {
        if (source.startsWith('midi:')) releaseSource(source);
      }
    };
  }, [midiDeviceId, midiChannel, attackSource, releaseSource, releaseAllSources]);

  useEffect(() => () => {
    releaseAllSources();
    previewRef.current?.dispose();
    previewRef.current = null;
    previewKeyRef.current = '';
    if (demoTimerRef.current !== null) {
      window.clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
  }, [releaseAllSources]);

  const flashDemo = () => {
    setDemoActive(true);
    if (demoTimerRef.current !== null) window.clearTimeout(demoTimerRef.current);
    demoTimerRef.current = window.setTimeout(() => {
      setDemoActive(false);
      demoTimerRef.current = null;
    }, 220);
  };

  const playDemoNote = () => {
    const note = midiToNoteName(keyboard.startMidi);
    const fire = () => {
      const synth = resolveSynthRef.current();
      try {
        synth?.triggerAttackRelease(note, '8n', undefined, NOTE_VELOCITY);
      } catch { /* preview is best-effort */ }
      flashDemo();
    };
    if (Tone.getContext().state !== 'running') {
      Tone.start().then(fire).catch(() => {});
    } else {
      fire();
    }
  };

  const handleKeyPointerDown = (event: React.PointerEvent<HTMLButtonElement>, midi: number) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch { /* older browsers */ }
    pointerNotesRef.current.set(event.pointerId, { midi, note: midiToNoteName(midi) });
    attackSource(`pointer:${event.pointerId}`, midi);
  };

  const handleKeyPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const current = pointerNotesRef.current.get(event.pointerId);
    if (!current) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const keyElement = target instanceof Element ? target.closest<HTMLElement>('[data-audition-midi]') : null;
    const midi = Number(keyElement?.dataset.auditionMidi);
    if (!Number.isFinite(midi) || midi === current.midi) return;
    pointerNotesRef.current.set(event.pointerId, { midi, note: midiToNoteName(midi) });
    attackSource(`pointer:${event.pointerId}`, midi);
  };

  const handleKeyPointerEnd = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!pointerNotesRef.current.has(event.pointerId)) return;
    pointerNotesRef.current.delete(event.pointerId);
    releaseSource(`pointer:${event.pointerId}`);
  };

  const keyHandlers = (midi: number) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => handleKeyPointerDown(event, midi),
    onPointerMove: handleKeyPointerMove,
    onPointerUp: handleKeyPointerEnd,
    onPointerCancel: handleKeyPointerEnd,
    onLostPointerCapture: handleKeyPointerEnd,
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
  });

  const midiLabel = midiStatus === 'ready' ? 'Mouse + MIDI' : midiStatus === 'connecting' ? 'MIDI…' : 'Mouse';

  return (
    <div
      data-instrument-audition
      className="shrink-0 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/50 px-4 py-3 flex flex-col gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={playDemoNote}
            aria-label="Play a test note"
            title={`Play ${midiToNoteName(keyboard.startMidi)}`}
            className={`flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors ${
              demoActive
                ? 'bg-emerald-500 text-white'
                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25'
            }`}
          >
            <Play size={11} fill="currentColor" /> Play
          </button>
          <div className="flex items-center gap-1 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
            <button
              type="button"
              aria-label="Octave down"
              title="Octave down"
              onClick={() => setBaseOctave(octave => Math.max(MIN_OCTAVE, octave - 1))}
              className="w-6 h-6 rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-200/70 dark:hover:bg-neutral-700 text-neutral-600 dark:text-neutral-300"
            >
              −
            </button>
            <span title="Keyboard range" className="min-w-[52px] text-center select-none">{keyboard.label}</span>
            <button
              type="button"
              aria-label="Octave up"
              title="Octave up"
              onClick={() => setBaseOctave(octave => Math.min(MAX_OCTAVE, octave + 1))}
              className="w-6 h-6 rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-200/70 dark:hover:bg-neutral-700 text-neutral-600 dark:text-neutral-300"
            >
              +
            </button>
          </div>
        </div>
        <div
          className="flex items-center gap-1.5 text-[9px] uppercase tracking-wider text-neutral-400"
          title={
            midiStatus === 'ready'
              ? 'External MIDI keyboard ready'
              : midiStatus === 'connecting'
                ? 'Looking for a MIDI input device…'
                : 'No MIDI input detected — use the mouse keys or choose a device in Settings'
          }
        >
          <span className={`w-1.5 h-1.5 rounded-full ${
            midiStatus === 'ready'
              ? 'bg-emerald-500'
              : midiStatus === 'connecting'
                ? 'bg-amber-400 animate-pulse'
                : 'bg-neutral-400'
          }`} />
          <span>{midiLabel}</span>
        </div>
      </div>

      <div
        role="group"
        aria-label="Audition keyboard"
        className="relative h-20 w-full select-none touch-none rounded-md overflow-hidden border border-neutral-300 dark:border-neutral-700"
      >
        <div className="flex h-full">
          {keyboard.white.map(key => {
            const active = activeMidis.has(key.midi);
            return (
              <button
                key={key.midi}
                type="button"
                data-audition-key
                data-audition-midi={key.midi}
                data-note={key.note}
                aria-label={`Play note ${key.note}`}
                title={key.note}
                {...keyHandlers(key.midi)}
                className={`relative flex-1 min-w-0 border-r last:border-r-0 border-neutral-300 dark:border-neutral-700 flex items-end justify-center pb-1 text-[8px] font-mono transition-colors ${
                  active
                    ? 'bg-emerald-300 dark:bg-emerald-500 text-neutral-900'
                    : 'bg-white dark:bg-neutral-100 text-neutral-500 hover:bg-emerald-50 dark:hover:bg-emerald-100'
                }`}
              >
                {key.label && <span className="pointer-events-none">{key.label}</span>}
              </button>
            );
          })}
        </div>
        {keyboard.black.map(key => {
          const active = activeMidis.has(key.midi);
          const whiteWidth = 100 / keyboard.white.length;
          const left = (key.afterWhiteIndex! + 1) * whiteWidth;
          return (
            <button
              key={key.midi}
              type="button"
              data-audition-key
              data-audition-midi={key.midi}
              data-note={key.note}
              aria-label={`Play note ${key.note}`}
              title={key.note}
              {...keyHandlers(key.midi)}
              className={`absolute top-0 h-[60%] -translate-x-1/2 rounded-b border border-neutral-900/60 z-10 transition-colors ${
                active ? 'bg-emerald-500 border-emerald-300' : 'bg-neutral-900 hover:bg-neutral-700'
              }`}
              style={{ left: `${left}%`, width: `${whiteWidth * 0.62}%` }}
            />
          );
        })}
      </div>
    </div>
  );
}
