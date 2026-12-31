import { importConversations } from '../services/db.js';
import { runImportStream } from './importStreamRunner.js';

function defaultParseStream(source, options) {
  return (async function* streamArchive() {
    const { parseMetaZipStream } = await import('./zipParser.js');
    yield* parseMetaZipStream(source, options);
  })();
}

function importViaWorker(file, { onPhase, onProgress }) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(
        new URL('../workers/zipImport.worker.js', import.meta.url),
        { type: 'module' },
      );
    } catch (error) {
      reject(Object.assign(new Error('WORKER_UNAVAILABLE'), { cause: error }));
      return;
    }

    const requestId = 1;
    let settled = false;

    const cleanup = () => {
      try {
        worker.terminate();
      } catch {
        // Ignore terminate error
      }
    };

    worker.addEventListener('message', (event) => {
      const { id, type, phase, progress, summary, error } = event.data || {};
      if (id !== requestId || settled) return;
      if (type === 'PHASE') {
        onPhase?.(phase);
      } else if (type === 'PROGRESS') {
        onProgress?.(progress);
      } else if (type === 'SUCCESS') {
        settled = true;
        cleanup();
        resolve(summary);
      } else if (type === 'ERROR') {
        settled = true;
        cleanup();
        reject(new Error(error || 'Có lỗi khi đọc hoặc lưu tệp ZIP.'));
      }
    });

    worker.addEventListener('error', (event) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(Object.assign(new Error('WORKER_UNAVAILABLE'), { cause: event }));
    });

    try {
      onPhase?.('reading');
      worker.postMessage({ id: requestId, type: 'IMPORT_ZIP', payload: { file } });
    } catch (error) {
      settled = true;
      cleanup();
      reject(Object.assign(new Error('WORKER_UNAVAILABLE'), { cause: error }));
    }
  });
}

export async function importMetaZip(file, dependencies = {}) {
  if (!file || !/\.zip$/i.test(String(file.name || ''))) {
    throw new Error('Vui lòng chọn tệp ZIP được xuất từ Meta (.zip).');
  }

  const onPhase = dependencies.onPhase || (() => {});
  const onProgress = dependencies.onProgress || (() => {});

  // Injected batch parser/persister: kept for callers (and tests) that want to
  // bypass the streaming pipeline with their own parse/persist implementation.
  if (typeof dependencies.parse === 'function' || typeof dependencies.persist === 'function') {
    const parse = dependencies.parse || (async (source) => {
      const { parseMetaZip } = await import('./zipParser.js');
      return parseMetaZip(source);
    });
    const persist = dependencies.persist || importConversations;

    onPhase('reading');
    const parsed = await parse(file);
    onPhase('saving');
    const summary = await persist(parsed);
    onPhase('done');
    return summary;
  }

  const canUseWorker = (
    dependencies.useWorker !== false
    && typeof dependencies.parseStream !== 'function'
    && typeof dependencies.openSession !== 'function'
    && typeof window !== 'undefined'
    && typeof Worker !== 'undefined'
  );

  let workerFellBack = false;
  if (canUseWorker) {
    try {
      return await importViaWorker(file, { onPhase, onProgress });
    } catch (error) {
      if (error?.message !== 'WORKER_UNAVAILABLE') {
        throw error;
      }
      workerFellBack = true;
      console.warn('ZIP Import Worker unavailable, falling back to main thread:', error.cause);
    }
  }

  const summary = await runImportStream(file, {
    ...dependencies,
    parseStream: dependencies.parseStream || defaultParseStream,
    onPhase,
    onProgress,
  });
  // A worker crash may have committed writes before main-thread retry saw duplicates.
  return workerFellBack ? { ...summary, touchedConversationIds: null } : summary;
}
