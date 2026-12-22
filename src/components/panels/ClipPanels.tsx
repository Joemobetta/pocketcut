import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftToLine, Blend, CircleOff, Columns2, Copy, Link2, MoveHorizontal, Scissors, Trash2, Unlink, ZoomIn,
} from 'lucide-react';
import { useStore } from '../../store';
import { LANE_H } from '../constants';
import { ANIM_PROPS, TRANSITION_LABELS, type AnimProp, type TransitionType } from '../../types';
import { evalAnimValue } from '../../lib/defaults';
import { Slider, Toggle, EmptyHint } from '../ui';

function useSelectedClip() {
  const project = useStore((s) => s.current)!;
  const clip = project.clips.find((c) => c.id === useStore.getState().selectedClipId) ?? null;
  return { project, clip };
}

export function ClipPanel() {
  const project = useStore((s) => s.current)!;
  const selectedClipId = useStore((s) => s.selectedClipId);
  const selectedTitleId = useStore((s) => s.selectedTitleId);
  const assets = useStore((s) => s.assets);
  const splitAtPlayhead = useStore((s) => s.splitAtPlayhead);
  const duplicateClip = useStore((s) => s.duplicateClip);
  const removeClip = useStore((s) => s.removeClip);
  const unlinkAudio = useStore((s) => s.unlinkAudio);
  const relinkAudio = useStore((s) => s.relinkAudio);
  const setTool = useStore((s) => s.setTool);
  const showToast = useStore((s) => s.showToast);
  const currentTime = useStore((s) => s.currentTime);
  const setAnimProp = useStore((s) => s.setAnimProp);
  const toggleKeyframes = useStore((s) => s.toggleKeyframes);
  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const title = project.titles.find((t) => t.id === selectedTitleId) ?? null;

  if (title) {
    return (
      <div className="panel">
        <EmptyHint>A title layer is selected. Use the Title panel to change its text and style.</EmptyHint>
        <button type="button" className="btn primary wide" onClick={() => setTool('title', true)}>Open Title panel</button>
      </div>
    );
  }
  if (!clip) {
    return (
      <div className="panel">
        <EmptyHint>Select a clip on the timeline. Tap a clip to select it. Drag its body to move it. Drag the thick ends to trim.</EmptyHint>
        <button type="button" className="btn wide" onClick={splitAtPlayhead}><Scissors size={18} /> Split all clips at the playhead</button>
      </div>
    );
  }
  const asset = assets.find((a) => a.id === clip.assetId);
  const track = project.tracks.find((t) => t.id === clip.trackId);
  const canUnlink = clip.kind === 'video' && clip.audioLinked && !!asset?.hasAudio;
  const canRelink = clip.kind === 'audio' && !!clip.linkedGroupId;
  const hasLinkedPartner = clip.kind === 'audio' && !!clip.linkedGroupId;
  const local = Math.min(clip.duration, Math.max(0, currentTime - clip.start));
  const transformSliders = ANIM_PROPS.filter((p) => p.key === 'x' || p.key === 'y' || p.key === 'scale' || p.key === 'rotation');
  const showValue = (key: AnimProp, v: number) => {
    if (key === 'x' || key === 'y') return `${Math.round(v * 100)}%`;
    if (key === 'rotation') return `${Math.round(v)}°`;
    return `${Math.round(v * 100) / 100}×`;
  };

  return (
    <div className="panel">
      <div className="clip-summary">
        <div className="clip-summary-name">{clip.name}</div>
        <div className="clip-summary-meta">
          {clip.kind === 'audio' ? 'Audio clip' : asset?.kind === 'image' ? 'Photo' : 'Video clip'} · {track?.id.toUpperCase()} · starts {clip.start.toFixed(2)}s · {clip.duration.toFixed(2)}s{clip.kind !== 'audio' ? ` · speed ${clip.speed}×${clip.reversed ? ' reverse' : ''}` : ''}
        </div>
      </div>
      {clip.kind !== 'audio' ? (
        <>
          <h3 className="section-title">Transform</h3>
          <div className="grid-2">
            {transformSliders.map((p) => (
              <Slider
                key={p.key}
                label={p.label}
                value={evalAnimValue(clip, p.key, local)}
                min={p.min} max={p.max} step={p.step}
                reset={p.key === 'scale' ? 1 : 0}
                format={(v) => showValue(p.key, v)}
                onChange={(v) => setAnimProp(clip.id, p.key, v)}
                keyframe={{ active: false, animated: (clip.keyframes[p.key]?.length ?? 0) > 0, onToggle: () => toggleKeyframes(clip.id, p.key) }}
              />
            ))}
          </div>
          <div className="field-hint">Position is a fraction of the frame. Tap a diamond to animate a value at the playhead, then change the slider at another time to add the next key.</div>
        </>
      ) : null}
      <h3 className="section-title">Clip actions</h3>
      <div className="btn-grid">
        <button type="button" className="btn" onClick={splitAtPlayhead}><Scissors size={18} /> Split at playhead</button>
        <button type="button" className="btn" onClick={() => duplicateClip(clip.id)}><Copy size={18} /> Duplicate</button>
        {canUnlink ? (
          <button type="button" className="btn" onClick={() => unlinkAudio(clip.id)}><Unlink size={18} /> Unlink audio</button>
        ) : null}
        {canRelink ? (
          <button type="button" className="btn" onClick={() => relinkAudio(clip.id)}><Link2 size={18} /> Link back to video</button>
        ) : null}
        <button type="button" className="btn danger-text" onClick={() => { removeClip(clip.id); showToast(hasLinkedPartner ? 'Clip and its linked partner deleted.' : 'Clip deleted.', 'info'); }}><Trash2 size={18} /> Delete clip</button>
      </div>
      <div className="field-hint">
        Selected clips show two thick end handles for trimming. Drag the middle to move on this lane or to another lane of the same kind. Snapping pulls edges to other clips, the playhead and the timeline start.
      </div>
      {clip.kind === 'video' && asset?.hasAudio && !clip.audioLinked ? (
        <div className="field-hint">The sound of this clip sits on a separate audio lane. Select that audio clip to edit its volume, fades and EQ.</div>
      ) : null}
      {clip.kind === 'video' && asset?.hasAudio && clip.audioLinked ? (
        <button type="button" className="btn wide" onClick={() => setTool('audio', true)}>Open Audio panel for this clip's sound</button>
      ) : null}
    </div>
  );
}

