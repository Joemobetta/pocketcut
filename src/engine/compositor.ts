import {
  Application, Container, Filter, Graphics, Sprite, Texture, UniformGroup, defaultFilterVert,
} from 'pixi.js';
import type { Asset, BlendMode, Clip, Lut, Project, TitleLayer } from '../types';
import { activeTrackIds, evalClip, resolveTrackLayers, type EvaluatedClip } from '../lib/defaults';
import { getBlobForAsset } from '../lib/media';
import { lutToAtlasCanvas } from '../lib/lut';
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny';

const FRAGMENT = /* glsl */ `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uLut;
uniform vec4 uInputSize;
uniform vec4 uInputClamp;

uniform float uBrightness;
uniform float uContrast;
uniform float uSaturation;
uniform float uTemperature;
uniform float uTint;
uniform float uVignette;
uniform float uBlur;
uniform float uChromaOn;
uniform vec3 uChromaColor;
uniform float uChromaTol;
uniform float uChromaSoft;
uniform float uLutSize;
uniform float uLutStrength;
uniform float uHasLut;
uniform float uAspect;

vec4 straightAt(vec2 uv) {
  vec4 c = texture(uTexture, clamp(uv, uInputClamp.xy, uInputClamp.zw));
  if (c.a > 0.001) c.rgb /= c.a;
  return c;
}

void main() {
  vec4 col;
  if (uBlur > 0.01) {
    vec2 px = uInputSize.zw * uBlur;
    vec4 acc = straightAt(vTextureCoord) * 1.0;
    acc += straightAt(vTextureCoord + vec2(px.x, 0.0));
    acc += straightAt(vTextureCoord - vec2(px.x, 0.0));
    acc += straightAt(vTextureCoord + vec2(0.0, px.y));
    acc += straightAt(vTextureCoord - vec2(0.0, px.y));
    acc += straightAt(vTextureCoord + px * 0.7071);
    acc += straightAt(vTextureCoord - px * 0.7071);
    acc += straightAt(vTextureCoord + vec2(px.x, -px.y) * 0.7071);
    acc += straightAt(vTextureCoord + vec2(-px.x, px.y) * 0.7071);
    acc += straightAt(vTextureCoord + px * 2.0) * 0.5;
    acc += straightAt(vTextureCoord - px * 2.0) * 0.5;
    acc += straightAt(vTextureCoord + vec2(px.x, -px.y) * 2.0) * 0.5;
    acc += straightAt(vTextureCoord + vec2(-px.x, px.y) * 2.0) * 0.5;
    col = acc / 12.0;
  } else {
    col = straightAt(vTextureCoord);
  }

  float alpha = col.a;
  vec3 c = col.rgb;

  if (uChromaOn > 0.5) {
    float d = distance(c, uChromaColor);
    alpha *= smoothstep(uChromaTol, uChromaTol + max(0.001, uChromaSoft), d);
  }

  c.r *= 1.0 + uTemperature * 0.18;
  c.b *= 1.0 - uTemperature * 0.18;
  c.r *= 1.0 + uTint * 0.07;
  c.g *= 1.0 - uTint * 0.14;
  c.b *= 1.0 + uTint * 0.07;

  c += uBrightness * 0.35;
  c = (c - 0.5) * (1.0 + uContrast * 0.8) + 0.5;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, 1.0 + uSaturation * 0.9);
  c = clamp(c, 0.0, 1.0);

  if (uHasLut > 0.5) {
    float n = uLutSize;
    float bs = c.b * (n - 1.0);
    float b0 = floor(bs);
    float bf = bs - b0;
    float b1 = min(b0 + 1.0, n - 1.0);
    vec2 rg = (c.rg * (n - 1.0) + 0.5) / n;
    vec2 uv0 = vec2((b0 + rg.x) / n, rg.y);
    vec2 uv1 = vec2((b1 + rg.x) / n, rg.y);
    vec3 lc = texture(uLut, uv0).rgb;
    if (bf > 0.0001) lc = mix(lc, texture(uLut, uv1).rgb, bf);
    c = mix(c, lc, clamp(uLutStrength, 0.0, 1.0));
  }

  float diag = 0.5 * sqrt(uAspect * uAspect + 1.0);
  float vd = length((vTextureCoord - 0.5) * vec2(uAspect, 1.0)) / diag;
  c *= 1.0 - smoothstep(0.3, 0.98, vd) * uVignette * 0.88;
  c = clamp(c, 0.0, 1.0);

  finalColor = vec4(c * alpha, alpha);
}
`;

