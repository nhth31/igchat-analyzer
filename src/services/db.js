export const DB_NAME = 'IgChatAnalyzerDB';
export const DB_VERSION = 2;
const BATCH_SIZE = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MEDIA_FIELDS = ['photos', 'videos', 'audio_files', 'files'];

let dbPromise = null;

function createIndex(store, name, keyPath, options = { unique: false }) {
  if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, options);
}

function hashFingerprint(value) {
  let fnv = 0x811c9dc5;
  let djb = 5381;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    fnv ^= code;
    fnv = Math.imul(fnv, 0x01000193);
    djb = Math.imul(djb, 33) ^ code;
  }
  return `${(fnv >>> 0).toString(16).padStart(8, '0')}${(djb >>> 0).toString(16).padStart(8, '0')}`;
}

function mediaFingerprint(list) {
  if (!Array.isArray(list)) return '';
  const parts = [];
  for (const item of list) {
    const uri = typeof item === 'string' ? item : item?.uri;
    if (typeof uri !== 'string' || !uri) continue;
    parts.push(uri.replaceAll('\\', '/').split('/').at(-1));
  }
  return parts.join('|');
}

/**
 * Stable message identity: conversation + timestamp + sender + a hash of the
 * immutable payload. The hash includes the full message text (not a 30-char
 * prefix) so two distinct messages sent in the same millisecond are kept
 * apart. Mutable fields such as reactions are deliberately excluded so that a
 * later reaction on an old message does not create a duplicate on re-import.
 */
export function generateMessageKey(conversationId, message) {
  const timestamp = Number(message?.timestamp_ms) || 0;
  const sender = typeof message?.sender_name === 'string' ? message.sender_name.trim() || 'unknown' : 'unknown';
  const fingerprint = [
    typeof message?.content === 'string' ? message.content : '',
    mediaFingerprint(message?.photos),
    mediaFingerprint(message?.videos),
    mediaFingerprint(message?.audio_files),
    mediaFingerprint(message?.files),
    typeof message?.share?.link === 'string' ? message.share.link : '',
    message?.call_duration != null ? String(message.call_duration) : '',
  ].join('\u0000');
  return `${conversationId}_${timestamp}_${sender}_${hashFingerprint(fingerprint)}`;
}

function migrateMessageKeys(messagesStore) {
  const cursorRequest = messagesStore.openCursor();
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    const record = cursor.value;
    const nextId = generateMessageKey(record?.conversationId, record);
    if (nextId !== record?.id) {
      // Delete the legacy row first; re-insert under the stable key. Revisits
      // of migrated rows are harmless because the key is idempotent.
      cursor.delete();
      messagesStore.put({ ...record, id: nextId });
    }
    cursor.continue();
  };
}

function openDatabase() {
  const pending = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const transaction = request.transaction;
      const conversations = db.objectStoreNames.contains('conversations')
        ? transaction.objectStore('conversations')
        : db.createObjectStore('conversations', { keyPath: 'id' });
      createIndex(conversations, 'lastTimestamp', 'lastTimestamp');
      createIndex(conversations, 'lastSyncedAt', 'lastSyncedAt');
      createIndex(conversations, 'messageCount', 'messageCount');

      const messages = db.objectStoreNames.contains('messages')
        ? transaction.objectStore('messages')
        : db.createObjectStore('messages', { keyPath: 'id' });
      createIndex(messages, 'conversationId', 'conversationId');
      createIndex(messages, 'timestamp_ms', 'timestamp_ms');
      createIndex(messages, 'conv_time', ['conversationId', 'timestamp_ms']);

      const media = db.objectStoreNames.contains('media')
        ? transaction.objectStore('media')
        : db.createObjectStore('media', { keyPath: 'id' });
      createIndex(media, 'conversationId', 'conversationId');

      if (event.oldVersion >= 1 && event.oldVersion < 2) {
        migrateMessageKeys(messages);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        if (dbPromise === guarded) dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('Không mở được cơ sở dữ liệu cục bộ.'));
    request.onblocked = () => reject(new Error('Cơ sở dữ liệu đang bị chặn bởi một tab khác.'));
  });

  const guarded = pending.catch((error) => {
    if (dbPromise === guarded) dbPromise = null;
    throw error;
  });

  dbPromise = guarded;
  return guarded;
}

export function openDB() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('IndexedDB không khả dụng trong trình duyệt này.'));
  return dbPromise || openDatabase();
}

/** Closes the shared connection (used when deleting the database). */
export function closeDB() {
  const pending = dbPromise;
  dbPromise = null;
  if (!pending) return Promise.resolve();
  return pending.then((db) => db.close()).catch(() => {});
}

