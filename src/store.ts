import { create } from 'zustand';
import type {
  AnimProp, Asset, Clip, EaseType, Keyframe, Lut, Project, TitleLayer, TitlePreset, Track, TrackKind, TransitionType,
} from './types';
import { MAX_TRACKS, ANIM_PROPS } from './types';
import {
  clamp, createClip, createProject, createTitle, deepClone, evalAnimValue, evalKeyframes, findTrack, refreshDuration, round, setAnimValueAt, snapTime, staticAnimValue, uid,
} from './lib/defaults';
import { deleteProjectDeep, getAssets, getProject, listProjects, putAsset, putLut, putProject } from './db';

export type ToolId = 'media' | 'clip' | 'transition' | 'title' | 'color' | 'effects' | 'keyframe' | 'audio' | 'speed';

interface Toast { id: number; text: string; kind: 'info' | 'error' | 'success' }

interface StoreState {
  ready: boolean;
  projects: Project[];
  current: Project | null;
  assets: Asset[];
  screen: 'home' | 'editor';
  past: Project[];
  future: Project[];
  gestureBase: Project | null;
  selectedClipId: string | null;
  selectedTitleId: string | null;
  currentTime: number;
  playing: boolean;
  tool: ToolId;
  sheetOpen: boolean;
  zoom: number;
  snapEnabled: boolean;
  saving: boolean;
  savedAt: number | null;
  saveError: string | null;
  toast: Toast | null;
  exportOpen: boolean;
  eyedropper: boolean;
  storagePersisted: boolean | null;

  init: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  createProject: (name: string, aspect: Project['aspect'], fps: number) => Promise<string>;
  openProject: (id: string) => Promise<void>;
  closeProject: () => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  duplicateProject: (id: string) => Promise<void>;
  renameProject: (id: string, name: string) => Promise<void>;
  setAssets: (assets: Asset[]) => void;
  addAsset: (asset: Asset) => void;
  removeAsset: (assetId: string) => Promise<void>;
  saveNow: () => Promise<void>;

  commit: (label: string, mutator: (draft: Project) => void) => void;
  preview: (mutator: (draft: Project) => void) => void;
  beginGesture: () => void;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;

  setCurrentTime: (t: number) => void;
  setPlaying: (playing: boolean) => void;
  selectClip: (id: string | null, openTool?: boolean) => void;
  selectTitle: (id: string | null, openTool?: boolean) => void;
  setTool: (tool: ToolId, open?: boolean) => void;
  setSheetOpen: (open: boolean) => void;
  setZoom: (zoom: number) => void;
  setSnapEnabled: (snap: boolean) => void;
  showToast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id?: number) => void;
  setExportOpen: (open: boolean) => void;
  setEyedropper: (on: boolean) => void;

  addClipFromAsset: (assetId: string, trackId?: string) => string | null;
  splitAtPlayhead: () => void;
  removeClip: (clipId: string) => void;
  duplicateClip: (clipId: string) => void;
  moveClip: (clipId: string, trackId: string, start: number) => void;
  trimClip: (clipId: string, edge: 'start' | 'end', time: number) => void;
  patchClip: (clipId: string, patch: Partial<Clip>) => void;
  previewClip: (clipId: string, patch: Partial<Clip>) => void;
  setAnimProp: (clipId: string, prop: AnimProp, value: number) => void;
  toggleKeyframes: (clipId: string, prop: AnimProp) => void;
  addKeyframeAt: (clipId: string, prop: AnimProp) => void;
  removeKeyframe: (clipId: string, prop: AnimProp, index: number) => void;
  setKeyframeEase: (clipId: string, prop: AnimProp, index: number, ease: EaseType) => void;
  clearKeyframes: (clipId: string, prop: AnimProp) => void;
  setClipSpeed: (clipId: string, speed: number, reversed?: boolean) => void;
  setTransition: (clipId: string, type: TransitionType | null, duration?: number) => void;
  unlinkAudio: (videoClipId: string) => void;
  relinkAudio: (audioClipId: string) => void;
  toggleTrackFlag: (trackId: string, key: 'locked' | 'hidden' | 'muted') => void;
  addTrack: (kind: TrackKind) => void;
  removeLastTrack: (kind: TrackKind) => void;
  addTitle: () => void;
  updateTitle: (id: string, patch: Partial<TitleLayer>) => void;
  previewTitle: (id: string, patch: Partial<TitleLayer>) => void;
  deleteTitle: (id: string) => void;
  duplicateTitle: (id: string) => void;
  saveTitlePreset: (name: string) => void;
  applyTitlePreset: (presetId: string) => void;
  deleteTitlePreset: (presetId: string) => void;
  addLutToClip: (clipId: string, lut: Lut) => Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let toastSeq = 1;

function trackOrder(project: Project, kind: TrackKind, index: number): Track {
  return project.tracks.find((t) => t.kind === kind && t.index === index)!;
}

function overlaps(aStart: number, aDur: number, bStart: number, bDur: number): boolean {
  return aStart < bStart + bDur - 1e-4 && bStart < aStart + aDur - 1e-4;
}

