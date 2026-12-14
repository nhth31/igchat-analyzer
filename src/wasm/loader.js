import init, {
  initSync,
  fix_encoding,
  fix_encoding_batch,
  is_system_message_text,
  analyze_vocabulary,
  analyze_vocabulary_packed,
  is_reaction_message,
  calculate_conversation_stats,
  calculate_conversation_stats_packed,
  search_transcript_indices,
  TranscriptSearchEngine,
} from './pkg/igchat_core_wasm.js';

let ready = false;
let initPromise = null;

export async function initWasm() {
  if (ready) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
        // Node.js environment
        const nodeFs = 'node:fs';
        const fs = await import(/* @vite-ignore */ nodeFs);
        const wasmPath = new URL('./pkg/igchat_core_wasm_bg.wasm', import.meta.url);
        const buffer = fs.readFileSync(wasmPath);
        initSync({ module: buffer });
      } else {
        // Browser / Web Worker environment
        const wasmUrl = new URL('./pkg/igchat_core_wasm_bg.wasm', import.meta.url);
        await init({ module_or_path: wasmUrl });
      }
      ready = true;
      return true;
    } catch (err) {
      console.warn('WASM initialization failed, falling back to JS:', err);
      ready = false;
      return false;
    }
  })();

  return initPromise;
}

// In Node.js, trigger async init without top-level await
if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
  initWasm().catch(() => {});
}

export function isWasmReady() {
  return ready;
}

export const wasmCore = {
  get isReady() {
    return ready;
  },
  fix_encoding,
  fix_encoding_batch,
  is_system_message_text,
  analyze_vocabulary,
  analyze_vocabulary_packed,
  is_reaction_message,
  calculate_conversation_stats,
  calculate_conversation_stats_packed,
  search_transcript_indices,
  TranscriptSearchEngine,
};
