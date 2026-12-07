import { useEffect, useId, useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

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

function TimelineTooltip({ active, payload, label, participants, mode }) {
  if (!active || !payload?.length) return null;
  const day = payload[0]?.payload;
  return (
    <div className="chart-tooltip">
      <strong>{day?.date || label}</strong>
      <span>{mode === 'daily' ? `${day?.daily || 0} tin nhắn trong ngày` : `${day?.cumulative || 0} tin nhắn tích lũy`}</span>
      <div className="chart-tooltip-people">
        {participants.map((name, index) => (
          <span key={name}><i style={{ backgroundColor: COLORS[index % COLORS.length] }} />{name}: {Number(day?.[name] || 0)}</span>
        ))}
      </div>
    </div>
  );
}

export default function TimelineCard({ data = [], participants = [], onSelectDate }) {
  const [mode, setMode] = useState('daily');
  const [showZeroDays, setShowZeroDays] = useState(true);
  const theme = useCurrentTheme();
  const generatedId = useId().replaceAll(':', '');
  const gradientId = `timeline-area-${generatedId}`;

  const chartData = useMemo(() => {
    if (showZeroDays || mode === 'cumulative') return data;
    return data.filter((item) => item.daily > 0);
  }, [data, showZeroDays, mode]);

  const clickDay = (state) => {
    const payload = state?.activePayload?.[0]?.payload;
    if (payload?.key && payload.daily > 0) {
      onSelectDate?.(payload.key);
    }
  };

  const isDark = theme === 'dark';
  const gridStroke = isDark ? 'rgba(235, 245, 239, 0.08)' : '#dfd9cb';
  const tickFill = isDark ? '#8a9a91' : '#697870';
  const cursorFill = isDark ? 'rgba(78, 143, 115, 0.15)' : 'rgba(58, 112, 89, 0.1)';
  const areaStroke = isDark ? '#5bb593' : '#3d7a61';
  const areaStop = isDark ? '#4e8f73' : '#4e8f73';

  return (
    <section className="timeline-card" aria-labelledby="timeline-title">
      <div className="timeline-header">
        <div>
          <p className="analysis-kicker">Nhịp điệu đối thoại</p>
          <h2 id="timeline-title">Thời gian kể câu chuyện</h2>
          <p className="timeline-subtitle">Chọn một ngày để mở lại những tin nhắn nguyên bản.</p>
        </div>
        <div className="timeline-header-actions">
          {mode === 'daily' && (
            <button
              type="button"
              className={`timeline-toggle-zero${showZeroDays ? ' is-active' : ''}`}
              aria-pressed={showZeroDays}
              onClick={() => setShowZeroDays((prev) => !prev)}
              title="Ẩn hoặc hiện các ngày không có tin nhắn trên biểu đồ"
            >
              {showZeroDays ? 'Hiện ngày trống' : 'Ẩn ngày trống'}
            </button>
          )}
          <div className="chart-switch" role="group" aria-label="Cách hiển thị dòng thời gian">
            <button type="button" aria-pressed={mode === 'daily'} onClick={() => setMode('daily')}>Theo ngày</button>
            <button type="button" aria-pressed={mode === 'cumulative'} onClick={() => setMode('cumulative')}>Tích lũy</button>
          </div>
        </div>
      </div>

      {chartData.length ? (
        <>
          <div className="timeline-chart" role="img" aria-label={`${mode === 'daily' ? 'Biểu đồ số tin nhắn mỗi ngày' : 'Biểu đồ tin nhắn tích lũy'} với ${chartData.length} ngày`}>
            <ResponsiveContainer width="100%" height="100%">
              {mode === 'daily' ? (
                <BarChart data={chartData} margin={{ top: 15, right: 8, bottom: 2, left: -18 }} onClick={clickDay}>
                  <CartesianGrid vertical={false} stroke={gridStroke} strokeDasharray="3 5" />
                  <XAxis dataKey="shortDate" axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 11 }} minTickGap={20} />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 10 }} width={35} />
                  <Tooltip content={<TimelineTooltip participants={participants} mode={mode} />} cursor={{ fill: cursorFill }} />
                  {participants.map((name, index) => (
                    <Bar key={name} dataKey={name} stackId="daily" fill={COLORS[index % COLORS.length]} radius={index === participants.length - 1 ? [2, 2, 0, 0] : 0} maxBarSize={28} />
                  ))}
                </BarChart>
              ) : (
                <AreaChart data={chartData} margin={{ top: 15, right: 8, bottom: 2, left: -18 }} onClick={clickDay}>
                  <defs>
                    <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={areaStop} stopOpacity={isDark ? .35 : .25} />
                      <stop offset="100%" stopColor={areaStop} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke={gridStroke} strokeDasharray="3 5" />
                  <XAxis dataKey="shortDate" axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 11 }} minTickGap={20} />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: tickFill, fontSize: 10 }} width={35} />
                  <Tooltip content={<TimelineTooltip participants={participants} mode={mode} />} />
                  <Area type="monotone" dataKey="cumulative" stroke={areaStroke} strokeWidth={2} fill={`url(#${gradientId})`} activeDot={{ r: 4, strokeWidth: 0, fill: areaStroke }} />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
          <div className="timeline-day-picker" aria-label="Mở tin nhắn theo ngày">
            {chartData.map((day) => (
              <button
                key={day.key}
                type="button"
                disabled={day.daily === 0}
                className={day.daily === 0 ? 'is-zero' : ''}
                onClick={() => day.daily > 0 && onSelectDate?.(day.key)}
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
