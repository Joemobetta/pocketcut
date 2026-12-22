import { useEffect, useRef, useState } from 'react';
import { Circle, Link2, Mic, Square, Unlink } from 'lucide-react';
import { useStore } from '../../store';
import { putAsset } from '../../db';
import { importOneFile } from '../../lib/media';
import { startVoiceRecording, type VoiceRecorder } from '../../lib/audio';
import { formatTime, snapTime } from '../../lib/defaults';
import { EmptyHint, Slider, Toggle } from '../ui';

function freeAudioTrack(project: NonNullable<ReturnType<typeof useStore.getState>['current']>, start: number, preferredTrackId?: string): string | null {
  const usable = project.tracks.filter((t) => t.kind === 'audio' && t.index < project.audioTrackCount && !t.locked);
  const isFree = (trackId: string) => !project.clips.some((c) => c.trackId === trackId && start < c.start + c.duration - 0.02 && c.start < start + 0.25);
  if (preferredTrackId && usable.some((t) => t.id === preferredTrackId) && isFree(preferredTrackId)) return preferredTrackId;
  for (const t of usable) if (isFree(t.id)) return t.id;
  return null;
}

export function AudioPanel() {
  const project = useStore((s) => s.current)!;
  const selectedClipId = useStore((s) => s.selectedClipId);
  const assets = useStore((s) => s.assets);
  const currentTime = useStore((s) => s.currentTime);
  const previewClip = useStore((s) => s.previewClip);
  const beginGesture = useStore((s) => s.beginGesture);
  const endGesture = useStore((s) => s.endGesture);
  const patchClip = useStore((s) => s.patchClip);
  const unlinkAudio = useStore((s) => s.unlinkAudio);
  const relinkAudio = useStore((s) => s.relinkAudio);
  const addClipFromAsset = useStore((s) => s.addClipFromAsset);
  const addAsset = useStore((s) => s.addAsset);
  const setCurrentTime = useStore((s) => s.setCurrentTime);
  const setPlaying = useStore((s) => s.setPlaying);
  const setTool = useStore((s) => s.setTool);
  const showToast = useStore((s) => s.showToast);

  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const asset = clip ? assets.find((a) => a.id === clip.assetId) : undefined;

  const [recState, setRecState] = useState<'idle' | 'recording' | 'processing'>('idle');
  const [recError, setRecError] = useState<string | null>(null);
  const [recElapsed, setRecElapsed] = useState(0);
  const recRef = useRef<{ recorder: VoiceRecorder; start: number; trackId: string; timer: ReturnType<typeof setInterval> } | null>(null);
  const stateRef = useRef(recState);
  stateRef.current = recState;

  // If the panel is closed while recording, discard the take and stop playback.
  useEffect(() => {
    return () => {
      const rec = recRef.current;
      if (rec) {
        clearInterval(rec.timer);
        rec.recorder.cancel();
        recRef.current = null;
        useStore.getState().setPlaying(false);
      }
    };
  }, []);

  const startRecording = async () => {
    if (recState !== 'idle') return;
    setRecError(null);
    const s = useStore.getState();
    if (!s.current) return;
    const at = snapTime(Math.min(s.currentTime, s.current.duration), s.current, s.current.fps);
    const preferred = clip?.kind === 'audio' ? clip.trackId : undefined;
    const trackId = freeAudioTrack(s.current, at, preferred);
    if (!trackId) {
      setRecError('No free audio track at the playhead with room for a voiceover. Move the playhead or free an audio lane first.');
      return;
    }
    let recorder: VoiceRecorder;
    try {
      recorder = await startVoiceRecording();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone access failed.';
      setRecError(msg.includes('Permission') || msg.includes('NotAllowed') || msg.includes('denied')
        ? 'Microphone permission was refused. Allow the microphone for this site in Chrome settings, then try again.'
        : `Could not start the microphone: ${msg}`);
      return;
    }
    // Start the timeline so the owner can narrate against the picture.
    setCurrentTime(at);
    setPlaying(true);
    const t0 = performance.now();
    const timer = setInterval(() => setRecElapsed((performance.now() - t0) / 1000), 200);
    recRef.current = { recorder, start: at, trackId, timer };
    setRecElapsed(0);
    setRecState('recording');
  };

  const stopRecording = async () => {
    const rec = recRef.current;
    if (!rec) return;
    recRef.current = null;
    clearInterval(rec.timer);
    setPlaying(false);
    setRecState('processing');
    const s = useStore.getState();
    try {
      const blob = await rec.recorder.stop();
      const mime = blob.type || rec.recorder.mimeType || 'audio/webm';
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      const now = new Date();
      const stamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const file = new File([blob], `Voiceover ${stamp}.${ext}`, { type: mime });
      const outcome = await importOneFile(file, s.current!.id);
      if (!outcome.asset || outcome.error) throw new Error(outcome.error || 'The recording could not be read back.');
      await putAsset(outcome.asset, blob);
      addAsset(outcome.asset);
      // Put the new clip exactly where the recording started, on the chosen free audio lane.
      useStore.getState().setCurrentTime(rec.start);
      const newId = addClipFromAsset(outcome.asset.id, rec.trackId);
      if (!newId) throw new Error('The voiceover was recorded but could not be placed on the timeline.');
      useStore.getState().setCurrentTime(rec.start);
      setTool('audio', true);
      showToast(`Voiceover added at ${formatTime(rec.start, s.current!.fps, false)}.`, 'success');
    } catch (err) {
      setRecError(err instanceof Error ? err.message : 'The voiceover could not be saved.');
    } finally {
      setRecState('idle');
    }
  };

  const audioEditable = clip && (clip.kind === 'audio' || (clip.kind === 'video' && clip.audioLinked && !!asset?.hasAudio));
  const maxFade = clip ? Math.max(0.1, Math.min(3, clip.duration)) : 3;

  return (
    <div className="panel">
      {clip && !audioEditable ? (
        <EmptyHint>
          {clip.kind === 'video' && asset?.hasAudio && !clip.audioLinked
            ? 'This video clip has no linked sound. Select its audio clip on an audio lane to edit the sound.'
            : clip.kind === 'audio'
              ? 'Select an audio clip or a video clip with sound.'
              : 'This clip has no sound. Add a music or voiceover clip to an audio lane, or select a clip with sound.'}
        </EmptyHint>
      ) : null}

      {audioEditable && clip ? (
        <>
          <div className="clip-summary">
            <div className="clip-summary-name">{clip.kind === 'audio' ? clip.name : `${clip.name} (video sound)`}</div>
            <div className="clip-summary-meta">{clip.kind === 'audio' ? 'Audio clip' : 'Linked sound of the video clip'} · {clip.duration.toFixed(2)}s</div>
          </div>
          <div className="grid-2">
            <Slider label="Volume" value={Math.round(clip.volume * 100)} min={0} max={150} step={1} unit="%" reset={100} onStart={beginGesture} onChange={(v) => previewClip(clip.id, { volume: v / 100 })} onEnd={endGesture} />
            <Slider label="Fade in" value={Math.min(clip.fadeIn, maxFade)} min={0} max={maxFade} step={0.05} unit=" s" reset={0} onStart={beginGesture} onChange={(v) => previewClip(clip.id, { fadeIn: v })} onEnd={endGesture} />
            <Slider label="Fade out" value={Math.min(clip.fadeOut, maxFade)} min={0} max={maxFade} step={0.05} unit=" s" reset={0} onStart={beginGesture} onChange={(v) => previewClip(clip.id, { fadeOut: v })} onEnd={endGesture} />
          </div>
          <h3 className="section-title">3-band EQ</h3>
          <div className="grid-2">
            <Slider label="Low (200 Hz)" value={clip.eqLow} min={-12} max={12} step={0.5} unit=" dB" reset={0} onStart={beginGesture} onChange={(v) => previewClip(clip.id, { eqLow: v })} onEnd={endGesture} />
            <Slider label="Mid (1 kHz)" value={clip.eqMid} min={-12} max={12} step={0.5} unit=" dB" reset={0} onStart={beginGesture} onChange={(v) => previewClip(clip.id, { eqMid: v })} onEnd={endGesture} />
            <Slider label="High (6 kHz)" value={clip.eqHigh} min={-12} max={12} step={0.5} unit=" dB" reset={0} onStart={beginGesture} onChange={(v) => previewClip(clip.id, { eqHigh: v })} onEnd={endGesture} />
          </div>
          {clip.kind === 'audio' ? (
            <>
              <h3 className="section-title">Auto-duck under video sound</h3>
              <Toggle
                label="Duck this music when video sound plays"
                hint="PocketCut turns this clip down while sound from video clips is present, then brings it back. Use it for background music."
                checked={clip.duck}
                onChange={(v) => patchClip(clip.id, { duck: v })}
              />
              <div className="grid-2">
                <Slider label="Duck amount" value={clip.duckAmount} min={0} max={100} step={1} unit="%" reset={70} disabled={!clip.duck} onStart={beginGesture} onChange={(v) => previewClip(clip.id, { duckAmount: v })} onEnd={endGesture} />
                <Slider label="Sensitivity" value={clip.duckSensitivity} min={0} max={100} step={1} reset={55} disabled={!clip.duck} onStart={beginGesture} onChange={(v) => previewClip(clip.id, { duckSensitivity: v })} onEnd={endGesture} hint="Higher means quieter video sound can trigger the duck." />
              </div>
            </>
          ) : null}
          <div className="btn-grid">
            {clip.kind === 'video' && clip.audioLinked && asset?.hasAudio ? (
              <button type="button" className="btn" onClick={() => unlinkAudio(clip.id)}><Unlink size={18} /> Unlink audio to an audio track</button>
            ) : null}
            {clip.kind === 'audio' && clip.linkedGroupId ? (
              <button type="button" className="btn" onClick={() => relinkAudio(clip.id)}><Link2 size={18} /> Link back to the video clip</button>
            ) : null}
          </div>
        </>
      ) : null}

      <h3 className="section-title"><Mic size={17} /> Voiceover</h3>
      <div className={`rec-box ${recState}`}>
        {recState === 'idle' ? (
          <>
            <button type="button" className="btn record-btn wide" onClick={() => { void startRecording(); }} data-testid="voiceover-record">
              <Circle size={18} fill="currentColor" /> Record voiceover from {formatTime(currentTime, project.fps, false)}
            </button>
            <div className="field-hint">The timeline plays while you speak. The take is added on a free audio lane at the playhead. Use headphones for the cleanest sound. Keep this panel open until you tap Stop.</div>
          </>
        ) : recState === 'recording' ? (
          <>
            <div className="rec-live"><span className="rec-dot" /> Recording {formatTime(recElapsed, project.fps, false)}</div>
            <button type="button" className="btn record-btn stop wide" onClick={() => { void stopRecording(); }} data-testid="voiceover-stop">
              <Square size={18} fill="currentColor" /> Stop and add voiceover
            </button>
            <div className="field-hint">Speak now. Tap Stop when you finish. The take lands at the time where you started.</div>
          </>
        ) : (
          <div className="rec-live">Saving the voiceover and adding it to the timeline…</div>
        )}
        {recError ? <div className="error-box" role="alert">{recError}</div> : null}
      </div>
    </div>
  );
}
