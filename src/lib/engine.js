import { requireNativeModule, requireNativeView } from 'expo';

export const VideoEngine = requireNativeModule('VideoEngine');
export const VideoPreview = requireNativeView('VideoEngine');

export const DEFAULT_ADJUSTMENTS = {
  exposure: 0,
  brightness: 0,
  contrast: 1,
  saturation: 1,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  vignette: 0,
};

export const ADJUSTMENT_CONTROLS = [
  { key: 'exposure', label: 'Exposure', min: -2, max: 2, step: 0.01, neutral: 0, format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV` },
  { key: 'brightness', label: 'Brightness', min: -0.5, max: 0.5, step: 0.005, neutral: 0, format: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}` },
  { key: 'contrast', label: 'Contrast', min: 0.5, max: 1.5, step: 0.005, neutral: 1, format: (v) => v.toFixed(2) },
  { key: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.005, neutral: 1, format: (v) => v.toFixed(2) },
  { key: 'temperature', label: 'Temperature', min: -100, max: 100, step: 1, neutral: 0, format: (v) => `${v > 0 ? '+' : ''}${Math.round(v)}` },
  { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1, neutral: 0, format: (v) => `${v > 0 ? '+' : ''}${Math.round(v)}` },
  { key: 'vibrance', label: 'Vibrance', min: -1, max: 1, step: 0.01, neutral: 0, format: (v) => v.toFixed(2) },
  { key: 'vignette', label: 'Vignette', min: 0, max: 1, step: 0.01, neutral: 0, format: (v) => `${Math.round(v * 100)}%` },
];

export function projectPayload(uri, clips) {
  return JSON.stringify({ uri, clips });
}

export function gradePayload(lutPath, lutIntensity, adjustments) {
  return JSON.stringify({
    lutPath: lutPath || null,
    lutIntensity,
    adjustments,
  });
}

export function isAdjustmentNeutral(adjustments) {
  return ADJUSTMENT_CONTROLS.every(
    (control) => Math.abs(adjustments[control.key] - control.neutral) < 0.0001
  );
}
