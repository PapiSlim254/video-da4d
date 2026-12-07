import AVKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ContentView: View {
    @StateObject private var editor = Editor()
    @State private var pickerItem: PhotosPickerItem?
    @State private var importing = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if editor.hasVideo {
                        VideoPlayer(player: editor.player)
                            .aspectRatio(16 / 9, contentMode: .fit)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        trimControls
                        lookControls
                        exportControls
                    } else {
                        emptyState
                    }
                }
                .padding()
            }
            .navigationTitle("LumaCut")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    PhotosPicker(selection: $pickerItem, matching: .videos) {
                        Label("Video", systemImage: "plus.rectangle.on.rectangle")
                    }
                }
            }
            .onChange(of: pickerItem) { _, item in Task { await editor.load(item) } }
            .onAppear { editor.reloadLUTs() }
            .fileImporter(
                isPresented: $importing,
                allowedContentTypes: [UTType(filenameExtension: "cube") ?? .data, .folder],
                allowsMultipleSelection: true
            ) { result in
                if case .success(let urls) = result { editor.importLUTs(urls) }
            }
            .alert("LumaCut", isPresented: Binding(
                get: { editor.message != nil },
                set: { if !$0 { editor.message = nil } })
            ) { Button("OK", role: .cancel) {} } message: { Text(editor.message ?? "") }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 12) {
            Image(systemName: "film").font(.system(size: 48)).foregroundStyle(.secondary)
            Text("Pick a video to start").font(.headline)
            PhotosPicker(selection: $pickerItem, matching: .videos) {
                Text("Choose video").frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
        }
        .padding(.top, 80)
    }

    private var trimControls: some View {
        GroupBox("Trim") {
            VStack(alignment: .leading) {
                slider("Start", value: $editor.trimStart, range: 0...max(editor.trimEnd - 0.1, 0.1), format: "%.1fs") {
                    editor.seekToTrimStart()
                }
                slider("End", value: $editor.trimEnd, range: min(editor.trimStart + 0.1, editor.duration)...editor.duration, format: "%.1fs") {}
                Text("Keeps \(String(format: "%.1f", editor.trimEnd - editor.trimStart)) of \(String(format: "%.1f", editor.duration)) seconds")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private var lookControls: some View {
        GroupBox("Look") {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Picker("LUT", selection: $editor.selectedLUT) {
                        Text("None").tag(LUTEntry?.none)
                        ForEach(editor.luts) { Text($0.name).tag(LUTEntry?.some($0)) }
                    }
                    .onChange(of: editor.selectedLUT) { _, _ in editor.refreshPreview() }
                    Spacer()
                    Button("Add LUTs") { importing = true }
                }
                if editor.selectedLUT != nil {
                    slider("Strength", value: floatBinding($editor.strength), range: 0...100, format: "%.0f%%") { editor.refreshPreview() }
                }
                slider("Brightness", value: floatBinding($editor.brightness), range: -1...1, format: "%.2f") { editor.refreshPreview() }
                slider("Contrast", value: floatBinding($editor.contrast), range: 0...2, format: "%.2f") { editor.refreshPreview() }
                slider("Saturation", value: floatBinding($editor.saturation), range: 0...3, format: "%.2f") { editor.refreshPreview() }
                slider("Gamma", value: floatBinding($editor.gamma), range: 0.2...3, format: "%.2f") { editor.refreshPreview() }
                Button("Reset look", role: .destructive) { editor.resetLook() }.font(.footnote)
            }
        }
    }

    private var exportControls: some View {
        VStack(spacing: 8) {
            Button {
                Task { await editor.export() }
            } label: {
                if editor.isExporting { ProgressView().frame(maxWidth: .infinity) }
                else { Text("Export").frame(maxWidth: .infinity) }
            }
            .buttonStyle(.borderedProminent)
            .disabled(editor.isExporting)
            if let url = editor.exportedURL {
                ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
            }
        }
    }

    private func floatBinding(_ b: Binding<Float>) -> Binding<Double> {
        Binding(get: { Double(b.wrappedValue) }, set: { b.wrappedValue = Float($0) })
    }

    private func slider(_ title: String, value: Binding<Double>, range: ClosedRange<Double>,
                        format: String, onChange: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack { Text(title); Spacer(); Text(String(format: format, value.wrappedValue)).foregroundStyle(.secondary) }
                .font(.footnote)
            Slider(value: value, in: range) { editing in if !editing { onChange() } }
                .accessibilityLabel(title)
        }
    }
}
