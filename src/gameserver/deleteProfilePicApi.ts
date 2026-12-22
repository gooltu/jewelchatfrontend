import { gameserverClient } from './client';

/**
 * Wraps POST /deleteProfilePic: the server overwrites the caller's own profile
 * pic with an empty object, which /getProfilePicDownloadUrl then reports as "no
 * photo" (always their own fixed key, no userId sent). Succeeds even when there was
 * no photo.
 */

interface DeleteProfilePicResponse {
  error: boolean;
  message?: string;
}

/** Throws on `error` — callers (profilePicService.ts) treat that as an ordinary removal failure. */
export async function deleteProfilePic(): Promise<void> {
  const { data } = await gameserverClient.post<DeleteProfilePicResponse>('/deleteProfilePic', {});
  if (data.error) {
    throw new Error(data.message ?? 'deleteProfilePic failed');
  }
}
