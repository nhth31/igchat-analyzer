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
        failure = transaction.error || new Error('Giao dịch IndexedDB không thành công.');
      };
      result = schedule(transaction);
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

function scheduleConversationMetadataUpdate(transaction, conversation, trackedConversations, transactionCounts) {
  const store = transaction.objectStore('conversations');
  const messagesStore = transaction.objectStore('messages');
  const request = store.get(conversation.id);
  const countRequest = messagesStore.index('conversationId').count(IDBKeyRange.only(conversation.id));
  const latestRequest = messagesStore.index('conv_time').openKeyCursor(
    IDBKeyRange.bound([conversation.id, Number.MIN_SAFE_INTEGER], [conversation.id, Number.MAX_SAFE_INTEGER]),
    'prev',
  );

  let existing;
  let existingDone = false;
  let storedMessageCount = 0;
  let countDone = false;
  let latestTimestamp = null;
  let latestDone = false;

  const finalize = () => {
    if (!existingDone || !countDone || !latestDone) return;
    const { messages: _messages, ...metadata } = conversation;
    const record = {
      ...existing,
      ...metadata,
      title: resolveTitle(existing, conversation),
      participants: mergeParticipants(existing?.participants, conversation.participants),
      messageCount: storedMessageCount,
      lastTimestamp: storedMessageCount > 0 ? latestTimestamp : null,
      lastSyncedAt: conversation.lastSyncedAt ?? existing?.lastSyncedAt ?? null,
    };
    try {
      store.put(record);
    } catch {
      try {
        transaction.abort();
      } catch {
        // Transaction may already be inactive or aborted
      }
      return;
    }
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
  countRequest.onsuccess = () => {
    storedMessageCount = Number(countRequest.result) || 0;
    countDone = true;
    finalize();
  };
  latestRequest.onsuccess = () => {
    const cursor = latestRequest.result;
    latestTimestamp = cursor ? cursor.key[1] : null;
    latestDone = true;
    finalize();
  };
}

function hasExplicitReactions(message) {
  return Boolean(message && Object.hasOwn(message, 'reactions') && Array.isArray(message.reactions));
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

function hasMediaReferences(message) {
  return MEDIA_FIELDS.some((field) => Array.isArray(message?.[field]) && message[field].length > 0);
}

function mergeMutableIncoming(target, incoming) {
  if (hasExplicitReactions(incoming)) {
    target.reactions = incoming.reactions;
  }
  for (const field of MEDIA_FIELDS) {
    if (Array.isArray(incoming?.[field]) && incoming[field].length > 0) {
      target[field] = incoming[field];
    }
  }
}

function persistMessageBatch(db, conversation, messages, existingKeys, trackedConversations, pendingMediaUpgrades, summary) {
  const conversationId = conversation.id;
  const pendingById = new Map();
  const reactionUpdates = new Map();
  let duplicates = 0;

  for (const message of messages) {
    const id = generateMessageKey(conversationId, message);
    if (pendingById.has(id)) {
      duplicates += 1;
      mergeMutableIncoming(pendingById.get(id), message);
      continue;
    }
    if (existingKeys.has(id)) {
      duplicates += 1;
      if (hasExplicitReactions(message)) {
        reactionUpdates.set(id, message.reactions);
      }
      if (hasMediaReferences(message)) {
        let convQueue = pendingMediaUpgrades.get(conversationId);
        if (!convQueue) {
          convQueue = new Map();
          pendingMediaUpgrades.set(conversationId, convQueue);
        }
        const prev = convQueue.get(id);
        if (prev) mergeMutableIncoming(prev, message);
        else convQueue.set(id, { ...message });
      }
      continue;
    }
    pendingById.set(id, { ...message, id, conversationId });
  }

  if (pendingById.size === 0 && reactionUpdates.size === 0) {
    summary.duplicates += duplicates;
    return Promise.resolve();
  }

  const transactionCounts = { conversationsImported: 0, conversationsUpdated: 0 };
  return runTransactionOnDb(db, ['messages', 'conversations'], 'readwrite', (transaction) => {
    const store = transaction.objectStore('messages');
    for (const record of pendingById.values()) {
      store.put(record);
    }
    for (const [id, reactions] of reactionUpdates) {
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (!existing || reactionsEqual(existing.reactions, reactions)) return;
        store.put({ ...existing, reactions });
      };
    }
    scheduleConversationMetadataUpdate(transaction, conversation, trackedConversations, transactionCounts);
    return pendingById.size;
  }).then((committedCount) => {
    for (const key of pendingById.keys()) existingKeys.add(key);
    trackedConversations.add(conversationId);
    summary.messagesImported += committedCount;
    summary.duplicates += duplicates;
    summary.conversationsImported += transactionCounts.conversationsImported;
    summary.conversationsUpdated += transactionCounts.conversationsUpdated;
  });
}

async function reconcileMediaUpgrades(db, conversationId, pendingMap) {
  if (!pendingMap || pendingMap.size === 0) return;
  const satisfiedIds = [];
  await runTransactionOnDb(db, ['messages', 'media'], 'readwrite', (transaction) => {
    const messagesStore = transaction.objectStore('messages');
    const mediaStore = transaction.objectStore('media');
    for (const [id, incoming] of pendingMap.entries()) {
      const getReq = messagesStore.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (!existing) {
          satisfiedIds.push(id);
          return;
        }
        const checks = [];
        for (const field of MEDIA_FIELDS) {
          const incomingList = incoming[field];
          const existingList = existing[field];
          if (!Array.isArray(incomingList) || !Array.isArray(existingList)) continue;
          const limit = Math.min(existingList.length, incomingList.length);
          for (let i = 0; i < limit; i += 1) {
            const existingUri = typeof existingList[i] === 'string' ? existingList[i] : existingList[i]?.uri;
            const incomingUri = typeof incomingList[i] === 'string' ? incomingList[i] : incomingList[i]?.uri;
            if (incomingUri && incomingUri !== existingUri) {
              checks.push({ field, index: i, incomingUri });
            }
          }
        }
        if (checks.length === 0) {
          satisfiedIds.push(id);
          return;
        }
        let remaining = checks.length;
        let unresolved = 0;
        const updates = [];
        for (const check of checks) {
          const keyReq = mediaStore.getKey(mediaId(conversationId, check.incomingUri));
          keyReq.onsuccess = () => {
            if (keyReq.result !== undefined) updates.push(check);
            else unresolved += 1;
            remaining -= 1;
            if (remaining > 0) return;
            if (updates.length > 0) {
              const next = { ...existing };
              const clonedFields = new Set();
              for (const { field, index, incomingUri } of updates) {
                if (!clonedFields.has(field)) {
                  next[field] = [...existing[field]];
                  clonedFields.add(field);
                }
                const prevItem = next[field][index];
                next[field][index] = typeof prevItem === 'string'
                  ? incomingUri
                  : { ...prevItem, uri: incomingUri };
              }
              messagesStore.put(next);
            }
            if (unresolved === 0) satisfiedIds.push(id);
          };
        }
      };
    }
  });
  for (const id of satisfiedIds) pendingMap.delete(id);
}

