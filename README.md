# Video D4D

An iPad and iPhone video editor for **LUTs, colour adjustments, cuts and trims** —
built with Expo (SDK 54) and a purpose-written native Swift engine.

The heavy lifting is native: Core Image grades every frame in real time for the
preview, and the same pipeline renders the final export with AVFoundation.

## What it does

- **Import** any video the iPad can decode — H.264, HEVC, ProRes, MPEG-4 (MP4/MOV).
- **Looks** — eight built-in cinematic LUTs plus `.cube` 3D LUT import; intensity
  slider for blending the look.
- **Adjust** — exposure, brightness, contrast, saturation, temperature, tint,
  vibrance and vignette. Corrections run before the look, like a colourist would.
- **Cut & trim** — trim handles for in/out points, split at the playhead, delete
  clips, and reset. The preview always plays the assembled cut.
- **Export** — full-resolution or 1080p/720p, HEVC or H.264, audio preserved,
  straight to Photos (or Share). Rendering happens entirely on-device.

## Architecture

```
App.js                         import flow + app shell
src/screens/EditorScreen.js    editor layout, grade + timeline state
src/components/Timeline.js     thumbnail rail, playhead, trim handles, cut tools
src/components/Inspector.js    LUT grid (live thumbnails) + adjustment sliders
src/components/ExportSheet.js  resolution/codec options, progress, Photos save
src/lib/photos.js              HEVC-safe Photos save (createAssetAsync first)
src/lib/logger.js              on-device log -> Documents/Logs/video-d4d.log
src/components/ErrorBoundary.js crash screen with retry + log pointer
src/lib/engine.js              JS bridge to the native module
modules/video-engine/ios/      the native engine
  LUT.swift                    .cube parser -> CIColorCube data, on-device library
  Grade.swift                  Core Image pipeline (corrections -> LUT -> vignette)
  VideoModels.swift            JSON models + source/output timeline mapping
  VideoTools.swift             probe, composition, thumbnails, LUT previews, export
  VideoEngineView.swift        AVPlayerLayer live preview through the grade
  VideoEngineModule.swift      module/function surface for JS
```

The preview and export share one `GradeSettings` pipeline. Trims and cuts become
an `AVMutableComposition`; a `AVMutableVideoComposition` applies the Core Image
grade to each frame. The preview renders at up to 1920px for smooth playback while
the export renders at full resolution.

## Develop

```bash
npm install
npx expo start            # dev server (needs a development build for the native module)
npx expo prebuild -p ios  # generate ios/ locally (macOS)
node scripts/generate-luts.mjs   # regenerate the built-in LUTs
python3 scripts/generate-icon.py  # regenerate the app icon
```

CI runs on GitHub Actions (`.github/workflows/ci.yml`) on every push: `npm ci`,
`expo-doctor` and `expo lint`. The Swift side still needs an EAS build to compile —
there is no Mac in the loop.

## Build & TestFlight

EAS Build handles signing in the cloud; `eas.json` has a `production` profile with
store distribution and a local-credentials slot. See `eas.json` and the
`submit.production.ios` section for the App Store Connect app ID / API key once
the app record exists.

Bundle identifier: `com.rillow.videoda4d` · Apple Team: `3Y92C5M332` (RILLOW
HOLDINGS LTD).

## Known limits

- LUTs must be 3D `.cube` files (1D LUTs are rejected with a clear error).
- AVFoundation-supported codecs only; containers it cannot decode (e.g. MKV) are
  rejected at import.
- One source clip per project; cuts are kept ranges of that clip.
- Timeline UI is iPad-first. iPhone portrait uses a bottom panel; in landscape the
  inspector becomes a sheet and the timeline goes compact.

## Format support (what the iPhone records)

| Source | Edited | Delivered |
|---|---|---|
| H.264 8-bit (1080p / 4K) | yes | HEVC or H.264 |
| HEVC 8-bit | yes | HEVC or H.264 |
| HEVC 10-bit HDR (HLG, "HDR video" on by default) | yes, tone-mapped | SDR Rec.709 |
| Dolby Vision (HLG + RPU) | yes, RPU dropped | SDR Rec.709 |
| ProRes (including Apple Log) | yes, re-encoded | HEVC or H.264 |
| Cinematic mode | yes, focus baked in | HEVC or H.264, depth track dropped |
| Slo-mo 120 / 240 fps | yes | up to 60 fps, duration preserved |
| Timelapse | yes | up to 60 fps |
| Spatial video (MV-HEVC) | yes | flattened to 2D |
| Multiple audio tracks | yes | all tracks preserved |

HDR is deliberately not passed through yet: the grade pipeline renders 8-bit SDR, so the
export is tagged Rec.709. Tagging an HDR file with SDR pixels is what made Photos reject
exports with `PHPhotosErrorDomain 3164`.

Photos saving goes through the native engine (`PHAssetCreationRequest`) and, if Photos
refuses the file, retries as a QuickTime remux and finally as an H.264 re-encode.

## Audio

The preview plays through the media playback session (`AVAudioSession` `.playback` /
`.moviePlayback`), so it is audible even when the Ring/Silent switch is on silent, and the
transport has a mute toggle. Audio is carried track-for-track into the composition; if a
track reports an invalid or empty time range, the clip range is used instead of dropping it.
Every export re-opens the finished file and reports `hasAudio`, which the done card shows as
"with audio" or "no audio". Per-clip volume and fades are not implemented yet (v1.1).
