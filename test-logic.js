import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import 'fake-indexeddb/auto';

function localStamp(day, hour, minute = 0, second = 0) {
  return new Date(2026, 2, day, hour, minute, second).getTime();
}

function message(day, hour, sender_name, content = '', minute = 0, second = 0) {
  return { timestamp_ms: localStamp(day, hour, minute, second), sender_name, content };
}

const participants = [{ name: 'A' }, { name: 'B' }];

async function makeArchive(addFiles) {
  const zip = new JSZip();
  await addFiles(zip);
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function deleteTestDatabase() {
  // The app caches its IndexedDB connection, so close it before deleting.
  const { closeDB } = await import('./src/services/db.js');
  await closeDB();
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('IgChatAnalyzerDB');
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Test database deletion was blocked.'));
  });
}

test('fixEncoding repairs Meta UTF-8 bytes serialized as Latin-1', async () => {
  const { fixEncoding } = await import('./src/utils/encoding.js');
  assert.equal(typeof fixEncoding, 'function');
  assert.equal(fixEncoding('Ä\u0090Æ°á»\u009dng chÃ¢n trá»\u009di'), 'Đường chân trời');
});

test('fixEncoding leaves valid Vietnamese, Latin-1, and non-string input safe', async () => {
  const { fixEncoding } = await import('./src/utils/encoding.js');
  assert.equal(typeof fixEncoding, 'function');
  assert.equal(fixEncoding('Đường chân trời — café 😊'), 'Đường chân trời — café 😊');
  assert.equal(fixEncoding(null), '');
});

test('fixEncoding repairs mojibake embedded beside valid emoji', async () => {
  const { fixEncoding } = await import('./src/utils/encoding.js');
  assert.equal(typeof fixEncoding, 'function');
  assert.equal(fixEncoding('Ä\u0090Æ°á»\u009dng chÃ¢n trá»\u009di 😊'), 'Đường chân trời 😊');
});

test('isReactionMessage recognizes Meta reaction notices but not ordinary text', async () => {
  const { isReactionMessage } = await import('./src/utils/statsCalculator.js');
  assert.equal(typeof isReactionMessage, 'function');
  for (const content of [
    'Reacted ❤️ to your message',
    'Reacted to your message',
    'Đã bày tỏ cảm xúc ❤️ về tin nhắn của bạn',
    'Đã bày tỏ cảm xúc về tin nhắn của bạn',
    'Đã phản ứng ❤️ với tin nhắn của bạn',
    'Liked a message',
    'Đã thích một tin nhắn',
  ]) assert.equal(isReactionMessage({ content }), true, content);
  assert.equal(isReactionMessage({ content: 'Chúc bạn một ngày vui' }), false);
  assert.equal(isReactionMessage(null), false);
});

test('stats exclude reactions while keeping the source transcript untouched', async () => {
  const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');
  assert.equal(typeof calculateConversationStats, 'function');
  const messages = [
    message(8, 9, 'A'),
    message(8, 9, 'B', '', 1),
    message(9, 10, 'A'),
    message(10, 10, 'B'),
    message(11, 10, 'A', 'Đã bày tỏ cảm xúc ❤️ về tin nhắn của bạn'),
    message(12, 10, 'A'),
  ];
  const originalLength = messages.length;
  const stats = calculateConversationStats(messages, participants);

  assert.equal(stats.totalMessages, 5);
  assert.equal(messages.length, originalLength);
  assert.deepEqual(stats.messageRatio, { A: 60, B: 40 });
  assert.equal(stats.avgMessagesPerDay, 1);
  assert.equal(stats.maxStreak, 3);
  assert.deepEqual(stats.hourlyDistribution.A, { nightOwl: 0, earlyBird: 3, afternoon: 0, evening: 0 });
  assert.deepEqual(stats.hourlyDistribution.B, { nightOwl: 0, earlyBird: 2, afternoon: 0, evening: 0 });
  assert.deepEqual(stats.timelineDaily.map(({ key, daily, cumulative }) => ({ key, daily, cumulative })), [
    { key: '2026-03-08', daily: 2, cumulative: 2 },
    { key: '2026-03-09', daily: 1, cumulative: 3 },
    { key: '2026-03-10', daily: 1, cumulative: 4 },
    { key: '2026-03-11', daily: 0, cumulative: 4 },
    { key: '2026-03-12', daily: 1, cumulative: 5 },
  ]);
  assert.equal(stats.timelineDaily[3].daily, 0);
  assert.equal(stats.timelineDaily[3].bySender.A, 0);
  assert.equal(stats.timelineDaily[3].bySender.B, 0);
  assert.equal(stats.timelineDaily[3].cumulative, 4);

  assert.deepEqual(stats.timelineDailyActive.map(({ key, daily, cumulative }) => ({ key, daily, cumulative })), [
    { key: '2026-03-08', daily: 2, cumulative: 2 },
    { key: '2026-03-09', daily: 1, cumulative: 3 },
    { key: '2026-03-10', daily: 1, cumulative: 4 },
    { key: '2026-03-12', daily: 1, cumulative: 5 },
  ]);
  assert.equal(stats.timelineDaily[0].bySender.A, 1);
  assert.equal(stats.timelineDaily[0].bySender.B, 1);
});

test('a one-day conversation uses one day as the average denominator', async () => {
  const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');
  assert.equal(typeof calculateConversationStats, 'function');
  const stats = calculateConversationStats([message(8, 8, 'A')], participants);
  assert.equal(stats.avgMessagesPerDay, 1);
  assert.equal(stats.maxStreak, 1);
  assert.equal(stats.timelineDaily.length, 1);
});

test('average response time includes exactly 0 seconds and 8 hours', async () => {
  const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');
  assert.equal(typeof calculateConversationStats, 'function');
  const messages = [
    message(8, 8, 'A'),
    message(8, 8, 'B'),
    message(8, 16, 'A'),
  ];
  assert.equal(calculateConversationStats(messages, participants).avgResponseMinutes, 240);
});

test('average response time is null if every sender change is outside the allowed range', async () => {
  const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');
  assert.equal(typeof calculateConversationStats, 'function');
  const messages = [
    message(8, 8, 'A'),
    // 8h 0m 1s later is outside the inclusive 8 hour window.
    message(8, 16, 'B', '', 0, 1),
    message(9, 6, 'A', '', 0, 10),
  ];
  assert.equal(calculateConversationStats(messages, participants).avgResponseMinutes, null);
});

test('word analysis omits system notices and Vietnamese stopwords', async () => {
  const { isSystemMessageText, analyzeVocabulary } = await import('./src/utils/wordAnalysis.js');
  assert.equal(typeof isSystemMessageText, 'function');
  assert.equal(typeof analyzeVocabulary, 'function');
  assert.equal(isSystemMessageText('Đã gửi một hình ảnh'), true);
  assert.equal(isSystemMessageText('Sent an attachment'), true);
  assert.equal(isSystemMessageText('Cuộc gọi video đã kết thúc'), true);
  assert.equal(isSystemMessageText('This message was unsent'), true);
  assert.equal(isSystemMessageText(''), true);
  const result = analyzeVocabulary([
    { content: 'Anh ơi mình và em nói hello hello' },
    { content: 'café café café 😊😊' },
    { content: 'Đã gửi một hình ảnh' },
  ]);
  assert.deepEqual(result.topWords, [
    { term: 'café', count: 3 },
    { term: 'hello', count: 2 },
    { term: 'nói', count: 1 },
  ]);
  assert.deepEqual(result.topEmojis, [{ term: '😊', count: 2 }]);
});

test('parseMetaZip combines chunks, repairs fields, sorts messages, and resolves local media', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  assert.equal(typeof parseMetaZip, 'function');
  const folder = 'your_instagram_activity/messages/inbox/hoang_123';
  const archive = await makeArchive(async (zip) => {
    zip.file(`${folder}/message_1.json`, JSON.stringify({
      title: 'Ä\u0090Æ°á»\u009dng chÃ¢n trá»\u009di',
      participants: [{ name: 'Ä\u0090Æ°á»\u009dng' }, { name: 'Ngọc Anh' }],
      thread_type: 'Regular',
      messages: [{
        sender_name: 'Ä\u0090Æ°á»\u009dng',
        timestamp_ms: 300,
        content: 'chÃ o 😊',
        photos: [{ uri: 'photos/pic.jpg' }],
      }],
    }));
    zip.file(`${folder}/message_2.json`, JSON.stringify({
      participants: [{ name: 'Ä\u0090Æ°á»\u009dng' }, { name: 'Ngọc Anh' }],
      messages: [{ sender_name: 'Ngọc Anh', timestamp_ms: 200 }],
    }));
    zip.file(`${folder}/photos/pic.jpg`, Uint8Array.from([1, 2, 3]));
    zip.file('messages/inbox/other_456/message_1.json', JSON.stringify({
      title: 'Other chat',
      messages: [{ sender_name: 'Mai', timestamp_ms: 100, content: 'xin chào' }],
    }));
  });

  const result = await parseMetaZip(archive);
  assert.equal(result.errors.length, 0);
  assert.deepEqual(result.conversations.map(({ id }) => id).sort(), ['hoang_123', 'other_456']);
  const conversation = result.conversations.find(({ id }) => id === 'hoang_123');
  assert.equal(conversation.title, 'Đường chân trời');
  assert.equal(conversation.participants[0].name, 'Đường');
  assert.deepEqual(conversation.messages.map(({ timestamp_ms }) => timestamp_ms), [200, 300]);
  assert.equal(conversation.messages[1].sender_name, 'Đường');
  assert.equal(conversation.messages[1].content, 'chào 😊');
  assert.equal(conversation.messages[0].content, undefined);
  assert.equal(result.media.length, 1);
  assert.equal(result.media[0].conversationId, 'hoang_123');
  assert.equal(result.media[0].path, 'photos/pic.jpg');
  assert.equal(result.media[0].blob.size, 3);
  assert.equal(result.media[0].mimeType, 'image/jpeg');
});

test('parseMetaZip reports malformed chunks and missing media but keeps valid messages', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  assert.equal(typeof parseMetaZip, 'function');
  const folder = 'messages/inbox/partial_1';
  const archive = await makeArchive(async (zip) => {
    zip.file(`${folder}/message_1.json`, JSON.stringify({
      participants: [],
      messages: [{ sender_name: 'A', timestamp_ms: 1, photos: [{ uri: 'photos/missing.jpg' }] }],
    }));
    zip.file(`${folder}/message_2.json`, '{not json');
  });

  const result = await parseMetaZip(archive);
  assert.equal(result.conversations.length, 1);
  assert.equal(result.conversations[0].messages.length, 1);
  assert.equal(result.conversations[0].title, 'partial_1');
  assert.equal(result.media.length, 0);
  assert.equal(result.errors.some(({ path }) => path.endsWith('message_2.json')), true);
  assert.equal(result.errors.some(({ path }) => path === 'photos/missing.jpg'), true);
});

test('parseMetaZip rejects bytes that are not a ZIP archive with a clear error', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  assert.equal(typeof parseMetaZip, 'function');
  await assert.rejects(() => parseMetaZip(new Uint8Array([1, 2, 3])), /ZIP/i);
});

test('parseMetaZipStream emits one conversation with bounded media batches', async () => {
  const { parseMetaZipStream } = await import('./src/utils/zipParser.js');
  assert.equal(typeof parseMetaZipStream, 'function');
  const folder = 'messages/inbox/batched_1';
  const archive = await makeArchive(async (zip) => {
    zip.file(`${folder}/message_1.json`, JSON.stringify({
      participants: [{ name: 'A' }],
      messages: [1, 2, 3, 4, 5].map((index) => ({
        sender_name: 'A',
        timestamp_ms: index,
        photos: [{ uri: `photos/p${index}.jpg` }],
      })),
    }));
    for (let index = 1; index <= 5; index += 1) {
      zip.file(`${folder}/photos/p${index}.jpg`, Uint8Array.from([index]));
    }
  });

  const events = [];
  const errors = [];
  for await (const event of parseMetaZipStream(archive, { errors, mediaBatchSize: 2 })) {
    events.push(event.type);
    if (event.type === 'media') {
      assert.equal(event.conversationId, 'batched_1');
      assert.ok(event.media.length <= 2, 'media batches stay within the configured size');
    }
  }

  assert.deepEqual(events, ['conversation', 'media', 'media', 'media', 'conversation-done']);
  assert.equal(errors.length, 0);
});

test('parseMetaZipStream splits media batches by uncompressed byte budget', async () => {
  const { parseMetaZipStream } = await import('./src/utils/zipParser.js');
  const folder = 'messages/inbox/byte_budget';
  const bytes = new Uint8Array(1024);
  const archive = await makeArchive(async (zip) => {
    zip.file(`${folder}/message_1.json`, JSON.stringify({
      participants: [{ name: 'A' }],
      messages: [1, 2, 3].map((index) => ({
        sender_name: 'A',
        timestamp_ms: index,
        photos: [{ uri: `photos/big${index}.jpg` }],
      })),
    }));
    for (let index = 1; index <= 3; index += 1) {
      zip.file(`${folder}/photos/big${index}.jpg`, bytes);
    }
  });

  const batches = [];
  for await (const event of parseMetaZipStream(archive, { mediaBatchSize: 10, mediaBatchBytes: 1500 })) {
    if (event.type === 'media') batches.push(event.media.length);
  }

  assert.deepEqual(batches, [1, 1, 1]);
});

test('streaming import persists messages and media for a real ZIP file', async () => {
  await deleteTestDatabase();
  const { importMetaZip } = await import('./src/utils/importFlow.js');
  const { getMessages, getMedia } = await import('./src/services/db.js');
  const summaryPhases = [];
  const folder = 'messages/inbox/stream_chat';
  const buffer = await makeArchive(async (zip) => {
    zip.file(`${folder}/message_1.json`, JSON.stringify({
      title: 'Stream chat',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        message(8, 8, 'A', 'First', 0, 0),
        { ...message(8, 8, 'B', 'Photo', 1, 0), photos: [{ uri: 'photos/one.jpg' }] },
      ],
    }));
    zip.file(`${folder}/photos/one.jpg`, Uint8Array.from([7, 8, 9]));
  });

  const summary = await importMetaZip(new File([buffer], 'stream.zip', { type: 'application/zip' }), {
    onPhase: (phase) => summaryPhases.push(phase),
  });
  const stored = await getMessages('stream_chat');
  const blob = await getMedia('stream_chat', 'photos/one.jpg');

  assert.deepEqual(summaryPhases, ['reading', 'importing', 'done']);
  assert.equal(summary.conversationsImported, 1);
  assert.equal(summary.messagesImported, 2);
  assert.equal(summary.mediaImported, 1);
  assert.equal(stored.length, 2);
  assert.equal(blob?.size, 3);
  await deleteTestDatabase();
});

test('openDB creates the required stores and compound conversation-time index', async () => {
  const { openDB } = await import('./src/services/db.js');
  assert.equal(typeof openDB, 'function');
  await deleteTestDatabase();
  const db = await openDB();
  assert.deepEqual([...db.objectStoreNames].sort(), ['conversations', 'media', 'messages']);
  const conversationStore = db.transaction('conversations', 'readonly').objectStore('conversations');
  const messageStore = db.transaction('messages', 'readonly').objectStore('messages');
  const mediaStore = db.transaction('media', 'readonly').objectStore('media');
  assert.deepEqual([...conversationStore.indexNames].sort(), ['lastSyncedAt', 'lastTimestamp', 'messageCount']);
  assert.deepEqual([...messageStore.indexNames].sort(), ['conv_time', 'conversationId', 'timestamp_ms']);
  assert.deepEqual([...mediaStore.indexNames].sort(), ['conversationId']);
  const { closeDB } = await import('./src/services/db.js');
  await closeDB();
});

test('generateMessageKey fingerprints the full message so same-ms messages stay distinct', async () => {
  const { generateMessageKey } = await import('./src/services/db.js');
  assert.equal(typeof generateMessageKey, 'function');

  const base = { timestamp_ms: 1700, sender_name: '  A  ', content: 'abcdefghijklmnopqrstuvwxyz0123456789' };
  assert.match(generateMessageKey('conv_123', base), /^conv_123_1700_A_[0-9a-f]{16}$/);
  assert.equal(generateMessageKey('conv_123', base), generateMessageKey('conv_123', { ...base }));

  // Content beyond the old 30-character prefix must still change the key.
  assert.notEqual(
    generateMessageKey('conv_123', base),
    generateMessageKey('conv_123', { ...base, content: `${base.content.slice(0, 30)}DIFFERENT` }),
  );
  // Same millisecond and sender, different content: two distinct messages.
  assert.notEqual(
    generateMessageKey('conv_123', { timestamp_ms: 1700, sender_name: 'A', content: 'một' }),
    generateMessageKey('conv_123', { timestamp_ms: 1700, sender_name: 'A', content: 'hai' }),
  );
  // Reactions are mutable and must not fork the identity of an old message.
  assert.equal(
    generateMessageKey('conv_123', base),
    generateMessageKey('conv_123', { ...base, reactions: [{ reaction: '❤️', actor: 'B' }] }),
  );
  assert.equal(generateMessageKey('conv', { sender_name: 42, content: 17 }), generateMessageKey('conv', { timestamp_ms: 0 }));
});

test('opening a version 1 database migrates legacy message keys', async () => {
  await deleteTestDatabase();

  const legacyRows = [
    { id: 'conv_1700_A_hello', conversationId: 'conv', timestamp_ms: 1700, sender_name: 'A', content: 'hello' },
    { id: 'conv_1700_A_hello', conversationId: 'conv', timestamp_ms: 1700, sender_name: 'A', content: 'hello there, a much longer text' },
  ].map((row, index) => ({ ...row, id: `${row.id}_${index}` }));

  await new Promise((resolve, reject) => {
    const request = indexedDB.open('IgChatAnalyzerDB', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const conversations = db.createObjectStore('conversations', { keyPath: 'id' });
      conversations.createIndex('lastTimestamp', 'lastTimestamp');
      conversations.createIndex('lastSyncedAt', 'lastSyncedAt');
      conversations.createIndex('messageCount', 'messageCount');
      const messages = db.createObjectStore('messages', { keyPath: 'id' });
      messages.createIndex('conversationId', 'conversationId');
      messages.createIndex('timestamp_ms', 'timestamp_ms');
      messages.createIndex('conv_time', ['conversationId', 'timestamp_ms']);
      const media = db.createObjectStore('media', { keyPath: 'id' });
      media.createIndex('conversationId', 'conversationId');
    };
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('messages', 'readwrite');
      for (const row of legacyRows) transaction.objectStore('messages').put(row);
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => reject(transaction.error);
    };
    request.onerror = () => reject(request.error);
  });

  const { openDB, getMessages, closeDB } = await import('./src/services/db.js');
  assert.equal(typeof openDB, 'function');
  const stored = await getMessages('conv');

  assert.equal(stored.length, 2);
  assert.deepEqual(stored.map((row) => row.content).sort(), ['hello', 'hello there, a much longer text']);
  for (const row of stored) {
    assert.match(row.id, /^conv_1700_A_[0-9a-f]{16}$/);
    assert.equal(row.conversationId, 'conv');
  }
  assert.notEqual(stored[0].id, stored[1].id);
  await closeDB();
  await deleteTestDatabase();
});

test('imports are idempotent and ordered message and media reads return stored data', async () => {
  const { importConversations, getConversations, getMessages, getMedia } = await import('./src/services/db.js');
  assert.equal(typeof importConversations, 'function');
  assert.equal(typeof getConversations, 'function');
  assert.equal(typeof getMessages, 'function');
  assert.equal(typeof getMedia, 'function');
  await deleteTestDatabase();
  const imported = {
    errors: [],
    conversations: [{
      id: 'chat_a', folderName: 'chat_a', title: 'A and B', participants,
      messages: [message(8, 9, 'A', 'later'), message(8, 8, 'B', 'earlier')],
      sourcePath: 'messages/inbox/chat_a', messageCount: 2, lastTimestamp: localStamp(8, 9),
      lastSyncedAt: null, source: 'zip',
    }],
    media: [{
      conversationId: 'chat_a', path: 'photos/one.jpg',
      blob: new Blob([Uint8Array.from([4, 5])], { type: 'image/jpeg' }), mimeType: 'image/jpeg',
    }],
  };

  const first = await importConversations(imported);
  const second = await importConversations(imported);
  const stored = await getMessages('chat_a');
  const conversationList = await getConversations();
  const media = await getMedia('chat_a', 'photos/one.jpg');

  assert.equal(first.messagesImported, 2);
  assert.equal(second.messagesImported, 0);
  assert.equal(second.duplicates, 2);
  assert.equal(stored.length, 2);
  assert.deepEqual(stored.map(({ content }) => content), ['earlier', 'later']);
  assert.equal(conversationList[0].lastSyncedAt, null);
  assert.equal(conversationList[0].messageCount, 2);
  assert.equal(Object.hasOwn(conversationList[0], 'messages'), false, 'conversation metadata should not duplicate the transcript');
  assert.equal(media.size, 2);
  assert.equal(media.type, 'image/jpeg');
});

test('batched media reads and data lifecycle helpers clean up local data', async () => {
  const {
    importConversations, getConversations, getMessages, getMediaMany,
    deleteConversation, clearAllData, getStorageInfo,
  } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const imported = {
    errors: [],
    conversations: ['chat_one', 'chat_two'].map((id) => ({
      id, folderName: id, title: id, participants,
      messages: [message(8, 8, 'A', `${id} message`)],
      sourcePath: `messages/inbox/${id}`, messageCount: 1, lastTimestamp: localStamp(8, 8),
      lastSyncedAt: null, source: 'zip',
    })),
    media: [
      { conversationId: 'chat_one', path: 'photos/one.jpg', blob: new Blob(['a']), mimeType: 'image/jpeg' },
      { conversationId: 'chat_one', path: 'photos/two.jpg', blob: new Blob(['b']), mimeType: 'image/jpeg' },
    ],
  };
  await importConversations(imported);

  const many = await getMediaMany('chat_one', ['photos/one.jpg', 'photos/two.jpg', 'photos/missing.jpg', 'photos/one.jpg']);
  assert.deepEqual([...many.keys()].sort(), ['photos/one.jpg', 'photos/two.jpg']);
  assert.equal(await many.get('photos/one.jpg').text(), 'a');
  assert.equal((await getMediaMany('chat_one', [])).size, 0);

  const removed = await deleteConversation('chat_one');
  assert.equal(removed.messages, 1);
  assert.equal(removed.media, 2);
  assert.deepEqual((await getConversations()).map(({ id }) => id), ['chat_two']);
  assert.equal((await getMessages('chat_one')).length, 0);
  assert.equal((await getMediaMany('chat_one', ['photos/one.jpg'])).size, 0);

  assert.equal(typeof getStorageInfo, 'function');
  await clearAllData();
  assert.equal((await getConversations()).length, 0);
  assert.equal((await getMessages('chat_two')).length, 0);
  await deleteTestDatabase();
});

