import { useRef, useState } from 'react';
import { FilePlus2, Film, Image as ImageIcon, Music, PlusCircle, Trash2 } from 'lucide-react';
import { useStore } from '../../store';
import { putAsset } from '../../db';
import { importOneFile } from '../../lib/media';
import { formatBytes, formatDuration } from '../../lib/defaults';
import { EmptyHint } from '../ui';

export function MediaPanel() {
  const project = useStore((s) => s.current)!;
  const assets = useStore((s) => s.assets);
  const addAsset = useStore((s) => s.addAsset);
  const removeAsset = useStore((s) => s.removeAsset);
  const addClipFromAsset = useStore((s) => s.addClipFromAsset);
  const showToast = useStore((s) => s.showToast);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const onFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setErrors([]);
    const errs: string[] = [];
    let ok = 0;
    for (let i = 0; i < list.length; i++) {
      setBusy(`Importing ${i + 1} of ${list.length}: ${list[i].name}`);
      const outcome = await importOneFile(list[i], project.id);
      if (outcome.asset && !outcome.error) {
        try {
          await putAsset(outcome.asset, list[i]);
          addAsset(outcome.asset);
          ok++;
        } catch (err) {
          errs.push(`${outcome.fileName}: could not save it on this phone. Storage may be full.`);
        }
      } else {
        errs.push(`${outcome.fileName}: ${outcome.error}`);
      }
    }
    setBusy(null);
    setErrors(errs);
    if (ok > 0) showToast(`${ok} media item${ok === 1 ? '' : 's'} added to this project.`, 'success');
    if (errs.length > 0) showToast(`${errs.length} file${errs.length === 1 ? '' : 's'} could not be imported.`, 'error');
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="panel">
      <div className="panel-actions">
        <input
          ref={inputRef} type="file" accept="video/*,image/*,audio/*" multiple className="visually-hidden"
          onChange={(e) => { void onFiles(e.target.files); }} data-testid="media-input"
        />
        <button type="button" className="btn primary wide" onClick={() => inputRef.current?.click()} disabled={!!busy}>
          <FilePlus2 size={20} /> {busy ? busy : 'Import video, photo or audio'}
        </button>
      </div>
      <div className="field-hint">Files come from the phone picker and stay on this device. Photos default to 3 seconds. HEVC videos need a phone decoder that Chrome can use.</div>
      {errors.length > 0 ? (
        <div className="error-box" role="alert">
          {errors.map((e, i) => <div key={i}>{e}</div>)}
        </div>
      ) : null}
      {assets.length === 0 ? (
        <EmptyHint>No media yet. Import a clip from your phone to start editing.</EmptyHint>
      ) : (
        <div className="media-list">
          {assets.map((asset) => (
            <div className="media-card" key={asset.id} data-testid={`asset-${asset.name}`}>
              <div className="media-thumb">
                {asset.thumbnail ? <img src={asset.thumbnail} alt="" /> : (
                  <div className="media-thumb-fallback">{asset.kind === 'audio' ? <Music size={28} /> : asset.kind === 'image' ? <ImageIcon size={28} /> : <Film size={28} />}</div>
                )}
                <span className="media-kind">{asset.kind === 'audio' ? <Music size={12} /> : asset.kind === 'image' ? <ImageIcon size={12} /> : <Film size={12} />}{asset.kind}</span>
              </div>
              <div className="media-info">
                <div className="media-name" title={asset.name}>{asset.name}</div>
                <div className="media-meta">
                  {formatDuration(asset.duration)}{asset.width ? ` · ${asset.width}×${asset.height}` : ''} · {formatBytes(asset.size)}{asset.kind === 'video' && asset.hasAudio ? ' · sound' : ''}
                </div>
              </div>
              <div className="media-btns">
                <button type="button" className="btn small primary" onClick={() => { addClipFromAsset(asset.id); showToast('Clip added at the playhead.', 'success'); }} aria-label={`Add ${asset.name} to the timeline`}>
                  <PlusCircle size={18} /> Add
                </button>
                <button type="button" className="icon-btn danger" onClick={() => { if (window.confirm(`Remove "${asset.name}" and its timeline clips from this project?`)) void removeAsset(asset.id); }} aria-label={`Delete ${asset.name}`}>
                  <Trash2 size={18} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
