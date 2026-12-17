import { memo } from 'react';
import { Eye } from 'lucide-react';
import { useI18n } from '../../hooks/useI18n.js';
import { isReactionMessage } from '../../utils/statsCalculator.js';
import { isSystemMessageText } from '../../utils/wordAnalysis.js';
import {
  buildSearchResultSnippet,
  extractContentUrls,
  extractShareMetadata,
  groupReactions,
  isAttachmentPlaceholderContent,
  normalizeReactions,
} from '../../utils/messageDisplay.js';
import {
  formatTranscriptDate,
  formatTranscriptTime,
  transcriptDayKey,
} from '../../utils/transcriptSearch.js';
import { attachmentsFor, LocalMedia } from './LocalMedia.jsx';
import { ContentLinkCard, MessageRichText, MessageShareCard } from './MessageShareCard.jsx';
import { MessageReactions } from './MessageReactions.jsx';

export function safeIsoString(timestamp) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return '';
  try {
    const d = new Date(ts);
    return Number.isFinite(d.getTime()) ? d.toISOString() : '';
  } catch {
    return '';
  }
}

export function messageDomId(_message, index) {
  return `transcript-message-${index}`;
}

export const MessageRow = memo(function MessageRow({
  message,
  index,
  conversationId,
  previousDay,
  highlighted,
  participantIndex,
  onOpenImage,
  onInspectReaction,
  allowExternalMediaPreview = false,
  externalMediaPolicy = null,
  onOpenSettings,
}) {
  const { locale, t } = useI18n();
  const timestamp = Number(message.timestamp_ms);
  const day = transcriptDayKey(timestamp);
  const attachments = attachmentsFor(message);
  const shareInfo = extractShareMetadata(message);
  const contentUrls = extractContentUrls(message.content, shareInfo?.link);
  const reactions = groupReactions(normalizeReactions(message));
  const isAttachmentNotice = Boolean((shareInfo || attachments.length) && isAttachmentPlaceholderContent(message.content));
  const systemMessage = !shareInfo && !attachments.length && !reactions.length && isSystemMessageText(message.content);
  const reactionNotice = isReactionMessage(message);
  const senderLabel = message.sender_name || t('common.unknownSender');

  return (
    <>
      {day !== previousDay && <div className="transcript-day-divider"><span>{formatTranscriptDate(timestamp, locale)}</span></div>}
      <article
        id={messageDomId(message, index)}
        data-timestamp={timestamp}
        tabIndex={-1}
        className={`transcript-message sender-color-${participantIndex % 4}${systemMessage || reactionNotice ? ' is-system-message' : ''}${highlighted ? ' is-highlighted' : ''}`}
        aria-label={`${senderLabel}, ${formatTranscriptTime(timestamp, locale)}`}
      >
        <div className="transcript-message-meta">
          <strong>{senderLabel}</strong>
          <time dateTime={safeIsoString(timestamp)}>{formatTranscriptTime(timestamp, locale)}</time>
        </div>
        {message.content && (
          <p className={`transcript-message-content${isAttachmentNotice ? ' is-attachment-notice' : ''}`}>
            <MessageRichText text={message.content} />
          </p>
        )}
        {shareInfo && (
          <MessageShareCard
            shareInfo={shareInfo}
            onOpenImage={onOpenImage}
            allowExternalMediaPreview={allowExternalMediaPreview}
            externalMediaPolicy={externalMediaPolicy}
            onOpenSettings={onOpenSettings}
          />
        )}
        {!!contentUrls.length && (
          <div className="content-link-cards">
            {contentUrls.map((item) => (
              <ContentLinkCard key={item.href} item={item} />
            ))}
          </div>
        )}
        {!!attachments.length && (
          <div className="message-attachments">
            {attachments.map((attachment, attachmentIndex) => (
              <LocalMedia
                key={`${attachment.path}-${attachmentIndex}`}
                conversationId={conversationId}
                path={attachment.path}
                kind={attachment.kind}
                onOpenImage={onOpenImage}
              />
            ))}
          </div>
        )}
        {!message.content && !attachments.length && !shareInfo && (
          <p className="transcript-message-content is-empty">
            {reactions.length ? t('viewer.emptyWithReactions') : t('viewer.emptyNoContent')}
          </p>
        )}
        <MessageReactions
          conversationId={conversationId}
          reactions={reactions}
          onOpenImage={onOpenImage}
          onInspectReaction={onInspectReaction}
        />
      </article>
    </>
  );
});

export function SearchResult({ message, index, onJump, participantIndex }) {
  const { locale, t } = useI18n();
  const snippet = buildSearchResultSnippet(message);
  const colorIndex = Number.isFinite(participantIndex) ? Math.abs(participantIndex) % 4 : 0;
  return (
    <article className={`search-result sender-color-${colorIndex}`}>
      <div className="search-result-copy">
        <div className="search-result-meta">
          <strong>{message.sender_name || t('common.unknownSender')}</strong>
          <time>{formatTranscriptDate(message.timestamp_ms, locale)} · {formatTranscriptTime(message.timestamp_ms, locale)}</time>
        </div>
        <p>{snippet.length > 220 ? `${snippet.slice(0, 220)}…` : snippet}</p>
      </div>
      <button
        type="button"
        aria-label={t('viewer.jumpToMessageAria', {
          index: index + 1,
          sender: message.sender_name || t('viewer.unknownSenderLower'),
        })}
        onClick={() => onJump(message)}
      >
        <Eye size={17} aria-hidden="true" /><span>{t('viewer.jumpToMessage')}</span>
      </button>
    </article>
  );
}
