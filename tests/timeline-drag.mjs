import { chromium } from 'playwright';
import path from 'node:path';
import assert from 'node:assert/strict';

const media = (f) => path.resolve('tests/media', f);
const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, LD_LIBRARY_PATH: process.env.CHROMELIBS, FONTCONFIG_FILE: '/tmp/chromelibs/fonts.conf' },
});
const context = await browser.newContext({ viewport: { width: 393, height: 852 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const wait = (ms = 250) => page.waitForTimeout(ms);
const ev = (fn, arg) => page.evaluate(fn, arg);
const clipState = (id) => ev((id) => {
  const s = window.__pocketcut.getState();
  const c = s.current.clips.find((c) => c.id === id);
  return { start: c.start, duration: c.duration, trackId: c.trackId, selected: s.selectedClipId, past: s.past.length, future: s.future.length, time: s.currentTime, zoom: s.zoom };
}, id);

try {
  await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__pocketcut?.getState().ready === true, null, { timeout: 15000 });
  await page.click('[data-testid="new-project"]');
  await page.fill('[data-testid="new-project-name"]', 'Drag Test');
  await page.click('[data-testid="aspect-16:9"]');
  await page.click('[data-testid="create-project"]');
  await page.waitForSelector('canvas.preview-canvas');
  await wait(1000);
  await page.click('[data-testid="tool-media"]');
  await page.setInputFiles('[data-testid="media-input"]', [media('bg.webm'), media('photo.png')]);
  await page.waitForFunction(() => window.__pocketcut.getState().assets.length === 2, null, { timeout: 30000 });
  const ids = await ev(() => {
    const s = window.__pocketcut.getState();
    const bg = s.assets.find((a) => a.name === 'bg'); const photo = s.assets.find((a) => a.name === 'photo');
    s.setCurrentTime(0);
    s.addClipFromAsset(bg.id);
    const st = window.__pocketcut.getState();
    st.setCurrentTime(st.current.clips[0].start + st.current.clips[0].duration);
    const photoId = window.__pocketcut.getState().addClipFromAsset(photo.id, 'v1');
    window.__pocketcut.getState().setCurrentTime(1.0);
    return { photoId, bgId: window.__pocketcut.getState().current.clips[0].id };
  });
  await wait(500);
  await page.click('[data-testid="tool-media"]'); // close sheet
  await wait(250);
  await page.click('button[aria-label="Fit timeline"]');
  await wait(500);

  // Select by tapping the clip body.
  const pastBeforeTap = (await clipState(ids.photoId)).past;
  let box = await page.locator(`[data-clip-id="${ids.photoId}"]`).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await wait(250);
  let st = await clipState(ids.photoId);
  assert.equal(st.selected, ids.photoId, 'tapping a clip selects it');
  assert.equal(st.past, pastBeforeTap, 'a tap without movement does not add history');
  console.log('tap-select ok; zoom', st.zoom.toFixed(1), 'px/s');

  // Move the photo clip to the right.
  const beforeMove = st;
  box = await page.locator(`[data-clip-id="${ids.photoId}"]`).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 45, box.y + box.height / 2, { steps: 10 });
  await wait(150);
  await page.mouse.up();
  await wait(400);
  st = await clipState(ids.photoId);
  console.log('move', beforeMove.start.toFixed(2), '->', st.start.toFixed(2));
  assert.ok(st.start > beforeMove.start + 0.5, 'dragging the clip body moves it in time');
  assert.ok(Math.abs(st.duration - beforeMove.duration) < 0.02, 'move keeps duration');
  assert.ok(st.past >= 1, 'move is one undo step');

  // Undo restores the start.
  await page.click('button[aria-label="Undo"]');
  await wait(350);
  st = await clipState(ids.photoId);
  assert.ok(Math.abs(st.start - beforeMove.start) < 0.02, 'undo restores clip start');

  // Trim the end from the right handle.
  await ev((id) => window.__pocketcut.getState().selectClip(id, false), ids.photoId);
  await wait(300);
  const handleR = page.locator(`[data-clip-id="${ids.photoId}"] .trim-handle.right`);
  assert.equal(await handleR.count(), 1, 'selected clip shows the right trim handle');
  const hr = await handleR.boundingBox();
  await page.mouse.move(hr.x + hr.width / 2, hr.y + hr.height / 2);
  await page.mouse.down();
  await page.mouse.move(hr.x + hr.width / 2 - 30, hr.y + hr.height / 2, { steps: 8 });
  await wait(150);
  await page.mouse.up();
  await wait(400);
  st = await clipState(ids.photoId);
  console.log('trim end duration', beforeMove.duration.toFixed(2), '->', st.duration.toFixed(2));
  assert.ok(Math.abs(st.start - beforeMove.start) < 0.02, 'trim end keeps start');
  assert.ok(st.duration < beforeMove.duration - 0.3, 'dragging the right handle shortens the clip');
  await page.click('button[aria-label="Undo"]');
  await wait(350);

  // Trim the start from the left handle.
  await ev((id) => window.__pocketcut.getState().selectClip(id, false), ids.photoId);
  await wait(300);
  const handleL = page.locator(`[data-clip-id="${ids.photoId}"] .trim-handle.left`);
  const hl = await handleL.boundingBox();
  await page.mouse.move(hl.x + hl.width / 2, hl.y + hl.height / 2);
  await page.mouse.down();
  await page.mouse.move(hl.x + hl.width / 2 + 25, hl.y + hl.height / 2, { steps: 8 });
  await wait(150);
  await page.mouse.up();
  await wait(400);
  st = await clipState(ids.photoId);
  console.log('trim start', beforeMove.start.toFixed(2), '->', st.start.toFixed(2), 'dur', st.duration.toFixed(2));
  assert.ok(st.start > beforeMove.start + 0.3, 'dragging the left handle moves the start later');
  assert.ok(st.duration < beforeMove.duration - 0.3, 'dragging the left handle shortens the clip');
  await page.click('button[aria-label="Undo"]');
  await wait(350);

  // Scrub the ruler.
  const ruler = await page.locator('.ruler').boundingBox();
  await page.mouse.click(ruler.x + 20, ruler.y + ruler.height / 2);
  await wait(300);
  st = await clipState(ids.photoId);
  assert.ok(st.time > 0.2 && st.time < 4, `tapping the ruler scrubs the playhead (time ${st.time.toFixed(2)})`);
  console.log('ruler scrub ok: time', st.time.toFixed(2));

  assert.equal(errors.length, 0, 'no console errors: ' + errors.slice(0, 2).join(' | '));
  console.log('DRAG TEST PASSED');
} catch (err) {
  console.error('DRAG TEST FAILED:', err?.stack || err);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
}
