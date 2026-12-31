import { useI18n } from '../../hooks/useI18n.js';

function formatAverage(value, suffix, formatNumber) {
  if (value == null) return '—';
  return `${formatNumber(value, { maximumFractionDigits: 1 })}${suffix}`;
}

export default function OverviewStats({ stats, participants = [], analysisSettings = null, onSelectDate }) {
  const { t, formatNumber } = useI18n();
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

  let streakNote = t('overview.streakDefault');
  if (stats?.maxStreakRange) {
    if (stats.maxStreak === 1) {
      streakNote = t('overview.streakSingle', { date: stats.maxStreakRange.startDate });
    } else if (stats.maxStreak > 1) {
      streakNote = t('overview.streakRange', {
        start: stats.maxStreakRange.startDate,
        end: stats.maxStreakRange.endDate,
      });
    }
  }

  const responseNote = stats?.fastestResponder
    ? t('overview.fastestNote', { name: stats.fastestResponder })
    : t('overview.responseRange', { hours: maxResponseHours });

  const metrics = [
    {
      label: t('overview.metricMessages'),
      value: formatNumber(stats?.totalMessages || 0),
      note: excludeReactions ? t('overview.noteExcluded') : t('overview.noteIncluded'),
    },
    {
      label: t('overview.metricAvgPerDay'),
      value: formatAverage(stats?.avgMessagesPerDay, '', formatNumber),
      note: t('overview.noteAvgPerDay'),
    },
    {
      label: t('overview.metricMaxStreak'),
      value: t('overview.daysValue', { count: Number(stats?.maxStreak || 0) }),
      note: streakNote,
    },
    {
      label: t('overview.metricResponse'),
      value: formatAverage(stats?.avgResponseMinutes, t('overview.minutesSuffix'), formatNumber),
      note: responseNote,
    },
  ];

  return (
    <section className="overview-section" aria-label={t('overview.aria')}>
      <div className="section-title-line">
        <div>
          <p className="analysis-kicker">{t('overview.kicker')}</p>
          <h2>{t('overview.title')}</h2>
        </div>
        <div className="section-title-right">
          {stats?.peakDay && (
            <button
              type="button"
              className="peak-day-badge"
              onClick={() => onSelectDate?.(stats.peakDay.key)}
              title={t('overview.peakTitle', { date: stats.peakDay.date })}
            >
              <span className="peak-day-label">{t('overview.peakLabel')}</span>
              <strong>{stats.peakDay.date}</strong>
              <span className="peak-day-count">
                {t('overview.peakCount', { count: formatNumber(stats.peakDay.messageCount) })}
              </span>
              <span className="peak-day-arrow" aria-hidden="true">↗</span>
            </button>
          )}
          <span className="metric-footnote">
            {excludeReactions ? t('overview.footnoteExcluded') : t('overview.footnoteIncluded')}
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
        <div className="participant-cards" aria-label={t('overview.participantsAria')}>
          {participantNames.map((name, index) => {
            const pStat = stats?.participantStats && Object.hasOwn(stats.participantStats, name) ? stats.participantStats[name] : undefined;
            const count = pStat ? pStat.messageCount : 0;
            const ratio = pStat ? pStat.messageRatio : (stats?.messageRatio && Object.hasOwn(stats.messageRatio, name) ? stats.messageRatio[name] : 0);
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
                  {isFastest && (
                    <span className="fastest-badge" title={t('overview.fastestBadgeTitle')}>
                      {t('overview.fastestBadge')}
                    </span>
                  )}
                </div>
                <div className="participant-card-body">
                  <div className="participant-card-stat">
                    <span className="stat-label">{t('overview.participantMsgLabel')}</span>
                    <span className="stat-value-group">
                      <strong>{t('overview.participantMsgValue', { count: formatNumber(count) })}</strong>
                      <span className="stat-sub">({formatNumber(ratio, { maximumFractionDigits: 1 })}%)</span>
                    </span>
                  </div>
                  <div className="participant-card-stat">
                    <span className="stat-label">{t('overview.participantRespLabel')}</span>
                    <span className="stat-value-group">
                      <strong>
                        {respMinutes != null
                          ? t('overview.participantRespValue', { minutes: formatNumber(respMinutes, { maximumFractionDigits: 1 }) })
                          : '—'}
                      </strong>
                    </span>
                  </div>
                  <div className="participant-card-stat">
                    <span className="stat-label" title={t('overview.participantInitTitle', { time: resetHourLabel })}>
                      {t('overview.participantInitLabel', { time: resetHourLabel })}
                    </span>
                    <span className="stat-value-group">
                      <strong>{t('overview.participantInitValue', { count: formatNumber(initiatorCount) })}</strong>
                      <span className="stat-sub">({formatNumber(initiatorRatio, { maximumFractionDigits: 1 })}%)</span>
                    </span>
                  </div>
                  <div className="participant-card-stat">
                    <span className="stat-label">{t('overview.participantWordsLabel')}</span>
                    <span className="stat-value-group">
                      <strong>
                        {avgWords > 0
                          ? t('overview.participantWordsValue', { words: formatNumber(avgWords) })
                          : '—'}
                      </strong>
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
