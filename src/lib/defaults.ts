import type {
  AspectRatio, AssetKind, Clip, ColorSettings, EffectSettings, Keyframe, KeyframeMap, Project, TitleLayer, Track, TransitionType, EaseType, AnimProp,
} from '../types';
import { ANIM_PROPS, ASPECTS, MAX_TRACKS, outputSize } from '../types';

export function uid(prefix = ''): string {
  const raw = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return prefix ? `${prefix}_${raw}` : raw;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function round(v: number, digits = 3): number {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

export function deepClone<T>(value: T): T {
  return structuredClone(value);
}

export function createTracks(): Track[] {
  const tracks: Track[] = [];
  for (let i = 0; i < MAX_TRACKS; i++) {
    tracks.push({ id: `v${i + 1}`, kind: 'video', index: i, locked: false, hidden: false, muted: false });
  }
  for (let i = 0; i < MAX_TRACKS; i++) {
    tracks.push({ id: `a${i + 1}`, kind: 'audio', index: i, locked: false, hidden: false, muted: false });
  }
  return tracks;
}

export function defaultColor(): ColorSettings {
  return { brightness: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, vignette: 0, lutStrength: 100 };
}

export function defaultEffects(): EffectSettings {
  return {
    opacity: 1, blend: 'normal', blur: 0, chromaEnabled: false,
    chromaColor: [0, 255, 0], chromaTolerance: 28, chromaSoftness: 18,
  };
}

export function createClip(partial: Partial<Clip> & Pick<Clip, 'kind' | 'trackId' | 'assetId' | 'name' | 'start' | 'duration'>): Clip {
  return {
    id: uid('clip'),
    mediaIn: 0,
    speed: 1,
    reversed: false,
    audioLinked: true,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    duck: false,
    duckSensitivity: 55,
    duckAmount: 70,
    color: defaultColor(),
    effects: defaultEffects(),
    transform: { x: 0, y: 0, scale: 1, rotation: 0 },
    keyframes: {},
    ...partial,
  };
}

export function createTitle(partial: Partial<TitleLayer> = {}): TitleLayer {
  return {
    id: uid('title'),
    text: 'Your title',
    font: 'Inter',
    size: 96,
    color: '#ffffff',
    borderColor: '#000000',
    borderWidth: 0,
    shadow: true,
    shadowColor: '#000000',
    shadowBlur: 14,
    x: 0.5,
    y: 0.82,
    start: 0,
    end: 3,
    ...partial,
  };
}

export function createProject(name: string, aspect: AspectRatio, fps: number): Project {
  const now = Date.now();
  return {
    schemaVersion: 1,
    id: uid('proj'),
    name: name.trim() || 'Untitled project',
    aspect,
    fps,
    createdAt: now,
    updatedAt: now,
    duration: 0,
    videoTrackCount: 3,
    audioTrackCount: 3,
    tracks: createTracks(),
    clips: [],
    titles: [],
    titlePresets: [],
    luts: {},
  };
}

export function projectDuration(project: Project): number {
  let end = 0;
  for (const c of project.clips) end = Math.max(end, c.start + c.duration);
  for (const t of project.titles) end = Math.max(end, t.end);
  return Math.max(0, end);
}

export function refreshDuration(project: Project): void {
  project.duration = projectDuration(project);
}

export function aspectFrame(aspect: AspectRatio): { width: number; height: number } {
  return { width: ASPECTS[aspect].w, height: ASPECTS[aspect].h };
}

export function projectSize(project: Project, resolution: 480 | 720 | 1080): { width: number; height: number } {
  return outputSize(project.aspect, resolution);
}

export function snapTime(time: number, project: Project, fps: number): number {
  return Math.round(time * fps) / fps;
}

export function findTrack(project: Project, id: string): Track | undefined {
  return project.tracks.find((t) => t.id === id);
}

export function activeTrackIds(project: Project, kind: 'video' | 'audio'): Set<string> {
  const allowed = kind === 'video' ? project.videoTrackCount : project.audioTrackCount;
  const set = new Set<string>();
  for (const t of project.tracks) if (t.kind === kind && t.index < allowed) set.add(t.id);
  return set;
}

export function getEase(ease: EaseType, u: number): number {
  switch (ease) {
    case 'in': return u * u * u;
    case 'out': return 1 - (1 - u) ** 3;
    case 'inout': return u < 0.5 ? 4 * u * u * u : 1 - ((-2 * u + 2) ** 3) / 2;
    default: return u;
  }
}

export function evalKeyframes(keys: Keyframe[] | undefined, t: number, fallback: number): number {
  if (!keys || keys.length === 0) return fallback;
  const sorted = keys;
  if (t <= sorted[0].t) return sorted[0].v;
  if (t >= sorted[sorted.length - 1].t) return sorted[sorted.length - 1].v;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t;
      if (span <= 1e-9) return b.v;
      const u = getEase(a.ease, (t - a.t) / span);
      return a.v + (b.v - a.v) * u;
    }
  }
  return fallback;
}