function runTransactionOnDb(db, storeNames, mode, schedule) {
  return new Promise((resolve, reject) => {
    let transaction;
    let result;
    let failure;
    try {
      transaction = db.transaction(storeNames, mode);
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure || transaction.error || new Error('Giao dịch IndexedDB đã bị hủy.'));
      transaction.onerror = () => {
        if (!failure) failure = transaction.error || new Error('Giao dịch IndexedDB không thành công.');
      };
      const abortWith = (error) => {
        failure = error;
        try {
          transaction?.abort();
        } catch {
          // Transaction may already be inactive or aborted
        }
      };
      result = schedule(transaction, abortWith);
    } catch (error) {
      failure = error;
      try {
        transaction?.abort();
      } catch {
        // Transaction may already be inactive or aborted
      }
      reject(error);
    }
  });
}

function runTransaction(storeNames, mode, schedule) {
  return openDB().then((db) => runTransactionOnDb(db, storeNames, mode, schedule));
}

function splitBatches(values, size = BATCH_SIZE) {
  const batches = [];
  for (let index = 0; index < values.length; index += size) batches.push(values.slice(index, index + size));
  return batches;
}

function mediaId(conversationId, path) {
  return `${conversationId}_${path}`;
}

async function loadExistingKeys(db, storeName, indexName, keyOrRange) {
  let keys = [];
  await runTransactionOnDb(db, storeName, 'readonly', (transaction) => {
    const request = transaction.objectStore(storeName).index(indexName).getAllKeys(keyOrRange);
    request.onsuccess = () => {
      keys = request.result || [];
    };
  });
  return new Set(keys);
}

function safePut(transaction, store, record, abortWith) {
  try {
    store.put(record);
    return true;
  } catch (error) {
    abortWith(error);
    return false;
  }
}

function scheduleConversationMetadataUpdate(transaction, conversation, trackedConversations, transactionCounts, addedCount = null, abortWith = null) {
  const store = transaction.objectStore('conversations');
  const messagesStore = transaction.objectStore('messages');
  const request = store.get(conversation.id);
  const useDeltaCount = addedCount !== null && trackedConversations.has(conversation.id);
  const countRequest = useDeltaCount
    ? null
    : messagesStore.index('conversationId').count(IDBKeyRange.only(conversation.id));
  const latestRequest = messagesStore.index('conv_time').openKeyCursor(
    IDBKeyRange.bound([conversation.id, Number.MIN_SAFE_INTEGER], [conversation.id, Number.MAX_SAFE_INTEGER]),
    'prev',
  );

  let existing;
  let existingDone = false;
  let storedMessageCount = 0;
  let countDone = useDeltaCount;
  let latestTimestamp = null;
  let latestDone = false;

  const finalize = () => {
    if (!existingDone || !countDone || !latestDone) return;
    const messageCount = useDeltaCount ? (Number(existing?.messageCount) || 0) + addedCount : storedMessageCount;
    const { messages: _messages, ...metadata } = conversation;
    const record = {
      ...existing,
      ...metadata,
      title: resolveTitle(existing, conversation),
      participants: mergeParticipants(existing?.participants, conversation.participants),
      messageCount,
      lastTimestamp: messageCount > 0 ? latestTimestamp : null,
      lastSyncedAt: conversation.lastSyncedAt ?? existing?.lastSyncedAt ?? null,
    };
    if (!safePut(transaction, store, record, abortWith)) return;
    if (!trackedConversations.has(conversation.id)) {
      if (existing) transactionCounts.conversationsUpdated += 1;
      else transactionCounts.conversationsImported += 1;
    }
  };

  request.onsuccess = () => {
    existing = request.result;
    existingDone = true;
    finalize();
  };
  if (countRequest) {
    countRequest.onsuccess = () => {
      storedMessageCount = Number(countRequest.result) || 0;
      countDone = true;
      finalize();
    };
  }
  latestRequest.onsuccess = () => {
    const cursor = latestRequest.result;
    latestTimestamp = cursor ? cursor.key[1] : null;
    latestDone = true;
    finalize();
  };
}

function getMediaItemUri(item) {
  return typeof item === 'string' ? item : item?.uri;
}

function getMediaBaseName(uri) {
  return typeof uri === 'string' ? uri.replaceAll('\\', '/').split('/').at(-1) : '';
}

function hasExplicitReactions(message) {
  return Boolean(message && Object.hasOwn(message, 'reactions') && Array.isArray(message.reactions));
}

function hasStickerReactions(reactions) {
  return Array.isArray(reactions) && reactions.some((item) => typeof item?.sticker_reaction?.uri === 'string' && item.sticker_reaction.uri);
}

function reactionsEqual(left, right) {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    if (a === b) continue;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (
      a.reaction !== b.reaction
      || a.actor !== b.actor
      || a.timestamp !== b.timestamp
      || a.sticker_reaction?.uri !== b.sticker_reaction?.uri
    ) {
      return false;
    }
  }
  return true;
}

