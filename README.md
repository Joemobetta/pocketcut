# PocketCut

PocketCut is a phone-first video editor that runs fully in the browser. Import clips from your phone, build a multitrack timeline, add titles, colour, effects and sound, then export a video. All media and edits stay on the device. No account, no upload and no paid service.

**Live app:** https://pocketcut-dya.pages.dev (Cloudflare Pages)

## What is inside

- **Stack:** React + Vite + TypeScript, Zustand for state, PixiJS v8 (WebGL2) for the compositor, WebCodecs + Mediabunny for decoding, encoding and muxing, Web Audio for the mixer and voiceover, `idb` for IndexedDB storage, `@zip.js/zip.js` for `.pocketcut` project files, bundled Inter and Oswald fonts (no external assets or generated art).
- **Projects:** 16:9, 9:16, 1:1 and 4:5; 24/30/60 fps; rename, duplicate and delete; IndexedDB autosave; `.pocketcut` export and import (includes media); undo and redo.
- **Media:** import video, photos and audio with thumbnail/poster, duration and name. Photos default to 3 seconds.
- **Timeline:** 3 video + 3 audio lanes shown, grow to 6 + 6; trim handles, move across lanes of the same kind, split, duplicate, delete, snapping; linked audio can be unlinked and relinked; lane menu for lock, hide and mute; scrub, zoom buttons and pinch zoom; the title lane holds stacked title layers.
- **Preview:** WebGL2 canvas with play/pause, frame step, and a low-resolution preview canvas that shares the export compositor. Export renders every frame at full output size.
- **Transitions:** dissolve, fade to black, slide, zoom and wipe with a length between 0.2 and 2 seconds on the incoming clip. The cut length does not change.
- **Titles:** several layers at once; text, font, size, fill, border, shadow, position sliders and drag on the preview, start/end time, saved presets.
- **Colour:** brightness, contrast, saturation, temperature, tint and vignette; `.cube` 3D LUTs (2 to 65 points) stored inside the project.
- **Effects and keyframes:** chroma key with eyedropper and tolerance/softness, blur, opacity, blend modes. Keyframes with linear, ease in, ease out and ease in-out on position, scale, rotation, opacity and effect/colour values. Speed presets 0.25× to 4× and reverse (sound follows speed; pitch correction is not included).
- **Audio:** volume, fade in/out, 3-band EQ, auto-duck music under video sound, and voiceover recording from the microphone while the timeline plays.
- **Export:** checks WebCodecs encoders and shows the supported path before export starts. MP4 (H.264 + AAC) is used when both are offered; otherwise WebM (VP9 or VP8 + Opus) is the fallback. 720p default, 480p and 1080p options, three quality levels, progress bar, cancel, and download to the phone. Files over the OPFS path stream to disk instead of filling memory.

## Run locally

```bash
npm install
npm run dev      # http://localhost:3000, also listens on the local network
npm run build    # type-check and production build into dist/
npm run preview  # serve the production build
npm run typecheck
```

Use a current Android Chrome for the full WebCodecs path. The app needs WebGL2, WebCodecs and IndexedDB.

## Tests in this repo

`tests/` holds the media generator and Playwright checks used during development. Test media is not committed: create `tests/media/` with the canvas/MediaRecorder clips, a small WAV and a swap-red-blue `.cube` using `tests/make-media.mjs` (browser part) plus the short WAV/LUT steps described in `tests/e2e.mjs`. Screenshots and exports are written to `tests/artifacts/` (ignored by git).

- `tests/e2e.mjs`: creates a project, imports the test media, builds the timeline, keys a green screen (pixel check), adds a title and drags it, checks transform/opacity keyframes and easing, colour sliders and a LUT (pixel swap check), speed, transitions, audio controls, unlink/relink, voiceover, lane lock/hide/mute, growing tracks to 6 + 6, split/duplicate/undo/redo, playback, reload persistence, landscape layout, export capability check, export, and `.pocketcut` export/import. Set `REUSE_EXPORT=1` to skip the slow software encode when `tests/artifacts/export-test.webm` already exists.
- `tests/timeline-drag.mjs`: real pointer drags for select, move, trim both ends, undo and ruler scrub.
- `tests/make-media.mjs`: creates the browser-recorded test clips and WAV (run it when test media is missing).

The tests need a Playwright Chromium with WebGL2 (software rendering is enough) and the env var `CHROMELIBS` pointing at the library path on Linux, plus a microphone permission flag for the voiceover check.

## Test results from this build

Run locally in headless Chromium with SwiftShader software WebGL2:

- Full flow passes with zero console errors. Export produced a 9.8 s WebM: 854×480 VP9 at 30 fps plus 48 kHz stereo Opus.
- MP4 was **not available** in this Chromium build because it has no AAC encoder, so the live MP4 (H.264 + AAC) path was not run here. The capability check correctly reported the WebM fallback. Test MP4 on a real Android Chrome device before relying on it.
- Voiceover was tested with Chrome's fake microphone device; shooting on a real phone with the real microphone and headphones is still a manual check.
- Performance on a physical phone (especially 1080p export) was not measured.

## Left for a later pass

- Import conversion (for example HEVC or formats the browser cannot decode, via ffmpeg.wasm) and more container formats.
- Pitch-corrected speed changes and speed ramps.
- 1D `.cube` LUTs; 3D LUTs from 2 to 65 points are supported now.
- Audio waveforms are cached per asset; louder/quiet auto-duck thresholds are simple RMS; a sidechain compressor would be smoother.
- Waveforms for recorded voiceovers and trimming/moving by numeric time entry.
- Export presets per social app, subtitles/SRT, and direct share sheet integration.
- Automated tests on a real Android device farm and in Firefox/Safari (WebCodecs support differs).

## Project layout

```
src/
  engine/       compositor.ts (PixiJS WebGL2 filters, transitions, titles) and export.ts (WebCodecs + Mediabunny)
  lib/          defaults.ts, media.ts, audio.ts, lut.ts, projectFile.ts
  components/   Editor, Preview, Timeline, InspectorSheet, ExportModal, ProjectManager, panels/*
  store.ts      Zustand store, undo/redo, autosave
  db.ts         IndexedDB schema and helpers
tests/          media generator, Playwright checks, test media
```
