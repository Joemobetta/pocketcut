import { useEffect, useRef, useState } from 'react';
import type { Asset, Clip } from '../types';
import { getWaveformPeaks } from '../lib/audio';

/** Draw a waveform for the clip's source range, scaled to the clip's current timeline width. */
export function Waveform({ clip, asset, widthPx, height = 34 }: { clip: Clip; asset: Asset | undefined; widthPx: number; height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);

  useEffect(() => {
    let alive = true;
    if (!asset || asset.kind === 'image') { setPeaks(null); return; }
    getWaveformPeaks(asset).then((p) => { if (alive) setPeaks(p); });
    return () => { alive = false; };
  }, [asset]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = Math.max(8, Math.min(2400, Math.round(widthPx * 2)));
    const h = Math.max(8, Math.round(height * 2));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(205, 250, 245, 0.92)';
    const mid = h / 2;
    if (!peaks || peaks.length === 0 || !asset) {
      // No decoded audio yet: draw a thin baseline.
      ctx.fillRect(0, mid - 1, w, 2);
      return;
    }
    const clipSourceDur = Math.max(0.01, clip.duration * clip.speed);
    const srcStart = Math.min(Math.max(0, clip.reversed ? clip.mediaIn : clip.mediaIn), asset.duration);
    const total = asset.duration || 1;
    const count = Math.max(8, Math.floor(w / 3));
    const step = clip.reversed ? -1 : 1;
    for (let i = 0; i < count; i++) {
      const local = i / (count - 1);
      const srcTime = clip.mediaIn + (clip.reversed ? (clip.duration - local * clip.duration) * clip.speed : local * clip.duration * clip.speed);
      const peakIdx = Math.min(peaks.length - 1, Math.max(0, Math.floor((srcTime / total) * peaks.length)));
      const p = Math.min(1, Math.max(0, peaks[peakIdx] ?? 0));
      const barH = Math.max(2, p * (h - 4));
      ctx.fillRect(i * 3, mid - barH / 2, 2, barH);
    }
    void srcStart; void clipSourceDur; void step;
  }, [peaks, widthPx, height, clip.mediaIn, clip.duration, clip.speed, clip.reversed, asset]);

  return <canvas ref={canvasRef} className="waveform" style={{ height }} aria-hidden="true" />;
}
