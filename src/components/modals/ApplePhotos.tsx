import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronLeft, ChevronRight, Flower, Heart, ImageOff, Loader2, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Invokes } from '../../types/invokes';
import { useProcessStore } from '../../store/useProcessStore';
import { useUIStore } from '../../store/useUIStore';
import { useOsPlatform } from '../../hooks/useOsPlatform';
import Dropdown from '../ui/Dropdown';
import LibraryModalFrame from './LibraryModalFrame';

interface Album {
  id: string;
  name: string;
  writable: boolean;
}

interface Photo {
  id: string;
  width: number;
  height: number;
  date: number;
  favorite: boolean;
}

interface Page {
  photos: Photo[];
  total: number;
}

const PAGE_SIZE = 48;
const pageKey = (album: string, offset: number) => JSON.stringify([album, offset]);

type PhotosRequest =
  | { action: 'albums' }
  | { action: 'page'; id: string; offset: number; limit: number }
  | { action: 'thumbnail' | 'open'; id: string };

const photos = <T,>(request: PhotosRequest) => invoke<T>(Invokes.ApplePhotos, { request });

export function ApplePhotosButton({ splash = false }: { splash?: boolean }) {
  const { t } = useTranslation();
  const platform = useOsPlatform();
  if (platform !== 'macos') return null;
  return (
    <button
      type="button"
      className={
        splash
          ? 'flex items-center justify-center gap-3 rounded-md h-11 w-full shadow-md bg-surface text-text-primary font-semibold hover:bg-card-active'
          : 'flex items-center gap-2 w-full rounded-md px-3 py-2 text-sm font-medium text-text-primary hover:bg-card-active'
      }
      onClick={() => useUIStore.getState().setUI({ isApplePhotosOpen: true })}
    >
      <Flower size={splash ? 20 : 16} className="text-accent" />
      {t('applePhotos.title')}
    </button>
  );
}

export function useAppleAlbums(enabled: boolean) {
  const [albums, setAlbums] = useState<Album[] | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    photos<Album[]>({ action: 'albums' }).then(
      (items) => {
        if (active) {
          setError('');
          setAlbums(items);
        }
      },
      (err) => {
        if (active) {
          setAlbums(null);
          setError(String(err));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, version]);
  const reload = () => {
    setAlbums(null);
    setError('');
    setVersion((v) => v + 1);
  };
  return { albums, error, reload };
}

export function PhotosError({ error, retry }: { error: string; retry(): void }) {
  const { t } = useTranslation();
  const message =
    error === 'accessDenied'
      ? t('applePhotos.denied')
      : error === 'unavailable'
        ? t('applePhotos.unavailable')
        : error === 'unsupported'
          ? t('applePhotos.unsupported')
          : error;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-text-primary py-2">
      <span>{message}</span>
      <button className="text-accent hover:underline" onClick={retry}>
        {t('ui.errors.retry')}
      </button>
    </div>
  );
}

