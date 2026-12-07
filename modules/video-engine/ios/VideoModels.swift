import Foundation
import CoreImage
import CoreGraphics

/// JSON models shared between JS and the native engine.
/// Everything travels as a JSON string prop/argument so the bridge stays
/// version-proof and forgiving about partially specified objects.

struct ClipDTO: Codable, Equatable {
  var start: Double
  var end: Double

  var duration: Double { max(0, end - start) }

  func clamped(to total: Double, minLength: Double = 0.1) -> ClipDTO? {
    let s = min(max(start, 0), total)
    let e = min(max(end, 0), total)
    guard e - s >= minLength else { return nil }
    return ClipDTO(start: s, end: e)
  }
}

struct AdjustmentsDTO: Codable {
  var exposure: Double
  var brightness: Double
  var contrast: Double
  var saturation: Double
  var temperature: Double
  var tint: Double
  var vibrance: Double
  var vignette: Double

  init() {
    self.exposure = 0
    self.brightness = 0
    self.contrast = 1
    self.saturation = 1
    self.temperature = 0
    self.tint = 0
    self.vibrance = 0
    self.vignette = 0
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    exposure = try c.decodeIfPresent(Double.self, forKey: .exposure) ?? 0
    brightness = try c.decodeIfPresent(Double.self, forKey: .brightness) ?? 0
    contrast = try c.decodeIfPresent(Double.self, forKey: .contrast) ?? 1
    saturation = try c.decodeIfPresent(Double.self, forKey: .saturation) ?? 1
    temperature = try c.decodeIfPresent(Double.self, forKey: .temperature) ?? 0
    tint = try c.decodeIfPresent(Double.self, forKey: .tint) ?? 0
    vibrance = try c.decodeIfPresent(Double.self, forKey: .vibrance) ?? 0
    vignette = try c.decodeIfPresent(Double.self, forKey: .vignette) ?? 0
  }

  var isNeutral: Bool {
    abs(exposure) < 0.0001 && abs(brightness) < 0.0001 && abs(contrast - 1) < 0.0001
      && abs(saturation - 1) < 0.0001 && abs(temperature) < 0.0001 && abs(tint) < 0.0001
      && abs(vibrance) < 0.0001 && abs(vignette) < 0.0001
  }
}

struct GradeDTO: Codable {
  var lutPath: String?
  var lutIntensity: Double
  var adjustments: AdjustmentsDTO

  init() {
    self.lutPath = nil
    self.lutIntensity = 1
    self.adjustments = AdjustmentsDTO()
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    lutPath = try c.decodeIfPresent(String.self, forKey: .lutPath)
    lutIntensity = try c.decodeIfPresent(Double.self, forKey: .lutIntensity) ?? 1
    adjustments = try c.decodeIfPresent(AdjustmentsDTO.self, forKey: .adjustments) ?? AdjustmentsDTO()
  }
}

struct ProjectDTO: Codable {
  var uri: String
  var clips: [ClipDTO]

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    uri = try c.decode(String.self, forKey: .uri)
    clips = try c.decodeIfPresent([ClipDTO].self, forKey: .clips) ?? []
  }
}

struct ExportDTO: Codable {
  var uri: String
  var clips: [ClipDTO]
  var grade: GradeDTO
  var codec: String?
  var maxDimension: Double?

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    uri = try c.decode(String.self, forKey: .uri)
    clips = try c.decodeIfPresent([ClipDTO].self, forKey: .clips) ?? []
    grade = try c.decodeIfPresent(GradeDTO.self, forKey: .grade) ?? GradeDTO()
    codec = try c.decodeIfPresent(String.self, forKey: .codec)
    maxDimension = try c.decodeIfPresent(Double.self, forKey: .maxDimension)
  }
}

/// Maps between source-video time (what the timeline shows) and composed
/// output time (what the player/export actually plays, with removed clips
/// collapsed).
struct TimelineMap {
  let clips: [ClipDTO]
  let totalDuration: Double

  var outputDuration: Double {
    clips.reduce(0) { $0 + $1.duration }
  }

  /// Source time -> output time. Times inside a removed gap snap to the start
  /// of the next kept clip.
  func outputTime(forSource source: Double) -> Double {
    var cursor = 0.0
    for clip in clips {
      if source < clip.start { return cursor }
      if source <= clip.end { return cursor + (source - clip.start) }
      cursor += clip.duration
    }
    return outputDuration
  }

  /// Output time -> source time (playhead reporting).
  func sourceTime(forOutput output: Double) -> Double {
    guard !clips.isEmpty else { return 0 }
    let t = min(max(output, 0), outputDuration)
    var cursor = 0.0
    for (index, clip) in clips.enumerated() {
      if t <= cursor + clip.duration || index == clips.count - 1 {
        let offset = min(max(t - cursor, 0), clip.duration)
        return clip.start + offset
      }
      cursor += clip.duration
    }
    return clips.last?.end ?? 0
  }

  func normalizedClips(_ raw: [ClipDTO], minLength: Double = 0.1) -> [ClipDTO] {
    let cleaned = raw
      .compactMap { $0.clamped(to: totalDuration, minLength: minLength) }
      .sorted { $0.start < $1.start }
    return cleaned.isEmpty ? [ClipDTO(start: 0, end: totalDuration)] : cleaned
  }
}
