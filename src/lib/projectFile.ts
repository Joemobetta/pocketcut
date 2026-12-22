import { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';
import type { Asset, Project } from '../types';
import { deepClone, uid } from './defaults';
import { getAssets, putAsset, putProject } from '../db';
import { getBlobForAsset } from './media';

export async function exportProjectFile(project: Project): Promise<{ blob: Blob; fileName: string }> {
  const assets = await getAssets(project.id);
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  const manifest = {
    app: 'PocketCut',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    project,
    assets: assets.map((a) => ({ ...a })),
  };
  await writer.add('pocketcut.json', new TextReader(JSON.stringify(manifest)));
  for (const asset of assets) {
    const blob = await getBlobForAsset(asset);
    if (blob) await writer.add(`media/${asset.mediaId}`, new BlobReader(blob));
  }
  const blob = await writer.close();
  const safe = project.name.replace(/[^\w\-]+/g, '_').slice(0, 40) || 'project';
  return { blob, fileName: `${safe}.pocketcut` };
}

export async function importProjectFile(file: File): Promise<Project> {
  if (file.size > 2 * 1024 ** 3) throw new Error('This project file is larger than 2 GB and cannot be opened on a phone.');
  const reader = new ZipReader(new BlobReader(file));
  try {
    let entries: { filename: string; directory: boolean }[];
    try { entries = await reader.getEntries(); } catch { throw new Error('This is not a valid .pocketcut project file.'); }
    const manifestEntry = entries.find((e) => !e.directory && e.filename === 'pocketcut.json');
    if (!manifestEntry) throw new Error('This project file has no project data inside.');
    const text = await (manifestEntry as any).getData(new TextWriter());
    let manifest: { app?: string; project?: Project; assets?: Asset[] };
    try { manifest = JSON.parse(text); } catch { throw new Error('The project data in this file is damaged.'); }
    if (!manifest.project || manifest.project.schemaVersion !== 1 || !Array.isArray(manifest.project.clips)) {
      throw new Error('This project file uses an unknown format.');
    }
    const project = deepClone(manifest.project);
    project.id = uid('proj');
    // Keep the original name visible, but mark the copy so it is not confused with the source project.
    project.name = `${project.name || 'Project'} (imported)`.slice(0, 60);
    project.updatedAt = Date.now();
    const newAssets: Asset[] = [];
    const assetMap = new Map<string, string>();
    const missing: string[] = [];
    for (const a of manifest.assets ?? []) {
      const entry = entries.find((e) => !e.directory && e.filename === `media/${a.mediaId}`);
      if (!entry) { missing.push(a.name); continue; }
      const blob: Blob = await (entry as any).getData(new BlobWriter());
      const newAssetId = uid('asset');
      const newMediaId = uid('media');
      assetMap.set(a.id, newAssetId);
      const asset: Asset = { ...a, id: newAssetId, projectId: project.id, mediaId: newMediaId };
      await putAsset(asset, blob);
      newAssets.push(asset);
    }
    if (missing.length) throw new Error(`The project file is missing media for: ${missing.join(', ')}.`);
    for (const clip of project.clips) clip.assetId = assetMap.get(clip.assetId) ?? clip.assetId;
    await putProject(project);
    return project;
  } finally {
    try { await reader.close(); } catch { /* ignore */ }
  }
}
