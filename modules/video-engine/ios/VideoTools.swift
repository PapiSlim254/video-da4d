import Foundation
import AVFoundation
import CoreImage
import CoreGraphics
import UIKit
import Photos

enum VideoEngineError: LocalizedError {
  case invalidURI
  case noVideoTrack
  case invalidDuration
  case cancelled
  case exportFailed(String)
  case thumbnailFailed(String)
  case lutNotFound
  case photoSave(String)

  var errorDescription: String? {
    switch self {
    case .invalidURI: return "Could not open that video file"
    case .noVideoTrack: return "No video track found in that file"
    case .invalidDuration: return "This video has no usable duration"
    case .cancelled: return "Export cancelled"
    case .exportFailed(let message): return message
    case .thumbnailFailed(let message): return message
    case .lutNotFound: return "That LUT could not be loaded"
    case .photoSave(let message): return message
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
    let audioTracks = asset.tracks(withMediaType: .audio)

    // Everything below decides how the clip has to be handled. iPhone records
    // H.264, HEVC, 10-bit HLG/Dolby Vision HDR (often "HDR video" is on by
    // default), ProRes (incl. Apple Log), Cinematic, slo-mo, timelapse and
    // spatial (MV-HEVC). The grade pipeline renders SDR Rec.709, so the export
    // has to be tagged honestly or Photos rejects the file.
    let ext = formatExtensions(of: track)
    let bitDepth = (ext["BitsPerComponent"] as? NSNumber)?.intValue ?? 8
    let primaries = ext["ColorPrimaries"] as? String
    let transfer = ext["TransferFunction"] as? String
    let hdr = isHDRTransfer(transfer) || primaries == "ITU_R_2020"
    let stereo = ext["StereoCameraBaseline"] != nil
      || ext["ViewPackingKind"] != nil
      || ext["ProjectionKind"] != nil

    return [
      "uri": url.absoluteString,
      "duration": duration,
      "width": Int(oriented.width.rounded()),
      "height": Int(oriented.height.rounded()),
      "fps": Double(fps),
      "codec": codec,
      "hasAudio": !audioTracks.isEmpty,
      "audioTracks": audioTracks.count,
      "bitDepth": bitDepth,
      "colorPrimaries": primaries ?? "",
      "transferFunction": transfer ?? "",
      "hdr": hdr,
      "stereo": stereo,
      "rotation": rotationDegrees(of: track),
      "highFrameRate": Double(fps) > 60,
      "fileName": url.deletingPathExtension().lastPathComponent,
      "fileSize": fileSize
    ]
  }

  static func formatExtensions(of track: AVAssetTrack) -> [String: Any] {
    guard let description = track.formatDescriptions.first else { return [:] }
    let format = description as! CMFormatDescription
    return (CMFormatDescriptionGetExtensions(format) as? [String: Any]) ?? [:]
  }

  static func isHDRTransfer(_ transfer: String?) -> Bool {
    guard let transfer else { return false }
    return transfer == "ITU_R_2100_HLG"
      || transfer == "SMPTE_ST_2084_PQ"
      || transfer == "SMPTE_ST_428_1"
  }

  static func rotationDegrees(of track: AVAssetTrack) -> Int {
    let transform = track.preferredTransform
    let radians = atan2(transform.b, transform.a)
    let degrees = Int((radians * 180 / .pi).rounded())
    return ((degrees % 360) + 360) % 360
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

  /// Track time ranges can come back invalid (spatial audio, some camera
  /// containers). Falling back to the whole asset keeps the audio insert alive.
  static func usableRange(_ range: CMTimeRange, fallbackDuration: Double) -> CMTimeRange {
    if range.start.isValid, range.duration.isValid, range.duration.seconds > 0.001 {
      return range
    }
    return CMTimeRange(
      start: .zero,
      duration: CMTime(seconds: max(0, fallbackDuration), preferredTimescale: 600)
    )
  }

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
        // An audio track can be shorter than the video clip, start late, or
        // report an invalid time range (spatial audio, some camera files).
        // Insert the overlap, and fall back to the clip range if the track
        // reports nothing usable — otherwise a single odd track silently
        // produces a video with no sound.
        let available = usableRange(audio.timeRange, fallbackDuration: total)
        let overlap = CMTimeRangeGetIntersection(range, otherRange: available)
        let segment = (overlap.duration.isValid && overlap.duration.seconds > 0.001)
          ? overlap
          : range
        let insertAt = CMTimeAdd(cursor, CMTimeSubtract(segment.start, range.start))
        do {
          try audioTracks[index].insertTimeRange(segment, of: audio, at: insertAt)
        } catch {
          NSLog("VideoD4D audio insert failed: %@", error.localizedDescription)
        }
      }
      cursor = CMTimeAdd(cursor, range.duration)
    }

