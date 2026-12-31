import { wasmCore } from '../wasm/loader.js';
import { packRawSearchContents, packSearchMessages } from './wasmPack.js';
import {
  searchTranscriptJs,
  findFirstMessageIndexForDay,
  transcriptDayKey,
  formatTranscriptTime,
  formatTranscriptDate,
  initialTranscriptWindow,
  transcriptWindow,
} from './transcriptSearch.fallback.js';

export {
  searchTranscriptJs,
  findFirstMessageIndexForDay,
  transcriptDayKey,
  formatTranscriptTime,
  formatTranscriptDate,
  initialTranscriptWindow,
  transcriptWindow,
};

export function createSearchEngine(messages = []) {
  if (wasmCore.isReady && typeof wasmCore.TranscriptSearchEngine === 'function') {
    try {
      if (typeof wasmCore.TranscriptSearchEngine.from_packed === 'function') {
        const packed = packSearchMessages(messages);
        return wasmCore.TranscriptSearchEngine.from_packed(
          packed.bytes,
          packed.lens,
          packed.senderIds,
          packed.uniqueSenders,
          packed.hasMedia,
        );
      }
      return new wasmCore.TranscriptSearchEngine(messages);
    } catch (e) {
      console.warn('Could not instantiate TranscriptSearchEngine, falling back to JS:', e);
    }
  }
  return null;
}

export function ensureSearchEngineRaw(engine, messages = []) {
  if (!engine || typeof engine.has_raw !== 'function' || engine.has_raw()) return;
  if (typeof engine.populate_raw === 'function') {
    const { bytes, lens } = packRawSearchContents(messages);
    engine.populate_raw(bytes, lens);
  }
}

export function searchWithEngineLimited(engine, query = '', options = {}, limit = 500) {
  if (!engine) return { total: 0, indices: new Uint32Array(0) };
  if (typeof engine.search_limited === 'function') {
    const raw = engine.search_limited(query, options, limit);
    if (!raw || raw.length === 0) return { total: 0, indices: new Uint32Array(0) };
    return {
      total: raw[0],
      indices: raw.subarray(1),
    };
  }
  const all = engine.search(query, options);
  return {
    total: all.length,
    indices: all.length > limit ? all.subarray(0, limit) : all,
  };
}

export function searchTranscriptWasm(messages = [], query = '', options = {}) {
  if (!wasmCore.isReady) return searchTranscriptJs(messages, query, options);
  const indices = wasmCore.search_transcript_indices(messages, query, options);
  return Array.from(indices).map((i) => messages[i]);
}

export function searchTranscript(messages = [], query = '', options = {}) {
  // Direct stateless search (used in fallback / tests)
  if (wasmCore.isReady) {
    try {
      const indices = wasmCore.search_transcript_indices(messages, query, options);
      return Array.from(indices).map((i) => messages[i]);
    } catch (err) {
      console.warn('WASM searchTranscript failed, falling back to JS:', err);
      return searchTranscriptJs(messages, query, options);
    }
  }
  return searchTranscriptJs(messages, query, options);
}
