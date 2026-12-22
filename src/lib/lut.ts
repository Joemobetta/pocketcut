import type { Lut } from '../types';
import { uid } from './defaults';

/** Parse an Adobe .cube 3D LUT. Returns RGB triplets indexed by ((r * size) + g) * size + b. */
export function parseCubeLut(text: string, name: string): Lut {
  const lines = text.split(/\r?\n/);
  let size = 0;
  let title = name;
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  const data: number[] = [];
  let saw1d = false;
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper.startsWith('TITLE')) {
      const m = line.match(/"([^"]*)"/);
      if (m) title = m[1];
      continue;
    }
    if (upper.startsWith('LUT_1D_SIZE')) { saw1d = true; continue; }
    if (upper.startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      size = parseInt(parts[1], 10);
      continue;
    }
    if (upper.startsWith('DOMAIN_MIN')) { domainMin = line.split(/\s+/).slice(1, 4).map(Number); continue; }
    if (upper.startsWith('DOMAIN_MAX')) { domainMax = line.split(/\s+/).slice(1, 4).map(Number); continue; }
    if (/^[A-Z_]/i.test(line)) continue;
    const parts = line.split(/\s+/).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((v) => Number.isFinite(v))) {
      data.push(parts[0], parts[1], parts[2]);
    }
  }
  if (saw1d) throw new Error('This is a 1D LUT. PocketCut needs a 3D .cube LUT (LUT_3D_SIZE).');
  if (!size || size < 2 || size > 65) throw new Error('The .cube file has no valid LUT_3D_SIZE (2 to 65).');
  const count = size * size * size;
  if (data.length !== count * 3) throw new Error(`The .cube file is incomplete. It needs ${count} colour rows but has ${Math.floor(data.length / 3)}.`);
  const indexed = new Array<number>(data.length);
  const range = [0, 1, 2].map((c) => (domainMax[c] - domainMin[c]) || 1);
  let src = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const dst = ((r * size + g) * size + b) * 3;
        for (let c = 0; c < 3; c++) {
          const v = (data[src + c] - domainMin[c]) / range[c];
          indexed[dst + c] = Math.min(1, Math.max(0, v));
        }
        src += 3;
      }
    }
  }
  return { id: uid('lut'), name: title.trim() || name, size, data: indexed };
}

/** Build a 2D atlas: width = size*size, height = size. Each vertical tile is one blue slice. */
export function lutToAtlasCanvas(lut: Pick<Lut, 'size' | 'data'>): HTMLCanvasElement {
  const { size, data } = lut;
  const canvas = document.createElement('canvas');
  canvas.width = size * size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(canvas.width, canvas.height);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const src = ((r * size + g) * size + b) * 3;
        const x = b * size + r;
        const y = g;
        const dst = (y * canvas.width + x) * 4;
        img.data[dst] = Math.round(data[src] * 255);
        img.data[dst + 1] = Math.round(data[src + 1] * 255);
        img.data[dst + 2] = Math.round(data[src + 2] * 255);
        img.data[dst + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
