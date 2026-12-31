import { collectSearchWorkerPayload, packAnalyzeMessages } from '../utils/wasmPack.js';

let sharedWorker = null;
let nextRequestId = 1;
let nextSessionId = 1;
const pendingRequests = new Map();
let searchSessionCache = null; // { messagesRef, sessionId, promise }

function teardownWorker(reason) {
  const worker = sharedWorker;
  sharedWorker = null;
  searchSessionCache = null;

  if (worker) {
    try {
      worker.terminate();
    } catch {
      // Ignore terminate error
    }
  }

  for (const [, entry] of pendingRequests) {
    entry.reject(reason instanceof Error ? reason : new Error(String(reason || 'Analyzer Worker terminated')));
  }
  pendingRequests.clear();
}

function getSharedWorker() {
  if (sharedWorker) return sharedWorker;
  if (typeof Worker === 'undefined') {
    throw new Error('Web Worker is unavailable in this environment');
  }

  const worker = new Worker(
    new URL('../workers/analyzer.worker.js', import.meta.url),
    { type: 'module' },
  );

  worker.addEventListener('message', (event) => {
    const { id, type, result, error } = event.data || {};
    const entry = pendingRequests.get(id);
    if (!entry) return;
    pendingRequests.delete(id);
    if (type === 'SUCCESS') {
      entry.resolve(result);
    } else {
      entry.reject(new Error(error || 'Analyzer Worker request failed'));
    }
  });

  worker.addEventListener('error', (event) => {
    teardownWorker(new Error(event?.message || 'Analyzer Worker crashed'));
  });

  sharedWorker = worker;
  return worker;
}

function sendWorkerRequest(type, payload, transferables = [], onSyncError = null) {
  return new Promise((resolve, reject) => {
    let id;
    try {
      const worker = getSharedWorker();
      id = nextRequestId++;
      pendingRequests.set(id, { resolve, reject });
      worker.postMessage({ id, type, payload }, transferables);
    } catch (error) {
      if (id !== undefined) pendingRequests.delete(id);
      onSyncError?.(error);
      reject(error);
    }
  });
}

export async function analyzeMessagesInWorker(messages, participants, analysisOptions = null) {
  getSharedWorker();
  const packed = packAnalyzeMessages(messages);
  return sendWorkerRequest(
    'ANALYZE_PACKED',
    {
      stats: packed.stats,
      vocabulary: packed.vocabulary,
      participants,
      analysisOptions,
    },
    packed.transferables,
  );
}

export function ensureSearchSession(messages) {
  if (searchSessionCache && searchSessionCache.messagesRef === messages && sharedWorker) {
    return searchSessionCache.promise;
  }

  let payload;
  try {
    getSharedWorker();
    payload = collectSearchWorkerPayload(messages);
  } catch (error) {
    return Promise.reject(error);
  }

  const sessionId = nextSessionId++;
  let syncFailed = false;
  const promise = sendWorkerRequest(
    'SEARCH_INIT',
    {
      sessionId,
      bytes: payload.bytes,
      lens: payload.lens,
      senderIds: payload.senderIds,
      uniqueSenders: payload.uniqueSenders,
      hasMedia: payload.hasMedia,
    },
    [
      payload.bytes.buffer,
      payload.lens.buffer,
      payload.senderIds.buffer,
      payload.hasMedia.buffer,
    ],
    () => { syncFailed = true; },
  ).catch((error) => {
    if (searchSessionCache?.sessionId === sessionId) {
      searchSessionCache = null;
    }
    throw error;
  });

  if (!syncFailed) {
    searchSessionCache = {
      messagesRef: messages,
      sessionId,
      promise,
    };
  }
  return promise;
}

export function querySearchSession(sessionId, query, options, limit = 500) {
  return sendWorkerRequest('SEARCH_QUERY', {
    sessionId,
    query,
    options,
    limit,
  });
}

export function releaseSearchSession(expectedMessages) {
  const current = searchSessionCache;
  if (!current) return;
  if (expectedMessages !== undefined && current.messagesRef !== expectedMessages) {
    return;
  }
  searchSessionCache = null;
  if (!sharedWorker) return;
  try {
    sharedWorker.postMessage({
      id: 0,
      type: 'SEARCH_FREE',
      payload: { sessionId: current.sessionId },
    });
  } catch {
    // Ignore if worker already terminated
  }
}

export function resetAnalyzerWorker() {
  teardownWorker(new Error('Analyzer Worker reset'));
}
