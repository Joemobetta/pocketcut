export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:5';
export type TrackKind = 'video' | 'audio';
export type AssetKind = 'video' | 'image' | 'audio';
export type TransitionType = 'dissolve' | 'fadeblack' | 'slide' | 'zoom' | 'wipe';
export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'add';
export type EaseType = 'linear' | 'in' | 'out' | 'inout';
export type AnimProp =
  | 'x' | 'y' | 'scale' | 'rotation' | 'opacity'
  | 'brightness' | 'contrast' | 'saturation' | 'temperature' | 'tint' | 'vignette'
  | 'blur' | 'chromaTolerance' | 'chromaSoftness' | 'lutStrength';

export const ANIM_PROPS: { key: AnimProp; label: string; min: number; max: number; step: number; unit: string }[] = [
  { key: 'x', label: 'Position X', min: -1, max: 1, step: 0.005, unit: '' },
  { key: 'y', label: 'Position Y', min: -1, max: 1, step: 0.005, unit: '' },
  { key: 'scale', label: 'Scale', min: 0.1, max: 4, step: 0.01, unit: '×' },
  { key: 'rotation', label: 'Rotation', min: -180, max: 180, step: 1, unit: '°' },
  { key: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'brightness', label: 'Brightness', min: -100, max: 100, step: 1, unit: '' },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, step: 1, unit: '' },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1, unit: '' },
  { key: 'temperature', label: 'Temperature', min: -100, max: 100, step: 1, unit: '' },
  { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1, unit: '' },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100, step: 1, unit: '' },
  { key: 'blur', label: 'Blur', min: 0, max: 50, step: 1, unit: 'px' },
  { key: 'chromaTolerance', label: 'Key tolerance', min: 0, max: 100, step: 1, unit: '' },
  { key: 'chromaSoftness', label: 'Key softness', min: 0, max: 100, step: 1, unit: '' },
  { key: 'lutStrength', label: 'LUT strength', min: 0, max: 100, step: 1, unit: '%' },
];

export const ASPECTS: Record<AspectRatio, { w: number; h: number; label: string }> = {
  '16:9': { w: 1920, h: 1080, label: 'Landscape' },
  '9:16': { w: 1080, h: 1920, label: 'Portrait' },
  '1:1': { w: 1080, h: 1080, label: 'Square' },
  '4:5': { w: 1080, h: 1350, label: 'Tall' },
};

export const FPS_OPTIONS = [24, 30, 60] as const;
export const MAX_TRACKS = 6;
export const DEFAULT_TRACKS = 3;

export interface Track {
  id: string;
  kind: TrackKind;
  index: number;
  locked: boolean;
  hidden: boolean;
  muted: boolean;
}

export interface Keyframe {
  t: number;
  v: number;
  ease: EaseType;
}

export type KeyframeMap = Partial<Record<AnimProp, Keyframe[]>>;

export interface ColorSettings {
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  vignette: number;
  lutId?: string;
  lutStrength: number;
}

export interface EffectSettings {
  opacity: number;
  blend: BlendMode;
  blur: number;
  chromaEnabled: boolean;
  chromaColor: [number, number, number];
  chromaTolerance: number;
  chromaSoftness: number;
}

export interface TransformSettings {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

export interface TransitionSettings {
  type: TransitionType;
  duration: number;
}

export interface Clip {
  id: string;
  kind: 'video' | 'audio';
  trackId: string;
  assetId: string;
  name: string;
  start: number;
  duration: number;
  mediaIn: number;
  speed: number;
  reversed: boolean;
  linkedGroupId?: string;
  /** For a video clip: play the audio that is inside the video file. */
  audioLinked: boolean;
  /** Audio settings. */
  volume: number;
  fadeIn: number;
  fadeOut: number;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  duck: boolean;
  duckSensitivity: number;
  duckAmount: number;
  color: ColorSettings;
  effects: EffectSettings;
  transform: TransformSettings;
  keyframes: KeyframeMap;
  transitionIn?: TransitionSettings;
}

export interface TitleLayer {
  id: string;
  text: string;
  font: string;
  size: number;
  color: string;
  borderColor: string;
  borderWidth: number;
  shadow: boolean;
  shadowColor: string;
  shadowBlur: number;
  x: number;
  y: number;
  start: number;
  end: number;
}

export interface TitlePreset {
  id: string;
  name: string;
  layer: Omit<TitleLayer, 'id' | 'text' | 'start' | 'end' | 'x' | 'y'>;
}

export interface Lut {
  id: string;
  name: string;
  size: number;
  /** RGB triplets in red-major, then green, then blue order. */
  data: number[];
}

export interface Project {
  schemaVersion: 1;
  id: string;
  name: string;
  aspect: AspectRatio;
  fps: number;
  createdAt: number;
  updatedAt: number;
  duration: number;
  videoTrackCount: number;
  audioTrackCount: number;
  tracks: Track[];
  clips: Clip[];
  titles: TitleLayer[];
  titlePresets: TitlePreset[];
  luts: Record<string, Lut>;
}

export interface Asset {
  id: string;
  projectId: string;
  mediaId: string;
  name: string;
  kind: AssetKind;
  mime: string;
  size: number;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  thumbnail?: string;
  createdAt: number;
}

export type ResolutionKey = 480 | 720 | 1080;
export type QualityKey = 'low' | 'medium' | 'high';
export type ExportFormat = 'mp4' | 'webm';

export const RESOLUTION_LABEL: Record<ResolutionKey, string> = { 480: '480p', 720: '720p', 1080: '1080p' };

export function outputSize(aspect: AspectRatio, res: ResolutionKey): { width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const short = even(res);
  if (aspect === '16:9') return { width: even(short * 16 / 9), height: short };
  if (aspect === '9:16') return { width: short, height: even(short * 16 / 9) };
  if (aspect === '4:5') return { width: short, height: even(short * 5 / 4) };
  return { width: short, height: short };
}

export function previewSize(aspect: AspectRatio): { width: number; height: number } {
  return outputSize(aspect, 480);
}

export function trackName(track: Track): string {
  return `${track.kind === 'video' ? 'V' : 'A'}${track.index + 1}`;
}

export interface ExportCapabilities {
  webCodecs: boolean;
  mp4Supported: boolean;
  mp4Reason: string;
  webmSupported: boolean;
  webmReason: string;
  h264Codec: string;
  aacCodec: string;
  webmVideoCodec: 'vp9' | 'vp8' | null;
  webmAudioCodec: 'opus' | null;
  checkedAt: number;
}

export interface ExportResult {
  fileName: string;
  mimeType: string;
  size: number;
  format: ExportFormat;
  width: number;
  height: number;
  duration: number;
}

export const DEFAULT_FONTS = [
  { id: 'Inter', label: 'Inter' },
  { id: 'Oswald', label: 'Oswald' },
  { id: 'system-ui', label: 'System' },
  { id: 'Georgia', label: 'Georgia' },
  { id: 'monospace', label: 'Mono' },
];

export const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'screen', label: 'Screen' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'darken', label: 'Darken' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'add', label: 'Add' },
];

export const TRANSITION_LABELS: Record<TransitionType, string> = {
  dissolve: 'Dissolve',
  fadeblack: 'Fade to black',
  slide: 'Slide',
  zoom: 'Zoom',
  wipe: 'Wipe',
};
