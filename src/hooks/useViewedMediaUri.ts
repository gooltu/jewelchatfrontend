import { useEffect, useState } from 'react';
import { openMediaForViewing } from '@services/mediaVisibilityService';

/**
 * MediaViewerScreen's resolver: opening a photo or video is what downloads
 * it (and, with Media visibility on, saves it to the JewelChat album).
 * Same keyed-state shape as useResolvedMediaUri.
 */
export function useViewedMediaUri(key: string | null, kind: 'image' | 'video'): string | null {
  const [resolved, setResolved] = useState<{ key: string | null; uri: string | null }>({
    key: null,
    uri: null,
  });

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    openMediaForViewing(key, kind)
      .then((uri) => {
        if (!cancelled) setResolved({ key, uri });
      })
      .catch((error: unknown) => {
        if (__DEV__) console.log('[useViewedMediaUri] download failed:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [key, kind]);

  if (!key || resolved.key !== key) return null;
  return resolved.uri;
}
