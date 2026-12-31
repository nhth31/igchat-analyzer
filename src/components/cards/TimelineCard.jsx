import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useI18n } from '../../hooks/useI18n.js';
import { useIsCoarsePointer, useIsMobile } from '../../hooks/useMobileViewport.js';
import {
  PICKER_WINDOW_SIZE,
  aggregateTimelineBuckets,
  defaultTimelineGranularity,
  getSenderCount,
} from '../../utils/timelineBuckets.js';

const COLORS = ['#4e8f73', '#d97746', '#8a9e70', '#b56b76'];

function useCurrentTheme() {
  const [theme, setTheme] = useState('dark');
  useEffect(() => {
    const update = () => {
      setTheme(document.documentElement.getAttribute('data-theme') || 'dark');
    };
    update();
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.attributeName === 'data-theme') {
          update();
        }
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

function TimelineTooltip({ active, payload, label, participants, mode, granularity, t, formatNumber }) {
  if (!active || !payload?.length) return null;
  const item = payload[0]?.payload;
  const unitLabel = t(`timeline.unit.${granularity}`);
  return (
    <div className="chart-tooltip">
      <strong>{item?.date || label}</strong>
      <span>
        {mode === 'daily'
          ? t('timeline.tooltipPeriodic', { count: formatNumber(item?.daily || 0), unit: unitLabel })
          : t('timeline.tooltipCumulative', { count: formatNumber(item?.cumulative || 0) })}
      </span>
      <div className="chart-tooltip-people">
        {participants.map((name, index) => (
          <span key={name}>
            <i style={{ backgroundColor: COLORS[index % COLORS.length] }} />
            {name}: {formatNumber(getSenderCount(item, name))}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function TimelineCard({ data = [], participants = [], onSelectDate }) {
  const { lang, t, formatNumber } = useI18n();
  const [mode, setMode] = useState('daily');
  const [granularity, setGranularity] = useState(() => defaultTimelineGranularity(data.length));
  const [showZeroDays, setShowZeroDays] = useState(true);
  const [selectedDayKey, setSelectedDayKey] = useState('');
  const [pickerLimit, setPickerLimit] = useState(PICKER_WINDOW_SIZE);
  const chartScrollRef = useRef(null);
  const isMobile = useIsMobile();
  const isCoarsePointer = useIsCoarsePointer();
  const isTouchView = isMobile || isCoarsePointer;
  const theme = useCurrentTheme();
  const generatedId = useId().replaceAll(':', '');
  const gradientId = `timeline-area-${generatedId}`;

  useEffect(() => {
    setGranularity(defaultTimelineGranularity(data.length));
    setPickerLimit(PICKER_WINDOW_SIZE);
    setSelectedDayKey('');
  }, [data]);

  const bucketedData = useMemo(
    () => aggregateTimelineBuckets(data, participants, granularity, lang),
    [data, participants, granularity, lang],
  );

  const senderDataKeys = useMemo(
    () => participants.map((name) => (row) => getSenderCount(row, name)),
    [participants],
  );

  const chartData = useMemo(() => {
    if (showZeroDays || mode === 'cumulative') return bucketedData;
    return bucketedData.filter((item) => item.daily > 0);
  }, [bucketedData, showZeroDays, mode]);

  const selectedDay = useMemo(() => {
    if (!chartData.length) return null;
    if (selectedDayKey) {
      const found = chartData.find((item) => item.key === selectedDayKey);
      if (found) return found;
    }
    for (let i = chartData.length - 1; i >= 0; i -= 1) {
      if (chartData[i].daily > 0) return chartData[i];
    }
    return chartData[chartData.length - 1];
  }, [chartData, selectedDayKey]);

  const pickerStart = Math.max(0, chartData.length - pickerLimit);
  const visiblePickerItems = pickerStart > 0 ? chartData.slice(pickerStart) : chartData;

  const isScrollableChart = isMobile && chartData.length > 24;
  const slotWidth = mode === 'daily' ? 16 : 12;
  const innerWidth = isScrollableChart
    ? Math.min(3600, Math.max(chartData.length * slotWidth, 420))
    : null;

  useEffect(() => {
    if (!isScrollableChart || !chartScrollRef.current) return;
    chartScrollRef.current.scrollLeft = chartScrollRef.current.scrollWidth;
  }, [isScrollableChart, data, granularity]);

  const openBucketDate = (item) => {
    const targetDateKey = item?.firstActiveKey || (granularity === 'daily' ? item?.key : '');
    if (targetDateKey && item?.daily > 0) {
      onSelectDate?.(targetDateKey);
    }
  };

  const clickDay = (state) => {
    const payload = state?.activePayload?.[0]?.payload;
    if (!payload?.key) return;
    if (isTouchView) {
      setSelectedDayKey(payload.key);
      return;
    }
    openBucketDate(payload);
  };

  const isDark = theme === 'dark';
  const gridStroke = isDark ? 'rgba(235, 245, 239, 0.08)' : '#dfd9cb';
  const tickFill = isDark ? '#8a9a91' : '#697870';
  const cursorFill = isDark ? 'rgba(78, 143, 115, 0.15)' : 'rgba(58, 112, 89, 0.1)';
  const areaStroke = isDark ? '#5bb593' : '#3d7a61';
  const areaStop = isDark ? '#4e8f73' : '#4e8f73';
  const showGranularitySwitch = data.length > 45;
  const granularityNoun = t(`timeline.noun.${granularity}`);

  return (
    <section className="timeline-card" aria-labelledby="timeline-title">
      <div className="timeline-header">
        <div>
          <p className="analysis-kicker">{t('timeline.kicker')}</p>
          <h2 id="timeline-title">{t('timeline.title')}</h2>
          <p className="timeline-subtitle">{t('timeline.subtitle')}</p>
        </div>
        <div className="timeline-header-actions">
          {showGranularitySwitch && (
            <div className="chart-switch" role="group" aria-label={t('timeline.granularityAria')}>
              <button
                type="button"
                aria-pressed={granularity === 'daily'}
                onClick={() => { setGranularity('daily'); setPickerLimit(PICKER_WINDOW_SIZE); }}
              >
                {t('timeline.daily')}
              </button>
              <button
                type="button"
                aria-pressed={granularity === 'weekly'}
                onClick={() => { setGranularity('weekly'); setPickerLimit(PICKER_WINDOW_SIZE); }}
              >
                {t('timeline.weekly')}
              </button>
              <button
                type="button"
                aria-pressed={granularity === 'monthly'}
                onClick={() => { setGranularity('monthly'); setPickerLimit(PICKER_WINDOW_SIZE); }}
              >
                {t('timeline.monthly')}
              </button>
            </div>
          )}
          {mode === 'daily' && (
            <button
              type="button"
              className={`timeline-toggle-zero${showZeroDays ? ' is-active' : ''}`}
              aria-pressed={showZeroDays}
              onClick={() => setShowZeroDays((prev) => !prev)}
              title={t('timeline.toggleZeroTitle')}
            >
              {showZeroDays ? t('timeline.showZero') : t('timeline.hideZero')}
            </button>
          )}
          <div className="chart-switch" role="group" aria-label={t('timeline.modeAria')}>
            <button type="button" aria-pressed={mode === 'daily'} onClick={() => setMode('daily')}>
              {t('timeline.modePeriodic')}
            </button>
            <button type="button" aria-pressed={mode === 'cumulative'} onClick={() => setMode('cumulative')}>
              {t('timeline.modeCumulative')}
            </button>
          </div>
        </div>
      </div>

      {chartData.length ? (
        <>
          <div className="timeline-chart-scroll" ref={chartScrollRef}>
            <div
              className="timeline-chart"
              style={innerWidth ? { width: `${innerWidth}px` } : undefined}
              role="img"
              aria-label={mode === 'daily'
                ? t('timeline.chartAriaPeriodic', { noun: granularityNoun, count: chartData.length })
                : t('timeline.chartAriaCumulative', { noun: granularityNoun, count: chartData.length })}
            >
              <ResponsiveContainer width="100%" height="100%">
                {mode === 'daily' ? (
                  <BarChart data={chartData} margin={{ top: 15, right: 8, bottom: 2, left: isMobile ? -20 : -18 }} onClick={clickDay}>
                    <CartesianGrid vertical={false} stroke={gridStroke} strokeDasharray="3 5" />
                    <XAxis dataKey="shortDate" axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 11 }} minTickGap={isScrollableChart ? 14 : 20} />
                    <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 10 }} width={35} />
                    {!isTouchView && <Tooltip content={<TimelineTooltip participants={participants} mode={mode} granularity={granularity} t={t} formatNumber={formatNumber} />} cursor={{ fill: cursorFill }} />}
                    {participants.map((name, index) => (
                      <Bar
                        key={name}
                        dataKey={senderDataKeys[index]}
                        name={name}
                        stackId="daily"
                        fill={COLORS[index % COLORS.length]}
                        radius={index === participants.length - 1 ? [2, 2, 0, 0] : 0}
                        maxBarSize={28}
                      />
                    ))}
                  </BarChart>
                ) : (
                  <AreaChart data={chartData} margin={{ top: 15, right: 8, bottom: 2, left: isMobile ? -20 : -18 }} onClick={clickDay}>
                    <defs>
                      <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={areaStop} stopOpacity={isDark ? .35 : .25} />
                        <stop offset="100%" stopColor={areaStop} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke={gridStroke} strokeDasharray="3 5" />
                    <XAxis dataKey="shortDate" axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 11 }} minTickGap={isScrollableChart ? 14 : 20} />
                    <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 10 }} width={35} />
                    {!isTouchView && <Tooltip content={<TimelineTooltip participants={participants} mode={mode} granularity={granularity} t={t} formatNumber={formatNumber} />} />}
                    <Area type="monotone" dataKey="cumulative" stroke={areaStroke} strokeWidth={2} fill={`url(#${gradientId})`} activeDot={{ r: 4, strokeWidth: 0, fill: areaStroke }} />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          </div>
          {isScrollableChart && (
            <p className="timeline-scroll-hint">{t('timeline.scrollHint')}</p>
          )}
          {isTouchView && selectedDay && (
            <div className="timeline-selected-day" aria-live="polite">
              <div className="timeline-selected-day-top">
                <div className="timeline-selected-day-copy">
                  <strong>{selectedDay.date}</strong>
                  <span>
                    {mode === 'daily'
                      ? t('timeline.selectedPeriodic', { count: formatNumber(selectedDay.daily || 0) })
                      : t('timeline.selectedCumulative', { count: formatNumber(selectedDay.cumulative || 0) })}
                  </span>
                </div>
                <button
                  type="button"
                  className="timeline-open-day-btn"
                  disabled={selectedDay.daily === 0}
                  onClick={() => openBucketDate(selectedDay)}
                >
                  <span>{t('timeline.openMessages')}</span>
                  <span aria-hidden="true">↗</span>
                </button>
              </div>
              {!!participants.length && (
                <div className="timeline-selected-day-people">
                  {participants.map((name, index) => (
                    <span key={name}>
                      <i style={{ backgroundColor: COLORS[index % COLORS.length] }} />
                      {name}: {formatNumber(getSenderCount(selectedDay, name))}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="timeline-day-picker" aria-label={t('timeline.pickerAria', { noun: granularityNoun })}>
            {pickerStart > 0 && (
              <button
                type="button"
                className="timeline-picker-more"
                onClick={() => setPickerLimit((prev) => prev + PICKER_WINDOW_SIZE)}
              >
                {t('timeline.pickerMore', { count: Math.min(PICKER_WINDOW_SIZE, pickerStart), noun: granularityNoun })}
              </button>
            )}
            {visiblePickerItems.map((day) => (
              <button
                key={day.key}
                type="button"
                disabled={day.daily === 0}
                className={`${day.daily === 0 ? 'is-zero' : ''}${selectedDay?.key === day.key ? ' is-selected' : ''}`.trim()}
                onClick={() => {
                  if (day.daily > 0) {
                    setSelectedDayKey(day.key);
                    openBucketDate(day);
                  }
                }}
                title={day.daily === 0
                  ? t('timeline.pickerZeroTitle', { date: day.date })
                  : t('timeline.pickerCountTitle', { date: day.date, count: day.daily })}
              >
                <span>{day.shortDate}</span><strong>{day.daily}</strong>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="chart-empty-state">{t('timeline.empty')}</div>
      )}
    </section>
  );
}
