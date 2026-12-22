import { useEffect, useRef, useState } from 'react';
import { Copy, Plus, Save, Trash2 } from 'lucide-react';
import { useStore } from '../../store';
import { DEFAULT_FONTS } from '../../types';
import { parseCubeLut } from '../../lib/lut';
import { ColorField, EmptyHint, Segmented, Slider, Toggle } from '../ui';

export function TitlePanel() {
  const project = useStore((s) => s.current)!;
  const selectedTitleId = useStore((s) => s.selectedTitleId);
  const currentTime = useStore((s) => s.currentTime);
  const addTitle = useStore((s) => s.addTitle);
  const selectTitle = useStore((s) => s.selectTitle);
  const updateTitle = useStore((s) => s.updateTitle);
  const previewTitle = useStore((s) => s.previewTitle);
  const deleteTitle = useStore((s) => s.deleteTitle);
  const duplicateTitle = useStore((s) => s.duplicateTitle);
  const beginGesture = useStore((s) => s.beginGesture);
  const endGesture = useStore((s) => s.endGesture);
  const saveTitlePreset = useStore((s) => s.saveTitlePreset);
  const applyTitlePreset = useStore((s) => s.applyTitlePreset);
  const deleteTitlePreset = useStore((s) => s.deleteTitlePreset);
  const setCurrentTime = useStore((s) => s.setCurrentTime);
  const [presetName, setPresetName] = useState('');
  const title = project.titles.find((t) => t.id === selectedTitleId) ?? null;
  const textRef = useRef<HTMLTextAreaElement>(null);

  const timelineMax = Math.max(project.duration + 5, title ? title.end + 2 : 10, 10);

  return (
    <div className="panel">
      <div className="panel-actions">
        <button type="button" className="btn primary wide" onClick={addTitle} data-testid="add-title"><Plus size={20} /> Add title layer at playhead</button>
      </div>
      {project.titles.length > 0 ? (
        <div className="chip-row">
          {project.titles.map((t, i) => (
            <button key={t.id} type="button" className={`chip ${t.id === selectedTitleId ? 'active' : ''}`} onClick={() => selectTitle(t.id, true)}>
              {i + 1}. {(t.text || 'Empty').split('\n')[0].slice(0, 16)}
            </button>
          ))}
        </div>
      ) : null}
      {!title ? (
        <>
          <EmptyHint>No title selected. Tap “Add title layer” to put text over the video. You can stack several title layers at the same time.</EmptyHint>
          <h3 className="section-title">Saved title presets</h3>
          {project.titlePresets.length === 0 ? <div className="field-hint">No presets yet. Add a title and style it, then save the style here.</div> : (
            <div className="chip-row">
              {project.titlePresets.map((p) => (
                <button key={p.id} type="button" className="chip" onClick={() => applyTitlePreset(p.id)}>{p.name}</button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <label className="field-block">
            <span className="field-label">Text</span>
            <textarea
              ref={textRef} className="text-input" rows={2} value={title.text} data-testid="title-text"
              placeholder="Type your title. Use Enter for a second line."
              onFocus={() => beginGesture()}
              onChange={(e) => previewTitle(title.id, { text: e.target.value })}
              onBlur={() => endGesture()}
            />
          </label>
          <div className="two-col">
            <label className="field-block">
              <span className="field-label">Font</span>
              <select className="select" value={title.font} onChange={(e) => updateTitle(title.id, { font: e.target.value })} aria-label="Title font">
                {DEFAULT_FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </label>
            <ColorField label="Fill colour" value={title.color} onStart={beginGesture} onChange={(v) => previewTitle(title.id, { color: v })} />
          </div>
          <Slider label="Size" value={title.size} min={24} max={200} step={1} unit=" px" reset={96} onStart={beginGesture} onChange={(v) => previewTitle(title.id, { size: v })} onEnd={endGesture} hint="Sizes are in design pixels at 1080p. Preview and export scale them together." />
          <div className="two-col">
            <ColorField label="Border colour" value={title.borderColor} onStart={beginGesture} onChange={(v) => previewTitle(title.id, { borderColor: v })} />
            <ColorField label="Shadow colour" value={title.shadowColor} onStart={beginGesture} onChange={(v) => previewTitle(title.id, { shadowColor: v })} />
          </div>
          <Slider label="Border width" value={title.borderWidth} min={0} max={16} step={0.5} unit=" px" reset={0} onStart={beginGesture} onChange={(v) => previewTitle(title.id, { borderWidth: v })} onEnd={endGesture} />
          <Toggle label="Text shadow" checked={title.shadow} onChange={(v) => updateTitle(title.id, { shadow: v })} />
          <Slider label="Shadow softness" value={title.shadowBlur} min={0} max={40} step={1} unit=" px" reset={14} disabled={!title.shadow} onStart={beginGesture} onChange={(v) => previewTitle(title.id, { shadowBlur: v })} onEnd={endGesture} />
          <h3 className="section-title">Position</h3>
          <Slider label="Position X" value={title.x} min={0} max={1} step={0.005} reset={0.5} format={(v) => `${Math.round(v * 100)}%`} onStart={beginGesture} onChange={(v) => previewTitle(title.id, { x: v })} onEnd={endGesture} hint="Or drag the title directly on the preview." />
          <Slider label="Position Y" value={title.y} min={0} max={1} step={0.005} reset={0.5} format={(v) => `${Math.round(v * 100)}%`} onStart={beginGesture} onChange={(v) => previewTitle(title.id, { y: v })} onEnd={endGesture} />
          <h3 className="section-title">Timing</h3>
          <Slider label="Start time" value={Math.min(title.start, Math.max(0, title.end - 0.2))} min={0} max={Math.max(0.2, Math.min(timelineMax - 0.2, title.end - 0.2))} step={0.05} unit=" s" onStart={beginGesture} onChange={(v) => previewTitle(title.id, { start: Math.min(v, title.end - 0.2) })} onEnd={endGesture} />
          <Slider label="End time" value={title.end} min={title.start + 0.2} max={timelineMax} step={0.05} unit=" s" onStart={beginGesture} onChange={(v) => previewTitle(title.id, { end: Math.max(v, title.start + 0.2) })} onEnd={endGesture} hint={`Visible for ${(title.end - title.start).toFixed(2)}s. The playhead is at ${currentTime.toFixed(2)}s.`} />
          <div className="btn-grid">
            <button type="button" className="btn" onClick={() => duplicateTitle(title.id)}><Copy size={18} /> Duplicate title</button>
            <button type="button" className="btn danger-text" onClick={() => deleteTitle(title.id)}><Trash2 size={18} /> Delete title</button>
          </div>
          <h3 className="section-title">Title presets</h3>
          <div className="inline-form">
            <input className="text-input" type="text" placeholder="Preset name" value={presetName} onChange={(e) => setPresetName(e.target.value)} maxLength={28} aria-label="Preset name" />
            <button type="button" className="btn primary" onClick={() => { saveTitlePreset(presetName); setPresetName(''); }}><Save size={18} /> Save style</button>
          </div>
          {project.titlePresets.length === 0 ? <div className="field-hint">No saved presets yet. A preset keeps font, colours, border and shadow, not the text or timing.</div> : (
            <div className="preset-list">
              {project.titlePresets.map((p) => (
                <div className="preset-item" key={p.id}>
                  <button type="button" className="preset-apply" onClick={() => applyTitlePreset(p.id)}>
                    <span style={{ color: p.layer.color, fontFamily: p.layer.font }}>Aa</span> {p.name}
                  </button>
                  <button type="button" className="icon-btn danger small-icon" onClick={() => deleteTitlePreset(p.id)} aria-label={`Delete preset ${p.name}`}><Trash2 size={16} /></button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ColorPanel() {
  const project = useStore((s) => s.current)!;
  const selectedClipId = useStore((s) => s.selectedClipId);
  const currentTime = useStore((s) => s.currentTime);
  const setAnimProp = useStore((s) => s.setAnimProp);
  const toggleKeyframes = useStore((s) => s.toggleKeyframes);
  const patchClip = useStore((s) => s.patchClip);
  const addLutToClip = useStore((s) => s.addLutToClip);
  const showToast = useStore((s) => s.showToast);
  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const lutInputRef = useRef<HTMLInputElement>(null);
  const [lutError, setLutError] = useState<string | null>(null);
  const [lutBusy, setLutBusy] = useState(false);

  if (!clip) return <div className="panel"><EmptyHint>Select a video clip or photo to grade its colour.</EmptyHint></div>;
  const local = Math.min(clip.duration, Math.max(0, currentTime - clip.start));
  const luts = Object.values(project.luts);
  const lutId = clip.color.lutId && project.luts[clip.color.lutId] ? clip.color.lutId : '';
  const animated = (key: Parameters<typeof toggleKeyframes>[1]) => (clip.keyframes[key]?.length ?? 0) > 0;
  const kf = (key: Parameters<typeof toggleKeyframes>[1]) => ({ active: false, animated: animated(key), onToggle: () => toggleKeyframes(clip.id, key) });
  const val = (key: Parameters<typeof setAnimProp>[1], fallback: number) => {
    // Use the evaluated value so animated sliders follow the playhead.
    const keys = clip.keyframes[key];
    if (!keys || keys.length === 0) return fallback;
    // evalAnimValue is lightweight; import lazily avoided by computing here through store helper
    return evalAnim(clip, key, local, fallback);
  };

  const onLutFile = async (file: File | null) => {
    if (!file) return;
    setLutError(null);
    setLutBusy(true);
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('This LUT file is too large. Use a .cube LUT of 65 or fewer points.');
      const text = await file.text();
      const lut = parseCubeLut(text, file.name.replace(/\.cube$/i, ''));
      await addLutToClip(clip.id, lut);
      showToast(`LUT "${lut.name}" imported (${lut.size}×${lut.size}×${lut.size}).`, 'success');
    } catch (err) {
      setLutError(err instanceof Error ? err.message : 'Could not read this LUT file.');
    } finally {
      setLutBusy(false);
      if (lutInputRef.current) lutInputRef.current.value = '';
    }
  };

  return (
    <div className="panel">
      <div className="clip-summary">
        <div className="clip-summary-name">{clip.name}</div>
        <div className="clip-summary-meta">Colour and light. Tap the diamond to animate a value with keyframes.</div>
      </div>
      <div className="grid-2">
        <Slider label="Brightness" value={val('brightness', clip.color.brightness)} min={-100} max={100} step={1} reset={0} onChange={(v) => setAnimProp(clip.id, 'brightness', v)} keyframe={kf('brightness')} />
        <Slider label="Contrast" value={val('contrast', clip.color.contrast)} min={-100} max={100} step={1} reset={0} onChange={(v) => setAnimProp(clip.id, 'contrast', v)} keyframe={kf('contrast')} />
        <Slider label="Saturation" value={val('saturation', clip.color.saturation)} min={-100} max={100} step={1} reset={0} onChange={(v) => setAnimProp(clip.id, 'saturation', v)} keyframe={kf('saturation')} />
        <Slider label="Temperature" value={val('temperature', clip.color.temperature)} min={-100} max={100} step={1} reset={0} onChange={(v) => setAnimProp(clip.id, 'temperature', v)} keyframe={kf('temperature')} hint="Negative is cooler (blue). Positive is warmer (orange)." />
        <Slider label="Tint" value={val('tint', clip.color.tint)} min={-100} max={100} step={1} reset={0} onChange={(v) => setAnimProp(clip.id, 'tint', v)} keyframe={kf('tint')} hint="Negative is greener. Positive is more magenta." />
        <Slider label="Vignette" value={val('vignette', clip.color.vignette)} min={0} max={100} step={1} reset={0} onChange={(v) => setAnimProp(clip.id, 'vignette', v)} keyframe={kf('vignette')} />
      </div>
      <h3 className="section-title">Look-up table (.cube)</h3>
      <label className="field-block">
        <span className="field-label">LUT</span>
        <select
          className="select" value={lutId} aria-label="LUT"
          onChange={(e) => {
            const next = e.target.value;
            patchClip(clip.id, { color: { ...clip.color, lutId: next || undefined, lutStrength: next ? (clip.color.lutStrength || 100) : clip.color.lutStrength } });
          }}
        >
          <option value="">None</option>
          {luts.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.size}³)</option>)}
        </select>
      </label>
      <input ref={lutInputRef} type="file" accept=".cube,text/plain" className="visually-hidden" data-testid="lut-input" onChange={(e) => { void onLutFile(e.target.files?.[0] ?? null); }} />
      <button type="button" className="btn wide" onClick={() => lutInputRef.current?.click()} disabled={lutBusy}>{lutBusy ? 'Reading LUT…' : 'Import a .cube LUT for this clip'}</button>
      {lutError ? <div className="error-box" role="alert">{lutError}</div> : null}
      <div className="field-hint">PocketCut reads 3D .cube LUTs with 2 to 65 points. 1D LUTs are not supported in this build. The LUT is stored inside the project and travels with a project file.</div>
      {lutId ? (
        <Slider label="LUT strength" value={val('lutStrength', clip.color.lutStrength)} min={0} max={100} step={1} unit="%" reset={100} onChange={(v) => setAnimProp(clip.id, 'lutStrength', v)} keyframe={kf('lutStrength')} />
      ) : null}
    </div>
  );
}

// Local keyframe evaluator for display (same curve as the compositor).
import { evalKeyframes, staticAnimValue } from '../../lib/defaults';
import type { Clip, AnimProp } from '../../types';
function evalAnim(clip: Clip, prop: AnimProp, local: number, fallback: number): number {
  const keys = clip.keyframes[prop];
  if (!keys || keys.length === 0) return fallback ?? staticAnimValue(clip, prop);
  return evalKeyframes(keys, local, fallback);
}
