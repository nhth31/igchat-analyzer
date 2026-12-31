import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Download, Eye, FileText, Music, X } from 'lucide-react';
import { getMediaMany } from '../services/db.js';
import { useI18n } from '../hooks/useI18n.js';
import { useModalFocus } from '../hooks/useModalFocus.js';
import { useIsMobile } from '../hooks/useMobileViewport.js';
import { useSwipeDismiss } from '../hooks/useSwipeDismiss.js';
import { formatTranscriptDate, formatTranscriptTime } from '../utils/transcriptSearch.js';

// Load media in bounded batches so a day with many large files does not open a
// single huge transaction, while still avoiding one round-trip per thumbnail.
const MEDIA_BATCH_SIZE = 12;

function DayMediaItem({ item, blob, loaded, onOpenLightbox, onSelectMessage }) {
  const { locale, t } = useI18n();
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
            <span>{t('dayMedia.loading')}</span>
          </div>
        )}
        {state === 'missing' && (
          <div className="day-media-placeholder is-missing">
            <FileText size={18} aria-hidden="true" />
            <span>{t('dayMedia.missing')}</span>
          </div>
        )}
        {state === 'ready' && item.kind === 'image' && (
          <button
            type="button"
            className="day-media-image-button"
            onClick={() => onOpenLightbox(item.id)}
            aria-label={t('dayMedia.zoomAria', { name: item.name })}
          >
            <img src={blobUrl} alt={item.name} loading="lazy" />
          </button>
        )}
        {state === 'ready' && item.kind === 'video' && (
          <video controls preload="metadata" playsInline aria-label={item.name}>
            <source src={blobUrl} />
            {t('common.videoUnsupported')}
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
              {t('common.audioUnsupported')}
            </audio>
          </div>
        )}
        {state === 'ready' && item.kind === 'file' && (
          <div className="day-media-file-box">
            <FileText size={20} aria-hidden="true" />
            <div className="day-media-file-info">
              <strong className="truncate">{item.name}</strong>
              <a href={blobUrl} download={item.name} className="day-media-download-link">
                <Download size={13} aria-hidden="true" /> {t('dayMedia.download')}
              </a>
            </div>
          </div>
        )}
      </div>
      <div className="day-media-meta">
        <div className="day-media-meta-info">
          <span className="day-media-sender">{item.senderName}</span>
          <time className="day-media-time">{formatTranscriptTime(item.timestamp, locale)}</time>
        </div>
        {item.messageId && (
          <button
            type="button"
            className="day-media-view-btn"
            onClick={() => onSelectMessage?.(item.messageId)}
            title={t('dayMedia.viewMessageTitle')}
            aria-label={t('dayMedia.viewMessageAria', { name: item.name })}
          >
            <Eye size={12} aria-hidden="true" />
            <span>{t('dayMedia.viewShort')}</span>
          </button>
        )}
      </div>
    </article>
  );
}

