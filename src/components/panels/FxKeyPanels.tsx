import { Pipette, Plus, Trash2 } from 'lucide-react';
import { useStore } from '../../store';
import { ANIM_PROPS, BLEND_MODES, type AnimProp, type EaseType } from '../../types';
import { evalAnimValue, formatTime } from '../../lib/defaults';
import { EmptyHint, Slider, Toggle } from '../ui';

export function EffectsPanel() {
  const project = useStore((s) => s.current)!;
  const selectedClipId = useStore((s) => s.selectedClipId);
  const currentTime = useStore((s) => s.currentTime);
  const setAnimProp = useStore((s) => s.setAnimProp);
  const toggleKeyframes = useStore((s) => s.toggleKeyframes);
  const patchClip = useStore((s) => s.patchClip);
  const eyedropper = useStore((s) => s.eyedropper);
  const setEyedropper = useStore((s) => s.setEyedropper);
  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  if (!clip) return <div className="panel"><EmptyHint>Select a video clip or photo to add effects.</EmptyHint></div>;
  if (clip.kind === 'audio') return <div className="panel"><EmptyHint>Audio clips have no picture effects. Use the Audio panel for sound.</EmptyHint></div>;
  const local = Math.min(clip.duration, Math.max(0, currentTime - clip.start));
  const kf = (key: AnimProp) => ({ active: false, animated: (clip.keyframes[key]?.length ?? 0) > 0, onToggle: () => toggleKeyframes(clip.id, key) });
  const val = (key: AnimProp) => evalAnimValue(clip, key, local);
  const e = clip.effects;
  const setEffect = (patch: Partial<typeof e>) => patchClip(clip.id, { effects: { ...e, ...patch } });

  return (
    <div className="panel">
      <div className="clip-summary">
        <div className="clip-summary-name">{clip.name}</div>
        <div className="clip-summary-meta">Effects apply to this clip only. Diamonds add keyframes.</div>
      </div>
      <div className="grid-2">
        <Slider label="Opacity" value={val('opacity')} min={0} max={100} step={1} unit="%" reset={100} onChange={(v) => setAnimProp(clip.id, 'opacity', v)} keyframe={kf('opacity')} />
        <Slider label="Blur" value={val('blur')} min={0} max={50} step={1} unit=" px" reset={0} onChange={(v) => setAnimProp(clip.id, 'blur', v)} keyframe={kf('blur')} />
      </div>
      <label className="field-block">
        <span className="field-label">Blend mode</span>
        <select className="select" value={e.blend} onChange={(ev) => setEffect({ blend: ev.target.value as typeof e.blend })} aria-label="Blend mode">
          {BLEND_MODES.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
        </select>
        <span className="field-hint">Blend modes mix this clip with the video tracks below it. “Normal” covers the tracks below.</span>
      </label>
      <h3 className="section-title">Green screen (chroma key)</h3>
      <Toggle label="Chroma key on" hint="Removes one colour, such as a green or blue screen, and makes it transparent." checked={e.chromaEnabled} onChange={(v) => setEffect({ chromaEnabled: v })} />
      <div className="key-color-row">
        <span className="key-swatch" style={{ background: `rgb(${e.chromaColor.join(',')})` }} />
        <span className="key-rgb">RGB {e.chromaColor.join(', ')}</span>
        <button type="button" className={`btn small ${eyedropper ? 'primary' : ''}`} onClick={() => setEyedropper(!eyedropper)} data-testid="eyedropper-btn">
          <Pipette size={18} /> {eyedropper ? 'Tap the preview…' : 'Pick colour'}
        </button>
      </div>
      <Slider label="Tolerance" value={val('chromaTolerance')} min={0} max={100} step={1} reset={28} disabled={!e.chromaEnabled} onChange={(v) => setAnimProp(clip.id, 'chromaTolerance', v)} keyframe={kf('chromaTolerance')} hint="Higher values remove more shades around the key colour." />
      <Slider label="Edge softness" value={val('chromaSoftness')} min={0} max={100} step={1} reset={18} disabled={!e.chromaEnabled} onChange={(v) => setAnimProp(clip.id, 'chromaSoftness', v)} keyframe={kf('chromaSoftness')} hint="Higher values give a softer edge around the subject." />
      <div className="field-hint">Put the keyed clip on V2 or higher so the tracks below show through. Colour and blur also work with the key.</div>
    </div>
  );
}

const EASE_OPTIONS: { value: EaseType; label: string }[] = [
  { value: 'linear', label: 'Linear' },
  { value: 'in', label: 'Ease in' },
  { value: 'out', label: 'Ease out' },
  { value: 'inout', label: 'Ease in-out' },
];

export function KeyframePanel() {
  const project = useStore((s) => s.current)!;
  const selectedClipId = useStore((s) => s.selectedClipId);
  const currentTime = useStore((s) => s.currentTime);
  const toggleKeyframes = useStore((s) => s.toggleKeyframes);
  const addKeyframeAt = useStore((s) => s.addKeyframeAt);
  const removeKeyframe = useStore((s) => s.removeKeyframe);
  const setKeyframeEase = useStore((s) => s.setKeyframeEase);
  const clearKeyframes = useStore((s) => s.clearKeyframes);
  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  if (!clip) return <div className="panel"><EmptyHint>Select a clip. Then turn on a diamond for a value you want to animate. Keyframes belong to that clip.</EmptyHint></div>;
  const local = Math.min(clip.duration, Math.max(0, currentTime - clip.start));
  const inClip = currentTime >= clip.start - 1e-4 && currentTime <= clip.start + clip.duration + 1e-4;
  const animatedCount = ANIM_PROPS.filter((p) => (clip.keyframes[p.key]?.length ?? 0) > 0).length;

  return (
    <div className="panel">
      <div className="clip-summary">
        <div className="clip-summary-name">{clip.name}</div>
        <div className="clip-summary-meta">
          Playhead at clip time {local.toFixed(2)}s. {animatedCount === 0 ? 'No animation yet.' : `${animatedCount} animated value${animatedCount === 1 ? '' : 's'}.`}
        </div>
      </div>
      <div className="field-hint">
        Tap a diamond to turn animation on at the playhead. Move the playhead, then change that value in the Clip, Colour or FX panel. A new key is added at the playhead. Easing is set on the key where a segment starts.
      </div>
      {!inClip ? <div className="error-box">The playhead is outside this clip. Move it over the clip for exact keyframe times.</div> : null}
      <div className="kf-props">
        {ANIM_PROPS.map((spec) => {
          const prop = spec.key;
          const keys = clip.keyframes[prop] ?? [];
          const animated = keys.length > 0;
          const current = evalAnimValue(clip, prop, local);
          const unit = spec.key === 'opacity' ? '%' : spec.unit;
          return (
            <div className={`kf-prop ${animated ? 'animated' : ''}`} key={prop}>
              <div className="kf-prop-head">
                <button type="button" className={`kf-toggle ${animated ? 'on' : ''}`} onClick={() => toggleKeyframes(clip.id, prop)} aria-label={`${animated ? 'Remove animation from' : 'Animate'} ${spec.label}`} title={animated ? 'Turn animation off' : 'Turn animation on'}>
                  <span className="kf-diamond" />
                </button>
                <span className="kf-prop-label">{spec.label}</span>
                <span className="kf-prop-value">{Math.round(current * 100) / 100}{unit}</span>
                {animated ? (
                  <>
                    <button type="button" className="mini-icon primary" onClick={() => addKeyframeAt(clip.id, prop)} aria-label={`Add keyframe for ${spec.label} at playhead`} title="Add key at playhead"><Plus size={17} /></button>
                    <button type="button" className="mini-icon danger" onClick={() => clearKeyframes(clip.id, prop)} aria-label={`Clear keyframes for ${spec.label}`} title="Turn animation off"><Trash2 size={16} /></button>
                  </>
                ) : null}
              </div>
              {animated ? (
                <div className="kf-list">
                  {keys.map((k, i) => {
                    const atPlayhead = Math.abs((clip.start + k.t) - currentTime) < 0.035;
                    return (
                      <div className={`kf-row ${atPlayhead ? 'at' : ''}`} key={`${k.t}-${i}`}>
                        <span className="kf-time">{formatTime(clip.start + k.t, project.fps, false)}</span>
                        <span className="kf-val">{Math.round(k.v * 100) / 100}{unit}</span>
                        <select className="select small-select" value={k.ease} onChange={(ev) => setKeyframeEase(clip.id, prop, i, ev.target.value as EaseType)} aria-label={`Easing for keyframe at ${k.t.toFixed(2)} seconds`}>
                          {EASE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                        <button type="button" className="mini-icon danger" onClick={() => removeKeyframe(clip.id, prop, i)} aria-label={`Delete keyframe at ${k.t.toFixed(2)} seconds`}><Trash2 size={15} /></button>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
