import { useRef } from 'react';
import { Sticker } from 'lucide-react';
import { formatTranscriptDate, formatTranscriptTime } from '../../utils/transcriptSearch.js';
import { useLocalMediaBlob } from './LocalMedia.jsx';

export function formatReactionActors(entries) {
  if (!entries.length) return '';
  if (entries.length <= 2) return entries.map((e) => e.actor).join(', ');
  return `${entries[0].actor}, ${entries[1].actor} +${entries.length - 2}`;
}

export function formatReactionTooltip(entries, extraNote = '') {
  const lines = entries.map((entry) => {
    if (entry.timestampMs) {
      return `${entry.actor} · ${formatTranscriptTime(entry.timestampMs)} ${formatTranscriptDate(entry.timestampMs)}`;
    }
    return entry.actor;
  });
  return extraNote ? `${lines.join('\n')}\n${extraNote}` : lines.join('\n');
}

export function StickerReactionChip({ conversationId, group, onOpenImage }) {
  const containerRef = useRef(null);
  const { state, url } = useLocalMediaBlob(conversationId, group.uri, containerRef);
  const actorsLabel = formatReactionActors(group.entries);
  const baseTooltip = formatReactionTooltip(group.entries);

  if (state === 'ready') {
    return (
      <button
        type="button"
        ref={containerRef}
        className="reaction-chip is-sticker"
        onClick={() => onOpenImage({ url, name: `Sticker phản hồi (${actorsLabel})`, detail: baseTooltip })}
        title={baseTooltip}
        aria-label={`Sticker cảm xúc từ ${actorsLabel}`}
      >
        <img className="reaction-sticker-thumb" src={url} alt={`Sticker từ ${actorsLabel}`} loading="lazy" />
        {group.entries.length > 1 && <span className="reaction-count">{group.entries.length}</span>}
        <span className="reaction-actors">{actorsLabel}</span>
      </button>
    );
  }

  const isMissing = state === 'missing';
  const missingNote = isMissing ? 'Không tìm thấy ảnh sticker trong dữ liệu đã lưu — thử nhập lại file ZIP để tải ảnh sticker.' : '';

  return (
    <span
      ref={containerRef}
      className={`reaction-chip is-sticker${isMissing ? ' is-missing' : ' is-loading'}`}
      title={formatReactionTooltip(group.entries, missingNote)}
      aria-label={`Sticker cảm xúc từ ${actorsLabel}`}
    >
      <Sticker size={14} aria-hidden="true" />
      <span className="reaction-sticker-label">Sticker</span>
      {group.entries.length > 1 && <span className="reaction-count">{group.entries.length}</span>}
      <span className="reaction-actors">{actorsLabel}</span>
    </span>
  );
}

export function MessageReactions({ conversationId, reactions, onOpenImage, onInspectReaction }) {
  if (!reactions.length) return null;
  return (
    <div className="message-reactions" aria-label="Cảm xúc">
      {reactions.map((group) => {
        if (group.type === 'sticker') {
          return (
            <StickerReactionChip
              key={group.key}
              conversationId={conversationId}
              group={group}
              onOpenImage={onOpenImage}
            />
          );
        }
        const actorsLabel = formatReactionActors(group.entries);
        return (
          <button
            type="button"
            key={group.key}
            className="reaction-chip is-emoji"
            title={formatReactionTooltip(group.entries)}
            aria-label={`${group.emoji} từ ${actorsLabel} — chạm để xem chi tiết`}
            onClick={() => onInspectReaction?.({ emoji: group.emoji, entries: group.entries })}
          >
            <span className="reaction-emoji" aria-hidden="true">{group.emoji}</span>
            {group.entries.length > 1 && <span className="reaction-count">{group.entries.length}</span>}
            <span className="reaction-actors">{actorsLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
