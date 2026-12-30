import { useCallback, useEffect, useState } from 'react';
import { openMediaForViewing } from '@services/mediaVisibilityService';
import { MediaExpiredError } from '@media/mediaExpiry';

export interface ViewedMedia {
  uri: string | null;
  /** `expired`: the file is gone from the server (final). `failed`: anything else (network), retryable. */
  error: 'expired' | 'failed' | null;
  retry: () => void;
}

/**
 * MediaViewerScreen's resolver: opening a photo or video is what downloads
 * it (and, with Media visibility on, saves it to the JewelChat album).
 * Same keyed-state shape as useResolvedMediaUri.
 */
export function useViewedMediaUri(key: string | null, kind: 'image' | 'video'): ViewedMedia {
  const [attempt, setAttempt] = useState(0);
  const [resolved, setResolved] = useState<{
    key: string | null;
    attempt: number;
    uri: string | null;
    error: ViewedMedia['error'];
  }>({ key: null, attempt: 0, uri: null, error: null });

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    openMediaForViewing(key, kind)
      .then((uri) => {
        if (!cancelled) setResolved({ key, attempt, uri, error: null });
      })
      .catch((error: unknown) => {
        if (__DEV__) console.log('[useViewedMediaUri] download failed:', error);
        if (cancelled) return;
        const reason = error instanceof MediaExpiredError ? 'expired' : 'failed';
        setResolved({ key, attempt, uri: null, error: reason });
      });
    return () => {
      cancelled = true;
    };
  }, [key, kind, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (!key || resolved.key !== key || resolved.attempt !== attempt) {
    return { uri: null, error: null, retry };
  }
  return { uri: resolved.uri, error: resolved.error, retry };
}
