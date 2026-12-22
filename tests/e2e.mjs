import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const root = process.cwd();
const media = (f) => path.join(root, 'tests/media', f);
const art = path.join(root, 'tests/artifacts');
fs.mkdirSync(art, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: [
    '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
  ],
  env: { ...process.env, LD_LIBRARY_PATH: process.env.CHROMELIBS, FONTCONFIG_FILE: '/tmp/chromelibs/fonts.conf' },
});
const context = await browser.newContext({ viewport: { width: 393, height: 852 }, acceptDownloads: true, permissions: ['microphone'] });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') { errors.push(m.text().slice(0, 400)); console.log('[console.error]', m.text().slice(0, 400)); }
});
page.on('pageerror', (e) => { errors.push('PAGEERROR ' + String(e).slice(0, 400)); console.log('[pageerror]', String(e).slice(0, 400)); });

const shot = async (name) => { await page.screenshot({ path: path.join(art, name) }); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms = 250) => page.waitForTimeout(ms);
const st = () => ev(() => {
  const s = window.__pocketcut.getState();
  const p = s.current;
  return p ? {
    screen: s.screen, time: s.currentTime, playing: s.playing, tool: s.tool, sheetOpen: s.sheetOpen, exportOpen: s.exportOpen,
    selectedClipId: s.selectedClipId, selectedTitleId: s.selectedTitleId, savedAt: s.savedAt, saveError: s.saveError,
    name: p.name, aspect: p.aspect, fps: p.fps, duration: p.duration, clips: p.clips, titles: p.titles, tracks: p.tracks,
    luts: p.luts, titlePresets: p.titlePresets, videoTrackCount: p.videoTrackCount, audioTrackCount: p.audioTrackCount,
    assets: s.assets.map(a => ({ id: a.id, name: a.name, kind: a.kind, duration: a.duration, width: a.width, height: a.height, hasAudio: a.hasAudio, hasThumb: !!a.thumbnail, size: a.size })),
    past: s.past.length, future: s.future.length, toast: s.toast?.text || null,
  } : { screen: s.screen, projects: s.projects.map(p => p.name) };
});
const setTime = async (t) => { await ev((t) => window.__pocketcut.getState().setCurrentTime(t), t); await wait(280); };
const selectClip = async (id, openTool = false) => { await ev(({ id, openTool }) => window.__pocketcut.getState().selectClip(id, openTool), { id, openTool }); await wait(200); };
const openTool = async (id) => {
  const s = await st();
  if (!(s.sheetOpen && s.tool === id)) { await page.click(`[data-testid="tool-${id}"]`); await wait(250); }
  await page.waitForSelector('.sheet', { timeout: 5000 });
};
const closeSheet = async () => { if ((await page.locator('.sheet').count()) > 0) { await page.click('.sheet .sheet-close'); await wait(200); } };
const setSlider = async (label, value) => {
  const input = page.locator(`.sheet input[type="range"][aria-label="${label}"]`).first();
  await input.waitFor({ timeout: 5000 });
  await input.evaluate((el, v) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  }, value);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup')));
  await wait(350);
};
const pixel = async (nx, ny) => ev(({ nx, ny }) => {
  const c = document.querySelector('canvas.preview-canvas');
  if (!c) return null;
  const tmp = document.createElement('canvas'); tmp.width = c.width; tmp.height = c.height;
  const ctx = tmp.getContext('2d'); ctx.drawImage(c, 0, 0);
  const d = ctx.getImageData(Math.floor(nx * (c.width - 1)), Math.floor(ny * (c.height - 1)), 1, 1).data;
  return [d[0], d[1], d[2], d[3]];
}, { nx, ny });
const closeModal = async () => { const b = page.locator('.modal .sheet-close'); if (await b.count()) { await b.first().click(); await wait(200); } };

