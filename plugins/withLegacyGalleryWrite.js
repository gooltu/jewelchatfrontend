// Saving chat media to the gallery (modules/gallery-saver) needs no
// permission on Android 10+ (MediaStore). Android 7–9 write the file into the
// public Pictures folder, which needs WRITE_EXTERNAL_STORAGE, so it is
// declared for those versions only (maxSdkVersion 28) and never shows up as
// a permission on newer phones.
const { withAndroidManifest } = require('expo/config-plugins');

const PERMISSION = 'android.permission.WRITE_EXTERNAL_STORAGE';

module.exports = function withLegacyGalleryWrite(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    const permissions = (manifest['uses-permission'] ??= []);
    const existing = permissions.find((p) => p.$['android:name'] === PERMISSION);
    if (existing) {
      existing.$['android:maxSdkVersion'] = '28';
    } else {
      permissions.push({ $: { 'android:name': PERMISSION, 'android:maxSdkVersion': '28' } });
    }
    return cfg;
  });
};
