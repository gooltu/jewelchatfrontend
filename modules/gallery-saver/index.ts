import { requireOptionalNativeModule, type NativeModule } from 'expo';

export type GalleryPermission = 'granted' | 'denied' | 'undetermined';

declare class GallerySaverNativeModule extends NativeModule {
  /**
   * Copies a local file into the photo library. Android: Pictures/<album>
   * through MediaStore (no permission on Android 10+). iOS: Recents, with
   * add-only access (album ignored). Resolves with the new item's id/URI.
   */
  saveAsync(uri: string, kind: 'image' | 'video', album: string): Promise<string>;
  /** iOS only: add-only Photos access. */
  getPermissionAsync(): Promise<GalleryPermission>;
  /** iOS only: asks for add-only Photos access. */
  requestPermissionAsync(): Promise<GalleryPermission>;
}

/** Null in Expo Go, in Jest, and in a build made before this module existed. */
export default requireOptionalNativeModule<GallerySaverNativeModule>('GallerySaver');
