import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, MessageSquare, Search, X } from 'lucide-react';
import { formatStorageBytes } from '../utils/settings.js';
import { formatShortActivityDate, formatSyncStatusLabel } from '../utils/i18n.js';
import { useI18n } from '../hooks/useI18n.js';
import { useIsMobile } from '../hooks/useMobileViewport.js';
import { useSwipeDismiss } from '../hooks/useSwipeDismiss.js';

export default function Sidebar({
  conversations = [],
  selectedId,
  query,
  onQueryChange,
  onSelect,
  onClose,
  open = false,
  busy = false,
  storageInfo = null,
  onClearAll,
}) {
  const { lang, locale, t, formatNumber } = useI18n();
  const sidebarRef = useRef(null);
  const isMobile = useIsMobile();
  const [confirmClear, setConfirmClear] = useState(false);
  const [sortBy, setSortBy] = useState(() => {
    try {
      return localStorage.getItem('hoi_am_conv_sort') || 'recent';
    } catch {
      return 'recent';
    }
  });

  const handleSortChange = (newSort) => {
    setSortBy(newSort);
    try {
      localStorage.setItem('hoi_am_conv_sort', newSort);
    } catch {
      // Ignore storage quota or private-mode errors
    }
  };

  const normalizedQuery = query.trim().toLocaleLowerCase('vi');
  const filtered = useMemo(() => conversations.filter((conversation) =>
    [conversation.title, ...(conversation.participants || []).map((item) => typeof item === 'string' ? item : item?.name)]
      .filter(Boolean)
      .some((value) => String(value).toLocaleLowerCase('vi').includes(normalizedQuery)),
  ), [conversations, normalizedQuery]);

  const sorted = useMemo(() => {
    const list = [...filtered];
    if (sortBy === 'count') {
      list.sort((a, b) => {
        const diff = (b.messageCount || 0) - (a.messageCount || 0);
        if (diff !== 0) return diff;
        const timeDiff = (b.lastTimestamp || 0) - (a.lastTimestamp || 0);
        if (timeDiff !== 0) return timeDiff;
        return String(a.title || '').localeCompare(String(b.title || ''), 'vi');
      });
    } else {
      list.sort((a, b) => {
        const timeDiff = (b.lastTimestamp || 0) - (a.lastTimestamp || 0);
        if (timeDiff !== 0) return timeDiff;
        const countDiff = (b.messageCount || 0) - (a.messageCount || 0);
        if (countDiff !== 0) return countDiff;
        return String(a.title || '').localeCompare(String(b.title || ''), 'vi');
      });
    }
    return list;
  }, [filtered, sortBy]);

  useEffect(() => {
    if (busy) setConfirmClear(false);
  }, [busy]);

  useEffect(() => {
    if (sidebarRef.current) sidebarRef.current.inert = isMobile && !open;
  }, [isMobile, open]);

  useEffect(() => {
    if (!isMobile || !open) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMobile, open, onClose]);

  const swipeDismiss = useSwipeDismiss({
    direction: 'left',
    enabled: isMobile && open,
    onDismiss: onClose,
  });

  return (
    <>
      {open && <button className="sidebar-backdrop" type="button" aria-label={t('sidebar.closeAria')} onClick={onClose} />}
      <aside
        className={`conversation-sidebar${open ? ' is-open' : ''}`}
        aria-label={t('sidebar.asideAria')}
        aria-hidden={isMobile && !open ? 'true' : undefined}
        ref={sidebarRef}
        {...swipeDismiss.handlers}
        style={swipeDismiss.dragStyle}
      >
        <div className="sidebar-heading">
          <div>
            <p className="sidebar-kicker">{t('sidebar.kicker')}</p>
            <h2>{t('sidebar.heading')} <span>{conversations.length}</span></h2>
          </div>
          <button className="sidebar-close-button" type="button" aria-label={t('sidebar.closeAria')} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <label className="conversation-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">{t('sidebar.searchLabel')}</span>
          <input type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder={t('sidebar.searchPlaceholder')} />
          {query && <button type="button" aria-label={t('sidebar.clearSearch')} onClick={() => onQueryChange('')}><X size={14} /></button>}
        </label>

        <div className="sidebar-sort-bar" role="group" aria-label={t('sidebar.sortAria')}>
          <button
            type="button"
            className={`sidebar-sort-pill${sortBy === 'recent' ? ' is-active' : ''}`}
            onClick={() => handleSortChange('recent')}
            aria-pressed={sortBy === 'recent'}
          >
            <Clock size={13} aria-hidden="true" />
            <span>{t('sidebar.sortRecent')}</span>
          </button>
          <button
            type="button"
            className={`sidebar-sort-pill${sortBy === 'count' ? ' is-active' : ''}`}
            onClick={() => handleSortChange('count')}
            aria-pressed={sortBy === 'count'}
          >
            <MessageSquare size={13} aria-hidden="true" />
            <span>{t('sidebar.sortCount')}</span>
          </button>
        </div>

        {sorted.length ? (
          <nav className="conversation-list" aria-label={t('sidebar.listAria')}>
            {sorted.map((conversation) => {
              const syncMeta = formatSyncStatusLabel(conversation, lang);
              const participants = (conversation.participants || [])
                .map((item) => typeof item === 'string' ? item : item?.name)
                .filter(Boolean);
              const selected = selectedId === conversation.id;
              return (
                <button
                  className={`conversation-row${selected ? ' is-selected' : ''}`}
                  type="button"
                  key={conversation.id}
                  aria-current={selected ? 'page' : undefined}
                  onClick={() => onSelect(conversation.id)}
                >
                  <span className="conversation-avatar" aria-hidden="true">{(conversation.title || '?').trim().charAt(0).toLocaleUpperCase(lang)}</span>
                  <span className="conversation-row-copy">
                    <span className="conversation-title-line">
                      <strong>{conversation.title || t('common.conversationFallback')}</strong>
                      <time>{formatShortActivityDate(conversation.lastTimestamp, lang)}</time>
                    </span>
                    <span className="conversation-participants">{participants.join(' · ') || t('common.noParticipantInfo')}</span>
                    <span className="conversation-row-meta">
                      <span>{t('sidebar.messageCount', { count: formatNumber(conversation.messageCount || 0) })}</span>
                      <span className={`sync-dot sync-${syncMeta.status}`} aria-hidden="true" />
                      <span>{syncMeta.label}</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>
        ) : (
          <div className="sidebar-empty">
            <p>{conversations.length ? t('sidebar.emptySearch') : t('sidebar.emptyList')}</p>
          </div>
        )}

        <div className="sidebar-footnote">
          <span className="local-indicator" aria-hidden="true" />
          <div className="sidebar-storage">
            <span>{t('sidebar.storedLocally')}{storageInfo?.usage ? ` · ${formatStorageBytes(storageInfo.usage, locale)}` : ''}</span>
            {onClearAll && (confirmClear ? (
              <div className="sidebar-clear-confirm" role="group" aria-label={t('sidebar.clearConfirmAria')}>
                <span>{t('sidebar.clearPrompt')}</span>
                <button type="button" className="delete-confirm-yes" disabled={busy} onClick={() => { if (busy) return; setConfirmClear(false); onClearAll(); }}>{t('sidebar.clearYes')}</button>
                <button type="button" disabled={busy} onClick={() => setConfirmClear(false)}>{t('common.cancel')}</button>
              </div>
            ) : (
              <button type="button" className="sidebar-clear-button" disabled={busy} onClick={() => setConfirmClear(true)}>{t('sidebar.clearAll')}</button>
            ))}
          </div>
        </div>
      </aside>
    </>
  );
}