function ensurePendingState(pendingMediaUpgrades, conversationId) {
  let state = pendingMediaUpgrades.get(conversationId);
  if (!state) {
    state = { entries: new Map(), byUri: new Map(), lastReactions: new Map() };
    pendingMediaUpgrades.set(conversationId, state);
  }
  return state;
}

function addMediaCandidate(pendingMediaUpgrades, conversationId, messageId, fieldKey, index, uri) {
  if (typeof uri !== 'string' || !uri) return;
  const state = ensurePendingState(pendingMediaUpgrades, conversationId);
  let entry = state.entries.get(messageId);
  if (!entry) {
    entry = new Map();
    state.entries.set(messageId, entry);
  }
  let slotMap = entry.get(fieldKey);
  if (!slotMap) {
    slotMap = new Map();
    entry.set(fieldKey, slotMap);
  }
  let candidates = slotMap.get(index);
  if (!candidates) {
    candidates = [];
    slotMap.set(index, candidates);
  }
  const existingIdx = candidates.indexOf(uri);
  if (existingIdx >= 0) candidates.splice(existingIdx, 1);
  candidates.push(uri);

  let msgSet = state.byUri.get(uri);
  if (!msgSet) {
    msgSet = new Set();
    state.byUri.set(uri, msgSet);
  }
  msgSet.add(messageId);
}

function queueMessageMediaCandidates(pendingMediaUpgrades, conversationId, messageId, message) {
  for (const field of MEDIA_FIELDS) {
    const list = message?.[field];
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i += 1) {
      addMediaCandidate(pendingMediaUpgrades, conversationId, messageId, field, i, getMediaItemUri(list[i]));
    }
  }
  if (Array.isArray(message?.reactions)) {
    for (let i = 0; i < message.reactions.length; i += 1) {
      addMediaCandidate(
        pendingMediaUpgrades,
        conversationId,
        messageId,
        'sticker',
        i,
        message.reactions[i]?.sticker_reaction?.uri,
      );
    }
  }
}

function findMatchingStickerMatch(existingReactions, incomingReaction, index) {
  if (!Array.isArray(existingReactions)) return null;
  const incomingUri = incomingReaction?.sticker_reaction?.uri;
  if (typeof incomingUri !== 'string' || !incomingUri) return null;
  const targetBase = getMediaBaseName(incomingUri);
  const atSameIndex = existingReactions[index];
  if (
    atSameIndex?.sticker_reaction?.uri
    && atSameIndex.actor === incomingReaction.actor
    && atSameIndex.timestamp === incomingReaction.timestamp
    && getMediaBaseName(atSameIndex.sticker_reaction.uri) === targetBase
  ) {
    return { index, uri: atSameIndex.sticker_reaction.uri };
  }
  for (let i = 0; i < existingReactions.length; i += 1) {
    const candidate = existingReactions[i];
    const uri = candidate?.sticker_reaction?.uri;
    if (
      typeof uri === 'string'
      && uri
      && candidate.actor === incomingReaction.actor
      && candidate.timestamp === incomingReaction.timestamp
      && getMediaBaseName(uri) === targetBase
    ) {
      return { index: i, uri };
    }
  }
  return null;
}

function rebuildStickerSlots(pendingMediaUpgrades, conversationId, messageId, prevReactions, nextReactions) {
  const state = pendingMediaUpgrades.get(conversationId);
  const entry = state?.entries.get(messageId);
  const oldSlotMap = entry?.get('sticker');
  const matches = nextReactions.map((item, i) => ({
    index: i,
    match: findMatchingStickerMatch(prevReactions, item, i),
  }));
  const matchedOldSlots = matches.map((m) => (m.match ? Boolean(oldSlotMap?.has(m.match.index)) : false));

  if (oldSlotMap) {
    const removedUris = new Set();
    const newSlotMap = new Map();
    for (let i = 0; i < matches.length; i += 1) {
      const { match } = matches[i];
      if (match && oldSlotMap.has(match.index)) {
        newSlotMap.set(i, [...oldSlotMap.get(match.index)]);
      }
    }
    for (const candidates of oldSlotMap.values()) {
      for (const uri of candidates) removedUris.add(uri);
    }
    if (newSlotMap.size > 0) entry.set('sticker', newSlotMap);
    else entry.delete('sticker');

    for (const uri of removedUris) {
      const msgSet = state.byUri.get(uri);
      if (!msgSet) continue;
      let stillUsed = false;
      for (const otherSlotMap of entry.values()) {
        for (const otherCandidates of otherSlotMap.values()) {
          if (otherCandidates.includes(uri)) {
            stillUsed = true;
            break;
          }
        }
        if (stillUsed) break;
      }
      if (!stillUsed) {
        msgSet.delete(messageId);
        if (msgSet.size === 0) state.byUri.delete(uri);
      }
    }
    if (entry.size === 0) state.entries.delete(messageId);
  }

  return matches.map((item, i) => ({
    match: item.match,
    hadOldSlot: matchedOldSlots[i],
  }));
}

