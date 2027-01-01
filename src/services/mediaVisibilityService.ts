import { Alert, Linking, Platform } from 'react-native';
import { downloadMedia } from '@media/mediaUploadService';
import {
  getGalleryPermission,
  isGallerySaveAvailable,
  requestGalleryPermission,
  saveToGalleryAlbum,
} from '@media/gallerySave';
import { store } from '@store/index';
import { saveReceivedMediaSet, selectSaveReceivedMedia } from '@store/slices/mediaVisibilitySlice';

/**
 * Received photos and videos are never downloaded automatically: a bubble
 * only shows what is already on the device (getCachedMediaUri), and the
 * full file is fetched when the user opens it in MediaViewerScreen, through
 * openMediaForViewing here. If "Media visibility" is on (the default), that
 * first download is also copied into the phone's gallery. Own media sent
 * from this device is already cached at upload time, so it is never
 * re-downloaded and never saved again (it came from the gallery anyway).
 */

export async function openMediaForViewing(
  key: string,
  kind: 'image' | 'video',
): Promise<string | null> {
  const result = await downloadMedia(key);
  if (!result) return null;
  if (result.fresh && selectSaveReceivedMedia(store.getState())) {
    void saveReceived(result.uri, kind);
  }
  return result.uri;
}

/**
 * The first received photo opened may need a prompt (iOS add-only access,
 * Android 7–9 storage). A refusal turns the setting off, so Settings shows
 * the truth and the user isn't asked on every photo.
 */
async function saveReceived(uri: string, kind: 'image' | 'video'): Promise<void> {
  if (!isGallerySaveAvailable) return;
  try {
    let permission = await getGalleryPermission();
    if (permission === 'undetermined') {
      permission = (await requestGalleryPermission()) ? 'granted' : 'denied';
    }
    if (permission !== 'granted') {
      store.dispatch(saveReceivedMediaSet(false));
      return;
    }
    await saveToGalleryAlbum(uri, kind);
  } catch (error) {
    if (__DEV__) console.log('[mediaVisibilityService] gallery save failed:', error);
  }
}

const SETTINGS_HINT = Platform.select({
  ios: 'allow Jewel Chat to add photos in Settings › Photos.',
  default: 'allow Jewel Chat to save files in Settings.',
});

/** Turning it on asks for access where the platform needs it; if refused, it stays off. */
export async function setSaveReceivedMedia(enabled: boolean): Promise<void> {
  if (!enabled) {
    store.dispatch(saveReceivedMediaSet(false));
    return;
  }
  if ((await getGalleryPermission()) === 'granted' || (await requestGalleryPermission())) {
    store.dispatch(saveReceivedMediaSet(true));
    return;
  }
  Alert.alert(
    'Photos access needed',
    `To save received photos and videos to your gallery, ${SETTINGS_HINT}`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: () => void Linking.openSettings() },
    ],
  );
}

/**
 * Done in the photo and video editors: copies the edited file into the
 * phone's gallery, asking for access first where the platform needs it (a
 * refusal offers Settings). Returns whether it was saved; the caller
 * tells the user.
 */
export async function saveEditedCopy(uri: string, kind: 'image' | 'video'): Promise<boolean> {
  if (!isGallerySaveAvailable) return false;
  const granted =
    (await getGalleryPermission()) === 'granted' || (await requestGalleryPermission());
  if (!granted) {
    Alert.alert('Photos access needed', `To save a copy to your gallery, ${SETTINGS_HINT}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: () => void Linking.openSettings() },
    ]);
    return false;
  }
  try {
    await saveToGalleryAlbum(uri, kind);
    return true;
  } catch (error) {
    if (__DEV__) console.log('[mediaVisibilityService] saving the edited copy failed:', error);
    return false;
  }
}
