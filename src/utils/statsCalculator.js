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

export function calculateConversationStatsWasm(messages = [], participants = []) {
  if (!wasmCore.isReady) return calculateConversationStatsJs(messages, participants);
  const partNames = (Array.isArray(participants) ? participants : [])
    .map((p) => (typeof p === 'string' ? p : p?.name))
    .filter(Boolean);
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
    );
  }
  return wasmCore.calculate_conversation_stats(messages, partNames);
}

export function calculateConversationStats(messages = [], participants = []) {
  if (wasmCore.isReady) {
    try {
      return calculateConversationStatsWasm(messages, participants);
    } catch (err) {
      console.warn('WASM calculateConversationStats failed, falling back to JS:', err);
      return calculateConversationStatsJs(messages, participants);
    }
  }
  return calculateConversationStatsJs(messages, participants);
}
