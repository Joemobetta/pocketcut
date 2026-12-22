import {
  AudioBufferSource, BufferTarget, Mp4OutputFormat, Output, StreamTarget, VideoSample, VideoSampleSource, WebMOutputFormat,
  canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import type { Asset, ExportCapabilities, ExportFormat, ExportResult, Project, QualityKey, ResolutionKey } from '../types';
import { outputSize, RESOLUTION_LABEL } from '../types';
import { Compositor } from './compositor';
import { getCachedAudioBuffer, MIX_RATE, mixAudioBlock, preloadProjectAudio } from '../lib/audio';

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function probeExportCapabilities(): Promise<ExportCapabilities> {
  const base: ExportCapabilities = {
    webCodecs: false, mp4Supported: false, mp4Reason: '', webmSupported: false, webmReason: '',
    h264Codec: 'avc', aacCodec: 'aac', webmVideoCodec: null, webmAudioCodec: null, checkedAt: Date.now(),
  };
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    base.mp4Reason = 'This browser has no WebCodecs encoder. Use a current Android Chrome.';
    base.webmReason = 'This browser has no WebCodecs encoder. Use a current Android Chrome.';
    return base;
  }
  base.webCodecs = true;
  const safe = async (fn: () => Promise<boolean>): Promise<{ ok: boolean; err?: string }> => {
    try { return { ok: await fn() }; } catch (err) { return { ok: false, err: errorText(err) }; }
  };
  const [h264, aac, vp9, vp8, opus] = await Promise.all([
    safe(() => canEncodeVideo('avc', { width: 1280, height: 720, bitrate: 4_000_000, frameRate: 30 })),
    safe(() => canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: MIX_RATE, bitrate: 160_000 })),
    safe(() => canEncodeVideo('vp9', { width: 1280, height: 720, bitrate: 3_000_000, frameRate: 30 })),
    safe(() => canEncodeVideo('vp8', { width: 1280, height: 720, bitrate: 3_000_000, frameRate: 30 })),
    safe(() => canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: MIX_RATE, bitrate: 128_000 })),
  ]);
  base.h264Codec = 'avc';
  base.aacCodec = 'aac';
  if (h264.ok && aac.ok) {
    base.mp4Supported = true;
    base.mp4Reason = 'H.264 video and AAC audio encoders are ready.';
  } else {
    const missing: string[] = [];
    if (!h264.ok) missing.push(`H.264 video${h264.err ? ` (${h264.err})` : ''}`);
    if (!aac.ok) missing.push(`AAC audio${aac.err ? ` (${aac.err})` : ''}`);
    base.mp4Reason = `MP4 needs H.264 and AAC. This phone browser did not offer: ${missing.join(' and ')}.`;
  }
  if (vp9.ok) base.webmVideoCodec = 'vp9';
  else if (vp8.ok) base.webmVideoCodec = 'vp8';
  if (opus.ok) base.webmAudioCodec = 'opus';
  if (base.webmVideoCodec && opus.ok) {
    base.webmSupported = true;
    base.webmReason = `${base.webmVideoCodec === 'vp9' ? 'VP9' : 'VP8'} video and Opus audio encoders are ready.`;
  } else {
    const missing: string[] = [];
    if (!base.webmVideoCodec) missing.push('VP9 or VP8 video');
    if (!opus.ok) missing.push('Opus audio');
    base.webmReason = `WebM needs VP9/VP8 and Opus. This phone browser did not offer: ${missing.join(' and ')}.`;
  }
  return base;
}

const VIDEO_BITRATES: Record<ResolutionKey, Record<QualityKey, number>> = {
  480: { low: 1_200_000, medium: 2_200_000, high: 3_500_000 },
  720: { low: 2_500_000, medium: 4_500_000, high: 7_000_000 },
  1080: { low: 5_000_000, medium: 8_500_000, high: 13_000_000 },
};
const AUDIO_BITRATES: Record<QualityKey, number> = { low: 128_000, medium: 160_000, high: 192_000 };

