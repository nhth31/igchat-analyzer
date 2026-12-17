export const SETTINGS_STORAGE_KEY = 'hoi_am_settings';
export const THEME_STORAGE_KEY = 'hoi_am_theme';
export const SUPPORTED_LANGUAGES = Object.freeze(['vi', 'en']);
export const DEFAULT_LANGUAGE = 'vi';

export const MEDIA_SIZE_LIMITS = Object.freeze({
  gif: Object.freeze({ min: 120, max: 480, step: 20, default: 280 }),
  sticker: Object.freeze({ min: 24, max: 120, step: 4, default: 24 }),
  image: Object.freeze({ min: 160, max: 600, step: 20, default: 320 }),
  video: Object.freeze({ min: 200, max: 640, step: 20, default: 360 }),
});

export const ANALYSIS_LIMITS = Object.freeze({
  initiatorResetHour: Object.freeze({ min: 0, max: 6, step: 1, default: 3 }),
  maxResponseHours: Object.freeze({ min: 1, max: 24, step: 1, default: 8 }),
});

export const DEFAULT_STOPWORDS = Object.freeze([
  'và', 'thì', 'là', 'mà', 'ở', 'của', 'cho', 'với', 'nè', 'nha', 'nhé', 'ơi', 'ạ',
  'em', 'anh', 'mình', 'tôi', 'bạn', 'có', 'được', 'đã', 'đang', 'sẽ', 'này', 'đó',
  'kia', 'rồi', 'nhưng', 'hay', 'thôi', 'đi', 'ừ', 'uh', 'ok', 'oke',
]);

export const DEFAULT_ANALYSIS_SETTINGS = Object.freeze({
  initiatorResetHour: ANALYSIS_LIMITS.initiatorResetHour.default,
  maxResponseHours: ANALYSIS_LIMITS.maxResponseHours.default,
  excludeReactions: true,
  customStopwords: null,
});

export const EXTERNAL_MEDIA_PRESETS = Object.freeze([
  Object.freeze({ key: 'giphy', label: 'Giphy', domains: Object.freeze(['giphy.com']), hint: 'giphy.com, media.giphy.com' }),
  Object.freeze({ key: 'tenor', label: 'Tenor', domains: Object.freeze(['tenor.com']), hint: 'tenor.com, media.tenor.com' }),
  Object.freeze({ key: 'metaCdn', label: 'Meta CDN', domains: Object.freeze(['cdninstagram.com', 'fbcdn.net']), hint: 'cdninstagram.com, fbcdn.net' }),
]);

export const DEFAULT_EXTERNAL_MEDIA_POLICY = Object.freeze({
  giphy: true,
  tenor: true,
  metaCdn: false,
  allowOtherDomains: false,
  customDomains: Object.freeze([]),
});

export const DEFAULT_SETTINGS = Object.freeze({
  language: DEFAULT_LANGUAGE,
  allowExternalMediaPreview: false,
  externalMediaPolicy: DEFAULT_EXTERNAL_MEDIA_POLICY,
  analysis: DEFAULT_ANALYSIS_SETTINGS,
  mediaSizes: Object.freeze({
    gif: MEDIA_SIZE_LIMITS.gif.default,
    sticker: MEDIA_SIZE_LIMITS.sticker.default,
    image: MEDIA_SIZE_LIMITS.image.default,
    video: MEDIA_SIZE_LIMITS.video.default,
  }),
});

export function normalizeLanguage(raw) {
  return raw === 'en' ? 'en' : 'vi';
}

export function applyLanguage(language) {
  const normalized = normalizeLanguage(language);
  const doc = globalThis.document;
  if (doc?.documentElement) {
    doc.documentElement.setAttribute('lang', normalized);
  }
  return normalized;
}

const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

function clampInteger(value, limits) {
  const num = Number(value);
  if (!Number.isFinite(num)) return limits.default;
  return Math.round(Math.min(limits.max, Math.max(limits.min, num)));
}

export function normalizeMediaSizes(raw) {
  return {
    gif: clampInteger(raw?.gif, MEDIA_SIZE_LIMITS.gif),
    sticker: clampInteger(raw?.sticker, MEDIA_SIZE_LIMITS.sticker),
    image: clampInteger(raw?.image, MEDIA_SIZE_LIMITS.image),
    video: clampInteger(raw?.video, MEDIA_SIZE_LIMITS.video),
  };
}

export function normalizeStopwordToken(token) {
  if (typeof token !== 'string') return '';
  return token.trim().normalize('NFC').toLocaleLowerCase('vi');
}

export function parseStopwordsInput(rawText) {
  if (typeof rawText !== 'string') return [];
  const seen = new Set();
  const output = [];
  for (const part of rawText.split(/[,;\n\r]+/)) {
    const word = normalizeStopwordToken(part);
    if (!word || seen.has(word)) continue;
    seen.add(word);
    output.push(word);
  }
  return output;
}

export function areStopwordsEqual(left, right) {
  const a = Array.isArray(left) ? left : DEFAULT_STOPWORDS;
  const b = Array.isArray(right) ? right : DEFAULT_STOPWORDS;
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  for (const word of b) {
    if (!setA.has(word)) return false;
  }
  return true;
}

