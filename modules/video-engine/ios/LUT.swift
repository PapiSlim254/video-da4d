import Foundation
import CoreImage
import CoreGraphics

/// A parsed 3D LUT (.cube) ready to drive CIColorCubeWithColorSpace.
final class LUT3D {
  let name: String
  let size: Int
  let data: Data
  let colorSpace: CGColorSpace
  let url: URL?

  init(name: String, size: Int, data: Data, url: URL?) {
    self.name = name
    self.size = size
    self.data = data
    self.url = url
    self.colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
  }
}

enum LUTParseError: LocalizedError {
  case message(String)

  var errorDescription: String? {
    switch self {
    case .message(let text): return text
    }
  }
}

enum LUTParser {
  /// Parses a Resolve-style .cube file (3D LUTs). Values are rescaled from
  /// DOMAIN_MIN/MAX into 0...1 and packed RGBA float32 with alpha = 1, which is
  /// exactly what CIColorCube expects.
  static func parse(url: URL, fallbackName: String? = nil) throws -> LUT3D {
    guard FileManager.default.fileExists(atPath: url.path) else {
      throw LUTParseError.message("LUT file not found")
    }
    let text = (try? String(contentsOf: url, encoding: .utf8))
      ?? (try? String(contentsOf: url, encoding: .isoLatin1))
    guard let contents = text else {
      throw LUTParseError.message("LUT file is not readable text")
    }

    var size = 0
    var domainMin = SIMD3<Float>(0, 0, 0)
    var domainMax = SIMD3<Float>(1, 1, 1)
    var title: String?
    var values: [Float] = []
    values.reserveCapacity(33 * 33 * 33 * 3)

    for rawLine in contents.split(whereSeparator: { $0 == "\n" || $0 == "\r" }) {
      let line = rawLine.trimmingCharacters(in: .whitespaces)
      if line.isEmpty || line.hasPrefix("#") { continue }
      let parts = line.split(whereSeparator: { $0 == " " || $0 == "\t" }).map(String.init)
      guard let keyword = parts.first else { continue }

      switch keyword.uppercased() {
      case "TITLE":
        var joined = parts.dropFirst().joined(separator: " ")
        if joined.hasPrefix("\"") && joined.hasSuffix("\"") && joined.count > 1 {
          joined = String(joined.dropFirst().dropLast())
        }
        title = joined
      case "LUT_3D_SIZE":
        guard parts.count >= 2, let parsed = Int(parts[1]), parsed >= 2, parsed <= 128 else {
          throw LUTParseError.message("Invalid LUT_3D_SIZE")
        }
        size = parsed
      case "LUT_1D_SIZE":
        throw LUTParseError.message("1D LUTs are not supported — export a 3D .cube LUT")
      case "DOMAIN_MIN":
        guard parts.count >= 4,
              let r = Float(parts[1]), let g = Float(parts[2]), let b = Float(parts[3]) else {
          throw LUTParseError.message("Invalid DOMAIN_MIN")
        }
        domainMin = SIMD3<Float>(r, g, b)
      case "DOMAIN_MAX":
        guard parts.count >= 4,
              let r = Float(parts[1]), let g = Float(parts[2]), let b = Float(parts[3]) else {
          throw LUTParseError.message("Invalid DOMAIN_MAX")
        }
        domainMax = SIMD3<Float>(r, g, b)
      default:
        guard parts.count >= 3,
              let r = Float(parts[0]), let g = Float(parts[1]), let b = Float(parts[2]) else {
          continue
        }
        values.append(r)
        values.append(g)
        values.append(b)
      }
    }

    guard size > 0 else {
      throw LUTParseError.message("Missing LUT_3D_SIZE — is this a 3D .cube file?")
    }
    let entryCount = size * size * size
    guard values.count == entryCount * 3 else {
      throw LUTParseError.message("LUT has \(values.count / 3) entries, expected \(entryCount)")
    }

    let range = SIMD3<Float>(
      max(domainMax.x - domainMin.x, 1e-6),
      max(domainMax.y - domainMin.y, 1e-6),
      max(domainMax.z - domainMin.z, 1e-6)
    )

    var floats = [Float](repeating: 1, count: entryCount * 4)
    for i in 0..<entryCount {
      floats[i * 4 + 0] = min(max((values[i * 3 + 0] - domainMin.x) / range.x, 0), 1)
      floats[i * 4 + 1] = min(max((values[i * 3 + 1] - domainMin.y) / range.y, 0), 1)
      floats[i * 4 + 2] = min(max((values[i * 3 + 2] - domainMin.z) / range.z, 0), 1)
      floats[i * 4 + 3] = 1
    }
    let data = floats.withUnsafeBufferPointer { Data(buffer: $0) }

    let resolvedName = (title?.isEmpty == false ? title! : nil)
      ?? fallbackName
      ?? url.deletingPathExtension().lastPathComponent

    return LUT3D(name: resolvedName, size: size, data: data, url: url)
  }
}