test('deleteConversation rolls back messages, media, and metadata if any delete aborts', async () => {
  const {
    openDB, importConversations, getConversations, getMessages, getMediaMany, deleteConversation,
  } = await import('./src/services/db.js');
  await deleteTestDatabase();

  await importConversations({
    errors: [],
    conversations: [{
      id: 'atomic_del', folderName: 'atomic_del', title: 'Atomic Delete', participants,
      messages: [message(8, 8, 'A', 'keep me')],
      sourcePath: 'messages/inbox/atomic_del', messageCount: 1, lastTimestamp: localStamp(8, 8),
      lastSyncedAt: null, source: 'zip',
    }],
    media: [
      { conversationId: 'atomic_del', path: 'photos/one.jpg', blob: new Blob(['img']), mimeType: 'image/jpeg' },
    ],
  });

  const db = await openDB();
  const storePrototype = Object.getPrototypeOf(db.transaction('media', 'readonly').objectStore('media'));
  const originalDelete = storePrototype.delete;
  storePrototype.delete = function abortMediaDelete(key, ...args) {
    const request = originalDelete.call(this, key, ...args);
    if (this.name === 'media') this.transaction.abort();
    return request;
  };

  try {
    await assert.rejects(() => deleteConversation('atomic_del'));
    assert.deepEqual((await getConversations()).map(({ id }) => id), ['atomic_del']);
    assert.equal((await getMessages('atomic_del')).length, 1);
    assert.equal((await getMediaMany('atomic_del', ['photos/one.jpg'])).size, 1);
  } finally {
    storePrototype.delete = originalDelete;
    await deleteTestDatabase();
  }
});

test('saveConversation stores 0 when no messages exist instead of falling back to declared count', async () => {
  const { openImportSession, getConversations } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const session = await openImportSession();
  try {
    await session.saveConversation({
      id: 'zero_real_count',
      folderName: 'zero_real_count',
      title: 'Zero Real Count',
      participants: [{ name: 'A' }],
      sourcePath: 'messages/inbox/zero_real_count',
      messageCount: 5,
      lastTimestamp: localStamp(8, 8),
      lastSyncedAt: null,
      source: 'zip',
    });
  } finally {
    session.close();
  }

  const saved = (await getConversations()).find(({ id }) => id === 'zero_real_count');
  assert.equal(saved.messageCount, 0);
  await deleteTestDatabase();
});

test('aborted second message batch keeps first batch visible with exact committed count and timestamp', async () => {
  const { openDB, importConversations, getConversations, getMessages } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const base = localStamp(8, 1);
  const messages = Array.from({ length: 2005 }, (_, i) => ({
    sender_name: i % 2 === 0 ? 'A' : 'B',
    timestamp_ms: base + i * 1000,
    content: `msg-${i}`,
  }));

  const db = await openDB();
  const storePrototype = Object.getPrototypeOf(db.transaction('messages', 'readonly').objectStore('messages'));
  const originalPut = storePrototype.put;
  storePrototype.put = function abortSecondBatch(value, ...args) {
    const request = originalPut.call(this, value, ...args);
    if (this.name === 'messages' && value?.content === 'msg-2002') this.transaction.abort();
    return request;
  };

  try {
    const summary = await importConversations({
      conversations: [{
        id: 'partial_batch_chat',
        folderName: 'partial_batch_chat',
        title: 'Partial Batch',
        participants,
        messages,
        sourcePath: 'messages/inbox/partial_batch_chat',
        messageCount: messages.length,
        lastTimestamp: messages.at(-1).timestamp_ms,
        lastSyncedAt: null,
        source: 'zip',
      }],
      media: [],
      errors: [],
    });

    const convs = await getConversations();
    const stored = await getMessages('partial_batch_chat');
    const saved = convs.find(({ id }) => id === 'partial_batch_chat');

    assert.equal(summary.failed, 1);
    assert.equal(summary.conversationsImported, 1);
    assert.equal(summary.messagesImported, 2000);
    assert.ok(saved, 'partially imported conversation must be visible in conversations list');
    assert.equal(saved.messageCount, 2000);
    assert.equal(saved.lastTimestamp, messages[1999].timestamp_ms);
    assert.equal(stored.length, 2000);
  } finally {
    storePrototype.put = originalPut;
    await deleteTestDatabase();
  }
});

test('aborted media write keeps new and existing conversations visible, accurately counted, and retryable', async () => {
  const { openDB, getConversations, getMessages } = await import('./src/services/db.js');
  const { runImportStream } = await import('./src/utils/importStreamRunner.js');
  await deleteTestDatabase();

  const makeStream = (conv) => async function* stream() {
    yield { type: 'conversation', conversation: conv, totalConversations: 1 };
    yield {
      type: 'media',
      conversationId: conv.id,
      media: [{ conversationId: conv.id, path: 'photos/fail.jpg', blob: new Blob(['x']), mimeType: 'image/jpeg' }],
    };
    yield { type: 'conversation-done', conversation: conv };
  };

  const newConv = {
    id: 'partial_media_new',
    folderName: 'partial_media_new',
    title: 'New Media Fail',
    participants,
    messages: [message(8, 8, 'A', 'first')],
    sourcePath: 'messages/inbox/partial_media_new',
    messageCount: 1,
    lastTimestamp: localStamp(8, 8),
    lastSyncedAt: null,
    source: 'zip',
  };

  const existingConv = {
    id: 'partial_media_existing',
    folderName: 'partial_media_existing',
    title: 'Existing Media Fail',
    participants,
    messages: [message(8, 8, 'A', 'old')],
    sourcePath: 'messages/inbox/partial_media_existing',
    messageCount: 1,
    lastTimestamp: localStamp(8, 8),
    lastSyncedAt: null,
    source: 'zip',
  };

  const { importConversations } = await import('./src/services/db.js');
  await importConversations({ conversations: [existingConv], media: [], errors: [] });

  const db = await openDB();
  const storePrototype = Object.getPrototypeOf(db.transaction('media', 'readonly').objectStore('media'));
  const originalPut = storePrototype.put;
  let shouldAbortMedia = true;
  storePrototype.put = function abortMediaPut(value, ...args) {
    const request = originalPut.call(this, value, ...args);
    if (shouldAbortMedia && this.name === 'media') this.transaction.abort();
    return request;
  };

  try {
    const newSummary = await runImportStream({ name: 'new.zip' }, { parseStream: makeStream(newConv) });
    assert.equal(newSummary.failed, 1);
    assert.equal(newSummary.conversationsImported, 1);
    assert.equal(newSummary.messagesImported, 1);
    const savedNew = (await getConversations()).find(({ id }) => id === 'partial_media_new');
    assert.ok(savedNew, 'new conversation must be listed even when media fails');
    assert.equal(savedNew.messageCount, 1);

    const existingUpdate = {
      ...existingConv,
      messages: [message(8, 8, 'A', 'old'), message(8, 9, 'B', 'new')],
      messageCount: 2,
      lastTimestamp: localStamp(8, 9),
    };
    const existSummary = await runImportStream({ name: 'exist.zip' }, { parseStream: makeStream(existingUpdate) });
    assert.equal(existSummary.failed, 1);
    assert.equal(existSummary.conversationsUpdated, 1);
    assert.equal(existSummary.messagesImported, 1);
    const savedExist = (await getConversations()).find(({ id }) => id === 'partial_media_existing');
    assert.equal(savedExist.messageCount, 2);
    assert.equal(savedExist.lastTimestamp, localStamp(8, 9));

    shouldAbortMedia = false;
    const retrySummary = await runImportStream({ name: 'new.zip' }, { parseStream: makeStream(newConv) });
    assert.equal(retrySummary.failed, 0);
    assert.equal(retrySummary.messagesImported, 0);
    assert.equal(retrySummary.duplicates, 1);
    assert.equal(retrySummary.mediaImported, 1);
    assert.equal((await getMessages('partial_media_new')).length, 1);
  } finally {
    storePrototype.put = originalPut;
    await deleteTestDatabase();
  }
});

test('zero-message conversation and duplicate-only reimport update metadata without double-counting', async () => {
  const { importConversations, getConversations } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const emptySummary = await importConversations({
    conversations: [{
      id: 'empty_chat',
      folderName: 'empty_chat',
      title: 'Empty Chat',
      participants,
      messages: [],
      sourcePath: 'messages/inbox/empty_chat',
      messageCount: 0,
      lastTimestamp: null,
      lastSyncedAt: null,
      source: 'zip',
    }],
    media: [],
    errors: [],
  });
  assert.equal(emptySummary.conversationsImported, 1);
  assert.equal(emptySummary.conversationsUpdated, 0);
  assert.equal((await getConversations()).find(({ id }) => id === 'empty_chat').messageCount, 0);

  const first = await importConversations({
    conversations: [{
      id: 'dup_meta_chat',
      folderName: 'dup_meta_chat',
      title: 'dup_meta_chat',
      participants: [{ name: 'A' }],
      messages: [message(8, 8, 'A', 'hello')],
      sourcePath: 'messages/inbox/dup_meta_chat',
      messageCount: 1,
      lastTimestamp: localStamp(8, 8),
      lastSyncedAt: null,
      source: 'zip',
    }],
    media: [],
    errors: [],
  });
  assert.equal(first.conversationsImported, 1);

  const second = await importConversations({
    conversations: [{
      id: 'dup_meta_chat',
      folderName: 'dup_meta_chat',
      title: 'Real Title',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [message(8, 8, 'A', 'hello')],
      sourcePath: 'messages/inbox/dup_meta_chat',
      messageCount: 1,
      lastTimestamp: localStamp(8, 8),
      lastSyncedAt: null,
      source: 'zip',
    }],
    media: [],
    errors: [],
  });
  assert.equal(second.conversationsImported, 0);
  assert.equal(second.conversationsUpdated, 1);
  assert.equal(second.messagesImported, 0);
  assert.equal(second.duplicates, 1);
  const conv = (await getConversations()).find(({ id }) => id === 'dup_meta_chat');
  assert.equal(conv.title, 'Real Title');
  assert.deepEqual(conv.participants.map((p) => p.name), ['A', 'B']);
  await deleteTestDatabase();
});

test('a single corrupted media entry does not abort sibling media or remaining conversations', async () => {
  const { default: JSZip } = await import('jszip');
  const { parseMetaZipStream } = await import('./src/utils/zipParser.js');
  const { runImportStream } = await import('./src/utils/importStreamRunner.js');
  const { getConversations, getMediaMany } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const archive = await makeArchive(async (zip) => {
    zip.file('messages/inbox/chat_a/message_1.json', JSON.stringify({
      title: 'A', participants: [{ name: 'A' }],
      messages: [{ sender_name: 'A', timestamp_ms: 1000, content: 'hello A' }],
    }));
    zip.file('messages/inbox/chat_b/message_1.json', JSON.stringify({
      title: 'B', participants: [{ name: 'B' }],
      messages: [
        { sender_name: 'B', timestamp_ms: 2000, photos: [{ uri: 'photos/good.jpg' }] },
        { sender_name: 'B', timestamp_ms: 2001, photos: [{ uri: 'photos/bad.jpg' }] },
      ],
    }));
    zip.file('messages/inbox/chat_b/photos/good.jpg', Uint8Array.from([1, 2, 3]));
    zip.file('messages/inbox/chat_b/photos/bad.jpg', Uint8Array.from([4, 5, 6]));
    zip.file('messages/inbox/chat_c/message_1.json', JSON.stringify({
      title: 'C', participants: [{ name: 'C' }],
      messages: [{ sender_name: 'C', timestamp_ms: 3000, content: 'hello C' }],
    }));
  });

  const probeZip = new JSZip();
  probeZip.file('probe.txt', 'x');
  const zipEntryProto = Object.getPrototypeOf(probeZip.file('probe.txt'));
  const originalAsync = zipEntryProto.async;
  zipEntryProto.async = function failBadImage(type, ...args) {
    if (this.name === 'messages/inbox/chat_b/photos/bad.jpg' && type === 'blob') {
      return Promise.reject(new Error('corrupt deflate stream'));
    }
    return originalAsync.call(this, type, ...args);
  };

  try {
    const summary = await runImportStream(archive, { parseStream: parseMetaZipStream });
    const convs = await getConversations();
    const bMedia = await getMediaMany('chat_b', ['photos/good.jpg', 'photos/bad.jpg']);

    assert.deepEqual(convs.map(({ id }) => id).sort(), ['chat_a', 'chat_b', 'chat_c']);
    assert.equal(summary.conversationsImported, 3);
    assert.equal(summary.failed, 0);
    assert.equal(bMedia.has('photos/good.jpg'), true);
    assert.equal(bMedia.has('photos/bad.jpg'), false);
    assert.equal(summary.errors.some((err) => (
      err.category === 'media'
      && err.conversationId === 'chat_b'
      && err.path === 'photos/bad.jpg'
    )), true);
  } finally {
    zipEntryProto.async = originalAsync;
    await deleteTestDatabase();
  }
});

test('ZIP-only and recent sync timestamps produce the supplied status labels', async () => {
  const { getSyncStatusMeta } = await import('./src/services/db.js');
  assert.equal(typeof getSyncStatusMeta, 'function');
  const now = Date.UTC(2026, 2, 12, 12);
  assert.deepEqual(getSyncStatusMeta({ lastSyncedAt: null }, now), {
    status: 'never', label: 'Chưa đồng bộ qua Extension (Dữ liệu từ ZIP)',
  });
  assert.deepEqual(getSyncStatusMeta({ lastSyncedAt: now - 60_000 }, now), {
    status: 'synced', label: 'Đồng bộ: 1 phút trước',
  });
  assert.deepEqual(getSyncStatusMeta({ lastSyncedAt: now - 2 * 86_400_000 }, now), {
    status: 'pending', label: 'Cần đồng bộ mới • Lần cuối: 2 ngày trước',
  });
});

test('a failed conversation metadata write does not remove an earlier import', async () => {
  const { importConversations, getConversations, getMessages } = await import('./src/services/db.js');
  assert.equal(typeof importConversations, 'function');
  await deleteTestDatabase();
  const baseConversation = {
    id: 'safe_chat', folderName: 'safe_chat', title: 'Saved title', participants: [],
    messages: [message(8, 8, 'A', 'saved')], sourcePath: 'messages/inbox/safe_chat',
    messageCount: 1, lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
  };
  await importConversations({ conversations: [baseConversation], media: [], errors: [] });
  const invalidConversation = {
    ...baseConversation,
    title: () => 'not cloneable',
    messages: [message(8, 9, 'A', 'new')],
  };
  const result = await importConversations({ conversations: [invalidConversation], media: [], errors: [] });
  const conversations = await getConversations();
  const messages = await getMessages('safe_chat');

  assert.equal(result.failed, 1);
  assert.equal(conversations.find(({ id }) => id === 'safe_chat').title, 'Saved title');
  assert.equal(messages.some(({ content }) => content === 'saved'), true);
});

test('an aborted message transaction does not report uncommitted imports', async () => {
  const { importConversations, openDB } = await import('./src/services/db.js');
  await deleteTestDatabase();
  const db = await openDB();
  const storePrototype = Object.getPrototypeOf(db.transaction('messages', 'readonly').objectStore('messages'));

  const originalPut = storePrototype.put;
  storePrototype.put = function abortNewMessage(value, ...args) {
    const request = originalPut.call(this, value, ...args);
    if (value?.content === 'new') this.transaction.abort();
    return request;
  };

  try {
    const result = await importConversations({
      conversations: [{
        id: 'aborted_chat', title: 'Aborted chat', participants,
        messages: [message(8, 8, 'A', 'new')], messageCount: 1,
      }],
      media: [], errors: [],
    });

    assert.equal(result.failed, 1);
    assert.equal(result.messagesImported, 0);
  } finally {
    storePrototype.put = originalPut;
    await deleteTestDatabase();
  }
});

test('import flow accepts case-insensitive ZIP extensions and rejects other files before parsing', async () => {
  const { importMetaZip } = await import('./src/utils/importFlow.js');
  const phases = [];
  let parseCalls = 0;
  const dependencies = {
    parse: async () => { parseCalls += 1; return { conversations: [], media: [], errors: [] }; },
    persist: async () => ({ conversationsImported: 0, duplicates: 0, failed: 0, errors: [] }),
    onPhase: (phase) => phases.push(phase),
  };

  await assert.rejects(importMetaZip({ name: 'messages.json' }, dependencies), /chọn tệp ZIP/i);
  assert.equal(parseCalls, 0);
  const result = await importMetaZip({ name: 'MESSAGES.ZIP' }, dependencies);
  assert.equal(parseCalls, 1);
  assert.deepEqual(phases, ['reading', 'saving', 'done']);
  assert.equal(result.conversationsImported, 0);
});

test('import flow keeps parsed file errors alongside persistence results', async () => {
  const { importMetaZip } = await import('./src/utils/importFlow.js');
  const result = await importMetaZip({ name: 'archive.zip' }, {
    parse: async () => ({ conversations: [{ id: 'chat' }], media: [], errors: [{ path: 'broken.json', category: 'json' }] }),
    persist: async (parsed) => ({ conversationsImported: parsed.conversations.length, duplicates: 0, failed: 0, errors: parsed.errors }),
  });
  assert.equal(result.conversationsImported, 1);
  assert.deepEqual(result.errors.map(({ path }) => path), ['broken.json']);
});

test('a real ZIP file flows through parsing into local IndexedDB', async () => {
  await deleteTestDatabase();
  const { importMetaZip } = await import('./src/utils/importFlow.js');
  const { getConversations, getMessages } = await import('./src/services/db.js');
  const buffer = await makeArchive((zip) => {
    zip.file('messages/inbox/integration_chat/message_1.json', JSON.stringify({
      title: 'Integration chat', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [message(8, 8, 'A', 'First'), message(8, 8, 'B', 'Second', 2)],
    }));
  });
  const file = new File([buffer], 'integration.zip', { type: 'application/zip' });
  const summary = await importMetaZip(file);
  const conversations = await getConversations();
  const storedMessages = await getMessages('integration_chat');

  assert.equal(summary.conversationsImported, 1);
  assert.equal(summary.messagesImported, 2);
  assert.equal(conversations[0].title, 'Integration chat');
  assert.equal(storedMessages.length, 2);
  assert.deepEqual(storedMessages.map(({ content }) => content), ['First', 'Second']);
  await deleteTestDatabase();
});

test('transcript search matches message text and sender while leaving reactions searchable', async () => {
  const { searchTranscript } = await import('./src/utils/transcriptSearch.js');
  const messages = [
    { id: '1', sender_name: 'Mai', content: 'Chúc mừng sinh nhật nhé' },
    { id: '2', sender_name: 'An', content: 'Reacted ❤️ to your message' },
    { id: '3', sender_name: 'Mai', content: 'Mai gửi ảnh' },
  ];
  assert.deepEqual(searchTranscript(messages, '  SINH NHẬT  ').map(({ id }) => id), ['1']);
  assert.deepEqual(searchTranscript(messages, 'mai').map(({ id }) => id), ['1', '3']);
  assert.deepEqual(searchTranscript(messages, 'reacted').map(({ id }) => id), ['2']);
  assert.deepEqual(searchTranscript(messages, '   '), []);
});

test('large transcript windows stay bounded and include the requested message', async () => {
  const { initialTranscriptWindow, transcriptWindow } = await import('./src/utils/transcriptSearch.js');
  assert.deepEqual(initialTranscriptWindow(1200, 400), { start: 800, end: 1200 });
  const window = transcriptWindow(1200, 377, 400);
  assert.deepEqual(window, { start: 177, end: 577 });
  assert.ok(window.start <= 377 && window.end > 377);
  assert.ok(window.end - window.start <= 400);
});

test('calculateConversationStats computes per-participant stats, fastest responder, and streak range', async () => {
  const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');
  // Day 8: A at 10:00:00, B replies at 10:05:00 (5 mins = 300s).
  // Day 8: B at 11:00:00, A replies at 11:15:00 (15 mins = 900s).
  // Day 9: A at 09:00:00, B replies at 09:01:00 (1 min = 60s).
  // Day 10: B at 12:00:00, A replies at 12:09:00 (9 mins = 540s).
  const messages = [
    message(8, 10, 'A', 'Hello B', 0, 0),
    message(8, 10, 'B', 'Hi A', 5, 0),
    message(8, 11, 'B', 'Are you there?', 0, 0),
    message(8, 11, 'A', 'Yes I am', 15, 0),
    message(9, 9, 'A', 'Good morning', 0, 0),
    message(9, 9, 'B', 'Morning!', 1, 0),
    message(10, 12, 'B', 'Lunch?', 0, 0),
    message(10, 12, 'A', 'Sure', 9, 0),
  ];
  const stats = calculateConversationStats(messages, [{ name: 'A' }, { name: 'B' }]);

  assert.equal(stats.totalMessages, 8);
  assert.equal(stats.participantStats['A'].messageCount, 4);
  assert.equal(stats.participantStats['B'].messageCount, 4);
  assert.equal(stats.participantStats['A'].messageRatio, 50);
  assert.equal(stats.participantStats['B'].messageRatio, 50);

  // B's responses: 5 mins, 1 min -> avg 3 mins
  assert.equal(stats.participantStats['B'].avgResponseMinutes, 3);
  assert.equal(stats.participantStats['B'].responseCount, 2);

  // A's responses: 15 mins, 9 mins -> avg 12 mins
  assert.equal(stats.participantStats['A'].avgResponseMinutes, 12);
  assert.equal(stats.participantStats['A'].responseCount, 2);

  // Overall average: (5 + 15 + 1 + 9) / 4 = 7.5 mins (hỗ trợ 1 chữ số thập phân)
  assert.equal(stats.avgResponseMinutes, 7.5);

  // B is faster than A
  assert.equal(stats.fastestResponder, 'B');

  // Streak: Day 8, 9, 10 is 3 consecutive days
  assert.equal(stats.maxStreak, 3);
  assert.ok(stats.maxStreakRange);
  assert.equal(stats.maxStreakRange.startDate, '08/03/2026');
  assert.equal(stats.maxStreakRange.endDate, '10/03/2026');
});

