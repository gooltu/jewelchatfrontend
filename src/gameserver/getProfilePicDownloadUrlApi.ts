import { gameserverClient } from './client';

/**
 * Wraps POST /getProfilePicDownloadUrl — mints a presigned S3 GET URL for a
 * user's profile picture. No ownership restriction (same as chat media's
 * getDownloadUrl): any authenticated user can view any other user's pic.
 * `userId` is omitted entirely from the request body for "my own" picture
 * — per the backend contract, not sent as `undefined`/`null`.
 *
 * `variant: 'thumb'` asks for the small list-size copy; the server falls back
 * to the full photo when the user has none. `version` is the S3 ETag of the
 * object the URL points at (null from a server that doesn't send one), so
 * profilePicService keeps a cached file while it still matches.
 */

export type ProfilePicVariant = 'thumb' | 'full';

interface GetProfilePicDownloadUrlResponse {
  error: boolean;
  message?: string;
  noPicture?: boolean;
  downloadUrl?: string;
  version?: string;
}

export interface ProfilePicDownloadUrlResult {
  downloadUrl: string;
  version: string | null;
}

/** The user has no profile picture (never uploaded, or removed): a real answer, cached as such, unlike a network failure. */
export class NoProfilePictureError extends Error {
  constructor() {
    super('No profile picture');
    this.name = 'NoProfilePictureError';
  }
}

/** Throws NoProfilePictureError when the user has none, and an ordinary Error for any other failure. */
export async function getProfilePicDownloadUrl(
  userId: number | undefined,
  variant: ProfilePicVariant,
): Promise<ProfilePicDownloadUrlResult> {
  const body: { userId?: number; variant: ProfilePicVariant } = { variant };
  if (userId !== undefined) body.userId = userId;
  const { data } = await gameserverClient.post<GetProfilePicDownloadUrlResponse>(
    '/getProfilePicDownloadUrl',
    body,
  );
  if (data.error && (data.noPicture || data.message === 'No profile picture')) {
    throw new NoProfilePictureError();
  }
  if (data.error || !data.downloadUrl) {
    throw new Error(data.message ?? 'getProfilePicDownloadUrl failed');
  }
  return { downloadUrl: data.downloadUrl, version: data.version ?? null };
}