const TRANSITIONS: { type: TransitionType; icon: React.ReactNode; hint: string }[] = [
  { type: 'dissolve', icon: <Blend size={22} />, hint: 'Mix one clip into the next' },
  { type: 'fadeblack', icon: <CircleOff size={22} />, hint: 'Dip to black, then rise' },
  { type: 'slide', icon: <ArrowLeftToLine size={22} />, hint: 'New clip slides in from the right' },
  { type: 'zoom', icon: <ZoomIn size={22} />, hint: 'Old clip zooms out, new one grows in' },
  { type: 'wipe', icon: <Columns2 size={22} />, hint: 'New clip wipes in from the left' },
];

export function TransitionPanel() {
  const project = useStore((s) => s.current)!;
  const selectedClipId = useStore((s) => s.selectedClipId);
  const setTransition = useStore((s) => s.setTransition);
  const previewClip = useStore((s) => s.previewClip);
  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  if (!clip) return <div className="panel"><EmptyHint>Select the second clip at a cut on a video track. Then choose a transition for the cut.</EmptyHint></div>;
  if (clip.kind !== 'video') return <div className="panel"><EmptyHint>Transitions work between video clips. Select a video clip that comes right after another clip on the same track.</EmptyHint></div>;
  const prev = project.clips
    .filter((c) => c.trackId === clip.trackId && c.id !== clip.id && c.start + c.duration <= clip.start + 0.02)
    .sort((a, b) => a.start - b.start).pop();
  const adjacent = !!prev && Math.abs((prev.start + prev.duration) - clip.start) < 0.02;
  const maxDur = adjacent && prev ? Math.min(2, prev.duration, clip.duration) : 2;
  const current = clip.transitionIn;
  const duration = current ? Math.min(current.duration, maxDur) : 0.6;

  return (
    <div className="panel">
      {!adjacent ? (
        <div className="error-box">No cut before this clip. Put this clip directly after another video clip on the same track, then come back.</div>
      ) : (
        <div className="field-hint">Transition at the cut before “{clip.name}”. It uses the first {duration.toFixed(2)}s of this clip and the tail of “{prev!.name}”. If that clip has no extra media, its last frame holds.</div>
      )}
      <div className="tile-grid">
        <button type="button" className={`tile ${!current ? 'active' : ''}`} onClick={() => setTransition(clip.id, null)} disabled={!adjacent}>
          <CircleOff size={22} /><span className="tile-title">None</span><span className="tile-hint">Hard cut</span>
        </button>
        {TRANSITIONS.map((t) => (
          <button key={t.type} type="button" data-testid={`transition-${t.type}`} className={`tile ${current?.type === t.type ? 'active' : ''}`} onClick={() => setTransition(clip.id, t.type, duration)} disabled={!adjacent}>
            {t.icon}<span className="tile-title">{TRANSITION_LABELS[t.type]}</span><span className="tile-hint">{t.hint}</span>
          </button>
        ))}
      </div>
      <Slider
        label="Transition length"
        value={duration}
        min={0.2}
        max={Math.max(0.2, maxDur)}
        step={0.05}
        unit=" s"
        disabled={!adjacent || !current}
        onChange={(v) => { if (clip.transitionIn) previewClip(clip.id, { transitionIn: { type: clip.transitionIn.type, duration: Math.min(maxDur, v) } }); }}
      />
      <div className="field-hint">Length is capped by the two clips and by 2 seconds. The transition does not change the timeline length.</div>
    </div>
  );
}

