import { useEffect, useState } from 'react';
import { Flower, RefreshCw, Trash2, Undo2, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { deleteApplePhotos, queueApplePhotoDeletion, undoPhotoDeletion } from '../../../hooks/useFileOperations';
import { useLibraryStore } from '../../../store/useLibraryStore';
import { useNavigatorStore } from '../../../store/useNavigatorStore';
import { useOsPlatform } from '../../../hooks/useOsPlatform';
import { AppleAlbum, appleAlbumKey, appleAlbumId, listAppleAlbums } from '../../../utils/applePhotos';
import Dropdown from '../../ui/Dropdown';

function openAlbum(id: string, name: string) {
  useNavigatorStore.getState().actions?.openPaths(appleAlbumKey(id), name, []);
}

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
      onClick={() => openAlbum('', t('applePhotos.title'))}
    >
      <Flower size={splash ? 20 : 16} className="text-accent" />
      {t('applePhotos.title')}
    </button>
  );
}

export function DeleteApplePhoto({ path, toolbar = false }: { path: string; toolbar?: boolean }) {
  const { t } = useTranslation();
  const inPhotos = useLibraryStore((state) => appleAlbumId(state.activeAlbumId) !== null);
  if (!inPhotos) return null;
  const label = t('applePhotos.queue');
  return (
    <button
      type="button"
      aria-label={label}
      data-tooltip={label}
      className={
        toolbar
          ? 'bg-surface text-text-primary p-2 rounded-full hover:bg-red-600 hover:text-white transition-colors shrink-0'
          : 'absolute top-1.5 right-1.5 z-20 rounded-full bg-black/70 text-white p-1.5 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-visible:opacity-100 hover:bg-red-600 transition-opacity'
      }
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        if (event.detail <= 1) queueApplePhotoDeletion([path]);
      }}
    >
      <Trash2 size={toolbar ? 20 : 15} />
    </button>
  );
}

export function PendingPhotoDeletes() {
  const { t } = useTranslation();
  const count = useLibraryStore((s) =>
    appleAlbumId(s.activeAlbumId) === null ? 0 : s.pendingPhotoDeletes.reduce((n, paths) => n + paths.length, 0),
  );
  const busy = useLibraryStore((s) => s.deletingPhotos);
  if (!count) return null;
  const undo = t('library.culling.undoRemove');
  return (
    <div className="flex items-center shrink-0 gap-1 rounded-lg border border-red-500/30 bg-surface p-1">
      <button
        type="button"
        disabled={busy}
        aria-label={undo}
        data-tooltip={undo}
        className="rounded-md p-1.5 text-text-primary hover:bg-card-active disabled:opacity-50"
        onClick={undoPhotoDeletion}
      >
        <Undo2 size={16} />
      </button>
      <button
        type="button"
        disabled={busy}
        data-tooltip={t('applePhotos.delete')}
        className="flex items-center gap-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white font-medium text-xs px-2.5 py-1.5 disabled:opacity-60 whitespace-nowrap"
        onClick={() => void deleteApplePhotos()}
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
        {t('applePhotos.commit', { number: count })}
      </button>
    </div>
  );
}

export function useAppleAlbums(enabled: boolean) {
  const [albums, setAlbums] = useState<AppleAlbum[] | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    listAppleAlbums().then(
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
    error === 'accessDenied' ? t('applePhotos.denied') : error === 'unavailable' ? t('applePhotos.unavailable') : error;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-text-primary py-2">
      <span>{message}</span>
      <button className="text-accent hover:underline" onClick={retry}>
        {t('ui.errors.retry')}
      </button>
    </div>
  );
}

export function AppleAlbumPicker({ id, refresh }: { id: string; refresh: () => void }) {
  const { t } = useTranslation();
  const { albums, error, reload } = useAppleAlbums(true);
  const refreshAlbums = () => {
    reload();
    void refresh();
  };
  if (error) return <PhotosError error={error} retry={refreshAlbums} />;
  const all = t('library.navigator.views.all');
  return (
    <div className="flex gap-2 items-center w-64 max-w-full">
      <Flower size={18} className="text-accent shrink-0" />
      <Dropdown
        searchable
        className="grow min-w-0"
        searchPlaceholder={t('library.folders.searchPlaceholder')}
        options={[
          { label: all, value: '' },
          ...(albums ?? []).map((album) => ({ label: album.name, value: album.id })),
        ]}
        value={id}
        disabled={!albums}
        placeholder={t('applePhotos.title')}
        onChange={(value) =>
          openAlbum(value, albums?.find((album) => album.id === value)?.name ?? t('applePhotos.title'))
        }
      />
      <button
        type="button"
        className="shrink-0 p-2 rounded-md hover:bg-card-active"
        onClick={refreshAlbums}
        aria-label={t('settings.data.refresh')}
      >
        <RefreshCw size={16} />
      </button>
    </div>
  );
}
