import { useDAWStore, beginGesture, commitGesture, cancelGesture, Track, Clip } from '../../store/dawStore';
import { Volume2, VolumeX, Headphones, Plus, Trash2, Edit2, Music, Mic, ChevronLeft, ChevronRight } from 'lucide-react';
import React, { useRef, useState, useEffect, useMemo } from 'react';
import * as Tone from 'tone';
import { Dropdown } from '../ui/Dropdown';
import toast from 'react-hot-toast';
import { beatsToTransportPosition, beatsPerBar, transportPositionToBeats } from '../../lib/time';
import { computeTimelineBeats, visibleBarRange, zoomAroundCursor, fitZoom } from '../../lib/navigation';
import { beatToBarBeatMapped, formatMappedBarsBeats } from '../../lib/timing';
import { subscribeFrame } from '../../lib/ticker';
import { decodeAudioFile, primeWaveformFromBuffer } from '../../lib/waveformCache';
import { ConfirmModal } from '../ui/ConfirmModal';
import { PromptModal } from '../ui/PromptModal';

const SNAP_TO_BEAT = 1; // 1 beat

import { TrackHeader } from './TrackHeader';
import { ClipItem } from './ClipItem';
import { AutomationSidebarLanes, AutomationTrackLanes } from './AutomationLanes';
import { startPointerDrag, resolveClipSnap, collectClipSnapTargets } from '../../lib/pointerDrag';
import { useShallow } from 'zustand/react/shallow';

