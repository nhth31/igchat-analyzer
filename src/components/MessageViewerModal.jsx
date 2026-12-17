import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { initWasm, isWasmReady } from '../wasm/loader.js';
import { useModalFocus } from '../hooks/useModalFocus.js';
import { useIsMobile } from '../hooks/useMobileViewport.js';
import { useSwipeDismiss } from '../hooks/useSwipeDismiss.js';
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
import { ensureSearchSession, querySearchSession } from '../services/analyzerClient.js';
import { MessageRow, SearchResult, messageDomId, safeIsoString } from './viewer/MessageRow.jsx';

const PAGE_SIZE = 400;
const MAX_RENDERED_WINDOW = 1200;
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
const MAX_SEARCH_RESULTS = 500;
const INITIAL_SEARCH_RENDER = 60;
const SEARCH_RENDER_STEP = 100;
const WORKER_SEARCH_THRESHOLD = 3000;
const SEARCH_DEBOUNCE_MS = 120;

export default function MessageViewerModal({
  conversation,
  messages = [],
  initialDate,
  initialMessageId,
  allowExternalMediaPreview = false,
  externalMediaPolicy = null,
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

  // Shared worker-backed search index (cached per conversation across modal re-opens)
  useEffect(() => {
    if (!useWorkerSearch || sortedMessages.length === 0) {
      setWorkerSessionReady(null);
      setWorkerSearchResult(null);
      return undefined;
    }

    let cancelled = false;
    ensureSearchSession(sortedMessages)
      .then((result) => {
        if (cancelled) return;
        if (result?.sessionId) {
          setWorkerSessionReady({ sessionId: result.sessionId, messages: sortedMessages });
        } else {
          setWorkerSearchFailed(true);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('Worker search init failed, falling back:', err);
        setWorkerSearchFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [sortedMessages, useWorkerSearch]);

  useEffect(() => {
    if (!useWorkerSearch) return undefined;
    if (!effectiveHasSearchIntent) {
      setWorkerQueryPending(false);
      setWorkerSearchResult(null);
      return undefined;
    }
    if (!workerSessionReady || workerSessionReady.messages !== sortedMessages) {
      setWorkerQueryPending(true);
      return undefined;
    }

    const { sessionId } = workerSessionReady;
    let cancelled = false;
    setWorkerQueryPending(true);

    querySearchSession(sessionId, debouncedQuery, searchOptions, MAX_SEARCH_RESULTS)
      .then((result) => {
        if (cancelled) return;
        setWorkerQueryPending(false);
        if (result?.sessionId === sessionId) {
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
          setWorkerSearchFailed(true);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('Worker search query failed, falling back:', err);
        setWorkerQueryPending(false);
        setWorkerSearchFailed(true);
      });

    return () => {
      cancelled = true;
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

  const results = useMemo(() => {
    if (!hasSearchIntent) return [];
    if (useWorkerSearch) {
      return workerSearchResult?.messages === sortedMessages ? workerSearchResult.items : [];
    }
    return syncSearchOutcome.items;
  }, [hasSearchIntent, useWorkerSearch, workerSearchResult, sortedMessages, syncSearchOutcome.items]);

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
                onClick={() => onOpenSettings('appearance')}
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
                  externalMediaPolicy={externalMediaPolicy}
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