function hasPendingMediaSlot(pendingMediaUpgrades, conversationId, messageId, fieldKey, index) {
  return Boolean(pendingMediaUpgrades.get(conversationId)?.entries.get(messageId)?.get(fieldKey)?.has(index));
}

function mergePendingDuplicate(target, incoming, pendingMediaUpgrades, conversationId, messageId) {
  if (hasExplicitReactions(incoming)) {
    const prevReactions = Array.isArray(target.reactions) ? target.reactions : null;
    const matchInfo = rebuildStickerSlots(pendingMediaUpgrades, conversationId, messageId, prevReactions, incoming.reactions);
    target.reactions = incoming.reactions.map((item, i) => {
      const { match, hadOldSlot } = matchInfo[i];
      const incomingStickerUri = item?.sticker_reaction?.uri;
      if (match && incomingStickerUri) {
        if (match.uri !== incomingStickerUri || hadOldSlot) {
          if (match.uri !== incomingStickerUri && !hadOldSlot) {
            addMediaCandidate(pendingMediaUpgrades, conversationId, messageId, 'sticker', i, match.uri);
          }
          addMediaCandidate(pendingMediaUpgrades, conversationId, messageId, 'sticker', i, incomingStickerUri);
          return { ...item, sticker_reaction: { ...item.sticker_reaction, uri: match.uri } };
        }
      }
      return item;
    });
  }
  for (const field of MEDIA_FIELDS) {
    const incomingList = incoming?.[field];
    if (!Array.isArray(incomingList) || incomingList.length === 0) continue;
    if (!Array.isArray(target[field]) || target[field].length === 0) {
      target[field] = [...incomingList];
      continue;
    }
    const nextList = [...target[field]];
    for (let i = 0; i < incomingList.length; i += 1) {
      const existingUri = getMediaItemUri(nextList[i]);
      const incomingUri = getMediaItemUri(incomingList[i]);
      if (!existingUri && incomingUri) {
        nextList[i] = incomingList[i];
      } else if (existingUri && incomingUri) {
        const hasSlot = hasPendingMediaSlot(pendingMediaUpgrades, conversationId, messageId, field, i);
        if (existingUri !== incomingUri || hasSlot) {
          if (existingUri !== incomingUri && !hasSlot) {
            addMediaCandidate(pendingMediaUpgrades, conversationId, messageId, field, i, existingUri);
          }
          addMediaCandidate(pendingMediaUpgrades, conversationId, messageId, field, i, incomingUri);
        }
      }
    }
    target[field] = nextList;
  }
}