export function normalizeStopwordsList(raw) {
  if (raw == null) return null;
  const items = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? parseStopwordsInput(raw) : null);
  if (!items) return null;

  const seen = new Set();
  const normalized = [];
  for (const item of items) {
    const word = normalizeStopwordToken(item);
    if (!word || seen.has(word)) continue;
    seen.add(word);
    normalized.push(word);
  }
  if (areStopwordsEqual(normalized, DEFAULT_STOPWORDS)) {
    return null;
  }
  return normalized;
}

export function normalizeAnalysisSettings(raw) {
  return {
    initiatorResetHour: clampInteger(raw?.initiatorResetHour, ANALYSIS_LIMITS.initiatorResetHour),
    maxResponseHours: clampInteger(raw?.maxResponseHours, ANALYSIS_LIMITS.maxResponseHours),
    excludeReactions: raw?.excludeReactions === undefined ? true : Boolean(raw.excludeReactions),
    customStopwords: normalizeStopwordsList(raw?.customStopwords),
  };
}

export function getEffectiveStopwords(analysisSettings) {
  const custom = analysisSettings?.customStopwords;
  return Array.isArray(custom) ? custom : DEFAULT_STOPWORDS;
}

export function isDefaultAnalysisSettings(analysisSettings) {
  const normalized = normalizeAnalysisSettings(analysisSettings);
  return (
    normalized.initiatorResetHour === DEFAULT_ANALYSIS_SETTINGS.initiatorResetHour
    && normalized.maxResponseHours === DEFAULT_ANALYSIS_SETTINGS.maxResponseHours
    && normalized.excludeReactions === DEFAULT_ANALYSIS_SETTINGS.excludeReactions
    && normalized.customStopwords === null
  );
}

export function normalizeDomainEntry(raw) {
  if (typeof raw !== 'string') return '';
  let candidate = raw.trim().toLowerCase();
  if (!candidate) return '';
  candidate = candidate.replace(/^https?:\/\//, '');
  candidate = candidate.split(/[/?#]/)[0];
  candidate = candidate.replace(/:\d+$/, '');
  candidate = candidate.replace(/^\*\./, '').replace(/^www\./, '').replace(/\.+$/, '');
  if (!candidate || !DOMAIN_PATTERN.test(candidate)) return '';
  return candidate;
}

export function normalizeExternalMediaPolicy(raw) {
  const seen = new Set();
  const customDomains = [];
  if (Array.isArray(raw?.customDomains)) {
    for (const item of raw.customDomains) {
      const domain = normalizeDomainEntry(item);
      if (!domain || seen.has(domain)) continue;
      seen.add(domain);
      customDomains.push(domain);
    }
  }
  return {
    giphy: raw?.giphy === undefined ? DEFAULT_EXTERNAL_MEDIA_POLICY.giphy : Boolean(raw.giphy),
    tenor: raw?.tenor === undefined ? DEFAULT_EXTERNAL_MEDIA_POLICY.tenor : Boolean(raw.tenor),
    metaCdn: raw?.metaCdn === undefined ? DEFAULT_EXTERNAL_MEDIA_POLICY.metaCdn : Boolean(raw.metaCdn),
    allowOtherDomains: raw?.allowOtherDomains === undefined
      ? DEFAULT_EXTERNAL_MEDIA_POLICY.allowOtherDomains
      : Boolean(raw.allowOtherDomains),
    customDomains,
  };
}

function matchesDomain(hostname, domain) {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function evaluateExternalMediaUrl(rawUrl, settings) {
  let hostname = '';
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { allowed: false, reason: 'invalid-url', domain: '' };
    }
    hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return { allowed: false, reason: 'invalid-url', domain: '' };
  }

  if (!settings?.allowExternalMediaPreview) {
    return { allowed: false, reason: 'disabled', domain: hostname };
  }

  const policy = normalizeExternalMediaPolicy(settings?.externalMediaPolicy);
  if (policy.customDomains.some((domain) => matchesDomain(hostname, domain))) {
    return { allowed: true, reason: 'custom-domain', domain: hostname };
  }

  for (const preset of EXTERNAL_MEDIA_PRESETS) {
    if (preset.domains.some((domain) => matchesDomain(hostname, domain))) {
      return policy[preset.key]
        ? { allowed: true, reason: `preset:${preset.key}`, domain: hostname }
        : { allowed: false, reason: 'domain-blocked', domain: hostname };
    }
  }

  if (policy.allowOtherDomains) {
    return { allowed: true, reason: 'other-domains', domain: hostname };
  }
  return { allowed: false, reason: 'domain-blocked', domain: hostname };
}

function normalizeSettings(raw) {
  return {
    language: normalizeLanguage(raw?.language),
    allowExternalMediaPreview: Boolean(raw?.allowExternalMediaPreview),
    externalMediaPolicy: normalizeExternalMediaPolicy(raw?.externalMediaPolicy),
    analysis: normalizeAnalysisSettings(raw?.analysis),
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

export function formatStorageBytes(bytes, locale = 'vi-VN') {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let scaled = value / 1024;
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${scaled.toLocaleString(locale, { maximumFractionDigits: scaled >= 10 ? 0 : 1 })} ${units[unit]}`;
}
