import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins

struct CubePayload: Sendable {
    let size: Int
    let data: Data
}

/// Everything the video pipeline needs, in a form that is safe to use off the main thread.
struct GradeSettings: Sendable {
    var brightness: Float = 0   // -1...1
    var contrast: Float = 1     // 0...2
    var saturation: Float = 1   // 0...3
    var gamma: Float = 1        // 0.1...10, above 1 brightens (same meaning as the CLI)
    var cube: CubePayload?

    var isNeutral: Bool {
        brightness == 0 && contrast == 1 && saturation == 1 && gamma == 1 && cube == nil
    }
}

enum Grader {
    enum ExportError: LocalizedError {
        case cannotCreateSession, failed(String)
        var errorDescription: String? {
            switch self {
            case .cannotCreateSession: return "This video cannot be exported."
            case .failed(let why): return "Export failed: \(why)"
            }
        }
    }

    /// Adjustments first, then the LUT (same order as the CLI).
    static func apply(_ s: GradeSettings, to image: CIImage) -> CIImage {
        var img = image
        if s.brightness != 0 || s.contrast != 1 || s.saturation != 1 {
            let f = CIFilter.colorControls()
            f.inputImage = img
            f.brightness = s.brightness
            f.contrast = s.contrast
            f.saturation = s.saturation
            img = f.outputImage ?? img
        }
        if s.gamma != 1 {
            let f = CIFilter.gammaAdjust()
            f.inputImage = img
            f.power = 1 / s.gamma
            img = f.outputImage ?? img
        }
        if let c = s.cube, let space = CGColorSpace(name: CGColorSpace.itur_709) {
            let f = CIFilter.colorCubeWithColorSpace()
            f.inputImage = img
            f.cubeDimension = Float(c.size)
            f.cubeData = c.data
            f.colorSpace = space
            img = f.outputImage ?? img
        }
        return img
    }

    /// nil when there is nothing to apply, so playback and export skip the filter pass.
    static func videoComposition(for asset: AVAsset, settings: GradeSettings) -> AVVideoComposition? {
        if settings.isNeutral { return nil }
        return AVMutableVideoComposition(asset: asset) { request in
            let graded = apply(settings, to: request.sourceImage)
            request.finish(with: graded.cropped(to: request.sourceImage.extent), context: nil)
        }
    }

    static func export(asset: AVAsset, settings: GradeSettings, range: CMTimeRange) async throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("LumaCut-\(UUID().uuidString).mp4")
        guard let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetHighestQuality) else {
            throw ExportError.cannotCreateSession
        }
        session.outputURL = url
        session.outputFileType = .mp4
        session.timeRange = range
        session.videoComposition = videoComposition(for: asset, settings: settings)
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            session.exportAsynchronously { done.resume() }
        }
        guard session.status == .completed else {
            throw ExportError.failed(session.error?.localizedDescription ?? "unknown error")
        }
        return url
    }
}