function persistMessageBatch(db, conversation, messages, existingKeys, trackedConversations, pendingMediaUpgrades, summary, markTouched) {
  const conversationId = conversation.id;
  const pendingById = new Map();
  const reactionUpdates = new Map();
  let duplicates = 0;

  for (const message of messages) {
    const id = generateMessageKey(conversationId, message);
    if (pendingById.has(id)) {
      duplicates += 1;
      mergePendingDuplicate(pendingById.get(id), message, pendingMediaUpgrades, conversationId, id);
      continue;
    }
    if (existingKeys.has(id)) {
      duplicates += 1;
      if (hasExplicitReactions(message)) {
        const existingState = pendingMediaUpgrades.get(conversationId);
        const prevReactions = existingState?.lastReactions.get(id);
        if (prevReactions || message.reactions.length === 0) {
          rebuildStickerSlots(pendingMediaUpgrades, conversationId, id, prevReactions, message.reactions);
        }
        if (hasStickerReactions(message.reactions)) {
          ensurePendingState(pendingMediaUpgrades, conversationId).lastReactions.set(id, message.reactions);
        } else {
          existingState?.lastReactions.delete(id);
        }
        reactionUpdates.set(id, message.reactions);
      }
      queueMessageMediaCandidates(pendingMediaUpgrades, conversationId, id, message);
      continue;
    }
    pendingById.set(id, { ...message, id, conversationId });
  }

  if (pendingById.size === 0 && reactionUpdates.size === 0) {
    summary.duplicates += duplicates;
    return Promise.resolve();
  }

  const stores = reactionUpdates.size > 0 ? ['messages', 'conversations', 'media'] : ['messages', 'conversations'];
  const transactionCounts = { conversationsImported: 0, conversationsUpdated: 0 };
  const committed = { inserted: pendingById.size, reactionsUpdated: 0 };
  return runTransactionOnDb(db, stores, 'readwrite', (transaction, abortWith) => {
    const store = transaction.objectStore('messages');
    const mediaStore = reactionUpdates.size > 0 ? transaction.objectStore('media') : null;
    for (const record of pendingById.values()) {
      store.put(record);
    }
    for (const [id, reactions] of reactionUpdates) {
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (!existing) return;
        const stickerChecks = [];
        for (let i = 0; i < reactions.length; i += 1) {
          const existingUri = findMatchingStickerMatch(existing.reactions, reactions[i], i)?.uri;
          const incomingUri = reactions[i]?.sticker_reaction?.uri;
          if (existingUri && incomingUri && existingUri !== incomingUri) {
            stickerChecks.push({ index: i, existingUri, incomingUri });
          }
        }
        const commitReactions = (resolvedReactions) => {
          if (reactionsEqual(existing.reactions, resolvedReactions)) return;
          if (safePut(transaction, store, { ...existing, reactions: resolvedReactions }, abortWith)) {
            committed.reactionsUpdated += 1;
          }
        };
        if (stickerChecks.length === 0) {
          commitReactions(reactions);
          return;
        }
        const resolved = reactions.map((item) => (item && typeof item === 'object' ? { ...item } : item));
        let remaining = stickerChecks.length;
        for (const check of stickerChecks) {
          const keyReq = mediaStore.getKey(mediaId(conversationId, check.incomingUri));
          keyReq.onsuccess = () => {
            if (keyReq.result === undefined) {
              resolved[check.index] = {
                ...resolved[check.index],
                sticker_reaction: {
                  ...resolved[check.index].sticker_reaction,
                  uri: check.existingUri,
                },
              };
            }
            remaining -= 1;
            if (remaining === 0) commitReactions(resolved);
          };
        }
      };
    }
    scheduleConversationMetadataUpdate(transaction, conversation, trackedConversations, transactionCounts, pendingById.size, abortWith);
    return committed;
  }).then((result) => {
    const state = pendingMediaUpgrades.get(conversationId);
    for (const [key, record] of pendingById) {
      existingKeys.add(key);
      if (state?.entries.get(key)?.has('sticker') && hasStickerReactions(record.reactions)) {
        state.lastReactions.set(key, record.reactions);
      }
    }
    trackedConversations.add(conversationId);
    if (result.inserted > 0 || result.reactionsUpdated > 0) {
      markTouched(conversationId);
    }
    summary.messagesImported += result.inserted;
    summary.duplicates += duplicates;
    summary.conversationsImported += transactionCounts.conversationsImported;
    summary.conversationsUpdated += transactionCounts.conversationsUpdated;
  });
}

function applyMediaSlotChoices(existing, slots, slotResults) {
  let next = null;
  const clonedFields = new Set();
  for (let s = 0; s < slots.length; s += 1) {
    const { fieldKey, index, candidates, currentUri } = slots[s];
    const found = slotResults[s];
    let chosen = null;
    for (let c = candidates.length - 1; c >= 0; c -= 1) {
      if (found[c]) {
        chosen = candidates[c];
        break;
      }
    }
    if (!chosen || chosen === currentUri) continue;
    if (!next) next = { ...existing };
    if (fieldKey === 'sticker') {
      if (!clonedFields.has('reactions')) {
        next.reactions = [...existing.reactions];
        clonedFields.add('reactions');
      }
      const prevReaction = next.reactions[index];
      next.reactions[index] = {
        ...prevReaction,
        sticker_reaction: { ...prevReaction.sticker_reaction, uri: chosen },
      };
    } else {
      if (!clonedFields.has(fieldKey)) {
        next[fieldKey] = [...existing[fieldKey]];
        clonedFields.add(fieldKey);
      }
      const prevItem = next[fieldKey][index];
      next[fieldKey][index] = typeof prevItem === 'string'
        ? chosen
        : { ...prevItem, uri: chosen };
    }
  }
  return next;
}