test('calculateConversationStats computes initiator after 3am, peak day, and word statistics', async () => {
  const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');

  const messages = [
    // Ngày chu kỳ 1 (Day 8):
    message(8, 2, 'A', 'Thức khuya nè bạn ơi'), // 2:00 AM -> thuộc cycle ngày 7
    message(8, 7, 'B', 'Chào buổi sáng bạn'), // 7:00 AM -> tin đầu tiên sau 3:00 AM của cycle ngày 8 -> B mở lời
    message(8, 7, 'A', 'Oke nha', 0, 5), // 5 giây sau -> response hợp lệ (0s - 8h) cho A!
    message(8, 12, 'B', 'Trưa nay ăn gì thế bạn ơi'),
    // Ngày chu kỳ 2 (Day 9):
    message(9, 8, 'A', 'Hôm nay đi cà phê không'), // 8:00 AM -> tin đầu tiên sau 3:00 AM của cycle ngày 9 -> A mở lời
    message(9, 8, 'B', 'Đi luôn', 1, 0),
  ];

  const stats = calculateConversationStats(messages, [{ name: 'A' }, { name: 'B' }]);

  // 1. Initiator stats: 2 chu kỳ (ngày 7 do tin 2am của A mở lời, ngày 8 B mở lời, ngày 9 A mở lời)
  assert.ok(stats.initiatorStats);
  assert.equal(stats.initiatorStats.totalSessions, 3);
  assert.equal(stats.participantStats['A'].initiatorCount, 2);
  assert.equal(stats.participantStats['B'].initiatorCount, 1);
  assert.equal(stats.initiatorStats.topInitiator, 'A');

  // 2. Peak day: Day 8 has 4 messages, Day 9 has 2 messages
  assert.ok(stats.peakDay);
  assert.equal(stats.peakDay.messageCount, 4);
  assert.equal(stats.peakDay.date, '08/03/2026');

  // 3. Word statistics:
  assert.ok(stats.totalWords > 0);
  assert.ok(stats.participantStats['A'].totalWords > 0);
  assert.ok(stats.participantStats['B'].totalWords > 0);
  assert.ok(stats.participantStats['A'].avgWordsPerMessage > 0);

  // 4. Fast response: 5 seconds response from A is counted
  assert.ok(stats.participantStats['A'].responseCount >= 1);
});

test('searchTranscript supports advance options: exactWord, caseSensitive, sender, hasMediaOnly', async () => {
  const { searchTranscript } = await import('./src/utils/transcriptSearch.js');

  const messages = [
    { sender_name: 'Minh', content: 'oke bạn nhé!' },
    { sender_name: 'Linh', content: 'cười vỡ bụng, joke này hay thật' },
    { sender_name: 'Minh', content: 'Hà Nội mùa này đẹp lắm' },
    { sender_name: 'Linh', content: 'hà nội hôm nay se lạnh', photos: [{ uri: 'photo1.jpg' }] },
  ];

  // 1. Contains vs Exact word
  const containsOke = searchTranscript(messages, 'oke', { matchMode: 'contains' });
  assert.equal(containsOke.length, 2); // 'oke bạn nhé!' và 'joke này hay thật'

  const exactOke = searchTranscript(messages, 'oke', { matchMode: 'exactWord' });
  assert.equal(exactOke.length, 1);
  assert.equal(exactOke[0].content, 'oke bạn nhé!');

  // 2. Case sensitive
  const caseInsensitive = searchTranscript(messages, 'Hà Nội', { caseSensitive: false });
  assert.equal(caseInsensitive.length, 2);

  const caseSensitive = searchTranscript(messages, 'Hà Nội', { caseSensitive: true });
  assert.equal(caseSensitive.length, 1);
  assert.equal(caseSensitive[0].content, 'Hà Nội mùa này đẹp lắm');

  // 3. Filter by sender
  const senderMinh = searchTranscript(messages, '', { sender: 'Minh' });
  assert.equal(senderMinh.length, 2);

  // 4. Filter by media attachments
  const mediaOnly = searchTranscript(messages, '', { hasMediaOnly: true });
  assert.equal(mediaOnly.length, 1);
  assert.equal(mediaOnly[0].sender_name, 'Linh');

  // 5. Exact word with emoticons/symbols (e.g. ':)')
  const emoticonMessages = [
    { content: ';)))) ok' },
    { content: ':))) uh' },
    { content: 'vậy hả :)' },
    { content: ':) ok' },
    { content: ':)' },
    { content: ':)))))) thật luôn hả' },
  ];
  const exactSmile = searchTranscript(emoticonMessages, ':)', { matchMode: 'exactWord' });
  assert.deepEqual(exactSmile.map((m) => m.content), [
    'vậy hả :)',
    ':) ok',
    ':)',
  ]);
});

test('calculateConversationStats fills all zero-message days between first and last active day', async () => {
  const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');
  // First day: March 1, Peak day: March 3 (3 messages), Last day: March 5
  // March 2 and March 4 have 0 messages
  const msgs = [
    message(1, 10, 'A', 'hello'),
    message(3, 10, 'B', 'msg 1'),
    message(3, 11, 'B', 'msg 2'),
    message(3, 12, 'A', 'msg 3'),
    message(5, 15, 'A', 'last msg'),
  ];
  const stats = calculateConversationStats(msgs, [{ name: 'A' }, { name: 'B' }]);

  // Peak day is March 3
  assert.equal(stats.peakDay.key, '2026-03-03');
  assert.equal(stats.peakDay.messageCount, 3);

  // Timeline spans from 2026-03-01 to 2026-03-05 (5 continuous days)
  assert.equal(stats.timelineDaily.length, 5);
  assert.deepEqual(stats.timelineDaily.map((d) => d.key), [
    '2026-03-01',
    '2026-03-02',
    '2026-03-03',
    '2026-03-04',
    '2026-03-05',
  ]);

  // Days 2 and 4 have 0 messages
  assert.equal(stats.timelineDaily[1].daily, 0);
  assert.equal(stats.timelineDaily[1].cumulative, 1);
  assert.equal(stats.timelineDaily[1].bySender.A, 0);
  assert.equal(stats.timelineDaily[1].bySender.B, 0);

  assert.equal(stats.timelineDaily[3].daily, 0);
  assert.equal(stats.timelineDaily[3].cumulative, 4);

  // Active days list has only 3 days
  assert.equal(stats.timelineDailyActive.length, 3);
  assert.deepEqual(stats.timelineDailyActive.map((d) => d.key), [
    '2026-03-01',
    '2026-03-03',
    '2026-03-05',
  ]);
});

test('extractMediaItems properly extracts all attachment kinds and metadata', async () => {
  const { extractMediaItems } = await import('./src/utils/mediaExtractor.js');

  const ts = new Date(2026, 4, 15, 14, 30).getTime(); // 15/05/2026 14:30
  const sampleMessages = [
    {
      timestamp_ms: ts,
      sender_name: 'Minh',
      photos: [{ uri: 'your_instagram_activity/messages/inbox/minh_123/photos/sunset.jpg' }],
      videos: [{ uri: 'your_instagram_activity/messages/inbox/minh_123/videos/trip.mp4' }],
    },
    {
      timestamp_ms: ts + 3600000,
      sender_name: 'Linh',
      audio_files: [{ uri: 'your_instagram_activity/messages/inbox/minh_123/audio/voice.mp3' }],
      files: [{ uri: 'your_instagram_activity/messages/inbox/minh_123/files/report.pdf' }],
    },
    {
      timestamp_ms: ts + 7200000,
      sender_name: 'Minh',
      content: 'Chỉ là tin nhắn chữ bình thường',
    },
  ];

  const extracted = extractMediaItems(sampleMessages);
  assert.equal(extracted.length, 4);

  // Check kinds
  assert.equal(extracted[0].kind, 'image');
  assert.equal(extracted[0].name, 'sunset.jpg');
  assert.equal(extracted[0].senderName, 'Minh');
  assert.equal(extracted[0].dayKey, '2026-05-15');

  assert.equal(extracted[1].kind, 'video');
  assert.equal(extracted[1].name, 'trip.mp4');

  assert.equal(extracted[2].kind, 'audio');
  assert.equal(extracted[2].name, 'voice.mp3');
  assert.equal(extracted[2].senderName, 'Linh');

  assert.equal(extracted[3].kind, 'file');
  assert.equal(extracted[3].name, 'report.pdf');
});

test('buildMemoriesCalendar generates descending monthly grids with Monday offset and streak tags', async () => {
  const { buildMemoriesCalendar } = await import('./src/utils/mediaExtractor.js');

  // Create messages spanning across May 2026 and June 2026
  const may10 = new Date(2026, 4, 10, 10, 0).getTime();
  const june5 = new Date(2026, 5, 5, 12, 0).getTime();

  const msgs = [
    {
      timestamp_ms: may10,
      sender_name: 'Minh',
      photos: [{ uri: 'photo_may10.jpg' }],
    },
    {
      timestamp_ms: june5,
      sender_name: 'Linh',
      photos: [{ uri: 'photo_june5_1.jpg' }, { uri: 'photo_june5_2.jpg' }],
    },
  ];

  const streakRange = { startKey: '2026-05-08', endKey: '2026-05-12' };
  const calendar = buildMemoriesCalendar(msgs, streakRange);

  assert.equal(calendar.totalMedia, 3);
  assert.equal(calendar.totalMediaDays, 2);

  // Months are ordered newest first: June 2026 then May 2026
  assert.equal(calendar.months.length, 2);
  assert.equal(calendar.months[0].monthKey, '2026-06');
  assert.equal(calendar.months[0].mediaCount, 2);
  assert.equal(calendar.months[1].monthKey, '2026-05');
  assert.equal(calendar.months[1].mediaCount, 1);

  // Verify June 2026 first day offset (June 1, 2026 was a Monday -> 0 empty slots)
  const juneFirstEmptySlots = calendar.months[0].days.filter((d) => d.type === 'empty').length;
  const june1Day = new Date(2026, 5, 1).getDay(); // 1 = Monday
  const expectedJuneOffset = (june1Day + 6) % 7;
  assert.equal(juneFirstEmptySlots, expectedJuneOffset);

  // Verify streak flag on May 10 (inside streak range 2026-05-08 to 2026-05-12)
  const mayDays = calendar.months[1].days.filter((d) => d.type === 'day');
  const may10Cell = mayDays.find((d) => d.dayKey === '2026-05-10');
  assert.ok(may10Cell);
  assert.equal(may10Cell.hasMedia, true);
  assert.equal(may10Cell.isStreak, true);
  assert.equal(may10Cell.mediaCount, 1);

  // June 5 is outside the streak range
  const juneDays = calendar.months[0].days.filter((d) => d.type === 'day');
  const june5Cell = juneDays.find((d) => d.dayKey === '2026-06-05');
  assert.ok(june5Cell);
  assert.equal(june5Cell.hasMedia, true);
  assert.equal(june5Cell.isStreak, false);
  assert.equal(june5Cell.mediaCount, 2);
});

test('buildMemoriesCalendar handles massive message counts without stack overflow or blank-out', async () => {
  const { buildMemoriesCalendar } = await import('./src/utils/mediaExtractor.js');

  // 150,000 messages (would previously crash with RangeError: Maximum call stack size exceeded)
  const hugeMsgs = Array.from({ length: 150000 }, (_, i) => ({
    timestamp_ms: 1700000000000 + i * 1000,
    content: `Tin nhắn thứ ${i}`,
  }));

  // Pure text chat
  const emptyRes = buildMemoriesCalendar(hugeMsgs);
  assert.equal(emptyRes.totalMedia, 0);
  assert.equal(emptyRes.months.length, 0);

  // Add 3 media items across 2 different months
  const tsMay = new Date(2026, 4, 15, 12, 0).getTime();
  const tsJune = new Date(2026, 5, 20, 15, 0).getTime();
  hugeMsgs[10].timestamp_ms = tsMay;
  hugeMsgs[10].photos = [{ uri: 'photo_may.jpg' }];

  hugeMsgs[50000].timestamp_ms = tsJune;
  hugeMsgs[50000].videos = [{ uri: 'video_june.mp4' }];

  hugeMsgs[120000].timestamp_ms = tsJune + 3600000;
  hugeMsgs[120000].photos = [{ uri: 'photo_june_2.jpg' }];

  const res = buildMemoriesCalendar(hugeMsgs);
  assert.equal(res.totalMedia, 3);
  assert.equal(res.totalMediaDays, 2);
  assert.equal(res.months.length, 2);
  assert.equal(res.months[0].monthKey, '2026-06');
  assert.equal(res.months[0].mediaCount, 2);
  assert.equal(res.months[1].monthKey, '2026-05');
  assert.equal(res.months[1].mediaCount, 1);
});

test('extractMediaItems preserves messageId linking each attachment to its parent message', async () => {
  const { extractMediaItems } = await import('./src/utils/mediaExtractor.js');

  const messages = [
    {
      id: 'custom_msg_id_101',
      timestamp_ms: 1700000000000,
      sender_name: 'Minh',
      photos: [{ uri: 'photos/vacation.jpg' }],
    },
    {
      timestamp_ms: 1700000001000,
      sender_name: 'Lan',
      content: 'Chỉ có văn bản',
    },
    {
      // No explicit id: should fallback to `${rawTimestamp}-${index}`
      timestamp_ms: 1700000002000,
      sender_name: 'Minh',
      videos: [{ uri: 'videos/sunset.mp4' }],
      audio_files: [{ uri: 'audio/voice.mp3' }],
    },
  ];

  const items = extractMediaItems(messages);
  assert.equal(items.length, 3);

  // Item 1 inherits explicit message.id
  assert.equal(items[0].messageId, 'custom_msg_id_101');
  assert.equal(items[0].name, 'vacation.jpg');
  assert.equal(items[0].kind, 'image');

  // Item 2 & 3 inherit the fallback index key
  assert.equal(items[1].messageId, '1700000002000-2');
  assert.equal(items[1].kind, 'video');

  assert.equal(items[2].messageId, '1700000002000-2');
  assert.equal(items[2].kind, 'audio');
});

test('conversation sorting properly sorts by recent and messageCount descending', async () => {
  const sampleConversations = [
    { id: '1', title: 'Nhóm Bạn Thân', lastTimestamp: 1000, messageCount: 500 },
    { id: '2', title: 'Gia Đình', lastTimestamp: 3000, messageCount: 150 },
    { id: '3', title: 'Công Việc', lastTimestamp: 2000, messageCount: 800 },
    { id: '4', title: 'Không Hoạt Động', lastTimestamp: null, messageCount: 0 },
  ];

  // Sort by recent: lastTimestamp descending
  const byRecent = [...sampleConversations].sort((a, b) => {
    const timeDiff = (b.lastTimestamp || 0) - (a.lastTimestamp || 0);
    if (timeDiff !== 0) return timeDiff;
    const countDiff = (b.messageCount || 0) - (a.messageCount || 0);
    if (countDiff !== 0) return countDiff;
    return String(a.title || '').localeCompare(String(b.title || ''), 'vi');
  });

  assert.deepEqual(byRecent.map((c) => c.id), ['2', '3', '1', '4']);

  // Sort by count: messageCount descending
  const byCount = [...sampleConversations].sort((a, b) => {
    const diff = (b.messageCount || 0) - (a.messageCount || 0);
    if (diff !== 0) return diff;
    const timeDiff = (b.lastTimestamp || 0) - (a.lastTimestamp || 0);
    if (timeDiff !== 0) return timeDiff;
    return String(a.title || '').localeCompare(String(b.title || ''), 'vi');
  });

  assert.deepEqual(byCount.map((c) => c.id), ['3', '1', '2', '4']);
});

test('transcript window correctly bounds around target initial message for jump-to-message', async () => {
  const { transcriptWindow } = await import('./src/utils/transcriptSearch.js');

  const totalMessages = 1000;
  const targetIndex = 540;
  const pageSize = 400;

  const window = transcriptWindow(totalMessages, targetIndex, pageSize);

  assert.ok(targetIndex >= window.start);
  assert.ok(targetIndex < window.end);
  assert.equal(window.end - window.start, pageSize);
  assert.equal(window.start, 340);
  assert.equal(window.end, 740);
});

test('parseMetaZip resolves sticker_reaction media across activity photos and wrapper folders', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  const archive = await makeArchive(async (zip) => {
    zip.file('backup_root/your_instagram_activity/messages/inbox/chat_1/message_1.json', JSON.stringify({
      title: 'Sticker Chat',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        {
          sender_name: 'A',
          timestamp_ms: 1000,
          content: 'hi',
          reactions: [
            {
              reaction: '',
              sticker_reaction: { uri: 'your_instagram_activity/messages/photos/sticker_1.webp' },
              actor: 'B',
              timestamp: 1784820895,
            },
            {
              reaction: '❤️',
              actor: 'A',
            },
          ],
        },
        {
          sender_name: 'B',
          timestamp_ms: 2000,
          reactions: [
            {
              reaction: '',
              sticker_reaction: { uri: 'your_instagram_activity/messages/photos/sticker_1.webp' },
              actor: 'A',
              timestamp: 1784820899,
            },
          ],
        },
      ],
    }));
    zip.file('backup_root/your_instagram_activity/messages/photos/sticker_1.webp', Uint8Array.from([9, 8, 7, 6]));
  });

  const result = await parseMetaZip(archive);
  assert.equal(result.errors.length, 0);
  assert.equal(result.media.length, 1);
  assert.equal(result.media[0].path, 'your_instagram_activity/messages/photos/sticker_1.webp');
  assert.equal(result.media[0].mimeType, 'image/webp');
  assert.equal(result.media[0].blob.size, 4);
});

test('messageDisplay parses safe URLs, Instagram share cards, content links, and grouped reactions', async () => {
  const {
    parseSafeHttpUrl,
    tokenizeMessageContent,
    extractShareMetadata,
    extractContentUrls,
    normalizeReactions,
    groupReactions,
    buildSearchResultSnippet,
  } = await import('./src/utils/messageDisplay.js');

  assert.equal(parseSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(parseSafeHttpUrl('https://www.instagram.com/reel/DaI4urQBvFr/')?.hostname, 'www.instagram.com');

  const tokens = tokenizeMessageContent('Tìm hiểu thêm(https://privacycenter.instagram.com/guide/generative-ai/?entry_point=home) hoặc https://example.com/wiki/Foo_(bar).');
  assert.deepEqual(
    tokens.filter((t) => t.type === 'link').map((t) => t.href),
    [
      'https://privacycenter.instagram.com/guide/generative-ai/?entry_point=home',
      'https://example.com/wiki/Foo_(bar)',
    ],
  );
  assert.equal(tokens.at(-1).value, '.');

  const reelShare = extractShareMetadata({
    content: 'Bạn đã gửi một file đính kèm.',
    share: {
      link: 'https://www.instagram.com/reel/DaI4urQBvFr/?id=123',
      share_text: 'Funny reel #fyp',
      original_content_owner: 'koltonsmitty',
    },
  });
  assert.equal(reelShare.classified.kind, 'ig-reel');
  assert.equal(reelShare.classified.label, 'Instagram Reel');
  assert.equal(reelShare.owner, 'koltonsmitty');
  assert.equal(reelShare.text, 'Funny reel #fyp');

  const storyShare = extractShareMetadata({
    content: 'ok',
    share: { link: 'https://www.instagram.com/stories/hieu.nht0/3961936991386536857' },
  });
  assert.equal(storyShare.classified.kind, 'ig-story');
  assert.equal(storyShare.owner, 'hieu.nht0');

  const gifShare = extractShareMetadata({
    share: { link: 'https://media3.giphy.com/media/abc/200.gif', original_content_owner: 'arpecx' },
  });
  assert.equal(gifShare.classified.kind, 'gif');
  assert.equal(gifShare.classified.isDirectImage, true);

  const unavailableShare = extractShareMetadata({
    share: { original_content_owner: 'nagih.graphy' },
  });
  assert.equal(unavailableShare.classified.kind, 'share-unavailable');
  assert.equal(unavailableShare.owner, 'nagih.graphy');
  assert.equal(unavailableShare.link, '');

  const contentLinks = extractContentUrls(
    'Xem https://www.instagram.com/reel/DaI4urQBvFr/?id=123 và https://www.cgv.vn/promo/',
    'https://www.instagram.com/reel/DaI4urQBvFr/?id=123',
  );
  assert.equal(contentLinks.length, 1);
  assert.equal(contentLinks[0].classified.domain, 'cgv.vn');

  const grouped = groupReactions(normalizeReactions({
    reactions: [
      { reaction: '❤', actor: 'Phú Nguyên' },
      { reaction: '❤', actor: 'Trung Hiếu', timestamp: 1781631408 },
      { reaction: '', sticker_reaction: { uri: 'your_instagram_activity/messages/photos/123.jpg' }, actor: 'Phú Nguyên', timestamp: 1787585281 },
    ],
  }));
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].type, 'emoji');
  assert.equal(grouped[0].entries.length, 2);
  assert.equal(grouped[0].entries[1].timestampMs, 1781631408000);
  assert.equal(grouped[1].type, 'sticker');
  assert.equal(grouped[1].uri, 'your_instagram_activity/messages/photos/123.jpg');

  assert.equal(
    buildSearchResultSnippet({
      content: 'Bạn đã gửi một file đính kèm.',
      share: {
        link: 'https://www.instagram.com/reel/DaI4urQBvFr/',
        share_text: 'Funny reel',
        original_content_owner: 'koltonsmitty',
      },
    }),
    'Instagram Reel · @koltonsmitty: Funny reel',
  );
});

test('re-importing into an existing conversation preserves total messageCount, merges participants, and keeps real title', async () => {
  await deleteTestDatabase();
  const { importConversations, getConversations, getMessages } = await import('./src/services/db.js');

  await importConversations({
    errors: [],
    conversations: [{
      id: 'chat_merge',
      folderName: 'chat_merge_folder',
      title: 'Hội thoại Gốc',
      participants: [{ name: 'An' }, { name: 'Bình' }],
      messages: [
        message(8, 8, 'An', 'tin 1'),
        message(8, 9, 'Bình', 'tin 2'),
      ],
      sourcePath: 'messages/inbox/chat_merge_folder',
      messageCount: 2,
      lastTimestamp: localStamp(8, 9),
      lastSyncedAt: null,
      source: 'zip',
    }],
    media: [],
  });

  // Second import contains 1 duplicate + 1 new message (2 messages in batch, 3 total in DB)
  // and falls back to folderName as title while adding participant 'Chi'.
  const secondSummary = await importConversations({
    errors: [],
    conversations: [{
      id: 'chat_merge',
      folderName: 'chat_merge_folder',
      title: 'chat_merge_folder',
      participants: [{ name: 'Bình' }, { name: 'Chi' }],
      messages: [
        message(8, 9, 'Bình', 'tin 2'),
        message(8, 10, 'Chi', 'tin 3'),
      ],
      sourcePath: 'messages/inbox/chat_merge_folder',
      messageCount: 2,
      lastTimestamp: localStamp(8, 10),
      lastSyncedAt: null,
      source: 'zip',
    }],
    media: [],
  });

  const savedConversations = await getConversations();
  const savedMessages = await getMessages('chat_merge');
  const conv = savedConversations.find((item) => item.id === 'chat_merge');

  assert.equal(secondSummary.messagesImported, 1);
  assert.equal(secondSummary.duplicates, 1);
  assert.equal(savedMessages.length, 3);
  assert.equal(conv.messageCount, 3);
  assert.equal(conv.title, 'Hội thoại Gốc');
  assert.deepEqual(conv.participants.map((p) => p.name), ['An', 'Bình', 'Chi']);
  await deleteTestDatabase();
});

