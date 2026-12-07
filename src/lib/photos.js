/*
 * Save finished exports to the photo library.
 *
 * Primary path is now the native engine's PHAssetCreationRequest
 * (VideoEngine.saveToPhotos): it surfaces the real Photos error, and when
 * Photos refuses the file it re-muxes to QuickTime and finally re-encodes
 * H.264 before giving up. That retry ladder is what actually fixes
 * "PHPhotosErrorDomain 3164" on HEVC / HDR exports.
 *
 * Why the expo-media-library path is still here (fallback only):
 *   expo-media-library's saveToLibraryAsync (iOS) refuses any video for which
 *   UIVideoAtPathIsCompatibleWithSavedPhotosAlbum() returns false, and that
 *   legacy check is unreliable for HEVC, which is our default export codec.
 *   createAssetAsync goes through PHAssetChangeRequest
 *   .creationRequestForAssetFromVideo(atFileURL:), which handles HEVC fine, but
 *   needs read+write photo access (requestPermissionsAsync(false)).
 *
 * So: use createAssetAsync when full access is already granted; otherwise try
 * the cheap add-only saveToLibraryAsync (works for H.264 without asking for
 * full access), and escalate to full access + createAssetAsync once if that
 * fails.
 *
 * Gotcha (MediaLibraryModule.swift): createAssetAsync checks permission
 * against whichever mode (add-only vs full) the most recent
 * get/requestPermissionsAsync call used. Under add-only it can write the asset
 * and then reject because it cannot read it back, so a retry would duplicate
 * the video. We always call getPermissionsAsync(false) right before
 * createAssetAsync to pin the module to full mode.
 */
import { Linking } from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import { VideoEngine } from './engine';

const MESSAGES = {
  unavailable: 'Photos isn’t available on this device.',
  'file-missing': 'The exported file couldn’t be found. Try exporting again.',
  'permission-blocked':
    'Video D4D isn’t allowed to add to Photos. Turn on Photos access in Settings, then retry.',
  'save-failed': 'Photos couldn’t accept this video. Retry, or use Share to keep it.',
};

const GENERIC_MESSAGE = 'Something went wrong saving to Photos. Use Share to keep the video.';

export class PhotosError extends Error {
  constructor(code, { detail = '', canOpenSettings = false, message } = {}) {
    super(message || MESSAGES[code] || GENERIC_MESSAGE);
    this.name = 'PhotosError';
    this.code = code;
    this.detail = detail || '';
    this.canOpenSettings = Boolean(canOpenSettings);
  }
}

function nativeMessage(error) {
  if (!error) return '';
  return error.message || String(error);
}

async function safeCall(fn) {
  try {
    return { value: await fn(), error: null };
  } catch (error) {
    return { value: null, error };
  }
}

export async function ensureAddPermission() {
  try {
    const current = await MediaLibrary.getPermissionsAsync(true);
    if (current?.granted) return true;
    if (current?.canAskAgain) {
      const requested = await MediaLibrary.requestPermissionsAsync(true);
      return Boolean(requested?.granted);
    }
    return false;
  } catch {
    return false;
  }
}

async function createWithFullAccess(uri) {
  // Pin the native module to full-access mode (see header comment).
  const pinned = await MediaLibrary.getPermissionsAsync(false);
  if (!pinned?.granted) {
    throw new Error('Full photo library access is not granted');
  }
  await MediaLibrary.createAssetAsync(uri);
}

export async function saveVideoToPhotos(uri, meta) {
  // 1. Guards
  const available = await safeCall(() => MediaLibrary.isAvailableAsync());
  if (available.error || !available.value) {
    throw new PhotosError('unavailable', { detail: nativeMessage(available.error) });
  }
  if (!uri) {
    throw new PhotosError('file-missing');
  }

  let lastDetail = '';
  let blocked = false;
  const note = (error) => {
    const message = nativeMessage(error);
    if (message) lastDetail = message;
  };
  const track = (permission) => {
    if (!permission) return;
    blocked = !permission.granted && permission.canAskAgain === false;
  };

  // 1. Native save first — exact error, plus remux / H.264 fallbacks inside it.
  if (typeof VideoEngine.saveToPhotos === 'function') {
    const native = await safeCall(() => VideoEngine.saveToPhotos(uri));
    if (!native.error && native.value?.saved) {
      return { saved: true, method: native.value.method || 'native' };
    }
    if (native.error) note(native.error);
  }

  // 2. Full access already granted -> HEVC-safe path.
  const full = await safeCall(() => MediaLibrary.getPermissionsAsync(false));
  note(full.error);
  if (full.value?.granted && full.value.accessPrivileges === 'all') {
    const created = await safeCall(() => createWithFullAccess(uri));
    if (!created.error) return { saved: true, method: 'full' };
    note(created.error);
  }

  // 3. Cheap add-only path.
  let addPermission = null;
  const addCurrent = await safeCall(() => MediaLibrary.getPermissionsAsync(true));
  note(addCurrent.error);
  addPermission = addCurrent.value;
  if (addPermission && !addPermission.granted && addPermission.canAskAgain) {
    const addRequested = await safeCall(() => MediaLibrary.requestPermissionsAsync(true));
    note(addRequested.error);
    if (addRequested.value) addPermission = addRequested.value;
  }
  track(addPermission);
  if (addPermission?.granted) {
    const added = await safeCall(() => MediaLibrary.saveToLibraryAsync(uri));
    if (!added.error) return { saved: true, method: 'add' };
    note(added.error);
  }

  // 4. Escalate once to full access.
  const fullRequested = await safeCall(() => MediaLibrary.requestPermissionsAsync(false));
  note(fullRequested.error);
  if (fullRequested.value) {
    // Only let the full-access answer decide "blocked" when add-only didn't
    // already succeed in granting; a denied full prompt with add-only granted
    // is a save failure, not a blocked permission.
    if (!addPermission?.granted) track(fullRequested.value);
    if (fullRequested.value.granted) {
      const created = await safeCall(() => createWithFullAccess(uri));
      if (!created.error) return { saved: true, method: 'full' };
      note(created.error);
    }
  }

  // 5. Everything failed.
  if (blocked) {
    throw new PhotosError('permission-blocked', { detail: lastDetail, canOpenSettings: true });
  }
  const cannotAsk = fullRequested.value?.canAskAgain === false;
  throw new PhotosError('save-failed', { detail: lastDetail, canOpenSettings: cannotAsk });
}

export function openAppSettings() {
  try {
    Promise.resolve(Linking.openSettings()).catch(() => {});
  } catch {
    // ignore
  }
}

export function describeSaveError(error) {
  if (!(error instanceof PhotosError)) return GENERIC_MESSAGE;
  const detail = error.detail ? ` (${String(error.detail).slice(0, 160)})` : '';
  return `${error.message}${detail}`;
}