async function reconcileMediaUpgrades(db, conversationId, state, targetUris, existingMediaKeys) {
  if (!state || state.entries.size === 0 || existingMediaKeys.size === 0) return false;
  let candidateIds;
  if (targetUris !== null) {
    candidateIds = new Set();
    for (const uri of targetUris) {
      const ids = state.byUri.get(uri);
      if (!ids) continue;
      for (const id of ids) candidateIds.add(id);
    }
    if (candidateIds.size === 0) return false;
  } else {
    candidateIds = state.entries.keys();
  }

  const targetIds = [];
  for (const id of candidateIds) {
    const entry = state.entries.get(id);
    if (!entry) continue;
    let hasExisting = false;
    for (const slotMap of entry.values()) {
      for (const candidates of slotMap.values()) {
        if (targetUris !== null && !candidates.some((uri) => targetUris.has(uri))) continue;
        if (candidates.some((uri) => existingMediaKeys.has(mediaId(conversationId, uri)))) {
          hasExisting = true;
          break;
        }
      }
      if (hasExisting) break;
    }
    if (hasExisting) targetIds.push(id);
  }
  if (targetIds.length === 0) return false;

  const updates = [];
  await runTransactionOnDb(db, 'messages', 'readonly', (transaction) => {
    const messagesStore = transaction.objectStore('messages');
    for (const id of targetIds) {
      const entry = state.entries.get(id);
      if (!entry) continue;
      const getReq = messagesStore.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (!existing) return;
        const slots = [];
        for (const [fieldKey, slotMap] of entry.entries()) {
          for (const [index, candidates] of slotMap.entries()) {
            if (targetUris !== null && !candidates.some((uri) => targetUris.has(uri))) continue;
            if (fieldKey === 'sticker') {
              if (!existing.reactions?.[index]?.sticker_reaction) continue;
            } else if (!Array.isArray(existing[fieldKey]) || index >= existing[fieldKey].length) {
              continue;
            }
            const currentUri = fieldKey === 'sticker'
              ? existing.reactions[index].sticker_reaction.uri
              : getMediaItemUri(existing[fieldKey][index]);
            slots.push({ fieldKey, index, candidates, currentUri });
          }
        }
        if (slots.length === 0) return;

        const slotResults = slots.map((slot) =>
          slot.candidates.map((uri) => existingMediaKeys.has(mediaId(conversationId, uri))),
        );
        const next = applyMediaSlotChoices(existing, slots, slotResults);
        if (next) updates.push(next);
      };
    }
  });

  if (updates.length === 0) return false;

  await runTransactionOnDb(db, 'messages', 'readwrite', (transaction, abortWith) => {
    const messagesStore = transaction.objectStore('messages');
    for (const record of updates) {
      if (!safePut(transaction, messagesStore, record, abortWith)) return;
    }
  });
  return true;
}

function persistMediaBatch(db, mediaRecords, existingKeys, summary, markTouched) {
  const records = [];
  const batchKeys = [];
  const batchPaths = [];
  const batchConvIds = new Set();
  const seenInBatch = new Set();

  for (const item of mediaRecords) {
    const id = mediaId(item.conversationId, item.path);
    if (seenInBatch.has(id) || existingKeys.has(id)) continue;
    seenInBatch.add(id);
    batchKeys.push(id);
    batchPaths.push(item.path);
    batchConvIds.add(item.conversationId);
    records.push({ ...item, id });
  }

  if (records.length === 0) return Promise.resolve([]);

  return runTransactionOnDb(db, 'media', 'readwrite', (transaction) => {
    const store = transaction.objectStore('media');
    for (const record of records) {
      store.put(record);
    }
    return records.length;
  }).then((committedCount) => {
    for (const key of batchKeys) existingKeys.add(key);
    for (const cid of batchConvIds) markTouched(cid);
    summary.mediaImported += committedCount;
    return batchPaths;
  });
}

function mergeParticipants(existingList, incomingList) {
  const seen = new Set();
  const merged = [];
  for (const list of [existingList, incomingList]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const rawName = typeof item === 'string' ? item : item?.name;
      const name = typeof rawName === 'string' ? rawName.trim() : '';
      if (!name || seen.has(name)) continue;
      seen.add(name);
      merged.push({ name });
    }
  }
  return merged;
}

function resolveTitle(existing, incoming) {
  if (incoming?.title != null && typeof incoming.title !== 'string') {
    return incoming.title;
  }
  const incomingTitle = typeof incoming?.title === 'string' ? incoming.title.trim() : '';
  const incomingFolder = typeof incoming?.folderName === 'string' ? incoming.folderName.trim() : '';
  const existingTitle = typeof existing?.title === 'string' ? existing.title.trim() : '';

  if (incomingTitle && (!incomingFolder || incomingTitle !== incomingFolder)) {
    return incomingTitle;
  }
  if (existingTitle) {
    return existingTitle;
  }
  return incomingTitle || incomingFolder || incoming?.id || '';
}

function persistConversation(db, conversation, trackedConversations, summary) {
  const transactionCounts = { conversationsImported: 0, conversationsUpdated: 0 };
  return runTransactionOnDb(db, ['conversations', 'messages'], 'readwrite', (transaction, abortWith) => {
    scheduleConversationMetadataUpdate(transaction, conversation, trackedConversations, transactionCounts, null, abortWith);
    return transactionCounts;
  }).then((committedCounts) => {
    trackedConversations.add(conversation.id);
    summary.conversationsImported += committedCounts.conversationsImported;
    summary.conversationsUpdated += committedCounts.conversationsUpdated;
  });
}

