package expo.modules.videoeditor

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

/** One piece of the output: `uri` from `startMs` to `endMs`. */
class ClipSegment : Record {
  @Field val uri: String = ""
  @Field val startMs: Double = 0.0
  @Field val endMs: Double = 0.0
}

class ComposeOptions : Record {
  /** Longest side of the output; every piece is scaled to fit the first one's frame. */
  @Field val maxDimension: Int = 1280
}

/**
 * Joins clipped pieces of one or more videos into a single MP4 (H.264 + AAC)
 * with Media3 Transformer. Trimming, cutting a range out, and adding part of
 * another video are all just different lists of pieces.
 *
 * Transformer must be created, started and polled on one thread with a
 * Looper: the main thread here.
 */
@UnstableApi
class VideoEditorModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var active: Transformer? = null

  override fun definition() = ModuleDefinition {
    Name("VideoEditor")

    Events("onProgress")

    AsyncFunction("composeAsync") { segments: List<ClipSegment>, options: ComposeOptions, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      if (segments.isEmpty()) {
        promise.reject("ERR_NO_SEGMENTS", "There is nothing to export.", null)
        return@AsyncFunction
      }
      val size = try {
        outputSize(context, segments.first().uri, options.maxDimension)
      } catch (e: Exception) {
        promise.reject("ERR_VIDEO_READ", "Couldn't read the video: ${e.message}", e)
        return@AsyncFunction
      }
      val dir = File(context.cacheDir, "videoEdits").apply { mkdirs() }
      val output = File(dir, "edit-${System.currentTimeMillis()}.mp4")
      mainHandler.post { start(context, segments, size, output, promise) }
    }

    AsyncFunction("cancelAsync") {
      mainHandler.post {
        active?.cancel()
        active = null
      }
    }
  }

  private fun start(
    context: Context,
    segments: List<ClipSegment>,
    size: Pair<Int, Int>,
    output: File,
    promise: Promise,
  ) {
    active?.cancel()
    // Scale every piece into the first piece's frame, so clips of other sizes
    // or orientations join cleanly (letterboxed, never stretched).
    val effects = Effects(
      listOf(),
      listOf(Presentation.createForWidthAndHeight(size.first, size.second, Presentation.LAYOUT_SCALE_TO_FIT)),
    )
    val items = segments.map { segment ->
      val clipping = MediaItem.ClippingConfiguration.Builder()
        .setStartPositionMs(segment.startMs.toLong())
        .setEndPositionMs(segment.endMs.toLong())
        .build()
      val mediaItem = MediaItem.Builder()
        .setUri(Uri.parse(segment.uri))
        .setClippingConfiguration(clipping)
        .build()
      EditedMediaItem.Builder(mediaItem).setEffects(effects).build()
    }
    // Audio and video both: a piece with no sound gets silence instead of
    // dropping the soundtrack of the others.
    val sequence = EditedMediaItemSequence.withAudioAndVideoFrom(items)
    val composition = Composition.Builder(listOf(sequence)).build()

    val progressHolder = ProgressHolder()
    lateinit var poll: Runnable
    val transformer = Transformer.Builder(context)
      .setVideoMimeType(MimeTypes.VIDEO_H264)
      .setAudioMimeType(MimeTypes.AUDIO_AAC)
      .addListener(object : Transformer.Listener {
        override fun onCompleted(composition: Composition, exportResult: ExportResult) {
          mainHandler.removeCallbacks(poll)
          active = null
          sendEvent("onProgress", mapOf("progress" to 1.0))
          promise.resolve(
            mapOf(
              "uri" to Uri.fromFile(output).toString(),
              "durationMs" to exportResult.approximateDurationMs.toDouble(),
              "width" to (exportResult.width.takeIf { it > 0 } ?: size.first),
              "height" to (exportResult.height.takeIf { it > 0 } ?: size.second),
              "sizeBytes" to output.length().toDouble(),
            ),
          )
        }

        override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
          mainHandler.removeCallbacks(poll)
          active = null
          output.delete()
          promise.reject("ERR_VIDEO_EXPORT", exportException.message ?: "The video couldn't be saved.", exportException)
        }
      })
      .build()
    active = transformer
    transformer.start(composition, output.absolutePath)

    poll = Runnable {
      if (active !== transformer) return@Runnable
      if (transformer.getProgress(progressHolder) == Transformer.PROGRESS_STATE_AVAILABLE) {
        sendEvent("onProgress", mapOf("progress" to progressHolder.progress / 100.0))
      }
      mainHandler.postDelayed(poll, 250)
    }
    mainHandler.postDelayed(poll, 250)
  }

  /** The first piece's displayed size (rotation applied), fitted to `maxDimension`, even numbers. */
  private fun outputSize(context: Context, uri: String, maxDimension: Int): Pair<Int, Int> {
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(context, Uri.parse(uri))
      var width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
      var height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
      val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
      if (rotation == 90 || rotation == 270) {
        val swap = width
        width = height
        height = swap
      }
      if (width <= 0 || height <= 0) return Pair(1280, 720)
      val scale = minOf(1.0, maxDimension.toDouble() / max(width, height))
      return Pair(even(width * scale), even(height * scale))
    } finally {
      retriever.release()
    }
  }

  private fun even(value: Double): Int = max(2, (value / 2).roundToInt() * 2)
}
