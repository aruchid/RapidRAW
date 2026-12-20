import { invoke } from '@tauri-apps/api/core';
import { Invokes } from '../types/invokes';
import type { ImageFile } from '../types/library';

const PREFIX = 'apple-photos:';

export const appleAlbumKey = (id: string) => PREFIX + id;
export const appleAlbumId = (key?: string | null) => (key?.startsWith(PREFIX) ? key.slice(PREFIX.length) : null);

export interface AppleAlbum {
  id: string;
  name: string;
  writable: boolean;
}

interface ApplePhotoPage {
  images: ImageFile[];
  next: number;
  total: number;
}

let pendingAlbums: Promise<AppleAlbum[]> | null = null;

export function listAppleAlbums() {
  pendingAlbums ??= invoke<AppleAlbum[]>(Invokes.ApplePhotos, { request: { action: 'albums' } }).finally(() => {
    pendingAlbums = null;
  });
  return pendingAlbums;
}

export async function applePhotoPage(id: string, offset: number) {
  if (offset === 0) await listAppleAlbums();
  return invoke<ApplePhotoPage>(Invokes.ApplePhotos, {
    request: { action: 'page', id, offset, limit: offset === 0 ? 96 : 1024 },
  });
}
