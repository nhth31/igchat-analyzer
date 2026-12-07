import emojiRegex from 'emoji-regex';
import { wasmCore } from '../wasm/loader.js';
import { packVocabularyContents } from './wasmPack.js';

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

const STOPWORDS = new Set([
  'và', 'thì', 'là', 'mà', 'ở', 'của', 'cho', 'với', 'nè', 'nha', 'nhé', 'ơi', 'ạ',
  'em', 'anh', 'mình', 'tôi', 'bạn', 'có', 'được', 'đã', 'đang', 'sẽ', 'này', 'đó',
  'kia', 'rồi', 'nhưng', 'hay', 'thôi', 'đi', 'ừ', 'uh', 'ok', 'oke',
]);

const WORD_PATTERN = /[\p{L}\p{M}\p{N}]+/gu;
const TOP_LIMIT = 20;

export function isSystemMessageTextJs(text) {
  if (typeof text !== 'string' || !text.trim()) return true;
  return SYSTEM_PATTERNS.some((pattern) => pattern.test(text.trim()));
}

export function isSystemMessageText(text) {
  if (typeof text !== 'string' || !text.trim()) return true;
  if (wasmCore.isReady) {
    return wasmCore.is_system_message_text(text);
  }
  return isSystemMessageTextJs(text);
}

function sortedTerms(counts) {
  return [...counts.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort((left, right) => right.count - left.count || left.term.localeCompare(right.term, 'vi'))
    .slice(0, TOP_LIMIT);
}

function byCountThenTerm(left, right) {
  return right.count - left.count || left.term.localeCompare(right.term, 'vi');
}

/** Applies the UI ordering/limit expected from a WASM vocabulary result. */
export function finalizeVocabulary(result) {
  return {
    topWords: (result?.topWords || []).slice().sort(byCountThenTerm).slice(0, TOP_LIMIT),
    topEmojis: (result?.topEmojis || []).slice().sort(byCountThenTerm).slice(0, TOP_LIMIT),
  };
}

export function analyzeVocabularyJs(messages = []) {
  const wordCounts = new Map();
  const emojiCounts = new Map();

  for (const message of Array.isArray(messages) ? messages : []) {
    const content = typeof message?.content === 'string' ? message.content.trim() : '';
    if (isSystemMessageTextJs(content)) continue;

    for (const emoji of content.match(emojiRegex()) || []) {
      emojiCounts.set(emoji, (emojiCounts.get(emoji) || 0) + 1);
    }

    const withoutEmoji = content.replace(emojiRegex(), ' ');
    for (const rawWord of withoutEmoji.match(WORD_PATTERN) || []) {
      const word = rawWord.normalize('NFC').toLocaleLowerCase('vi');
      if (!STOPWORDS.has(word)) wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
    }
  }

  return {
    topWords: sortedTerms(wordCounts),
    topEmojis: sortedTerms(emojiCounts),
  };
}

export function analyzeVocabularyWasm(messages = []) {
  if (!wasmCore.isReady) return analyzeVocabularyJs(messages);
  let res;
  if (typeof wasmCore.analyze_vocabulary_packed === 'function') {
    const { bytes, lens } = packVocabularyContents(messages);
    res = wasmCore.analyze_vocabulary_packed(bytes, lens);
  } else {
    res = wasmCore.analyze_vocabulary(messages);
  }
  return finalizeVocabulary(res);
}

export function analyzeVocabulary(messages = []) {
  if (wasmCore.isReady) {
    try {
      return analyzeVocabularyWasm(messages);
    } catch {
      return analyzeVocabularyJs(messages);
    }
  }
  return analyzeVocabularyJs(messages);
}
