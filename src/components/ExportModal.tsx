import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Download, Film, Loader2, XCircle } from 'lucide-react';
import { useStore } from '../store';
import { exportProject, probeExportCapabilities, saveBlobToDownloads, type ExportOutput } from '../engine/export';
import { formatBytes, formatDuration } from '../lib/defaults';
import { outputSize, RESOLUTION_LABEL, type ExportCapabilities, type ExportFormat, type QualityKey, type ResolutionKey } from '../types';

export function ExportModal() {
  const project = useStore((s) => s.current)!;
  const assets = useStore((s) => s.assets);
  const setExportOpen = useStore((s) => s.setExportOpen);
  const showToast = useStore((s) => s.showToast);
  const [caps, setCaps] = useState<ExportCapabilities | null>(null);
  const [capError, setCapError] = useState<string | null>(null);
  const [format, setFormat] = useState<ExportFormat | null>(null);
  const [res, setRes] = useState<ResolutionKey>(720);
  const [quality, setQuality] = useState<QualityKey>('medium');
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportOutput | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const wakeRef = useRef<{ release?: () => Promise<void> } | null>(null);

  useEffect(() => {
    let alive = true;
    probeExportCapabilities().then((c) => {
      if (!alive) return;
      setCaps(c);
      // Default to MP4 when the phone supports H.264 + AAC. Otherwise use the WebM fallback.
      if (c.mp4Supported) setFormat('mp4');
      else if (c.webmSupported) setFormat('webm');
      else setFormat(null);
    }).catch((err) => {
      if (alive) setCapError(err instanceof Error ? err.message : 'Could not check the encoder support.');
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    return () => {
      // If the dialog is removed mid-export, cancel the work.
      abortRef.current?.abort();
      void wakeRef.current?.release?.().catch(() => undefined);
    };
  }, []);

  const releaseWake = async () => {
    try { await wakeRef.current?.release?.(); } catch { /* ignore */ }
    wakeRef.current = null;
  };

  const close = () => {
    if (exporting) return;
    setExportOpen(false);
  };

  const cancel = () => {
    abortRef.current?.abort();
  };

  const start = async () => {
    if (!caps || !format || exporting) return;
    setError(null);
    setCancelled(false);
    setResult(null);
    setProgress(0);
    setPhase('Starting…');
    setExporting(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if ((navigator as any).wakeLock?.request) {
        try { wakeRef.current = await (navigator as any).wakeLock.request('screen'); } catch { wakeRef.current = null; }
      }
    } catch { /* screen wake lock is optional */ }
    try {
      const out = await exportProject({
        project, assets, resolution: res, quality, format, capabilities: caps, signal: controller.signal,
        onProgress: (p, text) => { setProgress(p); setPhase(text); },
      });
      setResult(out);
      saveBlobToDownloads(out.blob, out.fileName);
      showToast(`${out.fileName} is ready in Downloads.`, 'success');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setCancelled(true);
      } else {
        console.error('export failed', err);
        setError(err instanceof Error ? err.message : 'The export failed for an unknown reason.');
      }
    } finally {
      abortRef.current = null;
      await releaseWake();
      setExporting(false);
    }
  };

  const dims = outputSize(project.aspect, res);
  const anySupported = !!caps && (caps.mp4Supported || caps.webmSupported);
  const noMedia = project.clips.length === 0 && project.titles.length === 0;

  return (
    <div className="modal-backdrop" role="presentation" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal export-modal" role="dialog" aria-modal="true" aria-label="Export video">
        <div className="modal-head">
          <h2>Export video</h2>
          <button type="button" className="sheet-close" onClick={close} disabled={exporting} aria-label="Close export"><ChevronDown size={24} /></button>
        </div>
        <div className="modal-body export-body">
          {/* Step 1: what this phone can encode */}
          <section>
            <h3 className="section-title">1 · What this phone supports</h3>
            {capError ? <div className="error-box">{capError}</div> : !caps ? (
              <div className="cap-loading"><Loader2 size={18} className="spin" /> Checking the video and audio encoders in this browser…</div>
            ) : (
              <div className="cap-list" data-testid="capabilities">
                <div className={`cap-card ${caps.mp4Supported ? 'ok' : 'no'}`}>
                  <div className="cap-head">
                    {caps.mp4Supported ? <CheckCircle2 size={20} /> : <XCircle size={20} />}
                    <strong>MP4</strong><span className="cap-sub">H.264 video + AAC audio</span>
                    <span className="cap-badge">{caps.mp4Supported ? 'Supported' : 'Not available'}</span>
                  </div>
                  <div className="cap-reason">{caps.mp4Reason}</div>
                </div>
                <div className={`cap-card ${caps.webmSupported ? 'ok' : 'no'}`}>
                  <div className="cap-head">
                    {caps.webmSupported ? <CheckCircle2 size={20} /> : <XCircle size={20} />}
                    <strong>WebM</strong><span className="cap-sub">{caps.webmVideoCodec === 'vp8' ? 'VP8' : 'VP9'} video + Opus audio</span>
                    <span className="cap-badge">{caps.webmSupported ? 'Supported' : 'Not available'}</span>
                  </div>
                  <div className="cap-reason">{caps.webmReason}</div>
                </div>
                <div className={`path-banner ${caps.mp4Supported ? 'ok' : caps.webmSupported ? 'fallback' : 'no'}`} data-testid="export-path">
                  {caps.mp4Supported
                    ? 'Export path: MP4 with H.264 video and AAC audio. This is the default.'
                    : caps.webmSupported
                      ? 'Export path: WebM fallback with ' + (caps.webmVideoCodec === 'vp8' ? 'VP8' : 'VP9') + ' video and Opus audio. MP4 is not available in this browser.'
                      : 'No usable WebCodecs encoder was found. Export is disabled. Use a current Android Chrome.'}
                </div>
              </div>
            )}
          </section>

          {/* Step 2: settings */}
          <section className={exporting ? 'disabled-section' : ''}>
            <h3 className="section-title">2 · Format, size and quality</h3>
            <div className="field-label">Format</div>
            <div className="segmented" role="group" aria-label="Export format">
              <button type="button" className={`seg-btn ${format === 'mp4' ? 'active' : ''}`} disabled={!caps?.mp4Supported || exporting} onClick={() => setFormat('mp4')}>MP4 · H.264 + AAC</button>
              <button type="button" className={`seg-btn ${format === 'webm' ? 'active' : ''}`} disabled={!caps?.webmSupported || exporting} onClick={() => setFormat('webm')}>WebM fallback</button>
            </div>
            <div className="field-label">Resolution</div>
            <div className="segmented" role="group" aria-label="Export resolution">
              {([480, 720, 1080] as ResolutionKey[]).map((r) => (
                <button key={r} type="button" className={`seg-btn ${res === r ? 'active' : ''}`} disabled={exporting} onClick={() => setRes(r)}>
                  {RESOLUTION_LABEL[r]}{r === 720 ? ' · default' : ''}
                </button>
              ))}
            </div>
            <div className="export-dims">{dims.width} × {dims.height} px · {project.fps} fps · {formatDuration(project.duration)} · short side {RESOLUTION_LABEL[res]}</div>
            <div className="field-label">Quality</div>
            <div className="segmented" role="group" aria-label="Export quality">
              {(['low', 'medium', 'high'] as QualityKey[]).map((q) => (
                <button key={q} type="button" className={`seg-btn ${quality === q ? 'active' : ''}`} disabled={exporting} onClick={() => setQuality(q)}>
                  {q === 'low' ? 'Low' : q === 'medium' ? 'Medium' : 'High'}
                </button>
              ))}
            </div>
            <div className="field-hint">
              Higher quality gives a larger file. 480p is quick. 720p is a good balance. 1080p looks best, but it takes longer on a phone. The preview uses a small canvas; export draws every frame at the size above.
            </div>
          </section>

          {noMedia ? <div className="error-box">The timeline is empty. Add a clip or a title first.</div> : null}

          {result ? (
            <section className="export-result" data-testid="export-result">
              <div className="result-head"><Film size={22} /><strong>Export ready</strong></div>
              <div className="result-file">{result.fileName}</div>
              <div className="result-meta">{result.width} × {result.height} · {formatDuration(result.duration)} · {formatBytes(result.size)} · {result.format === 'mp4' ? 'MP4 (H.264 + AAC)' : 'WebM'}</div>
              <div className="field-hint">The file was sent to your phone's Downloads folder. If it did not appear, tap Save again. Keep the tab open until the download finishes.</div>
              <button type="button" className="btn primary wide" onClick={() => saveBlobToDownloads(result.blob, result.fileName)}><Download size={18} /> Save file again</button>
            </section>
          ) : null}

          {cancelled && !exporting ? <div className="soft-box">Export cancelled. Nothing was saved. You can change a setting and start again.</div> : null}
          {error ? <div className="error-box" role="alert" data-testid="export-error">{error}</div> : null}

          {exporting ? (
            <section className="export-progress" data-testid="export-progress">
              <div className="progress-head"><Loader2 size={18} className="spin" /><span>{phase}</span><strong>{Math.round(progress)}%</strong></div>
              <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><div className="progress-fill" style={{ width: `${Math.max(2, progress)}%` }} /></div>
              <div className="field-hint">Keep this tab open and the screen on. Chrome can stop work if the tab is hidden. PocketCut asks for a screen wake lock during export.</div>
              <button type="button" className="btn wide danger-text" onClick={cancel} data-testid="export-cancel">Cancel export</button>
            </section>
          ) : (
            <button type="button" className="btn primary xl wide" onClick={() => { void start(); }} disabled={!anySupported || !format || exporting || noMedia || !caps} data-testid="export-start">
              <Download size={22} /> {result ? 'Export again' : 'Start export'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
