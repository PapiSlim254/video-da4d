import AVFoundation
import PhotosUI
import SwiftUI

struct PickedMovie: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { movie in
            SentTransferredFile(movie.url)
        } importing: { received in
            let dst = FileManager.default.temporaryDirectory
                .appendingPathComponent("import-\(UUID().uuidString).mov")
            try FileManager.default.copyItem(at: received.file, to: dst)
            return PickedMovie(url: dst)
        }
    }
}

@MainActor
final class Editor: ObservableObject {
    let player = AVPlayer()
    @Published var hasVideo = false
    @Published var duration: Double = 0
    @Published var trimStart: Double = 0
    @Published var trimEnd: Double = 0

    @Published var brightness: Float = 0
    @Published var contrast: Float = 1
    @Published var saturation: Float = 1
    @Published var gamma: Float = 1
    @Published var strength: Float = 100

    @Published var luts: [LUTEntry] = []
    @Published var selectedLUT: LUTEntry?

    @Published var message: String?
    @Published var isExporting = false
    @Published var exportedURL: URL?

    private var asset: AVURLAsset?
    private var cubes: [String: CubeLUT] = [:]

    func reloadLUTs() {
        luts = LUTStore.list()
        if let s = selectedLUT, !luts.contains(s) { selectedLUT = nil }
    }

    func importLUTs(_ urls: [URL]) {
        let n = LUTStore.importItems(urls)
        message = n == 0 ? "No .cube files found in that selection." : "Added \(n) LUT\(n == 1 ? "" : "s")."
        reloadLUTs()
    }

    func load(_ picked: PhotosPickerItem?) async {
        guard let picked else { return }
        do {
            guard let movie = try await picked.loadTransferable(type: PickedMovie.self) else {
                message = "Could not read that video."
                return
            }
            let asset = AVURLAsset(url: movie.url)
            let seconds = try await asset.load(.duration).seconds
            guard seconds.isFinite, seconds > 0 else {
                message = "That video has no duration."
                return
            }
            self.asset = asset
            duration = seconds
            trimStart = 0
            trimEnd = seconds
            exportedURL = nil
            player.replaceCurrentItem(with: AVPlayerItem(asset: asset))
            hasVideo = true
            refreshPreview()
        } catch {
            message = error.localizedDescription
        }
    }

    func resetLook() {
        brightness = 0; contrast = 1; saturation = 1; gamma = 1; strength = 100
        selectedLUT = nil
        refreshPreview()
    }

    private func currentSettings() -> GradeSettings {
        var s = GradeSettings(brightness: brightness, contrast: contrast, saturation: saturation, gamma: gamma)
        if let entry = selectedLUT {
            do {
                let cube = try cubes[entry.id] ?? CubeLUT.parse(String(contentsOf: entry.url, encoding: .utf8))
                cubes[entry.id] = cube
                s.cube = CubePayload(size: cube.size, data: cube.cubeData(strength: strength))
            } catch {
                message = "\(entry.name): \(error.localizedDescription)"
                selectedLUT = nil
            }
        }
        return s
    }

    /// Re-applies the look to the live preview.
    func refreshPreview() {
        guard let asset, let item = player.currentItem else { return }
        item.videoComposition = Grader.videoComposition(for: asset, settings: currentSettings())
    }

    func seekToTrimStart() {
        player.seek(to: CMTime(seconds: trimStart, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
    }

    func export() async {
        guard let asset, trimEnd > trimStart else { return }
        isExporting = true
        defer { isExporting = false }
        let range = CMTimeRange(
            start: CMTime(seconds: trimStart, preferredTimescale: 600),
            end: CMTime(seconds: trimEnd, preferredTimescale: 600))
        do {
            exportedURL = try await Grader.export(asset: asset, settings: currentSettings(), range: range)
            message = "Exported. Use Share to save it."
        } catch {
            message = error.localizedDescription
        }
    }
}
