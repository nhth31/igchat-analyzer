export const SETTINGS_STORAGE_KEY = 'hoi_am_settings';
export const THEME_STORAGE_KEY = 'hoi_am_theme';

export const MEDIA_SIZE_LIMITS = Object.freeze({
  gif: Object.freeze({ min: 120, max: 480, step: 20, default: 280 }),
  sticker: Object.freeze({ min: 24, max: 120, step: 4, default: 24 }),
  image: Object.freeze({ min: 160, max: 600, step: 20, default: 320 }),
  video: Object.freeze({ min: 200, max: 640, step: 20, default: 360 }),
});

export const DEFAULT_SETTINGS = Object.freeze({
  allowExternalMediaPreview: false,
  mediaSizes: Object.freeze({
    gif: MEDIA_SIZE_LIMITS.gif.default,
    sticker: MEDIA_SIZE_LIMITS.sticker.default,
    image: MEDIA_SIZE_LIMITS.image.default,
    video: MEDIA_SIZE_LIMITS.video.default,
  }),
});

function clampMediaSize(value, limits) {
  const num = Number(value);
  if (!Number.isFinite(num)) return limits.default;
  return Math.round(Math.min(limits.max, Math.max(limits.min, num)));
}

export function normalizeMediaSizes(raw) {
  return {
    gif: clampMediaSize(raw?.gif, MEDIA_SIZE_LIMITS.gif),
    sticker: clampMediaSize(raw?.sticker, MEDIA_SIZE_LIMITS.sticker),
    image: clampMediaSize(raw?.image, MEDIA_SIZE_LIMITS.image),
    video: clampMediaSize(raw?.video, MEDIA_SIZE_LIMITS.video),
  };
}

function normalizeSettings(raw) {
  return {
    allowExternalMediaPreview: Boolean(raw?.allowExternalMediaPreview),
    mediaSizes: normalizeMediaSizes(raw?.mediaSizes),
  };
}

export function loadAppSettings() {
  try {
    const raw = globalThis.localStorage?.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return normalizeSettings(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return normalizeSettings(DEFAULT_SETTINGS);
    }
    return normalizeSettings(parsed);
  } catch {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
}

export function saveAppSettings(next) {
  const normalized = normalizeSettings(next);
  try {
    globalThis.localStorage?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or private browsing errors
  }
  return normalized;
}

export function applyMediaSizeSettings(settings) {
  const sizes = normalizeMediaSizes(settings?.mediaSizes);
  const style = globalThis.document?.documentElement?.style;
  if (!style) return sizes;

  style.setProperty('--media-gif-max-width', `${sizes.gif}px`);
  style.setProperty('--media-gif-max-height', `${Math.round(sizes.gif * 0.75)}px`);
  style.setProperty('--media-sticker-size', `${sizes.sticker}px`);
  style.setProperty('--media-sticker-radius', sizes.sticker > 32 ? '8px' : '50%');
  style.setProperty('--media-sticker-attachment-max-width', `${Math.min(360, Math.max(100, Math.round(sizes.sticker * 4)))}px`);
  style.setProperty('--media-image-max-width', `${sizes.image}px`);
  style.setProperty('--media-image-max-height', `${Math.round(sizes.image * 0.75)}px`);
  style.setProperty('--media-video-max-width', `${sizes.video}px`);
  style.setProperty('--media-video-max-height', `${Math.round(sizes.video * 0.75)}px`);
  return sizes;
}

export function readCurrentTheme() {
  const attr = globalThis.document?.documentElement?.getAttribute('data-theme');
  if (attr === 'light' || attr === 'dark') return attr;
  try {
    const saved = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'dark';
}

export function applyTheme(theme) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  const doc = globalThis.document;
  if (doc?.documentElement) {
    doc.documentElement.setAttribute('data-theme', normalized);
    const metaTheme = doc.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', normalized === 'light' ? '#f6f3ec' : '#0c0f0e');
    }
  }
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage access errors
  }
  return normalized;
}

export function formatStorageBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let scaled = value / 1024;
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${scaled.toLocaleString('vi-VN', { maximumFractionDigits: scaled >= 10 ? 0 : 1 })} ${units[unit]}`;
}