test('parseMetaZip assigns accurate MIME types for heic, m4v, and wav attachments', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  const folder = 'messages/inbox/mime_chat';
  const archive = await makeArchive(async (zip) => {
    zip.file(`${folder}/message_1.json`, JSON.stringify({
      title: 'MIME Check',
      participants: [{ name: 'A' }],
      messages: [{
        sender_name: 'A',
        timestamp_ms: 1700000000000,
        photos: [{ uri: 'photos/pic.heic' }],
        videos: [{ uri: 'videos/clip.m4v' }],
        audio_files: [{ uri: 'audio/voice.wav' }],
      }],
    }));
    zip.file(`${folder}/photos/pic.heic`, Uint8Array.from([1, 2, 3]));
    zip.file(`${folder}/videos/clip.m4v`, Uint8Array.from([4, 5, 6]));
    zip.file(`${folder}/audio/voice.wav`, Uint8Array.from([7, 8, 9]));
  });

  const result = await parseMetaZip(archive);
  const byPath = new Map(result.media.map((item) => [item.path, item]));
  assert.equal(byPath.get('photos/pic.heic')?.mimeType, 'image/heic');
  assert.equal(byPath.get('videos/clip.m4v')?.mimeType, 'video/x-m4v');
  assert.equal(byPath.get('audio/voice.wav')?.mimeType, 'audio/wav');
});

test('calculateConversationStatsJs guards against pathological date spans > 200,000 days in parity with WASM', async () => {
  const { calculateConversationStatsJs, calculateConversationStatsWasm } = await import('./src/utils/statsCalculator.js');
  const { initWasm } = await import('./src/wasm/loader.js');
  await initWasm();

  const spanMessages = [
    { sender_name: 'A', content: 'early', timestamp_ms: Date.UTC(1970, 0, 1, 10, 0, 0) },
    { sender_name: 'B', content: 'far future', timestamp_ms: Date.UTC(2600, 0, 1, 10, 0, 0) },
  ];
  const jsStats = calculateConversationStatsJs(spanMessages, ['A', 'B']);
  const wasmStats = calculateConversationStatsWasm(spanMessages, ['A', 'B']);

  assert.equal(jsStats.timelineDaily.length, 2);
  assert.deepStrictEqual(wasmStats, jsStats);
});

test('settings helpers default allowExternalMediaPreview and mediaSizes, clamp values, and apply CSS vars', async () => {
  const {
    DEFAULT_SETTINGS,
    MEDIA_SIZE_LIMITS,
    SETTINGS_STORAGE_KEY,
    applyMediaSizeSettings,
    loadAppSettings,
    saveAppSettings,
  } = await import('./src/utils/settings.js');

  const prevStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;
  const store = new Map();
  const cssVars = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  globalThis.document = {
    documentElement: {
      style: {
        setProperty: (name, value) => cssVars.set(name, value),
      },
    },
  };

  try {
    assert.deepEqual(loadAppSettings(), {
      language: 'vi',
      allowExternalMediaPreview: false,
      externalMediaPolicy: {
        ...DEFAULT_SETTINGS.externalMediaPolicy,
        customDomains: [],
      },
      analysis: { ...DEFAULT_SETTINGS.analysis },
      mediaSizes: { ...DEFAULT_SETTINGS.mediaSizes },
    });

    // Backward compatibility: older stored JSON without mediaSizes, analysis, externalMediaPolicy, or language
    store.set(SETTINGS_STORAGE_KEY, JSON.stringify({ allowExternalMediaPreview: true }));
    assert.deepEqual(loadAppSettings(), {
      language: 'vi',
      allowExternalMediaPreview: true,
      externalMediaPolicy: {
        ...DEFAULT_SETTINGS.externalMediaPolicy,
        customDomains: [],
      },
      analysis: { ...DEFAULT_SETTINGS.analysis },
      mediaSizes: { ...DEFAULT_SETTINGS.mediaSizes },
    });

    // Independent persistence & clamping for gif, sticker, image, video
    const saved = saveAppSettings({
      allowExternalMediaPreview: true,
      mediaSizes: {
        gif: 360,
        sticker: 9999,
        image: 10,
        video: 'not-a-number',
      },
    });
    assert.deepEqual(saved, {
      language: 'vi',
      allowExternalMediaPreview: true,
      externalMediaPolicy: {
        ...DEFAULT_SETTINGS.externalMediaPolicy,
        customDomains: [],
      },
      analysis: { ...DEFAULT_SETTINGS.analysis },
      mediaSizes: {
        gif: 360,
        sticker: MEDIA_SIZE_LIMITS.sticker.max,
        image: MEDIA_SIZE_LIMITS.image.min,
        video: MEDIA_SIZE_LIMITS.video.default,
      },
    });
    assert.deepEqual(loadAppSettings(), saved);

    applyMediaSizeSettings(saved);
    assert.equal(cssVars.get('--media-gif-max-width'), '360px');
    assert.equal(cssVars.get('--media-gif-max-height'), '270px');
    assert.equal(cssVars.get('--media-sticker-size'), `${MEDIA_SIZE_LIMITS.sticker.max}px`);
    assert.equal(cssVars.get('--media-sticker-radius'), '8px');
    assert.equal(cssVars.get('--media-image-max-width'), `${MEDIA_SIZE_LIMITS.image.min}px`);
    assert.equal(cssVars.get('--media-video-max-width'), `${MEDIA_SIZE_LIMITS.video.default}px`);

    store.set(SETTINGS_STORAGE_KEY, '{corrupt json');
    assert.deepEqual(loadAppSettings(), {
      language: 'vi',
      allowExternalMediaPreview: false,
      externalMediaPolicy: {
        ...DEFAULT_SETTINGS.externalMediaPolicy,
        customDomains: [],
      },
      analysis: { ...DEFAULT_SETTINGS.analysis },
      mediaSizes: { ...DEFAULT_SETTINGS.mediaSizes },
    });
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test('transcriptWindow stays full pageSize when jumping near the end of a conversation', async () => {
  const { transcriptWindow } = await import('./src/utils/transcriptSearch.js');

  assert.deepEqual(transcriptWindow(1000, 990, 400), { start: 600, end: 1000 });
  assert.deepEqual(transcriptWindow(1000, 10, 400), { start: 0, end: 400 });
  assert.deepEqual(transcriptWindow(1200, 377, 400), { start: 177, end: 577 });
  assert.deepEqual(transcriptWindow(250, 240, 400), { start: 0, end: 250 });
});

test('wordAnalysis consolidates fallback implementation and encoding avoids deprecated escape()', async () => {
  const wordMain = await import('./src/utils/wordAnalysis.js');
  const wordFallback = await import('./src/utils/wordAnalysis.fallback.js');
  assert.strictEqual(wordMain.analyzeVocabularyJs, wordFallback.analyzeVocabularyJs);
  assert.strictEqual(wordMain.isSystemMessageTextJs, wordFallback.isSystemMessageTextJs);

  const { readFile } = await import('node:fs/promises');
  const encodingSource = await readFile(new URL('./src/utils/encoding.js', import.meta.url), 'utf8');
  assert.doesNotMatch(encodingSource, /\bescape\s*\(/);
});

test('parseMetaZip reads message_requests, archived_threads, filtered_threads, and merges inbox with e2ee_cutover', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');

  const archive = await makeArchive(async (zip) => {
    zip.file('messages/inbox/duo_99/message_1.json', JSON.stringify({
      title: 'Hội thoại chính',
      participants: [{ name: 'An' }, { name: 'Bình' }],
      messages: [
        { sender_name: 'An', timestamp_ms: 2000, content: 'tin inbox', photos: [{ uri: 'photos/in.jpg' }] },
      ],
    }));
    zip.file('messages/inbox/duo_99/photos/in.jpg', Uint8Array.from([1, 2]));

    zip.file('messages/e2ee_cutover/duo_99/message_1.json', JSON.stringify({
      title: 'duo_99',
      participants: [{ name: 'An' }, { name: 'Bình' }],
      messages: [
        { sender_name: 'Bình', timestamp_ms: 1000, content: 'tin cutover', photos: [{ uri: 'photos/old.jpg' }] },
      ],
    }));
    zip.file('messages/e2ee_cutover/duo_99/photos/old.jpg', Uint8Array.from([3, 4, 5]));

    zip.file('messages/message_requests/req_1/message_1.json', JSON.stringify({
      title: 'Người lạ',
      participants: [{ name: 'Khách' }],
      messages: [{ sender_name: 'Khách', timestamp_ms: 3000, content: 'chào bạn' }],
    }));

    zip.file('messages/archived_threads/arch_2/message_1.json', JSON.stringify({
      title: 'Lưu trữ',
      participants: [{ name: 'Cũ' }],
      messages: [{ sender_name: 'Cũ', timestamp_ms: 4000, content: 'đã lưu trữ' }],
    }));

    zip.file('messages/filtered_threads/filt_3/message_1.json', JSON.stringify({
      title: 'Bị lọc',
      participants: [{ name: 'Lọc' }],
      messages: [{ sender_name: 'Lọc', timestamp_ms: 5000, content: 'tin lọc' }],
    }));
  });

  const result = await parseMetaZip(archive);
  assert.equal(result.errors.length, 0);
  assert.equal(result.conversations.length, 4);

  const merged = result.conversations.find((c) => c.id === 'duo_99');
  assert.equal(merged.threadCategory, 'inbox');
  assert.equal(merged.title, 'Hội thoại chính');
  assert.deepEqual(merged.messages.map((m) => m.content), ['tin cutover', 'tin inbox']);
  assert.equal(result.media.filter((m) => m.conversationId === 'duo_99').length, 2);

  assert.equal(result.conversations.find((c) => c.id === 'req_1')?.threadCategory, 'message_requests');
  assert.equal(result.conversations.find((c) => c.id === 'arch_2')?.threadCategory, 'archived_threads');
  assert.equal(result.conversations.find((c) => c.id === 'filt_3')?.threadCategory, 'filtered_threads');
});

test('parseMetaZip keeps identical relative media paths distinct across merged inbox and e2ee_cutover folders in either order', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  const { importConversations, getMedia } = await import('./src/services/db.js');

  for (const cutoverFirst of [false, true]) {
    await deleteTestDatabase();
    const archive = await makeArchive(async (zip) => {
      const addInbox = () => {
        zip.file('messages/inbox/duo_99/message_1.json', JSON.stringify({
          title: 'Merged Same Name',
          participants: [{ name: 'An' }, { name: 'Bình' }],
          messages: [
            { sender_name: 'An', timestamp_ms: 2000, content: 'inbox pic', photos: [{ uri: 'photos/1.jpg' }] },
          ],
        }));
        zip.file('messages/inbox/duo_99/photos/1.jpg', Uint8Array.from([1, 1, 1]));
      };
      const addCutover = () => {
        zip.file('messages/e2ee_cutover/duo_99/message_1.json', JSON.stringify({
          title: 'duo_99',
          participants: [{ name: 'An' }, { name: 'Bình' }],
          messages: [
            { sender_name: 'Bình', timestamp_ms: 1000, content: 'cutover pic', photos: [{ uri: 'photos/1.jpg' }] },
          ],
        }));
        zip.file('messages/e2ee_cutover/duo_99/photos/1.jpg', Uint8Array.from([9, 9, 9, 9]));
      };
      if (cutoverFirst) {
        addCutover();
        addInbox();
      } else {
        addInbox();
        addCutover();
      }
    });

    const parsed = await parseMetaZip(archive);
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.media.length, 2, `expected 2 distinct media blobs (cutoverFirst=${cutoverFirst})`);

    await importConversations(parsed);
    const conv = parsed.conversations[0];
    const cutoverMsg = conv.messages.find((m) => m.content === 'cutover pic');
    const inboxMsg = conv.messages.find((m) => m.content === 'inbox pic');
    assert.notEqual(cutoverMsg.photos[0].uri, inboxMsg.photos[0].uri);

    const cutoverBlob = await getMedia('duo_99', cutoverMsg.photos[0].uri);
    const inboxBlob = await getMedia('duo_99', inboxMsg.photos[0].uri);
    assert.equal(cutoverBlob.size, 4);
    assert.equal(inboxBlob.size, 3);
    assert.deepEqual([...new Uint8Array(await cutoverBlob.arrayBuffer())], [9, 9, 9, 9]);
    assert.deepEqual([...new Uint8Array(await inboxBlob.arrayBuffer())], [1, 1, 1]);
  }
  await deleteTestDatabase();
});

test('parseMetaZip strips wrapper root from disambiguated paths on merged wrapped archives', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  const archive = await makeArchive(async (zip) => {
    zip.file('backup_root/your_instagram_activity/messages/inbox/duo_w/message_1.json', JSON.stringify({
      title: 'Wrapped Merged',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'A', timestamp_ms: 2000, photos: [{ uri: 'photos/1.jpg' }] },
      ],
    }));
    zip.file('backup_root/your_instagram_activity/messages/inbox/duo_w/photos/1.jpg', Uint8Array.from([1, 2]));
    zip.file('backup_root/your_instagram_activity/messages/e2ee_cutover/duo_w/message_1.json', JSON.stringify({
      title: 'duo_w',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'B', timestamp_ms: 1000, photos: [{ uri: 'photos/1.jpg' }] },
      ],
    }));
    zip.file('backup_root/your_instagram_activity/messages/e2ee_cutover/duo_w/photos/1.jpg', Uint8Array.from([3, 4, 5]));
  });

  const parsed = await parseMetaZip(archive);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.media.length, 2);
  assert.deepEqual(
    parsed.media.map((m) => m.path).sort(),
    [
      'your_instagram_activity/messages/e2ee_cutover/duo_w/photos/1.jpg',
      'your_instagram_activity/messages/inbox/duo_w/photos/1.jpg',
    ],
  );
});

test('parseMetaZip keeps relative missing media scoped to its chunk folder on merged archives', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  const archive = await makeArchive(async (zip) => {
    zip.file('messages/inbox/duo_miss/message_1.json', JSON.stringify({
      title: 'Missing In Inbox',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'A', timestamp_ms: 2000, content: 'inbox missing', photos: [{ uri: 'photos/1.jpg' }] },
      ],
    }));
    zip.file('messages/e2ee_cutover/duo_miss/message_1.json', JSON.stringify({
      title: 'duo_miss',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'B', timestamp_ms: 1000, content: 'cutover present', photos: [{ uri: 'photos/1.jpg' }] },
      ],
    }));
    zip.file('messages/e2ee_cutover/duo_miss/photos/1.jpg', Uint8Array.from([9, 8, 7]));
  });

  const parsed = await parseMetaZip(archive);
  const inboxMsg = parsed.conversations[0].messages.find((m) => m.content === 'inbox missing');
  const cutoverMsg = parsed.conversations[0].messages.find((m) => m.content === 'cutover present');
  assert.equal(inboxMsg.photos[0].uri, 'photos/1.jpg');
  assert.equal(cutoverMsg.photos[0].uri, 'messages/e2ee_cutover/duo_miss/photos/1.jpg');
  assert.equal(parsed.media.length, 1);
  assert.equal(parsed.errors.some((e) => e.category === 'media' && e.path === 'photos/1.jpg'), true);
});

test('parseMetaZip preserves both entries when a merged archive mixes wrapped and unwrapped roots', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  const archive = await makeArchive(async (zip) => {
    zip.file('backup_root/messages/inbox/duo_mix/message_1.json', JSON.stringify({
      title: 'Mixed Roots',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'A', timestamp_ms: 1000, content: 'wrapped', photos: [{ uri: 'photos/1.jpg' }] },
      ],
    }));
    zip.file('backup_root/messages/inbox/duo_mix/photos/1.jpg', Uint8Array.from([1, 2]));
    zip.file('messages/inbox/duo_mix/message_1.json', JSON.stringify({
      title: 'duo_mix',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'B', timestamp_ms: 2000, content: 'unwrapped', photos: [{ uri: 'photos/1.jpg' }] },
      ],
    }));
    zip.file('messages/inbox/duo_mix/photos/1.jpg', Uint8Array.from([3, 4, 5]));
  });

  const parsed = await parseMetaZip(archive);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.media.length, 2);
  const wrappedMsg = parsed.conversations[0].messages.find((m) => m.content === 'wrapped');
  const unwrappedMsg = parsed.conversations[0].messages.find((m) => m.content === 'unwrapped');
  assert.equal(wrappedMsg.photos[0].uri, 'backup_root/messages/inbox/duo_mix/photos/1.jpg');
  assert.equal(unwrappedMsg.photos[0].uri, 'messages/inbox/duo_mix/photos/1.jpg');
});

