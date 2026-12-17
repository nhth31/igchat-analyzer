function formatAverage(value, suffix) {
  if (value == null) return '—';
  return `${Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}${suffix}`;
}

export default function OverviewStats({ stats, participants = [], analysisSettings = null, onSelectDate }) {
  const participantNames = (participants.length ? participants : Object.keys(stats?.messageRatio || {}))
    .map((item) => typeof item === 'string' ? item : item?.name)
    .filter(Boolean);

  const excludeReactions = analysisSettings?.excludeReactions === undefined
    ? true
    : Boolean(analysisSettings.excludeReactions);
  const maxResponseHours = Number.isFinite(Number(analysisSettings?.maxResponseHours))
    ? Number(analysisSettings.maxResponseHours)
    : 8;
  const initiatorResetHour = Number.isFinite(Number(analysisSettings?.initiatorResetHour))
    ? Number(analysisSettings.initiatorResetHour)
    : 3;
  const resetHourLabel = `${String(initiatorResetHour).padStart(2, '0')}:00`;

  let streakNote = 'có tin nhắn liên tiếp';
  if (stats?.maxStreakRange) {
    if (stats.maxStreak === 1) {
      streakNote = `Ngày ${stats.maxStreakRange.startDate}`;
    } else if (stats.maxStreak > 1) {
      streakNote = `Từ ${stats.maxStreakRange.startDate} đến ${stats.maxStreakRange.endDate}`;
    }
  }

  const responseNote = stats?.fastestResponder
    ? `⚡ ${stats.fastestResponder} trả lời nhanh hơn`
    : `khoảng 0s – ${maxResponseHours} tiếng`;

  const metrics = [
    {
      label: 'Tin nhắn',
      value: Number(stats?.totalMessages || 0).toLocaleString('vi-VN'),
      note: excludeReactions ? 'đã lọc phản ứng' : 'bao gồm phản ứng',
    },
    { label: 'Trung bình mỗi ngày', value: formatAverage(stats?.avgMessagesPerDay, ''), note: 'tin nhắn / ngày' },
    { label: 'Chuỗi ngày dài nhất', value: `${Number(stats?.maxStreak || 0)} ngày`, note: streakNote },
    { label: 'Thời gian phản hồi', value: formatAverage(stats?.avgResponseMinutes, ' phút'), note: responseNote },
  ];

  return (
    <section className="overview-section" aria-label="Tổng quan hội thoại">
      <div className="section-title-line">
        <div>
          <p className="analysis-kicker">Một cái nhìn chung</p>
          <h2>Tổng quan</h2>
        </div>
        <div className="section-title-right">
          {stats?.peakDay && (
            <button
              type="button"
              className="peak-day-badge"
              onClick={() => onSelectDate?.(stats.peakDay.key)}
              title={`Xem lại ngày kỷ lục ${stats.peakDay.date}`}
            >
              <span className="peak-day-label">Kỷ lục:</span>
              <strong>{stats.peakDay.date}</strong>
              <span className="peak-day-count">· {Number(stats.peakDay.messageCount).toLocaleString('vi-VN')} tin</span>
              <span className="peak-day-arrow" aria-hidden="true">↗</span>
            </button>
          )}
          <span className="metric-footnote">
            {excludeReactions ? 'Phản ứng không tính vào số liệu.' : 'Đang tính cả tin nhắn phản ứng.'}
          </span>
        </div>
      </div>
      <div className="overview-metrics">
        {metrics.map((metric) => (
          <article className="overview-metric" key={metric.label}>
            <span className="metric-label">{metric.label}</span>
            <strong>{metric.value}</strong>
            <span className="metric-note">{metric.note}</span>
          </article>
        ))}
      </div>
      {!!participantNames.length && (
        <div className="participant-cards" aria-label="Chi tiết theo từng người tham gia">
          {participantNames.map((name, index) => {
            const pStat = stats?.participantStats?.[name];
            const count = pStat ? pStat.messageCount : 0;
            const ratio = pStat ? pStat.messageRatio : (stats?.messageRatio?.[name] || 0);
            const respMinutes = pStat?.avgResponseMinutes;
            const isFastest = stats?.fastestResponder === name;
            const initiatorCount = pStat?.initiatorCount ?? 0;
            const initiatorRatio = pStat?.initiatorRatio ?? 0;
            const avgWords = pStat?.avgWordsPerMessage ?? 0;

            return (
              <div className="participant-card" key={name}>
                <div className="participant-card-header">
                  <span className={`participant-swatch swatch-${index % 4}`} aria-hidden="true" />
                  <span className="participant-name">{name}</span>
                  {isFastest && <span className="fastest-badge" title="Trả lời tin nhắn nhanh hơn">⚡ Nhanh hơn</span>}
                </div>
                <div className="participant-card-body">
                  <div className="participant-card-stat">
                    <span className="stat-label">Số tin nhắn:</span>
                    <span className="stat-value-group">
                      <strong>{Number(count).toLocaleString('vi-VN')} tin</strong>
                      <span className="stat-sub">({Number(ratio).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%)</span>
                    </span>
                  </div>
                  <div className="participant-card-stat">
                    <span className="stat-label">Thời gian phản hồi:</span>
                    <span className="stat-value-group">
                      <strong>{respMinutes != null ? `${Number(respMinutes).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} phút` : '—'}</strong>
                    </span>
                  </div>
                  <div className="participant-card-stat">
                    <span className="stat-label" title={`Tin nhắn đầu tiên sau mốc ${resetHourLabel}`}>
                      Mở lời đầu ngày ({resetHourLabel}):
                    </span>
                    <span className="stat-value-group">
                      <strong>{initiatorCount.toLocaleString('vi-VN')} lần</strong>
                      <span className="stat-sub">({Number(initiatorRatio).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%)</span>
                    </span>
                  </div>
                  <div className="participant-card-stat">
                    <span className="stat-label">Độ dài tb:</span>
                    <span className="stat-value-group">
                      <strong>{avgWords > 0 ? `${Number(avgWords).toLocaleString('vi-VN')} từ/tin` : '—'}</strong>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
