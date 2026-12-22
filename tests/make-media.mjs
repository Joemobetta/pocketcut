// Generates small local test media with the browser itself (Canvas + MediaRecorder) and a WAV in Node.
// No stock images, no generated art: these are plain test patterns for the test run only.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('tests/media');
fs.mkdirSync(outDir, { recursive: true });

function writeWav(file, seconds, sampleRate, fn) {
  const n = Math.floor(seconds * sampleRate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const v = Math.max(-1, Math.min(1, fn(t, seconds)));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}

writeWav(path.join(outDir, 'music.wav'), 7.2, 48000, (t) => {
  // A soft repeating chord with a gentle pulse so ducking and fades are audible.
  const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 2.2 * t);
  const chord = 0.18 * Math.sin(2 * Math.PI * 220 * t) + 0.14 * Math.sin(2 * Math.PI * 277.18 * t) + 0.1 * Math.sin(2 * Math.PI * 329.63 * t);
  return chord * (0.55 + 0.45 * env);
});

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.goto('about:blank');

async function recordClip(file, kind, seconds) {
  const base64 = await page.evaluate(async ({ kind, seconds }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const ctx = canvas.getContext('2d');
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus') ? 'video/webm;codecs=vp8,opus' : 'video/webm;codecs=vp9,opus';
    const stream = canvas.captureStream(30);
    // Audio: a quiet tone so the clip has sound (for linked audio and ducking tests).
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.frequency.value = kind === 'key' ? 330 : 440;
    gain.gain.value = 0.06;
    osc.connect(gain);
    const dest = ac.createMediaStreamDestination();
    gain.connect(dest);
    for (const track of dest.stream.getAudioTracks()) stream.addTrack(track);
    await ac.resume();
    osc.start();
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_500_000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise((resolve) => { rec.onstop = resolve; });
    rec.start(200);
    const start = performance.now();
    let raf = 0;
    const draw = () => {
      const t = (performance.now() - start) / 1000;
      const p = Math.min(1, t / seconds);
      if (kind === 'bg') {
        const g = ctx.createLinearGradient(0, 0, 640, 360);
        g.addColorStop(0, `hsl(${205 + p * 40}, 62%, 28%)`);
        g.addColorStop(1, `hsl(${270 + p * 30}, 55%, 46%)`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        for (let i = 0; i < 6; i++) ctx.fillRect(0, 40 + i * 52, 640, 8);
        ctx.fillStyle = '#ffe7c2';
        ctx.beginPath(); ctx.arc(110 + p * 430, 280 - Math.sin(p * Math.PI) * 120, 38, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.font = '700 46px sans-serif'; ctx.fillText('Test pattern A', 36, 84);
      } else if (kind === 'key') {
        ctx.fillStyle = '#16c60c'; ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = '#1963d8'; ctx.fillRect(0, 0, 70, 360); ctx.fillRect(570, 0, 70, 360);
        ctx.fillStyle = '#ff8a2a'; ctx.beginPath(); ctx.arc(320 + Math.sin(p * Math.PI * 2) * 70, 180, 86, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffd9a8'; ctx.beginPath(); ctx.arc(300 + Math.sin(p * Math.PI * 2) * 70, 160, 28, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.font = '700 30px sans-serif'; ctx.fillText('GREEN SCREEN TEST', 70, 332);
      } else {
        ctx.fillStyle = '#3c1e14'; ctx.fillRect(0, 0, 640, 360);
        for (let i = 0; i < 12; i++) {
          ctx.fillStyle = `hsl(${(i * 30 + p * 180) % 360}, 75%, 55%)`;
          ctx.fillRect(i * 56, 0, 46, 360);
        }
        ctx.fillStyle = 'rgba(10,10,14,0.8)'; ctx.fillRect(70, 118, 500, 124);
        ctx.fillStyle = '#ffffff'; ctx.font = '700 52px sans-serif'; ctx.fillText('Test pattern B', 104, 196);
      }
      if (p < 1) raf = requestAnimationFrame(draw);
    };
    draw();
    await new Promise((r) => setTimeout(r, seconds * 1000 + 250));
    cancelAnimationFrame(raf);
    rec.stop();
    await done;
    osc.stop();
    await ac.close();
    const blob = new Blob(chunks, { type: mime });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return btoa(bin);
  }, { kind, seconds });
  fs.writeFileSync(file, Buffer.from(base64, 'base64'));
  console.log('wrote', file, fs.statSync(file).size, 'bytes');
}

await recordClip(path.join(outDir, 'bg.webm'), 'bg', 3.2);
await recordClip(path.join(outDir, 'key.webm'), 'key', 3.2);
await recordClip(path.join(outDir, 'second.webm'), 'second', 3.2);

// A local photo: plain canvas test image.
const png = await page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 720; c.height = 720;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 720, 720); g.addColorStop(0, '#0c5b78'); g.addColorStop(1, '#7a2d1e');
  x.fillStyle = g; x.fillRect(0, 0, 720, 720);
  x.fillStyle = '#f6e3c5'; x.beginPath(); x.arc(360, 360, 170, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#2b1a10'; x.font = '700 76px sans-serif'; x.textAlign = 'center'; x.fillText('PHOTO', 360, 390);
  return c.toDataURL('image/png').split(',')[1];
});
fs.writeFileSync(path.join(outDir, 'photo.png'), Buffer.from(png, 'base64'));
console.log('wrote photo.png');

// A tiny test LUT: channel swap RGB -> BGR, so colour changes are easy to verify.
const N = 17;
let lut = `TITLE "Swap Red and Blue Test"\nLUT_3D_SIZE ${N}\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n`;
for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
  lut += `${(b / (N - 1)).toFixed(5)} ${(g / (N - 1)).toFixed(5)} ${(r / (N - 1)).toFixed(5)}\n`;
}
fs.writeFileSync(path.join(outDir, 'swap-rb.cube'), lut);
console.log('wrote swap-rb.cube');

await browser.close();
