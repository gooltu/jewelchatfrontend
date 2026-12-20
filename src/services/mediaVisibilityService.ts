import { Alert, Linking } from 'react-native';
import { downloadMedia } from '@media/mediaUploadService';
import {
  hasGalleryPermission,
  requestGalleryPermission,
  saveToGalleryAlbum,
} from '@media/gallerySave';
import { store } from '@store/index';
import { saveToGallerySet } from '@store/slices/mediaVisibilitySlice';

/**
 * Received photos and videos are never downloaded automatically: a bubble
 * only shows what is already on the device (getCachedMediaUri), and the
 * full file is fetched when the user opens it in MediaViewerScreen, through
 * openMediaForViewing here. If "Media visibility" is on, that first
 * download is also copied into the phone's JewelChat album. Own media sent
 * from this device is already cached at upload time, so it is never
 * re-downloaded and never saved again (it came from the gallery anyway).
 */

export async function openMediaForViewing(
  key: string,
  kind: 'image' | 'video',
): Promise<string | null> {
  const result = await downloadMedia(key);
  if (!result) return null;
  if (result.fresh && store.getState().mediaVisibility.saveToGallery) {
    void saveIfPermitted(result.uri, kind);
  }
  return result.uri;
}

async function saveIfPermitted(uri: string, kind: 'image' | 'video'): Promise<void> {
  try {
    // Permission can be revoked in system settings after the toggle was
    // turned on; skip silently rather than prompting mid-viewing.
    if (!(await hasGalleryPermission())) return;
    await saveToGalleryAlbum(uri, kind);
  } catch (error) {
    if (__DEV__) console.log('[mediaVisibilityService] gallery save failed:', error);
  }
}

/** Turning it on asks for photo-library access first; if refused, the setting stays off. */
export async function setSaveToGallery(enabled: boolean): Promise<void> {
  if (!enabled) {
    store.dispatch(saveToGallerySet(false));
    return;
  }
  const granted = (await hasGalleryPermission()) || (await requestGalleryPermission());
  if (granted) {
    store.dispatch(saveToGallerySet(true));
    return;
  }
  Alert.alert(
    'Photos access needed',
    'To save received photos and videos to the JewelChat album, allow Jewel Chat to access your photos in Settings.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: () => void Linking.openSettings() },
    ],
  );
}
