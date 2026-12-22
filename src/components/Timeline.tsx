import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Eye, EyeOff, Film, Image as ImageIcon, Lock, LockOpen, Magnet, Maximize, Plus, Scissors, Trash2, Type, Volume2, VolumeX, ZoomIn, ZoomOut,
} from 'lucide-react';
import { useStore } from '../store';
import { formatTime } from '../lib/defaults';
import { trackName, type Asset, type Clip, type TitleLayer, type Track } from '../types';
import { LANE_H } from './constants';
import { Waveform } from './Waveform';
import { IconBtn, Modal, Toggle } from './ui';

const HEAD_W = 58;

interface LaneInfo {
  key: string;
  type: 'title' | 'video' | 'audio';
  track?: Track;
  label: string;
}

type DragState =
  | { type: 'move'; clipId: string; pointerId: number; startX: number; startY: number; origStart: number; origTrackId: string; origLane: number; moved: boolean }
  | { type: 'trim'; clipId: string; edge: 'start' | 'end'; pointerId: number; startX: number; origStart: number; origDuration: number; moved: boolean };

interface GhostState {
  type: 'move' | 'trim';
  clipId: string;
  trackId: string;
  start: number;
  duration: number;
  snapAt: number | null;
}

function clipLabel(asset: Asset | undefined, clip: Clip): string {
  return clip.name || asset?.name || 'Clip';
}