const BLEND_MAP: Record<BlendMode, 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'add'> = {
  normal: 'normal', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', add: 'add',
};

interface VideoSource {
  input: Input;
  sink: VideoSampleSink;
}

export class FrameProvider {
  private video = new Map<string, VideoSource>();
  private images = new Map<string, ImageBitmap | null>();
  private imageLoading = new Map<string, Promise<ImageBitmap | null>>();
  private closed = false;

  private async getVideoSource(clipId: string, asset: Asset): Promise<VideoSource | null> {
    const existing = this.video.get(clipId);
    if (existing) return existing;
    const blob = await getBlobForAsset(asset);
    if (!blob) return null;
    let input: Input | null = null;
    try {
      input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) { input.dispose(); return null; }
      const source: VideoSource = { input, sink: new VideoSampleSink(track) };
      this.video.set(clipId, source);
      return source;
    } catch (err) {
      console.warn('video source failed', err);
      try { input?.dispose(); } catch { /* ignore */ }
      return null;
    }
  }

  async getImage(asset: Asset): Promise<ImageBitmap | null> {
    if (this.images.has(asset.id)) return this.images.get(asset.id)!;
    const pending = this.imageLoading.get(asset.id);
    if (pending) return pending;
    const p = (async () => {
      try {
        const blob = await getBlobForAsset(asset);
        if (!blob) return null;
        return await createImageBitmap(blob);
      } catch (err) {
        console.warn('image decode failed', err);
        return null;
      }
    })();
    this.imageLoading.set(asset.id, p);
    const bmp = await p;
    if (!this.closed) this.images.set(asset.id, bmp);
    return bmp;
  }

  async getSample(clip: Clip, asset: Asset, sourceTime: number): Promise<VideoSample | null> {
    const source = await this.getVideoSource(clip.id, asset);
    if (!source || this.closed) return null;
    let t = sourceTime;
    if (!Number.isFinite(t) || t < 0) t = 0;
    if (asset.duration && t > asset.duration - 0.03) t = Math.max(0, asset.duration - 0.05);
    try {
      const sample = await source.sink.getSample(t);
      return sample;
    } catch (err) {
      console.warn('decode failed', clip.name, err);
      return null;
    }
  }

  close(): void {
    this.closed = true;
    for (const v of this.video.values()) { try { v.input.dispose(); } catch { /* ignore */ } }
    this.video.clear();
    for (const bmp of this.images.values()) { try { bmp?.close(); } catch { /* ignore */ } }
    this.images.clear();
    this.imageLoading.clear();
  }
}

interface LayerNode {
  key: string;
  holder: Container;
  sprite: Sprite;
  mask: Graphics;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: Texture;
  filter: Filter;
  uniforms: Record<string, any>;
  lutId: string | null;
  lastImageKey: string;
}

interface TitleNode {
  key: string;
  sprite: Sprite;
  canvas: HTMLCanvasElement;
  texture: Texture;
  width: number;
  height: number;
}

const TITLE_WEIGHT = 700;

export interface CompositorOptions {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export class Compositor {
  readonly app: Application;
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
  readonly shortSide: number;
  readonly provider: FrameProvider;
  private root: Container;
  private selection: Graphics;
  private layerNodes = new Map<string, LayerNode>();
  private titleNodes = new Map<string, TitleNode>();
  private lutTextures = new Map<string, Texture>();
  private dummyLut: Texture;
  private activeTitleBounds = new Map<string, { x: number; y: number; w: number; h: number }>();
  private destroyed = false;

  private constructor(app: Application, options: CompositorOptions, dummyLut: Texture) {
    this.app = app;
    this.width = options.width;
    this.height = options.height;
    this.aspect = options.width / options.height;
    this.shortSide = Math.min(options.width, options.height);
    this.provider = new FrameProvider();
    this.root = new Container();
    this.selection = new Graphics();
    this.app.stage.addChild(this.root);
    this.app.stage.addChild(this.selection);
    this.dummyLut = dummyLut;
  }

