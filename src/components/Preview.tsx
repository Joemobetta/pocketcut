import { useCallback, useEffect, useRef, useState } from 'react';
import { Pipette, X } from 'lucide-react';
import { useStore } from '../store';
import { Compositor } from '../engine/compositor';
import { previewSize } from '../types';
import { clamp } from '../lib/defaults';

export function Preview() {
  const project = useStore((s) => s.current);
  const assets = useStore((s) => s.assets);
  const currentTime = useStore((s) => s.currentTime);
  const selectedTitleId = useStore((s) => s.selectedTitleId);
  const eyedropper = useStore((s) => s.eyedropper);
  const sheetOpen = useStore((s) => s.sheetOpen);
  const selectTitle = useStore((s) => s.selectTitle);
  const beginGesture = useStore((s) => s.beginGesture);
  const endGesture = useStore((s) => s.endGesture);
  const previewTitle = useStore((s) => s.previewTitle);
  const setEyedropper = useStore((s) => s.setEyedropper);
  const commit = useStore((s) => s.commit);
  const showToast = useStore((s) => s.showToast);
  const selectedClipId = useStore((s) => s.selectedClipId);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const compRef = useRef<Compositor | null>(null);
  const [ready, setReady] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [glError, setGlError] = useState<string | null>(null);
  const dirtyRef = useRef(false);
  const busyRef = useRef(false);
  const dragRef = useRef<{ id: string; startX: number; startY: number; nx: number; ny: number } | null>(null);

  const preview = project ? previewSize(project.aspect) : { width: 854, height: 480 };

  // Create the PixiJS compositor when the project aspect changes.
  useEffect(() => {
    if (!project || !canvasRef.current) return;
    let cancelled = false;
    setReady(false);
    setGlError(null);
    const canvas = canvasRef.current;
    Compositor.create({ canvas, width: preview.width, height: preview.height }).then((comp) => {
      if (cancelled) { comp.destroy(); return; }
      compRef.current = comp;
      setReady(true);
      requestAnimationFrame(() => pump());
    }).catch((err) => {
      console.error('compositor init failed', err);
      setGlError('The preview could not start WebGL. Close other tabs and reload.');
    });
    return () => {
      cancelled = true;
      setReady(false);
      compRef.current?.destroy();
      compRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.aspect]);

  // Track the stage size so the canvas keeps the project aspect ratio.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const availW = Math.max(40, rect.width - 16);
      const availH = Math.max(40, rect.height - 12);
      const scale = Math.min(availW / preview.width, availH / preview.height);
      setBox({ w: Math.max(40, Math.floor(preview.width * scale)), h: Math.max(40, Math.floor(preview.height * scale)) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('orientationchange', update);
    return () => { ro.disconnect(); window.removeEventListener('orientationchange', update); };
  }, [preview.width, preview.height, sheetOpen]);

  const pump = useCallback(async () => {
    if (busyRef.current) return;
    const comp = compRef.current;
    if (!comp) return;
    busyRef.current = true;
    try {
      while (dirtyRef.current) {
        dirtyRef.current = false;
        const s = useStore.getState();
        if (!s.current || compRef.current !== comp) break;
        await comp.renderAt(s.current, s.assets, s.currentTime, s.selectedTitleId, true);
      }
    } catch (err) {
      console.error('preview render failed', err);
    } finally {
      busyRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    dirtyRef.current = true;
    void pump();
  }, [ready, project, assets, currentTime, selectedTitleId, pump]);

  const toNorm = (clientX: number, clientY: number) => {
    const boxEl = canvasRef.current?.parentElement;
    if (!boxEl) return { nx: 0, ny: 0 };
    const r = boxEl.getBoundingClientRect();
    return { nx: clamp((clientX - r.left) / r.width, 0, 1), ny: clamp((clientY - r.top) / r.height, 0, 1) };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = useStore.getState();
    const comp = compRef.current;
    if (!s.current || !comp) return;
    const { nx, ny } = toNorm(e.clientX, e.clientY);
    if (s.eyedropper) {
      const rgb = comp.sampleColor(nx, ny);
      if (rgb && s.selectedClipId) {
        const clip = s.current.clips.find((c) => c.id === s.selectedClipId);
        if (clip) {
          commit('Pick key colour', (d) => {
            const c = d.clips.find((x) => x.id === s.selectedClipId);
            if (c) { c.effects.chromaEnabled = true; c.effects.chromaColor = rgb; }
          });
          showToast(`Key colour set to RGB ${rgb.join(', ')}.`, 'success');
        }
      } else if (!s.selectedClipId) {
        showToast('Select a video clip first, then pick its key colour.', 'info');
      }
      setEyedropper(false);
      return;
    }
    const hit = comp.hitTestTitle(nx, ny);
    if (hit) {
      const title = s.current.titles.find((t) => t.id === hit);
      if (title) {
        if (s.selectedTitleId !== hit) selectTitle(hit, true);
        beginGesture();
        dragRef.current = { id: hit, startX: title.x, startY: title.y, nx, ny };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    } else if (s.selectedTitleId) {
      selectTitle(null);
    } else if (!s.selectedClipId) {
      showToast('Tap a clip on the timeline to edit it. Tap the Add title button to make a title you can drag here.', 'info');
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const { nx, ny } = toNorm(e.clientX, e.clientY);
    // Use the canvas box size for a natural drag: one full box width moves x by 1.
    const dx = nx - drag.nx;
    const dy = ny - drag.ny;
    previewTitle(drag.id, { x: clamp(drag.startX + dx, 0, 1), y: clamp(drag.startY + dy, 0, 1) });
  };

  const finishDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    endGesture();
  };

  const activeTitle = project?.titles.find((t) => t.id === selectedTitleId && currentTime >= t.start && currentTime < t.end);
  const selectedClip = project?.clips.find((c) => c.id === selectedClipId);

  return (
    <div className="preview" ref={stageRef}>
      <div className="canvas-box" style={{ width: box.w || undefined, height: box.h || undefined }}>
        {glError ? (
          <div className="preview-error">{glError}</div>
        ) : (
          <canvas
            ref={canvasRef}
            className={`preview-canvas ${eyedropper ? 'eyedropper' : ''}`}
            aria-label="Video preview"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
          />
        )}
        {eyedropper ? (
          <div className="eyedropper-bar">
            <Pipette size={16} /><span>Tap the green or blue background to pick the key colour</span>
            <button type="button" className="mini-btn" onClick={() => setEyedropper(false)}><X size={14} /> Cancel</button>
          </div>
        ) : null}
        {!eyedropper && !project?.clips.length && !project?.titles.length ? (
          <div className="preview-empty">No clips yet. Open Media to add video or photos.</div>
        ) : null}
        {activeTitle ? <div className="preview-tag">Drag to move title</div> : null}
        {selectedClip && !activeTitle ? <div className="preview-tag subtle">{selectedClip.effects.chromaEnabled ? 'Key colour: pick with the button in FX' : `${selectedClip.name}`}</div> : null}
      </div>
    </div>
  );
}
