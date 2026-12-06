# LumaCut for iPhone and iPad

Native SwiftUI app. Pick a video, trim it, apply a LUT (with a strength slider), adjust
brightness / contrast / saturation / gamma, export, and share. It uses AVFoundation and
Core Image, so it needs no ffmpeg. The Rust CLI in the repo root is the reference
implementation of the same maths.

LUTs: tap **Add LUTs** and pick `.cube` files or a whole folder. They are copied into
the app's `LUTs` folder, which also shows in the Files app under On My iPhone > LumaCut.

## Build and ship to TestFlight (needs a Mac with Xcode 16+)

1. Join the Apple Developer Program (paid), then in App Store Connect create an app
   record using the bundle ID you choose.
2. `brew install xcodegen`, then in this folder edit `project.yml`:
   set `PRODUCT_BUNDLE_IDENTIFIER` (and the `.tests` one) and `DEVELOPMENT_TEAM`.
3. `xcodegen` creates `LumaCut.xcodeproj`. Open it.
4. Run the tests (Cmd-U) and run the app on a device (Cmd-R) to check it works.
5. Choose **Any iOS Device**, then Product > Archive > Distribute App > App Store
   Connect > Upload.
6. In App Store Connect > TestFlight, wait for processing, add yourself as an internal
   tester, and install from the TestFlight app.

## Not done yet

- Written without being compiled: expect to fix a few compile errors on first build.
- No footage analysis, silence cutting, cut or join in the app yet (the CLI has them).
- No colour-temperature control, and the app icon is a placeholder.