/** Find the nearest start time in [0, infinity) where a clip of length dur fits without overlap. */
export function fitStartInTrack(others: { start: number; duration: number }[], desired: number, dur: number): number {
  const sorted = [...others].sort((a, b) => a.start - b.start);
  const gaps: [number, number][] = [];
  let cursor = 0;
  for (const c of sorted) {
    if (c.start - cursor >= dur - 1e-4) gaps.push([cursor, c.start]);
    cursor = Math.max(cursor, c.start + c.duration);
  }
  gaps.push([cursor, Infinity]);
  let best = Infinity;
  let bestDist = Infinity;
  for (const [lo, hi] of gaps) {
    const candidate = clamp(desired, lo, hi === Infinity ? Math.max(lo, desired) : hi - dur);
    const dist = Math.abs(candidate - desired);
    if (dist < bestDist) { bestDist = dist; best = candidate; }
  }
  return Math.max(0, best === Infinity ? Math.max(0, cursor) : best);
}

function groupClips(project: Project, clipId: string): Clip[] {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return [];
  if (!clip.linkedGroupId) return [clip];
  return project.clips.filter((c) => c.linkedGroupId === clip.linkedGroupId);
}

function isTrackLocked(project: Project, trackId: string): boolean {
  return !!findTrack(project, trackId)?.locked;
}

function clampTitles(project: Project): void {
  for (const t of project.titles) {
    t.start = Math.max(0, t.start);
    t.end = Math.max(t.start + 0.2, t.end);
  }
}

function shiftKeysForSplit(keys: Keyframe[] | undefined, at: number, side: 'left' | 'right'): Keyframe[] | undefined {
  if (!keys || keys.length === 0) return undefined;
  if (side === 'left') {
    const kept = keys.filter((k) => k.t <= at + 1e-6);
    return kept.length ? kept : [{ ...keys[0], t: at }];
  }
  const kept = keys.filter((k) => k.t >= at - 1e-6).map((k) => ({ ...k, t: round(Math.max(0, k.t - at), 3) }));
  return kept.length ? kept : undefined;
}