export default function DayMediaModal({ day, conversation, onClose, onSelectDate, onSelectMessage }) {
  const { locale, t } = useI18n();
  const dialogRef = useRef(null);
  const bodyRef = useRef(null);
  const lightboxRef = useRef(null);
  const isMobile = useIsMobile();
  const [lightboxItemId, setLightboxItemId] = useState(null);
  const [lightboxBlobUrl, setLightboxBlobUrl] = useState('');
  const [mediaBlobs, setMediaBlobs] = useState(() => new Map());
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const conversationId = conversation?.id;
  const mediaKey = (day?.mediaList || []).map((item) => item.path).filter(Boolean).join('\u0000');

  useEffect(() => {
    let cancelled = false;
    setMediaLoaded(false);
    setMediaBlobs(new Map());
    setLightboxItemId(null);

    const paths = mediaKey ? [...new Set(mediaKey.split('\u0000'))] : [];
    if (!conversationId || paths.length === 0) {
      setMediaLoaded(true);
      return () => { cancelled = true; };
    }

    (async () => {
      const collected = new Map();
      // Show the first batch immediately, then double the batch interval to avoid copying the full map every 12 files.
      let batchCount = 0;
      let batchGap = 1;
      let nextFlushBatch = 1;
      for (let index = 0; index < paths.length; index += MEDIA_BATCH_SIZE) {
        if (cancelled) return;
        const batch = paths.slice(index, index + MEDIA_BATCH_SIZE);
        batchCount += 1;
        try {
          const found = await getMediaMany(conversationId, batch);
          for (const [path, blob] of found) collected.set(path, blob);
        } catch {
          // Leave missing entries; the item renders the "not available" state.
        }
        if (cancelled) return;
        const isLast = index + MEDIA_BATCH_SIZE >= paths.length;
        if (isLast || batchCount >= nextFlushBatch) {
          setMediaBlobs(new Map(collected));
          batchGap *= 2;
          nextFlushBatch = batchCount + batchGap;
        }
      }
      if (!cancelled) setMediaLoaded(true);
    })();

    return () => { cancelled = true; };
  }, [conversationId, mediaKey]);

  const imageItems = useMemo(
    () => (day?.mediaList || []).filter((item) => item.kind === 'image' && mediaBlobs.has(item.path)),
    [day?.mediaList, mediaBlobs],
  );

  const lightboxIndex = useMemo(
    () => (lightboxItemId ? imageItems.findIndex((item) => item.id === lightboxItemId) : -1),
    [imageItems, lightboxItemId],
  );
  const lightboxItem = lightboxIndex >= 0 ? imageItems[lightboxIndex] : null;
  const canGoPrev = lightboxIndex > 0;
  const canGoNext = lightboxIndex >= 0 && lightboxIndex < imageItems.length - 1;

  const goPrev = () => {
    if (canGoPrev) setLightboxItemId(imageItems[lightboxIndex - 1].id);
  };
  const goNext = () => {
    if (canGoNext) setLightboxItemId(imageItems[lightboxIndex + 1].id);
  };

  const lightboxBlob = lightboxItem ? mediaBlobs.get(lightboxItem.path) || null : null;

  useEffect(() => {
    if (!lightboxBlob) {
      setLightboxBlobUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(lightboxBlob);
    setLightboxBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [lightboxBlob]);

  useEffect(() => {
    if (!lightboxItem) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'ArrowLeft' && canGoPrev) {
        event.preventDefault();
        setLightboxItemId(imageItems[lightboxIndex - 1].id);
      } else if (event.key === 'ArrowRight' && canGoNext) {
        event.preventDefault();
        setLightboxItemId(imageItems[lightboxIndex + 1].id);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [lightboxItem, canGoPrev, canGoNext, imageItems, lightboxIndex]);

  useModalFocus(dialogRef, {
    paused: Boolean(lightboxItem),
    onEscape: () => onClose?.(),
  });

  useModalFocus(lightboxRef, {
    active: Boolean(lightboxItem && lightboxBlobUrl),
    lockScroll: false,
    onEscape: () => setLightboxItemId(null),
  });

  const sheetSwipe = useSwipeDismiss({
    direction: 'down',
    enabled: isMobile && !lightboxItem,
    scrollRef: bodyRef,
    onDismiss: onClose,
  });

  const lightboxSwipe = useSwipeDismiss({
    direction: 'down',
    enabled: Boolean(lightboxItem),
    onDismiss: () => setLightboxItemId(null),
    onSwipeLeft: canGoNext ? goNext : undefined,
    onSwipeRight: canGoPrev ? goPrev : undefined,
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
  const dateFormatted = formatTranscriptDate(firstTimestamp, locale);

  return (
    <div className="viewer-backdrop is-sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <section
        className="viewer-modal day-media-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="day-media-title"
        ref={dialogRef}
        tabIndex={-1}
        {...sheetSwipe.handlers}
        style={sheetSwipe.dragStyle}
      >
        <div className="sheet-drag-handle" aria-hidden="true" />
        <header className="viewer-header">
          <div className="viewer-title-copy">
            <p className="analysis-kicker">{t('dayMedia.kicker', { date: day.dateLabel })}</p>
            <h2 id="day-media-title">{dateFormatted}</h2>
            <span>{t('dayMedia.filesSent', { count: day.mediaList.length })}</span>
          </div>
          <div className="viewer-header-actions">
            <button className="viewer-close-button" type="button" aria-label={t('common.close')} onClick={onClose}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="day-media-body" ref={bodyRef}>
          <div className="day-media-grid">
            {day.mediaList.map((item) => (
              <DayMediaItem
                key={item.id}
                item={item}
                blob={mediaBlobs.get(item.path)}
                loaded={mediaLoaded}
                onOpenLightbox={setLightboxItemId}
                onSelectMessage={handleJumpToMessage}
              />
            ))}
          </div>
        </div>

        <footer className="day-media-footer">
          <span className="day-media-footnote">{t('dayMedia.footnote')}</span>
          <button type="button" className="day-media-jump-button" onClick={handleJumpToChat}>
            <span>{t('dayMedia.openDayMessages')}</span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        </footer>

        {lightboxItem && lightboxBlobUrl && (
          <div
            ref={lightboxRef}
            tabIndex={-1}
            className="image-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={t('dayMedia.lightboxAria', { name: lightboxItem.name })}
            onMouseDown={(e) => { if (e.target === e.currentTarget) setLightboxItemId(null); }}
            {...lightboxSwipe.handlers}
          >
            <div className="image-lightbox-controls">
              {imageItems.length > 1 && (
                <span className="image-lightbox-counter" aria-live="polite">
                  {lightboxIndex + 1} / {imageItems.length}
                </span>
              )}
              {lightboxItem.messageId && (
                <button
                  type="button"
                  className="image-lightbox-view-btn"
                  onClick={() => handleJumpToMessage(lightboxItem.messageId)}
                  title={t('dayMedia.lightboxViewTitle')}
                >
                  <Eye size={15} aria-hidden="true" />
                  <span>{t('dayMedia.lightboxView')}</span>
                </button>
              )}
              <button type="button" aria-label={t('dayMedia.lightboxClose')} onClick={() => setLightboxItemId(null)}>
                <X size={20} />
              </button>
            </div>
            {canGoPrev && (
              <button
                type="button"
                className="image-lightbox-nav is-prev"
                aria-label={t('dayMedia.lightboxPrev')}
                onClick={goPrev}
              >
                <ChevronLeft size={22} aria-hidden="true" />
              </button>
            )}
            <img src={lightboxBlobUrl} alt={lightboxItem.name} style={lightboxSwipe.dragStyle} />
            {canGoNext && (
              <button
                type="button"
                className="image-lightbox-nav is-next"
                aria-label={t('dayMedia.lightboxNext')}
                onClick={goNext}
              >
                <ChevronRight size={22} aria-hidden="true" />
              </button>
            )}
            <span>{lightboxItem.name}</span>
          </div>
        )}
      </section>
    </div>
  );
}
