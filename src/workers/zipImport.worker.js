import { initWasm } from '../wasm/loader.js';
import { parseMetaZipStream } from '../utils/zipParser.js';
import { runImportStream } from '../utils/importStreamRunner.js';

const wasmInitPromise = initWasm().catch((err) => {
  console.warn('[ZIP Import Worker] WASM init failed, using JS fallback:', err);
  return false;
});

self.onmessage = async (event) => {
  const { id, type, payload } = event.data || {};
  if (type !== 'IMPORT_ZIP') {
    self.postMessage({ id, type: 'ERROR', error: `Unknown ZIP worker action: ${type}` });
    return;
  }

  try {
    await wasmInitPromise;
    const summary = await runImportStream(payload?.file, {
      parseStream: parseMetaZipStream,
      onPhase: (phase) => {
        self.postMessage({ id, type: 'PHASE', phase });
      },
      onProgress: (progress) => {
        self.postMessage({ id, type: 'PROGRESS', progress });
      },
    });
    self.postMessage({ id, type: 'SUCCESS', summary });
  } catch (error) {
    self.postMessage({
      id,
      type: 'ERROR',
      error: error?.message || 'Có lỗi khi đọc hoặc lưu tệp ZIP. Dữ liệu đã lưu trước đó vẫn được giữ nguyên.',
    });
  }
};
