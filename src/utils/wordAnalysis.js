import { wasmCore } from '../wasm/loader.js';
import { packVocabularyContents } from './wasmPack.js';
import {
  isSystemMessageTextJs,
  analyzeVocabularyJs,
} from './wordAnalysis.fallback.js';

export { isSystemMessageTextJs, analyzeVocabularyJs };

const TOP_LIMIT = 20;

export function isSystemMessageText(text) {
  if (typeof text !== 'string' || !text.trim()) return true;
  if (wasmCore.isReady) {
    return wasmCore.is_system_message_text(text);
  }
  return isSystemMessageTextJs(text);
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

export function analyzeVocabularyWasm(messages = [], options = {}) {
  if (!wasmCore.isReady) return analyzeVocabularyJs(messages, options);
  const customStopwords = Array.isArray(options?.customStopwords) ? options.customStopwords : undefined;
  let res;
  if (typeof wasmCore.analyze_vocabulary_packed === 'function') {
    const { bytes, lens } = packVocabularyContents(messages);
    res = wasmCore.analyze_vocabulary_packed(bytes, lens, customStopwords);
  } else {
    res = wasmCore.analyze_vocabulary(messages, customStopwords);
  }
  return finalizeVocabulary(res);
}

export function analyzeVocabulary(messages = [], options = {}) {
  if (wasmCore.isReady) {
    try {
      return analyzeVocabularyWasm(messages, options);
    } catch (err) {
      console.warn('WASM analyzeVocabulary failed, falling back to JS:', err);
      return analyzeVocabularyJs(messages, options);
    }
  }
  return analyzeVocabularyJs(messages, options);
}
