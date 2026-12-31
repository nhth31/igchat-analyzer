import { useI18n } from '../../hooks/useI18n.js';

const HOUR_RANGES = [
  { key: 'nightOwl', labelKey: 'habit.nightOwl', range: '00:00 – 05:59' },
  { key: 'earlyBird', labelKey: 'habit.earlyBird', range: '06:00 – 11:59' },
  { key: 'afternoon', labelKey: 'habit.afternoon', range: '12:00 – 17:59' },
  { key: 'evening', labelKey: 'habit.evening', range: '18:00 – 23:59' },
];
const COLORS = ['#4f7c67', '#b78a4f', '#7b8f9a', '#9c8294'];

export default function HabitTimeCard({ distribution = {}, participants = [] }) {
  const { t, formatNumber } = useI18n();
  const rows = HOUR_RANGES.map((bucket) => {
    const values = participants.map((name) => Number((distribution && Object.hasOwn(distribution, name) ? distribution[name]?.[bucket.key] : 0) || 0));
    return {
      ...bucket,
      label: t(bucket.labelKey),
      values,
      total: values.reduce((sum, value) => sum + value, 0),
    };
  });
  const max = Math.max(1, ...rows.map((row) => row.total));

  return (
    <section className="habit-card" aria-labelledby="habit-title">
      <div className="section-title-line">
        <div>
          <p className="analysis-kicker">{t('habit.kicker')}</p>
          <h2 id="habit-title">{t('habit.title')}</h2>
        </div>
      </div>
      {rows.every((row) => row.total === 0) ? (
        <p className="card-empty-state">{t('habit.empty')}</p>
      ) : (
        <div className="habit-rows">
          {rows.map((row) => (
            <div className="habit-row" key={row.key}>
              <div className="habit-label"><strong>{row.label}</strong><span>{row.range}</span></div>
              <div className="habit-track" aria-label={t('habit.trackAria', { label: row.label, count: formatNumber(row.total) })}>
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