test('parseMetaZip keeps canonical Meta media URIs distinct across wrapped and unwrapped mixed roots', async () => {
  const { parseMetaZip } = await import('./src/utils/zipParser.js');
  const archive = await makeArchive(async (zip) => {
    zip.file('backup_root/messages/inbox/duo_cmix/message_1.json', JSON.stringify({
      title: 'Canonical Mixed',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'A', timestamp_ms: 1000, content: 'wrapped', photos: [{ uri: 'messages/inbox/duo_cmix/photos/1.jpg' }] },
      ],
    }));
    zip.file('backup_root/messages/inbox/duo_cmix/photos/1.jpg', Uint8Array.from([1, 2]));
    zip.file('messages/inbox/duo_cmix/message_1.json', JSON.stringify({
      title: 'duo_cmix',
      participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'B', timestamp_ms: 2000, content: 'unwrapped', photos: [{ uri: 'messages/inbox/duo_cmix/photos/1.jpg' }] },
      ],
    }));
    zip.file('messages/inbox/duo_cmix/photos/1.jpg', Uint8Array.from([3, 4, 5]));
  });

  const parsed = await parseMetaZip(archive);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.media.length, 2);
  const wrappedMsg = parsed.conversations[0].messages.find((m) => m.content === 'wrapped');
  const unwrappedMsg = parsed.conversations[0].messages.find((m) => m.content === 'unwrapped');
  assert.equal(wrappedMsg.photos[0].uri, 'backup_root/messages/inbox/duo_cmix/photos/1.jpg');
  assert.equal(unwrappedMsg.photos[0].uri, 'messages/inbox/duo_cmix/photos/1.jpg');
  const wrappedBlob = parsed.media.find((m) => m.path === wrappedMsg.photos[0].uri)?.blob;
  const unwrappedBlob = parsed.media.find((m) => m.path === unwrappedMsg.photos[0].uri)?.blob;
  assert.equal(wrappedBlob.size, 2);
  assert.equal(unwrappedBlob.size, 3);

  // Mixed roots with missing canonical file in either root must report a media error instead of cross-matching
  for (const missingWrapped of [true, false]) {
    const missArchive = await makeArchive(async (zip) => {
      zip.file('backup_root/messages/inbox/duo_cmiss/message_1.json', JSON.stringify({
        title: 'Mixed Missing',
        participants: [{ name: 'A' }, { name: 'B' }],
        messages: [
          { sender_name: 'A', timestamp_ms: 1000, content: 'wrapped', photos: [{ uri: 'messages/inbox/duo_cmiss/photos/1.jpg' }] },
        ],
      }));
      if (!missingWrapped) zip.file('backup_root/messages/inbox/duo_cmiss/photos/1.jpg', Uint8Array.from([1, 2]));
      zip.file('messages/inbox/duo_cmiss/message_1.json', JSON.stringify({
        title: 'duo_cmiss',
        participants: [{ name: 'A' }, { name: 'B' }],
        messages: [
          { sender_name: 'B', timestamp_ms: 2000, content: 'unwrapped', photos: [{ uri: 'messages/inbox/duo_cmiss/photos/1.jpg' }] },
        ],
      }));
      if (missingWrapped) zip.file('messages/inbox/duo_cmiss/photos/1.jpg', Uint8Array.from([3, 4, 5]));
    });
    const missParsed = await parseMetaZip(missArchive);
    assert.equal(missParsed.media.length, 1, `missingWrapped=${missingWrapped}`);
    assert.equal(missParsed.errors.some((e) => e.category === 'media'), true, `missingWrapped=${missingWrapped}`);
  }

  // Wrapper folder name containing "messages/" (e.g. ig_messages/) must strip cleanly and isolate missing canonical paths
  const igWrapArchive = await makeArchive(async (zip) => {
    zip.file('ig_messages/messages/inbox/duo_igw/message_1.json', JSON.stringify({
      title: 'IG Wrap', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'A', timestamp_ms: 1000, photos: [{ uri: 'photos/1.jpg' }] }],
    }));
    zip.file('ig_messages/messages/inbox/duo_igw/photos/1.jpg', Uint8Array.from([1, 2]));
    zip.file('ig_messages/messages/e2ee_cutover/duo_igw/message_1.json', JSON.stringify({
      title: 'duo_igw', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'B', timestamp_ms: 2000, photos: [{ uri: 'photos/2.jpg' }] }],
    }));
    zip.file('ig_messages/messages/e2ee_cutover/duo_igw/photos/2.jpg', Uint8Array.from([3, 4]));
  });
  const igWrapParsed = await parseMetaZip(igWrapArchive);
  assert.deepEqual(
    igWrapParsed.media.map((m) => m.path).sort(),
    [
      'messages/e2ee_cutover/duo_igw/photos/2.jpg',
      'messages/inbox/duo_igw/photos/1.jpg',
    ],
  );

  const igMixMissArchive = await makeArchive(async (zip) => {
    zip.file('ig_messages/messages/inbox/duo_igmix/message_1.json', JSON.stringify({
      title: 'IG Mix Miss', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'A', timestamp_ms: 1000, content: 'w', photos: [{ uri: 'messages/inbox/duo_igmix/photos/missing.jpg' }] }],
    }));
    zip.file('messages/inbox/duo_igmix/message_1.json', JSON.stringify({
      title: 'duo_igmix', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'B', timestamp_ms: 2000, content: 'u' }],
    }));
  });
  const igMixMissParsed = await parseMetaZip(igMixMissArchive);
  assert.equal(
    igMixMissParsed.conversations[0].messages.find((m) => m.content === 'w').photos[0].uri,
    'ig_messages/messages/inbox/duo_igmix/photos/missing.jpg',
  );
  assert.equal(igMixMissParsed.errors.some((e) => e.category === 'media'), true);

  // Standalone "messages/" wrapper directory segments must still compute the last Meta root
  const nestedWrapArchive = await makeArchive(async (zip) => {
    zip.file('backup/messages/export1/messages/inbox/duo_m/message_1.json', JSON.stringify({
      title: 'Nested', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'A', timestamp_ms: 1000, content: 'e1', photos: [{ uri: 'messages/inbox/duo_m/photos/1.jpg' }] }],
    }));
    zip.file('backup/messages/export1/messages/inbox/duo_m/photos/1.jpg', Uint8Array.from([1, 2]));
    zip.file('backup/messages/export2/messages/e2ee_cutover/duo_m/message_1.json', JSON.stringify({
      title: 'duo_m', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'B', timestamp_ms: 2000, content: 'e2', photos: [{ uri: 'messages/inbox/duo_m/photos/1.jpg' }] }],
    }));
    zip.file('backup/messages/export2/messages/inbox/duo_m/photos/1.jpg', Uint8Array.from([3, 4, 5]));
  });
  const nestedParsed = await parseMetaZip(nestedWrapArchive);
  assert.equal(nestedParsed.errors.length, 0);
  assert.equal(nestedParsed.media.length, 2);
  const e1Uri = nestedParsed.conversations[0].messages.find((m) => m.content === 'e1').photos[0].uri;
  const e2Uri = nestedParsed.conversations[0].messages.find((m) => m.content === 'e2').photos[0].uri;
  assert.notEqual(e1Uri, e2Uri);
  assert.equal(nestedParsed.media.find((m) => m.path === e1Uri).blob.size, 2);
  assert.equal(nestedParsed.media.find((m) => m.path === e2Uri).blob.size, 3);

  const nestedMissArchive = await makeArchive(async (zip) => {
    zip.file('messages/old/messages/inbox/duo_m2/message_1.json', JSON.stringify({
      title: 'Nested Miss', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'A', timestamp_ms: 1000, content: 'old', photos: [{ uri: 'messages/inbox/duo_m2/photos/missing.jpg' }] }],
    }));
    zip.file('backup/messages/e2ee_cutover/duo_m2/message_1.json', JSON.stringify({
      title: 'duo_m2', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'B', timestamp_ms: 2000, content: 'b', photos: [{ uri: 'messages/photos/shared.jpg' }] }],
    }));
    zip.file('messages/photos/shared.jpg', Uint8Array.from([9, 9]));
  });
  const nestedMissParsed = await parseMetaZip(nestedMissArchive);
  assert.equal(
    nestedMissParsed.conversations[0].messages.find((m) => m.content === 'old').photos[0].uri,
    'messages/old/messages/inbox/duo_m2/photos/missing.jpg',
  );
  assert.equal(
    nestedMissParsed.conversations[0].messages.find((m) => m.content === 'b').photos[0].uri,
    'backup/messages/photos/shared.jpg',
  );
  assert.equal(nestedMissParsed.media.length, 0);
  assert.equal(nestedMissParsed.errors.filter((e) => e.category === 'media').length, 2);

  // Mixed root with backup_2 (old layout) inserted before backup_1 (your_instagram_activity layout) sharing messages/stickers_used/s1.png
  const mixedActivityArchive = await makeArchive(async (zip) => {
    zip.file('backup_2/messages/e2ee_cutover/duo_act/message_1.json', JSON.stringify({
      title: 'duo_act', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'B', timestamp_ms: 1000, content: 'old', photos: [{ uri: 'messages/stickers_used/s1.png' }] }],
    }));
    zip.file('backup_2/messages/stickers_used/s1.png', Uint8Array.from([1, 2]));
    zip.file('backup_1/your_instagram_activity/messages/inbox/duo_act/message_1.json', JSON.stringify({
      title: 'Mixed Activity', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'A', timestamp_ms: 2000, content: 'new', photos: [{ uri: 'messages/stickers_used/s1.png' }] }],
    }));
    zip.file('backup_1/your_instagram_activity/messages/stickers_used/s1.png', Uint8Array.from([3, 4, 5]));
  });
  const mixedActParsed = await parseMetaZip(mixedActivityArchive);
  assert.equal(mixedActParsed.errors.length, 0);
  assert.equal(mixedActParsed.media.length, 2);
  const oldActUri = mixedActParsed.conversations[0].messages.find((m) => m.content === 'old').photos[0].uri;
  const newActUri = mixedActParsed.conversations[0].messages.find((m) => m.content === 'new').photos[0].uri;
  assert.equal(mixedActParsed.media.find((m) => m.path === oldActUri).blob.size, 2);
  assert.equal(mixedActParsed.media.find((m) => m.path === newActUri).blob.size, 3);

  // Old messages/ and new your_instagram_activity/messages/ under one parent folder must stay distinct
  const sameParentArchive = await makeArchive(async (zip) => {
    zip.file('backup/messages/inbox/duo_sp/message_1.json', JSON.stringify({
      title: 'Same Parent', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'A', timestamp_ms: 1000, content: 'old', photos: [{ uri: 'messages/inbox/duo_sp/photos/1.jpg' }] },
        { sender_name: 'A', timestamp_ms: 1500, content: 'old-canon', photos: [{ uri: 'your_instagram_activity/messages/inbox/duo_sp/photos/1.jpg' }] },
      ],
    }));
    zip.file('backup/messages/inbox/duo_sp/photos/1.jpg', Uint8Array.from([1, 2]));
    zip.file('backup/your_instagram_activity/messages/inbox/duo_sp/message_1.json', JSON.stringify({
      title: 'duo_sp', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'B', timestamp_ms: 2000, content: 'new', photos: [{ uri: 'messages/inbox/duo_sp/photos/1.jpg' }] }],
    }));
    zip.file('backup/your_instagram_activity/messages/inbox/duo_sp/photos/1.jpg', Uint8Array.from([3, 4, 5]));
  });
  const sameParentParsed = await parseMetaZip(sameParentArchive);
  assert.equal(sameParentParsed.errors.length, 0);
  assert.equal(sameParentParsed.media.length, 2);
  const spOldUri = sameParentParsed.conversations[0].messages.find((m) => m.content === 'old').photos[0].uri;
  const spOldCanonUri = sameParentParsed.conversations[0].messages.find((m) => m.content === 'old-canon').photos[0].uri;
  const spNewUri = sameParentParsed.conversations[0].messages.find((m) => m.content === 'new').photos[0].uri;
  assert.notEqual(spOldUri, spNewUri);
  assert.equal(spOldCanonUri, spOldUri);
  assert.equal(sameParentParsed.media.find((m) => m.path === spOldUri).blob.size, 2);
  assert.equal(sameParentParsed.media.find((m) => m.path === spNewUri).blob.size, 3);

  // Missing your_instagram_activity/messages/ URI must not double/drop the prefix, collide with sibling roots, or hit stray files outside messages/
  const sameParentMissArchive = await makeArchive(async (zip) => {
    zip.file('backup/messages/inbox/duo_spm/message_1.json', JSON.stringify({
      title: 'Same Parent Miss', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'A', timestamp_ms: 1000, content: 'old' },
        { sender_name: 'A', timestamp_ms: 1500, content: 'old-miss-canon', photos: [{ uri: 'your_instagram_activity/messages/inbox/duo_spm/photos/only-new.jpg' }] },
      ],
    }));
    zip.file('backup/your_instagram_activity/messages/inbox/duo_spm/message_1.json', JSON.stringify({
      title: 'duo_spm', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'B', timestamp_ms: 2000, content: 'miss-canon', photos: [{ uri: 'your_instagram_activity/messages/inbox/duo_spm/photos/missing.jpg' }] },
        { sender_name: 'B', timestamp_ms: 3000, content: 'miss-rel', photos: [{ uri: 'photos/stray.jpg' }] },
      ],
    }));
    zip.file('backup/your_instagram_activity/messages/inbox/duo_spm/photos/only-new.jpg', Uint8Array.from([3, 4, 5]));
    zip.file('backup/your_instagram_activity/photos/stray.jpg', Uint8Array.from([7, 7]));
  });
  const sameParentMissParsed = await parseMetaZip(sameParentMissArchive);
  const expectedMissing = 'backup/your_instagram_activity/messages/inbox/duo_spm/photos/missing.jpg';
  const expectedOldMissing = 'backup/messages/inbox/duo_spm/photos/only-new.jpg';
  assert.equal(
    sameParentMissParsed.conversations[0].messages.find((m) => m.content === 'miss-canon').photos[0].uri,
    expectedMissing,
  );
  assert.equal(
    sameParentMissParsed.conversations[0].messages.find((m) => m.content === 'old-miss-canon').photos[0].uri,
    expectedOldMissing,
  );
  assert.equal(sameParentMissParsed.errors.some((e) => e.category === 'media' && e.path === expectedMissing), true);
  assert.equal(sameParentMissParsed.errors.some((e) => e.category === 'media' && e.path === expectedOldMissing), true);
  assert.equal(sameParentMissParsed.media.length, 0);
  assert.equal(sameParentMissParsed.errors.some((e) => e.category === 'media' && e.path.endsWith('photos/stray.jpg')), true);

  // Unwrapped old messages/ and sibling your_instagram_activity/messages/ at ZIP root
  const unwrappedMixedArchive = await makeArchive(async (zip) => {
    zip.file('messages/inbox/duo_uw/message_1.json', JSON.stringify({
      title: 'Unwrapped Mixed', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [
        { sender_name: 'A', timestamp_ms: 1000, content: 'uw-old', photos: [{ uri: 'your_instagram_activity/messages/inbox/duo_uw/photos/1.jpg' }] },
        { sender_name: 'A', timestamp_ms: 1500, content: 'uw-old-miss', photos: [{ uri: 'your_instagram_activity/messages/inbox/duo_uw/photos/only-new.jpg' }] },
      ],
    }));
    zip.file('messages/inbox/duo_uw/photos/1.jpg', Uint8Array.from([1, 2]));
    zip.file('your_instagram_activity/messages/inbox/duo_uw/message_1.json', JSON.stringify({
      title: 'duo_uw', participants: [{ name: 'A' }, { name: 'B' }],
      messages: [{ sender_name: 'B', timestamp_ms: 2000, content: 'uw-new', photos: [{ uri: 'your_instagram_activity/messages/inbox/duo_uw/photos/1.jpg' }] }],
    }));
    zip.file('your_instagram_activity/messages/inbox/duo_uw/photos/1.jpg', Uint8Array.from([3, 4, 5]));
    zip.file('your_instagram_activity/messages/inbox/duo_uw/photos/only-new.jpg', Uint8Array.from([6, 7, 8]));
  });
  const unwrappedParsed = await parseMetaZip(unwrappedMixedArchive);
  const uwOldUri = unwrappedParsed.conversations[0].messages.find((m) => m.content === 'uw-old').photos[0].uri;
  const uwOldMissUri = unwrappedParsed.conversations[0].messages.find((m) => m.content === 'uw-old-miss').photos[0].uri;
  const uwNewUri = unwrappedParsed.conversations[0].messages.find((m) => m.content === 'uw-new').photos[0].uri;
  assert.equal(uwOldUri, 'messages/inbox/duo_uw/photos/1.jpg');
  assert.equal(uwNewUri, 'your_instagram_activity/messages/inbox/duo_uw/photos/1.jpg');
  assert.equal(uwOldMissUri, 'messages/inbox/duo_uw/photos/only-new.jpg');
  assert.equal(unwrappedParsed.media.length, 2);
  assert.equal(unwrappedParsed.media.find((m) => m.path === uwOldUri).blob.size, 2);
  assert.equal(unwrappedParsed.media.find((m) => m.path === uwNewUri).blob.size, 3);
  assert.equal(unwrappedParsed.errors.filter((e) => e.category === 'media').length, 1);
  assert.equal(unwrappedParsed.errors[0].path, 'messages/inbox/duo_uw/photos/only-new.jpg');
});

test('reimporting duplicate messages updates explicit reactions and preserves them when omitted', async () => {
  const { importConversations, getMessages } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const baseMsg = { sender_name: 'A', timestamp_ms: localStamp(8, 8), content: 'hello' };
  const makeConv = (msg) => ({
    id: 'react_chat',
    folderName: 'react_chat',
    title: 'Reactions',
    participants,
    messages: [msg],
    sourcePath: 'messages/inbox/react_chat',
    messageCount: 1,
    lastTimestamp: msg.timestamp_ms,
    lastSyncedAt: null,
    source: 'zip',
  });

  const first = await importConversations({ conversations: [makeConv(baseMsg)], media: [], errors: [] });
  assert.equal(first.messagesImported, 1);

  const added = await importConversations({
    conversations: [makeConv({ ...baseMsg, reactions: [{ reaction: '❤️', actor: 'B' }] })],
    media: [],
    errors: [],
  });
  assert.equal(added.messagesImported, 0);
  assert.equal(added.duplicates, 1);
  assert.deepEqual((await getMessages('react_chat'))[0].reactions, [{ reaction: '❤️', actor: 'B' }]);

  const omitted = await importConversations({ conversations: [makeConv(baseMsg)], media: [], errors: [] });
  assert.equal(omitted.messagesImported, 0);
  assert.equal(omitted.duplicates, 1);
  assert.deepEqual((await getMessages('react_chat'))[0].reactions, [{ reaction: '❤️', actor: 'B' }]);

  const cleared = await importConversations({
    conversations: [makeConv({ ...baseMsg, reactions: [] })],
    media: [],
    errors: [],
  });
  assert.equal(cleared.messagesImported, 0);
  assert.equal(cleared.duplicates, 1);
  assert.deepEqual((await getMessages('react_chat'))[0].reactions, []);
  await deleteTestDatabase();
});

test('reimporting duplicate messages upgrades media URI only when target blob exists', async () => {
  const { importConversations, getMessages, getMedia } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const baseConv = (uri) => ({
    id: 'media_upgrade',
    folderName: 'media_upgrade',
    title: 'Media Upgrade',
    participants,
    messages: [{ sender_name: 'A', timestamp_ms: localStamp(8, 8), photos: [{ uri }] }],
    sourcePath: 'messages/inbox/media_upgrade',
    messageCount: 1,
    lastTimestamp: localStamp(8, 8),
    lastSyncedAt: null,
    source: 'zip',
  });

  // First import: missing relative blob
  await importConversations({ conversations: [baseConv('photos/one.jpg')], media: [], errors: [] });
  assert.equal((await getMessages('media_upgrade'))[0].photos[0].uri, 'photos/one.jpg');

  // Second import: upgraded canonical path WITH blob -> updates URI
  const upgradedPath = 'messages/inbox/media_upgrade/photos/one.jpg';
  const second = await importConversations({
    conversations: [baseConv(upgradedPath)],
    media: [{ conversationId: 'media_upgrade', path: upgradedPath, blob: new Blob(['real']), mimeType: 'image/jpeg' }],
    errors: [],
  });
  assert.equal(second.messagesImported, 0);
  assert.equal(second.duplicates, 1);
  assert.deepStrictEqual(second.touchedConversationIds, ['media_upgrade']);
  assert.equal((await getMessages('media_upgrade'))[0].photos[0].uri, upgradedPath);
  assert.equal((await getMedia('media_upgrade', upgradedPath)).size, 4);

  // Third import: different path whose blob is MISSING -> keeps valid existing URI
  const third = await importConversations({
    conversations: [baseConv('other_prefix/photos/one.jpg')],
    media: [],
    errors: [],
  });
  assert.equal(third.messagesImported, 0);
  assert.equal(third.duplicates, 1);
  assert.deepStrictEqual(third.touchedConversationIds, []);
  assert.equal((await getMessages('media_upgrade'))[0].photos[0].uri, upgradedPath);
  assert.equal((await getMedia('media_upgrade', upgradedPath)).size, 4);
  await deleteTestDatabase();
});

test('same-batch and cross-batch duplicate messages apply latest explicit reactions without double-importing', async () => {
  const { importConversations, getMessages } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const base = localStamp(8, 1);
  const filler = Array.from({ length: 2002 }, (_, i) => ({
    sender_name: 'A',
    timestamp_ms: base + i * 1000,
    content: `m-${i}`,
  }));
  const target = {
    sender_name: 'A',
    timestamp_ms: base,
    content: 'm-0',
    reactions: [{ reaction: '😂', actor: 'B' }],
  };
  const sameBatchLater = {
    sender_name: 'A',
    timestamp_ms: base + 1000,
    content: 'm-1',
    reactions: [{ reaction: '🔥', actor: 'B' }],
  };
  filler[1] = { ...filler[1], reactions: [{ reaction: '👍', actor: 'B' }] };

  const summary = await importConversations({
    conversations: [{
      id: 'batch_dup_react',
      folderName: 'batch_dup_react',
      title: 'Batch Dup React',
      participants,
      messages: [...filler, sameBatchLater, target],
      sourcePath: 'messages/inbox/batch_dup_react',
      messageCount: 2004,
      lastTimestamp: filler.at(-1).timestamp_ms,
      lastSyncedAt: null,
      source: 'zip',
    }],
    media: [],
    errors: [],
  });

  const stored = await getMessages('batch_dup_react');
  assert.equal(summary.messagesImported, 2002);
  assert.equal(summary.duplicates, 2);
  assert.equal(stored.length, 2002);
  assert.deepEqual(stored[0].reactions, [{ reaction: '😂', actor: 'B' }]);
  assert.deepEqual(stored[1].reactions, [{ reaction: '🔥', actor: 'B' }]);
  await deleteTestDatabase();
});

test('duplicate reimport preserves valid sticker_reaction.uri when replacement blob is missing and upgrades once committed', async () => {
  const { importConversations, getMessages, getMedia } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const origSticker = 'photos/s.png';
  const nextSticker = 'messages/inbox/sticker_upd/photos/s.png';
  const makeConv = (uri) => ({
    id: 'sticker_upd',
    folderName: 'sticker_upd',
    title: 'Sticker Update',
    participants,
    messages: [{
      sender_name: 'A',
      timestamp_ms: localStamp(8, 8),
      content: 'hi',
      reactions: [{ reaction: '', actor: 'B', timestamp: 100, sticker_reaction: { uri } }],
    }],
    sourcePath: 'messages/inbox/sticker_upd',
    messageCount: 1,
    lastTimestamp: localStamp(8, 8),
    lastSyncedAt: null,
    source: 'zip',
  });

  await importConversations({
    conversations: [makeConv(origSticker)],
    media: [{ conversationId: 'sticker_upd', path: origSticker, blob: new Blob(['orig']), mimeType: 'image/png' }],
    errors: [],
  });

  // Replacement blob is missing -> must keep origSticker
  const missingSummary = await importConversations({ conversations: [makeConv(nextSticker)], media: [], errors: [] });
  assert.deepStrictEqual(missingSummary.touchedConversationIds, []);
  assert.equal((await getMessages('sticker_upd'))[0].reactions[0].sticker_reaction.uri, origSticker);
  assert.equal((await getMedia('sticker_upd', origSticker)).size, 4);

  // Replacement blob exists -> upgrades to nextSticker
  const upgradedSummary = await importConversations({
    conversations: [makeConv(nextSticker)],
    media: [{ conversationId: 'sticker_upd', path: nextSticker, blob: new Blob(['newer!']), mimeType: 'image/png' }],
    errors: [],
  });
  assert.deepStrictEqual(upgradedSummary.touchedConversationIds, ['sticker_upd']);
  assert.equal((await getMessages('sticker_upd'))[0].reactions[0].sticker_reaction.uri, nextSticker);
  assert.equal((await getMedia('sticker_upd', nextSticker)).size, 6);
  await deleteTestDatabase();
});

