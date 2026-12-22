import { useEffect, useRef, useState } from 'react';
import {
  Clapperboard, Copy, Download, FileUp, FolderOpen, Loader2, Pencil, Plus, Trash2,
} from 'lucide-react';
import { useStore } from '../store';
import { getAssets, requestPersistentStorage } from '../db';
import { exportProjectFile, importProjectFile } from '../lib/projectFile';
import { saveBlobToDownloads } from '../engine/export';
import { formatDuration } from '../lib/defaults';
import { ASPECTS, FPS_OPTIONS, type AspectRatio } from '../types';
import { Modal, Segmented } from './ui';

function updatedLabel(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} h ago`;
  return new Date(ts).toLocaleDateString();
}

export function ProjectManager() {
  const projects = useStore((s) => s.projects);
  const ready = useStore((s) => s.ready);
  const storagePersisted = useStore((s) => s.storagePersisted);
  const createProject = useStore((s) => s.createProject);
  const openProject = useStore((s) => s.openProject);
  const renameProject = useStore((s) => s.renameProject);
  const duplicateProject = useStore((s) => s.duplicateProject);
  const deleteProject = useStore((s) => s.deleteProject);
  const refreshProjects = useStore((s) => s.refreshProjects);
  const showToast = useStore((s) => s.showToast);

  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState('My first cut');
  const [aspect, setAspect] = useState<AspectRatio>('9:16');
  const [fps, setFps] = useState(30);
  const [creating, setCreating] = useState(false);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const next: Record<string, string | null> = {};
      for (const p of projects) {
        try {
          const assets = await getAssets(p.id);
          const withThumb = assets.find((a) => a.kind !== 'audio' && a.thumbnail) ?? assets.find((a) => a.kind === 'audio');
          next[p.id] = withThumb?.thumbnail ?? null;
        } catch { next[p.id] = null; }
      }
      if (alive) setThumbs(next);
    })();
    return () => { alive = false; };
  }, [projects]);

  const onCreate = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const id = await createProject(name, aspect, fps);
      setNewOpen(false);
      setName('');
      void requestPersistentStorage();
      await openProject(id);
    } catch (err) {
      showToast('Could not create the project. Storage may be full.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const onImportFile = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    try {
      const project = await importProjectFile(file);
      await refreshProjects();
      showToast(`Imported "${project.name}".`, 'success');
      await openProject(project.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not import this project file.', 'error');
    } finally {
      setImporting(false);
      if (importRef.current) importRef.current.value = '';
    }
  };

  const onExportFile = async (id: string) => {
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    setBusy(`export:${id}`);
    try {
      const { blob, fileName } = await exportProjectFile(p);
      saveBlobToDownloads(blob, fileName);
      showToast(`${fileName} is ready in Downloads. It includes the media.`, 'success');
    } catch (err) {
      console.error(err);
      showToast('Could not build the project file. Storage or memory may be full.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const deleteTarget = projects.find((p) => p.id === deleteId) ?? null;
  const renameTarget = projects.find((p) => p.id === renameId) ?? null;

  return (
    <div className="home">
      <header className="home-head">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true"><Clapperboard size={26} /></div>
          <div>
            <h1>PocketCut</h1>
            <p>Your phone is the edit suite. Nothing leaves the device.</p>
          </div>
        </div>
        <div className="home-actions">
          <button type="button" className="btn primary big" onClick={() => { setName(`My first cut`); setNewOpen(true); }} data-testid="new-project">
            <Plus size={22} /> New project
          </button>
          <input ref={importRef} type="file" accept=".pocketcut,application/zip" className="visually-hidden" data-testid="project-import-input" onChange={(e) => { void onImportFile(e.target.files?.[0] ?? null); }} />
          <button type="button" className="btn big" onClick={() => importRef.current?.click()} disabled={importing}>
            {importing ? <Loader2 size={20} className="spin" /> : <FileUp size={20} />} {importing ? 'Importing…' : 'Import project'}
          </button>
        </div>
      </header>

      <div className="home-note">
        {storagePersisted === false
          ? 'Autosave is on. Create a project and Chrome may ask to keep the site data so the phone does not clear it when storage gets tight.'
          : 'Projects, media and edits are saved in this browser on this phone. Use “Export file” to keep a backup you can move.'}
      </div>

      {!ready ? (
        <div className="home-loading"><Loader2 className="spin" size={24} /> Opening your projects…</div>
      ) : projects.length === 0 ? (
        <div className="home-empty">
          <div className="empty-art" aria-hidden="true"><Clapperboard size={44} /></div>
          <h2>No projects yet</h2>
          <p>Start a vertical video for Shorts, a square post, or a wide film. Pick a ratio and frame rate; you can fill it with clips from your phone right after.</p>
          <button type="button" className="btn primary big" onClick={() => { setName('My first cut'); setNewOpen(true); }}><Plus size={22} /> Create your first project</button>
        </div>
      ) : (
        <div className="project-grid" data-testid="project-grid">
          {projects.map((p) => {
            const a = ASPECTS[p.aspect];
            const thumb = thumbs[p.id];
            return (
              <article className="project-card" key={p.id} data-testid={`project-card-${p.name}`}>
                <div className="project-frame-wrap">
                  <div className={`project-frame aspect-${p.aspect.replace(':', '-')}`} style={{ aspectRatio: `${a.w} / ${a.h}` }}>
                    {thumb ? <img src={thumb} alt="" /> : <div className="project-frame-empty"><Clapperboard size={22} /></div>}
                    <span className="project-ratio">{p.aspect}</span>
                    <span className="project-dur">{formatDuration(p.duration)}</span>
                  </div>
                </div>
                <div className="project-info">
                  <h2 className="project-name" title={p.name}>{p.name}</h2>
                  <div className="project-meta">{a.label} · {p.fps} fps · {p.clips.length} clip{p.clips.length === 1 ? '' : 's'} · {p.titles.length} title{p.titles.length === 1 ? '' : 's'}</div>
                  <div className="project-meta small">Edited {updatedLabel(p.updatedAt)}</div>
                  <div className="project-actions">
                    <button type="button" className="btn primary" onClick={() => { void openProject(p.id); }}><FolderOpen size={19} /> Open</button>
                    <button type="button" className="icon-btn" aria-label={`Rename ${p.name}`} title="Rename" onClick={() => { setRenameId(p.id); setRenameValue(p.name); }}><Pencil size={19} /></button>
                    <button type="button" className="icon-btn" aria-label={`Duplicate ${p.name}`} title="Duplicate" onClick={() => { void duplicateProject(p.id); showToast('Project duplicated with its media.', 'success'); }}><Copy size={19} /></button>
                    <button type="button" className="icon-btn" aria-label={`Export ${p.name} as a file`} title="Export project file (.pocketcut with media)" onClick={() => { void onExportFile(p.id); }} disabled={busy === `export:${p.id}`}>
                      {busy === `export:${p.id}` ? <Loader2 size={19} className="spin" /> : <Download size={19} />}
                    </button>
                    <button type="button" className="icon-btn danger" aria-label={`Delete ${p.name}`} title="Delete" onClick={() => setDeleteId(p.id)}><Trash2 size={19} /></button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <footer className="home-foot">PocketCut runs fully in your browser. Open source parts: React, PixiJS, Mediabunny, WebCodecs. No account, no upload, no paid service.</footer>

      {newOpen ? (
        <Modal title="New project" onClose={() => { if (!creating) setNewOpen(false); }}>
          <div className="stack">
            <label className="field-block">
              <span className="field-label">Project name</span>
              <input className="text-input" type="text" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Name your cut" data-testid="new-project-name" autoFocus />
            </label>
            <div>
              <div className="field-label">Aspect ratio</div>
              <div className="aspect-grid" role="group" aria-label="Aspect ratio">
                {(Object.keys(ASPECTS) as AspectRatio[]).map((r) => (
                  <button key={r} type="button" className={`aspect-tile ${aspect === r ? 'active' : ''}`} onClick={() => setAspect(r)} aria-pressed={aspect === r} data-testid={`aspect-${r}`}>
                    <span className={`aspect-shape shape-${r.replace(':', '-')}`} aria-hidden="true" />
                    <span className="aspect-name">{r}</span>
                    <span className="aspect-label">{ASPECTS[r].label}</span>
                  </button>
                ))}
              </div>
            </div>
            <Segmented label="Frame rate" value={fps} options={FPS_OPTIONS.map((f) => ({ value: f as number, label: `${f} fps` }))} onChange={(v) => setFps(v)} />
            <div className="field-hint">You can make 3 video and 3 audio tracks bigger later (up to 6 + 6). Frame rate and aspect ratio stay fixed for the project.</div>
            <div className="btn-row">
              <button type="button" className="btn" onClick={() => setNewOpen(false)} disabled={creating}>Cancel</button>
              <button type="button" className="btn primary big" onClick={() => { void onCreate(); }} disabled={creating || !name.trim()} data-testid="create-project">
                {creating ? <Loader2 size={20} className="spin" /> : <Plus size={20} />} Create project
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {renameTarget ? (
        <Modal title="Rename project" onClose={() => setRenameId(null)}>
          <label className="field-block">
            <span className="field-label">Project name</span>
            <input className="text-input" type="text" value={renameValue} maxLength={60} autoFocus onChange={(e) => setRenameValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && renameValue.trim()) { void renameProject(renameTarget.id, renameValue); setRenameId(null); } }} />
          </label>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => setRenameId(null)}>Cancel</button>
            <button type="button" className="btn primary" disabled={!renameValue.trim()} onClick={() => { void renameProject(renameTarget.id, renameValue); setRenameId(null); }}>Save name</button>
          </div>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <Modal title="Delete project?" onClose={() => setDeleteId(null)}>
          <p className="modal-text">“{deleteTarget.name}” and its media will be removed from this phone. This cannot be undone. Export the project file first if you want a backup.</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => setDeleteId(null)}>Keep it</button>
            <button type="button" className="btn danger" onClick={() => { void deleteProject(deleteTarget.id); setDeleteId(null); showToast('Project deleted.', 'info'); }}><Trash2 size={18} /> Delete project</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