export function Timeline() {
  const project = useStore((s) => s.current)!;
  const assets = useStore((s) => s.assets);
  const selectedClipId = useStore((s) => s.selectedClipId);
  const selectedTitleId = useStore((s) => s.selectedTitleId);
  const currentTime = useStore((s) => s.currentTime);
  const playing = useStore((s) => s.playing);
  const zoom = useStore((s) => s.zoom);
  const snapEnabled = useStore((s) => s.snapEnabled);
  const sheetOpen = useStore((s) => s.sheetOpen);
  const tool = useStore((s) => s.tool);

  const setZoom = useStore((s) => s.setZoom);
  const setSnapEnabled = useStore((s) => s.setSnapEnabled);
  const setCurrentTime = useStore((s) => s.setCurrentTime);
  const setPlaying = useStore((s) => s.setPlaying);
  const selectClip = useStore((s) => s.selectClip);
  const selectTitle = useStore((s) => s.selectTitle);
  const setTool = useStore((s) => s.setTool);
  const splitAtPlayhead = useStore((s) => s.splitAtPlayhead);
  const duplicateClip = useStore((s) => s.duplicateClip);
  const removeClip = useStore((s) => s.removeClip);
  const moveClip = useStore((s) => s.moveClip);
  const trimClip = useStore((s) => s.trimClip);
  const addTrack = useStore((s) => s.addTrack);
  const removeLastTrack = useStore((s) => s.removeLastTrack);
  const toggleTrackFlag = useStore((s) => s.toggleTrackFlag);
  const showToast = useStore((s) => s.showToast);

  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const ghostRef = useRef<GhostState | null>(null);
  const [ghost, setGhost] = useState<GhostState | null>(null);
  const scrubRef = useRef<{ pointerId: number } | null>(null);
  const [trackMenu, setTrackMenu] = useState<string | null>(null);
  const [touchZoom, setTouchZoom] = useState(false);

  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  const lanes: LaneInfo[] = useMemo(() => {
    const out: LaneInfo[] = [{ key: 'title-lane', type: 'title', label: 'TXT' }];
    for (let i = 0; i < project.videoTrackCount; i++) {
      const tr = project.tracks.find((t) => t.kind === 'video' && t.index === i)!;
      out.push({ key: tr.id, type: 'video', track: tr, label: `V${i + 1}` });
    }
    for (let i = 0; i < project.audioTrackCount; i++) {
      const tr = project.tracks.find((t) => t.kind === 'audio' && t.index === i)!;
      out.push({ key: tr.id, type: 'audio', track: tr, label: `A${i + 1}` });
    }
    return out;
  }, [project.videoTrackCount, project.audioTrackCount, project.tracks]);

  const laneIndexByKey = useMemo(() => {
    const m = new Map<string, number>();
    lanes.forEach((l, i) => m.set(l.key, i));
    return m;
  }, [lanes]);

  const totalWidth = Math.max(480, (Math.max(project.duration, 10) + 8) * zoom);
  const rulerEnd = totalWidth / zoom;

  const majorInterval = useMemo(() => {
    const candidates = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    return candidates.find((c) => c * zoom >= 72) ?? 900;
  }, [zoom]);

  const ticks = useMemo(() => {
    const minor = majorInterval / 4;
    const arr: { t: number; major: boolean }[] = [];
    const count = Math.ceil(rulerEnd / minor) + 1;
    for (let i = 0; i < count; i++) {
      const t = i * minor;
      arr.push({ t, major: i % 4 === 0 });
    }
    return arr;
  }, [majorInterval, rulerEnd]);

  const fitZoom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const usable = Math.max(160, el.clientWidth - HEAD_W - 26);
    const z = Math.min(320, Math.max(18, usable / Math.max(1, project.duration || 6)));
    setZoom(z);
  }, [project.duration, setZoom]);

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing) return;
    const px = HEAD_W + currentTime * zoom;
    const viewStart = el.scrollLeft + HEAD_W;
    const viewEnd = el.scrollLeft + el.clientWidth;
    if (px > viewEnd - 36) el.scrollLeft = Math.max(0, px - HEAD_W - 36);
    else if (px < viewStart) el.scrollLeft = Math.max(0, px - HEAD_W - 16);
  }, [currentTime, playing, zoom]);

  const timeFromClientX = (clientX: number): number => {
    const grid = gridRef.current;
    if (!grid) return 0;
    const rect = grid.getBoundingClientRect();
    let t = (clientX - rect.left - HEAD_W) / zoom;
    t = Math.max(0, Math.min(rulerEnd, t));
    if (snapEnabled) t = Math.round(t * project.fps) / project.fps;
    return t;
  };

  // ---------- Scrub (ruler and empty lane area) ----------
  const beginScrub = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    setPlaying(false);
    scrubRef.current = { pointerId: e.pointerId };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setCurrentTime(timeFromClientX(e.clientX));
  };
  const moveScrub = (e: React.PointerEvent<HTMLElement>) => {
    if (!scrubRef.current || scrubRef.current.pointerId !== e.pointerId) return;
    setCurrentTime(timeFromClientX(e.clientX));
  };
  const endScrub = (e: React.PointerEvent<HTMLElement>) => {
    if (scrubRef.current?.pointerId === e.pointerId) scrubRef.current = null;
  };

  // ---------- Clip drag (move and trim) ----------
  const snapCandidates = useCallback((excludeIds: Set<string>): number[] => {
    const vals: number[] = [0, currentTime, project.duration];
    for (const c of project.clips) {
      if (excludeIds.has(c.id)) continue;
      vals.push(c.start, c.start + c.duration);
    }
    for (const t of project.titles) vals.push(t.start, t.end);
    return vals;
  }, [project.clips, project.titles, project.duration, currentTime]);

  const startClipDrag = (e: React.PointerEvent<HTMLElement>, clip: Clip, edge?: 'start' | 'end') => {
    e.stopPropagation();
    e.preventDefault();
    const st = useStore.getState();
    const laneIdx = laneIndexByKey.get(clip.trackId) ?? 0;
    if (edge) {
      if (clip.kind === 'video' && clip.trackId.startsWith('v')) {
        const tr = project.tracks.find((t) => t.id === clip.trackId);
        if (tr?.locked) { showToast('Unlock this track to trim.', 'error'); return; }
      }
      dragRef.current = { type: 'trim', clipId: clip.id, edge, pointerId: e.pointerId, startX: e.clientX, origStart: clip.start, origDuration: clip.duration, moved: false };
    } else {
      // Select on touch-down so the header shows the clip. Open the matching tool if a panel is already open.
      selectClip(clip.id, false);
      if (sheetOpen) setTool(clip.kind === 'audio' ? 'audio' : 'clip', true);
      dragRef.current = { type: 'move', clipId: clip.id, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origStart: clip.start, origTrackId: clip.trackId, origLane: laneIdx, moved: false };
    }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    void st;
  };

  const moveClipDrag = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - d.startX;
    const dy = d.type === 'move' ? e.clientY - (d as Extract<DragState, { type: 'move' }>).startY : 0;
    if (!d.moved && Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
    d.moved = true;
    const clip = project.clips.find((c) => c.id === d.clipId);
    if (!clip) return;
    const group = clip.linkedGroupId ? project.clips.filter((c) => c.linkedGroupId === clip.linkedGroupId) : [clip];
    const exclude = new Set(group.map((g) => g.id));
    const candidates = snapEnabled ? snapCandidates(exclude) : [];
    const snapThreshold = 11 / zoom;

    if (d.type === 'move') {
      let targetLane = d.origLane + Math.round(dy / LANE_H);
      targetLane = Math.max(1, Math.min(lanes.length - 1, targetLane));
      const lane = lanes[targetLane];
      const allowed = lane && lane.track && lane.track.kind === clip.kind && !lane.track.locked;
      const targetTrackId = allowed ? lane.track!.id : d.origTrackId;
      if (!allowed) targetLane = d.origLane;
      let start = Math.max(0, d.origStart + dx / zoom);
      let snapAt: number | null = null;
      if (snapEnabled) {
        let bestDelta = snapThreshold + 1;
        for (const cand of candidates) {
          for (const edgeTime of [start, start + clip.duration]) {
            const delta = cand - edgeTime;
            if (Math.abs(delta) < Math.abs(bestDelta)) { bestDelta = delta; snapAt = cand; }
          }
        }
        if (Math.abs(bestDelta) <= snapThreshold) start = Math.max(0, start + bestDelta);
      }
      start = Math.round(start * 1000) / 1000;
      const g: GhostState = { type: 'move', clipId: clip.id, trackId: targetTrackId, start, duration: clip.duration, snapAt: snapEnabled ? snapAt : null };
      ghostRef.current = g;
      setGhost(g);
    } else {
      const asset = assetMap.get(clip.assetId);
      const MIN = 0.1;
      let start = d.origStart;
      let duration = d.origDuration;
      let snapAt: number | null = null;
      if (d.edge === 'start') {
        let ns = Math.max(0, Math.min(d.origStart + d.origDuration - MIN, d.origStart + dx / zoom));
        if (snapEnabled) {
          let best = snapThreshold + 1, at: number | null = null;
          for (const cand of candidates) { const delta = cand - ns; if (Math.abs(delta) < Math.abs(best)) { best = delta; at = cand; } }
          if (at !== null && Math.abs(best) <= snapThreshold) { ns = Math.max(0, at); snapAt = at; }
        }
        start = Math.round(ns * 1000) / 1000;
        duration = Math.round((d.origStart + d.origDuration - start) * 1000) / 1000;
      } else {
        let ne = d.origStart + d.origDuration + dx / zoom;
        const maxEnd = asset && asset.kind !== 'image' ? d.origStart + Math.max(MIN, (asset.duration - clip.mediaIn) / clip.speed) : Infinity;
        ne = Math.max(d.origStart + MIN, Math.min(maxEnd, ne));
        if (snapEnabled) {
          let best = snapThreshold + 1, at: number | null = null;
          for (const cand of candidates) { const delta = cand - ne; if (Math.abs(delta) < Math.abs(best)) { best = delta; at = cand; } }
          if (at !== null && Math.abs(best) <= snapThreshold) { ne = Math.max(d.origStart + MIN, Math.min(maxEnd, at)); snapAt = at; }
        }
        start = d.origStart;
        duration = Math.round((ne - d.origStart) * 1000) / 1000;
      }
      const g: GhostState = { type: 'trim', clipId: clip.id, trackId: clip.trackId, start, duration, snapAt: snapEnabled ? snapAt : null };
      ghostRef.current = g;
      setGhost(g);
    }
  };

  const finishClipDrag = (e: React.PointerEvent<HTMLElement>, cancelled = false) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const g = ghostRef.current;
    dragRef.current = null;
    ghostRef.current = null;
    setGhost(null);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (cancelled) return;
    if (d.type === 'move') {
      if (d.moved && g) {
        moveClip(d.clipId, g.trackId, g.start);
      } else {
        const clip = project.clips.find((c) => c.id === d.clipId);
        if (clip && useStore.getState().sheetOpen) setTool(clip.kind === 'audio' ? 'audio' : 'clip', true);
      }
    } else if (d.moved && g) {
      trimClip(d.clipId, d.edge, d.edge === 'start' ? g.start : g.start + g.duration);
    }
  };

  // Allow undo/split/delete while timeline has focus, except when typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const s = useStore.getState();
      if (!s.current) return;
      if (e.key === ' ') { e.preventDefault(); s.setPlaying(!s.playing); }
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (s.selectedClipId) { e.preventDefault(); s.removeClip(s.selectedClipId); }
        else if (s.selectedTitleId) { e.preventDefault(); s.deleteTitle(s.selectedTitleId); }
      } else if (e.key === 'ArrowLeft') { e.preventDefault(); s.setCurrentTime(s.currentTime - 1 / s.current.fps); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); s.setCurrentTime(s.currentTime + 1 / s.current.fps); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) s.redo(); else s.undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); s.redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Pinch zoom with touch (two fingers) on the timeline background.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let pinch: { dist: number; zoom: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) { pinch = { dist: Math.max(1, dist(e.touches)), zoom: useStore.getState().zoom }; setTouchZoom(true); }
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const factor = dist(e.touches) / pinch.dist;
      useStore.getState().setZoom(pinch.zoom * factor);
    };
    const onEnd = (e: TouchEvent) => { if (e.touches.length < 2) { pinch = null; setTouchZoom(false); } };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd, { passive: true });
    el.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  const menuTrack = trackMenu ? project.tracks.find((t) => t.id === trackMenu) : null;

  const renderClip = (clip: Clip, laneKey: string) => {
    const asset = assetMap.get(clip.assetId);
    const left = clip.start * zoom;
    const width = Math.max(8, clip.duration * zoom);
    const selected = selectedClipId === clip.id;
    const track = project.tracks.find((t) => t.id === clip.trackId);
    const locked = !!track?.locked;
    const isGhosting = ghost?.type === 'move' && ghost.clipId === clip.id;
    const isTitle = false;
    const cls = ['clip', clip.kind, selected ? 'selected' : '', locked ? 'locked' : '', isGhosting ? 'ghosting' : '', isTitle ? '' : ''].join(' ');
    const showWave = clip.kind === 'audio';
    return (
      <div
        key={clip.id}
        className={cls}
        style={{ left, width, backgroundImage: clip.kind === 'video' && asset?.thumbnail ? `linear-gradient(180deg, rgba(8,10,14,0.12), rgba(8,10,14,0.82)), url("${asset.thumbnail}")` : undefined }}
        onPointerDown={(e) => startClipDrag(e, clip)}
        onPointerMove={moveClipDrag}
        onPointerUp={(e) => finishClipDrag(e)}
        onPointerCancel={(e) => finishClipDrag(e, true)}
        role="button"
        aria-label={`${clip.kind} clip ${clipLabel(asset, clip)}, ${clip.duration.toFixed(1)} seconds${selected ? ', selected' : ''}`}
        data-clip-id={clip.id}
        data-testid={`clip-${clip.id}`}
      >
        {showWave && width > 24 ? <Waveform clip={clip} asset={asset} widthPx={width} height={LANE_H - 22} /> : null}
        <div className="clip-top">
          {clip.kind === 'audio' ? <Volume2 size={12} /> : asset?.kind === 'image' ? <ImageIcon size={12} /> : <Film size={12} />}
          <span className="clip-name">{clipLabel(asset, clip)}</span>
          {clip.kind === 'video' && asset?.hasAudio && clip.audioLinked ? <span className="clip-badge" title="Linked audio">♪</span> : null}
          {clip.kind === 'audio' && clip.duck ? <span className="clip-badge" title="Ducks under video sound">DUCK</span> : null}
          {clip.kind === 'video' && clip.effects.chromaEnabled ? <span className="clip-badge">KEY</span> : null}
          {Math.abs(clip.speed - 1) > 0.01 ? <span className="clip-badge">{clip.speed}×{clip.reversed ? ' ◀' : ''}</span> : clip.reversed ? <span className="clip-badge">◀</span> : null}
          <span className="clip-dur">{clip.duration.toFixed(1)}s</span>
        </div>
        {clip.kind === 'video' && clip.transitionIn ? (
          <div className="clip-transition" title="Transition at the start of this clip">⇄ {clip.transitionIn.duration.toFixed(1)}s</div>
        ) : null}
        {clip.kind === 'video' && clip.audioLinked === false && clip.linkedGroupId ? <div className="clip-audio-sep">audio unlinked</div> : null}
        {selected && !locked ? (
          <>
            <div className="trim-handle left" onPointerDown={(e) => startClipDrag(e, clip, 'start')} onPointerMove={moveClipDrag} onPointerUp={(e) => finishClipDrag(e)} onPointerCancel={(e) => finishClipDrag(e, true)} aria-label="Trim clip start"><span /></div>
            <div className="trim-handle right" onPointerDown={(e) => startClipDrag(e, clip, 'end')} onPointerMove={moveClipDrag} onPointerUp={(e) => finishClipDrag(e)} onPointerCancel={(e) => finishClipDrag(e, true)} aria-label="Trim clip end"><span /></div>
          </>
        ) : null}
      </div>
    );
  };

  const renderTitle = (title: TitleLayer) => {
    const left = title.start * zoom;
    const width = Math.max(8, (title.end - title.start) * zoom);
    const selected = selectedTitleId === title.id;
    return (
      <div
        key={title.id}
        className={`clip title-clip ${selected ? 'selected' : ''}`}
        style={{ left, width }}
        data-testid={`title-clip-${title.id}`}
        onPointerDown={(e) => { e.stopPropagation(); selectTitle(title.id, true); }}
      >
        <div className="clip-top"><Type size={12} /><span className="clip-name">{title.text || 'Empty title'}</span><span className="clip-dur">{(title.end - title.start).toFixed(1)}s</span></div>
      </div>
    );
  };

  return (
    <div className={`timeline ${touchZoom ? 'pinching' : ''}`}>
      <div className="timeline-toolbar">
        <IconBtn label="Zoom out" onClick={() => setZoom(zoom / 1.35)}><ZoomOut size={20} /></IconBtn>
        <IconBtn label="Zoom in" onClick={() => setZoom(zoom * 1.35)}><ZoomIn size={20} /></IconBtn>
        <IconBtn label="Fit timeline" onClick={fitZoom}><Maximize size={19} /></IconBtn>
        <IconBtn label="Snap to edges" active={snapEnabled} onClick={() => setSnapEnabled(!snapEnabled)}><Magnet size={19} /></IconBtn>
        <IconBtn label="Split at playhead" onClick={splitAtPlayhead}><Scissors size={19} /></IconBtn>
        <button type="button" className="pill-btn" onClick={() => addTrack('video')} disabled={project.videoTrackCount >= 6} title="Add a video track (max 6)"><Plus size={15} />V</button>
        <button type="button" className="pill-btn" onClick={() => addTrack('audio')} disabled={project.audioTrackCount >= 6} title="Add an audio track (max 6)"><Plus size={15} />A</button>
        <span className="toolbar-spacer" />
        <span className="toolbar-zoom">{Math.round(zoom)} px/s</span>
      </div>

      <div className="timeline-scroll" ref={scrollRef}>
        <div
          className="timeline-grid"
          ref={gridRef}
          style={{ width: HEAD_W + totalWidth, gridTemplateColumns: `${HEAD_W}px ${totalWidth}px`, ['--lane-h' as any]: `${LANE_H}px`, ['--major' as any]: `${majorInterval * zoom}px` }}
        >
          <div className="corner">
            <span>{formatTime(currentTime, project.fps, false)}</span>
          </div>
          <div className="ruler" onPointerDown={beginScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={endScrub} aria-label="Timeline ruler">
            {ticks.map((tick) => (
              <div key={tick.t} className={`tick ${tick.major ? 'major' : ''}`} style={{ left: tick.t * zoom }}>
                {tick.major && rulerEnd - tick.t > majorInterval * 0.45 ? <span>{formatTime(tick.t, project.fps, false)}</span> : null}
              </div>
            ))}
          </div>

          {lanes.map((lane) => (
            <TimelineRow
              key={lane.key}
              lane={lane}
              project={project}
              zoom={zoom}
              currentLaneGhost={ghost && (lanes[laneIndexByKey.get(ghost.trackId) ?? 0]?.key === lane.key) ? ghost : null}
              assetMap={assetMap}
              onLanePointerDown={beginScrub}
              onLanePointerMove={moveScrub}
              onLanePointerUp={endScrub}
              onLanePointerCancel={endScrub}
              onHeadClick={() => lane.track && setTrackMenu(lane.track.id)}
              renderClip={renderClip}
              renderTitle={renderTitle}
            />
          ))}

          {ghost?.type === 'trim' && ghost.snapAt !== null ? <div className="snap-line" style={{ left: HEAD_W + ghost.snapAt * zoom }} /> : null}
          {ghost?.type === 'move' && ghost.snapAt !== null ? <div className="snap-line" style={{ left: HEAD_W + ghost.snapAt * zoom }} /> : null}
          <div className="playhead" style={{ left: HEAD_W + currentTime * zoom }}>
            <div className="playhead-knob" />
          </div>
        </div>
      </div>

      {project.clips.length === 0 && project.titles.length === 0 ? (
        <div className="timeline-empty">Empty timeline. Open Media to add clips, or Title to add text.</div>
      ) : null}

      {menuTrack ? createPortal((
        <Modal title={`${menuTrack.kind === 'video' ? 'Video' : 'Audio'} track ${trackName(menuTrack)}`} onClose={() => setTrackMenu(null)}>
          <div className="stack">
            <Toggle label="Lock track" hint="Blocks move, trim, split and delete on this track." checked={menuTrack.locked} onChange={() => toggleTrackFlag(menuTrack.id, 'locked')} />
            {menuTrack.kind === 'video' ? (
              <Toggle label="Hide track" hint="Hidden video is skipped in the preview and in export." checked={menuTrack.hidden} onChange={() => toggleTrackFlag(menuTrack.id, 'hidden')} />
            ) : (
              <Toggle label="Mute track" hint="Muted audio is silent in the preview and in export." checked={menuTrack.muted} onChange={() => toggleTrackFlag(menuTrack.id, 'muted')} />
            )}
            {menuTrack.index === (menuTrack.kind === 'video' ? project.videoTrackCount : project.audioTrackCount) - 1 && menuTrack.index >= 3 ? (
              <button type="button" className="btn ghost danger-text" onClick={() => {
                const count = menuTrack.kind === 'video' ? project.videoTrackCount : project.audioTrackCount;
                const highest = menuTrack.index === count - 1;
                if (highest) { removeLastTrack(menuTrack.kind); setTrackMenu(null); }
              }}>
                <Trash2 size={18} /> Remove this empty track
              </button>
            ) : null}
            <div className="muted small">To remove a track, clear its clips and remove the highest track first. At least 3 video and 3 audio tracks stay.</div>
          </div>
        </Modal>
      ), document.body) : null}
    </div>
  );
}

