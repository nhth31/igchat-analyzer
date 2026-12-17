import emojiRegex from 'emoji-regex';
import { DEFAULT_STOPWORDS, normalizeStopwordToken } from './settings.js';

const SYSTEM_PATTERNS = [
  /đã gửi một (file đính kèm|tệp đính kèm|hình ảnh|ảnh|video|file|tệp|đoạn ghi âm)/i,
  /sent (an attachment|a photo|a video|a file|an audio file)/i,
  /cuộc gọi (video|thoại|âm thanh)/i,
  /(video|audio|phone) call (started|ended|missed)/i,
  /tin nhắn đã (bị thu hồi|được gỡ)/i,
  /this message was unsent/i,
  /reacted\s+.*to your message/i,
  /đã bày tỏ cảm xúc\s+.*về tin nhắn của bạn/i,
  /liked a message/i,
  /đã thích một tin nhắn/i,
  /đã phản ứng\s+.*với tin nhắn của bạn/i,
];

const STOPWORDS = new Set(DEFAULT_STOPWORDS);

const WORD_PATTERN = /[\p{L}\p{M}\p{N}]+/gu;
const EMOJI_PATTERN = emojiRegex();
const TOP_LIMIT = 20;

export function isSystemMessageTextJs(text) {
  if (typeof text !== 'string' || !text.trim()) return true;
  return SYSTEM_PATTERNS.some((pattern) => pattern.test(text.trim()));
}

function sortedTerms(counts) {
  return [...counts.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort((left, right) => right.count - left.count || left.term.localeCompare(right.term, 'vi'))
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