    let rawFPS = sourceVideo.nominalFrameRate > 1 ? sourceVideo.nominalFrameRate : 30
    let fps = min(max(rawFPS, 24), 60)
    let finalMap = TimelineMap(clips: normalized, totalDuration: total)
    return (composition, finalMap, fps)
  }

  /// The exact pixel size the export will produce. Both the video composition
  /// and the export result use this, so the UI can never report the source size
  /// for a scaled export.
  static func targetSize(for composition: AVAsset, maxDimension: CGFloat?) -> CGSize {
    let track = composition.tracks(withMediaType: .video).first
    var size = track.map { orientedSize(of: $0) } ?? CGSize(width: 1920, height: 1080)
    if let maxDimension, max(size.width, size.height) > maxDimension {
      let scale = maxDimension / max(size.width, size.height)
      size = CGSize(width: size.width * scale, height: size.height * scale)
    }
    // H.264/HEVC want even dimensions.
    size.width = max(2, (size.width / 2).rounded() * 2)
    size.height = max(2, (size.height / 2).rounded() * 2)
    return size
  }

  /// Fits a frame into the output canvas. AVFoundation may hand the CI handler
  /// a frame already at render size or at source size depending on the asset;
  /// normalising here makes a 1080p export a downscale in every case instead of
  /// relying on the compositor to scale an oversized frame (which crops).
  static func fit(_ image: CIImage, into size: CGSize) -> CIImage {
    let extent = image.extent
    guard extent.width > 0, extent.height > 0 else { return image }
    if abs(extent.width - size.width) < 1, abs(extent.height - size.height) < 1 {
      return image.cropped(to: CGRect(origin: .zero, size: size))
    }
    let scale = min(size.width / extent.width, size.height / extent.height)
    let scaled = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    let scaledExtent = scaled.extent
    let dx = (size.width - scaledExtent.width) / 2 - scaledExtent.minX
    let dy = (size.height - scaledExtent.height) / 2 - scaledExtent.minY
    let moved = scaled.transformed(by: CGAffineTransform(translationX: dx, y: dy))
    return moved.cropped(to: CGRect(origin: .zero, size: size))
  }

  static func videoComposition(
    for composition: AVAsset,
    fps: Float,
    maxDimension: CGFloat?,
    grade: GradeSettings
  ) -> AVMutableVideoComposition {
    let size = targetSize(for: composition, maxDimension: maxDimension)
    let canvas = CGRect(origin: .zero, size: size)

    let videoComposition = AVMutableVideoComposition(asset: composition) { request in
      let source = request.sourceImage
      let fitted = VideoTools.fit(source, into: size)
      let graded = grade.apply(to: fitted.clampedToExtent())
      request.finish(with: graded.cropped(to: canvas), context: VideoTools.imageContext)
    }

    videoComposition.renderSize = size
    videoComposition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(max(1, fps.rounded())))
    // The grade pipeline renders 8-bit SDR pixels. Tag the file Rec.709 so it is
    // honest: an HDR-tagged file carrying SDR pixels is exactly what Photos
    // refuses to import (PHPhotosErrorDomain 3164), and it is also why HDR
    // source clips could export but never save.
    videoComposition.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
    videoComposition.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
    videoComposition.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
    videoComposition.renderScale = 1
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
    let directory = try cacheDirectory("LUTPreviews")
    // Stable key: Swift's Hasher is seeded per process, so the old key changed
    // on every launch — previews were re-rendered and never reused. FNV-1a over
    // lut + source frame is deterministic, which also lets us reuse the file.
    let key = stableKey("\(lutPath)|\(imageUri)|\(Int(maxSize))")
    let file = directory.appendingPathComponent("lut-\(key).jpg")

    if let values = try? file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
       values.isRegularFile == true,
       (values.fileSize ?? 0) > 0 {
      return file.absoluteString
    }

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

    try data.write(to: file)
    return file.absoluteString
  }

  /// Deterministic 64-bit hash (FNV-1a). Used for cache file names that must
  /// survive app launches.
  static func stableKey(_ text: String) -> String {
    var hash: UInt64 = 0xcbf2_9ce4_8422_2325
    for byte in text.utf8 {
      hash ^= UInt64(byte)
      hash = hash &* 0x0000_0100_0000_01b3
    }
    return String(hash, radix: 16)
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
    let outputSize = targetSize(for: composition, maxDimension: maxDimension)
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

    // Keep the render alive if the user locks the screen or switches apps; a
    // 4K export can easily outlast the ~30 s iOS gives us in the background.
    let backgroundTask = await MainActor.run {
      UIApplication.shared.beginBackgroundTask(withName: "VideoD4DExport")
    }
    defer {
      if backgroundTask != .invalid {
        Task { await MainActor.run { UIApplication.shared.endBackgroundTask(backgroundTask) } }
      }
    }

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
    // Verify what actually landed in the file instead of assuming the
    // composition carried the sound.
    let outputAsset = AVURLAsset(url: outputURL)
    let outputAudioTracks = outputAsset.tracks(withMediaType: .audio).count
    let sourceHadAudio = !asset.tracks(withMediaType: .audio).isEmpty
    if sourceHadAudio && outputAudioTracks == 0 {
      NSLog("VideoD4D export lost the source audio track")
    }

    return [
      "uri": outputURL.absoluteString,
      "width": Int(outputSize.width),
      "height": Int(outputSize.height),
      "duration": map.outputDuration,
      "size": values?.fileSize ?? 0,
      "codec": wantsH264 ? "H.264" : "HEVC",
      "hasAudio": outputAudioTracks > 0,
      "audioTracks": outputAudioTracks
    ]
  }

  // MARK: - Photos

  static func photoAuthorization() async -> PHAuthorizationStatus {
    let current = PHPhotoLibrary.authorizationStatus(for: .addOnly)
    guard current == .notDetermined else { return current }
    return await PHPhotoLibrary.requestAuthorization(for: .addOnly)
  }

  /// Saves an exported file straight into Photos through PHAssetCreationRequest,
  /// with two progressively more conservative retries. expo-media-library only
  /// surfaces "PHPhotosErrorDomain 3164" and stops, which is why HEVC/HDR
  /// exports used to export fine and then vanish.
  static func saveToPhotos(uri: String) async throws -> [String: Any] {
    guard let source = url(from: uri),
          FileManager.default.fileExists(atPath: source.path) else {
      throw VideoEngineError.photoSave("The exported file couldn't be found. Try exporting again.")
    }
    let attributes = try? FileManager.default.attributesOfItem(atPath: source.path)
    let size = (attributes?[.size] as? NSNumber)?.intValue ?? 0
    guard size > 0 else {
      throw VideoEngineError.photoSave("The exported file is empty. Try exporting again.")
    }

    let status = await photoAuthorization()
    guard status == .authorized || status == .limited else {
      let message = (status == .denied || status == .restricted)
        ? "Photos access is off for Video D4D. Turn it on in Settings, then retry."
        : "Video D4D isn't allowed to add to Photos."
      throw VideoEngineError.photoSave(message)
    }

    var attempts: [String] = []

    do {
      try await writeAsset(from: source)
      return ["saved": true, "method": "direct", "detail": ""]
    } catch {
      attempts.append("direct — \(describe(error))")
    }

    // Photos is stricter about MP4 resources than about QuickTime ones. Re-mux
    // (no re-encode) into .mov and try again.
    if let copy = try? await compatibilityCopy(source, preset: AVAssetExportPresetPassthrough) {
      do {
        try await writeAsset(from: copy)
        return ["saved": true, "method": "remux", "detail": ""]
      } catch {
        attempts.append("remux — \(describe(error))")
      }
      try? FileManager.default.removeItem(at: copy)
    }

    // Last resort: a plain H.264 re-encode. The grade is already baked into the
    // file, so this only changes container and codec.
    if let copy = try? await compatibilityCopy(source, preset: AVAssetExportPresetHighestQuality) {
      do {
        try await writeAsset(from: copy)
        return ["saved": true, "method": "h264", "detail": ""]
      } catch {
        attempts.append("h264 — \(describe(error))")
      }
      try? FileManager.default.removeItem(at: copy)
    }

    throw VideoEngineError.photoSave("Photos rejected the video. " + attempts.joined(separator: " · "))
  }

  private static func writeAsset(from url: URL) async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      PHPhotoLibrary.shared().performChanges({
        let request = PHAssetCreationRequest.forAsset()
        let options = PHAssetResourceCreationOptions()
        options.shouldMoveFile = false
        request.addResource(with: .video, fileURL: url, options: options)
      }, completionHandler: { success, error in
        if success {
          continuation.resume()
        } else {
          continuation.resume(throwing: error ?? VideoEngineError.photoSave("Photos rejected the file"))
        }
      })
    }
  }

  private static func compatibilityCopy(_ source: URL, preset: String) async throws -> URL {
    let asset = AVURLAsset(url: source)
    guard let session = AVAssetExportSession(asset: asset, presetName: preset) else {
      throw VideoEngineError.photoSave("Could not prepare a compatible copy")
    }
    let directory = try cacheDirectory("Exports")
    let url = directory.appendingPathComponent(
      "Photos-\(Int(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString.prefix(6)).mov"
    )
    session.outputURL = url
    let types = session.supportedFileTypes
    guard let outputType = types.contains(.mov) ? AVFileType.mov : types.first else {
      throw VideoEngineError.photoSave("This video cannot be converted for Photos")
    }
    session.outputFileType = outputType
    session.shouldOptimizeForNetworkUse = true

    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      session.exportAsynchronously { continuation.resume() }
    }
    guard session.status == .completed else {
      try? FileManager.default.removeItem(at: url)
      throw session.error ?? VideoEngineError.exportFailed("Compatibility copy failed")
    }
    return url
  }

  private static func describe(_ error: Error) -> String {
    let ns = error as NSError
    return "\(ns.domain) \(ns.code): \(ns.localizedDescription)"
  }

  // MARK: - Housekeeping

  /// Deletes exports and preview renders the user no longer needs. Thumbnails
  /// are regenerated on every import, so they can always go.
  static func cleanupCaches(maxAge: TimeInterval = 3 * 24 * 60 * 60) {
    let cutoff = Date().addingTimeInterval(-maxAge)
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    for name in ["Exports", "LUTPreviews", "Thumbnails"] {
      let directory = caches.appendingPathComponent(name, isDirectory: true)
      guard let files = try? FileManager.default.contentsOfDirectory(
        at: directory,
        includingPropertiesForKeys: [.contentModificationDateKey],
        options: [.skipsHiddenFiles]
      ) else { continue }
      for file in files {
        let values = try? file.resourceValues(forKeys: [.contentModificationDateKey])
        let modified = values?.contentModificationDate ?? .distantPast
        if modified < cutoff {
          try? FileManager.default.removeItem(at: file)
        }
      }
    }
  }

  /// On-device log. Lives in Documents/Logs so it is visible in the Files app
  /// (`UIFileSharingEnabled` is on) — that is how a TestFlight tester can send
  /// us a crash without a Mac in the loop.
  static func logFile(createIfNeeded: Bool) throws -> URL {
    let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let directory = documents.appendingPathComponent("Logs", isDirectory: true)
    if createIfNeeded && !FileManager.default.fileExists(atPath: directory.path) {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }
    return directory.appendingPathComponent("video-d4d.log")
  }

  static func appendLog(_ line: String) {
    guard let file = try? logFile(createIfNeeded: true) else { return }
    let stamp = ISO8601DateFormatter().string(from: Date())
    guard let data = "[\(stamp)] \(line)\n".data(using: .utf8) else { return }

    let manager = FileManager.default
    if let attributes = try? manager.attributesOfItem(atPath: file.path),
       let size = attributes[.size] as? NSNumber,
       size.intValue > 256 * 1024 {
      let previous = file.deletingLastPathComponent().appendingPathComponent("video-d4d.previous.log")
      try? manager.removeItem(at: previous)
      try? manager.moveItem(at: file, to: previous)
    }

    if let handle = try? FileHandle(forWritingTo: file) {
      handle.seekToEndOfFile()
      handle.write(data)
      try? handle.close()
    } else {
      try? data.write(to: file, options: .atomic)
    }
  }

  static func logPath() -> String {
    (try? logFile(createIfNeeded: false).absoluteString) ?? ""
  }
}
