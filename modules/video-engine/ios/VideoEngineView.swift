import ExpoModulesCore
import AVFoundation
import UIKit
import QuartzCore

/// Live preview surface. Renders the trimmed/cut composition through the same
/// Core Image grade used at export time, so what you see is what you get.
final class VideoEngineView: ExpoView {
  let onReady = EventDispatcher()
  let onTimeUpdate = EventDispatcher()
  let onPlaybackState = EventDispatcher()
  let onError = EventDispatcher()

  private let playerLayer = AVPlayerLayer()
  private var player: AVPlayer?
  private var item: AVPlayerItem?
  private var timeObserver: Any?
  private var endObserver: NSObjectProtocol?
  private var rateObserver: NSKeyValueObservation?
  private let grade = GradeSettings()
  private var map = TimelineMap(clips: [], totalDuration: 0)
  private var clips: [ClipDTO] = []
  private var sourceUri: String?
  private var desiredPlaying = false
  private var lastEmit: CFTimeInterval = 0
  private var muted: Bool = false

  var projectJson: String? {
    didSet {
      guard projectJson != oldValue else { return }
      applyProject()
    }
  }

  var gradeJson: String? {
    didSet {
      guard gradeJson != oldValue else { return }
      applyGrade()
    }
  }

  var playing: Bool = false {
    didSet {
      desiredPlaying = playing
      if playing {
        player?.play()
      } else {
        player?.pause()
      }
      onPlaybackState(["playing": playing])
    }
  }

  var isMuted: Bool = false {
    didSet {
      muted = isMuted
      player?.isMuted = isMuted
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    playerLayer.videoGravity = .resizeAspect
    playerLayer.backgroundColor = UIColor.black.cgColor
    layer.addSublayer(playerLayer)
    // Without this the default category is soloAmbient, which obeys the Ring /
    // Silent switch — the classic "the editor has no sound" report on an
    // iPhone whose ringer is off.
    configureAudioSession()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    playerLayer.frame = bounds
    CATransaction.commit()
  }

  deinit {
    teardownPlayer()
    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
  }

  private func configureAudioSession() {
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .moviePlayback, options: [])
    try? session.setActive(true)
  }

  // MARK: - Props

  private func applyProject() {
    guard let json = projectJson,
          let data = json.data(using: .utf8),
          let project = try? JSONDecoder().decode(ProjectDTO.self, from: data) else {
      return
    }

    let uriChanged = project.uri != sourceUri
    let clipsChanged = project.clips != clips
    if !uriChanged && !clipsChanged && player != nil {
      return
    }

    let previousSource = currentSourceTime()
    sourceUri = project.uri
    clips = project.clips
    rebuild(seekSource: uriChanged ? nil : previousSource)
  }

  private func applyGrade() {
    guard let json = gradeJson,
          let data = json.data(using: .utf8),
          let payload = try? JSONDecoder().decode(GradeDTO.self, from: data) else {
      return
    }
    var lut: LUT3D?
    if let path = payload.lutPath, !path.isEmpty {
      lut = LUTLibrary.shared.load(path: path)
    }
    grade.update(adjustments: payload.adjustments, lut: lut, lutIntensity: payload.lutIntensity)
  }

  // MARK: - Player

  private func rebuild(seekSource: Double?) {
    guard let uri = sourceUri, let url = VideoTools.url(from: uri) else { return }
    teardownPlayer()

    let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    do {
      let (composition, timeline, fps) = try VideoTools.compose(asset: asset, clips: clips)
      let videoComposition = VideoTools.videoComposition(
        for: composition,
        fps: fps,
        maxDimension: 1920,
        grade: grade
      )

      let item = AVPlayerItem(asset: composition)
      item.videoComposition = videoComposition
      let player = AVPlayer(playerItem: item)
      player.actionAtItemEnd = .pause
      player.isMuted = muted

      self.player = player
      self.item = item
      self.map = timeline
      playerLayer.player = player

      observe(player: player, item: item)

      let targetSource = seekSource ?? timeline.clips.first?.start ?? 0
      let target = timeline.outputTime(forSource: targetSource)
      player.seek(
        to: CMTime(seconds: target, preferredTimescale: 600),
        toleranceBefore: .zero,
        toleranceAfter: .zero
      )
      if desiredPlaying {
        player.play()
      }

      onReady([
        "duration": timeline.outputDuration,
        "sourceDuration": timeline.totalDuration,
        "clips": timeline.clips.count,
        "playing": desiredPlaying
      ])
    } catch {
      onError(["message": error.localizedDescription])
    }
  }

  private func observe(player: AVPlayer, item: AVPlayerItem) {
    timeObserver = player.addPeriodicTimeObserver(
      forInterval: CMTime(seconds: 0.05, preferredTimescale: 600),
      queue: .main
    ) { [weak self] time in
      guard let self else { return }
      let now = CACurrentMediaTime()
      guard now - self.lastEmit > 0.08 else { return }
      self.lastEmit = now

      let output = CMTimeGetSeconds(time)
      let source = self.map.sourceTime(forOutput: output)
      self.onTimeUpdate([
        "time": source,
        "outputTime": output,
        "duration": self.map.outputDuration,
        "playing": self.desiredPlaying
      ])
    }

    endObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] _ in
      guard let self, let player = self.player else { return }
      let startSource = self.map.clips.first?.start ?? 0
      let start = CMTime(
        seconds: self.map.outputTime(forSource: startSource),
        preferredTimescale: 600
      )
      player.seek(to: start, toleranceBefore: .zero, toleranceAfter: .zero)
      if self.desiredPlaying {
        player.play()
      } else {
        player.pause()
      }
    }

    rateObserver = player.observe(\.timeControlStatus, options: [.new]) { [weak self] player, _ in
      guard let self else { return }
      self.onPlaybackState(["playing": player.timeControlStatus == .playing])
    }
  }

  private func teardownPlayer() {
    if let timeObserver, let player {
      player.removeTimeObserver(timeObserver)
    }
    timeObserver = nil
    if let endObserver {
      NotificationCenter.default.removeObserver(endObserver)
    }
    endObserver = nil
    rateObserver?.invalidate()
    rateObserver = nil
    player?.pause()
    playerLayer.player = nil
    player = nil
    item = nil
  }

  private func currentSourceTime() -> Double {
    guard let player else { return 0 }
    return map.sourceTime(forOutput: CMTimeGetSeconds(player.currentTime()))
  }

  // MARK: - Methods callable from JS

  func seek(toSource seconds: Double) {
    guard let player else { return }
    let clamped = min(max(seconds, 0), max(map.totalDuration, 0))
    let output = map.outputTime(forSource: clamped)
    player.seek(
      to: CMTime(seconds: output, preferredTimescale: 600),
      toleranceBefore: .zero,
      toleranceAfter: .zero
    )
  }
}
