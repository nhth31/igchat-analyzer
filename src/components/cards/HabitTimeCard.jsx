const HOUR_RANGES = [
  { key: 'nightOwl', label: 'Khuya', range: '00:00 – 05:59' },
  { key: 'earlyBird', label: 'Buổi sáng', range: '06:00 – 11:59' },
  { key: 'afternoon', label: 'Buổi chiều', range: '12:00 – 17:59' },
  { key: 'evening', label: 'Buổi tối', range: '18:00 – 23:59' },
];
const COLORS = ['#4f7c67', '#b78a4f', '#7b8f9a', '#9c8294'];

export default function HabitTimeCard({ distribution = {}, participants = [] }) {
  const rows = HOUR_RANGES.map((bucket) => {
    const values = participants.map((name) => Number(distribution[name]?.[bucket.key] || 0));
    return { ...bucket, values, total: values.reduce((sum, value) => sum + value, 0) };
  });
  const max = Math.max(1, ...rows.map((row) => row.total));

  return (
    <section className="habit-card" aria-labelledby="habit-title">
      <div className="section-title-line">
        <div>
          <p className="analysis-kicker">Thời điểm gửi</p>
          <h2 id="habit-title">Khi cuộc trò chuyện thức dậy</h2>
        </div>
      </div>
      {rows.every((row) => row.total === 0) ? (
        <p className="card-empty-state">Chưa có dữ liệu thời gian để so sánh.</p>
      ) : (
        <div className="habit-rows">
          {rows.map((row) => (
            <div className="habit-row" key={row.key}>
              <div className="habit-label"><strong>{row.label}</strong><span>{row.range}</span></div>
              <div className="habit-track" aria-label={`${row.label}: ${row.total} tin nhắn`}>
                {row.values.map((value, index) => value > 0 && (
                  <span key={participants[index]} style={{ width: `${(value / max) * 100}%`, backgroundColor: COLORS[index % COLORS.length] }} />
                ))}
              </div>
              <strong className="habit-total">{row.total}</strong>
            </div>
          ))}
        </div>
      )}
      {!!participants.length && <div className="habit-legend">{participants.map((name, index) => <span key={name}><i style={{ backgroundColor: COLORS[index % COLORS.length] }} />{name}</span>)}</div>}
    </section>
  );
}
