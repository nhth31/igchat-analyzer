import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Music, Video, ChevronDown } from 'lucide-react';
import { buildMemoriesCalendar } from '../../utils/mediaExtractor.js';
import { getMedia } from '../../services/db.js';
import DayMediaModal from '../DayMediaModal.jsx';

const DAY_HEADERS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function CalendarDayThumbnail({ media, conversationId }) {
  const containerRef = useRef(null);
  const [blobUrl, setBlobUrl] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let url = '';

    if (!media?.path) return undefined;

    const loadBlob = async () => {
      try {
        const blob = await getMedia(conversationId, media.path);
        if (cancelled || !blob) return;
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
        setLoaded(true);
      } catch {
        // Fallback to placeholder
      }
    };

    let observer;
    if (typeof IntersectionObserver === 'function' && containerRef.current) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            loadBlob();
            observer?.disconnect();
          }
        },
        { rootMargin: '200px' },
      );
      observer.observe(containerRef.current);
    } else {
      loadBlob();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [conversationId, media?.path]);

  return (
    <div className="cal-cell-thumb-wrapper" ref={containerRef}>
      {media.kind === 'image' && blobUrl ? (
        <img
          src={blobUrl}
          alt={media.name || 'Ảnh kỷ niệm'}
          className={`cal-thumb-image${loaded ? ' is-loaded' : ''}`}
          loading="lazy"
        />
      ) : media.kind === 'video' ? (
        <div className="cal-thumb-video-placeholder">
          {blobUrl ? (
            <video src={blobUrl} preload="metadata" muted playsInline />
          ) : (
            <Video size={16} aria-hidden="true" />
          )}
        </div>
      ) : media.kind === 'audio' ? (
        <div className="cal-thumb-file-placeholder">
          <Music size={16} aria-hidden="true" />
        </div>
      ) : (
        <div className="cal-thumb-file-placeholder">
          <FileText size={16} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

export default function MemoriesCalendarView({ messages = [], conversation, streakRange, onSelectDate, onSelectMessage }) {
  const [kindFilter, setKindFilter] = useState('all'); // 'all' | 'image' | 'video' | 'other'
  const [senderFilter, setSenderFilter] = useState('');
  const [selectedDay, setSelectedDay] = useState(null);

  // Build calendar matrix
  const { months, totalMedia, totalMediaDays } = useMemo(() => {
    return buildMemoriesCalendar(messages, streakRange);
  }, [messages, streakRange]);

  const participantNames = useMemo(() => {
    const set = new Set();
    if (Array.isArray(conversation?.participants)) {
      for (const p of conversation.participants) {
        const name = typeof p === 'string' ? p : p?.name;
        if (name?.trim()) set.add(name.trim());
      }
    }
    for (const month of months) {
      for (const day of month.days) {
        if (day.mediaList) {
          for (const item of day.mediaList) {
            if (item.senderName?.trim()) set.add(item.senderName.trim());
          }
        }
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'vi'));
  }, [conversation?.participants, months]);

  // Filter items in each day cell according to user filter, omitting months with 0 matching items
  const filteredMonths = useMemo(() => {
    return months
      .map((month) => {
        let monthVisibleCount = 0;
        const days = month.days.map((cell) => {
          if (cell.type !== 'day') return cell;

          const matchingMedia = cell.mediaList.filter((item) => {
            if (senderFilter && item.senderName !== senderFilter) return false;
            if (kindFilter === 'image' && item.kind !== 'image') return false;
            if (kindFilter === 'video' && item.kind !== 'video') return false;
            if (kindFilter === 'other' && item.kind !== 'audio' && item.kind !== 'file') return false;
            return true;
          });

          monthVisibleCount += matchingMedia.length;
          const primary = matchingMedia.find((m) => m.kind === 'image') || matchingMedia[0] || null;

          return {
            ...cell,
            filteredMedia: matchingMedia,
            hasMatchingMedia: matchingMedia.length > 0,
            primaryMedia: primary,
          };
        });

        return {
          ...month,
          days,
          filteredMediaCount: monthVisibleCount,
        };
      })
      .filter((month) => month.filteredMediaCount > 0);
  }, [months, kindFilter, senderFilter]);

  const handleMonthJump = (monthKey) => {
    if (!monthKey) return;
    const el = document.getElementById(`memories-month-${monthKey}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <section className="memories-calendar-section" aria-label="Lịch kỷ niệm">
      {/* Thanh công cụ lọc & chọn nhanh thời gian */}
      <div className="memories-toolbar">
        <div className="memories-toolbar-left">
          <div className="memories-filter-pills" role="group" aria-label="Lọc theo loại tệp">
            <button
              type="button"
              className={`memories-pill${kindFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setKindFilter('all')}
            >
              Tất cả
            </button>
            <button
              type="button"
              className={`memories-pill${kindFilter === 'image' ? ' is-active' : ''}`}
              onClick={() => setKindFilter('image')}
            >
              Hình ảnh
            </button>
            <button
              type="button"
              className={`memories-pill${kindFilter === 'video' ? ' is-active' : ''}`}
              onClick={() => setKindFilter('video')}
            >
              Video
            </button>
            <button
              type="button"
              className={`memories-pill${kindFilter === 'other' ? ' is-active' : ''}`}
              onClick={() => setKindFilter('other')}
            >
              Âm thanh & Tệp
            </button>
          </div>
        </div>

        {(participantNames.length > 1 || filteredMonths.length > 1) && (
          <div className="memories-toolbar-selects">
            {participantNames.length > 1 && (
              <div className="memories-sender-select-wrapper">
                <select
                  className="memories-select"
                  value={senderFilter}
                  onChange={(e) => setSenderFilter(e.target.value)}
                  aria-label="Lọc theo người gửi"
                >
                  <option value="">Tất cả người gửi</option>
                  {participantNames.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </div>
            )}
            {filteredMonths.length > 1 && (
              <div className="memories-month-select-wrapper">
                <select
                  className="memories-select"
                  onChange={(e) => handleMonthJump(e.target.value)}
                  defaultValue=""
                  aria-label="Nhảy nhanh đến tháng"
                >
                  <option value="" disabled>Đi tới tháng…</option>
                  {filteredMonths.map((m) => (
                    <option key={m.monthKey} value={m.monthKey}>
                      {m.monthLabel} ({m.filteredMediaCount} tệp)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Dòng cuộn các tháng */}
      {filteredMonths.length ? (
        <div className="memories-months-stream">
          {filteredMonths.map((month) => (
            <article
              key={month.monthKey}
              id={`memories-month-${month.monthKey}`}
              className="memories-month-card"
            >
              <div className="memories-month-header">
                <h3 className="memories-month-title">{month.monthLabel}</h3>
                <span className="memories-month-count">
                  {month.filteredMediaCount} tệp
                </span>
              </div>

              {/* Hàng tiêu đề thứ trong tuần (T2..CN) */}
              <div className="memories-day-names-grid" aria-hidden="true">
                {DAY_HEADERS.map((header) => (
                  <span key={header} className="memories-day-header">{header}</span>
                ))}
              </div>

              {/* Lưới 7 cột */}
              <div className="memories-month-grid" role="grid" aria-label={`Lưới lịch ${month.monthLabel}`}>
                {month.days.map((cell) => {
                  if (cell.type === 'empty') {
                    return <div key={cell.key} className="cal-cell is-empty-slot" aria-hidden="true" />;
                  }

                  const hasFiles = cell.hasMatchingMedia;
                  const count = cell.filteredMedia.length;
                  const isStreak = cell.isStreak && hasFiles;

                  return (
                    <button
                      key={cell.key}
                      type="button"
                      disabled={!hasFiles}
                      onClick={() => hasFiles && setSelectedDay({ ...cell, mediaList: cell.filteredMedia })}
                      className={`cal-cell is-day-slot${hasFiles ? ' has-media' : ' is-empty-day'}${isStreak ? ' is-streak' : ''}`}
                      title={hasFiles ? `${cell.dateLabel}: ${count} tệp` : cell.dateLabel}
                      aria-label={hasFiles ? `${cell.dateLabel}, có ${count} tệp kỷ niệm` : `${cell.dateLabel}, không có tệp`}
                    >
                      <span className="cal-cell-day-num">{cell.dayNumber}</span>

                      {hasFiles && cell.primaryMedia && (
                        <>
                          <CalendarDayThumbnail
                            media={cell.primaryMedia}
                            conversationId={conversation?.id}
                          />
                          {count > 1 && (
                            <span className="cal-cell-badge">
                              {count}
                            </span>
                          )}
                        </>
                      )}

                      {!hasFiles && <span className="cal-cell-empty-dot" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="chart-empty-state">
          {totalMedia > 0
            ? 'Không tìm thấy tệp kỷ niệm nào phù hợp với bộ lọc đã chọn.'
            : 'Không tìm thấy tệp kỷ niệm nào trong hội thoại này.'}
        </div>
      )}

      {/* Thanh tóm tắt chân trang */}
      <footer className="memories-footer-summary">
        <span>{totalMedia.toLocaleString('vi-VN')} tệp đa phương tiện</span>
        <span>·</span>
        <span>{totalMediaDays.toLocaleString('vi-VN')} ngày lưu giữ kỷ niệm</span>
        <span>·</span>
        <span>Múi giờ trên thiết bị</span>
      </footer>

      {/* Modal xem chi tiết tệp của ngày được chọn */}
      {selectedDay && (
        <DayMediaModal
          day={selectedDay}
          conversation={conversation}
          onClose={() => setSelectedDay(null)}
          onSelectDate={onSelectDate}
          onSelectMessage={onSelectMessage}
        />
      )}
    </section>
  );
}