export interface ExportOptions {
  project: Project;
  assets: Asset[];
  resolution: ResolutionKey;
  quality: QualityKey;
  format: ExportFormat;
  capabilities: ExportCapabilities;
  signal?: AbortSignal;
  onProgress?: (percent: number, phase: string) => void;
}

export interface ExportOutput extends ExportResult {
  blob: Blob;
}

function sanitizeName(name: string): string {
  return (name || 'pocketcut').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_').slice(0, 48) || 'pocketcut';
}

function abortError(): DOMException {
  return new DOMException('Export cancelled.', 'AbortError');
}

async function yieldToUi(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

interface TargetBundle {
  target: StreamTarget | BufferTarget;
  finish: () => Promise<Blob>;
  abort: () => Promise<void>;
}

async function makeTarget(fileName: string, mimeType: string): Promise<TargetBundle> {
  // Prefer the origin private file system so long exports do not fill memory.
  try {
    if (navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('exports', { create: true });
      const handle = await dir.getFileHandle(fileName, { create: true });
      const writable = await (handle as any).createWritable();
      const stream = new WritableStream<{ position: number; data: Uint8Array }>({
        write: async (chunk) => { await writable.write({ type: 'write', position: chunk.position, data: chunk.data }); },
        close: async () => { await writable.close(); },
        abort: async () => { try { await writable.abort(); } catch { /* ignore */ } },
      });
      const target = new StreamTarget(stream, { chunked: true, chunkSize: 4 * 1024 * 1024 });
      return {
        target,
        finish: async () => handle.getFile(),
        abort: async () => { try { await writable.abort(); } catch { /* ignore */ } },
      };
    }
  } catch (err) {
    console.warn('OPFS export target not available, falling back to memory', err);
  }
  const bufferTarget = new BufferTarget();
  return {
    target: bufferTarget,
    finish: async () => new Blob([bufferTarget.buffer ?? new ArrayBuffer(0)], { type: mimeType }),
    abort: async () => { /* nothing to release */ },
  };
}

export async function exportProject(options: ExportOptions): Promise<ExportOutput> {
  const { project, assets, resolution, quality, format, capabilities, signal, onProgress } = options;
  const report = (p: number, phase: string) => onProgress?.(Math.max(0, Math.min(100, p)), phase);
  if (project.duration <= 0.01) throw new Error('Add a clip or a title to the timeline before export.');
  if (format === 'mp4' && !capabilities.mp4Supported) throw new Error(capabilities.mp4Reason || 'MP4 export is not available on this browser.');
  if (format === 'webm' && !capabilities.webmSupported) throw new Error(capabilities.webmReason || 'WebM export is not available on this browser.');

  const { width, height } = outputSize(project.aspect, resolution);
  const fps = project.fps;
  const totalFrames = Math.max(1, Math.round(project.duration * fps));
  const exportDuration = totalFrames / fps;
  const videoCodec = format === 'mp4' ? 'avc' : capabilities.webmVideoCodec!;
  const audioCodec = format === 'mp4' ? 'aac' : 'opus';
  const videoBitrate = Math.round(VIDEO_BITRATES[resolution][quality] * (fps > 30 ? 1.35 : 1) * (videoCodec === 'vp9' || videoCodec === 'vp8' ? 0.85 : 1));
  const audioBitrate = AUDIO_BITRATES[quality];
  const ext = format === 'mp4' ? 'mp4' : 'webm';
  const mimeType = format === 'mp4' ? 'video/mp4' : 'video/webm';
  const fileName = `${sanitizeName(project.name)}_${RESOLUTION_LABEL[resolution]}_${format}.${ext}`;

  report(0, 'Preparing canvas and audio…');
  const canvas = document.createElement('canvas');
  const compositor = await Compositor.create({ canvas, width, height });
  let targetBundle: TargetBundle | null = null;
  let output: Output | null = null;
  let cancelled = false;
  const checkAbort = () => {
    if (signal?.aborted) { cancelled = true; throw abortError(); }
  };
  const onAbort = () => { cancelled = true; };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    checkAbort();
    await preloadProjectAudio(project, assets);
    checkAbort();
    targetBundle = await makeTarget(fileName, mimeType);
    const outputFormat = format === 'mp4' ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat();
    output = new Output({ format: outputFormat, target: targetBundle.target } as any);
    const videoSource = new VideoSampleSource({ codec: videoCodec as 'avc' | 'vp9' | 'vp8', bitrate: videoBitrate, keyFrameInterval: 2 });
    const audioSource = new AudioBufferSource({ codec: audioCodec as 'aac' | 'opus', bitrate: audioBitrate });
    output.addVideoTrack(videoSource, { frameRate: fps });
    output.addAudioTrack(audioSource);
    await output.start();

    const audioBuffers = new Map<string, AudioBuffer>();
    const makeAudioBuffer = (block: { left: Float32Array; right: Float32Array }): AudioBuffer => {
      const buf = new AudioBuffer({ length: block.left.length, numberOfChannels: 2, sampleRate: MIX_RATE });
      buf.copyToChannel(block.left as Float32Array<ArrayBuffer>, 0);
      buf.copyToChannel(block.right as Float32Array<ArrayBuffer>, 1);
      return buf;
    };
    void audioBuffers;

    let audioDone = 0;
    const mixRate = MIX_RATE;
    const addAudioUntil = async (targetTime: number) => {
      while (audioDone < targetTime - 1e-6) {
        checkAbort();
        const dur = Math.min(1, exportDuration - audioDone);
        if (dur <= 1e-5) break;
        // Use the same decoded buffers that were loaded at this context rate.
        const mixed = mixAudioBlock(project, audioDone, dur, mixRate);
        await audioSource.add(makeAudioBuffer(mixed));
        audioDone += dur;
      }
    };

    const audioWeight = 0.12;
    const videoWeight = 1 - audioWeight;
    let nextYield = performance.now();
    let lastReport = 0;

    for (let frame = 0; frame < totalFrames; frame++) {
      checkAbort();
      const t = frame / fps;
      if (frame % fps === 0) {
        await addAudioUntil(Math.min(exportDuration, t + 1));
        checkAbort();
      }
      await compositor.renderAt(project, assets, t, null, false);
      checkAbort();
      const sample = new VideoSample(canvas, { timestamp: t, duration: 1 / fps });
      try {
        await videoSource.add(sample, { keyFrame: frame % Math.max(1, Math.round(fps * 2)) === 0 });
      } finally {
        sample.close();
      }
      const p = videoWeight * ((frame + 1) / totalFrames) * 100 + audioWeight * ((Math.min(exportDuration, (frame + 1) / fps)) / exportDuration) * 100;
      const phase = `Rendering and encoding frame ${frame + 1} of ${totalFrames}`;
      if (p - lastReport >= 0.5 || frame === totalFrames - 1) { report(p, phase); lastReport = p; }
      const now = performance.now();
      if (now >= nextYield) { await yieldToUi(); nextYield = now + 24; }
    }
    await addAudioUntil(exportDuration);
    report(97, 'Finalizing the video file…');
    await output.finalize();
    const blob = await targetBundle.finish();
    report(100, 'Export complete');
    return {
      fileName, mimeType, blob, format, width, height, duration: exportDuration, size: blob.size,
    };
  } catch (err) {
    cancelled = cancelled || (err instanceof DOMException && err.name === 'AbortError');
    try { await output?.cancel(); } catch { /* ignore */ }
    try { await targetBundle?.abort(); } catch { /* ignore */ }
    if (cancelled) throw abortError();
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    compositor.destroy();
    try { if (cancelled) await targetBundle?.abort(); } catch { /* ignore */ }
  }
}

export function saveBlobToDownloads(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try { a.remove(); } catch { /* ignore */ }
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }, 60_000);
}
