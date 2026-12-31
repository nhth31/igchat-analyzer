export function searchTranscript(messages = [], query = '', options = {}) {
  if (!Array.isArray(messages)) return [];

  const {
    matchMode = 'contains',
    caseSensitive = false,
    sender = '',
    hasMediaOnly = false,
  } = options;

  let rawNeedle = String(query || '').trim();
  if (!rawNeedle && !sender && !hasMediaOnly) return [];

  let needle = rawNeedle.normalize('NFC');
  if (!caseSensitive) needle = needle.toLocaleLowerCase('vi');

  let exactWordRegex = null;
  if (matchMode === 'exactWord' && needle) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const chars = [...needle];
    const firstChar = chars[0];
    const lastChar = chars.at(-1);
    const isWordChar = (ch) => /^[\p{L}\p{M}\p{N}]$/u.test(ch);

    const before = isWordChar(firstChar)
      ? '(?<![\\p{L}\\p{M}\\p{N}])'
      : '(?<=^|\\s)';

    const after = isWordChar(lastChar)
      ? '(?![\\p{L}\\p{M}\\p{N}])'
      : '(?=$|\\s)';

    // Both needle and haystack are already lowercased when !caseSensitive; 'i' with 'u' falsely folds Greek ς and σ.
    exactWordRegex = new RegExp(before + escaped + after, 'u');
  }

  return messages.filter((message) => {
    if (sender && message?.sender_name !== sender) return false;

    if (hasMediaOnly) {
      const hasAttachment = Boolean(
        (Array.isArray(message?.photos) && message.photos.length) ||
        (Array.isArray(message?.videos) && message.videos.length) ||
        (Array.isArray(message?.audio_files) && message.audio_files.length) ||
        (Array.isArray(message?.files) && message.files.length)
      );
      if (!hasAttachment) return false;
    }

    if (!needle) return true;

    let haystack = `${message?.content || ''} ${message?.sender_name || ''}`.normalize('NFC');
    if (!caseSensitive) haystack = haystack.toLocaleLowerCase('vi');

    if (matchMode === 'exactWord' && exactWordRegex) {
      return exactWordRegex.test(haystack);
    }
    return haystack.includes(needle);
  });
}

export const searchTranscriptJs = searchTranscript;

export function transcriptDayKey(timestamp) {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Binary lower-bound lookup for the first message matching a local `YYYY-MM-DD`
 * day key inside a timestamp-ascending array (falls back to linear scan if
 * boundary timestamps are non-finite).
 */
export function findFirstMessageIndexForDay(messages, dayKey) {
  if (!Array.isArray(messages) || messages.length === 0 || typeof dayKey !== 'string') return -1;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return -1;
  if (
    !Number.isFinite(Number(messages[0]?.timestamp_ms))
    || !Number.isFinite(Number(messages[messages.length - 1]?.timestamp_ms))
  ) {
    return messages.findIndex((m) => transcriptDayKey(m?.timestamp_ms) === dayKey);
  }
  const dayStartMs = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0).getTime();
  if (!Number.isFinite(dayStartMs)) return -1;

  let low = 0;
  let high = messages.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const ts = Number(messages[mid]?.timestamp_ms);
    if (!Number.isFinite(ts)) {
      return messages.findIndex((m) => transcriptDayKey(m?.timestamp_ms) === dayKey);
    }
    if (ts < dayStartMs) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  while (low > 0 && transcriptDayKey(messages[low - 1]?.timestamp_ms) === dayKey) {
    low -= 1;
  }
  if (low >= messages.length) return -1;
  return transcriptDayKey(messages[low]?.timestamp_ms) === dayKey ? low : -1;
}

const TRANSCRIPT_TIME_FORMATTERS = {
  'vi-VN': new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' }),
  'en-US': new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),
};
const TRANSCRIPT_DATE_FORMATTERS = {
  'vi-VN': new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  'en-US': new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
};

export function formatTranscriptTime(timestamp, locale = 'vi-VN') {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) {
    return locale === 'en-US' ? 'Unknown time' : 'Không rõ thời gian';
  }
  const formatter = TRANSCRIPT_TIME_FORMATTERS[locale] || TRANSCRIPT_TIME_FORMATTERS['vi-VN'];
  return formatter.format(date);
}

export function formatTranscriptDate(timestamp, locale = 'vi-VN') {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) {
    return locale === 'en-US' ? 'Unknown date' : 'Không rõ ngày';
  }
  const formatter = TRANSCRIPT_DATE_FORMATTERS[locale] || TRANSCRIPT_DATE_FORMATTERS['vi-VN'];
  return formatter.format(date);
}

export function initialTranscriptWindow(totalCount, pageSize = 400) {
  const total = Math.max(0, Math.floor(Number(totalCount) || 0));
  const size = Math.max(1, Math.floor(Number(pageSize) || 400));
  return { start: Math.max(0, total - size), end: total };
}

export function transcriptWindow(totalCount, targetIndex, pageSize = 400) {
  const total = Math.max(0, Math.floor(Number(totalCount) || 0));
  const size = Math.max(1, Math.floor(Number(pageSize) || 400));
  if (total <= size) return { start: 0, end: total };
  const target = Math.max(0, Math.min(total - 1, Math.floor(Number(targetIndex) || 0)));
  const end = Math.min(total, Math.max(size, target + Math.ceil(size / 2)));
  const start = Math.max(0, end - size);
  return { start, end };
}