export function ArrangeView() {
  const { tracks, clips, addTrack, addClip, selectedTrackId, zoom, setZoom, updateClip, duplicateClip, selectClip, selectedClipIds, deleteClip, deleteTrack, snapGridSize, snapToGrid, timeSignature, timeSignatureEvents, tempoEvents, loopStart, loopEnd, setLoopRegion, isLooping, toggleLoop, followPlayhead, markers, addMarker, updateMarker, deleteMarker, activeArrangementId, splitClipsAt, cropClipsToRange, glueClips, reverseClips, setClipGain, normalizeClips, quantizeClips, alignClipsToBeat, autoCrossfadeClips } = useDAWStore(useShallow(state => ({
      tracks: state.tracks,
      clips: state.clips,
      addTrack: state.addTrack,
      addClip: state.addClip,
      selectedTrackId: state.selectedTrackId,
      zoom: state.zoom,
      setZoom: state.setZoom,
      updateClip: state.updateClip,
      duplicateClip: state.duplicateClip,
      selectClip: state.selectClip,
      selectedClipIds: state.selectedClipIds,
      deleteClip: state.deleteClip,
      deleteTrack: state.deleteTrack,
      snapGridSize: state.snapGridSize,
      snapToGrid: state.snapToGrid,
      timeSignature: state.timeSignature,
      timeSignatureEvents: state.timeSignatureEvents,
      tempoEvents: state.tempoEvents,
      loopStart: state.loopStart,
      loopEnd: state.loopEnd,
      setLoopRegion: state.setLoopRegion,
      isLooping: state.isLooping,
      toggleLoop: state.toggleLoop,
      followPlayhead: state.followPlayhead,
      markers: state.markers,
      addMarker: state.addMarker,
      updateMarker: state.updateMarker,
      deleteMarker: state.deleteMarker,
      activeArrangementId: state.activeArrangementId,
      splitClipsAt: state.splitClipsAt,
      cropClipsToRange: state.cropClipsToRange,
      glueClips: state.glueClips,
      reverseClips: state.reverseClips,
      setClipGain: state.setClipGain,
      normalizeClips: state.normalizeClips,
      quantizeClips: state.quantizeClips,
      alignClipsToBeat: state.alignClipsToBeat,
      autoCrossfadeClips: state.autoCrossfadeClips
  })));
  const PIXELS_PER_BEAT = zoom;
  const activeClips = clips.filter(clip => clip.arrangementId === activeArrangementId);
  const clipsByTrack = new Map<string, Clip[]>();
  for (const clip of activeClips) {
    const list = clipsByTrack.get(clip.trackId);
    if (list) list.push(clip);
    else clipsByTrack.set(clip.trackId, [clip]);
  }
  const SNAP = snapToGrid ? snapGridSize : 0.015625;
  const VISUAL_SNAP = snapGridSize;
  const [playheadBeat, setPlayheadBeat] = useState(0);
  const totalBeats = useMemo(() => computeTimelineBeats({
      clips: activeClips,
      markers,
      loopStart,
      loopEnd,
      playhead: playheadBeat,
      signature: timeSignature,
  }), [activeClips, markers, loopStart, loopEnd, playheadBeat, timeSignature]);
  const BEATS_PER_BAR = beatsPerBar(timeSignature);
  const pxPerBar = BEATS_PER_BAR * PIXELS_PER_BEAT;
  const RULER_HEIGHT = 32; // h-8

  // Dynamic SVG Generator for Grid
  const gridSVG = encodeURIComponent(`
    <svg width="${PIXELS_PER_BEAT * BEATS_PER_BAR}" height="24" xmlns="http://www.w3.org/2000/svg">
      <path d="M0 0v24" stroke="rgba(128,128,128,0.3)" fill="none"/>
      ${Array.from({ length: Math.max(0, Math.round(BEATS_PER_BAR / VISUAL_SNAP) - 1) }).map((_, i) => {
        const x = (i + 1) * VISUAL_SNAP * PIXELS_PER_BEAT;
        const isBeat = (i + 1) * VISUAL_SNAP % 1 < 0.001 || (i + 1) * VISUAL_SNAP % 1 > 0.999;
        return `<path d="M${x} 0v24" stroke="rgba(128,128,128,${isBeat ? '0.15' : '0.05'})" stroke-dasharray="${isBeat ? '' : '1,3'}" fill="none"/>`;
      }).join('')}
    </svg>
  `);


  const [marquee, setMarquee] = useState<{ xA: number, yA: number, xB: number, yB: number } | null>(null);
  const [dragSnap, setDragSnap] = useState<{ trackId: string, beat: number, widthBeats?: number } | null>(null);
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const [dragTrackDropIndex, setDragTrackDropIndex] = useState<number | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: 'track' | 'clip', id: string } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ scrollLeft: 0, width: 800 });
  const viewportState = useRef({ scrollLeft: 0, width: 800 });
  const barRange = visibleBarRange({ scrollLeft: viewport.scrollLeft, viewportWidth: viewport.width, pxPerBeat: PIXELS_PER_BEAT, signature: timeSignature, totalBeats });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const next = { scrollLeft: el.scrollLeft, width: el.clientWidth };
      viewportState.current = next;
      setViewport(next);
    };
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);

  const seekToBeat = (beat: number) => {
    const state = useDAWStore.getState();
    const snapped = Math.max(0, Math.round(beat / SNAP) * SNAP);
    Tone.Transport.position = beatsToTransportPosition(snapped, state.timeSignature);
  };

  const fitToRange = (startBeat: number, endBeat: number) => {
    const el = containerRef.current;
    if (!el) return;
    const fit = fitZoom({ viewportWidth: el.clientWidth, startBeat, endBeat });
    setZoom(fit.zoom);
    requestAnimationFrame(() => {
      if (containerRef.current) containerRef.current.scrollLeft = fit.scrollLeft;
    });
  };

  const fitProject = () => {
    const end = activeClips.length > 0
      ? Math.max(...activeClips.map(clip => clip.start + clip.duration))
      : Math.max(loopEnd, BEATS_PER_BAR * 4);
    fitToRange(0, Math.max(end, BEATS_PER_BAR * 4));
  };

  const fitSelection = () => {
    const selected = activeClips.filter(clip => selectedClipIds.includes(clip.id));
    if (selected.length === 0) { fitProject(); return; }
    const start = Math.min(...selected.map(clip => clip.start));
    const end = Math.max(...selected.map(clip => clip.start + clip.duration));
    fitToRange(start, end);
  };

  const fitLoop = () => fitToRange(loopStart, loopEnd);

  useEffect(() => {
    const handleDragEndGlobal = () => {
      setDragSnap(null);
      setDragTrackDropIndex(null);
    };
    window.addEventListener('dragend', handleDragEndGlobal);
    return () => window.removeEventListener('dragend', handleDragEndGlobal);
  }, []);

  const importAudioFile = async (file: File, trackId: string, beat: number) => {
      const bufferUrl = URL.createObjectURL(file);
      try {
          const audioBuffer = await decodeAudioFile(file);
          primeWaveformFromBuffer(bufferUrl, audioBuffer);
          const durationBeats = (audioBuffer.duration / 60) * useDAWStore.getState().bpm;
          useDAWStore.getState().addClip(trackId, beat, bufferUrl, durationBeats, file.type);
          const newState = useDAWStore.getState();
          const newClipId = newState.selectedClipIds[newState.selectedClipIds.length - 1];
          if (newClipId) {
              updateClip(newClipId, { name: file.name });
          }
      } catch (error) {
          URL.revokeObjectURL(bufferUrl);
          toast.error(`Audio decode failed (${file.name}): ${error instanceof Error ? error.message : String(error)}`);
      }
  };

  const audioImportInputRef = useRef<HTMLInputElement>(null);
  const pendingAudioImport = useRef<{ trackId: string, beat: number } | null>(null);

  const handleTrackLaneDoubleClick = (trackId: string, e: React.MouseEvent<HTMLDivElement>) => {
      // Don't trigger if we clicked a clip
      if ((e.target as HTMLElement).closest('.cursor-grab')) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const beat = Math.max(0, Math.round((clickX / PIXELS_PER_BEAT) / SNAP) * SNAP);
      const track = tracks.find(t => t.id === trackId);
      if (track?.type === 'audio') {
          // An empty audio clip would be silent — offer file import instead.
          pendingAudioImport.current = { trackId, beat };
          audioImportInputRef.current?.click();
          return;
      }
      addClip(trackId, beat);
      useDAWStore.getState().setBottomPanel('piano-roll');
  };

  const [contextMenu, setContextMenu] = useState<{ x: number, y: number, trackId?: string, beat?: number, clipId?: string, markerId?: string } | null>(null);
  const [renameMarkerId, setRenameMarkerId] = useState<string | null>(null);

  const contextMenuRef = useRef<HTMLDivElement>(null);
  
  const [sidebarWidth, setSidebarWidth] = useState(256);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => {
     const hideMenu = (e: PointerEvent) => {
         if (contextMenuRef.current && contextMenuRef.current.contains(e.target as Node)) {
             return;
         }
         setContextMenu(null);
     };
     window.addEventListener('pointerdown', hideMenu);
     return () => window.removeEventListener('pointerdown', hideMenu);
  }, []);

  const getPlayheadBeat = () => {
      const running = Tone.context.state === 'running';
      const ticks = Tone.Transport.ticks / Tone.Transport.PPQ;
      return running ? ticks : transportPositionToBeats(Tone.Transport.position.toString(), useDAWStore.getState().timeSignature);
  };

  const handleClipPointerDown = (e: React.PointerEvent, clip: Clip) => {
      if (e.button !== 0) return;
      const state = useDAWStore.getState();
      const wasSelected = state.selectedClipIds.includes(clip.id);
      if (e.shiftKey) state.selectClip(clip.id, true);
      else if (!wasSelected) state.selectClip(clip.id);

      const selectedIds = useDAWStore.getState().selectedClipIds.filter(id => activeClips.some(c => c.id === id));
      if (!selectedIds.includes(clip.id)) selectedIds.push(clip.id);
      const sourceClips = activeClips.filter(c => selectedIds.includes(c.id));
      if (sourceClips.length === 0) return;

      const laneAtStart = lanesRef.current;
      const laneRectStart = laneAtStart?.getBoundingClientRect();
      const grabBeatOffset = laneRectStart ? (e.clientX - laneRectStart.left) / PIXELS_PER_BEAT - clip.start : 0;
      let deltaBeats = 0;
      let deltaTracks = 0;
      let lastAltKey = e.altKey;

      const clearPreview = () => {
          lanesRef.current?.querySelectorAll<HTMLElement>('[data-clip-id]').forEach(el => {
              if (selectedIds.includes(el.dataset.clipId ?? '')) el.style.transform = '';
          });
      };

      startPointerDrag({
          startX: e.clientX,
          startY: e.clientY,
          pointerId: e.pointerId,
          threshold: 4,
          onMove: ({ clientX, clientY, altKey, shiftKey }) => {
              lastAltKey = altKey;
              const lane = lanesRef.current;
              if (!lane) return;
              const container = containerRef.current;
              if (container) {
                  const viewRect = container.getBoundingClientRect();
                  if (clientX > viewRect.right - 40) container.scrollLeft += 14;
                  else if (clientX < viewRect.left + 40) container.scrollLeft -= 14;
              }
              const rect = lane.getBoundingClientRect();
              const pointerBeat = (clientX - rect.left) / PIXELS_PER_BEAT;
              const minStart = Math.min(...sourceClips.map(c => c.start));
              let delta = Math.max(pointerBeat - grabBeatOffset - clip.start, -minStart);

              const originIdx = tracks.findIndex(t => t.id === clip.trackId);
              const rawTrackIdx = Math.floor((clientY - rect.top) / 96);
              const rawTrackDelta = rawTrackIdx - originIdx;
              let bestTrackDelta: number | null = null;
              for (let dt = -tracks.length; dt <= tracks.length; dt++) {
                  let valid = true;
                  for (const c of sourceClips) {
                      const srcIdx = tracks.findIndex(t => t.id === c.trackId);
                      const destIdx = srcIdx + dt;
                      if (srcIdx < 0 || destIdx < 0 || destIdx >= tracks.length || tracks[destIdx].type !== tracks[srcIdx].type) {
                          valid = false;
                          break;
                      }
                  }
                  if (!valid) continue;
                  if (bestTrackDelta === null || Math.abs(dt - rawTrackDelta) < Math.abs(bestTrackDelta - rawTrackDelta)) {
                      bestTrackDelta = dt;
                  }
              }
              const dt = bestTrackDelta ?? 0;

              const targets = collectClipSnapTargets({
                  clips: activeClips,
                  excludeIds: selectedIds,
                  markers,
                  playhead: getPlayheadBeat(),
                  loopStart,
                  loopEnd,
                  isLooping,
              });
              const snap = resolveClipSnap({
                  rawStart: clip.start + delta,
                  duration: clip.duration,
                  grid: SNAP,
                  snapToGrid,
                  bypassSnap: shiftKey,
                  thresholdBeats: 8 / PIXELS_PER_BEAT,
                  targets,
              });
              deltaBeats = Math.max(snap.beat - clip.start, -minStart);
              deltaTracks = dt;
              setSnapGuide(snap.guideBeat);
              const dxPx = deltaBeats * PIXELS_PER_BEAT;
              const dyPx = dt * 96;
              lane.querySelectorAll<HTMLElement>('[data-clip-id]').forEach(el => {
                  if (selectedIds.includes(el.dataset.clipId ?? '')) {
                      el.style.transform = `translate(${dxPx}px, ${dyPx}px)`;
                  }
              });
          },
          onEnd: ({ moved, altKey }) => {
              clearPreview();
              setSnapGuide(null);
              if (!moved) return;
              const current = useDAWStore.getState();
              const orderedSources = current.clips.filter(c => selectedIds.includes(c.id));
              const copy = altKey || lastAltKey;
              beginGesture(copy ? 'Copy clips' : 'Move clips');
              if (copy) {
                  current.duplicateClips(selectedIds);
                  const afterDup = useDAWStore.getState();
                  const orderedAfter = afterDup.clips.filter(c => selectedIds.includes(c.id));
                  const copies = afterDup.clips.filter(c => afterDup.selectedClipIds.includes(c.id));
                  copies.forEach((copyClip, i) => {
                      const src = orderedAfter[i] ?? orderedSources[i];
                      if (!src) return;
                      const srcIdx = tracks.findIndex(t => t.id === src.trackId);
                      const dest = tracks[srcIdx + deltaTracks] ?? tracks[srcIdx];
                      useDAWStore.getState().updateClip(copyClip.id, {
                          start: Math.max(0, src.start + deltaBeats),
                          trackId: dest?.id ?? src.trackId,
                      });
                  });
              } else {
                  for (const src of orderedSources) {
                      const srcIdx = tracks.findIndex(t => t.id === src.trackId);
                      const dest = tracks[srcIdx + deltaTracks] ?? tracks[srcIdx];
                      useDAWStore.getState().updateClip(src.id, {
                          start: Math.max(0, src.start + deltaBeats),
                          trackId: dest.id,
                      });
                  }
              }
              commitGesture();
          },
          onCancel: () => {
              clearPreview();
              setSnapGuide(null);
          },
      });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('.cursor-grab')) return; // Ignored if started on clip
      if (e.button !== 0) return; // Only left click // <--- actually maybe we should skip right click context menu from here! Oh it's restricted to left click. Good.
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left + containerRef.current.scrollLeft;
      const y = e.clientY - rect.top + containerRef.current.scrollTop;
      setMarquee({ xA: x, yA: y, xB: x, yB: y });
      e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!marquee || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left + containerRef.current.scrollLeft;
      const y = e.clientY - rect.top + containerRef.current.scrollTop;
      setMarquee(prev => prev ? { ...prev, xB: x, yB: y } : null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!marquee) return;
      e.currentTarget.releasePointerCapture(e.pointerId);
      
      const left = Math.min(marquee.xA, marquee.xB);
      const right = Math.max(marquee.xA, marquee.xB);
      // Marquee coordinates include the sticky ruler; lanes start below it.
      const top = Math.min(marquee.yA, marquee.yB) - RULER_HEIGHT;
      const bottom = Math.max(marquee.yA, marquee.yB) - RULER_HEIGHT;
      
      const TRACK_HEIGHT = 96; // h-24 = 6rem = 96px
      
      const selectedIds: string[] = [];
      tracks.forEach((t, i) => {
          const trackTop = i * TRACK_HEIGHT;
          const trackBottom = trackTop + TRACK_HEIGHT;
          if (bottom >= trackTop && top <= trackBottom) {
              const trackClips = activeClips.filter(c => c.trackId === t.id);
              trackClips.forEach(c => {
                  const clipLeft = c.start * PIXELS_PER_BEAT;
                  const clipRight = clipLeft + c.duration * PIXELS_PER_BEAT;
                  if (right >= clipLeft && left <= clipRight) {
                      selectedIds.push(c.id);
                  }
              });
          }
      });
      
      if (!e.shiftKey) {
          useDAWStore.setState({ selectedClipIds: selectedIds });
      } else {
          const newSelected = new Set([...selectedClipIds, ...selectedIds]);
          useDAWStore.setState({ selectedClipIds: Array.from(newSelected) });
      }
      
      setMarquee(null);
  };

  const handleDragOverTrack = (trackId: string, e: React.DragEvent) => {
      e.preventDefault();
      if (!Array.from(e.dataTransfer.types ?? []).includes('Files')) return;
      e.dataTransfer.dropEffect = 'copy';
      const rect = e.currentTarget.getBoundingClientRect();
      const dropX = e.clientX - rect.left;
      const snappedBeat = Math.max(0, Math.round((dropX / PIXELS_PER_BEAT) / SNAP) * SNAP);
      const widthBeats = 4;
      if (dragSnap?.trackId !== trackId || dragSnap?.beat !== snappedBeat || dragSnap?.widthBeats !== widthBeats) {
          setDragSnap({ trackId, beat: snappedBeat, widthBeats });
      }
  };

  const handleDragLeaveTrack = (e: React.DragEvent) => {
      // Small debounce could prevent flicker, but nulling is safest strictly when leaving
  };

  const handleDrop = async (trackId: string, e: React.DragEvent) => {
      e.preventDefault();
      setDragSnap(null); // Reset snap guide
      
      const files = [...e.dataTransfer.files].filter(file => file.type.startsWith('audio/'));
      const rect = e.currentTarget.getBoundingClientRect();
      const dropX = e.clientX - rect.left;

      if (files.length > 0) {
          const beat = Math.max(0, Math.round((dropX / PIXELS_PER_BEAT) / SNAP) * SNAP);
          let targetTrack = tracks.find(t => t.id === trackId);
          if (targetTrack?.type !== 'audio') {
             useDAWStore.getState().addTrack('audio');
             const state = useDAWStore.getState();
             targetTrack = state.tracks[state.tracks.length - 1];
          }
          for (let i = 0; i < files.length; i++) {
             const file = files[i];
             if (i === 0 && targetTrack) {
                await importAudioFile(file, targetTrack.id, beat);
             } else {
                useDAWStore.getState().addTrack('audio');
                const state = useDAWStore.getState();
                const newTrack = state.tracks[state.tracks.length - 1];
                if (!newTrack) continue;
                useDAWStore.getState().updateTrack(newTrack.id, { name: file.name.replace(/\.[^.]+$/, '') || newTrack.name });
                await importAudioFile(file, newTrack.id, beat);
             }
          }
          return;
      }
      
      return;
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = container.getBoundingClientRect();
        const cursorOffsetX = event.clientX - rect.left;
        const currentZoom = useDAWStore.getState().zoom;
        const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        const next = zoomAroundCursor({
          zoom: currentZoom,
          nextZoom: currentZoom * factor,
          scrollLeft: container.scrollLeft,
          cursorOffsetX,
        });
        setZoom(next.zoom);
        requestAnimationFrame(() => {
          if (containerRef.current) containerRef.current.scrollLeft = next.scrollLeft;
        });
      } else if (event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        container.scrollLeft += event.deltaY;
      }
    };
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => container.removeEventListener('wheel', onWheel);
  }, [setZoom]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable) return;
      if (document.querySelector('[role="dialog"]')) return;
      const state = useDAWStore.getState();
      if (state.bottomPanel === 'piano-roll') return;
      if (event.code === 'Equal' || event.code === 'NumpadAdd' || event.code === 'Minus' || event.code === 'NumpadSubtract') {
        event.preventDefault();
        const factor = (event.code === 'Equal' || event.code === 'NumpadAdd') ? 1.15 : 1 / 1.15;
        const container = containerRef.current;
        if (container) {
          const cursorOffsetX = container.clientWidth / 2;
          const next = zoomAroundCursor({
            zoom: state.zoom,
            nextZoom: state.zoom * factor,
            scrollLeft: container.scrollLeft,
            cursorOffsetX,
          });
          setZoom(next.zoom);
          requestAnimationFrame(() => {
            if (containerRef.current) containerRef.current.scrollLeft = next.scrollLeft;
          });
        } else {
          setZoom(state.zoom * factor);
        }
        return;
      }
      if (event.code === 'KeyL' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        state.toggleLoop();
        return;
      }
      if (event.code === 'KeyF' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        fitProject();
        return;
      }
      if (event.code === 'Home') {
        event.preventDefault();
        seekToBeat(0);
        if (containerRef.current) containerRef.current.scrollLeft = 0;
        return;
      }
      if (event.code === 'End') {
        event.preventDefault();
        const end = useDAWStore.getState().clips
          .filter(clip => clip.arrangementId === useDAWStore.getState().activeArrangementId)
          .reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
        seekToBeat(end);
        return;
      }
      if (event.code === 'Comma' || event.code === 'Period') {
        event.preventDefault();
        const current = transportPositionToBeats(Tone.Transport.position.toString(), state.timeSignature);
        const sorted = [...state.markers].sort((a, b) => a.position - b.position);
        if (sorted.length === 0) return;
        const target = event.code === 'Period'
          ? sorted.find(marker => marker.position > current + 0.01) ?? sorted[0]
          : [...sorted].reverse().find(marker => marker.position < current - 0.01) ?? sorted[sorted.length - 1];
        seekToBeat(target.position);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setZoom, fitProject]);

  useEffect(() => {
    const updatePlayhead = () => {
      const line = document.getElementById('playhead-line');
      const handle = document.getElementById('playhead-handle');
      const running = Tone.context.state === 'running';
      const ticks = Tone.Transport.ticks / Tone.Transport.PPQ;
      const beat = running ? ticks : transportPositionToBeats(Tone.Transport.position.toString(), useDAWStore.getState().timeSignature);
      const px = beat * PIXELS_PER_BEAT;

      if (line) line.style.transform = `translateX(${px}px)`;
      if (handle) handle.style.transform = `translateX(${px}px)`;

      if (running) {
        const snappedBeat = Math.floor(beat * 4) / 4;
        setPlayheadBeat(prev => (Math.abs(prev - snappedBeat) < 1e-6 ? prev : snappedBeat));
      }

      if (running && useDAWStore.getState().followPlayhead && containerRef.current) {
        const container = containerRef.current;
        const scrollLeft = container.scrollLeft;
        const width = container.clientWidth;
        if (px > scrollLeft + width - 50) container.scrollLeft = px - width + 50;
        else if (px < scrollLeft) container.scrollLeft = px - 50;
      }
    };
    updatePlayhead();
    return subscribeFrame(updatePlayhead);
  }, [PIXELS_PER_BEAT]);

  return (
    <>
      <ConfirmModal
         isOpen={deleteConfirm !== null}
         onClose={() => setDeleteConfirm(null)}
         title={deleteConfirm?.type === 'track' ? "Delete Track" : "Delete Clip"}
         message={`Are you sure you want to delete this ${deleteConfirm?.type}? You can undo this with Ctrl+Z.`}
         onConfirm={() => {
             if (deleteConfirm?.type === 'track') deleteTrack(deleteConfirm.id);
             else if (deleteConfirm?.type === 'clip') deleteClip(deleteConfirm.id);
         }}
      />
      <PromptModal
        isOpen={renameMarkerId !== null}
        onClose={() => setRenameMarkerId(null)}
        title="Rename Marker"
        initialValue={markers.find(marker => marker.id === renameMarkerId)?.name ?? ''}
        placeholder="Marker name"
        confirmText="Rename"
        onSubmit={(name) => {
          if (renameMarkerId) updateMarker(renameMarkerId, { name });
        }}
      />
      <div className="flex flex-1 overflow-hidden bg-neutral-50 dark:bg-neutral-900 relative">
      {/* Track Headers Sidebar */}
      <div 
         className={`flex-shrink-0 bg-neutral-50 dark:bg-neutral-900 border-neutral-300 dark:border-neutral-800 flex flex-col z-20 transition-all duration-300 ${sidebarCollapsed ? 'w-0 overflow-hidden border-r-0' : 'border-r'}`}
         style={{ width: sidebarCollapsed ? 0 : `${sidebarWidth}px`, opacity: sidebarCollapsed ? 0 : 1 }}
      >
        <div className="h-8 border-b border-neutral-300 dark:border-neutral-800 bg-neutral-200 dark:bg-neutral-800/50 flex items-center px-4 justify-between">
            <span className="text-xs font-bold text-neutral-600 dark:text-neutral-400">TRACKS</span>
            <div className="flex gap-1 flex-shrink-0">
                <Dropdown
                   options={[
                     { value: 'midi', label: 'MIDI Track', icon: <Music size={14} /> },
                     { value: 'audio', label: 'Audio Track', icon: <Mic size={14} /> }
                   ]}
                   onChange={(type) => addTrack(type)}
                   align="right"
                   trigger={
                     <div className="bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-600 text-neutral-700 dark:text-neutral-300 p-1 rounded transition-colors flex items-center justify-center">
                         <Plus size={14} />
                     </div>
                   }
                />
                <button
                    className="bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-600 text-neutral-700 dark:text-neutral-300 p-1 rounded transition-colors flex items-center justify-center ml-1"
                    onClick={() => setSidebarCollapsed(true)}
                    title="Collapse Sidebar"
                >
                    <ChevronLeft size={14} />
                </button>
            </div>
        </div>
        <div 
           className="flex-1 overflow-y-auto custom-scrollbar" 
           ref={sidebarRef}
           onScroll={(e) => {
               if (containerRef.current) {
                   containerRef.current.scrollTop = e.currentTarget.scrollTop;
               }
           }}
        >
          {tracks.map((t, index) => (
            <React.Fragment key={t.id}>
              <TrackHeader track={t} index={index} onDeletePrompt={((type, id) => setDeleteConfirm({ type, id }))} dragTargetIndex={dragTrackDropIndex} setDragTargetIndex={setDragTrackDropIndex} />
              <AutomationSidebarLanes trackId={t.id} />
            </React.Fragment>
          ))}
          
          <Dropdown
               options={[
                 { value: 'midi', label: 'MIDI Track', icon: <Music size={14} /> },
                 { value: 'audio', label: 'Audio Track', icon: <Mic size={14} /> }
               ]}
               onChange={(type) => addTrack(type)}
               className="w-full block"
               triggerClassName="w-full"
               trigger={
                 <div className="w-full h-12 flex items-center justify-center text-neutral-500 dark:text-neutral-600 hover:text-neutral-700 dark:hover:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800/50 border-b border-dashed border-neutral-300 dark:border-neutral-800 transition-colors cursor-pointer">
                    <Plus size={20} className="mr-2" /> Add Track
                 </div>
               }
            />
        </div>
      </div>

      {/* Sidebar Resizer */}
      {!sidebarCollapsed && (
          <div 
             className="w-1.5 hover:bg-emerald-500/50 cursor-col-resize z-30 transition-colors relative flex-shrink-0"
             onPointerDown={(e) => {
                 e.stopPropagation();
                 e.currentTarget.setPointerCapture(e.pointerId);
                 const startX = e.clientX;
                 const startWidth = sidebarWidth;
                 const onMove = (moveEvent: PointerEvent) => {
                     const dx = moveEvent.clientX - startX;
                     const newWidth = Math.max(160, Math.min(600, startWidth + dx));
                     setSidebarWidth(newWidth);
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

      {/* Expand sidebar button when collapsed */}
      {sidebarCollapsed && (
          <div className="absolute left-0 top-0 bottom-0 w-8 z-40 p-1 flex mt-8">
             <button
                 className="w-6 h-12 bg-neutral-200 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-r shadow-md flex items-center justify-center text-neutral-500 hover:text-emerald-500 transition-colors"
                 onClick={() => setSidebarCollapsed(false)}
                 title="Expand Sidebar"
             >
                 <ChevronRight size={16} />
             </button>
          </div>
      )}

      {/* Timeline & Clips Area */}
      <div 
        ref={containerRef}
        className="flex-1 flex flex-col overflow-x-auto overflow-y-auto bg-neutral-100 dark:bg-neutral-950 relative custom-scrollbar select-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onScroll={(e) => {
            if (sidebarRef.current) {
                sidebarRef.current.scrollTop = e.currentTarget.scrollTop;
            }
            const next = { scrollLeft: e.currentTarget.scrollLeft, width: e.currentTarget.clientWidth };
            viewportState.current = next;
            setViewport(next);
        }}
      >
        {/* Marquee box */}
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
        
        {/* Timeline Ruler */}
        <div
          ref={rulerRef}
          className="h-8 border-b border-neutral-300 dark:border-neutral-800 sticky top-0 z-40 flex text-xs text-neutral-500 overflow-visible cursor-crosshair bg-neutral-50 dark:bg-neutral-900"
          style={{ width: `${totalBeats * PIXELS_PER_BEAT}px` }}
          onDoubleClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const clickX = e.clientX - rect.left;
              const beat = Math.max(0, clickX / PIXELS_PER_BEAT);
              const snapped = Math.round(beat / SNAP) * SNAP;
              addMarker(snapped, 'New Marker');
              e.stopPropagation();
          }}
          onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              const ruler = rulerRef.current;
              if (!ruler) return;
              const rect = ruler.getBoundingClientRect();
              const beatAt = (clientX: number) => Math.max(0, Math.round((((clientX - rect.left) / PIXELS_PER_BEAT) / SNAP)) * SNAP);
              const startBeat = beatAt(e.clientX);
              Tone.Transport.position = beatsToTransportPosition(startBeat, useDAWStore.getState().timeSignature);
              let gestureActive = false;
              startPointerDrag({
                startX: e.clientX,
                startY: e.clientY,
                pointerId: e.pointerId,
                threshold: 2,
                onMove: ({ clientX, shiftKey }) => {
                  const beat = beatAt(clientX);
                  if (shiftKey) {
                    if (!gestureActive) { beginGesture('Edit loop region'); gestureActive = true; }
                    const min = Math.min(startBeat, beat);
                    const max = Math.max(min + SNAP, beat);
                    setLoopRegion(min, max);
                  } else {
                    seekToBeat(beat);
                  }
                },
                onEnd: ({ clientX, shiftKey, moved }) => {
                  if (gestureActive) { commitGesture(); return; }
                  if (moved && !shiftKey) seekToBeat(beatAt(clientX));
                },
                onCancel: () => { if (gestureActive) cancelGesture(); },
              });
          }}
        >
          {/* Virtualized bar labels/ticks */}
          {Array.from({ length: Math.max(0, barRange.lastBar - barRange.firstBar + 1) }).map((_, offset) => {
            const bar = barRange.firstBar + offset;
            const isMajor = bar % barRange.step === 0;
            if (!isMajor && pxPerBar < 14) return null;
            return (
              <div
                key={bar}
                className="absolute top-0 bottom-0 border-l border-neutral-300 dark:border-neutral-800 pl-1 pointer-events-none"
                style={{ left: `${bar * pxPerBar}px`, width: `${pxPerBar}px` }}
              >
                {isMajor && <span className="select-none">{bar + 1}</span>}
              </div>
            );
          })}

          {/* Tempo and meter lane */}
          {tempoEvents.map((event, index) => (
            <div
              key={`ruler-tempo-${index}`}
              className="absolute bottom-0 h-3 px-1 rounded-t-sm bg-amber-500/25 text-amber-700 dark:text-amber-300 text-[9px] leading-3 font-mono pointer-events-none"
              style={{ left: `${event.beat * PIXELS_PER_BEAT}px` }}
              title={`${event.bpm} BPM at beat ${event.beat}`}
            >
              {event.bpm}
            </div>
          ))}
          {timeSignatureEvents.map((event, index) => (
            <div
              key={`ruler-meter-${index}`}
              className="absolute top-0 h-3 px-1 rounded-b-sm bg-sky-500/25 text-sky-700 dark:text-sky-300 text-[9px] leading-3 font-mono pointer-events-none"
              style={{ left: `${event.beat * PIXELS_PER_BEAT}px` }}
              title={`${event.numerator}/${event.denominator} at beat ${event.beat}`}
            >
              {event.numerator}/{event.denominator}
            </div>
          ))}

          {/* Markers */}
          {markers.map(marker => (
             <div
               key={marker.id}
               className="absolute top-0 bottom-0 flex flex-col items-center pointer-events-auto"
               style={{ left: `${marker.position * PIXELS_PER_BEAT - 6}px` }}
               onDoubleClick={(event) => {
                 event.stopPropagation();
                 setRenameMarkerId(marker.id);
               }}
               onContextMenu={(event) => {
                 event.preventDefault();
                 event.stopPropagation();
                 setContextMenu({ x: event.clientX, y: event.clientY, markerId: marker.id });
               }}
               onPointerDown={(e) => {
                 if (e.button !== 0) return;
                 e.stopPropagation();
                 const startPosition = marker.position;
                 startPointerDrag({
                   startX: e.clientX,
                   startY: e.clientY,
                   pointerId: e.pointerId,
                   threshold: 4,
                   onStart: () => beginGesture('Move marker'),
                   onMove: ({ dx }) => {
                     const beat = Math.max(0, Math.round((startPosition + dx / PIXELS_PER_BEAT) / SNAP) * SNAP);
                     updateMarker(marker.id, { position: beat });
                   },
                   onEnd: ({ moved }) => {
                     if (moved) {
                       commitGesture();
                     } else {
                       seekToBeat(startPosition);
                     }
                   },
                   onCancel: () => cancelGesture(),
                 });
               }}
             >
               <div className="w-0 h-0 border-l-[6px] border-r-[6px] border-t-[8px] border-transparent" style={{ borderTopColor: marker.color }} />
               <div className="w-px flex-1" style={{ backgroundColor: marker.color }} />
               <div className="absolute top-1 left-3 text-[10px] whitespace-nowrap bg-neutral-900 text-white px-1 rounded shadow-sm z-50 pointer-events-none" style={{ backgroundColor: marker.color }}>
                 {marker.name}
               </div>
             </div>
          ))}

          {/* Loop region: always visible, interactive lane at the bottom edge */}
          <div
            className="absolute top-0 bottom-0 pointer-events-none z-10"
            style={{
              left: `${loopStart * PIXELS_PER_BEAT}px`,
              width: `${Math.max(1, (loopEnd - loopStart) * PIXELS_PER_BEAT)}px`,
            }}
          >
            <div className={`absolute inset-0 border-x border-emerald-500/70 ${isLooping ? 'bg-emerald-500/15' : 'bg-emerald-500/[0.06] border-dashed'}`} />
            <div className="absolute left-1 top-0.5 text-[9px] font-mono text-emerald-600 dark:text-emerald-400">
              {formatMappedBarsBeats(timeSignatureEvents, loopStart)}–{formatMappedBarsBeats(timeSignatureEvents, loopEnd)}
            </div>
          </div>
          <div
            className={`absolute bottom-0 h-2.5 z-30 rounded-sm transition-colors ${isLooping ? 'bg-emerald-500/70 hover:bg-emerald-500' : 'bg-emerald-500/35 hover:bg-emerald-500/70'} cursor-grab active:cursor-grabbing`}
            style={{
              left: `${loopStart * PIXELS_PER_BEAT}px`,
              width: `${Math.max(4, (loopEnd - loopStart) * PIXELS_PER_BEAT)}px`,
            }}
            title={`Loop ${formatMappedBarsBeats(timeSignatureEvents, loopStart)} – ${formatMappedBarsBeats(timeSignatureEvents, loopEnd)} (Shift+drag ruler to create)`}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              const initialStart = loopStart;
              const initialEnd = loopEnd;
              const widthBeats = initialEnd - initialStart;
              startPointerDrag({
                startX: e.clientX,
                startY: e.clientY,
                pointerId: e.pointerId,
                threshold: 2,
                onStart: () => beginGesture('Move loop region'),
                onMove: ({ dx }) => {
                  const rawStart = Math.max(0, initialStart + dx / PIXELS_PER_BEAT);
                  const snapped = Math.round(rawStart / SNAP) * SNAP;
                  setLoopRegion(snapped, snapped + widthBeats);
                },
                onEnd: ({ moved }) => (moved ? commitGesture() : cancelGesture()),
                onCancel: () => cancelGesture(),
              });
            }}
          >
            <div
              className="absolute -left-1 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-l bg-emerald-500 hover:bg-emerald-400"
              title="Drag loop start"
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button !== 0) return;
                const initialEnd = loopEnd;
                startPointerDrag({
                  startX: e.clientX,
                  startY: e.clientY,
                  pointerId: e.pointerId,
                  threshold: 1,
                  onStart: () => beginGesture('Resize loop start'),
                  onMove: ({ clientX }) => {
                    const ruler = rulerRef.current;
                    if (!ruler) return;
                    const rect = ruler.getBoundingClientRect();
                    const beat = Math.max(0, Math.round((((clientX - rect.left) / PIXELS_PER_BEAT) / SNAP)) * SNAP);
                    if (beat < initialEnd - SNAP) setLoopRegion(beat, initialEnd);
                  },
                  onEnd: ({ moved }) => (moved ? commitGesture() : cancelGesture()),
                  onCancel: () => cancelGesture(),
                });
              }}
            />
            <div
              className="absolute -right-1 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-r bg-emerald-500 hover:bg-emerald-400"
              title="Drag loop end"
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button !== 0) return;
                const initialStart = loopStart;
                startPointerDrag({
                  startX: e.clientX,
                  startY: e.clientY,
                  pointerId: e.pointerId,
                  threshold: 1,
                  onStart: () => beginGesture('Resize loop end'),
                  onMove: ({ clientX }) => {
                    const ruler = rulerRef.current;
                    if (!ruler) return;
                    const rect = ruler.getBoundingClientRect();
                    const beat = Math.max(0, Math.round((((clientX - rect.left) / PIXELS_PER_BEAT) / SNAP)) * SNAP);
                    if (beat > initialStart + SNAP) setLoopRegion(initialStart, beat);
                  },
                  onEnd: ({ moved }) => (moved ? commitGesture() : cancelGesture()),
                  onCancel: () => cancelGesture(),
                });
              }}
            />
          </div>

          {/* Playhead handle */}
          <div id="playhead-handle" className="absolute top-0 bottom-0 pointer-events-none z-30" style={{ left: '0px' }}>
              <div 
                  className="w-4 h-4 border-2 border-emerald-500 rounded-full absolute top-[calc(50%-8px)] -translate-x-[calc(50%-0.5px)] bg-neutral-100 dark:bg-neutral-900 pointer-events-auto cursor-ew-resize hover:bg-emerald-100 dark:hover:bg-emerald-900 transition-colors" 
                  onPointerDown={(e) => {
                      e.stopPropagation();
                      const ruler = rulerRef.current;
                      if (!ruler) return;
                      const rect = ruler.getBoundingClientRect();
                      startPointerDrag({
                        startX: e.clientX,
                        startY: e.clientY,
                        pointerId: e.pointerId,
                        threshold: 1,
                        onMove: ({ clientX }) => {
                          const beat = Math.max(0, (clientX - rect.left) / PIXELS_PER_BEAT);
                          seekToBeat(beat);
                        },
                      });
                  }}
              />
          </div>
        </div>

        {/* Track Lanes */}
        <div ref={lanesRef} className="flex flex-col flex-1 min-h-max pb-32 relative">
          <div id="playhead-line" className="absolute top-0 bottom-0 w-px bg-emerald-500 z-30 pointer-events-none" style={{ left: '0px' }} />
          {snapGuide !== null && (
            <div className="absolute top-0 bottom-0 w-px bg-emerald-300 z-40 pointer-events-none" style={{ left: `${snapGuide * PIXELS_PER_BEAT}px` }} />
          )}
          {dragTrackDropIndex !== null && (
             <div 
                 className="absolute left-0 right-0 h-[2px] bg-emerald-500 z-50 pointer-events-none"
                 style={{ top: `${dragTrackDropIndex * 96}px` }}
             />
          )}
          {tracks.map(t => (
            <React.Fragment key={t.id}>
            <div 
                className="h-24 border-b border-neutral-300 dark:border-neutral-800 relative bg-repeat"
                style={{ backgroundImage: `url('data:image/svg+xml;utf8,${gridSVG}')`, backgroundSize: `${PIXELS_PER_BEAT * BEATS_PER_BAR}px 96px` }}
                onDoubleClick={(e) => handleTrackLaneDoubleClick(t.id, e)}
                onDragOver={(e) => handleDragOverTrack(t.id, e)}
                onDragLeave={handleDragLeaveTrack}
                onDrop={(e) => handleDrop(t.id, e)}
                onContextMenu={(e) => {
                    e.preventDefault();
                    if ((e.target as HTMLElement).closest('.cursor-grab')) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const clickX = e.clientX - rect.left;
                    const beat = Math.round((clickX / PIXELS_PER_BEAT) / SNAP) * SNAP;
                    setContextMenu({ x: e.clientX, y: e.clientY, trackId: t.id, beat });
                }}
            >
                {dragSnap?.trackId === t.id && (
                    <div 
                        className="absolute h-20 top-2 rounded-md border-2 border-emerald-500 bg-emerald-500/20 z-40 pointer-events-none transition-all duration-75"
                        style={{ 
                            left: `${dragSnap.beat * PIXELS_PER_BEAT}px`,
                            width: `${(dragSnap.widthBeats || 4) * PIXELS_PER_BEAT}px`
                        }}
                    />
                )}
                {(clipsByTrack.get(t.id) ?? []).map(c => (
                    <ClipItem 
                        key={c.id} 
                        clip={c} 
                        trackColor={t.color} 
                        onDeletePrompt={(type, id) => setDeleteConfirm({ type, id })}
                        onClipPointerDown={handleClipPointerDown}
                        onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            selectClip(c.id);
                            setContextMenu({ x: e.clientX, y: e.clientY, clipId: c.id });
                        }}
                    />
                ))}
            </div>
            <AutomationTrackLanes trackId={t.id} timelineWidth={totalBeats * PIXELS_PER_BEAT} />
            </React.Fragment>
          ))}
        </div>
        
        {/* Context Menu */}
        {contextMenu && (
            <div 
                ref={contextMenuRef}
                className="fixed bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded shadow-xl z-50 py-1 text-sm text-neutral-800 dark:text-neutral-200 min-w-48 max-h-[75vh] overflow-y-auto"
                style={{ left: contextMenu.x, top: contextMenu.y }}
                onPointerDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
            >
                {contextMenu.markerId ? (
                    <>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(event) => {
                                event.stopPropagation();
                                setRenameMarkerId(contextMenu.markerId!);
                                setContextMenu(null);
                            }}
                        >
                            Rename
                        </button>
                        <label className="flex items-center justify-between gap-3 px-4 py-1.5 hover:bg-emerald-500 hover:text-white cursor-pointer">
                            Color
                            <input
                                type="color"
                                aria-label="Marker color"
                                value={markers.find(marker => marker.id === contextMenu.markerId)?.color ?? '#22c55e'}
                                onChange={(event) => updateMarker(contextMenu.markerId!, { color: event.target.value })}
                                className="w-6 h-5"
                            />
                        </label>
                        <button
                            className="w-full text-left px-4 py-1.5 text-red-500 hover:bg-red-500 hover:text-white"
                            onPointerDown={(event) => {
                                event.stopPropagation();
                                deleteMarker(contextMenu.markerId!);
                                setContextMenu(null);
                            }}
                        >
                            Delete
                        </button>
                    </>
                ) : contextMenu.clipId ? (() => {
                    const clipId = contextMenu.clipId!;
                    const targetIds = selectedClipIds.includes(clipId) ? selectedClipIds : [clipId];
                    const close = () => setContextMenu(null);
                    return (
                    <>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                splitClipsAt(getPlayheadBeat(), targetIds);
                                close();
                            }}
                        >
                            Split at playhead <span className="float-right text-xs opacity-50">S</span>
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                cropClipsToRange(loopStart, loopEnd, targetIds);
                                close();
                            }}
                        >
                            Crop to loop region
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            disabled={targetIds.length < 2}
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                glueClips(targetIds);
                                close();
                            }}
                        >
                            Glue clips
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                reverseClips(targetIds);
                                close();
                            }}
                        >
                            Reverse
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                autoCrossfadeClips(targetIds);
                                close();
                            }}
                        >
                            Auto-crossfade overlaps
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                quantizeClips(snapToGrid ? snapGridSize : 1, targetIds);
                                close();
                            }}
                        >
                            Quantize start to grid
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                alignClipsToBeat(getPlayheadBeat(), targetIds);
                                close();
                            }}
                        >
                            Align start to playhead
                        </button>
                        <div className="my-1 border-t border-neutral-300 dark:border-neutral-700" />
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => { e.stopPropagation(); setClipGain(3, targetIds); }}
                        >
                            Gain +3 dB
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => { e.stopPropagation(); setClipGain(-3, targetIds); }}
                        >
                            Gain −3 dB
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => { e.stopPropagation(); normalizeClips(targetIds); close(); }}
                        >
                            Normalize
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => { e.stopPropagation(); setClipGain(0, targetIds); close(); }}
                        >
                            Reset gain
                        </button>
                        <div className="my-1 border-t border-neutral-300 dark:border-neutral-700" />
                        <button
                            className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                duplicateClip(clipId);
                                close();
                            }}
                        >
                            Duplicate
                        </button>
                        <button
                            className="w-full text-left px-4 py-1.5 text-red-500 hover:bg-red-500 hover:text-white"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                close();
                                setDeleteConfirm({ type: 'clip', id: clipId });
                            }}
                        >
                            Delete
                        </button>
                    </>
                    );
                })() : contextMenu.trackId ? (
                    <>
                        {tracks.find(t => t.id === contextMenu.trackId)?.type !== 'audio' && (
                            <button 
                                className="w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white"
                                onPointerDown={(e) => {
                                    e.stopPropagation();
                                    addClip(contextMenu.trackId!, contextMenu.beat!);
                                    setContextMenu(null);
                                }}
                            >
                                Create Clip
                            </button>
                        )}
                        {tracks.find(t => t.id === contextMenu.trackId)?.type === 'audio' && (
                            <label className="block w-full text-left px-4 py-1.5 hover:bg-emerald-500 hover:text-white cursor-pointer">
                                Upload Audio
                                <input 
                                    type="file" 
                                    accept="audio/*" 
                                    className="hidden" 
                                    onChange={async (e) => {
                                        const file = e.target.files?.[0];
                                        if (file) {
                                            await importAudioFile(file, contextMenu.trackId!, contextMenu.beat!);
                                            setContextMenu(null);
                                        }
                                    }}
                                />
                            </label>
                        )}
                    </>
                ) : null}
            </div>
        )}

        {/* Hidden input for double-click audio import on audio lanes */}
        <input
            ref={audioImportInputRef}
            type="file"
            accept="audio/*"
            multiple
            className="hidden"
            onChange={async (e) => {
                const files = [...(e.target.files ?? [])];
                const pending = pendingAudioImport.current;
                pendingAudioImport.current = null;
                e.target.value = '';
                if (files.length > 0 && pending) {
                    for (let i = 0; i < files.length; i++) {
                        if (i === 0) {
                            await importAudioFile(files[i], pending.trackId, pending.beat);
                        } else {
                            useDAWStore.getState().addTrack('audio');
                            const state = useDAWStore.getState();
                            const newTrack = state.tracks[state.tracks.length - 1];
                            if (newTrack) {
                                useDAWStore.getState().updateTrack(newTrack.id, { name: files[i].name.replace(/\.[^.]+$/, '') });
                                await importAudioFile(files[i], newTrack.id, pending.beat);
                            }
                        }
                    }
                }
            }}
        />

        {/* Minimap & Navigation Controls */}
        <div className="fixed bottom-6 right-6 flex flex-col gap-2 items-end z-50">
          <div
            className="w-72 bg-white/95 dark:bg-neutral-800/95 p-2 rounded-lg shadow-lg border border-neutral-200 dark:border-neutral-700 backdrop-blur-sm"
            aria-label="Timeline minimap"
          >
            <div
              className="relative h-16 w-full bg-neutral-100 dark:bg-neutral-900 rounded overflow-hidden cursor-pointer select-none"
              title="Click or drag to navigate timeline"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                const mapEl = e.currentTarget;
                const rect = mapEl.getBoundingClientRect();
                const navigate = (clientX: number) => {
                  const beat = Math.max(0, Math.min(totalBeats, ((clientX - rect.left) / rect.width) * totalBeats));
                  const container = containerRef.current;
                  if (container) container.scrollLeft = Math.max(0, beat * PIXELS_PER_BEAT - container.clientWidth / 2);
                  seekToBeat(beat);
                };
                navigate(e.clientX);
                startPointerDrag({
                  startX: e.clientX,
                  startY: e.clientY,
                  pointerId: e.pointerId,
                  threshold: 0,
                  onMove: ({ clientX }) => navigate(clientX),
                });
              }}
            >
              {/* loop range */}
              <div
                className={`absolute top-0 bottom-0 ${isLooping ? 'bg-emerald-500/20' : 'bg-emerald-500/10'} border-x border-emerald-500/50 pointer-events-none`}
                style={{
                  left: `${(loopStart / totalBeats) * 100}%`,
                  width: `${Math.max(0.5, ((loopEnd - loopStart) / totalBeats) * 100)}%`,
                }}
              />
              {/* clip distribution */}
              {activeClips.map(clip => {
                const trackIndex = Math.max(0, tracks.findIndex(track => track.id === clip.trackId));
                const trackCount = Math.max(1, tracks.length);
                const laneHeight = 100 / trackCount;
                const leftPct = (clip.start / totalBeats) * 100;
                const widthPct = Math.max(0.5, (clip.duration / totalBeats) * 100);
                return (
                  <div
                    key={clip.id}
                    className="absolute rounded-[1px] pointer-events-none"
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      top: `${trackIndex * laneHeight}%`,
                      height: `${Math.max(2, laneHeight)}%`,
                      backgroundColor: tracks[trackIndex]?.color ?? '#10b981',
                      opacity: selectedClipIds.includes(clip.id) ? 0.95 : 0.6,
                    }}
                  />
                );
              })}
              {/* markers */}
              {markers.map(marker => (
                <div
                  key={marker.id}
                  className="absolute top-0 bottom-0 w-px pointer-events-none"
                  style={{ left: `${(marker.position / totalBeats) * 100}%`, backgroundColor: marker.color }}
                />
              ))}
              {/* viewport window */}
              <div
                className="absolute top-0 bottom-0 border border-white/80 dark:border-white/60 bg-white/15 pointer-events-none"
                style={{
                  left: `${Math.min(100, (viewport.scrollLeft / PIXELS_PER_BEAT / totalBeats) * 100)}%`,
                  width: `${Math.max(2, Math.min(100, (viewport.width / PIXELS_PER_BEAT / totalBeats) * 100))}%`,
                }}
              />
              {/* playhead */}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-emerald-400 pointer-events-none"
                style={{ left: `${(playheadBeat / totalBeats) * 100}%` }}
              />
            </div>
            <div className="flex items-center justify-between mt-1.5 text-[10px] text-neutral-500 dark:text-neutral-400 font-mono">
              <span className="tabular-nums">{formatMappedBarsBeats(timeSignatureEvents, playheadBeat)}</span>
              <span className="tabular-nums">Bar 1–{beatToBarBeatMapped(timeSignatureEvents, totalBeats).bar}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 bg-white/95 dark:bg-neutral-800/95 p-2 rounded-lg shadow-lg border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-white backdrop-blur-sm text-[10px]">
            <span className="font-bold px-1 text-neutral-500 dark:text-neutral-300">LOOP</span>
            <input
              aria-label="Loop start bar beat"
              title="Loop start (beats)"
              type="number"
              min={0}
              step={SNAP}
              value={Number(loopStart.toFixed(3))}
              onChange={(e) => {
                const value = Math.max(0, Number(e.target.value));
                if (!Number.isFinite(value)) return;
                setLoopRegion(Math.min(value, loopEnd - SNAP), loopEnd);
              }}
              className="w-14 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-1 py-0.5 font-mono"
            />
            <input
              aria-label="Loop end bar beat"
              title="Loop end (beats)"
              type="number"
              min={0}
              step={SNAP}
              value={Number(loopEnd.toFixed(3))}
              onChange={(e) => {
                const value = Math.max(0, Number(e.target.value));
                if (!Number.isFinite(value)) return;
                setLoopRegion(loopStart, Math.max(loopStart + SNAP, value));
              }}
              className="w-14 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-1 py-0.5 font-mono"
            />
            <button
              title="Set loop from selected clips"
              onClick={() => {
                const selected = activeClips.filter(clip => selectedClipIds.includes(clip.id));
                if (selected.length === 0) return;
                const start = Math.min(...selected.map(clip => clip.start));
                const end = Math.max(...selected.map(clip => clip.start + clip.duration));
                beginGesture('Set loop from selection');
                setLoopRegion(start, Math.max(start + SNAP, end));
                commitGesture();
              }}
              className="px-1.5 py-0.5 rounded border border-neutral-300 dark:border-neutral-600 hover:bg-neutral-200 dark:hover:bg-neutral-700"
            >From Sel</button>
            <button
              title="Fit loop in view"
              onClick={fitLoop}
              className="px-1.5 py-0.5 rounded border border-neutral-300 dark:border-neutral-600 hover:bg-neutral-200 dark:hover:bg-neutral-700"
            >Fit Loop</button>
            <div className="w-px h-4 bg-neutral-300 dark:bg-neutral-600 mx-0.5" />
            <button
              title="Fit entire project (F)"
              onClick={fitProject}
              className="px-1.5 py-0.5 rounded border border-neutral-300 dark:border-neutral-600 hover:bg-neutral-200 dark:hover:bg-neutral-700"
            >Fit Project</button>
            <button
              title="Fit selected clips"
              onClick={fitSelection}
              className="px-1.5 py-0.5 rounded border border-neutral-300 dark:border-neutral-600 hover:bg-neutral-200 dark:hover:bg-neutral-700"
            >Fit Selection</button>
          </div>

          <div className="flex items-center gap-2 bg-white/95 dark:bg-neutral-800/95 p-2 rounded-full shadow-lg border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-white backdrop-blur-sm transition-colors">
             <span className="text-xs font-bold px-2 text-neutral-500 dark:text-neutral-300">ZOOM</span>
             <button
               aria-label="Zoom out"
               title="Zoom out (-)"
               onClick={() => {
                 const container = containerRef.current;
                 if (!container) return;
                 const next = zoomAroundCursor({ zoom, nextZoom: zoom / 1.15, scrollLeft: container.scrollLeft, cursorOffsetX: container.clientWidth / 2 });
                 setZoom(next.zoom);
                 requestAnimationFrame(() => { if (containerRef.current) containerRef.current.scrollLeft = next.scrollLeft; });
               }}
               className="px-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
             >−</button>
             <input 
                type="range"
                aria-label="Timeline zoom"
                min="5" max="160"
                value={zoom}
                onChange={e => setZoom(parseInt(e.target.value))}
                className="w-24 accent-emerald-500 h-1 bg-neutral-200 dark:bg-neutral-700 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:bg-emerald-500 [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:bg-emerald-500 [&::-moz-range-thumb]:border-none [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full"
             />
             <button
               aria-label="Zoom in"
               title="Zoom in (+)"
               onClick={() => {
                 const container = containerRef.current;
                 if (!container) return;
                 const next = zoomAroundCursor({ zoom, nextZoom: zoom * 1.15, scrollLeft: container.scrollLeft, cursorOffsetX: container.clientWidth / 2 });
                 setZoom(next.zoom);
                 requestAnimationFrame(() => { if (containerRef.current) containerRef.current.scrollLeft = next.scrollLeft; });
               }}
               className="px-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
             >+</button>
             <span className="font-mono text-[10px] w-8 text-right tabular-nums">{Math.round(zoom)}</span>
          </div>
        </div>

      </div>
    </div>
    </>
  );
}