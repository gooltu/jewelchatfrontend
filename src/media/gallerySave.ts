import { File, Paths } from 'expo-file-system';
import { Album, Asset, getPermissionsAsync, requestPermissionsAsync } from 'expo-media-library';

/**
 * Copies a downloaded chat photo/video into the phone's photo library, in
 * an album called "JewelChat" (Gallery on Android, Photos on iOS). Called
 * only through services/mediaVisibilityService.ts.
 */

export const GALLERY_ALBUM_NAME = 'JewelChat';

// Read access is needed on both platforms, not just write: finding the
// existing JewelChat album is a library read (iOS add-only access can't
// fetch albums; Android 13+ needs READ_MEDIA_IMAGES/VIDEO to query them).
const GRANULAR: ('photo' | 'video')[] = ['photo', 'video'];

export async function hasGalleryPermission(): Promise<boolean> {
  const { granted } = await getPermissionsAsync(false, GRANULAR);
  return granted;
}

export async function requestGalleryPermission(): Promise<boolean> {
  const { granted } = await requestPermissionsAsync(false, GRANULAR);
  return granted;
}

/**
 * The media cache names files after the (URI-encoded) S3 key, which may
 * carry no usable extension, and the OS library decides photo vs video by
 * extension. So the file is copied to a temp file with a proper name first.
 */
export async function saveToGalleryAlbum(localUri: string, kind: 'image' | 'video'): Promise<void> {
  const extension = kind === 'image' ? 'jpg' : (extensionOf(localUri) ?? 'mp4');
  const temp = new File(Paths.cache, `JewelChat-${Date.now()}.${extension}`);
  await new File(localUri).copy(temp);
  try {
    const album = await Album.get(GALLERY_ALBUM_NAME);
    if (album) {
      await Asset.create(temp.uri, album);
    } else {
      await Album.create(GALLERY_ALBUM_NAME, [temp.uri], false);
    }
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