  static async create(options: CompositorOptions): Promise<Compositor> {
    const app = new Application();
    await app.init({
      canvas: options.canvas,
      width: options.width,
      height: options.height,
      background: 0x000000,
      backgroundAlpha: 1,
      antialias: false,
      autoDensity: false,
      resolution: 1,
      preference: 'webgl',
      preserveDrawingBuffer: true,
      autoStart: false,
      sharedTicker: false,
      powerPreference: 'high-performance',
    });
    app.ticker?.stop();
    const dummyCanvas = document.createElement('canvas');
    dummyCanvas.width = 1; dummyCanvas.height = 1;
    const dctx = dummyCanvas.getContext('2d')!;
    dctx.fillStyle = '#000'; dctx.fillRect(0, 0, 1, 1);
    const dummy = Texture.from(dummyCanvas);
    dummy.source.scaleMode = 'linear';
    dummy.source.addressMode = 'clamp-to-edge';
    dummy.source.update();
    return new Compositor(app, options, dummy);
  }

  private makeLayerNode(key: string): LayerNode {
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.width, this.height);
    const texture = Texture.from(canvas);
    const sprite = new Sprite(texture);
    sprite.anchor.set(0.5);
    sprite.position.set(this.width / 2, this.height / 2);
    const holder = new Container();
    const mask = new Graphics();
    holder.addChild(sprite);
    holder.addChild(mask);
    mask.visible = false;
    const filter = Filter.from({
      gl: { vertex: defaultFilterVert, fragment: FRAGMENT },
      resources: {
        effectUniforms: new UniformGroup({
          uBrightness: { value: 0, type: 'f32' },
          uContrast: { value: 0, type: 'f32' },
          uSaturation: { value: 0, type: 'f32' },
          uTemperature: { value: 0, type: 'f32' },
          uTint: { value: 0, type: 'f32' },
          uVignette: { value: 0, type: 'f32' },
          uBlur: { value: 0, type: 'f32' },
          uChromaOn: { value: 0, type: 'f32' },
          uChromaColor: { value: new Float32Array([0, 1, 0]), type: 'vec3<f32>' },
          uChromaTol: { value: 0.2, type: 'f32' },
          uChromaSoft: { value: 0.1, type: 'f32' },
          uLutSize: { value: 2, type: 'f32' },
          uLutStrength: { value: 0, type: 'f32' },
          uHasLut: { value: 0, type: 'f32' },
          uAspect: { value: this.aspect, type: 'f32' },
        }),
        uLut: this.dummyLut.source,
      },
    });
    sprite.filters = [filter];
    const node: LayerNode = {
      key, holder, sprite, mask, canvas, ctx, texture, filter,
      uniforms: (filter.resources.effectUniforms as UniformGroup).uniforms,
      lutId: null, lastImageKey: '',
    };
    this.layerNodes.set(key, node);
    return node;
  }

  private getLutTexture(lut: Lut): Texture {
    const existing = this.lutTextures.get(lut.id);
    if (existing) return existing;
    const canvas = lutToAtlasCanvas(lut);
    const tex = Texture.from(canvas);
    tex.source.scaleMode = 'linear';
    tex.source.addressMode = 'clamp-to-edge';
    tex.source.update();
    this.lutTextures.set(lut.id, tex);
    return tex;
  }

