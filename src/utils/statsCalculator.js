import { wasmCore } from '../wasm/loader.js';
import { packStatsMessages } from './wasmPack.js';
import {
  isReactionMessageJs,
  calculateConversationStatsJs,
} from './statsCalculator.fallback.js';

export { isReactionMessageJs, calculateConversationStatsJs };

export function isReactionMessage(message) {
  if (!message || typeof message.content !== 'string') return false;
  if (wasmCore.isReady) {
    return wasmCore.is_reaction_message(message.content);
  }
  return isReactionMessageJs(message);
}

function resolveStatsWasmArgs(options) {
  if (!options || typeof options !== 'object') {
    return { initiatorResetHour: undefined, maxResponseHours: undefined, excludeReactions: undefined };
  }
  const rawReset = Number(options.initiatorResetHour);
  const rawMaxResp = Number(options.maxResponseHours);
  return {
    initiatorResetHour: Number.isFinite(rawReset) ? Math.min(23, Math.max(0, Math.round(rawReset))) : undefined,
    maxResponseHours: Number.isFinite(rawMaxResp) ? Math.min(168, Math.max(1, Math.round(rawMaxResp))) : undefined,
    excludeReactions: options.excludeReactions === undefined ? undefined : Boolean(options.excludeReactions),
  };
}

export function calculateConversationStatsWasm(messages = [], participants = [], options = {}) {
  if (!wasmCore.isReady) return calculateConversationStatsJs(messages, participants, options);
  const partNames = (Array.isArray(participants) ? participants : [])
    .map((p) => (typeof p === 'string' ? p : p?.name))
    .filter(Boolean);
  const { initiatorResetHour, maxResponseHours, excludeReactions } = resolveStatsWasmArgs(options);
  if (typeof wasmCore.calculate_conversation_stats_packed === 'function') {
    const packed = packStatsMessages(messages);
    return wasmCore.calculate_conversation_stats_packed(
      packed.timestamps,
      packed.senderIds,
      packed.uniqueSenders,
      packed.bytes,
      packed.lens,
      partNames,
      packed.tzOffsetMinutes,
      packed.hasDst,
      initiatorResetHour,
      maxResponseHours,
      excludeReactions,
    );
  }
  return wasmCore.calculate_conversation_stats(
    messages,
    partNames,
    initiatorResetHour,
    maxResponseHours,
    excludeReactions,
  );
}

export function calculateConversationStats(messages = [], participants = [], options = {}) {
  if (wasmCore.isReady) {
    try {
      return calculateConversationStatsWasm(messages, participants, options);
    } catch (err) {
      console.warn('WASM calculateConversationStats failed, falling back to JS:', err);
      return calculateConversationStatsJs(messages, participants, options);
    }
  }
  return calculateConversationStatsJs(messages, participants, options);
}
