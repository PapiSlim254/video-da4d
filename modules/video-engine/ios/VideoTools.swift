import Foundation
import AVFoundation
import CoreImage
import CoreGraphics
import UIKit

enum VideoEngineError: LocalizedError {
  case invalidURI
  case noVideoTrack
  case invalidDuration
  case cancelled
  case exportFailed(String)
  case thumbnailFailed(String)
  case lutNotFound

  var errorDescription: String? {
    switch self {
    case .invalidURI: return "Could not open that video file"
    case .noVideoTrack: return "No video track found in that file"
    case .invalidDuration: return "This video has no usable duration"
    case .cancelled: return "Export cancelled"
    case .exportFailed(let message): return message
    case .thumbnailFailed(let message): return message
    case .lutNotFound: return "That LUT could not be loaded"
    }
  }
}

final class ExportSessionBox {
  static let shared = ExportSessionBox()
  private let lock = NSLock()
  private var session: AVAssetExportSession?
  private var cancelledFlag = false

  private init() {}

  func begin(_ session: AVAssetExportSession) {
    lock.lock()
    self.session = session
    cancelledFlag = false
    lock.unlock()
  }

  func cancel() -> Bool {
    lock.lock()
    let hadSession = session != nil
    cancelledFlag = true
    let current = session
    lock.unlock()
    current?.cancelExport()
    return hadSession
  }

  var isCancelled: Bool {
    lock.lock()
    let value = cancelledFlag
    lock.unlock()
    return value
  }

  func finish() {
    lock.lock()
    session = nil
    cancelledFlag = false
    lock.unlock()
  }
}

final class ThumbnailCollector {
  let lock = NSLock()
  var entries: [(Double, CGImage)] = []
  var attempts = 0
}

enum VideoTools {
  static let imageContext = CIContext(options: [.cacheIntermediates: false])

  // MARK: - URL helpers

  static func url(from string: String) -> URL? {
    if string.hasPrefix("file://"), let url = URL(string: string) {
      return url
    }
    if string.hasPrefix("/") {
      return URL(fileURLWithPath: string)
    }
    return URL(string: string)
  }

  static func cacheDirectory(_ name: String) throws -> URL {
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    let dir = caches.appendingPathComponent(name, isDirectory: true)
    if !FileManager.default.fileExists(atPath: dir.path) {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return dir
  }

  // MARK: - Probe

  static func probe(uri: String) throws -> [String: Any] {
    guard let url = url(from: uri) else { throw VideoEngineError.invalidURI }
    let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    guard let track = asset.tracks(withMediaType: .video).first else {
      throw VideoEngineError.noVideoTrack
    }
    let duration = CMTimeGetSeconds(asset.duration)
    guard duration.isFinite, duration > 0 else { throw VideoEngineError.invalidDuration }

    let oriented = orientedSize(of: track)
    let codec = fourCC(track)
    let fps = track.nominalFrameRate
    let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
    let fileSize = (attributes?[.size] as? NSNumber)?.intValue ?? 0

    return [
      "uri": url.absoluteString,
      "duration": duration,
      "width": Int(oriented.width.rounded()),
      "height": Int(oriented.height.rounded()),
      "fps": Double(fps),
      "codec": codec,
      "hasAudio": !asset.tracks(withMediaType: .audio).isEmpty,
      "fileName": url.deletingPathExtension().lastPathComponent,
      "fileSize": fileSize
    ]
  }

  static func fourCC(_ track: AVAssetTrack) -> String {
    guard let description = track.formatDescriptions.first else { return "unknown" }
    let format = description as! CMFormatDescription
    let subtype = CMFormatDescriptionGetMediaSubType(format)
    let bytes: [UInt8] = [
      UInt8((subtype >> 24) & 0xff),
      UInt8((subtype >> 16) & 0xff),
      UInt8((subtype >> 8) & 0xff),
      UInt8(subtype & 0xff)
    ]
    return String(bytes: bytes, encoding: .ascii) ?? "unknown"
  }

  static func orientedSize(of track: AVAssetTrack) -> CGSize {
    let rect = CGRect(origin: .zero, size: track.naturalSize).applying(track.preferredTransform)
    return CGSize(width: abs(rect.width), height: abs(rect.height))
  }

  // MARK: - Composition

  static func compose(asset: AVAsset, clips: [ClipDTO]) throws -> (AVMutableComposition, TimelineMap, Float) {
    let total = CMTimeGetSeconds(asset.duration)
    guard total.isFinite, total > 0 else { throw VideoEngineError.invalidDuration }

    let map = TimelineMap(clips: [], totalDuration: total)
    let normalized = map.normalizedClips(clips)

    guard let sourceVideo = asset.tracks(withMediaType: .video).first else {
      throw VideoEngineError.noVideoTrack
    }

    let composition = AVMutableComposition()
    guard let videoTrack = composition.addMutableTrack(
      withMediaType: .video,
      preferredTrackID: kCMPersistentTrackID_Invalid
    ) else {
      throw VideoEngineError.exportFailed("Could not create a video track")
    }
    videoTrack.preferredTransform = sourceVideo.preferredTransform

    let audioSources = asset.tracks(withMediaType: .audio)
    var audioTracks: [AVMutableCompositionTrack] = []
    for _ in audioSources {
      if let track = composition.addMutableTrack(
        withMediaType: .audio,
        preferredTrackID: kCMPersistentTrackID_Invalid
      ) {
        audioTracks.append(track)
      }
    }

    var cursor = CMTime.zero
    for clip in normalized {
      let start = CMTime(seconds: clip.start, preferredTimescale: 600)
      let end = CMTime(seconds: clip.end, preferredTimescale: 600)
      let range = CMTimeRange(start: start, end: end)
      try videoTrack.insertTimeRange(range, of: sourceVideo, at: cursor)
      for (index, audio) in audioSources.enumerated() where index < audioTracks.count {
        try audioTracks[index].insertTimeRange(range, of: audio, at: cursor)
      }
      cursor = CMTimeAdd(cursor, range.duration)
    }

    let rawFPS = sourceVideo.nominalFrameRate > 1 ? sourceVideo.nominalFrameRate : 30
    let fps = min(max(rawFPS, 24), 60)
    let finalMap = TimelineMap(clips: normalized, totalDuration: total)
    return (composition, finalMap, fps)
  }

  static func videoComposition(
    for composition: AVAsset,
    fps: Float,
    maxDimension: CGFloat?,
    grade: GradeSettings
  ) -> AVMutableVideoComposition {
    let videoComposition = AVMutableVideoComposition(asset: composition) { request in
      let source = request.sourceImage
      let graded = grade.apply(to: source.clampedToExtent())
      request.finish(with: graded.cropped(to: source.extent), context: VideoTools.imageContext)
    }

    let track = composition.tracks(withMediaType: .video).first
    var size = track.map { orientedSize(of: $0) } ?? videoComposition.renderSize
    if let maxDimension, max(size.width, size.height) > maxDimension {
      let scale = maxDimension / max(size.width, size.height)
      size = CGSize(width: size.width * scale, height: size.height * scale)
    }
    size.width = max(2, (size.width / 2).rounded() * 2)
    size.height = max(2, (size.height / 2).rounded() * 2)
    videoComposition.renderSize = size
    videoComposition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(fps.rounded()))
    return videoComposition
  }

