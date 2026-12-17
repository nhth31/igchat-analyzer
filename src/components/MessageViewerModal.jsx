import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  Play,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sticker,
  X,
} from 'lucide-react';
import { getMedia } from '../services/db.js';
import { initWasm, isWasmReady } from '../wasm/loader.js';
import { useModalFocus } from '../hooks/useModalFocus.js';
import { useIsMobile } from '../hooks/useMobileViewport.js';
import { useSwipeDismiss } from '../hooks/useSwipeDismiss.js';
import { fileName, mediaKind } from '../utils/mediaExtractor.js';
import { isReactionMessage } from '../utils/statsCalculator.js';
import { isSystemMessageText } from '../utils/wordAnalysis.js';
import {
  buildSearchResultSnippet,
  extractContentUrls,
  extractShareMetadata,
  groupReactions,
  isAttachmentPlaceholderContent,
  normalizeReactions,
  tokenizeMessageContent,
} from '../utils/messageDisplay.js';
import {
  createSearchEngine,
  ensureSearchEngineRaw,
  formatTranscriptDate,
  formatTranscriptTime,
  initialTranscriptWindow,
  searchTranscript,
  searchWithEngineLimited,
  transcriptDayKey,
  transcriptWindow,
} from '../utils/transcriptSearch.js';
import { collectSearchWorkerPayload } from '../utils/wasmPack.js';

const PAGE_SIZE = 400;
const MAX_RENDERED_WINDOW = 1200;
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
const MAX_SEARCH_RESULTS = 500;
const INITIAL_SEARCH_RENDER = 60;
const SEARCH_RENDER_STEP = 100;
const WORKER_SEARCH_THRESHOLD = 3000;
const SEARCH_DEBOUNCE_MS = 120;
const SHARE_CAPTION_CLAMP_CHARS = 240;
const SHARE_CAPTION_CLAMP_LINES = 4;
const ATTACHMENT_FIELDS = [
  ['photos', 'image'],
  ['videos', 'video'],
  ['audio_files', 'audio'],
  ['files', 'file'],
];

function attachmentsFor(message) {
  const output = [];
  for (const [field, fallback] of ATTACHMENT_FIELDS) {
    for (const item of Array.isArray(message?.[field]) ? message[field] : []) {
      const path = typeof item === 'string' ? item : item?.uri;
      if (!path) continue;
      output.push({ path, kind: mediaKind(typeof item === 'object' ? item : {}, fallback) });
    }
  }
  return output;
}

function useLocalMediaBlob(conversationId, path, containerRef) {
  const [state, setState] = useState('idle');
  const [url, setUrl] = useState('');
  const [mediaType, setMediaType] = useState('');

  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    let started = false;
    setState('idle');
    setUrl('');
    setMediaType('');

    if (!conversationId || !path) {
      setState('missing');
      return undefined;
    }

    const load = async () => {
      if (started) return;
      started = true;
      setState('loading');
      try {
        const blob = await getMedia(conversationId, path);
        if (cancelled) return;
        if (!blob) {
          setState('missing');
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setMediaType(blob.type || 'application/octet-stream');
        setUrl(objectUrl);
        setState('ready');
      } catch {
        if (!cancelled) setState('missing');
      }
    };

    let observer;
    if (typeof IntersectionObserver === 'function' && containerRef.current) {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          load();
          observer?.disconnect();
        }
      }, { rootMargin: '220px' });
      observer.observe(containerRef.current);
    } else {
      load();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [conversationId, path, containerRef]);

  return { state, url, mediaType };
}

function LocalMedia({ conversationId, path, kind, onOpenImage }) {
  const containerRef = useRef(null);
  const { state, url, mediaType } = useLocalMediaBlob(conversationId, path, containerRef);

  const name = fileName(path);
  const normalizedPath = String(path || '').replaceAll('\\', '/');
  const subtypeClass = kind === 'image'
    ? (/(?:^|\/)stickers_used\//i.test(normalizedPath)
      ? ' attachment-sticker'
      : (/\.gif$/i.test(normalizedPath) ? ' attachment-gif' : ''))
    : '';
  const kindLabel = kind === 'image' ? 'ảnh' : kind === 'video' ? 'video' : kind === 'audio' ? 'âm thanh' : 'tệp';
  return (
    <div className={`message-attachment attachment-${kind}${subtypeClass}`} ref={containerRef}>
      {state === 'ready' && kind === 'image' && (
        <button type="button" className="attachment-image-button" onClick={() => onOpenImage({ url, name })} aria-label={`Mở ảnh ${name}`}>
          <img src={url} alt={name} loading="lazy" />
          <span><ImageIcon size={14} aria-hidden="true" /> Mở ảnh</span>
        </button>
      )}
      {state === 'ready' && kind === 'video' && <video controls preload="metadata" playsInline aria-label={name}><source src={url} type={mediaType} />Trình duyệt không hỗ trợ phát video.</video>}
      {state === 'ready' && kind === 'audio' && <audio controls preload="metadata" aria-label={name}><source src={url} type={mediaType} />Trình duyệt không hỗ trợ phát âm thanh.</audio>}
      {state === 'ready' && kind === 'file' && <a className="attachment-file-link" href={url} download={name}><Download size={15} aria-hidden="true" /><span>{name}</span></a>}
      {(state === 'idle' || state === 'loading') && <div className="attachment-placeholder"><FileText size={15} aria-hidden="true" /><span>Đang mở {kindLabel}…</span></div>}
      {state === 'missing' && <div className="attachment-placeholder is-missing"><FileText size={15} aria-hidden="true" /><span>Không tìm thấy {kindLabel} “{name}” trong ZIP.</span></div>}
    </div>
  );
}