/// Owns the on-device LUT library stored in Documents/LUTs.
final class LUTLibrary {
  static let shared = LUTLibrary()

  private let fileManager = FileManager.default
  private let lock = NSLock()
  private var cache: [String: LUT3D] = [:]

  private init() {}

  var directory: URL {
    let documents = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
    return documents.appendingPathComponent("LUTs", isDirectory: true)
  }

  func ensureDirectory() throws {
    if !fileManager.fileExists(atPath: directory.path) {
      try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
    }
  }

  func list() -> [[String: Any]] {
    try? ensureDirectory()
    let urls = (try? fileManager.contentsOfDirectory(
      at: directory,
      includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey],
      options: [.skipsHiddenFiles]
    )) ?? []

    return urls
      .filter { $0.pathExtension.lowercased() == "cube" }
      .map { url -> [String: Any] in
        let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
        let name = quickTitle(at: url) ?? url.deletingPathExtension().lastPathComponent
        return [
          "id": url.lastPathComponent,
          "name": name,
          "path": url.absoluteString,
          "size": values?.fileSize ?? 0,
          "modified": (values?.contentModificationDate ?? Date()).timeIntervalSince1970 * 1000
        ]
      }
      .sorted { ($0["name"] as? String ?? "") < ($1["name"] as? String ?? "") }
  }

  /// Reads just the TITLE line so listing a library of 33³ LUTs doesn't parse
  /// every cube on startup.
  private func quickTitle(at url: URL) -> String? {
    guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
    defer { try? handle.close() }
    let data = handle.readData(ofLength: 2048)
    guard let text = String(data: data, encoding: .utf8)
      ?? String(data: data, encoding: .isoLatin1) else { return nil }

    for line in text.split(whereSeparator: { $0 == "\n" || $0 == "\r" }).prefix(80) {
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      guard trimmed.uppercased().hasPrefix("TITLE") else { continue }
      var value = String(trimmed.dropFirst(5)).trimmingCharacters(in: .whitespaces)
      if value.hasPrefix("\"") && value.hasSuffix("\"") && value.count > 1 {
        value = String(value.dropFirst().dropLast())
      }
      return value.isEmpty ? nil : value
    }
    return nil
  }

  @discardableResult
  func importLUT(from source: URL, name: String?) throws -> LUT3D {
    try ensureDirectory()

    // Parse first: a corrupt LUT must not land in the library.
    let parsed = try LUTParser.parse(url: source, fallbackName: name)

    let base = sanitize(name ?? parsed.name)
    var fileName = "\(base).cube"
    var counter = 2
    while fileManager.fileExists(atPath: directory.appendingPathComponent(fileName).path) {
      fileName = "\(base) \(counter).cube"
      counter += 1
    }
    let destination = directory.appendingPathComponent(fileName)
    if source.standardizedFileURL != destination.standardizedFileURL {
      if fileManager.fileExists(atPath: destination.path) {
        try fileManager.removeItem(at: destination)
      }
      try fileManager.copyItem(at: source, to: destination)
    }

    let lut = try LUTParser.parse(url: destination, fallbackName: parsed.name)
    lock.lock()
    cache[destination.path] = lut
    lock.unlock()
    return lut
  }

  func load(path: String) -> LUT3D? {
    let url: URL
    if path.hasPrefix("file://"), let parsed = URL(string: path) {
      url = parsed
    } else {
      url = URL(fileURLWithPath: path)
    }
    lock.lock()
    if let cached = cache[url.path] { lock.unlock(); return cached }
    lock.unlock()

    guard let lut = try? LUTParser.parse(url: url) else { return nil }
    lock.lock()
    cache[url.path] = lut
    lock.unlock()
    return lut
  }

  func remove(id: String) throws {
    let url = directory.appendingPathComponent(id)
    guard url.pathExtension.lowercased() == "cube" else { return }
    if fileManager.fileExists(atPath: url.path) {
      try fileManager.removeItem(at: url)
    }
    lock.lock()
    cache.removeValue(forKey: url.path)
    lock.unlock()
  }

  private func sanitize(_ raw: String) -> String {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " -_"))
    let cleaned = raw.unicodeScalars
      .map { allowed.contains($0) ? Character($0) : "-" }
      .reduce(into: "") { $0.append($1) }
      .trimmingCharacters(in: .whitespacesAndNewlines)
    return cleaned.isEmpty ? "Look" : String(cleaned.prefix(60))
  }
}
