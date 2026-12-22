import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import type { Asset, AssetKind } from '../types';
import { uid } from './defaults';
import { getMediaBlob } from '../db';

export interface MediaProbe {
  kind: AssetKind;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
}

const blobCache = new Map<string, Blob>();

export async function getBlobForAsset(asset: Pick<Asset, 'mediaId'>): Promise<Blob | undefined> {
  const cached = blobCache.get(asset.mediaId);
  if (cached) return cached;
  const blob = await getMediaBlob(asset.mediaId);
  if (blob) blobCache.set(asset.mediaId, blob);
  return blob;
}

export function cacheBlob(mediaId: string, blob: Blob): void {
  blobCache.set(mediaId, blob);
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') && !file.type.includes('svg');
}

export function isAudioFile(file: File): boolean {
  return file.type.startsWith('audio/');
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/');
}

function makeThumbCanvas(source: CanvasImageSource, sw: number, sh: number, dw = 320, dh = 180): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const scale = Math.min(dw / sw, dh / sh);
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function probeFile(file: File): Promise<MediaProbe> {
  if (isImageFile(file)) {
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(file);
    } catch {
      throw new Error('This photo format cannot be read by this browser.');
    }
    const probe: MediaProbe = { kind: 'image', duration: 3, width: bmp.width, height: bmp.height, hasAudio: false, videoCodec: null, audioCodec: null };
    bmp.close();
    return probe;
  }
  if (!isVideoFile(file) && !isAudioFile(file)) {
    throw new Error('This file type is not a video, photo or audio file.');
  }
  let input: Input | null = null;
  try {
    input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    if (!(await input.canRead())) throw new Error('The browser cannot read this file container.');
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    if (video) {
      const canVideo = await video.canDecode();
      if (!canVideo) {
        const codec = await video.getCodec();
        throw new Error(`This phone decoder cannot open the video (${codec ?? 'unknown codec'}). HEVC clips need a phone decoder that Chrome can use. Try an H.264 clip or set the camera to H.264.`);
      }
      const width = await video.getDisplayWidth();
      const height = await video.getDisplayHeight();
      let hasAudio = false;
      let audioCodec: string | null = null;
      if (audio) {
        hasAudio = await audio.canDecode();
        audioCodec = await audio.getCodec();
      }
      return { kind: 'video', duration: Math.max(0.05, duration), width, height, hasAudio, videoCodec: await video.getCodec(), audioCodec };
    }
    if (audio) {
      if (!(await audio.canDecode())) throw new Error('This phone decoder cannot open the audio in this file.');
      return { kind: 'audio', duration: Math.max(0.05, duration), width: 0, height: 0, hasAudio: true, videoCodec: null, audioCodec: await audio.getCodec() };
    }
    throw new Error('No video or audio track was found.');
  } finally {
    try { input?.dispose(); } catch { /* ignore */ }
  }
}

export async function makeThumbnail(file: File, probe: MediaProbe): Promise<string | undefined> {
  try {
    let dataUrl: string | undefined;
    if (probe.kind === 'image') {
      const bmp = await createImageBitmap(file);
      dataUrl = makeThumbCanvas(bmp, bmp.width, bmp.height).toDataURL('image/jpeg', 0.72);
      bmp.close();
      return dataUrl;
    }
    if (probe.kind === 'video') {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track) return undefined;
        const sink = new VideoSampleSink(track);
        const at = Math.min(Math.max(0.05, probe.duration * 0.15), 1.2);
        let sample = await sink.getSample(at);
        if (!sample) sample = await sink.getSample(0);
        if (sample) {
          const canvas = document.createElement('canvas');
          const w = probe.width || 320;
          const h = probe.height || 180;
          const scale = Math.min(320 / w, 180 / h);
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = '#111';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          sample.draw(ctx, 0, 0, canvas.width, canvas.height);
          sample.close();
          dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        }
      } finally {
        input.dispose();
      }
    }
    return dataUrl;
  } catch (err) {
    console.warn('thumbnail failed', err);
    return undefined;
  }
}

export interface ImportOutcome {
  asset?: Asset;
  error?: string;
  fileName: string;
}

export async function importOneFile(file: File, projectId: string): Promise<ImportOutcome> {
  try {
    const probe = await probeFile(file);
    const thumbnail = await makeThumbnail(file, probe);
    const mediaId = uid('media');
    const asset: Asset = {
      id: uid('asset'), projectId, mediaId,
      name: file.name.replace(/\.[^.]+$/, '') || 'Clip',
      kind: probe.kind, mime: file.type || 'application/octet-stream', size: file.size,
      duration: probe.kind === 'image' ? 3 : probe.duration, width: probe.width, height: probe.height,
      hasAudio: probe.hasAudio, thumbnail, createdAt: Date.now(),
    };
    cacheBlob(mediaId, file);
    return { asset, fileName: file.name };
  } catch (err) {
    return { fileName: file.name, error: err instanceof Error ? err.message : 'Could not import this file.' };
  }
}