export function createImportSummary(seedErrors = []) {
  return {
    conversationsImported: 0,
    conversationsUpdated: 0,
    messagesImported: 0,
    mediaImported: 0,
    duplicates: 0,
    failed: 0,
    errors: [...(Array.isArray(seedErrors) ? seedErrors : [])],
    touchedConversationIds: [],
  };
}

function storageFailure(conversation, error) {
  return {
    path: conversation?.sourcePath || conversation?.folderName || conversation?.id || '',
    category: 'storage',
    conversationId: conversation?.id,
    message: error?.name === 'QuotaExceededError'
      ? 'Không đủ dung lượng trình duyệt để lưu cuộc trò chuyện này.'
      : 'Không thể lưu cuộc trò chuyện vào IndexedDB.',
  };
}

/**
 * Opens a long-lived import session so a streamed archive can persist one
 * conversation (and one media batch) at a time without reopening IndexedDB or
 * re-reading existing keys per batch. Call `close()` when done.
 */
export async function openImportSession(seedErrors = []) {
  const summary = createImportSummary(seedErrors);
  const db = await openDB();
  const messageKeys = new Map();
  const mediaKeys = new Map();
  const trackedConversations = new Set();
  const pendingMediaUpgrades = new Map();
  const touchedSet = new Set();

  const markTouched = (id) => {
    if (!id || touchedSet.has(id)) return;
    touchedSet.add(id);
    summary.touchedConversationIds.push(id);
  };

  const releaseConversation = (conversationId) => {
    if (!conversationId) return;
    messageKeys.delete(conversationId);
    mediaKeys.delete(conversationId);
    pendingMediaUpgrades.delete(conversationId);
  };

  return {
    summary,
    releaseConversation,

    async addMessages(conversation) {
      const messageList = conversation?.messages || [];
      if (messageList.length === 0) return;

      let existingKeys = messageKeys.get(conversation.id);
      if (!existingKeys) {
        existingKeys = await loadExistingKeys(db, 'messages', 'conversationId', conversation.id);
        messageKeys.set(conversation.id, existingKeys);
      }

      for (const batch of splitBatches(messageList)) {
        await persistMessageBatch(db, conversation, batch, existingKeys, trackedConversations, pendingMediaUpgrades, summary, markTouched);
      }
    },

    async addMedia(conversationId, mediaList) {
      if (!Array.isArray(mediaList) || mediaList.length === 0) return;

      let existingKeys = mediaKeys.get(conversationId);
      if (!existingKeys) {
        existingKeys = await loadExistingKeys(db, 'media', 'conversationId', conversationId);
        mediaKeys.set(conversationId, existingKeys);
      }

      const committedUris = new Set();
      for (const batch of splitBatches(mediaList)) {
        const paths = await persistMediaBatch(db, batch, existingKeys, summary, markTouched);
        for (const path of paths) committedUris.add(path);
      }
      const pending = pendingMediaUpgrades.get(conversationId);
      if (pending?.entries.size && committedUris.size > 0) {
        if (await reconcileMediaUpgrades(db, conversationId, pending, committedUris, existingKeys)) {
          markTouched(conversationId);
        }
      }
    },

    async saveConversation(conversation) {
      try {
        const pending = pendingMediaUpgrades.get(conversation.id);
        if (pending?.entries.size) {
          let existingKeys = mediaKeys.get(conversation.id);
          if (!existingKeys) {
            existingKeys = await loadExistingKeys(db, 'media', 'conversationId', conversation.id);
            mediaKeys.set(conversation.id, existingKeys);
          }
          if (await reconcileMediaUpgrades(db, conversation.id, pending, null, existingKeys)) {
            markTouched(conversation.id);
          }
        }
        await persistConversation(db, conversation, trackedConversations, summary);
      } finally {
        releaseConversation(conversation?.id);
      }
    },

    recordFailure(conversation, error) {
      summary.failed += 1;
      summary.errors.push(storageFailure(conversation, error));
    },

    close() {
      // The IndexedDB connection stays cached for later reads; this only
      // marks the end of the import session.
      messageKeys.clear();
      mediaKeys.clear();
      trackedConversations.clear();
      pendingMediaUpgrades.clear();
      touchedSet.clear();
    },
  };
}

export async function importConversations(result = {}) {
  const conversations = Array.isArray(result.conversations) ? result.conversations : [];
  if (conversations.length === 0) return createImportSummary(result.errors);

  const mediaByConversation = new Map();
  for (const item of Array.isArray(result.media) ? result.media : []) {
    if (!mediaByConversation.has(item.conversationId)) mediaByConversation.set(item.conversationId, []);
    mediaByConversation.get(item.conversationId).push(item);
  }

  const session = await openImportSession(result.errors);
  try {
    for (const conversation of conversations) {
      try {
        await session.addMessages(conversation);
        await session.addMedia(conversation.id, mediaByConversation.get(conversation.id) || []);
        await session.saveConversation(conversation);
      } catch (error) {
        session.recordFailure(conversation, error);
        session.releaseConversation(conversation?.id);
      }
    }
  } finally {
    session.close();
  }
  return session.summary;
}

