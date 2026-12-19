import React, { useState, useEffect, useRef, useMemo } from 'react';
import * as Tone from 'tone';
import { useDAWStore, beginGesture, commitGesture, cancelGesture, Clip, Note } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';
import { beatsPerBar, isBeatBoundary } from '../../lib/time';
import { subscribeFrame } from '../../lib/ticker';
import { startPointerDrag } from '../../lib/pointerDrag';
import { midiToNoteName, noteNameToMidi } from '../../lib/noteUtils';
import { useShallow } from 'zustand/react/shallow';
import { SCALE_LABELS, isPitchInKey, scalePitchClasses, type ScaleType } from '../../lib/timing';
import { getUiHandlers, setPianoRollHandlers } from '../../commands/viewBridge';
import { shortcutLabel } from '../../commands/registry';
import { ContextMenu, type ContextMenuEntry } from '../ui/ContextMenu';

const KEY_COUNT = 128;
const MIN_DURATION = 0.015625;
const VELOCITY_LANE_HEIGHT = 56;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

const CHORD_INTERVALS: Record<string, number[]> = {
  single: [0],
  major: [0, 4, 7],
  minor: [0, 3, 7],
  octave: [0, 12],
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const keyIndexToMidi = (index: number) => 127 - index;
const rowToMidi = (row: number) => clamp(Math.round(row), 0, KEY_COUNT - 1);
const midiToKeyIndex = (midi: number) => (midi >= 0 && midi <= 127 ? 127 - midi : -1);
const noteMidi = (note: Note) => noteNameToMidi(note.note) ?? 60;
const noteKeyIndex = (note: Note) => midiToKeyIndex(noteMidi(note));
const generateNoteId = () => Math.random().toString(36).slice(2, 10);

type Tool = 'select' | 'draw' | 'erase' | 'split';

interface ContextMenuState {
  x: number;
  y: number;
  noteId?: string;
  beat?: number;
  noteName?: string;
}

export function PianoRoll() {
  const { clips, tracks, selectedClipIds, addNote, addNotes, pasteNotes, deleteNote, updateNote, bottomPanel, setBottomPanel, panelHeight, panelFullScreen, setPanelHeight, setPanelFullScreen, selectedNoteIds, selectNote, lastNoteDuration, setLastNoteDuration, quantizeSelectedNotes, snapGridSize, snapToGrid, timeSignature, activeArrangementId, keySignature, setKeySignature } = useDAWStore(useShallow(state => ({
      clips: state.clips,
      tracks: state.tracks,
      selectedClipIds: state.selectedClipIds,
      addNote: state.addNote,
      addNotes: state.addNotes,
      pasteNotes: state.pasteNotes,
      deleteNote: state.deleteNote,
      updateNote: state.updateNote,
      bottomPanel: state.bottomPanel,
      setBottomPanel: state.setBottomPanel,
      panelHeight: state.panelHeight,
      panelFullScreen: state.panelFullScreen,
      setPanelHeight: state.setPanelHeight,
      setPanelFullScreen: state.setPanelFullScreen,
      selectedNoteIds: state.selectedNoteIds,
      selectNote: state.selectNote,
      lastNoteDuration: state.lastNoteDuration,
      setLastNoteDuration: state.setLastNoteDuration,
      quantizeSelectedNotes: state.quantizeSelectedNotes,
      snapGridSize: state.snapGridSize,
      snapToGrid: state.snapToGrid,
      timeSignature: state.timeSignature,
      activeArrangementId: state.activeArrangementId,
      keySignature: state.keySignature,
      setKeySignature: state.setKeySignature,
  })));

  const [clip, setClip] = useState<Clip | null>(null);
  const [clipTrackColor, setClipTrackColor] = useState<string>('#E2E8F0');
  const scrollRef = useRef<HTMLDivElement>(null);
  const velScrollRef = useRef<HTMLDivElement>(null);
  const [synthPreview, setSynthPreview] = useState<any>(null);

  const [tool, setTool] = useState<Tool>('select');
  const [stamp, setStamp] = useState<'single' | 'major' | 'minor' | 'octave'>('single');
  const [showScale, setShowScale] = useState(true);
  const [showGhosts, setShowGhosts] = useState(true);

  const [pxPerBeat, setPxPerBeat] = useState(40);
  const [rowHeight, setRowHeight] = useState(20);
  const [scrollPos, setScrollPos] = useState({ top: 0, left: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 800, height: 300 });

  const [marquee, setMarquee] = useState<{ xA: number, yA: number, xB: number, yB: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const selectedNoteSet = useMemo(() => new Set(selectedNoteIds), [selectedNoteIds]);
  const SNAP = snapToGrid ? snapGridSize : MIN_DURATION;
  const BEATS_PER_BAR = beatsPerBar(timeSignature as [number, number]);
  const gridSubdivision = Math.max(SNAP, BEATS_PER_BAR / 64, 0.0625);
  const BAR_WIDTH = BEATS_PER_BAR * pxPerBeat;
  const gridSVG = useMemo(() => encodeURIComponent(`
    <svg width="${BAR_WIDTH}" height="${rowHeight}" xmlns="http://www.w3.org/2000/svg">
      <path d="M0 ${rowHeight}L${BAR_WIDTH} ${rowHeight}M0 0v${rowHeight}" stroke="rgba(128,128,128,0.28)" fill="none"/>
      ${Array.from({ length: Math.max(0, Math.round(BEATS_PER_BAR / gridSubdivision) - 1) }).map((_, i) => {
        const beats = (i + 1) * gridSubdivision;
        const x = beats * pxPerBeat;
        const isBeat = isBeatBoundary(beats);
        return `<path d="M${x} 0v${rowHeight}" stroke="rgba(128,128,128,${isBeat ? '0.18' : '0.06'})" stroke-dasharray="${isBeat ? '' : '1,3'}" fill="none"/>`;
      }).join('')}
    </svg>
  `), [BAR_WIDTH, rowHeight, BEATS_PER_BAR, gridSubdivision, pxPerBeat]);

  const noteList = clip?.notes ?? [];

  const isInScale = (midi: number) => showScale && isPitchInKey(midi, keySignature);

  // Sync edited clip from selection.
  useEffect(() => {
    const c = clips.find(candidate => candidate.id === selectedClipIds[0]) ?? null;
    setClip(c);
    if (c) {
      const t = tracks.find(track => track.id === c.trackId);
      if (t) setClipTrackColor(t.color);
    }
  }, [selectedClipIds, clips, tracks]);

  const previewTrack = clip ? tracks.find(track => track.id === clip.trackId) : undefined;
  useEffect(() => {
    if (!clip) {
      setSynthPreview(null);
      return;
    }
    // Route preview via the track's mixer channel (inserts, sends, fader, master).
    const synth = previewTrack?.type === 'midi'
      ? engine.createPreviewSynth(previewTrack)
      : new Tone.PolySynth(Tone.Synth).toDestination();
    setSynthPreview(synth);
    return () => { synth.dispose(); };
  }, [clip?.trackId, previewTrack?.id, previewTrack?.instrument, previewTrack?.type, previewTrack?.env, previewTrack?.instrumentParams]);

  const previewNote = (noteName: string) => {
    if (!synthPreview) return;
    const fire = () => {
      try { synthPreview.triggerAttackRelease(noteName, '8n'); } catch { /* preview is best-effort */ }
    };
    if (Tone.context.state !== 'running') {
      Tone.start().then(fire).catch(() => {});
    } else {
      fire();
    }
  };

  // Measure visible viewport for virtualization.
  const clipId = clip?.id;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewportSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [clipId]);

  // Center on the clip's notes when switching clips.
  useEffect(() => {
    if (!clipId || !scrollRef.current) return;
    const notes = useDAWStore.getState().clips.find(c => c.id === clipId)?.notes ?? [];
    const targetRow = notes.length > 0
      ? notes.reduce((sum, n) => sum + noteKeyIndex(n), 0) / notes.length
      : midiToKeyIndex(60);
    const viewport = scrollRef.current.clientHeight || 300;
    scrollRef.current.scrollTop = Math.max(0, targetRow * rowHeight - viewport / 2);
    setScrollPos(prev => ({ ...prev, top: scrollRef.current?.scrollTop ?? prev.top }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipId]);

  const applyZoom = (nextPx: number, nextRow: number, anchorClientX?: number, anchorClientY?: number) => {
    const el = scrollRef.current;
    const clampedPx = clamp(nextPx, 12, 240);
    const clampedRow = clamp(nextRow, 8, 40);
    if (el && anchorClientX !== undefined && anchorClientY !== undefined) {
      const rect = el.getBoundingClientRect();
      const contentX = anchorClientX - rect.left + el.scrollLeft;
      const contentY = anchorClientY - rect.top + el.scrollTop;
      const beatAtCursor = contentX / pxPerBeat;
      const rowAtCursor = contentY / rowHeight;
      setPxPerBeat(clampedPx);
      setRowHeight(clampedRow);
      requestAnimationFrame(() => {
        if (!scrollRef.current) return;
        scrollRef.current.scrollLeft = Math.max(0, beatAtCursor * clampedPx - (anchorClientX - rect.left));
        scrollRef.current.scrollTop = Math.max(0, rowAtCursor * clampedRow - (anchorClientY - rect.top));
        setScrollPos({ top: scrollRef.current.scrollTop, left: scrollRef.current.scrollLeft });
      });
    } else {
      setPxPerBeat(clampedPx);
      setRowHeight(clampedRow);
    }
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        applyZoom(pxPerBeat * factor, rowHeight, event.clientX, event.clientY);
      } else if (event.altKey) {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        applyZoom(pxPerBeat, rowHeight * factor, event.clientX, event.clientY);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pxPerBeat, rowHeight, clipId]);

  // Route keyboard editing through the shared command registry.
  useEffect(() => {
    const center = () => {
      const el = scrollRef.current;
      const rect = el?.getBoundingClientRect();
      return {
        x: rect ? rect.left + rect.width / 2 : undefined,
        y: rect ? rect.top + rect.height / 2 : undefined,
      };
    };
    setPianoRollHandlers({
      zoomIn: () => {
        const { x, y } = center();
        applyZoom(pxPerBeat * 1.15, rowHeight, x, y);
      },
      zoomOut: () => {
        const { x, y } = center();
        applyZoom(pxPerBeat / 1.15, rowHeight, x, y);
      },
      quantize: () => {
        if (clip && selectedNoteIds.length > 0) quantizeSelectedNotes(clip.id);
      },
      selectAll: () => {
        if (!clip) return;
        useDAWStore.setState({ selectedNoteIds: (clip.notes ?? []).map(note => note.id) });
      },
      nudge: (direction, large) => {
        if (!clip || selectedNoteIds.length === 0) return;
        const selected = (clip.notes ?? []).filter(note => selectedNoteIds.includes(note.id));
        if (selected.length === 0) return;
        const timeStep = large ? BEATS_PER_BAR : SNAP;
        const pitchStep = large ? 12 : 1;
        beginGesture('Nudge notes');
        let previewName: string | null = null;
        for (const note of selected) {
          if (direction === 'left' || direction === 'right') {
            const delta = (direction === 'right' ? 1 : -1) * timeStep;
            const nextStart = clamp(note.start + delta, 0, Math.max(0, clip.duration - note.duration));
            updateNote(clip.id, note.id, { start: nextStart });
          } else {
            const delta = (direction === 'up' ? 1 : -1) * pitchStep;
            const nextMidi = clamp(noteMidi(note) + delta, 0, 127);
            const nextName = midiToNoteName(nextMidi);
            previewName = nextName;
            updateNote(clip.id, note.id, { note: nextName });
          }
        }
        commitGesture();
        if (previewName) previewNote(previewName);
      },
    });
    return () => setPianoRollHandlers(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip, selectedNoteIds, quantizeSelectedNotes, pxPerBeat, rowHeight, BEATS_PER_BAR, SNAP, updateNote]);

  // Playhead indicator + follow.
  useEffect(() => {
    if (!clip) return;
    const updatePlayhead = () => {
      const playhead = document.getElementById('piano-roll-playhead');
      if (!playhead || !clip) return;
      if (Tone.context.state === 'running') {
        const currentBeat = Tone.Transport.ticks / Tone.Transport.PPQ;
        if (currentBeat >= clip.start && currentBeat <= clip.start + clip.duration) {
          playhead.style.display = 'block';
          const px = (currentBeat - clip.start) * pxPerBeat;
          playhead.style.left = `${px}px`;
          if (scrollRef.current) {
            const container = scrollRef.current;
            const scrollLeft = container.scrollLeft;
            const width = container.clientWidth;
            if (px > scrollLeft + width - 20) container.scrollLeft = px - width + 20;
            else if (px < scrollLeft) container.scrollLeft = px;
          }
        } else {
          playhead.style.display = 'none';
        }
      }
    };
    updatePlayhead();
    return subscribeFrame(updatePlayhead);
  }, [clip, pxPerBeat]);

  if (!clip || clip.type !== 'midi') {
    const createMidiClip = () => {
      const state = useDAWStore.getState();
      const target = state.tracks.find(t => t.type === 'midi' && t.id === state.selectedTrackId)
        ?? state.tracks.find(t => t.type === 'midi');
      let trackId = target?.id;
      if (!trackId) {
        state.addTrack('midi');
        trackId = useDAWStore.getState().tracks.at(-1)?.id;
      }
      if (trackId) useDAWStore.getState().addClip(trackId, 0);
    };
    return (
      <div className="h-64 sm:h-80 bg-neutral-100 dark:bg-neutral-900 border-t border-neutral-300 dark:border-neutral-800 flex flex-col items-center justify-center gap-3 text-neutral-500 select-none px-4 text-center">
        <div>
          <div className="text-sm font-medium text-neutral-700 dark:text-neutral-300">No MIDI clip selected</div>
          <div className="text-xs text-neutral-500 mt-1">Create a MIDI clip on a MIDI track, or double-click a lane in the arrangement to add one.</div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={createMidiClip}
            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold transition-colors"
          >
            Create MIDI Clip
          </button>
          <button
            type="button"
            onClick={() => getUiHandlers().openWelcome()}
            className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:border-emerald-500 text-xs font-medium transition-colors"
          >
            Browse Templates…
          </button>
        </div>
      </div>
    );
  }

  const visibleStartBeat = Math.max(0, scrollPos.left / pxPerBeat - 1);
  const visibleEndBeat = (scrollPos.left + Math.max(1, viewportSize.width)) / pxPerBeat + 1;
  const visibleStartRow = Math.max(0, Math.floor(scrollPos.top / rowHeight) - 1);
  const visibleEndRow = Math.min(KEY_COUNT, Math.ceil((scrollPos.top + Math.max(1, viewportSize.height)) / rowHeight) + 1);

  const visibleNotes = noteList.filter(note => {
    const keyIndex = noteKeyIndex(note);
    if (keyIndex < visibleStartRow || keyIndex > visibleEndRow) return false;
    return note.start + note.duration >= visibleStartBeat && note.start <= visibleEndBeat;
  });
  const visibleVelocityNotes = noteList.filter(note => note.start + note.duration >= visibleStartBeat && note.start <= visibleEndBeat);

  const ghostNotes = showGhosts ? clips.flatMap(other => {
    if (other.id === clip.id || other.type !== 'midi' || other.arrangementId !== clip.arrangementId) return [];
    return (other.notes ?? []).flatMap(note => {
      const relStart = other.start + note.start - clip.start;
      const relEnd = relStart + note.duration;
      if (relEnd <= 0 || relStart >= clip.duration) return [];
      const start = Math.max(0, relStart);
      const duration = Math.min(clip.duration, relEnd) - start;
      if (duration <= 0) return [];
      const keyIndex = noteKeyIndex(note);
      if (keyIndex < visibleStartRow || keyIndex > visibleEndRow) return [];
      if (start + duration < visibleStartBeat || start > visibleEndBeat) return [];
      const trackColor = other.color ?? tracks.find(track => track.id === other.trackId)?.color ?? '#94a3b8';
      return [{ key: `${other.id}:${note.id}`, start, duration, keyIndex, color: trackColor }];
    });
  }) : [];

  const gridToBeat = (contentX: number) => Math.max(0, Math.floor((contentX / pxPerBeat) / SNAP) * SNAP);
  const gridToMidiAt = (contentY: number) => keyIndexToMidi(rowToMidi(Math.floor(contentY / rowHeight)));

  const createChordAt = (beat: number, midi: number) => {
    if (beat >= clip.duration) return;
    const duration = Math.min(lastNoteDuration, clip.duration - beat);
    if (duration <= 0) return;
    const intervals = CHORD_INTERVALS[stamp] ?? [0];
    const notes: Note[] = intervals
      .map(interval => clamp(midi + interval, 0, 127))
      .filter((value, index, list) => list.indexOf(value) === index)
      .map(value => ({
        id: generateNoteId(),
        note: midiToNoteName(value),
        start: beat,
        duration,
        velocity: 0.8,
      }));
    addNotes(clip.id, notes);
    previewNote(notes[0].note);
  };

  const splitNote = (note: Note, atBeat: number) => {
    if (note.duration < MIN_DURATION * 4) return;
    const end = note.start + note.duration;
    let cut = Math.round(atBeat / SNAP) * SNAP;
    if (cut <= note.start + MIN_DURATION || cut >= end - MIN_DURATION) {
      cut = Math.round(((note.start + end) / 2) / SNAP) * SNAP;
    }
    cut = clamp(cut, note.start + MIN_DURATION, end - MIN_DURATION);
    if (cut <= note.start + MIN_DURATION || cut >= end - MIN_DURATION) {
      cut = (note.start + end) / 2;
    }
    beginGesture('Split note');
    updateNote(clip.id, note.id, { duration: cut - note.start });
    addNote(clip.id, { ...note, id: generateNoteId(), start: cut, duration: end - cut });
    commitGesture();
  };

  const handleGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-note-id]')) return;
    if (e.button !== 0) return;
    if (!scrollRef.current) return;
    const rect = scrollRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left + scrollRef.current.scrollLeft;
    const y = e.clientY - rect.top + scrollRef.current.scrollTop;
    if (tool === 'draw') {
      const midi = gridToMidiAt(y);
      createChordAt(gridToBeat(x), midi);
      return;
    }
    if (tool === 'erase' || tool === 'split') {
      if (!e.shiftKey) selectNote(null);
      return;
    }
    setMarquee({ xA: x, yA: y, xB: x, yB: y });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleGridPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!marquee || !scrollRef.current) return;
    const rect = scrollRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left + scrollRef.current.scrollLeft;
    const y = e.clientY - rect.top + scrollRef.current.scrollTop;
    const next = { ...marquee, xB: x, yB: y };
    setMarquee(next);
    // Auto-scroll while marquee-dragging near viewport edges.
    const container = scrollRef.current;
    if (e.clientX > rect.right - 24) container.scrollLeft += 12;
    else if (e.clientX < rect.left + 24) container.scrollLeft -= 12;
    if (e.clientY > rect.bottom - 24) container.scrollTop += 12;
    else if (e.clientY < rect.top + 24) container.scrollTop -= 12;
  };

  const handleGridPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!marquee) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    const left = Math.min(marquee.xA, marquee.xB);
    const right = Math.max(marquee.xA, marquee.xB);
    const top = Math.min(marquee.yA, marquee.yB);
    const bottom = Math.max(marquee.yA, marquee.yB);
    if (right - left < 5 && bottom - top < 5) {
      setMarquee(null);
      if (!e.shiftKey) selectNote(null);
      return;
    }
    const selectedIds: string[] = [];
    for (const note of noteList) {
      const keyIndex = noteKeyIndex(note);
      if (keyIndex < 0) continue;
      const noteTop = keyIndex * rowHeight;
      const noteBottom = noteTop + rowHeight;
      const noteLeft = note.start * pxPerBeat;
      const noteRight = noteLeft + note.duration * pxPerBeat;
      if (bottom >= noteTop && top <= noteBottom && right >= noteLeft && left <= noteRight) {
        selectedIds.push(note.id);
      }
    }
    if (!e.shiftKey) {
      useDAWStore.setState({ selectedNoteIds: selectedIds });
    } else {
      useDAWStore.setState({ selectedNoteIds: Array.from(new Set([...selectedNoteIds, ...selectedIds])) });
    }
    setMarquee(null);
  };

  const startNoteDrag = (e: React.PointerEvent, note: Note) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const state = useDAWStore.getState();
    if (tool === 'erase') {
      beginGesture('Delete note');
      deleteNote(clip.id, note.id);
      commitGesture();
      return;
    }
    if (tool === 'split') {
      const container = scrollRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const beat = (e.clientX - rect.left + container.scrollLeft) / pxPerBeat;
        splitNote(note, beat);
      }
      return;
    }
    let movingIds: string[];
    if (e.shiftKey) {
      selectNote(note.id, true);
      movingIds = state.selectedNoteIds.includes(note.id)
        ? state.selectedNoteIds.filter(id => id !== note.id)
        : [...state.selectedNoteIds, note.id];
      if (movingIds.length === 0) movingIds = [note.id];
    } else if (state.selectedNoteIds.includes(note.id) && state.selectedNoteIds.length > 0) {
      movingIds = state.selectedNoteIds;
    } else {
      selectNote(note.id);
      movingIds = [note.id];
    }
    let draggingNotes = (clip.notes ?? [])
      .filter(candidate => movingIds.includes(candidate.id))
      .map(candidate => ({
        id: candidate.id,
        start: candidate.start,
        duration: candidate.duration,
        note: candidate.note,
        velocity: candidate.velocity,
        midi: noteMidi(candidate),
        keyIndex: noteKeyIndex(candidate),
      }))
      .filter(candidate => candidate.keyIndex >= 0 && candidate.keyIndex < KEY_COUNT);
    if (draggingNotes.length === 0) return;
    let copied = false;
    let lastPreviewMidi = draggingNotes[0]?.midi ?? 60;
    let anchorId = note.id;

    startPointerDrag({
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      threshold: 3,
      onStart: () => beginGesture('Move notes'),
      onMove: ({ dx, dy, altKey }) => {
        if (altKey && !copied) {
          const sourceIds = new Set(draggingNotes.map(item => item.id));
          pasteNotes(clip.id, draggingNotes.map(item => ({
            id: item.id,
            note: item.note,
            start: item.start,
            duration: item.duration,
            velocity: item.velocity,
          })));
          const updated = useDAWStore.getState();
          const newClip = updated.clips.find(candidate => candidate.id === clip.id);
          const newSelected = updated.selectedNoteIds.filter(id => !sourceIds.has(id));
          const fresh = (newClip?.notes ?? []).filter(candidate => newSelected.includes(candidate.id));
          if (fresh.length > 0) {
            draggingNotes = fresh.map(candidate => ({
              id: candidate.id,
              start: candidate.start,
              duration: candidate.duration,
              note: candidate.note,
              velocity: candidate.velocity,
              midi: noteMidi(candidate),
              keyIndex: noteKeyIndex(candidate),
            })).filter(item => item.keyIndex >= 0 && item.keyIndex < KEY_COUNT);
            lastPreviewMidi = draggingNotes[0]?.midi ?? lastPreviewMidi;
            anchorId = draggingNotes[0]?.id ?? anchorId;
          }
          copied = true;
        }
        if (draggingNotes.length === 0) return;
        const snap = snapToGrid ? snapGridSize : MIN_DURATION;
        const rawBeatDelta = dx / pxPerBeat;
        const anchor = draggingNotes.find(item => item.id === anchorId) ?? draggingNotes[0];
        const diffBeats = snap > 0
          ? Math.round((anchor.start + rawBeatDelta) / snap) * snap - anchor.start
          : rawBeatDelta;
        const minDelta = Math.max(...draggingNotes.map(item => -item.start));
        const maxDelta = Math.min(...draggingNotes.map(item => clip.duration - item.duration - item.start));
        const clampedDelta = maxDelta >= minDelta ? clamp(diffBeats, minDelta, maxDelta) : 0;
        let diffKeys = Math.round(dy / rowHeight);
        for (const item of draggingNotes) {
          diffKeys = Math.max(diffKeys, -item.keyIndex);
          diffKeys = Math.min(diffKeys, KEY_COUNT - 1 - item.keyIndex);
        }
        for (const item of draggingNotes) {
          const nextMidi = clamp(item.midi - diffKeys, 0, 127);
          lastPreviewMidi = nextMidi;
          updateNote(clip.id, item.id, {
            start: item.start + clampedDelta,
            note: midiToNoteName(nextMidi),
          });
        }
      },
      onEnd: ({ moved }) => {
        if (moved) {
          commitGesture();
          previewNote(midiToNoteName(lastPreviewMidi));
        } else {
          cancelGesture();
        }
      },
      onCancel: () => cancelGesture(),
    });
  };

  const startNoteResize = (e: React.PointerEvent, note: Note) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const state = useDAWStore.getState();
    if (tool === 'erase') {
      beginGesture('Delete note');
      deleteNote(clip.id, note.id);
      commitGesture();
      return;
    }
    const resizeIds = state.selectedNoteIds.includes(note.id) && state.selectedNoteIds.length > 1
      ? state.selectedNoteIds
      : [note.id];
    const targets = (clip.notes ?? [])
      .filter(candidate => resizeIds.includes(candidate.id))
      .map(candidate => ({ id: candidate.id, start: candidate.start, duration: candidate.duration }));
    startPointerDrag({
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      threshold: 1,
      onStart: () => beginGesture('Resize notes'),
      onMove: ({ dx }) => {
        const snap = snapToGrid ? snapGridSize : MIN_DURATION;
        const minDuration = Math.max(MIN_DURATION, snap || MIN_DURATION);
        for (const target of targets) {
          const maxDuration = Math.max(MIN_DURATION, clip.duration - target.start);
          const rawEnd = target.start + target.duration + dx / pxPerBeat;
          const snappedEnd = snap > 0 ? Math.round(rawEnd / snap) * snap : rawEnd;
          const nextDuration = clamp(snappedEnd - target.start, Math.min(minDuration, maxDuration), maxDuration);
          updateNote(clip.id, target.id, { duration: nextDuration });
        }
      },
      onEnd: ({ moved }) => {
        if (!moved) { cancelGesture(); return; }
        commitGesture();
        const currentClip = useDAWStore.getState().clips.find(candidate => candidate.id === clip.id);
        const finalDuration = currentClip?.notes.find(candidate => candidate.id === note.id)?.duration ?? note.duration;
        setLastNoteDuration(finalDuration);
      },
      onCancel: () => cancelGesture(),
    });
  };

  const applyVelocityTransform = (transform: (velocity: number, index: number, total: number) => number) => {
    const selected = noteList.filter(note => selectedNoteSet.has(note.id)).sort((a, b) => a.start - b.start);
    if (selected.length === 0) return;
    beginGesture('Edit velocities');
    selected.forEach((note, index) => {
      updateNote(clip.id, note.id, { velocity: clamp(transform(note.velocity, index, selected.length), 0.05, 1) });
    });
    commitGesture();
  };

  const selectedNotes = noteList.filter(note => selectedNoteSet.has(note.id));
  const selectedVelocityLabel = selectedNotes.length === 0
    ? ''
    : selectedNotes.length === 1
      ? `${Math.round(selectedNotes[0].velocity * 127)}`
      : `${Math.round(Math.min(...selectedNotes.map(n => n.velocity)) * 127)}–${Math.round(Math.max(...selectedNotes.map(n => n.velocity)) * 127)}`;

  const startVelocityDrag = (e: React.PointerEvent, note: Note) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const state = useDAWStore.getState();
    if (tool === 'erase') {
      beginGesture('Delete note');
      deleteNote(clip.id, note.id);
      commitGesture();
      return;
    }
    let dragIds: string[];
    if (e.shiftKey) {
      selectNote(note.id, true);
      dragIds = state.selectedNoteIds.includes(note.id)
        ? state.selectedNoteIds.filter(id => id !== note.id)
        : [...state.selectedNoteIds, note.id];
      if (dragIds.length === 0) dragIds = [note.id];
    } else if (state.selectedNoteIds.includes(note.id) && state.selectedNoteIds.length > 0) {
      dragIds = state.selectedNoteIds;
    } else {
      selectNote(note.id);
      dragIds = [note.id];
    }
    const initial = noteList.filter(candidate => dragIds.includes(candidate.id)).map(candidate => ({ id: candidate.id, velocity: candidate.velocity }));
    startPointerDrag({
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      threshold: 2,
      onStart: () => beginGesture('Edit velocity'),
      onMove: ({ dy }) => {
        const delta = -dy / VELOCITY_LANE_HEIGHT;
        for (const item of initial) {
          updateNote(clip.id, item.id, { velocity: clamp(item.velocity + delta, 0.05, 1) });
        }
      },
      onEnd: ({ moved }) => (moved ? commitGesture() : cancelGesture()),
      onCancel: () => cancelGesture(),
    });
  };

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
                  const onMove = (m: PointerEvent) => {
                      setPanelHeight(Math.max(150, Math.min(800, startHeight + (startY - m.clientY))));
                  };
                  const onUp = () => {
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', onUp);
                  };
                  window.addEventListener('pointermove', onMove);
                  window.addEventListener('pointerup', onUp);
              }}
          />
      )}
      <div className="min-h-8 py-1 bg-neutral-200/80 dark:bg-neutral-800/80 border-b border-neutral-300 dark:border-neutral-800 flex flex-wrap items-center px-2 gap-1.5 shrink-0 text-[11px]">
        <span className="font-bold text-neutral-600 dark:text-neutral-300 shrink-0 select-text mr-1">PIANO ROLL ({clip.name || clip.id})</span>
        <div role="toolbar" aria-label="Piano roll tools" className="flex items-center gap-0.5">
          {(['select', 'draw', 'erase', 'split'] as Tool[]).map(value => (
            <button
              key={value}
              aria-pressed={tool === value}
              title={value === 'select' ? 'Select tool (marquee; double-click empty cell to draw)' : value === 'draw' ? 'Draw tool' : value === 'erase' ? 'Eraser tool' : 'Split tool'}
              onClick={() => setTool(value)}
              className={`px-1.5 py-0.5 rounded border capitalize ${tool === value ? 'bg-emerald-600 text-white border-emerald-600' : 'border-neutral-400 dark:border-neutral-600 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-700'}`}
            >
              {value}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-neutral-600 dark:text-neutral-300">
          Stamp
          <select
            aria-label="Chord stamp"
            value={stamp}
            onChange={e => setStamp(e.target.value as typeof stamp)}
            className="bg-neutral-100 dark:bg-neutral-700 border border-neutral-400 dark:border-neutral-600 rounded px-1 py-0.5"
          >
            <option value="single">Single</option>
            <option value="major">Major</option>
            <option value="minor">Minor</option>
            <option value="octave">Octave</option>
          </select>
        </label>
        <label className="flex items-center gap-1 text-neutral-600 dark:text-neutral-300">
          Key
          <select
            aria-label="Project key root"
            value={keySignature.root}
            onChange={e => setKeySignature({ root: Number(e.target.value) })}
            className="bg-neutral-100 dark:bg-neutral-700 border border-neutral-400 dark:border-neutral-600 rounded px-1 py-0.5"
          >
            {['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
          <select
            aria-label="Scale mode"
            value={showScale ? keySignature.scale : 'off'}
            onChange={e => {
              const value = e.target.value;
              if (value === 'off') setShowScale(false);
              else { setShowScale(true); setKeySignature({ scale: value as ScaleType }); }
            }}
            className="bg-neutral-100 dark:bg-neutral-700 border border-neutral-400 dark:border-neutral-600 rounded px-1 py-0.5"
          >
            <option value="off">Off</option>
            {(Object.keys(SCALE_LABELS) as ScaleType[]).map(scale => <option key={scale} value={scale}>{SCALE_LABELS[scale]}</option>)}
          </select>
          <button
            type="button"
            title="Snap selected notes to the nearest note in the project key"
            aria-label="Snap selected notes to key"
            disabled={!clip || selectedNoteIds.length === 0}
            onClick={() => {
              if (!clip || selectedNoteIds.length === 0) return;
              const pitchClasses = scalePitchClasses(keySignature);
              const selected = clip.notes.filter(note => selectedNoteSet.has(note.id));
              if (selected.length === 0) return;
              beginGesture('Snap notes to key');
              for (const note of selected) {
                const original = noteMidi(note);
                let nearest = original;
                for (let delta = 0; delta <= 6; delta++) {
                  if (pitchClasses.includes(((original - delta) % 12 + 12) % 12)) { nearest = original - delta; break; }
                  if (pitchClasses.includes((original + delta) % 12)) { nearest = original + delta; break; }
                }
                if (nearest !== original) updateNote(clip.id, note.id, { note: midiToNoteName(clamp(nearest, 0, 127)) });
              }
              commitGesture();
            }}
            className="px-1.5 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:border-emerald-500 hover:text-emerald-500 disabled:opacity-40"
          >
            To Key
          </button>
        </label>
        <label className="flex items-center gap-1 text-neutral-600 dark:text-neutral-300 cursor-pointer">
          <input type="checkbox" checked={showGhosts} onChange={e => setShowGhosts(e.target.checked)} className="accent-emerald-500" />
          Ghosts
        </label>
        <div className="flex items-center gap-0.5">
          <button
            aria-label="Zoom out horizontally"
            title="Zoom out (-)"
            onClick={() => { const el = scrollRef.current; const rect = el?.getBoundingClientRect(); applyZoom(pxPerBeat / 1.2, rowHeight, rect ? rect.left + rect.width / 2 : undefined, rect ? rect.top + rect.height / 2 : undefined); }}
            className="px-1.5 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:bg-neutral-300 dark:hover:bg-neutral-700"
          >−</button>
          <button
            aria-label="Zoom in horizontally"
            title="Zoom in (+)"
            onClick={() => { const el = scrollRef.current; const rect = el?.getBoundingClientRect(); applyZoom(pxPerBeat * 1.2, rowHeight, rect ? rect.left + rect.width / 2 : undefined, rect ? rect.top + rect.height / 2 : undefined); }}
            className="px-1.5 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:bg-neutral-300 dark:hover:bg-neutral-700"
          >+</button>
          <button
            title="Fit clip width"
            onClick={() => {
              const el = scrollRef.current;
              if (!el) return;
              applyZoom((el.clientWidth - 24) / Math.max(0.25, clip.duration), rowHeight);
              el.scrollLeft = 0;
            }}
            className="px-1.5 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:bg-neutral-300 dark:hover:bg-neutral-700"
          >Fit</button>
          <button
            title="Reset zoom"
            onClick={() => applyZoom(40, 20)}
            className="px-1.5 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:bg-neutral-300 dark:hover:bg-neutral-700"
          >Reset</button>
        </div>
        <button
          onClick={() => quantizeSelectedNotes(clip.id)}
          disabled={selectedNoteIds.length === 0}
          className="px-1.5 py-0.5 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white border border-neutral-400 dark:border-neutral-600 rounded disabled:opacity-50 transition-colors"
        >
          Quantize (Q)
        </button>
        <div className="flex-1" />
        <button
          onClick={() => setPanelFullScreen(!panelFullScreen)}
          aria-label={panelFullScreen ? 'Exit full screen' : 'Full screen'}
          className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white px-1"
        >
          {panelFullScreen ? '↙' : '↗'}
        </button>
        <button
          onClick={() => setBottomPanel(null)}
          aria-label="Close piano roll"
          className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white px-1"
        >
          &times;
        </button>
      </div>

      <div className="flex flex-1 overflow-hidden min-h-0">
        {/* Keys (virtualized) */}
        <div className="w-16 sm:w-20 shrink-0 bg-neutral-100 dark:bg-neutral-900 border-r border-neutral-300 dark:border-neutral-800 overflow-hidden relative z-10">
          {Array.from({ length: visibleEndRow - visibleStartRow }).map((_, offset) => {
            const rowIndex = visibleStartRow + offset;
            const midi = keyIndexToMidi(rowIndex);
            const isBlack = BLACK_PITCH_CLASSES.has(((midi % 12) + 12) % 12);
            const inScale = isInScale(midi);
            const label = midiToNoteName(midi);
            return (
              <div
                key={rowIndex}
                role="button"
                tabIndex={0}
                aria-label={`Preview ${label}`}
                className={`absolute left-0 right-0 flex items-center justify-end pr-1 text-[10px] border-b border-neutral-300 dark:border-neutral-800 cursor-pointer hover:brightness-125 active:brightness-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500
                  ${isBlack
                    ? `text-neutral-400 dark:text-neutral-500 ${inScale ? 'bg-emerald-900/70 dark:bg-emerald-950' : 'bg-neutral-800 dark:bg-neutral-950'}`
                    : `${inScale ? 'bg-emerald-100 dark:bg-emerald-200/80' : 'bg-neutral-50 dark:bg-neutral-200'} text-neutral-800`}`}
                style={{ top: rowIndex * rowHeight - scrollPos.top, height: rowHeight }}
                title={label}
                onMouseDown={(e) => { e.preventDefault(); previewNote(label); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    previewNote(label);
                  }
                }}
              >
                {!isBlack && (rowHeight >= 16 || label.startsWith('C'))
                  ? <span className={label.startsWith('C') ? 'font-bold' : ''}>{label}</span>
                  : ''}
                {isBlack && <div className={`w-full h-full ${inScale ? 'bg-emerald-900 dark:bg-emerald-950' : 'bg-neutral-800 dark:bg-neutral-950'}`} />}
              </div>
            );
          })}
        </div>

        {/* Grid & Notes */}
        <div
            className="flex-1 overflow-auto relative bg-neutral-50 dark:bg-neutral-900 custom-scrollbar select-none"
            ref={scrollRef}
            onScroll={(e) => {
                setScrollPos({ top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft });
                if (velScrollRef.current) velScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
            }}
            onPointerDown={handleGridPointerDown}
            onPointerMove={handleGridPointerMove}
            onPointerUp={handleGridPointerUp}
            onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest('[data-note-id]')) return;
                if (tool !== 'select' && tool !== 'draw') return;
                if (!scrollRef.current) return;
                const rect = scrollRef.current.getBoundingClientRect();
                const x = e.clientX - rect.left + scrollRef.current.scrollLeft;
                const y = e.clientY - rect.top + scrollRef.current.scrollTop;
                createChordAt(gridToBeat(x), gridToMidiAt(y));
            }}
            onContextMenu={(e) => {
                e.preventDefault();
                if ((e.target as HTMLElement).closest('[data-note-id]')) return;
                if (!scrollRef.current) return;
                const rect = scrollRef.current.getBoundingClientRect();
                const x = e.clientX - rect.left + scrollRef.current.scrollLeft;
                const y = e.clientY - rect.top + scrollRef.current.scrollTop;
                const beat = gridToBeat(x);
                const midi = gridToMidiAt(y);
                if (beat < clip.duration) {
                    setContextMenu({ x: e.clientX, y: e.clientY, beat, noteName: midiToNoteName(midi) });
                }
            }}
        >
          {marquee && (
            <div
                className="absolute border border-emerald-500 bg-emerald-500/20 z-50 pointer-events-none"
                style={{
                    left: Math.min(marquee.xA, marquee.xB),
                    top: Math.min(marquee.yA, marquee.yB),
                    width: Math.abs(marquee.xB - marquee.xA),
                    height: Math.abs(marquee.yB - marquee.yA)
                }}
            />
          )}
          <div
            className="relative bg-repeat"
            style={{
                backgroundImage: `url('data:image/svg+xml;utf8,${gridSVG}')`,
                backgroundSize: `${BAR_WIDTH}px ${rowHeight}px`,
                height: KEY_COUNT * rowHeight,
                width: Math.max(clip.duration * pxPerBeat, viewportSize.width),
            }}
          >
             {/* Scale row highlight bands */}
             {showScale && Array.from({ length: visibleEndRow - visibleStartRow }).map((_, offset) => {
               const rowIndex = visibleStartRow + offset;
               if (!isInScale(keyIndexToMidi(rowIndex))) return null;
               return (
                 <div
                   key={`scale-${rowIndex}`}
                   className="absolute left-0 right-0 bg-emerald-500/[0.05] pointer-events-none z-[1]"
                   style={{ top: rowIndex * rowHeight, height: rowHeight }}
                 />
               );
             })}

             {/* Ghost notes from other midi clips */}
             {ghostNotes.map(ghost => (
               <div
                 key={ghost.key}
                 className="absolute rounded-sm border border-dashed pointer-events-none z-[2]"
                 style={{
                   left: ghost.start * pxPerBeat,
                   top: ghost.keyIndex * rowHeight + 1,
                   width: Math.max(2, ghost.duration * pxPerBeat - 1),
                   height: Math.max(2, rowHeight - 3),
                   borderColor: `color-mix(in srgb, ${ghost.color} 70%, transparent)`,
                   backgroundColor: `color-mix(in srgb, ${ghost.color} 20%, transparent)`,
                 }}
               />
             ))}

             {visibleNotes.map(note => {
                 const keyIndex = noteKeyIndex(note);
                 if (keyIndex < 0) return null;
                 const isSelected = selectedNoteSet.has(note.id);
                 const noteWidth = Math.max(2, note.duration * pxPerBeat - 1);
                 return (
                     <div
                        key={note.id}
                        data-note-id={note.id}
                        title={`${note.note} · vel ${Math.round(note.velocity * 127)} · ${(note.duration).toFixed(2)} beats`}
                        className={`absolute rounded-sm border ${isSelected ? 'border-white z-20' : 'border-black/50 shadow-sm z-10'} transition-colors cursor-pointer group`}
                        style={{
                            left: note.start * pxPerBeat,
                            top: keyIndex * rowHeight + 1,
                            width: noteWidth,
                            height: Math.max(2, rowHeight - 2),
                            backgroundColor: clipTrackColor,
                            opacity: 0.55 + note.velocity * 0.45,
                        }}
                        onDoubleClick={(e) => {
                            e.stopPropagation();
                            if (tool === 'select') {
                                beginGesture('Delete note');
                                deleteNote(clip.id, note.id);
                                commitGesture();
                            }
                        }}
                        onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!selectedNoteSet.has(note.id)) selectNote(note.id);
                            setContextMenu({ x: e.clientX, y: e.clientY, noteId: note.id });
                        }}
                        onPointerDown={(e) => startNoteDrag(e, note)}
                     >
                        {rowHeight >= 13 && noteWidth >= 28 && (
                          <span className="absolute inset-0 px-1 text-[9px] leading-none flex items-center text-black/70 dark:text-white/75 pointer-events-none overflow-hidden whitespace-nowrap">
                            {midiToNoteName(noteMidi(note))}
                          </span>
                        )}
                        <div
                            className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-white/50 hover-only-actions"
                            onPointerDown={(e) => startNoteResize(e, note)}
                        />
                     </div>
                 );
             })}

             {/* Playhead indicator */}
             <div id="piano-roll-playhead" className="absolute top-0 bottom-0 w-px bg-emerald-500 z-30 pointer-events-none hidden" style={{ left: '0px' }}>
                 <div className="w-2 h-2 rounded-full bg-emerald-500 absolute -top-1 -translate-x-[calc(50%-0.5px)]" />
             </div>
          </div>
        </div>
      </div>

      {/* Velocity lane */}
      <div className="h-16 shrink-0 flex border-t border-neutral-300 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900">
        <div className="w-16 sm:w-20 shrink-0 flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold text-neutral-500 border-r border-neutral-300 dark:border-neutral-800">
          <span>VEL</span>
          {selectedVelocityLabel && <span className="text-emerald-500 font-medium tabular-nums">{selectedVelocityLabel}</span>}
        </div>
        <div ref={velScrollRef} className="flex-1 overflow-hidden relative" onWheel={(e) => {
          const el = scrollRef.current;
          if (!el) return;
          if (e.deltaY !== 0 && !e.shiftKey) el.scrollTop += e.deltaY;
          else {
            el.scrollLeft += e.deltaY || e.deltaX;
            velScrollRef.current!.scrollLeft = el.scrollLeft;
          }
        }}>
          <div className="relative h-full" style={{ width: clip.duration * pxPerBeat }}>
            {visibleVelocityNotes.map(note => {
              const isSelected = selectedNoteSet.has(note.id);
              return (
                <div
                  key={note.id}
                  role="slider"
                  aria-label={`Velocity for ${note.note}`}
                  aria-valuenow={Math.round(note.velocity * 127)}
                  aria-valuemin={1}
                  aria-valuemax={127}
                  tabIndex={0}
                  className={`absolute bottom-0 cursor-ns-resize rounded-t-sm transition-colors ${isSelected ? 'bg-emerald-500' : 'bg-neutral-400 dark:bg-neutral-600 hover:bg-emerald-400'}`}
                  style={{
                    left: note.start * pxPerBeat,
                    width: Math.max(3, note.duration * pxPerBeat - 1),
                    height: Math.max(2, note.velocity * VELOCITY_LANE_HEIGHT)
                  }}
                  title={`Velocity ${Math.round(note.velocity * 127)} — drag to edit`}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      const delta = e.key === 'ArrowUp' ? 0.05 : -0.05;
                      updateNote(clip.id, note.id, { velocity: clamp(note.velocity + delta, 0.05, 1) });
                    }
                  }}
                  onPointerDown={(e) => startVelocityDrag(e, note)}
                />
              );
            })}
          </div>
        </div>
        <div className="shrink-0 flex flex-col justify-center gap-0.5 px-1.5 border-l border-neutral-300 dark:border-neutral-800 text-[10px]">
          <button
            title="Ramp selected velocities from soft to loud"
            disabled={selectedNoteIds.length === 0}
            onClick={() => applyVelocityTransform((_, index, total) => (total <= 1 ? 0.9 : 0.25 + 0.75 * (index / (total - 1))))}
            className="px-1.5 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:bg-neutral-300 dark:hover:bg-neutral-700 disabled:opacity-40"
          >Ramp</button>
          <div className="flex gap-0.5">
            <button
              title="Boost selected velocities 10%"
              disabled={selectedNoteIds.length === 0}
              onClick={() => applyVelocityTransform(v => v * 1.1)}
              className="px-1 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:bg-neutral-300 dark:hover:bg-neutral-700 disabled:opacity-40"
            >+10%</button>
            <button
              title="Reduce selected velocities 10%"
              disabled={selectedNoteIds.length === 0}
              onClick={() => applyVelocityTransform(v => v / 1.1)}
              className="px-1 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:bg-neutral-300 dark:hover:bg-neutral-700 disabled:opacity-40"
            >−10%</button>
            <button
              title="Humanize selected velocities"
              disabled={selectedNoteIds.length === 0}
              onClick={() => applyVelocityTransform(v => v + (Math.random() * 2 - 1) * 0.08)}
              className="px-1 py-0.5 rounded border border-neutral-400 dark:border-neutral-600 hover:bg-neutral-300 dark:hover:bg-neutral-700 disabled:opacity-40"
            >Hum</button>
          </div>
        </div>
      </div>

      {/* Context Menu */}
      {contextMenu && (() => {
        const menu = contextMenu;
        const close = () => setContextMenu(null);
        const items: ContextMenuEntry[] = [];
        const targetNote = menu.noteId ? noteList.find(n => n.id === menu.noteId) : undefined;
        if (targetNote && clip) {
          items.push(
            { id: 'delete-note', label: 'Delete', shortcut: shortcutLabel('delete-selection'), destructive: true, onSelect: () => deleteNote(clip.id, targetNote.id) },
            { id: 'duplicate-note', label: 'Duplicate', onSelect: () => addNote(clip.id, { ...targetNote, id: generateNoteId(), start: Math.min(clip.duration - targetNote.duration, targetNote.start + targetNote.duration) }) },
            { id: 'split-note', label: 'Split in half', onSelect: () => splitNote(targetNote, targetNote.start + targetNote.duration / 2) },
            { id: 'quantize-note', label: `Quantize (${shortcutLabel('quantize-notes')})`, onSelect: () => quantizeSelectedNotes(clip.id) },
          );
        } else if (menu.beat !== undefined && menu.noteName) {
          const beat = menu.beat;
          const noteName = menu.noteName;
          items.push({
            id: 'create-note',
            label: `Create ${stamp === 'single' ? 'Note' : stamp === 'major' ? 'Major Chord' : stamp === 'minor' ? 'Minor Chord' : 'Octave'}`,
            onSelect: () => {
              const midi = noteNameToMidi(noteName) ?? 60;
              createChordAt(beat, midi);
            },
          });
        }
        return (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            items={items}
            onClose={close}
            ariaLabel="Piano roll context menu"
          />
        );
      })()}
    </div>
  );
}
