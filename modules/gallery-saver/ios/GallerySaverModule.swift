import ExpoModulesCore
import Photos

/// Saves a photo/video into the photo library with add-only access
/// (NSPhotoLibraryAddUsageDescription), so the app never reads the user's
/// library. Add-only access can't look up or create albums, so the file goes
/// into Recents; `album` is ignored here.
public class GallerySaverModule: Module {
  public func definition() -> ModuleDefinition {
    Name("GallerySaver")

    AsyncFunction("getPermissionAsync") { () -> String in
      Self.describe(PHPhotoLibrary.authorizationStatus(for: .addOnly))
    }

    AsyncFunction("requestPermissionAsync") { (promise: Promise) in
      PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
        promise.resolve(Self.describe(status))
      }
    }

    AsyncFunction("saveAsync") { (uri: String, kind: String, album: String, promise: Promise) in
      _ = album
      guard let url = URL(string: uri), url.isFileURL else {
        promise.reject("ERR_GALLERY_SAVE", "Not a file URI: \(uri)")
        return
      }
      let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
      guard status == .authorized || status == .limited else {
        promise.reject("ERR_GALLERY_PERMISSION", "Photos access to add photos was not given")
        return
      }
      var placeholder: PHObjectPlaceholder?
      PHPhotoLibrary.shared().performChanges({
        let request = kind == "video"
          ? PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
          : PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)
        placeholder = request?.placeholderForCreatedAsset
      }) { success, error in
        if success {
          promise.resolve(placeholder?.localIdentifier ?? "")
        } else {
          promise.reject("ERR_GALLERY_SAVE", error?.localizedDescription ?? "Couldn't save to Photos")
        }
      }
    }
  }

  private static func describe(_ status: PHAuthorizationStatus) -> String {
    switch status {
    case .authorized, .limited: return "granted"
    case .notDetermined: return "undetermined"
    default: return "denied"
    }
  }
}
