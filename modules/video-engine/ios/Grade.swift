import Foundation
import CoreImage
import CoreGraphics

/// Holds the current grade and turns it into a Core Image pipeline.
///
/// The player's CI handler and the exporter both call `apply(to:)`; slider
/// changes just mutate this object, so the live preview updates on the next
/// frame without rebuilding the composition.
final class GradeSettings {
  private let stateLock = NSLock()
  private let renderLock = NSLock()

  private var adjustments = AdjustmentsDTO()
  private var lut: LUT3D?
  private var lutIntensity: Double = 1
  private var generation = 0

  private let exposureFilter: CIFilter?
  private let colorFilter: CIFilter?
  private let vibranceFilter: CIFilter?
  private let matrixFilter: CIFilter?
  private let vignetteFilter: CIFilter?
  private let dissolveFilter: CIFilter?
  private let cubeFilter: CIFilter?

  private var cachedCubeLUT: LUT3D?

  init() {
    exposureFilter = CIFilter(name: "CIExposureAdjust")
    colorFilter = CIFilter(name: "CIColorControls")
    vibranceFilter = CIFilter(name: "CIVibrance")
    matrixFilter = CIFilter(name: "CIColorMatrix")
    vignetteFilter = CIFilter(name: "CIVignette")
    dissolveFilter = CIFilter(name: "CIDissolveTransition")
    cubeFilter = CIFilter(name: "CIColorCubeWithColorSpace")
  }

  func update(adjustments: AdjustmentsDTO, lut: LUT3D?, lutIntensity: Double) {
    stateLock.lock()
    self.adjustments = adjustments
    self.lut = lut
    self.lutIntensity = min(max(lutIntensity, 0), 1)
    self.generation += 1
    stateLock.unlock()
  }

  private func snapshot() -> (AdjustmentsDTO, LUT3D?, Double) {
    stateLock.lock()
    let value = (adjustments, lut, lutIntensity)
    stateLock.unlock()
    return value
  }

  /// Applies exposure/temp corrections first, then the creative LUT, then
  /// vignette — the order a colorist would expect.
  func apply(to image: CIImage) -> CIImage {
    let (adj, lut, intensity) = snapshot()

    renderLock.lock()
    defer { renderLock.unlock() }

    var img = image

    if abs(adj.exposure) > 0.0001, let filter = exposureFilter {
      filter.setValue(img, forKey: kCIInputImageKey)
      filter.setValue(adj.exposure, forKey: kCIInputEVKey)
      img = filter.outputImage ?? img
    }

    if abs(adj.temperature) > 0.0001 || abs(adj.tint) > 0.0001, let filter = matrixFilter {
      let t = adj.temperature / 100.0
      let g = adj.tint / 100.0
      let red = 1.0 + 0.20 * t - 0.05 * g
      let green = 1.0 + 0.03 * t + 0.12 * g
      let blue = 1.0 - 0.20 * t - 0.05 * g
      filter.setValue(img, forKey: kCIInputImageKey)
      filter.setValue(CIVector(x: CGFloat(red), y: 0, z: 0, w: 0), forKey: "inputRVector")
      filter.setValue(CIVector(x: 0, y: CGFloat(green), z: 0, w: 0), forKey: "inputGVector")
      filter.setValue(CIVector(x: 0, y: 0, z: CGFloat(blue), w: 0), forKey: "inputBVector")
      filter.setValue(CIVector(x: 0, y: 0, z: 0, w: 1), forKey: "inputAVector")
      img = filter.outputImage ?? img
    }

    if abs(adj.brightness) > 0.0001 || abs(adj.contrast - 1) > 0.0001
        || abs(adj.saturation - 1) > 0.0001, let filter = colorFilter {
      filter.setValue(img, forKey: kCIInputImageKey)
      filter.setValue(adj.brightness, forKey: kCIInputBrightnessKey)
      filter.setValue(adj.contrast, forKey: kCIInputContrastKey)
      filter.setValue(adj.saturation, forKey: kCIInputSaturationKey)
      img = filter.outputImage ?? img
    }

    if abs(adj.vibrance) > 0.0001, let filter = vibranceFilter {
      filter.setValue(img, forKey: kCIInputImageKey)
      filter.setValue(adj.vibrance, forKey: kCIInputAmountKey)
      img = filter.outputImage ?? img
    }

    if let lut, intensity > 0.001, let cube = cubeFilter {
      if cachedCubeLUT !== lut {
        cube.setValue(lut.size, forKey: "inputCubeDimension")
        cube.setValue(lut.data, forKey: "inputCubeData")
        cube.setValue(lut.colorSpace, forKey: "inputColorSpace")
        cachedCubeLUT = lut
      }
      cube.setValue(img, forKey: kCIInputImageKey)
      if let graded = cube.outputImage {
        if intensity >= 0.999 {
          img = graded
        } else if let dissolve = dissolveFilter {
          dissolve.setValue(img, forKey: kCIInputImageKey)
          dissolve.setValue(graded, forKey: kCIInputTargetImageKey)
          dissolve.setValue(intensity, forKey: kCIInputTimeKey)
          img = dissolve.outputImage ?? graded
        } else {
          img = graded
        }
      }
    }

    if adj.vignette > 0.001, let filter = vignetteFilter {
      filter.setValue(img, forKey: kCIInputImageKey)
      filter.setValue(adj.vignette * 2.0, forKey: kCIInputIntensityKey)
      filter.setValue(1.6, forKey: kCIInputRadiusKey)
      img = filter.outputImage ?? img
    }

    return img
  }
}
