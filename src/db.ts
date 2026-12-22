import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Asset, Lut, Project } from './types';

interface PocketCutDB extends DBSchema {
  projects: { key: string; value: Project };
  assets: { key: string; value: Asset; indexes: { byProject: string } };
  media: { key: string; value: Blob };
  luts: { key: string; value: Lut };
}

let dbPromise: Promise<IDBPDatabase<PocketCutDB>> | null = null;

export function db(): Promise<IDBPDatabase<PocketCutDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PocketCutDB>('pocketcut', 1, {
      upgrade(database) {
        database.createObjectStore('projects', { keyPath: 'id' });
        const assets = database.createObjectStore('assets', { keyPath: 'id' });
        assets.createIndex('byProject', 'projectId');
        database.createObjectStore('media');
        database.createObjectStore('luts', { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

export async function listProjects(): Promise<Project[]> {
  const all = await (await db()).getAll('projects');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(id: string): Promise<Project | undefined> {
  return (await db()).get('projects', id);
}

export async function putProject(project: Project): Promise<void> {
  await (await db()).put('projects', project);
}

export async function deleteProjectDeep(projectId: string): Promise<void> {
  const database = await db();
  const assets = await database.getAllFromIndex('assets', 'byProject', projectId);
  const tx = database.transaction(['projects', 'assets', 'media', 'luts'], 'readwrite');
  await tx.objectStore('projects').delete(projectId);
  for (const asset of assets) {
    await tx.objectStore('assets').delete(asset.id);
    const others = (await database.getAll('assets')).filter((a) => a !== asset && a.mediaId === asset.mediaId);
    if (others.length === 0) await tx.objectStore('media').delete(asset.mediaId);
  }
  await tx.done;
}

export async function getAssets(projectId: string): Promise<Asset[]> {
  const assets = await (await db()).getAllFromIndex('assets', 'byProject', projectId);
  return assets.sort((a, b) => a.createdAt - b.createdAt);
}

export async function putAsset(asset: Asset, blob?: Blob): Promise<void> {
  const database = await db();
  const tx = database.transaction(['assets', 'media'], 'readwrite');
  if (blob) await tx.objectStore('media').put(blob, asset.mediaId);
  await tx.objectStore('assets').put(asset);
  await tx.done;
}

export async function putAssets(assets: Asset[]): Promise<void> {
  const database = await db();
  const tx = database.transaction('assets', 'readwrite');
  for (const asset of assets) await tx.objectStore('assets').put(asset);
  await tx.done;
}

export async function getMediaBlob(mediaId: string): Promise<Blob | undefined> {
  return (await db()).get('media', mediaId);
}

export async function getLut(id: string): Promise<Lut | undefined> {
  return (await db()).get('luts', id);
}

export async function putLut(lut: Lut): Promise<void> {
  await (await db()).put('luts', lut);
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (!navigator.storage?.estimate) return null;
    const e = await navigator.storage.estimate();
    return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
  } catch {
    return null;
  }
}
