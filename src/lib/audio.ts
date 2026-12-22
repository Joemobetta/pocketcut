import type { Asset, Clip, Project } from '../types';
import { findTrack } from './defaults';
import { getBlobForAsset } from './media';

export const MIX_RATE = 48000;

let audioCtx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!audioCtx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    try {
      audioCtx = new Ctor({ sampleRate: MIX_RATE, latencyHint: 'interactive' });
    } catch {
      audioCtx = new Ctor();
    }
  }
  return audioCtx;
}

const bufferCache = new Map<string, AudioBuffer | null>();
const loadingCache = new Map<string, Promise<AudioBuffer | null>>();
const peakCache = new Map<string, number[]>();
const peakLoading = new Map<string, Promise<number[]>>();

export async function loadAudioBuffer(asset: Asset): Promise<AudioBuffer | null> {
  if (bufferCache.has(asset.id)) return bufferCache.get(asset.id)!;
  if (loadingCache.has(asset.id)) return loadingCache.get(asset.id)!;
  const p = (async () => {
    try {
      const blob = await getBlobForAsset(asset);
      if (!blob) return null;
      const arr = await blob.arrayBuffer();
      const ctx = getAudioContext();
      const buf = await ctx.decodeAudioData(arr);
      bufferCache.set(asset.id, buf);
      return buf;
    } catch (err) {
      console.warn('audio decode failed for', asset.name, err);
      bufferCache.set(asset.id, null);
      return null;
    } finally {
      loadingCache.delete(asset.id);
    }
  })();
  loadingCache.set(asset.id, p);
  return p;
}

export function getCachedAudioBuffer(assetId: string): AudioBuffer | null {
  return bufferCache.get(assetId) ?? null;
}

export function invalidateAudioCache(assetId: string): void {
  bufferCache.delete(assetId);
  peakCache.delete(assetId);
}

export async function preloadProjectAudio(project: Project, assets: Asset[]): Promise<void> {
  const used = new Set<string>();
  for (const c of project.clips) {
    const a = assets.find((x) => x.id === c.assetId);
    if (a && a.kind !== 'image') used.add(a.id);
  }
  await Promise.all(assets.filter((a) => used.has(a.id)).map((a) => loadAudioBuffer(a)));
}

function computePeaksFromBuffer(buffer: AudioBuffer, buckets = 720): number[] {
  const peaks: number[] = new Array(buckets).fill(0);
  const channels = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length;
  if (len === 0) return peaks;
  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < buckets; i++) {
      const start = Math.floor((i / buckets) * len);
      const end = Math.max(start + 1, Math.floor(((i + 1) / buckets) * len));
      let peak = 0;
      const step = Math.max(1, Math.floor((end - start) / 64));
      for (let j = start; j < end; j += step) {
        const v = Math.abs(data[j]);
        if (v > peak) peak = v;
      }
      if (peak > peaks[i]) peaks[i] = peak;
    }
  }
  return peaks;
}

export async function getWaveformPeaks(asset: Asset): Promise<number[]> {
  const cached = peakCache.get(asset.id);
  if (cached) return cached;
  const pending = peakLoading.get(asset.id);
  if (pending) return pending;
  const p = (async () => {
    const buf = await loadAudioBuffer(asset);
    const peaks = buf ? computePeaksFromBuffer(buf) : [];
    peakCache.set(asset.id, peaks);
    peakLoading.delete(asset.id);
    return peaks;
  })();
  peakLoading.set(asset.id, p);
  return p;
}

// ---------- Biquad EQ (RBJ cookbook) ----------

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

function makeLowShelf(fs: number, f0: number, gainDb: number): Biquad {
  const A = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * f0) / fs;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = (sin / 2) * Math.sqrt(2);
  const sq = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 + (A - 1) * cos + sq;
  return {
    b0: (A * (A + 1 - (A - 1) * cos + sq)) / a0,
    b1: (2 * A * (A - 1 - (A + 1) * cos)) / a0,
    b2: (A * (A + 1 - (A - 1) * cos - sq)) / a0,
    a1: (-2 * (A - 1 + (A + 1) * cos)) / a0,
    a2: (A + 1 + (A - 1) * cos - sq) / a0,
  };
}

function makeHighShelf(fs: number, f0: number, gainDb: number): Biquad {
  const A = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * f0) / fs;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = (sin / 2) * Math.sqrt(2);
  const sq = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 - (A - 1) * cos + sq;
  return {
    b0: (A * (A + 1 + (A - 1) * cos + sq)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cos)) / a0,
    b2: (A * (A + 1 + (A - 1) * cos - sq)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cos)) / a0,
    a2: (A + 1 - (A - 1) * cos - sq) / a0,
  };
}

