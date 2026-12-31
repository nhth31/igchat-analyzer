import { openImportSession } from '../services/db.js';

export async function runImportStream(file, dependencies = {}) {
  const onPhase = dependencies.onPhase || (() => {});
  const onProgress = dependencies.onProgress || (() => {});
  const parseStream = dependencies.parseStream;
  if (typeof parseStream !== 'function') {
    throw new Error('Missing parseStream implementation.');
  }
  const openSession = dependencies.openSession || openImportSession;
  const session = await openSession();

  onPhase('reading');
  const failedConversations = new Set();
  let saving = false;
  let totalConversations = 0;
  let conversationsProcessed = 0;

  const emitProgress = (currentTitle = '') => {
    onProgress({
      phase: saving ? 'importing' : 'reading',
      totalConversations,
      conversationsProcessed,
      currentTitle,
      messagesImported: session.summary.messagesImported,
      mediaImported: session.summary.mediaImported,
    });
  };

  try {
    for await (const event of parseStream(file, { errors: session.summary.errors })) {
      if (event.type === 'conversation') {
        if (event.totalConversations > 0) {
          totalConversations = Number(event.totalConversations);
        }
        if (!saving) {
          saving = true;
          onPhase('importing');
        }
        emitProgress(event.conversation?.title || event.conversation?.folderName || '');
        try {
          await session.addMessages(event.conversation);
        } catch (error) {
          failedConversations.add(event.conversation.id);
          session.releaseConversation?.(event.conversation.id);
          session.recordFailure(event.conversation, error);
        }
        emitProgress(event.conversation?.title || event.conversation?.folderName || '');
      } else if (event.type === 'media') {
        if (failedConversations.has(event.conversationId)) continue;
        try {
          await session.addMedia(event.conversationId, event.media);
        } catch (error) {
          failedConversations.add(event.conversationId);
          session.releaseConversation?.(event.conversationId);
          session.recordFailure({ id: event.conversationId }, error);
        }
      } else if (event.type === 'conversation-done') {
        conversationsProcessed += 1;
        if (failedConversations.has(event.conversation.id)) {
          session.releaseConversation?.(event.conversation.id);
          emitProgress();
          continue;
        }
        try {
          await session.saveConversation(event.conversation);
        } catch (error) {
          failedConversations.add(event.conversation.id);
          session.recordFailure(event.conversation, error);
        } finally {
          session.releaseConversation?.(event.conversation.id);
        }
        emitProgress(event.conversation?.title || '');
      }
    }
  } finally {
    session.close();
  }

  onPhase('done');
  return session.summary;
}
