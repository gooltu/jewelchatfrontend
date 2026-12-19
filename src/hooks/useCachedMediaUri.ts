import { useCallback, useSyncExternalStore } from 'react';
import { getCachedMediaUri, subscribeMediaCached } from '@media/mediaUploadService';

/**
 * Cache-only counterpart to useResolvedMediaUri, for received photos and
 * full-size videos: returns the local URI if the file is already on the
 * device (or a file:// placeholder for an own upload), else null. Never
 * downloads. Re-renders when the file lands later, e.g. after the user
 * opened it in MediaViewerScreen (see services/mediaVisibilityService.ts).
 */
export function useCachedMediaUri(cloudValue: string | null): string | null {
  const subscribe = useCallback(
    (onChange: () => void) =>
      subscribeMediaCached((key) => {
        if (key === cloudValue) onChange();
      }),
    [cloudValue],
  );
  return useSyncExternalStore(subscribe, () => getCachedMediaUri(cloudValue));
}