  private async fillLayerCanvas(node: LayerNode, clip: Clip, ev: EvaluatedClip, sourceTime: number, asset: Asset | undefined, force: boolean): Promise<boolean> {
    if (!asset) return false;
    const imageKey = `${clip.assetId}:${asset.kind === 'video' ? sourceTime.toFixed(3) : 'still'}`;
    if (!force && node.lastImageKey === imageKey) return true;
    const ctx = node.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.width, this.height);
    let ok = false;
    if (asset.kind === 'image') {
      const bmp = await this.provider.getImage(asset);
      if (bmp) { drawContained(ctx, bmp, bmp.width, bmp.height, this.width, this.height); ok = true; }
    } else {
      const sample = await this.provider.getSample(clip, asset, sourceTime);
      if (sample) {
        try { sample.draw(ctx, 0, 0, this.width, this.height); ok = true; }
        catch (err) { console.warn('sample draw failed', err); }
        finally { sample.close(); }
      }
    }
    ctx.restore();
    if (ok) {
      node.texture.source.update();
      node.lastImageKey = imageKey;
    }
    return ok;
  }

  /** Render the composited frame at time t into the canvas. Calls are serialized. */
  async renderAt(project: Project, assets: Asset[], time: number, selectedTitleId?: string | null, showSelection = true): Promise<void> {
    if (this.destroyed) return;
    const assetMap = new Map(assets.map((a) => [a.id, a]));
    const videoTracks = activeTrackIds(project, 'video');
    const ordered = project.tracks.filter((t) => t.kind === 'video' && videoTracks.has(t.id)).sort((a, b) => a.index - b.index);
    const seenLayers = new Set<string>();
    const seenTitles = new Set<string>();
    const order: Container[] = [];

    for (const track of ordered) {
      if (track.hidden) continue;
      const trackClips = project.clips.filter((c) => c.trackId === track.id && c.kind === 'video');
      const layers = resolveTrackLayers(trackClips, time);
      for (const layer of layers) {
        const { clip, localTime } = layer;
        const asset = assetMap.get(clip.assetId);
        if (!asset) continue;
        const role = layer.transition?.role ?? 'in';
        const key = `${clip.id}:${role}`;
        seenLayers.add(key);
        let node = this.layerNodes.get(key);
        if (!node) node = this.makeLayerNode(key);

        // For an outgoing clip in a transition, localTime can pass the clip end; evalClip clamps it.
        const ev = evalClip(clip, localTime);
        const decoded = await this.fillLayerCanvas(node, clip, ev, layer.sourceTime, asset, false);
        if (this.destroyed) return;
        const tr = layer.transition;
        const p = tr?.progress ?? 0;
        let alpha = ev.opacity;
        let extraScale = 1;
        let offsetXN = 0;
        let wipe: number | null = null;
        if (tr) {
          if (tr.role === 'out') {
            if (tr.type === 'dissolve') alpha *= 1 - p;
            else if (tr.type === 'fadeblack') alpha *= p < 0.5 ? 1 - p * 2 : 0;
            else if (tr.type === 'zoom') { alpha *= 1 - p; extraScale *= 1 + 0.28 * p; }
            else if (tr.type === 'slide') { alpha *= 1 - 0.3 * p; }
          } else {
            if (tr.type === 'dissolve') alpha *= p;
            else if (tr.type === 'fadeblack') alpha *= p < 0.5 ? 0 : (p - 0.5) * 2;
            else if (tr.type === 'zoom') { alpha *= p; extraScale *= 0.82 + 0.18 * p; }
            else if (tr.type === 'slide') offsetXN = 1 - p;
            else if (tr.type === 'wipe') wipe = p;
          }
        }

        const speed = Math.max(0.05, clip.speed);
        const ss = speed;
        const slideSource = tr?.role === 'in' && tr.type === 'slide' && tr.progress < 0.02;
        node.holder.visible = decoded && alpha > 0.001 && !slideSource;
        node.holder.alpha = 1;
        node.sprite.alpha = Math.min(1, Math.max(0, alpha));
        node.holder.position.set(offsetXN * this.width, 0);
        node.sprite.position.set(this.width / 2, this.height / 2);
        node.sprite.scale.set(ev.scale * extraScale);
        node.sprite.rotation = (ev.rotation * Math.PI) / 180;
        // Shift the sprite center by the animated position; the position is relative to the project frame.
        // Scale and rotation happen around the sprite center (the frame center plus offset).
        node.sprite.pivot.set(0, 0);
        // Since the sprite is anchored at its center, offset the sprite itself instead of the holder.
        node.sprite.position.set(this.width / 2 + ev.x * this.width, this.height / 2 + ev.y * this.height);
        node.sprite.blendMode = BLEND_MAP[clip.effects.blend] ?? 'normal';

        const u = node.uniforms;
        u.uBrightness = ev.color.brightness / 100;
        u.uContrast = ev.color.contrast / 100;
        u.uSaturation = ev.color.saturation / 100;
        u.uTemperature = ev.color.temperature / 100;
        u.uTint = ev.color.tint / 100;
        u.uVignette = ev.color.vignette / 100;
        // Blur in design pixels (short side 1080) scaled to this render size.
        u.uBlur = ev.effects.blur * (this.shortSide / 1080);
        u.uChromaOn = ev.effects.chromaEnabled ? 1 : 0;
        u.uChromaColor[0] = ev.effects.chromaColor[0] / 255;
        u.uChromaColor[1] = ev.effects.chromaColor[1] / 255;
        u.uChromaColor[2] = ev.effects.chromaColor[2] / 255;
        u.uChromaTol = (ev.effects.chromaTolerance / 100) * 0.8;
        u.uChromaSoft = Math.max(0.01, (ev.effects.chromaSoftness / 100) * 0.5);
        u.uAspect = this.aspect;
        const lut = ev.color.lutId ? project.luts[ev.color.lutId] : undefined;
        if (lut) {
          const tex = this.getLutTexture(lut);
          if (node.lutId !== lut.id) {
            (node.filter.resources as any).uLut = tex.source;
            node.lutId = lut.id;
          }
          u.uLutSize = lut.size;
          u.uLutStrength = ev.color.lutStrength / 100;
          u.uHasLut = 1;
        } else {
          if (node.lutId !== null) { (node.filter.resources as any).uLut = this.dummyLut.source; node.lutId = null; }
          u.uHasLut = 0;
        }

        if (wipe !== null) {
          node.mask.visible = true;
          node.mask.clear().rect(0, 0, Math.max(0.001, wipe * this.width), this.height).fill(0xffffff);
          node.sprite.mask = node.mask;
        } else {
          node.mask.visible = false;
          node.sprite.mask = null;
        }
        void ss;
        order.push(node.holder);
      }
    }

    // Titles above video.
    for (const title of project.titles) {
      if (time < title.start - 1e-4 || time >= title.end - 1e-4) continue;
      if (!title.text.trim()) continue;
      const node = this.renderTitle(title);
      seenTitles.add(title.id);
      order.push(node.sprite);
    }

    // Remove stale nodes.
    for (const [key, node] of this.layerNodes) {
      if (!seenLayers.has(key)) { this.destroyLayerNode(node); this.layerNodes.delete(key); }
    }
    for (const [key, node] of this.titleNodes) {
      if (!seenTitles.has(key)) { this.destroyTitleNode(node); this.titleNodes.delete(key); }
    }

    this.root.removeChildren();
    for (const child of order) this.root.addChild(child);

    // Selection outline for the selected title.
    this.selection.clear();
    this.activeTitleBounds.clear();
    for (const [id, node] of this.titleNodes) {
      if (!seenTitles.has(id)) continue;
      const b = { x: node.sprite.x, y: node.sprite.y, w: node.width, h: node.height };
      this.activeTitleBounds.set(id, b);
    }
    if (showSelection && selectedTitleId) {
      const b = this.activeTitleBounds.get(selectedTitleId);
      if (b) {
        const pad = 4;
        this.selection
          .rect(b.x - b.w / 2 - pad, b.y - b.h / 2 - pad, b.w + pad * 2, b.h + pad * 2)
          .stroke({ width: 2, color: 0xffb35c, alpha: 0.95 });
      }
    }
    this.app.renderer.render(this.app.stage);
  }

  private renderTitle(title: TitleLayer): TitleNode {
    const key = JSON.stringify({
      text: title.text, font: title.font, size: title.size, color: title.color, borderColor: title.borderColor,
      borderWidth: title.borderWidth, shadow: title.shadow, shadowColor: title.shadowColor, shadowBlur: title.shadowBlur,
    });
    const existing = this.titleNodes.get(title.id);
    let node: TitleNode;
    if (existing) {
      if (existing.key !== key) this.drawTitle(existing, title, key);
      node = existing;
    } else {
      const canvas = document.createElement('canvas');
      const texture = Texture.from(canvas);
      const sprite = new Sprite(texture);
      sprite.anchor.set(0.5);
      node = { key: '', sprite, canvas, texture, width: 0, height: 0 };
      this.drawTitle(node, title, key);
      this.titleNodes.set(title.id, node);
    }
    node.sprite.position.set(title.x * this.width, title.y * this.height);
    return node;
  }

  private drawTitle(node: TitleNode, title: TitleLayer, key: string): void {
    const k = this.shortSide / 1080;
    const fontPx = Math.max(8, title.size * k);
    const lines = title.text.split('\n');
    const fontSpec = `${TITLE_WEIGHT} ${fontPx}px "${title.font}", system-ui, sans-serif`;
    const probe = document.createElement('canvas').getContext('2d')!;
    probe.font = fontSpec;
    let maxW = 1;
    for (const line of lines) maxW = Math.max(maxW, probe.measureText(line || ' ').width);
    const border = title.borderWidth * k;
    const shadowBlur = title.shadow ? title.shadowBlur * k : 0;
    const pad = Math.ceil(border + shadowBlur * 2.2 + fontPx * 0.2 + 8);
    const lineHeight = fontPx * 1.18;
    const w = Math.ceil(maxW + pad * 2);
    const h = Math.ceil(lines.length * lineHeight + pad * 2 + shadowBlur * 0.6);
    const canvas = node.canvas;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      const newTex = Texture.from(canvas);
      const old = node.texture;
      node.sprite.texture = newTex;
      node.texture = newTex;
      if (old !== newTex) { try { old.destroy(false); } catch { /* ignore */ } }
    }
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.font = fontSpec;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.save();
    if (title.shadow) {
      ctx.shadowColor = title.shadowColor;
      ctx.shadowBlur = shadowBlur;
      ctx.shadowOffsetY = Math.max(1, shadowBlur * 0.25);
    }
    const cy = h / 2 - shadowBlur * 0.2;
    lines.forEach((line, i) => {
      const y = cy + (i - (lines.length - 1) / 2) * lineHeight;
      if (border > 0) {
        ctx.strokeStyle = title.borderColor;
        ctx.lineWidth = border * 2;
        ctx.strokeText(line, w / 2, y);
      }
      ctx.fillStyle = title.color;
      ctx.fillText(line, w / 2, y);
    });
    ctx.restore();
    node.texture.source.update();
    node.width = w;
    node.height = h;
    node.key = key;
  }

  /** Hit test titles in normalized project coordinates (0..1). Returns topmost title id. */
  hitTestTitle(nx: number, ny: number): string | null {
    const px = nx * this.width;
    const py = ny * this.height;
    let top: { id: string; idx: number } | null = null;
    let idx = 0;
    for (const [id, b] of this.activeTitleBounds) {
      idx++;
      if (px >= b.x - b.w / 2 - 8 && px <= b.x + b.w / 2 + 8 && py >= b.y - b.h / 2 - 8 && py <= b.y + b.h / 2 + 8) {
        top = { id, idx };
      }
    }
    return top?.id ?? null;
  }

  /** Read one pixel from the last rendered frame. nx/ny are normalized (0..1, top-left origin). */
  sampleColor(nx: number, ny: number): [number, number, number] | null {
    try {
      const renderer = this.app.renderer as any;
      const gl: WebGL2RenderingContext | null = renderer.gl ?? null;
      if (!gl) return null;
      const x = Math.min(this.width - 1, Math.max(0, Math.floor(nx * this.width)));
      const y = Math.min(this.height - 1, Math.max(0, Math.floor((1 - ny) * this.height)));
      const out = new Uint8Array(4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return [out[0], out[1], out[2]];
    } catch (err) {
      console.warn('sampleColor failed', err);
      return null;
    }
  }

  getCanvas(): HTMLCanvasElement {
    return this.app.canvas as HTMLCanvasElement;
  }

  private destroyLayerNode(node: LayerNode): void {
    try {
      node.holder.removeChildren();
      node.sprite.filters = [];
      node.filter.destroy();
      node.texture.destroy(true);
      node.holder.destroy({ children: true });
    } catch { /* ignore */ }
  }

  private destroyTitleNode(node: TitleNode): void {
    try { node.sprite.destroy(); node.texture.destroy(true); } catch { /* ignore */ }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.provider.close();
    for (const n of this.layerNodes.values()) this.destroyLayerNode(n);
    this.layerNodes.clear();
    for (const n of this.titleNodes.values()) this.destroyTitleNode(n);
    this.titleNodes.clear();
    for (const tex of this.lutTextures.values()) { try { tex.destroy(true); } catch { /* ignore */ } }
    this.lutTextures.clear();
    try { this.dummyLut.destroy(true); } catch { /* ignore */ }
    try { this.app.destroy({ removeView: false }, { children: true }); } catch { /* ignore */ }
  }
}

function drawContained(ctx: CanvasRenderingContext2D, source: CanvasImageSource, sw: number, sh: number, dw: number, dh: number): void {
  const scale = Math.min(dw / sw, dh / sh);
  const w = sw * scale;
  const h = sh * scale;
  ctx.drawImage(source, (dw - w) / 2, (dh - h) / 2, w, h);
}
