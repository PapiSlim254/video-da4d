export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 01:23.4 style timecode. */
export function timecode(seconds) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

/** 1:23 style duration. */
export function duration(seconds) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function fileSize(bytes) {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function resolutionLabel(width, height) {
  if (!width || !height) return '—';
  const short = Math.min(width, height);
  if (short >= 2000) return '4K';
  if (short >= 1000) return '1080p';
  if (short >= 700) return '720p';
  return `${width}×${height}`;
}

export function codecLabel(fourcc) {
  const code = String(fourcc || '').toLowerCase();
  if (code === 'avc1' || code === 'avc3') return 'H.264';
  if (code === 'hvc1' || code === 'hev1') return 'HEVC';
  if (code.startsWith('ap')) return 'ProRes';
  if (code === 'mp4v') return 'MPEG-4';
  if (code === 'vp09') return 'VP9';
  if (code === 'av01') return 'AV1';
  return fourcc ? String(fourcc).toUpperCase() : 'Video';
}

export function snapFrame(seconds, fps) {
  const rate = fps && fps > 1 ? fps : 30;
  return Math.round(seconds * rate) / rate;
}