test('duplicate media candidates keep an earlier valid URI when a later duplicate points to a missing blob', async () => {
  const { importConversations, getMessages } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const validUri = 'messages/inbox/cand_chat/photos/one.jpg';
  const missingUri = 'other_prefix/photos/one.jpg';
  const msgWith = (uri) => ({ sender_name: 'A', timestamp_ms: localStamp(8, 8), photos: [{ uri }] });

  // Existing message with missing URI, reimported with [validUri, missingUri]
  await importConversations({
    conversations: [{
      id: 'cand_chat', folderName: 'cand_chat', title: 'Cand', participants,
      messages: [msgWith('photos/one.jpg')], sourcePath: 'messages/inbox/cand_chat',
      messageCount: 1, lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
    }],
    media: [], errors: [],
  });
  await importConversations({
    conversations: [{
      id: 'cand_chat', folderName: 'cand_chat', title: 'Cand', participants,
      messages: [msgWith(validUri), msgWith(missingUri)], sourcePath: 'messages/inbox/cand_chat',
      messageCount: 2, lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
    }],
    media: [{ conversationId: 'cand_chat', path: validUri, blob: new Blob(['ok']), mimeType: 'image/jpeg' }],
    errors: [],
  });
  assert.equal((await getMessages('cand_chat'))[0].photos[0].uri, validUri);

  // New conversation with same-batch duplicates [validUri, missingUri]
  await importConversations({
    conversations: [{
      id: 'cand_new', folderName: 'cand_new', title: 'Cand New', participants,
      messages: [msgWith(validUri), msgWith(missingUri)], sourcePath: 'messages/inbox/cand_new',
      messageCount: 2, lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
    }],
    media: [{ conversationId: 'cand_new', path: validUri, blob: new Blob(['ok']), mimeType: 'image/jpeg' }],
    errors: [],
  });
  assert.equal((await getMessages('cand_new'))[0].photos[0].uri, validUri);

  // Same-batch A -> B -> A when both blobs exist picks the last duplicate (A)
  const uriA = 'messages/inbox/cand_aba/photos/x.jpg';
  const uriB = 'other/cand_aba/photos/x.jpg';
  await importConversations({
    conversations: [{
      id: 'cand_aba', folderName: 'cand_aba', title: 'ABA', participants,
      messages: [msgWith(uriA), msgWith(uriB), msgWith(uriA)],
      sourcePath: 'messages/inbox/cand_aba', messageCount: 3, lastTimestamp: localStamp(8, 8),
      lastSyncedAt: null, source: 'zip',
    }],
    media: [
      { conversationId: 'cand_aba', path: uriA, blob: new Blob(['a']), mimeType: 'image/jpeg' },
      { conversationId: 'cand_aba', path: uriB, blob: new Blob(['bb']), mimeType: 'image/jpeg' },
    ],
    errors: [],
  });
  assert.equal((await getMessages('cand_aba'))[0].photos[0].uri, uriA);

  // Same-batch A -> B -> C with A and B present and C missing picks B for both photos and sticker_reaction
  const abcA = 'messages/inbox/cand_abc/root_a/photos/1.jpg';
  const abcB = 'messages/inbox/cand_abc/root_b/photos/1.jpg';
  const abcC = 'messages/inbox/cand_abc/root_c/photos/1.jpg';
  const stA = 'messages/inbox/cand_abc/root_a/photos/s.png';
  const stB = 'messages/inbox/cand_abc/root_b/photos/s.png';
  const stC = 'messages/inbox/cand_abc/root_c/photos/s.png';
  const abcMsg = (photoUri, stickerUri) => ({
    sender_name: 'A',
    timestamp_ms: localStamp(8, 8),
    photos: [{ uri: photoUri }],
    reactions: [{ reaction: '', actor: 'B', timestamp: 10, sticker_reaction: { uri: stickerUri } }],
  });
  await importConversations({
    conversations: [{
      id: 'cand_abc', folderName: 'cand_abc', title: 'ABC', participants,
      messages: [abcMsg(abcA, stA), abcMsg(abcB, stB), abcMsg(abcC, stC)],
      sourcePath: 'messages/inbox/cand_abc', messageCount: 3, lastTimestamp: localStamp(8, 8),
      lastSyncedAt: null, source: 'zip',
    }],
    media: [
      { conversationId: 'cand_abc', path: abcA, blob: new Blob(['a']), mimeType: 'image/jpeg' },
      { conversationId: 'cand_abc', path: abcB, blob: new Blob(['bb']), mimeType: 'image/jpeg' },
      { conversationId: 'cand_abc', path: stA, blob: new Blob(['1']), mimeType: 'image/png' },
      { conversationId: 'cand_abc', path: stB, blob: new Blob(['22']), mimeType: 'image/png' },
    ],
    errors: [],
  });
  const abcSaved = (await getMessages('cand_abc'))[0];
  assert.equal(abcSaved.photos[0].uri, abcB);
  assert.equal(abcSaved.reactions[0].sticker_reaction.uri, stB);

  // Clearing reactions ([]) and adding actor C's sticker must not let actor B's stale sticker candidates overwrite C
  const stOld = 'messages/inbox/clr_st/photos/old.png';
  const stOther = 'messages/inbox/clr_st/photos/other.png';
  const stNew = 'messages/inbox/clr_st/photos/new.png';
  const stMsg = (reactions) => ({ sender_name: 'A', timestamp_ms: localStamp(8, 8), content: 'hi', reactions });
  const seq = [
    stMsg([{ reaction: '', actor: 'B', timestamp: 1, sticker_reaction: { uri: stOld } }]),
    stMsg([{ reaction: '', actor: 'B', timestamp: 1, sticker_reaction: { uri: stOther } }]),
    stMsg([]),
    stMsg([{ reaction: '', actor: 'C', timestamp: 2, sticker_reaction: { uri: stNew } }]),
  ];
  const stMedia = [
    { conversationId: 'clr_st_new', path: stOld, blob: new Blob(['o']), mimeType: 'image/png' },
    { conversationId: 'clr_st_new', path: stOther, blob: new Blob(['x']), mimeType: 'image/png' },
    { conversationId: 'clr_st_new', path: stNew, blob: new Blob(['n']), mimeType: 'image/png' },
  ];
  await importConversations({
    conversations: [{
      id: 'clr_st_new', folderName: 'clr_st_new', title: 'Clear Sticker New', participants,
      messages: seq, sourcePath: 'messages/inbox/clr_st_new', messageCount: 4,
      lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
    }],
    media: stMedia,
    errors: [],
  });
  const clrNewSaved = (await getMessages('clr_st_new'))[0];
  assert.equal(clrNewSaved.reactions[0].actor, 'C');
  assert.equal(clrNewSaved.reactions[0].sticker_reaction.uri, stNew);

  await importConversations({
    conversations: [{
      id: 'clr_st_exist', folderName: 'clr_st_exist', title: 'Clear Sticker Exist', participants,
      messages: [seq[0]], sourcePath: 'messages/inbox/clr_st_exist', messageCount: 1,
      lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
    }],
    media: [{ conversationId: 'clr_st_exist', path: stOld, blob: new Blob(['o']), mimeType: 'image/png' }],
    errors: [],
  });
  await importConversations({
    conversations: [{
      id: 'clr_st_exist', folderName: 'clr_st_exist', title: 'Clear Sticker Exist', participants,
      messages: seq, sourcePath: 'messages/inbox/clr_st_exist', messageCount: 4,
      lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
    }],
    media: stMedia.map((m) => ({ ...m, conversationId: 'clr_st_exist' })),
    errors: [],
  });
  const clrExistSaved = (await getMessages('clr_st_exist'))[0];
  assert.equal(clrExistSaved.reactions[0].actor, 'C');
  assert.equal(clrExistSaved.reactions[0].sticker_reaction.uri, stNew);

  // Cross-batch B -> C replacement (no []) across >2,000 messages must not leak B's sticker onto C
  const cbBase = localStamp(8, 1);
  const cbB = 'messages/inbox/cb_st/photos/b.png';
  const cbC = 'messages/inbox/cb_st/photos/c.png';
  const cbTarget = { sender_name: 'A', timestamp_ms: cbBase, content: 'target' };
  const cbFiller = Array.from({ length: 2002 }, (_, i) => ({
    sender_name: 'A', timestamp_ms: cbBase + (i + 1) * 1000, content: `f-${i}`,
  }));
  await importConversations({
    conversations: [{
      id: 'cb_st', folderName: 'cb_st', title: 'Cross Batch Sticker', participants,
      messages: [cbTarget], sourcePath: 'messages/inbox/cb_st', messageCount: 1,
      lastTimestamp: cbBase, lastSyncedAt: null, source: 'zip',
    }],
    media: [{ conversationId: 'cb_st', path: cbB, blob: new Blob(['b']), mimeType: 'image/png' }],
    errors: [],
  });
  await importConversations({
    conversations: [{
      id: 'cb_st', folderName: 'cb_st', title: 'Cross Batch Sticker', participants,
      messages: [
        { ...cbTarget, reactions: [{ reaction: '', actor: 'B', timestamp: 1, sticker_reaction: { uri: cbB } }] },
        ...cbFiller,
        { ...cbTarget, reactions: [{ reaction: '', actor: 'C', timestamp: 2, sticker_reaction: { uri: cbC } }] },
      ],
      sourcePath: 'messages/inbox/cb_st', messageCount: 2004,
      lastTimestamp: cbFiller.at(-1).timestamp_ms, lastSyncedAt: null, source: 'zip',
    }],
    media: [],
    errors: [],
  });
  const cbSaved = (await getMessages('cb_st')).find((m) => m.content === 'target');
  assert.equal(cbSaved.reactions[0].actor, 'C');
  assert.equal(cbSaved.reactions[0].sticker_reaction.uri, cbC);

  // Shifted [B1, B2] -> [B2] and swapped [B1, B2] -> [B2, B1] keep B2 on its own sticker, never B1's
  const s1 = 'messages/inbox/sh_st/a/s1.png';
  const s2 = 'messages/inbox/sh_st/a/s2.png';
  const s2Missing = 'messages/inbox/sh_st/b/s2.png';
  const rB1 = { reaction: '', actor: 'B1', timestamp: 1, sticker_reaction: { uri: s1 } };
  const rB2 = { reaction: '', actor: 'B2', timestamp: 2, sticker_reaction: { uri: s2 } };
  const rB2Miss = { reaction: '', actor: 'B2', timestamp: 2, sticker_reaction: { uri: s2Missing } };
  const shMsg = (reactions) => ({ sender_name: 'A', timestamp_ms: localStamp(8, 8), content: 'sh', reactions });

  // Shifted new message
  await importConversations({
    conversations: [{
      id: 'sh_new', folderName: 'sh_new', title: 'Shift New', participants,
      messages: [shMsg([rB1, rB2]), shMsg([rB2Miss])],
      sourcePath: 'messages/inbox/sh_new', messageCount: 2, lastTimestamp: localStamp(8, 8),
      lastSyncedAt: null, source: 'zip',
    }],
    media: [
      { conversationId: 'sh_new', path: s1, blob: new Blob(['1']), mimeType: 'image/png' },
      { conversationId: 'sh_new', path: s2, blob: new Blob(['2']), mimeType: 'image/png' },
    ],
    errors: [],
  });
  const shNewSaved = (await getMessages('sh_new'))[0];
  assert.equal(shNewSaved.reactions.length, 1);
  assert.equal(shNewSaved.reactions[0].actor, 'B2');
  assert.equal(shNewSaved.reactions[0].sticker_reaction.uri, s2);

  // Shifted and swapped existing messages
  for (const [id, secondReactions, expectLen] of [
    ['sh_exist', [rB2Miss], 1],
    ['sw_exist', [rB2Miss, rB1], 2],
  ]) {
    await importConversations({
      conversations: [{
        id, folderName: id, title: id, participants,
        messages: [shMsg([rB1, rB2])], sourcePath: `messages/inbox/${id}`,
        messageCount: 1, lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
      }],
      media: [
        { conversationId: id, path: s1, blob: new Blob(['1']), mimeType: 'image/png' },
        { conversationId: id, path: s2, blob: new Blob(['2']), mimeType: 'image/png' },
      ],
      errors: [],
    });
    await importConversations({
      conversations: [{
        id, folderName: id, title: id, participants,
        messages: [shMsg([rB1, rB2]), shMsg(secondReactions)], sourcePath: `messages/inbox/${id}`,
        messageCount: 2, lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
      }],
      media: [],
      errors: [],
    });
    const saved = (await getMessages(id))[0];
    assert.equal(saved.reactions.length, expectLen, id);
    assert.equal(saved.reactions[0].actor, 'B2', id);
    assert.equal(saved.reactions[0].sticker_reaction.uri, s2, id);
    if (expectLen === 2) {
      assert.equal(saved.reactions[1].actor, 'B1', id);
      assert.equal(saved.reactions[1].sticker_reaction.uri, s1, id);
    }
  }

  // New message with same-batch duplicate followed by cross-batch replacement/shift (>2,000 messages)
  const nbBase = localStamp(8, 2);
  const nbA = 'messages/inbox/nb_cb/a/b.png';
  const nbB = 'messages/inbox/nb_cb/b/b.png';
  const nbC = 'messages/inbox/nb_cb/c/c.png';
  const nbTarget = { sender_name: 'A', timestamp_ms: nbBase, content: 'nb-target' };
  const nbFiller = Array.from({ length: 2001 }, (_, i) => ({
    sender_name: 'A', timestamp_ms: nbBase + (i + 1) * 1000, content: `nf-${i}`,
  }));
  await importConversations({
    conversations: [{
      id: 'nb_cb', folderName: 'nb_cb', title: 'New Cross Batch', participants,
      messages: [
        { ...nbTarget, reactions: [{ reaction: '', actor: 'B', timestamp: 1, sticker_reaction: { uri: nbA } }] },
        { ...nbTarget, reactions: [{ reaction: '', actor: 'B', timestamp: 1, sticker_reaction: { uri: nbB } }] },
        ...nbFiller,
        { ...nbTarget, reactions: [{ reaction: '', actor: 'C', timestamp: 2, sticker_reaction: { uri: nbC } }] },
      ],
      sourcePath: 'messages/inbox/nb_cb', messageCount: 2004,
      lastTimestamp: nbFiller.at(-1).timestamp_ms, lastSyncedAt: null, source: 'zip',
    }],
    media: [{ conversationId: 'nb_cb', path: nbA, blob: new Blob(['a']), mimeType: 'image/png' }],
    errors: [],
  });
  const nbSaved = (await getMessages('nb_cb')).find((m) => m.content === 'nb-target');
  assert.equal(nbSaved.reactions[0].actor, 'C');
  assert.equal(nbSaved.reactions[0].sticker_reaction.uri, nbC);

  // Same actor swapping two stickers at the same timestamp with a missing replacement URI
  const ss1 = 'messages/inbox/same_actor_sw/a/s1.png';
  const ss2 = 'messages/inbox/same_actor_sw/a/s2.png';
  const ss2Miss = 'messages/inbox/same_actor_sw/b/s2.png';
  const sr1 = { reaction: '', actor: 'B', timestamp: 1, sticker_reaction: { uri: ss1 } };
  const sr2 = { reaction: '', actor: 'B', timestamp: 1, sticker_reaction: { uri: ss2 } };
  const sr2Miss = { reaction: '', actor: 'B', timestamp: 1, sticker_reaction: { uri: ss2Miss } };
  const ssMsg = (reactions) => ({ sender_name: 'A', timestamp_ms: localStamp(8, 8), content: 'ss', reactions });
  await importConversations({
    conversations: [{
      id: 'same_actor_sw', folderName: 'same_actor_sw', title: 'Same Actor Swap', participants,
      messages: [ssMsg([sr1, sr2])], sourcePath: 'messages/inbox/same_actor_sw',
      messageCount: 1, lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
    }],
    media: [
      { conversationId: 'same_actor_sw', path: ss1, blob: new Blob(['1']), mimeType: 'image/png' },
      { conversationId: 'same_actor_sw', path: ss2, blob: new Blob(['2']), mimeType: 'image/png' },
    ],
    errors: [],
  });
  await importConversations({
    conversations: [{
      id: 'same_actor_sw', folderName: 'same_actor_sw', title: 'Same Actor Swap', participants,
      messages: [ssMsg([sr1, sr2]), ssMsg([sr2Miss, sr1])], sourcePath: 'messages/inbox/same_actor_sw',
      messageCount: 2, lastTimestamp: localStamp(8, 8), lastSyncedAt: null, source: 'zip',
    }],
    media: [],
    errors: [],
  });
  const ssSaved = (await getMessages('same_actor_sw'))[0];
  assert.equal(ssSaved.reactions[0].sticker_reaction.uri, ss2);
  assert.equal(ssSaved.reactions[1].sticker_reaction.uri, ss1);
  await deleteTestDatabase();
});

test('non-cloneable reaction update aborts its batch transaction atomically', async () => {
  const { importConversations, openImportSession, getMessages } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const base = localStamp(8, 8);
  await importConversations({
    conversations: [{
      id: 'bad_react_tx', folderName: 'bad_react_tx', title: 'Bad React', participants,
      messages: [{ sender_name: 'A', timestamp_ms: base, content: 'orig' }],
      sourcePath: 'messages/inbox/bad_react_tx', messageCount: 1, lastTimestamp: base,
      lastSyncedAt: null, source: 'zip',
    }],
    media: [], errors: [],
  });

  const badConv = {
    id: 'bad_react_tx', folderName: 'bad_react_tx', title: 'Bad React', participants,
    messages: [
      { sender_name: 'A', timestamp_ms: base + 1000, content: 'must rollback' },
      { sender_name: 'A', timestamp_ms: base, content: 'orig', reactions: [{ reaction: () => 'bad', actor: 'B' }] },
    ],
    sourcePath: 'messages/inbox/bad_react_tx', messageCount: 2, lastTimestamp: base + 1000,
    lastSyncedAt: null, source: 'zip',
  };

  // Preserve the original DataCloneError instead of overwriting it in transaction.onerror
  const session = await openImportSession();
  try {
    await assert.rejects(() => session.addMessages(badConv), (err) => err?.name === 'DataCloneError');
  } finally {
    session.close();
  }

  const summary = await importConversations({ conversations: [badConv], media: [], errors: [] });

  const stored = await getMessages('bad_react_tx');
  assert.equal(summary.failed, 1);
  assert.equal(summary.messagesImported, 0);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].content, 'orig');
  await deleteTestDatabase();
});

test('multi-batch imports scan index.count only on first batch and saveConversation, and media batches only reconcile matching URIs', async () => {
  const { openDB, openImportSession } = await import('./src/services/db.js');
  await deleteTestDatabase();

  const db = await openDB();
  const indexProto = Object.getPrototypeOf(db.transaction('messages', 'readonly').objectStore('messages').index('conversationId'));
  const origCount = indexProto.count;
  let countCalls = 0;
  indexProto.count = function spyCount(...args) {
    countCalls += 1;
    return origCount.apply(this, args);
  };

  const storeProto = Object.getPrototypeOf(db.transaction('messages', 'readonly').objectStore('messages'));
  const origGet = storeProto.get;
  let messageGetCalls = 0;
  storeProto.get = function spyGet(...args) {
    if (this.name === 'messages') messageGetCalls += 1;
    return origGet.apply(this, args);
  };

  try {
    const base = localStamp(8, 1);
    const messages = Array.from({ length: 6001 }, (_, i) => ({
      sender_name: 'A',
      timestamp_ms: base + i * 1000,
      content: `m-${i}`,
    }));
    const conv = {
      id: 'perf_count', folderName: 'perf_count', title: 'Perf Count', participants,
      messages, sourcePath: 'messages/inbox/perf_count',
      messageCount: messages.length, lastTimestamp: messages.at(-1).timestamp_ms,
      lastSyncedAt: null, source: 'zip',
    };

    // 4 message batches + saveConversation -> only 2 index.count() calls (first batch + final save)
    const s1 = await openImportSession();
    try {
      await s1.addMessages(conv);
      await s1.saveConversation(conv);
    } finally {
      s1.close();
    }
    assert.equal(countCalls, 2);

    // Reimport with 1 missing media duplicate and 3 unrelated media batches -> 0 message gets during unrelated batches
    messageGetCalls = 0;
    const dupConv = {
      id: 'perf_reconcile', folderName: 'perf_reconcile', title: 'Perf Reconcile', participants,
      messages: [{ sender_name: 'A', timestamp_ms: base, photos: [{ uri: 'photos/old.jpg' }] }],
      sourcePath: 'messages/inbox/perf_reconcile', messageCount: 1, lastTimestamp: base, lastSyncedAt: null, source: 'zip',
    };
    const sInit = await openImportSession();
    try {
      await sInit.addMessages(dupConv);
      await sInit.saveConversation(dupConv);
    } finally {
      sInit.close();
    }

    messageGetCalls = 0;
    const s2 = await openImportSession();
    try {
      await s2.addMessages({
        ...dupConv,
        messages: [{ sender_name: 'A', timestamp_ms: base, photos: [{ uri: 'photos/missing_target.jpg' }] }],
      });
      for (let i = 0; i < 3; i += 1) {
        await s2.addMedia('perf_reconcile', [
          { conversationId: 'perf_reconcile', path: `photos/unrelated_${i}.jpg`, blob: new Blob(['u']), mimeType: 'image/jpeg' },
        ]);
      }
      assert.equal(messageGetCalls, 0);
      await s2.saveConversation(dupConv);
      assert.equal(messageGetCalls, 0, 'saveConversation should skip missing-media message reads when mediaKeys is loaded');
    } finally {
      s2.close();
    }
  } finally {
    indexProto.count = origCount;
    storeProto.get = origGet;
    await deleteTestDatabase();
  }
});

test('packAnalyzeMessages encodes UTF-8 in a single pass with exact stats and vocabulary parity', async () => {
  const { packAnalyzeMessages } = await import('./src/utils/wasmPack.js');
  const { initWasm, wasmCore } = await import('./src/wasm/loader.js');
  const { calculateConversationStatsJs } = await import('./src/utils/statsCalculator.js');
  const { analyzeVocabularyJs, finalizeVocabulary } = await import('./src/utils/wordAnalysis.js');
  await initWasm();

  const normalMessages = [
    message(8, 9, 'An', 'xin chào cà phê 😊'),
    message(8, 10, 'Bình', 'cà phê ngon quá'),
    message(8, 11, 'An', ''),
  ];
  const packedNormal = packAnalyzeMessages(normalMessages);
  assert.equal(packedNormal.vocabulary, null, 'valid-timestamp messages share stats UTF-8 buffer with vocabulary');
  assert.equal(packedNormal.transferables.length, 4);

  const statsFromPacked = wasmCore.calculate_conversation_stats_packed(
    packedNormal.stats.timestamps,
    packedNormal.stats.senderIds,
    packedNormal.stats.uniqueSenders,
    packedNormal.stats.bytes,
    packedNormal.stats.lens,
    ['An', 'Bình'],
    packedNormal.stats.tzOffsetMinutes,
    packedNormal.stats.hasDst,
  );
  const vocabFromShared = finalizeVocabulary(
    wasmCore.analyze_vocabulary_packed(packedNormal.stats.bytes, packedNormal.stats.lens),
  );
  assert.deepStrictEqual(statsFromPacked, calculateConversationStatsJs(normalMessages, ['An', 'Bình']));
  assert.deepStrictEqual(vocabFromShared, analyzeVocabularyJs(normalMessages));

  // Edge case: message with NaN timestamp still contributes to vocabulary via extra buffer
  const mixedMessages = [
    ...normalMessages,
    { sender_name: 'An', content: 'đặc biệt không có giờ', timestamp_ms: Number.NaN },
  ];
  const packedMixed = packAnalyzeMessages(mixedMessages);
  assert.ok(packedMixed.vocabulary !== null);
  const vocabMixed = finalizeVocabulary(
    wasmCore.analyze_vocabulary_packed(packedMixed.vocabulary.bytes, packedMixed.vocabulary.lens),
  );
  assert.deepStrictEqual(vocabMixed, analyzeVocabularyJs(mixedMessages));
});

test('timelineBuckets chooses automatic granularity and aggregates weekly and monthly buckets accurately', async () => {
  const {
    defaultTimelineGranularity,
    aggregateTimelineBuckets,
  } = await import('./src/utils/timelineBuckets.js');

  assert.equal(defaultTimelineGranularity(30), 'daily');
  assert.equal(defaultTimelineGranularity(365), 'weekly');
  assert.equal(defaultTimelineGranularity(900), 'monthly');

  const days = [
    { key: '2026-01-05', date: '05/01/2026', shortDate: '05/01', daily: 0, cumulative: 0, bySender: { A: 0, B: 0 } }, // Mon W1
    { key: '2026-01-06', date: '06/01/2026', shortDate: '06/01', daily: 5, cumulative: 5, bySender: { A: 3, B: 2 } }, // Tue W1
    { key: '2026-01-12', date: '12/01/2026', shortDate: '12/01', daily: 4, cumulative: 9, bySender: { A: 1, B: 3 } }, // Mon W2
    { key: '2026-02-02', date: '02/02/2026', shortDate: '02/02', daily: 7, cumulative: 16, bySender: { A: 4, B: 3 } }, // Feb
  ];

  const weekly = aggregateTimelineBuckets(days, ['A', 'B'], 'weekly');
  assert.equal(weekly.length, 3);
  assert.equal(weekly[0].daily, 5);
  assert.equal(weekly[0].bySender.A, 3);
  assert.equal(weekly[0].bySender.B, 2);
  assert.equal(weekly[0].cumulative, 5);
  assert.equal(weekly[0].firstActiveKey, '2026-01-06');

  const monthly = aggregateTimelineBuckets(days, ['A', 'B'], 'monthly');
  assert.equal(monthly.length, 2);
  assert.equal(monthly[0].date, 'Tháng 1/2026');
  assert.equal(monthly[0].daily, 9);
  assert.equal(monthly[0].bySender.A, 4);
  assert.equal(monthly[0].bySender.B, 5);
  assert.equal(monthly[0].firstActiveKey, '2026-01-06');
  assert.equal(monthly[1].date, 'Tháng 2/2026');
  assert.equal(monthly[1].daily, 7);
  assert.equal(monthly[1].cumulative, 16);
  assert.equal(monthly[1].firstActiveKey, '2026-02-02');
});

