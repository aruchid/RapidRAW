import { useEffect, useState } from 'react';
import { Flower, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigatorStore } from '../../../store/useNavigatorStore';
import { useOsPlatform } from '../../../hooks/useOsPlatform';
import { AppleAlbum, appleAlbumKey, listAppleAlbums } from '../../../utils/applePhotos';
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
