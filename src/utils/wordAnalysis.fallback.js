import emojiRegex from 'emoji-regex';
import { DEFAULT_STOPWORDS, normalizeStopwordToken } from './settings.js';

const NOTICE_NAME_PREFIX = '(?:[\\p{L}\\p{M}\\p{N}._-]+(?:\\s+[\\p{L}\\p{M}\\p{N}._-]+){0,3}\\s+)?';

const SYSTEM_PATTERNS = [
  new RegExp(`^${NOTICE_NAME_PREFIX}đã gửi một (?:file đính kèm|tệp đính kèm|hình ảnh|ảnh|video|file|tệp|đoạn ghi âm|nhãn dán|sticker)\\.?$`, 'iu'),
  new RegExp(`^${NOTICE_NAME_PREFIX}sent (?:an attachment|a photo|a video|a file|an audio file|a sticker)\\.?$`, 'iu'),
  /^cuộc gọi (?:video|thoại|âm thanh)(?: (?:đã bắt đầu|đã kết thúc|bị nhỡ|nhỡ))?\.?$/iu,
  new RegExp(`^${NOTICE_NAME_PREFIX}(?:đã bỏ lỡ|đã nhỡ|đã bắt đầu|đã kết thúc|đã gọi) (?:một )?cuộc gọi (?:video|thoại|âm thanh)\\.?$`, 'iu'),
  /^(?:video|audio|phone) call (?:started|ended|missed)\.?$/iu,
  new RegExp(`^${NOTICE_NAME_PREFIX}(?:missed|started|ended) (?:(?:a|an) )?(?:video|audio|phone) call\\.?$`, 'iu'),
  /^tin nhắn đã (?:bị thu hồi|được gỡ)\.?$/iu,
  /^this message was unsent\.?$/iu,
  /^reacted\s+.*to your message\.?$/iu,
  /^đã bày tỏ cảm xúc\s+.*về tin nhắn của bạn\.?$/iu,
  /^đã phản ứng\s+.*với tin nhắn của bạn\.?$/iu,
  /^liked a message\.?$/iu,
  /^đã thích một tin nhắn\.?$/iu,
];

const STOPWORDS = new Set(DEFAULT_STOPWORDS);

const WORD_PATTERN = /[\p{L}\p{M}\p{N}]+/gu;
// Consume trailing VS16/VS15 so emoji-regex cannot leave U+FE0F behind as a word token (keep base flags, no 'u').
const BASE_EMOJI_PATTERN = emojiRegex();
const EMOJI_PATTERN = new RegExp(`(?:${BASE_EMOJI_PATTERN.source})[\\uFE0F\\uFE0E]*`, BASE_EMOJI_PATTERN.flags);
const TOP_LIMIT = 20;

export function isSystemMessageTextJs(text) {
  if (typeof text !== 'string' || !text.trim()) return true;
  return SYSTEM_PATTERNS.some((pattern) => pattern.test(text.trim()));
}

export function byCountThenTerm(left, right) {
  return (
    right.count - left.count
    || left.term.localeCompare(right.term, 'vi')
    || (left.term < right.term ? -1 : left.term > right.term ? 1 : 0)
  );
}

function sortedTerms(counts) {
  return [...counts.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort(byCountThenTerm)
    .slice(0, TOP_LIMIT);
}

function resolveStopwordsSet(options) {
  if (!Array.isArray(options?.customStopwords)) {
    return STOPWORDS;
  }
  const set = new Set();
  for (const raw of options.customStopwords) {
    const word = normalizeStopwordToken(raw);
    if (word) set.add(word);
  }
  return set;
}

export function analyzeVocabularyJs(messages = [], options = {}) {
  const stopwords = resolveStopwordsSet(options);
  const wordCounts = new Map();
  const emojiCounts = new Map();

  for (const message of Array.isArray(messages) ? messages : []) {
    const content = typeof message?.content === 'string' ? message.content.trim() : '';
    if (isSystemMessageTextJs(content)) continue;

    for (const emoji of content.match(EMOJI_PATTERN) || []) {
      emojiCounts.set(emoji, (emojiCounts.get(emoji) || 0) + 1);
    }

    const withoutEmoji = content.replace(EMOJI_PATTERN, ' ');
    for (const rawWord of withoutEmoji.match(WORD_PATTERN) || []) {
      const word = rawWord.normalize('NFC').toLocaleLowerCase('vi');
      if (!stopwords.has(word)) wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
    }
  }

  return {
    topWords: sortedTerms(wordCounts),
    topEmojis: sortedTerms(emojiCounts),
  };
}
