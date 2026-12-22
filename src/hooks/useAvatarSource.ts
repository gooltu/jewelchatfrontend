import { useEffect, useState } from 'react';
import type { ImageSourcePropType } from 'react-native';
import * as profilePicService from '@services/profilePicService';
import type { ProfilePicVariant } from '@services/profilePicService';
import { useAppSelector } from '@store/hooks';
import { sharesPresenceWithUs } from '@store/slices/rosterSlice';

interface Resolution {
  jid: string | null;
  refreshKey: number | undefined;
  variant: ProfilePicVariant;
  changeCount: number;
  source: ImageSourcePropType | undefined;
}

/**
 * Resolves a user's profile picture by jid. `undefined` means "no confirmed
 * photo" (none, or nothing cached and the check failed); every consumer
 * already falls back to initials/placeholder for that, so there's no separate
 * loading/error state.
 *
 * `variant` defaults to `thumb`, the small list-size copy; use `full` only
 * where the photo is shown large (the full-screen viewer, your own photo
 * editor). Re-resolves when the jid changes, when profilePicService reports
 * that this user's cached photo changed (a background check found a new one,
 * or you uploaded/removed yours), when `refreshKey` changes, and when this
 * person starts or stops sharing their presence with us (their roster
 * subscription, which decides whether their photo is shown at all).
 *
 * Keyed by its inputs rather than resetting state synchronously in the
 * effect body (same pattern as useResolvedMediaUri.ts): a stale resolution
 * is simply never returned, with no cascading-render setState call.
 */
export function useAvatarSource(
  jid: string | null,
  refreshKey?: number,
  variant: ProfilePicVariant = 'thumb',
): ImageSourcePropType | undefined {
  const [changeCount, setChangeCount] = useState(0);
  const sharesPresence = useAppSelector((state) => !!jid && sharesPresenceWithUs(state.roster, jid));
  const [resolution, setResolution] = useState<Resolution>({
    jid: null,
    refreshKey: undefined,
    variant,
    changeCount: 0,
    source: undefined,
  });

  useEffect(() => {
    const userId = profilePicService.profilePicUserId(jid);
    if (userId === null) return;
    return profilePicService.subscribeProfilePicChanges((changedUserId) => {
      if (changedUserId === userId) setChangeCount((count) => count + 1);
    });
  }, [jid]);

  useEffect(() => {
    if (!jid) return;
    let cancelled = false;
    void profilePicService.getProfilePicSource(jid, variant).then((source) => {
      if (!cancelled) setResolution({ jid, refreshKey, variant, changeCount, source });
    });
    return () => {
      cancelled = true;
    };
  }, [jid, refreshKey, variant, changeCount, sharesPresence]);

  if (
    !jid ||
    resolution.jid !== jid ||
    resolution.refreshKey !== refreshKey ||
    resolution.variant !== variant
  ) {
    return undefined;
  }
  // A re-resolve after a change notification keeps the previous source until the new one is ready (no initials flash).
  return resolution.source;
}

/**
 * Checks this person's photo with the server once when a screen about them
 * opens (their chat, their profile), whatever the cache's age, so a photo
 * you're looking at updates quickly. Views showing it update by themselves.
 */
export function useRefreshProfilePicOnOpen(jid: string | null): void {
  useEffect(() => {
    profilePicService.refreshProfilePic(jid);
  }, [jid]);
}
