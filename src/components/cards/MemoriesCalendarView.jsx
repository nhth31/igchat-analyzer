import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Music, Video } from 'lucide-react';
import { useI18n } from '../../hooks/useI18n.js';
import { formatMonthYear, getDayHeaders } from '../../utils/i18n.js';
import { buildMemoriesCalendar } from '../../utils/mediaExtractor.js';
import { getMediaMany } from '../../services/db.js';
import DayMediaModal from '../DayMediaModal.jsx';

function CalendarDayThumbnail({ media, blobUrl, fallbackAlt }) {
  return (
    <div className="cal-cell-thumb-wrapper">
      {media.kind === 'image' && blobUrl ? (
        <img
          src={blobUrl}
          alt={media.name || fallbackAlt}
          className="cal-thumb-image is-loaded"
          loading="lazy"
        />
      ) : media.kind === 'video' ? (
        <div className="cal-thumb-video-placeholder">
          <Video size={16} aria-hidden="true" />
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

function MonthCalendarCard({ month, conversationId, onSelectDay }) {
  const { lang, t } = useI18n();
  const cardRef = useRef(null);
  const [inView, setInView] = useState(false);
  const [thumbUrls, setThumbUrls] = useState(() => new Map());
  const dayHeaders = getDayHeaders(lang);
  const localizedMonthLabel = formatMonthYear(month.year, month.month, lang);

  const imagePathsKey = useMemo(() => {
    const paths = [];
    for (const cell of month.days) {
      if (cell.type === 'day' && cell.hasMatchingMedia && cell.primaryMedia?.kind === 'image' && cell.primaryMedia.path) {
        paths.push(cell.primaryMedia.path);
      }
    }
    return [...new Set(paths)].join('\u0000');
  }, [month.days]);

  useEffect(() => {
    if (inView) return undefined;
    if (typeof IntersectionObserver !== 'function' || !cardRef.current) {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [inView]);

  useEffect(() => {
    let cancelled = false;
    const createdUrls = [];

    if (!inView || !conversationId || !imagePathsKey) {
      setThumbUrls(new Map());
      return () => { cancelled = true; };
    }

    const paths = imagePathsKey.split('\u0000');
    (async () => {
      try {
        const blobs = await getMediaMany(conversationId, paths);
        if (cancelled) return;
        const nextUrls = new Map();
        for (const [path, blob] of blobs) {
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          nextUrls.set(path, url);
        }
        setThumbUrls(nextUrls);
      } catch {
        if (!cancelled) setThumbUrls(new Map());
      }
    })();

    return () => {
      cancelled = true;
      for (const url of createdUrls) {
        URL.revokeObjectURL(url);
      }
    };
  }, [inView, conversationId, imagePathsKey]);

  return (
    <article
      ref={cardRef}
      id={`memories-month-${month.monthKey}`}
      className="memories-month-card"
    >
      <div className="memories-month-header">
        <h3 className="memories-month-title">{localizedMonthLabel}</h3>
        <span className="memories-month-count">
          {t('memories.filesCount', { count: month.filteredMediaCount })}
        </span>
      </div>

      {/* Hàng tiêu đề thứ trong tuần */}
      <div className="memories-day-names-grid" aria-hidden="true">
        {dayHeaders.map((header) => (
          <span key={header} className="memories-day-header">{header}</span>
        ))}
      </div>

      {/* Lưới 7 cột */}
      <div className="memories-month-grid" role="group" aria-label={t('memories.monthGridAria', { label: localizedMonthLabel })}>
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
              onClick={() => hasFiles && onSelectDay({ ...cell, mediaList: cell.filteredMedia })}
              className={`cal-cell is-day-slot${hasFiles ? ' has-media' : ' is-empty-day'}${isStreak ? ' is-streak' : ''}`}
              title={hasFiles ? t('memories.dayTitleCount', { date: cell.dateLabel, count }) : cell.dateLabel}
              aria-label={hasFiles
                ? t('memories.dayAriaCount', { date: cell.dateLabel, count })
                : t('memories.dayAriaEmpty', { date: cell.dateLabel })}
            >
              <span className="cal-cell-day-num">{cell.dayNumber}</span>

              {hasFiles && cell.primaryMedia && (
                <>
                  <CalendarDayThumbnail
                    media={cell.primaryMedia}
                    blobUrl={cell.primaryMedia.kind === 'image' ? thumbUrls.get(cell.primaryMedia.path) : ''}
                    fallbackAlt={t('memories.photoAlt')}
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
  );
}

export default function MemoriesCalendarView({ messages = [], conversation, streakRange, onSelectDate, onSelectMessage }) {
  const { lang, t, formatNumber } = useI18n();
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
    <section className="memories-calendar-section" aria-label={t('memories.aria')}>
      {/* Thanh công cụ lọc & chọn nhanh thời gian */}
      <div className="memories-toolbar">
        <div className="memories-toolbar-left">
          <div className="memories-filter-pills" role="group" aria-label={t('memories.filterKindAria')}>
            <button
              type="button"
              className={`memories-pill${kindFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setKindFilter('all')}
            >
              {t('memories.filterAll')}
            </button>
            <button
              type="button"
              className={`memories-pill${kindFilter === 'image' ? ' is-active' : ''}`}
              onClick={() => setKindFilter('image')}
            >
              {t('memories.filterImage')}
            </button>
            <button
              type="button"
              className={`memories-pill${kindFilter === 'video' ? ' is-active' : ''}`}
              onClick={() => setKindFilter('video')}
            >
              {t('memories.filterVideo')}
            </button>
            <button
              type="button"
              className={`memories-pill${kindFilter === 'other' ? ' is-active' : ''}`}
              onClick={() => setKindFilter('other')}
            >
              {t('memories.filterOther')}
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
                  aria-label={t('memories.filterSenderAria')}
                >
                  <option value="">{t('memories.allSenders')}</option>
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
                  value=""
                  onChange={(e) => {
                    handleMonthJump(e.target.value);
                    e.target.value = '';
                  }}
                  aria-label={t('memories.jumpMonthAria')}
                >
                  <option value="" disabled>{t('memories.jumpMonthPlaceholder')}</option>
                  {filteredMonths.map((m) => (
                    <option key={m.monthKey} value={m.monthKey}>
                      {t('memories.jumpMonthOption', {
                        label: formatMonthYear(m.year, m.month, lang),
                        count: m.filteredMediaCount,
                      })}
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
            <MonthCalendarCard
              key={month.monthKey}
              month={month}
              conversationId={conversation?.id}
              onSelectDay={setSelectedDay}
            />
          ))}
        </div>
      ) : (
        <div className="chart-empty-state">
          {totalMedia > 0 ? t('memories.emptyFiltered') : t('memories.emptyAll')}
        </div>
      )}

      {/* Thanh tóm tắt chân trang */}
      <footer className="memories-footer-summary">
        <span>{t('memories.footerMedia', { count: formatNumber(totalMedia) })}</span>
        <span>·</span>
        <span>{t('memories.footerDays', { count: formatNumber(totalMediaDays) })}</span>
        <span>·</span>
        <span>{t('memories.footerTimezone')}</span>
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