function TimelineRow({ lane, project, zoom, currentLaneGhost, assetMap, onLanePointerDown, onLanePointerMove, onLanePointerUp, onLanePointerCancel, onHeadClick, renderClip, renderTitle }: {
  lane: LaneInfo; project: ReturnType<typeof useStore.getState>['current'] & {}; zoom: number; currentLaneGhost: GhostState | null;
  assetMap: Map<string, Asset>;
  onLanePointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onLanePointerMove: (e: React.PointerEvent<HTMLElement>) => void;
  onLanePointerUp: (e: React.PointerEvent<HTMLElement>) => void;
  onLanePointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
  onHeadClick: () => void;
  renderClip: (clip: Clip, laneKey: string) => React.ReactNode;
  renderTitle: (title: TitleLayer) => React.ReactNode;
}) {
  const track = lane.track;
  const trackClips = track ? project.clips.filter((c) => c.trackId === track.id) : [];
  const totalWidth = Math.max(480, (Math.max(project.duration, 10) + 8) * zoom);
  const ghostAsset = currentLaneGhost ? project.clips.find((c) => c.id === currentLaneGhost.clipId) : null;
  const gAsset = ghostAsset ? assetMap.get(ghostAsset.assetId) : undefined;
  return (
    <>
      <div
        className={`lane-head ${lane.type} ${track?.locked ? 'locked' : ''} ${track?.hidden ? 'hidden-track' : ''} ${track?.muted ? 'muted-track' : ''}`}
        onClick={lane.track ? onHeadClick : undefined}
        role={lane.track ? 'button' : undefined}
        aria-label={track ? `${lane.label} track settings` : 'Title lane'}
        title={track ? 'Tap for lock, hide and mute' : 'Title layers appear here'}
      >
        <span className="lane-name">{lane.label}</span>
        {track ? (
          <span className="lane-icons">
            {track.locked ? <Lock size={12} /> : lane.type === 'video' ? (track.hidden ? <EyeOff size={12} /> : <Eye size={12} />) : (track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />)}
          </span>
        ) : <Type size={13} />}
      </div>
      <div
        className={`lane lane-${lane.type} ${lane.type === 'title' ? '' : 'lane-clips'}`}
        style={{ width: totalWidth }}
        onPointerDown={onLanePointerDown}
        onPointerMove={onLanePointerMove}
        onPointerUp={onLanePointerUp}
        onPointerCancel={onLanePointerCancel}
        data-lane={lane.key}
      >
        {lane.type === 'title' && project.titles.map((t) => renderTitle(t))}
        {trackClips.map((c) => renderClip(c, lane.key))}
        {currentLaneGhost && ghostAsset ? (
          <div className={`clip-ghost ${ghostAsset.kind}`} style={{ left: currentLaneGhost.start * zoom, width: Math.max(8, currentLaneGhost.duration * zoom) }}>
            <span>{currentLaneGhost.type === 'move' ? `${ghostAsset.name} → ${currentLaneGhost.start.toFixed(2)}s` : `${currentLaneGhost.duration.toFixed(2)}s`}</span>
            {gAsset?.thumbnail ? <img src={gAsset.thumbnail} alt="" /> : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