function MessageRichText({ text }) {
  const tokens = tokenizeMessageContent(text);
  if (!tokens.length) return text;
  return tokens.map((token, idx) => (
    token.type === 'link'
      ? (
        <a
          key={`${idx}-${token.href}`}
          className="transcript-inline-link"
          href={token.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {token.value}
        </a>
      )
      : <Fragment key={idx}>{token.value}</Fragment>
  ));
}

function ShareKindIcon({ kind }) {
  if (kind === 'ig-reel' || kind === 'ig-video') return <Film size={13} aria-hidden="true" />;
  if (kind === 'ig-post' || kind === 'gif' || kind === 'image-link') return <ImageIcon size={13} aria-hidden="true" />;
  if (kind === 'ig-story' || kind === 'tiktok' || kind === 'youtube') return <Play size={13} aria-hidden="true" />;
  if (kind === 'threads') return <MessageSquare size={13} aria-hidden="true" />;
  if (kind === 'link') return <Globe size={13} aria-hidden="true" />;
  return <Link2 size={13} aria-hidden="true" />;
}

function MessageShareCard({ shareInfo, onOpenImage, allowExternalMediaPreview = false, onOpenSettings }) {
  const [expanded, setExpanded] = useState(false);
  const [gifFailed, setGifFailed] = useState(false);

  useEffect(() => {
    setExpanded(false);
    setGifFailed(false);
  }, [shareInfo.link, shareInfo.text, allowExternalMediaPreview]);

  const { link, owner, text, classified } = shareInfo;
  const lineCount = text ? text.split('\n').length : 0;
  const isLongCaption = text.length > SHARE_CAPTION_CLAMP_CHARS || lineCount > SHARE_CAPTION_CLAMP_LINES;
  const previewText = !expanded && isLongCaption
    ? `${text.split('\n').slice(0, SHARE_CAPTION_CLAMP_LINES).join('\n').slice(0, SHARE_CAPTION_CLAMP_CHARS).trimEnd()}…`
    : text;

  const showDirectGif = Boolean(allowExternalMediaPreview && classified.isDirectImage && link && !gifFailed);

  return (
    <div className={`message-share-card kind-${classified.kind}`}>
      <div className="share-card-header">
        <div className="share-card-identity">
          <span className="share-card-badge">
            <ShareKindIcon kind={classified.kind} />
            <span>{classified.label}</span>
          </span>
          {owner && <span className="share-card-owner">@{owner}</span>}
        </div>
        {link && (
          <a
            className="share-card-open"
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Mở ${classified.label}${owner ? ` của @${owner}` : ''}`}
          >
            <span>Mở liên kết</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>

      {showDirectGif && (
        <div className="share-card-media">
          <button
            type="button"
            className="attachment-image-button share-card-gif-button"
            onClick={() => onOpenImage({ url: link, name: owner ? `GIF · @${owner}` : 'GIF được chia sẻ', isExternal: true })}
            aria-label="Phóng to ảnh GIF"
          >
            <img
              src={link}
              alt={owner ? `GIF từ @${owner}` : 'GIF được chia sẻ'}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setGifFailed(true)}
            />
            <span><ImageIcon size={14} aria-hidden="true" /> Mở GIF</span>
          </button>
        </div>
      )}

      {classified.isDirectImage && link && !allowExternalMediaPreview && (
        <div className="share-card-privacy-row">
          <p className="share-card-note">Xem trước ảnh/GIF từ mạng ngoài đang tắt để bảo vệ quyền riêng tư.</p>
          {onOpenSettings && (
            <button type="button" className="share-card-settings-link" onClick={onOpenSettings}>
              Mở Cài đặt
            </button>
          )}
        </div>
      )}

      {allowExternalMediaPreview && classified.isDirectImage && gifFailed && (
        <p className="share-card-note">Không tải được ảnh GIF xem trước (cần kết nối mạng hoặc liên kết đã hết hạn).</p>
      )}

      {text && (
        <div className="share-card-caption-wrap">
          <p className="share-card-caption"><MessageRichText text={previewText} /></p>
          {isLongCaption && (
            <button
              type="button"
              className="share-card-expand"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <><ChevronUp size={13} aria-hidden="true" /><span>Thu gọn</span></>
              ) : (
                <><ChevronDown size={13} aria-hidden="true" /><span>Xem thêm</span></>
              )}
            </button>
          )}
        </div>
      )}

      {link ? (
        !showDirectGif && (
          <a
            className="share-card-url"
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            title={link}
          >
            {classified.displayUrl || link}
          </a>
        )
      ) : (
        <p className="share-card-note">Liên kết gốc không có trong bản xuất.</p>
      )}
    </div>
  );
}

function ContentLinkCard({ item }) {
  const { href, classified } = item;
  return (
    <a
      className={`content-link-card kind-${classified.kind}`}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={href}
    >
      <span className="content-link-badge">
        <ShareKindIcon kind={classified.kind} />
        <span>{classified.label}</span>
      </span>
      <span className="content-link-url">{classified.displayUrl || href}</span>
      <ExternalLink size={12} className="content-link-arrow" aria-hidden="true" />
    </a>
  );
}

function formatReactionActors(entries) {
  if (!entries.length) return '';
  if (entries.length <= 2) return entries.map((e) => e.actor).join(', ');
  return `${entries[0].actor}, ${entries[1].actor} +${entries.length - 2}`;
}

function formatReactionTooltip(entries, extraNote = '') {
  const lines = entries.map((entry) => {
    if (entry.timestampMs) {
      return `${entry.actor} · ${formatTranscriptTime(entry.timestampMs)} ${formatTranscriptDate(entry.timestampMs)}`;
    }
    return entry.actor;
  });
  return extraNote ? `${lines.join('\n')}\n${extraNote}` : lines.join('\n');
}

function StickerReactionChip({ conversationId, group, onOpenImage }) {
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

function MessageReactions({ conversationId, reactions, onOpenImage, onInspectReaction }) {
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

function safeIsoString(timestamp) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return '';
  try {
    const d = new Date(ts);
    return Number.isFinite(d.getTime()) ? d.toISOString() : '';
  } catch {
    return '';
  }
}

function messageDomId(message, index) {
  return `transcript-message-${index}`;
}

const MessageRow = memo(function MessageRow({
  message,
  index,
  conversationId,
  previousDay,
  highlighted,
  participantIndex,
  onOpenImage,
  onInspectReaction,
  allowExternalMediaPreview = false,
  onOpenSettings,
}) {
  const timestamp = Number(message.timestamp_ms);
  const day = transcriptDayKey(timestamp);
  const attachments = attachmentsFor(message);
  const shareInfo = extractShareMetadata(message);
  const contentUrls = extractContentUrls(message.content, shareInfo?.link);
  const reactions = groupReactions(normalizeReactions(message));
  const isAttachmentNotice = Boolean((shareInfo || attachments.length) && isAttachmentPlaceholderContent(message.content));
  const systemMessage = !shareInfo && !attachments.length && !reactions.length && isSystemMessageText(message.content);
  const reactionNotice = isReactionMessage(message);

  return (
    <>
      {day !== previousDay && <div className="transcript-day-divider"><span>{formatTranscriptDate(timestamp)}</span></div>}
      <article
        id={messageDomId(message, index)}
        data-timestamp={timestamp}
        tabIndex={-1}
        className={`transcript-message sender-color-${participantIndex % 4}${systemMessage || reactionNotice ? ' is-system-message' : ''}${highlighted ? ' is-highlighted' : ''}`}
        aria-label={`${message.sender_name || 'Người gửi không rõ'}, ${formatTranscriptTime(timestamp)}`}
      >
        <div className="transcript-message-meta">
          <strong>{message.sender_name || 'Người gửi không rõ'}</strong>
          <time dateTime={safeIsoString(timestamp)}>{formatTranscriptTime(timestamp)}</time>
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
            {reactions.length ? 'Nội dung gốc không có trong bản xuất.' : 'Nội dung không có trong bản xuất.'}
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

function SearchResult({ message, index, onJump, participantIndex }) {
  const snippet = buildSearchResultSnippet(message);
  const colorIndex = Number.isFinite(participantIndex) ? Math.abs(participantIndex) % 4 : 0;
  return (
    <article className={`search-result sender-color-${colorIndex}`}>
      <div className="search-result-copy">
        <div className="search-result-meta"><strong>{message.sender_name || 'Người gửi không rõ'}</strong><time>{formatTranscriptDate(message.timestamp_ms)} · {formatTranscriptTime(message.timestamp_ms)}</time></div>
        <p>{snippet.length > 220 ? `${snippet.slice(0, 220)}…` : snippet}</p>
      </div>
      <button type="button" aria-label={`Xem vị trí tin nhắn ${index + 1} của ${message.sender_name || 'người gửi không rõ'}`} onClick={() => onJump(message)}>
        <Eye size={17} aria-hidden="true" /><span>Xem vị trí</span>
      </button>
    </article>
  );
}

export default function MessageViewerModal({
  conversation,
  messages = [],
  initialDate,
  initialMessageId,
  allowExternalMediaPreview = false,
  onOpenSettings,
  focusTrapActive = true,
  onClose,
}) {
  const dialogRef = useRef(null);
  const lightboxRef = useRef(null);
  const reactionSheetRef = useRef(null);
  const searchInputRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const scrollAnchorRef = useRef(null);
  const searchResultsRef = useRef(null);
  const scrollRafRef = useRef(null);
  const highlightTimerRef = useRef(null);
  const searchWorkerRef = useRef(null);
  const searchSessionCounterRef = useRef(0);
  const searchInitReqRef = useRef(0);
  const searchQueryReqRef = useRef(0);

  const sortedMessages = useMemo(() => {
    if (!Array.isArray(messages) || messages.length <= 1) return messages || [];
    for (let i = 1; i < messages.length; i++) {
      if (messages[i].timestamp_ms < messages[i - 1].timestamp_ms) {
        return [...messages].sort((left, right) => left.timestamp_ms - right.timestamp_ms);
      }
    }
    return messages;
  }, [messages]);
  const participantNames = useMemo(() => [...new Set(sortedMessages.map((message) => message.sender_name).filter(Boolean))], [sortedMessages]);
  const participantColorMap = useMemo(() => {
    const map = new Map();
    for (let i = 0; i < participantNames.length; i++) {
      map.set(participantNames[i], i % 4);
    }
    return map;
  }, [participantNames]);

  const targetInitialIndex = useMemo(() => {
    if (initialMessageId) {
      return sortedMessages.findIndex((m, idx) => (m.id || `${m.timestamp_ms}-${idx}`) === initialMessageId);
    }
    if (initialDate) {
      return sortedMessages.findIndex((m) => transcriptDayKey(m.timestamp_ms) === initialDate);
    }
    return -1;
  }, [initialDate, initialMessageId, sortedMessages]);

  const computedWindow = useMemo(() => {
    if (targetInitialIndex >= 0) {
      return transcriptWindow(sortedMessages.length, targetInitialIndex, PAGE_SIZE);
    }
    return initialTranscriptWindow(sortedMessages.length, PAGE_SIZE);
  }, [targetInitialIndex, sortedMessages.length]);

  const [query, setQuery] = useState('');
  const [mode, setMode] = useState('context');
  const [returnedFromSearch, setReturnedFromSearch] = useState(false);
  const [visibleStart, setVisibleStart] = useState(computedWindow.start);
  const [visibleEnd, setVisibleEnd] = useState(computedWindow.end);
  const [pendingScrollId, setPendingScrollId] = useState(() => {
    if (targetInitialIndex >= 0) {
      const msg = sortedMessages[targetInitialIndex];
      return msg?.id || (msg ? `${msg.timestamp_ms}-${targetInitialIndex}` : '');
    }
    return '';
  });
  const [highlightId, setHighlightId] = useState('');
  const [lightbox, setLightbox] = useState(null);
  const [activeReactionDetail, setActiveReactionDetail] = useState(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const isMobile = useIsMobile();

  // Bộ lọc tìm kiếm nâng cao
  const [showAdvanceSearch, setShowAdvanceSearch] = useState(false);
  const [searchOptions, setSearchOptions] = useState({
    matchMode: 'contains',
    caseSensitive: false,
    sender: '',
    hasMediaOnly: false,
  });

  const isFilterActive = searchOptions.matchMode !== 'contains' || searchOptions.caseSensitive || Boolean(searchOptions.sender) || searchOptions.hasMediaOnly;
  const hasSearchIntent = Boolean(query.trim() || searchOptions.sender || searchOptions.hasMediaOnly);

  const [debouncedQuery, setDebouncedQuery] = useState(query);
  useEffect(() => {
    if (sortedMessages.length <= WORKER_SEARCH_THRESHOLD || !query.trim()) {
      setDebouncedQuery(query);
      return undefined;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, sortedMessages.length]);

  const effectiveHasSearchIntent = Boolean(debouncedQuery.trim() || searchOptions.sender || searchOptions.hasMediaOnly);

  const [workerSearchFailed, setWorkerSearchFailed] = useState(false);
  const useWorkerSearch = typeof Worker !== 'undefined' && sortedMessages.length > WORKER_SEARCH_THRESHOLD && !workerSearchFailed;

  const [workerSessionReady, setWorkerSessionReady] = useState(null);
  const [workerSearchResult, setWorkerSearchResult] = useState(null);
  const [workerQueryPending, setWorkerQueryPending] = useState(false);

  // Worker-backed search index for massive chat transcripts (e.g. 200k messages)
  useEffect(() => {
    if (!useWorkerSearch || sortedMessages.length === 0) {
      setWorkerSessionReady(null);
      setWorkerSearchResult(null);
      return undefined;
    }

    if (!searchWorkerRef.current) {
      try {
        searchWorkerRef.current = new Worker(
          new URL('../workers/analyzer.worker.js', import.meta.url),
          { type: 'module' },
        );
      } catch (err) {
        console.warn('Could not instantiate Search Worker, falling back to main thread:', err);
        setWorkerSearchFailed(true);
        return undefined;
      }
    }

    const worker = searchWorkerRef.current;
    const sessionId = ++searchSessionCounterRef.current;
    const initReqId = ++searchInitReqRef.current;
    let cancelled = false;

    const handleInitMessage = (e) => {
      const { id, type, result, error } = e.data || {};
      if (id !== initReqId || cancelled) return;
      if (type === 'SUCCESS' && result?.sessionId === sessionId) {
        setWorkerSessionReady({ sessionId, messages: sortedMessages });
      } else {
        console.warn('Worker search init failed, falling back:', error);
        setWorkerSearchFailed(true);
      }
    };

    const handleWorkerError = (err) => {
      if (cancelled) return;
      console.warn('Search Worker error, falling back:', err);
      setWorkerSearchFailed(true);
    };

    worker.addEventListener('message', handleInitMessage);
    worker.addEventListener('error', handleWorkerError);

    try {
      const payload = collectSearchWorkerPayload(sortedMessages);
      worker.postMessage(
        {
          id: initReqId,
          type: 'SEARCH_INIT',
          payload: {
            sessionId,
            bytes: payload.bytes,
            lens: payload.lens,
            senderIds: payload.senderIds,
            uniqueSenders: payload.uniqueSenders,
            hasMedia: payload.hasMedia,
          },
        },
        [payload.bytes.buffer, payload.lens.buffer, payload.senderIds.buffer, payload.hasMedia.buffer],
      );
    } catch (err) {
      console.warn('Worker SEARCH_INIT postMessage failed, falling back:', err);
      setWorkerSearchFailed(true);
    }

    return () => {
      cancelled = true;
      worker.removeEventListener('message', handleInitMessage);
      worker.removeEventListener('error', handleWorkerError);
      setWorkerSessionReady(null);
      try {
        worker.postMessage({ id: 0, type: 'SEARCH_FREE', payload: { sessionId } });
      } catch {
        // Ignore if worker already terminated
      }
    };
  }, [sortedMessages, useWorkerSearch]);

  useEffect(() => () => {
    if (searchWorkerRef.current) {
      try {
        searchWorkerRef.current.terminate();
      } catch {
        // Ignore terminate error
      }
      searchWorkerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!useWorkerSearch) return undefined;
    if (!effectiveHasSearchIntent) {
      setWorkerQueryPending(false);
      setWorkerSearchResult(null);
      return undefined;
    }
    if (!workerSessionReady || workerSessionReady.messages !== sortedMessages || !searchWorkerRef.current) {
      setWorkerQueryPending(true);
      return undefined;
    }

    const worker = searchWorkerRef.current;
    const reqId = ++searchQueryReqRef.current;
    const { sessionId } = workerSessionReady;
    let cancelled = false;
    setWorkerQueryPending(true);

    const handleQueryMessage = (e) => {
      const { id, type, result, error } = e.data || {};
      if (id !== reqId || cancelled) return;
      setWorkerQueryPending(false);
      if (type === 'SUCCESS' && result?.sessionId === sessionId) {
        const indices = result.indices || [];
        const items = new Array(indices.length);
        for (let i = 0; i < indices.length; i++) {
          items[i] = sortedMessages[indices[i]];
        }
        setWorkerSearchResult({
          messages: sortedMessages,
          items,
          total: Number(result.total) || 0,
        });
      } else {
        console.warn('Worker search query failed, falling back:', error);
        setWorkerSearchFailed(true);
      }
    };

    worker.addEventListener('message', handleQueryMessage);
    try {
      worker.postMessage({
        id: reqId,
        type: 'SEARCH_QUERY',
        payload: {
          sessionId,
          query: debouncedQuery,
          options: searchOptions,
          limit: MAX_SEARCH_RESULTS,
        },
      });
    } catch (err) {
      console.warn('Worker SEARCH_QUERY failed, falling back:', err);
      setWorkerQueryPending(false);
      setWorkerSearchFailed(true);
    }

    return () => {
      cancelled = true;
      worker.removeEventListener('message', handleQueryMessage);
    };
  }, [useWorkerSearch, workerSessionReady, sortedMessages, effectiveHasSearchIntent, debouncedQuery, searchOptions]);

  // Synchronous / fallback search engine for <= 3000 messages or environments without Worker
  const [searchEngineState, setSearchEngineState] = useState(null);

  useEffect(() => {
    if (useWorkerSearch || !Array.isArray(sortedMessages) || sortedMessages.length === 0) {
      setSearchEngineState(null);
      return undefined;
    }
    let cancelled = false;
    let engine = null;

    const mountEngine = () => {
      if (cancelled) return;
      engine = createSearchEngine(sortedMessages);
      if (engine) {
        setSearchEngineState({ engine, messages: sortedMessages });
      }
    };

    if (isWasmReady()) {
      mountEngine();
    } else {
      initWasm().then((ok) => {
        if (ok && !cancelled) mountEngine();
      }).catch(() => {});
    }

    return () => {
      cancelled = true;
      setSearchEngineState(null);
      if (engine && typeof engine.free === 'function') {
        try {
          engine.free();
        } catch {
          // Ignore if already freed
        }
      }
    };
  }, [sortedMessages, useWorkerSearch]);

  const syncSearchOutcome = useMemo(() => {
    if (useWorkerSearch || !effectiveHasSearchIntent) {
      return { items: [], total: 0 };
    }
    if (searchEngineState && searchEngineState.messages === sortedMessages && searchEngineState.engine) {
      try {
        if (searchOptions.caseSensitive) {
          ensureSearchEngineRaw(searchEngineState.engine, sortedMessages);
        }
        const { total, indices } = searchWithEngineLimited(
          searchEngineState.engine,
          debouncedQuery,
          searchOptions,
          MAX_SEARCH_RESULTS,
        );
        const items = new Array(indices.length);
        for (let i = 0; i < indices.length; i++) {
          items[i] = sortedMessages[indices[i]];
        }
        return { items, total };
      } catch (err) {
        console.warn('WASM engine search failed, falling back to JS:', err);
      }
    }
    const matched = searchTranscript(sortedMessages, debouncedQuery, searchOptions);
    return {
      items: matched.slice(0, MAX_SEARCH_RESULTS),
      total: matched.length,
    };
  }, [useWorkerSearch, sortedMessages, debouncedQuery, searchOptions, effectiveHasSearchIntent, searchEngineState]);

  const results = !hasSearchIntent
    ? []
    : useWorkerSearch
      ? (workerSearchResult?.messages === sortedMessages ? workerSearchResult.items : [])
      : syncSearchOutcome.items;

  const resultTotal = !hasSearchIntent
    ? 0
    : useWorkerSearch
      ? (workerSearchResult?.messages === sortedMessages ? workerSearchResult.total : 0)
      : syncSearchOutcome.total;

  const isSearching = hasSearchIntent && (
    query !== debouncedQuery ||
    (useWorkerSearch && (workerQueryPending || !workerSessionReady || workerSessionReady.messages !== sortedMessages))
  );

  const [searchRenderCount, setSearchRenderCount] = useState(INITIAL_SEARCH_RENDER);
  useEffect(() => {
    setSearchRenderCount(INITIAL_SEARCH_RENDER);
    if (searchResultsRef.current) {
      searchResultsRef.current.scrollTop = 0;
    }
  }, [results]);

  const visibleResults = results.length > searchRenderCount
    ? results.slice(0, searchRenderCount)
    : results;

  const handleSearchScroll = () => {
    const el = searchResultsRef.current;
    if (!el || searchRenderCount >= results.length) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 300) {
      setSearchRenderCount((prev) => Math.min(results.length, prev + SEARCH_RENDER_STEP));
    }
  };

  // Mốc ngày hiện tại của tin nhắn đang xem (thuần text)
  const [currentViewTimestamp, setCurrentViewTimestamp] = useState(() => {
    if (targetInitialIndex >= 0 && sortedMessages[targetInitialIndex]?.timestamp_ms) {
      return Number(sortedMessages[targetInitialIndex].timestamp_ms);
    }
    return sortedMessages[computedWindow.start]?.timestamp_ms || sortedMessages[0]?.timestamp_ms || Date.now();
  });

  const handleScroll = () => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const container = scrollContainerRef.current;
      if (!container) return;
      const containerRect = container.getBoundingClientRect();
      const targetY = containerRect.top + 45;
      const messageEls = container.querySelectorAll('.transcript-message');
      if (!messageEls.length) return;

      let low = 0;
      let high = messageEls.length - 1;
      let match = null;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const rect = messageEls[mid].getBoundingClientRect();
        if (rect.bottom >= targetY) {
          match = messageEls[mid];
          high = mid - 1;
        } else {
          low = mid + 1;
        }
      }

      if (match) {
        const numTs = Number(match.getAttribute('data-timestamp'));
        if (Number.isFinite(numTs) && numTs > 0) {
          setCurrentViewTimestamp((prev) => (
            transcriptDayKey(prev) === transcriptDayKey(numTs) ? prev : numTs
          ));
        }
      }
    });
  };

  const captureScrollAnchor = (minIndex, maxExclusiveIndex) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const containerTop = container.getBoundingClientRect().top;
    const messageEls = container.querySelectorAll('.transcript-message');
    let fallbackAnchor = null;
    for (let i = 0; i < messageEls.length; i++) {
      const el = messageEls[i];
      const idx = Number(el.id.replace('transcript-message-', ''));
      if (!Number.isFinite(idx) || idx < minIndex || idx >= maxExclusiveIndex) continue;
      const rect = el.getBoundingClientRect();
      if (!fallbackAnchor) {
        fallbackAnchor = { id: el.id, top: rect.top };
      }
      if (rect.bottom >= containerTop) {
        scrollAnchorRef.current = { id: el.id, top: rect.top };
        return;
      }
    }
    scrollAnchorRef.current = fallbackAnchor;
  };

  useIsomorphicLayoutEffect(() => {
    const anchor = scrollAnchorRef.current;
    const container = scrollContainerRef.current;
    if (!anchor || !container) return;
    scrollAnchorRef.current = null;
    const el = document.getElementById(anchor.id);
    if (!el) return;
    const delta = el.getBoundingClientRect().top - anchor.top;
    if (delta !== 0) {
      container.scrollTop += delta;
    }
  }, [visibleStart, visibleEnd]);

  useModalFocus(dialogRef, {
    initialFocusRef: isMobile ? undefined : searchInputRef,
    paused: !focusTrapActive || Boolean(lightbox || activeReactionDetail),
    onEscape: () => onClose?.(),
  });

  useModalFocus(reactionSheetRef, {
    active: Boolean(activeReactionDetail),
    paused: !focusTrapActive,
    lockScroll: false,
    onEscape: () => setActiveReactionDetail(null),
  });

  useModalFocus(lightboxRef, {
    active: Boolean(lightbox),
    paused: !focusTrapActive,
    lockScroll: false,
    onEscape: () => setLightbox(null),
  });

  const lightboxSwipe = useSwipeDismiss({
    direction: 'down',
    enabled: Boolean(lightbox),
    onDismiss: () => setLightbox(null),
  });

  useEffect(() => () => {
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    if (scrollRafRef.current) window.cancelAnimationFrame(scrollRafRef.current);
  }, []);

  useEffect(() => {
    if (!initialDate && !initialMessageId) return;
    const index = initialMessageId
      ? sortedMessages.findIndex((message, idx) => (message.id || `${message.timestamp_ms}-${idx}`) === initialMessageId)
      : sortedMessages.findIndex((message) => transcriptDayKey(message.timestamp_ms) === initialDate);
    if (index < 0) return;
    const window = transcriptWindow(sortedMessages.length, index, PAGE_SIZE);
    setVisibleStart(window.start);
    setVisibleEnd(window.end);
    setPendingScrollId(sortedMessages[index].id || `${sortedMessages[index].timestamp_ms}-${index}`);
    if (sortedMessages[index]?.timestamp_ms) {
      setCurrentViewTimestamp(Number(sortedMessages[index].timestamp_ms));
    }
  }, [initialDate, initialMessageId, sortedMessages]);

  useEffect(() => {
    if (!pendingScrollId) return undefined;
    const target = sortedMessages.findIndex((message, index) => (message.id || `${message.timestamp_ms}-${index}`) === pendingScrollId);
    if (target < visibleStart || target >= visibleEnd) return undefined;
    const timer = window.setTimeout(() => {
      const element = document.getElementById(messageDomId(sortedMessages[target], target));
      if (!element) return;
      element.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      element.focus({ preventScroll: true });
      if (initialMessageId || returnedFromSearch) {
        setHighlightId(pendingScrollId);
        if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = window.setTimeout(() => {
          setHighlightId((current) => current === pendingScrollId ? '' : current);
          highlightTimerRef.current = null;
        }, 3500);
      }
      setPendingScrollId('');
    }, 50);
    return () => window.clearTimeout(timer);
  }, [pendingScrollId, visibleStart, visibleEnd, sortedMessages, initialMessageId, returnedFromSearch]);

  const close = () => onClose?.();

  const jumpTo = (message) => {
    let index = sortedMessages.findIndex((item) => item === message);
    if (index < 0 && message?.id) {
      index = sortedMessages.findIndex((item) => item.id === message.id);
    }
    if (index < 0) {
      index = sortedMessages.findIndex((item) => item.timestamp_ms === message.timestamp_ms && item.sender_name === message.sender_name);
    }
    if (index < 0) return;
    const window = transcriptWindow(sortedMessages.length, index, PAGE_SIZE);
    setMode('context');
    setReturnedFromSearch(Boolean(hasSearchIntent));
    setVisibleStart(window.start);
    setVisibleEnd(window.end);
    setPendingScrollId(message.id || `${message.timestamp_ms}-${index}`);
    if (message.timestamp_ms) {
      setCurrentViewTimestamp(Number(message.timestamp_ms));
    }
  };

  const handleToggleMobileSearch = () => {
    setMobileSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      } else {
        setShowAdvanceSearch(false);
      }
      return next;
    });
  };

  const visibleMessages = sortedMessages.slice(visibleStart, visibleEnd);
  const dayBeforeStart = visibleStart > 0 ? transcriptDayKey(sortedMessages[visibleStart - 1]?.timestamp_ms) : '';
  const showMobileSearchRow = mobileSearchOpen || hasSearchIntent;

  return (
    <div className="viewer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section className="viewer-modal" role="dialog" aria-modal="true" aria-labelledby="viewer-title" tabIndex={-1} ref={dialogRef}>
        <header className="viewer-header">
          <div className="viewer-title-copy">
            <p className="analysis-kicker">Lịch sử nguyên bản · Lưu cục bộ</p>
            <h2 id="viewer-title">{conversation?.title || 'Cuộc trò chuyện'}</h2>
            <span>{sortedMessages.length.toLocaleString('vi-VN')} tin nhắn</span>
          </div>
          <div className="viewer-header-actions">
            <button
              type="button"
              className={`viewer-search-toggle-button${showMobileSearchRow ? ' is-open' : ''}${hasSearchIntent || isFilterActive ? ' is-active' : ''}`}
              aria-label={showMobileSearchRow ? 'Ẩn thanh tìm kiếm' : 'Mở tìm kiếm trong hội thoại'}
              aria-expanded={showMobileSearchRow}
              onClick={handleToggleMobileSearch}
            >
              <Search size={18} aria-hidden="true" />
              {(hasSearchIntent || isFilterActive) && <span className="filter-active-dot" aria-hidden="true" />}
            </button>
            <span className="viewer-privacy"><ShieldCheck size={15} aria-hidden="true" /> Chỉ trên thiết bị</span>
            {onOpenSettings && (
              <button
                className="viewer-settings-button"
                type="button"
                aria-label="Mở cài đặt"
                title="Cài đặt"
                onClick={onOpenSettings}
              >
                <Settings size={18} aria-hidden="true" />
              </button>
            )}
            <button className="viewer-close-button" type="button" aria-label="Đóng hội thoại" onClick={close}><X size={20} aria-hidden="true" /></button>
          </div>
        </header>

        <div className={`viewer-toolbar${showMobileSearchRow ? ' is-mobile-search-open' : ''}`}>
          <div className="viewer-toolbar-main">
            <div className="viewer-toolbar-left">
              <label className="viewer-search">
                <Search size={17} aria-hidden="true" />
                <span className="sr-only">Tìm trong hội thoại</span>
                <input
                  ref={searchInputRef}
                  type="search"
                  placeholder="Tìm từ khóa hoặc tên người gửi…"
                  value={query}
                  onChange={(event) => {
                    const value = event.target.value;
                    setQuery(value);
                    setReturnedFromSearch(false);
                    setMode(value.trim() || searchOptions.sender || searchOptions.hasMediaOnly ? 'search' : 'context');
                  }}
                />
                {query && (
                  <button
                    type="button"
                    className="viewer-search-clear"
                    aria-label="Xóa từ khóa tìm kiếm"
                    onClick={() => {
                      setQuery('');
                      setReturnedFromSearch(false);
                      if (!searchOptions.sender && !searchOptions.hasMediaOnly) setMode('context');
                      searchInputRef.current?.focus();
                    }}
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                )}
                {hasSearchIntent && (
                  <span className="search-result-count">
                    {isSearching && !results.length ? 'Đang tìm…' : `${resultTotal.toLocaleString('vi-VN')} kết quả`}
                  </span>
                )}
              </label>

              <button
                type="button"
                className={`advance-search-toggle${showAdvanceSearch ? ' is-open' : ''}${isFilterActive ? ' is-active' : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowAdvanceSearch((prev) => !prev);
                }}
                aria-label="Tùy chọn tìm kiếm nâng cao"
                aria-expanded={showAdvanceSearch}
                title="Tùy chọn tìm kiếm nâng cao"
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>Lọc</span>
                {isFilterActive && <span className="filter-active-dot" aria-hidden="true" />}
              </button>
            </div>

            <div className="viewer-toolbar-right">
              {/* DÒNG NGÀY HIỆN TẠI ĐANG XEM: CHỈ HIỆN NGÀY THUẦN TEXT, KHÔNG ICON, KHÔNG CHỮ "Đang xem:" */}
              {mode === 'context' && Number.isFinite(currentViewTimestamp) && (
                <time className="viewer-current-date" dateTime={safeIsoString(currentViewTimestamp)}>
                  {formatTranscriptDate(currentViewTimestamp)}
                </time>
              )}

              {returnedFromSearch && hasSearchIntent && (
                <button className="return-to-search" type="button" onClick={() => { setMode('search'); setReturnedFromSearch(false); searchInputRef.current?.focus(); }}>
                  <ArrowLeft size={15} aria-hidden="true" /> Trở về kết quả tìm kiếm
                </button>
              )}
            </div>
          </div>

          {/* Thanh tùy chọn tìm kiếm nâng cao (Advance Search Panel) */}
          {showAdvanceSearch && (
            <div className="advance-search-panel" role="region" aria-label="Tùy chọn tìm kiếm nâng cao">
              <div className="search-filter-group">
                <span className="search-filter-label">Chế độ khớp:</span>
                <button
                  type="button"
                  className={`search-filter-pill${searchOptions.matchMode === 'contains' ? ' is-selected' : ''}`}
                  onClick={(e) => {
                    e.preventDefault();
                    const next = { ...searchOptions, matchMode: 'contains' };
                    setSearchOptions(next);
                    if (query.trim() || next.sender || next.hasMediaOnly) setMode('search');
                  }}
                >
                  Chứa ký tự
                </button>
                <button
                  type="button"
                  className={`search-filter-pill${searchOptions.matchMode === 'exactWord' ? ' is-selected' : ''}`}
                  onClick={(e) => {
                    e.preventDefault();
                    const next = { ...searchOptions, matchMode: 'exactWord' };
                    setSearchOptions(next);
                    if (query.trim() || next.sender || next.hasMediaOnly) setMode('search');
                  }}
                >
                  Chính xác từ
                </button>
              </div>

              <div className="search-filter-group">
                <button
                  type="button"
                  className={`search-filter-pill${searchOptions.caseSensitive ? ' is-selected' : ''}`}
                  onClick={(e) => {
                    e.preventDefault();
                    const next = { ...searchOptions, caseSensitive: !searchOptions.caseSensitive };
                    setSearchOptions(next);
                    if (query.trim() || next.sender || next.hasMediaOnly) setMode('search');
                  }}
                >
                  Aa Phân biệt hoa thường
                </button>
              </div>

              {participantNames.length > 1 && (
                <div className="search-filter-group">
                  <span className="search-filter-label">Người gửi:</span>
                  <select
                    className="search-filter-select"
                    value={searchOptions.sender}
                    onChange={(e) => {
                      const next = { ...searchOptions, sender: e.target.value };
                      setSearchOptions(next);
                      if (query.trim() || next.sender || next.hasMediaOnly) setMode('search');
                    }}
                  >
                    <option value="">Tất cả người gửi</option>
                    {participantNames.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="search-filter-group">
                <button
                  type="button"
                  className={`search-filter-pill${searchOptions.hasMediaOnly ? ' is-selected' : ''}`}
                  onClick={(e) => {
                    e.preventDefault();
                    const next = { ...searchOptions, hasMediaOnly: !searchOptions.hasMediaOnly };
                    setSearchOptions(next);
                    if (query.trim() || next.sender || next.hasMediaOnly) setMode('search');
                  }}
                >
                  Chỉ tin có tệp đính kèm
                </button>
              </div>

              {isFilterActive && (
                <button
                  type="button"
                  className="search-filter-reset"
                  onClick={(e) => {
                    e.preventDefault();
                    setSearchOptions({ matchMode: 'contains', caseSensitive: false, sender: '', hasMediaOnly: false });
                    if (!query.trim()) setMode('context');
                  }}
                >
                  Đặt lại
                </button>
              )}
            </div>
          )}
        </div>

        {mode === 'search' && hasSearchIntent ? (
          <div className="viewer-search-results" ref={searchResultsRef} onScroll={handleSearchScroll} aria-live="polite">
            {isSearching && !results.length ? (
              <p className="viewer-empty">Đang tìm kiếm trong {sortedMessages.length.toLocaleString('vi-VN')} tin nhắn…</p>
            ) : !resultTotal ? (
              <p className="viewer-empty">Không tìm thấy tin nhắn khớp với tiêu chí tìm kiếm.</p>
            ) : (
              <>
                {resultTotal > results.length && <p className="result-limit-note">Đang hiển thị tối đa {results.length.toLocaleString('vi-VN')} trong {resultTotal.toLocaleString('vi-VN')} kết quả.</p>}
                {visibleResults.map((message, index) => (
                  <SearchResult
                    key={message.id || `${message.timestamp_ms}-${index}`}
                    message={message}
                    index={index}
                    onJump={jumpTo}
                    participantIndex={participantColorMap.get(message.sender_name) ?? 0}
                  />
                ))}
                {visibleResults.length < results.length && (
                  <button
                    className="load-older-messages"
                    type="button"
                    onClick={() => setSearchRenderCount((prev) => Math.min(results.length, prev + SEARCH_RENDER_STEP))}
                  >
                    Hiển thị thêm {Math.min(SEARCH_RENDER_STEP, results.length - visibleResults.length).toLocaleString('vi-VN')} kết quả ({visibleResults.length}/{results.length})
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="transcript-scroll" ref={scrollContainerRef} onScroll={handleScroll} aria-label="Toàn bộ tin nhắn theo thời gian">
            {visibleStart > 0 && (
              <button className="load-older-messages" type="button" onClick={() => {
                const start = Math.max(0, visibleStart - PAGE_SIZE);
                const end = Math.min(visibleEnd, start + MAX_RENDERED_WINDOW);
                captureScrollAnchor(start, end);
                setVisibleStart(start);
                setVisibleEnd(end);
              }}>
                Xem {Math.min(PAGE_SIZE, visibleStart).toLocaleString('vi-VN')} tin nhắn cũ hơn
              </button>
            )}
            {visibleMessages.map((message, localIndex) => {
              const index = visibleStart + localIndex;
              const key = message.id || `${message.timestamp_ms}-${index}`;
              const previousDay = localIndex === 0 ? dayBeforeStart : transcriptDayKey(visibleMessages[localIndex - 1]?.timestamp_ms);
              return (
                <MessageRow
                  key={key}
                  message={message}
                  index={index}
                  conversationId={conversation?.id}
                  previousDay={previousDay}
                  highlighted={highlightId === key}
                  participantIndex={participantColorMap.get(message.sender_name) ?? 0}
                  onOpenImage={setLightbox}
                  onInspectReaction={setActiveReactionDetail}
                  allowExternalMediaPreview={allowExternalMediaPreview}
                  onOpenSettings={onOpenSettings}
                />
              );
            })}
            {visibleEnd < sortedMessages.length && (
              <button className="load-older-messages" type="button" onClick={() => {
                const end = Math.min(sortedMessages.length, visibleEnd + PAGE_SIZE);
                const start = Math.max(visibleStart, end - MAX_RENDERED_WINDOW);
                if (start > visibleStart) {
                  captureScrollAnchor(start, end);
                }
                setVisibleStart(start);
                setVisibleEnd(end);
              }}>
                Xem {Math.min(PAGE_SIZE, sortedMessages.length - visibleEnd).toLocaleString('vi-VN')} tin nhắn mới hơn
              </button>
            )}
            {!visibleMessages.length && <p className="viewer-empty">Bản xuất không có tin nhắn để hiển thị.</p>}
          </div>
        )}
        <div className="viewer-footer"><span>Dữ liệu chỉ được đọc từ bản xuất đã lưu trên thiết bị.</span><span>Ngày theo múi giờ của thiết bị</span></div>
        {activeReactionDetail && (
          <div
            className="reaction-detail-backdrop"
            onMouseDown={(event) => { if (event.target === event.currentTarget) setActiveReactionDetail(null); }}
          >
            <div
              ref={reactionSheetRef}
              tabIndex={-1}
              className="reaction-detail-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="Chi tiết cảm xúc"
            >
              <div className="reaction-detail-header">
                <div className="reaction-detail-title">
                  <span className="reaction-detail-emoji" aria-hidden="true">{activeReactionDetail.emoji}</span>
                  <strong>{activeReactionDetail.entries.length} lượt thả cảm xúc</strong>
                </div>
                <button
                  type="button"
                  className="viewer-close-button"
                  aria-label="Đóng chi tiết cảm xúc"
                  onClick={() => setActiveReactionDetail(null)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <ul className="reaction-detail-list">
                {activeReactionDetail.entries.map((entry, idx) => (
                  <li key={`${entry.actor}-${idx}`}>
                    <strong>{entry.actor}</strong>
                    {entry.timestampMs ? (
                      <time>{formatTranscriptTime(entry.timestampMs)} · {formatTranscriptDate(entry.timestampMs)}</time>
                    ) : (
                      <span>Đã thả cảm xúc</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {lightbox && (
          <div
            ref={lightboxRef}
            tabIndex={-1}
            className="image-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={`Ảnh ${lightbox.name}`}
            onMouseDown={(event) => { if (event.target === event.currentTarget) setLightbox(null); }}
            {...lightboxSwipe.handlers}
          >
            <button type="button" aria-label="Đóng ảnh" onClick={() => setLightbox(null)}><X size={20} /></button>
            <img
              src={lightbox.url}
              alt={lightbox.name}
              referrerPolicy={lightbox.isExternal ? 'no-referrer' : undefined}
              style={lightboxSwipe.dragStyle}
            />
            <span>{lightbox.detail ? `${lightbox.name} · ${lightbox.detail.replaceAll('\n', ', ')}` : lightbox.name}</span>
          </div>
        )}
      </section>
    </div>
  );
}