test('timeline isolates reserved, dotted, and prototype-like sender names in bySender', async () => {
  const { initWasm } = await import('./src/wasm/loader.js');
  const { calculateConversationStatsJs, calculateConversationStatsWasm } = await import('./src/utils/statsCalculator.js');
  const { aggregateTimelineBuckets, getSenderCount } = await import('./src/utils/timelineBuckets.js');
  await initWasm();

  const dailyMsgs = [
    message(8, 9, 'daily', 'hi'),
    message(8, 10, 'B', 'yo'),
    message(8, 11, 'Ghost', 'Reacted ❤️ to your message'),
  ];
  const jsDaily = calculateConversationStatsJs(dailyMsgs, ['daily', 'B']);
  const wasmDaily = calculateConversationStatsWasm(dailyMsgs, ['daily', 'B']);
  assert.equal(jsDaily.timelineDaily[0].daily, 2);
  assert.equal(jsDaily.timelineDaily[0].bySender.daily, 1);
  assert.equal(jsDaily.timelineDaily[0].bySender.B, 1);
  assert.equal(Object.hasOwn(jsDaily.timelineDaily[0].bySender, 'Ghost'), false);
  assert.deepStrictEqual(wasmDaily, jsDaily);

  const specialNames = ['key', 'bySender', 'a.b[0]', 'constructor', 'toString', '__proto__'];
  const startMs = Date.UTC(2024, 0, 1, 12, 0, 0);
  const specialMsgs = [
    ...specialNames.map((sender, idx) => ({ sender_name: sender, content: 'msg', timestamp_ms: startMs + idx * 60_000 })),
    { sender_name: 'key', content: 'last', timestamp_ms: startMs + 731 * 86_400_000 },
  ];
  const jsSpecial = calculateConversationStatsJs(specialMsgs, specialNames);
  const wasmSpecial = calculateConversationStatsWasm(specialMsgs, specialNames);
  assert.equal(jsSpecial.timelineDaily.length, 732);
  assert.equal(jsSpecial.timelineDaily[0].key, '2024-01-01');
  assert.equal(jsSpecial.timelineDaily[0].daily, specialNames.length);
  assert.equal(jsSpecial.timelineDaily[1].daily, 0);
  for (const name of specialNames) {
    assert.equal(getSenderCount(jsSpecial.timelineDaily[0], name), 1, `active count for ${name}`);
    assert.equal(getSenderCount(jsSpecial.timelineDaily[1], name), 0, `gap count for ${name}`);
    assert.equal(Object.hasOwn(jsSpecial.timelineDaily[0].bySender, name), true, `own bySender key ${name}`);
    assert.equal(Object.hasOwn(jsSpecial.messageRatio, name), true, `own messageRatio key ${name}`);
    assert.equal(Object.hasOwn(jsSpecial.hourlyDistribution, name), true, `own hourlyDistribution key ${name}`);
    assert.equal(Object.hasOwn(wasmSpecial.timelineDaily[0].bySender, name), true, `wasm own bySender key ${name}`);
  }
  assert.deepStrictEqual(wasmSpecial, jsSpecial);

  const monthly = aggregateTimelineBuckets(jsSpecial.timelineDaily, specialNames, 'monthly');
  const weekly = aggregateTimelineBuckets(jsSpecial.timelineDaily, specialNames, 'weekly');
  assert.equal(monthly[0].key, 'month:2024-01');
  assert.equal(getSenderCount(monthly[0], 'key'), 1);
  assert.equal(getSenderCount(monthly.at(-1), 'key'), 1);
  assert.equal(getSenderCount(monthly[0], '__proto__'), 1);
  assert.equal(getSenderCount(weekly[0], 'a.b[0]'), 1);
  assert.equal(getSenderCount(weekly[0], 'constructor'), 1);
});

test('settings analysis and per-domain external media policy normalize and match domains accurately', async () => {
  const {
    DEFAULT_STOPWORDS,
    normalizeAnalysisSettings,
    parseStopwordsInput,
    normalizeDomainEntry,
    evaluateExternalMediaUrl,
  } = await import('./src/utils/settings.js');

  const clamped = normalizeAnalysisSettings({
    initiatorResetHour: 99,
    maxResponseHours: 0,
    excludeReactions: false,
    customStopwords: ['  Cà ', 'cà', 'PHÊ', ''],
  });
  assert.equal(clamped.initiatorResetHour, 6);
  assert.equal(clamped.maxResponseHours, 1);
  assert.equal(clamped.excludeReactions, false);
  assert.deepEqual(clamped.customStopwords, ['cà', 'phê']);

  // Empty custom stopwords array is preserved (zero stopwords), whereas default list collapses to null
  assert.deepEqual(normalizeAnalysisSettings({ customStopwords: [] }).customStopwords, []);
  assert.equal(normalizeAnalysisSettings({ customStopwords: [...DEFAULT_STOPWORDS] }).customStopwords, null);
  assert.deepEqual(parseStopwordsInput('Anh, em;\ncà phê, anh'), ['anh', 'em', 'cà phê']);

  // Domain normalization & matching
  assert.equal(normalizeDomainEntry('https://www.Media.Tenor.com/view/abc?x=1'), 'media.tenor.com');
  assert.equal(normalizeDomainEntry('*.Imgur.com:443'), 'imgur.com');
  assert.equal(normalizeDomainEntry('not a domain'), '');

  // Master switch off blocks everything
  assert.deepEqual(
    evaluateExternalMediaUrl('https://media.giphy.com/media/1/giphy.gif', { allowExternalMediaPreview: false }),
    { allowed: false, reason: 'disabled', domain: 'media.giphy.com' },
  );

  // Master switch on + default policy allows giphy & tenor, blocks metaCdn & unknown domains
  const enabledDefault = { allowExternalMediaPreview: true };
  assert.equal(evaluateExternalMediaUrl('https://media.giphy.com/media/1/giphy.gif', enabledDefault).allowed, true);
  assert.equal(evaluateExternalMediaUrl('https://c.tenor.com/abc/tenor.gif', enabledDefault).allowed, true);
  assert.deepEqual(
    evaluateExternalMediaUrl('https://scontent.cdninstagram.com/v/a.jpg', enabledDefault),
    { allowed: false, reason: 'domain-blocked', domain: 'scontent.cdninstagram.com' },
  );
  assert.deepEqual(
    evaluateExternalMediaUrl('https://i.imgur.com/cat.gif', enabledDefault),
    { allowed: false, reason: 'domain-blocked', domain: 'i.imgur.com' },
  );

  // Custom domain matches root and subdomains; turning preset off blocks it
  const customPolicy = {
    allowExternalMediaPreview: true,
    externalMediaPolicy: {
      giphy: false,
      tenor: true,
      metaCdn: true,
      allowOtherDomains: false,
      customDomains: ['imgur.com'],
    },
  };
  assert.equal(evaluateExternalMediaUrl('https://media.giphy.com/media/1/giphy.gif', customPolicy).allowed, false);
  assert.equal(evaluateExternalMediaUrl('https://scontent.cdninstagram.com/v/a.jpg', customPolicy).allowed, true);
  assert.equal(evaluateExternalMediaUrl('https://i.imgur.com/cat.gif', customPolicy).allowed, true);
  assert.equal(evaluateExternalMediaUrl('https://example.org/pic.png', customPolicy).allowed, false);
});

test('custom analysis options work identically in JS fallback and Rust WASM', async () => {
  const { initWasm } = await import('./src/wasm/loader.js');
  const { calculateConversationStatsJs, calculateConversationStatsWasm } = await import('./src/utils/statsCalculator.js');
  const { analyzeVocabularyJs, analyzeVocabularyWasm } = await import('./src/utils/wordAnalysis.js');
  await initWasm();

  const msgs = [
    message(8, 1, 'An', 'anh chào buổi tối', 0),
    message(8, 4, 'Bình', 'chào buổi sáng ok', 0),
    message(8, 4, 'An', 'Reacted ❤️ to your message', 10),
  ];

  const customStatsOpts = {
    initiatorResetHour: 0,
    maxResponseHours: 2,
    excludeReactions: false,
  };
  const statsJs = calculateConversationStatsJs(msgs, ['An', 'Bình'], customStatsOpts);
  const statsWasm = calculateConversationStatsWasm(msgs, ['An', 'Bình'], customStatsOpts);
  assert.deepStrictEqual(statsWasm, statsJs);
  assert.equal(statsWasm.totalMessages, 3);
  assert.equal(statsWasm.initiatorStats.totalSessions, 1);
  assert.equal(statsWasm.avgResponseMinutes, 10);

  // Custom stopwords: filter out 'chào', keep 'anh' and 'ok'
  const vocabOpts = { customStopwords: ['chào', 'buổi'] };
  const vocabJs = analyzeVocabularyJs(msgs, vocabOpts);
  const vocabWasm = analyzeVocabularyWasm(msgs, vocabOpts);
  assert.deepStrictEqual(vocabWasm, vocabJs);
  assert.ok(vocabWasm.topWords.some((item) => item.term === 'anh'));
  assert.ok(!vocabWasm.topWords.some((item) => item.term === 'chào'));

  // Empty custom stopwords disables filtering completely
  const emptyStopJs = analyzeVocabularyJs(msgs, { customStopwords: [] });
  const emptyStopWasm = analyzeVocabularyWasm(msgs, { customStopwords: [] });
  assert.deepStrictEqual(emptyStopWasm, emptyStopJs);
  assert.ok(emptyStopWasm.topWords.some((item) => item.term === 'chào' && item.count === 2));
});

test('i18n dictionaries stay 100% key-aligned between vi and en and format localized dates/buckets', async () => {
  const {
    TRANSLATIONS,
    translate,
    formatMonthYear,
    getDayHeaders,
    formatSyncStatusLabel,
  } = await import('./src/utils/i18n.js');
  const { normalizeLanguage } = await import('./src/utils/settings.js');
  const { aggregateTimelineBuckets } = await import('./src/utils/timelineBuckets.js');

  const viKeys = Object.keys(TRANSLATIONS.vi).sort();
  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  assert.deepEqual(enKeys, viKeys, 'English and Vietnamese translation dictionaries must have identical keys');

  assert.equal(normalizeLanguage('en'), 'en');
  assert.equal(normalizeLanguage('vi'), 'vi');
  assert.equal(normalizeLanguage('fr'), 'vi');

  assert.equal(translate('vi', 'viewer.messageCount', { count: '1.200' }), '1.200 tin nhắn');
  assert.equal(translate('en', 'viewer.messageCount', { count: '1,200' }), '1,200 messages');
  assert.equal(formatMonthYear(2026, 5, 'vi'), 'Tháng 5, 2026');
  assert.equal(formatMonthYear(2026, 5, 'en'), 'May 2026');
  assert.deepEqual(getDayHeaders('vi'), ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']);
  assert.deepEqual(getDayHeaders('en'), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.match(formatSyncStatusLabel({ lastSyncedAt: null }, 'en').label, /ZIP/);

  const enMonthly = aggregateTimelineBuckets(
    [{ key: '2026-02-02', date: '02/02/2026', shortDate: '02/02', daily: 4, cumulative: 4, A: 4 }],
    ['A'],
    'monthly',
    'en',
  );
  assert.equal(enMonthly[0].date, 'Feb 2026');
});

test('timezone offsets and calendar-based initiator reset match known answers across TZ processes', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const script = `
    import assert from 'node:assert/strict';
    import { initWasm, isWasmReady, wasmCore } from './src/wasm/loader.js';
    import { calculateConversationStatsJs, calculateConversationStatsWasm } from './src/utils/statsCalculator.js';
    import { packAnalyzeMessages } from './src/utils/wasmPack.js';
    import { finalizeVocabulary } from './src/utils/wordAnalysis.js';

    await initWasm();
    assert.equal(isWasmReady(), true, 'WASM must be ready');

    const prevSelf = globalThis.self;
    const posted = [];
    globalThis.self = { postMessage: (msg) => posted.push(msg) };
    await import('./src/workers/analyzer.worker.js');

    async function runWorkerPacked(messages, participants, analysisOptions) {
      posted.length = 0;
      const packed = packAnalyzeMessages(messages);
      await globalThis.self.onmessage({
        data: {
          id: 1,
          type: 'ANALYZE_PACKED',
          payload: { stats: packed.stats, vocabulary: packed.vocabulary, participants, analysisOptions },
        },
      });
      assert.equal(posted.length, 1);
      assert.equal(posted[0].type, 'SUCCESS', posted[0].error);
      return {
        stats: posted[0].result.stats,
        vocabulary: finalizeVocabulary(posted[0].result.vocabulary),
      };
    }

    function runRawWasm(messages, participants, options = {}) {
      const partNames = participants.map((p) => (typeof p === 'string' ? p : p?.name)).filter(Boolean);
      return wasmCore.calculate_conversation_stats(
        messages,
        partNames,
        options.initiatorResetHour,
        options.maxResponseHours,
        options.excludeReactions,
      );
    }

    const mode = process.env.TEST_TZ_CASE;
    if (mode === 'casablanca') {
      assert.equal(new Date('2024-02-01T12:00:00Z').getTimezoneOffset(), -60, 'Casablanca Feb offset');
      assert.equal(new Date('2024-03-20T23:30:00Z').getTimezoneOffset(), 0, 'Casablanca Ramadan offset');
      assert.equal(new Date('2024-05-01T12:00:00Z').getTimezoneOffset(), -60, 'Casablanca May offset');
      const msgs = [
        { sender_name: 'A', content: 'feb', timestamp_ms: Date.parse('2024-02-01T12:00:00Z') },
        { sender_name: 'B', content: 'ramadan', timestamp_ms: Date.parse('2024-03-20T23:30:00Z') },
        { sender_name: 'A', content: 'may', timestamp_ms: Date.parse('2024-05-01T12:00:00Z') },
      ];
      const js = calculateConversationStatsJs(msgs, ['A', 'B']);
      const packed = calculateConversationStatsWasm(msgs, ['A', 'B']);
      const raw = runRawWasm(msgs, ['A', 'B']);
      const worker = (await runWorkerPacked(msgs, ['A', 'B'])).stats;
      for (const [label, res] of [['js', js], ['packed', packed], ['raw', raw], ['worker', worker]]) {
        assert.deepEqual(res.timelineDailyActive.map((d) => d.key), ['2024-02-01', '2024-03-20', '2024-05-01'], label);
        assert.equal(res.hourlyDistribution.B.evening, 1, label + ' B evening');
      }
    } else if (mode === 'newyork') {
      assert.equal(new Date('2025-03-09T03:00:00Z').getTimezoneOffset(), 300, 'NY EST offset');
      assert.equal(new Date('2025-03-09T07:15:00Z').getTimezoneOffset(), 240, 'NY EDT offset');
      assert.equal(new Date('2025-11-02T05:30:00Z').getTimezoneOffset(), 240, 'NY fallback EDT offset');
      assert.equal(new Date('2025-11-02T06:30:00Z').getTimezoneOffset(), 300, 'NY fallback EST offset');
      const springMsgs = [
        { sender_name: 'A', content: 'eve', timestamp_ms: Date.parse('2025-03-09T03:00:00Z') }, // Mar 8 22:00 EST
        { sender_name: 'B', content: 'start', timestamp_ms: Date.parse('2025-03-09T07:15:00Z') }, // Mar 9 03:15 EDT
        { sender_name: 'C', content: 'later', timestamp_ms: Date.parse('2025-03-09T08:00:00Z') }, // Mar 9 04:00 EDT
      ];
      const js = calculateConversationStatsJs(springMsgs, ['A', 'B', 'C']);
      const packed = calculateConversationStatsWasm(springMsgs, ['A', 'B', 'C']);
      const raw = runRawWasm(springMsgs, ['A', 'B', 'C']);
      const worker = (await runWorkerPacked(springMsgs, ['A', 'B', 'C'])).stats;
      for (const [label, res] of [['js', js], ['packed', packed], ['raw', raw], ['worker', worker]]) {
        assert.equal(res.initiatorStats.totalSessions, 2, label + ' sessions');
        assert.equal(res.initiatorStats.byParticipant.A.count, 1, label + ' A init');
        assert.equal(res.initiatorStats.byParticipant.B.count, 1, label + ' B init');
        assert.equal(res.initiatorStats.byParticipant.C.count, 0, label + ' C init');
        assert.equal(res.participantStats.B.avgResponseMinutes, 255, label + ' B real elapsed resp');
        assert.equal(res.participantStats.C.avgResponseMinutes, 45, label + ' C real elapsed resp');
      }

      // Fall-back repeated 01:xx hour (both < reset 3 -> same Mar/Nov cycle)
      const fallbackMsgs = [
        { sender_name: 'A', content: 'first', timestamp_ms: Date.parse('2025-11-02T05:30:00Z') }, // 01:30 EDT
        { sender_name: 'B', content: 'second', timestamp_ms: Date.parse('2025-11-02T06:30:00Z') }, // 01:30 EST
        { sender_name: 'C', content: 'after', timestamp_ms: Date.parse('2025-11-02T08:05:00Z') }, // 03:05 EST
      ];
      const fbPacked = calculateConversationStatsWasm(fallbackMsgs, ['A', 'B', 'C']);
      const fbJs = calculateConversationStatsJs(fallbackMsgs, ['A', 'B', 'C']);
      assert.equal(fbJs.initiatorStats.totalSessions, 2);
      assert.equal(fbJs.initiatorStats.byParticipant.A.count, 1);
      assert.equal(fbJs.initiatorStats.byParticipant.C.count, 1);
      assert.equal(fbJs.participantStats.B.avgResponseMinutes, 60);
      assert.deepStrictEqual(fbPacked, fbJs);

      // Custom reset hour 0
      const reset0 = { initiatorResetHour: 0 };
      const r0Msgs = [
        { sender_name: 'A', content: 'mid', timestamp_ms: Date.parse('2025-03-09T05:30:00Z') }, // Mar 9 00:30 EST
        { sender_name: 'B', content: 'after', timestamp_ms: Date.parse('2025-03-09T07:15:00Z') }, // Mar 9 03:15 EDT
      ];
      assert.equal(calculateConversationStatsJs(r0Msgs, ['A', 'B'], reset0).initiatorStats.totalSessions, 1);
      assert.equal(calculateConversationStatsWasm(r0Msgs, ['A', 'B'], reset0).initiatorStats.totalSessions, 1);
      assert.equal(runRawWasm(r0Msgs, ['A', 'B'], reset0).initiatorStats.totalSessions, 1);
    } else if (mode === 'hochiminh') {
      assert.equal(new Date('2026-03-08T02:00:00Z').getTimezoneOffset(), -420, 'VN offset');
      const vnMsgs = [
        { sender_name: 'A', content: 'late', timestamp_ms: Date.parse('2026-03-07T19:55:00Z') }, // Mar 8 02:55 +07
        { sender_name: 'B', content: 'morning', timestamp_ms: Date.parse('2026-03-07T20:05:00Z') }, // Mar 8 03:05 +07
        { sender_name: 'A', content: 'nextyear', timestamp_ms: Date.parse('2027-03-08T02:00:00Z') },
      ];
      const js = calculateConversationStatsJs(vnMsgs, ['A', 'B']);
      const packed = calculateConversationStatsWasm(vnMsgs, ['A', 'B']);
      const raw = runRawWasm(vnMsgs, ['A', 'B']);
      const worker = (await runWorkerPacked(vnMsgs, ['A', 'B'])).stats;
      for (const [label, res] of [['js', js], ['packed', packed], ['raw', raw], ['worker', worker]]) {
        assert.equal(res.initiatorStats.totalSessions, 3, label);
        assert.deepEqual(res.timelineDailyActive.map((d) => d.key), ['2026-03-08', '2027-03-08'], label);
      }
    }
    globalThis.self = prevSelf;
  `;

  for (const [tz, mode] of [
    ['Africa/Casablanca', 'casablanca'],
    ['America/New_York', 'newyork'],
    ['Asia/Ho_Chi_Minh', 'hochiminh'],
  ]) {
    await t.test(`${tz} (${mode})`, () => {
      execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: { ...process.env, TZ: tz, TEST_TZ_CASE: mode },
        stdio: 'pipe',
      });
    });
  }
});

