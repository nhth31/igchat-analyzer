import { useEffect, useMemo, useRef, useState } from 'react';
import { calculateConversationStats } from '../utils/statsCalculator.js';
import { analyzeVocabulary } from '../utils/wordAnalysis.js';
import { analyzeMessagesInWorker } from '../services/analyzerClient.js';

export const WORKER_THRESHOLD = 3000;

const EMPTY_STATS = calculateConversationStats([], []);
const EMPTY_VOCABULARY = analyzeVocabulary([]);

function participantNamesOf(participants) {
  return (Array.isArray(participants) ? participants : [])
    .map((participant) => (typeof participant === 'string' ? participant : participant?.name))
    .filter(Boolean);
}

function computeSync(messages, participants, analysisOptions) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return {
      stats: calculateConversationStats([], participants, analysisOptions),
      vocabulary: EMPTY_VOCABULARY,
      isLoading: false,
    };
  }
  return {
    stats: calculateConversationStats(messages, participants, analysisOptions),
    vocabulary: analyzeVocabulary(messages, analysisOptions),
    isLoading: false,
  };
}

function shouldUseWorker(messages) {
  return Array.isArray(messages) && messages.length > WORKER_THRESHOLD && typeof Worker !== 'undefined';
}

export function useAnalyzerWorker(messages, participants, analysisOptions = null) {
  const analysisKey = JSON.stringify(analysisOptions || null);
  const stableAnalysisOptions = useMemo(
    () => (analysisKey === 'null' ? null : JSON.parse(analysisKey)),
    [analysisKey],
  );

  const [data, setData] = useState(() => {
    if (shouldUseWorker(messages)) {
      return {
        stats: EMPTY_STATS,
        vocabulary: EMPTY_VOCABULARY,
        isLoading: true,
      };
    }
    return computeSync(messages, participants, stableAnalysisOptions);
  });

  const requestIdRef = useRef(0);
  const initialSyncRef = useRef({
    skipped: !shouldUseWorker(messages),
    messages,
    participants,
    analysisOptions: stableAnalysisOptions,
  });

  useEffect(() => {
    const reqId = ++requestIdRef.current;

    if (!shouldUseWorker(messages)) {
      if (
        initialSyncRef.current.skipped &&
        initialSyncRef.current.messages === messages &&
        initialSyncRef.current.participants === participants &&
        initialSyncRef.current.analysisOptions === stableAnalysisOptions
      ) {
        initialSyncRef.current.skipped = false;
        return undefined;
      }
      initialSyncRef.current.skipped = false;
      setData(computeSync(messages, participants, stableAnalysisOptions));
      return undefined;
    }

    initialSyncRef.current.skipped = false;
    let cancelled = false;
    setData((prev) => (prev.isLoading ? prev : { ...prev, isLoading: true }));

    analyzeMessagesInWorker(messages, participantNamesOf(participants), stableAnalysisOptions)
      .then((result) => {
        if (cancelled || requestIdRef.current !== reqId) return;
        setData({
          stats: result.stats,
          vocabulary: result.vocabulary,
          isLoading: false,
        });
      })
      .catch((err) => {
        if (cancelled || requestIdRef.current !== reqId) return;
        console.warn('Analyzer Worker failed, falling back to main thread:', err);
        setData(computeSync(messages, participants, stableAnalysisOptions));
      });

    return () => {
      cancelled = true;
    };
  }, [messages, participants, stableAnalysisOptions]);

  return data;
}
