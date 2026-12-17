import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, MessageSquare, Search, X } from 'lucide-react';
import { getSyncStatusMeta } from '../services/db.js';
import { formatStorageBytes } from '../utils/settings.js';
import { useIsMobile } from '../hooks/useMobileViewport.js';
import { useSwipeDismiss } from '../hooks/useSwipeDismiss.js';

const LAST_ACTIVITY_FORMATTER = new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'short', year: 'numeric' });

function formatLastActivity(timestamp) {
  if (!timestamp) return 'Chưa có tin nhắn';
  return LAST_ACTIVITY_FORMATTER.format(new Date(timestamp));
}

export default function Sidebar({
  conversations = [],
  selectedId,
  query,
  onQueryChange,
  onSelect,
  onClose,
  open = false,
  storageInfo = null,
  onClearAll,
}) {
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
      {open && <button className="sidebar-backdrop" type="button" aria-label="Đóng danh sách hội thoại" onClick={onClose} />}
      <aside
        className={`conversation-sidebar${open ? ' is-open' : ''}`}
        aria-label="Danh sách hội thoại"
        aria-hidden={isMobile && !open ? 'true' : undefined}
        ref={sidebarRef}
        {...swipeDismiss.handlers}
        style={swipeDismiss.dragStyle}
      >
        <div className="sidebar-heading">
          <div>
            <p className="sidebar-kicker">Thư viện</p>
            <h2>Hội thoại <span>{conversations.length}</span></h2>
          </div>
          <button className="sidebar-close-button" type="button" aria-label="Đóng danh sách hội thoại" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <label className="conversation-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Tìm hội thoại</span>
          <input type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Tìm tên hoặc người…" />
          {query && <button type="button" aria-label="Xóa tìm kiếm" onClick={() => onQueryChange('')}><X size={14} /></button>}
        </label>

        <div className="sidebar-sort-bar" role="group" aria-label="Sắp xếp hội thoại">
          <button
            type="button"
            className={`sidebar-sort-pill${sortBy === 'recent' ? ' is-active' : ''}`}
            onClick={() => handleSortChange('recent')}
            aria-pressed={sortBy === 'recent'}
          >
            <Clock size={13} aria-hidden="true" />
            <span>Gần nhất</span>
          </button>
          <button
            type="button"
            className={`sidebar-sort-pill${sortBy === 'count' ? ' is-active' : ''}`}
            onClick={() => handleSortChange('count')}
            aria-pressed={sortBy === 'count'}
          >
            <MessageSquare size={13} aria-hidden="true" />
            <span>Nhiều tin nhắn</span>
          </button>
        </div>

        {sorted.length ? (
          <nav className="conversation-list" aria-label="Các cuộc trò chuyện">
            {sorted.map((conversation) => {
              const syncMeta = getSyncStatusMeta(conversation);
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
                  <span className="conversation-avatar" aria-hidden="true">{(conversation.title || '?').trim().charAt(0).toLocaleUpperCase('vi')}</span>
                  <span className="conversation-row-copy">
                    <span className="conversation-title-line">
                      <strong>{conversation.title || 'Cuộc trò chuyện'}</strong>
                      <time>{formatLastActivity(conversation.lastTimestamp)}</time>
                    </span>
                    <span className="conversation-participants">{participants.join(' · ') || 'Chưa có thông tin người tham gia'}</span>
                    <span className="conversation-row-meta">
                      <span>{Number(conversation.messageCount || 0).toLocaleString('vi-VN')} tin nhắn</span>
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
            <p>{conversations.length ? 'Không tìm thấy hội thoại phù hợp.' : 'Các hội thoại bạn nhập sẽ nằm ở đây.'}</p>
          </div>
        )}

        <div className="sidebar-footnote">
          <span className="local-indicator" aria-hidden="true" />
          <div className="sidebar-storage">
            <span>Lưu cục bộ trên thiết bị{storageInfo?.usage ? ` · ${formatStorageBytes(storageInfo.usage)}` : ''}</span>
            {onClearAll && (confirmClear ? (
              <div className="sidebar-clear-confirm" role="group" aria-label="Xác nhận xóa toàn bộ dữ liệu">
                <span>Xóa tất cả dữ liệu?</span>
                <button type="button" className="delete-confirm-yes" onClick={() => { setConfirmClear(false); onClearAll(); }}>Xóa hết</button>
                <button type="button" onClick={() => setConfirmClear(false)}>Hủy</button>
              </div>
            ) : (
              <button type="button" className="sidebar-clear-button" onClick={() => setConfirmClear(true)}>Xóa toàn bộ dữ liệu</button>
            ))}
          </div>
        </div>
      </aside>
    </>
  );
}