export const useStore = create<StoreState>((set, get) => {
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    set({ saving: true });
    saveTimer = setTimeout(() => { void get().saveNow(); }, 350);
  };

  const afterProjectChange = (extra?: Partial<StoreState>) => {
    const { current, selectedClipId, selectedTitleId, currentTime } = get();
    if (!current) return;
    const clipOk = selectedClipId && current.clips.some((c) => c.id === selectedClipId);
    const titleOk = selectedTitleId && current.titles.some((t) => t.id === selectedTitleId);
    set({
      selectedClipId: clipOk ? selectedClipId : null,
      selectedTitleId: titleOk ? selectedTitleId : (selectedClipId ? null : selectedTitleId),
      currentTime: clamp(currentTime, 0, Math.max(0.1, current.duration)),
      ...extra,
    });
  };

  const pushHistory = (previous: Project) => {
    const { past } = get();
    set({ past: [...past.slice(-59), previous], future: [] });
  };

  return {
    ready: false,
    projects: [],
    current: null,
    assets: [],
    screen: 'home',
    past: [],
    future: [],
    gestureBase: null,
    selectedClipId: null,
    selectedTitleId: null,
    currentTime: 0,
    playing: false,
    tool: 'clip',
    sheetOpen: false,
    zoom: 70,
    snapEnabled: true,
    saving: false,
    savedAt: null,
    saveError: null,
    toast: null,
    exportOpen: false,
    eyedropper: false,
    storagePersisted: null,

    init: async () => {
      try {
        const projects = await listProjects();
        let persisted: boolean | null = null;
        try {
          if (navigator.storage && typeof navigator.storage.persist === 'function') {
            persisted = (await navigator.storage.persisted()) || false;
          }
        } catch { persisted = null; }
        set({ projects, ready: true, storagePersisted: persisted });
      } catch (err) {
        console.error('init failed', err);
        set({ ready: true });
        get().showToast('Could not open local storage. Check that private browsing is off.', 'error');
      }
    },

    refreshProjects: async () => {
      const projects = await listProjects();
      set({ projects });
    },

    createProject: async (name, aspect, fps) => {
      const project = createProject(name, aspect, fps);
      await putProject(project);
      set({ projects: [project, ...get().projects] });
      return project.id;
    },

    openProject: async (id) => {
      const project = await getProject(id);
      if (!project) { get().showToast('Project not found.', 'error'); return; }
      const assets = await getAssets(id);
      set({
        current: project, assets, screen: 'editor', past: [], future: [], gestureBase: null,
        selectedClipId: null, selectedTitleId: null, currentTime: 0, playing: false, tool: 'clip',
        sheetOpen: false, zoom: 70, exportOpen: false, eyedropper: false, saveError: null,
      });
    },

    closeProject: async () => {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (get().current) await get().saveNow();
      set({ current: null, assets: [], screen: 'home', playing: false, sheetOpen: false, exportOpen: false, past: [], future: [], gestureBase: null, selectedClipId: null, selectedTitleId: null });
      await get().refreshProjects();
    },

    deleteProject: async (id) => {
      await deleteProjectDeep(id);
      set({ projects: get().projects.filter((p) => p.id !== id) });
    },

    duplicateProject: async (id) => {
      const source = await getProject(id);
      if (!source) return;
      const assets = await getAssets(id);
      const copy = deepClone(source);
      copy.id = uid('proj');
      copy.name = `${source.name} copy`;
      copy.createdAt = Date.now();
      copy.updatedAt = Date.now();
      const assetMap = new Map<string, string>();
      for (const asset of assets) {
        const newAssetId = uid('asset');
        assetMap.set(asset.id, newAssetId);
        await putAsset({ ...asset, id: newAssetId, projectId: copy.id }, undefined);
      }
      for (const clip of copy.clips) clip.assetId = assetMap.get(clip.assetId) ?? clip.assetId;
      await putProject(copy);
      set({ projects: [copy, ...get().projects] });
    },

    renameProject: async (id, name) => {
      const clean = name.trim() || 'Untitled project';
      const list = get().projects.map((p) => (p.id === id ? { ...p, name: clean, updatedAt: Date.now() } : p));
      set({ projects: list });
      if (get().current?.id === id) {
        get().commit('Rename project', (d) => { d.name = clean; });
      } else {
        const p = await getProject(id);
        if (p) { p.name = clean; p.updatedAt = Date.now(); await putProject(p); }
      }
    },

    setAssets: (assets) => set({ assets }),
    addAsset: (asset) => set({ assets: [...get().assets, asset] }),
    removeAsset: async (assetId) => {
      const asset = get().assets.find((a) => a.id === assetId);
      if (!asset) return;
      get().commit('Remove media', (d) => {
        const ids = new Set(d.clips.filter((c) => c.assetId === assetId).map((c) => c.id));
        d.clips = d.clips.filter((c) => c.assetId !== assetId);
        d.clips = d.clips.filter((c) => !c.linkedGroupId || !d.clips.some((x) => x.assetId === assetId && x.linkedGroupId === c.linkedGroupId));
        if (ids.size) refreshDuration(d);
      });
      set({ assets: get().assets.filter((a) => a.id !== assetId) });
      const { db } = await import('./db');
      const database = await db();
      await database.delete('assets', assetId);
      const stillUsed = (await database.getAll('assets')).some((a) => a.mediaId === asset.mediaId);
      if (!stillUsed) await database.delete('media', asset.mediaId);
    },

    saveNow: async () => {
      const current = get().current;
      if (!current) { set({ saving: false }); return; }
      try {
        await putProject(current);
        set({ saving: false, savedAt: Date.now(), saveError: null });
        const projects = get().projects.map((p) => (p.id === current.id ? current : p));
        if (!projects.some((p) => p.id === current.id)) projects.unshift(current);
        set({ projects: projects.sort((a, b) => b.updatedAt - a.updatedAt) });
      } catch (err) {
        console.error('save failed', err);
        set({ saving: false, saveError: 'Save failed. Storage may be full.' });
      }
    },

    commit: (_label, mutator) => {
      const { current } = get();
      if (!current) return;
      const previous = deepClone(current);
      const draft = deepClone(current);
      mutator(draft);
      refreshDuration(draft);
      clampTitles(draft);
      draft.updatedAt = Date.now();
      pushHistory(previous);
      set({ current: draft, gestureBase: null });
      afterProjectChange();
      scheduleSave();
    },

    preview: (mutator) => {
      const { current } = get();
      if (!current) return;
      const draft = deepClone(current);
      mutator(draft);
      refreshDuration(draft);
      clampTitles(draft);
      draft.updatedAt = Date.now();
      set({ current: draft });
      afterProjectChange();
      if (!get().gestureBase) scheduleSave();
    },

    beginGesture: () => {
      const { current, gestureBase } = get();
      if (!current || gestureBase) return;
      set({ gestureBase: deepClone(current) });
    },

    endGesture: () => {
      const { current, gestureBase } = get();
      if (!current || !gestureBase) return;
      set({ gestureBase: null });
      if (JSON.stringify(current) !== JSON.stringify(gestureBase)) {
        pushHistory(gestureBase);
        scheduleSave();
      }
    },

    undo: () => {
      const { past, current, future } = get();
      if (!current || past.length === 0) return;
      const previous = past[past.length - 1];
      set({ past: past.slice(0, -1), current: previous, future: [deepClone(current), ...future].slice(0, 60), gestureBase: null });
      afterProjectChange();
      scheduleSave();
    },

    redo: () => {
      const { past, current, future } = get();
      if (!current || future.length === 0) return;
      const next = future[0];
      set({ past: [...past, deepClone(current)].slice(-60), current: next, future: future.slice(1), gestureBase: null });
      afterProjectChange();
      scheduleSave();
    },

    setCurrentTime: (t) => {
      const d = get().current?.duration ?? 0;
      set({ currentTime: clamp(t, 0, Math.max(0, d)) });
    },
    setPlaying: (playing) => set({ playing }),

    selectClip: (id, openTool = false) => {
      const project = get().current;
      if (!id || !project) { set({ selectedClipId: null, selectedTitleId: null }); return; }
      const clip = project.clips.find((c) => c.id === id);
      if (!clip) return;
      const tool: ToolId = openTool ? (clip.kind === 'audio' ? 'audio' : 'clip') : get().tool;
      set({ selectedClipId: id, selectedTitleId: null, tool, sheetOpen: openTool ? true : get().sheetOpen, eyedropper: false });
    },

    selectTitle: (id, openTool = false) => {
      if (!id) { set({ selectedTitleId: null }); return; }
      const title = get().current?.titles.find((t) => t.id === id);
      const t = get().currentTime;
      const outside = !!title && (t < title.start - 1e-4 || t >= title.end - 1e-4);
      set({
        selectedTitleId: id, selectedClipId: null, tool: 'title',
        sheetOpen: openTool ? true : get().sheetOpen,
        ...(outside && title ? { currentTime: title.start, playing: false } : {}),
      });
    },

    setTool: (tool, open = true) => set({ tool, sheetOpen: open, eyedropper: false }),
    setSheetOpen: (open) => set({ sheetOpen: open, eyedropper: false }),
    setZoom: (zoom) => set({ zoom: clamp(zoom, 18, 320) }),
    setSnapEnabled: (snapEnabled) => set({ snapEnabled }),

    showToast: (text, kind = 'info') => {
      const id = toastSeq++;
      set({ toast: { id, text, kind } });
      setTimeout(() => { if (get().toast?.id === id) set({ toast: null }); }, 4200);
    },
    dismissToast: (id) => { if (id === undefined || get().toast?.id === id) set({ toast: null }); },
    setExportOpen: (open) => set({ exportOpen: open, playing: false }),
    setEyedropper: (on) => set({ eyedropper: on }),

    addClipFromAsset: (assetId, trackId) => {
      const { current, assets, currentTime } = get();
      const asset = assets.find((a) => a.id === assetId);
      if (!current || !asset) return null;
      const kind: TrackKind = asset.kind === 'audio' ? 'audio' : 'video';
      const dur = asset.kind === 'image' ? 3 : Math.max(0.2, asset.duration);
      const requestedStart = snapTime(currentTime, current, current.fps);
      let chosen = trackId;
      let start = requestedStart;
      if (chosen) {
        const tr = current.tracks.find((t) => t.id === chosen);
        if (!tr || tr.kind !== kind) return null;
        if (tr.locked) { get().showToast('That track is locked.', 'error'); return null; }
      } else {
        const count = kind === 'video' ? current.videoTrackCount : current.audioTrackCount;
        const candidates = current.tracks.filter((t) => t.kind === kind && t.index < count && !t.locked);
        let best: { track: Track; start: number; dist: number; endPlacement: boolean } | null = null;
        for (const tr of candidates) {
          const others = current.clips.filter((c) => c.trackId === tr.id);
          // Prefer a track with a free slot at the playhead.
          const atPlayhead = !others.some((c) => overlaps(requestedStart, dur, c.start, c.duration));
          if (atPlayhead) { best = { track: tr, start: requestedStart, dist: 0, endPlacement: false }; break; }
          const endAt = others.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
          const dist = Math.abs(endAt - requestedStart);
          if (!best) best = { track: tr, start: endAt, dist, endPlacement: true };
        }
        if (!best) { get().showToast('All tracks are locked or missing.', 'error'); return null; }
        chosen = best.track.id;
        start = snapTime(best.start, current, current.fps);
      }
      const clip = createClip({
        kind, trackId: chosen, assetId, name: asset.name, start,
        duration: dur, mediaIn: 0, audioLinked: true,
      });
      if (kind === 'video') {
        const others = current.clips.filter((c) => c.trackId === chosen);
        start = fitStartInTrack(others, start, dur);
        clip.start = snapTime(start, current, current.fps);
        clip.audioLinked = asset.hasAudio;
      }
      const id = clip.id;
      get().commit('Add clip', (d) => { d.clips.push(clip); });
      set({ selectedClipId: id, selectedTitleId: null });
      return id;
    },

    splitAtPlayhead: () => {
      const { current, currentTime, selectedClipId, snapEnabled } = get();
      if (!current) return;
      const t = snapEnabled ? snapTime(currentTime, current, current.fps) : currentTime;
      const clip = selectedClipId ? current.clips.find((c) => c.id === selectedClipId) : null;
      const candidates = clip
        ? groupClips(current, clip.id)
        : current.clips.filter((c) => t > c.start + 0.05 && t < c.start + c.duration - 0.05 && !isTrackLocked(current, c.trackId));
      const valid = candidates.filter((c) => t > c.start + 0.05 && t < c.start + c.duration - 0.05 && !isTrackLocked(current, c.trackId));
      if (valid.length === 0) {
        get().showToast(clip ? 'Move the playhead inside the selected clip to split it.' : 'Move the playhead over a clip to split it.', 'info');
        return;
      }
      get().commit('Split clip', (d) => {
        for (const c of valid) {
          const target = d.clips.find((x) => x.id === c.id);
          if (!target) continue;
          const local = t - target.start;
          const rightId = uid('clip');
          const right: Clip = deepClone(target);
          right.id = rightId;
          const oldDur = target.duration;
          const speed = target.speed;
          if (target.reversed) target.mediaIn = target.mediaIn + (oldDur - local) * speed;
          else right.mediaIn = target.mediaIn + local * speed;
          target.duration = round(local, 4);
          right.start = round(t, 4);
          right.duration = round(oldDur - local, 4);
          right.transitionIn = undefined;
          const leftKeys: Clip['keyframes'] = {};
          const rightKeys: Clip['keyframes'] = {};
          for (const p of Object.keys(target.keyframes) as AnimProp[]) {
            const l = shiftKeysForSplit(target.keyframes[p], local, 'left');
            const r = shiftKeysForSplit(target.keyframes[p], local, 'right');
            if (l) leftKeys[p] = l;
            if (r) rightKeys[p] = r;
          }
          target.keyframes = leftKeys;
          right.keyframes = rightKeys;
          d.clips.push(right);
        }
      });
    },

    removeClip: (clipId) => {
      const { current } = get();
      if (!current) return;
      const target = current.clips.find((c) => c.id === clipId);
      if (!target) return;
      const group = groupClips(current, clipId);
      if (group.some((c) => isTrackLocked(current, c.trackId))) { get().showToast('Unlock the track first.', 'error'); return; }
      const ids = new Set(group.map((c) => c.id));
      get().commit('Delete clip', (d) => { d.clips = d.clips.filter((c) => !ids.has(c.id)); });
    },

    duplicateClip: (clipId) => {
      const { current, snapEnabled } = get();
      if (!current) return;
      const group = groupClips(current, clipId);
      if (group.length === 0) return;
      if (group.some((c) => isTrackLocked(current, c.trackId))) { get().showToast('Unlock the track first.', 'error'); return; }
      const newIds: string[] = [];
      get().commit('Duplicate clip', (d) => {
        const newGroup = group.length > 1 ? uid('grp') : undefined;
        let firstId = '';
        for (const orig of group) {
          const src = d.clips.find((c) => c.id === orig.id)!;
          const copy = deepClone(src);
          copy.id = uid('clip');
          if (newGroup) copy.linkedGroupId = newGroup;
          const others = d.clips.filter((c) => c.trackId === src.trackId);
          let desired = src.start + src.duration;
          if (snapEnabled) desired = snapTime(desired, d, d.fps);
          copy.start = round(snapTime(fitStartInTrack(others, desired, src.duration), d, d.fps), 4);
          d.clips.push(copy);
          newIds.push(copy.id);
          if (!firstId) firstId = copy.id;
        }
      });
      if (newIds[0]) set({ selectedClipId: newIds[0], selectedTitleId: null });
    },

    moveClip: (clipId, trackId, start) => {
      const { current, snapEnabled } = get();
      if (!current) return;
      const group = groupClips(current, clipId);
      const lead = group.find((c) => c.id === clipId);
      if (!lead) return;
      const targetTrack = findTrack(current, trackId);
      if (!targetTrack || targetTrack.locked || targetTrack.kind !== lead.kind) return;
      if (group.some((c) => isTrackLocked(current, c.trackId))) return;
      const movingIds = new Set(group.map((c) => c.id));
      const delta = start - lead.start;
      const targetStart = Math.max(0, start);
      // Fit the lead clip on the target track. If partner tracks have no room, do not move.
      const updates: { id: string; trackId: string; start: number }[] = [];
      for (const c of group) {
        const destTrackId = c.id === lead.id ? trackId : c.trackId;
        const destTrack = findTrack(current, destTrackId);
        if (!destTrack || destTrack.locked || destTrack.kind !== c.kind) return;
        const desired = c.id === lead.id ? targetStart : Math.max(0, c.start + delta);
        const others = current.clips.filter((c2) => c2.trackId === destTrackId && !movingIds.has(c2.id));
        let fit = fitStartInTrack(others, desired, c.duration);
        if (snapEnabled) fit = snapTime(fit, current, current.fps);
        if (c.id === lead.id) {
          // Keep the group synchronized with the fitted lead position.
          const shift = fit - desired;
          updates.length = 0;
          for (const g of group) {
            const gTrack = g.id === lead.id ? destTrackId : g.trackId;
            const gOthers = current.clips.filter((c2) => c2.trackId === gTrack && !movingIds.has(c2.id));
            let gStart = Math.max(0, (g.id === lead.id ? targetStart : g.start + delta) + shift);
            if (snapEnabled) gStart = snapTime(gStart, current, current.fps);
            gStart = fitStartInTrack(gOthers, gStart, g.duration);
            if (Math.abs(gStart - ((g.id === lead.id ? targetStart : g.start + delta) + shift)) > 0.51) return;
            updates.push({ id: g.id, trackId: gTrack, start: round(gStart, 4) });
          }
          break;
        }
      }
      if (updates.length === 0) return;
      const changed = updates.some((u) => {
        const c = current.clips.find((x) => x.id === u.id)!;
        return c.trackId !== u.trackId || Math.abs(c.start - u.start) > 1e-4;
      });
      if (!changed) return;
      get().commit('Move clip', (d) => {
        for (const u of updates) {
          const c = d.clips.find((x) => x.id === u.id);
          if (c) { c.trackId = u.trackId; c.start = u.start; }
        }
      });
    },

    trimClip: (clipId, edge, time) => {
      const { current, assets, snapEnabled } = get();
      if (!current) return;
      const target = current.clips.find((c) => c.id === clipId);
      if (!target) return;
      const group = groupClips(current, clipId);
      if (group.some((c) => isTrackLocked(current, c.trackId))) return;
      const MIN = 0.1;
      const speed = target.speed;
      let newStart = target.start;
      let newDur = target.duration;
      const others = current.clips.filter((c) => c.trackId === target.trackId && c.id !== target.id && !group.some((g) => g.id === c.id));
      const prevEnd = others.filter((c) => c.start + c.duration <= target.start + 0.02).reduce((m, c) => Math.max(m, c.start + c.duration), 0);
      const nextStart = others.filter((c) => c.start >= target.start + target.duration - 0.02).reduce((m, c) => Math.min(m, c.start), Infinity);
      const asset = assets.find((a) => a.id === target.assetId);
      const unlimited = asset?.kind === 'image';
      if (edge === 'start') {
        let ns = Math.max(prevEnd, time);
        ns = Math.min(ns, target.start + target.duration - MIN);
        // Video cannot start before the media it has before mediaIn. Photos have no such limit.
        if (!unlimited && asset && !target.reversed) {
          const earliestByMedia = target.start - target.mediaIn / Math.max(0.05, speed);
          ns = Math.max(ns, earliestByMedia);
        }
        if (snapEnabled) ns = snapTime(ns, current, current.fps);
        ns = clamp(ns, prevEnd, target.start + target.duration - MIN);
        if (snapEnabled) ns = snapTime(ns, current, current.fps);
        newStart = Math.max(0, ns);
        // The end stays fixed: moving the start later shortens the clip; photos can also extend backwards.
        newDur = target.duration - (newStart - target.start);
      } else {
        let ne = Math.min(nextStart === Infinity ? Infinity : nextStart, time);
        ne = Math.max(ne, target.start + MIN);
        if (!unlimited && asset) {
          const maxDur = Math.max(MIN, (asset.duration - target.mediaIn) / speed);
          ne = Math.min(ne, target.start + maxDur);
        }
        if (snapEnabled) ne = snapTime(ne, current, current.fps);
        ne = Math.max(target.start + MIN, Math.min(ne, nextStart));
        if (!unlimited && asset) ne = Math.min(ne, target.start + Math.max(MIN, (asset.duration - target.mediaIn) / speed));
        newStart = target.start;
        newDur = Math.max(MIN, ne - target.start);
      }
      newDur = round(newDur, 4);
      const startDelta = newStart - target.start;
      const endDelta = newDur - target.duration;
      if (Math.abs(startDelta) < 1e-4 && Math.abs(endDelta) < 1e-4) return;
      const updates = group.map((g) => {
        const c = deepClone(g);
        const gAsset = assets.find((a) => a.id === g.assetId);
        const gUnlimited = gAsset?.kind === 'image';
        if (g.id === target.id) {
          c.start = round(newStart, 4);
          c.duration = newDur;
          if (edge === 'start') {
            if (!c.reversed && !gUnlimited) c.mediaIn = round(c.mediaIn + startDelta * c.speed, 4);
          } else if (c.reversed && !gUnlimited) {
            c.mediaIn = round(Math.max(0, c.mediaIn + (-endDelta) * c.speed), 4);
          }
        } else if (startDelta > 0 && !gUnlimited && !g.reversed) {
          c.mediaIn = round(Math.min(gAsset ? gAsset.duration - 0.01 : g.mediaIn + startDelta * c.speed, c.mediaIn + startDelta * c.speed), 4);
        }
        // Move local keyframe times when the start edge changes.
        for (const p of Object.keys(c.keyframes) as AnimProp[]) {
          const keys = c.keyframes[p];
          if (!keys) continue;
          const shifted = keys.map((k) => ({ ...k, t: round(k.t - startDelta, 3) })).filter((k) => k.t >= -0.001 && k.t <= c.duration + 0.001).map((k) => ({ ...k, t: clamp(k.t, 0, c.duration) }));
          if (shifted.length) c.keyframes[p] = shifted; else delete c.keyframes[p];
        }
        if (c.transitionIn) c.transitionIn.duration = Math.min(c.transitionIn.duration, Math.max(0.2, c.duration));
        return c;
      });
      get().commit(edge === 'start' ? 'Trim clip start' : 'Trim clip end', (d) => {
        for (const u of updates) {
          const idx = d.clips.findIndex((c) => c.id === u.id);
          if (idx >= 0) d.clips[idx] = u;
        }
      });
    },

    patchClip: (clipId, patch) => {
      if (Object.keys(patch).length === 0) return;
      get().commit('Edit clip', (d) => {
        const c = d.clips.find((x) => x.id === clipId);
        if (c) Object.assign(c, patch);
      });
    },

    previewClip: (clipId, patch) => {
      get().preview((d) => {
        const c = d.clips.find((x) => x.id === clipId);
        if (c) Object.assign(c, patch);
      });
    },

    setAnimProp: (clipId, prop, value) => {
      const { current, currentTime } = get();
      const clip = current?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const local = clamp(currentTime - clip.start, 0, clip.duration);
      get().preview((d) => {
        const c = d.clips.find((x) => x.id === clipId);
        if (c) setAnimValueAt(c, prop, value, local);
      });
    },

    toggleKeyframes: (clipId, prop) => {
      const { current, currentTime } = get();
      const clip = current?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const has = (clip.keyframes[prop]?.length ?? 0) > 0;
      const local = clamp(currentTime - clip.start, 0, clip.duration);
      get().commit(has ? 'Remove animation' : 'Add animation', (d) => {
        const c = d.clips.find((x) => x.id === clipId);
        if (!c) return;
        if (has) {
          const v = evalAnimValue(c, prop, local);
          delete c.keyframes[prop];
          setAnimValueAt(c, prop, v, local);
        } else {
          c.keyframes[prop] = [{ t: round(local, 3), v: round(staticAnimValue(c, prop), 4), ease: 'linear' }];
        }
      });
    },

    addKeyframeAt: (clipId, prop) => {
      const { current, currentTime } = get();
      const clip = current?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const local = round(clamp(currentTime - clip.start, 0, clip.duration), 3);
      get().commit('Add keyframe', (d) => {
        const c = d.clips.find((x) => x.id === clipId);
        if (!c) return;
        const value = round(evalAnimValue(c, prop, local), 4);
        const keys = c.keyframes[prop] ?? [];
        const existing = keys.find((k) => Math.abs(k.t - local) < 0.02);
        if (existing) existing.v = value;
        else keys.push({ t: local, v: value, ease: 'linear' });
        keys.sort((a, b) => a.t - b.t);
        c.keyframes[prop] = keys;
      });
    },

    removeKeyframe: (clipId, prop, index) => {
      get().commit('Delete keyframe', (d) => {
        const c = d.clips.find((x) => x.id === clipId);
        const keys = c?.keyframes[prop];
        if (!c || !keys) return;
        keys.splice(index, 1);
        if (keys.length === 0) delete c.keyframes[prop];
      });
    },

    setKeyframeEase: (clipId, prop, index, ease) => {
      get().commit('Change easing', (d) => {
        const k = d.clips.find((x) => x.id === clipId)?.keyframes[prop]?.[index];
        if (k) k.ease = ease;
      });
    },

    clearKeyframes: (clipId, prop) => {
      const { current, currentTime } = get();
      const clip = current?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const local = clamp(currentTime - clip.start, 0, clip.duration);
      get().commit('Clear animation', (d) => {
        const c = d.clips.find((x) => x.id === clipId);
        if (!c) return;
        const v = evalAnimValue(c, prop, local);
        delete c.keyframes[prop];
        setAnimValueAt(c, prop, v, local);
      });
    },

    setClipSpeed: (clipId, speed, reversed) => {
      const { current, assets } = get();
      const clip = current?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const asset = assets.find((a) => a.id === clip.assetId);
      if (asset?.kind === 'image') { get().showToast('Speed does not change photos.', 'info'); return; }
      const sp = clamp(speed, 0.25, 4);
      const rev = reversed ?? clip.reversed;
      const target = clip;
      const sourceRange = target.duration * target.speed;
      const avail = asset ? Math.max(0.1, (asset.duration - target.mediaIn) / sp) : sourceRange / sp;
      let newDur = Math.min(avail, sourceRange / sp);
      // Do not run into the next clip on the same track.
      const nextStart = current!.clips.filter((c) => c.trackId === target.trackId && c.id !== target.id && c.start >= target.start + target.duration - 0.02).reduce((m, c) => Math.min(m, c.start), Infinity);
      if (nextStart !== Infinity) newDur = Math.min(newDur, nextStart - target.start);
      newDur = Math.max(0.1, round(newDur, 4));
      get().commit('Change speed', (d) => {
        const c = d.clips.find((x) => x.id === clipId);
        if (!c) return;
        c.speed = sp;
        c.reversed = rev;
        c.duration = newDur;
        for (const p of Object.keys(c.keyframes) as AnimProp[]) {
          const keys = c.keyframes[p];
          if (!keys) continue;
          const kept = keys.filter((k) => k.t <= newDur + 0.001);
          if (kept.length) c.keyframes[p] = kept; else delete c.keyframes[p];
        }
      });
    },

    setTransition: (clipId, type, duration) => {
      const { current } = get();
      const clip = current?.clips.find((c) => c.id === clipId);
      if (!clip || clip.kind !== 'video') return;
      const prev = [...(current?.clips ?? [])].filter((c) => c.trackId === clip.trackId && c.start + c.duration <= clip.start + 0.02).sort((a, b) => a.start - b.start).pop();
      const adjacent = prev && Math.abs(prev.start + prev.duration - clip.start) < 0.02;
      if (type && (!adjacent || !prev)) { get().showToast('Put this clip directly after another clip on the same track to add a transition.', 'info'); return; }
      const prevId = prev?.id;
      get().commit(type ? 'Set transition' : 'Remove transition', (d) => {
        const c = d.clips.find((x) => x.id === clipId);
        if (!c) return;
        if (!type) { c.transitionIn = undefined; return; }
        const p = d.clips.find((x) => x.id === prevId);
        if (!p) return;
        const max = Math.min(2, p.duration, c.duration);
        c.transitionIn = { type, duration: round(clamp(duration ?? c.transitionIn?.duration ?? 0.6, 0.2, Math.max(0.2, max)), 2) };
      });
    },

    unlinkAudio: (videoClipId) => {
      const { current } = get();
      if (!current) return;
      const video = current.clips.find((c) => c.id === videoClipId);
      if (!video || video.kind !== 'video' || video.linkedGroupId || !video.audioLinked) return;
      const asset = get().assets.find((a) => a.id === video.assetId);
      if (!asset?.hasAudio) { get().showToast('This clip has no sound.', 'info'); return; }
      const count = current.audioTrackCount;
      const candidates = current.tracks.filter((t) => t.kind === 'audio' && t.index < count && !t.locked);
      let chosen: Track | null = null;
      for (const tr of candidates) {
        const others = current.clips.filter((c) => c.trackId === tr.id);
        if (!others.some((c) => overlaps(video.start, video.duration, c.start, c.duration))) { chosen = tr; break; }
      }
      if (!chosen) { get().showToast('No free audio track at this clip. Move a clip or add a track first.', 'error'); return; }
      const group = uid('grp');
      const audioClip = createClip({
        kind: 'audio', trackId: chosen.id, assetId: video.assetId, name: `${video.name} (audio)`,
        start: video.start, duration: video.duration, mediaIn: video.mediaIn, speed: video.speed, reversed: video.reversed,
        linkedGroupId: group, volume: video.volume, fadeIn: video.fadeIn, fadeOut: video.fadeOut,
        eqLow: video.eqLow, eqMid: video.eqMid, eqHigh: video.eqHigh, duck: false,
      });
      get().commit('Unlink audio', (d) => {
        const v = d.clips.find((c) => c.id === videoClipId);
        if (v) { v.audioLinked = false; v.linkedGroupId = group; }
        d.clips.push(audioClip);
      });
      set({ selectedClipId: audioClip.id, selectedTitleId: null });
    },

    relinkAudio: (audioClipId) => {
      const { current } = get();
      const audio = current?.clips.find((c) => c.id === audioClipId);
      if (!audio || audio.kind !== 'audio' || !audio.linkedGroupId) return;
      const partner = current!.clips.find((c) => c.kind === 'video' && c.linkedGroupId === audio.linkedGroupId);
      if (!partner) return;
      get().commit('Link audio', (d) => {
        const v = d.clips.find((c) => c.id === partner.id);
        if (v) { v.audioLinked = true; delete v.linkedGroupId; }
        d.clips = d.clips.filter((c) => c.id !== audioClipId);
      });
      set({ selectedClipId: partner.id, selectedTitleId: null });
    },

    toggleTrackFlag: (trackId, key) => {
      get().commit('Change track', (d) => {
        const t = d.tracks.find((x) => x.id === trackId);
        if (t) t[key] = !t[key];
      });
    },

    addTrack: (kind) => {
      const c = get().current;
      if (!c) return;
      if (kind === 'video' && c.videoTrackCount >= MAX_TRACKS) return;
      if (kind === 'audio' && c.audioTrackCount >= MAX_TRACKS) return;
      get().commit('Add track', (d) => {
        if (kind === 'video') d.videoTrackCount = Math.min(MAX_TRACKS, d.videoTrackCount + 1);
        else d.audioTrackCount = Math.min(MAX_TRACKS, d.audioTrackCount + 1);
      });
    },

    removeLastTrack: (kind) => {
      const c = get().current;
      if (!c) return;
      const count = kind === 'video' ? c.videoTrackCount : c.audioTrackCount;
      if (count <= 3) return;
      const tr = trackOrder(c, kind, count - 1);
      if (c.clips.some((x) => x.trackId === tr.id)) { get().showToast('Remove the clips on this track first.', 'info'); return; }
      get().commit('Remove track', (d) => {
        if (kind === 'video') d.videoTrackCount = Math.max(3, d.videoTrackCount - 1);
        else d.audioTrackCount = Math.max(3, d.audioTrackCount - 1);
      });
    },

    addTitle: () => {
      const { current, currentTime } = get();
      if (!current) return;
      const start = snapTime(currentTime, current, current.fps);
      const end = Math.max(round(start + 3, 3), Math.min(current.duration, round(start + 3, 3)));
      const title = createTitle({ start, end: Math.max(start + 1, end) });
      // Titles may extend the project, but default to three seconds from the playhead.
      title.end = round(start + 3, 3);
      get().commit('Add title', (d) => { d.titles.push(title); });
      set({ selectedTitleId: title.id, selectedClipId: null, tool: 'title', sheetOpen: true });
    },

    updateTitle: (id, patch) => {
      get().commit('Edit title', (d) => {
        const t = d.titles.find((x) => x.id === id);
        if (t) Object.assign(t, patch);
      });
    },

    previewTitle: (id, patch) => {
      get().preview((d) => {
        const t = d.titles.find((x) => x.id === id);
        if (t) Object.assign(t, patch);
      });
    },

    deleteTitle: (id) => {
      get().commit('Delete title', (d) => { d.titles = d.titles.filter((t) => t.id !== id); });
      if (get().selectedTitleId === id) set({ selectedTitleId: null });
    },

    duplicateTitle: (id) => {
      const src = get().current?.titles.find((t) => t.id === id);
      if (!src) return;
      const copy = deepClone(src);
      copy.id = uid('title');
      copy.start = src.end;
      copy.end = src.end + (src.end - src.start);
      get().commit('Duplicate title', (d) => { d.titles.push(copy); });
      set({ selectedTitleId: copy.id });
    },

    saveTitlePreset: (name) => {
      const { current, selectedTitleId } = get();
      const title = current?.titles.find((t) => t.id === selectedTitleId);
      if (!title) { get().showToast('Select a title first.', 'info'); return; }
      const preset: TitlePreset = {
        id: uid('preset'),
        name: name.trim() || 'My title style',
        layer: {
          font: title.font, size: title.size, color: title.color, borderColor: title.borderColor, borderWidth: title.borderWidth,
          shadow: title.shadow, shadowColor: title.shadowColor, shadowBlur: title.shadowBlur,
        },
      };
      get().commit('Save title preset', (d) => { d.titlePresets.push(preset); });
      get().showToast('Title preset saved.', 'success');
    },

    applyTitlePreset: (presetId) => {
      const { current, selectedTitleId } = get();
      const preset = current?.titlePresets.find((p) => p.id === presetId);
      if (!preset) return;
      if (selectedTitleId) get().updateTitle(selectedTitleId, { ...preset.layer });
      else get().showToast('Add or select a title, then tap the preset again.', 'info');
    },

    deleteTitlePreset: (presetId) => {
      get().commit('Delete title preset', (d) => { d.titlePresets = d.titlePresets.filter((p) => p.id !== presetId); });
    },

    addLutToClip: async (clipId, lut) => {
      await putLut(lut);
      get().commit('Import LUT', (d) => {
        d.luts[lut.id] = lut;
        const c = d.clips.find((x) => x.id === clipId);
        if (c) { c.color.lutId = lut.id; c.color.lutStrength = c.color.lutStrength || 100; }
      });
    },
  };
});

export function resetGestureOnBlur(): void {
  const s = useStore.getState();
  if (s.gestureBase) s.endGesture();
}

export { ANIM_PROPS };