function makePeaking(fs: number, f0: number, gainDb: number, q: number): Biquad {
  const A = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * f0) / fs;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  const a0 = 1 + alpha / A;
  return {
    b0: (1 + alpha * A) / a0,
    b1: (-2 * cos) / a0,
    b2: (1 - alpha * A) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha / A) / a0,
  };
}

function applyBiquad(data: Float32Array, f: Biquad): void {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x0 = data[i];
    const y0 = f.b0 * x0 + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    data[i] = y0;
  }
}

function applyEq(left: Float32Array, right: Float32Array, clip: Clip, fs: number): void {
  if (!clip.eqLow && !clip.eqMid && !clip.eqHigh) return;
  const filters: Biquad[] = [];
  if (clip.eqLow) filters.push(makeLowShelf(fs, 200, clip.eqLow));
  if (clip.eqMid) filters.push(makePeaking(fs, 1000, clip.eqMid, 1));
  if (clip.eqHigh) filters.push(makeHighShelf(fs, 6000, clip.eqHigh));
  for (const f of filters) { applyBiquad(left, f); applyBiquad(right, f); }
}

export interface StereoBlock { left: Float32Array; right: Float32Array }

function emptyBlock(n: number): StereoBlock {
  return { left: new Float32Array(n), right: new Float32Array(n) };
}

interface AudioItem {
  clip: Clip;
  buffer: AudioBuffer;
  isVideoSound: boolean;
}

function collectAudioItems(project: Project): { clip: Clip; isVideoSound: boolean }[] {
  const items: { clip: Clip; isVideoSound: boolean }[] = [];
  for (const track of project.tracks) {
    if (track.kind === 'audio') {
      if (track.index >= project.audioTrackCount || track.muted) continue;
      for (const c of project.clips) if (c.kind === 'audio' && c.trackId === track.id) items.push({ clip: c, isVideoSound: false });
    } else {
      if (track.index >= project.videoTrackCount) continue;
      for (const c of project.clips) {
        if (c.kind === 'video' && c.trackId === track.id && c.audioLinked) items.push({ clip: c, isVideoSound: true });
      }
    }
  }
  return items;
}

/** Render one audio clip into a stereo buffer for timeline window [t0, t0+dur). */
function renderItem(item: AudioItem, t0: number, dur: number, fs: number): StereoBlock | null {
  const { clip, buffer } = item;
  const start = Math.max(t0, clip.start);
  const end = Math.min(t0 + dur, clip.start + clip.duration);
  if (end - start <= 1e-5) return null;
  const n = Math.round(dur * fs);
  const offsets = [Math.round((start - t0) * fs), Math.round((end - t0) * fs)];
  const first = Math.max(0, offsets[0]);
  const last = Math.min(n, offsets[1]);
  const base = Math.round((t0 - clip.start) * fs); // convert output index to clip-local sample count
  const block = emptyBlock(n);
  const speed = Math.max(0.05, clip.speed);
  const srcRate = buffer.sampleRate;
  const srcLen = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  for (let i = first; i < last; i++) {
    const local = (base + i) / fs; // seconds into the clip
    let srcSec = clip.reversed
      ? clip.mediaIn + (clip.duration - local) * speed
      : clip.mediaIn + local * speed;
    let pos = srcSec * srcRate;
    if (pos < 0 || pos >= srcLen - 1) {
      if (pos < 0 || pos > srcLen - 1) continue;
    }
    if (pos >= srcLen - 1) pos = srcLen - 1.001;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    let g = clip.volume;
    if (clip.fadeIn > 0) g *= Math.min(1, Math.max(0, local / clip.fadeIn));
    if (clip.fadeOut > 0) g *= Math.min(1, Math.max(0, (clip.duration - local) / clip.fadeOut));
    block.left[i] = (ch0[i0] * (1 - frac) + ch0[i0 + 1] * frac) * g;
    block.right[i] = (ch1[i0] * (1 - frac) + ch1[i0 + 1] * frac) * g;
  }
  applyEq(block.left, block.right, clip, fs);
  return block;
}

function addBlock(dst: StereoBlock, src: StereoBlock | null, gain = 1): void {
  if (!src) return;
  for (let i = 0; i < dst.left.length; i++) {
    dst.left[i] += src.left[i] * gain;
    dst.right[i] += src.right[i] * gain;
  }
}