function persistMediaBatch(db, mediaRecords, existingKeys, summary) {
  const records = [];
  const batchKeys = [];
  const seenInBatch = new Set();

  for (const item of mediaRecords) {
    const id = mediaId(item.conversationId, item.path);
    if (seenInBatch.has(id) || existingKeys.has(id)) continue;
    seenInBatch.add(id);
    batchKeys.push(id);
    records.push({ ...item, id });
  }

  if (records.length === 0) return Promise.resolve();

  return runTransactionOnDb(db, 'media', 'readwrite', (transaction) => {
    const store = transaction.objectStore('media');
    for (const record of records) {
      store.put(record);
    }
    return records.length;
  }).then((committedCount) => {
    for (const key of batchKeys) existingKeys.add(key);
    summary.mediaImported += committedCount;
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
  return runTransactionOnDb(db, ['conversations', 'messages'], 'readwrite', (transaction) => {
    scheduleConversationMetadataUpdate(transaction, conversation, trackedConversations, transactionCounts);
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

  return {
    summary,

    async addMessages(conversation) {
      const messageList = conversation?.messages || [];
      if (messageList.length === 0) return;

      let existingKeys = messageKeys.get(conversation.id);
      if (!existingKeys) {
        existingKeys = await loadExistingKeys(db, 'messages', 'conversationId', conversation.id);
        messageKeys.set(conversation.id, existingKeys);
      }

      for (const batch of splitBatches(messageList)) {
        await persistMessageBatch(db, conversation, batch, existingKeys, trackedConversations, pendingMediaUpgrades, summary);
      }
    },

    async addMedia(conversationId, mediaList) {
      if (!Array.isArray(mediaList) || mediaList.length === 0) return;

      let existingKeys = mediaKeys.get(conversationId);
      if (!existingKeys) {
        existingKeys = await loadExistingKeys(db, 'media', 'conversationId', conversationId);
        mediaKeys.set(conversationId, existingKeys);
      }

      for (const batch of splitBatches(mediaList)) {
        await persistMediaBatch(db, batch, existingKeys, summary);
      }
      const pending = pendingMediaUpgrades.get(conversationId);
      if (pending?.size) {
        await reconcileMediaUpgrades(db, conversationId, pending);
        if (pending.size === 0) pendingMediaUpgrades.delete(conversationId);
      }
    },

    async saveConversation(conversation) {
      const pending = pendingMediaUpgrades.get(conversation.id);
      if (pending?.size) {
        await reconcileMediaUpgrades(db, conversation.id, pending);
        if (pending.size === 0) pendingMediaUpgrades.delete(conversation.id);
      }
      await persistConversation(db, conversation, trackedConversations, summary);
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