export function staticAnimValue(clip: Clip, prop: AnimProp): number {
  switch (prop) {
    case 'x': return clip.transform.x;
    case 'y': return clip.transform.y;
    case 'scale': return clip.transform.scale;
    case 'rotation': return clip.transform.rotation;
    case 'opacity': return clip.effects.opacity * 100;
    case 'brightness': return clip.color.brightness;
    case 'contrast': return clip.color.contrast;
    case 'saturation': return clip.color.saturation;
    case 'temperature': return clip.color.temperature;
    case 'tint': return clip.color.tint;
    case 'vignette': return clip.color.vignette;
    case 'blur': return clip.effects.blur;
    case 'chromaTolerance': return clip.effects.chromaTolerance;
    case 'chromaSoftness': return clip.effects.chromaSoftness;
    case 'lutStrength': return clip.color.lutStrength;
  }
}

export function setStaticAnimValue(clip: Clip, prop: AnimProp, value: number): void {
  const spec = ANIM_PROPS.find((p) => p.key === prop)!;
  const v = clamp(value, spec.min, spec.max);
  switch (prop) {
    case 'x': clip.transform.x = v; break;
    case 'y': clip.transform.y = v; break;
    case 'scale': clip.transform.scale = v; break;
    case 'rotation': clip.transform.rotation = v; break;
    case 'opacity': clip.effects.opacity = v / 100; break;
    case 'brightness': clip.color.brightness = v; break;
    case 'contrast': clip.color.contrast = v; break;
    case 'saturation': clip.color.saturation = v; break;
    case 'temperature': clip.color.temperature = v; break;
    case 'tint': clip.color.tint = v; break;
    case 'vignette': clip.color.vignette = v; break;
    case 'blur': clip.effects.blur = v; break;
    case 'chromaTolerance': clip.effects.chromaTolerance = v; break;
    case 'chromaSoftness': clip.effects.chromaSoftness = v; break;
    case 'lutStrength': clip.color.lutStrength = v; break;
  }
}

export function evalAnimValue(clip: Clip, prop: AnimProp, localTime: number): number {
  return evalKeyframes(clip.keyframes[prop], localTime, staticAnimValue(clip, prop));
}

/** Apply a property change at a clip-local time. Animated properties get a keyframe at that time. */
export function setAnimValueAt(clip: Clip, prop: AnimProp, value: number, localTime: number): void {
  const keys = clip.keyframes[prop];
  if (keys && keys.length > 0) {
    const t = round(clamp(localTime, 0, clip.duration), 3);
    const existing = keys.find((k) => Math.abs(k.t - t) < 0.02);
    if (existing) existing.v = value;
    else keys.push({ t, v: value, ease: 'linear' });
    keys.sort((a, b) => a.t - b.t);
  } else {
    setStaticAnimValue(clip, prop, value);
  }
}

export interface EvaluatedClip {
  clip: Clip;
  localTime: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  color: ColorSettings;
  effects: EffectSettings;
  sourceTime: number;
}