test('system message detection anchors full notices without dropping ordinary sentences', async () => {
  const { initWasm } = await import('./src/wasm/loader.js');
  const { isSystemMessageText, isSystemMessageTextJs, analyzeVocabularyJs, analyzeVocabularyWasm } = await import('./src/utils/wordAnalysis.js');
  await initWasm();

  const realNotices = [
    'Đã gửi một hình ảnh',
    'Bạn đã gửi một file đính kèm.',
    'Lan đã gửi một video.',
    'Sent an attachment',
    'You sent a photo.',
    'Cuộc gọi video đã kết thúc',
    'Cuộc gọi thoại bị nhỡ',
    'Lan đã bỏ lỡ cuộc gọi video.',
    'Video call ended',
    'You missed a video call.',
    'Nguye\u0302\u0303n đã gửi một hình ảnh.',
    'Hie\u0302\u0301u sent a photo.',
    'Đa\u0323t đã bỏ lỡ cuộc gọi video.',
    'This message was unsent',
    'Tin nhắn đã bị thu hồi',
    'Reacted ❤️ to your message',
    'Reacted ❤️ to your message.',
    'Reacted ❤️to your message',
    'Đã bày tỏ cảm xúc ❤️ về tin nhắn của bạn.',
    'Đã bày tỏ cảm xúc ❤️về tin nhắn của bạn',
    'Liked a message',
    'Đã thích một tin nhắn',
    '',
  ];
  const { isReactionMessage, isReactionMessageJs } = await import('./src/utils/statsCalculator.js');
  for (const text of realNotices) {
    assert.equal(isSystemMessageTextJs(text), true, `JS should match system notice: ${text}`);
    assert.equal(isSystemMessageText(text), true, `WASM should match system notice: ${text}`);
  }
  const reactionParityCases = [
    ['Reacted ❤️ to your message', true],
    ['Reacted ❤️ to your message.', true],
    ['Reacted ❤️ to your me\u017f\u017fage.', true],
    ['Reacted ❤️to your message', true],
    ['Reacted to your message', true],
    ['Đã bày tỏ cảm xúc ❤️ về tin nhắn của bạn.', true],
    ['Đã bày tỏ cảm xúc ❤️về tin nhắn của bạn', true],
    ['Đã bày tỏ cảm xúc về tin nhắn của bạn', true],
    ['Đã phản ứng ❤️ với tin nhắn của bạn.', true],
    ['Liked a message', true],
    ['Liked a message.', true],
    ['Đã thích một tin nhắn', true],
    ['Đã thích một tin nhắn.', true],
    ['Reacted to your message yesterday', false],
    ['Đã bày tỏ cảm xúc về tin nhắn của bạn hôm qua', false],
  ];
  for (const [text, expected] of reactionParityCases) {
    assert.equal(isReactionMessageJs({ content: text }), expected, `JS reaction: ${text}`);
    assert.equal(isReactionMessage({ content: text }), expected, `WASM reaction: ${text}`);
    assert.equal(isSystemMessageTextJs(text), expected, `JS system==reaction: ${text}`);
    assert.equal(isSystemMessageText(text), expected, `WASM system==reaction: ${text}`);
  }

  const ordinaryTexts = [
    'Mai nhắc tớ về cuộc gọi video với Lan nhé!',
    'I sent a photo last night. Did you see it?',
    'Hôm qua, tớ đã gửi một hình ảnh.',
    'Sao tin nhắn đã bị thu hồi rồi nhỉ?',
    'I saw this message was unsent before I read it',
    'Chào buổi sáng nhé! Cuộc gọi video với Lan vui lắm 😊',
    'She reacted angrily to your message yesterday',
    'He said liked a message',
  ];
  for (const text of ordinaryTexts) {
    assert.equal(isSystemMessageTextJs(text), false, `JS must keep ordinary text: ${text}`);
    assert.equal(isSystemMessageText(text), false, `WASM must keep ordinary text: ${text}`);
  }

  const sample = [
    { content: 'Mai nhắc tớ về cuộc gọi video với Lan nhé!' },
    { content: 'I sent a photo last night. Did you see it?' },
    { content: 'Cuộc gọi video đã kết thúc' },
  ];
  const jsVocab = analyzeVocabularyJs(sample);
  const wasmVocab = analyzeVocabularyWasm(sample);
  assert.deepStrictEqual(wasmVocab, jsVocab);
  assert.ok(jsVocab.topWords.some((w) => w.term === 'video'));
  assert.ok(jsVocab.topWords.some((w) => w.term === 'photo'));
});

test('openImportSession releases per-conversation key caches and tracks committed touchedConversationIds', async () => {
  const { openImportSession, getMessages, getConversations } = await import('./src/services/db.js');
  const { runImportStream } = await import('./src/utils/importStreamRunner.js');
  await deleteTestDatabase();

  const origGetAllKeys = IDBIndex.prototype.getAllKeys;
  let getAllKeysCalls = 0;
  IDBIndex.prototype.getAllKeys = function (...args) {
    getAllKeysCalls += 1;
    return origGetAllKeys.apply(this, args);
  };

  try {
    const base = Date.parse('2025-05-01T10:00:00Z');
    const convA = {
      id: 'd_conv_a',
      title: 'A',
      participants: [{ name: 'Lan' }, { name: 'Nam' }],
      messages: [
        { sender_name: 'Lan', content: 'a1', timestamp_ms: base },
        { sender_name: 'Nam', content: 'a2', timestamp_ms: base + 60_000 },
      ],
    };
    const convB = {
      id: 'd_conv_b',
      title: 'B',
      participants: [{ name: 'Lan' }],
      messages: [
        { sender_name: 'Lan', content: 'b1', timestamp_ms: base + 120_000 },
      ],
    };

    const s1 = await openImportSession();
    try {
      assert.equal(typeof s1.releaseConversation, 'function', 'session must expose releaseConversation');
      await s1.addMessages(convA);
      await s1.saveConversation(convA);
      assert.equal(getAllKeysCalls, 1, 'initial load for A');

      // Repeating A in the same session after saveConversation must reload keys from DB (cache released)
      await s1.addMessages({
        ...convA,
        messages: [
          ...convA.messages,
          { sender_name: 'Lan', content: 'a3', timestamp_ms: base + 180_000 },
        ],
      });
      assert.equal(getAllKeysCalls, 2, 'repeated A after save must reload keys instead of holding old cache');
      await s1.saveConversation(convA);

      assert.deepStrictEqual(s1.summary.touchedConversationIds, ['d_conv_a']);
      assert.equal((await getMessages('d_conv_a')).length, 3);
      assert.equal(s1.summary.messagesImported, 3);
      assert.equal(s1.summary.duplicates, 2);
    } finally {
      s1.close();
    }

    // Duplicate-only reimport with unchanged reactions must NOT mark A touched
    const sDup = await openImportSession();
    try {
      await sDup.addMessages(convA);
      await sDup.saveConversation(convA);
      assert.deepStrictEqual(sDup.summary.touchedConversationIds, [], 'duplicate-only reimport must not touch A');
    } finally {
      sDup.close();
    }

    // Importing B must only mark B touched
    const sB = await openImportSession();
    try {
      await sB.addMessages(convB);
      await sB.saveConversation(convB);
      assert.deepStrictEqual(sB.summary.touchedConversationIds, ['d_conv_b']);
    } finally {
      sB.close();
    }

    // Reaction update on existing message in A must mark A touched
    const sReact = await openImportSession();
    try {
      await sReact.addMessages({
        ...convA,
        messages: [{ ...convA.messages[0], reactions: [{ reaction: '❤️', actor: 'Nam', timestamp: 1700000000 }] }],
      });
      await sReact.saveConversation(convA);
      assert.deepStrictEqual(sReact.summary.touchedConversationIds, ['d_conv_a']);
    } finally {
      sReact.close();
    }

    // runImportStream must release conversation caches on addMessages failure, addMedia failure, and conversation-done
    const released = [];
    const fakeSession = {
      summary: { conversationsImported: 0, conversationsUpdated: 0, messagesImported: 0, mediaImported: 0, duplicates: 0, failed: 0, errors: [], touchedConversationIds: [] },
      addMessages: async (c) => { if (c.id === 'fail_msg') throw new Error('boom msg'); },
      addMedia: async (cid) => { if (cid === 'fail_media') throw new Error('boom media'); },
      saveConversation: async () => {},
      releaseConversation: (cid) => released.push(cid),
      recordFailure: () => { fakeSession.summary.failed += 1; },
      close: () => {},
    };
    async function* fakeEvents() {
      yield { type: 'conversation', conversation: { id: 'fail_msg', title: 'F1' }, totalConversations: 3 };
      yield { type: 'conversation-done', conversation: { id: 'fail_msg', title: 'F1' } };
      yield { type: 'conversation', conversation: { id: 'fail_media', title: 'F2' }, totalConversations: 3 };
      yield { type: 'media', conversationId: 'fail_media', media: [{}] };
      yield { type: 'conversation-done', conversation: { id: 'fail_media', title: 'F2' } };
      yield { type: 'conversation', conversation: { id: 'ok_conv', title: 'OK' }, totalConversations: 3 };
      yield { type: 'conversation-done', conversation: { id: 'ok_conv', title: 'OK' } };
    }
    await runImportStream(new File([''], 'x.zip'), {
      openSession: async () => fakeSession,
      parseStream: () => fakeEvents(),
    });
    assert.ok(released.includes('fail_msg'), 'must release failed addMessages conv');
    assert.ok(released.includes('fail_media'), 'must release failed addMedia conv');
    assert.ok(released.includes('ok_conv'), 'must release finished conv');

    const storedConvs = await getConversations();
    assert.equal(storedConvs.find((c) => c.id === 'd_conv_a')?.messageCount, 3);
  } finally {
    IDBIndex.prototype.getAllKeys = origGetAllKeys;
    await deleteTestDatabase();
  }
});

test('releaseSearchSession only frees matching messages reference', async () => {
  const { ensureSearchSession, releaseSearchSession, resetAnalyzerWorker } = await import('./src/services/analyzerClient.js');
  const prevWorker = globalThis.Worker;
  const posted = [];
  globalThis.Worker = class FakeWorker {
    constructor() { this.listeners = new Map(); }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    postMessage(msg) {
      posted.push(msg);
      if (msg.type === 'SEARCH_INIT') {
        const fns = this.listeners.get('message') || [];
        queueMicrotask(() => {
          for (const fn of fns) fn({ data: { id: msg.id, type: 'SUCCESS', result: { sessionId: msg.payload.sessionId, size: 1 } } });
        });
      }
    }
    terminate() {}
  };
  try {
    const msgsA = [{ sender_name: 'A', content: 'hello', timestamp_ms: 1 }];
    const msgsB = [{ sender_name: 'B', content: 'world', timestamp_ms: 2 }];
    const sessA = await ensureSearchSession(msgsA);
    assert.ok(sessA.sessionId > 0);
    // Mismatched reference must NOT free A
    releaseSearchSession(msgsB);
    assert.equal(posted.filter((m) => m.type === 'SEARCH_FREE').length, 0);
    // Matching reference MUST free A
    releaseSearchSession(msgsA);
    assert.equal(posted.filter((m) => m.type === 'SEARCH_FREE').length, 1);
    assert.equal(posted.find((m) => m.type === 'SEARCH_FREE').payload.sessionId, sessA.sessionId);
  } finally {
    resetAnalyzerWorker();
    globalThis.Worker = prevWorker;
  }
});

test('findFirstMessageIndexForDay matches linear lookup across boundaries, missing days, and non-finite inputs', async () => {
  const { findFirstMessageIndexForDay, transcriptDayKey } = await import('./src/utils/transcriptSearch.js');
  assert.equal(findFirstMessageIndexForDay([], '2025-01-01'), -1);

  const day1Start = new Date(2025, 4, 1, 0, 0, 0, 0).getTime();
  const day1Late = new Date(2025, 4, 1, 23, 59, 0, 0).getTime();
  const day2Start = new Date(2025, 4, 2, 0, 0, 0, 0).getTime();
  const day4Mid = new Date(2025, 4, 4, 12, 0, 0, 0).getTime();
  const msgs = [
    { id: '1', timestamp_ms: day1Start },
    { id: '2', timestamp_ms: day1Start },
    { id: '3', timestamp_ms: day1Late },
    { id: '4', timestamp_ms: day2Start },
    { id: '5', timestamp_ms: day4Mid },
    { id: '6', timestamp_ms: day4Mid + 1000 },
  ];

  for (const key of ['2025-05-01', '2025-05-02', '2025-05-03', '2025-05-04', '2025-04-30', '2025-05-05', 'bad-key']) {
    assert.equal(
      findFirstMessageIndexForDay(msgs, key),
      msgs.findIndex((m) => transcriptDayKey(m.timestamp_ms) === key),
      `dayKey=${key}`,
    );
  }

  // Non-finite boundary still matches linear fallback
  const withNaN = [{ id: 'n', timestamp_ms: Number.NaN }, ...msgs];
  assert.equal(findFirstMessageIndexForDay(withNaN, '2025-05-04'), 5);

  // Interior non-finite midpoint must still find later valid day
  const interiorNaN = [
    { id: '1', timestamp_ms: day1Start },
    { id: 'n', timestamp_ms: Number.NaN },
    { id: '2', timestamp_ms: day2Start },
  ];
  assert.equal(findFirstMessageIndexForDay(interiorNaN, '2025-05-02'), 2);

  // Local DST transition days (spring-forward / fall-back in DST zones, normal days elsewhere)
  for (const [y, m, d] of [[2025, 2, 9], [2025, 10, 2]]) {
    const start = new Date(y, m, d, 0, 0, 0, 0).getTime();
    const after = new Date(y, m, d, 4, 0, 0, 0).getTime();
    const next = new Date(y, m, d + 1, 0, 1, 0, 0).getTime();
    const prev = new Date(y, m, d - 1, 23, 59, 0, 0).getTime();
    const dstMsgs = [
      { id: 'p', timestamp_ms: prev },
      { id: 's1', timestamp_ms: start },
      { id: 's2', timestamp_ms: start },
      { id: 'a', timestamp_ms: after },
      { id: 'n', timestamp_ms: next },
    ];
    const dayKey = transcriptDayKey(start);
    assert.equal(findFirstMessageIndexForDay(dstMsgs, dayKey), 1, `DST day ${dayKey}`);
    assert.equal(findFirstMessageIndexForDay([dstMsgs[0], dstMsgs[4]], dayKey), -1, `missing DST day ${dayKey}`);
    assert.equal(findFirstMessageIndexForDay([dstMsgs[0], dstMsgs[4]], transcriptDayKey(prev)), 0);
  }
});

test('importMetaZip clears touchedConversationIds on worker error fallback but preserves lists otherwise', async () => {
  const { importMetaZip } = await import('./src/utils/importFlow.js');
  const prevWindow = globalThis.window;
  const prevWorker = globalThis.Worker;
  let workerMode = 'error';

  globalThis.window = {};
  globalThis.Worker = class FakeZipWorker {
    constructor() { this.listeners = new Map(); }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    postMessage(msg) {
      queueMicrotask(() => {
        if (workerMode === 'error') {
          for (const fn of this.listeners.get('error') || []) fn({ message: 'worker crashed mid-import' });
        } else {
          for (const fn of this.listeners.get('message') || []) {
            fn({ data: { id: msg.id, type: 'SUCCESS', summary: { conversationsImported: 1, messagesImported: 2, duplicates: 0, failed: 0, errors: [], touchedConversationIds: ['conv_worker'] } } });
          }
        }
      });
    }
    terminate() {}
  };

  try {
    const file = new File(['zip'], 'archive.zip', { type: 'application/zip' });
    // Normal worker success keeps exact touchedConversationIds
    workerMode = 'success';
    const okSummary = await importMetaZip(file);
    assert.deepStrictEqual(okSummary.touchedConversationIds, ['conv_worker']);

    // Worker crash fallback must mark touchedConversationIds unknown (null)
    // Wait: importMetaZip checks typeof parseStream !== 'function' before using Worker,
    // so exercise a real error path via useWorker default by mocking Worker + db?
    // Actually verify via dynamic hook: override fallback? We can't inject parseStream when using Worker.
    // Exercise non-worker path retains real touchedConversationIds below, and test worker fallback via a
    // clean module loader stubbing ./importStreamRunner.js.
    const { readFile } = await import('node:fs/promises');
    const { transform } = await import('esbuild');
    const flowUrl = new URL('./src/utils/importFlow.js', import.meta.url).href;
    const flowSrc = await readFile(new URL('./src/utils/importFlow.js', import.meta.url), 'utf8');
    const { code } = await transform(flowSrc, {
      loader: 'js',
      format: 'cjs',
      define: { 'import.meta.url': JSON.stringify(flowUrl) },
    });
    const loaded = { exports: {} };
    const fallbackSummary = {
      conversationsImported: 0,
      conversationsUpdated: 1,
      messagesImported: 0,
      mediaImported: 0,
      duplicates: 2,
      failed: 0,
      errors: [],
      touchedConversationIds: [],
    };
    const stubRequire = (id) => {
      if (id === '../services/db.js') return { __esModule: true, importConversations: async () => fallbackSummary };
      if (id === './importStreamRunner.js') return { __esModule: true, runImportStream: async () => fallbackSummary };
      throw new Error(`Unexpected import: ${id}`);
    };
    new Function('require', 'module', 'exports', code)(stubRequire, loaded, loaded.exports);

    let workerPosts = 0;
    const PrevFake = globalThis.Worker;
    globalThis.Worker = class CountingErrorWorker extends PrevFake {
      postMessage(msg) {
        workerPosts += 1;
        super.postMessage(msg);
      }
    };
    workerMode = 'error';
    const recovered = await loaded.exports.importMetaZip(file);
    assert.equal(workerPosts, 1, 'worker must actually start before firing error fallback');
    assert.equal(recovered.duplicates, 2, 'fallback summary counters must be preserved');
    assert.equal(recovered.touchedConversationIds, null, 'worker crash fallback must conservatively mark touchedConversationIds as null');

    // Ordinary worker ERROR message must propagate instead of falling back
    globalThis.Worker = class RejectingWorker extends PrevFake {
      postMessage(msg) {
        queueMicrotask(() => {
          for (const fn of this.listeners.get('message') || []) {
            fn({ data: { id: msg.id, type: 'ERROR', error: 'bad zip structure' } });
          }
        });
      }
    };
    await assert.rejects(() => loaded.exports.importMetaZip(file), /bad zip structure/);
    globalThis.Worker = PrevFake;

    // Non-worker explicit stream path retains true touchedConversationIds
    const streamSummary = { ...fallbackSummary, touchedConversationIds: ['conv_stream'] };
    const loadedStream = { exports: {} };
    new Function('require', 'module', 'exports', code)((id) => {
      if (id === '../services/db.js') return { __esModule: true, importConversations: async () => streamSummary };
      if (id === './importStreamRunner.js') return { __esModule: true, runImportStream: async () => streamSummary };
      throw new Error(`Unexpected import: ${id}`);
    }, loadedStream, loadedStream.exports);
    const direct = await loadedStream.exports.importMetaZip(file, {
      parseStream: async function* () {},
      openSession: async () => ({ summary: streamSummary, close() {} }),
    });
    assert.deepStrictEqual(direct.touchedConversationIds, ['conv_stream']);
  } finally {
    globalThis.window = prevWindow;
    globalThis.Worker = prevWorker;
  }
});

test('importConversations handles null entry safely and tracks media-only, URI-only, unchanged reaction, and partial commit touches', async () => {
  const { importConversations, openImportSession, getMessages, getConversations } = await import('./src/services/db.js');
  await deleteTestDatabase();

  try {
    const base = Date.parse('2025-05-02T08:00:00Z');
    // Null entry followed by valid conversation must record 1 failure and still import valid conversation
    const nullBatch = await importConversations({
      conversations: [
        null,
        {
          id: 'valid_after_null',
          title: 'After Null',
          participants: [{ name: 'Lan' }],
          messages: [{ sender_name: 'Lan', content: 'ok', timestamp_ms: base }],
        },
      ],
      media: [],
      errors: [],
    });
    assert.equal(nullBatch.failed, 1);
    assert.equal(nullBatch.messagesImported, 1);
    assert.deepStrictEqual(nullBatch.touchedConversationIds, ['valid_after_null']);

    // First reaction addition touches conversation; repeating the exact same reaction does NOT
    const sameReaction = await importConversations({
      conversations: [{
        id: 'valid_after_null',
        title: 'After Null',
        participants: [{ name: 'Lan' }],
        messages: [{ sender_name: 'Lan', content: 'ok', timestamp_ms: base, reactions: [{ reaction: '❤️', actor: 'Nam' }] }],
      }],
      media: [],
      errors: [],
    });
    assert.deepStrictEqual(sameReaction.touchedConversationIds, ['valid_after_null']);
    const sameReactionAgain = await importConversations({
      conversations: [{
        id: 'valid_after_null',
        title: 'After Null',
        participants: [{ name: 'Lan' }],
        messages: [{ sender_name: 'Lan', content: 'ok', timestamp_ms: base, reactions: [{ reaction: '❤️', actor: 'Nam' }] }],
      }],
      media: [],
      errors: [],
    });
    assert.deepStrictEqual(sameReactionAgain.touchedConversationIds, [], 'unchanged reactions must not touch conversation');

    // Media-only insert marks conversation touched; re-inserting duplicate media does not
    const mediaPath = 'messages/inbox/valid_after_null/photos/pic.jpg';
    const mediaFirst = await importConversations({
      conversations: [{ id: 'valid_after_null', title: 'After Null', participants: [{ name: 'Lan' }], messages: [] }],
      media: [{ conversationId: 'valid_after_null', path: mediaPath, blob: new Blob(['img']), mimeType: 'image/jpeg' }],
      errors: [],
    });
    assert.equal(mediaFirst.mediaImported, 1);
    assert.deepStrictEqual(mediaFirst.touchedConversationIds, ['valid_after_null']);
    const mediaDup = await importConversations({
      conversations: [{ id: 'valid_after_null', title: 'After Null', participants: [{ name: 'Lan' }], messages: [] }],
      media: [{ conversationId: 'valid_after_null', path: mediaPath, blob: new Blob(['img']), mimeType: 'image/jpeg' }],
      errors: [],
    });
    assert.equal(mediaDup.mediaImported, 0);
    assert.deepStrictEqual(mediaDup.touchedConversationIds, []);

    // URI-only reconciliation to a previously stored Blob (no new media insert) must mark touched
    const uriConvId = 'uri_only_reconcile';
    const canonicalUri = `messages/inbox/${uriConvId}/photos/existing.jpg`;
    await importConversations({
      conversations: [{
        id: uriConvId,
        title: 'URI Only',
        participants: [{ name: 'Lan' }],
        messages: [{ sender_name: 'Lan', timestamp_ms: base, photos: [{ uri: 'photos/existing.jpg' }] }],
      }],
      media: [{ conversationId: uriConvId, path: canonicalUri, blob: new Blob(['stored']), mimeType: 'image/jpeg' }],
      errors: [],
    });
    const reconciled = await importConversations({
      conversations: [{
        id: uriConvId,
        title: 'URI Only',
        participants: [{ name: 'Lan' }],
        messages: [{ sender_name: 'Lan', timestamp_ms: base, photos: [{ uri: canonicalUri }] }],
      }],
      media: [],
      errors: [],
    });
    assert.equal(reconciled.messagesImported, 0);
    assert.equal(reconciled.mediaImported, 0);
    assert.deepStrictEqual(reconciled.touchedConversationIds, [uriConvId], 'URI-only upgrade to existing blob must touch conversation');
    assert.equal((await getMessages(uriConvId))[0].photos[0].uri, canonicalUri);

    // Partial committed batch before later failure still records committed touchedConversationId
    const sPartial = await openImportSession();
    try {
      await sPartial.addMessages({
        id: 'partial_conv',
        title: 'Partial',
        participants: [{ name: 'Lan' }],
        messages: [{ sender_name: 'Lan', content: 'committed', timestamp_ms: base }],
      });
      // Inject a failure on a second batch (invalid IDB key or thrown transaction)
      sPartial.recordFailure({ id: 'partial_conv' }, new Error('later failure'));
      sPartial.releaseConversation('partial_conv');
      assert.deepStrictEqual(sPartial.summary.touchedConversationIds, ['partial_conv']);
      assert.equal(sPartial.summary.failed, 1);
      assert.equal((await getConversations()).find((c) => c.id === 'partial_conv')?.messageCount, 1);
    } finally {
      sPartial.close();
    }
  } finally {
    await deleteTestDatabase();
  }
});