/** Smooth envelope of the video-sound trigger, in [0, 1]. */
function computeDuckEnvelope(trigger: StereoBlock, fs: number, sensitivity: number): Float32Array {
  const n = trigger.left.length;
  const env = new Float32Array(n);
  const threshold = 0.003 + ((100 - Math.min(100, Math.max(0, sensitivity))) / 100) * 0.09;
  const attack = Math.exp(-1 / (0.025 * fs));
  const release = Math.exp(-1 / (0.22 * fs));
  const level = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const v = (trigger.left[i] ** 2 + trigger.right[i] ** 2) * 0.5;
    acc += v;
  }
  const rmsFull = Math.sqrt(acc / Math.max(1, n));
  // Short-window RMS through a moving average of squares.
  const win = Math.max(1, Math.round(0.05 * fs));
  let sum = 0;
  let head = 0;
  for (let i = 0; i < n; i++) {
    sum += 0.5 * (trigger.left[i] ** 2 + trigger.right[i] ** 2);
    if (i >= win) sum -= 0.5 * (trigger.left[i - win] ** 2 + trigger.right[i - win] ** 2);
    const rms = Math.sqrt(Math.max(0, sum) / Math.min(i + 1, win));
    // If the trigger is very quiet overall, do not duck.
    if (rmsFull < threshold * 0.3) level[i] = 0;
    else level[i] = Math.min(1, Math.max(0, (rms - threshold * 0.35) / (threshold * 1.6)));
  }
  let state = 0;
  for (let i = 0; i < n; i++) {
    const target = level[i];
    const coeff = target > state ? attack : release;
    state = target + (state - target) * coeff;
    env[i] = state;
    head++;
  }
  return env;
}

export interface MixOptions {
  /** Fade the first/last few milliseconds of each block to avoid clicks at block joins. */
  blockFade?: boolean;
}

/**
 * Mix a range of the timeline into stereo float PCM. Uses cached AudioBuffers (preload first).
 * Video clips with linked audio are included. Ducking uses video sound as the trigger.
 */
export function mixAudioBlock(project: Project, t0: number, dur: number, fs: number, options: MixOptions = {}): StereoBlock {
  const n = Math.round(dur * fs);
  const items = collectAudioItems(project).map((it) => ({ ...it, buffer: getCachedAudioBuffer(it.clip.assetId) })).filter((it): it is AudioItem => !!it.buffer);
  const base = emptyBlock(n);
  const ducked: { item: AudioItem; blocks: StereoBlock }[] = [];
  const trigger = emptyBlock(n);
  let anyDuck = false;

  for (const item of items) {
    if (item.clip.duck && !item.isVideoSound) {
      anyDuck = true;
      const block = renderItem(item, t0, dur, fs);
      if (block) ducked.push({ item, blocks: block });
    } else {
      const block = renderItem(item, t0, dur, fs);
      addBlock(base, block);
      if (item.isVideoSound) addBlock(trigger, block);
    }
  }

  if (anyDuck) {
    for (const { item, blocks } of ducked) {
      const env = computeDuckEnvelope(trigger, fs, item.clip.duckSensitivity);
      const amount = Math.min(1, Math.max(0, item.clip.duckAmount / 100)) * 0.92;
      for (let i = 0; i < n; i++) {
        const g = 1 - amount * env[i];
        base.left[i] += blocks.left[i] * g;
        base.right[i] += blocks.right[i] * g;
      }
    }
  }

  // Soft limit to avoid hard clipping when tracks add up.
  for (let i = 0; i < n; i++) {
    const l = base.left[i], r = base.right[i];
    base.left[i] = Math.tanh(l * 1.05) * 0.98;
    base.right[i] = Math.tanh(r * 1.05) * 0.98;
  }

  if (options.blockFade && n > 8) {
    const fade = Math.min(64, Math.floor(n / 4));
    for (let i = 0; i < fade; i++) {
      const g = i / fade;
      base.left[i] *= g; base.right[i] *= g;
      base.left[n - 1 - i] *= g; base.right[n - 1 - i] *= g;
    }
  }
  return base;
}

export function isBlockSilent(block: StereoBlock): boolean {
  for (let i = 0; i < block.left.length; i += 31) {
    if (Math.abs(block.left[i]) > 1e-5 || Math.abs(block.right[i]) > 1e-5) return false;
  }
  return true;
}

// ---------- Preview player ----------