function PhotoPage({
  album,
  offset,
  changePage,
  close,
}: {
  album: Album | undefined;
  offset: number;
  changePage(offset: number): void;
  close(): void;
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState<Page | null>(null);
  const [previews, setPreviews] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [failedPhoto, setFailedPhoto] = useState('');
  const active = useRef(true);
  const albumId = album?.id ?? '';
  useEffect(() => {
    let current = true;
    active.current = true;
    const load = async () => {
      const result = await photos<Page>({ action: 'page', id: albumId, offset, limit: PAGE_SIZE });
      if (!current) return;
      setPage(result);
      const queue = result.photos.values();
      const worker = async () => {
        for (const photo of queue) {
          if (!current) break;
          const data = await photos<string>({ action: 'thumbnail', id: photo.id }).catch(() => null);
          if (current) setPreviews((prev) => ({ ...prev, [photo.id]: data }));
        }
      };
      await Promise.all(Array.from({ length: 5 }, worker));
    };
    load().catch((err) => {
      if (current) setError(String(err));
    });
    return () => {
      current = false;
      active.current = false;
    };
  }, [albumId, offset, revision]);

  const openPhoto = async (id: string) => {
    if (loading) return;
    setLoading(id);
    setFailedPhoto('');
    setError('');
    try {
      const path = await photos<string>({ action: 'open', id });
      if (!active.current) return;
      useUIStore.getState().setUI({ applePhotoSource: { path, albumId, offset } });
      useProcessStore.getState().setProcess({ filesToOpen: { paths: [path], skipped: 0 } });
      close();
    } catch (err) {
      if (active.current) {
        setError(String(err));
        setFailedPhoto(id);
        setLoading('');
      }
    }
  };
  const previous = t('applePhotos.previous');
  const next = t('applePhotos.next');
  const total = page?.total ?? 0;
  return (
    <div className="flex flex-col gap-3 min-h-0">
      <div className="flex items-center justify-between gap-3 text-sm text-text-secondary">
        <div className="flex items-center gap-2" role="status">
          {loading && (
            <>
              <Loader2 size={16} className="animate-spin" />
              {t('applePhotos.opening')}
            </>
          )}
          {!loading && page && total > 0 && (
            <span>
              {offset + 1}–{Math.min(total, offset + PAGE_SIZE)} / {total}
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <button
            className="rounded-md p-1 hover:bg-card-active disabled:opacity-30"
            aria-label={previous}
            title={previous}
            disabled={!!loading || !offset}
            onClick={() => changePage(offset - PAGE_SIZE)}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            className="rounded-md p-1 hover:bg-card-active disabled:opacity-30"
            aria-label={next}
            title={next}
            disabled={!!loading || offset + PAGE_SIZE >= total}
            onClick={() => changePage(offset + PAGE_SIZE)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      {error && (
        <PhotosError
          error={error}
          retry={() => {
            if (failedPhoto) return void openPhoto(failedPhoto);
            setError('');
            setRevision((v) => v + 1);
          }}
        />
      )}
      {!page && !error && <Loader2 className="animate-spin m-auto" />}
      {page && page.photos.length === 0 && (
        <p className="py-12 text-center text-text-secondary">{t('library.grid.emptyAlbum')}</p>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] auto-rows-min gap-2 overflow-y-auto custom-scrollbar pr-1">
        {page?.photos.map((item) => {
          const image = previews[item.id];
          const date = item.date ? new Date(item.date * 1000).toLocaleDateString() : '';
          const label = [date, item.width + ' × ' + item.height].filter(Boolean).join(' · ');
          return (
            <button
              key={item.id}
              className="group relative aspect-square rounded-md flex items-center justify-center bg-bg-primary overflow-hidden hover:ring-inset hover:ring-2 hover:ring-accent focus-visible:ring-2 focus-visible:ring-accent"
              disabled={!!loading}
              title={label}
              aria-label={label}
              onClick={() => openPhoto(item.id)}
            >
              {image ? (
                <img className="w-full h-full object-contain" src={'data:image/jpeg;base64,' + image} alt={label} />
              ) : image === null ? (
                <ImageOff className="text-text-secondary" />
              ) : (
                <Loader2 size={18} className="animate-spin text-text-secondary" />
              )}
              {item.favorite && (
                <Heart size={15} className="absolute top-2 right-2 text-white fill-white drop-shadow-md" />
              )}
              {loading === item.id && (
                <span className="absolute inset-0 grid place-items-center bg-black/50">
                  <Loader2 className="animate-spin text-white" />
                </span>
              )}
              {date && (
                <span className="absolute bottom-0 inset-x-0 bg-black/60 text-xs text-white py-1 opacity-0 group-hover:opacity-100">
                  {date}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function ApplePhotosBrowser() {
  const { t } = useTranslation();
  const { albums, error, reload } = useAppleAlbums(true);
  const source = useUIStore.getState().applePhotoSource;
  const [id, setId] = useState(source?.albumId ?? '');
  const [offset, setOffset] = useState(source?.offset ?? 0);
  const album = albums?.find((a) => a.id === id);
  const close = () => useUIStore.getState().setUI({ isApplePhotosOpen: false });
  return (
    <LibraryModalFrame isOpen title={t('applePhotos.title')} onClose={close} widthClassName="max-w-5xl">
      <div className="flex flex-col h-[65vh] gap-2">
        <div className="flex items-center gap-3">
          <Dropdown
            searchable
            searchPlaceholder={t('library.folders.searchPlaceholder')}
            className="grow min-w-0"
            options={[
              { label: t('library.navigator.views.all'), value: '' },
              ...(albums ?? []).map((a) => ({ label: a.name, value: a.id })),
            ]}
            value={album?.id ?? ''}
            disabled={!albums}
            onChange={(value) => {
              setId(value);
              setOffset(0);
            }}
          />
          <button
            aria-label={t('settings.data.refresh')}
            onClick={reload}
            className="p-2 rounded-md hover:bg-card-active"
          >
            <RefreshCw size={17} />
          </button>
          <button aria-label={t('modals.merge.close')} onClick={close} className="p-2 rounded-md hover:bg-card-active">
            <X size={18} />
          </button>
        </div>
        {error ? (
          <PhotosError error={error} retry={reload} />
        ) : albums ? (
          <PhotoPage key={pageKey(id, offset)} album={album} offset={offset} changePage={setOffset} close={close} />
        ) : (
          <Loader2 className="animate-spin m-auto" />
        )}
      </div>
    </LibraryModalFrame>
  );
}
