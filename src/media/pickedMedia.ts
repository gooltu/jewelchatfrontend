import { checkMediaCaps, type PickedMedia } from './mediaUploadService';

/** Most photos/videos one send can carry, the same as a share into the app. */
export const MAX_MEDIA_PER_SEND = 10;
/**
 * Room for a long, multi-line caption (500+ words). The caption rides in the
 * stanza twice (body and <caption>), far below the server's 64 KB limit.
 */
export const MAX_CAPTION_LENGTH = 4096;

/**
 * Splits picked assets into the ones that can be sent and a message for the
 * ones that can't (too big, too long), so a picker result never fails as a
 * whole for one bad file. Keeps at most `limit` items.
 */
export function acceptPickedMedia(
  assets: PickedMedia[],
  limit: number = MAX_MEDIA_PER_SEND,
): { accepted: PickedMedia[]; problem: string | null } {
  const accepted: PickedMedia[] = [];
  let rejected = 0;
  let firstReason: string | null = null;
  for (const asset of assets) {
    const check = checkMediaCaps(asset);
    if (!check.ok) {
      rejected += 1;
      firstReason ??= check.reason ?? "That file can't be sent.";
      continue;
    }
    accepted.push(asset);
  }
  const overLimit = Math.max(0, accepted.length - limit);
  const kept = accepted.slice(0, limit);
  let problem: string | null = null;
  if (rejected > 0) {
    problem =
      rejected === 1 && assets.length === 1
        ? firstReason
        : `${rejected} of the files can't be sent. ${firstReason ?? ''}`.trim();
  } else if (overLimit > 0) {
    problem = `You can send up to ${limit} photos and videos at once.`;
  }
  return { accepted: kept, problem };
}
