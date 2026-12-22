import { useEffect, useState } from 'react';
import {
  Blend, ChevronLeft, Diamond, FolderOpen, Gauge, Palette, Pause, Play, Redo2, SlidersHorizontal, StepBack, StepForward, Type, Undo2, Upload, Volume2, Wand2,
} from 'lucide-react';
import { useStore, type ToolId } from '../store';
import { formatTime } from '../lib/defaults';
import { requestPersistentStorage } from '../db';
import { TimelineAudioPlayer } from '../lib/audio';
import { Preview } from './Preview';
import { Timeline } from './Timeline';
import { InspectorSheet } from './InspectorSheet';
import { ExportModal } from './ExportModal';
import { IconBtn, Modal } from './ui';

const timelinePlayer = new TimelineAudioPlayer();

const TOOLS: { id: ToolId; label: string; icon: React.ReactNode }[] = [
  { id: 'media', label: 'Media', icon: <FolderOpen size={22} /> },
  { id: 'clip', label: 'Clip', icon: <SlidersHorizontal size={22} /> },
  { id: 'transition', label: 'Trans', icon: <Blend size={22} /> },
  { id: 'title', label: 'Title', icon: <Type size={22} /> },
  { id: 'color', label: 'Colour', icon: <Palette size={22} /> },
  { id: 'effects', label: 'FX', icon: <Wand2 size={22} /> },
  { id: 'keyframe', label: 'Key', icon: <Diamond size={21} /> },
  { id: 'audio', label: 'Audio', icon: <Volume2 size={22} /> },
  { id: 'speed', label: 'Speed', icon: <Gauge size={22} /> },
];