export async function getConversations() {
  let records = [];
  await runTransaction('conversations', 'readonly', (transaction) => {
    const request = transaction.objectStore('conversations').getAll();
    request.onsuccess = () => { records = request.result || []; };
  });
  return records.sort((left, right) =>
    (right.lastTimestamp || 0) - (left.lastTimestamp || 0) || String(left.title).localeCompare(String(right.title), 'vi'),
  );
}

export async function getMessages(conversationId) {
  let records = [];
  await runTransaction('messages', 'readonly', (transaction) => {
    const range = IDBKeyRange.bound(
      [conversationId, Number.MIN_SAFE_INTEGER],
      [conversationId, Number.MAX_SAFE_INTEGER],
    );
    const request = transaction.objectStore('messages').index('conv_time').getAll(range);
    request.onsuccess = () => { records = request.result || []; };
  });
  return records.sort((left, right) => left.timestamp_ms - right.timestamp_ms || left.id.localeCompare(right.id));
}

export async function getMedia(conversationId, path) {
  let blob;
  await runTransaction('media', 'readonly', (transaction) => {
    const request = transaction.objectStore('media').get(mediaId(conversationId, path));
    request.onsuccess = () => { blob = request.result?.blob; };
  });
  return blob;
}

/** Reads several media blobs in a single transaction. */
export async function getMediaMany(conversationId, paths = []) {
  const uniquePaths = [...new Set((Array.isArray(paths) ? paths : []).filter((path) => typeof path === 'string' && path))];
  const found = new Map();
  if (uniquePaths.length === 0) return found;

  await runTransaction('media', 'readonly', (transaction) => {
    const store = transaction.objectStore('media');
    for (const path of uniquePaths) {
      const request = store.get(mediaId(conversationId, path));
      request.onsuccess = () => {
        if (request.result?.blob) found.set(path, request.result.blob);
      };
    }
  });
  return found;
}

function deleteIndexRecords(store, indexName, value, onDelete) {
  const request = store.index(indexName).openKeyCursor(IDBKeyRange.only(value));
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    store.delete(cursor.primaryKey);
    onDelete();
    cursor.continue();
  };
}

/** Deletes one conversation together with all of its messages and media atomically. */
export async function deleteConversation(conversationId) {
  if (!conversationId) return { messages: 0, media: 0 };
  const db = await openDB();
  return runTransactionOnDb(db, ['messages', 'media', 'conversations'], 'readwrite', (transaction) => {
    const counts = { messages: 0, media: 0 };
    deleteIndexRecords(transaction.objectStore('messages'), 'conversationId', conversationId, () => {
      counts.messages += 1;
    });
    deleteIndexRecords(transaction.objectStore('media'), 'conversationId', conversationId, () => {
      counts.media += 1;
    });
    transaction.objectStore('conversations').delete(conversationId);
    return counts;
  });
}

/** Removes the whole local database and resets the cached connection. */
export async function clearAllData() {
  await closeDB();
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error('Không thể xóa dữ liệu cục bộ.'));
    request.onblocked = () => reject(new Error('Cơ sở dữ liệu đang được dùng ở tab khác. Hãy đóng tab đó rồi thử lại.'));
  });
}

export async function getStorageInfo() {
  const storage = globalThis.navigator?.storage;
  if (!storage?.estimate) return null;
  try {
    const { usage = 0, quota = 0 } = await storage.estimate();
    const persisted = typeof storage.persisted === 'function' ? await storage.persisted() : null;
    return { usage, quota, persisted };
  } catch {
    return null;
  }
}

export async function requestPersistentStorage() {
  const storage = globalThis.navigator?.storage;
  if (typeof storage?.persist !== 'function') return false;
  try {
    return await storage.persist();
  } catch {
    return false;
  }
}

export function getSyncStatusMeta(conversation, now = Date.now()) {
  if (conversation?.lastSyncedAt == null) {
    return { status: 'never', label: 'Chưa đồng bộ qua Extension (Dữ liệu từ ZIP)' };
  }
  const elapsed = now - Number(conversation.lastSyncedAt);
  if (elapsed < DAY_MS) {
    const minutes = Math.max(0, Math.floor(elapsed / 60_000));
    return {
      status: 'synced',
      label: minutes < 1 ? 'Vừa xong' : `Đồng bộ: ${minutes} phút trước`,
    };
  }
  const days = Math.max(1, Math.floor(elapsed / DAY_MS));
  return { status: 'pending', label: `Cần đồng bộ mới • Lần cuối: ${days} ngày trước` };
}
