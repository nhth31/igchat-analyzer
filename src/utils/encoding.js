import { wasmCore } from '../wasm/loader.js';

const HAS_MOJIBAKE_RANGE = /[\u00c2-\u00f4]/;
const UTF8_AS_LATIN1 = /(?:[\u00c2-\u00df][\u0080-\u00bf]|\u00e0[\u00a0-\u00bf][\u0080-\u00bf]|[\u00e1-\u00ec\u00ee-\u00ef][\u0080-\u00bf]{2}|\u00ed[\u0080-\u009f][\u0080-\u00bf]|\u00f0[\u0090-\u00bf][\u0080-\u00bf]{2}|[\u00f1-\u00f3][\u0080-\u00bf]{3}|\u00f4[\u0080-\u008f][\u0080-\u00bf]{2})/gu;

function decodeByteSequence(sequence) {
  try {
    return decodeURIComponent(escape(sequence));
  } catch {
    try {
      const bytes = Uint8Array.from(sequence, (character) => character.charCodeAt(0) & 0xff);
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return sequence;
    }
  }
}

export function fixEncodingJs(value) {
  if (typeof value !== 'string' || !value) return '';
  if (!HAS_MOJIBAKE_RANGE.test(value)) return value;
  return value.replace(UTF8_AS_LATIN1, decodeByteSequence);
}

export function fixEncodingWasm(value) {
  if (typeof value !== 'string' || !value) return '';
  return wasmCore.fix_encoding(value);
}

export function fixEncoding(value) {
  if (typeof value !== 'string' || !value) return '';
  if (!HAS_MOJIBAKE_RANGE.test(value)) return value;
  if (wasmCore.isReady && value.length > 256) {
    return wasmCore.fix_encoding(value);
  }
  return value.replace(UTF8_AS_LATIN1, decodeByteSequence);
}