export function Editor() {
  const project = useStore((s) => s.current);
  const screen = useStore((s) => s.screen);
  const past = useStore((s) => s.past);
  const future = useStore((s) => s.future);
  const saving = useStore((s) => s.saving);
  const savedAt = useStore((s) => s.savedAt);
  const saveError = useStore((s) => s.saveError);
  const playing = useStore((s) => s.playing);
  const currentTime = useStore((s) => s.currentTime);
  const tool = useStore((s) => s.tool);
  const sheetOpen = useStore((s) => s.sheetOpen);
  const exportOpen = useStore((s) => s.exportOpen);

  const closeProject = useStore((s) => s.closeProject);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const setPlaying = useStore((s) => s.setPlaying);
  const setCurrentTime = useStore((s) => s.setCurrentTime);
  const setTool = useStore((s) => s.setTool);
  const setSheetOpen = useStore((s) => s.setSheetOpen);
  const setExportOpen = useStore((s) => s.setExportOpen);
  const renameProject = useStore((s) => s.renameProject);
  const showToast = useStore((s) => s.showToast);
  const endGesture = useStore((s) => s.endGesture);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');

  // Ask the browser to keep project data even when storage gets tight.
  useEffect(() => { void requestPersistentStorage(); }, []);

  // Finish slider/title/text gestures when the finger or pointer lifts anywhere.
  useEffect(() => {
    const done = () => { if (useStore.getState().gestureBase) endGesture(); };
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
    window.addEventListener('blur', done);
    return () => {
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      window.removeEventListener('blur', done);
    };
  }, [endGesture]);

  // One playback clock drives picture and sound. The Web Audio clock is the master; a timer is the fallback.
  useEffect(() => {
    if (!playing) { timelinePlayer.stop(); return; }
    const s = useStore.getState();
    if (!s.current) { setPlaying(false); return; }
    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;
    const duration = s.current.duration;
    let startAt = s.currentTime;
    if (duration <= 0.01) { setPlaying(false); return; }
    if (startAt >= duration - 1 / s.current.fps) startAt = 0;
    if (startAt !== s.currentTime) s.setCurrentTime(startAt);

    const runFallback = () => {
      if (fallbackTimer !== null || cancelled) return;
      const t0 = performance.now();
      fallbackTimer = setInterval(() => {
        if (cancelled) return;
        const st = useStore.getState();
        const t = startAt + (performance.now() - t0) / 1000;
        const end = st.current?.duration ?? 0;
        if (t >= end) {
          st.setCurrentTime(end);
          st.setPlaying(false);
        } else {
          st.setCurrentTime(t);
        }
      }, 33);
    };

    timelinePlayer.start(
      s.current, s.assets, startAt,
      (t) => { if (!cancelled) useStore.getState().setCurrentTime(t); },
      () => { if (!cancelled) useStore.getState().setPlaying(false); },
    ).then((ok) => { if (!ok && !cancelled) runFallback(); }).catch((err) => {
      console.warn('audio clock failed, using timer', err);
      if (!cancelled) runFallback();
    });

    return () => {
      cancelled = true;
      timelinePlayer.stop();
      if (fallbackTimer !== null) clearInterval(fallbackTimer);
    };
    // Only restart when play/pause changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // Stop playback when leaving the editor.
  useEffect(() => () => { timelinePlayer.stop(); }, []);

  if (!project || screen !== 'editor') return null;

  const fps = project.fps;
  const stepFrame = (delta: number) => {
    setPlaying(false);
    const frame = Math.round(useStore.getState().currentTime * fps) + delta;
    setCurrentTime(Math.max(0, frame) / fps);
  };
  const togglePlay = () => {
    if (project.duration <= 0.01) { showToast('Add a clip or a title before you play.', 'info'); return; }
    if (playing) { setPlaying(false); return; }
    const atEnd = currentTime >= project.duration - 0.5 / fps;
    if (atEnd) setCurrentTime(0);
    setPlaying(true);
  };
  const onTool = (id: ToolId) => {
    if (sheetOpen && tool === id) setSheetOpen(false);
    else setTool(id, true);
  };
  const savedLabel = saveError ? 'Save failed' : saving ? 'Saving…' : savedAt ? 'Saved on this phone' : 'Autosave on';

  return (
    <div className={`editor ${sheetOpen ? 'sheet-open' : ''}`}>
      <header className="topbar">
        <button type="button" className="topbar-back" onClick={() => { void closeProject(); }} aria-label="Back to projects"><ChevronLeft size={26} /></button>
        <button type="button" className="topbar-title" onClick={() => { setRenameValue(project.name); setRenameOpen(true); }} title="Tap to rename the project">
          <span className="topbar-name">{project.name}</span>
          <span className={`topbar-saved ${saveError ? 'error' : ''}`}>{savedLabel}</span>
        </button>
        <div className="topbar-actions">
          <IconBtn label="Undo" onClick={undo} disabled={past.length === 0}><Undo2 size={21} /></IconBtn>
          <IconBtn label="Redo" onClick={redo} disabled={future.length === 0}><Redo2 size={21} /></IconBtn>
          <button type="button" className="export-btn" onClick={() => setExportOpen(true)} data-testid="open-export"><Upload size={18} /><span>Export</span></button>
        </div>
      </header>

      <Preview />

      <div className="transport">
        <button type="button" className="transport-btn" onClick={() => stepFrame(-1)} aria-label="Step back one frame"><StepBack size={24} /></button>
        <button type="button" className="transport-play" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} data-testid="play-btn">
          {playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}
        </button>
        <button type="button" className="transport-btn" onClick={() => stepFrame(1)} aria-label="Step forward one frame"><StepForward size={24} /></button>
        <div className="timecode">
          <span className="tc-now" data-testid="timecode">{formatTime(currentTime, fps)}</span>
          <span className="tc-total">/ {formatTime(project.duration, fps)}</span>
        </div>
      </div>

      <nav className="toolrail" aria-label="Editing tools">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" className={`tool-btn ${sheetOpen && tool === t.id ? 'active' : ''}`} onClick={() => onTool(t.id)} aria-pressed={sheetOpen && tool === t.id} data-testid={`tool-${t.id}`}>
            {t.icon}<span>{t.label}</span>
          </button>
        ))}
      </nav>

      <div className={`sheet-host ${sheetOpen ? 'open' : ''}`}>
        {sheetOpen ? <InspectorSheet /> : null}
      </div>

      <div className="timeline-wrap">
        <Timeline />
      </div>

      {exportOpen ? <ExportModal /> : null}

      {renameOpen ? (
        <Modal title="Rename project" onClose={() => setRenameOpen(false)}>
          <label className="field-block">
            <span className="field-label">Project name</span>
            <input className="text-input" type="text" value={renameValue} maxLength={60} autoFocus onChange={(e) => setRenameValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { void renameProject(project.id, renameValue); setRenameOpen(false); } }} aria-label="Project name" />
          </label>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => setRenameOpen(false)}>Cancel</button>
            <button type="button" className="btn primary" onClick={() => { void renameProject(project.id, renameValue); setRenameOpen(false); }}>Save name</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
