import AVFoundation
import ExpoModulesCore

/// One piece of the output: `uri` from `startMs` to `endMs`.
struct ClipSegment: Record {
  @Field var uri: String = ""
  @Field var startMs: Double = 0
  @Field var endMs: Double = 0
}

struct ComposeOptions: Record {
  /// Longest side of the output; every piece is scaled to fit the first one's frame.
  @Field var maxDimension: Double = 1280
}

/// Joins clipped pieces of one or more videos into a single MP4 with
/// AVFoundation (an AVMutableComposition, exported with
/// AVAssetExportSession). Trimming, cutting a range out, and adding part of
/// another video are all just different lists of pieces.
public class VideoEditorModule: Module {
  private var session: AVAssetExportSession?

  public func definition() -> ModuleDefinition {
    Name("VideoEditor")

    Events("onProgress")

    AsyncFunction("composeAsync") { (segments: [ClipSegment], options: ComposeOptions, promise: Promise) in
      Task {
        do {
          promise.resolve(try await self.compose(segments: segments, options: options))
        } catch let exception as Exception {
          promise.reject(exception)
        } catch {
          promise.reject("ERR_VIDEO_EXPORT", error.localizedDescription)
        }
      }
    }

    AsyncFunction("cancelAsync") {
      self.session?.cancelExport()
    }
  }

  private func compose(segments: [ClipSegment], options: ComposeOptions) async throws -> [String: Any] {
    guard !segments.isEmpty else {
      throw Exception(name: "ERR_NO_SEGMENTS", description: "There is nothing to export.")
    }
    let composition = AVMutableComposition()
    guard
      let videoTrack = composition.addMutableTrack(
        withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
    else {
      throw Exception(name: "ERR_VIDEO_EXPORT", description: "Couldn't start the edit.")
    }
    let audioTrack = composition.addMutableTrack(
      withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)

    var instructions: [AVMutableVideoCompositionInstruction] = []
    var renderSize = CGSize.zero
    var cursor = CMTime.zero

    for segment in segments {
      guard let url = URL(string: segment.uri) else {
        throw Exception(name: "ERR_VIDEO_READ", description: "Bad video address.")
      }
      let asset = AVURLAsset(url: url)
      guard let sourceVideo = try await asset.loadTracks(withMediaType: .video).first else {
        throw Exception(name: "ERR_VIDEO_READ", description: "This file has no video.")
      }
      let sourceAudio = try await asset.loadTracks(withMediaType: .audio).first
      let assetDuration = try await asset.load(.duration)

      let start = CMTime(seconds: max(0, segment.startMs) / 1000, preferredTimescale: 600)
      let end = CMTimeMinimum(
        CMTime(seconds: segment.endMs / 1000, preferredTimescale: 600), assetDuration)
      guard CMTimeCompare(end, start) > 0 else { continue }
      let range = CMTimeRange(start: start, end: end)

      try videoTrack.insertTimeRange(range, of: sourceVideo, at: cursor)
      if let sourceAudio, let audioTrack {
        // A piece with no sound leaves a gap here, which plays as silence.
        try audioTrack.insertTimeRange(range, of: sourceAudio, at: cursor)
      }

      let natural = try await sourceVideo.load(.naturalSize)
      let transform = try await sourceVideo.load(.preferredTransform)
      let oriented = natural.applying(transform)
      let shown = CGSize(width: abs(oriented.width), height: abs(oriented.height))
      if renderSize == .zero {
        renderSize = Self.fit(shown, maxDimension: options.maxDimension)
      }

      // Rotate as recorded, then scale into the first piece's frame, centred
      // (letterboxed, never stretched).
      let scale = min(renderSize.width / shown.width, renderSize.height / shown.height)
      let offsetX = (renderSize.width - shown.width * scale) / 2
      let offsetY = (renderSize.height - shown.height * scale) / 2
      let placed =
        transform
        .concatenating(CGAffineTransform(scaleX: scale, y: scale))
        .concatenating(CGAffineTransform(translationX: offsetX, y: offsetY))

      let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: videoTrack)
      layer.setTransform(placed, at: cursor)
      let instruction = AVMutableVideoCompositionInstruction()
      instruction.timeRange = CMTimeRange(start: cursor, duration: range.duration)
      instruction.layerInstructions = [layer]
      instructions.append(instruction)

      cursor = CMTimeAdd(cursor, range.duration)
    }
    guard !instructions.isEmpty else {
      throw Exception(name: "ERR_NO_SEGMENTS", description: "There is nothing to export.")
    }

    let videoComposition = AVMutableVideoComposition()
    videoComposition.renderSize = renderSize
    videoComposition.frameDuration = CMTime(value: 1, timescale: 30)
    videoComposition.instructions = instructions

    guard
      let export = AVAssetExportSession(
        asset: composition, presetName: AVAssetExportPresetHighestQuality)
    else {
      throw Exception(name: "ERR_VIDEO_EXPORT", description: "Couldn't start the export.")
    }
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(
      "videoEdits", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let output = dir.appendingPathComponent("edit-\(Int(Date().timeIntervalSince1970 * 1000)).mp4")
    export.outputURL = output
    export.outputFileType = .mp4
    export.videoComposition = videoComposition
    export.shouldOptimizeForNetworkUse = true
    session = export

    let progressTask = Task { [weak self, weak export] in
      while !Task.isCancelled, let export, export.status == .waiting || export.status == .exporting {
        self?.sendEvent("onProgress", ["progress": Double(export.progress)])
        try? await Task.sleep(nanoseconds: 250_000_000)
      }
    }
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      export.exportAsynchronously { continuation.resume() }
    }
    progressTask.cancel()
    session = nil

    switch export.status {
    case .completed:
      sendEvent("onProgress", ["progress": 1.0])
      let size = (try? FileManager.default.attributesOfItem(atPath: output.path)[.size] as? NSNumber)?
        .doubleValue ?? 0
      return [
        "uri": output.absoluteString,
        "durationMs": cursor.seconds * 1000,
        "width": renderSize.width,
        "height": renderSize.height,
        "sizeBytes": size,
      ]
    case .cancelled:
      try? FileManager.default.removeItem(at: output)
      throw Exception(name: "ERR_CANCELLED", description: "The export was cancelled.")
    default:
      try? FileManager.default.removeItem(at: output)
      throw Exception(
        name: "ERR_VIDEO_EXPORT",
        description: export.error?.localizedDescription ?? "The video couldn't be saved.")
    }
  }

  /// `size` fitted to `maxDimension` on its long side, in even numbers.
  private static func fit(_ size: CGSize, maxDimension: Double) -> CGSize {
    guard size.width > 0, size.height > 0 else { return CGSize(width: 1280, height: 720) }
    let scale = min(1, maxDimension / Double(max(size.width, size.height)))
    func even(_ value: Double) -> CGFloat { CGFloat(max(2, (value / 2).rounded() * 2)) }
    return CGSize(width: even(Double(size.width) * scale), height: even(Double(size.height) * scale))
  }
}