export class TimelineAudioPlayer {
  private ctx: AudioContext | null = null;
  private playing = false;
  private sources: AudioBufferSourceNode[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private startCtxTime = 0;
  private startTimeline = 0;
  private scheduledUntil = 0;
  private endTime = 0;
  private token = 0;
  private project: Project | null = null;
  private onTick: ((t: number) => void) | null = null;
  private onEnd: (() => void) | null = null;
  private rate = MIX_RATE;

  get active(): boolean { return this.playing; }

  getTime(): number {
    if (!this.playing || !this.ctx) return this.startTimeline;
    return Math.min(this.endTime, Math.max(this.startTimeline, this.startTimeline + (this.ctx.currentTime - this.startCtxTime)));
  }

  async start(project: Project, assets: Asset[], fromTime: number, onTick: (t: number) => void, onEnd: () => void): Promise<boolean> {
    this.stop();
    const myToken = ++this.token;
    const ctx = getAudioContext();
    this.ctx = ctx;
    try { await ctx.resume(); } catch { /* ignore */ }
    await preloadProjectAudio(project, assets);
    if (myToken !== this.token) return false;
    this.project = project;
    this.onTick = onTick;
    this.onEnd = onEnd;
    this.startTimeline = fromTime;
    this.endTime = Math.max(0, project.duration);
    this.rate = ctx.sampleRate;
    this.playing = true;
    this.scheduledUntil = fromTime;
    const lead = 0.08;
    this.startCtxTime = ctx.currentTime + lead;
    this.timer = setInterval(() => this.schedule(), 90);
    this.schedule();
    return true;
  }

  private schedule(): void {
    const ctx = this.ctx, project = this.project;
    if (!this.playing || !ctx || !project) return;
    const horizon = Math.min(this.endTime, this.getTime() + 2.2);
    const BLOCK = 0.5;
    let guard = 0;
    while (this.scheduledUntil < horizon - 1e-3 && guard++ < 12) {
      const blockStart = this.scheduledUntil;
      const dur = Math.min(BLOCK, this.endTime - blockStart);
      if (dur <= 0) break;
      const mixed = mixAudioBlock(project, blockStart, dur, this.rate);
      if (!isBlockSilent(mixed)) {
        const buf = ctx.createBuffer(2, mixed.left.length, this.rate);
        buf.copyToChannel(mixed.left as Float32Array<ArrayBuffer>, 0);
        buf.copyToChannel(mixed.right as Float32Array<ArrayBuffer>, 1);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        const when = this.startCtxTime + (blockStart - this.startTimeline);
        try { src.start(Math.max(ctx.currentTime + 0.005, when)); } catch { /* ignore */ }
        src.onended = () => { this.sources = this.sources.filter((s) => s !== src); };
        this.sources.push(src);
      }
      this.scheduledUntil += dur;
    }
    const now = this.getTime();
    this.onTick?.(now);
    if (now >= this.endTime - 1e-3) {
      const end = this.onEnd;
      this.stop();
      end?.();
    }
  }

  stop(): void {
    this.token++;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    for (const s of this.sources) { try { s.stop(); } catch { /* ignore */ } }
    this.sources = [];
    this.playing = false;
  }
}

// ---------- Voiceover ----------

export interface VoiceRecorder {
  stop: () => Promise<Blob>;
  cancel: () => void;
  mimeType: string;
}

export async function startVoiceRecording(): Promise<VoiceRecorder> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not give access to the microphone.');
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record audio.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
  const cleanup = () => { for (const t of stream.getTracks()) t.stop(); };
  let stopped = false;
  recorder.start(250);
  return {
    mimeType: recorder.mimeType || mimeType || 'audio/webm',
    stop: () => new Promise<Blob>((resolve, reject) => {
      if (stopped) { reject(new Error('Recording already stopped.')); return; }
      stopped = true;
      recorder.onstop = () => {
        cleanup();
        resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }));
      };
      recorder.onerror = () => { cleanup(); reject(new Error('The microphone recording failed.')); };
      try { recorder.stop(); } catch (err) { cleanup(); reject(err); }
    }),
    cancel: () => {
      if (stopped) return;
      stopped = true;
      try { recorder.onstop = null; recorder.stop(); } catch { /* ignore */ }
      cleanup();
    },
  };
}

export function audioTrackAvailable(project: Project): boolean {
  for (let i = 0; i < project.audioTrackCount; i++) {
    const t = findTrack(project, `a${i + 1}`);
    if (t && !t.locked) return true;
  }
  return false;
}
