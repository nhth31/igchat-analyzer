import { importConversations, openImportSession } from '../services/db.js';

function defaultParseStream(source, options) {
  return (async function* streamArchive() {
    const { parseMetaZipStream } = await import('./zipParser.js');
    yield* parseMetaZipStream(source, options);
  })();
}

export async function importMetaZip(file, dependencies = {}) {
  if (!file || !/\.zip$/i.test(String(file.name || ''))) {
    throw new Error('Vui lòng chọn tệp ZIP được xuất từ Meta (.zip).');
  }

  const onPhase = dependencies.onPhase || (() => {});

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

  const parseStream = dependencies.parseStream || defaultParseStream;
  const openSession = dependencies.openSession || openImportSession;
  const session = await openSession();

  onPhase('reading');
  const failedConversations = new Set();
  let saving = false;

  try {
    for await (const event of parseStream(file, { errors: session.summary.errors })) {
      if (event.type === 'conversation') {
        if (!saving) {
          saving = true;
          onPhase('importing');
        }
        try {
          await session.addMessages(event.conversation);
        } catch (error) {
          failedConversations.add(event.conversation.id);
          session.recordFailure(event.conversation, error);
        }
      } else if (event.type === 'media') {
        if (failedConversations.has(event.conversationId)) continue;
        try {
          await session.addMedia(event.conversationId, event.media);
        } catch (error) {
          failedConversations.add(event.conversationId);
          session.recordFailure({ id: event.conversationId }, error);
        }
      } else if (event.type === 'conversation-done') {
        if (failedConversations.has(event.conversation.id)) continue;
        try {
          await session.saveConversation(event.conversation);
        } catch (error) {
          failedConversations.add(event.conversation.id);
          session.recordFailure(event.conversation, error);
        }
      }
    }
  } finally {
    session.close();
  }

  onPhase('done');
  return session.summary;
}
