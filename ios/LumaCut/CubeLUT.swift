import Foundation

/// A 3D `.cube` LUT. Mirrors the Rust CLI: strength mixes the LUT with the identity.
struct CubeLUT: Equatable {
    enum ParseError: LocalizedError {
        case not3D, unsupportedDomain, malformed(String)
        var errorDescription: String? {
            switch self {
            case .not3D: return "Only 3D .cube LUTs are supported."
            case .unsupportedDomain: return "LUTs with a domain other than 0 to 1 are not supported."
            case .malformed(let what): return "Malformed LUT (\(what))."
            }
        }
    }

    let size: Int
    /// size^3 RGB triples, red varying fastest (the .cube order).
    let values: [Float]

    static func parse(_ text: String) throws -> CubeLUT {
        var size = 0
        var values: [Float] = []
        for raw in text.split(whereSeparator: \.isNewline) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty || line.hasPrefix("#") { continue }
            let parts = line.split(whereSeparator: { $0 == " " || $0 == "\t" })
            guard let first = parts.first else { continue }
            if let r = Float(first) {
                guard parts.count == 3, let g = Float(parts[1]), let b = Float(parts[2]) else {
                    throw ParseError.malformed("bad data line")
                }
                values.append(contentsOf: [r, g, b])
                continue
            }
            switch first.uppercased() {
            case "LUT_3D_SIZE":
                guard parts.count >= 2, let n = Int(parts[1]), n >= 2 else {
                    throw ParseError.malformed("LUT_3D_SIZE")
                }
                size = n
                values.reserveCapacity(n * n * n * 3)
            case "LUT_1D_SIZE":
                throw ParseError.not3D
            case "DOMAIN_MIN":
                if parts.dropFirst().compactMap({ Float($0) }) != [0, 0, 0] { throw ParseError.unsupportedDomain }
            case "DOMAIN_MAX":
                if parts.dropFirst().compactMap({ Float($0) }) != [1, 1, 1] { throw ParseError.unsupportedDomain }
            default:
                break // TITLE and other header lines
            }
        }
        guard size >= 2, values.count == size * size * size * 3 else {
            throw ParseError.malformed("wrong number of entries")
        }
        return CubeLUT(size: size, values: values)
    }

    /// RGBA float32 data for CIColorCubeWithColorSpace, mixed with the identity.
    /// `strength` is a percentage: 0 leaves the image unchanged, 100 is the full LUT.
    func cubeData(strength: Float) -> Data {
        let k = max(0, min(1, strength / 100))
        let n = size
        let d = Float(n - 1)
        var out = [Float]()
        out.reserveCapacity(n * n * n * 4)
        var i = 0
        for b in 0..<n {
            for g in 0..<n {
                for r in 0..<n {
                    let ir = Float(r) / d, ig = Float(g) / d, ib = Float(b) / d
                    out.append(ir + (values[i] - ir) * k)
                    out.append(ig + (values[i + 1] - ig) * k)
                    out.append(ib + (values[i + 2] - ib) * k)
                    out.append(1)
                    i += 3
                }
            }
        }
        return out.withUnsafeBufferPointer { Data(buffer: $0) }
    }
}
