import { useEffect, useState } from 'react';
import { resolveMediaUri } from '@media/mediaUploadService';
import { MediaExpiredError } from '@media/mediaExpiry';

export interface ResolvedMedia {
  /** Local URI once resolved; null while resolving, absent, or failed. */
  uri: string | null;
  /** The server no longer has it (expired) and it isn't on this device. */
  expired: boolean;
}

/**
 * Resolves a ChatMessage's MEDIA_CLOUD/MEDIA_CLOUD_THUMBNAIL value (a local
 * file:// placeholder while still uploading, or this app's own S3 key once
 * uploaded) to a locally-usable URI — IMAGE/VIDEO/VOICE only, see
 * mediaUploadService.resolveMediaUri. `image`/`video` content kinds carry no
 * loading-scrim prop (confirmed design-system shape), so callers fall back to
 * a lightweight local placeholder image, not a spinner overlay. `voice` has
 * no image to fall back to either — callers drive their own spinner off a
 * null `uri`, and stop it once `expired` is set.
 */
export function useResolvedMedia(cloudValue: string | null): ResolvedMedia {
  // Keyed by the cloudValue it was resolved for, so a stale resolution from
  // a since-changed cloudValue (e.g. local file:// -> real S3 key once
  // upload completes) is never returned — no synchronous setState-on-change
  // needed in the effect body itself, only from the async callback.
  const [resolved, setResolved] = useState<{ cloudValue: string | null } & ResolvedMedia>({
    cloudValue: null,
    uri: null,
    expired: false,
  });

  useEffect(() => {
    if (!cloudValue) return;
    let cancelled = false;
    resolveMediaUri(cloudValue)
      .then((uri) => {
        if (!cancelled) setResolved({ cloudValue, uri, expired: false });
      })
      .catch((error: unknown) => {
        if (error instanceof MediaExpiredError) {
          if (!cancelled) setResolved({ cloudValue, uri: null, expired: true });
          return;
        }
        // Any other getDownloadUrl/download failure — accepted gap (plan's
        // error-handling table): stays unresolved until the row remounts.
        if (__DEV__) console.log('[useResolvedMediaUri] resolveMediaUri failed:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [cloudValue]);

  if (!cloudValue || resolved.cloudValue !== cloudValue) return { uri: null, expired: false };
  return { uri: resolved.uri, expired: resolved.expired };
}

/** useResolvedMedia's URI alone, for callers with nothing to show for an expired file. */
export function useResolvedMediaUri(cloudValue: string | null): string | null {
  return useResolvedMedia(cloudValue).uri;
}