try {
  // ---------- 1. Create project ----------
  await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__pocketcut?.getState().ready === true, null, { timeout: 15000 });
  await page.click('[data-testid="new-project"]');
  await page.fill('[data-testid="new-project-name"]', 'Mobile Test Cut');
  await page.click('[data-testid="aspect-16:9"]');
  await page.click('[data-testid="create-project"]');
  await page.waitForFunction(() => window.__pocketcut.getState().screen === 'editor' && document.querySelector('canvas.preview-canvas') && !window.__pocketcut.getState().current?.id?.startsWith('x'), null, { timeout: 15000 }).catch(() => {});
  await page.waitForSelector('canvas.preview-canvas', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('canvas.preview-canvas').width > 100, null, { timeout: 10000 });
  await wait(1200);
  let s = await st();
  assert.equal(s.screen, 'editor'); assert.equal(s.name, 'Mobile Test Cut'); assert.equal(s.aspect, '16:9'); assert.equal(s.fps, 30);
  assert.equal(s.tracks.length, 12, '6 video + 6 audio tracks exist; 3 + 3 active');
  assert.equal(s.videoTrackCount, 3); assert.equal(s.audioTrackCount, 3);
  assert.equal(await page.locator('.preview-error').count(), 0, 'no preview WebGL error');
  console.log('OK create project; tracks 12, counts', s.videoTrackCount, s.audioTrackCount);

  // ---------- 2. Media import (UI file input) ----------
  await openTool('media');
  await page.setInputFiles('[data-testid="media-input"]', [media('bg.webm'), media('key.webm'), media('second.webm'), media('photo.png'), media('music.wav')]);
  await page.waitForFunction(() => window.__pocketcut.getState().assets.length >= 5 && !document.querySelector('[data-testid="media-input"]')?.disabled, null, { timeout: 45000 });
  await wait(500);
  s = await st();
  assert.equal(s.assets.length, 5, 'five assets imported');
  for (const a of s.assets) {
    assert.ok(a.duration > 0.2, `${a.name} has duration (${a.duration})`);
    assert.ok(a.size > 1000, `${a.name} has size`);
    if (a.kind !== 'audio') assert.ok(a.hasThumb, `${a.name} has a thumbnail/poster`);
    console.log('asset', a.name, a.kind, a.duration.toFixed(2) + 's', a.width && `${a.width}x${a.height}`, 'audio=' + a.hasAudio);
  }
  assert.ok(s.assets.find(a => a.name === 'bg' && a.kind === 'video' && a.hasAudio), 'bg clip is video with sound');
  assert.ok(s.assets.find(a => a.name === 'music' && a.kind === 'audio' && a.duration > 6.5), 'music clip is audio');
  assert.ok(s.assets.find(a => a.name === 'photo' && a.kind === 'image' && Math.abs(a.duration - 3) < 0.01), 'photo is image, 3s default');
  await shot('01-media-sheet.png');

  // ---------- 3. Build timeline ----------
  const A = Object.fromEntries(s.assets.map(a => [a.name, a]));
  await setTime(0);
  await page.click('[data-testid="asset-bg"] button[aria-label="Add bg to the timeline"]');
  await wait(600);
  s = await st();
  assert.equal(s.clips.length, 1);
  const bgClip = s.clips[0];
  assert.equal(bgClip.trackId, 'v1'); assert.equal(bgClip.audioLinked, true);
  const tSecond = Math.round((bgClip.start + bgClip.duration) * 30) / 30;
  const keyEnd = Math.round(A['key'].duration * 30) / 30;
  const secondDur = Math.round(A['second'].duration * 30) / 30;
  const photoDur = 3;
  const tPhoto = Math.round(Math.max(tSecond + secondDur, keyEnd + 0.4) * 30) / 30;
  const ids = await ev(({ A, tSecond, tPhoto }) => {
    const st = window.__pocketcut.getState();
    st.setCurrentTime(0);
    const keyId = st.addClipFromAsset(A['key'].id, 'v2');
    window.__pocketcut.getState().setCurrentTime(tSecond);
    const secondId = window.__pocketcut.getState().addClipFromAsset(A['second'].id, 'v1');
    window.__pocketcut.getState().setCurrentTime(tPhoto);
    const photoId = window.__pocketcut.getState().addClipFromAsset(A['photo'].id, 'v1');
    window.__pocketcut.getState().setCurrentTime(0);
    const musicId = window.__pocketcut.getState().addClipFromAsset(A['music'].id);
    return { keyId, secondId, photoId, musicId, bgId: window.__pocketcut.getState().current.clips.find(c => c.name === 'bg').id };
  }, { A, tSecond, tPhoto });
  await wait(600);
  s = await st();
  assert.equal(s.clips.length, 5, '5 clips on the timeline');
  const keyClip = s.clips.find(c => c.id === ids.keyId); const secondClip = s.clips.find(c => c.id === ids.secondId);
  const photoClip = s.clips.find(c => c.id === ids.photoId); const musicClip = s.clips.find(c => c.id === ids.musicId);
  assert.equal(keyClip.trackId, 'v2'); assert.equal(secondClip.trackId, 'v1'); assert.equal(photoClip.trackId, 'v1'); assert.equal(musicClip.trackId, 'a1');
  assert.ok(Math.abs(secondClip.start - tSecond) < 0.04); assert.ok(Math.abs(photoClip.start - tPhoto) < 0.04);
  console.log('timeline built: duration', s.duration.toFixed(2), 'clips', s.clips.map(c => `${c.name}@${c.trackId}:${c.start.toFixed(2)}+${c.duration.toFixed(2)}`).join(' | '));
  await closeSheet();

  // ---------- 4. Chroma key + colour sampling ----------
  await setTime(1.0);
  const beforeKeyPx = await pixel(0.22, 0.12);
  console.log('pixel before key (should be green-ish):', beforeKeyPx);
  assert.ok(beforeKeyPx[1] > beforeKeyPx[0] + 50 && beforeKeyPx[1] > beforeKeyPx[2] + 50, 'V2 green clip covers V1 before keying');
  await selectClip(ids.keyId);
  await openTool('effects');
  await page.click('[data-testid="eyedropper-btn"]');
  await wait(250);
  const box = await page.locator('canvas.preview-canvas').boundingBox();
  await page.mouse.click(box.x + box.width * 0.22, box.y + box.height * 0.12);
  await wait(700);
  s = await st();
  let kc = s.clips.find(c => c.id === ids.keyId);
  assert.equal(kc.effects.chromaEnabled, true, 'eyedropper turns chroma key on');
  console.log('picked key colour', kc.effects.chromaColor);
  assert.ok(kc.effects.chromaColor[1] > 150 && kc.effects.chromaColor[1] > kc.effects.chromaColor[0] + 80, 'picked colour is green');
  const afterKeyPx = await pixel(0.22, 0.12);
  console.log('pixel after key (should show V1 blue):', afterKeyPx);
  assert.ok(afterKeyPx[2] > afterKeyPx[1] && afterKeyPx[2] > afterKeyPx[0], 'green removed; V1 shows through');
  await setSlider('Tolerance', 34);
  await page.selectOption('.sheet select[aria-label="Blend mode"]', 'screen');
  await wait(400);
  assert.equal((await st()).clips.find(c => c.id === ids.keyId).effects.blend, 'screen');
  await page.selectOption('.sheet select[aria-label="Blend mode"]', 'normal');
  await wait(300);
  await shot('02-chroma-key.png');

  // ---------- 5. Titles ----------
  await setTime(1.0);
  await closeSheet();
  await openTool('title');
  await page.click('[data-testid="add-title"]');
  await wait(400);
  await page.fill('[data-testid="title-text"]', 'PocketCut\nDemo');
  await page.locator('[data-testid="title-text"]').blur();
  await wait(500);
  s = await st();
  assert.equal(s.titles.length, 1);
  const titleId = s.titles[0].id;
  assert.equal(s.titles[0].text, 'PocketCut\nDemo');
  await page.selectOption('.sheet select[aria-label="Title font"]', 'Oswald');
  await setSlider('Size', 130);
  await setSlider('Border width', 6);
  await setSlider('Position Y', 0.72);
  // save a title preset
  await page.fill('.sheet input[aria-label="Preset name"]', 'Bold Outline');
  await page.getByRole('button', { name: /Save style/ }).click();
  await wait(300);
  s = await st();
  assert.equal(s.titlePresets.length, 1); assert.equal(s.titlePresets[0].name, 'Bold Outline');
  // drag title on the preview canvas
  const tBefore = { ...(await st()).titles[0] };
  const cbox = await page.locator('canvas.preview-canvas').boundingBox();
  const sx = cbox.x + cbox.width * tBefore.x; const sy = cbox.y + cbox.height * tBefore.y;
  await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(sx - cbox.width * 0.14, sy - cbox.height * 0.16, { steps: 8 }); await page.mouse.up();
  await wait(500);
  s = await st();
  const tAfter = s.titles[0];
  console.log('title drag', tBefore.x.toFixed(2), tBefore.y.toFixed(2), '->', tAfter.x.toFixed(2), tAfter.y.toFixed(2));
  assert.ok(Math.abs(tAfter.x - tBefore.x) > 0.05 && Math.abs(tAfter.y - tBefore.y) > 0.05, 'dragging the title changes x and y');
  assert.ok(tAfter.start <= 1.0 && tAfter.end > 1.0, 'title covers playhead');
  await shot('03-title-panel.png');
  await closeSheet();
  await wait(400);
  await shot('04-editor-with-title.png');

  // ---------- 6. Transform, keyframes & easing ----------
  await selectClip(ids.photoId);
  await setTime(tPhoto + 0.2);
  await openTool('clip');
  await setSlider('Scale', 1.35);
  await setSlider('Rotation', 12);
  await setSlider('Position X', 0.15);
  assert.ok((await page.locator('.sheet input[type="range"][aria-label="Position X"]').count()) === 1, 'Clip panel has Position X slider');
  // turn keyframes on for Position X at the first time
  await page.click('.sheet button[aria-label="Add keyframes for Position X"]');
  await wait(250);
  // move playhead and change value -> second key
  const tPhotoEnd = photoClip.start + photoClip.duration;
  await setTime(Math.min(tPhoto + 2.4, tPhotoEnd - 0.15));
  await setSlider('Position X', -0.25);
  await wait(300);
  s = await st();
  let pc = s.clips.find(c => c.id === ids.photoId);
  assert.equal(pc.keyframes.x?.length, 2, 'two Position X keys exist');
  assert.ok(pc.keyframes.x[0].v === 0.15 && Math.abs(pc.keyframes.x[1].v - (-0.25)) < 1e-6, 'key values stored at the playhead');
  // easing through the Keyframe panel
  await openTool('keyframe');
  const easeSelects = page.locator('.sheet .kf-row select');
  assert.ok(await easeSelects.count() >= 2, 'keyframe rows listed');
  await easeSelects.first().selectOption('inout');
  await wait(250);
  s = await st(); pc = s.clips.find(c => c.id === ids.photoId);
  assert.equal(pc.keyframes.x[0].ease, 'inout', 'easing saved on first key');
  // require ease in/out options exist
  const easeOptions = await easeSelects.first().locator('option').allTextContents();
  assert.deepEqual(easeOptions, ['Linear', 'Ease in', 'Ease out', 'Ease in-out']);
  // opacity keyframes in FX
  await openTool('effects');
  await page.click('.sheet button[aria-label="Add keyframes for Opacity"]');
  await wait(250);
  await setTime(tPhoto + 0.25);
  await setSlider('Opacity', 35);
  await wait(300);
  s = await st(); pc = s.clips.find(c => c.id === ids.photoId);
  assert.equal(pc.keyframes.opacity?.length, 2, 'opacity keys exist');
  console.log('opacity keys', JSON.stringify(pc.keyframes.opacity), 'effects.opacity', pc.effects.opacity);
  const kLow = pc.keyframes.opacity.find(k => Math.abs(k.t - 0.25) < 0.03);
  const kHigh = pc.keyframes.opacity.find(k => Math.abs(k.t - 2.4) < 0.03);
  assert.ok(kLow && Math.abs(kLow.v - 35) < 0.01, `opacity 35 key exists at 0.25s (got ${JSON.stringify(kLow)})`);
  assert.ok(kHigh && kHigh.v === 100, 'opacity 100 key exists at 2.4s');
  await shot('05-keyframes.png');
  console.log('transform + keyframes: x keys', JSON.stringify(pc.keyframes.x), 'opacity keys', JSON.stringify(pc.keyframes.opacity));

  // ---------- 7. Colour, LUT (pixel swap test) ----------
  // Turn the animations off again and reset the transform so the photo fills the frame for clean pixel checks.
  await openTool('clip');
  await page.click('.sheet button[aria-label="Remove keyframes for Position X"]');
  await wait(250);
  await setSlider('Position X', 0);
  await setSlider('Scale', 1);
  await setSlider('Rotation', 0);
  await openTool('effects');
  await page.click('.sheet button[aria-label="Remove keyframes for Opacity"]');
  await wait(250);
  await setSlider('Opacity', 100);
  s = await st(); pc = s.clips.find(c => c.id === ids.photoId);
  assert.equal(pc.keyframes.x, undefined, 'Position X animation removed');
  assert.equal(pc.keyframes.opacity, undefined, 'Opacity animation removed');
  // Move to a moment where only the photo clip is visible, and select it.
  await closeSheet();
  await setTime(tPhoto + 0.6);
  await selectClip(ids.photoId);
  await openTool('color');
  const pxBefore = await pixel(0.3, 0.12);
  await setSlider('Brightness', 35);
  const pxBright = await pixel(0.3, 0.12);
  console.log('brightness pixel', pxBefore, '->', pxBright);
  assert.ok(pxBright[0] + pxBright[1] + pxBright[2] > pxBefore[0] + pxBefore[1] + pxBefore[2] + 15, 'brightness raises pixel values');
  await setSlider('Brightness', 0);
  await setSlider('Contrast', 20);
  await setSlider('Saturation', -30);
  await setSlider('Temperature', 40);
  await setSlider('Tint', -25);
  await setSlider('Vignette', 55);
  s = await st(); pc = s.clips.find(c => c.id === ids.photoId);
  assert.ok(pc.color.contrast === 20 && pc.color.saturation === -30 && pc.color.temperature === 40 && pc.color.tint === -25 && pc.color.vignette === 55, 'colour fields saved');
  // LUT import
  await setSlider('Contrast', 0); await setSlider('Saturation', 0); await setSlider('Temperature', 0); await setSlider('Tint', 0); await setSlider('Vignette', 0);
  await wait(300);
  const lutBefore = await pixel(0.3, 0.12);
  await page.setInputFiles('[data-testid="lut-input"]', media('swap-rb.cube'));
  await page.waitForFunction(() => Object.keys(window.__pocketcut.getState().current.luts).length === 1, null, { timeout: 8000 });
  await wait(700);
  s = await st(); pc = s.clips.find(c => c.id === ids.photoId);
  assert.equal(Object.keys(s.luts).length, 1, 'LUT stored in project');
  assert.ok(pc.color.lutId, 'LUT assigned to clip');
  const lutAfter = await pixel(0.3, 0.12);
  console.log('LUT swap pixel', lutBefore, '->', lutAfter);
  assert.ok(lutBefore[2] > lutBefore[0] + 8, 'photo corner starts blue-ish');
  assert.ok(lutAfter[0] > lutAfter[2] + 8, 'swap-rb LUT makes red and blue swap (orientation correct)');
  await shot('06-colour-lut.png');

  // ---------- 8. Speed ----------
  await selectClip(ids.secondId);
  await setTime(tSecond + 0.2);
  await closeSheet();
  await openTool('speed');
  const durBefore = (await st()).clips.find(c => c.id === ids.secondId).duration;
  await page.locator('.sheet .chip-row button', { hasText: '2×' }).click();
  await wait(400);
  s = await st();
  const spClip = s.clips.find(c => c.id === ids.secondId);
  assert.equal(spClip.speed, 2, 'speed set to 2x');
  assert.ok(Math.abs(spClip.duration - durBefore / 2) < 0.08, `duration halves with 2x speed (${durBefore.toFixed(2)} -> ${spClip.duration.toFixed(2)})`);
  await page.getByRole('switch', { name: 'Reverse clip' }).click();
  await wait(400);
  assert.equal((await st()).clips.find(c => c.id === ids.secondId).reversed, true, 'reverse toggled');
  await page.getByRole('switch', { name: 'Reverse clip' }).click();
  await page.locator('.sheet .chip-row button', { hasText: '1×' }).click();
  await wait(400);
  s = await st(); assert.equal(s.clips.find(c => c.id === ids.secondId).speed, 1, 'speed back to 1x');
  console.log('speed test ok; duration restored', s.clips.find(c => c.id === ids.secondId).duration.toFixed(2));

  // ---------- 9. Transition on second clip ----------
  await selectClip(ids.secondId);
  await closeSheet();
  await openTool('transition');
  assert.equal(await page.locator('[data-testid="transition-dissolve"]').isDisabled(), false, 'dissolve enabled at an adjacent cut');
  await page.click('[data-testid="transition-dissolve"]');
  await wait(300);
  await setSlider('Transition length', 0.8);
  s = await st();
  const trClip = s.clips.find(c => c.id === ids.secondId);
  assert.equal(trClip.transitionIn?.type, 'dissolve', 'dissolve transition set');
  assert.ok(Math.abs(trClip.transitionIn.duration - 0.8) < 0.06, 'transition length 0.8s');
  // preview mid-transition without errors
  await setTime(tSecond + 0.4);
  await wait(500);
  const trPx = await pixel(0.5, 0.2);
  assert.ok(trPx && trPx[3] > 0, 'preview renders mid-transition');
  // try other transitions exist
  for (const type of ['fadeblack', 'slide', 'zoom', 'wipe']) {
    await page.click(`[data-testid="transition-${type}"]`); await wait(200);
    assert.equal((await st()).clips.find(c => c.id === ids.secondId).transitionIn.type, type, `${type} transition set`);
  }
  await page.click('[data-testid="transition-dissolve"]'); await wait(200);
  await shot('07-transition.png');
  await closeSheet();

  // ---------- 10. Audio: volume, fades, EQ, duck, voiceover ----------
  await selectClip(ids.musicId);
  await openTool('audio');
  await setSlider('Volume', 70);
  await setSlider('Fade in', 1.2);
  await setSlider('Fade out', 1.5);
  await setSlider('Low (200 Hz)', 6);
  await setSlider('Mid (1 kHz)', -3);
  await setSlider('High (6 kHz)', 4);
  await page.getByRole('switch', { name: 'Duck this music when video sound plays' }).click();
  await wait(300);
  await setSlider('Duck amount', 80);
  await setSlider('Sensitivity', 65);
  s = await st();
  let mc = s.clips.find(c => c.id === ids.musicId);
  assert.ok(Math.abs(mc.volume - 0.7) < 0.01 && Math.abs(mc.fadeIn - 1.2) < 0.06 && Math.abs(mc.fadeOut - 1.5) < 0.06, 'music volume and fades saved');
  assert.ok(mc.eqLow === 6 && mc.eqMid === -3 && mc.eqHigh === 4, 'EQ saved');
  assert.ok(mc.duck === true && mc.duckAmount === 80 && mc.duckSensitivity === 65, 'duck settings saved');
  // unlink a video clip's sound, then relink via Audio panel
  await setTime(0.5);
  await selectClip(ids.bgId);
  await wait(300);
  const unlinkBtn = page.getByRole('button', { name: /Unlink audio to an audio track/ });
  assert.ok(await unlinkBtn.count() > 0, 'unlink audio button shows for video with sound');
  await unlinkBtn.click();
  await wait(500);
  s = await st();
  const bgAfterUnlink = s.clips.find(c => c.id === ids.bgId);
  const audioPartner = s.clips.find(c => c.kind === 'audio' && c.linkedGroupId === bgAfterUnlink.linkedGroupId);
  assert.equal(bgAfterUnlink.audioLinked, false, 'video unlinked');
  assert.ok(audioPartner, 'separate audio clip exists after unlink');
  const relinkBtn = page.locator('.sheet .btn', { hasText: /Link back to|Unlink audio/ });
  if (await page.getByRole('button', { name: /Link back to the video clip/ }).count()) {
    await page.getByRole('button', { name: /Link back to the video clip/ }).click();
  } else if (await page.locator('.sheet .btn', { hasText: /Link back to/ }).count()) {
    await page.locator('.sheet .btn', { hasText: /Link back to/ }).first().click();
  } else {
    await ev(() => { const s = window.__pocketcut.getState(); const a = s.current.clips.find(c => c.kind === 'audio' && c.linkedGroupId); if (a) s.relinkAudio(a.id); });
  }
  await wait(500);
  s = await st();
  assert.equal(s.clips.some(c => c.kind === 'audio' && c.linkedGroupId === bgAfterUnlink.linkedGroupId), false, 'audio partner removed after relink');
  assert.equal(s.clips.find(c => c.id === ids.bgId).audioLinked, true, 'video sound linked again');
  console.log('audio controls + unlink/relink ok');

  // Voiceover with the fake microphone device
  await setTime(2.0);
  await selectClip(ids.musicId);
  await wait(200);
  const assetsBeforeVo = (await st()).assets.length;
  await page.click('[data-testid="voiceover-record"]');
  await page.waitForSelector('[data-testid="voiceover-stop"]', { timeout: 8000 });
  await wait(1400);
  await page.click('[data-testid="voiceover-stop"]');
  await page.waitForFunction((n) => window.__pocketcut.getState().assets.length > n, assetsBeforeVo, { timeout: 12000 });
  await wait(800);
  s = await st();
  const vo = s.assets.find(a => a.name.startsWith('Voiceover'));
  assert.ok(vo, 'voiceover asset created');
  const voClip = s.clips.find(c => c.assetId === vo.id);
  assert.ok(voClip && voClip.kind === 'audio', 'voiceover clip added to an audio lane');
  console.log('voiceover:', vo.name, 'dur', vo.duration.toFixed(2), 'on', voClip.trackId, 'at', voClip.start.toFixed(2));
  await shot('08-audio-panel.png');
  await closeSheet();

  // ---------- 11. Tracks: lock/hide/mute, add to 6+6, remove ----------
  // track menu via lane head
  await page.locator('.lane-head').filter({ hasText: /^V1/ }).first().click();
  await wait(250);
  await page.getByRole('switch', { name: 'Lock track' }).click();
  await wait(200);
  s = await st();
  assert.equal(s.tracks.find(t => t.id === 'v1').locked, true, 'V1 locked from lane menu');
  // locked track refuses split
  await setTime(tPhoto + 1.0);
  const beforeLockedSplit = (await st()).clips.length;
  await selectClip(ids.photoId);
  await ev(() => window.__pocketcut.getState().splitAtPlayhead());
  await wait(200);
  assert.equal((await st()).clips.length, beforeLockedSplit, 'locked track blocks split');
  await page.getByRole('switch', { name: 'Hide track' }).click();
  assert.equal((await st()).tracks.find(t => t.id === 'v1').hidden, true, 'V1 hidden');
  await closeModal();
  await page.locator('.lane-head').filter({ hasText: /^V1/ }).first().click();
  await wait(200);
  await page.getByRole('switch', { name: 'Hide track' }).click();
  await page.getByRole('switch', { name: 'Lock track' }).click();
  await closeModal();
  // audio mute via menu
  await page.locator('.lane-head').filter({ hasText: /^A1/ }).first().click();
  await wait(200);
  await page.getByRole('switch', { name: 'Mute track' }).click();
  assert.equal((await st()).tracks.find(t => t.id === 'a1').muted, true, 'A1 muted');
  await page.getByRole('switch', { name: 'Mute track' }).click();
  await closeModal();
  // grow to 6 + 6 with toolbar buttons then remove back to 3 + 3
  for (let i = 0; i < 3; i++) { await page.click('button[title^="Add a video track"]'); await wait(120); }
  for (let i = 0; i < 3; i++) { await page.click('button[title^="Add an audio track"]'); await wait(120); }
  s = await st();
  assert.equal(s.videoTrackCount, 6); assert.equal(s.audioTrackCount, 6, 'tracks grew to 6 + 6');
  for (let i = 0; i < 3; i++) { await ev(() => window.__pocketcut.getState().removeLastTrack('video')); await ev(() => window.__pocketcut.getState().removeLastTrack('audio')); }
  await wait(200);
  s = await st(); assert.equal(s.videoTrackCount, 3); assert.equal(s.audioTrackCount, 3, 'tracks back to 3 + 3');
  console.log('tracks lock/hide/mute and 6+6 growth ok');

  // ---------- 12. Split, duplicate, move, trim, undo/redo ----------
  await setTime(tPhoto + 1.0);
  await selectClip(ids.photoId);
  await ev(() => window.__pocketcut.getState().splitAtPlayhead());
  await wait(300);
  s = await st();
  assert.equal(s.clips.filter(c => c.name === 'photo').length, 2, 'split makes 2 photo clips');
  await page.click('button[aria-label="Undo"]'); await wait(200);
  assert.equal((await st()).clips.filter(c => c.name === 'photo').length, 1, 'undo reverses split');
  await page.click('button[aria-label="Redo"]'); await wait(200);
  assert.equal((await st()).clips.filter(c => c.name === 'photo').length, 2, 'redo restores split');
  await page.click('button[aria-label="Undo"]'); await wait(200);
  // duplicate the photo clip via Clip panel
  await selectClip(ids.photoId);
  await openTool('clip');
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await wait(400);
  s = await st();
  assert.equal(s.clips.filter(c => c.name === 'photo').length, 2, 'duplicate adds a copy after the clip');
  await page.click('button[aria-label="Undo"]'); await wait(250);
  // move second clip to V2 and trim its end via store (ground truth for timeline drag logic tested separately)
  await ev(({ id }) => window.__pocketcut.getState().moveClip(id, 'v2', 0.5), { id: ids.secondId });
  await wait(300);
  s = await st();
  assert.equal(s.clips.find(c => c.id === ids.secondId).trackId, 'v2', 'clip moves to another video lane');
  await page.click('button[aria-label="Undo"]'); await wait(250);
  s = await st();
  assert.equal(s.clips.find(c => c.id === ids.secondId).trackId, 'v1', 'undo restores lane');
  assert.ok(s.clips.find(c => c.id === ids.secondId).start >= tSecond - 0.05, 'second clip still at its cut');
  // frame stepping
  await closeSheet();
  await setTime(1.0);
  const tc0 = await page.locator('[data-testid="timecode"]').textContent();
  await page.click('button[aria-label="Step forward one frame"]'); await wait(200);
  const tc1 = await page.locator('[data-testid="timecode"]').textContent();
  await page.click('button[aria-label="Step back one frame"]'); await wait(200);
  const tc2 = await page.locator('[data-testid="timecode"]').textContent();
  assert.notEqual(tc0, tc1); assert.equal(tc0, tc2, 'frame step forward/back returns to the same frame');
  // playback
  await setTime(0.2);
  await page.click('[data-testid="play-btn"]');
  await wait(900);
  s = await st();
  assert.equal(s.playing, true, 'playback runs');
  assert.ok(s.time > 0.6, `playhead advanced during playback (${s.time.toFixed(2)})`);
  await page.click('[data-testid="play-btn"]');
  await wait(300);
  s = await st();
  assert.equal(s.playing, false, 'playback pauses');
  const pausedAt = s.time;
  await wait(400);
  assert.ok(Math.abs((await st()).time - pausedAt) < 0.05, 'time stops when paused');
  console.log('editing actions, frame step, playback ok (paused at', pausedAt.toFixed(2) + 's)');

  // ---------- 13. Save / reload persistence ----------
  await page.waitForFunction(() => window.__pocketcut.getState().savedAt && !window.__pocketcut.getState().saving, null, { timeout: 10000 });
  await wait(500);
  const beforeReload = await st();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__pocketcut?.getState().ready === true, null, { timeout: 15000 });
  await wait(500);
  await shot('09-home-with-project.png');
  assert.ok(await page.locator('[data-testid="project-card-Mobile Test Cut"]').count() === 1, 'project persists in IndexedDB after reload');
  await page.locator('[data-testid="project-card-Mobile Test Cut"] .project-actions button', { hasText: 'Open' }).click();
  await page.waitForFunction(() => window.__pocketcut.getState().screen === 'editor', null, { timeout: 10000 });
  await page.waitForSelector('canvas.preview-canvas', { timeout: 10000 });
  await wait(1200);
  s = await st();
  assert.equal(s.clips.length, beforeReload.clips.length, 'clips persist after reload');
  assert.equal(s.titles.length, 1, 'title persists after reload');
  assert.equal(Object.keys(s.luts).length, 1, 'LUT persists after reload');
  assert.equal(s.assets.length, beforeReload.assets.length, 'assets persist after reload');
  console.log('reload persistence ok:', s.clips.length, 'clips,', s.assets.length, 'assets, duration', s.duration.toFixed(2));

  // ---------- 14. Landscape layout screenshot ----------
  await page.setViewportSize({ width: 852, height: 393 });
  await setTime(1.0);
  await openTool('effects');
  await wait(500);
  await shot('10-landscape-sheet.png');
  await page.setViewportSize({ width: 393, height: 852 });
  await closeSheet();
  await wait(300);

  // ---------- 15. Export: capabilities, default 720p, cancel, WebM 480p ----------
  await page.click('[data-testid="open-export"]');
  await page.waitForSelector('[data-testid="capabilities"]', { timeout: 15000 });
  const capsText = await page.locator('[data-testid="capabilities"]').innerText();
  const pathText = await page.locator('[data-testid="export-path"]').innerText();
  console.log('capabilities:\n' + capsText.replace(/\n+/g, ' | '));
  console.log('export path:', pathText);
  assert.ok((await page.locator('[aria-label="Export resolution"] .seg-btn.active').innerText()).includes('720'), 'default resolution is 720p');
  const resButtons = await page.locator('[aria-label="Export resolution"] .seg-btn').allInnerTexts();
  assert.equal(resButtons.length, 3, '480p, 720p and 1080p offered');
  const fmtActive = await page.locator('[aria-label="Export format"] .seg-btn.active').innerText();
  if (fmtActive.includes('WebM')) {
    assert.ok(pathText.includes('WebM fallback'), 'path banner explains the WebM fallback');
  } else {
    assert.ok(pathText.includes('MP4'), 'path banner shows the MP4 path');
  }
  await shot('11-export-modal.png');
  const reuseExport = process.env.REUSE_EXPORT === '1' && fs.existsSync(path.join(art, 'export-test.webm'));
  if (reuseExport) {
    console.log('REUSE_EXPORT: skipping the slow software encode; using existing tests/artifacts/export-test.webm');
  } else {
    // Choose 480p, low quality for a faster desktop test
    await page.locator('[aria-label="Export resolution"] .seg-btn', { hasText: '480p' }).click();
    await page.locator('[aria-label="Export quality"] .seg-btn', { hasText: 'Low' }).click();
    // Cancel test first
    await page.click('[data-testid="export-start"]');
    await wait(700);
    if (await page.locator('[data-testid="export-cancel"]').count()) {
      await page.click('[data-testid="export-cancel"]');
      await page.getByText('Export cancelled. Nothing was saved.').waitFor({ timeout: 15000 });
      console.log('export cancel ok');
    } else {
      console.log('export finished before cancel; continuing to await result');
    }
    if (!(await page.locator('[data-testid="export-result"]').count())) {
      // Real export; wait for download
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 300000 }),
        page.click('[data-testid="export-start"]'),
      ]);
      const exportPath = path.join(art, 'export-test.webm');
      await download.saveAs(exportPath);
      await page.waitForSelector('[data-testid="export-result"]', { timeout: 60000 });
      const resultText = await page.locator('[data-testid="export-result"]').innerText();
      console.log('export result:', resultText.replace(/\n+/g, ' | '));
      console.log('downloaded', download.suggestedFilename(), '->', exportPath, fs.statSync(exportPath).size, 'bytes');
      await shot('12-export-result.png');
      assert.ok(fs.statSync(exportPath).size > 20000, 'exported file is not empty');
    } else {
      console.log('export result present from first run');
    }
  }
  // close export modal
  await page.click('.export-modal .sheet-close').catch(() => {});
  await wait(300);

  // ---------- 16. Project file export / import round trip ----------
  // The editor saves on exit, so no explicit save is needed here.
  await page.click('button[aria-label="Back to projects"]');
  await page.waitForFunction(() => window.__pocketcut.getState().screen === 'home', null, { timeout: 15000 });
  await wait(600);
  {
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      page.click('button[aria-label="Export Mobile Test Cut as a file"]'),
    ]);
    const pcFile = path.join(art, 'Mobile Test Cut.pocketcut');
    await dl.saveAs(pcFile);
    console.log('project file', dl.suggestedFilename(), fs.statSync(pcFile).size, 'bytes');
    assert.ok(fs.statSync(pcFile).size > 500000, 'project file includes the media');
    await page.setInputFiles('[data-testid="project-import-input"]', pcFile);
    await page.waitForFunction(() => window.__pocketcut.getState().screen === 'editor' && window.__pocketcut.getState().current?.name?.includes('imported'), null, { timeout: 30000 }).catch(() => {});
    await page.waitForFunction(() => window.__pocketcut.getState().screen === 'editor', null, { timeout: 30000 });
    await page.waitForSelector('canvas.preview-canvas', { timeout: 10000 });
    await wait(1200);
    const imp = await st();
    console.log('imported project:', imp.name, 'clips', imp.clips.length, 'assets', imp.assets.length, 'titles', imp.titles.length, 'luts', Object.keys(imp.luts).length);
    assert.ok(imp.clips.length === beforeReload.clips.length, 'imported project has the same clips');
    assert.ok(imp.assets.length === beforeReload.assets.length, 'imported project has the same assets');
    assert.ok(imp.titles.length === 1 && Object.keys(imp.luts).length === 1, 'imported project keeps titles and LUT');
    assert.notEqual(imp.name, 'Mobile Test Cut', 'import creates a separate project');
    await shot('13-imported-project.png');
  }

  console.log('CONSOLE ERRORS (' + errors.length + '):', JSON.stringify(errors.slice(0, 8)));
  assert.equal(errors.filter(e => !e.includes('favicon')).length, 0, 'no console errors during the run');
  console.log('ALL PASSED');
} catch (err) {
  console.error('TEST FAILED:', err && err.stack || err);
  await shot('99-failure.png').catch(() => {});
  try { console.log('STATE AT FAILURE:', JSON.stringify(await st()).slice(0, 2500)); } catch {}
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
}
