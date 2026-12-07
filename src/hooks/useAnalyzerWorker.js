import { useState, useEffect, useRef } from 'react';
import { calculateConversationStats } from '../utils/statsCalculator.js';
import { analyzeVocabulary } from '../utils/wordAnalysis.js';
import { packStatsMessages, packVocabularyContents } from '../utils/wasmPack.js';

export const WORKER_THRESHOLD = 3000;

const EMPTY_STATS = calculateConversationStats([], []);
const EMPTY_VOCABULARY = analyzeVocabulary([]);

function participantNamesOf(participants) {
  return (Array.isArray(participants) ? participants : [])
    .map((participant) => (typeof participant === 'string' ? participant : participant?.name))
    .filter(Boolean);
}

function computeSync(messages, participants) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return {
      stats: calculateConversationStats([], participants),
      vocabulary: EMPTY_VOCABULARY,
      isLoading: false,
    };
  }
  return {
    stats: calculateConversationStats(messages, participants),
    vocabulary: analyzeVocabulary(messages),
    isLoading: false,
  };
}

function shouldUseWorker(messages) {
  return Array.isArray(messages) && messages.length > WORKER_THRESHOLD && typeof Worker !== 'undefined';
}

export function useAnalyzerWorker(messages, participants) {
  const [data, setData] = useState(() => {
    if (shouldUseWorker(messages)) {
      return {
        stats: EMPTY_STATS,
        vocabulary: EMPTY_VOCABULARY,
        isLoading: true,
      };
    }
    return computeSync(messages, participants);
  });

  const workerRef = useRef(null);
  const requestIdRef = useRef(0);
  const initialSyncRef = useRef({
    skipped: !shouldUseWorker(messages),
    messages,
    participants,
  });

  useEffect(() => {
    const reqId = ++requestIdRef.current;

    if (!shouldUseWorker(messages)) {
      if (
        initialSyncRef.current.skipped &&
        initialSyncRef.current.messages === messages &&
        initialSyncRef.current.participants === participants
      ) {
        initialSyncRef.current.skipped = false;
        return undefined;
      }
      initialSyncRef.current.skipped = false;
      setData(computeSync(messages, participants));
      return undefined;
    }

    initialSyncRef.current.skipped = false;

    if (!workerRef.current) {
      try {
        workerRef.current = new Worker(
          new URL('../workers/analyzer.worker.js', import.meta.url),
          { type: 'module' },
        );
      } catch (err) {
        console.warn('Could not instantiate Analyzer Worker, falling back to main thread:', err);
      }
    }

    const worker = workerRef.current;
    if (!worker) {
      setData(computeSync(messages, participants));
      return undefined;
    }

    setData((prev) => (prev.isLoading ? prev : { ...prev, isLoading: true }));

    const handleMessage = (e) => {
      const { id, type, result, error } = e.data || {};
      if (id !== reqId) return;

      if (type === 'SUCCESS' && result) {
        setData({
          stats: result.stats,
          vocabulary: result.vocabulary,
          isLoading: false,
        });
      } else {
        console.warn('Worker computation error, falling back:', error);
        setData(computeSync(messages, participants));
      }
    };

    const handleError = (err) => {
      if (workerRef.current === worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore terminate error
        }
        workerRef.current = null;
      }
      if (requestIdRef.current !== reqId) return;
      console.warn('Analyzer Worker failed, falling back to main thread:', err);
      setData(computeSync(messages, participants));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    try {
      // Pack on the main thread and transfer the typed arrays: the worker gets
      // compact buffers instead of a structured clone of every message object.
      const packedStats = packStatsMessages(messages);
      const packedVocabulary = packVocabularyContents(messages);
      worker.postMessage(
        {
          id: reqId,
          type: 'ANALYZE_PACKED',
          payload: {
            stats: packedStats,
            vocabulary: packedVocabulary,
            participants: participantNamesOf(participants),
          },
        },
        [
          packedStats.timestamps.buffer,
          packedStats.senderIds.buffer,
          packedStats.bytes.buffer,
          packedStats.lens.buffer,
          packedVocabulary.bytes.buffer,
          packedVocabulary.lens.buffer,
        ],
      );
    } catch (err) {
      console.warn('Worker postMessage failed, falling back to main thread:', err);
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      setData(computeSync(messages, participants));
      return undefined;
    }

    return () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };
  }, [messages, participants]);

  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, []);

  return data;
}
