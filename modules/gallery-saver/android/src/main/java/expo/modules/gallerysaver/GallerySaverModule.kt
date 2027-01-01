package expo.modules.gallerysaver

import android.content.ContentValues
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileInputStream

private class SaveFailedException(message: String) : CodedException("ERR_GALLERY_SAVE", message, null)

/**
 * Copies a photo/video from the app's cache into the phone's gallery, in
 * Pictures/<album>. On Android 10+ an app may add its own files to the
 * shared MediaStore with no permission at all, which is what this does, so
 * the app needs no READ_MEDIA_* permission. Android 7–9 write the file to the
 * public Pictures folder instead, which needs WRITE_EXTERNAL_STORAGE (the
 * manifest declares it only up to API 28; JS asks for it there).
 */
class GallerySaverModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GallerySaver")

    AsyncFunction("saveAsync") { uri: String, kind: String, album: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val source = File(Uri.parse(uri).path ?: throw SaveFailedException("Not a file URI: $uri"))
      if (!source.isFile) throw SaveFailedException("No file at $uri")

      val isVideo = kind == "video"
      val extension = source.extension.lowercase().ifEmpty { if (isVideo) "mp4" else "jpg" }
      val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
        ?: if (isVideo) "video/mp4" else "image/jpeg"
      val name = "JewelChat-${System.currentTimeMillis()}.$extension"

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val resolver = context.contentResolver
        val collection = if (isVideo) {
          MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
          MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        }
        val values = ContentValues().apply {
          put(MediaStore.MediaColumns.DISPLAY_NAME, name)
          put(MediaStore.MediaColumns.MIME_TYPE, mime)
          put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/$album")
          put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val item = resolver.insert(collection, values)
          ?: throw SaveFailedException("The gallery refused the file")
        try {
          resolver.openOutputStream(item)?.use { out ->
            FileInputStream(source).use { input -> input.copyTo(out) }
          } ?: throw SaveFailedException("Couldn't open the gallery file")
          values.clear()
          values.put(MediaStore.MediaColumns.IS_PENDING, 0)
          resolver.update(item, values, null, null)
        } catch (error: Throwable) {
          resolver.delete(item, null, null)
          throw error
        }
        return@AsyncFunction item.toString()
      }

      @Suppress("DEPRECATION")
      val folder = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), album)
      if (!folder.isDirectory && !folder.mkdirs()) throw SaveFailedException("Couldn't create $folder")
      val target = File(folder, name)
      source.copyTo(target, overwrite = false)
      MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf(mime), null)
      target.toURI().toString()
    }
  }
}
