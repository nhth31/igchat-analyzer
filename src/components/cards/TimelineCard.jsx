import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useIsCoarsePointer, useIsMobile } from '../../hooks/useMobileViewport.js';
import {
  PICKER_WINDOW_SIZE,
  aggregateTimelineBuckets,
  defaultTimelineGranularity,
} from '../../utils/timelineBuckets.js';

const COLORS = ['#4e8f73', '#d97746', '#8a9e70', '#b56b76'];
const GRANULARITY_UNITS = {
  daily: 'trong ngày',
  weekly: 'trong tuần',
  monthly: 'trong tháng',
};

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

function TimelineTooltip({ active, payload, label, participants, mode, granularity }) {
  if (!active || !payload?.length) return null;
  const item = payload[0]?.payload;
  const unitLabel = GRANULARITY_UNITS[granularity] || GRANULARITY_UNITS.daily;
  return (
    <div className="chart-tooltip">
      <strong>{item?.date || label}</strong>
      <span>
        {mode === 'daily'
          ? `${Number(item?.daily || 0).toLocaleString('vi-VN')} tin nhắn ${unitLabel}`
          : `${Number(item?.cumulative || 0).toLocaleString('vi-VN')} tin nhắn tích lũy`}
      </span>
      <div className="chart-tooltip-people">
        {participants.map((name, index) => (
          <span key={name}>
            <i style={{ backgroundColor: COLORS[index % COLORS.length] }} />
            {name}: {Number(item?.[name] || 0).toLocaleString('vi-VN')}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function TimelineCard({ data = [], participants = [], onSelectDate }) {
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
    () => aggregateTimelineBuckets(data, participants, granularity),
    [data, participants, granularity],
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
  const granularityNoun = granularity === 'monthly' ? 'tháng' : granularity === 'weekly' ? 'tuần' : 'ngày';

  return (
    <section className="timeline-card" aria-labelledby="timeline-title">
      <div className="timeline-header">
        <div>
          <p className="analysis-kicker">Nhịp điệu đối thoại</p>
          <h2 id="timeline-title">Thời gian kể câu chuyện</h2>
          <p className="timeline-subtitle">Chọn một mốc thời gian để mở lại những tin nhắn nguyên bản.</p>
        </div>
        <div className="timeline-header-actions">
          {showGranularitySwitch && (
            <div className="chart-switch" role="group" aria-label="Gộp mốc thời gian">
              <button
                type="button"
                aria-pressed={granularity === 'daily'}
                onClick={() => { setGranularity('daily'); setPickerLimit(PICKER_WINDOW_SIZE); }}
              >
                Ngày
              </button>
              <button
                type="button"
                aria-pressed={granularity === 'weekly'}
                onClick={() => { setGranularity('weekly'); setPickerLimit(PICKER_WINDOW_SIZE); }}
              >
                Tuần
              </button>
              <button
                type="button"
                aria-pressed={granularity === 'monthly'}
                onClick={() => { setGranularity('monthly'); setPickerLimit(PICKER_WINDOW_SIZE); }}
              >
                Tháng
              </button>
            </div>
          )}
          {mode === 'daily' && (
            <button
              type="button"
              className={`timeline-toggle-zero${showZeroDays ? ' is-active' : ''}`}
              aria-pressed={showZeroDays}
              onClick={() => setShowZeroDays((prev) => !prev)}
              title="Ẩn hoặc hiện các mốc không có tin nhắn trên biểu đồ"
            >
              {showZeroDays ? 'Hiện ngày trống' : 'Ẩn ngày trống'}
            </button>
          )}
          <div className="chart-switch" role="group" aria-label="Cách hiển thị dòng thời gian">
            <button type="button" aria-pressed={mode === 'daily'} onClick={() => setMode('daily')}>Theo kỳ</button>
            <button type="button" aria-pressed={mode === 'cumulative'} onClick={() => setMode('cumulative')}>Tích lũy</button>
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
              aria-label={`${mode === 'daily' ? `Biểu đồ số tin nhắn theo ${granularityNoun}` : 'Biểu đồ tin nhắn tích lũy'} với ${chartData.length} ${granularityNoun}`}
            >
              <ResponsiveContainer width="100%" height="100%">
                {mode === 'daily' ? (
                  <BarChart data={chartData} margin={{ top: 15, right: 8, bottom: 2, left: isMobile ? -20 : -18 }} onClick={clickDay}>
                    <CartesianGrid vertical={false} stroke={gridStroke} strokeDasharray="3 5" />
                    <XAxis dataKey="shortDate" axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 11 }} minTickGap={isScrollableChart ? 14 : 20} />
                    <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 10 }} width={35} />
                    {!isTouchView && <Tooltip content={<TimelineTooltip participants={participants} mode={mode} granularity={granularity} />} cursor={{ fill: cursorFill }} />}
                    {participants.map((name, index) => (
                      <Bar key={name} dataKey={name} stackId="daily" fill={COLORS[index % COLORS.length]} radius={index === participants.length - 1 ? [2, 2, 0, 0] : 0} maxBarSize={28} />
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
                    {!isTouchView && <Tooltip content={<TimelineTooltip participants={participants} mode={mode} granularity={granularity} />} />}
                    <Area type="monotone" dataKey="cumulative" stroke={areaStroke} strokeWidth={2} fill={`url(#${gradientId})`} activeDot={{ r: 4, strokeWidth: 0, fill: areaStroke }} />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          </div>
          {isScrollableChart && (
            <p className="timeline-scroll-hint">Vuốt ngang biểu đồ để xem thêm · Chạm cột để xem chi tiết</p>
          )}
          {isTouchView && selectedDay && (
            <div className="timeline-selected-day" aria-live="polite">
              <div className="timeline-selected-day-top">
                <div className="timeline-selected-day-copy">
                  <strong>{selectedDay.date}</strong>
                  <span>
                    {mode === 'daily'
                      ? `${Number(selectedDay.daily || 0).toLocaleString('vi-VN')} tin nhắn`
                      : `${Number(selectedDay.cumulative || 0).toLocaleString('vi-VN')} tin nhắn tích lũy`}
                  </span>
                </div>
                <button
                  type="button"
                  className="timeline-open-day-btn"
                  disabled={selectedDay.daily === 0}
                  onClick={() => openBucketDate(selectedDay)}
                >
                  <span>Mở tin nhắn</span>
                  <span aria-hidden="true">↗</span>
                </button>
              </div>
              {!!participants.length && (
                <div className="timeline-selected-day-people">
                  {participants.map((name, index) => (
                    <span key={name}>
                      <i style={{ backgroundColor: COLORS[index % COLORS.length] }} />
                      {name}: {Number(selectedDay[name] || 0).toLocaleString('vi-VN')}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="timeline-day-picker" aria-label={`Mở tin nhắn theo ${granularityNoun}`}>
            {pickerStart > 0 && (
              <button
                type="button"
                className="timeline-picker-more"
                onClick={() => setPickerLimit((prev) => prev + PICKER_WINDOW_SIZE)}
              >
                ← Xem thêm {Math.min(PICKER_WINDOW_SIZE, pickerStart)} {granularityNoun} cũ hơn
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
                title={day.daily === 0 ? `${day.date}: Không có tin nhắn` : `${day.date}: ${day.daily} tin nhắn`}
              >
                <span>{day.shortDate}</span><strong>{day.daily}</strong>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="chart-empty-state">Chưa có tin nhắn đủ điều kiện để tạo dòng thời gian.</div>
      )}
    </section>
  );
}
