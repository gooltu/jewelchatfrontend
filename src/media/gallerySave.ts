import { PermissionsAndroid, Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import GallerySaver from '../../modules/gallery-saver';

/**
 * Copies a chat photo/video into the phone's photo library. Called only
 * through services/mediaVisibilityService.ts.
 *
 * The app never reads the user's library, so it holds no READ_MEDIA_*
 * permission (Google Play's photo and video policy) and no full Photos access:
 * - Android 10+: written to Pictures/JewelChat through MediaStore, which
 *   needs no permission at all.
 * - Android 7–9: written to the public Pictures/JewelChat folder, which needs
 *   WRITE_EXTERNAL_STORAGE (declared only up to API 28).
 * - iOS: added with add-only Photos access. That access can't see albums, so
 *   the file lands in Recents, not a JewelChat album.
 * The native side is the local module modules/gallery-saver, so this needs a
 * dev or release build; without it nothing is saved.
 */

export const GALLERY_ALBUM_NAME = 'JewelChat';

export type GalleryPermission = 'granted' | 'denied' | 'undetermined';

/** Whether this build has the native module (not Expo Go, Jest or an older build). */
export const isGallerySaveAvailable = GallerySaver != null;

const needsLegacyWrite = Platform.OS === 'android' && Number(Platform.Version) < 29;

export async function getGalleryPermission(): Promise<GalleryPermission> {
  if (!GallerySaver) return 'denied';
  if (Platform.OS === 'ios') return GallerySaver.getPermissionAsync();
  if (!needsLegacyWrite) return 'granted';
  const granted = await PermissionsAndroid.check(
    PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
  );
  return granted ? 'granted' : 'undetermined';
}

/** Shows the system prompt where one exists (iOS add-only, Android 7–9). */
export async function requestGalleryPermission(): Promise<boolean> {
  if (!GallerySaver) return false;
  if (Platform.OS === 'ios') return (await GallerySaver.requestPermissionAsync()) === 'granted';
  if (!needsLegacyWrite) return true;
  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

/**
 * The media cache names files after the (URI-encoded) S3 key, which may
 * carry no usable extension, and the OS library decides photo vs video by
 * extension. So the file is copied to a temp file with a proper name first.
 */
export async function saveToGalleryAlbum(localUri: string, kind: 'image' | 'video'): Promise<void> {
  if (!GallerySaver) throw new Error('Saving to the gallery needs a newer build of the app');
  const extension = kind === 'image' ? 'jpg' : (extensionOf(localUri) ?? 'mp4');
  const temp = new File(Paths.cache, `JewelChat-${Date.now()}.${extension}`);
  await new File(localUri).copy(temp);
  try {
    await GallerySaver.saveAsync(temp.uri, kind, GALLERY_ALBUM_NAME);
  } finally {
    try {
      temp.delete();
    } catch {
      // Temp file in the cache dir; the OS clears it eventually anyway.
    }
  }
}

function extensionOf(uri: string): string | null {
  const decoded = decodeURIComponent(uri);
  const match = /\.(mp4|mov|m4v|3gp|webm)$/i.exec(decoded);
  return match?.[1]?.toLowerCase() ?? null;
}
