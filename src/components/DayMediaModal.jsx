import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Download, Eye, FileText, Music, X } from 'lucide-react';
import { getMediaMany } from '../services/db.js';
import { useModalFocus } from '../hooks/useModalFocus.js';
import { formatTranscriptDate, formatTranscriptTime } from '../utils/transcriptSearch.js';

// Load media in bounded batches so a day with many large files does not open a
// single huge transaction, while still avoiding one round-trip per thumbnail.
const MEDIA_BATCH_SIZE = 12;

function DayMediaItem({ item, blob, loaded, onOpenLightbox, onSelectMessage }) {
  const [blobUrl, setBlobUrl] = useState('');

  useEffect(() => {
    if (!blob) {
      setBlobUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  const state = blobUrl ? 'ready' : (loaded ? 'missing' : 'loading');

  return (
    <article className={`day-media-item is-${item.kind}`}>
      <div className="day-media-preview">
        {state === 'loading' && (
          <div className="day-media-placeholder is-loading">
            <span>Đang tải…</span>
          </div>
        )}
        {state === 'missing' && (
          <div className="day-media-placeholder is-missing">
            <FileText size={18} aria-hidden="true" />
            <span>Tệp không có sẵn</span>
          </div>
        )}
        {state === 'ready' && item.kind === 'image' && (
          <button
            type="button"
            className="day-media-image-button"
            onClick={() => onOpenLightbox({ url: blobUrl, name: item.name, messageId: item.messageId })}
            aria-label={`Phóng to ảnh ${item.name}`}
          >
            <img src={blobUrl} alt={item.name} loading="lazy" />
          </button>
        )}
        {state === 'ready' && item.kind === 'video' && (
          <video controls preload="metadata" playsInline aria-label={item.name}>
            <source src={blobUrl} />
            Trình duyệt không hỗ trợ phát video.
          </video>
        )}
        {state === 'ready' && item.kind === 'audio' && (
          <div className="day-media-audio-box">
            <div className="day-media-audio-header">
              <Music size={16} aria-hidden="true" />
              <span className="truncate">{item.name}</span>
            </div>
            <audio controls preload="metadata">
              <source src={blobUrl} />
              Trình duyệt không hỗ trợ phát âm thanh.
            </audio>
          </div>
        )}
        {state === 'ready' && item.kind === 'file' && (
          <div className="day-media-file-box">
            <FileText size={20} aria-hidden="true" />
            <div className="day-media-file-info">
              <strong className="truncate">{item.name}</strong>
              <a href={blobUrl} download={item.name} className="day-media-download-link">
                <Download size={13} aria-hidden="true" /> Tải về
              </a>
            </div>
          </div>
        )}
      </div>
      <div className="day-media-meta">
        <div className="day-media-meta-info">
          <span className="day-media-sender">{item.senderName}</span>
          <time className="day-media-time">{formatTranscriptTime(item.timestamp)}</time>
        </div>
        {item.messageId && (
          <button
            type="button"
            className="day-media-view-btn"
            onClick={() => onSelectMessage?.(item.messageId)}
            title="Xem tin nhắn chứa file này"
            aria-label={`Xem tin nhắn chứa ${item.name}`}
          >
            <Eye size={12} aria-hidden="true" />
            <span>Xem</span>
          </button>
        )}
      </div>
    </article>
  );
}

export default function DayMediaModal({ day, conversation, onClose, onSelectDate, onSelectMessage }) {
  const dialogRef = useRef(null);
  const [lightbox, setLightbox] = useState(null);
  const [mediaBlobs, setMediaBlobs] = useState(() => new Map());
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const conversationId = conversation?.id;
  const mediaKey = (day?.mediaList || []).map((item) => item.path).filter(Boolean).join('\u0000');

  useEffect(() => {
    let cancelled = false;
    setMediaLoaded(false);
    setMediaBlobs(new Map());

    const paths = mediaKey ? mediaKey.split('\u0000') : [];
    if (!conversationId || paths.length === 0) {
      setMediaLoaded(true);
      return () => { cancelled = true; };
    }

    (async () => {
      const collected = new Map();
      for (let index = 0; index < paths.length; index += MEDIA_BATCH_SIZE) {
        if (cancelled) return;
        const batch = paths.slice(index, index + MEDIA_BATCH_SIZE);
        try {
          const found = await getMediaMany(conversationId, batch);
          for (const [path, blob] of found) collected.set(path, blob);
        } catch {
          // Leave missing entries; the item renders the "not available" state.
        }
        if (cancelled) return;
        setMediaBlobs(new Map(collected));
      }
      if (!cancelled) setMediaLoaded(true);
    })();

    return () => { cancelled = true; };
  }, [conversationId, mediaKey]);

  useModalFocus(dialogRef, {
    onEscape: () => {
      if (lightbox) setLightbox(null);
      else onClose?.();
    },
  });

  const handleJumpToChat = () => {
    if (day?.dayKey) {
      onSelectDate?.(day.dayKey);
      onClose?.();
    }
  };

  const handleJumpToMessage = (messageId) => {
    if (messageId) {
      onSelectMessage?.(messageId);
      onClose?.();
    }
  };

  if (!day) return null;

  const firstTimestamp = day.mediaList?.[0]?.timestamp || Date.now();
  const dateFormatted = formatTranscriptDate(firstTimestamp);

  return (
    <div className="viewer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <section className="viewer-modal day-media-modal" role="dialog" aria-modal="true" aria-labelledby="day-media-title" ref={dialogRef} tabIndex={-1}>
        <header className="viewer-header">
          <div className="viewer-title-copy">
            <p className="analysis-kicker">Kỷ niệm trong ngày · {day.dateLabel}</p>
            <h2 id="day-media-title">{dateFormatted}</h2>
            <span>{day.mediaList.length} tệp được gửi trong ngày này</span>
          </div>
          <div className="viewer-header-actions">
            <button className="viewer-close-button" type="button" aria-label="Đóng" onClick={onClose}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="day-media-body">
          <div className="day-media-grid">
            {day.mediaList.map((item) => (
              <DayMediaItem
                key={item.id}
                item={item}
                blob={mediaBlobs.get(item.path)}
                loaded={mediaLoaded}
                onOpenLightbox={setLightbox}
                onSelectMessage={handleJumpToMessage}
              />
            ))}
          </div>
        </div>

        <footer className="day-media-footer">
          <span className="day-media-footnote">Dữ liệu lưu trữ cục bộ trên thiết bị này.</span>
          <button type="button" className="day-media-jump-button" onClick={handleJumpToChat}>
            <span>Mở tin nhắn ngày này</span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        </footer>

        {lightbox && (
          <div className="image-lightbox" role="dialog" aria-modal="true" aria-label={`Ảnh ${lightbox.name}`} onMouseDown={(e) => { if (e.target === e.currentTarget) setLightbox(null); }}>
            <div className="image-lightbox-controls">
              {lightbox.messageId && (
                <button
                  type="button"
                  className="image-lightbox-view-btn"
                  onClick={() => handleJumpToMessage(lightbox.messageId)}
                  title="Xem tin nhắn chứa ảnh này"
                >
                  <Eye size={15} aria-hidden="true" />
                  <span>Xem tin nhắn</span>
                </button>
              )}
              <button type="button" aria-label="Đóng ảnh" onClick={() => setLightbox(null)}>
                <X size={20} />
              </button>
            </div>
            <img src={lightbox.url} alt={lightbox.name} />
            <span>{lightbox.name}</span>
          </div>
        )}
      </section>
    </div>
  );
}
