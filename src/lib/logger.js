/*
 * On-device logging.
 *
 * TestFlight builds have no debugger attached, so a crash or a silent failure
 * has to leave a trace the user can send us. Lines are written to
 * Documents/Logs/video-d4d.log by the native module, which makes the file
 * visible in the Files app (UIFileSharingEnabled is on in app.json) without a
 * Mac in the loop. Logging is best-effort and never throws.
 */
import { VideoEngine } from './engine';

let installed = false;

function stringify(value) {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function log(level, ...parts) {
  const line = `[${level}] ${parts.map(stringify).join(' ')}`;
  if (level === 'ERROR' || level === 'FATAL' || level === 'BOUNDARY') {
    console.warn(line);
  } else {
    console.log(line);
  }
  try {
    const pending = VideoEngine.appendLog?.(line);
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch {
    // Logging must never be the reason something breaks.
  }
}

export const logInfo = (...parts) => log('INFO', ...parts);
export const logError = (...parts) => log('ERROR', ...parts);

export function installGlobalErrorHandlers() {
  if (installed) return;
  installed = true;

  const errorUtils = global.ErrorUtils;
  if (!errorUtils?.setGlobalHandler) return;

  const previous = errorUtils.getGlobalHandler?.();
  errorUtils.setGlobalHandler((error, isFatal) => {
    log(isFatal ? 'FATAL' : 'ERROR', error?.message || error, error?.stack || '');
    previous?.(error, isFatal);
  });
}