export function evalClip(clip: Clip, localTime: number): EvaluatedClip {
  const lt = clamp(localTime, 0, clip.duration);
  const color: ColorSettings = {
    ...clip.color,
    brightness: evalAnimValue(clip, 'brightness', lt),
    contrast: evalAnimValue(clip, 'contrast', lt),
    saturation: evalAnimValue(clip, 'saturation', lt),
    temperature: evalAnimValue(clip, 'temperature', lt),
    tint: evalAnimValue(clip, 'tint', lt),
    vignette: evalAnimValue(clip, 'vignette', lt),
    lutStrength: evalAnimValue(clip, 'lutStrength', lt),
  };
  const effects: EffectSettings = {
    ...clip.effects,
    opacity: clamp(evalAnimValue(clip, 'opacity', lt) / 100, 0, 1),
    blur: Math.max(0, evalAnimValue(clip, 'blur', lt)),
    chromaTolerance: evalAnimValue(clip, 'chromaTolerance', lt),
    chromaSoftness: evalAnimValue(clip, 'chromaSoftness', lt),
  };
  const speed = Math.max(0.05, clip.speed);
  const sourceTime = clip.reversed
    ? clip.mediaIn + (clip.duration - lt) * speed
    : clip.mediaIn + lt * speed;
  return {
    clip, localTime: lt,
    x: evalAnimValue(clip, 'x', lt),
    y: evalAnimValue(clip, 'y', lt),
    scale: evalAnimValue(clip, 'scale', lt),
    rotation: evalAnimValue(clip, 'rotation', lt),
    opacity: effects.opacity,
    color, effects, sourceTime,
  };
}

export interface LayerState {
  clip: Clip;
  localTime: number;
  sourceTime: number;
  transition?: { type: TransitionType; progress: number; role: 'out' | 'in' };
}

/**
 * Resolve which clips draw on one track at time t. Transitions use the incoming clip's
 * first `duration` seconds: the outgoing clip's tail (handle or frozen final frame) blends
 * with the incoming clip. This keeps the timeline length unchanged.
 */
export function resolveTrackLayers(trackClips: Clip[], t: number): LayerState[] {
  const sorted = [...trackClips].sort((a, b) => a.start - b.start);
  const layers: LayerState[] = [];
  const EPS = 1e-4;
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    const end = c.start + c.duration;
    const tr = c.transitionIn && i > 0 ? c.transitionIn : undefined;
    const prev = i > 0 ? sorted[i - 1] : undefined;
    const hasCut = !!prev && Math.abs((prev.start + prev.duration) - c.start) < 0.02;
    if (tr && hasCut && prev) {
      const D = Math.min(tr.duration, prev.duration, c.duration);
      if (D > 0.01 && t >= c.start - EPS && t < c.start + D - EPS) {
        const p = clamp((t - c.start) / D, 0, 1);
        const outLocal = prev.duration + (t - c.start);
        layers.push({
          clip: prev, localTime: clamp(outLocal, 0, prev.duration + tr.duration),
          sourceTime: outLocal
            ? (prev.reversed ? prev.mediaIn + Math.max(0, prev.duration - outLocal) * prev.speed : prev.mediaIn + Math.min(outLocal, prev.duration) * prev.speed)
            : prev.mediaIn,
          transition: { type: tr.type, progress: p, role: 'out' },
        });
        layers.push({
          clip: c, localTime: clamp(t - c.start, 0, c.duration), sourceTime: c.mediaIn + clamp(t - c.start, 0, c.duration) * c.speed,
          transition: { type: tr.type, progress: p, role: 'in' },
        });
        continue;
      }
    }
    if (t >= c.start - EPS && t < end - EPS) {
      const local = Math.max(0, t - c.start);
      layers.push({
        clip: c, localTime: local,
        sourceTime: evalClip(c, local).sourceTime,
      });
    }
  }
  return layers;
}

export function formatTime(seconds: number, fps: number, withFrames = true): string {
  const s = Math.max(0, seconds);
  const totalFrames = Math.round(s * fps);
  const frames = totalFrames % fps;
  const totalSecs = Math.floor(totalFrames / fps);
  const secs = totalSecs % 60;
  const mins = Math.floor(totalSecs / 60) % 60;
  const hrs = Math.floor(totalSecs / 3600);
  const base = `${hrs > 0 ? `${String(hrs).padStart(2, '0')}:` : ''}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return withFrames ? `${base}:${String(frames).padStart(2, '0')}` : base;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