  // MARK: - Thumbnails

  static func thumbnails(uri: String, count: Int, maxWidth: CGFloat) throws -> [[String: Any]] {
    guard let url = url(from: uri) else { throw VideoEngineError.invalidURI }
    let asset = AVURLAsset(url: url)
    guard asset.tracks(withMediaType: .video).first != nil else {
      throw VideoEngineError.noVideoTrack
    }
    let duration = CMTimeGetSeconds(asset.duration)
    guard duration.isFinite, duration > 0 else { throw VideoEngineError.invalidDuration }

    let directory = try cacheDirectory("Thumbnails")
    // Thumbnails are cheap to regenerate and stale ones are never referenced
    // after a new import, so start from a clean folder.
    if let old = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) {
      for file in old { try? FileManager.default.removeItem(at: file) }
    }

    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: maxWidth, height: maxWidth)
    generator.requestedTimeToleranceBefore = CMTime(seconds: 0.4, preferredTimescale: 600)
    generator.requestedTimeToleranceAfter = CMTime(seconds: 0.4, preferredTimescale: 600)

    let safeCount = max(1, min(count, 32))
    let times: [NSValue] = (0..<safeCount).map { index in
      let time = duration * (Double(index) + 0.5) / Double(safeCount)
      return NSValue(time: CMTime(seconds: time, preferredTimescale: 600))
    }

    // The callback API is used because the throwing single-frame variant
    // requires iOS 16 while the app targets iOS 15.1.
    let collector = ThumbnailCollector()
    let group = DispatchGroup()
    group.enter()
    generator.generateCGImagesAsynchronously(forTimes: times) { requested, image, _, _, _ in
      collector.lock.lock()
      if let image {
        collector.entries.append((CMTimeGetSeconds(requested), image))
      }
      collector.attempts += 1
      let done = collector.attempts == times.count
      collector.lock.unlock()
      if done { group.leave() }
    }

    if group.wait(timeout: .now() + 25) == .timedOut {
      throw VideoEngineError.thumbnailFailed("Timed out reading frames from this video")
    }

    collector.lock.lock()
    let sorted = collector.entries.sorted { $0.0 < $1.0 }
    collector.lock.unlock()

    guard !sorted.isEmpty else {
      throw VideoEngineError.thumbnailFailed("Could not read frames from this video")
    }

    let stamp = Int(Date().timeIntervalSince1970 * 1000)
    var results: [[String: Any]] = []
    for (index, entry) in sorted.enumerated() {
      guard let data = UIImage(cgImage: entry.1).jpegData(compressionQuality: 0.72) else {
        continue
      }
      let file = directory.appendingPathComponent("thumb-\(stamp)-\(index).jpg")
      try? data.write(to: file)
      results.append(["time": entry.0, "uri": file.absoluteString])
    }
    return results
  }

  // MARK: - LUT preview

  static func renderLUTPreview(lutPath: String, imageUri: String, maxSize: CGFloat) throws -> String {
    guard let lut = LUTLibrary.shared.load(path: lutPath) else {
      throw VideoEngineError.lutNotFound
    }
    guard let imageURL = url(from: imageUri), let uiImage = UIImage(contentsOfFile: imageURL.path),
          let input = CIImage(image: uiImage) else {
      throw VideoEngineError.invalidURI
    }

    let grade = GradeSettings()
    grade.update(adjustments: AdjustmentsDTO(), lut: lut, lutIntensity: 1)

    let longest = max(input.extent.width, input.extent.height)
    let scale = longest > maxSize ? maxSize / longest : 1
    let scaled = input.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    let rendered = grade.apply(to: scaled.clampedToExtent()).cropped(to: scaled.extent)

    guard let cgImage = imageContext.createCGImage(rendered, from: rendered.extent),
          let data = UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.8) else {
      throw VideoEngineError.thumbnailFailed("Could not render LUT preview")
    }

    let directory = try cacheDirectory("LUTPreviews")
    let file = directory.appendingPathComponent("lut-\(abs(lutPath.hashValue))-\(Int(maxSize)).jpg")
    try data.write(to: file)
    return file.absoluteString
  }

  // MARK: - Export

  static func export(
    options: ExportDTO,
    progress: @escaping (Double) -> Void
  ) async throws -> [String: Any] {
    guard let url = url(from: options.uri) else { throw VideoEngineError.invalidURI }
    let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])

    let (composition, map, fps) = try compose(asset: asset, clips: options.clips)

    let grade = GradeSettings()
    var lut: LUT3D?
    if let path = options.grade.lutPath, !path.isEmpty {
      lut = LUTLibrary.shared.load(path: path)
    }
    grade.update(
      adjustments: options.grade.adjustments,
      lut: lut,
      lutIntensity: options.grade.lutIntensity
    )

    let maxDimension = options.maxDimension.flatMap { $0 > 0 ? CGFloat($0) : nil }
    let videoComposition = videoComposition(
      for: composition,
      fps: fps,
      maxDimension: maxDimension,
      grade: grade
    )

    let wantsH264 = (options.codec ?? "hevc").lowercased() == "h264"
    let preset = wantsH264 ? AVAssetExportPresetHighestQuality : AVAssetExportPresetHEVCHighestQuality
    guard let session = AVAssetExportSession(asset: composition, presetName: preset) else {
      throw VideoEngineError.exportFailed("This device cannot export that format")
    }
    session.videoComposition = videoComposition
    session.shouldOptimizeForNetworkUse = true

    let directory = try cacheDirectory("Exports")
    let stamp = Int(Date().timeIntervalSince1970 * 1000)
    let fileTypes = session.supportedFileTypes
    let fileType: AVFileType = fileTypes.contains(.mp4) ? .mp4 : (fileTypes.contains(.mov) ? .mov : .mov)
    let ext = fileType == .mp4 ? "mp4" : "mov"
    let outputURL = directory.appendingPathComponent("VideoD4D-\(stamp).\(ext)")
    session.outputURL = outputURL
    session.outputFileType = fileType

    let box = ExportSessionBox.shared
    box.begin(session)
    defer { box.finish() }

    let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
    timer.schedule(deadline: .now() + 0.15, repeating: 0.2)
    timer.setEventHandler {
      progress(Double(session.progress))
    }
    timer.resume()
    defer { timer.cancel() }

    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      session.exportAsynchronously {
        switch session.status {
        case .completed:
          continuation.resume()
        case .cancelled:
          continuation.resume(throwing: VideoEngineError.cancelled)
        default:
          let message = session.error?.localizedDescription ?? "Export failed"
          continuation.resume(throwing: VideoEngineError.exportFailed(message))
        }
      }
    }

    if box.isCancelled {
      try? FileManager.default.removeItem(at: outputURL)
      throw VideoEngineError.cancelled
    }

    let values = try? outputURL.resourceValues(forKeys: [.fileSizeKey])
    let track = composition.tracks(withMediaType: .video).first
    let size = track.map { orientedSize(of: $0) } ?? .zero

    return [
      "uri": outputURL.absoluteString,
      "width": Int(size.width.rounded()),
      "height": Int(size.height.rounded()),
      "duration": map.outputDuration,
      "size": values?.fileSize ?? 0,
      "codec": wantsH264 ? "H.264" : "HEVC"
    ]
  }
}
