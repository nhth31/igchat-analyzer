import { initWasm, wasmCore } from '../wasm/loader.js';
import { calculateConversationStats } from '../utils/statsCalculator.js';
import { analyzeVocabulary, finalizeVocabulary } from '../utils/wordAnalysis.js';
import { searchTranscript, searchWithEngineLimited } from '../utils/transcriptSearch.js';

// Preload WASM inside the worker
const wasmInitPromise = initWasm().catch((err) => {
  console.warn('[Analyzer Worker] WASM failed to initialize, using JS fallback:', err);
  return false;
});

let activeSearch = null;

function freeActiveSearch() {
  if (activeSearch?.engine && typeof activeSearch.engine.free === 'function') {
    try {
      activeSearch.engine.free();
    } catch {
      // Ignore already-freed WASM engine
    }
  }
  activeSearch = null;
}

self.onmessage = async (e) => {
  const { id, type, payload } = e.data || {};

  try {
    if (!wasmCore.isReady) {
      await wasmInitPromise;
    }

    if (type === 'ANALYZE_ALL') {
      const { messages, participants } = payload || {};
      const stats = calculateConversationStats(messages, participants);
      const vocabulary = analyzeVocabulary(messages);
      self.postMessage({ id, type: 'SUCCESS', result: { stats, vocabulary } });
    } else if (type === 'ANALYZE_PACKED') {
      const { stats, vocabulary, participants } = payload || {};
      if (!wasmCore.isReady || typeof wasmCore.calculate_conversation_stats_packed !== 'function') {
        self.postMessage({ id, type: 'ERROR', error: 'Packed analyzer requires WASM' });
        return;
      }
      const statsResult = wasmCore.calculate_conversation_stats_packed(
        stats?.timestamps || new Float64Array(0),
        stats?.senderIds || new Uint32Array(0),
        stats?.uniqueSenders || [],
        stats?.bytes || new Uint8Array(0),
        stats?.lens || new Uint32Array(0),
        Array.isArray(participants) ? participants : [],
        Number(stats?.tzOffsetMinutes) || 0,
        Boolean(stats?.hasDst),
      );
      const vocabBytes = vocabulary?.bytes || stats?.bytes || new Uint8Array(0);
      const vocabLens = vocabulary?.lens || stats?.lens || new Uint32Array(0);
      const vocabularyResult = finalizeVocabulary(
        wasmCore.analyze_vocabulary_packed(vocabBytes, vocabLens),
      );
      self.postMessage({ id, type: 'SUCCESS', result: { stats: statsResult, vocabulary: vocabularyResult } });
    } else if (type === 'SEARCH') {
      const { messages, query, options } = payload || {};
      const results = searchTranscript(messages, query, options);
      self.postMessage({ id, type: 'SUCCESS', result: results });
    } else if (type === 'SEARCH_INIT') {
      freeActiveSearch();
      const {
        sessionId,
        bytes,
        lens,
        senderIds,
        uniqueSenders,
        hasMedia,
      } = payload || {};

      let engine = null;
      const rawBytes = bytes || null;
      const rawLens = lens || null;

      if (
        wasmCore.isReady
        && typeof wasmCore.TranscriptSearchEngine === 'function'
        && typeof wasmCore.TranscriptSearchEngine.from_packed === 'function'
        && rawBytes
        && rawLens
      ) {
        engine = wasmCore.TranscriptSearchEngine.from_packed(
          rawBytes,
          rawLens,
          senderIds,
          uniqueSenders || [],
          hasMedia,
        );
      }

      if (!engine) {
        self.postMessage({ id, type: 'ERROR', error: 'Search WASM engine unavailable in worker' });
        return;
      }

      activeSearch = {
        sessionId,
        engine,
        rawBytes,
        rawLens,
      };
      self.postMessage({ id, type: 'SUCCESS', result: { sessionId, size: engine.size } });
    } else if (type === 'SEARCH_QUERY') {
      const { sessionId, query, options, limit = 500 } = payload || {};
      if (!activeSearch || activeSearch.sessionId !== sessionId || !activeSearch.engine) {
        self.postMessage({ id, type: 'ERROR', error: 'Search session not ready' });
        return;
      }

      const { engine, rawBytes, rawLens } = activeSearch;
      if (options?.caseSensitive && typeof engine.has_raw === 'function' && !engine.has_raw()) {
        if (rawBytes && rawLens && typeof engine.populate_raw === 'function') {
          engine.populate_raw(rawBytes, rawLens);
          activeSearch.rawBytes = null;
          activeSearch.rawLens = null;
        }
      }

      const { total, indices } = searchWithEngineLimited(engine, query, options, limit);
      const outIndices = new Uint32Array(indices);
      self.postMessage(
        { id, type: 'SUCCESS', result: { sessionId, total, indices: outIndices } },
        [outIndices.buffer],
      );
    } else if (type === 'SEARCH_FREE') {
      const { sessionId } = payload || {};
      if (!sessionId || activeSearch?.sessionId === sessionId) {
        freeActiveSearch();
      }
      self.postMessage({ id, type: 'SUCCESS', result: { freed: true } });
    } else {
      self.postMessage({ id, type: 'ERROR', error: `Unknown worker action: ${type}` });
    }
  } catch (err) {
    self.postMessage({ id, type: 'ERROR', error: err?.message || String(err) });
  }
};
