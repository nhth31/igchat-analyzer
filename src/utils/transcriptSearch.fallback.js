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

    exactWordRegex = new RegExp(before + escaped + after, caseSensitive ? 'u' : 'iu');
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

const TRANSCRIPT_TIME_FORMATTER = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });
const TRANSCRIPT_DATE_FORMATTER = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export function formatTranscriptTime(timestamp) {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) return 'Không rõ thời gian';
  return TRANSCRIPT_TIME_FORMATTER.format(date);
}

export function formatTranscriptDate(timestamp) {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) return 'Không rõ ngày';
  return TRANSCRIPT_DATE_FORMATTER.format(date);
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