export function SpeedPanel() {
  const project = useStore((s) => s.current)!;
  const selectedClipId = useStore((s) => s.selectedClipId);
  const assets = useStore((s) => s.assets);
  const setClipSpeed = useStore((s) => s.setClipSpeed);
  const showToast = useStore((s) => s.showToast);
  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const asset = clip ? assets.find((a) => a.id === clip.assetId) : undefined;
  const [draft, setDraft] = useState(clip?.speed ?? 1);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (!draggingRef.current) setDraft(clip?.speed ?? 1);
  }, [clip?.id, clip?.speed]);

  if (!clip) return <div className="panel"><EmptyHint>Select a video or audio clip to change its speed.</EmptyHint></div>;
  if (asset?.kind === 'image') return <div className="panel"><EmptyHint>Photos have no speed. Select a video or audio clip.</EmptyHint></div>;

  const shownDur = Math.max(0.1, (clip.duration * clip.speed) / Math.max(0.25, draft));
  const maxAvail = asset ? Math.max(0.1, (asset.duration - clip.mediaIn) / Math.max(0.25, draft)) : Infinity;
  const presets = [0.25, 0.5, 1, 1.5, 2, 4];

  const commit = (sp: number, rev?: boolean) => {
    draggingRef.current = false;
    setClipSpeed(clip.id, sp, rev);
  };

  return (
    <div className="panel">
      <div className="clip-summary">
        <div className="clip-summary-name">{clip.name}</div>
        <div className="clip-summary-meta">{clip.kind === 'video' ? 'Video' : 'Audio'} · speed {clip.speed}×{clip.reversed ? ' · reversed' : ''} · timeline length {clip.duration.toFixed(2)}s</div>
      </div>
      <div className="chip-row" role="group" aria-label="Speed presets">
        {presets.map((p) => (
          <button key={p} type="button" className={`chip ${Math.abs(clip.speed - p) < 0.01 ? 'active' : ''}`} onClick={() => { setDraft(p); commit(p); }} disabled={!asset || (asset.duration - clip.mediaIn) / p < 0.1}>
            {p}×
          </button>
        ))}
      </div>
      <Slider
        label="Speed"
        value={draft}
        min={0.25}
        max={4}
        step={0.05}
        unit="×"
        reset={1}
        hint={`New timeline length: about ${Math.min(maxAvail, shownDur).toFixed(2)}s. Slow motion repeats frames; fast motion skips frames. Sound follows the same speed.`}
        onStart={() => { draggingRef.current = true; }}
        onChange={setDraft}
        onEnd={() => { draggingRef.current = false; if (Math.abs(draft - clip.speed) > 0.001) commit(draft); }}
      />
      <Toggle
        label="Reverse clip"
        hint="Plays media from its end to its start. Linked sound reverses with the picture."
        checked={clip.reversed}
        onChange={(v) => { commit(draft, v); showToast(v ? 'Clip reversed.' : 'Clip plays forward again.', 'info'); }}
      />
      <div className="field-hint">Speed is limited by the source length and the next clip on the same track. Audio pitch follows speed like tape. Pitch-corrected speed is left for a later pass.</div>
    </div>
  );
}
