import ExpoModulesCore
import Foundation

public class VideoEngineModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VideoEngine")

    // Export progress is emitted on the module; the JS side subscribes once.
    Events("onExportProgress")

    AsyncFunction("probe") { (uri: String, promise: Promise) in
      do {
        promise.resolve(try VideoTools.probe(uri: uri))
      } catch {
        promise.reject("ERR_PROBE", error.localizedDescription)
      }
    }

    AsyncFunction("importLUT") { (path: String, name: String, promise: Promise) in
      guard let url = VideoTools.url(from: path) else {
        promise.reject("ERR_LUT_PATH", "Invalid LUT path")
        return
      }
      do {
        let lut = try LUTLibrary.shared.importLUT(from: url, name: name.isEmpty ? nil : name)
        promise.resolve([
          "id": (lut.url?.lastPathComponent ?? ""),
          "name": lut.name,
          "path": (lut.url?.absoluteString ?? path),
          "size": lut.size
        ])
      } catch {
        promise.reject("ERR_LUT_IMPORT", error.localizedDescription)
      }
    }

    AsyncFunction("listLUTs") { (promise: Promise) in
      promise.resolve(LUTLibrary.shared.list())
    }

    AsyncFunction("removeLUT") { (id: String, promise: Promise) in
      do {
        try LUTLibrary.shared.remove(id: id)
        promise.resolve(nil)
      } catch {
        promise.reject("ERR_LUT_REMOVE", error.localizedDescription)
      }
    }

    AsyncFunction("generateThumbnails") { (uri: String, count: Int, maxWidth: Double, promise: Promise) in
      do {
        let thumbs = try VideoTools.thumbnails(uri: uri, count: count, maxWidth: CGFloat(maxWidth))
        promise.resolve(thumbs)
      } catch {
        promise.reject("ERR_THUMBNAILS", error.localizedDescription)
      }
    }

    AsyncFunction("renderLUTPreview") { (lutPath: String, imageUri: String, maxSize: Double, promise: Promise) in
      do {
        let uri = try VideoTools.renderLUTPreview(
          lutPath: lutPath,
          imageUri: imageUri,
          maxSize: CGFloat(maxSize)
        )
        promise.resolve(uri)
      } catch {
        promise.reject("ERR_LUT_PREVIEW", error.localizedDescription)
      }
    }

    AsyncFunction("export") { (optionsJson: String, promise: Promise) in
      guard let data = optionsJson.data(using: .utf8),
            let options = try? JSONDecoder().decode(ExportDTO.self, from: data) else {
        promise.reject("ERR_EXPORT_OPTIONS", "Invalid export options")
        return
      }
      Task {
        do {
          let result = try await VideoTools.export(options: options) { [weak self] progress in
            self?.sendEvent("onExportProgress", ["progress": progress])
          }
          promise.resolve(result)
        } catch {
          promise.reject("ERR_EXPORT", error.localizedDescription)
        }
      }
    }

    AsyncFunction("saveToPhotos") { (uri: String, promise: Promise) in
      Task {
        do {
          promise.resolve(try await VideoTools.saveToPhotos(uri: uri))
        } catch {
          promise.reject("ERR_PHOTOS_SAVE", error.localizedDescription)
        }
      }
    }

    AsyncFunction("cleanupCaches") { (promise: Promise) in
      VideoTools.cleanupCaches()
      promise.resolve(nil)
    }

    AsyncFunction("appendLog") { (line: String) in
      VideoTools.appendLog(line)
    }

    AsyncFunction("logPath") { (promise: Promise) in
      promise.resolve(VideoTools.logPath())
    }

    Function("cancelExport") { () -> Bool in
      return ExportSessionBox.shared.cancel()
    }

    View(VideoEngineView.self) {
      Events("onReady", "onTimeUpdate", "onPlaybackState", "onError")

      Prop("projectJson") { (view: VideoEngineView, json: String?) in
        view.projectJson = json
      }

      Prop("gradeJson") { (view: VideoEngineView, json: String?) in
        view.gradeJson = json
      }

      Prop("playing") { (view: VideoEngineView, value: Bool) in
        view.playing = value
      }

      Prop("muted") { (view: VideoEngineView, value: Bool) in
        view.isMuted = value
      }

      AsyncFunction("seek") { (view: VideoEngineView, seconds: Double) in
        view.seek(toSource: seconds)
      }
    }
  }
}

